// features/activity/credit/ReturnModal.tsx
//
// Partial return of items from a credit sale. Loads the sale's existing
// returns when it opens (to know what is still returnable).

import { useState, useEffect } from "react";
import { useTheme } from "../../../context/ThemeContext";
import { useShopAuth } from "../../../context/ShopAuthContext";
import { useNetwork } from "../../../context/NetworkContext";
import { supabase } from "../../../lib/supabase";
import { sanitizeAmount } from "../../../lib/sanitize";
import { fmt } from "../shared/format";
import AgentList from "../shared/AgentList";
import PinModal from "../shared/PinModal";
import type { ShopAgent } from "../shared/types";
import type { PinLockout } from "../shared/usePinLockout";
import { displayItemName } from "./CreditMath";
import type { CreditSale, ProductAttrsMap } from "./types";

interface ReturnItem {
  product_id: string;
  product_name: string;
  original_qty: number;
  remaining_qty: number;
  unit_price: number;
  return_qty: number;
}

export default function ReturnModal({ sale, productAttrs, agents, lockout, isMobile, onClose, onDone }: {
  sale: CreditSale;
  productAttrs: ProductAttrsMap;
  agents: ShopAgent[];
  lockout: PinLockout;
  isMobile: boolean;
  onClose: () => void;
  onDone: (saleId: string) => void;
}) {
  const { theme } = useTheme();
  const { shop } = useShopAuth();
  const { isOnline } = useNetwork();

  const [items, setItems] = useState<ReturnItem[] | null>(null);   // null = loading
  const [returnRefundMethod, setReturnRefundMethod] = useState<"cash" | "mpesa" | "split">("cash");
  const [returnCashRefund, setReturnCashRefund]     = useState("");
  const [returnMpesaRefund, setReturnMpesaRefund]   = useState("");
  const [returnAgent, setReturnAgent]               = useState<ShopAgent | null>(null);
  const [returnPin, setReturnPin]                   = useState("");
  const [returnPinError, setReturnPinError]         = useState("");
  const [returnPinShake, setReturnPinShake]         = useState(false);
  const [returnProcessing, setReturnProcessing]     = useState(false);
  const [returnError, setReturnError]               = useState("");

  // Work out what's still returnable
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: returnsData } = await supabase.rpc("get_transaction_returns", { p_transaction_ids: [sale.id] });
      if (cancelled) return;

      const returnedMap: Record<string, number> = {};
      for (const ret of (returnsData || []) as any[]) {
        if (ret.product_id) returnedMap[ret.product_id] = (returnedMap[ret.product_id] || 0) + Number(ret.quantity_returned);
      }

      const built = sale.items
        .map(item => {
          const remaining = item.quantity - (returnedMap[item.product_id] || 0);
          if (remaining <= 0) return null;
          // Prefer the price actually sold at: subtotal / quantity.
          const soldPrice = item.quantity > 0 ? Math.round(item.subtotal / item.quantity) : item.unit_price;
          return {
            product_id:    item.product_id,
            product_name:  item.product_name,
            original_qty:  item.quantity,
            remaining_qty: remaining,
            unit_price:    soldPrice || item.unit_price,
            return_qty:    remaining,
          };
        })
        .filter((x): x is ReturnItem => x !== null);
      setItems(built);
    })();
    return () => { cancelled = true; };
  }, [sale]);

  const list         = items ?? [];
  const returnValue  = list.reduce((sum, it) => sum + it.return_qty * it.unit_price, 0);
  const refundable   = Math.min(returnValue, sale.amount_paid);   // refund can never exceed what was paid

  const handleMarkReturned = async (agent: ShopAgent) => {
    const fail = (msg: string) => { setReturnError(msg); setReturnProcessing(false); setReturnAgent(null); setReturnPin(""); };

    if (!shop) return;
    if (!isOnline) return fail("Return requires an internet connection (restores stock on server).");

    const selectedItems = list.filter(it => it.return_qty > 0);
    for (const item of selectedItems) {
      if (item.return_qty > item.remaining_qty) return fail(`Cannot return more than remaining for ${item.product_name}.`);
    }
    if (selectedItems.length === 0) return fail("Select at least one item to return.");

    const clearsBalance = Math.max(0, returnValue - refundable);
    const cash  = Math.round(Number(returnCashRefund)  || 0);
    const mpesa = Math.round(Number(returnMpesaRefund) || 0);
    const tot   = cash + mpesa;

    if (tot > refundable + 0.5) {
      return fail(`Refund cannot exceed what was paid (${fmt(refundable)}). The remaining ${fmt(clearsBalance)} will clear the balance instead.`);
    }

    const method = tot > 0 ? (cash > 0 && mpesa > 0 ? "split" : mpesa > 0 ? "mpesa" : "cash") : "cash";

    const itemsForRpc = selectedItems.map(it => ({
      product_id: it.product_id,
      quantity_returned: it.return_qty,
      unit_price: it.unit_price,
    }));

    setReturnProcessing(true);
    try {
      const productNames: Record<string, string> = {};
      for (const it of selectedItems) productNames[it.product_id] = displayItemName(it, productAttrs);

      const { data: result, error } = await supabase.functions.invoke("record-credit-return", {
        body: {
          credit_sale_id: sale.id,
          shop_id:        shop.id,
          owner_id:       shop.owner_id,
          items:          itemsForRpc,
          actor_name:     agent.agent.name,
          actor_code:     agent.agent.agent_id,
          actor_id:       agent.agent.id,
          refund_method:  method,
          cash_amount:    cash,
          mpesa_amount:   mpesa,
          return_value:   returnValue,
          refundable,
          clears_balance: clearsBalance,
          reason:         "Customer return",
          product_names:  productNames,
          customer_name:  sale.customer_name,
        },
      });

      if (error || !result?.success) {
        console.error("Return error:", error ?? result?.error);
        return fail((error as any)?.message ?? result?.error ?? "Failed to process return.");
      }
      onDone(sale.id);
      onClose();
    } catch (e: any) {
      fail(e.message || "Unknown error");
    }
  };

  return (
    <>
      <style>{`
        .return-modal-overlay { height: 100vh; height: 100dvh; }
        .return-modal-shell {
          max-height: 90vh;
          max-height: calc(100vh - clamp(32px, 12vh, 144px));
        }
        @supports (height: 100dvh) {
          .return-modal-shell { max-height: calc(100dvh - clamp(32px, 12vh, 144px)); }
        }
        @media (max-width: 640px) {
          .return-modal-shell { max-height: 92dvh; padding-bottom: env(safe-area-inset-bottom, 0px); }
        }
        @media (min-width: 641px) and (max-width: 1024px) {
          .return-modal-shell { max-height: 92dvh; }
        }
      `}</style>
      <div
        className="return-modal-overlay"
        style={{
          position: "fixed", top: 0, right: 0, left: 0,
          background: theme.bg.overlay, zIndex: 1000,
          display: "flex", alignItems: isMobile ? "flex-end" : "center", justifyContent: "center",
          padding: isMobile ? 0 : "clamp(16px, 6vh, 72px) clamp(12px, 3vw, 24px)",
          boxSizing: "border-box",
        }}
        onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      >
        <div
          className="return-modal-shell"
          style={{
            background: theme.bg.card,
            border: isMobile ? "none" : `1px solid ${theme.border.default}`,
            borderRadius: isMobile ? "20px 20px 0 0" : 20,
            width: "100%",
            maxWidth: isMobile ? "100%" : "min(460px, calc(100vw - 32px))",
            display: "flex", flexDirection: "column", boxSizing: "border-box", overflow: "hidden",
          }}
        >
          {/* Fixed header */}
          <div style={{ flexShrink: 0, background: theme.bg.card, borderBottom: `1px solid ${theme.border.default}`, padding: isMobile ? "16px 16px 12px" : "20px 20px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: isMobile ? 16 : 17 }}>Partial Return</div>
              <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {sale.customer_name} · Select items to return
              </div>
            </div>
            <button onClick={onClose} aria-label="Close"
              style={{ background: "rgba(255,255,255,0.05)", border: `1px solid ${theme.border.default}`, borderRadius: 8, width: 32, height: 32, color: theme.text.muted, fontSize: 16, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, padding: 0, lineHeight: 1 }}>
              ✕
            </button>
          </div>

          {/* Scrollable body */}
          <div style={{
            flex: 1, minHeight: 0, overflowY: "auto",
            WebkitOverflowScrolling: "touch", overscrollBehavior: "contain",
            display: "flex", flexDirection: "column", gap: isMobile ? 10 : 14,
            padding: isMobile ? "12px 16px 16px" : "16px 20px 20px",
            paddingBottom: isMobile ? "calc(env(safe-area-inset-bottom, 0px) + 84px)" : 40,
            scrollPaddingBottom: isMobile ? "calc(env(safe-area-inset-bottom, 0px) + 56px)" : 32,
          }}>
            {items === null ? (
              <div style={{ display: "flex", justifyContent: "center", padding: "30px 0" }}>
                <div style={{ width: 22, height: 22, border: "3px solid rgba(248,113,113,0.2)", borderTopColor: theme.accent.red, borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
              </div>
            ) : (
              <>
                <div style={{ display: "flex", flexDirection: "column", gap: isMobile ? 8 : 10 }}>
                  {list.map((item, idx) => {
                    const maxQ = item.remaining_qty;
                    const refund = item.return_qty * item.unit_price;
                    return (
                      <div key={idx} style={{ background: theme.bg.input, borderRadius: 10, padding: isMobile ? "10px 12px" : "12px 14px", border: item.return_qty > 0 ? "1px solid rgba(248,113,113,0.4)" : `1px solid ${theme.border.default}` }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8 }}>
                          <div style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{item.product_name}</div>
                          {item.return_qty > 0 && (
                            <div style={{ fontSize: 12, fontFamily: theme.font.mono, fontWeight: 700, color: "#f87171", flexShrink: 0 }}>-{fmt(refund)}</div>
                          )}
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8, fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>
                          <span>Price</span>
                          <input type="text" inputMode="numeric" value={item.unit_price}
                            onChange={e => {
                              const val = Math.round(Number(sanitizeAmount(e.target.value)) || 0);
                              setItems(prev => (prev ?? []).map((it, i) => (i === idx ? { ...it, unit_price: val } : it)));
                            }}
                            style={{ width: 70, textAlign: "right", padding: "3px 6px", background: theme.bg.base, border: `1px solid ${theme.border.default}`, borderRadius: 6, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12, outline: "none" }} />
                          <span>/unit · Remaining {item.remaining_qty}</span>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.muted, flexShrink: 0 }}>Return</span>
                          <button onClick={() => setItems(prev => (prev ?? []).map((it, i) => i === idx ? { ...it, return_qty: Math.max(0, it.return_qty - 1) } : it))}
                            style={{ width: 28, height: 28, borderRadius: 7, background: "rgba(255,255,255,0.06)", border: `1px solid ${theme.border.default}`, color: theme.text.primary, fontSize: 15, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>−</button>
                          <input type="text" inputMode="numeric" value={item.return_qty}
                            onChange={e => {
                              const val = parseInt(e.target.value) || 0;
                              setItems(prev => (prev ?? []).map((it, i) => i === idx ? { ...it, return_qty: Math.min(maxQ, Math.max(0, val)) } : it));
                            }}
                            style={{ width: 48, textAlign: "center", padding: "4px 6px", background: theme.bg.base, border: `1px solid ${theme.border.default}`, borderRadius: 7, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 13, outline: "none" }} />
                          <button onClick={() => setItems(prev => (prev ?? []).map((it, i) => i === idx ? { ...it, return_qty: Math.min(maxQ, it.return_qty + 1) } : it))}
                            style={{ width: 28, height: 28, borderRadius: 7, background: "rgba(255,255,255,0.06)", border: `1px solid ${theme.border.default}`, color: theme.text.primary, fontSize: 15, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>+</button>
                          <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>of {maxQ}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {returnValue > 0 && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 12px", background: "rgba(248,113,113,0.06)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 10 }}>
                    <span style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                      {sale.amount_paid > 0 ? `Customer is owed (paid ${fmt(sale.amount_paid)})` : "Return Value"}
                    </span>
                    <span style={{ fontFamily: theme.font.mono, fontWeight: 700, fontSize: 15, color: "#f87171" }}>{fmt(refundable)}</span>
                  </div>
                )}

                {refundable > 0 && sale.amount_paid > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
                      {([{ key: "cash", icon: "💵", label: "Cash", col: "#34d399" }, { key: "mpesa", icon: "📱", label: "M-Pesa", col: theme.accent.cyan }, { key: "split", icon: "⚡", label: "Split", col: "#fbbf24" }] as const).map(({ key, icon, label, col }) => (
                        <button key={key} type="button"
                          onClick={() => { setReturnRefundMethod(key); setReturnCashRefund(""); setReturnMpesaRefund(""); }}
                          style={{ padding: isMobile ? "7px 6px" : "9px 8px", border: `1px solid ${returnRefundMethod === key ? col + "80" : theme.border.default}`, borderRadius: 10, background: returnRefundMethod === key ? col + "18" : "transparent", cursor: "pointer", display: "flex", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5 }}>
                          <span style={{ fontSize: isMobile ? 14 : 16 }}>{icon}</span>
                          <span style={{ fontSize: isMobile ? 11 : 12, fontFamily: theme.font.mono, fontWeight: 600, color: returnRefundMethod === key ? col : theme.text.muted }}>{label}</span>
                        </button>
                      ))}
                    </div>

                    {returnRefundMethod === "split" ? (
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                        <div>
                          <label style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#34d399", display: "block", marginBottom: 3, textTransform: "uppercase" }}>💵 Cash</label>
                          <input className="ki" type="text" inputMode="numeric" value={returnCashRefund}
                            onChange={e => { const v = sanitizeAmount(e.target.value); setReturnCashRefund(v); setReturnMpesaRefund(String(Math.max(0, Math.round(refundable - (Number(v) || 0))))); }}
                            placeholder="0" />
                        </div>
                        <div>
                          <label style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.accent.cyan, display: "block", marginBottom: 3, textTransform: "uppercase" }}>📱 M-Pesa</label>
                          <input className="ki" type="text" inputMode="numeric" value={returnMpesaRefund}
                            onChange={e => { const v = sanitizeAmount(e.target.value); setReturnMpesaRefund(v); setReturnCashRefund(String(Math.max(0, Math.round(refundable - (Number(v) || 0))))); }}
                            placeholder="0" />
                        </div>
                      </div>
                    ) : returnRefundMethod === "cash" ? (
                      <input className="ki" type="text" inputMode="numeric" value={returnCashRefund}
                        onChange={e => { setReturnCashRefund(sanitizeAmount(e.target.value)); setReturnMpesaRefund("0"); }}
                        placeholder={`Cash refund — ${fmt(refundable)}`} />
                    ) : (
                      <input className="ki" type="text" inputMode="numeric" value={returnMpesaRefund}
                        onChange={e => { setReturnMpesaRefund(sanitizeAmount(e.target.value)); setReturnCashRefund("0"); }}
                        placeholder={`M-Pesa refund — ${fmt(refundable)}`} />
                    )}

                    {(() => {
                      const c = Math.round(Number(returnCashRefund) || 0);
                      const m = Math.round(Number(returnMpesaRefund) || 0);
                      const tot = c + m;
                      const status =
                        tot > refundable ? "⚠ Over the refundable amount"
                        : tot === refundable ? "✓ Full refund"
                        : tot === 0 ? "No refund now — full amount stays owed to customer"
                        : `💡 ${fmt(refundable - tot)} will remain owed to customer`;
                      return (
                        <>
                          <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 10px", background: "rgba(255,255,255,0.03)", border: `1px solid ${theme.border.default}`, borderRadius: 8 }}>
                            <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>{status}</span>
                            <span style={{ fontSize: 12, fontFamily: theme.font.mono, fontWeight: 700, color: theme.accent.gold }}>{fmt(tot)}</span>
                          </div>
                          {tot < refundable - 0.5 && (
                            <div style={{ background: "rgba(192,132,252,0.07)", border: "1px solid rgba(192,132,252,0.3)", borderRadius: 10, padding: "10px 12px", fontSize: 11, fontFamily: theme.font.mono, color: "#c084fc", lineHeight: 1.55 }}>
                              💸 <strong>You are paying {fmt(tot)} now.</strong> The remaining{" "}
                              <strong>{fmt(refundable - tot)}</strong> stays owed to the customer — the shop
                              will show it as <em>"we owe customer"</em> until you pay it out.
                              You can refund the rest later when you have cash or M-Pesa.
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}

                <div style={{ background: "rgba(248,113,113,0.06)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, padding: "8px 12px", fontSize: 11, fontFamily: theme.font.mono, color: theme.accent.red, lineHeight: 1.5 }}>
                  ⚠ Restores stock and reduces the customer's balance. Cannot be undone.
                </div>

                {returnValue > 0 && sale.amount_paid === 0 && (
                  <div style={{ background: "rgba(6,182,212,0.06)", border: "1px solid rgba(6,182,212,0.25)", borderRadius: 10, padding: "12px 14px", fontSize: 11, fontFamily: theme.font.mono, color: theme.accent.cyan, lineHeight: 1.6 }}>
                    ℹ️ <strong>No refund needed.</strong> This sale was fully unpaid —
                    the return value ({fmt(returnValue)}) will simply reduce the customer's
                    outstanding balance. No money changes hands.
                  </div>
                )}

                {returnError && <div style={{ color: theme.accent.red, fontSize: 11, fontFamily: theme.font.mono, background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, padding: "8px 12px" }}>⚠ {returnError}</div>}

                {!returnAgent ? (
                  <div>
                    <label style={{ color: theme.text.secondary, fontSize: 10, fontFamily: theme.font.mono, textTransform: "uppercase", letterSpacing: "0.07em", display: "block", marginBottom: 6 }}>Confirm your identity</label>
                    <AgentList agents={agents} onSelect={sa => { setReturnAgent(sa); setReturnPin(""); setReturnPinError(""); }} />
                  </div>
                ) : (
                  <PinModal lockout={lockout} isMobile={isMobile}
                    agent={returnAgent}
                    pin={returnPin} setPin={setReturnPin}
                    pinError={returnPinError} setPinError={setReturnPinError}
                    pinShake={returnPinShake} setPinShake={setReturnPinShake}
                    processing={returnProcessing}
                    onVerify={handleMarkReturned}
                    onClose={() => { setReturnAgent(null); setReturnPin(""); setReturnPinError(""); }}
                    title="Confirm Return"
                    subtitle={`${sale.customer_name} · Refund ${fmt(refundable)}`}
                  />
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
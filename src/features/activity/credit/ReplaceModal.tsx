// features/activity/credit/ReplaceModal.tsx
//
// Exchange items on a credit sale: customer returns some items and takes
// others (from stock or a custom item). Loads returns + stock on open.

import { useState, useEffect } from "react";
import { useTheme } from "../../../context/ThemeContext";
import { useShopAuth } from "../../../context/ShopAuthContext";
import { supabase } from "../../../lib/supabase";
import { sanitizeAmount, sanitizeCode, sanitizeText } from "../../../lib/sanitize";
import { fmt } from "../shared/format";
import AgentList from "../shared/AgentList";
import PinModal from "../shared/PinModal";
import type { ShopAgent } from "../shared/types";
import type { PinLockout } from "../shared/usePinLockout";
import { displayItemName, owedByCustomer } from "./CreditMath";
import type { CreditSale, ProductAttrsMap, TransactionReturn } from "./types";

interface ReplaceItem {
  product_id: string;
  product_name: string;
  original_qty: number;
  remaining_qty: number;
  unit_price: number;
  return_qty: number;
}
interface StockItem {
  product_id: string;
  name: string;
  sku: string;
  price: number;
  unit: string;
  remaining: number;
  buying_price: number | null;
}
interface OutgoingItem {
  product_id: string | null;   // null = custom / unlisted item
  name: string;
  sku: string;
  price: number;
  unit: string;
  remaining: number;
  qty: number;
  buying_price: number | null;
}

export default function ReplaceModal({ sale, creditReturns, productAttrs, agents, lockout, isMobile, onClose, onDone }: {
  sale: CreditSale;
  creditReturns: Record<string, TransactionReturn[]>;
  productAttrs: ProductAttrsMap;
  agents: ShopAgent[];
  lockout: PinLockout;
  isMobile: boolean;
  onClose: () => void;
  onDone: (saleId: string) => void;
}) {
  const { theme } = useTheme();
  const { shop } = useShopAuth();

  const [items, setItems]       = useState<ReplaceItem[] | null>(null);   // null = loading
  const [stock, setStock]       = useState<StockItem[]>([]);
  const [outgoing, setOutgoing] = useState<OutgoingItem[]>([]);

  const [pickerOpen, setPickerOpen]   = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [customOpen, setCustomOpen]   = useState(false);
  const [customName, setCustomName]   = useState("");
  const [customPrice, setCustomPrice] = useState("");
  const [customQty, setCustomQty]     = useState("1");

  const [reason, setReason]       = useState("");
  const [cashIn, setCashIn]       = useState("");
  const [mpesaIn, setMpesaIn]     = useState("");
  const [mpesaRef, setMpesaRef]   = useState("");
  const [agent, setAgent]         = useState<ShopAgent | null>(null);
  const [pin, setPin]             = useState("");
  const [pinError, setPinError]   = useState("");
  const [pinShake, setPinShake]   = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError]         = useState("");
  const [success, setSuccess]     = useState(false);

  // Load returnable items + available stock
  useEffect(() => {
    if (!shop) return;
    let cancelled = false;
    (async () => {
      const { data: returnsData } = await supabase.rpc("get_transaction_returns", { p_transaction_ids: [sale.id] });
      const returnedMap: Record<string, number> = {};
      for (const ret of (returnsData || []) as any[]) {
        if (ret.product_id) returnedMap[ret.product_id] = (returnedMap[ret.product_id] || 0) + Number(ret.quantity_returned);
      }
      const built = sale.items
        .map(item => {
          const remaining = item.quantity - (returnedMap[item.product_id] || 0);
          if (remaining <= 0) return null;
          const soldPrice = item.quantity > 0 ? Math.round(item.subtotal / item.quantity) : item.unit_price;
          return {
            product_id: item.product_id, product_name: item.product_name,
            original_qty: item.quantity, remaining_qty: remaining,
            unit_price: soldPrice || item.unit_price, return_qty: 0,
          };
        })
        .filter((x): x is ReplaceItem => x !== null);

      const { data } = await supabase
        .from("shop_allocations")
        .select("id, remaining, product_id, product_name, product_sku, product_price, product_unit")
        .eq("shop_id", shop.id);

      const productIds = (data || []).map((a: any) => a.product_id).filter(Boolean);
      const productsMap: Record<string, any> = {};
      if (productIds.length > 0) {
        const { data: prods } = await supabase
          .from("products")
          .select("id, name, sku, price, unit, attributes")
          .in("id", productIds);
        for (const p of prods || []) productsMap[p.id] = p;
      }

      const stockList: StockItem[] = (data || [])
        .filter((a: any) => a.product_id && (a.remaining ?? 0) > 0)
        .map((a: any) => {
          const p = productsMap[a.product_id];
          let baseName = p?.name || a.product_name || "—";
          if (p?.attributes && typeof p.attributes === "object") {
            const bits: string[] = [];
            if (p.attributes.Size) bits.push(p.attributes.Size);
            if (p.attributes.Color) bits.push(p.attributes.Color);
            for (const [k, v] of Object.entries(p.attributes)) {
              if (k !== "Size" && k !== "Color" && v) bits.push(`${k}: ${v}`);
            }
            if (bits.length > 0) baseName += ` · ${bits.join(" · ")}`;
          }
          return {
            product_id: a.product_id,
            name: baseName,
            sku: p?.sku || a.product_sku || "",
            price: Number(p?.price ?? a.product_price ?? 0),
            unit: p?.unit || a.product_unit || "units",
            remaining: Math.max(0, a.remaining ?? 0),
            buying_price: Number(p?.buying_price ?? 0) || null,
          };
        });

      if (cancelled) return;
      setItems(built);
      setStock(stockList);
    })();
    return () => { cancelled = true; };
  }, [sale, shop]);

  // ── Derived values ────────────────────────────────────────────────────
  const list          = items ?? [];
  const returnValue   = list.reduce((s, it) => s + it.return_qty * it.unit_price, 0);
  const exchangeValue = outgoing.reduce((s, o) => s + o.qty * o.price, 0);
  const delta         = exchangeValue - returnValue;
  const absDelta      = Math.abs(delta);
  const paymentCap    = Math.max(0, delta);                                   // customer owes this much more
  const refundCap     = Math.max(0, sale.amount_paid - (sale.amount + delta)); // shop owes this much back
  const needsPayment  = paymentCap > 0;
  const needsRefund   = refundCap > 0;
  const cash  = Math.round(Number(cashIn)  || 0);
  const mpesa = Math.round(Number(mpesaIn) || 0);
  const money = cash + mpesa;

  function addCustomItem() {
    const name  = customName.trim();
    const price = Number(customPrice);
    const qty   = parseInt(customQty, 10) || 0;
    if (!name) { setError("Enter an item name."); return; }
    if (!Number.isFinite(price) || price < 0) { setError("Enter a valid price."); return; }
    if (qty < 1) { setError("Quantity must be at least 1."); return; }
    setOutgoing(prev => [...prev, {
      product_id: null, name, sku: `custom-${Date.now()}`,
      price, unit: "pc", remaining: 0, qty, buying_price: null,
    }]);
    setError(""); setCustomName(""); setCustomPrice(""); setCustomQty("1"); setCustomOpen(false);
  }

  const handleReplace = async (ag: ShopAgent) => {
    const fail = (msg: string) => { setError(msg); setProcessing(false); setAgent(null); setPin(""); };
    if (!shop) return;

    const itemsToReturn = list.filter(it => it.return_qty > 0);
    if (itemsToReturn.length === 0) return fail("Select at least one item to return.");
    if (outgoing.length === 0) return fail("Add at least one replacement item.");

    for (const out of outgoing) {
      if (!out.product_id) continue;   // custom items have no stock to check
      const s = stock.find(x => x.product_id === out.product_id);
      if (!s || s.remaining < out.qty) return fail(`Not enough stock for ${out.name} — only ${s?.remaining ?? 0} left.`);
    }

    // Money is optional (the form says so). The method is derived from what was typed.
    const cap = needsPayment ? paymentCap : refundCap;
    if (money > cap + 0.5) {
      return fail(needsPayment
        ? `Payment exceeds the difference (${fmt(paymentCap)}). Use Record Payment for extra.`
        : `Refund exceeds what the customer is owed (${fmt(refundCap)}).`);
    }
    const method = cash > 0 && mpesa > 0 ? "split" : mpesa > 0 ? "mpesa" : cash > 0 ? "cash" : null;

    setProcessing(true);
    setError("");
    try {
      const { data: result, error: rpcErr } = await supabase.rpc("record_credit_exchange", {
        p_credit_sale_id: sale.id,
        p_shop_id:        shop.id,
        p_owner_id:       shop.owner_id,
        p_return_items:   itemsToReturn.map(it => ({
          product_id:        it.product_id,
          product_name:      displayItemName(it, productAttrs),
          quantity_returned: it.return_qty,
          unit_price:        it.unit_price,
        })),
        p_exchange_items: outgoing.map(o => ({
          product_id:   o.product_id,
          product_name: o.name,
          quantity:     o.qty,
          unit_price:   o.price,
        })),
        p_actor_name:      ag.agent.name,
        p_actor_code:      ag.agent.agent_id,
        p_actor_id:        ag.agent.id,
        p_reason:          reason.trim() || "Exchanged",
        p_delta_method:    method,
        p_delta_cash:      cash,
        p_delta_mpesa:     mpesa,
        p_delta_mpesa_ref: mpesa > 0 ? (mpesaRef.trim() || null) : null,
        p_customer_name:   sale.customer_name,
      });

      if (rpcErr || !result?.success) {
        return fail(result?.error || rpcErr?.message || "Failed to process exchange.");
      }
      setSuccess(true);
      setTimeout(() => { onDone(sale.id); onClose(); }, 1500);
    } catch (e: any) {
      fail(e?.message || "Unexpected error.");
    }
  };

  const sectionLabel = { fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase" as const, letterSpacing: "0.07em" };
  const stepBtn = { width: 26, height: 26, borderRadius: 6, background: "rgba(255,255,255,0.06)", border: `1px solid ${theme.border.default}`, color: theme.text.primary, fontSize: 14, cursor: "pointer" };

  return (
    <div
      onClick={e => { if (e.target === e.currentTarget && !processing) onClose(); }}
      style={{
        position: "fixed", inset: 0, background: theme.bg.overlay, zIndex: 1000,
        display: "flex", alignItems: isMobile ? "flex-end" : "center", justifyContent: "center",
        padding: isMobile ? 0 : "clamp(16px, 6vh, 72px) clamp(12px, 3vw, 24px)",
        boxSizing: "border-box",
      }}
    >
      <div style={{
        background: theme.bg.card,
        border: isMobile ? "none" : `1px solid ${theme.border.default}`,
        borderRadius: isMobile ? "20px 20px 0 0" : 20,
        width: "100%",
        maxWidth: isMobile ? "100%" : "min(480px, calc(100vw - 32px))",
        maxHeight: isMobile ? "92dvh" : "calc(100dvh - clamp(32px, 12vh, 144px))",
        display: "flex", flexDirection: "column", overflow: "hidden",
      }}>
        {/* Header */}
        <div style={{ padding: isMobile ? "14px 16px 10px" : "16px 16px 12px", borderBottom: `1px solid ${theme.border.default}`, display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexShrink: 0 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 17, color: "#a78bfa" }}>🔁 Replace Items</div>
            <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2 }}>
              {sale.customer_name} · was owed {fmt(owedByCustomer(sale, creditReturns[sale.id] || []))}
            </div>
          </div>
          <button onClick={onClose} disabled={processing}
            style={{ background: "transparent", border: "none", color: theme.text.muted, fontSize: 20, cursor: "pointer", padding: "4px 8px", opacity: processing ? 0.4 : 1 }}>✕</button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: isMobile ? "12px 14px 16px" : "14px 16px 16px", display: "flex", flexDirection: "column", gap: isMobile ? 10 : 12 }}>
          {items === null ? (
            <div style={{ display: "flex", justifyContent: "center", padding: "30px 0" }}>
              <div style={{ width: 22, height: 22, border: "3px solid rgba(167,139,250,0.2)", borderTopColor: "#a78bfa", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
            </div>
          ) : (
            <>
              {/* Returning */}
              <div>
                <div style={{ ...sectionLabel, letterSpacing: "0.06em", marginBottom: 8 }}>Customer is returning</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {list.map(item => {
                    const max = item.remaining_qty;
                    return (
                      <div key={item.product_id} style={{ background: theme.bg.input, borderRadius: 10, padding: "10px 12px", border: item.return_qty > 0 ? "1px solid rgba(167,139,250,0.4)" : `1px solid ${theme.border.default}` }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.product_name}</div>
                            <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2 }}>{fmt(item.unit_price)}/unit · Max {max}</div>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <button onClick={() => setItems(prev => (prev ?? []).map(x => x.product_id === item.product_id ? { ...x, return_qty: Math.max(0, x.return_qty - 1) } : x))} style={stepBtn}>−</button>
                            <input type="text" inputMode="numeric" value={item.return_qty}
                              onChange={e => {
                                const v = Math.max(0, Math.min(max, parseInt(e.target.value) || 0));
                                setItems(prev => (prev ?? []).map(x => x.product_id === item.product_id ? { ...x, return_qty: v } : x));
                              }}
                              style={{ width: 42, textAlign: "center", padding: "4px 6px", background: theme.bg.base, border: `1px solid ${theme.border.default}`, borderRadius: 6, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12, outline: "none" }} />
                            <button onClick={() => setItems(prev => (prev ?? []).map(x => x.product_id === item.product_id ? { ...x, return_qty: Math.min(max, x.return_qty + 1) } : x))} style={stepBtn}>+</button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Receiving */}
              <div style={{ marginTop: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div style={sectionLabel}>Customer is receiving</div>
                  {outgoing.length > 0 && <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.accent.cyan }}>{outgoing.length} item(s) added</span>}
                </div>

                <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                  <button onClick={() => { setPickerOpen(true); setCustomOpen(false); }}
                    style={{ flex: 1, padding: "8px", borderRadius: 8, border: `1px solid ${pickerOpen ? theme.accent.cyan : theme.border.default}`, background: pickerOpen ? "rgba(6,182,212,0.1)" : "transparent", color: pickerOpen ? theme.accent.cyan : theme.text.muted, fontFamily: theme.font.mono, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                    📦 From Stock
                  </button>
                  <button onClick={() => { setCustomOpen(true); setPickerOpen(false); }}
                    style={{ flex: 1, padding: "8px", borderRadius: 8, border: `1px solid ${customOpen ? "#c084fc" : theme.border.default}`, background: customOpen ? "rgba(192,132,252,0.1)" : "transparent", color: customOpen ? "#c084fc" : theme.text.muted, fontFamily: theme.font.mono, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                    ✏️ Custom Item
                  </button>
                </div>

                {pickerOpen && (
                  <div style={{ border: `1px solid ${theme.border.default}`, borderRadius: 10, padding: 10, background: theme.bg.input }}>
                    <input type="text" placeholder="Search stock..." value={pickerQuery} onChange={e => setPickerQuery(e.target.value)}
                      style={{ width: "100%", padding: "8px 12px", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 8, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12, marginBottom: 8, boxSizing: "border-box" }} />
                    <div style={{ maxHeight: 180, overflowY: "auto" }}>
                      {stock
                        .filter(s => !pickerQuery || s.name.toLowerCase().includes(pickerQuery.toLowerCase()) || s.sku.toLowerCase().includes(pickerQuery.toLowerCase()))
                        .map(s => (
                          <div key={s.product_id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px", borderBottom: `1px solid ${theme.border.default}` }}>
                            <div>
                              <div style={{ fontSize: 12, fontWeight: 600, color: theme.text.primary }}>{s.name}</div>
                              <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>{fmt(s.price)} · {s.remaining} left</div>
                            </div>
                            <button
                              onClick={() => setOutgoing(prev => {
                                const existing = prev.find(o => o.product_id === s.product_id);
                                if (existing) return prev.map(o => o.product_id === s.product_id ? { ...o, qty: o.qty + 1 } : o);
                                return [...prev, { product_id: s.product_id, name: s.name, sku: s.sku, price: s.price, unit: s.unit, remaining: s.remaining, qty: 1, buying_price: s.buying_price || null }];
                              })}
                              style={{ padding: "4px 10px", borderRadius: 6, background: "rgba(6,182,212,0.15)", color: theme.accent.cyan, border: "none", fontFamily: theme.font.mono, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                              + Add
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                {customOpen && (
                  <div style={{ border: "1px solid rgba(192,132,252,0.3)", borderRadius: 10, padding: 12, background: "rgba(192,132,252,0.02)", display: "flex", flexDirection: "column", gap: 8 }}>
                    <input type="text" placeholder="Item Name (e.g., Nike Air)" value={customName} onChange={e => setCustomName(e.target.value)}
                      style={{ width: "100%", padding: "8px 12px", background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 8, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12, boxSizing: "border-box" }} />
                    <div style={{ display: "flex", gap: 8 }}>
                      <input type="text" inputMode="numeric" placeholder="Price" value={customPrice} onChange={e => setCustomPrice(e.target.value.replace(/[^0-9]/g, ""))}
                        style={{ flex: 1, padding: "8px 12px", background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 8, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12 }} />
                      <input type="text" inputMode="numeric" placeholder="Qty" value={customQty} onChange={e => setCustomQty(e.target.value.replace(/[^0-9]/g, ""))}
                        style={{ width: 60, padding: "8px 12px", background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 8, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12, textAlign: "center" }} />
                    </div>
                    <button onClick={addCustomItem}
                      style={{ marginTop: 4, padding: "10px", borderRadius: 8, background: "#c084fc", color: "#000", border: "none", fontFamily: theme.font.mono, fontSize: 12, fontWeight: 800, cursor: "pointer" }}>
                      Add Custom Item to Exchange
                    </button>
                  </div>
                )}

                {outgoing.length > 0 && (
                  <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 6 }}>
                    {outgoing.map((o, idx) => (
                      <div key={idx} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 12px", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 8 }}>
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 600, color: theme.text.primary }}>
                            {o.name} {!o.product_id && <span style={{ fontSize: 9, color: "#c084fc" }}>(custom)</span>}
                          </div>
                          <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>{o.qty} × {fmt(o.price)}</div>
                        </div>
                        <button onClick={() => setOutgoing(prev => prev.filter((_, i) => i !== idx))}
                          style={{ color: "#f87171", background: "transparent", border: "none", fontSize: 16, cursor: "pointer" }}>✕</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Price comparison */}
              <div style={{ padding: "12px 14px", background: "rgba(167,139,250,0.06)", border: "1px solid rgba(167,139,250,0.25)", borderRadius: 12, display: "flex", flexDirection: "column", gap: 6, fontFamily: theme.font.mono, fontSize: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", color: theme.text.muted }}>
                  <span>Returning</span><span style={{ color: "#f87171" }}>−{fmt(returnValue)}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", color: theme.text.muted }}>
                  <span>Receiving</span><span style={{ color: "#34d399" }}>+{fmt(exchangeValue)}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", borderTop: `1px solid ${theme.border.default}`, paddingTop: 6, fontWeight: 800 }}>
                  <span style={{ color: theme.text.primary }}>{delta > 0 ? "Customer owes difference" : delta < 0 ? "Shop owes difference" : "Even swap"}</span>
                  <span style={{ color: delta > 0 ? "#fbbf24" : delta < 0 ? "#f87171" : "#34d399" }}>{delta === 0 ? "KSh 0" : fmt(absDelta)}</span>
                </div>
              </div>

              {/* Payment (customer owes more) */}
              {needsPayment && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={sectionLabel}>Collect payment now (optional)</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <input className="ki" type="text" inputMode="numeric" value={cashIn} onChange={e => { setCashIn(sanitizeAmount(e.target.value)); setError(""); }} placeholder="💵 Cash" />
                    <input className="ki" type="text" inputMode="numeric" value={mpesaIn} onChange={e => { setMpesaIn(sanitizeAmount(e.target.value)); setError(""); }} placeholder="📱 M-Pesa" />
                  </div>
                  {mpesa > 0 && (
                    <input className="ki" type="text" value={mpesaRef} onChange={e => setMpesaRef(sanitizeCode(e.target.value, 20))} placeholder="M-Pesa ref (optional)" maxLength={20} />
                  )}
                  <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, background: "rgba(251,191,36,0.06)", border: "1px solid rgba(251,191,36,0.25)", borderRadius: 8, padding: "8px 12px", lineHeight: 1.5 }}>
                    💡 Leave both fields empty to record the swap without collecting money.
                    Customer's balance rises by <strong>{fmt(absDelta)}</strong> and stays on credit.
                  </div>
                  {money > paymentCap + 0.5 && (
                    <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: "#f87171" }}>
                      ⚠ Payment exceeds the difference ({fmt(paymentCap)}). Use Record Payment for extra.
                    </div>
                  )}
                </div>
              )}

              {/* Refund (customer overpaid) */}
              {needsRefund && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={sectionLabel}>Refund to customer (up to {fmt(refundCap)})</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <input className="ki" type="text" inputMode="numeric" value={cashIn} onChange={e => { setCashIn(sanitizeAmount(e.target.value)); setError(""); }} placeholder="💵 Cash" />
                    <input className="ki" type="text" inputMode="numeric" value={mpesaIn} onChange={e => { setMpesaIn(sanitizeAmount(e.target.value)); setError(""); }} placeholder="📱 M-Pesa" />
                  </div>
                  <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, background: "rgba(192,132,252,0.06)", border: "1px solid rgba(192,132,252,0.25)", borderRadius: 8, padding: "8px 12px", lineHeight: 1.5 }}>
                    💸 Leave empty to skip the refund — the shop will show
                    "we owe customer <strong>{fmt(Math.max(0, refundCap - money))}</strong>" until you pay it out later.
                  </div>
                </div>
              )}

              {!needsPayment && !needsRefund && (returnValue > 0 || exchangeValue > 0) && (
                <div style={{ background: "rgba(6,182,212,0.06)", border: "1px solid rgba(6,182,212,0.25)", borderRadius: 10, padding: "10px 12px", fontSize: 11, fontFamily: theme.font.mono, color: theme.accent.cyan, lineHeight: 1.5 }}>
                  ℹ️ No money changes hands — the customer's balance simply{" "}
                  {delta < 0 ? `drops by ${fmt(absDelta)}` : delta > 0 ? `rises by ${fmt(absDelta)}` : "stays the same"}.
                </div>
              )}

              <div>
                <div style={{ ...sectionLabel, letterSpacing: "0.06em", marginBottom: 6 }}>Reason (optional)</div>
                <input className="ki" type="text" value={reason} onChange={e => setReason(sanitizeText(e.target.value, 120))}
                  placeholder="e.g. Wrong size, changed mind, defective…" maxLength={120} />
              </div>

              {error && (
                <div style={{ color: theme.accent.red, fontSize: 11, fontFamily: theme.font.mono, background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, padding: "8px 12px" }}>⚠ {error}</div>
              )}
              {success && (
                <div style={{ color: "#34d399", fontSize: 11, fontFamily: theme.font.mono, background: "rgba(52,211,153,0.08)", border: "1px solid rgba(52,211,153,0.3)", borderRadius: 8, padding: "8px 12px", textAlign: "center" }}>
                  ✓ Exchange recorded — sale updated
                </div>
              )}

              {!agent ? (
                <div>
                  <div style={{ ...sectionLabel, color: theme.text.secondary, marginBottom: 6 }}>Confirm your identity</div>
                  <AgentList agents={agents} onSelect={sa => { setAgent(sa); setPin(""); setPinError(""); }} />
                </div>
              ) : (
                <PinModal lockout={lockout} isMobile={isMobile}
                  agent={agent}
                  pin={pin} setPin={setPin}
                  pinError={pinError} setPinError={setPinError}
                  pinShake={pinShake} setPinShake={setPinShake}
                  processing={processing}
                  onVerify={handleReplace}
                  onClose={() => { setAgent(null); setPin(""); setPinError(""); }}
                  title="Confirm Exchange"
                  subtitle={`${sale.customer_name} · Swap ${fmt(returnValue)} → ${fmt(exchangeValue)}`}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
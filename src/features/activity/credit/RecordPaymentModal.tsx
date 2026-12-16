// features/activity/credit/RecordPaymentModal.tsx
//
// Records a payment against one or more open sales, oldest first. A single
// sale is just a group of one. Mounted only while open (state resets).

import { useState } from "react";
import { useTheme } from "../../../context/ThemeContext";
import { useShopAuth } from "../../../context/ShopAuthContext";
import { useNetwork } from "../../../context/NetworkContext";
import { supabase } from "../../../lib/supabase";
import { sanitizeAmount, sanitizeCode } from "../../../lib/sanitize";
import { fmt } from "../shared/format";
import AgentList from "../shared/AgentList";
import PinModal from "../shared/PinModal";
import type { ShopAgent } from "../shared/types";
import type { PinLockout } from "../shared/usePinLockout";
import { owedByCustomer } from "./CreditMath";
import type { CreditSale, TransactionReturn } from "./types";

export default function RecordPaymentModal({ sales, creditReturns, agents, lockout, isMobile, onClose, onDone }: {
  sales: CreditSale[];
  creditReturns: Record<string, TransactionReturn[]>;
  agents: ShopAgent[];
  lockout: PinLockout;
  isMobile: boolean;
  onClose: () => void;
  /** Called with the sale ids that received a payment, so the parent can refresh. */
  onDone: (saleIds: string[]) => void;
}) {
  const { theme } = useTheme();
  const { shop } = useShopAuth();
  const { isOnline } = useNetwork();

  const [payCashAmount, setPayCashAmount]   = useState("");
  const [payMpesaAmount, setPayMpesaAmount] = useState("");
  const [payMpesaRef, setPayMpesaRef]       = useState("");
  const [payAgent, setPayAgent]             = useState<ShopAgent | null>(null);
  const [payPin, setPayPin]                 = useState("");
  const [payPinError, setPayPinError]       = useState("");
  const [payPinShake, setPayPinShake]       = useState(false);
  const [payProcessing, setPayProcessing]   = useState(false);
  const [payError, setPayError]             = useState("");

  const openSales = sales
    .filter(s => s.status === "pending" || s.status === "partial")
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  const custName  = sales[0].customer_name;
  const totalOwed = openSales.reduce((s, x) => s + owedByCustomer(x, creditReturns[x.id] || []), 0);

  const handleRecordPayment = async (agent: ShopAgent) => {
    // Close the PIN overlay on any error so the message is actually visible.
    const fail = (msg: string) => { setPayError(msg); setPayProcessing(false); setPayAgent(null); setPayPin(""); };

    if (!isOnline) return fail("Recording a credit payment requires an internet connection. Please reconnect and try again.");
    const payCash  = Math.round(Number(payCashAmount)  || 0);
    const payMpesa = Math.round(Number(payMpesaAmount) || 0);
    const amount   = payCash + payMpesa;
    if (!amount || amount <= 0) return fail("Enter a Cash or M-Pesa payment amount.");
    if (amount > totalOwed + 0.01) return fail(`Amount exceeds total balance of ${fmt(totalOwed)}.`);

    const autoMethod = payCash > 0 && payMpesa > 0 ? "split" : payMpesa > 0 ? "mpesa" : "cash";
    const mpesaRef   = payMpesa > 0 ? payMpesaRef.trim() || null : null;
    const totalCreditAmt  = openSales.reduce((s, x) => s + x.amount, 0);
    const totalPaidBefore = openSales.reduce((s, x) => s + x.amount_paid, 0);

    setPayProcessing(true);
    let remaining = amount, allocCash = 0, allocMpesa = 0;
    const done: string[] = [];

    for (let i = 0; i < openSales.length; i++) {
      if (remaining <= 0.01) break;
      const sale     = openSales[i];
      const saleOwed = owedByCustomer(sale, creditReturns[sale.id] || []);
      const applying = Math.min(remaining, saleOwed);
      const isLast   = i === openSales.length - 1 || remaining - applying <= 0.01;
      const ratio    = amount > 0 ? applying / amount : 0;
      const saleCash  = isLast ? payCash  - allocCash  : Math.round(payCash  * ratio);
      const saleMpesa = isLast ? payMpesa - allocMpesa : Math.round(payMpesa * ratio);
      allocCash += saleCash; allocMpesa += saleMpesa;
      remaining -= applying;

      const { error: insErr } = await supabase.rpc("record_credit_payment", {
        p_credit_sale_id:        sale.id,
        p_shop_id:               shop?.id,
        p_owner_id:              shop?.owner_id,
        p_amount:                applying,
        p_payment_method:        autoMethod,
        p_mpesa_ref:             mpesaRef,
        p_collected_by_agent_id: agent.agent.agent_id,
        p_collected_by_name:     agent.agent.name,
        p_cash_amount:           saleCash,
        p_mpesa_amount:          saleMpesa,
      });
      if (insErr) {
        fail(insErr.message || "Failed to record payment. Try again.");
        if (done.length) onDone(done);   // some sales were already paid: refresh them
        return;
      }
      done.push(sale.id);
    }

    const custPhone = openSales[0]?.customer_phone;
    if (custPhone) {
      supabase.functions.invoke("send-receipt", { body: {
        phone:           custPhone,
        business_name:   shop?.name || "Shop",
        customer_name:   openSales[0].customer_name,
        agent_name:      agent.agent.name,
        message_type:    "credit_payment",
        payment_method:  autoMethod,
        mpesa_ref:       mpesaRef,
        initial_payment: amount,
        paid_so_far:     totalPaidBefore + amount,
        balance_due:     Math.max(0, totalOwed - amount),
        total_amount:    totalCreditAmt,
        items:           [],
      }});
    }

    onDone(done);
    onClose();
  };

  const c   = Math.round(Number(payCashAmount)  || 0);
  const m   = Math.round(Number(payMpesaAmount) || 0);
  const tot = c + m;
  const over = tot > totalOwed + 0.01;
  const balColor = over ? "#f87171" : tot > 0 ? "#34d399" : theme.text.muted;

  return (
    <div style={{ position: "fixed", inset: 0, background: theme.bg.overlay, zIndex: 50, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 16px" }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 20, padding: "24px 20px 28px", width: "100%", maxWidth: 460, display: "flex", flexDirection: "column", gap: 16, animation: "slideUp 0.22s ease", maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 17 }}>Record Payment</div>
            <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2 }}>
              {custName} · {openSales.length} open sale{openSales.length !== 1 ? "s" : ""} · Owes {fmt(totalOwed)}
            </div>
          </div>
          <button onClick={onClose} style={{ background: "transparent", border: "none", color: theme.text.muted, fontSize: 20, cursor: "pointer", padding: "4px 8px" }}>✕</button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <label style={{ color: theme.text.secondary, fontSize: 10, fontFamily: theme.font.mono, textTransform: "uppercase", letterSpacing: "0.07em" }}>
            Payment amounts · Owes {fmt(totalOwed)}
          </label>
          <div>
            <label style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#34d399", display: "block", marginBottom: 4, textTransform: "uppercase" }}>💵 Cash</label>
            <input className="ki" type="text" inputMode="numeric" value={payCashAmount}
              onChange={e => { setPayCashAmount(sanitizeAmount(e.target.value)); setPayError(""); }} placeholder="0" />
            {m > 0 && c === 0 && (
              <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#34d399", opacity: 0.6, marginTop: 3 }}>
                💡 Type {fmt(Math.max(0, totalOwed - m))} to balance
              </div>
            )}
          </div>
          <div>
            <label style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.accent.cyan, display: "block", marginBottom: 4, textTransform: "uppercase" }}>📱 M-Pesa</label>
            <input className="ki" type="text" inputMode="numeric" value={payMpesaAmount}
              onChange={e => { setPayMpesaAmount(sanitizeAmount(e.target.value)); setPayError(""); }} placeholder="0" />
            {c > 0 && m === 0 && (
              <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#06b6d4", opacity: 0.6, marginTop: 3 }}>
                💡 Type {fmt(Math.max(0, totalOwed - c))} to balance
              </div>
            )}
          </div>
          {m > 0 && (
            <div>
              <label style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.accent.cyan, display: "block", marginBottom: 4, textTransform: "uppercase" }}>M-Pesa Ref (optional)</label>
              <input className="ki" value={payMpesaRef} onChange={e => setPayMpesaRef(sanitizeCode(e.target.value, 20))} placeholder="e.g. QHX7K3LM2P" maxLength={20} spellCheck={false} />
            </div>
          )}
          {tot > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 12px", background: over ? "rgba(248,113,113,0.06)" : "rgba(255,255,255,0.03)", border: `1px solid ${over ? "rgba(248,113,113,0.3)" : theme.border.default}`, borderRadius: 9 }}>
              <span style={{ fontSize: 11, fontFamily: theme.font.mono, color: balColor }}>
                {over ? `⚠ KSh ${(tot - totalOwed).toLocaleString()} over` : `${c > 0 && m > 0 ? "⚡ Split" : c > 0 ? "💵 Cash" : "📱 M-Pesa"}`}
              </span>
              <span style={{ fontSize: 13, fontFamily: theme.font.mono, fontWeight: 700, color: balColor }}>{fmt(tot)}</span>
            </div>
          )}
        </div>

        {payError && <div style={{ color: theme.accent.red, fontSize: 11, fontFamily: theme.font.mono, background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, padding: "8px 12px" }}>⚠ {payError}</div>}

        {!payAgent ? (
          <div>
            <label style={{ color: theme.text.secondary, fontSize: 10, fontFamily: theme.font.mono, textTransform: "uppercase", letterSpacing: "0.07em", display: "block", marginBottom: 8 }}>Who is collecting?</label>
            <AgentList agents={agents} onSelect={sa => {
              if (c + m <= 0) { setPayError("Enter a Cash or M-Pesa payment amount first."); return; }
              setPayError("");
              setPayAgent(sa); setPayPin(""); setPayPinError("");
            }} />
          </div>
        ) : (
          <PinModal lockout={lockout} isMobile={isMobile}
            agent={payAgent}
            pin={payPin} setPin={setPayPin}
            pinError={payPinError} setPinError={setPayPinError}
            pinShake={payPinShake} setPinShake={setPayPinShake}
            processing={payProcessing}
            onVerify={handleRecordPayment}
            onClose={() => { setPayAgent(null); setPayPin(""); setPayPinError(""); }}
            title="Confirm Payment"
            subtitle={`${custName} · Collecting ${fmt(totalOwed)}`}
          />
        )}
      </div>
    </div>
  );
}
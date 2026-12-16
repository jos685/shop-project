// features/activity/credit/SendStatementModal.tsx

import { useState } from "react";
import { useTheme } from "../../../context/ThemeContext";
import { useShopAuth } from "../../../context/ShopAuthContext";
import { supabase } from "../../../lib/supabase";
import { normalizeCustomerKey, logCreditReminder } from "../../../lib/creditReminders";
import { fmt } from "../shared/format";
import { getOutstandingItems } from "./CreditMath";
import type { CustomerCreditGroup, TransactionReturn, ProductAttrsMap } from "./types";

export default function SendStatementModal({ group, creditReturns, productAttrs, businessName, onClose }: {
  group: CustomerCreditGroup;
  creditReturns: Record<string, TransactionReturn[]>;
  productAttrs: ProductAttrsMap;
  businessName: string;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const { shop } = useShopAuth();

  const [phone, setPhone]       = useState(group.customer_phone || "");
  const [sending, setSending]   = useState(false);
  const [error, setError]       = useState("");
  const [sent, setSent]         = useState(false);

  const openSales = group.sales.filter(cs => cs.status === "pending" || cs.status === "partial");

  async function handleSendStatement() {
    if (!shop) return;
    const to = phone.trim();
    if (!to) { setError("Please enter a phone number."); return; }

    setSending(true);
    setError("");

    const allItems      = openSales.flatMap(cs => getOutstandingItems(cs, creditReturns, productAttrs));
    const totalAmount   = openSales.reduce((s, cs) => s + cs.amount, 0);
    const totalReturned = openSales.reduce((s, cs) => {
      const returns = creditReturns[cs.id] || [];
      return s + returns.reduce((rs, r) => rs + Number(r.quantity_returned) * Number(r.unit_price), 0);
    }, 0);
    const totalPaid     = openSales.reduce((s, cs) => s + cs.amount_paid, 0);
    const totalRefunded = openSales.reduce((s, cs) => {
      const returns = creditReturns[cs.id] || [];
      return s + returns.reduce((rs, r) => rs + Number(r.refund_cash_amount || 0) + Number(r.refund_mpesa_amount || 0), 0);
    }, 0);
    const balanceDue = Math.max(0, totalAmount - totalReturned - totalPaid + totalRefunded);

    try {
      const { data } = await supabase.functions.invoke("send-receipt", {
        body: {
          phone: to,
          business_name:   businessName || shop.name || "Business",
          agent_name:      openSales[0]?.seller_name ?? "",
          customer_name:   group.customer_name,
          items:           allItems,
          total_amount:    totalAmount,
          payment_method:  "credit",
          initial_payment: totalPaid,
          balance_due:     balanceDue,
          message_type:    openSales.length > 1 ? "credit_statement" : "credit_sale",
        },
      });
      if (data?.sent) {
        logCreditReminder({
          ownerId: shop.owner_id,
          shopId: shop.id,
          source: "shop",
          customerKey: normalizeCustomerKey(group.customer_phone, group.customer_name),
          customerName: group.customer_name,
          customerPhone: group.customer_phone,
          sentTo: to,
          balanceDue,
          saleIds: openSales.map(s => s.id),
          sentByName: openSales[0]?.seller_name ?? null,
        });
        setSent(true);
        setTimeout(onClose, 1500);
      } else {
        setError("Failed to send. Check the phone number and try again.");
      }
    } catch (e: any) {
      setError(e?.message ?? "Unknown error");
    } finally {
      setSending(false);
    }
  }

  // SMS preview
  const allItems = openSales.flatMap(cs => getOutstandingItems(cs, creditReturns, productAttrs));
  const total    = allItems.reduce((s, item) => s + item.total, 0);
  const paid     = openSales.reduce((s, cs) => s + cs.amount_paid, 0);
  const balance  = total - paid;
  const label    = openSales.length > 1 ? "[ CREDIT STATEMENT ]" : "[ CREDIT SALE ]";
  const itemLines = allItems.map(i => `${i.name} x${i.quantity} - ${fmt(i.total)}`).join("\n");
  const preview = [
    `Thank you for choosing ${businessName || shop?.name || "Business"}!`,
    label,
    "────────────",
    itemLines || "(No outstanding items)",
    "────────────",
    `Total: ${fmt(total)}`,
    ...(paid > 0 ? [`${openSales.length > 1 ? "Paid So Far" : "Paid Now"}: ${fmt(paid)}`] : []),
    `Amount to Pay: ${fmt(balance)}`,
    "────────────",
    `Please pay ${fmt(balance)} to clear your balance. Thank you!`,
  ].join("\n");

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", zIndex: 60, display: "flex", alignItems: "flex-end", backdropFilter: "blur(4px)" }}
      onClick={e => { if (e.target === e.currentTarget && !sending) onClose(); }}>
      <div style={{ width: "100%", background: theme.bg.card, borderRadius: "20px 20px 0 0", border: `1px solid ${theme.border.default}`, borderBottom: "none", padding: "20px 18px 40px", display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 17, color: "#c084fc" }}>📱 Send Statement</div>
            <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2 }}>
              {group.customer_name} · {fmt(group.totalOutstanding)} outstanding
            </div>
          </div>
          <button onClick={onClose} disabled={sending}
            style={{ background: "rgba(255,255,255,0.06)", border: `1px solid ${theme.border.default}`, borderRadius: 10, width: 36, height: 36, cursor: "pointer", color: theme.text.muted, fontSize: 18, display: "flex", alignItems: "center", justifyContent: "center", opacity: sending ? 0.4 : 1 }}>
            ×
          </button>
        </div>

        <div style={{ background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 12, padding: "12px 14px" }}>
          <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 8 }}>SMS Preview</div>
          <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.secondary, lineHeight: 1.6, whiteSpace: "pre-line" }}>{preview}</div>
        </div>

        <div>
          <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6 }}>Phone Number</div>
          <input type="tel" value={phone}
            onChange={e => { setPhone(e.target.value); setError(""); }}
            placeholder="e.g. 0712345678" disabled={sending}
            style={{ width: "100%", boxSizing: "border-box", padding: "12px 14px", background: theme.bg.input, border: `1px solid ${error ? "rgba(248,113,113,0.5)" : theme.border.default}`, borderRadius: 12, color: theme.text.primary, fontSize: 15, fontFamily: theme.font.mono, outline: "none" }} />
          <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 5 }}>You can edit this number before sending</div>
        </div>

        {error && (
          <div style={{ padding: "10px 14px", background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.3)", borderRadius: 10, fontSize: 12, fontFamily: theme.font.mono, color: "#f87171" }}>⚠ {error}</div>
        )}
        {sent && (
          <div style={{ padding: "10px 14px", background: "rgba(52,211,153,0.08)", border: "1px solid rgba(52,211,153,0.3)", borderRadius: 10, fontSize: 12, fontFamily: theme.font.mono, color: "#34d399", textAlign: "center" }}>✓ Statement sent successfully</div>
        )}

        <button onClick={handleSendStatement} disabled={!phone.trim() || sending || sent}
          style={{ padding: "14px 20px", background: sent ? "rgba(52,211,153,0.15)" : "rgba(192,132,252,0.15)", border: `1px solid ${sent ? "rgba(52,211,153,0.4)" : "rgba(192,132,252,0.4)"}`, borderRadius: 14, color: sent ? "#34d399" : "#c084fc", fontFamily: theme.font.mono, fontSize: 14, fontWeight: 700, cursor: (!phone.trim() || sending || sent) ? "not-allowed" : "pointer", opacity: (!phone.trim() || sending) ? 0.6 : 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
          {sending
            ? <><span style={{ width: 14, height: 14, border: "2px solid rgba(192,132,252,0.3)", borderTopColor: "#c084fc", borderRadius: "50%", display: "inline-block", animation: "spin 0.7s linear infinite" }} /> Sending...</>
            : sent ? "✓ Sent" : `📱 Send to ${phone.trim() || "..."}`}
        </button>
      </div>
    </div>
  );
}
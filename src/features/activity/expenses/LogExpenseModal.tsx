// features/activity/expenses/LogExpenseModal.tsx
// Mounted only while open, so all of its state resets every time.

import { useState, useEffect } from "react";
import { useTheme } from "../../../context/ThemeContext";
import { useShopAuth } from "../../../context/ShopAuthContext";
import { useNetwork } from "../../../context/NetworkContext";
import { supabase } from "../../../lib/supabase";
import { sanitizeAmount, sanitizeText } from "../../../lib/sanitize";
import { enqueueExpense } from "../../../lib/offlineQueue";
import { fmt, todayLocal } from "../shared/format";
import AgentList from "../shared/AgentList";
import PinModal from "../shared/PinModal";
import type { ShopAgent } from "../shared/types";
import type { PinLockout } from "../shared/usePinLockout";
import type { ExpenseSource } from "./types";

const EXPENSE_SOURCES: { value: ExpenseSource; label: string; icon: string }[] = [
  { value: "shop",  label: "Shop",           icon: "🏪" },
  { value: "owner", label: "Owner's pocket", icon: "👤" },
  { value: "loan",  label: "Loan / credit",  icon: "🏦" },
  { value: "other", label: "Other…",         icon: "✏️" },
];

type Preset = "today" | "week" | "month" | "year" | "custom";

export default function LogExpenseModal({ agents, lockout, isMobile, onClose, onSaved }: {
  agents: ShopAgent[];
  lockout: PinLockout;
  isMobile: boolean;
  onClose: () => void;
  /** Called after an ONLINE save so the list can refresh. */
  onSaved: () => void;
}) {
  const { theme } = useTheme();
  const { shop } = useShopAuth();
  const { isOnline, refreshPendingCount } = useNetwork();

  const [expenseDate, setExpenseDate]       = useState<string>(todayLocal());
  const [expenseEndDate, setExpenseEndDate] = useState<string>(todayLocal());
  const [expDatePreset, setExpDatePreset]   = useState<Preset>("today");
  const [expDesc, setExpDesc]               = useState("");
  const [expCashAmount, setExpCashAmount]   = useState("");
  const [expMpesaAmount, setExpMpesaAmount] = useState("");
  const [expSource, setExpSource]           = useState<ExpenseSource>("shop");
  const [expSourceLabel, setExpSourceLabel] = useState("");
  const [expAgent, setExpAgent]             = useState<ShopAgent | null>(null);
  const [expPin, setExpPin]                 = useState("");
  const [expPinError, setExpPinError]       = useState("");
  const [expPinShake, setExpPinShake]       = useState(false);
  const [expProcessing, setExpProcessing]   = useState(false);
  const [expError, setExpError]             = useState("");
  const [shopCashTotal, setShopCashTotal]   = useState<number | null>(null);
  const [shopMpesaTotal, setShopMpesaTotal] = useState<number | null>(null);

  // Cash / M-Pesa available in the chosen period
  useEffect(() => {
    if (!shop) return;
    setShopCashTotal(null); setShopMpesaTotal(null);
    supabase
      .rpc("get_shop_balance_as_of", {
        p_shop_id: shop.id,
        p_start_date: expenseDate,
        p_end_date: expenseEndDate,
      })
      .then(({ data, error }) => {
        if (error) { console.error("get_shop_balance_as_of error:", error); return; }
        const row = Array.isArray(data) ? data[0] : data;
        setShopCashTotal(Number(row?.cash_available ?? 0));
        setShopMpesaTotal(Number(row?.mpesa_available ?? 0));
      });
  }, [shop, expenseDate, expenseEndDate]);

  const applyExpDatePreset = (preset: Preset) => {
    setExpDatePreset(preset);
    if (preset === "custom") return;

    const today = new Date();
    let start = new Date(today);
    if (preset === "week") start.setDate(today.getDate() - today.getDay());
    else if (preset === "month") start = new Date(today.getFullYear(), today.getMonth(), 1);
    else if (preset === "year") start = new Date(today.getFullYear(), 0, 1);

    const toIso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

    setExpenseDate(toIso(start));
    setExpenseEndDate(toIso(today));
    setExpError("");
  };

  const handleLogExpense = async (agent: ShopAgent) => {
    const expCash  = Math.round(Number(expCashAmount)  || 0);
    const expMpesa = Math.round(Number(expMpesaAmount) || 0);
    const amount   = expCash + expMpesa;
    if (!amount || amount <= 0) { setExpError("Enter a Cash or M-Pesa amount."); return; }
    if (!expDesc.trim()) { setExpError("Describe the expense."); return; }
    if (expSource === "other" && !expSourceLabel.trim()) { setExpError("Please name the source."); return; }

    const autoMethod = expCash > 0 && expMpesa > 0 ? "split" : expMpesa > 0 ? "mpesa" : "cash";

    // Balance check: ONLY shop-funded expenses deduct from shop cash
    if (expSource === "shop") {
      const cashAvail  = shopCashTotal  !== null ? Math.max(0, shopCashTotal)  : null;
      const mpesaAvail = shopMpesaTotal !== null ? Math.max(0, shopMpesaTotal) : null;
      if (cashAvail  !== null && expCash  > cashAvail)  { setExpError(`Cash exceeds available (${fmt(cashAvail)}).`);  return; }
      if (mpesaAvail !== null && expMpesa > mpesaAvail) { setExpError(`M-Pesa exceeds available (${fmt(mpesaAvail)}).`); return; }
    }

    setExpProcessing(true);

    if (!isOnline) {
      enqueueExpense({
        shopId: shop!.id, ownerId: shop!.owner_id, amount,
        description: expDesc.trim(),
        loggedBy: agent.agent.id, loggedByName: agent.agent.name,
        paymentMethod: autoMethod, cashAmount: expCash, mpesaAmount: expMpesa,
        expenseDate, source: expSource,
        sourceLabel: expSource === "other" ? expSourceLabel.trim() : null,
      });
      refreshPendingCount();
      onClose();
      return;
    }

    const { error } = await supabase.rpc("insert_shop_expense", {
      p_shop_id:        shop?.id,
      p_owner_id:       shop?.owner_id,
      p_amount:         amount,
      p_description:    expDesc.trim(),
      p_logged_by:      agent.agent.id,
      p_logged_by_name: agent.agent.name,
      p_payment_method: autoMethod,
      p_cash_amount:    expCash,
      p_mpesa_amount:   expMpesa,
      p_expense_date:   expenseDate,
      p_source:         expSource,
      p_source_label:   expSource === "other" ? expSourceLabel.trim() : null,
    });
    if (error) {
      console.error("insert_shop_expense error:", error.message, error.code, error.details);
      setExpProcessing(false); setExpError("Failed to save expense. Try again."); return;
    }
    onSaved();
    onClose();
  };

  const label = { color: theme.text.secondary, fontSize: 10, fontFamily: theme.font.mono, textTransform: "uppercase" as const, letterSpacing: "0.07em", display: "block", marginBottom: 6 };

  return (
    <div style={{ position: "fixed", inset: 0, background: theme.bg.overlay, zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 16px" }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 20, padding: "24px 20px 28px", width: "100%", maxWidth: 460, display: "flex", flexDirection: "column", gap: 16, animation: "slideUp 0.22s ease", maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 17 }}>Log Expense</div>
            <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2 }}>PIN required to record</div>
          </div>
          <button onClick={onClose} style={{ background: "transparent", border: "none", color: theme.text.muted, fontSize: 20, cursor: "pointer", padding: "4px 8px" }}>✕</button>
        </div>

        {/* ── Paid from ── */}
        <div>
          <label style={label}>Paid from</label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
            {EXPENSE_SOURCES.map(s => {
              const active = expSource === s.value;
              return (
                <button key={s.value} type="button"
                  onClick={() => { setExpSource(s.value); setExpError(""); }}
                  style={{
                    padding: "9px 10px",
                    border: `1px solid ${active ? "rgba(6,182,212,0.6)" : theme.border.default}`,
                    borderRadius: 9,
                    background: active ? "rgba(6,182,212,0.1)" : "transparent",
                    color: active ? theme.accent.cyan : theme.text.muted,
                    fontFamily: theme.font.mono, fontSize: 11, fontWeight: 700,
                    cursor: "pointer", textAlign: "left",
                    display: "flex", alignItems: "center", gap: 6,
                  }}>
                  <span>{s.icon}</span>{s.label}
                </button>
              );
            })}
          </div>
          {expSource === "other" && (
            <input className="ki" value={expSourceLabel}
              onChange={e => { setExpSourceLabel(sanitizeText(e.target.value, 60)); setExpError(""); }}
              placeholder="e.g. Mama Wanjiku SACCO, supplier credit…"
              maxLength={60} style={{ marginTop: 8 }} />
          )}
        </div>

        {/* ── Balance strips (shop) or external banner ── */}
        {(() => {
          if (expSource !== "shop") {
            return (
              <div style={{
                background: "rgba(6,182,212,0.06)", border: "1px solid rgba(6,182,212,0.25)",
                borderRadius: 10, padding: "10px 13px", fontSize: 11, fontFamily: theme.font.mono,
                color: theme.accent.cyan, lineHeight: 1.6,
              }}>
                ℹ️ <strong>Funded externally.</strong> This will be recorded but{" "}
                <strong>not</strong> deducted from shop cash or M-Pesa.
                {expSource === "other" && expSourceLabel && (<> Source: <strong>{expSourceLabel}</strong>.</>)}
              </div>
            );
          }

          const isLoading  = shopCashTotal === null || shopMpesaTotal === null;
          const enteredC   = Math.round(Number(expCashAmount)  || 0);
          const enteredM   = Math.round(Number(expMpesaAmount) || 0);
          const cashAvail  = shopCashTotal  !== null ? Math.max(0, shopCashTotal)  : null;
          const mpesaAvail = shopMpesaTotal !== null ? Math.max(0, shopMpesaTotal) : null;

          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {[
                { icon: "💵", label: "Cash available",   avail: cashAvail,  entered: enteredC },
                { icon: "📱", label: "M-Pesa available", avail: mpesaAvail, entered: enteredM },
              ].map(r => {
                const over = r.avail !== null && r.entered > 0 && r.entered > r.avail;
                return (
                  <div key={r.label} style={{
                    display: "flex", alignItems: "center", justifyContent: "space-between",
                    padding: "9px 13px",
                    background: over ? "rgba(248,113,113,0.07)" : "rgba(255,255,255,0.03)",
                    border: `1px solid ${over ? "rgba(248,113,113,0.3)" : theme.border.default}`,
                    borderRadius: 10,
                  }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                      <span style={{ fontSize: 14 }}>{over ? "⚠️" : r.icon}</span>
                      <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: over ? "#f87171" : theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em" }}>{r.label}</span>
                    </div>
                    {isLoading
                      ? <span style={{ width: 12, height: 12, border: "2px solid rgba(255,255,255,0.15)", borderTopColor: theme.accent.cyan, borderRadius: "50%", display: "inline-block", animation: "spin 0.8s linear infinite" }} />
                      : <span style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 15, color: over ? "#f87171" : (r.avail ?? 0) === 0 ? theme.text.muted : "#34d399" }}>{fmt(r.avail ?? 0)}</span>
                    }
                  </div>
                );
              })}
            </div>
          );
        })()}

        {/* ── Balance period presets ── */}
        <div>
          <label style={label}>Balance period</label>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {([
              { key: "today", label: "Today" },
              { key: "week",  label: "Week"  },
              { key: "month", label: "Month" },
              { key: "year",  label: "Year"  },
            ] as const).map(({ key, label: l }) => {
              const active = expDatePreset === key;
              return (
                <button key={key} type="button" onClick={() => applyExpDatePreset(key)}
                  style={{
                    padding: "6px 12px", borderRadius: 8,
                    border: `1px solid ${active ? "rgba(6,182,212,0.6)" : theme.border.default}`,
                    background: active ? "rgba(6,182,212,0.1)" : "transparent",
                    color: active ? theme.accent.cyan : theme.text.muted,
                    fontFamily: theme.font.mono, fontSize: 11, fontWeight: active ? 700 : 500, cursor: "pointer",
                  }}>
                  {l}
                </button>
              );
            })}
          </div>
          {expDatePreset === "custom" && (
            <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 6, opacity: 0.75 }}>
              Custom range — adjust dates below
            </div>
          )}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <div>
            <label style={label}>Start Date</label>
            <input type="date" className="ki" value={expenseDate} max={todayLocal()}
              onChange={e => {
                setExpenseDate(e.target.value);
                if (expenseEndDate < e.target.value) setExpenseEndDate(e.target.value);
                setExpDatePreset("custom");
                setExpError("");
              }}
              style={{ width: "100%", boxSizing: "border-box" }} />
          </div>
          <div>
            <label style={label}>End Date</label>
            <input type="date" className="ki" value={expenseEndDate} min={expenseDate} max={todayLocal()}
              onChange={e => { setExpenseEndDate(e.target.value); setExpDatePreset("custom"); setExpError(""); }}
              style={{ width: "100%", boxSizing: "border-box" }} />
          </div>
        </div>

        <div>
          <label style={label}>What was it for?</label>
          <textarea className="ki" value={expDesc}
            onChange={e => { setExpDesc(sanitizeText(e.target.value, 200)); setExpError(""); }}
            placeholder="e.g. Lunch for agents, Transport to warehouse..."
            rows={2} maxLength={200} style={{ resize: "none", lineHeight: 1.5 }} />
        </div>

        {/* Amounts: dual fields, method auto-detected */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <label style={{ ...label, marginBottom: 0 }}>How was it paid?</label>
          <div>
            <label style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#34d399", display: "block", marginBottom: 4, textTransform: "uppercase" }}>💵 Cash</label>
            <input className="ki" type="text" inputMode="numeric" value={expCashAmount}
              onChange={e => { setExpCashAmount(sanitizeAmount(e.target.value)); setExpError(""); }} placeholder="0" />
          </div>
          <div>
            <label style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.accent.cyan, display: "block", marginBottom: 4, textTransform: "uppercase" }}>📱 M-Pesa</label>
            <input className="ki" type="text" inputMode="numeric" value={expMpesaAmount}
              onChange={e => { setExpMpesaAmount(sanitizeAmount(e.target.value)); setExpError(""); }} placeholder="0" />
          </div>
          {(() => {
            const c = Math.round(Number(expCashAmount) || 0);
            const m = Math.round(Number(expMpesaAmount) || 0);
            const tot = c + m;
            if (!tot) return null;
            return (
              <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 12px", background: "rgba(255,255,255,0.03)", border: `1px solid ${theme.border.default}`, borderRadius: 9 }}>
                <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>
                  {c > 0 && m > 0 ? "⚡ Split" : c > 0 ? "💵 Cash" : "📱 M-Pesa"}
                </span>
                <span style={{ fontSize: 13, fontFamily: theme.font.mono, fontWeight: 700, color: theme.accent.gold }}>{fmt(tot)}</span>
              </div>
            );
          })()}
        </div>

        {expError && <div style={{ color: theme.accent.red, fontSize: 11, fontFamily: theme.font.mono, background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, padding: "8px 12px" }}>⚠ {expError}</div>}

        {!expAgent ? (
          <div>
            {(() => {
              const amountOk = Math.round(Number(expCashAmount) || 0) + Math.round(Number(expMpesaAmount) || 0) > 0;
              const descOk   = !!expDesc.trim();
              const labelOk  = expSource !== "other" || !!expSourceLabel.trim();
              if (amountOk && descOk && labelOk) return null;
              const msg = !amountOk
                ? "Enter a Cash or M-Pesa amount above."
                : !descOk
                ? "Add a description (what was it for?) above."
                : "Name the source for 'Other' above.";
              return (
                <div style={{ marginBottom: 12, padding: "8px 12px", background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.25)", borderRadius: 8, fontSize: 11, fontFamily: theme.font.mono, color: "#fbbf24", lineHeight: 1.5 }}>
                  ⚠ {msg}
                </div>
              );
            })()}
            <label style={{ ...label, marginBottom: 8 }}>Who is logging this?</label>
            <AgentList agents={agents} onSelect={sa => {
              const c = Math.round(Number(expCashAmount)  || 0);
              const m = Math.round(Number(expMpesaAmount) || 0);
              if (c + m <= 0) { setExpError("Enter a Cash or M-Pesa amount first."); return; }
              if (!expDesc.trim()) { setExpError("Describe the expense first."); return; }
              if (expSource === "other" && !expSourceLabel.trim()) { setExpError("Please name the source."); return; }
              setExpError("");
              setExpAgent(sa); setExpPin(""); setExpPinError("");
            }} />
          </div>
        ) : (
          <PinModal lockout={lockout} isMobile={isMobile}
            agent={expAgent}
            pin={expPin} setPin={setExpPin}
            pinError={expPinError} setPinError={setExpPinError}
            pinShake={expPinShake} setPinShake={setExpPinShake}
            processing={expProcessing}
            onVerify={handleLogExpense}
            onClose={() => { setExpAgent(null); setExpPin(""); setExpPinError(""); }}
            title="Confirm Expense"
            subtitle={`${expAgent.agent.name} · ${fmt(
              Math.round(Number(expCashAmount) || 0) + Math.round(Number(expMpesaAmount) || 0),
            )}`}
          />
        )}
      </div>
    </div>
  );
}
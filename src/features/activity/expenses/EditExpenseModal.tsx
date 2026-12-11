// features/activity/expenses/EditExpenseModal.tsx
// Mounted only while open, so its state resets every time.

import { useState } from "react";
import { useTheme } from "../../../context/ThemeContext";
import { supabase } from "../../../lib/supabase";
import { sanitizeAmount, sanitizeText } from "../../../lib/sanitize";
import PinModal from "../shared/PinModal";
import type { ShopAgent } from "../shared/types";
import type { PinLockout } from "../shared/usePinLockout";
import type { Expense } from "./types";

export default function EditExpenseModal({ expense, agents, lockout, isMobile, onClose, onSaved }: {
  expense: Expense;
  agents: ShopAgent[];
  lockout: PinLockout;
  isMobile: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { theme } = useTheme();

  const [editAmount, setEditAmount]         = useState(String(expense.amount));
  const [editDesc, setEditDesc]             = useState(expense.description);
  const [editAgent, setEditAgent]           = useState<ShopAgent | null>(null);
  const [editPin, setEditPin]               = useState("");
  const [editPinError, setEditPinError]     = useState("");
  const [editPinShake, setEditPinShake]     = useState(false);
  const [editProcessing, setEditProcessing] = useState(false);
  const [editError, setEditError]           = useState("");

  const handleEditExpense = async (agent: ShopAgent) => {
    if (agent.agent.id !== expense.logged_by) {
      setEditPinError(`Only ${expense.logged_by_name} can edit this expense.`);
      setEditPinShake(true); setEditPin("");
      setTimeout(() => setEditPinShake(false), 400);
      return;
    }
    const amount = parseFloat(editAmount);
    if (!amount || amount <= 0) { setEditError("Enter a valid amount."); return; }
    if (!editDesc.trim()) { setEditError("Describe the expense."); return; }
    setEditProcessing(true);
    const { error } = await supabase.rpc("update_shop_expense", {
      p_expense_id:  expense.id,
      p_amount:      amount,
      p_description: editDesc.trim(),
    });
    if (error) { setEditProcessing(false); setEditError("Failed to update expense."); return; }
    onSaved();
    onClose();
  };

  const label = { color: theme.text.secondary, fontSize: 10, fontFamily: theme.font.mono, textTransform: "uppercase" as const, letterSpacing: "0.07em", display: "block", marginBottom: 6 };

  return (
    <div style={{ position: "fixed", inset: 0, background: theme.bg.overlay, zIndex: 50, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 16px" }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 20, padding: "24px 20px 28px", width: "100%", maxWidth: 460, display: "flex", flexDirection: "column", gap: 16, animation: "slideUp 0.22s ease", maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 17 }}>Edit Expense</div>
            <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.accent.red, marginTop: 2 }}>Only {expense.logged_by_name} can edit this</div>
          </div>
          <button onClick={onClose} style={{ background: "transparent", border: "none", color: theme.text.muted, fontSize: 20, cursor: "pointer", padding: "4px 8px" }}>✕</button>
        </div>

        <div>
          <label style={label}>Amount (KSh)</label>
          <input className="ki" type="text" inputMode="numeric" value={editAmount}
            onChange={e => { setEditAmount(sanitizeAmount(e.target.value)); setEditError(""); }}
            placeholder="e.g. 500" />
        </div>

        <div>
          <label style={label}>What was it for?</label>
          <textarea className="ki" value={editDesc}
            onChange={e => { setEditDesc(sanitizeText(e.target.value, 200)); setEditError(""); }}
            placeholder="e.g. Lunch for agents..." rows={2} maxLength={200} style={{ resize: "none", lineHeight: 1.5 }} />
        </div>

        {editError && <div style={{ color: theme.accent.red, fontSize: 11, fontFamily: theme.font.mono, background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, padding: "8px 12px" }}>⚠ {editError}</div>}

        {!editAgent ? (
          <div>
            <label style={{ ...label, marginBottom: 8 }}>Confirm your identity</label>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {agents.map(sa => {
                const isOwner = sa.agent.id === expense.logged_by;
                return (
                  <button key={sa.id} onClick={() => {
                    const a = parseFloat(editAmount);
                    if (!a || a <= 0) { setEditError("Enter a valid amount first."); return; }
                    setEditError("");
                    setEditAgent(sa); setEditPin(""); setEditPinError("");
                  }}
                    style={{ padding: "11px 14px", border: `1px solid ${isOwner ? "rgba(6,182,212,0.3)" : "rgba(255,255,255,0.06)"}`, borderRadius: 11, background: isOwner ? "rgba(6,182,212,0.06)" : "rgba(255,255,255,0.02)", cursor: isOwner ? "pointer" : "not-allowed", display: "flex", alignItems: "center", gap: 12, textAlign: "left", opacity: isOwner ? 1 : 0.35 }}>
                    <div style={{ width: 36, height: 36, borderRadius: "50%", background: "rgba(6,182,212,0.1)", border: "1px solid rgba(6,182,212,0.2)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 14, color: theme.accent.cyan, flexShrink: 0 }}>
                      {sa.agent.avatar || sa.agent.name.charAt(0).toUpperCase()}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: theme.text.primary }}>{sa.agent.name}</div>
                      <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 1 }}>{sa.agent.agent_id}</div>
                    </div>
                    {isOwner && (
                      <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.accent.cyan, background: "rgba(6,182,212,0.1)", border: "1px solid rgba(6,182,212,0.2)", borderRadius: 6, padding: "2px 7px", flexShrink: 0 }}>Owner</div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <PinModal lockout={lockout} isMobile={isMobile}
            agent={editAgent}
            pin={editPin} setPin={setEditPin}
            pinError={editPinError} setPinError={setEditPinError}
            pinShake={editPinShake} setPinShake={setEditPinShake}
            processing={editProcessing}
            onVerify={handleEditExpense}
            onClose={() => { setEditAgent(null); setEditPin(""); setEditPinError(""); }}
            title="Confirm Edit"
            subtitle={expense.logged_by_name
              ? `Editing ${expense.logged_by_name}'s expense`
              : "Enter PIN to confirm"}
          />
        )}
      </div>
    </div>
  );
}
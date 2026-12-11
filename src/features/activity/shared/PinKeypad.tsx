// features/activity/shared/PinKeypad.tsx
//
// The PIN is verified by the server (verifyAgentPin), not compared in the
// browser. Props are unchanged from the previous version, so call sites
// don't need to change.

import { useEffect, useState } from "react";
import { useTheme } from "../../../context/ThemeContext";
import { useShopAuth } from "../../../context/ShopAuthContext";
import type { ShopAgent } from "./types";
import type { PinLockout } from "./usePinLockout";
import { verifyAgentPin } from "./verifyAgentPin";

interface PinKeypadProps {
  selectedAgent: ShopAgent;
  pin: string;
  setPin: (v: string) => void;
  pinError: string;
  setPinError: (v: string) => void;
  pinShake: boolean;
  setPinShake: (v: boolean) => void;
  processing: boolean;
  onVerify: (agent: ShopAgent) => void;
  lockout: PinLockout;
  isMobile: boolean;
}

export default function PinKeypad({
  selectedAgent, pin, setPin, pinError, setPinError,
  pinShake, setPinShake, processing, onVerify, lockout, isMobile,
}: PinKeypadProps) {
  const { theme } = useTheme();
  const { shop } = useShopAuth();
  const [verifying, setVerifying] = useState(false);
  const { maxFails } = lockout;
  const { isLocked: pinIsLocked, fails: pinModalFails, countdown } = lockout.forAgent(selectedAgent.id);
  const busy = processing || verifying;

  const failAndClear = (message: string) => {
    setPinError(message);
    setPinShake(true);
    setTimeout(() => { setPinShake(false); setPin(""); }, 400);
  };

  const handleDigit = async (d: string) => {
    if (pinIsLocked || busy) return;
    if (pin.length >= 4) return;
    const newPin = pin + d;
    setPin(newPin);
    if (newPin.length < 4) return;

    if (!shop) { failAndClear("Shop session missing. Please log in again."); return; }

    setVerifying(true);
    const res = await verifyAgentPin(shop.id, selectedAgent.id, newPin);
    setVerifying(false);

    switch (res.status) {
      case "ok":
        setPinError("");
        lockout.reset(selectedAgent.id);
        onVerify(selectedAgent);
        return;
      case "locked":
        setPin("");
        setPinError("");
        lockout.lockFor(selectedAgent.id, res.retryAfter);
        return;
      case "wrong":
        lockout.recordFail(selectedAgent.id);
        failAndClear("Incorrect PIN. Try again.");
        return;
      case "error":
        failAndClear(res.message);
        return;
    }
  };

  const handleBackspace = () => {
    if (pinIsLocked || busy) return;
    setPin(pin.slice(0, -1));
    setPinError("");
  };

  // Physical keyboard. No deps array on purpose: handlers close over the
  // current `pin`, so we re-bind each render to avoid stale state.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;

      if (e.key === "Escape") {
        e.preventDefault();
        setPin(""); setPinError("");
        return;
      }
      if (e.key === "Backspace") { e.preventDefault(); handleBackspace(); return; }
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); handleDigit(e.key); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
      <style>{`
        @keyframes pin-shake { 0%,100%{transform:translateX(0)} 20%,60%{transform:translateX(-7px)} 40%,80%{transform:translateX(7px)} }
        @keyframes pin-spin  { to{transform:rotate(360deg)} }
        .pin-shake { animation: pin-shake 0.35s ease; }
      `}</style>

      <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.07em", textAlign: "center", marginBottom: 12 }}>
        PIN for {selectedAgent.agent.name}
      </div>

      {pinIsLocked && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.25)", borderRadius: 10, padding: "11px 14px", marginBottom: 12 }}>
          <span style={{ fontSize: 18 }}>🔒</span>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#ef4444", fontFamily: theme.font.mono }}>Too many wrong PINs</div>
            <div style={{ fontSize: 11, color: "#f87171", marginTop: 2, fontFamily: theme.font.mono }}>Try again in {countdown}s</div>
          </div>
        </div>
      )}

      {!pinIsLocked && pinModalFails >= 3 && (
        <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: "#fbbf24", background: "rgba(234,179,8,0.07)", border: "1px solid rgba(234,179,8,0.2)", borderRadius: 8, padding: "8px 12px", marginBottom: 10, textAlign: "center" }}>
          ⚠ {maxFails - pinModalFails} attempt{maxFails - pinModalFails !== 1 ? "s" : ""} left before lockout
        </div>
      )}

      <div className={pinShake ? "pin-shake" : ""} style={{ display: "flex", gap: 10, justifyContent: "center", marginBottom: 14, opacity: pinIsLocked ? 0.35 : 1 }}>
        {[0, 1, 2, 3].map(i => (
          <div key={i} style={{ width: 44, height: 54, border: `2px solid ${i < pin.length ? "rgba(6,182,212,0.5)" : "rgba(255,255,255,0.1)"}`, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "DM Mono, monospace", fontSize: 24, fontWeight: 700, background: i < pin.length ? "rgba(6,182,212,0.08)" : "transparent", transition: "all 0.15s" }}>
            {i < pin.length ? "●" : ""}
          </div>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 8, maxWidth: 280, margin: "0 auto", width: "100%" }}>
        {["1","2","3","4","5","6","7","8","9","","0","⌫"].map(k => (
          <button key={k} disabled={!k || busy || pinIsLocked}
            onClick={() => {
              if (pinIsLocked) return;
              if (k === "⌫") handleBackspace();
              else if (k) handleDigit(k);
            }}
            style={{ height: 50, border: `1px solid ${k ? "rgba(255,255,255,0.1)" : "transparent"}`, borderRadius: 10, background: k ? "rgba(255,255,255,0.04)" : "transparent", color: k === "⌫" ? theme.accent.red : theme.text.primary, fontFamily: "DM Mono, monospace", fontSize: k === "⌫" ? 18 : 20, fontWeight: 600, cursor: (k && !pinIsLocked) ? "pointer" : "default", opacity: pinIsLocked ? 0.35 : 1 }}>
            {k}
          </button>
        ))}
      </div>

      {/* One reserved slot so the modal never resizes while typing */}
      <div style={{ minHeight: 52, marginTop: 10, display: "flex", alignItems: "center", justifyContent: "center" }}>
        {busy ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 14, background: "rgba(255,255,255,0.03)", borderRadius: 10, color: theme.text.muted, fontFamily: theme.font.mono, fontSize: 13, width: "100%" }}>
            <span style={{ width: 14, height: 14, border: "2px solid rgba(255,255,255,0.2)", borderTopColor: "#fff", borderRadius: "50%", display: "inline-block", animation: "pin-spin 0.7s linear infinite" }} />
            {verifying ? "Checking PIN..." : "Saving..."}
          </div>
        ) : pinError && !pinIsLocked ? (
          <div style={{ width: "100%", color: theme.accent.red, fontSize: 11, fontFamily: theme.font.mono, background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 8, padding: "8px 12px", textAlign: "center" }}>
            ⚠ {pinError}
          </div>
        ) : !isMobile && !pinIsLocked ? (
          <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, opacity: 0.75, letterSpacing: "0.02em", textAlign: "center" }}>
            ⌨️ Type digits · ⌫ Backspace · Esc to clear
          </div>
        ) : null}
      </div>
    </div>
  );
}
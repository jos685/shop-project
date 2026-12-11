// features/activity/shared/PinModal.tsx
//
// Mini PIN overlay that sits on top of a parent modal. Wraps PinKeypad.

import { useEffect, useRef } from "react";
import { useTheme } from "../../../context/ThemeContext";
import PinKeypad from "./PinKeypad";
import type { ShopAgent } from "./types";
import type { PinLockout } from "./usePinLockout";

export interface PinModalProps {
  agent: ShopAgent;
  pin: string; setPin: (v: string) => void;
  pinError: string; setPinError: (v: string) => void;
  pinShake: boolean; setPinShake: (v: boolean) => void;
  processing: boolean;
  onVerify: (agent: ShopAgent) => void;
  onClose: () => void;
  lockout: PinLockout;
  isMobile: boolean;
  title?: string;
  subtitle?: string;
}

export default function PinModal({
  agent, pin, setPin, pinError, setPinError, pinShake, setPinShake,
  processing, onVerify, onClose, lockout, isMobile, title, subtitle,
}: PinModalProps) {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);

  // Runs once on open. Blur any focused input in the parent modal so
  // keydown events reach the keypad, then focus our own container.
  useEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) {
      active.blur();
    }
    containerRef.current?.focus();
  }, []);

  return (
    <div
      onClick={e => { if (e.target === e.currentTarget && !processing) onClose(); }}
      style={{
        position: "fixed", inset: 0, zIndex: 60,
        background: theme.bg.overlay,
        display: "flex", alignItems: "center", justifyContent: "center",
        padding: "0 16px",
      }}
    >
      <div
        ref={containerRef}
        tabIndex={-1}
        onClick={e => e.stopPropagation()}
        style={{
          background: theme.bg.card,
          border: `1px solid ${theme.border.default}`,
          borderRadius: 20,
          padding: "24px 20px 28px",
          width: "100%", maxWidth: 460,
          display: "flex", flexDirection: "column", gap: 16,
          maxHeight: "90vh", overflowY: "auto",
          outline: "none",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: isMobile ? 15 : 16 }}>
              {title ?? "Confirm PIN"}
            </div>
            {subtitle && (
              <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {subtitle}
              </div>
            )}
          </div>
          <button
            onClick={onClose}
            disabled={processing}
            aria-label="Cancel"
            style={{
              background: "rgba(255,255,255,0.05)",
              border: `1px solid ${theme.border.default}`,
              borderRadius: 8, width: 30, height: 30,
              color: theme.text.muted, fontSize: 15,
              cursor: processing ? "not-allowed" : "pointer",
              display: "flex", alignItems: "center", justifyContent: "center",
              flexShrink: 0, padding: 0, lineHeight: 1,
              opacity: processing ? 0.5 : 1,
            }}
          >✕</button>
        </div>

        <PinKeypad
          selectedAgent={agent}
          pin={pin} setPin={setPin}
          pinError={pinError} setPinError={setPinError}
          pinShake={pinShake} setPinShake={setPinShake}
          processing={processing}
          onVerify={onVerify}
          lockout={lockout}
          isMobile={isMobile}
        />
      </div>
    </div>
  );
}
import { useState, useEffect } from "react";

export function useHideFlag(key: string) {
  const [hidden, setHidden] = useState<boolean>(() => {
    try { return localStorage.getItem(key) === "true"; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem(key, String(hidden)); } catch {}
  }, [key, hidden]);
  return [hidden, setHidden] as const;
}

export function EyeToggle({ hidden, onToggle, color, label }:
  { hidden: boolean; onToggle: () => void; color: string; label: string }) {
  return (
    <span
      role="button"
      tabIndex={0}
      aria-label={hidden ? `Show ${label}` : `Hide ${label}`}
      aria-pressed={hidden}
      onClick={e => { e.stopPropagation(); onToggle(); }}
      onKeyDown={e => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault(); e.stopPropagation(); onToggle();
        }
      }}
      style={{
        width: 22, height: 22, borderRadius: 6, flexShrink: 0,
        display: "inline-flex", alignItems: "center", justifyContent: "center",
        color, cursor: "pointer", background: `${color}1a`,
      }}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {hidden ? (
          <>
            <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
            <line x1="1" y1="1" x2="23" y2="23" />
          </>
        ) : (
          <>
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
          </>
        )}
      </svg>
    </span>
  );
}
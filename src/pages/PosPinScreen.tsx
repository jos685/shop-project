// src/pages/PosPinScreen.tsx
import { useState, useEffect } from "react";
import { useTheme } from "../context/ThemeContext";
import { useShopAuth } from "../context/ShopAuthContext";
import { useLoginTheme } from "../lib/loginThemes";
import { warmPosPin } from "../lib/posPinAuth";
import { themeVars } from "./LoginShell";
import LoginScene from "./LoginScene";
import "./LoginShell.css";
import "./PosPinScreen.css";

export default function PosPinScreen({ shopName, onCancel }: { shopName: string; onCancel: () => void }) {
  const { theme } = useTheme();
  const look = useLoginTheme();
  const dark = !!look.alwaysDark || theme.isDark;
  const [pin, setPin] = useState("");
  const [error, setError] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const { signInWithPin } = useShopAuth();

  // Wake the PIN server while the person is still typing
  useEffect(() => { warmPosPin(); }, []);

  useEffect(() => {
    if (pin.length === 4 && !loading) submitPin();
  }, [pin]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key >= "0" && e.key <= "9") setPin(prev => prev.length < 4 && !loading ? prev + e.key : prev);
      else if (e.key === "Backspace") setPin(prev => !loading ? prev.slice(0, -1) : prev);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [loading]);

  const submitPin = async () => {
    setLoading(true);
    const authError = await signInWithPin(pin);
    if (authError) {
      setError(true);
      setErrorMessage(authError);
      setPin("");
      setLoading(false);
      setTimeout(() => { setError(false); setErrorMessage(""); }, 2000);
    }
  };

  const press = (btn: string | number) => {
    if (loading || btn === "") return;
    setPin(prev => btn === "<" ? prev.slice(0, -1) : prev.length < 4 ? prev + btn : prev);
  };

  return (
    <div className={`pp-page${dark ? " ls-dark" : ""}`} style={themeVars(look, dark)}>
      <div className="pp-card">
      <div className="pp-art" aria-hidden="true">
        <LoginScene id={look.id} />
        <div className="pp-tagline">
          {look.tagline[0]}
          {look.tagline[1] && <><br />{look.tagline[1]}</>}
          <div className="pp-tagline-sub">QashUp · POS Terminal</div>
        </div>
      </div>

      <div className="pp-main">
      <img className="pp-watermark" src="/Qash.png" alt="" aria-hidden="true" />
      <div className="pp-body">
        <div className="pp-avatar">{shopName ? shopName.substring(0, 2).toUpperCase() : "SH"}</div>
        <div className="pp-eyebrow">{look.icon} {look.title}</div>
        <h2 className="pp-title">Welcome back</h2>
        <p className="pp-shop">{shopName || "Your Shop"}</p>

        <div className="pp-msg" role="alert">{errorMessage}</div>

        <div className="pp-dots-wrap">
          {loading ? (
            <div className="pp-loading">
              <div className="pp-spinner" />
              <span>Opening terminal…</span>
            </div>
          ) : (
            <div className={`pp-dots${error ? " pp-shaking" : ""}`}>
              {[0, 1, 2, 3].map(i => (
                <div key={i} className={`pp-dot${pin.length === i ? " pp-dot-active" : ""}`}>
                  {pin[i] ? "•" : ""}
                </div>
              ))}
            </div>
          )}
        </div>

        <button className="pp-link" disabled={loading} onClick={onCancel}>
          Can't remember? <span>Sign in with password</span>
        </button>

        <div className={`pp-pad${loading ? " pp-pad-off" : ""}`}>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, "", 0, "<"].map((btn, i) => (
            <button
              key={i}
              type="button"
              className="pp-key"
              onClick={() => press(btn)}
              disabled={btn === "" || loading}
              aria-label={btn === "<" ? "Delete" : btn === "" ? undefined : String(btn)}
              style={{ visibility: btn === "" ? "hidden" : "visible" }}
            >
              {btn === "<" ? "⌫" : btn}
            </button>
          ))}
        </div>
      </div>
      </div>
      </div>
    </div>
  );
}

import { useState, useEffect } from "react";
import { useShopAuth } from "../context/ShopAuthContext";
import { useTheme } from "../context/ThemeContext";
import { useNetwork } from "../context/NetworkContext";
import { useLoginSecurity } from "../lib/useLoginSecurity";
import { sanitizeCode, sanitizePassword } from "../lib/sanitize";
import { hasPosPin, getPosPinData } from "../lib/posPinAuth";
import PosPinScreen from "./PosPinScreen";
import LoginShell from "./LoginShell";
import { useLoginTheme } from "../lib/loginThemes";



function describeLoginError(code: string): { message: string; countsAsFailure: boolean } {
  if (code.startsWith("offline_locked:")) {
    return {
      message: `Too many offline attempts. Try again in ${code.split(":")[1]}s.`,
      countsAsFailure: false,
    };
  }
  switch (code) {
    case "offline_no_cache":
      return { message: "No offline data on this device. Connect to the internet and sign in once first.", countsAsFailure: false };
    case "offline_wrong_shop":
      return { message: "This device was last set up for a different shop. Connect to the internet to sign in to this one.", countsAsFailure: false };
    case "offline_wrong_password":
    case "invalid_credentials":
      return { message: "Invalid credentials. Please check your details and try again.", countsAsFailure: true };
    case "system_error":
      return { message: "We couldn't sign you in because of a server problem. Please try again in a moment.", countsAsFailure: false };
    default:
      return { message: "Something went wrong while signing in. Please try again.", countsAsFailure: false };
  }
}

export default function PosLogin() {
  const { login } = useShopAuth();
  const { theme, toggleTheme } = useTheme();
  const { isOnline } = useNetwork();
  const dk = theme.isDark;
  const security = useLoginSecurity();
  const look = useLoginTheme();
  const isDarkForm = look.alwaysDark || dk;

  // PIN saved on this device? Read once, before the first paint, so the PIN
  // screen shows straight away with no flash of the password page.
  const AUTO_OPEN_PIN = true; // false = only show the "Sign in with PIN" button
  const savedPinShop = () => {
    if (!hasPosPin()) return null;
    const data = getPosPinData();
    return data?.shopName || data?.shop?.name || null;
  };
  const [cachedShopName, setCachedShopName] = useState(() => savedPinShop() ?? "");
  const [hasPin,   setHasPin]   = useState(() => !!savedPinShop());
  const [showPin,  setShowPin]  = useState(() => AUTO_OPEN_PIN && !!savedPinShop());

  // Back from the PIN screen to the password page. Re-check storage, because a
  // revoked PIN is removed there and the PIN button should disappear.
  const leavePin = () => {
    const name = savedPinShop();
    setHasPin(!!name);
    if (name) setCachedShopName(name);
    setError("");
    setShowPin(false);
  };

    const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [isInstalled,   setIsInstalled]   = useState(() =>
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as any).standalone === true
  );
  const [showIosHint,   setShowIosHint]   = useState(false);
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);

  useEffect(() => {
    const handler = (e: Event) => { e.preventDefault(); setInstallPrompt(e); };
    const installed = () => { setIsInstalled(true); setInstallPrompt(null); };
    window.addEventListener("beforeinstallprompt", handler);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("beforeinstallprompt", handler);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);

  const handleInstall = async () => {
  if (isIos) { setShowIosHint(h => !h); return; }
  if (!installPrompt) {
    // Brave, Firefox, Safari desktop, or Chrome before prompt fires
    setShowIosHint(h => !h);  // reuse the same hint toggle
    return;
  }
  await installPrompt.prompt();
  const { outcome } = await installPrompt.userChoice;
  if (outcome === "accepted") { setIsInstalled(true); setInstallPrompt(null); }
};

  const [businessCode, setBusinessCode] = useState("");
  const [shopSuffix,   setShopSuffix]   = useState("");
  const [password,     setPassword]     = useState("");
  const [showPw,       setShowPw]       = useState(false);
  const [loading,      setLoading]      = useState(false);
  const [error,        setError]        = useState("");
  const [shake,        setShake]        = useState(false);

  const triggerShake = () => { setShake(true); setTimeout(() => setShake(false), 400); };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (security.isLocked) return;
    if (!security.canAttempt()) return;
    if (!businessCode.trim() || !shopSuffix.trim() || !password.trim()) {
      setError("Please fill in all fields before signing in.");
      triggerShake();
      return;
    }
    setLoading(true);
    setError("");
    const err = await login(businessCode, "SHP-" + shopSuffix.trim().toUpperCase(), password);
    if (err) {
      const { message, countsAsFailure } = describeLoginError(err);
      if (countsAsFailure) security.onFailure();
      setError(message);
      setLoading(false);
      triggerShake();
    } else {
      security.onSuccess();
    }
  };

  const attemptsLeft = Math.max(0, 5 - security.failures);
  const isLocked     = security.isLocked;


  if (showPin) {
  return <PosPinScreen shopName={cachedShopName} onCancel={leavePin} />;
}
  

  return (
    <div className={isDarkForm ? "ls-dark" : undefined}>
      <LoginShell look={look} isDark={isDarkForm}>
        {/* The night theme is always dark, so no toggle there */}
        {!look.alwaysDark && (
          <button
            type="button"
            className="ls-theme-btn"
            onClick={toggleTheme}
            title={dk ? "Switch to light mode" : "Switch to dark mode"}
            aria-label="Toggle theme"
          >
            {dk ? "☀️" : "🌙"}
          </button>
        )}

        <span className="ls-icon">{look.icon}</span>
        <h1 className="ls-title">{look.title}</h1>
        <p className="ls-sub">{look.sub}</p>

        {!isOnline && (
          <div className="ls-note ls-note-error">
            <span>📵</span>
            <div>
              <strong>You're offline</strong><br />
              Sign in with your cached credentials. Sales will queue and sync when connection is restored.
            </div>
          </div>
        )}

        <form onSubmit={handleLogin} noValidate>
          <div className="ls-field">
            <label className="ls-label" htmlFor="biz-code">Business Code</label>
            <input
              id="biz-code"
              className="ls-input"
              value={businessCode}
              onChange={e => { setBusinessCode(sanitizeCode(e.target.value, 24)); setError(""); }}
              placeholder="e.g. ACME-001"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={24}
              disabled={loading || isLocked}
            />
          </div>

          <div className="ls-field">
            <label className="ls-label" htmlFor="shop-id">Shop ID</label>
            <div className="ls-prefix">
              <span>SHP-</span>
              <input
                id="shop-id"
                value={shopSuffix}
                onChange={e => { setShopSuffix(e.target.value.replace(/\D/g, "").slice(0, 4)); setError(""); }}
                placeholder="0001"
                autoComplete="off"
                inputMode="numeric"
                spellCheck={false}
                maxLength={4}
                disabled={loading || isLocked}
              />
            </div>
          </div>

          <div className="ls-field">
            <label className="ls-label" htmlFor="password">Password</label>
            <div className="ls-pw">
              <input
                id="password"
                className="ls-input"
                type={showPw ? "text" : "password"}
                value={password}
                onChange={e => { setPassword(sanitizePassword(e.target.value)); setError(""); }}
                placeholder="Enter your password"
                autoComplete="current-password"
                maxLength={128}
                disabled={loading || isLocked}
              />
              <button
                type="button"
                onClick={() => setShowPw(p => !p)}
                tabIndex={-1}
                aria-label={showPw ? "Hide password" : "Show password"}
                disabled={isLocked}
              >
                  {showPw ? (
                    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
                      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
                      <line x1="1" y1="1" x2="23" y2="23"/>
                    </svg>
                  ) : (
                    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                      <circle cx="12" cy="12" r="3"/>
                    </svg>
                  )}
              </button>
            </div>
          </div>

          {/* Attempt warning — shown after 2+ failures */}
          {security.failures >= 2 && !isLocked && (
            <div className="ls-note ls-note-warn">
              <span>⚠️</span>
              <span>{attemptsLeft} attempt{attemptsLeft !== 1 ? "s" : ""} remaining before a 30-second lockout.</span>
            </div>
          )}

          {error && !isLocked && (
            <div className={`ls-note ls-note-error${shake ? " ls-shake" : ""}`} role="alert">
              <span>⚠️</span>
              <span>{error}</span>
            </div>
          )}

          {isLocked && (
            <div className="ls-note ls-note-error" role="alert">
              <span>🔒</span>
              <div>
                <strong>Too many failed attempts</strong><br />
                Access locked. Try again in {security.countdown}s
              </div>
            </div>
          )}

          <button type="submit" className="ls-btn" disabled={loading || isLocked}>
            {isLocked ? (
              <>Locked — {security.countdown}s</>
            ) : loading ? (
              <><span className="ls-spinner" /> Signing you in…</>
            ) : (
              <>Open My Terminal →</>
            )}
          </button>
        </form>

        {hasPin && (
  <button
    type="button"
    className="ls-btn ls-btn-ghost"
    onClick={() => { setError(""); setShowPin(true); }}
    disabled={loading || isLocked}
  >
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
      <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
    </svg>
    Sign in with PIN
  </button>
)}

        {!isInstalled && (
          <>
            <button type="button" className="ls-btn ls-btn-ghost" onClick={handleInstall}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
              Install
            </button>
            {showIosHint && (
              <div className="ls-note ls-note-info">
                {isIos ? (
                  <span>Tap <strong>Share</strong> in Safari → <strong>Add to Home Screen</strong></span>
                ) : (
                  <span>
                    Tap the <strong>install icon</strong> in your browser's address bar, or open the
                    browser menu (<strong>⋮</strong>) and choose <strong>"Install app"</strong> or{" "}
                    <strong>"Add to Home screen"</strong>.
                  </span>
                )}
              </div>
            )}
          </>
        )}

        <div className="ls-footer">
          <span className="ls-dot" style={{ background: isOnline ? "#4ade80" : "#ef4444" }} />
          {isOnline ? "Secure terminal access · QashUp" : "Offline mode · cached login available"}
        </div>
      </LoginShell>
    </div>
  );
}
import { createContext, useContext, useState, useEffect, useRef, useCallback } from "react";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { cachePosOfflineAuth, verifyPosOfflineCredentialsDetailed,
         cacheOfflinePin, verifyOfflinePin, clearOfflinePin } from "../lib/offlineAuth";
import { supabase, supabaseAnon } from "../lib/supabase";
import type { ShopSession } from "../lib/supabase";
import type { ReactNode } from "react";
import { verifyPosPin } from "../lib/posPinAuth";
import { useIdleTimeout, touchActivity, isIdleExpired } from "../hooks/useIdleTimeout";
import * as Sentry from "@sentry/react";

interface ShopAuthContextType {
  shop: ShopSession | null;
  loading: boolean;
  isOfflineMode: boolean;
  signInWithPin: (pin: string) => Promise<string | null>;
  /** True only when Supabase holds a real session. */
  hasAuthSession: boolean;
  login: (businessCode: string, shopCode: string, password: string) => Promise<string | null>;
  logout: () => void;
  /** Tries to refresh the JWT. Returns true if valid, or if we are just offline. */
  refreshAuthSession: () => Promise<boolean>;
}

const ShopAuthContext = createContext<ShopAuthContextType | null>(null);

const SESSION_KEY    = "pos_shop_session";
const CHECK_INTERVAL = 60 * 1000; // presence heartbeat

const SUPABASE_URL      = import.meta.env.VITE_SUPABASE_URL as string;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

const isLockError = (e: unknown) =>
  e instanceof Error && (e.name === "AbortError" || /lock/i.test(e.message));
 
// fetch never completed: no internet, DNS failure, or our own timeout
const isFetchFailure = (e: any) =>
  !e?.code && /failed to fetch|networkerror|load failed|network request failed|abort|timeout/i
    .test(String(e?.message ?? e));

    const isNetworkProblem = (error: unknown) =>
  !navigator.onLine ||
  isAuthRetryableFetchError(error) ||
  isLockError(error) ||
  (error as any)?.name === "FunctionsFetchError";


export function ShopAuthProvider({ children }: { children: ReactNode }) {
  const [shop, setShop] = useState<ShopSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [isOfflineMode, setIsOfflineMode] = useState(false);
  const [hasAuthSession, setHasAuthSession] = useState(false);
  const sessionTokenRef = useRef<string | null>(null); // used in beforeunload

  // Keep the cached shop name and location current
  useEffect(() => {
    if (!shop?.id || !hasAuthSession) return;
    const shopId = shop.id;

    const refreshShop = async () => {
  if (!navigator.onLine) return;
  try {
    const { data, error } = await supabase
      .from("shops")
      .select("name, location")
      .eq("id", shopId)
      .single();
    if (error || !data) { console.warn("[ShopAuth] shop refresh failed", error); return; }

    setShop(prev => {
      if (!prev || prev.id !== shopId) return prev;
      if (prev.name === data.name && prev.location === data.location) return prev;
      const next = { ...prev, name: data.name, location: data.location };
      localStorage.setItem(SESSION_KEY, JSON.stringify(next));
      return next;
    });
  } catch (e) {
    console.warn("[ShopAuth] shop refresh threw", e);
  }
};

    const onVisible = () => { if (document.visibilityState === "visible") refreshShop(); };

    refreshShop();
    const timer = setInterval(onVisible, CHECK_INTERVAL);
    window.addEventListener("online", refreshShop);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", refreshShop);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [shop?.id, hasAuthSession]);

  // ── Declared first: the effects below depend on these ──
  const clearLastSeen = useCallback((shopId: string) => {
    const token = sessionTokenRef.current ?? SUPABASE_ANON_KEY;
    fetch(`${SUPABASE_URL}/rest/v1/shops?id=eq.${shopId}`, {
      method: "PATCH",
      headers: {
        "Content-Type":  "application/json",
        "apikey":        SUPABASE_ANON_KEY,
        "Authorization": `Bearer ${token}`,
        "Prefer":        "return=minimal",
      },
      body: JSON.stringify({ last_seen: null }),
      keepalive: true,
    }).catch(() => {});
  }, []);

  const lockSession = useCallback(() => {
    setShop(current => {
      if (current) clearLastSeen(current.id);
      return null;
    });
    localStorage.removeItem(SESSION_KEY);
    setIsOfflineMode(false);
  }, [clearLastSeen]);

  const logout = useCallback(() => {
    lockSession();
    supabase.auth.signOut({ scope: "local" }).catch(() => {});
    Object.keys(localStorage).forEach(key => {
      if (key.startsWith("sb-") && key.endsWith("-auth-token")) localStorage.removeItem(key);
    });
  }, [lockSession]);

  const shopIdRef = useRef<string | null>(null);
useEffect(() => { shopIdRef.current = shop?.id ?? null; }, [shop?.id]);

const pingLastSeen = useCallback(async (shopId: string) => {
  if (!navigator.onLine) return;
  try { await supabase.rpc("ping_shop_presence", { p_shop_id: shopId }); } catch {}
}, []);

// heartbeat
useEffect(() => {
  const timer = setInterval(() => {
    const id = shopIdRef.current;
    if (id) pingLastSeen(id);
  }, CHECK_INTERVAL);
  return () => clearInterval(timer);
}, [pingLastSeen]);

  useIdleTimeout(!!shop, lockSession);

  const signInWithPin = async (pin: string): Promise<string | null> => {
  let result: Awaited<ReturnType<typeof verifyPosPin>>;
  try {
    result = await verifyPosPin(pin);
  } catch {
    result = { ok: false, reason: "network" } as any;   // treat a throw as "unreachable"
  }

  if (!result.ok) {
    if (result.reason === "wrong_pin") return `Incorrect passcode. ${result.attemptsLeft} attempts left.`;
    if (result.reason === "revoked") {
      clearOfflinePin();                                // revocation wins as soon as we see it
      return "PIN no longer valid. Please sign in with password.";
    }

    // Server unreachable: fall back to the PIN cached on this device
    const off = await verifyOfflinePin(pin);
    if (off.ok) {
      localStorage.setItem(SESSION_KEY, JSON.stringify(off.session));
      touchActivity();
      setShop(off.session);
      setIsOfflineMode(true);
      return null;
    }
    if (off.reason === "wrong_pin") return `Incorrect passcode. ${off.attemptsLeft} attempts left.`;
    if (off.reason === "locked")    return `Too many attempts. Try again in ${off.secondsLeft}s.`;
    return "Can't reach the server. Sign in once with this PIN while online to enable offline sign-in.";
  }

  const { error } = await supabase.auth.setSession({
    access_token: result.accessToken,
    refresh_token: result.refreshToken,
  });
  if (error) return "Sign in failed. Please try again.";

  const shopSession = { ...result.shop, authProvisioned: true };
  localStorage.setItem(SESSION_KEY, JSON.stringify(shopSession));
  cacheOfflinePin(pin, shopSession).catch(() => {});     // enables offline PIN next time
  touchActivity();
  setShop(shopSession);
  setHasAuthSession(true);
  setIsOfflineMode(false);
  pingLastSeen(shopSession.id);
  return null;
};

  // ── Keep state in step with Supabase auth ──
  useEffect(() => {
    const markProvisioned = () => {
      try {
        const raw = localStorage.getItem(SESSION_KEY);
        if (!raw) return;
        const s = JSON.parse(raw);
        if (!s?.authProvisioned) {
          localStorage.setItem(SESSION_KEY, JSON.stringify({ ...s, authProvisioned: true }));
          setShop(prev => prev ? { ...prev, authProvisioned: true } : prev);
        }
      } catch {}
    };

      supabase.auth.getSession()
    .then(({ data, error }) => {
      if (data.session) {
        setHasAuthSession(true);
        sessionTokenRef.current = data.session.access_token;
        markProvisioned();
        return;
      }
      setHasAuthSession(false);
      if (!localStorage.getItem(SESSION_KEY)) return;
      // Offline: let them keep selling. Online with no session: back to login.
      if (isNetworkProblem(error)) setIsOfflineMode(true);
      else lockSession();
    })
    .catch(() => {
      // Lock stolen or aborted. This is transient, so don't log anyone out.
      // onAuthStateChange will still deliver the real session when it settles.
      if (localStorage.getItem(SESSION_KEY)) setIsOfflineMode(true);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      sessionTokenRef.current = session?.access_token ?? null;

      if (session) {
        setHasAuthSession(true);
        setIsOfflineMode(false);
        markProvisioned();
      } else if (event === "SIGNED_OUT") {
        setHasAuthSession(false);
        if (navigator.onLine) lockSession();
        else setIsOfflineMode(true);
      }
    });
    return () => subscription.unsubscribe();
  }, [lockSession]);

  const refreshingRef = useRef<Promise<boolean> | null>(null);

const refreshAuthSession = useCallback((): Promise<boolean> => {
  if (refreshingRef.current) return refreshingRef.current;

  const p = (async () => {
    try {
      const { data, error } = await supabase.auth.getSession();
      if (data.session) {
        setHasAuthSession(true);
        setIsOfflineMode(false);
        return true;
      }
      if (error && isNetworkProblem(error)) return true; // just offline
      setHasAuthSession(false);
      lockSession();
      return false;
    } catch {
      return true; // lock stolen / aborted: transient, don't log out
    } finally {
      refreshingRef.current = null;
    }
  })();

  refreshingRef.current = p;
  return p;
}, [lockSession]);

  // Refresh when the network returns or the tab becomes visible
  useEffect(() => {
    const handleOnline = () => { refreshAuthSession(); };
    const handleVisible = () => {
      if (document.visibilityState === "visible" && navigator.onLine) refreshAuthSession();
    };
    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisible);
    return () => {
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisible);
    };
  }, [refreshAuthSession]);

  // Clear last_seen when the tab closes
  useEffect(() => {
    if (!shop) return;
    const handleBeforeUnload = () => clearLastSeen(shop.id);
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [shop, clearLastSeen]);


  // Restore the shop from localStorage on load
  useEffect(() => {
    try {
      const stored = localStorage.getItem(SESSION_KEY);
      if (stored) {
        const session = JSON.parse(stored);
        if (session?.owner_id && !isIdleExpired()) { setShop(session); pingLastSeen(session.id); }
        else localStorage.removeItem(SESSION_KEY);
      }
    } catch (err) {
      console.warn("Failed to restore session from localStorage:", err);
      localStorage.removeItem(SESSION_KEY);
    }
    setLoading(false);
  }, [pingLastSeen]);

  const login = async (
    businessCode: string,
    shopCode: string,
    password: string
  ): Promise<string | null> => {
    
  const tryOffline = async (): Promise<string | null> => {
  const result = await verifyPosOfflineCredentialsDetailed(
    businessCode.trim(), shopCode.trim(), password.trim()
  );
  if (!result.ok) {
    switch (result.reason) {
      case "wrong_password": return "offline_wrong_password";
      case "wrong_shop":     return "offline_wrong_shop";
      case "locked":         return `offline_locked:${result.secondsLeft}`;
      default:               return "offline_no_cache";
    }
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(result.session));
  touchActivity();
  setShop(result.session);
  setIsOfflineMode(true);
  return null;
};

   if (!navigator.onLine) return tryOffline();

try {
  const { data, error } = await supabaseAnon
    .rpc("pos_login", {
      p_business_code: businessCode.trim().toUpperCase(),
      p_shop_code:     shopCode.trim().toUpperCase(),
      p_password:      password.trim(),
    })
    .abortSignal(AbortSignal.timeout(8000));

  if (error) {
    if (!navigator.onLine || isFetchFailure(error)) return tryOffline();
    return error.message;
  }
  if (data?.error) return data.error;


      const session: ShopSession = {
        id:        data.id,
        shop_code: data.shop_code,
        name:      data.name,
        location:  data.location,
        owner_id:  data.owner_id,
      };

      // A real Supabase session is needed so RLS (auth.uid() = shop.id) passes
      const shopEmail = `${shopCode.trim().toLowerCase()}@${businessCode.trim().toLowerCase()}.pos`;

      const ensureShopAuth = async (): Promise<{ message: string } | null> => {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: shopEmail,
          password: password.trim(),
        });
        if (signInErr && isAuthRetryableFetchError(signInErr)) throw signInErr;

        if (!signInErr) {
          const { data: { user } } = await supabase.auth.getUser();
          if (user?.id === session.id) return null;
          console.warn("[ShopAuth] UUID mismatch. Got:", user?.id, "Expected:", session.id);
          await supabase.auth.signOut();
        } else {
          console.warn("[ShopAuth] Sign-in failed, will provision:", signInErr.message);
        }

        const { data: provData, error: provErr } = await supabase.functions.invoke("pos-provision-auth", {
          body: {
            business_code: businessCode.trim(),
            shop_code:     shopCode.trim(),
            password:      password.trim(),
          },
        });
        if (provErr && (provErr as any).name === "FunctionsFetchError") throw provErr;
        if (!provData?.success) return { message: provData?.error ?? "Auth provisioning failed" };

        const { error: retryErr } = await supabase.auth.signInWithPassword({
          email: shopEmail,
          password: password.trim(),
        });
        if (retryErr) return { message: retryErr.message };

        const { data: { user: finalUser } } = await supabase.auth.getUser();
        if (!finalUser || finalUser.id !== session.id) {
          return { message: "Auth user still has wrong UUID after provisioning" };
        }
        return null;
      };

      const authErr = await ensureShopAuth();
      if (authErr) {
        if (!navigator.onLine) return tryOffline();
        console.error("[ShopAuth] auth setup failed:", authErr.message);
        Sentry.captureMessage(`Login auth setup failed: ${authErr.message}`, "error");
        return "system_error";
      }

      const fullSession = { ...session, authProvisioned: true };
      localStorage.setItem(SESSION_KEY, JSON.stringify(fullSession));

      // A cache failure must never block a successful login
      try {
        await cachePosOfflineAuth(businessCode.trim(), shopCode.trim(), password.trim(), fullSession);
      } catch (e) {
        console.warn("[ShopAuth] couldn't cache offline credentials", e);
      }

      touchActivity();
      setShop(fullSession);
      setIsOfflineMode(false);
      pingLastSeen(session.id);
      return null;
      } catch (e) {
        if (isNetworkProblem(e) || isFetchFailure(e)) return tryOffline();
        console.error("[ShopAuth] login failed unexpectedly", e);
        Sentry.captureException(e);
        return "unexpected_error";
      }
  };

  return (
    <ShopAuthContext.Provider value={{ shop, loading, isOfflineMode, hasAuthSession, login, logout, refreshAuthSession, signInWithPin }}>
      {children}
    </ShopAuthContext.Provider>
  );
}

export function useShopAuth() {
  const ctx = useContext(ShopAuthContext);
  if (!ctx) throw new Error("useShopAuth must be used within ShopAuthProvider");
  return ctx;
}
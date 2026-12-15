import { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import { getQueue, getMiscQueue, syncAll } from "../lib/offlineQueue";
import { supabase } from "../lib/supabase";

const SUPABASE_URL      = import.meta.env.VITE_SUPABASE_URL as string;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

// A real request. Any HTTP response, even an error one, means the server is reachable.
async function probeConnection(timeoutMs = 4000): Promise<boolean> {
  if (!navigator.onLine) return false;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    await fetch(`${SUPABASE_URL}/auth/v1/health`, {
      cache: "no-store", signal: ctrl.signal, headers: { apikey: SUPABASE_ANON_KEY },
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

const totalPending = () => getQueue().length + getMiscQueue().length;

interface NetworkContextValue {
  isOnline: boolean;
  pendingCount: number;
  refreshPendingCount: () => void;
  checkConnection: (immediate?: boolean) => Promise<boolean>;
}

const NetworkContext = createContext<NetworkContextValue>({
  isOnline: navigator.onLine,
  pendingCount: 0,
  refreshPendingCount: () => {},
  checkConnection: async () => navigator.onLine,
});

export function useNetwork() {
  return useContext(NetworkContext);
}

type ToastType = "offline" | "online" | "synced" | "sync_error";

interface Toast { id: number; message: string; type: ToastType }

export function NetworkProvider({ children }: { children: React.ReactNode }) {
  const [isOnline, setIsOnline]       = useState(navigator.onLine);
  const [pendingCount, setPendingCount] = useState(totalPending);
  const [toasts, setToasts]           = useState<Toast[]>([]);
  const toastId  = useRef(0);
  const syncing  = useRef(false);

  const refreshPendingCount = useCallback(() => {
    setPendingCount(totalPending());
  }, []);

  const addToast = useCallback((message: string, type: ToastType) => {
    const id = ++toastId.current;
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 4500);
  }, []);

  const runSync = useCallback(async () => {
    if (syncing.current || totalPending() === 0) return;
    syncing.current = true;
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return; // keep the queue for later

      // Only this shop's items. The auth user id equals the shop id.
      const { synced, failed } = await syncAll(data.session.user.id);
      if (synced > 0 && failed === 0) {
        addToast(`${synced} queued item${synced > 1 ? "s" : ""} synced successfully.`, "synced");
      } else if (synced > 0) {
        addToast(`${synced} synced · ${failed} failed, will retry.`, "sync_error");
      } else if (failed > 0) {
        addToast(`${failed} item${failed > 1 ? "s" : ""} failed to sync — will retry on reconnect.`, "sync_error");
      }
    } finally {
      syncing.current = false;
      refreshPendingCount();
    }
  }, [addToast, refreshPendingCount]);

  useEffect(() => {
  const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") setTimeout(runSync, 0);
  });
  return () => subscription.unsubscribe();
}, [runSync]);


  // Sync on mount if already online with pending items (handles page reload / tab switch)
  useEffect(() => {
    if (navigator.onLine && totalPending() > 0) {
      runSync();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const failsRef  = useRef(0);
const onlineRef = useRef(navigator.onLine);

const applyStatus = useCallback((online: boolean) => {
  if (online === onlineRef.current) return;
  onlineRef.current = online;
  setIsOnline(online);
  if (online) {
    addToast("Connection restored.", "online");
    setTimeout(runSync, 1500);   // let the JWT refresh first, as before
  } else {
    addToast("You're offline — sales will be queued.", "offline");
  }
}, [addToast, runSync]);

// Two failed probes in a row are needed to go offline, so one blip doesn't flap the UI
const checkConnection = useCallback(async (immediate = false) => {
  const ok = await probeConnection();
  if (ok) {
    failsRef.current = 0;
    applyStatus(true);
  } else {
    failsRef.current += 1;
    if (immediate || failsRef.current >= 2 || !navigator.onLine) applyStatus(false);
  }
  return ok;
}, [applyStatus]);

useEffect(() => {
  const onOnline  = () => { checkConnection(); };
  const onOffline = () => { failsRef.current = 2; applyStatus(false); };
  const onVisible = () => { if (document.visibilityState === "visible") checkConnection(); };

  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  document.addEventListener("visibilitychange", onVisible);

  checkConnection(true);                                   // correct the initial state
  const timer = setInterval(() => {
    if (document.visibilityState === "visible") checkConnection();
  }, 20_000);

  return () => {
    window.removeEventListener("online", onOnline);
    window.removeEventListener("offline", onOffline);
    document.removeEventListener("visibilitychange", onVisible);
    clearInterval(timer);
  };
}, [checkConnection, applyStatus]);

// Retry failed syncs while online
useEffect(() => {
  if (!isOnline || pendingCount === 0) return;
  const t = setInterval(runSync, 30_000);
  return () => clearInterval(t);
}, [isOnline, pendingCount, runSync]);


  return (
    <NetworkContext.Provider value={{ isOnline, pendingCount, refreshPendingCount, checkConnection }}>
      {children}
      {toasts.length > 0 && (
        <div style={{
          position: "fixed", top: 16, left: "50%", transform: "translateX(-50%)",
          zIndex: 99999, display: "flex", flexDirection: "column", gap: 8,
          alignItems: "center", pointerEvents: "none",
        }}>
          {toasts.map(t => <NetworkToast key={t.id} toast={t} />)}
        </div>
      )}
    </NetworkContext.Provider>
  );
}

function NetworkToast({ toast }: { toast: Toast }) {
  const bg: Record<ToastType, string> = {
    offline:    "#dc2626",
    online:     "#16a34a",
    synced:     "#0891b2",
    sync_error: "#d97706",
  };
  const icon: Record<ToastType, string> = {
    offline:    "⚡",
    online:     "✓",
    synced:     "↑",
    sync_error: "⚠",
  };
  return (
    <div style={{
      background:  bg[toast.type],
      color:       "#fff",
      padding:     "10px 18px",
      borderRadius: 12,
      fontSize:    13,
      fontWeight:  600,
      fontFamily:  "monospace",
      boxShadow:   "0 4px 20px rgba(0,0,0,0.3)",
      display:     "flex",
      alignItems:  "center",
      gap:         8,
      whiteSpace:  "nowrap",
      animation:   "netToastIn 0.25s ease both",
    }}>
      <span>{icon[toast.type]}</span>
      {toast.message}
      <style>{`@keyframes netToastIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:translateY(0)}}`}</style>
    </div>
  );
}
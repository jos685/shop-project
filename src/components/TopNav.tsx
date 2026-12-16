// components/TopNav.tsx — global top navigation bar (all authenticated pages)

import { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useShopAuth } from "../context/ShopAuthContext";
import { useTheme } from "../context/ThemeContext";
import { supabase } from "../lib/supabase";

function useWindowWidth() {
  const [w, setW] = useState(window.innerWidth);
  useEffect(() => {
    const h = () => setW(window.innerWidth);
    window.addEventListener("resize", h);
    return () => window.removeEventListener("resize", h);
  }, []);
  return w;
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

function greetingEmoji() {
  const h = new Date().getHours();
  return h < 12 ? "☀️" : h < 17 ? "👋" : "🌙";
}

function fmtAmt(n: number) {
  return `KSh ${n.toLocaleString()}`;
}

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1)   return "just now";
  if (m < 60)  return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24)  return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export const TOP_NAV_HEIGHT = 58;

// ── Notification types ────────────────────────────────────────
type NotifType = "product_assigned" | "stock_updated" | "request_replied" | "tx_flagged";

interface ShopNotif {
  id:        string;
  type:      NotifType;
  title:     string;
  body:      string;
  timestamp: string;
}

const NOTIF_META: Record<NotifType, { icon: string; color: string; bg: string; border: string }> = {
  product_assigned: { icon: "📦", color: "#34d399", bg: "rgba(52,211,153,0.1)",  border: "rgba(52,211,153,0.25)"  },
  stock_updated:    { icon: "🔄", color: "#60a5fa", bg: "rgba(96,165,250,0.1)",  border: "rgba(96,165,250,0.25)"  },
  request_replied:  { icon: "💬", color: "#a78bfa", bg: "rgba(167,139,250,0.1)", border: "rgba(167,139,250,0.25)" },
  tx_flagged:       { icon: "⚠️", color: "#fbbf24", bg: "rgba(251,191,36,0.1)",  border: "rgba(251,191,36,0.25)"  },
};

// ── "Seen" marker ─────────────────────────────────────────────
// Stored per shop on this device. It holds a SERVER timestamp (the newest
// notification the person has actually seen), never the phone's own clock,
// so a phone with a wrong clock can't make old items look new again.
const seenKey = (shopId: string) => `pos_notif_seen_${shopId}`;

function getLastSeen(shopId: string): string {
  try {
    const v = localStorage.getItem(seenKey(shopId));
    if (v) return v;
    // First time on this device: start from now instead of treating the
    // shop's entire history as "new" (that is where big counts like 25 came from).
    const now = new Date().toISOString();
    localStorage.setItem(seenKey(shopId), now);
    return now;
  } catch {
    return new Date().toISOString();
  }
}

function markSeen(shopId: string, list: { timestamp: string }[]) {
  const stamps = list.map(n => n.timestamp).filter(Boolean);
  if (stamps.length === 0) return;
  const newest = stamps.reduce((a, b) => (new Date(b).getTime() > new Date(a).getTime() ? b : a));
  try {
    const cur = localStorage.getItem(seenKey(shopId));
    if (!cur || new Date(newest).getTime() >= new Date(cur).getTime()) {
      localStorage.setItem(seenKey(shopId), newest);
    }
  } catch { /* storage unavailable */ }
}

export default function TopNav() {
  const { shop, logout }      = useShopAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate              = useNavigate();
  const width                 = useWindowWidth();
  const isMobile              = width < 640;
  const isTablet              = width >= 640 && width < 1024;
  // Below 1024px the less-used buttons live in the avatar menu
  const compact               = width < 1024;

  const [time,        setTime]        = useState(new Date());
  const [showLogout,  setShowLogout]  = useState(false);
  const [lowStockCount, setLowStockCount] = useState(0);   // the ⚠ pill, links to /pos/info
  const [pendingCount,  setPendingCount]  = useState(0);   // requests waiting for the owner
  const [menuOpen,      setMenuOpen]      = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Guard against stray touch events propagating from the login screen.
  const [logoutReady, setLogoutReady] = useState(false);
  useEffect(() => {
    setShowLogout(false);
    setLogoutReady(false);
    const t = setTimeout(() => setLogoutReady(true), 700);
    return () => clearTimeout(t);
  }, [shop?.id]);

  // ── Notification bell state ───────────────────────────────────
  const [displayNotifs, setDisplayNotifs] = useState<ShopNotif[]>([]);
  const [unreadCount,   setUnreadCount]   = useState(0);
  const [panelOpen,     setPanelOpen]     = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const menuRef  = useRef<HTMLDivElement>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    const stored = localStorage.getItem("shop_notif_sound_enabled");
    return stored === null ? true : stored === "true";
  });
  const audioCtxRef     = useRef<AudioContext | null>(null);
  const prevNotifIdsRef = useRef<Set<string> | null>(null); // null = haven't fetched yet
  const panelOpenRef    = useRef(false);
  const displayRef      = useRef<ShopNotif[]>([]);
  displayRef.current    = displayNotifs;
  useEffect(() => { panelOpenRef.current = panelOpen; }, [panelOpen]);
  
  const toggleSound = () => {
    setSoundEnabled(prev => {
      localStorage.setItem("shop_notif_sound_enabled", String(!prev));
      return !prev;
    });
  };
  
  const playChime = useCallback(() => {
    if (!soundEnabled) return;
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      // A backgrounded/interrupted tab can leave the context "closed" — that's
      // terminal, it will never resume, so a fresh context has to be made or
      // the chime silently stops firing forever after the first interruption.
      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        audioCtxRef.current = new Ctx();
      }
      const ctx = audioCtxRef.current;

      const fire = () => {
        const now = ctx.currentTime; // recompute AFTER we know ctx is running
        [880, 1320].forEach((freq, i) => {
          const osc  = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.value = freq;
          const start = now + i * 0.12;
          gain.gain.setValueAtTime(0, start);
          gain.gain.linearRampToValueAtTime(0.25, start + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(start);
          osc.stop(start + 0.3);
        });
      };
  
      if (ctx.state === "running") {
        fire();
      } else {
        // suspended / interrupted (iOS) — wait for it to actually resume first
        ctx.resume().then(fire).catch(() => {});
      }
    } catch { /* audio blocked or unsupported — fail silently */ }
  }, [soundEnabled]);
  // fetchNotifications is long-lived, so it calls the chime through a ref
  // (otherwise it keeps playing with the mute setting from when it was created)
  const playChimeRef = useRef(playChime);
  playChimeRef.current = playChime;

  useEffect(() => {
    const unlock = () => {
      try {
        const Ctx = window.AudioContext || (window as any).webkitAudioContext;
        if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
          audioCtxRef.current = new Ctx();
        }
        if (audioCtxRef.current.state === "suspended") audioCtxRef.current.resume();
      } catch { /* ignore */ }
    };
    // Not removed after first fire — every browser tap re-arms/resumes the
    // context, which matters because mobile browsers can re-suspend or close
    // it after the tab is backgrounded, and that's when the chime used to go
    // silent for good.
    document.addEventListener("click", unlock);
    document.addEventListener("touchstart", unlock);

    // Re-resume when the tab regains visibility — some browsers suspend the
    // context on backgrounding without firing any interaction event first.
    const onVisible = () => { if (document.visibilityState === "visible") unlock(); };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      document.removeEventListener("click", unlock);
      document.removeEventListener("touchstart", unlock);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Clock tick
  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Lightweight alert fetch — low stock + pending requests
  const fetchAlerts = useCallback(async () => {
    if (!shop?.id || !navigator.onLine) return;
    const [allocRes, reqRes] = await Promise.all([
      supabase.from("shop_allocations")
        .select("remaining, allocated", { count: "exact", head: false })
        .eq("shop_id", shop.id),
      supabase.rpc("get_shop_requests", { p_shop_id: shop.id }),
    ]);
    const lowStock = (allocRes.data ?? []).filter(
      (a: { remaining: number; allocated: number }) =>
        a.allocated > 0 && a.remaining / a.allocated < 0.2
    ).length;
    const pendingRequests = (reqRes.data ?? []).filter(
      (r: { status: string }) => r.status === "pending"
    ).length;
    setLowStockCount(lowStock);
    setPendingCount(pendingRequests);
  }, [shop?.id]);

  useEffect(() => { fetchAlerts(); }, [fetchAlerts]);

  // ── Notification fetch ────────────────────────────────────────
  const fetchNotifications = useCallback(async () => {
    if (!shop?.id || !navigator.onLine) return;
    const lastSeen = getLastSeen(shop.id);

    const [allocRes, reqRes, txRes] = await Promise.all([
      supabase
        .from("shop_allocations")
        .select("id, allocated, remaining, updated_at, created_at, product_id")
        .eq("shop_id", shop.id)
        .gt("updated_at", lastSeen),
      supabase.rpc("get_shop_requests", { p_shop_id: shop.id }),
      supabase
      .from("shop_transactions")
      .select("id, product_name, amount, created_at, status")
      .eq("shop_id", shop.id)
      .eq("status", "review")
      .gt("created_at", lastSeen),
    ]);

    // Resolve product names for allocations
    const productIds = [...new Set((allocRes.data ?? []).map((a: any) => a.product_id))].filter(Boolean);
    let productMap: Record<string, string> = {};
    if (productIds.length > 0) {
      const { data: prods } = await supabase
        .from("products")
        .select("id, name")
        .in("id", productIds as string[]);
      productMap = Object.fromEntries((prods ?? []).map((p: any) => [p.id, p.name]));
    }

    const notifs: ShopNotif[] = [];

    // A sale only ever decrements `remaining` — the owner is the only one who
    // ever changes `allocated` (assigning or editing a shop's stock grant).
    // Compare against a locally-cached snapshot to tell the two apart, since
    // `remaining` changes on every sale and can't be used on its own.
    const snapshotKey = `pos_alloc_snapshot_${shop.id}`;
    let snapshot: Record<string, number> = {};
    try { snapshot = JSON.parse(localStorage.getItem(snapshotKey) ?? "{}"); } catch { /* corrupt cache, ignore */ }

    (allocRes.data ?? []).forEach((a: any) => {
      const productName = productMap[a.product_id] ?? "product";
      const isNew = a.created_at > lastSeen;
      const prevAllocated = snapshot[a.id];
      const ownerChangedAllocation = prevAllocated !== undefined && prevAllocated !== a.allocated;

      if (isNew) {
        notifs.push({
          id:        `alloc-${a.id}`,
          type:      "product_assigned",
          title:     "Stock Assigned",
          body:      `Owner assigned ${a.allocated} units of ${productName} to your shop`,
          timestamp: a.created_at,
        });
      } else if (ownerChangedAllocation) {
        notifs.push({
          id:        `alloc-${a.id}`,
          type:      "stock_updated",
          title:     "Stock Updated",
          body:      `Owner updated ${productName} allocation — ${a.remaining} units remaining`,
          timestamp: a.updated_at,
        });
      }
      // else: only `remaining` moved (a sale) — not owner-driven, skip.

      snapshot[a.id] = a.allocated;
    });

    try { localStorage.setItem(snapshotKey, JSON.stringify(snapshot)); } catch { /* storage full/unavailable, ignore */ }

    // Request replies (approved / rejected since lastSeen)
    (reqRes.data ?? [])
      .filter((r: any) =>
        (r.status === "approved" || r.status === "rejected") &&
        r.updated_at > lastSeen
      )
      .forEach((r: any) => {
        const label = r.type?.replace(/_/g, " ") ?? "request";
        notifs.push({
          id:        `req-${r.id}`,
          type:      "request_replied",
          title:     r.status === "approved" ? "Request Approved ✓" : "Request Rejected",
          body:      r.owner_reply
            ? `Owner: "${r.owner_reply}"`
            : `Your ${label} was ${r.status}`,
          timestamp: r.updated_at,
        });
      });

    // Flagged transactions
    (txRes.data ?? []).forEach((t: any) => {
      notifs.push({
        id:        `flag-${t.id}`,
        type:      "tx_flagged",
        title:     "Transaction Flagged",
        body:      `${t.product_name ?? "A transaction"} (${fmtAmt(t.amount)}) was flagged for review`,
        timestamp: t.created_at,
      });
    });

    notifs.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    // Play chime if there are new notifications since last fetch
    if (prevNotifIdsRef.current) {  
    const hasNew = notifs.some(n => !prevNotifIdsRef.current!.has(n.id));
    if (hasNew) playChimeRef.current();
    }
    prevNotifIdsRef.current = new Set(notifs.map(n => n.id));

    if (panelOpenRef.current) {
      // The panel is open: add anything new, but never replace the list the person is reading
      setDisplayNotifs(prev => {
        const have = new Set(prev.map(n => n.id));
        const added = notifs.filter(n => !have.has(n.id));
        return added.length ? [...added, ...prev] : prev;
      });
    } else {
      setDisplayNotifs(notifs);
      setUnreadCount(notifs.length);
    }
  }, [shop?.id]);
  // Fetch on mount, then react to realtime changes instead of waiting on a
  // slow poll — this is what made the chime lag by minutes. A long interval
  // stays only as a fallback in case a realtime event is ever missed
  // (reconnect gaps, dropped socket, etc).
  useEffect(() => {
    fetchNotifications();
    const t = setInterval(fetchNotifications, 5 * 60_000);
    return () => clearInterval(t);
  }, [fetchNotifications]);

  useEffect(() => {
    if (!shop?.id) return;
    const ch = supabase
      .channel(`shop-notifs-${shop.id}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "shop_allocations", filter: `shop_id=eq.${shop.id}` }, () => fetchNotifications())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "shop_allocations", filter: `shop_id=eq.${shop.id}` }, () => fetchNotifications())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "shop_requests",    filter: `shop_id=eq.${shop.id}` }, () => fetchNotifications())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "shop_transactions", filter: `shop_id=eq.${shop.id}` }, () => fetchNotifications())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "shop_transactions", filter: `shop_id=eq.${shop.id}` }, () => fetchNotifications())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [shop?.id, fetchNotifications]);

  // Closing the panel marks everything shown in it as seen, then clears it
  const closePanel = useCallback(() => {
    if (shop?.id) markSeen(shop.id, displayRef.current);
    setPanelOpen(false);
    setDisplayNotifs([]);
  }, [shop?.id]);

  // Close panel on outside click
  useEffect(() => {
    if (!panelOpen) return;
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) closePanel();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [panelOpen, closePanel]);

  const handleBellClick = () => {
    setMenuOpen(false);
    if (!panelOpen) {
      setPanelOpen(true);
      setUnreadCount(0);
      // Mark what is on screen as seen. Anything that arrives after this
      // stays unread, which "now" could not guarantee.
      if (shop?.id) markSeen(shop.id, displayRef.current);
    } else {
      closePanel();
    }
  };

  const handleRefresh = useCallback(() => {
    if (refreshing) return;
    setRefreshing(true);

    // Two-stage yield: requestAnimationFrame lets React commit the
    // `refreshing=true` render, then the short setTimeout gives the browser
    // one paint cycle to actually draw the spin before we block the main
    // thread with the unload sequence. Without this, reload() fires before
    // the spinner is ever visible — which is what felt like "lag".
    requestAnimationFrame(() => {
      setTimeout(() => {
        // `replace` swaps the history entry instead of pushing a new one, so
        // spamming refresh doesn't litter the back stack. The cache-bust
        // query is only needed in dev (Vite's module cache); strip it if
        // you'd rather keep clean URLs.
        const url = new URL(window.location.href);
        url.searchParams.set("_r", Date.now().toString());
        window.location.replace(url.toString());
      }, 80);
    });
  }, [refreshing]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);
  useEffect(() => { if (!compact) setMenuOpen(false); }, [compact]);

  if (!shop) return null;

  const initials = shop.name?.slice(0, 2).toUpperCase() ?? "SH";
  const ico = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const SunIcon  = () => (<svg {...ico}><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>);
  const MoonIcon = () => (<svg {...ico}><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>);
  const menuItem = (icon: React.ReactNode, label: string, onClick: () => void, opts?: { color?: string; badge?: number; disabled?: boolean }) => (
    <button
      role="menuitem"
      className="tnav-btn"
      disabled={opts?.disabled}
      onClick={() => { setMenuOpen(false); onClick(); }}
      style={{
        width: "100%", display: "flex", alignItems: "center", gap: 12,
        minHeight: 46, padding: "0 12px", background: "transparent", border: "none", borderRadius: 10,
        color: opts?.color ?? theme.text.primary, fontFamily: theme.font.display, fontWeight: 600, fontSize: 14,
        cursor: opts?.disabled ? "not-allowed" : "pointer", textAlign: "left", opacity: opts?.disabled ? 0.5 : 1,
        WebkitTapHighlightColor: "transparent",
      }}
    >
      <span style={{ display: "flex", width: 20, justifyContent: "center", flexShrink: 0 }}>{icon}</span>
      <span style={{ flex: 1 }}>{label}</span>
      {!!opts?.badge && (
        <span style={{ minWidth: 20, height: 20, borderRadius: 10, padding: "0 6px", background: "#fbbf24", color: "#1c1917", fontSize: 11, fontWeight: 800, fontFamily: theme.font.mono, display: "flex", alignItems: "center", justifyContent: "center" }}>
          {opts.badge}
        </span>
      )}
    </button>
  );

  return (
    <>
      <style>{`
        @keyframes slideIn  { from{opacity:0;transform:scale(0.95)}to{opacity:1;transform:scale(1)} }
        @keyframes slideDown{ from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:translateY(0)} }
        @keyframes spin     { to{transform:rotate(360deg)} }
        @keyframes bellRing { 0%,100%{transform:rotate(0)} 20%{transform:rotate(-18deg)} 40%{transform:rotate(18deg)} 60%{transform:rotate(-12deg)} 80%{transform:rotate(12deg)} }
        .tnav-btn { transition: opacity 0.15s, transform 0.12s; }
        .tnav-btn:active { transform: scale(0.93); opacity: 0.8; }
        .notif-item { transition: background 0.12s; }
        .notif-item:hover { background: rgba(255,255,255,0.04) !important; }
        .bell-ring { animation: bellRing 0.5s ease; }
      `}</style>

     
{/* ── Fixed top bar ─────────────────────────────────────── */}
<div style={{
  position: "fixed",
  top: 0,
  left: 0,
  right: 0,

  // Keep the 58px content height and add iPhone safe-area space above it.
  height: isMobile
    ? `calc(${TOP_NAV_HEIGHT}px + env(safe-area-inset-top, 0px))`
    : TOP_NAV_HEIGHT,

  boxSizing: "border-box",
  paddingTop: isMobile
  ? "env(safe-area-inset-top, 0px)"
  : 0,

  zIndex: 100,
  background: theme.isDark
    ? "rgba(8,12,18,0.96)"
    : "rgba(255,255,255,0.96)",
  backdropFilter: "blur(14px)",
  WebkitBackdropFilter: "blur(14px)",
  borderBottom: `1px solid ${theme.border.default}`,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  paddingLeft: isMobile ? 12 : isTablet ? 18 : 28,
  paddingRight: isMobile ? 12 : isTablet ? 18 : 28,
  gap: isMobile ? 6 : isTablet ? 8 : 10,
  boxShadow: theme.isDark
    ? "0 2px 24px rgba(0,0,0,0.5)"
    : "0 2px 16px rgba(0,0,0,0.06)",
}}>

        {/* ── LEFT: logo · divider · avatar · greeting+name ─── */}
        <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 8 : 12, minWidth: 0 }}>

          {/* Logo — click → home */}
          <img
            src="/Qash.png"
            alt="Qashup"
            onClick={() => navigate("/pos")}
            title="Go to dashboard"
            style={{
              height:       isMobile ? 28 : isTablet ? 42 : 70,
              width:        "auto",
              objectFit:    "contain",
              flexShrink:   0,
              borderRadius: 4,
              cursor:       "pointer",
              transition:   "opacity 0.15s, transform 0.12s",
            }}
            onMouseEnter={e => { (e.currentTarget as HTMLImageElement).style.opacity = "0.8"; (e.currentTarget as HTMLImageElement).style.transform = "scale(0.96)"; }}
            onMouseLeave={e => { (e.currentTarget as HTMLImageElement).style.opacity = "1"; (e.currentTarget as HTMLImageElement).style.transform = "scale(1)"; }}
          />

          {/* Divider */}
          {!(compact && isMobile) && (
            <div style={{ width: 1, height: 32, background: theme.border.default, flexShrink: 0 }} />
          )}

          {/* Phone: short greeting beside the logo */}
            {isMobile && (
              <div style={{ minWidth: 0, lineHeight: 1.15 }}>
                <div style={{
                  fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted,
                  letterSpacing: "0.08em", textTransform: "uppercase", whiteSpace: "nowrap",
                }}>
                  {greeting()} {greetingEmoji()}
                </div>
                <div style={{
                  fontFamily: theme.font.display, fontWeight: 800, fontSize: 14,
                  color: theme.text.primary, whiteSpace: "nowrap", overflow: "hidden",
                  textOverflow: "ellipsis", maxWidth: 110,
                }}>
                  {shop.name}
                </div>
              </div>
            )}

          {/* Avatar circle */}
          {!compact && (
          <div
            onClick={() => navigate("/pos")}
            title="Go to dashboard"
            style={{
              width:          isMobile ? 34 : 42,
              height:         isMobile ? 34 : 42,
              borderRadius:   "50%",
              background:     "linear-gradient(135deg,#06b6d4,#0891b2)",
              display:        "flex",
              alignItems:     "center",
              justifyContent: "center",
              fontFamily:     theme.font.display,
              fontWeight:     800,
              fontSize:       isMobile ? 12 : 15,
              color:          "#fff",
              flexShrink:     0,
              letterSpacing:  "-0.02em",
              boxShadow:      "0 2px 10px rgba(6,182,212,0.35)",
              cursor:         "pointer",
              transition:     "opacity 0.15s, transform 0.12s",
            }}
            onMouseEnter={e => { (e.currentTarget as HTMLDivElement).style.opacity = "0.8"; (e.currentTarget as HTMLDivElement).style.transform = "scale(0.96)"; }}
            onMouseLeave={e => { (e.currentTarget as HTMLDivElement).style.opacity = "1"; (e.currentTarget as HTMLDivElement).style.transform = "scale(1)"; }}
          >
            {shop.name?.slice(0, 2).toUpperCase() ?? "SH"}
          </div>
          )}

          {/* Stacked greeting + shop name — desktop only */}
          {!isMobile && (
            <div style={{ minWidth: 0 }}>
              <div style={{
                fontSize:      10,
                fontFamily:    theme.font.mono,
                color:         theme.text.muted,
                letterSpacing: "0.1em",
                textTransform: "uppercase",
                lineHeight:    1.2,
                whiteSpace:    "nowrap",
              }}>
                {greeting()} {greetingEmoji()}
              </div>
              <div style={{
                fontFamily:    theme.font.display,
                fontWeight:    800,
                fontSize:      width >= 1400 ? 22 : width >= 1024 ? 20 : 18,
                color:         theme.text.primary,
                letterSpacing: "-0.02em",
                lineHeight:    1.2,
                whiteSpace:    "nowrap",
                overflow:      "hidden",
                textOverflow:  "ellipsis",
                // Give the name progressively more room as the viewport grows,
                // so on wide screens the full business name shows without
                // clipping. `minWidth: 0` on the parent + `flex: 1` here lets
                // the right-side controls keep their natural size.
                maxWidth: width >= 1600 ? 760
                        : width >= 1400 ? 560
                        : width >= 1280 ? 440
                        : width >= 1024 ? 320
                        : 240,
              }}>
                {shop.name}
              </div>
            </div>
          )}
        </div>

        {/* ── RIGHT: clock · alerts · bell · toggle · tour · logout ── */}
        <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 6 : isTablet ? 8 : 10, flexShrink: 0 }}>

          {/* Clock — desktop only */}
          {!isMobile && !isTablet && (
            <div style={{ textAlign: "right", flexShrink: 0 }}>
              <div style={{
                fontFamily:    theme.font.mono,
                fontSize:      15,
                fontWeight:    700,
                color:         theme.accent.cyan,
                letterSpacing: "0.04em",
                lineHeight:    1.2,
              }}>
                {time.toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              </div>
              <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, lineHeight: 1.2 }}>
                {time.toLocaleDateString("en-KE", { weekday: "short", day: "numeric", month: "short" })}
              </div>
            </div>
          )}

          {/* Low-stock pill → /pos/info */}
          {lowStockCount > 0 && (
            <button className="tnav-btn"
              onClick={() => navigate("/pos/info")}
              title={`${lowStockCount} product${lowStockCount === 1 ? "" : "s"} running low. Tap to view.`}
              aria-label={`${lowStockCount} low stock`}
              style={{
                display:    "flex", alignItems: "center", gap: 5,
                padding:    "5px 11px",
                background: "rgba(251,191,36,0.1)",
                border:     "1px solid rgba(251,191,36,0.3)",
                borderRadius: 50,
                color:      "#fbbf24",
                fontFamily: theme.font.mono,
                fontSize:   10,
                fontWeight: 600,
                cursor:     "pointer",
                whiteSpace: "nowrap",
              }}>
              ⚠ {lowStockCount}{!isMobile && " low stock"}
            </button>
          )}

          {/* Pending requests pill — wide screens only (compact screens use the menu) */}
          {!compact && pendingCount > 0 && (
            <button className="tnav-btn"
              onClick={() => navigate("/pos/requests")}
              title="Requests waiting for the owner"
              style={{
                display: "flex", alignItems: "center", gap: 5, padding: "5px 11px",
                background: "rgba(167,139,250,0.1)", border: "1px solid rgba(167,139,250,0.3)",
                borderRadius: 50, color: "#a78bfa", fontFamily: theme.font.mono,
                fontSize: 10, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap",
              }}>
              💬 {pendingCount} pending
            </button>
          )}

          {/* ── Notification Bell ─────────────────────────────── */}
          <div style={{ position: "relative", flexShrink: 0 }} ref={panelRef}>
            <button
              className={`tnav-btn${unreadCount > 0 ? " bell-ring" : ""}`}
              onClick={handleBellClick}
              title="Notifications from owner"
              style={{
                position:       "relative",
                width:          isMobile ? 34 : 38,
                height:         isMobile ? 34 : 38,
                borderRadius:   "50%",
                background:     panelOpen
                  ? "rgba(6,182,212,0.15)"
                  : unreadCount > 0
                    ? "rgba(251,191,36,0.12)"
                    : theme.bg.card,
                border:         panelOpen
                  ? "1px solid rgba(6,182,212,0.4)"
                  : unreadCount > 0
                    ? "1px solid rgba(251,191,36,0.4)"
                    : `1px solid ${theme.border.default}`,
                cursor:         "pointer",
                display:        "flex",
                alignItems:     "center",
                justifyContent: "center",
                flexShrink:     0,
                WebkitTapHighlightColor: "transparent",
                transition:     "background 0.2s, border-color 0.2s",
              }}
            >
              {/* Bell SVG */}
              <svg width={isMobile ? 15 : 17} height={isMobile ? 15 : 17} viewBox="0 0 24 24" fill="none">
                <path
                  d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"
                  stroke={unreadCount > 0 ? "#fbbf24" : panelOpen ? "#06b6d4" : theme.text.muted}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M13.73 21a2 2 0 0 1-3.46 0"
                  stroke={unreadCount > 0 ? "#fbbf24" : panelOpen ? "#06b6d4" : theme.text.muted}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>

              {/* Badge */}
              {unreadCount > 0 && (
                <div style={{
                  position:       "absolute",
                  top:            -4,
                  right:          -4,
                  minWidth:       18,
                  height:         18,
                  borderRadius:   9,
                  background:     "#ef4444",
                  color:          "#fff",
                  fontSize:       10,
                  fontFamily:     theme.font.mono,
                  fontWeight:     700,
                  display:        "flex",
                  alignItems:     "center",
                  justifyContent: "center",
                  padding:        "0 4px",
                  border:         "2px solid " + (theme.isDark ? "#080c12" : "#ffffff"),
                  pointerEvents:  "none",
                }}>
                  {unreadCount > 99 ? "99+" : unreadCount}
                </div>
              )}
            </button>

            {/* ── Notification Panel ─────────────────────────── */}
            {panelOpen && (
              <div style={{
                position:    "fixed",
                top: isMobile
                      ? `calc(${TOP_NAV_HEIGHT}px + env(safe-area-inset-top, 0px) + 8px)`
                      : TOP_NAV_HEIGHT + 8,
                right:       isMobile ? 8 : 16,
                width:       isMobile ? "calc(100vw - 16px)" : 340,
                maxWidth:    400,
                maxHeight:   420,
                overflowY:   "auto",
                background:  theme.isDark ? "#0d1117" : "#ffffff",
                border:      `1px solid ${theme.border.default}`,
                borderRadius: 14,
                boxShadow:   theme.isDark
                  ? "0 8px 32px rgba(0,0,0,0.6)"
                  : "0 8px 32px rgba(0,0,0,0.12)",
                zIndex:      200,
                animation:   "slideDown 0.18s ease",
              }}>

                {/* Panel header */}
                <div style={{
                  display:       "flex",
                  alignItems:    "center",
                  justifyContent:"space-between",
                  padding:       "14px 16px 12px",
                  borderBottom:  `1px solid ${theme.border.default}`,
                  position:      "sticky",
                  top:           0,
                  background:    theme.isDark ? "#0d1117" : "#ffffff",
                  zIndex:        1,
                }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <svg width={15} height={15} viewBox="0 0 24 24" fill="none">
                      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" stroke="#06b6d4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                      <path d="M13.73 21a2 2 0 0 1-3.46 0" stroke="#06b6d4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                    <span style={{ fontFamily: theme.font.display, fontWeight: 700, fontSize: 14, color: theme.text.primary }}>
                      Owner Updates
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
  <button onClick={toggleSound}
    title={soundEnabled ? "Mute notification sound" : "Unmute notification sound"}
    style={{ background: "none", border: "none", color: theme.text.muted, fontSize: 13, cursor: "pointer" }}>
    {soundEnabled ? "🔊" : "🔇"}
  </button>
  <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>
    {displayNotifs.length === 0 ? "all caught up" : `${displayNotifs.length} new`}
  </span>
</div>
                </div>

                {/* Notification list */}
                {displayNotifs.length === 0 ? (
                  <div style={{ padding: "40px 16px", textAlign: "center" }}>
                    <div style={{ fontSize: 32, marginBottom: 10 }}>🔔</div>
                    <div style={{ fontFamily: theme.font.mono, fontSize: 12, color: theme.text.muted, lineHeight: 1.6 }}>
                      No new updates from owner.<br />You're all caught up!
                    </div>
                  </div>
                ) : (
                  <div>
                    {displayNotifs.map((n, idx) => {
                      const meta = NOTIF_META[n.type];
                      return (
                        <div
                          key={n.id}
                          className="notif-item"
                          style={{
                            display:       "flex",
                            gap:           12,
                            padding:       "12px 16px",
                            borderBottom:  idx < displayNotifs.length - 1
                              ? `1px solid ${theme.border.default}`
                              : "none",
                            cursor:        "default",
                          }}
                        >
                          {/* Type icon */}
                          <div style={{
                            width:          36,
                            height:         36,
                            borderRadius:   10,
                            background:     meta.bg,
                            border:         `1px solid ${meta.border}`,
                            display:        "flex",
                            alignItems:     "center",
                            justifyContent: "center",
                            fontSize:       16,
                            flexShrink:     0,
                          }}>
                            {meta.icon}
                          </div>

                          {/* Content */}
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{
                              display:        "flex",
                              justifyContent: "space-between",
                              alignItems:     "flex-start",
                              gap:            8,
                              marginBottom:   3,
                            }}>
                              <span style={{
                                fontFamily: theme.font.display,
                                fontWeight: 700,
                                fontSize:   13,
                                color:      meta.color,
                              }}>
                                {n.title}
                              </span>
                              <span style={{
                                fontSize:   9,
                                fontFamily: theme.font.mono,
                                color:      theme.text.muted,
                                flexShrink: 0,
                                whiteSpace: "nowrap",
                              }}>
                                {timeAgo(n.timestamp)}
                              </span>
                            </div>
                            <div style={{
                              fontSize:   12,
                              fontFamily: theme.font.mono,
                              color:      theme.text.secondary,
                              lineHeight: 1.5,
                              overflow:   "hidden",
                              display:    "-webkit-box",
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: "vertical" as any,
                            }}>
                              {n.body}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Panel footer */}
                <div style={{
                  padding:        "10px 16px",
                  borderTop:      `1px solid ${theme.border.default}`,
                  display:        "flex",
                  gap:            8,
                  position:       "sticky",
                  bottom:         0,
                  background:     theme.isDark ? "#0d1117" : "#ffffff",
                }}>
                  <button
                    onClick={() => { navigate("/pos/info"); closePanel(); }}
                    style={{
                      flex:       1,
                      padding:    "8px 0",
                      borderRadius: 8,
                      border:     "1px solid rgba(6,182,212,0.3)",
                      background: "rgba(6,182,212,0.08)",
                      color:      theme.accent.cyan,
                      fontFamily: theme.font.mono,
                      fontSize:   11,
                      fontWeight: 600,
                      cursor:     "pointer",
                    }}
                  >
                    View Stock
                  </button>
                  <button
                    onClick={() => { navigate("/pos/requests"); closePanel(); }}
                    style={{
                      flex:       1,
                      padding:    "8px 0",
                      borderRadius: 8,
                      border:     "1px solid rgba(167,139,250,0.3)",
                      background: "rgba(167,139,250,0.08)",
                      color:      "#a78bfa",
                      fontFamily: theme.font.mono,
                      fontSize:   11,
                      fontWeight: 600,
                      cursor:     "pointer",
                    }}
                  >
                    View Requests
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Wide screens keep the full row of buttons */}
          {!compact && (
            <>
          {/* Theme toggle */}
          <button className="tnav-btn"
            onClick={toggleTheme}
            title={theme.isDark ? "Light mode" : "Dark mode"}
            style={{
              width:          isMobile ? 30 : 34,
              height:         isMobile ? 30 : 34,
              borderRadius:   "50%",
              background:     theme.bg.card,
              border:         `1px solid ${theme.border.default}`,
              cursor:         "pointer",
              display:        "flex",
              alignItems:     "center",
              justifyContent: "center",
              fontSize:       isMobile ? 14 : 16,
              flexShrink:     0,
            }}>
            {theme.isDark ? "☀️" : "🌙"}
          </button>

          {/* Tour */}
          <button className="tnav-btn"
            onClick={() => window.dispatchEvent(new Event("shop:start-tour"))}
            style={{
              display:        "flex",
              alignItems:     "center",
              gap:            5,
              padding:        isMobile ? "0" : "5px 12px",
              width:          isMobile ? 30 : "auto",
              height:         isMobile ? 30 : "auto",
              justifyContent: "center",
              background:     "rgba(192,132,252,0.1)",
              border:         "1px solid rgba(192,132,252,0.28)",
              borderRadius:   isMobile ? "50%" : 50,
              color:          "#c084fc",
              fontFamily:     theme.font.mono,
              fontSize:       isMobile ? 14 : 11,
              fontWeight:     600,
              cursor:         "pointer",
              whiteSpace:     "nowrap",
              flexShrink:     0,
              WebkitTapHighlightColor: "transparent",
            }}>
            {isMobile ? "🧭" : "🧭 Tour"}
          </button>

                    {/* Refresh */}
                    <button
            className="tnav-btn"
            onClick={handleRefresh}
            disabled={refreshing}
            title={refreshing ? "Refreshing…" : "Refresh"}
            style={{
              width:          isMobile ? 30 : 34,
              height:         isMobile ? 30 : 34,
              borderRadius:   "50%",
              background:     refreshing
                ? "rgba(6,182,212,0.18)"
                : "rgba(6,182,212,0.08)",
              border:         "1px solid rgba(6,182,212,0.25)",
              cursor:         refreshing ? "wait" : "pointer",
              display:        "flex",
              alignItems:     "center",
              justifyContent: "center",
              flexShrink:     0,
              WebkitTapHighlightColor: "transparent",
              transition:     "background 0.15s",
            }}
          >
            <svg
              width={isMobile ? 14 : 16}
              height={isMobile ? 14 : 16}
              viewBox="0 0 24 24"
              fill="none"
              style={refreshing
                ? { animation: "spin 0.7s linear infinite", transformOrigin: "50% 50%" }
                : undefined}
            >
              <path d="M23 4v6h-6" stroke="#06b6d4" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" stroke="#06b6d4" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>

          {/* Sign Out */}
          <button className="tnav-btn"
            onClick={() => setShowLogout(true)}
            title="Sign out"
            disabled={!logoutReady}
            style={{
              display:        "flex",
              alignItems:     "center",
              gap:            6,
              padding:        isMobile ? "0" : "6px 14px",
              width:          isMobile ? 30 : "auto",
              height:         isMobile ? 30 : "auto",
              justifyContent: "center",
              background:     "rgba(248,113,113,0.08)",
              border:         "1px solid rgba(248,113,113,0.22)",
              borderRadius:   isMobile ? "50%" : 50,
              color:          "#f87171",
              fontFamily:     theme.font.mono,
              fontSize:       11,
              fontWeight:     600,
              cursor:         "pointer",
              whiteSpace:     "nowrap",
              flexShrink:     0,
              WebkitTapHighlightColor: "transparent",
              pointerEvents:  logoutReady ? "auto" : "none",
            }}>
            <svg width={isMobile ? 15 : 14} height={isMobile ? 15 : 14} viewBox="0 0 24 24" fill="none">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"
                stroke="#f87171" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              <polyline points="16 17 21 12 16 7"
                stroke="#f87171" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              <line x1="21" y1="12" x2="9" y2="12"
                stroke="#f87171" strokeWidth="2" strokeLinecap="round"/>
            </svg>
            {!isMobile && "Sign Out"}
          </button>
            </>
          )}

          {/* ── Avatar menu (below 1024px) ───────────────────── */}
          {compact && (
            <div style={{ position: "relative", flexShrink: 0 }} ref={menuRef}>
              <button
                className="tnav-btn"
                onClick={() => { if (panelOpen) closePanel(); setMenuOpen(o => !o); }}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label="Open menu"
                title="Menu"
                style={{
                  position: "relative", display: "flex", alignItems: "center", gap: 3,
                  padding: "3px 8px 3px 3px", borderRadius: 50, cursor: "pointer",
                  background: menuOpen ? "rgba(6,182,212,0.15)" : theme.bg.card,
                  border: menuOpen ? "1px solid rgba(6,182,212,0.45)" : `1px solid ${theme.border.default}`,
                  WebkitTapHighlightColor: "transparent",
                }}
              >
                <div style={{
                  width: 32, height: 32, borderRadius: "50%",
                  background: "linear-gradient(135deg,#06b6d4,#0891b2)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontFamily: theme.font.display, fontWeight: 800, fontSize: 12, color: "#fff",
                }}>
                  {initials}
                </div>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={theme.text.muted} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"
                  style={{ transition: "transform 0.18s", transform: menuOpen ? "rotate(180deg)" : "none" }}>
                  <polyline points="6 9 12 15 18 9"/>
                </svg>
                {pendingCount > 0 && !menuOpen && (
                  <span style={{ position: "absolute", top: -2, right: -2, width: 11, height: 11, borderRadius: "50%", background: "#a78bfa", border: "2px solid " + (theme.isDark ? "#080c12" : "#ffffff") }} />
                )}
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  style={{
                    position: "fixed",
                    top: isMobile ? `calc(${TOP_NAV_HEIGHT}px + env(safe-area-inset-top, 0px) + 8px)` : TOP_NAV_HEIGHT + 8,
                    right: isMobile ? 8 : 16,
                    width: "min(290px, calc(100vw - 16px))",
                    background: theme.isDark ? "#0d1117" : "#ffffff",
                    border: `1px solid ${theme.border.default}`,
                    borderRadius: 16, padding: 8, zIndex: 200,
                    boxShadow: theme.isDark ? "0 8px 32px rgba(0,0,0,0.6)" : "0 8px 32px rgba(0,0,0,0.14)",
                    animation: "slideDown 0.18s ease",
                  }}
                >
                  {/* Shop + appearance, at the top */}
                  <div style={{ padding: "8px 12px 10px" }}>
                    <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 15, color: theme.text.primary, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {shop.name}
                    </div>
                    <div style={{ fontFamily: theme.font.mono, fontSize: 10, color: theme.text.muted, letterSpacing: "0.08em", textTransform: "uppercase", marginTop: 2 }}>
                      Shop terminal
                    </div>
                  </div>

                  <div role="group" aria-label="Appearance" style={{ display: "flex", gap: 4, padding: 4, margin: "0 4px 6px", borderRadius: 12, background: theme.isDark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.05)" }}>
                    {([
                      { dark: false, label: "Light", icon: <SunIcon /> },
                      { dark: true,  label: "Dark",  icon: <MoonIcon /> },
                    ]).map(m => {
                      const active = theme.isDark === m.dark;
                      return (
                        <button
                          key={m.label}
                          aria-pressed={active}
                          onClick={() => { if (!active) toggleTheme(); }}
                          style={{
                            flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 7,
                            minHeight: 40, border: "none", borderRadius: 9, cursor: "pointer",
                            background: active ? (theme.isDark ? "rgba(6,182,212,0.22)" : "#ffffff") : "transparent",
                            boxShadow: active && !theme.isDark ? "0 1px 4px rgba(0,0,0,0.12)" : "none",
                            color: active ? (theme.isDark ? "#67e8f9" : "#0e7490") : theme.text.muted,
                            fontFamily: theme.font.display, fontWeight: 700, fontSize: 13,
                            WebkitTapHighlightColor: "transparent",
                          }}
                        >
                          {m.icon}{m.label}
                        </button>
                      );
                    })}
                  </div>

                  <div style={{ height: 1, background: theme.border.default, margin: "4px 8px" }} />

                  {menuItem(
                    <svg {...ico}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>,
                    "Requests", () => navigate("/pos/requests"), { badge: pendingCount },
                  )}
                  {menuItem(
                    <svg {...ico}><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>,
                    "Take a tour", () => window.dispatchEvent(new Event("shop:start-tour")),
                  )}
                  {menuItem(
                    <svg {...ico}><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>,
                    "Refresh", handleRefresh,
                  )}

                  <div style={{ height: 1, background: theme.border.default, margin: "4px 8px" }} />

                  {menuItem(
                    <svg {...ico}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>,
                    "Sign out", () => setShowLogout(true), { color: "#f87171", disabled: !logoutReady },
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Logout confirmation modal ──────────────────────── */}
      {showLogout && (
        <div
          style={{ position: "fixed", inset: 0, background: theme.bg.overlay, backdropFilter: "blur(8px)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
          onClick={() => setShowLogout(false)}
        >
          <div
            style={{ background: theme.bg.modal, border: `1px solid ${theme.border.default}`, borderRadius: 20, padding: "32px 28px", maxWidth: 360, width: "100%", animation: "slideIn 0.2s ease", textAlign: "center" }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ fontSize: 38, marginBottom: 14 }}>🔒</div>
            <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 20, marginBottom: 8 }}>
              Close Terminal?
            </div>
            <div style={{ color: theme.text.muted, fontSize: 13, fontFamily: theme.font.mono, lineHeight: 1.6, marginBottom: 24 }}>
              This will log out the shop and<br />require credentials to reopen.
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button
                onClick={() => setShowLogout(false)}
                style={{ flex: 1, background: "none", border: `1px solid ${theme.border.default}`, borderRadius: 12, padding: 14, color: theme.text.muted, fontFamily: theme.font.mono, fontSize: 13, cursor: "pointer" }}>
                Cancel
              </button>
              <button
                onClick={logout}
                style={{ flex: 2, background: "linear-gradient(135deg,#ef4444,#dc2626)", border: "none", borderRadius: 12, padding: 14, color: "#fff", fontFamily: theme.font.display, fontWeight: 700, fontSize: 15, cursor: "pointer" }}>
                ⏻ Close Terminal
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
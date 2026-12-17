// pages/PosRequests.tsx
// "Activity" page shell: header, tab bar, offline banner and the shared agent
// list. Each tab owns its own data and modals (see features/activity/*).

import { useState, useEffect, useCallback } from "react";
import { useTheme } from "../context/ThemeContext";
import { useShopAuth } from "../context/ShopAuthContext";
import { useNetwork } from "../context/NetworkContext";
import { supabase } from "../lib/supabase";
import PosOutsourced from "./PosOutsourced";
import { usePinLockout } from "../features/activity/shared/usePinLockout";
import type { ShopAgent } from "../features/activity/shared/types";
import { useActivityCounts } from "../features/activity/useActivityCounts";
import { useMiscQueue } from "../features/activity/shared/useMiscQueue";
import { useWindowWidth } from "../features/activity/shared/useWindowWidth";
import RequestsTab from "../features/activity/requests/RequestsTab";
import ExpensesTab from "../features/activity/expenses/ExpensesTab";
import CreditTab from "../features/activity/credit/CreditTab";
import { useSearchParams } from "react-router-dom"

type ActiveTab = "requests" | "expenses" | "credit" | "outsourced";
const TAB_KEYS: readonly ActiveTab[] = ["credit", "expenses", "outsourced", "requests"];

export default function PosRequests() {
  const { theme } = useTheme();
  const { shop } = useShopAuth();
  const { isOnline } = useNetwork();
  const isMobile = useWindowWidth() < 640;

  const lockout     = usePinLockout();            // one per-agent lockout, shared by every PIN prompt
  const queuedItems = useMiscQueue();             // offline-queued requests + expenses
  const counts      = useActivityCounts(shop?.id);

  const [searchParams, setSearchParams] = useSearchParams();
const tabParam = searchParams.get("tab") as ActiveTab | null;
const activeTab: ActiveTab =
  tabParam && TAB_KEYS.includes(tabParam) ? tabParam
  : searchParams.has("status") ? "requests"
  : "credit";

  const setActiveTab = (key: ActiveTab) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set("tab", key);
      if (key !== "requests") next.delete("status");
      return next;
    }, { replace: true });
  };
  const [agents, setAgents]       = useState<ShopAgent[]>([]);

  // ── Agents (PIN-free list; cached so offline entry still shows them) ──
  const fetchAgents = useCallback(async () => {
    if (!shop) return;
    const cacheKey = `activity-agents:${shop.id}`;

    const { data, error } = await supabase.rpc("get_shop_agents_v2", { p_shop_id: shop.id });
    if (error || !Array.isArray(data)) {
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) setAgents(JSON.parse(raw) as ShopAgent[]);
      } catch { /* ignore */ }
      return;
    }

    const mapped: ShopAgent[] = data.map((r: any) => ({
      id: r.id, active: r.active,
      agent: { id: r.agent_id, name: r.agent_name ?? "Agent", agent_id: r.agent_code ?? "", avatar: r.agent_avatar ?? "" },
    }));
    setAgents(mapped);
    try { localStorage.setItem(cacheKey, JSON.stringify(mapped)); } catch { /* ignore */ }
  }, [shop]);

  useEffect(() => { fetchAgents(); }, [fetchAgents]);

  const tabs: { key: ActiveTab; icon: string; label: string; count: number; showZero: boolean }[] = [
  { key: "credit",     icon: "📝", label: "Credit",     count: counts.openCredit,      showZero: true  },
  { key: "expenses",   icon: "💸", label: "Expenses",   count: counts.expenses,        showZero: true  },
  { key: "outsourced", icon: "🏬", label: "Outsourced", count: counts.outsourced,      showZero: true  },
  { key: "requests",   icon: "📋", label: "Requests",   count: counts.pendingRequests, showZero: false },
   ];

  return (
    <div style={{ minHeight: "100vh", background: theme.bg.base, color: theme.text.primary, fontFamily: theme.font.body }}>
      <style>{`
        @keyframes slideUp { from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:translateY(0)} }
        @keyframes spin    { to{transform:rotate(360deg)} }
        ${theme.kiCss}
      `}</style>

      {/* ── Header ── */}
      <div style={{ borderBottom: `1px solid ${theme.border.default}`, padding: "16px 16px 0" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 16 }}>
          <div>
            <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 20, letterSpacing: "-0.02em" }}>Activity</div>
            <div style={{ color: theme.text.muted, fontSize: 11, fontFamily: theme.font.mono, marginTop: 2 }}>{shop?.name}</div>
          </div>
        </div>

        <div
          style={{
            display: isMobile ? "grid" : "flex",
            gridTemplateColumns: isMobile ? "repeat(4, minmax(0, 1fr))" : undefined,
            margin: isMobile ? "0 -10px" : 0,
            overflowX: isMobile ? "visible" : "auto",
          }}
        >
          {tabs.map(t => {
            const active = activeTab === t.key;
            const showCount = t.count > 0 || t.showZero;

            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTab(t.key)}
                aria-current={active ? "page" : undefined}
                style={{
                  display: "flex",
                  flexDirection: isMobile ? "column" : "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: isMobile ? 5 : 8,
                  minWidth: 0,
                  padding: isMobile ? "10px 2px" : "14px 20px",
                  border: "none",
                  borderBottom: `2px solid ${active ? theme.accent.cyan : "transparent"}`,
                  background: "transparent",
                  color: active ? theme.accent.cyan : theme.text.muted,
                  fontFamily: theme.font.mono,
                  fontSize: isMobile ? 10 : 12,
                  fontWeight: active ? 600 : 400,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  WebkitTapHighlightColor: "transparent",
                }}
              >
                <span style={{ position: "relative", fontSize: isMobile ? 19 : 14, lineHeight: 1 }}>
                  {t.icon}
                  {isMobile && showCount && (
                    <span style={{
                      position: "absolute",
                      top: -6,
                      left: "calc(100% - 4px)",
                      minWidth: 17,
                      height: 17,
                      padding: "0 4px",
                      boxSizing: "border-box",
                      borderRadius: 99,
                      background: active ? theme.accent.cyan : theme.text.muted,
                      color: theme.bg.base,
                      fontSize: 9,
                      fontWeight: 700,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}>
                      {t.count > 99 ? "99+" : t.count}
                    </span>
                  )}
                </span>
                <span>
                  {t.label}
                  {!isMobile && showCount && ` (${t.count})`}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Offline banner ── */}
      {!isOnline && (
        <div style={{ margin: "12px 16px 0", background: "rgba(146,64,14,0.15)", border: "1px solid rgba(251,191,36,0.3)", borderRadius: 14, padding: "12px 16px", display: "flex", alignItems: "flex-start", gap: 12 }}>
          <span style={{ fontSize: 18, flexShrink: 0, marginTop: 1 }}>⚡</span>
          <div style={{ fontSize: 12, fontFamily: theme.font.mono, color: "#fbbf24", lineHeight: 1.6 }}>
            <strong>Offline mode</strong> — Requests and expenses will be queued and sent when connection returns.
            Credit payments and returns require a live connection.
            {queuedItems.length > 0 && (
              <div style={{ marginTop: 4, color: theme.text.muted }}>
                {queuedItems.length} item{queuedItems.length !== 1 ? "s" : ""} queued.
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Tabs (each owns its data + modals) ── */}
      {activeTab === "requests"   && <RequestsTab />}
      {activeTab === "expenses"   && <ExpensesTab agents={agents} lockout={lockout} isMobile={isMobile} />}
      {activeTab === "outsourced" && <PosOutsourced shop={shop} agents={agents} isMobile={isMobile} isOnline={isOnline} lockout={lockout} />}
      {activeTab === "credit"     && <CreditTab agents={agents} lockout={lockout} isMobile={isMobile} />}
    </div>
  );
}
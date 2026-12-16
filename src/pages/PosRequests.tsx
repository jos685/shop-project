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

type ActiveTab = "requests" | "expenses" | "credit" | "outsourced";

export default function PosRequests() {
  const { theme } = useTheme();
  const { shop } = useShopAuth();
  const { isOnline } = useNetwork();
  const isMobile = useWindowWidth() < 640;

  const lockout     = usePinLockout();            // one per-agent lockout, shared by every PIN prompt
  const queuedItems = useMiscQueue();             // offline-queued requests + expenses
  const counts      = useActivityCounts(shop?.id);

  const [activeTab, setActiveTab] = useState<ActiveTab>("credit");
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

  const tabs: { key: ActiveTab; label: string }[] = [
    { key: "credit",     label: `📝 Credit (${counts.openCredit})` },
    { key: "expenses",   label: `💸 Expenses (${counts.expenses})` },
    { key: "outsourced", label: `🏬 Outsourced (${counts.outsourced})` },
    { key: "requests",   label: `📋 Requests${counts.pendingRequests > 0 ? ` (${counts.pendingRequests})` : ""}` },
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

        <div style={{ display: "flex", overflowX: "auto", gap: 0 }}>
          {tabs.map(t => (
            <button key={t.key} onClick={() => setActiveTab(t.key)}
              style={{ padding: isMobile ? "12px 14px" : "14px 20px", border: "none", borderBottom: `2px solid ${activeTab === t.key ? theme.accent.cyan : "transparent"}`, background: "transparent", color: activeTab === t.key ? theme.accent.cyan : theme.text.muted, fontFamily: theme.font.mono, fontSize: isMobile ? 11 : 12, cursor: "pointer", fontWeight: activeTab === t.key ? 600 : 400, whiteSpace: "nowrap", flexShrink: 0 }}>
              {t.label}
            </button>
          ))}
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
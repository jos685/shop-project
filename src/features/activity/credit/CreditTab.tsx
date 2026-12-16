// features/activity/credit/CreditTab.tsx
//
// Self-contained Credit tab. Loads its own data (useCreditData), owns its
// filters / expansion state, and hosts the four modals. The parent passes
// only what is shared across tabs.

import { useState, useEffect } from "react";
import { useTheme } from "../../../context/ThemeContext";
import { useShopAuth } from "../../../context/ShopAuthContext";
import { fmt } from "../shared/format";
import type { ChartRange } from "../shared/chartRange";
import type { ShopAgent } from "../shared/types";
import type { PinLockout } from "../shared/usePinLockout";
import CreditCharts from "./CreditCharts";
import RecordPaymentModal from "./RecordPaymentModal";
import ReturnModal from "./ReturnModal";
import ReplaceModal from "./ReplaceModal";
import SendStatementModal from "./SendStatementModal";
import { useCreditData } from "./useCreditData";
import { owedByCustomer, buildBalanceTimeline, groupByCustomer, getGroupShopOwes } from "./CreditMath";
import type { CreditSale, CustomerCreditGroup } from "./types";

const CREDIT_PAGE_SIZE = 15;

const statusColor = (s: string) => s === "paid" ? "#34d399" : s === "returned" ? "#6b7280" : s === "partial" ? "#fbbf24" : "#f87171";
const statusLabel = (s: string) => s === "paid" ? "Paid" : s === "returned" ? "Returned" : s === "partial" ? "Partial" : "Pending";

export default function CreditTab({ agents, lockout, isMobile }: {
  agents: ShopAgent[];
  lockout: PinLockout;
  isMobile: boolean;
}) {
  const { theme } = useTheme();
  const { shop } = useShopAuth();
  const {
    creditSales, creditReturns, creditPayments, productAttrs, businessName,
    loading: creditLoading, paymentsLoading,
    fetchCreditSales, fetchPaymentsFor, ensurePaymentsFor,
  } = useCreditData(shop);

  const [creditSubTab, setCreditSubTab]           = useState<"list" | "charts">("list");
  const [creditChartsRange, setCreditChartsRange] = useState<ChartRange>("today");

  const [creditSearch, setCreditSearch]           = useState("");
  const [creditDateFilter, setCreditDateFilter]   = useState<"all" | "today" | "week" | "month" | "year" | "specific">("all");
  const [creditMonthFilter, setCreditMonthFilter] = useState("");
  const [creditFilter, setCreditFilter]           = useState<"all" | "open" | "settled" | "returns">("all");
  const [creditPage, setCreditPage]               = useState(1);

  const [expandedCreditId, setExpandedCreditId]       = useState<string | null>(null);
  const [expandedCustomerKey, setExpandedCustomerKey] = useState<string | null>(null);

  // Modal targets
  const [paySales, setPaySales]           = useState<CreditSale[] | null>(null);
  const [returnTarget, setReturnTarget]   = useState<CreditSale | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<CreditSale | null>(null);
  const [sendStmtGroup, setSendStmtGroup] = useState<CustomerCreditGroup | null>(null);

  useEffect(() => { setCreditPage(1); }, [creditSearch, creditFilter, creditDateFilter, creditMonthFilter]);

  // Charts need every sale's payments
  useEffect(() => {
    if (creditSubTab !== "charts") return;
    creditSales.forEach(s => ensurePaymentsFor(s.id));
  }, [creditSubTab, creditSales, ensurePaymentsFor]);

  const toggleCreditCard = (id: string) => {
    if (expandedCreditId === id) setExpandedCreditId(null);
    else { setExpandedCreditId(id); ensurePaymentsFor(id); }
  };

  /** After a payment / return / exchange: refresh sales + that sale's history. */
  const refreshAfter = async (saleIds: string[]) => {
    await fetchCreditSales();
    saleIds.forEach(id => fetchPaymentsFor(id));
  };

  // ── Computed ──────────────────────────────────────────────────────────
  const openCredit      = creditSales.filter(c => c.status === "pending" || c.status === "partial");
  const allCreditGroups = groupByCustomer(creditSales, creditReturns);

  const filteredCreditGroups = allCreditGroups.filter(g => {
    if (creditDateFilter !== "all") {
      const now = new Date();
      let start: Date | null = null;
      let end:   Date | null = null;

      if (creditDateFilter === "today") {
        start = new Date(now); start.setHours(0, 0, 0, 0);
      } else if (creditDateFilter === "week") {
        start = new Date(now);
        start.setDate(now.getDate() - now.getDay());
        start.setHours(0, 0, 0, 0);
      } else if (creditDateFilter === "month") {
        start = new Date(now.getFullYear(), now.getMonth(), 1);
      } else if (creditDateFilter === "year") {
        start = new Date(now.getFullYear(), 0, 1);
      } else if (creditDateFilter === "specific" && creditMonthFilter) {
        const [y, m] = creditMonthFilter.split("-").map(Number);
        start = new Date(y, m - 1, 1);
        end   = new Date(y, m, 0, 23, 59, 59, 999);
      }

      const hasInRange = g.sales.some(s => {
        const d = new Date(s.created_at);
        if (start && d < start) return false;
        if (end   && d > end)   return false;
        return true;
      });
      if (!hasInRange) return false;
    }

    if (creditSearch.trim()) {
      const q = creditSearch.toLowerCase();
      const itemsText = g.sales.flatMap(s => s.items.map(i => i.product_name)).join(" ");
      const hay = `${g.customer_name} ${g.customer_phone ?? ""} ${itemsText}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (creditFilter === "open"    && !g.hasOpen) return false;
    if (creditFilter === "settled" &&  g.hasOpen) return false;
    if (creditFilter === "returns") {
      const hasReturns = g.sales.some(s => (creditReturns[s.id] || []).length > 0);
      if (!hasReturns) return false;
    }
    return true;
  });

  const creditTotalExtended    = creditSales.reduce((s, cs) => s + cs.amount, 0);
  const creditTotalPaid        = creditSales.reduce((s, cs) => s + cs.amount_paid, 0);
  const creditTotalOutstanding = allCreditGroups.reduce((s, g) => s + g.totalOutstanding, 0);
  const creditTotalShopOwes    = allCreditGroups.reduce((s, g) => s + getGroupShopOwes(g, creditReturns), 0);

  const totalCreditPages  = Math.max(1, Math.ceil(filteredCreditGroups.length / CREDIT_PAGE_SIZE));
  const safeCreditPage    = Math.min(creditPage, totalCreditPages);
  const pagedCreditGroups = filteredCreditGroups.slice((safeCreditPage - 1) * CREDIT_PAGE_SIZE, safeCreditPage * CREDIT_PAGE_SIZE);

  const chip = (active: boolean) => ({
    padding: "5px 10px", borderRadius: 20,
    border: `1px solid ${active ? theme.accent.cyan : theme.border.default}`,
    background: active ? "rgba(6,182,212,0.12)" : "transparent",
    color: active ? theme.accent.cyan : theme.text.muted,
    fontFamily: theme.font.mono, fontSize: 11, fontWeight: active ? 700 : 500,
    cursor: "pointer",
  });
  const pagerBtn = (disabled: boolean) => ({
    padding: "8px 14px", borderRadius: 8, background: "transparent",
    border: `1px solid ${disabled ? theme.border.default : "rgba(6,182,212,0.3)"}`,
    color: disabled ? theme.text.muted : theme.accent.cyan,
    fontFamily: theme.font.mono, fontSize: 11, fontWeight: 600,
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.5 : 1,
  });
  const tinyLabel = { fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase" as const, letterSpacing: "0.06em" };

  return (
    <div style={{ padding: isMobile ? "16px 16px 100px" : "24px 40px 100px", display: "flex", flexDirection: "column", gap: 14 }}>

      {/* ── Sub-tabs ── */}
      <div style={{ display: "flex", gap: 0, borderBottom: `1px solid ${theme.border.default}` }}>
        {(["list", "charts"] as const).map(k => (
          <button key={k} onClick={() => setCreditSubTab(k)}
            style={{
              padding: "10px 16px", border: "none",
              borderBottom: `2px solid ${creditSubTab === k ? theme.accent.cyan : "transparent"}`,
              background: "transparent",
              color: creditSubTab === k ? theme.accent.cyan : theme.text.muted,
              fontFamily: theme.font.mono, fontSize: 12,
              fontWeight: creditSubTab === k ? 700 : 500, cursor: "pointer",
            }}>
            {k === "list" ? "📋 List" : "📊 Charts"}
          </button>
        ))}
      </div>

      {creditSubTab === "charts" ? (
        <CreditCharts
          creditSales={creditSales}
          creditReturns={creditReturns}
          creditPayments={creditPayments}
          range={creditChartsRange}
          setRange={setCreditChartsRange}
        />
      ) : creditLoading ? (
        <div style={{ textAlign: "center", padding: "40px 0" }}>
          <div style={{ width: 22, height: 22, border: "3px solid rgba(248,113,113,0.2)", borderTopColor: theme.accent.red, borderRadius: "50%", animation: "spin 0.8s linear infinite", margin: "0 auto" }} />
        </div>
      ) : creditSales.length === 0 ? (
        <div style={{ textAlign: "center", padding: "50px 20px", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 16 }}>
          <div style={{ fontSize: 44, opacity: 0.2, marginBottom: 12 }}>📝</div>
          <div style={{ color: theme.text.muted, fontSize: 13, fontFamily: theme.font.mono }}>No credit sales yet</div>
          <div style={{ color: theme.text.muted, fontSize: 11, fontFamily: theme.font.mono, marginTop: 5, opacity: 0.6 }}>Use "Pay Later" when processing a sale</div>
        </div>
      ) : (
        <>
          {/* ══ Summary cards ══ */}
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(4, 1fr)", gap: isMobile ? 8 : 12 }}>
            {[
              { label: "Total Credit", value: fmt(creditTotalExtended),    icon: "📝", color: theme.accent.gold, sub: `${allCreditGroups.length} customer${allCreditGroups.length !== 1 ? "s" : ""}` },
              { label: "Collected",    value: fmt(creditTotalPaid),        icon: "✅", color: "#34d399",         sub: "payments received" },
              { label: "Outstanding",  value: fmt(creditTotalOutstanding), icon: "⏳", color: "#f87171",         sub: "owed to shop" },
              { label: "Open Sales",   value: String(openCredit.length),   icon: "📋", color: theme.accent.cyan, sub: openCredit.length > 0 ? "awaiting payment" : "all settled" },
            ].map(s => (
              <div key={s.label} style={{ background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 12, padding: "12px 14px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 4 }}>
                  <span style={{ fontSize: 11 }}>{s.icon}</span>
                  <span style={tinyLabel}>{s.label}</span>
                </div>
                <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: isMobile ? 16 : 20, color: s.color, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.value}</div>
                <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2, opacity: 0.7 }}>{s.sub}</div>
              </div>
            ))}
          </div>

          {/* ══ We owe customer banner ══ */}
          {creditTotalShopOwes > 0 && (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", background: "rgba(192,132,252,0.06)", border: "1px solid rgba(192,132,252,0.25)", borderRadius: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 16 }}>💸</span>
                <div>
                  <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: "#c084fc", fontWeight: 700 }}>We Owe Customers</div>
                  <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "rgba(192,132,252,0.7)", marginTop: 1 }}>Refunds not yet paid out</div>
                </div>
              </div>
              <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: 15, color: "#c084fc" }}>{fmt(creditTotalShopOwes)}</div>
            </div>
          )}

          {/* ══ Search + filters ══ */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10, background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 12, padding: "12px 14px" }}>
            <div style={{ position: "relative" }}>
              <span style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", fontSize: 13, opacity: 0.4, pointerEvents: "none" }}>🔍</span>
              <input type="text" value={creditSearch} onChange={e => setCreditSearch(e.target.value)}
                placeholder="Search customer, phone, product…"
                style={{ width: "100%", boxSizing: "border-box", padding: "9px 12px 9px 32px", background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 9, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12, outline: "none" }} />
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ ...tinyLabel, paddingRight: 4 }}>Show</span>
              {([
                { key: "all",     label: "All"     },
                { key: "open",    label: "Open"    },
                { key: "settled", label: "Settled" },
                { key: "returns", label: "Returns" },
              ] as const).map(({ key, label }) => (
                <button key={key} type="button" onClick={() => setCreditFilter(key)} style={chip(creditFilter === key)}>{label}</button>
              ))}
              <span style={{ marginLeft: "auto", fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>
                {filteredCreditGroups.length} of {allCreditGroups.length}
              </span>
            </div>

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ ...tinyLabel, paddingRight: 4 }}>Date</span>
              {([
                { key: "all",   label: "All time"   },
                { key: "today", label: "Today"      },
                { key: "week",  label: "This week"  },
                { key: "month", label: "This month" },
                { key: "year",  label: "This year"  },
              ] as const).map(({ key, label }) => (
                <button key={key} type="button"
                  onClick={() => { setCreditDateFilter(key); setCreditMonthFilter(""); }}
                  style={chip(creditDateFilter === key)}>
                  {label}
                </button>
              ))}
              <div style={{ ...chip(creditDateFilter === "specific" && !!creditMonthFilter), position: "relative", overflow: "hidden", display: "inline-flex", alignItems: "center", gap: 4 }}>
                📅 {creditMonthFilter
                  ? new Date(creditMonthFilter + "-01").toLocaleDateString("en-KE", { month: "short", year: "numeric" })
                  : "Month"}
                <input type="month" value={creditMonthFilter}
                  onChange={e => { setCreditMonthFilter(e.target.value); setCreditDateFilter(e.target.value ? "specific" : "all"); }}
                  style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer", border: "none", padding: 0, margin: 0 }} />
              </div>
            </div>
          </div>

          {/* ══ List / no-matches ══ */}
          {filteredCreditGroups.length === 0 ? (
            <div style={{ textAlign: "center", padding: "50px 20px", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 16 }}>
              <div style={{ fontSize: 44, opacity: 0.2, marginBottom: 12 }}>🔍</div>
              <div style={{ color: theme.text.muted, fontSize: 13, fontFamily: theme.font.mono }}>No credit customers match your filters</div>
              <div style={{ color: theme.text.muted, fontSize: 11, fontFamily: theme.font.mono, marginTop: 5, opacity: 0.6 }}>Try clearing search or filters</div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {pagedCreditGroups.map(group => {
                const isGroupExpanded = expandedCustomerKey === group.key;
                const openCount = group.sales.filter(cs => cs.status === "pending" || cs.status === "partial").length;
                const shopOwes  = getGroupShopOwes(group, creditReturns);
                const totalReturns = group.sales.reduce((sum, s) => sum + (creditReturns[s.id] || []).reduce((rs, r) => rs + r.quantity_returned, 0), 0);
                const totalOwed = group.totalOutstanding + group.totalPaid;
                const pct = totalOwed > 0 ? Math.min(100, Math.round((group.totalPaid / totalOwed) * 100)) : 100;
                const barColor = !group.hasOpen ? "#34d399" : pct >= 67 ? "#34d399" : pct >= 33 ? "#fbbf24" : "#f87171";

                return (
                  <div key={group.key} style={{ background: theme.bg.card, border: `1px solid ${isGroupExpanded ? "rgba(192,132,252,0.3)" : group.hasOpen ? "rgba(248,113,113,0.2)" : theme.border.default}`, borderRadius: 16, overflow: "hidden", transition: "border-color 0.15s" }}>
                    {/* Customer group header */}
                    <button
                      onClick={() => {
                        const next = isGroupExpanded ? null : group.key;
                        setExpandedCustomerKey(next);
                        if (next) group.sales.forEach(s => ensurePaymentsFor(s.id));
                      }}
                      style={{ width: "100%", padding: "14px 16px", display: "flex", justifyContent: "space-between", alignItems: "flex-start", background: "transparent", border: "none", cursor: "pointer", textAlign: "left", color: "inherit" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
                          <div style={{ fontWeight: 700, fontSize: 14, color: theme.text.primary }}>{group.customer_name}</div>
                          {group.hasOpen && (
                            <div style={{ background: "rgba(248,113,113,0.15)", border: "1px solid rgba(248,113,113,0.3)", borderRadius: 10, padding: "2px 8px", fontSize: 9, fontFamily: theme.font.mono, color: "#f87171", fontWeight: 600 }}>{openCount} open</div>
                          )}
                          {group.sales.length > 1 && (
                            <div style={{ background: "rgba(192,132,252,0.12)", border: "1px solid rgba(192,132,252,0.25)", borderRadius: 10, padding: "2px 8px", fontSize: 9, fontFamily: theme.font.mono, color: "#c084fc", fontWeight: 600 }}>{group.sales.length} sales</div>
                          )}
                          {totalReturns > 0 && (
                            <div style={{ background: "rgba(251,191,36,0.12)", border: "1px solid rgba(251,191,36,0.35)", borderRadius: 10, padding: "2px 8px", fontSize: 9, fontFamily: theme.font.mono, color: "#fbbf24", fontWeight: 700 }}>↩ {totalReturns} returned</div>
                          )}
                          {shopOwes > 0 && (
                            <div style={{ background: "rgba(192,132,252,0.15)", border: "1px solid rgba(192,132,252,0.45)", borderRadius: 10, padding: "2px 8px", fontSize: 9, fontFamily: theme.font.mono, color: "#c084fc", fontWeight: 700 }}>💸 We owe customer {fmt(shopOwes)}</div>
                          )}
                        </div>

                        {/* Progress bar */}
                        <div style={{ marginTop: 8, marginBottom: 6, width: "100%", maxWidth: 280 }}>
                          <div style={{ width: "100%", height: 6, borderRadius: 3, background: "rgba(255,255,255,0.06)", overflow: "hidden" }}>
                            <div style={{ width: `${pct}%`, height: "100%", background: barColor, borderRadius: 3, transition: "width 0.4s ease, background 0.3s ease" }} />
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 3, fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted }}>
                            <span style={{ color: barColor, fontWeight: 600 }}>{pct}% paid</span>
                            <span>{fmt(group.totalPaid)} / {fmt(totalOwed)}</span>
                          </div>
                        </div>

                        <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>
                          {[group.customer_phone || null, group.totalPaid > 0 && group.hasOpen ? `${fmt(group.totalPaid)} paid` : null].filter(Boolean).join(" · ")}
                        </div>
                      </div>

                      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2, flexShrink: 0, marginLeft: 12 }}>
                        {shopOwes > 0 ? (
                          <>
                            <div style={{ fontFamily: theme.font.mono, fontWeight: 700, fontSize: 15, color: "#c084fc" }}>{fmt(shopOwes)}</div>
                            <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#c084fc", fontWeight: 700 }}>we owe customer</div>
                          </>
                        ) : group.hasOpen ? (
                          <>
                            <div style={{ fontFamily: theme.font.mono, fontWeight: 700, fontSize: 15, color: "#f87171" }}>{fmt(group.totalOutstanding)}</div>
                            <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted }}>outstanding</div>
                          </>
                        ) : (
                          <>
                            <div style={{ fontFamily: theme.font.mono, fontWeight: 700, fontSize: 15, color: "#34d399" }}>{fmt(group.totalAmount)}</div>
                            <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#34d399" }}>all settled</div>
                          </>
                        )}
                        <div style={{ fontSize: 10, color: theme.text.muted, marginTop: 2 }}>{isGroupExpanded ? "▲" : "▼"}</div>
                      </div>
                    </button>

                    {isGroupExpanded && (
                      <div style={{ borderTop: `1px solid ${theme.border.default}` }}>

                        {/* Action row */}
                        <div style={{ padding: "10px 16px", borderBottom: `1px solid ${theme.border.default}`, display: "flex", gap: 8 }}>
                          {group.hasOpen && (
                            <>
                              <button
                                onClick={() => setPaySales(group.sales.filter(s => s.status === "pending" || s.status === "partial"))}
                                style={{ flex: 1, padding: "10px 14px", background: "rgba(52,211,153,0.1)", border: "1px solid rgba(52,211,153,0.3)", borderRadius: 10, color: "#34d399", fontFamily: theme.font.mono, fontSize: 12, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                                💰 Record Payment
                              </button>
                              <button
                                onClick={() => setSendStmtGroup(group)}
                                style={{ flex: 1, padding: "10px 14px", background: "rgba(192,132,252,0.1)", border: "1px solid rgba(192,132,252,0.3)", borderRadius: 10, color: "#c084fc", fontFamily: theme.font.mono, fontSize: 12, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                                📱 Send Statement
                              </button>
                            </>
                          )}
                        </div>

                        {group.sales.map((cs, csIdx, arr) => {
                          const saleReturns = creditReturns[cs.id] || [];
                          const balance     = owedByCustomer(cs, saleReturns);
                          const sc          = statusColor(cs.status);
                          const isOpen      = cs.status === "pending" || cs.status === "partial";
                          const isExpanded  = expandedCreditId === cs.id;
                          const payments    = creditPayments[cs.id] || [];
                          const loadingPay  = paymentsLoading === cs.id;
                          const isLast      = csIdx === arr.length - 1;

                          const returnedMap: Record<string, number> = {};
                          for (const ret of saleReturns) {
                            if (ret.product_id) returnedMap[ret.product_id] = (returnedMap[ret.product_id] || 0) + ret.quantity_returned;
                          }
                          const totalReturned = saleReturns.reduce((s, r) => s + r.quantity_returned, 0);
                          const hasReturnable = cs.items.some(item => (returnedMap[item.product_id] || 0) < item.quantity);

                          return (
                            <div key={cs.id} style={{ borderBottom: isLast ? "none" : `1px solid ${theme.border.default}` }}>
                              <div
                                onClick={() => toggleCreditCard(cs.id)}
                                style={{ width: "100%", padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "flex-start", background: isExpanded ? "rgba(6,182,212,0.03)" : "transparent", cursor: "pointer", textAlign: "left", color: "inherit" }}>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 3, flexWrap: "wrap" }}>
                                    <div style={{ background: `${sc}20`, border: `1px solid ${sc}50`, borderRadius: 10, padding: "2px 8px", fontSize: 9, fontFamily: theme.font.mono, color: sc, fontWeight: 600 }}>
                                      {statusLabel(cs.status)}
                                    </div>
                                    <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>
                                      {new Date(cs.created_at).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })} · {cs.seller_name}
                                    </div>
                                  </div>

                                  <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.secondary, display: "flex", flexWrap: "wrap", gap: 6 }}>
                                    {cs.items.map((item, i) => {
                                      const returned  = returnedMap[item.product_id] || 0;
                                      const remaining = item.quantity - returned;
                                      const last      = i === cs.items.length - 1;
                                      return (
                                        <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                                          {remaining === 0 ? (
                                            <>
                                              <span style={{ textDecoration: "line-through", opacity: 0.55 }}>{item.product_name} ×{item.quantity}</span>
                                              <span style={{ fontSize: 9, color: "#fbbf24", fontWeight: 700 }}>↩ returned</span>
                                            </>
                                          ) : (
                                            <>
                                              <span>{item.product_name} ×{remaining}</span>
                                              {returned > 0 && <span style={{ fontSize: 9, color: "#fbbf24", fontWeight: 700 }}>↩ {returned} of {item.quantity}</span>}
                                            </>
                                          )}
                                          {!last && <span style={{ opacity: 0.4 }}>·</span>}
                                        </span>
                                      );
                                    })}
                                  </div>

                                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
                                    <span style={{ fontSize: 9, fontFamily: theme.font.mono, color: "rgba(255,255,255,0.2)" }}>CR-{cs.id.slice(0, 8).toUpperCase()}</span>
                                    {totalReturned > 0 && (
                                      <span style={{ fontSize: 9, fontFamily: theme.font.mono, fontWeight: 700, color: "#fbbf24", background: "rgba(251,191,36,0.12)", border: "1px solid rgba(251,191,36,0.35)", borderRadius: 4, padding: "1px 6px" }}>
                                        ↩ {totalReturned} returned
                                      </span>
                                    )}
                                    {hasReturnable && (
                                      <>
                                        <button onClick={e => { e.stopPropagation(); setReturnTarget(cs); }}
                                          style={{ fontSize: 10, fontFamily: theme.font.mono, fontWeight: 700, color: "#f87171", background: "rgba(248,113,113,0.1)", border: "1px solid rgba(248,113,113,0.4)", borderRadius: 6, padding: "4px 10px", cursor: "pointer", display: "flex", alignItems: "center", gap: 4, whiteSpace: "nowrap" }}>
                                          ↩ Return Items
                                        </button>
                                        <button onClick={e => { e.stopPropagation(); setReplaceTarget(cs); }}
                                          style={{ fontSize: 10, fontFamily: theme.font.mono, fontWeight: 700, color: "#a78bfa", background: "rgba(167,139,250,0.1)", border: "1px solid rgba(167,139,250,0.4)", borderRadius: 6, padding: "4px 10px", cursor: "pointer", display: "flex", alignItems: "center", gap: 4, whiteSpace: "nowrap" }}>
                                          🔁 Replace
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>

                                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2, flexShrink: 0, marginLeft: 12 }}>
                                  <div style={{ fontFamily: theme.font.mono, fontWeight: 700, fontSize: 13, color: isOpen ? "#f87171" : "#34d399" }}>
                                    {isOpen ? fmt(balance) : fmt(cs.amount)}
                                  </div>
                                  <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted }}>{isOpen ? "balance" : "total"}</div>
                                  {cs.amount_paid > 0 && isOpen && (
                                    <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#34d399" }}>{fmt(cs.amount_paid)} paid</div>
                                  )}
                                  <div style={{ fontSize: 10, color: theme.text.muted, marginTop: 1 }}>{isExpanded ? "▲" : "▼"}</div>
                                </div>
                              </div>

                              {isExpanded && (
                                <div style={{ borderTop: `1px solid ${theme.border.default}` }}>
                                  {/* Items */}
                                  <div style={{ padding: "10px 16px", display: "flex", flexDirection: "column", gap: 4, background: "rgba(255,255,255,0.01)" }}>
                                    <div style={{ ...tinyLabel, marginBottom: 4 }}>Items</div>
                                    {cs.items.map((item, idx) => {
                                      const returned   = returnedMap[item.product_id] || 0;
                                      const remaining  = item.quantity - returned;
                                      const isFullyOut = remaining === 0;
                                      return (
                                        <div key={idx} style={{
                                          display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8,
                                          fontSize: 11, fontFamily: theme.font.mono, color: theme.text.secondary,
                                          padding: returned > 0 ? "5px 8px" : 0, borderRadius: 6,
                                          background: isFullyOut ? "rgba(107,114,128,0.06)" : returned > 0 ? "rgba(251,191,36,0.05)" : "transparent",
                                          border: isFullyOut ? "1px solid rgba(107,114,128,0.2)" : returned > 0 ? "1px solid rgba(251,191,36,0.15)" : "none",
                                        }}>
                                          <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, overflow: "hidden" }}>
                                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textDecoration: isFullyOut ? "line-through" : "none", opacity: isFullyOut ? 0.6 : 1 }}>
                                              {isFullyOut ? `${item.quantity}×` : `${remaining}×`} {item.product_name}
                                            </span>
                                            {isFullyOut && (
                                              <span style={{ fontSize: 9, fontFamily: theme.font.mono, fontWeight: 700, color: "#6b7280", background: "rgba(107,114,128,0.12)", border: "1px solid rgba(107,114,128,0.3)", borderRadius: 4, padding: "1px 6px", flexShrink: 0 }}>
                                                ↩ fully returned ({returned}/{item.quantity})
                                              </span>
                                            )}
                                            {!isFullyOut && returned > 0 && (
                                              <span style={{ fontSize: 9, fontFamily: theme.font.mono, fontWeight: 700, color: "#fbbf24", background: "rgba(251,191,36,0.12)", border: "1px solid rgba(251,191,36,0.3)", borderRadius: 4, padding: "1px 6px", flexShrink: 0 }}>
                                                ↩ {returned} of {item.quantity} returned
                                              </span>
                                            )}
                                          </span>
                                          <span style={{ flexShrink: 0 }}>{isFullyOut ? "—" : fmt(remaining * item.unit_price)}</span>
                                        </div>
                                      );
                                    })}
                                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontFamily: theme.font.mono, borderTop: `1px solid ${theme.border.default}`, paddingTop: 6, marginTop: 4 }}>
                                      <span style={{ color: theme.text.muted }}>Total</span>
                                      <span style={{ color: theme.accent.gold, fontWeight: 700 }}>{fmt(cs.amount)}</span>
                                    </div>
                                  </div>

                                  {/* Payment history for this sale */}
                                  <div style={{ padding: "10px 16px 12px", borderTop: `1px solid ${theme.border.default}` }}>
                                    <div style={{ ...tinyLabel, marginBottom: 8 }}>
                                      Payment History {payments.length > 0 && `(${payments.length})`}
                                    </div>
                                    {loadingPay ? (
                                      <div style={{ display: "flex", justifyContent: "center", padding: "10px 0" }}>
                                        <div style={{ width: 16, height: 16, border: "2px solid rgba(52,211,153,0.2)", borderTopColor: "#34d399", borderRadius: "50%", animation: "spin 0.7s linear infinite" }} />
                                      </div>
                                    ) : payments.length === 0 ? (
                                      <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.muted, fontStyle: "italic" }}>No payments recorded yet</div>
                                    ) : (() => {
                                      const orderedPayments = [...payments].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                                      const { afterPayment } = buildBalanceTimeline(cs.amount, payments, saleReturns);
                                      return (
                                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                          {orderedPayments.map((p, idx) => {
                                            const runningBal = afterPayment.get(p.id);
                                            return (
                                              <div key={p.id} style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                                                <div style={{ width: 22, height: 22, borderRadius: "50%", background: "rgba(52,211,153,0.1)", border: "1px solid rgba(52,211,153,0.25)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, flexShrink: 0, fontFamily: theme.font.mono, color: "#34d399", fontWeight: 700, marginTop: 1 }}>{idx + 1}</div>
                                                <div style={{ flex: 1, minWidth: 0 }}>
                                                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                                                    <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.primary, fontWeight: 600 }}>{fmt(p.amount)}</div>
                                                    {runningBal !== undefined && (
                                                      <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: runningBal > 0 ? "rgba(248,113,113,0.75)" : "#34d399", flexShrink: 0 }}>Bal: {fmt(runningBal)}</div>
                                                    )}
                                                  </div>
                                                  <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted }}>
                                                    {p.payment_method === "cash" ? "💵 Cash" : "📱 M-Pesa"}{p.mpesa_ref ? ` · ${p.mpesa_ref}` : ""}
                                                  </div>
                                                  {p.collected_by_name && (
                                                    <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: "#60a5fa", marginTop: 2 }}>
                                                      Collected by {p.collected_by_name}{p.collected_by_agent_id && ` (${p.collected_by_agent_id})`}
                                                    </div>
                                                  )}
                                                </div>
                                                <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, flexShrink: 0 }}>
                                                  {new Date(p.created_at).toLocaleDateString("en-KE", { day: "numeric", month: "short" })}
                                                </div>
                                              </div>
                                            );
                                          })}
                                          <div style={{ display: "flex", justifyContent: "space-between", borderTop: `1px solid ${theme.border.default}`, paddingTop: 6, marginTop: 2, fontSize: 11, fontFamily: theme.font.mono }}>
                                            <span style={{ color: theme.text.muted }}>Total paid</span>
                                            <span style={{ color: "#34d399", fontWeight: 700 }}>{fmt(cs.amount_paid)}</span>
                                          </div>
                                          {isOpen && (
                                            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontFamily: theme.font.mono }}>
                                              <span style={{ color: theme.text.muted }}>Remaining</span>
                                              <span style={{ color: "#f87171", fontWeight: 700 }}>{fmt(balance)}</span>
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })()}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {/* Unified payment history (whole customer) */}
                        {(() => {
                          const allPmts = group.sales
                            .flatMap(s => (creditPayments[s.id] ?? []))
                            .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                          const allReturns = group.sales.flatMap(s => creditReturns[s.id] ?? []);
                          const { afterPayment: balanceAfter } = buildBalanceTimeline(group.totalAmount, allPmts, allReturns);
                          const allLoaded = group.sales.every(s => creditPayments[s.id] !== undefined);

                          return (
                            <div style={{ padding: "12px 16px", borderBottom: `1px solid ${theme.border.default}` }}>
                              <div style={{ ...tinyLabel, marginBottom: 8 }}>Payment History {allLoaded ? `(${allPmts.length})` : ""}</div>
                              {!allLoaded ? (
                                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <div style={{ width: 14, height: 14, border: "2px solid rgba(52,211,153,0.2)", borderTopColor: "#34d399", borderRadius: "50%", animation: "spin 0.7s linear infinite", flexShrink: 0 }} />
                                  <span style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.muted }}>Loading…</span>
                                </div>
                              ) : allPmts.length === 0 ? (
                                <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.muted, fontStyle: "italic" }}>No payments recorded yet</div>
                              ) : (
                                <div style={{ display: "flex", flexDirection: "column", gap: 0, background: "rgba(255,255,255,0.02)", border: `1px solid ${theme.border.default}`, borderRadius: 10, overflow: "hidden" }}>
                                  {allPmts.map((p, idx) => {
                                    const runningBalance = balanceAfter.get(p.id) ?? group.totalAmount;
                                    return (
                                      <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderBottom: idx < allPmts.length - 1 ? `1px solid ${theme.border.default}` : "none" }}>
                                        <div style={{ width: 28, height: 28, borderRadius: "50%", background: "rgba(52,211,153,0.1)", border: "1px solid rgba(52,211,153,0.25)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontFamily: theme.font.mono, color: "#34d399", fontWeight: 700, flexShrink: 0 }}>{idx + 1}</div>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                                            <span style={{ fontSize: 13, fontFamily: theme.font.mono, fontWeight: 700, color: "#34d399" }}>+{fmt(Number(p.amount))}</span>
                                            <span style={{ fontSize: 9, fontFamily: theme.font.mono, color: p.payment_method === "mpesa" ? "#06b6d4" : "#34d399", background: p.payment_method === "mpesa" ? "rgba(6,182,212,0.1)" : "rgba(52,211,153,0.1)", border: `1px solid ${p.payment_method === "mpesa" ? "rgba(6,182,212,0.25)" : "rgba(52,211,153,0.25)"}`, borderRadius: 4, padding: "1px 6px" }}>
                                              {p.payment_method === "mpesa" ? "M-Pesa" : "Cash"}
                                            </span>
                                          </div>
                                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 2 }}>
                                            <span style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted }}>
                                              {new Date(p.created_at).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" })} {new Date(p.created_at).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" })}
                                              {p.collected_by_name ? ` · ${p.collected_by_name}` : ""}
                                            </span>
                                            <span style={{ fontSize: 9, fontFamily: theme.font.mono, color: runningBalance > 0 ? "rgba(248,113,113,0.7)" : "#34d399" }}>Bal: {fmt(runningBalance)}</span>
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {/* Bottom summary */}
                        <div style={{ padding: "14px 16px", background: "rgba(255,255,255,0.02)", borderTop: `1px solid ${theme.border.default}`, display: "flex", flexDirection: "column", gap: 8 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em" }}>Total Paid</span>
                            <span style={{ fontSize: 16, fontFamily: theme.font.mono, fontWeight: 800, color: "#34d399" }}>{fmt(group.totalPaid)}</span>
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em" }}>Total Balance</span>
                            <span style={{ fontSize: 16, fontFamily: theme.font.mono, fontWeight: 800, color: group.hasOpen ? "#f87171" : "#34d399" }}>
                              {group.hasOpen ? fmt(group.totalOutstanding) : "Settled ✓"}
                            </span>
                          </div>
                          {shopOwes > 0 && (
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                              <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: "#c084fc", textTransform: "uppercase", letterSpacing: "0.06em" }}>💸 We Owe Customer (pay later)</span>
                              <span style={{ fontSize: 16, fontFamily: theme.font.mono, fontWeight: 800, color: "#c084fc" }}>{fmt(shopOwes)}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* ══ Pagination ══ */}
          {totalCreditPages > 1 && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "0 4px" }}>
              <button onClick={() => setCreditPage(p => Math.max(1, p - 1))} disabled={safeCreditPage === 1} style={pagerBtn(safeCreditPage === 1)}>← Prev</button>
              <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, textAlign: "center" }}>
                Page {safeCreditPage} of {totalCreditPages} · {(safeCreditPage - 1) * CREDIT_PAGE_SIZE + 1}–{Math.min(safeCreditPage * CREDIT_PAGE_SIZE, filteredCreditGroups.length)} of {filteredCreditGroups.length}
              </div>
              <button onClick={() => setCreditPage(p => Math.min(totalCreditPages, p + 1))} disabled={safeCreditPage === totalCreditPages} style={pagerBtn(safeCreditPage === totalCreditPages)}>Next →</button>
            </div>
          )}
        </>
      )}

      {/* ══ Modals ══ */}
      {paySales && (
        <RecordPaymentModal
          sales={paySales} creditReturns={creditReturns}
          agents={agents} lockout={lockout} isMobile={isMobile}
          onClose={() => setPaySales(null)}
          onDone={refreshAfter}
        />
      )}
      {returnTarget && (
        <ReturnModal
          sale={returnTarget} productAttrs={productAttrs}
          agents={agents} lockout={lockout} isMobile={isMobile}
          onClose={() => setReturnTarget(null)}
          onDone={id => refreshAfter([id])}
        />
      )}
      {replaceTarget && (
        <ReplaceModal
          sale={replaceTarget} creditReturns={creditReturns} productAttrs={productAttrs}
          agents={agents} lockout={lockout} isMobile={isMobile}
          onClose={() => setReplaceTarget(null)}
          onDone={id => refreshAfter([id])}
        />
      )}
      {sendStmtGroup && (
        <SendStatementModal
          group={sendStmtGroup} creditReturns={creditReturns}
          productAttrs={productAttrs} businessName={businessName}
          onClose={() => setSendStmtGroup(null)}
        />
      )}
    </div>
  );
}
// features/activity/expenses/ExpensesTab.tsx
//
// Self-contained: loads its own expenses, subscribes to its own realtime
// updates, owns its filters/pagination and hosts the Log / Edit modals.
// The parent passes only what is genuinely shared across tabs.

import { useState, useEffect, useCallback } from "react";
import { useTheme } from "../../../context/ThemeContext";
import { useShopAuth } from "../../../context/ShopAuthContext";
import { supabase } from "../../../lib/supabase";
import type { QueuedExpense } from "../../../lib/offlineQueue";
import { fmt } from "../shared/format";
import { useMiscQueue } from "../shared/useMiscQueue";
import type { ChartRange } from "../shared/chartRange";
import type { ShopAgent } from "../shared/types";
import type { PinLockout } from "../shared/usePinLockout";
import ExpensesCharts from "./ExpensesCharts";
import LogExpenseModal from "./LogExpenseModal";
import EditExpenseModal from "./EditExpenseModal";
import type { Expense, ExpenseSource } from "./types";

const EXP_PAGE_SIZE = 15;
type DateFilter = "all" | "today" | "week" | "month" | "year" | "specific";

export default function ExpensesTab({ agents, lockout, isMobile }: {
  agents: ShopAgent[];
  lockout: PinLockout;
  isMobile: boolean;
}) {
  const { theme } = useTheme();
  const { shop } = useShopAuth();
  const queuedItems = useMiscQueue();

  const [expenses, setExpenses]     = useState<Expense[]>([]);
  const [expLoading, setExpLoading] = useState(false);

  const [subTab, setSubTab]             = useState<"list" | "charts">("list");
  const [chartsRange, setChartsRange]   = useState<ChartRange>("today");
  const [search, setSearch]             = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | ExpenseSource>("all");
  const [dateFilter, setDateFilter]     = useState<DateFilter>("all");
  const [monthFilter, setMonthFilter]   = useState("");
  const [page, setPage]                 = useState(1);

  const [logOpen, setLogOpen]       = useState(false);
  const [editTarget, setEditTarget] = useState<Expense | null>(null);

  // ── Data ──────────────────────────────────────────────────────────────
  const fetchExpenses = useCallback(async () => {
    if (!shop) return;
    setExpLoading(true);
    const { data } = await supabase.rpc("get_shop_expenses", { p_shop_id: shop.id });
    setExpenses((data || []) as Expense[]);
    setExpLoading(false);
  }, [shop]);

  useEffect(() => { fetchExpenses(); }, [fetchExpenses]);

  useEffect(() => {
    if (!shop) return;
    const ch = supabase.channel("shop-expenses-live-req")
      .on("postgres_changes", { event: "*", schema: "public", table: "shop_expenses", filter: `shop_id=eq.${shop.id}` }, fetchExpenses)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [shop, fetchExpenses]);

  useEffect(() => { setPage(1); }, [search, sourceFilter, dateFilter, monthFilter]);

  // ── Filtering ─────────────────────────────────────────────────────────
  const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0);

  const filteredExpenses = expenses.filter(e => {
    if (sourceFilter !== "all" && e.source !== sourceFilter) return false;

    if (search.trim()) {
      const q = search.toLowerCase();
      const hay = `${e.description} ${e.logged_by_name} ${e.source_label ?? ""} ${e.amount}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    const d = new Date(e.expense_date || e.created_at);
    const now = new Date();
    if (dateFilter === "today") {
      if (d.toDateString() !== now.toDateString()) return false;
    } else if (dateFilter === "week") {
      const start = new Date(now);
      start.setDate(now.getDate() - now.getDay());
      start.setHours(0, 0, 0, 0);
      if (d < start) return false;
    } else if (dateFilter === "month") {
      if (d.getMonth() !== now.getMonth() || d.getFullYear() !== now.getFullYear()) return false;
    } else if (dateFilter === "year") {
      if (d.getFullYear() !== now.getFullYear()) return false;
    } else if (dateFilter === "specific" && monthFilter) {
      const [y, m] = monthFilter.split("-").map(Number);
      if (d.getFullYear() !== y || d.getMonth() !== m - 1) return false;
    }
    return true;
  });

  const filteredExpTotal  = filteredExpenses.reduce((s, e) => s + e.amount, 0);
  const filteredShopTotal = filteredExpenses.filter(e => e.source === "shop").reduce((s, e) => s + e.amount, 0);
  const filteredExtTotal  = filteredExpTotal - filteredShopTotal;

  const totalPages  = Math.max(1, Math.ceil(filteredExpenses.length / EXP_PAGE_SIZE));
  const safePage    = Math.min(page, totalPages);
  const pagedExpenses = filteredExpenses.slice((safePage - 1) * EXP_PAGE_SIZE, safePage * EXP_PAGE_SIZE);

  const queuedExpenses = queuedItems.filter(i => "loggedBy" in i);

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

  return (
    <div style={{ padding: isMobile ? "16px 16px 100px" : "24px 40px 100px", display: "flex", flexDirection: "column", gap: 14 }}>
      <style>{`
        .exp-row { transition: background 0.12s; }
        .exp-row:hover { background: rgba(255,255,255,0.03) !important; }
      `}</style>

      {/* ── Sub-tabs ── */}
      <div style={{ display: "flex", gap: 0, borderBottom: `1px solid ${theme.border.default}` }}>
        {(["list", "charts"] as const).map(k => (
          <button key={k} onClick={() => setSubTab(k)}
            style={{
              padding: "10px 16px", border: "none",
              borderBottom: `2px solid ${subTab === k ? theme.accent.cyan : "transparent"}`,
              background: "transparent",
              color: subTab === k ? theme.accent.cyan : theme.text.muted,
              fontFamily: theme.font.mono, fontSize: 12,
              fontWeight: subTab === k ? 700 : 500, cursor: "pointer",
            }}>
            {k === "list" ? "📋 List" : "📊 Charts"}
          </button>
        ))}
      </div>

      {subTab === "charts" ? (
        <ExpensesCharts expenses={expenses} range={chartsRange} setRange={setChartsRange} isMobile={isMobile} />
      ) : (
        <>
          <div style={{ display: "flex", justifyContent: "center" }}>
            <button onClick={() => setLogOpen(true)}
              style={{ padding: "9px 20px", background: "rgba(248,113,113,0.12)", border: "1px solid rgba(248,113,113,0.35)", borderRadius: 50, color: "#f87171", fontFamily: theme.font.display, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
              + Log Expense
            </button>
          </div>

          {/* Summary card */}
          <div style={{ background: theme.bg.card, border: "1px solid rgba(248,113,113,0.2)", borderRadius: 14, padding: "16px 18px" }}>
            <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.07em", marginBottom: 8 }}>
              Total{filteredExpenses.length !== expenses.length ? " (filtered)" : ""} Expenses
            </div>
            <div style={{ fontFamily: theme.font.display, fontWeight: 800, fontSize: isMobile ? 22 : 26, color: theme.accent.red }}>
              {fmt(filteredExpTotal)}
            </div>
            <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 4 }}>
              {filteredExpenses.length} record{filteredExpenses.length !== 1 ? "s" : ""}
              {filteredExpenses.length !== expenses.length && (
                <> · <span style={{ opacity: 0.6 }}>of {expenses.length} total ({fmt(totalExpenses)})</span></>
              )}
            </div>
            {filteredExpTotal > 0 && filteredExtTotal > 0 && (
              <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px dashed ${theme.border.default}`, display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, fontFamily: theme.font.mono }}>
                  <span style={{ color: theme.text.muted }}>🏪 Shop-funded</span>
                  <span style={{ color: theme.accent.red }}>{fmt(filteredShopTotal)}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, fontFamily: theme.font.mono }}>
                  <span style={{ color: "#c084fc" }}>👤 Owner / loan / other</span>
                  <span style={{ color: "#c084fc" }}>{fmt(filteredExtTotal)}</span>
                </div>
              </div>
            )}
          </div>

          {/* Filter bar */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10, background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 12, padding: "12px 14px" }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <div style={{ position: "relative", flex: 1, minWidth: isMobile ? "100%" : 220 }}>
                <span style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", fontSize: 13, opacity: 0.4, pointerEvents: "none" }}>🔍</span>
                <input type="text" value={search} onChange={e => setSearch(e.target.value)}
                  placeholder="Search description, person, amount…"
                  style={{ width: "100%", boxSizing: "border-box", padding: "9px 12px 9px 32px", background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 9, color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12, outline: "none" }} />
              </div>
              <select value={sourceFilter} onChange={e => setSourceFilter(e.target.value as "all" | ExpenseSource)}
                style={{ background: theme.bg.input, border: `1px solid ${theme.border.default}`, borderRadius: 9, padding: "9px 12px", color: theme.text.primary, fontFamily: theme.font.mono, fontSize: 12, outline: "none", cursor: "pointer", minWidth: 130 }}>
                <option value="all">All sources</option>
                <option value="shop">🏪 Shop</option>
                <option value="owner">👤 Owner</option>
                <option value="loan">🏦 Loan</option>
                <option value="other">✏️ Other</option>
              </select>
            </div>

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.06em", paddingRight: 4 }}>Date</span>
              {([
                { key: "all",   label: "All time"   },
                { key: "today", label: "Today"      },
                { key: "week",  label: "This week"  },
                { key: "month", label: "This month" },
                { key: "year",  label: "This year"  },
              ] as const).map(({ key, label }) => (
                <button key={key} type="button"
                  onClick={() => { setDateFilter(key); setMonthFilter(""); }}
                  style={chip(dateFilter === key)}>
                  {label}
                </button>
              ))}
              {/* Specific month chip (native input overlaid) */}
              <div style={{ ...chip(dateFilter === "specific" && !!monthFilter), position: "relative", overflow: "hidden", display: "inline-flex", alignItems: "center", gap: 4 }}>
                📅 {monthFilter
                  ? new Date(monthFilter + "-01").toLocaleDateString("en-KE", { month: "short", year: "numeric" })
                  : "Month"}
                <input type="month" value={monthFilter}
                  onChange={e => { setMonthFilter(e.target.value); setDateFilter(e.target.value ? "specific" : "all"); }}
                  style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "pointer", border: "none", padding: 0, margin: 0 }} />
              </div>
            </div>
          </div>

          {/* Queued offline expenses */}
          {queuedExpenses.map(i => {
            const q = i as QueuedExpense;
            return (
              <div key={q.id} style={{ background: "rgba(251,191,36,0.05)", border: "1px solid rgba(251,191,36,0.25)", borderRadius: 14, padding: "14px 16px", display: "flex", alignItems: "center", gap: 12 }}>
                <div style={{ width: 36, height: 36, borderRadius: 10, background: "rgba(251,191,36,0.12)", border: "1px solid rgba(251,191,36,0.3)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16, flexShrink: 0 }}>⏳</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{q.description}</div>
                  <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2 }}>
                    {q.loggedByName} · <span style={{ color: "#fbbf24" }}>queued offline</span>
                  </div>
                </div>
                <div style={{ fontFamily: theme.font.mono, fontWeight: 700, fontSize: 14, color: "#fbbf24", flexShrink: 0 }}>{fmt(q.amount)}</div>
              </div>
            );
          })}

          {/* Body */}
          {expLoading ? (
            <div style={{ textAlign: "center", padding: "40px 0" }}>
              <div style={{ width: 22, height: 22, border: "3px solid rgba(248,113,113,0.2)", borderTopColor: theme.accent.red, borderRadius: "50%", animation: "spin 0.8s linear infinite", margin: "0 auto" }} />
            </div>
          ) : expenses.length === 0 && queuedExpenses.length === 0 ? (
            <div style={{ textAlign: "center", padding: "50px 20px", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 16 }}>
              <div style={{ fontSize: 44, opacity: 0.2, marginBottom: 12 }}>💸</div>
              <div style={{ color: theme.text.muted, fontSize: 13, fontFamily: theme.font.mono }}>No expenses recorded yet</div>
              <div style={{ color: theme.text.muted, fontSize: 11, fontFamily: theme.font.mono, marginTop: 5, opacity: 0.6 }}>Tap the button above to add one</div>
            </div>
          ) : expenses.length === 0 ? null : filteredExpenses.length === 0 ? (
            <div style={{ textAlign: "center", padding: "50px 20px", background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 16 }}>
              <div style={{ fontSize: 44, opacity: 0.2, marginBottom: 12 }}>🔍</div>
              <div style={{ color: theme.text.muted, fontSize: 13, fontFamily: theme.font.mono }}>No expenses match your filters</div>
              <div style={{ color: theme.text.muted, fontSize: 11, fontFamily: theme.font.mono, marginTop: 5, opacity: 0.6 }}>Try clearing your filters</div>
            </div>
          ) : (
            <>
              <div style={{ background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 16, overflow: "hidden" }}>
                {pagedExpenses.map((exp, i) => {
                  const isShop   = exp.source === "shop";
                  const srcIcon  = exp.source === "shop" ? "🏪" : exp.source === "owner" ? "👤" : exp.source === "loan" ? "🏦" : "✏️";
                  const srcLabel = exp.source === "shop" ? "Shop" : exp.source === "owner" ? "Owner" : exp.source === "loan" ? "Loan" : (exp.source_label || "Other");
                  const dLabel   = new Date(exp.expense_date || exp.created_at).toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" });
                  return (
                    <div key={exp.id} className="exp-row"
                      style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "14px 16px", borderBottom: i < pagedExpenses.length - 1 ? `1px solid ${theme.border.default}` : "none" }}>
                      <div style={{
                        width: 36, height: 36, borderRadius: 10,
                        background: isShop ? "rgba(248,113,113,0.1)" : "rgba(192,132,252,0.1)",
                        border:     isShop ? "1px solid rgba(248,113,113,0.2)" : "1px solid rgba(192,132,252,0.2)",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        fontSize: 16, flexShrink: 0,
                      }}>💸</div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                          <div style={{ fontWeight: 600, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0, flex: 1 }}>
                            {exp.description}
                          </div>
                          <div style={{ fontFamily: theme.font.mono, fontWeight: 700, fontSize: 14, color: isShop ? theme.accent.red : "rgba(248,113,113,0.6)", flexShrink: 0 }}>
                            {fmt(exp.amount)}
                          </div>
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginTop: 4 }}>
                          <span style={{
                            fontSize: 9, fontFamily: theme.font.mono, fontWeight: 700,
                            padding: "2px 7px", borderRadius: 4,
                            background: isShop ? "rgba(248,113,113,0.12)" : "rgba(192,132,252,0.12)",
                            border:     isShop ? "1px solid rgba(248,113,113,0.3)" : "1px solid rgba(192,132,252,0.3)",
                            color:      isShop ? "#f87171" : "#c084fc",
                            letterSpacing: "0.04em",
                          }}>
                            {srcIcon} {srcLabel.toUpperCase()}
                          </span>
                          <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>{exp.logged_by_name}</span>
                          <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, opacity: 0.5 }}>·</span>
                          <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted }}>{dLabel}</span>
                          {exp.updated_at !== exp.created_at && (
                            <>
                              <span style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, opacity: 0.5 }}>·</span>
                              <span style={{ fontSize: 9, fontFamily: theme.font.mono, color: "rgba(255,255,255,0.3)", fontStyle: "italic" }}>edited</span>
                            </>
                          )}
                        </div>
                      </div>
                      <button onClick={() => setEditTarget(exp)}
                        style={{ marginTop: 2, background: "transparent", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 6, padding: "4px 9px", color: theme.text.muted, fontFamily: theme.font.mono, fontSize: 10, cursor: "pointer", flexShrink: 0 }}>
                        Edit
                      </button>
                    </div>
                  );
                })}
              </div>

              {totalPages > 1 && (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "0 4px" }}>
                  <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={safePage === 1} style={pagerBtn(safePage === 1)}>
                    ← Prev
                  </button>
                  <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, textAlign: "center" }}>
                    Page {safePage} of {totalPages} · {(safePage - 1) * EXP_PAGE_SIZE + 1}–{Math.min(safePage * EXP_PAGE_SIZE, filteredExpenses.length)} of {filteredExpenses.length}
                  </div>
                  <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={safePage === totalPages} style={pagerBtn(safePage === totalPages)}>
                    Next →
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {logOpen && (
        <LogExpenseModal
          agents={agents} lockout={lockout} isMobile={isMobile}
          onClose={() => setLogOpen(false)}
          onSaved={fetchExpenses}
        />
      )}
      {editTarget && (
        <EditExpenseModal
          expense={editTarget}
          agents={agents} lockout={lockout} isMobile={isMobile}
          onClose={() => setEditTarget(null)}
          onSaved={fetchExpenses}
        />
      )}
    </div>
  );
}
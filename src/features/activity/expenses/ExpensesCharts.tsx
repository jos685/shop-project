// features/activity/expenses/ExpensesCharts.tsx

import { useTheme } from "../../../context/ThemeContext";
import { fmt } from "../shared/format";
import { getChartRangeBounds, inRange } from "../shared/chartRange";
import type { ChartRange } from "../shared/chartRange";
import RangeChips from "../shared/RangeChips";
import { ChartCard, ChartDonut, ChartLegend, ChartBarsH, ChartTrendArea } from "../shared/ChartPrimitives";
import type { ChartSlice } from "../shared/ChartPrimitives";
import { expenseBucketize } from "./expenseMath";
import type { Expense } from "./types";

export default function ExpensesCharts({ expenses, range, setRange, isMobile }: {
  expenses: Expense[];
  range: ChartRange;
  setRange: (r: ChartRange) => void;
  isMobile: boolean;
}) {
  const { theme } = useTheme();
  const { start, end } = getChartRangeBounds(range);
  const rows = expenses.filter(e => inRange(new Date(e.expense_date || e.created_at), start, end));

  const trend = expenseBucketize(expenses, range);
  const total = rows.reduce((s, e) => s + e.amount, 0);
  const cash  = rows.reduce((s, e) => s + Number(e.cash_amount  || 0), 0);
  const mpesa = rows.reduce((s, e) => s + Number(e.mpesa_amount || 0), 0);

  const bySource: ChartSlice[] = (["shop", "owner", "loan", "other"] as const).map(src => ({
    label: src === "shop" ? "🏪 Shop" : src === "owner" ? "👤 Owner" : src === "loan" ? "🏦 Loan" : "✏️ Other",
    value: rows.filter(e => e.source === src).reduce((s, e) => s + e.amount, 0),
    color: src === "shop" ? "#f87171" : src === "owner" ? "#c084fc" : src === "loan" ? "#fbbf24" : "#6b7280",
  }));

  const byAgentMap = new Map<string, number>();
  for (const e of rows) byAgentMap.set(e.logged_by_name, (byAgentMap.get(e.logged_by_name) || 0) + e.amount);
  const byAgent = [...byAgentMap.entries()]
    .map(([label, value]) => ({ label, value, color: "#06b6d4" }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8);

  const cashSlices: ChartSlice[] = [
    { label: "💵 Cash",   value: cash,  color: "#34d399" },
    { label: "📱 M-Pesa", value: mpesa, color: "#06b6d4" },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <RangeChips range={range} setRange={setRange} theme={theme} />

      <ChartCard title="Spending trend" sub={`${fmt(total)} · ${rows.length} record${rows.length !== 1 ? "s" : ""}`} theme={theme}>
        <ChartTrendArea points={trend} color="#f87171" format={fmt} theme={theme} />
      </ChartCard>

      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 12 }}>
        <ChartCard title="Cash vs M-Pesa" sub="how expenses were paid" theme={theme}>
          <ChartDonut slices={cashSlices} centerLabel={fmt(total)} centerSub="total" theme={theme} />
          <ChartLegend slices={cashSlices} format={fmt} theme={theme} />
        </ChartCard>
        <ChartCard title="By source" sub="whose money paid" theme={theme}>
          <ChartDonut slices={bySource} centerLabel={fmt(total)} centerSub="total" theme={theme} />
          <ChartLegend slices={bySource} format={fmt} theme={theme} />
        </ChartCard>
      </div>

      <ChartCard title="By agent" sub="who spent the most" theme={theme}>
        <ChartBarsH items={byAgent} format={fmt} theme={theme} />
      </ChartCard>
    </div>
  );
}
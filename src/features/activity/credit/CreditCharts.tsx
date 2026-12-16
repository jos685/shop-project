// features/activity/credit/CreditCharts.tsx

import { useTheme } from "../../../context/ThemeContext";
import { fmt } from "../shared/format";
import { getChartRangeBounds, inRange } from "../shared/chartRange";
import type { ChartRange } from "../shared/chartRange";
import RangeChips from "../shared/RangeChips";
import { ChartCard, ChartDonut, ChartLegend, ChartBarsH, ChartStackedBars } from "../shared/ChartPrimitives";
import type { ChartSlice } from "../shared/ChartPrimitives";
import { owedByCustomer, owedByShop, groupByCustomer, creditPaymentBuckets } from "./CreditMath";
import type { CreditSale, CreditPayment, TransactionReturn } from "./types";

export default function CreditCharts({ creditSales, creditReturns, creditPayments, range, setRange }: {
  creditSales: CreditSale[];
  creditReturns: Record<string, TransactionReturn[]>;
  creditPayments: Record<string, CreditPayment[]>;
  range: ChartRange;
  setRange: (r: ChartRange) => void;
}) {
  const { theme } = useTheme();
  const { start, end } = getChartRangeBounds(range);
  const inSales = creditSales.filter(s => inRange(new Date(s.created_at), start, end));

  const paid        = inSales.reduce((s, x) => s + x.amount_paid, 0);
  const outstanding = inSales.reduce((s, x) => s + owedByCustomer(x, creditReturns[x.id] || []), 0);
  const weOwe       = inSales.reduce((s, x) => s + owedByShop(x,     creditReturns[x.id] || []), 0);

  const momentumBuckets = creditPaymentBuckets(inSales, creditPayments, range);
  const paymentsLoading = inSales.some(s => creditPayments[s.id] === undefined);

  const groups = groupByCustomer(inSales, creditReturns)
    .filter(g => g.totalOutstanding > 0)
    .sort((a, b) => b.totalOutstanding - a.totalOutstanding)
    .slice(0, 6);
  const topDebtors = groups.map(g => ({
    label: g.customer_name,
    sub: g.customer_phone || "",
    value: g.totalOutstanding,
    color: "#f87171",
  }));

  const portfolioSlices: ChartSlice[] = [
    { label: "✅ Collected",   value: paid,        color: "#34d399" },
    { label: "⏳ Outstanding", value: outstanding, color: "#f87171" },
    ...(weOwe > 0 ? [{ label: "💸 We owe customer", value: weOwe, color: "#c084fc" }] : []),
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <RangeChips range={range} setRange={setRange} theme={theme} />

      <ChartCard title="Portfolio health" sub="collected · outstanding · owed to customers" theme={theme}>
        <ChartDonut slices={portfolioSlices} centerLabel={fmt(paid + outstanding + weOwe)} centerSub="portfolio" theme={theme} />
        <ChartLegend slices={portfolioSlices} format={fmt} theme={theme} />
      </ChartCard>

      <ChartCard title="Collection momentum" sub="cash vs M-Pesa payments" theme={theme}>
        {paymentsLoading ? (
          <div style={{ display: "flex", justifyContent: "center", padding: "28px 0" }}>
            <div style={{ width: 18, height: 18, border: "2px solid rgba(52,211,153,0.2)", borderTopColor: "#34d399", borderRadius: "50%", animation: "spin 0.7s linear infinite" }} />
          </div>
        ) : (
          <ChartStackedBars buckets={momentumBuckets} format={fmt} theme={theme} />
        )}
      </ChartCard>

      <ChartCard title="Top debtors" sub={topDebtors.length === 0 ? "no outstanding balances" : `top ${topDebtors.length} by outstanding`} theme={theme}>
        <ChartBarsH items={topDebtors} format={fmt} theme={theme} />
      </ChartCard>
    </div>
  );
}
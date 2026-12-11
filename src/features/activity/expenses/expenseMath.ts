// features/activity/expenses/expenseMath.ts

import type { Expense } from "./types";
import { getChartRangeBounds, inRange, type ChartRange } from "../shared/chartRange";

export function expenseBucketize(expenses: Expense[], range: ChartRange): { label: string; value: number }[] {
  const { start, end } = getChartRangeBounds(range);
  const rows = expenses
    .map(e => ({ e, d: new Date(e.expense_date || e.created_at) }))
    .filter(x => inRange(x.d, start, end));

  if (range === "today") {
    const buckets = Array.from({ length: 8 }, (_, i) => ({ label: `${String(i * 3).padStart(2, "0")}h`, value: 0 }));
    for (const { e } of rows) {
      const h = new Date(e.created_at).getHours();
      buckets[Math.floor(h / 3)].value += e.amount;
    }
    return buckets;
  }
  if (range === "week") {
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const buckets = names.map(n => ({ label: n, value: 0 }));
    for (const { d, e } of rows) buckets[d.getDay()].value += e.amount;
    return buckets;
  }
  if (range === "month") {
    const now = new Date();
    const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const buckets = Array.from({ length: days }, (_, i) => ({ label: String(i + 1), value: 0 }));
    for (const { d, e } of rows) buckets[d.getDate() - 1].value += e.amount;
    return buckets;
  }
  if (range === "year") {
    const names = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    const buckets = names.map(n => ({ label: n, value: 0 }));
    for (const { d, e } of rows) buckets[d.getMonth()].value += e.amount;
    return buckets;
  }
  // all time
  if (rows.length === 0) return [];
  const minT = Math.min(...rows.map(r => r.d.getTime()));
  const minD = new Date(minT);
  const cursor = new Date(minD.getFullYear(), minD.getMonth(), 1);
  const buckets: { label: string; value: number }[] = [];
  const now = new Date();
  while (cursor <= now) {
    buckets.push({ label: cursor.toLocaleDateString("en-KE", { month: "short", year: "2-digit" }), value: 0 });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  for (const { d, e } of rows) {
    const idx = (d.getFullYear() - minD.getFullYear()) * 12 + (d.getMonth() - minD.getMonth());
    if (idx >= 0 && idx < buckets.length) buckets[idx].value += e.amount;
  }
  return buckets;
}
// features/activity/shared/chartRange.ts

export type ChartRange = "today" | "week" | "month" | "year" | "all";

export function getChartRangeBounds(range: ChartRange): { start: Date | null; end: Date | null } {
  const now = new Date();
  const end = new Date(now); end.setHours(23, 59, 59, 999);
  let start: Date | null = null;
  if (range === "today")      { start = new Date(now); start.setHours(0, 0, 0, 0); }
  else if (range === "week")  { start = new Date(now); start.setDate(now.getDate() - now.getDay()); start.setHours(0, 0, 0, 0); }
  else if (range === "month") { start = new Date(now.getFullYear(), now.getMonth(), 1); }
  else if (range === "year")  { start = new Date(now.getFullYear(), 0, 1); }
  return { start, end: range === "all" ? null : end };
}

export const inRange = (d: Date, s: Date | null, e: Date | null) =>
  (!s || d >= s) && (!e || d <= e);
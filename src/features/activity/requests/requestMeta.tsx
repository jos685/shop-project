// features/activity/requests/requestMeta.tsx

import type { RequestType, RequestStatus } from "./types";

export const REQUEST_TYPES: { value: RequestType; label: string; icon: string; desc: string; color: string }[] = [
  { value: "stock_request", label: "Stock Request",   icon: "📦", desc: "Request more stock of a product",         color: "#06b6d4" },
  { value: "damage_report", label: "Damage / Loss",   icon: "⚠️", desc: "Report damaged or lost product",          color: "#f87171" },
  { value: "demand_report", label: "Customer Demand", icon: "📣", desc: "Customers asking for a product you lack", color: "#a78bfa" },
  { value: "message",       label: "General Message", icon: "💬", desc: "Send a message or note to your owner",    color: "#34d399" },
];

export function statusBadge(status: RequestStatus) {
  const map = {
    pending:  { label: "Pending",  bg: "rgba(234,179,8,0.12)",   border: "rgba(234,179,8,0.3)",   color: "#fbbf24" },
    approved: { label: "Approved", bg: "rgba(52,211,153,0.12)",  border: "rgba(52,211,153,0.3)",  color: "#34d399" },
    rejected: { label: "Rejected", bg: "rgba(248,113,113,0.12)", border: "rgba(248,113,113,0.3)", color: "#f87171" },
  };
  const s = map[status];
  return (
    <span style={{ background: s.bg, border: `1px solid ${s.border}`, color: s.color, borderRadius: 6, padding: "2px 8px", fontSize: 10, fontFamily: "DM Mono, monospace", fontWeight: 500 }}>
      {s.label}
    </span>
  );
}
// features/activity/shared/ChartPrimitives.tsx
// Hand-rolled SVG chart pieces, moved unchanged from PosRequests.

import type { ReactNode } from "react";

export interface ChartSlice { label: string; value: number; color: string }

export function ChartCard({ title, sub, theme, children }: {
  title: string; sub?: string; theme: any; children: ReactNode;
}) {
  return (
    <div style={{ background: theme.bg.card, border: `1px solid ${theme.border.default}`, borderRadius: 14, padding: "14px 16px" }}>
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, textTransform: "uppercase", letterSpacing: "0.07em", fontWeight: 700 }}>{title}</div>
        {sub && <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 2, opacity: 0.7 }}>{sub}</div>}
      </div>
      {children}
    </div>
  );
}

export function ChartDonut({ slices, size = 168, thickness = 24, centerLabel, centerSub, theme }: {
  slices: ChartSlice[]; size?: number; thickness?: number;
  centerLabel?: string; centerSub?: string; theme: any;
}) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  if (total <= 0) {
    return <div style={{ textAlign: "center", padding: "28px 0", color: theme.text.muted, fontFamily: theme.font.mono, fontSize: 11 }}>No data in this period</div>;
  }
  const r = (size - thickness) / 2;
  const c = size / 2;
  const circ = 2 * Math.PI * r;
  let acc = 0;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: "block", margin: "0 auto" }}>
      <circle cx={c} cy={c} r={r} fill="none" stroke={theme.border.default} strokeWidth={thickness} />
      {slices.map((s, i) => {
        if (s.value <= 0) return null;
        const dash = circ * (s.value / total);
        const el = (
          <circle key={i} cx={c} cy={c} r={r} fill="none" stroke={s.color} strokeWidth={thickness}
            strokeDasharray={`${dash} ${circ - dash}`} strokeDashoffset={-acc}
            transform={`rotate(-90 ${c} ${c})`} />
        );
        acc += dash;
        return el;
      })}
      {centerLabel && (
        <text x={c} y={c - 2} textAnchor="middle"
          style={{ fontFamily: "DM Mono, monospace", fontSize: 14, fontWeight: 800, fill: theme.text.primary }}>{centerLabel}</text>
      )}
      {centerSub && (
        <text x={c} y={c + 14} textAnchor="middle"
          style={{ fontFamily: "DM Mono, monospace", fontSize: 9, fill: theme.text.muted }}>{centerSub}</text>
      )}
    </svg>
  );
}

export function ChartLegend({ slices, format, theme }: { slices: ChartSlice[]; format: (n: number) => string; theme: any }) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 12 }}>
      {slices.map((s, i) => {
        const pct = total > 0 ? Math.round((s.value / total) * 100) : 0;
        return (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div style={{ width: 10, height: 10, borderRadius: 3, background: s.color, flexShrink: 0 }} />
            <div style={{ flex: 1, fontSize: 11, fontFamily: theme.font.mono, color: theme.text.secondary }}>{s.label}</div>
            <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.primary, fontWeight: 700 }}>{format(s.value)}</div>
            <div style={{ fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted, minWidth: 32, textAlign: "right" }}>{pct}%</div>
          </div>
        );
      })}
    </div>
  );
}

export function ChartBarsH({ items, format, theme }: {
  items: { label: string; value: number; color: string; sub?: string }[];
  format: (n: number) => string; theme: any;
}) {
  if (items.length === 0) {
    return <div style={{ textAlign: "center", padding: "28px 0", color: theme.text.muted, fontFamily: theme.font.mono, fontSize: 11 }}>No data in this period</div>;
  }
  const max = Math.max(...items.map(i => i.value), 1);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {items.map((it, i) => (
        <div key={i}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
            <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: theme.text.primary, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0, flex: 1 }}>
              {it.label}{it.sub && <span style={{ color: theme.text.muted, marginLeft: 6 }}>· {it.sub}</span>}
            </div>
            <div style={{ fontSize: 11, fontFamily: theme.font.mono, color: it.color, fontWeight: 700, flexShrink: 0, marginLeft: 8 }}>{format(it.value)}</div>
          </div>
          <div style={{ width: "100%", height: 6, borderRadius: 3, background: "rgba(255,255,255,0.06)", overflow: "hidden" }}>
            <div style={{ width: `${(it.value / max) * 100}%`, height: "100%", background: it.color, borderRadius: 3, transition: "width 0.4s ease" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ChartTrendArea({ points, color, format, theme }: {
  points: { label: string; value: number }[]; color: string;
  format: (n: number) => string; theme: any;
}) {
  if (points.length < 2 || points.every(p => p.value === 0)) {
    return <div style={{ textAlign: "center", padding: "28px 0", color: theme.text.muted, fontFamily: theme.font.mono, fontSize: 11 }}>Not enough data — add more records to see a trend</div>;
  }
  const max = Math.max(...points.map(p => p.value), 1);
  const W = 300, H = 100, padX = 2, padY = 8;
  const innerW = W - padX * 2, innerH = H - padY * 2;
  const stepX = innerW / (points.length - 1);
  const xy = (i: number, v: number) => [padX + i * stepX, padY + innerH - (v / max) * innerH] as const;
  const line = points.map((p, i) => { const [x, y] = xy(i, p.value); return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`; }).join(" ");
  const area = `${line} L${(padX + innerW).toFixed(1)},${(padY + innerH).toFixed(1)} L${padX},${(padY + innerH).toFixed(1)} Z`;
  const gradId = `trend-${color.replace(/[^a-z0-9]/gi, "")}`;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ display: "block", width: "100%", height: 110 }}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.35" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1={padX} y1={padY + innerH} x2={padX + innerW} y2={padY + innerH} stroke={theme.border.default} strokeWidth="1" />
        <path d={area} fill={`url(#${gradId})`} />
        <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6, fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted }}>
        <span>{points[0].label}</span>
        <span>peak {format(max)}</span>
        <span>{points[points.length - 1].label}</span>
      </div>
    </div>
  );
}

export function ChartStackedBars({ buckets, format, theme }: {
  buckets: { label: string; cash: number; mpesa: number }[];
  format: (n: number) => string; theme: any;
}) {
  const max = Math.max(...buckets.map(b => b.cash + b.mpesa), 1);
  if (buckets.length === 0 || buckets.every(b => b.cash + b.mpesa === 0)) {
    return <div style={{ textAlign: "center", padding: "28px 0", color: theme.text.muted, fontFamily: theme.font.mono, fontSize: 11 }}>No payments in this period</div>;
  }
  return (
    <div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 110, padding: "0 2px" }}>
        {buckets.map((b, i) => {
          const total = b.cash + b.mpesa;
          const hPct = total / max;
          const cPct = total > 0 ? (b.cash / total) * 100 : 0;
          const mPct = total > 0 ? (b.mpesa / total) * 100 : 0;
          return (
            <div key={i} title={`${b.label}: ${format(total)}`}
              style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", height: "100%", justifyContent: "flex-end", minWidth: 0 }}>
              <div style={{ width: "100%", height: `${hPct * 100}%`, display: "flex", flexDirection: "column", borderRadius: 3, overflow: "hidden" }}>
                {cPct > 0 && <div style={{ height: `${cPct}%`, background: "#34d399" }} />}
                {mPct > 0 && <div style={{ height: `${mPct}%`, background: "#06b6d4" }} />}
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6, fontSize: 9, fontFamily: theme.font.mono, color: theme.text.muted }}>
        <span>{buckets[0].label}</span>
        <span>{buckets[buckets.length - 1].label}</span>
      </div>
      <div style={{ display: "flex", gap: 14, marginTop: 10, justifyContent: "center", fontSize: 10, fontFamily: theme.font.mono }}>
        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <div style={{ width: 8, height: 8, borderRadius: 2, background: "#34d399" }} />
          <span style={{ color: theme.text.muted }}>Cash</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <div style={{ width: 8, height: 8, borderRadius: 2, background: "#06b6d4" }} />
          <span style={{ color: theme.text.muted }}>M-Pesa</span>
        </div>
      </div>
    </div>
  );
}
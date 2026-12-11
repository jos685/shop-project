// features/activity/shared/RangeChips.tsx

import type { ChartRange } from "./chartRange";

export default function RangeChips({ range, setRange, theme }: {
  range: ChartRange; setRange: (r: ChartRange) => void; theme: any;
}) {
  const opts: { key: ChartRange; label: string }[] = [
    { key: "today", label: "Today"      },
    { key: "week",  label: "This week"  },
    { key: "month", label: "This month" },
    { key: "year",  label: "This year"  },
    { key: "all",   label: "All time"   },
  ];
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {opts.map(o => {
        const active = range === o.key;
        return (
          <button key={o.key} onClick={() => setRange(o.key)}
            style={{
              padding: "5px 11px", borderRadius: 20,
              border: `1px solid ${active ? theme.accent.cyan : theme.border.default}`,
              background: active ? "rgba(6,182,212,0.12)" : "transparent",
              color: active ? theme.accent.cyan : theme.text.muted,
              fontFamily: theme.font.mono, fontSize: 11,
              fontWeight: active ? 700 : 500, cursor: "pointer",
            }}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
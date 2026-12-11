// features/activity/shared/AgentList.tsx

import { useTheme } from "../../../context/ThemeContext";
import type { ShopAgent } from "./types";

interface AgentListProps {
  agents: ShopAgent[];
  onSelect: (sa: ShopAgent) => void;
}

export default function AgentList({ agents, onSelect }: AgentListProps) {
  const { theme } = useTheme();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {agents.map(sa => (
        <button key={sa.id} onClick={() => onSelect(sa)}
          style={{ padding: "11px 14px", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 11, background: "rgba(255,255,255,0.02)", cursor: "pointer", display: "flex", alignItems: "center", gap: 12, textAlign: "left" }}>
          <div style={{ width: 36, height: 36, borderRadius: "50%", background: "rgba(6,182,212,0.1)", border: "1px solid rgba(6,182,212,0.2)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 14, color: theme.accent.cyan, flexShrink: 0 }}>
            {sa.agent.avatar || sa.agent.name.charAt(0).toUpperCase()}
          </div>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: theme.text.primary }}>{sa.agent.name}</div>
            <div style={{ fontSize: 10, fontFamily: theme.font.mono, color: theme.text.muted, marginTop: 1 }}>{sa.agent.agent_id}</div>
          </div>
        </button>
      ))}
    </div>
  );
}
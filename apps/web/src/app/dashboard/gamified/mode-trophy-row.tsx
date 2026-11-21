"use client";

import { metricModeLabel, type AgentTrophy } from "@/lib/gamified-agents";

const KIND_LABEL: Record<AgentTrophy["kind"], string> = {
  ribbon: "Ribbon",
  medal: "Top 3",
  dual: "Dual threat",
  graduate: "Graduate",
};

export function ModeTrophyRow({ trophies }: { trophies: AgentTrophy[] }) {
  if (trophies.length === 0) {
    return <span className="muted ag-trophy-empty">No trophies yet</span>;
  }
  return (
    <ul className="ag-trophy-row" aria-label="Mode trophies">
      {trophies.map((t, i) => (
        <li
          key={`${t.mode}-${t.kind}-${i}`}
          className={`ag-trophy ag-trophy--${t.kind}`}
          title={`${metricModeLabel(t.mode)} · ${KIND_LABEL[t.kind]}`}
        >
          <span className="ag-trophy-glyph" aria-hidden>
            {t.kind === "medal" ? "◆" : t.kind === "dual" ? "◈" : t.kind === "graduate" ? "★" : "▮"}
          </span>
          <span className="ag-trophy-label">
            {metricModeLabel(t.mode).slice(0, 1)}
          </span>
        </li>
      ))}
    </ul>
  );
}

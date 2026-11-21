"use client";

import { useEffect, useState } from "react";
import type { MetricMode } from "./types";
import { MODE_LANES } from "./types";

type Trophy = {
  mode: MetricMode;
  ribbon: boolean;
  medal: boolean;
};

/** Lightweight trophies from per-mode leaderboard peek (workspace-local). */
export function ModeTrophyRow({ agentId }: { agentId: string }) {
  const [trophies, setTrophies] = useState<Trophy[]>([]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const out: Trophy[] = [];
      for (const lane of MODE_LANES) {
        const res = await fetch(`/api/v1/leaderboard?mode=${lane.id}&window=30d&limit=25`);
        if (!res.ok) continue;
        const j = await res.json().catch(() => ({}));
        const row = (j.rows ?? []).find((r: { agentId: string }) => r.agentId === agentId);
        if (!row) continue;
        out.push({
          mode: lane.id,
          ribbon: row.decisionCount >= 10,
          medal: row.eligibility === "ok" && row.rank != null && row.rank <= 3,
        });
      }
      if (!cancelled) setTrophies(out);
    })();
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  if (!trophies.length) {
    return <span className="muted" style={{ fontSize: "0.75rem" }}>No trophies yet</span>;
  }

  return (
    <div className="ag-trophies" title="Mode trophies (workspace-local)">
      {trophies.map((t) => (
        <span
          key={t.mode}
          className={`ag-trophy${t.medal ? " is-medal" : ""}${t.ribbon ? " is-ribbon" : ""}`}
          title={`${t.mode}${t.medal ? " · top 3" : t.ribbon ? " · ribbon" : ""}`}
        >
          {t.mode[0]!.toUpperCase()}
        </span>
      ))}
    </div>
  );
}

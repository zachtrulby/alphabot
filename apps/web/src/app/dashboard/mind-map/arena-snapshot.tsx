"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { metricModeFromBotMode } from "../agents/types";

export function ArenaSnapshot() {
  const [line, setLine] = useState<string | null>(null);
  const [cold, setCold] = useState(false);

  useEffect(() => {
    void (async () => {
      const ws = await fetch("/api/v1/workspace").then((r) => r.json()).catch(() => ({}));
      const mode = metricModeFromBotMode(ws.botMode);
      const agentsRes = await fetch("/api/v1/agents");
      if (agentsRes.status === 404) {
        setCold(true);
        setLine(null);
        return;
      }
      const agents = await agentsRes.json().catch(() => ({}));
      const active = (agents.agents ?? []).find((a: { isActive?: boolean }) => a.isActive);
      if (!active) {
        setCold(true);
        setLine(null);
        return;
      }
      const board = await fetch(`/api/v1/leaderboard?mode=${mode}&window=30d&limit=50`)
        .then((r) => r.json())
        .catch(() => ({}));
      const row = (board.rows ?? []).find((r: { agentId: string }) => r.agentId === active.id);
      if (!row || row.eligibility !== "ok" || row.rank == null) {
        setCold(true);
        setLine(null);
        return;
      }
      setCold(false);
      setLine(
        `#${row.rank} · Hit-rate ${(row.hitRate * 100).toFixed(1)}% · Profit $${Number(row.profitUsd).toFixed(2)} · ${mode}`,
      );
    })();
  }, []);

  return (
    <div className="mm-arena-snapshot row" style={{ justifyContent: "space-between" }}>
      <div>
        {cold || !line ? (
          <>
            Run ticks to earn a rank · <Link href="/dashboard/arena">Open arena</Link>
          </>
        ) : (
          <>
            Arena snapshot: <strong>{line}</strong>
          </>
        )}
      </div>
      <Link href="/dashboard/arena">Open arena →</Link>
    </div>
  );
}

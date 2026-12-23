"use client";

import { useEffect, useRef, useState } from "react";
import { formatUsd } from "@/lib/gamified-agents";
import { formatTapePnlPct } from "@/lib/trade-tape";
import type { MetricMode } from "@/lib/gamified-agents";

export type TapeOutcome = {
  id: string;
  symbol: string;
  side: string;
  hit: boolean;
  pnlUsd: number;
  notionalUsd: number;
  /** pnl / notional in percent, rounded to 2 decimals; null when unknown. */
  pnlPct?: number | null;
  resolvedAt: string;
  metricMode: string;
};

type Props = {
  agentId: string;
  mode: MetricMode;
  initial: TapeOutcome[];
};

export function TradeTape({ agentId, mode, initial }: Props) {
  const [outcomes, setOutcomes] = useState<TapeOutcome[]>(initial);
  const [streamMode, setStreamMode] = useState<"sse" | "poll" | "off">("off");
  const [flashId, setFlashId] = useState<string | null>(null);
  const seen = useRef<Set<string>>(new Set(initial.map((o) => o.id)));

  useEffect(() => {
    setOutcomes(initial);
    seen.current = new Set(initial.map((o) => o.id));
  }, [initial]);

  useEffect(() => {
    let cancelled = false;
    let es: EventSource | null = null;
    let pollId: ReturnType<typeof setInterval> | null = null;

    const apply = (next: TapeOutcome[]) => {
      if (cancelled) return;
      const fresh = next.filter((o) => !seen.current.has(o.id));
      for (const o of fresh) seen.current.add(o.id);
      setOutcomes(next);
      if (fresh[0]) {
        setFlashId(fresh[0].id);
        window.setTimeout(() => setFlashId((id) => (id === fresh[0]!.id ? null : id)), 1200);
      }
    };

    const poll = async () => {
      const qs = mode ? `?mode=${mode}&limit=40` : "?limit=40";
      const res = await fetch(`/api/v1/agents/${agentId}/outcomes${qs}`);
      if (!res.ok) return;
      const j = (await res.json()) as { outcomes?: TapeOutcome[] };
      apply(j.outcomes ?? []);
    };

    const modeQs = mode ? `?mode=${encodeURIComponent(mode)}` : "";
    try {
      es = new EventSource(`/api/v1/agents/${agentId}/outcomes/stream${modeQs}`);
      es.addEventListener("tape", (ev) => {
        try {
          const data = JSON.parse((ev as MessageEvent).data) as { outcomes?: TapeOutcome[] };
          setStreamMode("sse");
          apply(data.outcomes ?? []);
        } catch {
          /* ignore */
        }
      });
      es.onerror = () => {
        es?.close();
        es = null;
        if (cancelled) return;
        setStreamMode("poll");
        void poll();
        if (!pollId) pollId = setInterval(() => void poll(), 4000);
      };
    } catch {
      setStreamMode("poll");
      void poll();
      pollId = setInterval(() => void poll(), 4000);
    }

    return () => {
      cancelled = true;
      es?.close();
      if (pollId) clearInterval(pollId);
    };
  }, [agentId, mode]);

  return (
    <section className="card">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <h2 style={{ margin: 0, fontSize: "1rem" }}>Trade tape</h2>
        <span className="muted" style={{ fontSize: "0.75rem" }}>
          {streamMode === "sse" ? (
            <>
              <span className="mm-live-dot" style={{ marginRight: 6 }} />
              live SSE
            </>
          ) : streamMode === "poll" ? (
            "live · poll"
          ) : (
            "connecting…"
          )}
        </span>
      </div>
      {outcomes.length === 0 ? (
        <p className="muted" style={{ marginBottom: 0 }}>
          Waiting for fills… Start the bot or run a mind-map tick.
        </p>
      ) : (
        <table
          className="desk-tape"
          style={{ width: "100%", fontSize: "0.85rem", marginTop: "0.75rem", borderCollapse: "collapse" }}
        >
          <thead>
            <tr className="muted">
              <th align="left">Time</th>
              <th align="left">Trade</th>
              <th align="right">PnL</th>
              <th align="left">Mode</th>
            </tr>
          </thead>
          <tbody>
            {outcomes.map((o) => (
              <tr
                key={o.id}
                className={flashId === o.id ? "desk-tape-flash" : undefined}
                style={{ borderTop: "1px solid var(--border)" }}
              >
                <td>{new Date(o.resolvedAt).toLocaleTimeString()}</td>
                <td>
                  {o.side.toUpperCase()} {o.symbol}
                  <span className="muted"> · {formatUsd(o.notionalUsd)}</span>
                </td>
                <td align="right" className={o.pnlUsd >= 0 ? "ok" : "bad"}>
                  {formatUsd(o.pnlUsd)}
                  {o.pnlPct != null ? <span className="muted"> ({formatTapePnlPct(o.pnlPct)})</span> : null}
                  {o.side === "hold" ? " · mark" : o.hit ? "" : " · miss"}
                </td>
                <td className="muted">{o.metricMode}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

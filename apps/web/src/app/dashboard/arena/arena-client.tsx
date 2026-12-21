"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errText } from "@/lib/api-client";
import {
  formatHitRate,
  formatUsd,
  metricModeLabel,
  metricModes,
  toApiWindow,
  uiMetricWindows,
  workspaceLane,
  type ArenaRow,
  type MetricMode,
  type UiMetricWindow,
  WARMUP_SAMPLES,
} from "@/lib/gamified-agents";
import { DashboardNav } from "../dashboard-nav";
import { QuantAvatar } from "../components/quant-avatar";

type MetricBoard = "hitRate" | "profit" | "score";

export function ArenaClient({
  initialMode,
  highlightId,
}: {
  initialMode?: MetricMode;
  highlightId?: string;
} = {}) {
  const [mode, setMode] = useState<MetricMode>(initialMode ?? "paper");
  const [window, setWindow] = useState<UiMetricWindow>("30d");
  const [board, setBoard] = useState<MetricBoard>("score");
  const [rows, setRows] = useState<ArenaRow[]>([]);
  const [botRunning, setBotRunning] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [disabled, setDisabled] = useState(false);

  useEffect(() => {
    void (async () => {
      const w = await api<{ botMode: string }>("/api/v1/workspace");
      if (w.ok && !initialMode) setMode(workspaceLane(w.body.botMode));
      const bot = await api<{ bot: { status?: string } | null; runningCount?: number }>("/api/v1/bot");
      if (bot.ok) setBotRunning((bot.body.runningCount ?? 0) > 0 || bot.body.bot?.status === "running");
      setReady(true);
    })();
  }, [initialMode]);

  const refresh = useCallback(async () => {
    const apiWindow = toApiWindow(window);
    const r = await api<{ rows: ArenaRow[] }>(
      `/api/v1/leaderboard?mode=${mode}&window=${apiWindow}`,
    );
    if (r.status === 404) {
      setDisabled(true);
      setMsg("Gamified agents are off for this workspace (feature flag gamified_agents).");
      return;
    }
    setDisabled(false);
    if (!r.ok) {
      setMsg(errText(r.body.error));
      return;
    }
    setRows(r.body.rows ?? []);
    setMsg(null);
  }, [mode, window]);

  useEffect(() => {
    if (!ready) return;
    void refresh();
  }, [ready, refresh]);

  const sorted = useMemo(() => {
    const eligible = rows.filter((r) => r.eligibility === "ok");
    const rest = rows.filter((r) => r.eligibility !== "ok");
    const cmp = (a: ArenaRow, b: ArenaRow) => {
      if (board === "hitRate") {
        return b.hitRate - a.hitRate || b.profitVolumeUsd - a.profitVolumeUsd;
      }
      if (board === "profit") {
        return b.profitVolumeUsd - a.profitVolumeUsd || b.hitRate - a.hitRate;
      }
      // Composite score (architecture §5.3) — default board from API order, client re-sort.
      return b.score - a.score || b.profitUsd - a.profitUsd;
    };
    const ranked = [...eligible].sort(cmp).map((r, i) => ({ ...r, rank: i + 1 }));
    return [...ranked, ...rest];
  }, [rows, board]);

  const podium = sorted.filter((r) => r.eligibility === "ok").slice(0, 3);

  if (disabled) {
    return (
      <main className="ar-shell">
        <h1 style={{ marginTop: 0 }}>Arena</h1>
        <p className="muted">{msg}</p>
        <p className="muted" style={{ fontSize: "0.9rem" }}>
          Enable the <code>gamified_agents</code> feature flag for this workspace, then refresh.
        </p>
        <DashboardNav />
      </main>
    );
  }

  return (
    <main className="ar-shell">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.65rem" }}>
        <div>
          <p className="ag-kicker">Alphabot · your arena</p>
          <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.75rem", letterSpacing: "-0.02em" }}>Arena</h1>
        </div>
        <DashboardNav />
      </div>

      <p className="ar-honesty muted">
        Rankings use historical fills and simulations in this workspace. Past hit-rate and profit do
        not guarantee future results.
      </p>

      <div className="ar-tabs" role="tablist" aria-label="Mode lane">
        {metricModes.map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            className={`ar-tab${mode === m ? " is-active" : ""}`}
            onClick={() => setMode(m)}
          >
            {metricModeLabel(m)}
            {m === "live" && botRunning ? <span className="mm-live-dot" style={{ marginLeft: 6 }} /> : null}
          </button>
        ))}
      </div>

      <div className="row" style={{ margin: "0.75rem 0", gap: "0.5rem" }}>
        <div className="ar-toggle" role="group" aria-label="Board metric">
          <button
            type="button"
            className={board === "hitRate" ? "is-on" : ""}
            onClick={() => setBoard("hitRate")}
          >
            Highest hit-rate
          </button>
          <button
            type="button"
            className={board === "profit" ? "is-on" : ""}
            onClick={() => setBoard("profit")}
          >
            Highest profit volume
          </button>
          <button
            type="button"
            className={board === "score" ? "is-on" : ""}
            onClick={() => setBoard("score")}
          >
            Composite score
          </button>
        </div>
        <div className="ar-window">
          {uiMetricWindows.map((w) => (
            <button
              key={w}
              type="button"
              className={`btn btn-ghost${window === w ? " ag-tf-on" : ""}`}
              style={{ padding: "0.3rem 0.55rem", fontSize: "0.8rem" }}
              onClick={() => setWindow(w)}
              disabled={w === "all" && mode !== "backtest"}
              title={w === "all" && mode !== "backtest" ? "All is default for backtest" : undefined}
            >
              {w}
            </button>
          ))}
        </div>
      </div>

      {mode === "backtest" ? (
        <p className="muted" style={{ fontSize: "0.85rem" }}>
          Backtest board is <strong>simulated</strong> — not cash P&amp;L.
        </p>
      ) : null}

      {msg ? <p className="bad">{msg}</p> : null}

      {podium.length > 0 ? (
        <div className="ar-podium" aria-label="Top 3">
          {podium.map((r, i) => (
            <Link key={r.agentId} href={`/dashboard/floor/${r.agentId}`} className={`ar-podium-slot ar-metal-${i + 1}`}>
              <div className="ar-podium-rank">#{i + 1}</div>
              <div className="quant-avatar-inline" style={{ margin: "0.35rem 0 0.15rem" }}>
                <QuantAvatar
                  id={r.agentId}
                  name={r.displayName}
                  size={40}
                  status={r.isActive ? "live" : "idle"}
                />
                <div className="ar-podium-name" style={{ margin: 0 }}>
                  {r.displayName}
                  {r.isActive ? <span className="ag-pill">Running</span> : null}
                </div>
              </div>
              <div className="muted" style={{ fontSize: "0.85rem" }}>
                {board === "score"
                  ? `score ${r.score.toFixed(1)} · ${formatHitRate(r.hitRate)}`
                  : `${formatHitRate(r.hitRate)} · ${formatUsd(r.profitVolumeUsd)} vol`}
              </div>
            </Link>
          ))}
        </div>
      ) : null}

      <section className="card ar-board">
        <ul className="ar-list">
          {sorted.map((r) => {
            const warming = r.decisionCount < WARMUP_SAMPLES;
            const rankLabel = r.rank != null ? `#${r.rank}` : "—";
            return (
              <li
                key={r.agentId}
                className={[
                  warming || r.eligibility !== "ok" ? "is-warm" : "",
                  highlightId === r.agentId ? "is-highlight" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <Link href={`/dashboard/floor/${r.agentId}`} className="ar-row">
                  <span className="ar-rank">{rankLabel}</span>
                  <span className="ar-name quant-avatar-inline">
                    <QuantAvatar
                      id={r.agentId}
                      name={r.displayName}
                      size={32}
                      status={r.isActive ? "live" : "idle"}
                    />
                    <span>
                      {r.displayName}
                      {r.isActive ? <span className="ag-pill">Running</span> : null}
                      {r.eligibility === "insufficient_samples" || warming ? (
                        <span className="ag-pill ag-pill--warm">Warming up</span>
                      ) : null}
                    </span>
                  </span>
                  <span className="ar-metric">
                    {formatHitRate(r.hitRate)} <span className="muted">(n={r.decisionCount})</span>
                  </span>
                  <span className="ar-metric">
                    {board === "score" ? r.score.toFixed(1) : formatUsd(r.profitUsd)}
                  </span>
                  <span className="ar-actions muted">Watch</span>
                </Link>
              </li>
            );
          })}
        </ul>
        {sorted.length === 0 ? (
          <p className="muted">
            No agents yet.{" "}
            <Link href="/dashboard/floor">Hire on Floor</Link>
          </p>
        ) : null}
      </section>
    </main>
  );
}

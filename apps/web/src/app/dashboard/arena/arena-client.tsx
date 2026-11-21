"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  MODE_LANES,
  metricModeFromBotMode,
  type LeaderboardRow,
  type MetricMode,
  type MetricWindow,
  pct,
  usd,
} from "../agents/types";

type SortKey = "hitRate" | "profitVolumeUsd" | "score";

export function ArenaClient({
  initialMode,
  highlightId,
}: {
  initialMode?: MetricMode;
  highlightId?: string;
}) {
  const [mode, setMode] = useState<MetricMode>(initialMode ?? "paper");
  const [window, setWindow] = useState<MetricWindow>(mode === "backtest" ? "all" : "30d");
  const [sort, setSort] = useState<SortKey>("score");
  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [disabled, setDisabled] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState<string | null>(null);

  useEffect(() => {
    void fetch("/api/v1/workspace")
      .then((r) => r.json())
      .then((j) => {
        setWorkspaceMode(j.botMode ?? null);
        if (!initialMode && j.botMode) setMode(metricModeFromBotMode(j.botMode));
      })
      .catch(() => null);
  }, [initialMode]);

  const load = useCallback(async () => {
    setMsg(null);
    // mode is required — never request a mixed board
    const res = await fetch(`/api/v1/leaderboard?mode=${mode}&window=${window}&limit=50`);
    const j = await res.json().catch(() => ({}));
    if (res.status === 404) {
      setDisabled(true);
      setMsg(j.error ?? "Gamified agents feature flag is off.");
      setRows([]);
      return;
    }
    if (!res.ok) {
      setMsg(j.error ?? "Failed to load arena");
      setRows([]);
      return;
    }
    setDisabled(false);
    setRows(j.rows ?? []);
  }, [mode, window]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (mode === "backtest" && window !== "all") setWindow("all");
  }, [mode, window]);

  const sorted = useMemo(() => {
    const eligible = rows.filter((r) => r.eligibility === "ok");
    const warm = rows.filter((r) => r.eligibility !== "ok");
    const cmp = (a: LeaderboardRow, b: LeaderboardRow) => {
      if (sort === "hitRate") return b.hitRate - a.hitRate || b.profitVolumeUsd - a.profitVolumeUsd;
      if (sort === "profitVolumeUsd")
        return b.profitVolumeUsd - a.profitVolumeUsd || b.hitRate - a.hitRate;
      return b.score - a.score || b.profitUsd - a.profitUsd;
    };
    const ranked = [...eligible].sort(cmp).map((r, i) => ({ ...r, rank: i + 1 }));
    return [...ranked, ...warm.map((r) => ({ ...r, rank: null }))];
  }, [rows, sort]);

  const podium = useMemo(
    () => sorted.filter((r) => r.eligibility === "ok" && r.rank != null && r.rank <= 3).slice(0, 3),
    [sorted],
  );

  return (
    <main className="ar-shell">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "1rem" }}>
        <div>
          <p className="ag-kicker">Your arena</p>
          <h1 style={{ margin: "0.15rem 0 0" }}>Arena</h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", maxWidth: 540 }}>
            Mode lanes are leagues — paper never ranks against live. Twin boards for hit-rate and
            profit volume (client sort within one mode).
          </p>
        </div>
        <div className="row">
          <Link className="btn btn-ghost" href="/dashboard/agents">
            Agents →
          </Link>
          <Link className="btn btn-ghost" href="/dashboard">
            ← Dashboard
          </Link>
        </div>
      </div>

      <div className="ar-mode-tabs" role="tablist" aria-label="Metric mode">
        {MODE_LANES.map((lane) => (
          <button
            key={lane.id}
            type="button"
            role="tab"
            aria-selected={mode === lane.id}
            className={`ar-mode-tab${mode === lane.id ? " is-on" : ""}`}
            onClick={() => setMode(lane.id)}
          >
            {lane.label}
            {workspaceMode && metricModeFromBotMode(workspaceMode) === lane.id ? (
              <span className="ar-mode-hint">workspace</span>
            ) : null}
          </button>
        ))}
      </div>

      <div className="row" style={{ margin: "0.85rem 0" }}>
        <div className="ar-subtoggle" role="group" aria-label="Board sort">
          {(
            [
              ["hitRate", "Highest hit-rate"],
              ["profitVolumeUsd", "Highest profit volume"],
              ["score", "Composite score"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`ar-subtab${sort === k ? " is-on" : ""}`}
              onClick={() => setSort(k)}
            >
              {label}
            </button>
          ))}
        </div>
        <select
          className="input"
          value={window}
          onChange={(e) => setWindow(e.target.value as MetricWindow)}
          aria-label="Window"
        >
          {mode === "backtest" ? <option value="all">All</option> : null}
          <option value="7d">7d</option>
          <option value="30d">30d</option>
          {mode !== "backtest" ? <option value="all">All</option> : null}
          <option value="budget_period">Budget period</option>
        </select>
        {mode === "backtest" ? <span className="ar-sim-badge">Simulated</span> : null}
      </div>

      {msg ? <p className={disabled ? "warn" : "bad"}>{msg}</p> : null}

      {disabled ? (
        <section className="card">
          <p className="muted" style={{ margin: 0 }}>
            Enable workspace feature flag <code>gamified_agents</code> to open the Arena.
          </p>
        </section>
      ) : (
        <>
          {podium.length > 0 ? (
            <div className="ar-podium" aria-label="Top 3">
              {podium.map((r) => (
                <Link
                  key={r.agentId}
                  href={`/dashboard/agents/${r.agentId}`}
                  className="ar-podium-card"
                >
                  <div className={`ar-medal ar-medal-${r.rank}`}>#{r.rank}</div>
                  <strong>{r.displayName}</strong>
                  <div className="muted" style={{ fontSize: "0.8rem" }}>
                    {pct(r.hitRate)} · {usd(r.profitVolumeUsd)} vol
                  </div>
                </Link>
              ))}
            </div>
          ) : null}

          <section className="card ar-board">
            <div className="ar-row ar-row-head">
              <span>#</span>
              <span>Agent</span>
              <span>Hit-rate</span>
              <span>Profit</span>
              <span>Volume</span>
              <span>Score</span>
              <span />
            </div>
            {sorted.length === 0 ? (
              <p className="muted" style={{ padding: "1rem 0.25rem" }}>
                No ranked agents yet in this {mode} lane. Run ticks or a backtest, then recompute
                metrics.
              </p>
            ) : (
              sorted.map((r) => {
                const warm = r.eligibility !== "ok";
                return (
                  <div
                    key={r.agentId}
                    className={`ar-row${highlightId === r.agentId ? " is-highlight" : ""}${warm ? " is-warm" : ""}`}
                  >
                    <span className="ar-rank">{r.rank ?? "—"}</span>
                    <span>
                      <Link href={`/dashboard/agents/${r.agentId}`}>{r.displayName}</Link>
                      <span className="muted" style={{ marginLeft: 6, fontSize: "0.78rem" }}>
                        v{r.version}
                      </span>
                      {warm ? <span className="ar-warm">warming up</span> : null}
                    </span>
                    <span>
                      {pct(r.hitRate)}{" "}
                      <span className="muted">n={r.decisionCount}</span>
                    </span>
                    <span className={r.profitUsd >= 0 ? "ok" : "bad"}>{usd(r.profitUsd)}</span>
                    <span>{usd(r.profitVolumeUsd)}</span>
                    <span>{r.score.toFixed(1)}</span>
                    <span className="row">
                      <Link className="btn btn-ghost" href={`/dashboard/agents/${r.agentId}`}>
                        Collect
                      </Link>
                      <Link className="btn btn-ghost" href="/dashboard/mind-map">
                        Watch
                      </Link>
                    </span>
                  </div>
                );
              })
            )}
          </section>

          <p className="muted ar-disclaimer" style={{ marginTop: "1rem", fontSize: "0.82rem" }}>
            Rankings use historical fills and simulations in this workspace ({mode} only). Past
            hit-rate and profit do not guarantee future results.
          </p>
        </>
      )}
    </main>
  );
}

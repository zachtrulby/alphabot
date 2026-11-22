"use client";

import { formatHitRate, formatUsd, metricModeLabel, type MetricMode } from "@/lib/gamified-agents";

type Snapshot = {
  hitRate: number;
  decisionCount: number;
  profitUsd: number;
  profitVolumeUsd: number;
  score: number;
} | null;

type PnlSummary = {
  totalPnlUsd: number;
  todayPnlUsd: number;
  dailyAveragePnlUsd: number;
  daysWithTrades: number;
  tradeCount: number;
  dayBasis: string;
} | null;

type Props = {
  mode: MetricMode;
  modes: readonly MetricMode[];
  onMode: (m: MetricMode) => void;
  snap: Snapshot;
  summary: PnlSummary;
};

export function PnlHeader({ mode, modes, onMode, snap, summary }: Props) {
  const total = summary?.totalPnlUsd ?? snap?.profitUsd ?? null;
  const dailyAvg = summary?.dailyAveragePnlUsd ?? null;
  const today = summary?.todayPnlUsd ?? null;

  return (
    <section className="card desk-pnl-header">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h2 style={{ margin: 0, fontSize: "1rem" }}>PnL</h2>
        <div className="ar-tabs" role="tablist" aria-label="Mode lane">
          {modes.map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              className={`ar-tab${mode === m ? " is-active" : ""}`}
              onClick={() => onMode(m)}
            >
              {metricModeLabel(m)}
            </button>
          ))}
        </div>
      </div>
      <div
        className="ag-mini-stats"
        style={{
          marginTop: "0.85rem",
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
          gap: "0.75rem",
        }}
      >
        <div>
          <div className="muted">PnL total</div>
          <strong className={(total ?? 0) >= 0 ? "ok" : "bad"}>
            {total != null ? formatUsd(total) : "—"}
          </strong>
        </div>
        <div>
          <div className="muted">Today</div>
          <strong className={(today ?? 0) >= 0 ? "ok" : "bad"}>
            {today != null ? formatUsd(today) : "—"}
          </strong>
        </div>
        <div>
          <div className="muted">Daily average</div>
          <strong className={(dailyAvg ?? 0) >= 0 ? "ok" : "bad"}>
            {dailyAvg != null ? formatUsd(dailyAvg) : "—"}
          </strong>
          {summary ? (
            <div className="muted" style={{ fontSize: "0.72rem" }}>
              {summary.daysWithTrades} day{summary.daysWithTrades === 1 ? "" : "s"} · calendar
            </div>
          ) : null}
        </div>
        <div>
          <div className="muted">Hit-rate</div>
          <strong>
            {snap ? formatHitRate(snap.hitRate) : "—"}{" "}
            <span className="muted" style={{ fontWeight: 400 }}>
              n={snap?.decisionCount ?? 0}
            </span>
          </strong>
        </div>
        <div>
          <div className="muted">Score</div>
          <strong>{snap ? snap.score.toFixed(1) : "—"}</strong>
        </div>
      </div>
    </section>
  );
}

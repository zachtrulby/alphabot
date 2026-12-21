"use client";

import Link from "next/link";
import { formatHitRate, formatUsd } from "@/lib/gamified-agents";
import type { LoadoutBadge } from "@/lib/marketplace-sandbox";
import type { AgentProgression } from "@/lib/progression";
import { LoadoutBadges } from "../../components/loadout-badges";

type Props = {
  progression: AgentProgression | null | undefined;
  loading?: boolean;
  agentId?: string;
  loadoutBadges?: LoadoutBadge[];
};

function MetricSpark({
  values,
  upIsGood = true,
}: {
  values: number[];
  upIsGood?: boolean;
}) {
  if (values.length < 2) {
    return <span className="prog-spark prog-spark--empty" aria-hidden />;
  }
  const w = 96;
  const h = 28;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 1e-6);
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - ((v - min) / span) * (h - 2) - 1;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const last = values[values.length - 1]!;
  const first = values[0]!;
  const up = last >= first;
  const good = upIsGood ? up : !up;
  return (
    <svg className="prog-spark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden>
      <polyline
        fill="none"
        stroke={good ? "var(--ok)" : "#f87171"}
        strokeWidth={1.5}
        points={pts}
      />
    </svg>
  );
}

/** Desk panel: rank, streaks, badges, graduation gates, metric trajectory. */
export function ProgressionPanel({ progression, loading, agentId, loadoutBadges }: Props) {
  if (loading && !progression) {
    return (
      <section className="card prog-panel">
        <p className="muted" style={{ margin: 0 }}>
          Loading progression…
        </p>
      </section>
    );
  }
  if (!progression) return null;

  const { rank, streaks, badges, graduation, metrics } = progression;
  const pct = Math.round(Math.min(1, Math.max(0, rank.progressPct)) * 100);
  const traj = metrics.trajectory;
  const sample = traj.length > 48 ? traj.filter((_, i) => i % Math.ceil(traj.length / 48) === 0) : traj;
  const pnlSeries = sample.map((p) => p.cumulativePnlUsd);
  const hitSeries = sample.map((p) => p.hitRate);
  const ddSeries = sample.map((p) => p.drawdownPct);
  const scoreSeries = sample.map((p) => p.score);
  const mktHref = agentId
    ? `/dashboard/marketplace?agentId=${encodeURIComponent(agentId)}`
    : "/dashboard/marketplace";

  return (
    <section className="card prog-panel" aria-label="Paper progression">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1rem" }}>Progression</h2>
          <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.8rem" }}>
            Verified paper ledger · {metrics.tradeCount} scored closes
          </p>
        </div>
        {graduation.marketplaceEligible ? (
          <Link href={mktHref} className="prog-grad prog-grad--ok mkt-pill-link">
            Marketplace Eligible
          </Link>
        ) : (
          <Link href={mktHref} className="prog-grad mkt-pill-link">
            Graduation {graduation.gatesPassed}/{graduation.gatesTotal}
          </Link>
        )}
      </div>

      {loadoutBadges && loadoutBadges.length > 0 ? (
        <div style={{ marginTop: "0.35rem" }}>
          <LoadoutBadges badges={loadoutBadges} />
        </div>
      ) : null}

      <div className="prog-panel-rank">
        <div className="prog-strip-row">
          <span className={`prog-tier prog-tier--${rank.tier}`}>{rank.label}</span>
          <span className="prog-xp muted">
            {rank.xp} XP
            {rank.xpForNextTier != null
              ? ` · ${rank.xpIntoTier}/${rank.xpForNextTier} to next`
              : " · max tier"}
          </span>
        </div>
        <div
          className="prog-bar prog-bar--lg"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <span className="prog-bar-fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="prog-strip-row prog-strip-meta">
          <span className={`prog-streak${streaks.currentWinStreak > 0 ? " prog-streak--hot" : ""}`}>
            {streaks.currentWinStreak > 0
              ? `${streaks.currentWinStreak} win streak`
              : streaks.currentLoseStreak > 0
                ? `${streaks.currentLoseStreak} lose streak`
                : "No active streak"}
          </span>
          <span className="muted">Best {streaks.bestWinStreak}W</span>
          <span className={`prog-form prog-form--${streaks.consistencyLabel}`}>
            {streaks.consistencyLabel} · {(streaks.recentForm * 100).toFixed(0)}% recent
          </span>
        </div>
      </div>

      <div className="prog-metrics-grid">
        <div className="prog-metric">
          <div className="muted">Hit-rate</div>
          <strong>{formatHitRate(metrics.hitRate)}</strong>
          <MetricSpark values={hitSeries} />
        </div>
        <div className="prog-metric">
          <div className="muted">PnL</div>
          <strong className={metrics.profitUsd >= 0 ? "ok" : "bad"}>
            {formatUsd(metrics.profitUsd)}
          </strong>
          <MetricSpark values={pnlSeries} />
        </div>
        <div className="prog-metric">
          <div className="muted">Drawdown</div>
          <strong>{metrics.maxDrawdownPct.toFixed(1)}%</strong>
          <MetricSpark values={ddSeries} upIsGood={false} />
        </div>
        <div className="prog-metric">
          <div className="muted">Score</div>
          <strong>{metrics.score.toFixed(1)}</strong>
          <MetricSpark values={scoreSeries} />
        </div>
      </div>

      {metrics.windows.length > 0 ? (
        <div className="prog-windows">
          <div className="muted" style={{ fontSize: "0.72rem", marginBottom: "0.35rem" }}>
            Snapshot windows
          </div>
          <div className="prog-windows-row">
            {metrics.windows.map((w) => (
              <div key={w.window} className="prog-window-chip">
                <strong>{w.window}</strong>
                <span className="muted">
                  {formatHitRate(w.hitRate)} · {formatUsd(w.profitUsd)} · n={w.decisionCount}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="prog-badges-grid">
        {badges.map((b) => (
          <div
            key={b.id}
            className={`prog-badge-card${b.unlocked ? " is-unlocked" : ""}`}
            title={b.description}
          >
            <div className="prog-badge-card-title">{b.label}</div>
            <div className="muted" style={{ fontSize: "0.72rem" }}>
              {b.unlocked
                ? "Unlocked"
                : `${b.progress.current}/${b.progress.target}`}
            </div>
          </div>
        ))}
      </div>

      <ul className="prog-gates">
        {graduation.gates.map((g) => (
          <li key={g.code} className={g.passed ? "is-passed" : ""}>
            <span className="prog-gate-mark" aria-hidden>
              {g.passed ? "✓" : "·"}
            </span>
            <span className="prog-gate-label">{g.label}</span>
            <span className="prog-gate-progress muted">
              {formatGateProgress(g.current, g.target, g.unit)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function formatGateProgress(current: number, target: number, unit?: string): string {
  if (unit === "%") return `${current.toFixed(1)}% / ${target}%`;
  if (unit === "usd") {
    if (target === 0) return `${formatUsd(current)} (need > $0)`;
    return `${formatUsd(current)} / ${formatUsd(target)}`;
  }
  if (unit === "hash") return current >= target ? "configHash set" : "missing configHash";
  return `${current} / ${target}`;
}

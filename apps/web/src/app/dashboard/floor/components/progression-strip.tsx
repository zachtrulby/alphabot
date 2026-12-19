"use client";

import type { AgentProgressionSummary } from "@/lib/progression";

const BADGE_SHORT: Record<string, string> = {
  first_verified_trade: "1st",
  hot_hand: "Hot",
  positive_expectancy: "Edge",
  drawdown_disciplined: "DD",
  high_sample_size: "n≥50",
  marketplace_ready: "Mkt",
};

type Props = {
  progression?: AgentProgressionSummary | null;
};

/** Compact Floor-card progression: tier bar, streak, badges, graduation. */
export function ProgressionStrip({ progression }: Props) {
  if (!progression) return null;

  const pct = Math.round(Math.min(1, Math.max(0, progression.progressPct)) * 100);
  const streak = progression.currentWinStreak;
  const form = progression.consistencyLabel;

  return (
    <div className="prog-strip" aria-label="Quant progression">
      <div className="prog-strip-row">
        <span className={`prog-tier prog-tier--${progression.tier}`}>{progression.tierLabel}</span>
        <span className="prog-xp muted">{progression.xp} XP</span>
        {progression.marketplaceEligible ? (
          <span className="prog-grad prog-grad--ok">Marketplace Eligible</span>
        ) : (
          <span className="prog-grad">
            {progression.gatesPassed}/{progression.gatesTotal} gates
          </span>
        )}
      </div>
      <div
        className="prog-bar"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${progression.tierLabel} progress`}
      >
        <span className="prog-bar-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="prog-strip-row prog-strip-meta">
        <span className={`prog-streak${streak > 0 ? " prog-streak--hot" : ""}`}>
          {streak > 0 ? `${streak}W streak` : `Best ${progression.bestWinStreak}W`}
        </span>
        <span className={`prog-form prog-form--${form}`}>{form}</span>
        <span className="prog-badges" aria-label="Unlocked badges">
          {progression.unlockedBadgeIds.length === 0 ? (
            <span className="muted">No badges yet</span>
          ) : (
            progression.unlockedBadgeIds.map((id) => (
              <span key={id} className="prog-badge" title={id}>
                {BADGE_SHORT[id] ?? id}
              </span>
            ))
          )}
        </span>
      </div>
    </div>
  );
}

"use client";

import Link from "next/link";
import type { LoadoutBadge } from "@/lib/marketplace-sandbox";
import type { AgentProgressionSummary } from "@/lib/progression";
import { LoadoutBadges } from "../../components/loadout-badges";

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
  /** When set, Marketplace Eligible / gate pill links to the Quants Marketplace. */
  agentId?: string;
  /** Demo sandbox equipped loadout pills. */
  loadoutBadges?: LoadoutBadge[];
};

/** Compact Floor-card progression: tier bar, streak, badges, graduation. */
export function ProgressionStrip({ progression, agentId, loadoutBadges }: Props) {
  if (!progression) return null;

  const pct = Math.round(Math.min(1, Math.max(0, progression.progressPct)) * 100);
  const streak = progression.currentWinStreak;
  const form = progression.consistencyLabel;
  const mktHref = agentId
    ? `/dashboard/marketplace?agentId=${encodeURIComponent(agentId)}`
    : "/dashboard/marketplace";

  return (
    <div className="prog-strip" aria-label="Quant progression">
      <div className="prog-strip-row">
        <span className={`prog-tier prog-tier--${progression.tier}`}>{progression.tierLabel}</span>
        <span className="prog-xp muted">{progression.xp} XP</span>
        {progression.marketplaceEligible ? (
          <Link href={mktHref} className="prog-grad prog-grad--ok mkt-pill-link">
            Marketplace Eligible
          </Link>
        ) : (
          <Link href={mktHref} className="prog-grad mkt-pill-link">
            {progression.gatesPassed}/{progression.gatesTotal} gates
          </Link>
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
      {loadoutBadges && loadoutBadges.length > 0 ? (
        <div className="prog-strip-row" style={{ marginTop: "0.25rem" }}>
          <LoadoutBadges badges={loadoutBadges} dense />
        </div>
      ) : null}
    </div>
  );
}

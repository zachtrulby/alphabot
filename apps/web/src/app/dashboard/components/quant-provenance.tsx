"use client";

import Link from "next/link";
import { formatHitRate, formatUsd } from "@/lib/gamified-agents";
import type { QuantProvenanceDossier } from "@/lib/marketplace-listings";
import type { LoadoutBadge } from "@/lib/marketplace-sandbox";
import { LoadoutBadges } from "./loadout-badges";
import { QuantAvatar } from "./quant-avatar";

const BADGE_SHORT: Record<string, string> = {
  first_verified_trade: "1st",
  hot_hand: "Hot",
  positive_expectancy: "Edge",
  drawdown_disciplined: "DD",
  high_sample_size: "n≥50",
  marketplace_ready: "Mkt",
};

type Props = {
  dossier: QuantProvenanceDossier;
  /** Compact card vs expanded marketplace panel. */
  dense?: boolean;
  showDeskLink?: boolean;
  /** Demo sandbox loadout pills (Floor Chief catalog). */
  loadoutBadges?: LoadoutBadge[];
};

/** Legacy / high-success provenance dossier — verified ledger facts + valuation cues. */
export function QuantProvenance({ dossier, dense, showDeskLink, loadoutBadges }: Props) {
  const v = dossier.valuation;
  return (
    <article
      className={`mkt-dossier${dense ? " mkt-dossier--dense" : ""}${
        dossier.marketplaceEligible ? " is-eligible" : ""
      }${dossier.archived ? " is-legacy" : ""}`}
    >
      <div className="quant-avatar-row">
        <QuantAvatar
          id={dossier.agentId}
          slug={dossier.slug}
          name={dossier.displayName}
          size={dense ? 40 : 56}
          status={dossier.archived ? "legacy" : dossier.marketplaceEligible ? "live" : "idle"}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="row" style={{ gap: "0.4rem", flexWrap: "wrap", alignItems: "center" }}>
            <h3 style={{ margin: 0, fontSize: dense ? "1rem" : "1.15rem" }}>{dossier.displayName}</h3>
            {dossier.archived ? <span className="ag-pill">Legacy</span> : null}
            {dossier.marketplaceEligible ? (
              <Link
                href={`/dashboard/marketplace?agentId=${encodeURIComponent(dossier.agentId)}`}
                className="prog-grad prog-grad--ok mkt-pill-link"
              >
                Marketplace Eligible
              </Link>
            ) : (
              <span className="prog-grad">
                {dossier.gatesPassed}/{dossier.gatesTotal} gates
              </span>
            )}
            <span className={`mkt-tier mkt-tier--${v.tier}`}>{v.label}</span>
          </div>
          <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.8rem" }}>
            <span className={`prog-tier prog-tier--${dossier.rank.tier}`}>{dossier.rank.label}</span>
            {" · "}
            {dossier.rank.xp} XP · {dossier.streaks.consistencyLabel}
            {dossier.streaks.currentWinStreak > 0
              ? ` · ${dossier.streaks.currentWinStreak}W streak`
              : dossier.streaks.bestWinStreak > 0
                ? ` · best ${dossier.streaks.bestWinStreak}W`
                : ""}
          </p>
          {loadoutBadges && loadoutBadges.length > 0 ? (
            <div style={{ marginTop: "0.35rem" }}>
              <LoadoutBadges badges={loadoutBadges} dense={dense} />
            </div>
          ) : null}
        </div>
      </div>

      <div className="mkt-dossier-stats">
        <div>
          <span className="muted">Hit rate</span>
          <strong>{formatHitRate(dossier.ledger.hitRate)}</strong>
        </div>
        <div>
          <span className="muted">Decisions</span>
          <strong>n={dossier.ledger.tradeCount}</strong>
        </div>
        <div>
          <span className="muted">PnL</span>
          <strong className={dossier.ledger.profitUsd >= 0 ? "ok" : "bad"}>
            {formatUsd(dossier.ledger.profitUsd)}
          </strong>
        </div>
        <div>
          <span className="muted">Max DD</span>
          <strong>
            {dossier.ledger.maxDrawdownPct != null
              ? `${dossier.ledger.maxDrawdownPct.toFixed(1)}%`
              : "—"}
          </strong>
        </div>
        <div>
          <span className="muted">Ask (paper)</span>
          <strong className="mkt-ask">{v.estimateCredits} cr</strong>
        </div>
      </div>

      {!dense ? (
        <>
          <div className="prog-badges" aria-label="Unlocked badges" style={{ marginTop: "0.35rem" }}>
            {dossier.badgesUnlocked.length === 0 ? (
              <span className="muted" style={{ fontSize: "0.8rem" }}>
                No badges yet
              </span>
            ) : (
              dossier.badgesUnlocked.map((id) => (
                <span key={id} className="prog-badge" title={String(id)}>
                  {BADGE_SHORT[id] ?? id}
                </span>
              ))
            )}
          </div>
          <ul className="mkt-why">
            {v.whyLucrative.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {dossier.graduationGates && dossier.graduationGates.length > 0 ? (
            <ul className="mkt-gates">
              {dossier.graduationGates.map((g) => (
                <li key={g.code} className={g.passed ? "is-pass" : "is-fail"}>
                  <span>{g.label}</span>
                  <span className="muted">
                    {g.current}
                    {g.unit ?? ""} / {g.target}
                    {g.unit ?? ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <p className="muted mkt-why-one">{v.whyLucrative[0]}</p>
      )}

      {showDeskLink ? (
        <div className="row" style={{ gap: "0.45rem", marginTop: "0.35rem", flexWrap: "wrap" }}>
          <Link className="btn btn-ghost" href={`/dashboard/floor/${dossier.agentId}`}>
            Open desk
          </Link>
          <Link
            className="btn btn-ghost"
            href={`/dashboard/marketplace?agentId=${encodeURIComponent(dossier.agentId)}`}
          >
            Marketplace
          </Link>
        </div>
      ) : null}
    </article>
  );
}

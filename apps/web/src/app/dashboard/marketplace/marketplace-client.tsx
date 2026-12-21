"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errText } from "@/lib/api-client";
import type {
  MarketplaceScroll,
  MarketplaceTonic,
  MarketplaceTrait,
  MarketplaceValuationCueDef,
} from "@/lib/marketplace-catalog";
import { LIVE_PAPER_HIT_RATE_UNLOCK } from "@/lib/marketplace-catalog";
import {
  DEMO_SANDBOX_BANNER,
  DEMO_SANDBOX_TOP_UP_CREDITS,
} from "@/lib/marketplace-entitlements";
import { computeSandboxImpact } from "@/lib/marketplace-impact";
import {
  computeLegacyProvenanceBreakdown,
  scrollUnlockSatisfied,
  type QuantProvenanceDossier,
} from "@/lib/marketplace-listings";
import {
  acquireSandboxItem,
  emptyLoadout,
  equipSandboxItem,
  getAgentLoadout,
  loadSandboxState,
  loadoutBadgesForAgent,
  resetSandboxState,
  topUpSandboxCredits,
  unequipSandboxItem,
  type MarketplaceSandboxState,
} from "@/lib/marketplace-sandbox";
import type { AgentProgressionSummary } from "@/lib/progression";
import {
  isMarketplaceScoutMode,
  loadDay1State,
  type Day1OnboardingState,
} from "@/lib/day1-onboarding";
import { DashboardNav } from "../dashboard-nav";
import { LoadoutBadges } from "../components/loadout-badges";
import { ProvenanceAuditStamp } from "../components/provenance-audit-stamp";
import { QuantAvatar } from "../components/quant-avatar";
import { QuantProvenance } from "../components/quant-provenance";

type MarketplaceListing = QuantProvenanceDossier & {
  archivedAt?: string | null;
  progression?: AgentProgressionSummary;
};

type MarketplaceResponse = {
  botMode: string;
  metricMode: string;
  paperSafe: boolean;
  purchasesEnabled: boolean;
  demoSandbox: boolean;
  workspaceId: string;
  listings: MarketplaceListing[];
  tonics: MarketplaceTonic[];
  traits: MarketplaceTrait[];
  scrolls: MarketplaceScroll[];
  valuationCues: MarketplaceValuationCueDef[];
};

type Tab = "listings" | "tonics" | "traits" | "scrolls";

export function MarketplaceClient({ initialAgentId }: { initialAgentId?: string } = {}) {
  const [tab, setTab] = useState<Tab>("listings");
  const [data, setData] = useState<MarketplaceResponse | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(initialAgentId ?? null);
  const [sandbox, setSandbox] = useState<MarketplaceSandboxState | null>(null);
  const [testListOpen, setTestListOpen] = useState(false);
  const [day1, setDay1] = useState<Day1OnboardingState | null>(null);

  const refresh = useCallback(async () => {
    const r = await api<MarketplaceResponse>("/api/v1/marketplace");
    if (r.status === 404) {
      setMsg("Gamified agents are off for this workspace.");
      setData(null);
      return;
    }
    if (!r.ok) {
      setMsg(errText(r.body.error));
      return;
    }
    setData(r.body);
    setMsg(null);
    if (initialAgentId) setSelectedId(initialAgentId);
    if (r.body.workspaceId) {
      setDay1(loadDay1State(r.body.workspaceId));
    }
    if (r.body.demoSandbox && r.body.workspaceId) {
      setSandbox(loadSandboxState(r.body.workspaceId));
    } else {
      setSandbox(null);
    }
  }, [initialAgentId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selected = useMemo(
    () => data?.listings.find((l) => l.agentId === selectedId) ?? data?.listings[0] ?? null,
    [data, selectedId],
  );

  const selectedLoadout = useMemo(() => {
    if (!sandbox || !selected) return emptyLoadout();
    return getAgentLoadout(sandbox, selected.agentId);
  }, [sandbox, selected]);

  const selectedBadges = useMemo(() => {
    if (!sandbox || !selected) return [];
    return loadoutBadgesForAgent(sandbox, selected.agentId);
  }, [sandbox, selected]);

  const impact = useMemo(() => computeSandboxImpact({ loadout: selectedLoadout }), [selectedLoadout]);

  const testListBreakdown = useMemo(() => {
    if (!selected) return null;
    return computeLegacyProvenanceBreakdown({
      hitRate: selected.ledger.hitRate,
      tradeCount: selected.ledger.tradeCount,
      profitUsd: selected.ledger.profitUsd,
      maxDrawdownPct: selected.ledger.maxDrawdownPct,
      marketplaceEligible: selected.marketplaceEligible,
      archived: selected.archived,
      tier: selected.rank.tier,
      badgesUnlocked: selected.badgesUnlocked.length,
      bestWinStreak: selected.streaks.bestWinStreak,
      cleanFeed: true,
      t1Hygiene: true,
    });
  }, [selected]);

  const eligibleCount = data?.listings.filter((l) => l.marketplaceEligible).length ?? 0;
  const legacyCount = data?.listings.filter((l) => l.archived).length ?? 0;
  const demoSandbox = Boolean(data?.demoSandbox);
  const scoutMode = Boolean(
    day1 && isMarketplaceScoutMode({ day1, demoSandbox }),
  );
  const interactive = demoSandbox && !scoutMode;

  const applySandbox = (next: MarketplaceSandboxState) => {
    setSandbox(next);
    setActionMsg(null);
  };

  const onTopUp = () => {
    if (!sandbox) return;
    applySandbox(topUpSandboxCredits(sandbox));
    setActionMsg(`+${DEMO_SANDBOX_TOP_UP_CREDITS} demo credits.`);
  };

  const onReset = () => {
    if (!sandbox || !data?.workspaceId) return;
    if (!window.confirm("Reset demo sandbox? Credits, ownership, and loadouts will clear.")) return;
    applySandbox(resetSandboxState(data.workspaceId));
    setActionMsg("Sandbox reset.");
    setTestListOpen(false);
  };

  const onAcquire = (itemId: string) => {
    if (!sandbox || !demoSandbox) return;
    const r = acquireSandboxItem(sandbox, itemId, true);
    if (!r.ok) {
      setActionMsg(r.detail);
      return;
    }
    applySandbox(r.state);
    setActionMsg("Acquired.");
  };

  const onEquipToggle = (itemId: string, equipped: boolean) => {
    if (!sandbox || !selected || !demoSandbox) return;
    const achievement = selected
      ? scrollUnlockSatisfied(
          data?.scrolls.find((s) => s.id === itemId)?.unlockPath ?? { kind: "", code: "" },
          selected,
        )
      : false;
    const r = equipped
      ? unequipSandboxItem(sandbox, selected.agentId, itemId)
      : equipSandboxItem(sandbox, selected.agentId, itemId, true, achievement);
    if (!r.ok) {
      setActionMsg(r.detail);
      return;
    }
    applySandbox(r.state);
    setActionMsg(equipped ? "Unequipped." : `Equipped on ${selected.displayName}.`);
  };

  const owned = (id: string) => Boolean(sandbox?.ownedItemIds.includes(id));
  const equippedOnSelected = (id: string, kind: "tonic" | "trait" | "scroll") => {
    if (kind === "tonic") return selectedLoadout.tonicIds.includes(id);
    if (kind === "trait") return selectedLoadout.traitIds.includes(id);
    return selectedLoadout.scrollIds.includes(id);
  };

  return (
    <main className="ag-shell mkt-shell">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.65rem" }}>
        <div>
          <p className="ag-kicker">Alphabot · paper marketplace</p>
          <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.75rem", letterSpacing: "-0.02em" }}>
            Marketplace
          </h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", maxWidth: "42rem" }}>
            Proven Quants, Tonics, Traits, Forbidden Scrolls, and Wall of Legacies — with Provenance
            Audit Stamps (OOS Survival · Shrink Hit/PF · DD Velocity · Clean-Feed). Live guards stay
            untouched.
          </p>
        </div>
        <DashboardNav includeHome={false} />
      </div>

      {scoutMode ? (
        <section className="mkt-scout-banner" aria-label="Scout Mode">
          <strong>Scout Mode · Browse-Only</strong>
          <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.85rem" }}>
            Stages 1–2 (pre-First Live Trade): inspect provenance without acquiring. Enable{" "}
            <code>NEXT_PUBLIC_MARKETPLACE_DEMO_SANDBOX</code> to unlock Stage 3+ interactive
            playtesting anytime.
          </p>
        </section>
      ) : null}

      {demoSandbox && interactive ? (
        <section className="mkt-sandbox-banner" aria-label="Demo sandbox controls">
          <div className="mkt-sandbox-banner-copy">
            <strong>{DEMO_SANDBOX_BANNER}</strong>
            <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.85rem" }}>
              Desk credits and loadouts persist in localStorage for this workspace — no Prisma
              migrations, no on-chain lock yet.
            </p>
          </div>
          <div className="mkt-sandbox-banner-actions">
            <span className="mkt-sandbox-credits" aria-live="polite">
              {sandbox?.credits ?? 0} demo credits
            </span>
            <button className="btn" type="button" onClick={onTopUp}>
              +{DEMO_SANDBOX_TOP_UP_CREDITS} Demo Credits
            </button>
            <button className="btn btn-ghost" type="button" onClick={onReset}>
              Reset Sandbox
            </button>
          </div>
        </section>
      ) : null}

      {actionMsg ? (
        <p className="muted" style={{ marginTop: "0.5rem", fontSize: "0.85rem" }} role="status">
          {actionMsg}
        </p>
      ) : null}

      <div className="row" style={{ marginBottom: "1rem", gap: "0.5rem", flexWrap: "wrap" }}>
        <Link className="btn btn-ghost" href="/dashboard/floor">
          ← Floor
        </Link>
        <span className="ag-pill ag-pill--ok">
          {scoutMode ? "Scout Mode" : demoSandbox ? "Demo sandbox" : "Paper-safe preview"}
        </span>
        {eligibleCount > 0 ? (
          <span className="prog-grad prog-grad--ok">{eligibleCount} listed-ready</span>
        ) : null}
        {legacyCount > 0 ? <span className="ag-pill">{legacyCount} legacy</span> : null}
      </div>

      <div className="mkt-tabs" role="tablist" aria-label="Marketplace sections">
        {(
          [
            ["listings", "Marketplace Quants"],
            ["tonics", "Tonics (Buffs)"],
            ["traits", "Trait Abilities"],
            ["scrolls", "Forbidden Scrolls"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`btn btn-ghost mkt-tab${tab === id ? " is-active" : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {msg ? <p className="muted">{msg}</p> : null}

      {!data && !msg ? <p className="muted">Loading marketplace…</p> : null}

      {data && tab === "listings" ? (
        <div className="mkt-listings-layout">
          <section className="mkt-list-pane" aria-label="Marketplace listings">
            {data.listings.length === 0 ? (
              <section className="card">
                <p className="muted" style={{ margin: 0 }}>
                  No quants yet. Hire from the Floor, clear graduation gates, then return — eligible
                  desks and Wall of Legacies retirees land here.
                </p>
              </section>
            ) : (
              <ul className="mkt-list">
                {data.listings.map((l) => {
                  const badges = sandbox ? loadoutBadgesForAgent(sandbox, l.agentId) : [];
                  return (
                    <li key={l.agentId}>
                      <button
                        type="button"
                        className={`mkt-list-item${selected?.agentId === l.agentId ? " is-selected" : ""}`}
                        onClick={() => {
                          setSelectedId(l.agentId);
                          setTestListOpen(false);
                        }}
                      >
                        <QuantAvatar
                          id={l.agentId}
                          slug={l.slug}
                          name={l.displayName}
                          size={36}
                          status={l.archived ? "legacy" : l.marketplaceEligible ? "live" : "idle"}
                        />
                        <span className="mkt-list-copy">
                          <strong>{l.displayName}</strong>
                          <span className="muted">
                            n={l.ledger.tradeCount} ·{" "}
                            <span className={`mkt-tier mkt-tier--${l.valuation.tier}`}>
                              {l.valuation.label}
                            </span>
                            {l.archived ? " · Legacy" : ""}
                          </span>
                          <ProvenanceAuditStamp
                            dense
                            input={{
                              hitRate: l.ledger.hitRate,
                              tradeCount: l.ledger.tradeCount,
                              profitUsd: l.ledger.profitUsd,
                              maxDrawdownPct: l.ledger.maxDrawdownPct,
                              marketplaceEligible: l.marketplaceEligible,
                              archived: l.archived,
                              tier: String(l.rank.tier),
                              badgesUnlocked: l.badgesUnlocked.length,
                              bestWinStreak: l.streaks.bestWinStreak,
                              cleanFeed: true,
                              t1Hygiene: true,
                            }}
                          />
                          <LoadoutBadges badges={badges} dense />
                        </span>
                        <span className="mkt-ask muted">{l.valuation.estimateCredits} cr</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <section className="mkt-detail-pane" aria-label="Provenance dossier">
            {selected ? (
              <>
                <QuantProvenance
                  dossier={selected}
                  showDeskLink
                  loadoutBadges={selectedBadges}
                />
                {interactive ? (
                  <div className="mkt-sandbox-tools">
                    <button
                      className="btn"
                      type="button"
                      onClick={() => setTestListOpen((v) => !v)}
                    >
                      {testListOpen ? "Hide Test-List" : "Test-List Quant"}
                    </button>
                    <p className="muted" style={{ margin: 0, fontSize: "0.8rem" }}>
                      Equip items from Tonics / Traits / Scrolls tabs onto{" "}
                      <strong>{selected.displayName}</strong>.
                    </p>
                  </div>
                ) : null}
                {testListOpen && testListBreakdown ? (
                  <section className="mkt-test-list card" aria-label="Test-List valuation cues">
                    <h2 style={{ margin: "0 0 0.35rem", fontSize: "1rem" }}>
                      Test-List · Legacy Provenance Cues
                    </h2>
                    <p className="muted" style={{ margin: "0 0 0.65rem", fontSize: "0.85rem" }}>
                      Paper valuation{" "}
                      <strong className="mkt-ask">{testListBreakdown.estimateCredits} cr</strong>
                      {" · "}
                      <span className={`mkt-tier mkt-tier--${testListBreakdown.tier}`}>
                        {testListBreakdown.label}
                      </span>
                      {" · "}
                      composite {(testListBreakdown.composite * 100).toFixed(0)}%
                    </p>
                    <ul className="mkt-cue-list">
                      {testListBreakdown.cues.map((c) => (
                        <li key={c.id} className={c.gated ? "is-gated" : ""}>
                          <div className="row" style={{ justifyContent: "space-between", gap: "0.5rem" }}>
                            <strong>{c.name}</strong>
                            <span className="mkt-cue-score">
                              {(c.score * 100).toFixed(0)}%
                            </span>
                          </div>
                          <span className="muted" style={{ fontSize: "0.78rem" }}>
                            {c.tagline}
                          </span>
                          <p className="muted" style={{ margin: "0.2rem 0 0", fontSize: "0.78rem" }}>
                            {c.detail}
                          </p>
                          <div
                            className="mkt-cue-bar"
                            role="progressbar"
                            aria-valuenow={Math.round(c.score * 100)}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            <span style={{ width: `${Math.round(c.score * 100)}%` }} />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                <SandboxImpactPanel impact={impact} quantName={selected.displayName} />
              </>
            ) : (
              <section className="card">
                <p className="muted" style={{ margin: 0 }}>
                  Select a quant to open their provenance dossier.
                </p>
              </section>
            )}
          </section>
        </div>
      ) : null}

      {data && tab === "tonics" ? (
        <section aria-label="Tonics catalog">
          <p className="muted" style={{ marginTop: 0, maxWidth: "44rem", fontSize: "0.9rem" }}>
            Temporary session buffs (trading-day duration). Acquire with demo credits, then equip onto
            a selected quant. Seed-survival, T+1 settlement, and live-preflight remain non-negotiable.
          </p>
          {!selected && interactive ? (
            <p className="muted" style={{ fontSize: "0.85rem" }}>
              Select a quant on the Listings tab to equip tonics.
            </p>
          ) : null}
          {scoutMode ? (
            <p className="muted" style={{ fontSize: "0.85rem" }}>
              Scout Mode — browse tonics without acquiring until First Live Trade or demo sandbox.
            </p>
          ) : null}
          <div className="mkt-catalog-grid">
            {data.tonics.map((t) => {
              const isOwned = owned(t.id);
              const isEquipped = equippedOnSelected(t.id, "tonic");
              const daysBadge = selectedBadges.find((b) => b.id === t.id);
              return (
                <article key={t.id} className={`mkt-card mkt-card--tonic mkt-rarity--${t.rarity}`}>
                  <div className="row" style={{ justifyContent: "space-between", gap: "0.5rem" }}>
                    <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{t.name}</h2>
                    <span className="mkt-rarity-pill">{t.rarity}</span>
                  </div>
                  <p className="mkt-tagline">{t.tagline}</p>
                  <p className="muted" style={{ margin: "0.35rem 0", fontSize: "0.85rem" }}>
                    {t.description}
                  </p>
                  <p style={{ margin: "0.35rem 0", fontSize: "0.85rem" }}>
                    <strong>Buff:</strong> {t.buff}
                  </p>
                  <p className="muted" style={{ margin: 0, fontSize: "0.8rem" }}>
                    {t.durationTradingDays} trading days · Affects: {t.affects.join(" · ")}
                    {daysBadge?.daysRemaining != null
                      ? ` · ${daysBadge.daysRemaining}d left on ${selected?.displayName}`
                      : ""}
                  </p>
                  <div className="row mkt-card-foot" style={{ gap: "0.4rem", flexWrap: "wrap" }}>
                    <span className="mkt-ask">{t.priceCredits} cr</span>
                    {interactive ? (
                      <>
                        <button
                          className="btn"
                          type="button"
                          disabled={isOwned}
                          onClick={() => onAcquire(t.id)}
                        >
                          {isOwned ? "Owned" : "Acquire"}
                        </button>
                        <button
                          className="btn btn-ghost"
                          type="button"
                          disabled={!selected || (!isOwned && !isEquipped)}
                          onClick={() => onEquipToggle(t.id, isEquipped)}
                        >
                          {isEquipped ? "Unequip" : "Equip"}
                        </button>
                      </>
                    ) : (
                      <button className="btn" type="button" disabled title="Scout Mode / purchases off">
                        {scoutMode ? "Browse only" : "Preview only"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {data && tab === "traits" ? (
        <section aria-label="Trait-Enhancing Abilities">
          <p className="muted" style={{ marginTop: 0, maxWidth: "44rem", fontSize: "0.9rem" }}>
            Slotted quant traits — persistent while equipped. One loadout per desk; badges surface on
            Floor cards, Desk, and this dossier.
          </p>
          <div className="mkt-catalog-grid">
            {data.traits.map((t) => {
              const isOwned = owned(t.id);
              const isEquipped = equippedOnSelected(t.id, "trait");
              return (
                <article key={t.id} className={`mkt-card mkt-card--trait mkt-rarity--${t.rarity}`}>
                  <div className="row" style={{ justifyContent: "space-between", gap: "0.5rem" }}>
                    <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{t.name}</h2>
                    <span className="mkt-rarity-pill">{t.rarity}</span>
                  </div>
                  <p className="mkt-tagline">{t.tagline}</p>
                  <p className="muted" style={{ margin: "0.35rem 0", fontSize: "0.85rem" }}>
                    {t.description}
                  </p>
                  <p className="muted" style={{ margin: 0, fontSize: "0.8rem" }}>
                    Affects: {t.affects.join(" · ")}
                  </p>
                  <p style={{ margin: "0.35rem 0 0", fontSize: "0.8rem" }}>{t.mechanic}</p>
                  <div className="row mkt-card-foot" style={{ gap: "0.4rem", flexWrap: "wrap" }}>
                    <span className="mkt-ask">{t.priceCredits} cr</span>
                    {interactive ? (
                      <>
                        <button
                          className="btn"
                          type="button"
                          disabled={isOwned}
                          onClick={() => onAcquire(t.id)}
                        >
                          {isOwned ? "Owned" : "Acquire"}
                        </button>
                        <button
                          className="btn btn-ghost"
                          type="button"
                          disabled={!selected || (!isOwned && !isEquipped)}
                          onClick={() => onEquipToggle(t.id, isEquipped)}
                        >
                          {isEquipped ? "Unequip" : "Equip"}
                        </button>
                      </>
                    ) : (
                      <button className="btn" type="button" disabled>
                        {scoutMode ? "Browse only" : "Preview only"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {data && tab === "scrolls" ? (
        <section aria-label="Forbidden Trading Scrolls">
          <p className="muted" style={{ marginTop: 0, maxWidth: "44rem", fontSize: "0.9rem" }}>
            Forbidden Trading Scrolls apply maxima/minima mathematics. Each card shows the Achievement
            Unlock path and the Scroll Bypass. Equipping toggles early bypass for sandbox playtesting.
          </p>
          <div className="mkt-live-note card">
            <strong>{LIVE_PAPER_HIT_RATE_UNLOCK.label}</strong>
            <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
              {LIVE_PAPER_HIT_RATE_UNLOCK.detail} This sandbox does not change PAPER_HIT_RATE,
              live-preflight, or lossLimitUsd.
            </p>
          </div>
          <div className="mkt-catalog-grid">
            {data.scrolls.map((s) => {
              const earned = scrollUnlockSatisfied(s.unlockPath, selected);
              const isOwned = owned(s.id);
              const isEquipped = equippedOnSelected(s.id, "scroll");
              return (
                <article key={s.id} className={`mkt-card mkt-card--scroll mkt-rarity--${s.rarity}`}>
                  <div className="row" style={{ justifyContent: "space-between", gap: "0.5rem" }}>
                    <h2 style={{ margin: 0, fontSize: "1.05rem" }}>{s.name}</h2>
                    <span className="mkt-rarity-pill">{s.rarity}</span>
                  </div>
                  <p className="mkt-tagline">{s.tagline}</p>
                  <p className="muted" style={{ margin: "0.35rem 0", fontSize: "0.85rem" }}>
                    {s.description}
                  </p>
                  <div className="mkt-extrema">
                    <span className="ag-kicker">Extrema</span>
                    <strong>{s.extrema.label}</strong>
                    <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.8rem" }}>
                      {s.extrema.detail}
                    </p>
                  </div>
                  <div className={`mkt-unlock${earned ? " is-earned" : ""}`}>
                    <span className="ag-kicker">Achievement unlock</span>
                    <strong>
                      {s.unlockPath.label}
                      {earned ? " · earned" : ""}
                    </strong>
                    <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.8rem" }}>
                      {s.unlockPath.detail}
                    </p>
                    <p className="mkt-bypass" style={{ margin: "0.4rem 0 0", fontSize: "0.8rem" }}>
                      {s.bypassNote}
                    </p>
                  </div>
                  <div className="row mkt-card-foot" style={{ gap: "0.4rem", flexWrap: "wrap" }}>
                    <span className="mkt-ask">{s.priceCredits} cr</span>
                    {interactive ? (
                      <>
                        <button
                          className="btn"
                          type="button"
                          disabled={isOwned}
                          onClick={() => onAcquire(s.id)}
                        >
                          {isOwned ? "Owned" : "Acquire bypass"}
                        </button>
                        <button
                          className="btn btn-ghost"
                          type="button"
                          disabled={!selected || (!isOwned && !earned && !isEquipped)}
                          onClick={() => onEquipToggle(s.id, isEquipped)}
                          title={
                            earned
                              ? "Achievement cleared — equip toggles scroll bypass cosmetics"
                              : undefined
                          }
                        >
                          {isEquipped ? "Unequip bypass" : "Equip bypass"}
                        </button>
                      </>
                    ) : (
                      <button className="btn" type="button" disabled>
                        {earned ? "Already earned" : scoutMode ? "Browse only" : "Preview only"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          {selected ? (
            <p className="muted" style={{ marginTop: "1rem", fontSize: "0.85rem" }}>
              Unlock checks relative to selected quant: <strong>{selected.displayName}</strong>
              {selected.marketplaceEligible ? " (marketplace eligible)." : "."}
            </p>
          ) : null}
        </section>
      ) : null}
    </main>
  );
}

function SandboxImpactPanel({
  impact,
  quantName,
}: {
  impact: ReturnType<typeof computeSandboxImpact>;
  quantName: string;
}) {
  return (
    <section className="mkt-impact card" aria-label="Sandbox Impact Preview">
      <h2 style={{ margin: "0 0 0.25rem", fontSize: "1rem" }}>Sandbox Impact Preview</h2>
      <p className="muted" style={{ margin: "0 0 0.65rem", fontSize: "0.82rem" }}>
        Effective knobs for <strong>{quantName}</strong> on a ${impact.cashAccountUsd} whole-share
        settled-cash account. Display only — does not alter live execution.
      </p>
      <div className="mkt-impact-grid">
        <div>
          <span className="muted">Sizing cap</span>
          <strong>${impact.effectiveMaxNotionalUsd.toFixed(2)}</strong>
        </div>
        <div>
          <span className="muted">Vol ×</span>
          <strong>{impact.volSizeMultiplier.toFixed(3)}</strong>
        </div>
        <div>
          <span className="muted">MAX_SPREAD</span>
          <strong>{impact.effectiveMaxSpreadBps} bps</strong>
        </div>
        <div>
          <span className="muted">entryK</span>
          <strong>{impact.effectiveEntryK}</strong>
        </div>
        <div>
          <span className="muted">exitZ</span>
          <strong>{impact.exitZ != null ? impact.exitZ.toFixed(2) : "—"}</strong>
        </div>
        <div>
          <span className="muted">Ratchet</span>
          <strong>{impact.peakToTroughRatchet ? "on" : "off"}</strong>
        </div>
        <div>
          <span className="muted">Pool slice</span>
          <strong>
            {impact.sharedPoolMinimaxSliceUsd != null
              ? `$${impact.sharedPoolMinimaxSliceUsd.toFixed(2)}`
              : "—"}
          </strong>
        </div>
        <div>
          <span className="muted">Spread gate</span>
          <strong>
            {impact.edgeSpreadMultiple != null ? `≥${impact.edgeSpreadMultiple}×` : "—"}
          </strong>
        </div>
      </div>
      <ul className="mkt-impact-lines">
        {impact.lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  );
}

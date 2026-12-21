"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errText } from "@/lib/api-client";
import type { MarketplaceScroll, MarketplaceTonic } from "@/lib/marketplace-catalog";
import { LIVE_PAPER_HIT_RATE_UNLOCK } from "@/lib/marketplace-catalog";
import {
  scrollUnlockSatisfied,
  type QuantProvenanceDossier,
} from "@/lib/marketplace-listings";
import type { AgentProgressionSummary } from "@/lib/progression";
import { DashboardNav } from "../dashboard-nav";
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
  listings: MarketplaceListing[];
  tonics: MarketplaceTonic[];
  scrolls: MarketplaceScroll[];
};

type Tab = "listings" | "tonics" | "scrolls";

export function MarketplaceClient({ initialAgentId }: { initialAgentId?: string } = {}) {
  const [tab, setTab] = useState<Tab>("listings");
  const [data, setData] = useState<MarketplaceResponse | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(initialAgentId ?? null);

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
  }, [initialAgentId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selected = useMemo(
    () => data?.listings.find((l) => l.agentId === selectedId) ?? data?.listings[0] ?? null,
    [data, selectedId],
  );

  const eligibleCount = data?.listings.filter((l) => l.marketplaceEligible).length ?? 0;
  const legacyCount = data?.listings.filter((l) => l.archived).length ?? 0;

  return (
    <main className="ag-shell mkt-shell">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: "0.65rem" }}>
        <div>
          <p className="ag-kicker">Alphabot · paper marketplace</p>
          <h1 style={{ margin: "0.2rem 0 0", fontSize: "1.75rem", letterSpacing: "-0.02em" }}>
            Quants Marketplace
          </h1>
          <p className="muted" style={{ margin: "0.35rem 0 0", maxWidth: "40rem" }}>
            List high-success quants with verified ledger provenance, browse Tonics that buff desk
            knobs, and inspect Forbidden Trading Scrolls — extrema mathematics that achievements can
            also unlock. Paper preview only; no live execution or real purchases.
          </p>
        </div>
        <DashboardNav includeHome={false} />
      </div>

      <div className="row" style={{ marginBottom: "1rem", gap: "0.5rem", flexWrap: "wrap" }}>
        <Link className="btn btn-ghost" href="/dashboard/floor">
          ← Floor
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/legacies">
          Wall of Legacies
        </Link>
        <Link className="btn btn-ghost" href="/dashboard/campus">
          Campus
        </Link>
        <span className="ag-pill ag-pill--ok">Paper-safe preview</span>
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
                {data.listings.map((l) => (
                  <li key={l.agentId}>
                    <button
                      type="button"
                      className={`mkt-list-item${selected?.agentId === l.agentId ? " is-selected" : ""}`}
                      onClick={() => setSelectedId(l.agentId)}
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
                          {(l.ledger.hitRate * 100).toFixed(0)}% · n={l.ledger.tradeCount} ·{" "}
                          <span className={`mkt-tier mkt-tier--${l.valuation.tier}`}>
                            {l.valuation.label}
                          </span>
                          {l.archived ? " · Legacy" : ""}
                        </span>
                      </span>
                      <span className="mkt-ask muted">{l.valuation.estimateCredits} cr</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="mkt-detail-pane" aria-label="Provenance dossier">
            {selected ? (
              <QuantProvenance dossier={selected} showDeskLink />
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
          <p className="muted" style={{ marginTop: 0, maxWidth: "42rem", fontSize: "0.9rem" }}>
            Tonics are paper desk-credit buffs that conceptually sharpen strategy knobs. Purchases stay
            disabled in this preview — browse the catalog and plan loadouts for eligible quants.
          </p>
          <div className="mkt-catalog-grid">
            {data.tonics.map((t) => (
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
                  Affects: {t.affects.join(" · ")}
                </p>
                <div className="row mkt-card-foot">
                  <span className="mkt-ask">{t.priceCredits} cr</span>
                  <button className="btn" type="button" disabled title="Paper preview — purchases off">
                    Preview only
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {data && tab === "scrolls" ? (
        <section aria-label="Forbidden Trading Scrolls">
          <p className="muted" style={{ marginTop: 0, maxWidth: "44rem", fontSize: "0.9rem" }}>
            Forbidden Trading Scrolls apply maxima and minima mathematics — local extrema entries,
            drawdown clamps, adaptive TP/SL — that honest desks unlock by earning badges and
            graduation gates. The scroll is a bypass; the achievement path remains the preferred
            grind.
          </p>
          <div className="mkt-live-note card">
            <strong>{LIVE_PAPER_HIT_RATE_UNLOCK.label}</strong>
            <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
              {LIVE_PAPER_HIT_RATE_UNLOCK.detail} Marketplace graduation (55% / n≥30) is a separate,
              stricter listing path — this preview does not change either gate.
            </p>
          </div>
          <div className="mkt-catalog-grid">
            {data.scrolls.map((s) => {
              const earned = scrollUnlockSatisfied(s.unlockPath, selected);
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
                  <div className="row mkt-card-foot">
                    <span className="mkt-ask">{s.priceCredits} cr</span>
                    <button
                      className="btn"
                      type="button"
                      disabled
                      title="Paper preview — Forbidden Scroll purchases off"
                    >
                      {earned ? "Already earned" : "Preview only"}
                    </button>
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

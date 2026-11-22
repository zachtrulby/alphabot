"use client";

import { cardDrawerSections } from "./card-sections";
import type { CardRow } from "./card-view";

type Props = {
  card: CardRow | null;
  onClose: () => void;
};

const STAGE_LABEL: Record<string, string> = {
  MarketSnapshot: "Market",
  FeatureVector: "Features",
  RegimeOrCovariance: "Regime",
  MonteCarloSummary: "Monte Carlo",
  Signal: "Signal",
  PolicyDecision: "Policy",
  OrderIntent: "Order",
  Reprice: "Reprice",
  VenueResponse: "Venue",
  PnLUpdate: "Fill",
  ErrorOrReject: "Reject",
  RiskRecommendation: "Risk",
};

/** Side drawer: structured Reasoning / Numbers / Actions / Results over raw JSON. */
export function ReasoningDrawer({ card, onClose }: Props) {
  if (!card) return null;
  const sections = cardDrawerSections(card);
  const stage = STAGE_LABEL[card.cardType] ?? card.cardType;

  return (
    <aside className="mm-drawer" role="dialog" aria-label="Card reasoning">
      <div className="mm-drawer-head">
        <div>
          <div className="mm-drawer-kicker">{stage}</div>
          <h2 className="mm-drawer-title">{card.title}</h2>
          <div className="muted" style={{ fontSize: "0.8rem", marginTop: 2 }}>
            {new Date(card.createdAt).toLocaleString()}
          </div>
        </div>
        <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close drawer">
          Close
        </button>
      </div>

      <div className="mm-drawer-body">
        {sections.map((s) => (
          <section key={s.id} className="mm-drawer-section">
            <h3>{s.title}</h3>
            {s.bullets?.length ? (
              <ul>
                {s.bullets.map((b, i) => (
                  <li key={`${s.id}-${i}`}>{b}</li>
                ))}
              </ul>
            ) : null}
            {s.rows?.length ? (
              <dl className="mm-drawer-kv">
                {s.rows.map(([k, v]) => (
                  <div key={k} className="mm-drawer-kv-row">
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {!s.bullets?.length && !s.rows?.length && s.empty ? (
              <p className="muted" style={{ fontSize: "0.85rem", margin: 0 }}>
                {s.empty}
              </p>
            ) : null}
          </section>
        ))}

        <details className="mm-drawer-raw">
          <summary className="muted">Raw payload (advanced)</summary>
          <pre>{JSON.stringify(card.payloadJson, null, 2)}</pre>
        </details>
      </div>
    </aside>
  );
}

"use client";

import type { ReactNode } from "react";

export type CardRow = {
  id: string;
  cardType: string;
  title: string;
  summary: string | null;
  payloadJson: unknown;
  createdAt: string;
};

type Check = { code: string; ok: boolean; detail: string };
type Sample = { source: string; lagMs: number; spreadBps: number; ok: boolean; error?: string };
type Payload = {
  checks?: Check[];
  samples?: Sample[];
  price?: { mid?: number; costVsMidBps?: number };
  fill?: { probability?: number; modelProbability?: number; sampleSize?: number };
  orderType?: string;
  sizing?: { quantity?: string };
  notionalUsd?: number;
  leftoverUsd?: number;
  recommendedUsd?: number;
  currentLossLimitUsd?: number | null;
  ceilingUsd?: number;
  noiseFloorUsd?: number;
  z1h?: number;
  z24h?: number;
  expectedEdgeBps?: number;
  px?: number;
  qty?: number;
  cash?: number;
  source?: string;
  filledQuantity?: number;
  avgFillPrice?: number;
  fillGapBps?: number | null;
  feesUsd?: number | null;
  clientOrderId?: string;
  brokerOrderId?: string;
  status?: string;
  attempt?: number;
};

/** Policy rule codes name the failure; the checklist names the condition being checked. */
const CHECK_LABEL: Record<string, string> = {
  KILL_SWITCH: "Kill switch off",
  SHADOW_MODE: "Mode sends orders",
  BROKER_NOT_CONFIGURED: "Broker connected",
  LIVE_BROKER_REQUIRED: "Live brokerage API",
  LIVE_TRADING_DISABLED: "Live beta enabled",
  INVALID_NOTIONAL: "Valid amount",
  SYMBOL_NOT_ALLOWED: "Symbol in strategy",
  MARKET_CLOSED: "Market open",
  DAILY_ORDER_CAP: "Daily order limit",
  MAX_DRAWDOWN: "Drawdown limit",
  LOSS_LIMIT: "Loss limit",
  NO_SHORTING: "Only sells what the bot holds",
  BELOW_MINIMUM: "At least the $5 minimum",
  BUDGET_REQUIRED: "Budget set",
  BUDGET_EXCEEDED: "Within budget",
  INSUFFICIENT_SETTLED_CASH: "Settled cash available",
  MAX_NOTIONAL: "Within strategy maximum",
  LIMITED_ORDER_CAP: "Live-limited order cap",
};

const num = (v: unknown, d = 2) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(d) : "—");
const pct = (v: unknown) => (typeof v === "number" ? `${Math.round(v * 100)}%` : "—");

const ACCENT: Record<string, string> = {
  ErrorOrReject: "var(--danger)",
  PolicyDecision: "#a78bfa",
  OrderIntent: "var(--accent)",
  Reprice: "#f59e0b",
  VenueResponse: "#38bdf8",
  PnLUpdate: "var(--ok)",
  RiskRecommendation: "#f472b6",
  Signal: "#34d399",
  MarketSnapshot: "#64748b",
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

/** Notional secured on a fill card (paper or live). */
export function fillNotionalUsd(card: CardRow): number | null {
  if (card.cardType !== "PnLUpdate") return null;
  const p = (card.payloadJson ?? {}) as Payload;
  if (typeof p.px === "number" && typeof p.qty === "number") {
    const n = p.px * p.qty;
    return Number.isFinite(n) ? n : null;
  }
  if (typeof p.avgFillPrice === "number" && typeof p.filledQuantity === "number") {
    const n = p.avgFillPrice * p.filledQuantity;
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function Kv({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <div className="kv" style={{ marginTop: "0.35rem" }}>
      {rows.map(([k, v]) => (
        <span key={k} style={{ display: "contents" }}>
          <span className="muted">{k}</span>
          <span>{v}</span>
        </span>
      ))}
    </div>
  );
}

function Body({ card }: { card: CardRow }) {
  const p = (card.payloadJson ?? {}) as Payload;
  switch (card.cardType) {
    case "PolicyDecision":
      if (!Array.isArray(p.checks)) return null;
      return (
        <ul style={{ listStyle: "none", padding: 0, margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
          {p.checks.map((c) => (
            <li key={c.code} className={c.ok ? "ok" : "bad"}>
              {c.ok ? "✓" : "✗"} {CHECK_LABEL[c.code] ?? c.code.toLowerCase().replace(/_/g, " ")}{" "}
              <span className="muted">· {c.detail}</span>
            </li>
          ))}
        </ul>
      );
    case "MarketSnapshot": {
      const samples = p.samples ?? [];
      if (samples.length < 2) return null;
      return (
        <table style={{ fontSize: "0.8rem", marginTop: "0.35rem", borderCollapse: "collapse" }}>
          <tbody>
            {samples.map((s) => (
              <tr key={s.source} className={s.ok ? undefined : "bad"}>
                <td style={{ paddingRight: "1rem" }}>{s.source}</td>
                <td align="right" style={{ paddingRight: "1rem" }}>
                  {s.ok ? `${s.lagMs} ms` : (s.error ?? "failed")}
                </td>
                <td align="right">{s.ok ? `${num(s.spreadBps, 1)} bps` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
    case "OrderIntent":
    case "Reprice": {
      const prob = p.fill?.probability;
      return (
        <>
          <Kv
            rows={[
              ["Mid", `$${num(p.price?.mid)}`],
              ["Cost vs mid", `${num(p.price?.costVsMidBps, 1)} bps`],
              [
                "Order",
                p.orderType === "limit"
                  ? `${p.sizing?.quantity ?? "?"} sh · whole shares`
                  : `$${num(p.notionalUsd)} fractional`,
              ],
              ...(p.leftoverUsd != null
                ? ([["Unspent", `$${num(p.leftoverUsd)}`]] as [string, ReactNode][])
                : []),
            ]}
          />
          {prob != null ? (
            <div style={{ marginTop: "0.4rem" }}>
              <div style={{ height: 6, background: "var(--border)", borderRadius: 3 }}>
                <div style={{ width: pct(prob), height: 6, background: "var(--accent)", borderRadius: 3 }} />
              </div>
              <div className="muted" style={{ fontSize: "0.75rem" }}>
                Fill chance {pct(prob)} (model {pct(p.fill?.modelProbability)}, {p.fill?.sampleSize ?? 0} past
                orders)
              </div>
            </div>
          ) : null}
        </>
      );
    }
    case "RiskRecommendation":
      return (
        <Kv
          rows={[
            ["Recommended", `$${num(p.recommendedUsd)}`],
            ["Yours", p.currentLossLimitUsd != null ? `$${num(p.currentLossLimitUsd)}` : "not set"],
            ["Ceiling", `$${num(p.ceilingUsd)}`],
            ["Noise floor", `$${num(p.noiseFloorUsd)} (3× a bad day)`],
          ]}
        />
      );
    case "Signal":
      return (
        <Kv
          rows={[
            ["z (1h / 24h)", `${num(p.z1h)} / ${num(p.z24h)}`],
            ["Expected edge", `${num(p.expectedEdgeBps, 1)} bps`],
          ]}
        />
      );
    case "VenueResponse":
      return (
        <Kv
          rows={[
            ["Status", p.status ?? "accepted"],
            ...(p.attempt != null ? ([["Attempt", String(p.attempt)]] as [string, ReactNode][]) : []),
            ...(p.brokerOrderId
              ? ([["Broker id", <span style={{ fontSize: "0.8rem" }}>{p.brokerOrderId}</span>]] as [
                  string,
                  ReactNode,
                ][])
              : []),
          ]}
        />
      );
    case "PnLUpdate": {
      const notional = fillNotionalUsd(card);
      const px = p.avgFillPrice ?? p.px;
      const qty = p.filledQuantity ?? p.qty;
      return (
        <div style={{ marginTop: "0.45rem" }}>
          {notional != null ? (
            <div className="mm-amount ok" style={{ fontSize: "1.55rem", lineHeight: 1.15 }}>
              +${num(notional)}
            </div>
          ) : null}
          <Kv
            rows={[
              ...(px != null ? ([["Fill px", `$${num(px)}`]] as [string, ReactNode][]) : []),
              ...(qty != null ? ([["Qty", num(qty, 4)]] as [string, ReactNode][]) : []),
              ...(p.fillGapBps != null
                ? ([["vs mid", `${num(p.fillGapBps, 1)} bps`]] as [string, ReactNode][])
                : []),
              ...(p.feesUsd != null ? ([["Fees", `$${num(p.feesUsd)}`]] as [string, ReactNode][]) : []),
              ...(p.cash != null ? ([["Paper cash", `$${num(p.cash)}`]] as [string, ReactNode][]) : []),
              ...(p.source ? ([["Source", p.source]] as [string, ReactNode][]) : []),
            ]}
          />
        </div>
      );
    }
    default:
      return null;
  }
}

export function CardView({
  card,
  emphasize,
  enter,
}: {
  card: CardRow;
  emphasize?: boolean;
  enter?: boolean;
}) {
  const accent = ACCENT[card.cardType] ?? "var(--border)";
  const stage = STAGE_LABEL[card.cardType] ?? card.cardType;
  const isFill = card.cardType === "PnLUpdate";

  return (
    <div
      className={[enter ? "mm-card-enter" : "", emphasize || isFill ? "mm-fill-highlight" : ""]
        .filter(Boolean)
        .join(" ")}
      style={{
        border: "1px solid var(--border)",
        borderLeft: `3px solid ${accent}`,
        borderRadius: 10,
        padding: isFill ? "0.85rem 1rem" : "0.65rem 0.85rem",
        background: isFill
          ? "linear-gradient(135deg, color-mix(in srgb, var(--ok) 14%, #0b1018), #0b1018)"
          : "#0b1018",
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div className="row" style={{ justifyContent: "space-between", gap: "0.5rem", marginBottom: "0.15rem" }}>
        <span
          style={{
            fontSize: "0.68rem",
            letterSpacing: "0.04em",
            textTransform: "uppercase",
            color: accent === "var(--border)" ? "var(--muted)" : accent,
            fontWeight: 600,
          }}
        >
          {stage}
        </span>
        <span style={{ fontSize: "0.75rem", color: "var(--muted)" }}>
          {new Date(card.createdAt).toLocaleTimeString()}
        </span>
      </div>
      <div style={{ fontWeight: 600, fontSize: isFill ? "1.05rem" : undefined }}>{card.title}</div>
      {card.summary ? (
        <div className="muted" style={{ fontSize: "0.9rem", marginTop: "0.15rem" }}>
          {card.summary}
        </div>
      ) : null}
      <Body card={card} />
      <details style={{ marginTop: "0.35rem" }}>
        <summary className="muted" style={{ fontSize: "0.75rem", cursor: "pointer" }}>
          Raw payload (advanced)
        </summary>
        <pre style={{ fontSize: "0.72rem", overflow: "auto", margin: "0.35rem 0 0" }}>
          {JSON.stringify(card.payloadJson, null, 2)}
        </pre>
      </details>
    </div>
  );
}

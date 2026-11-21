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
};

/** Policy rule codes name the failure; the checklist names the condition being checked. */
const CHECK_LABEL: Record<string, string> = {
  KILL_SWITCH: "Kill switch off",
  SHADOW_MODE: "Mode sends orders",
  BROKER_NOT_CONFIGURED: "Broker connected",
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
};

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
              {c.ok ? "✓" : "✗"} {CHECK_LABEL[c.code] ?? c.code.toLowerCase().replace(/_/g, " ")} <span className="muted">· {c.detail}</span>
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
                <td align="right" style={{ paddingRight: "1rem" }}>{s.ok ? `${s.lagMs} ms` : (s.error ?? "failed")}</td>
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
              ["Order", p.orderType === "limit" ? `${p.sizing?.quantity ?? "?"} sh · whole shares` : `$${num(p.notionalUsd)} fractional`],
              ...(p.leftoverUsd != null ? ([["Unspent", `$${num(p.leftoverUsd)}`]] as [string, ReactNode][]) : []),
            ]}
          />
          {prob != null ? (
            <div style={{ marginTop: "0.4rem" }}>
              <div style={{ height: 6, background: "var(--border)", borderRadius: 3 }}>
                <div style={{ width: pct(prob), height: 6, background: "var(--accent)", borderRadius: 3 }} />
              </div>
              <div className="muted" style={{ fontSize: "0.75rem" }}>
                Fill chance {pct(prob)} (model {pct(p.fill?.modelProbability)}, {p.fill?.sampleSize ?? 0} past orders)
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
    default:
      return null;
  }
}

export function CardView({ card }: { card: CardRow }) {
  const accent = ACCENT[card.cardType] ?? "var(--border)";
  return (
    <div
      style={{
        border: "1px solid var(--border)",
        borderLeft: `3px solid ${accent}`,
        borderRadius: 8,
        padding: "0.65rem 0.85rem",
        background: "#0b1018",
      }}
    >
      <div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
        {card.cardType} · {new Date(card.createdAt).toLocaleTimeString()}
      </div>
      <div style={{ fontWeight: 600 }}>{card.title}</div>
      {card.summary ? <div className="muted" style={{ fontSize: "0.9rem" }}>{card.summary}</div> : null}
      <Body card={card} />
      <details style={{ marginTop: "0.35rem" }}>
        <summary className="muted" style={{ fontSize: "0.75rem", cursor: "pointer" }}>
          raw
        </summary>
        <pre style={{ fontSize: "0.72rem", overflow: "auto", margin: "0.35rem 0 0" }}>{JSON.stringify(card.payloadJson, null, 2)}</pre>
      </details>
    </div>
  );
}

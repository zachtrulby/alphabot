import { fillNotionalUsd, type CardRow } from "./card-view";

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
  reasoning?: string[] | string;
  bullets?: string[];
  rejectReason?: string;
  error?: string;
};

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

export type DrawerSection = {
  id: "reasoning" | "numbers" | "actions" | "results";
  title: string;
  bullets?: string[];
  rows?: [string, string][];
  empty?: string;
};

/** Structured drawer sections — primary over raw JSON (V2_PLAN §6.2). */
export function cardDrawerSections(card: CardRow): DrawerSection[] {
  const p = (card.payloadJson ?? {}) as Payload;
  const reasoning: string[] = [];
  if (card.summary) reasoning.push(card.summary);
  if (Array.isArray(p.reasoning)) reasoning.push(...p.reasoning.filter(Boolean));
  else if (typeof p.reasoning === "string" && p.reasoning) reasoning.push(p.reasoning);
  if (Array.isArray(p.bullets)) reasoning.push(...p.bullets.filter(Boolean));
  if (Array.isArray(p.checks)) {
    for (const c of p.checks) {
      const label = CHECK_LABEL[c.code] ?? c.code.toLowerCase().replace(/_/g, " ");
      reasoning.push(`${c.ok ? "Pass" : "Fail"}: ${label} — ${c.detail}`);
    }
  }

  const numbers: [string, string][] = [];
  const actions: [string, string][] = [];
  const results: [string, string][] = [];

  switch (card.cardType) {
    case "MarketSnapshot":
      for (const s of p.samples ?? []) {
        numbers.push([
          s.source,
          s.ok ? `${s.lagMs} ms · ${num(s.spreadBps, 1)} bps` : (s.error ?? "failed"),
        ]);
      }
      break;
    case "Signal":
      numbers.push(["z (1h / 24h)", `${num(p.z1h)} / ${num(p.z24h)}`]);
      numbers.push(["Expected edge", `${num(p.expectedEdgeBps, 1)} bps`]);
      break;
    case "OrderIntent":
    case "Reprice":
      numbers.push(["Mid", `$${num(p.price?.mid)}`]);
      numbers.push(["Cost vs mid", `${num(p.price?.costVsMidBps, 1)} bps`]);
      if (p.fill?.probability != null) {
        numbers.push([
          "Fill chance",
          `${pct(p.fill.probability)} (model ${pct(p.fill.modelProbability)}, n=${p.fill.sampleSize ?? 0})`,
        ]);
      }
      actions.push([
        "Order",
        p.orderType === "limit"
          ? `${p.sizing?.quantity ?? "?"} sh · whole shares`
          : `$${num(p.notionalUsd)} fractional`,
      ]);
      if (p.leftoverUsd != null) actions.push(["Unspent", `$${num(p.leftoverUsd)}`]);
      if (p.clientOrderId) actions.push(["Client order", p.clientOrderId]);
      break;
    case "VenueResponse":
      results.push(["Status", p.status ?? "accepted"]);
      if (p.attempt != null) results.push(["Attempt", String(p.attempt)]);
      if (p.brokerOrderId) actions.push(["Broker id", p.brokerOrderId]);
      if (p.clientOrderId) actions.push(["Client order", p.clientOrderId]);
      break;
    case "PnLUpdate": {
      const notional = fillNotionalUsd(card);
      if (notional != null) results.push(["Notional secured", `+$${num(notional)}`]);
      const px = p.avgFillPrice ?? p.px;
      const qty = p.filledQuantity ?? p.qty;
      if (px != null) results.push(["Fill px", `$${num(px)}`]);
      if (qty != null) results.push(["Qty", num(qty, 4)]);
      if (p.fillGapBps != null) results.push(["vs mid", `${num(p.fillGapBps, 1)} bps`]);
      if (p.feesUsd != null) results.push(["Fees", `$${num(p.feesUsd)}`]);
      if (p.cash != null) numbers.push(["Paper cash", `$${num(p.cash)}`]);
      if (p.source) results.push(["Source", p.source]);
      break;
    }
    case "ErrorOrReject":
      results.push(["Reject", p.rejectReason ?? p.error ?? card.summary ?? "rejected"]);
      break;
    case "RiskRecommendation":
      numbers.push(["Recommended", `$${num(p.recommendedUsd)}`]);
      numbers.push([
        "Yours",
        p.currentLossLimitUsd != null ? `$${num(p.currentLossLimitUsd)}` : "not set",
      ]);
      numbers.push(["Ceiling", `$${num(p.ceilingUsd)}`]);
      numbers.push(["Noise floor", `$${num(p.noiseFloorUsd)}`]);
      break;
    case "PolicyDecision":
      // checks already folded into reasoning
      break;
    default:
      break;
  }

  const sections: DrawerSection[] = [
    {
      id: "reasoning",
      title: "Reasoning",
      bullets: reasoning.length ? reasoning : undefined,
      empty: reasoning.length ? undefined : "No structured reasoning on this card.",
    },
    {
      id: "numbers",
      title: "Numbers",
      rows: numbers.length ? numbers : undefined,
      empty: numbers.length ? undefined : "No key metrics.",
    },
    {
      id: "actions",
      title: "Actions",
      rows: actions.length ? actions : undefined,
      empty: actions.length ? undefined : "No order links on this card.",
    },
    {
      id: "results",
      title: "Results",
      rows: results.length ? results : undefined,
      empty: results.length ? undefined : "No fill or reject outcome yet.",
    },
  ];
  return sections;
}

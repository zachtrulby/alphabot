export type Urgency = "low" | "normal" | "high";
export type Side = "buy" | "sell";
export type QuoteLike = { bid: number; ask: number };

const URGENCY_ORDER: Urgency[] = ["low", "normal", "high"];

export function nextUrgency(u: Urgency): Urgency | null {
  const i = URGENCY_ORDER.indexOf(u);
  return i >= 0 && i < URGENCY_ORDER.length - 1 ? URGENCY_ORDER[i + 1]! : null;
}

/** US equities: $0.01 ticks at or above $1, $0.0001 below. */
export function roundToTick(price: number, side: Side): number {
  const tick = price >= 1 ? 0.01 : 0.0001;
  const steps = side === "buy" ? Math.floor(price / tick + 1e-9) : Math.ceil(price / tick - 1e-9);
  return Number((steps * tick).toFixed(tick === 0.01 ? 2 : 4));
}

export type LimitPrice = {
  price: number;
  mid: number;
  spread: number;
  urgency: Urgency;
  /** True when the slippage cap pulled the price back from the urgency target. */
  capped: boolean;
  /** Cost of the chosen price vs mid, in bps (positive = paying up). */
  costVsMidBps: number;
};

/** WEBULL_PLAN section 9.2: low = 25% into the spread, normal = mid, high = cross the spread; capped by slippageBps. */
export function limitPriceFor(input: { side: Side; urgency: Urgency; quote: QuoteLike; slippageBps: number }): LimitPrice {
  const { bid, ask } = input.quote;
  const mid = (bid + ask) / 2;
  const spread = Math.max(0, ask - bid);
  const buy = input.side === "buy";
  let target: number;
  if (input.urgency === "low") target = buy ? bid + 0.25 * spread : ask - 0.25 * spread;
  else if (input.urgency === "normal") target = mid;
  else target = buy ? ask : bid;

  const cap = buy ? mid * (1 + input.slippageBps / 10_000) : mid * (1 - input.slippageBps / 10_000);
  const capped = buy ? target > cap : target < cap;
  const raw = capped ? cap : target;
  const price = roundToTick(raw, input.side);
  const costVsMidBps = mid > 0 ? ((buy ? price - mid : mid - price) / mid) * 10_000 : 0;
  return { price, mid, spread, urgency: input.urgency, capped, costVsMidBps };
}

function normCdf(x: number): number {
  // Abramowitz–Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

export type FillEstimate = {
  probability: number;
  modelProbability: number;
  /** Past orders used for calibration. */
  sampleSize: number;
};

/**
 * Chance the limit is touched before the deadline, from the reflection principle for a driftless
 * random walk, shrunk toward the bot's own historical fill rate as samples accumulate.
 */
export function estimateFillProbability(input: {
  side: Side;
  limitPrice: number;
  quote: QuoteLike;
  /** Std dev of 1-minute log returns. */
  sigmaPerMinute: number;
  horizonMinutes: number;
  history?: { filled: number; total: number };
}): FillEstimate {
  const { bid, ask } = input.quote;
  const reach = input.side === "buy" ? ask : bid;
  let model: number;
  if (input.side === "buy" ? input.limitPrice >= reach : input.limitPrice <= reach) model = 1;
  else {
    const distance = Math.abs(Math.log(reach / input.limitPrice));
    const scale = input.sigmaPerMinute * Math.sqrt(Math.max(1, input.horizonMinutes));
    model = scale > 0 ? Math.min(1, 2 * (1 - normCdf(distance / scale))) : 0;
  }
  const n = input.history?.total ?? 0;
  const empirical = n > 0 ? input.history!.filled / n : model;
  const k = 20;
  const probability = (n * empirical + k * model) / (n + k);
  return { probability, modelProbability: model, sampleSize: n };
}

export type SizingResult =
  | { ok: true; mode: "whole"; quantity: number; notionalUsd: number; leftoverUsd: number }
  | { ok: true; mode: "fractional"; amountUsd: number; estQuantity: number }
  | { ok: false; code: "PRICE_ABOVE_BUDGET" | "BELOW_MINIMUM"; detail: string };

/** WEBULL_PLAN section 9.3. Fractional is only a fallback when one whole share does not fit. */
export function sizeOrder(input: {
  availableUsd: number;
  limitPrice: number;
  minOrderUsd: number;
  fractionalEnabled: boolean;
}): SizingResult {
  const qty = Math.floor(input.availableUsd / input.limitPrice + 1e-9);
  if (qty >= 1) {
    const notional = qty * input.limitPrice;
    if (notional < input.minOrderUsd) {
      return { ok: false, code: "BELOW_MINIMUM", detail: `$${notional.toFixed(2)} < $${input.minOrderUsd}` };
    }
    return { ok: true, mode: "whole", quantity: qty, notionalUsd: notional, leftoverUsd: input.availableUsd - notional };
  }
  if (input.fractionalEnabled && input.availableUsd >= input.minOrderUsd) {
    const amount = Math.floor(input.availableUsd * 100) / 100;
    return { ok: true, mode: "fractional", amountUsd: amount, estQuantity: amount / input.limitPrice };
  }
  return {
    ok: false,
    code: "PRICE_ABOVE_BUDGET",
    detail: `1 share at $${input.limitPrice.toFixed(2)} > $${input.availableUsd.toFixed(2)} available`,
  };
}

export type PaperSizingResult =
  | { ok: true; quantity: number; notionalUsd: number; mode: "whole" | "fractional" }
  | { ok: false; code: "PRICE_ABOVE_BUDGET" | "BELOW_MINIMUM" | "INSUFFICIENT_CASH" | "NOTHING_TO_SELL"; detail: string };

/**
 * Paper fills mirror live sizing: whole shares unless fractional is enabled, capped by
 * requested notional, paper cash, and remaining trading budget.
 */
export function sizePaperOrder(input: {
  side: "buy" | "sell";
  requestedNotionalUsd: number;
  fillPrice: number;
  cashUsd: number;
  tradingBudgetUsd: number | null;
  deployedCapitalUsd: number;
  heldQty: number;
  fractionalEnabled: boolean;
  minOrderUsd: number;
}): PaperSizingResult {
  const px = input.fillPrice;
  if (!(px > 0) || !Number.isFinite(px)) {
    return { ok: false, code: "BELOW_MINIMUM", detail: `Invalid fill price $${px}` };
  }

  if (input.side === "sell") {
    const held = Math.max(0, input.heldQty);
    if (held <= 1e-9) {
      return { ok: false, code: "NOTHING_TO_SELL", detail: `Bot holds ${held}` };
    }
    const whole = Math.floor(held + 1e-9);
    const maxNotional = Math.max(0, input.requestedNotionalUsd);
    if (whole >= 1) {
      const maxSharesByNotional = Math.floor(maxNotional / px + 1e-9);
      // When the intent covers the full book (or more), sell every whole share held.
      const qty =
        maxNotional + 1e-9 >= whole * px ? whole : Math.max(0, Math.min(whole, maxSharesByNotional));
      if (qty < 1) {
        return { ok: false, code: "BELOW_MINIMUM", detail: `Requested $${maxNotional.toFixed(2)} cannot cover 1 share at $${px.toFixed(2)}` };
      }
      return { ok: true, quantity: qty, notionalUsd: qty * px, mode: "whole" };
    }
    if (input.fractionalEnabled) {
      const qty = Math.min(held, maxNotional / px);
      if (qty <= 1e-9) {
        return { ok: false, code: "NOTHING_TO_SELL", detail: `Sized sell quantity is 0` };
      }
      return { ok: true, quantity: qty, notionalUsd: qty * px, mode: "fractional" };
    }
    return { ok: false, code: "NOTHING_TO_SELL", detail: `Bot holds ${held} (fractional sells disabled)` };
  }

  const budgetLeft =
    input.tradingBudgetUsd != null && Number.isFinite(input.tradingBudgetUsd)
      ? Math.max(0, input.tradingBudgetUsd - input.deployedCapitalUsd)
      : Number.POSITIVE_INFINITY;
  const available = Math.max(0, Math.min(input.requestedNotionalUsd, input.cashUsd, budgetLeft));
  if (available <= 0) {
    return { ok: false, code: "INSUFFICIENT_CASH", detail: `$${input.cashUsd.toFixed(2)} cash, $${budgetLeft === Number.POSITIVE_INFINITY ? "∞" : budgetLeft.toFixed(2)} budget left` };
  }
  const sized = sizeOrder({
    availableUsd: available,
    limitPrice: px,
    minOrderUsd: input.minOrderUsd,
    fractionalEnabled: input.fractionalEnabled,
  });
  if (!sized.ok) return sized;
  if (sized.mode === "whole") {
    return { ok: true, quantity: sized.quantity, notionalUsd: sized.notionalUsd, mode: "whole" };
  }
  return { ok: true, quantity: sized.estQuantity, notionalUsd: sized.amountUsd, mode: "fractional" };
}

/** Fractional orders are market orders: only when the quote is fresh and the spread tight. */
export function fractionalAllowed(input: { spreadBps: number; quoteAgeMs: number; maxSpreadBps?: number; maxAgeMs?: number }): boolean {
  return input.spreadBps <= (input.maxSpreadBps ?? 10) && input.quoteAgeMs <= (input.maxAgeMs ?? 2000);
}

export function edgeCoversCosts(input: { expectedEdgeBps: number; costVsMidBps: number; feeBps: number }): boolean {
  return input.expectedEdgeBps > Math.max(0, input.costVsMidBps) + input.feeBps;
}

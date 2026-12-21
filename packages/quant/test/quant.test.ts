import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateDayRisk95 } from "../src/risk.js";
import { edgeCoversCosts, estimateFillProbability, limitPriceFor, nextUrgency, roundToTick, sizeOrder, sizePaperOrder } from "../src/pricing.js";
import { computeSignal } from "../src/signal.js";
import { mulberry32 } from "../src/rng.js";

function walk(n: number, sigma: number, seed = 1, start = 50): number[] {
  const rng = mulberry32(seed);
  const xs = [start];
  for (let i = 1; i < n; i++) {
    const z = Math.sqrt(-2 * Math.log(rng() || 1e-9)) * Math.cos(2 * Math.PI * rng());
    xs.push(xs[i - 1]! * Math.exp(sigma * z));
  }
  return xs;
}

test("dayRisk95 grows with volatility and is ~1.645σ for daily bars", () => {
  const calm = estimateDayRisk95({ closes: walk(400, 0.01), barsPerDay: 1 });
  const wild = estimateDayRisk95({ closes: walk(400, 0.03), barsPerDay: 1 });
  assert.ok(calm.fraction > 0.01 && calm.fraction < 0.025, `calm ${calm.fraction}`);
  assert.ok(wild.fraction > calm.fraction * 2);
  assert.equal(estimateDayRisk95({ closes: [1, 2, 3], barsPerDay: 1 }).fraction, 0);
});

test("limit prices by urgency", () => {
  const q = { bid: 10.0, ask: 10.1 };
  assert.equal(limitPriceFor({ side: "buy", urgency: "low", quote: q, slippageBps: 100 }).price, 10.02);
  assert.equal(limitPriceFor({ side: "buy", urgency: "normal", quote: q, slippageBps: 100 }).price, 10.05);
  assert.equal(limitPriceFor({ side: "buy", urgency: "high", quote: q, slippageBps: 100 }).price, 10.1);
  assert.equal(limitPriceFor({ side: "sell", urgency: "low", quote: q, slippageBps: 100 }).price, 10.08);
  assert.equal(limitPriceFor({ side: "sell", urgency: "high", quote: q, slippageBps: 100 }).price, 10.0);
});

test("slippage cap pulls back a marketable price", () => {
  const p = limitPriceFor({ side: "buy", urgency: "high", quote: { bid: 10, ask: 10.4 }, slippageBps: 10 });
  assert.ok(p.capped);
  assert.equal(p.price, 10.21);
});

test("tick rounding never rounds against the trader", () => {
  assert.equal(roundToTick(10.019, "buy"), 10.01);
  assert.equal(roundToTick(10.011, "sell"), 10.02);
  assert.equal(roundToTick(0.51234, "buy"), 0.5123);
});

test("urgency steps up to high then stops", () => {
  assert.equal(nextUrgency("low"), "normal");
  assert.equal(nextUrgency("normal"), "high");
  assert.equal(nextUrgency("high"), null);
});

test("fill probability: marketable = 1, farther = lower, history shrinks toward empirical", () => {
  const q = { bid: 10, ask: 10.02 };
  assert.equal(estimateFillProbability({ side: "buy", limitPrice: 10.02, quote: q, sigmaPerMinute: 0.001, horizonMinutes: 10 }).probability, 1);
  const near = estimateFillProbability({ side: "buy", limitPrice: 10.01, quote: q, sigmaPerMinute: 0.001, horizonMinutes: 10 });
  const far = estimateFillProbability({ side: "buy", limitPrice: 9.8, quote: q, sigmaPerMinute: 0.001, horizonMinutes: 10 });
  assert.ok(near.probability > far.probability && far.probability >= 0);
  const calibrated = estimateFillProbability({
    side: "buy", limitPrice: 9.8, quote: q, sigmaPerMinute: 0.001, horizonMinutes: 10, history: { filled: 80, total: 100 },
  });
  assert.ok(calibrated.probability > far.probability);
  assert.equal(calibrated.sampleSize, 100);
});

test("sizing: whole shares, price above budget, fractional fallback", () => {
  assert.deepEqual(sizeOrder({ availableUsd: 100, limitPrice: 62.14, minOrderUsd: 5, fractionalEnabled: false }), {
    ok: true, mode: "whole", quantity: 1, notionalUsd: 62.14, leftoverUsd: 100 - 62.14,
  });
  const r = sizeOrder({ availableUsd: 100, limitPrice: 180, minOrderUsd: 5, fractionalEnabled: false });
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.code, "PRICE_ABOVE_BUDGET");
  const f = sizeOrder({ availableUsd: 100, limitPrice: 180, minOrderUsd: 5, fractionalEnabled: true });
  assert.ok(f.ok && f.mode === "fractional" && f.amountUsd === 100);
  const tiny = sizeOrder({ availableUsd: 4, limitPrice: 2, minOrderUsd: 5, fractionalEnabled: false });
  assert.equal(!tiny.ok && tiny.code, "BELOW_MINIMUM");
});

test("paper sizing: whole-share cash/budget parity with live $100 rules", () => {
  const buy = sizePaperOrder({
    side: "buy",
    requestedNotionalUsd: 100,
    fillPrice: 10.02,
    cashUsd: 100,
    tradingBudgetUsd: 100,
    deployedCapitalUsd: 0,
    heldQty: 0,
    fractionalEnabled: false,
    minOrderUsd: 5,
  });
  assert.ok(buy.ok);
  assert.equal(buy.ok && buy.mode, "whole");
  assert.equal(buy.ok && buy.quantity, 9);
  assert.equal(buy.ok && buy.notionalUsd, 9 * 10.02);
  assert.ok(buy.ok && buy.notionalUsd <= 100);

  const fracOff = sizePaperOrder({
    side: "buy",
    requestedNotionalUsd: 100,
    fillPrice: 62.14,
    cashUsd: 100_000,
    tradingBudgetUsd: 100,
    deployedCapitalUsd: 0,
    heldQty: 0,
    fractionalEnabled: false,
    minOrderUsd: 5,
  });
  assert.ok(fracOff.ok && fracOff.mode === "whole" && fracOff.quantity === 1 && fracOff.notionalUsd === 62.14);

  const tooExpensive = sizePaperOrder({
    side: "buy",
    requestedNotionalUsd: 100,
    fillPrice: 180,
    cashUsd: 100,
    tradingBudgetUsd: 100,
    deployedCapitalUsd: 0,
    heldQty: 0,
    fractionalEnabled: false,
    minOrderUsd: 5,
  });
  assert.equal(tooExpensive.ok, false);
  assert.equal(!tooExpensive.ok && tooExpensive.code, "PRICE_ABOVE_BUDGET");

  const sell = sizePaperOrder({
    side: "sell",
    requestedNotionalUsd: 100,
    fillPrice: 12,
    cashUsd: 7.82,
    tradingBudgetUsd: 100,
    deployedCapitalUsd: 90.18,
    heldQty: 9,
    fractionalEnabled: false,
    minOrderUsd: 5,
  });
  assert.ok(sell.ok && sell.mode === "whole" && sell.quantity === 8);
});

test("edge must exceed costs", () => {
  assert.equal(edgeCoversCosts({ expectedEdgeBps: 30, costVsMidBps: 10, feeBps: 5 }), true);
  assert.equal(edgeCoversCosts({ expectedEdgeBps: 14, costVsMidBps: 10, feeBps: 5 }), false);
});

test("signal: buy on a 1h dip, hold when the daily trend is also down, sell on reversion", () => {
  const flat = Array.from({ length: 30 }, (_, i) => 50 + (i % 2 ? 0.1 : -0.1));
  const dip = [...flat.slice(0, -1), 48.5];
  const daily = Array.from({ length: 12 }, (_, i) => 50 + (i % 2 ? 0.5 : -0.5));
  const buy = computeSignal({ closes1h: dip, closes24h: daily, holding: false, entryK: 1.5 });
  assert.equal(buy.action, "buy");
  assert.ok(buy.expectedEdgeBps > 0);

  const fallingDaily = [...daily.slice(0, -1), 40];
  assert.equal(computeSignal({ closes1h: dip, closes24h: fallingDaily, holding: false, entryK: 1.5 }).action, "hold");

  const reverted = [...flat.slice(0, -1), 50.2];
  assert.equal(computeSignal({ closes1h: reverted, closes24h: daily, holding: true, entryK: 1.5 }).action, "sell");
  assert.equal(computeSignal({ closes1h: [1, 2], closes24h: daily, holding: false, entryK: 1.5 }).action, "hold");
});

test("signal: custom window1h/window24h change z-scores vs defaults", () => {
  const flat = Array.from({ length: 40 }, (_, i) => 50 + (i % 2 ? 0.1 : -0.1));
  const dip = [...flat.slice(0, -1), 48.5];
  const daily = Array.from({ length: 20 }, (_, i) => 50 + (i % 2 ? 0.5 : -0.5));

  const defaults = computeSignal({ closes1h: dip, closes24h: daily, holding: false, entryK: 1.5 });
  const custom = computeSignal({
    closes1h: dip,
    closes24h: daily,
    holding: false,
    entryK: 1.5,
    window1h: 8,
    window24h: 6,
  });
  assert.notEqual(defaults.z1h, custom.z1h);
  assert.notEqual(defaults.z24h, custom.z24h);
});

test("signal: short series holds under default windows but can signal with a smaller window1h", () => {
  // Default window1h=20 needs more than a handful of bars; a tiny window can still evaluate.
  const short = [50, 50.1, 49.9, 50.05, 48.0];
  const daily = Array.from({ length: 12 }, (_, i) => 50 + (i % 2 ? 0.5 : -0.5));
  assert.equal(
    computeSignal({ closes1h: short, closes24h: daily, holding: false, entryK: 1.5 }).action,
    "hold",
  );
  const smallWindow = computeSignal({
    closes1h: short,
    closes24h: daily,
    holding: false,
    entryK: 1.5,
    window1h: 5,
    window24h: 5,
  });
  assert.equal(smallWindow.action, "buy");
});

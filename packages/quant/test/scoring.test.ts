import { test } from "node:test";
import assert from "node:assert/strict";
import {
  outcomeHit,
  realizedPnlForLongClose,
  scoreBacktestMetrics,
  shadowMarkPnl,
  summarizeOutcomes,
} from "../src/scoring.js";

test("scoreBacktestMetrics preserves winRate as hitRate; profitUsd = mean × notional", () => {
  const m = scoreBacktestMetrics(
    {
      sharpe: 1,
      maxDrawdownPct: 8,
      meanReturnPct: 1.5,
      winRate: 0.55,
      paths: 200,
    },
    2_000,
  );
  assert.equal(m.metricMode, "backtest");
  assert.equal(m.unit, "simulated");
  assert.equal(m.hitRate, 0.55);
  assert.equal(m.decisionCount, 200);
  assert.equal(m.profitUsd, 0.015 * 2_000);
  assert.equal(m.profitVolumeUsd, m.profitUsd);
  assert.ok(m.score > 0);
  assert.equal(m.eligibility, "ok");
});

test("realized / shadow PnL and hit definition", () => {
  assert.equal(realizedPnlForLongClose({ qty: 2, exitPx: 55, avgCost: 50, feesUsd: 1 }), 9);
  assert.equal(outcomeHit(9), true);
  assert.equal(outcomeHit(0), false);
  assert.ok(shadowMarkPnl({ side: "buy", notionalUsd: 100, entryPx: 10, exitPx: 11 }) > 0);
  assert.ok(shadowMarkPnl({ side: "sell", notionalUsd: 100, entryPx: 10, exitPx: 9 }) > 0);
  assert.ok(shadowMarkPnl({ side: "buy", notionalUsd: 100, entryPx: 10, exitPx: 9 }) < 0);
});

test("shadow miss (never fillable) is a non-hit with zero pnl", () => {
  const miss = summarizeOutcomes([{ hit: false, pnlUsd: 0 }]);
  assert.equal(miss.hitRate, 0);
  assert.equal(miss.profitVolumeUsd, 0);
  assert.equal(miss.eligibility, "insufficient_samples");
});

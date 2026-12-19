import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateOrderIntent, type OrderIntentInput, type PolicyContext } from "../src/policy.js";
import type { StrategyProfile } from "../src/strategy-profile.js";

const profile: StrategyProfile = {
  version: 1,
  name: "Test",
  symbols: ["AAPL", "F"],
  timeframes: ["1h"],
  monteCarloPaths: 1000,
  maxNotionalUsd: 400,
  maxDailyOrders: 5,
  maxDrawdownPct: 10,
  stdDevEntryMultiplier: 1.5,
  sentimentWeight: 0,
  window1h: 20,
  window24h: 10,
  slippageBps: 10,
  feeBps: 0,
};

const paper: PolicyContext = {
  killSwitch: false,
  mode: "paper",
  ordersToday: 0,
  currentDrawdownPct: 0,
  openNotionalUsd: 0,
};

const live: PolicyContext = {
  ...paper,
  mode: "live_limited",
  broker: { configured: true, liveTradingEnabled: true },
  budget: { tradingBudgetUsd: 100, deployedCapitalUsd: 0 },
  cash: { settledCashUsd: 100, frozenCashUsd: 0 },
  lossLimit: { lossLimitUsd: 10, pnlSinceBudgetStartUsd: 0 },
  market: { isOpen: true, minutesToClose: 120, noNewBuysMinutesBeforeClose: 15 },
};

const buy = (notionalUsd: number, symbol = "F"): OrderIntentInput => ({ symbol, side: "buy", notionalUsd });

function code(ctx: PolicyContext, intent: OrderIntentInput = buy(50)) {
  const d = evaluateOrderIntent(intent, profile, ctx);
  return d.ok ? "OK" : d.code;
}

test("paper mode passes without broker, budget or cash context", () => {
  assert.equal(code(paper), "OK");
});

test("live modes fail closed without a broker", () => {
  assert.equal(code({ ...live, broker: undefined }), "BROKER_NOT_CONFIGURED");
  assert.equal(code({ ...live, mode: "live_full", broker: undefined }), "BROKER_NOT_CONFIGURED");
});

test("live trading requires the workspace to be enabled", () => {
  assert.equal(code({ ...live, broker: { configured: true, liveTradingEnabled: false } }), "LIVE_TRADING_DISABLED");
});

test("kill switch wins over everything", () => {
  assert.equal(code({ ...live, killSwitch: true, broker: undefined }), "KILL_SWITCH");
});

test("shadow mode never executes", () => {
  assert.equal(code({ ...live, mode: "live_shadow" }), "SHADOW_MODE");
});

test("live requires a budget", () => {
  assert.equal(code({ ...live, budget: { tradingBudgetUsd: null, deployedCapitalUsd: 0 } }), "BUDGET_REQUIRED");
  assert.equal(code({ ...live, budget: undefined }), "BUDGET_REQUIRED");
});

test("budget counts deployed capital and allows exactly the cap", () => {
  assert.equal(code({ ...live, budget: { tradingBudgetUsd: 100, deployedCapitalUsd: 60 } }, buy(40)), "OK");
  assert.equal(code({ ...live, budget: { tradingBudgetUsd: 100, deployedCapitalUsd: 60 } }, buy(41)), "BUDGET_EXCEEDED");
});

test("budget applies in paper mode when set", () => {
  assert.equal(code({ ...paper, budget: { tradingBudgetUsd: 100, deployedCapitalUsd: 90 } }, buy(20)), "BUDGET_EXCEEDED");
});

test("sells are not limited by budget or settled cash", () => {
  const ctx: PolicyContext = {
    ...live,
    budget: { tradingBudgetUsd: 100, deployedCapitalUsd: 100 },
    cash: { settledCashUsd: 0, frozenCashUsd: 0 },
    heldNotionalUsd: 80,
  };
  assert.equal(code(ctx, { symbol: "F", side: "sell", notionalUsd: 80 }), "OK");
});

test("settled cash only, minus frozen cash", () => {
  assert.equal(code({ ...live, cash: { settledCashUsd: 60, frozenCashUsd: 20 } }, buy(50)), "INSUFFICIENT_SETTLED_CASH");
  assert.equal(code({ ...live, cash: { settledCashUsd: 70, frozenCashUsd: 20 } }, buy(50)), "OK");
});

test("no shorting in a cash account", () => {
  assert.equal(code({ ...live, heldNotionalUsd: 30 }, { symbol: "F", side: "sell", notionalUsd: 31 }), "NO_SHORTING");
});

test("loss limit blocks at the threshold", () => {
  assert.equal(code({ ...live, lossLimit: { lossLimitUsd: 10, pnlSinceBudgetStartUsd: -10 } }), "LOSS_LIMIT");
  assert.equal(code({ ...live, lossLimit: { lossLimitUsd: 10, pnlSinceBudgetStartUsd: -9.99 } }), "OK");
});

test("minimum order applies to live orders only", () => {
  assert.equal(code(live, buy(4.99)), "BELOW_MINIMUM");
  assert.equal(code(paper, buy(4.99)), "OK");
});

test("market hours and late-day buys", () => {
  assert.equal(code({ ...live, market: { isOpen: false, minutesToClose: 0, noNewBuysMinutesBeforeClose: 15 } }), "MARKET_CLOSED");
  assert.equal(code({ ...live, market: { isOpen: true, minutesToClose: 10, noNewBuysMinutesBeforeClose: 15 } }), "MARKET_CLOSED");
  assert.equal(
    code(
      { ...live, heldNotionalUsd: 50, market: { isOpen: true, minutesToClose: 10, noNewBuysMinutesBeforeClose: 15 } },
      { symbol: "F", side: "sell", notionalUsd: 50 },
    ),
    "OK",
  );
});

test("live_limited: budget replaces the 25% single-order cap", () => {
  const ctx: PolicyContext = { ...live, budget: { tradingBudgetUsd: 100, deployedCapitalUsd: 0 } };
  const small = { ...profile, maxNotionalUsd: 100 };
  assert.equal(evaluateOrderIntent(buy(62), small, ctx).ok, true);
  const noBudget = evaluateOrderIntent(buy(62), small, { ...paper, mode: "live_limited" });
  assert.ok(!noBudget.ok && noBudget.checks.some((c) => c.code === "LIMITED_ORDER_CAP" && !c.ok));
});

test("symbol allowlist", () => {
  assert.equal(code(live, buy(50, "TSLA")), "SYMBOL_NOT_ALLOWED");
});

test("decision lists every applicable check", () => {
  const d = evaluateOrderIntent(buy(50), profile, live);
  assert.equal(d.ok, true);
  const codes = d.checks.map((c) => c.code);
  for (const c of ["BROKER_NOT_CONFIGURED", "BUDGET_EXCEEDED", "INSUFFICIENT_SETTLED_CASH", "LOSS_LIMIT", "MARKET_CLOSED"]) {
    assert.ok(codes.includes(c), `missing ${c}`);
  }
  assert.ok(d.checks.every((c) => c.ok));
});

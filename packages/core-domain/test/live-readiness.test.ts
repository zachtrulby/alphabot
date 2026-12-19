import assert from "node:assert/strict";
import { test } from "node:test";
import {
  evaluateLiveReadiness,
  pickPreferredBrokerConnection,
  type LiveReadinessInput,
} from "../src/live-readiness.js";

const base: LiveReadinessInput = {
  liveTradingEnabled: true,
  riskProfileOk: true,
  brokers: [
    {
      status: "validated",
      environment: "sandbox",
      tradeTestPassedAt: new Date("2020-01-01"),
      updatedAt: new Date("2020-01-02"),
    },
    {
      status: "validated",
      environment: "live",
      tradeTestPassedAt: null,
      updatedAt: new Date("2020-01-01"),
    },
  ],
  marketDataFeedsValidated: 1,
  tradingBudgetUsd: 100,
  lossLimitUsd: 10,
  killSwitch: false,
  paperProof: { hitRate: 0.6, decisionCount: 40, displayName: "Ada" },
  paperHitRateLabel: "Paper proof ≥ 50% hit-rate (n≥30)",
  novice: false,
};

test("evaluateLiveReadiness is ready when every gate passes including LIVE_BROKER", () => {
  const r = evaluateLiveReadiness(base);
  assert.equal(r.ready, true);
  assert.ok(r.items.find((i) => i.code === "LIVE_BROKER")?.ok);
});

test("evaluateLiveReadiness fails closed without a live broker", () => {
  const r = evaluateLiveReadiness({
    ...base,
    brokers: [
      {
        status: "validated",
        environment: "sandbox",
        tradeTestPassedAt: new Date("2020-01-01"),
      },
    ],
  });
  assert.equal(r.ready, false);
  assert.equal(r.items.find((i) => i.code === "LIVE_BROKER")?.ok, false);
});

test("evaluateLiveReadiness fails without sandbox trade test", () => {
  const r = evaluateLiveReadiness({
    ...base,
    brokers: [{ status: "validated", environment: "live", tradeTestPassedAt: null }],
  });
  assert.equal(r.ready, false);
  assert.equal(r.items.find((i) => i.code === "SANDBOX_TRADE_TEST")?.ok, false);
});

test("novice sandbox day gate", () => {
  const now = Date.parse("2020-01-10T00:00:00Z");
  const r = evaluateLiveReadiness({
    ...base,
    novice: true,
    nowMs: now,
    brokers: [
      {
        status: "validated",
        environment: "sandbox",
        tradeTestPassedAt: new Date("2020-01-08T00:00:00Z"),
      },
      { status: "validated", environment: "live", tradeTestPassedAt: null },
    ],
  });
  assert.equal(r.items.find((i) => i.code === "NOVICE_SANDBOX_DAYS")?.ok, false);
  assert.equal(r.ready, false);
});

test("pickPreferredBrokerConnection prefers live over newer sandbox", () => {
  const pick = pickPreferredBrokerConnection([
    {
      status: "validated",
      environment: "sandbox",
      tradeTestPassedAt: new Date(),
      updatedAt: new Date("2025-01-02"),
      id: "sandbox",
    },
    {
      status: "validated",
      environment: "live",
      tradeTestPassedAt: null,
      updatedAt: new Date("2025-01-01"),
      id: "live",
    },
  ]);
  assert.equal(pick?.id, "live");
});

test("pickPreferredBrokerConnection falls back to newest validated sandbox", () => {
  const pick = pickPreferredBrokerConnection([
    {
      status: "validated",
      environment: "sandbox",
      tradeTestPassedAt: new Date(),
      updatedAt: new Date("2025-01-01"),
      id: "old",
    },
    {
      status: "pending",
      environment: "live",
      tradeTestPassedAt: null,
      updatedAt: new Date("2025-01-03"),
      id: "pending-live",
    },
    {
      status: "validated",
      environment: "sandbox",
      tradeTestPassedAt: new Date(),
      updatedAt: new Date("2025-01-02"),
      id: "new",
    },
  ]);
  assert.equal(pick?.id, "new");
});

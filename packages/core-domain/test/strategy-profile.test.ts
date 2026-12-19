import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createAgentBodySchema,
  publishAgentVersionBodySchema,
} from "../src/gamified-agents.js";
import { strategyProfileSchema } from "../src/strategy-profile.js";

const baseConfig = {
  version: 1 as const,
  name: "Windows QA",
  symbols: ["BTC/USDT"],
  timeframes: ["1h", "24h"] as ["1h", "24h"],
  maxNotionalUsd: 500,
  maxDailyOrders: 10,
  maxDrawdownPct: 10,
};

test("strategyProfileSchema defaults window1h=20 and window24h=10 when omitted", () => {
  const parsed = strategyProfileSchema.parse(baseConfig);
  assert.equal(parsed.window1h, 20);
  assert.equal(parsed.window24h, 10);
});

test("strategyProfileSchema accepts custom window1h/window24h within bounds", () => {
  const parsed = strategyProfileSchema.parse({
    ...baseConfig,
    window1h: 5,
    window24h: 100,
  });
  assert.equal(parsed.window1h, 5);
  assert.equal(parsed.window24h, 100);
});

test("strategyProfileSchema rejects window1h/window24h outside 5–100", () => {
  assert.throws(() => strategyProfileSchema.parse({ ...baseConfig, window1h: 4 }));
  assert.throws(() => strategyProfileSchema.parse({ ...baseConfig, window1h: 101 }));
  assert.throws(() => strategyProfileSchema.parse({ ...baseConfig, window24h: 4 }));
  assert.throws(() => strategyProfileSchema.parse({ ...baseConfig, window24h: 101 }));
  assert.throws(() => strategyProfileSchema.parse({ ...baseConfig, window1h: 20.5 }));
});

test("createAgentBodySchema and publishAgentVersionBodySchema preserve custom windows", () => {
  const created = createAgentBodySchema.parse({
    displayName: "Custom windows",
    origin: "custom",
    config: { ...baseConfig, window1h: 30, window24h: 15 },
  });
  assert.equal(created.config.window1h, 30);
  assert.equal(created.config.window24h, 15);

  const published = publishAgentVersionBodySchema.parse({
    config: { ...baseConfig, window1h: 40, window24h: 8 },
    changeSummary: "tighter windows",
  });
  assert.equal(published.config.window1h, 40);
  assert.equal(published.config.window24h, 8);
});

test("createAgentBodySchema still accepts legacy configs that omit windows", () => {
  const parsed = createAgentBodySchema.parse({
    displayName: "Legacy",
    origin: "preset",
    config: baseConfig,
  });
  assert.equal(parsed.config.window1h, 20);
  assert.equal(parsed.config.window24h, 10);
});

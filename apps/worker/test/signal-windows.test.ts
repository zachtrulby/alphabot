import assert from "node:assert/strict";
import { test } from "node:test";
import { strategyProfileSchema } from "@alphabot/core-domain";
import { computeSignal } from "@alphabot/quant";
import { signalWindowsFromProfile } from "../src/signal-tick.js";

const baseConfig = {
  version: 1 as const,
  name: "Windows",
  symbols: ["F"],
  timeframes: ["1h", "24h"] as ["1h", "24h"],
  maxNotionalUsd: 100,
  maxDailyOrders: 4,
  maxDrawdownPct: 10,
};

test("signalWindowsFromProfile falls back to 20/10 when omitted on a partial profile", () => {
  assert.deepEqual(signalWindowsFromProfile({}), {
    window1h: 20,
    window24h: 10,
  });
});

test("signalWindowsFromProfile passes custom windows from a parsed strategy profile", () => {
  const profile = strategyProfileSchema.parse({
    ...baseConfig,
    window1h: 35,
    window24h: 12,
  });
  assert.deepEqual(signalWindowsFromProfile(profile), { window1h: 35, window24h: 12 });
});

test("signal-tick window wiring feeds computeSignal the profile lookbacks", () => {
  const flat = Array.from({ length: 40 }, (_, i) => 50 + (i % 2 ? 0.1 : -0.1));
  const dip = [...flat.slice(0, -1), 48.5];
  const daily = Array.from({ length: 20 }, (_, i) => 50 + (i % 2 ? 0.5 : -0.5));

  const defaultProfile = strategyProfileSchema.parse(baseConfig);
  const customProfile = strategyProfileSchema.parse({
    ...baseConfig,
    window1h: 8,
    window24h: 6,
  });

  const defaultWindows = signalWindowsFromProfile(defaultProfile);
  const customWindows = signalWindowsFromProfile(customProfile);

  const withDefaults = computeSignal({
    closes1h: dip,
    closes24h: daily,
    holding: false,
    entryK: defaultProfile.stdDevEntryMultiplier,
    ...defaultWindows,
  });
  const withCustom = computeSignal({
    closes1h: dip,
    closes24h: daily,
    holding: false,
    entryK: customProfile.stdDevEntryMultiplier,
    ...customWindows,
  });

  assert.equal(defaultWindows.window1h, 20);
  assert.equal(defaultWindows.window24h, 10);
  assert.equal(customWindows.window1h, 8);
  assert.equal(customWindows.window24h, 6);
  // Different lookbacks must change the feature vector for the same bars.
  assert.notEqual(withDefaults.z1h, withCustom.z1h);
});

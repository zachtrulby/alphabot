import assert from "node:assert/strict";
import { test } from "node:test";
import {
  equityPresets,
  isCryptoTradingSymbol,
  strategyPresets,
  strategyProfileSchema,
} from "@alphabot/core-domain";
import { blendConfigs, seedCandidates } from "../src/lib/office-candidates-config.js";

test("seedCandidates uses equityPresets only — no crypto pairs", () => {
  const seeds = seedCandidates(["Selma Reyes", "Priya Zimmerman", "Omar Upton"]);
  assert.equal(seeds.length, 3);
  for (const c of seeds) {
    assert.ok(c.config.symbols.length > 0);
    assert.ok(c.config.symbols.every((s) => !isCryptoTradingSymbol(s)));
    assert.ok(c.config.maxNotionalUsd <= 100);
  }
  assert.deepEqual(seeds[0]!.config.symbols, equityPresets.conservative.symbols);
});

test("blendConfigs strips parent crypto symbols and falls back to equities", () => {
  const cryptoParent = strategyProfileSchema.parse({
    ...strategyPresets.conservative,
    name: "Crypto parent",
  });
  const blended = blendConfigs([cryptoParent], "Atlas Scout");
  assert.equal(blended.name, "Atlas Scout");
  assert.ok(blended.symbols.every((s) => !isCryptoTradingSymbol(s)));
  assert.deepEqual(blended.symbols, [...equityPresets.conservative.symbols]);
});

test("blendConfigs keeps US equity symbols from parents", () => {
  const a = strategyProfileSchema.parse({
    ...equityPresets.conservative,
    symbols: ["F", "BTC/USDT"],
  });
  const b = strategyProfileSchema.parse({
    ...equityPresets.balanced,
    symbols: ["SOFI", "PFE"],
  });
  const blended = blendConfigs([a, b], "Liquid Scout");
  assert.ok(blended.symbols.includes("F"));
  assert.ok(blended.symbols.includes("SOFI"));
  assert.ok(!blended.symbols.some((s) => isCryptoTradingSymbol(s)));
});

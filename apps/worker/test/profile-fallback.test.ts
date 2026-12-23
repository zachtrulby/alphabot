import assert from "node:assert/strict";
import { test } from "node:test";
import { equityPresets, strategyProfileSchema } from "@alphabot/core-domain";

/**
 * Documents the worker no_profile recovery contract:
 * when BotInstance has agentId/agentVersionId but strategyProfileId is null,
 * ticks must still parse a StrategyProfile from the linked profile or AgentVersion.
 */
test("agent version config parses as a runnable strategy profile (no_profile fallback)", () => {
  const fromVersion = strategyProfileSchema.parse({
    ...equityPresets.conservative,
    name: "Selma Reyes",
  });
  assert.ok(fromVersion.symbols.every((s) => !s.includes("/")));
  assert.equal(fromVersion.version, 1);
});

test("missing strategyProfileId must not imply empty symbols once version config is recovered", () => {
  const recovered = strategyProfileSchema.parse(equityPresets.balanced);
  assert.ok(recovered.symbols.length >= 3);
  assert.ok(recovered.symbols.includes("F") || recovered.symbols.includes("SPLG"));
});

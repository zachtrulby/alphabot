import assert from "node:assert/strict";
import { test } from "node:test";
import {
  generateQuantAvatarTraits,
  hashQuantAvatarSeed,
  quantAvatarTraitKey,
  renderQuantAvatarSvg,
  resolveQuantAvatarSeed,
} from "../src/lib/quant-avatar.js";

test("resolveQuantAvatarSeed prefers id, then slug, then name", () => {
  assert.equal(resolveQuantAvatarSeed({ id: "cuid_abc", slug: "nova", name: "Nova" }), "cuid_abc");
  assert.equal(resolveQuantAvatarSeed({ id: "  ", slug: "nova-momentum", name: "Nova" }), "nova-momentum");
  assert.equal(resolveQuantAvatarSeed({ name: " Pulse Scalp " }), "pulse scalp");
  assert.equal(resolveQuantAvatarSeed({}), "quant-unknown");
  assert.equal(resolveQuantAvatarSeed({ id: null, slug: undefined, name: "" }), "quant-unknown");
});

test("hashQuantAvatarSeed is stable and handles empty / unusual seeds", () => {
  assert.equal(hashQuantAvatarSeed("nova-momentum"), hashQuantAvatarSeed("nova-momentum"));
  assert.notEqual(hashQuantAvatarSeed("nova-momentum"), hashQuantAvatarSeed("harbor-mean-revert"));
  assert.equal(hashQuantAvatarSeed(""), hashQuantAvatarSeed("quant-unknown"));
  assert.ok(Number.isInteger(hashQuantAvatarSeed("🚀")));
  assert.ok(hashQuantAvatarSeed("a".repeat(500)) > 0);
});

test("generateQuantAvatarTraits is deterministic for the same seed", () => {
  const a = generateQuantAvatarTraits("agent-alpha");
  const b = generateQuantAvatarTraits({ id: "agent-alpha" });
  assert.deepEqual(a, b);
  assert.equal(quantAvatarTraitKey(a), quantAvatarTraitKey(b));

  const svgA = renderQuantAvatarSvg(a);
  const svgB = renderQuantAvatarSvg(b);
  assert.equal(svgA, svgB);
  assert.match(svgA, /^<svg /);
  assert.match(svgA, /viewBox="0 0 64 64"/);
});

test("distinct seeds produce distinct visual trait fingerprints", () => {
  // Floor-style slate: six quants that should be immediately distinguishable.
  const seeds = [
    "sofi-desk",
    "f-equity",
    "pfe-mean",
    "nu-momentum",
    "slv-scalp",
    "snap-pulse",
  ];
  const keys = seeds.map((s) => quantAvatarTraitKey(generateQuantAvatarTraits(s)));
  assert.equal(new Set(keys).size, seeds.length, `expected unique traits, got: ${keys.join(" ; ")}`);

  const showcase = [
    "nova-momentum",
    "harbor-mean-revert",
    "pulse-scalp",
    "atlas-equity",
    "retired-scalper",
    "quant-alpha",
  ];
  const showcaseKeys = showcase.map((s) => quantAvatarTraitKey(generateQuantAvatarTraits(s)));
  assert.equal(new Set(showcaseKeys).size, showcase.length);
});

test("renderQuantAvatarSvg embeds seed-stable gradient and accepts uid", () => {
  const traits = generateQuantAvatarTraits("pulse-scalp");
  const svg = renderQuantAvatarSvg(traits, { title: "Pulse Scalp", uid: "x1" });
  assert.match(svg, /<title>Pulse Scalp<\/title>/);
  assert.match(svg, new RegExp(`qa-bg-${traits.hash.toString(16)}-x1`));
  assert.doesNotMatch(svg, /undefined/);
  assert.doesNotMatch(svg, /NaN/);
});

test("fallback seed still yields a full trait set and valid SVG", () => {
  const traits = generateQuantAvatarTraits({ id: "   ", slug: null, name: null });
  assert.equal(traits.seed, "quant-unknown");
  assert.ok(traits.bg);
  assert.ok(traits.hairStyle);
  assert.ok(traits.accessory);
  const svg = renderQuantAvatarSvg(traits);
  assert.match(svg, /<\/svg>$/);
});

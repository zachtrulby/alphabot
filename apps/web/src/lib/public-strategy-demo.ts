import { strategyPresets, strategyProfileSchema } from "@alphabot/core-domain";

/** Public selection identifiers address fixed samples, never workspace/agent records. */
export const PUBLIC_BEHAVIORS = {
  patient: { label: "Patient", entry: 2, description: "Wait for a larger dip. Fewer opportunities may qualify." },
  balanced: { label: "Balanced", entry: 1.5, description: "Consider moderate dips while checking the daily trend." },
  responsive: { label: "Responsive", entry: 1.2, description: "Consider smaller dips. More sensitivity does not mean better results." },
} as const;
export const PUBLIC_SCENARIOS = {
  trending: { label: "Trending", description: "Generated prices drift upward." },
  ranging: { label: "Ranging", description: "Generated prices move around a level." },
  volatile: { label: "Volatile", description: "Generated prices make larger swings." },
} as const;
export type PublicBehavior = keyof typeof PUBLIC_BEHAVIORS;
export type PublicScenario = keyof typeof PUBLIC_SCENARIOS;
export const PUBLIC_SEED = 42;
export const DEFAULT_SAMPLE = "balanced.ranging";
export function publicSelection(id: string | null | undefined) {
  const [behavior, scenario, ...extra] = (id ?? "").split(".");
  if (extra.length || !Object.hasOwn(PUBLIC_BEHAVIORS, behavior ?? "") || !Object.hasOwn(PUBLIC_SCENARIOS, scenario ?? "")) return null;
  return { id: `${behavior}.${scenario}`, behavior: behavior as PublicBehavior, scenario: scenario as PublicScenario, seed: PUBLIC_SEED };
}
export function publicStrategyConfig(behavior: PublicBehavior) {
  return strategyProfileSchema.parse({
    ...strategyPresets.balanced,
    name: "My price-dip strategy",
    symbols: ["BTC/USDT"],
    stdDevEntryMultiplier: PUBLIC_BEHAVIORS[behavior].entry,
  });
}
export function publicContinueHref(id: string) {
  const sample = publicSelection(id);
  if (!sample) return "/ux-lab";
  return `/ux-lab/experiments?${new URLSearchParams({ new: "1", sample: sample.id, scenario: sample.scenario, seed: String(sample.seed), step: "build" })}`;
}

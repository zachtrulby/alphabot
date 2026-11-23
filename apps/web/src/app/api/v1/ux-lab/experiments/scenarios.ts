import { createHash } from "node:crypto";
import { synthesizeOhlcv, timeframeToMs, type OhlcvBar } from "@alphabot/quant";
import type { StrategyProfile, Timeframe } from "@alphabot/core-domain";

export const SCENARIOS = ["trending", "ranging", "volatile"] as const;
export type Scenario = (typeof SCENARIOS)[number];
export const ENGINE = "ux-001-synthetic";
export const GENERATOR_VERSION = 1;

/** Presentation scenarios only; prices are normalized synthetic units, never historical observations. */
export function scenarioDataset(profiles: StrategyProfile[], scenario: Scenario, seed: number) {
  const symbols = [...new Set(profiles.map(p => p.symbols[0]!))].sort();
  const timeframes = [...new Set<Timeframe>(["1h", "24h", ...profiles.flatMap(p => p.timeframes)])].sort();
  const bars: Record<string, Record<string, OhlcvBar[]>> = {};
  for (const symbol of symbols) {
    bars[symbol] = {};
    for (const tf of timeframes) {
      const source = synthesizeOhlcv(symbol, tf, 96, seed);
      const base = source[0]!.open;
      let previous = 100;
      bars[symbol]![tf] = source.map((b, i) => {
        const noise = b.close / base - 1;
        const close = Math.max(1, scenario === "trending"
          ? 100 * (1 + i * 0.0025 + noise * 0.4)
          : scenario === "ranging"
            ? 100 * (1 + Math.sin(i / 4) * 0.025 + noise * 0.15)
            : 100 * Math.exp(noise * 4 + Math.sin(i * 1.7) * 0.045));
        const open = previous;
        previous = close;
        return {
          ts: Date.UTC(2020, 0, 1) + i * timeframeToMs(tf),
          open, close, high: Math.max(open, close) * 1.002,
          low: Math.min(open, close) * 0.998, volume: b.volume,
        };
      });
    }
  }
  const dataHash = createHash("sha256").update(JSON.stringify(bars)).digest("hex");
  return { bars, dataHash, generatorVersion: GENERATOR_VERSION };
}

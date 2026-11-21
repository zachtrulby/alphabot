import { mulberry32 } from "./rng.js";

export type DayRiskEstimate = {
  /** 95% one-day loss as a fraction of a fully invested position (0.04 = 4%). */
  fraction: number;
  /** Mean one-day return across paths. */
  meanReturn: number;
  sampleSize: number;
  paths: number;
};

/**
 * Bootstrap Monte Carlo of one trading day: draw `barsPerDay` historical log-returns with
 * replacement per path and take the 5th percentile of the resulting day return.
 * Use 1h bars with barsPerDay ≈ 6.5 (rounded to 7) or 24h bars with barsPerDay = 1.
 */
export function estimateDayRisk95(input: {
  closes: number[];
  barsPerDay: number;
  paths?: number;
  seed?: number;
}): DayRiskEstimate {
  const returns: number[] = [];
  for (let i = 1; i < input.closes.length; i++) {
    const a = input.closes[i - 1]!;
    const b = input.closes[i]!;
    if (a > 0 && b > 0) returns.push(Math.log(b / a));
  }
  const paths = input.paths ?? 5000;
  if (returns.length < 10) return { fraction: 0, meanReturn: 0, sampleSize: returns.length, paths: 0 };

  const rng = mulberry32(input.seed ?? 7);
  const steps = Math.max(1, Math.round(input.barsPerDay));
  const dayReturns = new Float64Array(paths);
  let sum = 0;
  for (let p = 0; p < paths; p++) {
    let lr = 0;
    for (let s = 0; s < steps; s++) lr += returns[Math.floor(rng() * returns.length)]!;
    const r = Math.exp(lr) - 1;
    dayReturns[p] = r;
    sum += r;
  }
  dayReturns.sort();
  const p5 = dayReturns[Math.floor(0.05 * (paths - 1))]!;
  return { fraction: Math.max(0, -p5), meanReturn: sum / paths, sampleSize: returns.length, paths };
}

import type { StrategyProfile, Timeframe } from "@alphabot/core-domain";
import { multivariateNormalDraw, sampleCovariance } from "./gaussian.js";
import type { OhlcvBar } from "./ohlcv.js";
import { synthesizeOhlcv } from "./ohlcv.js";

export type BacktestMetrics = {
  sharpe: number;
  maxDrawdownPct: number;
  meanReturnPct: number;
  winRate: number;
  paths: number;
};

import { mulberry32 } from "./rng.js";

/** Log-returns matrix: each row = [r_tf1, r_tf2, ...] across timeframes for one symbol. */
export function buildReturnMatrix(
  byTf: Record<string, OhlcvBar[]>,
  timeframes: Timeframe[],
): number[][] {
  const series = timeframes.map((tf) => byTf[tf] ?? []);
  const minLen = Math.min(...series.map((s) => s.length), 2);
  if (minLen < 2) return [];
  const rows: number[][] = [];
  for (let i = 1; i < minLen; i++) {
    const row: number[] = [];
    for (const tf of timeframes) {
      const bars = byTf[tf] ?? [];
      const a = bars[i - 1]?.close;
      const b = bars[i]?.close;
      if (a == null || b == null || a <= 0) return [];
      row.push(Math.log(b / a));
    }
    rows.push(row);
  }
  return rows;
}

export function runMonteCarloBacktest(input: {
  profile: StrategyProfile;
  barsBySymbolTf: Record<string, Record<string, OhlcvBar[]>>;
  seed?: number;
}): { metrics: BacktestMetrics; equityCurve: number[] } {
  const seed = input.seed ?? input.profile.rngSeed ?? 42;
  const rng = mulberry32(seed);
  const paths = input.profile.monteCarloPaths;
  const equity: number[] = [];
  let wealth = 1;

  const symbol = input.profile.symbols[0] ?? "BTC/USDT";
  let byTf = input.barsBySymbolTf[symbol] ?? {};
  const needLen = 64;
  for (const tf of input.profile.timeframes) {
    const bars = byTf[tf] ?? [];
    if (bars.length < needLen) {
      const synth = synthesizeOhlcv(symbol, tf, needLen, seed);
      byTf = { ...byTf, [tf]: synth };
    }
  }

  const matrix = buildReturnMatrix(byTf, input.profile.timeframes);
  const d = input.profile.timeframes.length;
  const mean = new Array(d).fill(0);
  const cov =
    matrix.length >= 2 ? sampleCovariance(matrix) : identityCov(d, 1e-4);

  const horizonSteps = 20;
  const fee = input.profile.feeBps / 10_000;
  const slip = input.profile.slippageBps / 10_000;
  const costs = fee + slip;

  const terminalReturns: number[] = [];
  for (let p = 0; p < paths; p++) {
    let w = 1;
    for (let t = 0; t < horizonSteps; t++) {
      const draw = multivariateNormalDraw(mean, cov, rng);
      const signal = draw.reduce((a, b) => a + b, 0) / Math.sqrt(d);
      const z =
        signal /
        (input.profile.stdDevEntryMultiplier * stdSample(matrix.length ? matrix : [[0]]) + 1e-8);
      const pos = Math.tanh(z) * 0.5;
      const mkt = draw.reduce((a, b) => a + b, 0);
      const pnl = pos * mkt - Math.abs(pos) * costs;
      w *= 1 + pnl;
    }
    terminalReturns.push(w - 1);
    wealth = (wealth * (paths - 1) + w) / paths;
    equity.push(wealth);
  }

  const metrics = summarizeReturns(terminalReturns, paths);
  return { metrics, equityCurve: equity.slice(0, 500) };
}

function stdSample(matrix: number[][]): number {
  const flat = matrix.flat();
  if (flat.length === 0) return 1e-4;
  const m = flat.reduce((a, b) => a + b, 0) / flat.length;
  const v = flat.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(flat.length - 1, 1);
  return Math.sqrt(v);
}

function identityCov(d: number, diag: number): number[][] {
  return Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (_, j) => (i === j ? diag : 0)),
  );
}

function summarizeReturns(rets: number[], paths: number): BacktestMetrics {
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const vol =
    Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(rets.length - 1, 1)) ||
    1e-8;
  const sharpe = (mean / vol) * Math.sqrt(252 / 20);
  let peak = 1;
  let maxDd = 0;
  let w = 1;
  for (const r of rets) {
    w *= 1 + r;
    peak = Math.max(peak, w);
    maxDd = Math.max(maxDd, (peak - w) / peak);
  }
  const winRate = rets.filter((r) => r > 0).length / rets.length;
  return {
    sharpe,
    maxDrawdownPct: maxDd * 100,
    meanReturnPct: mean * 100,
    winRate,
    paths,
  };
}

import type { Timeframe } from "@alphabot/core-domain";

export type OhlcvBar = {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

/** Simple pseudo-random walk OHLCV for demos when DB is sparse. */
export function synthesizeOhlcv(
  symbol: string,
  timeframe: Timeframe,
  barCount: number,
  seed: number,
): OhlcvBar[] {
  const ms = timeframeToMs(timeframe);
  const now = Date.now();
  const start = now - barCount * ms;
  let price = 50_000 * (1 + (hashSeed(symbol + seed) % 1000) / 10_000);
  const bars: OhlcvBar[] = [];
  let rnd = mulberry32(seed ^ hashSeed(symbol));
  for (let i = 0; i < barCount; i++) {
    const ret = (rnd() - 0.5) * 0.02;
    const o = price;
    const c = o * (1 + ret);
    const h = Math.max(o, c) * (1 + rnd() * 0.005);
    const l = Math.min(o, c) * (1 - rnd() * 0.005);
    const v = rnd() * 100 + 10;
    bars.push({ ts: start + i * ms, open: o, high: h, low: l, close: c, volume: v });
    price = c;
  }
  return bars;
}

export function timeframeToMs(tf: Timeframe): number {
  switch (tf) {
    case "5m":
      return 5 * 60 * 1000;
    case "15m":
      return 15 * 60 * 1000;
    case "30m":
      return 30 * 60 * 1000;
    case "1h":
      return 60 * 60 * 1000;
    case "24h":
      return 24 * 60 * 60 * 1000;
  }
}

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(a: number) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

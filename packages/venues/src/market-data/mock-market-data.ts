import type { Bar, MarketDataPort, Quote } from "../broker-port.js";

const TF_MS: Record<string, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "24h": 86_400_000,
};

export function timeframeMs(tf: string): number {
  const ms = TF_MS[tf];
  if (!ms) throw new Error(`Unsupported timeframe ${tf}`);
  return ms;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Deterministic per-symbol random walk; useful for paper mode and tests. */
export class MockMarketData implements MarketDataPort {
  readonly id: string;

  constructor(
    private readonly opts: { source?: string; lagMs?: number; halfSpreadBps?: number; basePrice?: (s: string) => number } = {},
  ) {
    this.id = opts.source ?? "mock";
  }

  priceAt(symbol: string, ts: number): number {
    const base = this.opts.basePrice?.(symbol) ?? 10 + (hash(symbol) % 60);
    const t = ts / 3_600_000;
    const phase = (hash(symbol) % 1000) / 100;
    // Higher-frequency noise + periodic dips so paper/mock mean-reversion actually fires (POC).
    const noise = 0.018 * Math.sin(t * 5.3 + phase * 1.7);
    const hourBucket = Math.floor(t);
    const dipRoll = hash(`${symbol}:dip:${hourBucket}`) % 100;
    const dip = dipRoll < 28 ? -0.045 - (dipRoll % 10) / 1000 : dipRoll > 88 ? 0.025 : 0;
    return base * (1 + 0.02 * Math.sin(t / 3 + phase) + 0.005 * Math.sin(t * 2.7 + phase * 2) + noise + dip);
  }

  async getQuote(symbol: string): Promise<Quote> {
    const now = Date.now();
    const lag = this.opts.lagMs ?? 50;
    const mid = this.priceAt(symbol, now - lag);
    const half = mid * ((this.opts.halfSpreadBps ?? 5) / 10_000);
    return {
      symbol,
      bid: round2(mid - half),
      ask: round2(mid + half),
      last: round2(mid),
      exchangeTs: now - lag,
      receivedTs: now,
      source: this.id,
    };
  }

  async subscribeQuotes(symbols: string[], onQuote: (q: Quote) => void): Promise<() => void> {
    const timer = setInterval(() => {
      for (const s of symbols) void this.getQuote(s).then(onQuote);
    }, 1000);
    return () => clearInterval(timer);
  }

  async getBars(symbol: string, timeframe: string, limit: number): Promise<Bar[]> {
    const step = timeframeMs(timeframe);
    const end = Math.floor(Date.now() / step) * step;
    const bars: Bar[] = [];
    for (let i = limit - 1; i >= 0; i--) {
      const ts = end - i * step;
      const open = this.priceAt(symbol, ts);
      const close = this.priceAt(symbol, ts + step);
      const mid = this.priceAt(symbol, ts + step / 2);
      bars.push({
        ts,
        open,
        high: Math.max(open, close, mid),
        low: Math.min(open, close, mid),
        close,
        volume: 1000 + (hash(`${symbol}${ts}`) % 5000),
      });
    }
    return bars;
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

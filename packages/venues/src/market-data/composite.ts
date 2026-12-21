import { quoteAgeMs, quoteSpreadBps, type Bar, type MarketDataPort, type Quote } from "../broker-port.js";
import { selectMarketDataSources } from "./select-sources.js";

export type QuoteSample = { source: string; symbol: string; lagMs: number; spreadBps: number; ok: boolean; error?: string };

export type CompositeQuote = {
  quote: Quote;
  /** Every source's result for this request, for the mind map and the feed evaluation report. */
  samples: QuoteSample[];
};

/**
 * Queries every source in parallel and returns the freshest quote that has a real bid/ask
 * (trade-only sources are used only if nothing else answered). Samples feed MarketDataSample rows.
 */
export class CompositeMarketData implements MarketDataPort {
  readonly id: string;
  readonly hasBidAsk: boolean;

  constructor(
    sources: MarketDataPort[],
    private readonly opts: { timeoutMs?: number; onSamples?: (s: QuoteSample[]) => void } = {},
  ) {
    // Defense in depth: never let Mock contaminate a composite that also has a real feed.
    this.sources = selectMarketDataSources(sources);
    if (this.sources.length === 0) throw new Error("CompositeMarketData needs at least one source");
    this.id = `composite(${this.sources.map((s) => s.id).join(",")})`;
    this.hasBidAsk = this.sources.some((s) => s.hasBidAsk !== false);
  }

  private readonly sources: MarketDataPort[];

  async getQuoteDetailed(symbol: string): Promise<CompositeQuote> {
    const timeoutMs = this.opts.timeoutMs ?? 2500;
    const results = await Promise.all(
      this.sources.map(async (src) => {
        try {
          const q = await withTimeout(src.getQuote(symbol), timeoutMs);
          return { src, q };
        } catch (e) {
          return { src, error: (e as Error).message };
        }
      }),
    );
    const now = Date.now();
    const samples: QuoteSample[] = results.map((r) =>
      r.q
        ? { source: r.src.id, symbol, lagMs: quoteAgeMs(r.q, now), spreadBps: quoteSpreadBps(r.q), ok: true }
        : { source: r.src.id, symbol, lagMs: -1, spreadBps: -1, ok: false, error: r.error },
    );
    this.opts.onSamples?.(samples);
    const ok = results.filter((r): r is { src: MarketDataPort; q: Quote } => !!r.q);
    const withBook = ok.filter((r) => r.src.hasBidAsk !== false);
    const pool = withBook.length > 0 ? withBook : ok;
    if (pool.length === 0) {
      throw new Error(`No market data for ${symbol}: ${samples.map((s) => `${s.source}: ${s.error}`).join("; ")}`);
    }
    pool.sort((a, b) => quoteAgeMs(a.q, now) - quoteAgeMs(b.q, now));
    return { quote: pool[0]!.q, samples };
  }

  async getQuote(symbol: string): Promise<Quote> {
    return (await this.getQuoteDetailed(symbol)).quote;
  }

  async subscribeQuotes(symbols: string[], onQuote: (q: Quote) => void): Promise<() => void> {
    const stops = await Promise.all(this.sources.map((s) => s.subscribeQuotes(symbols, onQuote).catch(() => () => {})));
    return () => stops.forEach((stop) => stop());
  }

  async getBars(symbol: string, timeframe: string, limit: number): Promise<Bar[]> {
    let lastErr: unknown;
    for (const s of this.sources) {
      try {
        const bars = await s.getBars(symbol, timeframe, limit);
        if (bars.length > 0) return bars;
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(`No bars for ${symbol} ${timeframe}`);
  }
}

export type QuoteGuardResult = { ok: true } | { ok: false; code: "STALE_QUOTE" | "WIDE_SPREAD" | "NO_BOOK"; detail: string };

/** WEBULL_PLAN section 9.1 staleness and spread guards. */
export function checkQuote(
  q: Quote,
  opts: { maxQuoteAgeMs: number; maxSpreadBps: number; hasBidAsk?: boolean },
  now = Date.now(),
): QuoteGuardResult {
  if (opts.hasBidAsk === false || q.bid <= 0 || q.ask <= 0 || q.ask < q.bid) {
    return { ok: false, code: "NO_BOOK", detail: `${q.source} has no usable bid/ask` };
  }
  const age = quoteAgeMs(q, now);
  if (age > opts.maxQuoteAgeMs) return { ok: false, code: "STALE_QUOTE", detail: `${age} ms old (max ${opts.maxQuoteAgeMs})` };
  const spread = quoteSpreadBps(q);
  if (spread > opts.maxSpreadBps) return { ok: false, code: "WIDE_SPREAD", detail: `${spread.toFixed(1)} bps (max ${opts.maxSpreadBps})` };
  return { ok: true };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout after ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

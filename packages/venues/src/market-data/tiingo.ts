import type { Bar, MarketDataPort, Quote } from "../broker-port.js";
import { getJson, MarketDataError, openSocket, toMs } from "./http.js";

type TiingoIex = {
  ticker: string;
  bidPrice?: number | null;
  askPrice?: number | null;
  bidSize?: number | null;
  askSize?: number | null;
  last?: number | null;
  tngoLast?: number | null;
  quoteTimestamp?: string | null;
  timestamp?: string | null;
};

/**
 * Tiingo free: real-time IEX over WebSocket; REST is capped at 50 requests/hour, so getQuote serves
 * the streamed cache and only falls back to REST when nothing has streamed yet.
 */
export class TiingoMarketData implements MarketDataPort {
  readonly id = "tiingo-iex";
  readonly hasBidAsk = true;
  private readonly cache = new Map<string, Quote>();

  constructor(
    private readonly token: string,
    private readonly baseUrl = "https://api.tiingo.com",
    private readonly streamUrl = "wss://api.tiingo.com/iex",
  ) {}

  async getQuote(symbol: string): Promise<Quote> {
    const cached = this.cache.get(symbol.toUpperCase());
    if (cached) return { ...cached };
    const rows = await getJson<TiingoIex[]>(this.id, `${this.baseUrl}/iex/${encodeURIComponent(symbol)}?token=${this.token}`);
    const r = rows[0];
    if (!r || !(Number(r.bidPrice) > 0) || !(Number(r.askPrice) > 0)) throw new MarketDataError(this.id, `no IEX quote for ${symbol}`);
    return {
      symbol,
      bid: Number(r.bidPrice),
      ask: Number(r.askPrice),
      last: Number(r.last ?? r.tngoLast ?? (Number(r.bidPrice) + Number(r.askPrice)) / 2),
      bidSize: r.bidSize ?? undefined,
      askSize: r.askSize ?? undefined,
      exchangeTs: toMs(r.quoteTimestamp ?? r.timestamp) ?? Date.now(),
      receivedTs: Date.now(),
      source: this.id,
    };
  }

  async subscribeQuotes(symbols: string[], onQuote: (q: Quote) => void): Promise<() => void> {
    const wanted = new Set(symbols.map((s) => s.toUpperCase()));
    return openSocket({
      url: this.streamUrl,
      onOpen: (send) =>
        send({ eventName: "subscribe", authorization: this.token, eventData: { thresholdLevel: 5, tickers: [...wanted].map((s) => s.toLowerCase()) } }),
      onMessage: (msg) => {
        const m = msg as { messageType?: string; data?: unknown[] };
        if (m.messageType !== "A" || !Array.isArray(m.data) || m.data[0] !== "Q") return;
        // ["Q", date, nanos, ticker, bidSize, bidPrice, midPrice, askPrice, askSize, lastPrice, lastSize, ...]
        const d = m.data;
        const symbol = String(d[3]).toUpperCase();
        const bid = Number(d[5]);
        const ask = Number(d[7]);
        if (!wanted.has(symbol) || !(bid > 0 && ask > 0)) return;
        const q: Quote = {
          symbol,
          bid,
          ask,
          last: Number(d[9]) > 0 ? Number(d[9]) : (bid + ask) / 2,
          bidSize: Number(d[4]),
          askSize: Number(d[8]),
          exchangeTs: toMs(String(d[1])) ?? Date.now(),
          receivedTs: Date.now(),
          source: this.id,
        };
        this.cache.set(symbol, q);
        onQuote(q);
      },
    });
  }

  async getBars(symbol: string, timeframe: string, limit: number): Promise<Bar[]> {
    const days = timeframe === "24h" ? Math.ceil(limit * 1.6) + 7 : Math.ceil(limit / 6) + 7;
    const startDate = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const url =
      timeframe === "24h"
        ? `${this.baseUrl}/tiingo/daily/${encodeURIComponent(symbol)}/prices?startDate=${startDate}&token=${this.token}`
        : `${this.baseUrl}/iex/${encodeURIComponent(symbol)}/prices?startDate=${startDate}&resampleFreq=${tiingoFreq(timeframe)}&columns=open,high,low,close,volume&token=${this.token}`;
    const rows = await getJson<{ date: string; open: number; high: number; low: number; close: number; volume?: number }[]>(this.id, url);
    return rows.slice(-limit).map((r) => ({ ts: toMs(r.date) ?? 0, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume ?? 0 }));
  }
}

function tiingoFreq(tf: string): string {
  const m: Record<string, string> = { "1m": "1min", "5m": "5min", "15m": "15min", "30m": "30min", "1h": "1hour" };
  const f = m[tf];
  if (!f) throw new MarketDataError("tiingo-iex", `unsupported timeframe ${tf}`);
  return f;
}

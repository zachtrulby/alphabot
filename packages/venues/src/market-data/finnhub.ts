import type { Bar, MarketDataPort, Quote } from "../broker-port.js";
import { getJson, MarketDataError, openSocket } from "./http.js";

/**
 * Finnhub free: real-time last trade (REST + WebSocket), no bid/ask and no free candles.
 * Useful as a freshness and last-price cross-check; never used to set limit prices.
 * Free tier is for personal, non-commercial use.
 */
export class FinnhubMarketData implements MarketDataPort {
  readonly id = "finnhub";
  readonly hasBidAsk = false;
  private readonly cache = new Map<string, Quote>();

  constructor(
    private readonly token: string,
    private readonly baseUrl = "https://finnhub.io/api/v1",
    private readonly streamUrl = "wss://ws.finnhub.io",
  ) {}

  async getQuote(symbol: string): Promise<Quote> {
    const cached = this.cache.get(symbol.toUpperCase());
    if (cached && Date.now() - cached.receivedTs < 5000) return { ...cached };
    const r = await getJson<{ c?: number; t?: number }>(this.id, `${this.baseUrl}/quote?symbol=${encodeURIComponent(symbol)}&token=${this.token}`);
    if (!(Number(r.c) > 0)) throw new MarketDataError(this.id, `no quote for ${symbol}`);
    const px = Number(r.c);
    return { symbol, bid: px, ask: px, last: px, exchangeTs: (r.t ?? Date.now() / 1000) * 1000, receivedTs: Date.now(), source: this.id };
  }

  async subscribeQuotes(symbols: string[], onQuote: (q: Quote) => void): Promise<() => void> {
    const list = symbols.slice(0, 50).map((s) => s.toUpperCase());
    return openSocket({
      url: `${this.streamUrl}?token=${this.token}`,
      onOpen: (send) => list.forEach((s) => send({ type: "subscribe", symbol: s })),
      onMessage: (msg) => {
        const m = msg as { type?: string; data?: { s: string; p: number; t: number }[] };
        if (m.type !== "trade" || !Array.isArray(m.data)) return;
        for (const t of m.data) {
          const q: Quote = { symbol: t.s, bid: t.p, ask: t.p, last: t.p, exchangeTs: t.t, receivedTs: Date.now(), source: this.id };
          this.cache.set(t.s, q);
          onQuote(q);
        }
      },
    });
  }

  async getBars(): Promise<Bar[]> {
    throw new MarketDataError(this.id, "candles are not available on Finnhub's free tier");
  }
}

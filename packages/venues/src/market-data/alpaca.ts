import type { Bar, MarketDataPort, Quote } from "../broker-port.js";
import { getJson, MarketDataError, openSocket, toMs } from "./http.js";
import { timeframeMs } from "./mock-market-data.js";

const TF: Record<string, string> = { "1m": "1Min", "5m": "5Min", "15m": "15Min", "30m": "30Min", "1h": "1Hour", "24h": "1Day" };

type AlpacaSnapshot = {
  latestTrade?: { t: string; p: number };
  latestQuote?: { t: string; ap: number; as: number; bp: number; bs: number };
};

/** Alpaca Basic (free): real-time IEX quotes, REST + WebSocket (30 symbols). */
export class AlpacaMarketData implements MarketDataPort {
  readonly id = "alpaca-iex";
  readonly hasBidAsk = true;
  private readonly headers: Record<string, string>;

  constructor(
    creds: { keyId: string; secretKey: string },
    private readonly baseUrl = "https://data.alpaca.markets",
    private readonly streamUrl = "wss://stream.data.alpaca.markets/v2/iex",
  ) {
    this.headers = { "APCA-API-KEY-ID": creds.keyId, "APCA-API-SECRET-KEY": creds.secretKey };
  }

  async getQuote(symbol: string): Promise<Quote> {
    const s = await getJson<AlpacaSnapshot>(
      this.id,
      `${this.baseUrl}/v2/stocks/${encodeURIComponent(symbol)}/snapshot?feed=iex`,
      { headers: this.headers },
    );
    const q = s.latestQuote;
    if (!q || !(q.bp > 0) || !(q.ap > 0)) throw new MarketDataError(this.id, `no IEX quote for ${symbol}`);
    return {
      symbol,
      bid: q.bp,
      ask: q.ap,
      last: s.latestTrade?.p ?? (q.bp + q.ap) / 2,
      bidSize: q.bs,
      askSize: q.as,
      exchangeTs: toMs(q.t) ?? Date.now(),
      receivedTs: Date.now(),
      source: this.id,
    };
  }

  async subscribeQuotes(symbols: string[], onQuote: (q: Quote) => void): Promise<() => void> {
    const last = new Map<string, number>();
    return openSocket({
      url: this.streamUrl,
      onOpen: (send) => {
        send({ action: "auth", key: this.headers["APCA-API-KEY-ID"], secret: this.headers["APCA-API-SECRET-KEY"] });
        send({ action: "subscribe", quotes: symbols.slice(0, 30), trades: symbols.slice(0, 30) });
      },
      onMessage: (data) => {
        for (const m of Array.isArray(data) ? (data as Record<string, unknown>[]) : []) {
          if (m.T === "t") last.set(String(m.S), Number(m.p));
          if (m.T !== "q") continue;
          const symbol = String(m.S);
          const bid = Number(m.bp);
          const ask = Number(m.ap);
          if (!(bid > 0 && ask > 0)) continue;
          onQuote({
            symbol,
            bid,
            ask,
            last: last.get(symbol) ?? (bid + ask) / 2,
            bidSize: Number(m.bs),
            askSize: Number(m.as),
            exchangeTs: toMs(m.t as string) ?? Date.now(),
            receivedTs: Date.now(),
            source: this.id,
          });
        }
      },
    });
  }

  async getBars(symbol: string, timeframe: string, limit: number): Promise<Bar[]> {
    const tf = TF[timeframe];
    if (!tf) throw new MarketDataError(this.id, `unsupported timeframe ${timeframe}`);
    // Weekends/holidays: look back ~3x the span plus a few days, newest first, then reverse.
    const start = new Date(Date.now() - limit * timeframeMs(timeframe) * 3 - 5 * 86_400_000).toISOString();
    const q = new URLSearchParams({ timeframe: tf, limit: String(Math.min(limit, 10_000)), feed: "iex", sort: "desc", start, adjustment: "split" });
    const r = await getJson<{ bars?: { t: string; o: number; h: number; l: number; c: number; v: number }[] }>(
      this.id,
      `${this.baseUrl}/v2/stocks/${encodeURIComponent(symbol)}/bars?${q}`,
      { headers: this.headers },
    );
    return (r.bars ?? [])
      .map((b) => ({ ts: toMs(b.t) ?? 0, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v }))
      .reverse();
  }
}

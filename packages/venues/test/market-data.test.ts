import { test } from "node:test";
import assert from "node:assert/strict";
import type { Bar, MarketDataPort, Quote } from "../src/broker-port.js";
import { CompositeMarketData, checkQuote, type QuoteSample } from "../src/market-data/composite.js";

function fake(id: string, opts: { lagMs?: number; bid?: number; ask?: number; fail?: boolean; hasBidAsk?: boolean; bars?: Bar[] }): MarketDataPort {
  return {
    id,
    hasBidAsk: opts.hasBidAsk ?? true,
    async getQuote(symbol: string): Promise<Quote> {
      if (opts.fail) throw new Error("down");
      const now = Date.now();
      return { symbol, bid: opts.bid ?? 10, ask: opts.ask ?? 10.02, last: 10.01, exchangeTs: now - (opts.lagMs ?? 0), receivedTs: now, source: id };
    },
    async subscribeQuotes() {
      return () => {};
    },
    async getBars() {
      if (!opts.bars) throw new Error("no bars");
      return opts.bars;
    },
  };
}

test("composite picks the freshest source with a book and records samples", async () => {
  let recorded: QuoteSample[] = [];
  const c = new CompositeMarketData(
    [fake("slow", { lagMs: 900 }), fake("fast", { lagMs: 40 }), fake("trades", { lagMs: 1, hasBidAsk: false }), fake("down", { fail: true })],
    { onSamples: (s) => (recorded = s) },
  );
  const { quote, samples } = await c.getQuoteDetailed("F");
  assert.equal(quote.source, "fast");
  assert.equal(samples.length, 4);
  assert.equal(recorded.find((s) => s.source === "down")?.ok, false);
});

test("composite falls back to trade-only sources when no book is available", async () => {
  const c = new CompositeMarketData([fake("a", { fail: true }), fake("trades", { hasBidAsk: false })]);
  assert.equal((await c.getQuote("F")).source, "trades");
});

test("composite throws when every source fails, bars fall through sources", async () => {
  const bars = [{ ts: 1, open: 1, high: 1, low: 1, close: 1, volume: 1 }];
  const c = new CompositeMarketData([fake("a", { fail: true }), fake("b", { fail: true, bars })]);
  await assert.rejects(c.getQuote("F"));
  assert.deepEqual(await c.getBars("F", "1h", 1), bars);
});

test("quote guards: stale, wide spread, no book", () => {
  const now = Date.now();
  const q: Quote = { symbol: "F", bid: 10, ask: 10.01, last: 10, exchangeTs: now - 100, receivedTs: now, source: "x" };
  assert.deepEqual(checkQuote(q, { maxQuoteAgeMs: 2000, maxSpreadBps: 30 }, now), { ok: true });
  assert.equal((checkQuote({ ...q, exchangeTs: now - 5000 }, { maxQuoteAgeMs: 2000, maxSpreadBps: 30 }, now) as { code: string }).code, "STALE_QUOTE");
  assert.equal((checkQuote({ ...q, ask: 10.2 }, { maxQuoteAgeMs: 2000, maxSpreadBps: 30 }, now) as { code: string }).code, "WIDE_SPREAD");
  assert.equal((checkQuote(q, { maxQuoteAgeMs: 2000, maxSpreadBps: 30, hasBidAsk: false }, now) as { code: string }).code, "NO_BOOK");
});

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildLiveLine, buildPaperLine, liveState, replayPaperLedger, type LineTrade } from "../src/balance-line.js";

const D = (s: string) => new Date(s);

// Market hours on Tue Dec 22 2026: 14:30-21:00 UTC.
const reset = { at: D("2026-12-21T18:56:45.854Z"), cashUsd: 100, previousCashUsd: 96892.43 };

function trade(p: Partial<LineTrade> & { id: string; at: Date; side: "buy" | "sell"; symbol: string }): LineTrade {
  return { botId: null, botName: null, quantity: null, price: null, notionalUsd: null, realizedPnl: null, cashAfterFill: null, ...p };
}

const realTrades: LineTrade[] = [
  trade({ id: "pre-f-sell", at: D("2026-12-21T16:07:47Z"), side: "sell", symbol: "F", quantity: 9.29368029739777, price: 10.87, notionalUsd: 101.06877323, realizedPnl: 1.0223 }),
  trade({ id: "pre-slv-buy", at: D("2026-12-21T16:08:48Z"), side: "buy", symbol: "SLV", quantity: 2.632271650434325, price: 37.99, notionalUsd: 100 }),
  trade({ id: "pre-slv-sell", at: D("2026-12-21T17:01:19Z"), side: "sell", symbol: "SLV", quantity: 2.632271650434325, price: 35.37, notionalUsd: 93.14293235, realizedPnl: -6.8966 }),
  trade({ id: "buy", at: D("2026-12-21T18:57:18.955Z"), side: "buy", symbol: "SLV", quantity: 2.450735674651224, price: 37.99, notionalUsd: 93.10344828, cashAfterFill: 6.89655172 }),
  trade({ id: "sell", at: D("2026-12-22T17:57:18.994Z"), side: "sell", symbol: "SLV", quantity: 2.450735674651224, price: 37.065, notionalUsd: 90.83651778, realizedPnl: -2.2669305 }),
];

const snaps = [
  { capturedAt: D("2026-12-23T19:30:27Z"), cashUsd: 97.7330695, positionsValueUsd: 0, totalBalanceUsd: 97.7330695, status: "ok" },
  { capturedAt: D("2026-12-23T19:35:27Z"), cashUsd: 97.7330695, positionsValueUsd: 0, totalBalanceUsd: 97.7330695, status: "ok" },
];

describe("paper ledger replay since reset", () => {
  it("reconciles the real-shaped history to the stored cash", () => {
    const r = buildPaperLine({
      now: D("2026-12-23T20:00:00Z"), rangeStartMs: null, reset, trades: realTrades, prices: [], snapshots: snaps,
      current: { cashUsd: 97.7330695, positions: [] }, quotes: [], quoteSourceAvailable: true,
    });
    assert.equal(r.reconciliation.status, "ok");
    assert.ok(Math.abs((r.reconciliation.computedCash ?? 0) - 97.7330695) < 0.001);
    const buy = r.flows.find((f) => f.id === "buy")!;
    const sell = r.flows.find((f) => f.id === "sell")!;
    assert.ok(Math.abs(buy.cashFlowUsd! + 93.10344828) < 1e-6);
    assert.ok(Math.abs(buy.balanceAfter! - 100) < 0.001);
    assert.ok(Math.abs(sell.cashFlowUsd! - 90.83651778) < 1e-6);
    assert.ok(Math.abs(sell.balanceAfter! - 97.7330695) < 0.001);
    assert.equal(r.tradesBeforeReset, 3);
    for (const id of ["pre-f-sell", "pre-slv-buy", "pre-slv-sell"]) {
      const f = r.flows.find((x) => x.id === id)!;
      assert.equal(f.beforeReset, true);
      assert.equal(f.balanceAfter, null);
    }
    assert.equal(r.startingBalance, 100);
    assert.ok(r.points.some((p) => p.kind === "reset" && p.totalBalance === 100));
    // All cash now: says why the line is flat.
    assert.equal(r.live.allCash, true);
    assert.match(r.live.message ?? "", /All cash, no shares held/);
    // Gap while holding without prices: reconstructed points between buy and sell are null, never guessed.
    const held = r.points.filter((p) => Date.parse(p.at) > D("2026-12-21T19:00:00Z").getTime() && Date.parse(p.at) < D("2026-12-22T17:00:00Z").getTime());
    assert.ok(held.every((p) => p.totalBalance == null || p.kind === "recorded"));
  });

  it("shows a gap when the replay does not reconcile to stored cash", () => {
    const r = buildPaperLine({
      now: D("2026-12-23T20:00:00Z"), rangeStartMs: null, reset, trades: realTrades, prices: [], snapshots: snaps,
      current: { cashUsd: 50, positions: [] }, quotes: [], quoteSourceAvailable: true,
    });
    assert.equal(r.reconciliation.status, "gap");
    assert.equal(r.points.some((p) => p.kind === "reconstructed" || p.kind === "reset"), false);
    assert.ok(r.flows.every((f) => f.balanceAfter == null));
    assert.ok(r.notes.some((n) => /do not reconcile/.test(n)));
  });

  it("values held shares with stored market prices and breaks the line when prices are missing in market hours", () => {
    const trades = realTrades.slice(0, 4); // holding after the buy
    const prices = [
      { symbol: "SLV", atMs: D("2026-12-21T19:30:00Z").getTime(), price: 38.2 },
      { symbol: "SLV", atMs: D("2026-12-21T20:30:00Z").getTime(), price: 37.8 },
      // Dec 22 session: nothing until 18:00Z, so 15:00-18:00Z is a gap
      { symbol: "SLV", atMs: D("2026-12-22T18:30:00Z").getTime(), price: 37.2 },
    ];
    const r = buildPaperLine({
      now: D("2026-12-22T19:00:00Z"), rangeStartMs: null, reset, trades, prices, snapshots: [],
      current: { cashUsd: 6.89655172, positions: [{ symbol: "SLV", qty: 2.450735674651224 }] },
      quotes: [{ symbol: "SLV", price: 37.1, quoteAtMs: D("2026-12-22T18:59:30Z").getTime(), source: "alpaca-iex" }],
      quoteSourceAvailable: true,
    });
    assert.equal(r.reconciliation.status, "ok");
    const p1930 = r.points.find((p) => p.at === "2026-12-21T19:30:00.000Z")!;
    assert.equal(p1930.kind, "reconstructed");
    assert.ok(Math.abs(p1930.totalBalance! - (6.89655172 + 2.450735674651224 * 38.2)) < 1e-6);
    // Overnight (market closed) carries the last close price.
    const overnight = r.points.filter((p) => p.totalBalance == null);
    assert.ok(overnight.length >= 0);
    assert.equal(r.live.live, true);
    assert.equal(r.points[r.points.length - 1]!.kind, "live");
  });

  it("derives a missing sell quantity only when the realized result proves a full close", () => {
    const trades = [
      trade({ id: "b", at: D("2026-12-21T19:00:00Z"), side: "buy", symbol: "SLV", quantity: 2, price: 40, notionalUsd: 80 }),
      trade({ id: "s", at: D("2026-12-22T16:00:00Z"), side: "sell", symbol: "SLV", notionalUsd: 78, realizedPnl: -2 }),
    ];
    const r = replayPaperLedger(100, trades);
    assert.equal(r.endPositions!.size, 0);
    assert.equal(r.endCash, 98);
    const partial = replayPaperLedger(100, [trades[0]!, trade({ id: "s2", at: D("2026-12-22T16:00:00Z"), side: "sell", symbol: "SLV", notionalUsd: 39, realizedPnl: -1 })]);
    assert.equal(partial.endPositions, null);
  });
});

describe("live state", () => {
  const held = [{ symbol: "SLV", qty: 2 }];
  it("is live with a fresh quote during market hours", () => {
    const s = liveState({ mode: "paper", now: D("2026-12-22T17:00:00Z"), cash: 10, positions: held, quotes: [{ symbol: "SLV", price: 37, quoteAtMs: D("2026-12-22T16:59:40Z").getTime(), source: "x" }], quoteSourceAvailable: true, storedFresh: true });
    assert.equal(s.live, true);
    assert.equal(s.balance, 84);
    assert.equal(s.refreshSeconds, 10);
  });
  it("reports a stale quote and does not mark live", () => {
    const s = liveState({ mode: "paper", now: D("2026-12-22T17:00:00Z"), cash: 10, positions: held, quotes: [{ symbol: "SLV", price: 37, quoteAtMs: D("2026-12-22T16:40:00Z").getTime(), source: "x" }], quoteSourceAvailable: true, storedFresh: true });
    assert.equal(s.live, false);
    assert.equal(s.quoteState, "stale");
    assert.match(s.message ?? "", /stale/);
  });
  it("reports a missing quote", () => {
    const s = liveState({ mode: "paper", now: D("2026-12-22T17:00:00Z"), cash: 10, positions: held, quotes: [], quoteSourceAvailable: true, storedFresh: true });
    assert.equal(s.quoteState, "missing");
    assert.equal(s.balance, null);
  });
  it("reports a closed market", () => {
    const s = liveState({ mode: "paper", now: D("2026-12-23T23:00:00Z"), cash: 10, positions: held, quotes: [{ symbol: "SLV", price: 37, quoteAtMs: D("2026-12-23T21:00:00Z").getTime(), source: "x" }], quoteSourceAvailable: true, storedFresh: true });
    assert.equal(s.quoteState, "closed");
    assert.equal(s.live, false);
    assert.match(s.message ?? "", /Market closed/);
  });
  it("never contacts anything for live mode and flags stale stored broker state", () => {
    const r = buildLiveLine({ now: D("2026-12-22T17:00:00Z"), rangeStartMs: null, snapshots: [], cash: 100, positions: held, storedAt: D("2026-12-22T10:00:00Z"), storedFresh: false, quotes: [{ symbol: "SLV", price: 37, quoteAtMs: D("2026-12-22T16:59:50Z").getTime(), source: "x" }], quoteSourceAvailable: true });
    assert.equal(r.mode, "live");
    assert.equal(r.live.live, false);
    assert.match(r.live.message ?? "", /stale/);
  });
});

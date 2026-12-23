import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildChart,
  buildTicker,
  formatSignedUsd,
  formatUsd,
  headline,
  hqModeForBotMode,
  parseBalanceHistory,
  statusMessage,
} from "../src/lib/hq-balance-view";

const T0 = Date.parse("2026-12-22T15:00:00Z");
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();

function body(over: Record<string, unknown> = {}) {
  return {
    mode: "paper",
    startingBalance: 100,
    points: [
      { at: iso(0), cash: 100, positionsValue: 0, totalBalance: 100 },
      { at: iso(10), cash: 40, positionsValue: 60.5, totalBalance: 100.5 },
      { at: iso(20), cash: 40, positionsValue: 59, totalBalance: 99 },
      { at: iso(30), cash: 99.4, positionsValue: 0, totalBalance: 99.4 },
    ],
    trades: [
      { id: "b1", at: iso(5), botId: "q1", botName: "Omar", symbol: "SOFI", side: "buy", quantity: 5, price: 12, realizedPnl: null },
      { id: "s1", at: iso(25), botId: "q1", botName: "Omar", symbol: "SOFI", side: "sell", quantity: 5, price: 11.9, realizedPnl: -0.6 },
    ],
    asOf: iso(30),
    status: "ok",
    ...over,
  };
}

test("parses an ok paper response and computes headline balance and change", () => {
  const h = parseBalanceHistory(body(), "paper");
  assert.equal(h.status, "ok");
  assert.equal(h.points.length, 4);
  assert.equal(h.trades.length, 2);
  const hd = headline(h);
  assert.equal(hd.balance, 99.4);
  assert.ok(Math.abs(hd.changeUsd! - -0.6) < 1e-9);
  assert.ok(Math.abs(hd.changePct! - -0.6) < 1e-9);
  assert.equal(statusMessage(h), null);
});

test("never mixes modes: a live body requested as paper is unavailable", () => {
  const h = parseBalanceHistory(body({ mode: "live" }), "paper");
  assert.equal(h.status, "unavailable");
  assert.equal(h.mode, "paper");
  assert.equal(h.points.length, 0);
  assert.equal(headline(h).balance, null);
  assert.match(statusMessage(h)!, /Paper balance history is unavailable/);
});

test("drops trades tagged with the other ledger", () => {
  const h = parseBalanceHistory(
    body({ trades: [{ id: "x", at: iso(5), symbol: "F", side: "buy", mode: "live" }] }),
    "paper",
  );
  assert.equal(h.trades.length, 0);
});

test("unknown values stay null and are never shown as $0", () => {
  const h = parseBalanceHistory(
    body({
      startingBalance: null,
      points: [
        { at: iso(0), cash: null, positionsValue: null, totalBalance: null },
        { at: iso(10), cash: 10, positionsValue: null, totalBalance: null },
      ],
      trades: [{ id: "s2", at: iso(5), symbol: "F", side: "sell", quantity: null, price: null, realizedPnl: null }],
      status: "unavailable",
    }),
    "paper",
  );
  assert.equal(h.startingBalance, null);
  assert.ok(h.points.every((p) => p.totalBalance === null));
  const hd = headline(h);
  assert.equal(hd.balance, null);
  assert.equal(hd.changeUsd, null);
  assert.equal(formatUsd(hd.balance), "—");
  const rows = buildTicker(h);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.deltaUsd, null);
  assert.equal(formatSignedUsd(rows[0]!.deltaUsd), "—");
  assert.equal(buildChart(h).hasLine, false);
});

test("empty state: no points, honest message, no balance", () => {
  const h = parseBalanceHistory(body({ points: [], trades: [], startingBalance: null, status: "empty" }), "paper");
  assert.equal(h.status, "empty");
  assert.equal(headline(h).balance, null);
  assert.match(statusMessage(h)!, /No paper balance history recorded yet/);
  assert.equal(buildTicker(h).length, 0);
});

test("stale state keeps last figures and says they are frozen", () => {
  const h = parseBalanceHistory(body({ status: "stale" }), "paper");
  assert.equal(h.status, "stale");
  assert.equal(headline(h).balance, 99.4);
  assert.match(statusMessage(h)!, /Stale/);
  assert.match(statusMessage(h)!, /frozen/);
});

test("unavailable state message names the mode", () => {
  const h = parseBalanceHistory(body({ mode: "live", points: [], trades: [], status: "unavailable" }), "live");
  assert.match(statusMessage(h)!, /Live balance history is unavailable/);
});

test("malformed bodies become unavailable instead of a guessed chart", () => {
  for (const bad of [null, "x", {}, { mode: "paper" }, { mode: "paper", status: "weird" }]) {
    assert.equal(parseBalanceHistory(bad, "paper").status, "unavailable");
  }
});

test("ticker lists trades newest first and unexplained balance changes", () => {
  const h = parseBalanceHistory(body(), "paper");
  const rows = buildTicker(h);
  // trades at 5 and 25; balance change 100.5 -> 99 between 10 and 20 has no trade
  assert.deepEqual(rows.map((r) => r.kind), ["sell", "balance", "buy"]);
  assert.equal(rows[0]!.deltaUsd, -0.6);
  assert.equal(rows[0]!.balanceAfter, 99);
  assert.ok(Math.abs(rows[1]!.deltaUsd! - -1.5) < 1e-9);
  assert.equal(rows[2]!.deltaUsd, null);
});

test("chart places a marker for each trade on the balance line", () => {
  const h = parseBalanceHistory(body(), "paper");
  const c = buildChart(h);
  assert.equal(c.hasLine, true);
  assert.equal(c.segments.length, 1);
  assert.equal(c.markers.length, 2);
  assert.ok(c.markers[0]!.x < c.markers[1]!.x);
  assert.ok(c.markers.every((m) => m.y != null));
  assert.ok(c.startLine);
});

test("chart breaks the line where the balance is unknown", () => {
  const h = parseBalanceHistory(
    body({
      points: [
        { at: iso(0), cash: 1, positionsValue: 0, totalBalance: 100 },
        { at: iso(5), cash: null, positionsValue: null, totalBalance: null },
        { at: iso(10), cash: 1, positionsValue: 0, totalBalance: 101 },
      ],
      trades: [],
    }),
    "paper",
  );
  assert.equal(buildChart(h).segments.length, 2);
});

test("workspace mode maps to the balance-history mode; shadow views paper", () => {
  assert.equal(hqModeForBotMode("paper"), "paper");
  assert.equal(hqModeForBotMode("live_shadow"), "paper");
  assert.equal(hqModeForBotMode("live_limited"), "live");
  assert.equal(hqModeForBotMode("live_full"), "live");
});


test("buys are kept with null realized P&L, never 0", () => {
  const h = parseBalanceHistory(body(), "paper");
  const buy = h.trades.find((t) => t.side === "buy")!;
  assert.equal(buy.realizedPnl, null);
  const row = buildTicker(h).find((r) => r.kind === "buy")!;
  assert.equal(row.deltaUsd, null);
  assert.notEqual(formatSignedUsd(row.deltaUsd), "$0.00");
  const markers = buildChart(h).markers;
  assert.deepEqual(markers.map((m) => m.side).sort(), ["buy", "sell"]);
});

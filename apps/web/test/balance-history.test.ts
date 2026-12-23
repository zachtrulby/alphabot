import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildBalanceHistory,
  parseMode,
  parseRange,
  toNullableNumber,
  type SnapshotRow,
  type TradeRow,
} from "../src/lib/balance-history";

const now = new Date("2026-12-23T17:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const MIN = 60_000;

const snap = (mode: string, at: Date, total: number | null, status = "ok"): SnapshotRow => ({
  mode,
  capturedAt: at,
  cashUsd: total == null ? null : total - 10,
  positionsValueUsd: total == null ? null : 10,
  totalBalanceUsd: total,
  status,
});

const trade = (mode: string, id: string, at: Date, side = "sell"): TradeRow => ({
  id,
  mode,
  at,
  botId: "bot-" + id,
  botName: "Quant " + id,
  symbol: "F",
  side,
  quantity: null,
  price: null,
  realizedPnl: side === "sell" ? 1.5 : null,
});

test("balance history: query parsing defaults and rejects unknown values", () => {
  assert.equal(parseMode(null), "paper");
  assert.equal(parseMode("live"), "live");
  assert.equal(parseMode("shadow"), null);
  assert.equal(parseRange(null), "1d");
  assert.equal(parseRange("all"), "all");
  assert.equal(parseRange("2d"), null);
});

test("balance history: paper and live are never mixed", () => {
  const snapshots = [snap("paper", ago(10 * MIN), 100), snap("live", ago(9 * MIN), 999), snap("paper", ago(5 * MIN), 101)];
  const trades = [trade("paper", "p1", ago(8 * MIN)), trade("live", "l1", ago(7 * MIN)), trade("shadow", "s1", ago(6 * MIN)), trade("backtest", "b1", ago(6 * MIN))];
  const paper = buildBalanceHistory({ mode: "paper", range: "1d", now, snapshots, trades, configuredStartingBalance: 100 });
  assert.deepEqual(paper.points.map((p) => p.totalBalance), [100, 101]);
  assert.deepEqual(paper.trades.map((t) => t.id), ["p1"]);
  const live = buildBalanceHistory({ mode: "live", range: "1d", now, snapshots, trades, configuredStartingBalance: null });
  assert.equal(live.mode, "live");
  assert.deepEqual(live.points.map((p) => p.totalBalance), [999]);
  assert.deepEqual(live.trades.map((t) => t.id), ["l1"]);
});

test("balance history: unknown values stay null, never zero", () => {
  const snapshots: SnapshotRow[] = [
    { mode: "paper", capturedAt: ago(5 * MIN), cashUsd: 50, positionsValueUsd: null, totalBalanceUsd: null, status: "partial" },
  ];
  const r = buildBalanceHistory({ mode: "paper", range: "1d", now, snapshots, trades: [trade("paper", "p1", ago(4 * MIN), "buy")], configuredStartingBalance: null });
  assert.equal(r.points[0]!.cash, 50);
  assert.equal(r.points[0]!.positionsValue, null);
  assert.equal(r.points[0]!.totalBalance, null);
  assert.equal(r.startingBalance, null);
  assert.equal(r.trades[0]!.quantity, null);
  assert.equal(r.trades[0]!.price, null);
  assert.equal(r.trades[0]!.realizedPnl, null);
  assert.equal(r.status, "unavailable");
  assert.equal(toNullableNumber(null), null);
  assert.equal(toNullableNumber(undefined), null);
  assert.equal(toNullableNumber("0"), 0);
});

test("balance history: range filters points and trades", () => {
  const snapshots = [snap("paper", ago(3 * 86_400_000), 90), snap("paper", ago(2 * 60 * MIN), 95), snap("paper", ago(5 * MIN), 100)];
  const r1d = buildBalanceHistory({ mode: "paper", range: "1d", now, snapshots, trades: [], configuredStartingBalance: 80 });
  assert.deepEqual(r1d.points.map((p) => p.totalBalance), [95, 100]);
  assert.equal(r1d.startingBalance, 95, "range start uses first valued point in range");
  const rall = buildBalanceHistory({ mode: "paper", range: "all", now, snapshots, trades: [], configuredStartingBalance: 80 });
  assert.equal(rall.points.length, 3);
  assert.equal(rall.startingBalance, 80, "all uses configured paper starting cash");
});

test("balance history: empty, stale, unavailable and ok statuses", () => {
  const empty = buildBalanceHistory({ mode: "live", range: "1d", now, snapshots: [], trades: [], configuredStartingBalance: null });
  assert.equal(empty.status, "empty");
  assert.deepEqual(empty.points, []);

  const tradesOnly = buildBalanceHistory({ mode: "live", range: "1d", now, snapshots: [], trades: [trade("live", "l1", ago(MIN))], configuredStartingBalance: null });
  assert.equal(tradesOnly.status, "unavailable");

  const stale = buildBalanceHistory({ mode: "paper", range: "1d", now, snapshots: [snap("paper", ago(45 * MIN), 100)], trades: [], configuredStartingBalance: null });
  assert.equal(stale.status, "stale");

  const flaggedStale = buildBalanceHistory({ mode: "live", range: "1d", now, snapshots: [snap("live", ago(2 * MIN), 100, "stale")], trades: [], configuredStartingBalance: null });
  assert.equal(flaggedStale.status, "stale");
  assert.equal(flaggedStale.points[0]!.totalBalance, 100);

  const unavailable = buildBalanceHistory({
    mode: "live",
    range: "1d",
    now,
    snapshots: [snap("live", ago(10 * MIN), 100), snap("live", ago(2 * MIN), null, "unavailable")],
    trades: [],
    configuredStartingBalance: null,
  });
  assert.equal(unavailable.status, "unavailable");
  assert.equal(unavailable.points[1]!.totalBalance, null);

  const ok = buildBalanceHistory({ mode: "paper", range: "1d", now, snapshots: [snap("paper", ago(2 * MIN), 100)], trades: [], configuredStartingBalance: null });
  assert.equal(ok.status, "ok");
  assert.equal(ok.asOf, ago(2 * MIN).toISOString());
});

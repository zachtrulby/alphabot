import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildBalanceHistory,
  liveFillsFromBrokerOrders,
  liveSells,
  mergeTrades,
  paperBuysFromIntents,
  sellsFromOutcomes,
  type BrokerFillInput,
  type PaperIntentInput,
  type SellOutcomeInput,
} from "../src/lib/balance-history";

const now = new Date("2026-12-23T17:00:00Z");
const at = (mins: number) => new Date(now.getTime() - mins * 60_000);
const bot = { id: "agent-1", name: "ROC32 TEST quant" };

const intent = (id: string, side: string, status: string, mins: number, brokerOrderCount = 0): PaperIntentInput => ({
  id,
  side,
  symbol: "F",
  status,
  executedAt: status === "executed" ? at(mins) : null,
  updatedAt: at(mins),
  brokerOrderCount,
  bot,
});
const card = (intentId: string, qty: number, px: number) => ({ id: "card-" + intentId, orderIntentId: intentId, payloadJson: { px, qty } });
const sell = (id: string, mode: string, mins: number, pnl: number, intentId: string | null, brokerId: string | null = null): SellOutcomeInput => ({
  id,
  metricMode: mode,
  side: "sell",
  resolvedAt: at(mins),
  symbol: "F",
  pnlUsd: pnl,
  orderIntentId: intentId,
  brokerOrderId: brokerId,
  bot,
});
const bo = (id: string, side: string, status: string, filled: number, px: number | null, mins: number, env: string | null = "live"): BrokerFillInput => ({
  id,
  orderIntentId: "intent-" + id,
  side,
  symbol: "F",
  status,
  filledQuantity: filled,
  avgFillPrice: px,
  closedAt: at(mins),
  updatedAt: at(mins),
  connectionEnvironment: env,
  bot,
});

test("paper: buy then sell lists the buy once and the sell once, buy stays after close", () => {
  const buys = paperBuysFromIntents({ intents: [intent("b1", "buy", "executed", 50), intent("s1", "sell", "executed", 10)], paperFillCards: [card("b1", 2, 10), card("s1", 2, 11)] });
  const sells = sellsFromOutcomes({ mode: "paper", outcomes: [sell("o-s1", "paper", 10, 2, "s1")], brokerOrders: [], paperFillCards: [card("s1", 2, 11)] });
  const trades = mergeTrades(buys, sells);
  assert.deepEqual(trades.map((t) => [t.id, t.side]), [["paper-buy:b1", "buy"], ["o-s1", "sell"]]);
  assert.equal(trades[0]!.quantity, 2);
  assert.equal(trades[0]!.price, 10);
  assert.equal(trades[0]!.realizedPnl, null);
  assert.equal(trades[1]!.quantity, 2);
  assert.equal(trades[1]!.realizedPnl, 2);
});

test("paper: still-open buy is listed; unfilled, rejected, expired or cancelled paper buys are not", () => {
  const buys = paperBuysFromIntents({
    intents: [
      intent("open", "buy", "executed", 5),
      intent("rej", "buy", "rejected", 4),
      intent("pend", "buy", "pending", 3),
      intent("exp", "buy", "expired", 2),
      intent("can", "buy", "cancelled", 1),
      intent("live-intent", "buy", "executed", 1, 1),
    ],
    paperFillCards: [card("open", 3, 12)],
  });
  assert.deepEqual(buys.map((b) => b.id), ["paper-buy:open"]);
});

test("paper: missing fill record leaves quantity and price null, buy still listed", () => {
  const buys = paperBuysFromIntents({ intents: [intent("b2", "buy", "executed", 5)], paperFillCards: [] });
  assert.equal(buys.length, 1);
  assert.equal(buys[0]!.quantity, null);
  assert.equal(buys[0]!.price, null);
});

test("paper: sells from live, shadow or backtest ledgers are not paper trades", () => {
  const sells = sellsFromOutcomes({
    mode: "paper",
    outcomes: [sell("p", "paper", 5, 1, null), sell("l", "live", 5, 1, null), sell("s", "shadow", 5, 1, null), sell("b", "backtest", 5, 1, null)],
    brokerOrders: [],
    paperFillCards: [],
  });
  assert.deepEqual(sells.map((s) => s.id), ["p"]);
});

test("live: filled buys listed once per filled attempt; partial fill shows only filled quantity", () => {
  const orders = [
    bo("lb1", "buy", "filled", 3, 10, 40),
    bo("lb2", "buy", "cancelled", 1, 10.5, 30), // partial fill then cancelled: filled part counts
    bo("lb3", "buy", "partially_filled", 2, null, 20), // price unknown stays null
  ];
  const buys = liveFillsFromBrokerOrders(orders, ["buy"]);
  assert.deepEqual(buys.map((b) => [b.id, b.quantity, b.price]), [
    ["live-buy:lb1", 3, 10],
    ["live-buy:lb2", 1, 10.5],
    ["live-buy:lb3", 2, null],
  ]);
  assert.ok(buys.every((b) => b.side === "buy" && b.realizedPnl === null && b.mode === "live"));
});

test("live: unfilled, rejected, expired, cancelled or needs_attention orders with no fill never appear", () => {
  const orders = [
    bo("n1", "buy", "needs_attention", 0, null, 10),
    bo("n2", "sell", "needs_attention", 0, null, 10),
    bo("r1", "buy", "rejected", 0, null, 9),
    bo("c1", "buy", "cancelled", 0, null, 8),
    bo("s1", "buy", "submitted", 0, null, 7),
    bo("u1", "buy", "unknown", 0, null, 6),
  ];
  assert.deepEqual(liveFillsFromBrokerOrders(orders, ["buy", "sell"]), []);
});

test("live: needs_attention order that partially filled shows only its filled quantity", () => {
  const buys = liveFillsFromBrokerOrders([bo("n3", "buy", "needs_attention", 1, 9.9, 5)], ["buy"]);
  assert.deepEqual(buys.map((b) => [b.id, b.quantity]), [["live-buy:n3", 1]]);
});

test("live: sandbox / non-live broker connections are excluded", () => {
  const buys = liveFillsFromBrokerOrders([bo("sb", "buy", "filled", 1, 10, 5, "sandbox"), bo("nl", "buy", "filled", 1, 10, 5, null)], ["buy"]);
  assert.deepEqual(buys, []);
});

test("live: sells come from the ledger with realized PnL; filled sell without ledger row is added once", () => {
  const orders = [bo("ls1", "sell", "filled", 2, 11, 10), bo("ls2", "sell", "filled", 1, 12, 8), bo("ls3", "sell", "needs_attention", 0, null, 7)];
  const ledger = sellsFromOutcomes({ mode: "live", outcomes: [sell("o1", "live", 10, 2, "intent-ls1", "ls1"), sell("op", "paper", 9, 1, null)], brokerOrders: orders, paperFillCards: [] });
  const refs = new Map<string, string | null>([["o1", "ls1"]]);
  const sells = liveSells(ledger, orders, refs);
  assert.deepEqual(sells.map((s) => [s.id, s.realizedPnl, s.quantity]), [["o1", 2, 2], ["live-sell:ls2", null, 1]]);
});

test("merge keeps ids unique and response keeps buys with realizedPnl null", () => {
  const buys = liveFillsFromBrokerOrders([bo("lb1", "buy", "filled", 3, 10, 40)], ["buy"]);
  const merged = mergeTrades(buys, buys);
  assert.equal(merged.length, 1);
  const r = buildBalanceHistory({ mode: "live", range: "all", now, snapshots: [], trades: merged, configuredStartingBalance: null });
  assert.deepEqual(r.trades.map((t) => [t.id, t.side, t.realizedPnl]), [["live-buy:lb1", "buy", null]]);
  const paperView = buildBalanceHistory({ mode: "paper", range: "all", now, snapshots: [], trades: merged, configuredStartingBalance: null });
  assert.deepEqual(paperView.trades, [], "live trades never appear in paper history");
});

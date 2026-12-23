/**
 * Balance-history trades against a real disposable Postgres: filled buys and sells for paper and live.
 * Skipped unless E2E_DATABASE_URL is set. Uses the same queries as GET /api/v1/balance-history and the same
 * pure assembly helpers. Never contacts a broker.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const url = process.env.E2E_DATABASE_URL;
const skip = !url ? "E2E_DATABASE_URL not set" : false;
process.env.DATABASE_URL = url ?? "";

type Prisma = import("@alphabot/db").PrismaClient;
type Lib = typeof import("@alphabot/core-domain");
let prisma: Prisma;
let lib: Lib;
const userIds: string[] = [];

before(async () => {
  if (skip) return;
  prisma = new (await import("@alphabot/db")).PrismaClient();
  lib = (await import("@alphabot/core-domain")) as Lib;
});

after(async () => {
  if (skip || !prisma) return;
  for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
  await prisma.$disconnect();
});

async function workspace() {
  const user = await prisma.user.create({ data: { email: "roc32-bh-" + randomBytes(6).toString("hex") + "@example.test" } });
  userIds.push(user.id);
  const ws = await prisma.workspace.create({ data: { userId: user.id, paperPortfolio: { create: { cashUsd: 100, positions: [] } } } });
  const agent = await prisma.agent.create({ data: { workspaceId: ws.id, slug: "roc32", displayName: "ROC32 TEST quant" } });
  const ver = await prisma.agentVersion.create({ data: { agentId: agent.id, version: 1, configJson: {}, configHash: "roc32" } });
  const run = await prisma.botRun.create({ data: { workspaceId: ws.id, agentId: agent.id, status: "completed" } });
  return { ws, agent, ver, run };
}

async function paperIntent(w: Awaited<ReturnType<typeof workspace>>, side: string, status: string, qty: number | null, px: number | null) {
  const intent = await prisma.orderIntent.create({
    data: { workspaceId: w.ws.id, symbol: "F", side, notionalUsd: 20, status, executedAt: status === "executed" ? new Date() : null, botRunId: w.run.id },
  });
  if (qty != null && px != null) {
    await prisma.mindMapCard.create({
      data: { workspaceId: w.ws.id, botRunId: w.run.id, cardType: "PnLUpdate", title: "Paper fill · " + side, payloadJson: { px, qty }, orderIntentId: intent.id },
    });
  }
  return intent;
}

async function paperSellOutcome(w: Awaited<ReturnType<typeof workspace>>, intentId: string, pnl: number) {
  return prisma.agentTradeOutcome.create({
    data: {
      workspaceId: w.ws.id,
      agentId: w.agent.id,
      agentVersionId: w.ver.id,
      metricMode: "paper",
      symbol: "F",
      side: "sell",
      decisionAt: new Date(),
      resolvedAt: new Date(),
      hit: pnl > 0,
      pnlUsd: pnl,
      notionalUsd: 20,
      orderIntentId: intentId,
      idempotencyKey: "roc32-" + randomBytes(6).toString("hex"),
    },
  });
}

async function paperTrades(workspaceId: string) {
  const sellOutcomes = await prisma.agentTradeOutcome.findMany({ where: { workspaceId, metricMode: "paper", side: "sell" }, include: { agent: true } });
  const buyIntents = await prisma.orderIntent.findMany({
    where: { workspaceId, side: "buy", status: "executed", brokerOrders: { none: {} } },
    include: { brokerOrders: { select: { id: true } } },
  });
  const intentIds = [...buyIntents.map((i) => i.id), ...sellOutcomes.map((o) => o.orderIntentId).filter((x): x is string => Boolean(x))];
  const fillCards = await prisma.mindMapCard.findMany({
    where: { workspaceId, cardType: "PnLUpdate", orderIntentId: { in: intentIds }, title: { startsWith: "Paper fill" } },
    select: { id: true, orderIntentId: true, payloadJson: true },
  });
  const runIds = buyIntents.map((i) => i.botRunId).filter((x): x is string => Boolean(x));
  const runs = await prisma.botRun.findMany({ where: { id: { in: runIds }, workspaceId }, select: { id: true, agent: { select: { id: true, displayName: true } } } });
  const buys = lib.paperBuysFromIntents({
    intents: buyIntents.map((i) => ({
      id: i.id,
      side: i.side,
      symbol: i.symbol,
      status: i.status,
      executedAt: i.executedAt,
      updatedAt: i.updatedAt,
      brokerOrderCount: i.brokerOrders.length,
      bot: (() => {
        const a = runs.find((r) => r.id === i.botRunId)?.agent;
        return a ? { id: a.id, name: a.displayName } : null;
      })(),
    })),
    paperFillCards: fillCards,
  });
  const sells = lib.sellsFromOutcomes({
    mode: "paper",
    outcomes: sellOutcomes.map((o) => ({
      id: o.id,
      metricMode: o.metricMode,
      side: o.side,
      resolvedAt: o.resolvedAt,
      symbol: o.symbol,
      pnlUsd: o.pnlUsd,
      orderIntentId: o.orderIntentId,
      brokerOrderId: o.brokerOrderId,
      bot: { id: o.agent.id, name: o.agent.displayName },
    })),
    brokerOrders: [],
    paperFillCards: fillCards,
  });
  return lib.mergeTrades(buys, sells);
}

async function liveTrades(workspaceId: string) {
  const sellOutcomes = await prisma.agentTradeOutcome.findMany({ where: { workspaceId, metricMode: "live", side: "sell" }, include: { agent: true } });
  const rows = await prisma.brokerOrder.findMany({
    where: { workspaceId, venueConnection: { environment: "live" } },
    include: { venueConnection: { select: { environment: true } } },
  });
  const orders = rows.map((b) => ({
    id: b.id,
    orderIntentId: b.orderIntentId,
    side: b.side,
    symbol: b.symbol,
    status: b.status,
    filledQuantity: b.filledQuantity,
    avgFillPrice: b.avgFillPrice,
    closedAt: b.closedAt,
    updatedAt: b.updatedAt,
    connectionEnvironment: b.venueConnection.environment,
    bot: null,
  }));
  const sells = lib.sellsFromOutcomes({
    mode: "live",
    outcomes: sellOutcomes.map((o) => ({
      id: o.id,
      metricMode: o.metricMode,
      side: o.side,
      resolvedAt: o.resolvedAt,
      symbol: o.symbol,
      pnlUsd: o.pnlUsd,
      orderIntentId: o.orderIntentId,
      brokerOrderId: o.brokerOrderId,
      bot: { id: o.agent.id, name: o.agent.displayName },
    })),
    brokerOrders: orders,
    paperFillCards: [],
  });
  return lib.mergeTrades(lib.liveFillsFromBrokerOrders(orders, ["buy"]), lib.liveSells(sells, orders, new Map(sellOutcomes.map((o) => [o.id, o.brokerOrderId]))));
}

test("balance-history trades (DB): paper buy then sell, still-open buy, unfilled buys excluded, workspace isolation", { skip }, async () => {
  const a = await workspace();
  const b = await workspace();
  // Buy that was later closed by a sell.
  const buy1 = await paperIntent(a, "buy", "executed", 2, 10);
  const sell1 = await paperIntent(a, "sell", "executed", 2, 11);
  await paperSellOutcome(a, sell1.id, 2);
  // Still-open buy.
  const buy2 = await paperIntent(a, "buy", "executed", 1, 12);
  await prisma.agentTradeOutcome.create({
    data: { workspaceId: a.ws.id, agentId: a.agent.id, agentVersionId: a.ver.id, metricMode: "paper", symbol: "F", side: "hold", decisionAt: new Date(), resolvedAt: new Date(), hit: false, pnlUsd: -0.1, notionalUsd: 12, idempotencyKey: "roc32-" + randomBytes(6).toString("hex") },
  });
  // Buys that never filled.
  await paperIntent(a, "buy", "rejected", null, null);
  await paperIntent(a, "buy", "expired", null, null);
  await paperIntent(a, "buy", "cancelled", null, null);
  await paperIntent(a, "buy", "pending", null, null);
  // Other workspace's buy.
  await paperIntent(b, "buy", "executed", 5, 9);

  const trades = await paperTrades(a.ws.id);
  const ids = trades.map((t) => t.id).sort();
  assert.deepEqual(ids, ["paper-buy:" + buy1.id, "paper-buy:" + buy2.id, ...(await prisma.agentTradeOutcome.findMany({ where: { workspaceId: a.ws.id, side: "sell" } })).map((o) => o.id)].sort());
  const b1 = trades.find((t) => t.id === "paper-buy:" + buy1.id)!;
  assert.equal(b1.side, "buy");
  assert.equal(b1.quantity, 2);
  assert.equal(b1.price, 10);
  assert.equal(b1.realizedPnl, null);
  assert.equal(b1.botId, a.agent.id, "buy attributed to the quant through its bot run");
  const s = trades.find((t) => t.side === "sell")!;
  assert.equal(s.quantity, 2);
  assert.equal(Number(s.realizedPnl), 2);

  const liveView = await liveTrades(a.ws.id);
  assert.deepEqual(liveView, [], "paper fills never appear in live history");
  const otherWs = await paperTrades(b.ws.id);
  assert.equal(otherWs.length, 1);
  assert.ok(otherWs[0]!.id.startsWith("paper-buy:"));
});

test("balance-history trades (DB): live filled buys, partial fills, unfilled needs_attention excluded, sandbox excluded", { skip }, async () => {
  const a = await workspace();
  const live = await prisma.venueConnection.create({ data: { workspaceId: a.ws.id, venueKind: "broker", label: "live", environment: "live", status: "validated", encryptedPayload: "x" } });
  const sandbox = await prisma.venueConnection.create({ data: { workspaceId: a.ws.id, venueKind: "broker", label: "sandbox", environment: "sandbox", status: "validated", encryptedPayload: "x" } });
  const order = async (conn: string, side: string, status: string, qty: number, filled: number, px: number | null) => {
    const intent = await prisma.orderIntent.create({ data: { workspaceId: a.ws.id, symbol: "F", side, notionalUsd: 20, status: "working", botRunId: a.run.id } });
    return prisma.brokerOrder.create({
      data: { workspaceId: a.ws.id, orderIntentId: intent.id, venueConnectionId: conn, status, orderType: "limit", side, symbol: "F", quantity: qty, filledQuantity: filled, avgFillPrice: px, closedAt: filled > 0 ? new Date() : null },
    });
  };
  const buyFilled = await order(live.id, "buy", "filled", 3, 3, 10);
  const buyPartial = await order(live.id, "buy", "cancelled", 4, 1, 10.5);
  await order(live.id, "buy", "needs_attention", 2, 0, null);
  await order(live.id, "buy", "rejected", 2, 0, null);
  await order(live.id, "sell", "needs_attention", 2, 0, null);
  await order(sandbox.id, "buy", "filled", 1, 1, 10);
  const sellFilled = await order(live.id, "sell", "filled", 3, 3, 11);
  await prisma.agentTradeOutcome.create({
    data: { workspaceId: a.ws.id, agentId: a.agent.id, agentVersionId: a.ver.id, metricMode: "live", symbol: "F", side: "sell", decisionAt: new Date(), resolvedAt: new Date(), hit: true, pnlUsd: 3, notionalUsd: 33, orderIntentId: sellFilled.orderIntentId, brokerOrderId: sellFilled.id, idempotencyKey: "roc32-" + randomBytes(6).toString("hex") },
  });

  const trades = await liveTrades(a.ws.id);
  const byId = new Map(trades.map((t) => [t.id, t]));
  assert.equal(trades.length, 3, JSON.stringify(trades.map((t) => t.id)));
  assert.equal(byId.get("live-buy:" + buyFilled.id)?.quantity, 3);
  assert.equal(byId.get("live-buy:" + buyPartial.id)?.quantity, 1, "partial fill shows only the filled quantity");
  const sell = trades.find((t) => t.side === "sell")!;
  assert.equal(Number(sell.realizedPnl), 3);
  assert.equal(sell.quantity, 3);
  assert.ok(!trades.some((t) => t.id === "live-sell:" + sellFilled.id), "ledger sell is not duplicated by its broker order");

  const paperView = await paperTrades(a.ws.id);
  assert.deepEqual(paperView, [], "live fills never appear in paper history");
});

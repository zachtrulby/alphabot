/**
 * End-to-end worker pipeline against a real Postgres (schema pushed) with the in-process mock broker and mock feed.
 * Skipped unless E2E_DATABASE_URL is set:
 *   E2E_DATABASE_URL=postgresql://alphabot:alphabot@localhost:5432/alphabot npm test -w worker
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const url = process.env.E2E_DATABASE_URL;
const skip = !url ? "E2E_DATABASE_URL not set" : false;

process.env.DATABASE_URL = url ?? "";
process.env.ENCRYPTION_KEY ??= randomBytes(32).toString("hex");
// Tuesday 11:00 New York: market open.
process.env.ALPHABOT_CLOCK_NOW = "2026-10-27T15:00:00Z";

type Mods = {
  prisma: import("@alphabot/db").PrismaClient;
  processExecution: typeof import("../src/execution.js").processExecution;
  processReconcile: typeof import("../src/reconcile.js").processReconcile;
  processSignalTick: typeof import("../src/signal-tick.js").processSignalTick;
};
let m: Mods;
let workspaceId = "";
let userId = "";
const enqueued: { name: string; data: unknown }[] = [];
const fakeQueue = { add: async (name: string, data: unknown) => (enqueued.push({ name, data }), { id: String(enqueued.length) }) } as never;

before(async () => {
  if (skip) return;
  const { PrismaClient } = await import("@alphabot/db");
  const core = await import("@alphabot/core-domain");
  const { encryptSecret } = await import("@alphabot/core-domain/crypto");
  m = {
    prisma: new PrismaClient(),
    processExecution: (await import("../src/execution.js")).processExecution,
    processReconcile: (await import("../src/reconcile.js")).processReconcile,
    processSignalTick: (await import("../src/signal-tick.js")).processSignalTick,
  };
  const key = process.env.ENCRYPTION_KEY!;
  const user = await m.prisma.user.create({ data: { email: `e2e-${Date.now()}@alphabot.test` } });
  userId = user.id;
  const ws = await m.prisma.workspace.create({
    data: {
      userId: user.id,
      botMode: "live_limited",
      liveTradingEnabled: true,
      tradingBudgetUsd: 100,
      lossLimitUsd: 20,
      budgetStartedAt: new Date(Date.now() - 60_000),
      riskProfile: core.deriveRiskProfile({ experience: "some", lossComfortPct: 20, badWeekReaction: "wait" }),
      paperPortfolio: { create: { cashUsd: 100_000, positions: [] } },
    },
  });
  workspaceId = ws.id;
  await m.prisma.strategyProfile.create({
    data: { workspaceId, name: "e2e", isActive: true, configJson: { ...core.equityPresets.balanced, symbols: ["F", "T", "SPLG"] } },
  });
  await m.prisma.venueConnection.create({
    data: {
      workspaceId,
      venueKind: "broker",
      label: "Mock",
      adapter: "inprocess",
      environment: "sandbox",
      status: "validated",
      tradeTestPassedAt: new Date(),
      encryptedPayload: encryptSecret(JSON.stringify({ broker: "mock", environment: "sandbox", settledCashUsd: 100 }), key),
    },
  });
  await m.prisma.venueConnection.create({
    data: {
      workspaceId,
      venueKind: "market_data",
      label: "Mock feed",
      status: "validated",
      encryptedPayload: encryptSecret(JSON.stringify({ vendor: "mock" }), key),
    },
  });
});

after(async () => {
  if (skip || !m) return;
  if (!process.env.E2E_KEEP) await m.prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
  await m.prisma.$disconnect();
});

async function intent(side: "buy" | "sell", symbol: string, notionalUsd: number) {
  return m.prisma.orderIntent.create({ data: { workspaceId, symbol, side, notionalUsd, status: "pending", urgency: "high" } });
}

test("signal tick runs the full card pipeline for every symbol", { skip }, async () => {
  const res = (await m.processSignalTick(m.prisma, fakeQueue, { workspaceId })) as { symbols: { symbol: string; action: string }[] };
  assert.equal(res.symbols.length, 3);
  const types = new Set((await m.prisma.mindMapCard.findMany({ where: { workspaceId } })).map((c) => c.cardType));
  for (const t of ["MarketSnapshot", "FeatureVector", "MonteCarloSummary", "Signal", "RiskRecommendation"]) assert.ok(types.has(t), `missing ${t}`);
});

test("resting low-urgency order is re-priced after its deadline, then cancel-all clears it", { skip }, async () => {
  const i = await m.prisma.orderIntent.create({
    data: { workspaceId, symbol: "SPLG", side: "buy", notionalUsd: 50, status: "pending", urgency: "low" },
  });
  await m.processExecution(m.prisma, { orderIntentId: i.id });
  const first = await m.prisma.brokerOrder.findFirstOrThrow({ where: { orderIntentId: i.id } });
  await m.processReconcile(m.prisma, fakeQueue, workspaceId);
  assert.equal((await m.prisma.brokerOrder.findUniqueOrThrow({ where: { id: first.id } })).status, "submitted", "low urgency rests below the ask");

  await m.prisma.brokerOrder.update({ where: { id: first.id }, data: { deadlineAt: new Date(Date.now() - 1000) } });
  enqueued.length = 0;
  await m.processReconcile(m.prisma, fakeQueue, workspaceId);
  const cancelled = await m.prisma.brokerOrder.findUniqueOrThrow({ where: { id: first.id } });
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.cancelReason, "reprice");
  assert.equal((await m.prisma.orderIntent.findUniqueOrThrow({ where: { id: i.id } })).status, "working", "intent stays open across re-pricing");
  const job = enqueued[0]?.data as import("../src/execution.js").ExecutionJob;
  assert.deepEqual(job, { orderIntentId: i.id, attempt: 2, urgency: "normal" });

  await m.processExecution(m.prisma, job);
  const second = await m.prisma.brokerOrder.findFirstOrThrow({ where: { orderIntentId: i.id, attempt: 2 } });
  assert.notEqual(second.id, first.id, "each attempt has its own clientOrderId");
  assert.ok(Number(second.limitPrice) >= Number(first.limitPrice));

  const { cancelAllBotOrders } = await import("../src/reconcile.js");
  const { getActiveBroker } = await import("../src/lib/connections.js");
  const active = (await getActiveBroker(m.prisma, workspaceId))!;
  await cancelAllBotOrders(m.prisma, active.broker, workspaceId, "kill_switch");
  await m.processReconcile(m.prisma, fakeQueue, workspaceId);
  const open = await m.prisma.brokerOrder.count({ where: { workspaceId, status: { in: ["submitting", "submitted", "partially_filled"] } } });
  assert.equal(open, 0);
  const finalIntent = await m.prisma.orderIntent.findUniqueOrThrow({ where: { id: i.id } });
  assert.ok(["cancelled", "executed"].includes(finalIntent.status), finalIntent.status);
});

test("live buy: priced, sized in whole shares, placed, filled, reconciled", { skip }, async () => {
  const i = await intent("buy", "F", 100);
  await m.processExecution(m.prisma, { orderIntentId: i.id });
  const orders = await m.prisma.brokerOrder.findMany({ where: { orderIntentId: i.id } });
  assert.equal(orders.length, 1, JSON.stringify(await m.prisma.mindMapCard.findMany({ where: { orderIntentId: i.id } }), null, 1));
  const o = orders[0]!;
  assert.equal(o.orderType, "limit");
  assert.equal(Number(o.quantity) % 1, 0, "whole shares");
  assert.ok(Number(o.quantity) * Number(o.limitPrice) <= 100);

  await m.processReconcile(m.prisma, fakeQueue, workspaceId);
  const after = await m.prisma.brokerOrder.findUniqueOrThrow({ where: { id: o.id } });
  assert.equal(after.status, "filled");
  assert.equal((await m.prisma.orderIntent.findUniqueOrThrow({ where: { id: i.id } })).status, "executed");
  const ws = await m.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  assert.ok(Number(ws.tradingBudgetConsumedUsd) > 0, "deployed capital recorded");
});

test("second buy is limited by the remaining budget", { skip }, async () => {
  const ws = await m.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  const i = await intent("buy", "F", 100);
  await m.processExecution(m.prisma, { orderIntentId: i.id });
  const o = await m.prisma.brokerOrder.findFirst({ where: { orderIntentId: i.id } });
  const row = await m.prisma.orderIntent.findUniqueOrThrow({ where: { id: i.id } });
  if (o) assert.ok(Number(o.quantity) * Number(o.limitPrice) <= 100 - Number(ws.tradingBudgetConsumedUsd) + 0.01);
  else assert.equal(row.status, "rejected");
});

test("sell never exceeds what the bot bought", { skip }, async () => {
  const bought = await m.prisma.brokerOrder.aggregate({ where: { workspaceId, side: "buy", symbol: "F" }, _sum: { filledQuantity: true } });
  const i = await intent("sell", "F", 1000);
  await m.processExecution(m.prisma, { orderIntentId: i.id });
  const o = await m.prisma.brokerOrder.findFirstOrThrow({ where: { orderIntentId: i.id } });
  assert.ok(Number(o.quantity) <= Number(bought._sum.filledQuantity ?? 0));
  await m.processReconcile(m.prisma, fakeQueue, workspaceId);
  assert.equal((await m.prisma.brokerOrder.findUniqueOrThrow({ where: { id: o.id } })).status, "filled");
});

test("unsettled sale proceeds are not spent (cash account, no good-faith violations)", { skip }, async () => {
  const i = await intent("buy", "T", 100);
  await m.processExecution(m.prisma, { orderIntentId: i.id });
  const row = await m.prisma.orderIntent.findUniqueOrThrow({ where: { id: i.id } });
  assert.equal(row.status, "rejected");
  assert.equal(await m.prisma.brokerOrder.count({ where: { orderIntentId: i.id } }), 0);
});

test("kill switch blocks new orders", { skip }, async () => {
  await m.prisma.user.update({ where: { id: userId }, data: { killSwitch: true } });
  const i = await intent("buy", "T", 20);
  await m.processExecution(m.prisma, { orderIntentId: i.id });
  const row = await m.prisma.orderIntent.findUniqueOrThrow({ where: { id: i.id } });
  assert.equal(row.status, "rejected");
  assert.equal(await m.prisma.brokerOrder.count({ where: { orderIntentId: i.id } }), 0);
  await m.prisma.user.update({ where: { id: userId }, data: { killSwitch: false } });
});

test("live trading off for the workspace fails closed", { skip }, async () => {
  await m.prisma.workspace.update({ where: { id: workspaceId }, data: { liveTradingEnabled: false } });
  const i = await intent("buy", "T", 20);
  await m.processExecution(m.prisma, { orderIntentId: i.id });
  assert.equal((await m.prisma.orderIntent.findUniqueOrThrow({ where: { id: i.id } })).status, "rejected");
  assert.equal(await m.prisma.brokerOrder.count({ where: { orderIntentId: i.id } }), 0);
  await m.prisma.workspace.update({ where: { id: workspaceId }, data: { liveTradingEnabled: true } });
});

/**
 * Stage 1 trading safety integration tests against a real Postgres (schema pushed)
 * using purely in-process fake brokers and mock market data.
 * Skipped unless E2E_DATABASE_URL is set.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { BrokerOrder, BrokerOrderRequest, BrokerPort } from "@alphabot/venues";
import type { ActiveBroker } from "../src/lib/connections.js";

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
  processSchedulerFanout: typeof import("../src/scheduler.js").processSchedulerFanout;
  deterministicClientOrderId: typeof import("../src/execution.js").deterministicClientOrderId;
  ordersToday: typeof import("../src/lib/state.js").ordersToday;
  equityPresets: typeof import("@alphabot/core-domain").equityPresets;
  encryptSecret: typeof import("@alphabot/core-domain/crypto").encryptSecret;
};

let m: Mods;
const createdUserIds: string[] = [];

function makeFakeQueue() {
  const jobs: { name: string; data: unknown; opts?: unknown }[] = [];
  const queue = {
    add: async (name: string, data: unknown, opts?: unknown) => {
      jobs.push({ name, data, opts });
      return { id: String(jobs.length) };
    },
  } as never;
  return { queue, jobs };
}

function makeFakeBroker(opts?: {
  failLookup?: boolean;
  initialPositions?: { symbol: string; quantity: number; avgCost: number }[];
  settledCashUsd?: number;
}) {
  const placed: BrokerOrderRequest[] = [];
  const orders = new Map<string, BrokerOrder>();
  const positions = new Map<string, { symbol: string; quantity: number; avgCost: number }>();
  for (const p of opts?.initialPositions ?? []) positions.set(p.symbol, { ...p });
  let settledCashUsd = opts?.settledCashUsd ?? 500;
  let failLookup = opts?.failLookup ?? false;

  const broker: BrokerPort = {
    id: "fake-safety-broker",
    async getBalances() {
      return [{ asset: "USD", free: settledCashUsd, total: settledCashUsd }];
    },
    async listAccounts() {
      return [{ accountId: "fake-1", accountType: "cash", currency: "USD" }];
    },
    async getCashBalances() {
      return { settledCashUsd, unsettledCashUsd: 0, frozenCashUsd: 0, currency: "USD" };
    },
    async getPositions() {
      return Array.from(positions.values()).map((p) => ({
        symbol: p.symbol,
        quantity: p.quantity,
        avgCost: p.avgCost,
        marketValue: p.quantity * p.avgCost,
      }));
    },
    async placeOrder(req: BrokerOrderRequest): Promise<BrokerOrder> {
      placed.push(req);
      const qty = req.sizing.kind === "quantity" ? Number(req.sizing.quantity) : 1;
      const px = req.limitPrice ? Number(req.limitPrice) : 10;
      const bo: BrokerOrder = {
        clientOrderId: req.clientOrderId,
        brokerOrderId: `brk-${placed.length}`,
        symbol: req.symbol,
        side: req.side,
        status: "filled",
        quantity: String(qty),
        filledQuantity: String(qty),
        avgFillPrice: String(px),
        feesUsd: "0",
        updatedAt: new Date().toISOString(),
      };
      orders.set(req.clientOrderId, bo);
      if (req.side === "buy") {
        settledCashUsd -= qty * px;
        const cur = positions.get(req.symbol);
        if (cur) {
          const nq = cur.quantity + qty;
          cur.avgCost = (cur.avgCost * cur.quantity + px * qty) / nq;
          cur.quantity = nq;
        } else {
          positions.set(req.symbol, { symbol: req.symbol, quantity: qty, avgCost: px });
        }
      } else {
        settledCashUsd += qty * px;
        const cur = positions.get(req.symbol);
        if (cur) {
          cur.quantity = Math.max(0, cur.quantity - qty);
          if (cur.quantity <= 1e-9) positions.delete(req.symbol);
        }
      }
      return bo;
    },
    async getOrder(clientOrderId: string) {
      if (failLookup) return null;
      return orders.get(clientOrderId) ?? null;
    },
    async listOpenOrders() {
      return Array.from(orders.values()).filter((o) => o.status === "submitted" || o.status === "partially_filled");
    },
    async cancelOrder(clientOrderId: string) {
      const o = orders.get(clientOrderId);
      if (!o) throw new Error(`No order ${clientOrderId}`);
      const cancelled: BrokerOrder = { ...o, status: "cancelled", updatedAt: new Date().toISOString() };
      orders.set(clientOrderId, cancelled);
      return cancelled;
    },
  };

  return {
    broker,
    placed,
    orders,
    setFailLookup(v: boolean) {
      failLookup = v;
    },
    active(connectionId: string): ActiveBroker {
      return {
        connectionId,
        environment: "live",
        broker,
        tradeTestPassedAt: new Date(),
        createdAt: new Date(Date.now() - 10 * 86_400_000),
      };
    },
  };
}

async function setupWorkspace(opts: {
  botMode?: string;
  maxNotionalUsd?: number;
  tradingBudgetUsd?: number;
  maxDailyOrders?: number;
  maxDrawdownPct?: number;
  lossLimitUsd?: number;
  paperCashUsd?: number;
  paperPositions?: { symbol: string; qty: number; avgPx: number }[];
}) {
  const user = await m.prisma.user.create({
    data: { email: `safety-${Date.now()}-${Math.random().toString(36).slice(2)}@alphabot.test` },
  });
  createdUserIds.push(user.id);
  const ws = await m.prisma.workspace.create({
    data: {
      userId: user.id,
      botMode: opts.botMode ?? "paper",
      liveTradingEnabled: true,
      tradingBudgetUsd: opts.tradingBudgetUsd ?? 100,
      lossLimitUsd: opts.lossLimitUsd ?? 10,
      budgetStartedAt: new Date(Date.now() - 60_000),
      paperPortfolio: {
        create: {
          cashUsd: opts.paperCashUsd ?? 100,
          positions: opts.paperPositions ?? [],
        },
      },
    },
  });
  const profile = await m.prisma.strategyProfile.create({
    data: {
      workspaceId: ws.id,
      name: "safety-test",
      isActive: true,
      configJson: {
        ...m.equityPresets.balanced,
        symbols: ["F"],
        maxNotionalUsd: opts.maxNotionalUsd ?? 50,
        maxDailyOrders: opts.maxDailyOrders ?? 5,
        maxDrawdownPct: opts.maxDrawdownPct ?? 10,
      },
    },
  });
  const key = process.env.ENCRYPTION_KEY!;
  const brokerConn = await m.prisma.venueConnection.create({
    data: {
      workspaceId: ws.id,
      venueKind: "broker",
      label: "FakeLive",
      adapter: "inprocess",
      environment: "live",
      status: "validated",
      tradeTestPassedAt: new Date(),
      encryptedPayload: m.encryptSecret(JSON.stringify({ broker: "mock", environment: "live", settledCashUsd: 500 }), key),
    },
  });
  await m.prisma.venueConnection.create({
    data: {
      workspaceId: ws.id,
      venueKind: "market_data",
      label: "MockFeed",
      status: "validated",
      encryptedPayload: m.encryptSecret(JSON.stringify({ vendor: "mock" }), key),
    },
  });
  return { user, ws, profile, brokerConn };
}

before(async () => {
  if (skip) return;
  const { PrismaClient } = await import("@alphabot/db");
  const core = await import("@alphabot/core-domain");
  const crypto = await import("@alphabot/core-domain/crypto");
  const exec = await import("../src/execution.js");
  const rec = await import("../src/reconcile.js");
  const tick = await import("../src/signal-tick.js");
  const sched = await import("../src/scheduler.js");
  const state = await import("../src/lib/state.js");
  m = {
    prisma: new PrismaClient(),
    processExecution: exec.processExecution,
    processReconcile: rec.processReconcile,
    processSignalTick: tick.processSignalTick,
    processSchedulerFanout: sched.processSchedulerFanout,
    deterministicClientOrderId: exec.deterministicClientOrderId,
    ordersToday: state.ordersToday,
    equityPresets: core.equityPresets,
    encryptSecret: crypto.encryptSecret,
  };
});

after(async () => {
  if (skip || !m) return;
  for (const id of createdUserIds) {
    await m.prisma.user.delete({ where: { id } }).catch(() => undefined);
  }
  await m.prisma.$disconnect();
});

test("1. cancelled buy, buy, then sell passes under maxDailyOrders=1 (and ignores other modes)", { skip }, async () => {
  const { ws, brokerConn } = await setupWorkspace({ botMode: "live_limited", maxDailyOrders: 1 });
  const fake = makeFakeBroker({ settledCashUsd: 500 });

  // A paper intent today must NOT count toward live daily order cap.
  await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "buy", notionalUsd: 20, status: "executed", sizingJson: { mode: "paper" } },
  });
  // A cancelled live buy that never filled must NOT count toward the cap.
  const cancelledBuy = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "buy", notionalUsd: 20, status: "cancelled", sizingJson: { mode: "live_limited" } },
  });
  await m.prisma.brokerOrder.create({
    data: {
      workspaceId: ws.id,
      orderIntentId: cancelledBuy.id,
      venueConnectionId: brokerConn.id,
      status: "cancelled",
      orderType: "limit",
      side: "buy",
      symbol: "F",
      quantity: 2,
      filledQuantity: 0,
    },
  });

  assert.equal(await m.ordersToday(m.prisma, ws.id, "live_limited"), 0);

  // First live buy passes under cap=1 and fills.
  const buy1 = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "buy", notionalUsd: 25, status: "pending", urgency: "high", sizingJson: { mode: "live_limited" } },
  });
  const resBuy1 = await m.processExecution(m.prisma, { orderIntentId: buy1.id }, { activeBroker: fake.active(brokerConn.id) });
  assert.ok("submitted" in resBuy1, `expected buy1 to submit, got ${JSON.stringify(resBuy1)}`);
  assert.equal(await m.ordersToday(m.prisma, ws.id, "live_limited"), 1);

  // Second live buy is blocked by DAILY_ORDER_CAP.
  const buy2 = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "buy", notionalUsd: 25, status: "pending", urgency: "high", sizingJson: { mode: "live_limited" } },
  });
  const resBuy2 = await m.processExecution(m.prisma, { orderIntentId: buy2.id }, { activeBroker: fake.active(brokerConn.id) });
  assert.deepEqual(resBuy2, { rejected: "DAILY_ORDER_CAP" });

  // Sell of held shares STILL passes even though ordersToday === maxDailyOrders!
  const sell1 = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "sell", notionalUsd: 25, status: "pending", urgency: "high", sizingJson: { mode: "live_limited" } },
  });
  const resSell1 = await m.processExecution(m.prisma, { orderIntentId: sell1.id }, { activeBroker: fake.active(brokerConn.id) });
  assert.ok("submitted" in resSell1, `expected sell1 to submit under cap, got ${JSON.stringify(resSell1)}`);
});

test("2. held-share sell passes with loss limit and drawdown breached while a buy is refused", { skip }, async () => {
  // Live workspace holding 1 share of F bought at $250 vs ~$10-$15 quote -> deep loss breaching both $10 lossLimit and 10% maxDrawdown.
  const { ws, brokerConn } = await setupWorkspace({
    botMode: "live_limited",
    maxNotionalUsd: 500,
    tradingBudgetUsd: 500,
    maxDailyOrders: 5,
    maxDrawdownPct: 10,
    lossLimitUsd: 10,
  });
  const fake = makeFakeBroker({
    settledCashUsd: 200,
    initialPositions: [{ symbol: "F", quantity: 1, avgCost: 250 }],
  });
  // Record the bot's prior filled buy at $250 and a realized loss at $100 so book.pnlUsd <= -$150 (breaching both drawdown & loss limit).
  const priorBuy = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "buy", notionalUsd: 500, status: "executed", sizingJson: { mode: "live_limited" } },
  });
  await m.prisma.brokerOrder.create({
    data: {
      workspaceId: ws.id,
      orderIntentId: priorBuy.id,
      venueConnectionId: brokerConn.id,
      status: "filled",
      orderType: "limit",
      side: "buy",
      symbol: "F",
      quantity: 2,
      filledQuantity: 2,
      avgFillPrice: 250,
    },
  });
  const priorLossSell = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "sell", notionalUsd: 100, status: "executed", sizingJson: { mode: "live_limited" } },
  });
  await m.prisma.brokerOrder.create({
    data: {
      workspaceId: ws.id,
      orderIntentId: priorLossSell.id,
      venueConnectionId: brokerConn.id,
      status: "filled",
      orderType: "limit",
      side: "sell",
      symbol: "F",
      quantity: 1,
      filledQuantity: 1,
      avgFillPrice: 100,
    },
  });

  const buyIntent = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "buy", notionalUsd: 25, status: "pending", urgency: "high", sizingJson: { mode: "live_limited" } },
  });
  const buyRes = await m.processExecution(m.prisma, { orderIntentId: buyIntent.id }, { activeBroker: fake.active(brokerConn.id) });
  assert.ok(
    "rejected" in buyRes && (buyRes.rejected === "MAX_DRAWDOWN" || buyRes.rejected === "LOSS_LIMIT"),
    `expected buy blocked by drawdown/loss limit, got ${JSON.stringify(buyRes)}`,
  );

  const sellIntent = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "sell", notionalUsd: 25, status: "pending", urgency: "high", sizingJson: { mode: "live_limited" } },
  });
  const sellRes = await m.processExecution(m.prisma, { orderIntentId: sellIntent.id }, { activeBroker: fake.active(brokerConn.id) });
  assert.ok("submitted" in sellRes, `expected held-share sell to submit with loss limit & drawdown breached, got ${JSON.stringify(sellRes)}`);
});

test("3. paused quant is ticked by scheduler and exits, but queued buys are refused; stopped quant is never ticked", { skip }, async () => {
  const { ws, profile } = await setupWorkspace({
    botMode: "paper",
    paperCashUsd: 80,
    paperPositions: [{ symbol: "F", qty: 2, avgPx: 10 }],
  });

  const pausedBot = await m.prisma.botInstance.create({
    data: { workspaceId: ws.id, strategyProfileId: profile.id, status: "paused" },
  });
  const stoppedBot = await m.prisma.botInstance.create({
    data: { workspaceId: ws.id, strategyProfileId: profile.id, status: "stopped" },
  });

  const { queue: sigQueue, jobs: sigJobs } = makeFakeQueue();
  const { queue: recQueue } = makeFakeQueue();
  await m.processSchedulerFanout(m.prisma, { signal: sigQueue, reconcile: recQueue });
  const tickedIds = sigJobs.map((j) => (j.data as { botInstanceId: string }).botInstanceId);
  assert.ok(tickedIds.includes(pausedBot.id), "paused bot should be ticked by scheduler");
  assert.ok(!tickedIds.includes(stoppedBot.id), "stopped bot must NOT be ticked by scheduler");

  // Queued buy for paused bot is refused.
  const pausedRunBuy = await m.prisma.botRun.create({
    data: { workspaceId: ws.id, botInstanceId: pausedBot.id, status: "working" },
  });
  const queuedBuy = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "buy", notionalUsd: 20, status: "pending", botRunId: pausedRunBuy.id, sizingJson: { mode: "paper" } },
  });
  assert.deepEqual(await m.processExecution(m.prisma, { orderIntentId: queuedBuy.id }), { rejected: "BOT_PAUSED" });

  // Queued sell for paused bot executes cleanly (exits still work!).
  const pausedRunSell = await m.prisma.botRun.create({
    data: { workspaceId: ws.id, botInstanceId: pausedBot.id, status: "working" },
  });
  const queuedSell = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "sell", notionalUsd: 25, status: "pending", botRunId: pausedRunSell.id, sizingJson: { mode: "paper" } },
  });
  const sellRes = await m.processExecution(m.prisma, { orderIntentId: queuedSell.id });
  assert.ok("executed" in sellRes, `expected paused sell to execute, got ${JSON.stringify(sellRes)}`);

  // Queued sell for stopped bot is refused (full stop distinct from pause).
  const stoppedRunSell = await m.prisma.botRun.create({
    data: { workspaceId: ws.id, botInstanceId: stoppedBot.id, status: "working" },
  });
  const stoppedSell = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "sell", notionalUsd: 25, status: "pending", botRunId: stoppedRunSell.id, sizingJson: { mode: "paper" } },
  });
  assert.deepEqual(await m.processExecution(m.prisma, { orderIntentId: stoppedSell.id }), { rejected: "BOT_STOPPED" });
});

test("4. fake broker accepts then fails lookup: never gets a second order, marks needs_attention, blocks duplicate", { skip }, async () => {
  const { ws, brokerConn } = await setupWorkspace({ botMode: "live_limited" });
  const fake = makeFakeBroker({ settledCashUsd: 500 });
  // Simulate broker accepting an order (1 placeOrder) whose status was left unconfirmed/submitted, then getOrder returns null.
  const intent = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "buy", notionalUsd: 25, status: "working", sizingJson: { mode: "live_limited" } },
  });
  const cid = m.deterministicClientOrderId(intent.id, 1);
  await fake.broker.placeOrder({
    clientOrderId: cid,
    symbol: "F",
    side: "buy",
    sizing: { kind: "quantity", quantity: "2" },
    orderType: "limit",
    limitPrice: "10.00",
    timeInForce: "day",
    session: "core",
  });
  assert.equal(fake.placed.length, 1);

  await m.prisma.brokerOrder.create({
    data: {
      id: cid,
      workspaceId: ws.id,
      orderIntentId: intent.id,
      venueConnectionId: brokerConn.id,
      attempt: 1,
      status: "unknown",
      orderType: "limit",
      side: "buy",
      symbol: "F",
      quantity: 2,
      limitPrice: 10,
      submittedAt: new Date(Date.now() - 120_000),
    },
  });

  // Now broker lookup fails (returns null).
  fake.setFailLookup(true);
  const { queue: execQueue } = makeFakeQueue();
  const rec = (await m.processReconcile(m.prisma, execQueue, ws.id, { activeBroker: fake.active(brokerConn.id) })) as {
    needsAttention?: number;
  };
  assert.equal(rec.needsAttention, 1);
  assert.equal(fake.placed.length, 1, "broker must NEVER receive a second placeOrder call");

  const updatedBo = await m.prisma.brokerOrder.findUniqueOrThrow({ where: { id: cid } });
  assert.equal(updatedBo.status, "needs_attention");
  const updatedIntent = await m.prisma.orderIntent.findUniqueOrThrow({ where: { id: intent.id } });
  assert.equal(updatedIntent.status, "needs_attention");

  // A new order intent for the same symbol is blocked from creating a duplicate.
  const dupIntent = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "buy", notionalUsd: 25, status: "pending", urgency: "high", sizingJson: { mode: "live_limited" } },
  });
  const dupRes = await m.processExecution(m.prisma, { orderIntentId: dupIntent.id }, { activeBroker: fake.active(brokerConn.id) });
  assert.deepEqual(dupRes, { rejected: "SYMBOL_NEEDS_ATTENTION" });
  assert.equal(fake.placed.length, 1, "no duplicate order sent for symbol needing attention");
});

test("5. crash between save and submit then rerun gives at most one submission", { skip }, async () => {
  const { ws, brokerConn } = await setupWorkspace({ botMode: "live_limited" });
  const fake = makeFakeBroker({ settledCashUsd: 500 });

  // Sub-case A: crash after BrokerOrder row saved (status="submitting", submittedAt=null), before OrderIntent updated.
  const intentA = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "buy", notionalUsd: 25, status: "pending", urgency: "high", sizingJson: { mode: "live_limited" } },
  });
  const cidA = m.deterministicClientOrderId(intentA.id, 1);
  await m.prisma.brokerOrder.create({
    data: {
      id: cidA,
      workspaceId: ws.id,
      orderIntentId: intentA.id,
      venueConnectionId: brokerConn.id,
      attempt: 1,
      status: "submitting",
      orderType: "limit",
      side: "buy",
      symbol: "F",
      quantity: 2,
      limitPrice: 10,
      submittedAt: null,
    },
  });

  // Rerun twice: first rerun submits once, second rerun skips cleanly.
  const run1 = await m.processExecution(m.prisma, { orderIntentId: intentA.id }, { activeBroker: fake.active(brokerConn.id) });
  const run2 = await m.processExecution(m.prisma, { orderIntentId: intentA.id }, { activeBroker: fake.active(brokerConn.id) });
  assert.ok("submitted" in run1);
  assert.ok("skipped" in run2);
  assert.equal(fake.placed.length, 1, "at most one broker submission across reruns");
  assert.equal(await m.prisma.brokerOrder.count({ where: { orderIntentId: intentA.id } }), 1);

  // Sub-case B: crash after broker accepted placeOrder (row still "submitting" with submittedAt set).
  const intentB = await m.prisma.orderIntent.create({
    data: { workspaceId: ws.id, symbol: "F", side: "buy", notionalUsd: 25, status: "pending", urgency: "high", sizingJson: { mode: "live_limited" } },
  });
  const cidB = m.deterministicClientOrderId(intentB.id, 1);
  await fake.broker.placeOrder({
    clientOrderId: cidB,
    symbol: "F",
    side: "buy",
    sizing: { kind: "quantity", quantity: "2" },
    orderType: "limit",
    limitPrice: "10.00",
    timeInForce: "day",
    session: "core",
  });
  await m.prisma.brokerOrder.create({
    data: {
      id: cidB,
      workspaceId: ws.id,
      orderIntentId: intentB.id,
      venueConnectionId: brokerConn.id,
      attempt: 1,
      status: "submitting",
      orderType: "limit",
      side: "buy",
      symbol: "F",
      quantity: 2,
      limitPrice: 10,
      submittedAt: new Date(),
    },
  });
  const placedBeforeB = fake.placed.length;
  const runB = await m.processExecution(m.prisma, { orderIntentId: intentB.id }, { activeBroker: fake.active(brokerConn.id) });
  assert.ok("recovered" in runB, `expected recovery via getOrder, got ${JSON.stringify(runB)}`);
  assert.equal(fake.placed.length, placedBeforeB, "must NOT re-submit when broker already has the order");
});

test("6. stuck pending intent recovers safely with no duplicate order risk", { skip }, async () => {
  const { ws, brokerConn } = await setupWorkspace({ botMode: "paper", paperCashUsd: 100 });

  // Stale pending intent (10 min old) with NO BrokerOrder -> expired cleanly on next signal tick.
  const stale = await m.prisma.orderIntent.create({
    data: {
      workspaceId: ws.id,
      symbol: "F",
      side: "buy",
      notionalUsd: 25,
      status: "pending",
      createdAt: new Date(Date.now() - 10 * 60_000),
      sizingJson: { mode: "paper" },
    },
  });

  // Note: mock market data may signal buy/sell/hold; to guarantee signal-tick reaches the open-intent check,
  // verify directly when a signal fires OR test both the recovery path and late-job skip.
  const { queue: execQueue } = makeFakeQueue();
  await m.processSignalTick(m.prisma, execQueue, { workspaceId: ws.id, symbol: "F" });

  const afterTick = await m.prisma.orderIntent.findUniqueOrThrow({ where: { id: stale.id } });
  assert.equal(afterTick.status, "expired", "stale pending intent with no BrokerOrder must be expired");
  assert.equal(afterTick.policyReason, "STALE_PENDING_INTENT");
  // Late execution job for the expired intent must skip cleanly (zero duplicate risk).
  assert.deepEqual(await m.processExecution(m.prisma, { orderIntentId: stale.id }), { skipped: "expired" });

  // Stale pending intent WITH a BrokerOrder must NEVER be expired (promoted to working instead).
  const staleWithBo = await m.prisma.orderIntent.create({
    data: {
      workspaceId: ws.id,
      symbol: "F",
      side: "buy",
      notionalUsd: 25,
      status: "pending",
      createdAt: new Date(Date.now() - 10 * 60_000),
      sizingJson: { mode: "live_limited" },
    },
  });
  await m.prisma.brokerOrder.create({
    data: {
      workspaceId: ws.id,
      orderIntentId: staleWithBo.id,
      venueConnectionId: brokerConn.id,
      attempt: 1,
      status: "submitted",
      orderType: "limit",
      side: "buy",
      symbol: "F",
      quantity: 2,
      limitPrice: 10,
    },
  });
  await m.processSignalTick(m.prisma, execQueue, { workspaceId: ws.id, symbol: "F" });
  const afterBo = await m.prisma.orderIntent.findUniqueOrThrow({ where: { id: staleWithBo.id } });
  assert.equal(afterBo.status, "working", "stale pending intent with a BrokerOrder must be promoted to working, never expired");
});

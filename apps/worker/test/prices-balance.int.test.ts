/**
 * Stage 1 prices & balance history against a real disposable Postgres.
 * Skipped unless E2E_DATABASE_URL is set. Never contacts a broker or a real market-data vendor.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const url = process.env.E2E_DATABASE_URL;
const skip = !url ? "E2E_DATABASE_URL not set" : false;
process.env.DATABASE_URL = url ?? "";
process.env.ENCRYPTION_KEY ??= randomBytes(32).toString("hex");

type Prisma = import("@alphabot/db").PrismaClient;
let prisma: Prisma;
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");
const schemaPath = path.join(repoRoot, "packages/db/prisma/schema.prisma");
const migrationSql = path.join(repoRoot, "packages/db/prisma/migrations/20261223180000_balance_snapshots/migration.sql");

const userIds: string[] = [];

async function makeWorkspace(opts: { botMode?: string; cash?: number; positions?: unknown[] } = {}) {
  const user = await prisma.user.create({ data: { email: "roc32-" + randomBytes(6).toString("hex") + "@example.test" } });
  userIds.push(user.id);
  const ws = await prisma.workspace.create({
    data: {
      userId: user.id,
      botMode: opts.botMode ?? "paper",
      paperPortfolio: { create: { cashUsd: opts.cash ?? 100, positions: (opts.positions ?? []) as object } },
    },
  });
  return ws;
}

function fakeFeed(id: string, prices: Record<string, number>, bars: Record<string, number> = {}) {
  return {
    id,
    getQuote: async (symbol: string) => {
      const p = prices[symbol];
      if (p == null) throw new Error("no quote");
      return { symbol, bid: p, ask: p, last: p, bidSize: 1, askSize: 1, exchangeTs: Date.now(), receivedTs: Date.now(), source: id };
    },
    subscribeQuotes: async () => () => undefined,
    getBars: async (symbol: string, _tf: string, limit: number) => {
      const n = bars[symbol] ?? 0;
      return Array.from({ length: Math.min(n, limit) }, (_, i) => ({ ts: Date.UTC(2026, 0, 1) + i * 3_600_000, open: 10, high: 11, low: 9, close: 10 + (i % 3) * 0.1, volume: 100 }));
    },
  } as never;
}

before(async () => {
  if (skip) return;
  const { PrismaClient } = await import("@alphabot/db");
  prisma = new PrismaClient();
});

after(async () => {
  if (skip || !prisma) return;
  for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
  await prisma.$disconnect();
});

test("migration: additive balance snapshot table applies to a populated database and keeps existing rows", { skip }, async () => {
  const dbName = "roc32_mig_" + randomBytes(3).toString("hex");
  const admin = new URL(url!);
  const target = new URL(url!);
  target.pathname = "/" + dbName;
  await prisma.$executeRawUnsafe('CREATE DATABASE "' + dbName + '"');
  const { PrismaClient } = await import("@alphabot/db");
  const mig = new PrismaClient({ datasources: { db: { url: target.toString() } } });
  try {
    // Base schema as it exists before this change: push current schema, then drop the new table to simulate the old DB.
    execFileSync("npx", ["prisma", "db", "push", "--skip-generate", "--schema", schemaPath], {
      env: { ...process.env, DATABASE_URL: target.toString() },
      cwd: repoRoot,
      stdio: "pipe",
    });
    await mig.$executeRawUnsafe('DROP TABLE IF EXISTS "BalanceSnapshot"');
    const u = await mig.user.create({ data: { email: "mig@example.test" } });
    const ws = await mig.workspace.create({ data: { userId: u.id, paperPortfolio: { create: { cashUsd: 100, positions: [] } } } });
    await mig.ohlcvBar.create({ data: { workspaceId: ws.id, symbol: "F", timeframe: "1h", ts: new Date(), open: 1, high: 1, low: 1, close: 1 } });
    const beforeCounts = {
      users: await mig.user.count(),
      workspaces: await mig.workspace.count(),
      bars: await mig.ohlcvBar.count(),
    };

    const sql = readFileSync(migrationSql, "utf8");
    for (const stmt of sql.split(/;\s*\n/).map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      await mig.$executeRawUnsafe(stmt);
    }

    assert.equal(await mig.user.count(), beforeCounts.users);
    assert.equal(await mig.workspace.count(), beforeCounts.workspaces);
    assert.equal(await mig.ohlcvBar.count(), beforeCounts.bars, "existing synthetic rows are never deleted");
    await mig.balanceSnapshot.create({ data: { workspaceId: ws.id, mode: "paper", cashUsd: null, status: "unavailable" } });
    const row = await mig.balanceSnapshot.findFirst({ where: { workspaceId: ws.id } });
    assert.equal(row?.cashUsd, null, "unknown stays null");

    // Schema drift check: the migrated DB matches schema.prisma.
    const diff = execFileSync(
      "npx",
      ["prisma", "migrate", "diff", "--from-url", target.toString(), "--to-schema-datamodel", schemaPath, "--script"],
      { cwd: repoRoot, stdio: "pipe" },
    ).toString();
    assert.match(diff, /empty migration/i, diff);
  } finally {
    await mig.$disconnect();
    await prisma.$executeRawUnsafe('DROP DATABASE IF EXISTS "' + dbName + '"');
  }
  void admin;
});

test("balance snapshots: paper records real cash and quoted positions; unknown stays null", { skip }, async () => {
  const { recordBalanceSnapshots } = await import("../src/balance-snapshot.js");
  const ws = await makeWorkspace({ cash: 80, positions: [{ symbol: "F", qty: 2, avgPx: 10 }] });
  await recordBalanceSnapshots(prisma, async () => fakeFeed("alpaca-iex", { F: 11 }));
  const paper = await prisma.balanceSnapshot.findFirst({ where: { workspaceId: ws.id, mode: "paper" }, orderBy: { capturedAt: "desc" } });
  assert.equal(Number(paper?.cashUsd), 80);
  assert.equal(Number(paper?.positionsValueUsd), 22);
  assert.equal(Number(paper?.totalBalanceUsd), 102);
  assert.equal(paper?.status, "ok");

  const ws2 = await makeWorkspace({ cash: 50, positions: [{ symbol: "NOQUOTE", qty: 1, avgPx: 10 }] });
  await recordBalanceSnapshots(prisma, async () => fakeFeed("alpaca-iex", {}));
  const p2 = await prisma.balanceSnapshot.findFirst({ where: { workspaceId: ws2.id, mode: "paper" }, orderBy: { capturedAt: "desc" } });
  assert.equal(Number(p2?.cashUsd), 50);
  assert.equal(p2?.positionsValueUsd, null);
  assert.equal(p2?.totalBalanceUsd, null);
  assert.equal(p2?.status, "partial");

  // A mock feed is not real: positions value stays unknown.
  const ws3 = await makeWorkspace({ cash: 50, positions: [{ symbol: "F", qty: 1, avgPx: 10 }] });
  await recordBalanceSnapshots(prisma, async () => fakeFeed("mock", { F: 12 }));
  const p3 = await prisma.balanceSnapshot.findFirst({ where: { workspaceId: ws3.id, mode: "paper" }, orderBy: { capturedAt: "desc" } });
  assert.equal(p3?.positionsValueUsd, null);
});

test("balance snapshots: live without readable broker state is marked unavailable with null values; modes and workspaces stay separate", { skip }, async () => {
  const { recordBalanceSnapshots } = await import("../src/balance-snapshot.js");
  const a = await makeWorkspace({ cash: 70 });
  const b = await makeWorkspace({ cash: 30 });
  await recordBalanceSnapshots(prisma, async () => null);

  const liveA = await prisma.balanceSnapshot.findMany({ where: { workspaceId: a.id, mode: "live" } });
  assert.equal(liveA.length, 1);
  assert.equal(liveA[0]!.status, "unavailable");
  assert.equal(liveA[0]!.cashUsd, null);
  assert.equal(liveA[0]!.totalBalanceUsd, null);

  const paperA = await prisma.balanceSnapshot.findMany({ where: { workspaceId: a.id, mode: "paper" } });
  const paperB = await prisma.balanceSnapshot.findMany({ where: { workspaceId: b.id, mode: "paper" } });
  assert.ok(paperA.every((r) => Number(r.cashUsd) === 70));
  assert.ok(paperB.every((r) => Number(r.cashUsd) === 30));
  assert.ok(paperA.every((r) => r.workspaceId === a.id));
});

test("balance snapshots: live broker state is valued from stored broker prices and flagged stale when old", { skip }, async () => {
  const { recordBalanceSnapshots } = await import("../src/balance-snapshot.js");
  const ws = await makeWorkspace({ botMode: "live_limited" });
  const conn = await prisma.venueConnection.create({
    data: { workspaceId: ws.id, venueKind: "broker", label: "test", environment: "live", status: "validated", encryptedPayload: "x" },
  });
  await prisma.brokerAccountState.create({
    data: {
      workspaceId: ws.id,
      venueConnectionId: conn.id,
      settledCashUsd: 40,
      unsettledCashUsd: 5,
      frozenCashUsd: 0,
      positionsJson: [{ symbol: "F", quantity: 3, avgCost: 10, lastPrice: 12 }],
    },
  });
  await recordBalanceSnapshots(prisma, async () => null);
  const live = await prisma.balanceSnapshot.findFirst({ where: { workspaceId: ws.id, mode: "live" }, orderBy: { capturedAt: "desc" } });
  assert.equal(Number(live?.cashUsd), 45);
  assert.equal(Number(live?.positionsValueUsd), 36);
  assert.equal(Number(live?.totalBalanceUsd), 81);
  assert.equal(live?.status, "ok");

  await prisma.brokerAccountState.update({ where: { venueConnectionId: conn.id }, data: { refreshedAt: new Date(Date.now() - 3 * 3_600_000) } });
  await recordBalanceSnapshots(prisma, async () => null);
  const stale = await prisma.balanceSnapshot.findFirst({ where: { workspaceId: ws.id, mode: "live" }, orderBy: { capturedAt: "desc" } });
  assert.equal(stale?.status, "stale");

  await prisma.brokerAccountState.update({ where: { venueConnectionId: conn.id }, data: { refreshedAt: new Date(), positionsJson: [{ symbol: "F", quantity: 3, avgCost: 10 }] } });
  await recordBalanceSnapshots(prisma, async () => null);
  const partial = await prisma.balanceSnapshot.findFirst({ where: { workspaceId: ws.id, mode: "live" }, orderBy: { capturedAt: "desc" } });
  assert.equal(partial?.positionsValueUsd, null, "no broker last price means unknown, not cost basis");
  assert.equal(Number(partial?.cashUsd), 45);
});

test("balance snapshot job does not create or change orders", { skip }, async () => {
  const { recordBalanceSnapshots } = await import("../src/balance-snapshot.js");
  const before = [await prisma.orderIntent.count(), await prisma.brokerOrder.count()];
  await recordBalanceSnapshots(prisma, async () => null);
  assert.deepEqual([await prisma.orderIntent.count(), await prisma.brokerOrder.count()], before);
});

async function profileFor(workspaceId: string) {
  const core = await import("@alphabot/core-domain");
  return prisma.strategyProfile.create({
    data: { workspaceId, name: "bt", configJson: { ...core.equityPresets.balanced, symbols: ["F"], timeframes: ["1h"] } },
  });
}

test("backtest: refuses without a real feed and never reads or deletes synthetic OhlcvBar rows", { skip }, async () => {
  const { runBacktestJob, BacktestRefused } = await import("../src/backtest.js");
  const ws = await makeWorkspace();
  const sp = await profileFor(ws.id);
  for (let i = 0; i < 100; i++) {
    await prisma.ohlcvBar.create({ data: { workspaceId: ws.id, symbol: "F", timeframe: "1h", ts: new Date(Date.UTC(2026, 0, 1) + i * 3_600_000), open: 1, high: 1, low: 1, close: 1 } });
  }
  const barsBefore = await prisma.ohlcvBar.count({ where: { workspaceId: ws.id } });
  const simsBefore = await prisma.simulationRun.count({ where: { workspaceId: ws.id } });
  await assert.rejects(
    runBacktestJob(prisma, { workspaceId: ws.id, strategyProfileId: sp.id }, async () => null),
    (e: unknown) => e instanceof BacktestRefused && e.code === "NO_REAL_MARKET_DATA",
  );
  await assert.rejects(
    runBacktestJob(prisma, { workspaceId: ws.id, strategyProfileId: sp.id }, async () => fakeFeed("mock", {}, { F: 200 })),
    (e: unknown) => e instanceof BacktestRefused && e.code === "NO_REAL_MARKET_DATA",
  );
  assert.equal(await prisma.ohlcvBar.count({ where: { workspaceId: ws.id } }), barsBefore);
  assert.equal(await prisma.simulationRun.count({ where: { workspaceId: ws.id } }), simsBefore);
});

test("backtest: refuses short real history; completes on sufficient real history", { skip }, async () => {
  const { runBacktestJob, BacktestRefused } = await import("../src/backtest.js");
  const ws = await makeWorkspace();
  const sp = await profileFor(ws.id);
  await assert.rejects(
    runBacktestJob(prisma, { workspaceId: ws.id, strategyProfileId: sp.id }, async () => fakeFeed("alpaca-iex", {}, { F: 20 })),
    (e: unknown) => e instanceof BacktestRefused && e.code === "INSUFFICIENT_REAL_HISTORY" && /only 20 real/.test(e.message),
  );
  const res = await runBacktestJob(prisma, { workspaceId: ws.id, strategyProfileId: sp.id, seed: 1 }, async () => fakeFeed("alpaca-iex", {}, { F: 200 }));
  assert.equal(res.status, "completed");
  if (res.status === "completed") assert.equal(res.barsSource, "alpaca-iex");
  assert.equal(await prisma.ohlcvBar.count({ where: { workspaceId: ws.id } }), 0, "backtests do not write bars");
});

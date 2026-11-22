import { Worker } from "bullmq";
import { PrismaClient } from "@alphabot/db";
import { strategyProfileSchema } from "@alphabot/core-domain";
import { decryptSecret } from "@alphabot/core-domain/crypto";
import { runMonteCarloBacktest } from "@alphabot/quant";
import type { OhlcvBar } from "@alphabot/quant";
import { createHash } from "node:crypto";
import { connection, executionQueue, reconcileQueue, schedulerQueue, signalQueue } from "./queues.js";
import { processSignalTick, type SignalTickInput } from "./signal-tick.js";
import { processExecution, type ExecutionJob } from "./execution.js";
import { cancelAllBotOrders, processReconcile } from "./reconcile.js";
import { processSchedulerFanout } from "./scheduler.js";
import { getActiveBroker } from "./lib/connections.js";
import { createVenueFromPayload } from "@alphabot/venues";

const prisma = new PrismaClient();
const encryptionKey = process.env.ENCRYPTION_KEY ?? "";

new Worker(
  "ingestion",
  async (job) => {
    const { workspaceId, venueConnectionId } = job.data as {
      workspaceId: string;
      venueConnectionId: string;
    };
    const vc = await prisma.venueConnection.findFirst({
      where: { id: venueConnectionId, workspaceId },
    });
    if (!vc || !encryptionKey) return { ok: false, reason: "missing" };
    const payload = decryptSecret(vc.encryptedPayload, encryptionKey);
    const venue = createVenueFromPayload(vc.venueKind, payload);
    const balances = await venue.getBalances();
    await prisma.venueConnection.update({
      where: { id: vc.id },
      data: { lastValidatedAt: new Date() },
    });
    return { ok: true, balances: balances.slice(0, 20) };
  },
  { connection },
);

new Worker(
  "backtest",
  async (job) => {
    const { workspaceId, strategyProfileId, seed } = job.data as {
      workspaceId: string;
      strategyProfileId: string;
      seed?: number;
    };
    const sp = await prisma.strategyProfile.findFirst({
      where: { id: strategyProfileId, workspaceId },
    });
    if (!sp) throw new Error("Strategy profile not found");
    const profile = strategyProfileSchema.parse(sp.configJson);

    const symbols = profile.symbols;
    const barsBySymbolTf: Record<string, Record<string, OhlcvBar[]>> = {};
    for (const sym of symbols) {
      barsBySymbolTf[sym] = {};
      for (const tf of profile.timeframes) {
        const rows = await prisma.ohlcvBar.findMany({
          where: { workspaceId, symbol: sym, timeframe: tf },
          orderBy: { ts: "asc" },
          take: 500,
        });
        barsBySymbolTf[sym]![tf] = rows.map((r) => ({
          ts: r.ts.getTime(),
          open: Number(r.open),
          high: Number(r.high),
          low: Number(r.low),
          close: Number(r.close),
          volume: Number(r.volume),
        }));
      }
    }

    const { metrics, equityCurve } = runMonteCarloBacktest({
      profile,
      barsBySymbolTf,
      seed,
    });
    const profileHash = createHash("sha256").update(JSON.stringify(profile)).digest("hex");
    const simulation = await prisma.simulationRun.create({
      data: {
        workspaceId,
        profileHash,
        metricsJson: metrics as object,
        equityCurve: equityCurve as object,
        status: "completed",
      },
    });
    try {
      const { recordBacktestMetrics } = await import("./lib/agent-metrics.js");
      await recordBacktestMetrics(prisma, {
        workspaceId,
        strategyProfileId,
        simulationRunId: simulation.id,
        metrics,
      });
    } catch (err) {
      console.warn("agent metrics backtest dual-write failed", err);
    }
    return { metrics, profileHash };
  },
  { connection },
);

// Concurrency 1: intents are executed one at a time so two orders never spend the same budget.
new Worker("execution", async (job) => processExecution(prisma, job.data as ExecutionJob), { connection, concurrency: 1 });

new Worker(
  "signal",
  async (job) => processSignalTick(prisma, executionQueue, job.data as SignalTickInput),
  { connection, concurrency: 1 },
);

new Worker(
  "reconcile",
  async (job) => {
    const data = job.data as { workspaceId: string; cancelAll?: string };
    if (data.cancelAll) {
      const active = await getActiveBroker(prisma, data.workspaceId);
      if (active) await cancelAllBotOrders(prisma, active.broker, data.workspaceId, data.cancelAll);
    }
    return processReconcile(prisma, executionQueue, data.workspaceId);
  },
  { connection, concurrency: 1 },
);

new Worker("scheduler", async () => processSchedulerFanout(prisma, { signal: signalQueue, reconcile: reconcileQueue }), {
  connection,
});

await schedulerQueue.upsertJobScheduler("fanout", { every: 30_000 }, { name: "fanout" });

console.log("[worker] listening on queues: ingestion, backtest, execution, signal, reconcile, scheduler");

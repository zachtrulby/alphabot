import { Worker } from "bullmq";
import { PrismaClient } from "@alphabot/db";
import { decryptSecret } from "@alphabot/core-domain/crypto";
import { connection, executionQueue, reconcileQueue, schedulerQueue, signalQueue } from "./queues.js";
import { processSignalTick, type SignalTickInput } from "./signal-tick.js";
import { processExecution, type ExecutionJob } from "./execution.js";
import { cancelAllBotOrders, processReconcile } from "./reconcile.js";
import { processSchedulerFanout } from "./scheduler.js";
import { getActiveBroker, getMarketData } from "./lib/connections.js";
import { BacktestRefused, runBacktestJob, type BacktestJobData } from "./backtest.js";
import { createVenueFromPayload } from "@alphabot/venues";
import { startBalanceSnapshotJob } from "./balance-snapshot.js";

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
    // Real market history only; refuses (job fails with the reason) instead of using synthetic bars.
    const data = job.data as BacktestJobData;
    try {
      const result = await runBacktestJob(prisma, data, (workspaceId) =>
        getMarketData(prisma, workspaceId, { allowMock: false }),
      );
      if (result.status !== "completed") return result;
      return { metrics: result.metrics, profileHash: result.profileHash, barsSource: result.barsSource };
    } catch (err) {
      if (err instanceof BacktestRefused) console.warn("[backtest] " + err.message);
      throw err;
    }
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

// Balance history: records paper/live balance snapshots; reads only, never places or changes orders.
startBalanceSnapshotJob(prisma, (workspaceId) => getMarketData(prisma, workspaceId, { allowMock: false }));

console.log("[worker] listening on queues: ingestion, backtest, execution, signal, reconcile, scheduler");

import type { PrismaClient } from "@alphabot/db";
import { usEquityMarketClock } from "@alphabot/core-domain";
import type { Queue } from "bullmq";
import { OPEN_ORDER_STATUSES } from "./lib/state.js";

const TICK_INTERVAL_MIN = Number(process.env.TICK_INTERVAL_MINUTES ?? 15);
const RECONCILE_OPEN_S = 30;
const RECONCILE_IDLE_S = 30 * 60;

/** Runs every 30 s: fans out signal ticks for running bots and reconcile passes for broker workspaces. */
export async function processSchedulerFanout(
  prisma: PrismaClient,
  queues: { signal: Queue; reconcile: Queue },
): Promise<{ ticks: number; reconciles: number }> {
  const clock = usEquityMarketClock();
  const now = Date.now();
  let ticks = 0;
  let reconciles = 0;

  // Tick running bots and paused (exit-only) bots; stopped bots remain completely inactive.
  const running = await prisma.botInstance.findMany({ where: { status: { in: ["running", "paused"] } }, include: { workspace: true } });
  for (const bot of running) {
    const paper = bot.workspace.botMode === "paper";
    if (!paper && !clock.isOpen) continue;
    const last = await prisma.botRun.findFirst({
      where: { workspaceId: bot.workspaceId, botInstanceId: bot.id },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    if (last && now - last.createdAt.getTime() < TICK_INTERVAL_MIN * 60_000) continue;
    const bucket = Math.floor(now / (TICK_INTERVAL_MIN * 60_000));
    // Phase 2: unique job per bot instance so concurrent quants all tick.
    await queues.signal.add(
      "tick",
      { workspaceId: bot.workspaceId, botInstanceId: bot.id },
      { jobId: `tick-${bot.id}-${bucket}` },
    );
    ticks++;
  }

  const brokerWorkspaces = await prisma.venueConnection.findMany({
    where: { venueKind: "broker", status: "validated" },
    select: { workspaceId: true },
    distinct: ["workspaceId"],
  });
  for (const { workspaceId } of brokerWorkspaces) {
    const openOrders = await prisma.brokerOrder.count({ where: { workspaceId, status: { in: OPEN_ORDER_STATUSES } } });
    const every = clock.isOpen || openOrders > 0 ? RECONCILE_OPEN_S : RECONCILE_IDLE_S;
    const bucket = Math.floor(now / (every * 1000));
    await queues.reconcile.add("reconcile", { workspaceId }, { jobId: `rec-${workspaceId}-${every}-${bucket}` });
    reconciles++;
  }
  return { ticks, reconciles };
}

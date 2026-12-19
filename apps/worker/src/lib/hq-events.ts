import type { Prisma, PrismaClient } from "@alphabot/db";
import {
  HQ_EVENT_SCHEMA_VERSION,
  type HqEventWriteInput,
} from "@alphabot/core-domain";

export type HqEventEmitter = (event: HqEventWriteInput) => void;

/**
 * Persist an HQ bus event without blocking the trading path.
 * Failures are swallowed — UI/telemetry must never affect order execution.
 */
export function emitHqEvent(prisma: PrismaClient, event: HqEventWriteInput): void {
  void prisma.hqEvent
    .create({
      data: {
        workspaceId: event.workspaceId,
        sessionId: event.sessionId ?? null,
        kind: event.kind,
        stage: event.stage ?? null,
        queueStatus: event.queueStatus ?? null,
        unitId: event.unitId ?? null,
        unitLabel: event.unitLabel ?? null,
        botRunId: event.botRunId ?? null,
        orderIntentId: event.orderIntentId ?? null,
        brokerOrderId: event.brokerOrderId ?? null,
        correlationId: event.correlationId ?? null,
        source: event.source,
        schemaVersion: HQ_EVENT_SCHEMA_VERSION,
        payloadJson: event.payload as Prisma.InputJsonValue,
      },
    })
    .catch((err: unknown) => {
      console.warn("[hq-events] emit failed", err instanceof Error ? err.message : err);
    });
}

/** Map workspace botMode to HQ event source (live Trade API vs paper). */
export function hqSourceFromBotMode(botMode: string): "live" | "paper" {
  return botMode.startsWith("live") ? "live" : "paper";
}

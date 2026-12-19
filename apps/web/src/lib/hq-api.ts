import {
  filterHqEvents,
  generateSyntheticHqSession,
  hqEventKindSchema,
  hqEventSourceSchema,
  hqQueueStatusSchema,
  hqRoomSchema,
  parseHqEventRow,
  type HqEvent,
  type HqEventFilter,
} from "@alphabot/core-domain";

export type HqHistoryQuery = {
  afterSeq?: number;
  limit?: number;
  sessionId?: string | null;
  liveOnly?: boolean;
} & HqEventFilter;

export function parseHqHistorySearchParams(url: URL): HqHistoryQuery {
  const afterRaw = url.searchParams.get("afterSeq");
  const limitRaw = url.searchParams.get("limit");
  const afterSeq = afterRaw != null && afterRaw !== "" ? Number(afterRaw) : undefined;
  const limit = limitRaw != null && limitRaw !== "" ? Number(limitRaw) : undefined;
  const unitId = url.searchParams.get("unitId") ?? undefined;
  const stageRaw = url.searchParams.get("stage");
  const statusRaw = url.searchParams.get("queueStatus");
  const kindRaw = url.searchParams.get("kind");
  const sourceRaw = url.searchParams.get("source");
  const sessionIdParam = url.searchParams.get("sessionId");
  const liveOnly = url.searchParams.get("liveOnly") === "1" || url.searchParams.get("liveOnly") === "true";

  const stage = stageRaw ? hqRoomSchema.safeParse(stageRaw) : null;
  const queueStatus = statusRaw ? hqQueueStatusSchema.safeParse(statusRaw) : null;
  const kind = kindRaw ? hqEventKindSchema.safeParse(kindRaw) : null;
  const source = sourceRaw ? hqEventSourceSchema.safeParse(sourceRaw) : null;

  return {
    afterSeq: Number.isFinite(afterSeq) ? afterSeq : undefined,
    limit: Number.isFinite(limit) ? Math.min(500, Math.max(1, limit!)) : 100,
    unitId,
    stage: stage?.success ? stage.data : undefined,
    queueStatus: queueStatus?.success ? queueStatus.data : undefined,
    kind: kind?.success ? kind.data : undefined,
    source: source?.success ? source.data : undefined,
    sessionId: sessionIdParam === "" ? null : sessionIdParam ?? undefined,
    liveOnly,
  };
}

export function mapHqEventRows(
  rows: Array<{
    id: string;
    seq: bigint | number;
    workspaceId: string;
    sessionId: string | null;
    kind: string;
    stage: string | null;
    queueStatus: string | null;
    unitId: string | null;
    unitLabel: string | null;
    botRunId: string | null;
    orderIntentId: string | null;
    brokerOrderId: string | null;
    correlationId: string | null;
    source: string;
    schemaVersion: number;
    payloadJson: unknown;
    createdAt: Date;
  }>,
): HqEvent[] {
  return rows.map(parseHqEventRow);
}

export function applyHqClientFilters(events: HqEvent[], filter: HqEventFilter): HqEvent[] {
  return filterHqEvents(events, filter);
}

/** Built-in Simulation Lab demo — no DB / broker keys required. */
export function builtInSimSession(seed = 42) {
  return generateSyntheticHqSession({ seed, sessionId: `builtin-${seed}`, workspaceId: "builtin" });
}

export function serializeHqEvents(events: HqEvent[]) {
  return events.map((e) => ({
    ...e,
    seq: e.seq,
  }));
}

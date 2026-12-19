import { z } from "zod";

/** Append-only HQ event bus — schemaVersion bumps when payloads change. */
export const HQ_EVENT_SCHEMA_VERSION = 1 as const;

/** Queue lifecycle for decisions / orders shown in the Current Event Queue panel. */
export const hqQueueStatuses = ["queued", "in_flight", "completed", "rejected"] as const;
export type HqQueueStatus = (typeof hqQueueStatuses)[number];

/** Physical / logical rooms in Ticker House HQ animations. */
export const hqRooms = [
  "quant_desk",
  "risk_boardroom",
  "venue_execution",
  "reconcile_fill",
] as const;
export type HqRoom = (typeof hqRooms)[number];

export const hqEventKinds = [
  "queue_state",
  "decision_trace",
  "room_handoff",
  "broker_telemetry",
] as const;
export type HqEventKind = (typeof hqEventKinds)[number];

/** Live Trade API vs paper/sim — never mix in one session banner. */
export const hqEventSources = ["live", "paper", "simulation"] as const;
export type HqEventSource = (typeof hqEventSources)[number];

export const hqQueueStatusSchema = z.enum(hqQueueStatuses);
export const hqRoomSchema = z.enum(hqRooms);
export const hqEventKindSchema = z.enum(hqEventKinds);
export const hqEventSourceSchema = z.enum(hqEventSources);

export const hqDecisionTracePayloadSchema = z.object({
  unitId: z.string().optional(),
  unitLabel: z.string().optional(),
  quantId: z.string().optional(),
  inputs: z.record(z.unknown()).optional(),
  marketContext: z.record(z.unknown()).optional(),
  thesis: z.string().optional(),
  signal: z.enum(["buy", "sell", "hold"]).optional(),
  confidence: z.number().min(0).max(1).optional(),
  riskVerdict: z.string().optional(),
  policyVerdict: z.string().optional(),
  action: z.string().optional(),
  skipReason: z.string().optional(),
});
export type HqDecisionTracePayload = z.infer<typeof hqDecisionTracePayloadSchema>;

export const hqRoomHandoffPayloadSchema = z.object({
  fromRoom: hqRoomSchema,
  toRoom: hqRoomSchema,
  label: z.string().optional(),
});
export type HqRoomHandoffPayload = z.infer<typeof hqRoomHandoffPayloadSchema>;

export const hqBrokerTelemetryPayloadSchema = z.object({
  adapter: z.string().optional(),
  environment: z.enum(["sandbox", "live", "paper", "mock"]).optional(),
  operation: z.string(),
  status: z.string().optional(),
  latencyMs: z.number().optional(),
  detail: z.string().optional(),
});
export type HqBrokerTelemetryPayload = z.infer<typeof hqBrokerTelemetryPayloadSchema>;

export const hqQueueStatePayloadSchema = z.object({
  status: hqQueueStatusSchema,
  label: z.string().optional(),
  detail: z.string().optional(),
});
export type HqQueueStatePayload = z.infer<typeof hqQueueStatePayloadSchema>;

export const hqEventPayloadSchema = z.union([
  hqQueueStatePayloadSchema,
  hqDecisionTracePayloadSchema,
  hqRoomHandoffPayloadSchema,
  hqBrokerTelemetryPayloadSchema,
]);

/** Canonical event shape persisted / streamed / replayed. */
export const hqEventSchema = z.object({
  schemaVersion: z.literal(HQ_EVENT_SCHEMA_VERSION).default(HQ_EVENT_SCHEMA_VERSION),
  id: z.string(),
  seq: z.number().int().nonnegative(),
  workspaceId: z.string().optional(),
  sessionId: z.string().nullable().optional(),
  kind: hqEventKindSchema,
  stage: hqRoomSchema.nullable().optional(),
  queueStatus: hqQueueStatusSchema.nullable().optional(),
  unitId: z.string().nullable().optional(),
  unitLabel: z.string().nullable().optional(),
  botRunId: z.string().nullable().optional(),
  orderIntentId: z.string().nullable().optional(),
  brokerOrderId: z.string().nullable().optional(),
  correlationId: z.string().nullable().optional(),
  source: hqEventSourceSchema,
  payload: z.record(z.unknown()),
  createdAt: z.string(), // ISO
});
export type HqEvent = z.infer<typeof hqEventSchema>;

export const hqSimSessionMetaSchema = z.object({
  label: z.string(),
  seed: z.number().int(),
  source: z.enum(["synthetic", "recorded"]).default("synthetic"),
  eventCount: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  units: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
});
export type HqSimSessionMeta = z.infer<typeof hqSimSessionMetaSchema>;

export type HqEventFilter = {
  unitId?: string;
  stage?: HqRoom;
  queueStatus?: HqQueueStatus;
  kind?: HqEventKind;
  source?: HqEventSource;
  correlationId?: string;
};

/** Keep the Decision Inspector scannable for ≤20 active quants. */
export function filterHqEvents(events: HqEvent[], filter: HqEventFilter = {}): HqEvent[] {
  return events.filter((e) => {
    if (filter.unitId && e.unitId !== filter.unitId) return false;
    if (filter.stage && e.stage !== filter.stage) return false;
    if (filter.queueStatus && e.queueStatus !== filter.queueStatus) return false;
    if (filter.kind && e.kind !== filter.kind) return false;
    if (filter.source && e.source !== filter.source) return false;
    if (filter.correlationId && e.correlationId !== filter.correlationId) return false;
    return true;
  });
}

export type HqReplayState = {
  index: number;
  playing: boolean;
  speed: number;
  visible: HqEvent[];
};

export const HQ_REPLAY_SPEEDS = [1, 5, 10] as const;
export type HqReplaySpeed = (typeof HQ_REPLAY_SPEEDS)[number];

/**
 * Deterministic replay cursor over a recorded or synthetic event list.
 * `atMs` is elapsed simulation time from the first event.
 */
export function eventsVisibleAt(events: HqEvent[], atMs: number): HqEvent[] {
  if (events.length === 0) return [];
  const t0 = Date.parse(events[0]!.createdAt);
  return events.filter((e) => Date.parse(e.createdAt) - t0 <= atMs);
}

export function stepReplayIndex(events: HqEvent[], index: number, delta: number): number {
  if (events.length === 0) return 0;
  return Math.max(0, Math.min(events.length - 1, index + delta));
}

export function replayDurationMs(events: HqEvent[]): number {
  if (events.length < 2) return 0;
  return Math.max(0, Date.parse(events[events.length - 1]!.createdAt) - Date.parse(events[0]!.createdAt));
}

/** Mulberry32 — deterministic PRNG for synthetic sessions. */
function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

const SYNTH_UNITS = [
  { id: "quant-alpha", label: "Alpha Desk" },
  { id: "quant-bravo", label: "Bravo Desk" },
  { id: "quant-charlie", label: "Charlie Desk" },
] as const;

const SYNTH_SYMBOLS = ["SPLG", "QQQ", "IWM", "AAPL", "MSFT"] as const;

/**
 * Builds a realistic paper/simulation HQ session with queue states, decision traces,
 * room handoffs, and broker telemetry — no live broker keys required.
 */
export function generateSyntheticHqSession(opts: {
  seed?: number;
  workspaceId?: string;
  sessionId?: string;
  startedAt?: string;
  unitCount?: number;
}): { meta: HqSimSessionMeta; events: HqEvent[] } {
  const seed = opts.seed ?? 42;
  const rand = mulberry32(seed);
  const unitCount = Math.min(20, Math.max(1, opts.unitCount ?? 3));
  const units = SYNTH_UNITS.slice(0, unitCount).map((u) => ({ ...u }));
  const sessionId = opts.sessionId ?? `sim-${seed}`;
  const workspaceId = opts.workspaceId ?? "sim-workspace";
  const t0 = Date.parse(opts.startedAt ?? "2026-06-15T14:30:00.000Z");

  const events: HqEvent[] = [];
  let seq = 0;
  let clock = t0;

  const push = (
    partial: Omit<HqEvent, "id" | "seq" | "schemaVersion" | "createdAt" | "workspaceId" | "sessionId" | "source"> & {
      source?: HqEventSource;
    },
  ) => {
    clock += Math.floor(400 + rand() * 1600);
    seq += 1;
    events.push({
      schemaVersion: HQ_EVENT_SCHEMA_VERSION,
      id: `evt-${seed}-${seq}`,
      seq,
      workspaceId,
      sessionId,
      source: partial.source ?? "simulation",
      createdAt: new Date(clock).toISOString(),
      kind: partial.kind,
      stage: partial.stage ?? null,
      queueStatus: partial.queueStatus ?? null,
      unitId: partial.unitId ?? null,
      unitLabel: partial.unitLabel ?? null,
      botRunId: partial.botRunId ?? null,
      orderIntentId: partial.orderIntentId ?? null,
      brokerOrderId: partial.brokerOrderId ?? null,
      correlationId: partial.correlationId ?? null,
      payload: partial.payload,
    });
  };

  for (let i = 0; i < 8; i++) {
    const unit = units[Math.floor(rand() * units.length)]!;
    const symbol = SYNTH_SYMBOLS[Math.floor(rand() * SYNTH_SYMBOLS.length)]!;
    const correlationId = `corr-${seed}-${i + 1}`;
    const botRunId = `run-${seed}-${i + 1}`;
    const orderIntentId = `intent-${seed}-${i + 1}`;
    const signal = rand() > 0.55 ? (rand() > 0.5 ? "buy" : "sell") : "hold";
    const confidence = 0.45 + rand() * 0.5;
    const reject = signal !== "hold" && rand() > 0.82;

    push({
      kind: "decision_trace",
      stage: "quant_desk",
      unitId: unit.id,
      unitLabel: unit.label,
      botRunId,
      correlationId,
      payload: {
        unitId: unit.id,
        unitLabel: unit.label,
        quantId: unit.id,
        marketContext: { symbol, mid: 100 + rand() * 40, sourceBps: 2 + rand() * 8 },
        inputs: { zScore1h: (rand() - 0.5) * 3, sentiment: (rand() - 0.5) * 0.4 },
        thesis: `${unit.label} sees ${signal === "hold" ? "no edge" : signal} on ${symbol}`,
        signal,
        confidence: Number(confidence.toFixed(2)),
        action: signal === "hold" ? "skip" : "propose",
        skipReason: signal === "hold" ? "edge_below_threshold" : undefined,
      } satisfies HqDecisionTracePayload,
    });

    if (signal === "hold") {
      push({
        kind: "queue_state",
        stage: "quant_desk",
        queueStatus: "completed",
        unitId: unit.id,
        unitLabel: unit.label,
        botRunId,
        correlationId,
        payload: { status: "completed", label: `Hold ${symbol}`, detail: "No order intent" },
      });
      continue;
    }

    push({
      kind: "room_handoff",
      stage: "risk_boardroom",
      unitId: unit.id,
      unitLabel: unit.label,
      botRunId,
      correlationId,
      payload: {
        fromRoom: "quant_desk",
        toRoom: "risk_boardroom",
        label: "Signal → Risk / Boardroom",
      } satisfies HqRoomHandoffPayload,
    });

    push({
      kind: "decision_trace",
      stage: "risk_boardroom",
      unitId: unit.id,
      unitLabel: unit.label,
      botRunId,
      correlationId,
      payload: {
        unitId: unit.id,
        unitLabel: unit.label,
        marketContext: { symbol },
        riskVerdict: reject ? "block_budget" : "within_limits",
        policyVerdict: reject ? "BUDGET_EXCEEDED" : "pass",
        confidence: Number(confidence.toFixed(2)),
        action: reject ? "reject" : "approve",
        skipReason: reject ? "BUDGET_EXCEEDED" : undefined,
      } satisfies HqDecisionTracePayload,
    });

    if (reject) {
      push({
        kind: "queue_state",
        stage: "risk_boardroom",
        queueStatus: "rejected",
        unitId: unit.id,
        unitLabel: unit.label,
        botRunId,
        correlationId,
        payload: { status: "rejected", label: `${signal} ${symbol}`, detail: "BUDGET_EXCEEDED" },
      });
      continue;
    }

    push({
      kind: "queue_state",
      stage: "venue_execution",
      queueStatus: "queued",
      unitId: unit.id,
      unitLabel: unit.label,
      botRunId,
      orderIntentId,
      correlationId,
      payload: { status: "queued", label: `${signal} ${symbol}`, detail: "Awaiting execution worker" },
    });

    push({
      kind: "room_handoff",
      stage: "venue_execution",
      unitId: unit.id,
      unitLabel: unit.label,
      botRunId,
      orderIntentId,
      correlationId,
      payload: {
        fromRoom: "risk_boardroom",
        toRoom: "venue_execution",
        label: "Boardroom → Venue / Execution",
      } satisfies HqRoomHandoffPayload,
    });

    push({
      kind: "queue_state",
      stage: "venue_execution",
      queueStatus: "in_flight",
      unitId: unit.id,
      unitLabel: unit.label,
      botRunId,
      orderIntentId,
      correlationId,
      payload: { status: "in_flight", label: `${signal} ${symbol}`, detail: "Paper fill in progress" },
    });

    const brokerOrderId = `bo-${seed}-${i + 1}`;
    push({
      kind: "broker_telemetry",
      stage: "venue_execution",
      unitId: unit.id,
      unitLabel: unit.label,
      botRunId,
      orderIntentId,
      brokerOrderId,
      correlationId,
      payload: {
        adapter: "inprocess",
        environment: "paper",
        operation: "placeOrder",
        status: "accepted",
        latencyMs: Math.floor(20 + rand() * 80),
        detail: "Simulation Lab paper venue (no live keys)",
      } satisfies HqBrokerTelemetryPayload,
    });

    push({
      kind: "room_handoff",
      stage: "reconcile_fill",
      unitId: unit.id,
      unitLabel: unit.label,
      botRunId,
      orderIntentId,
      brokerOrderId,
      correlationId,
      payload: {
        fromRoom: "venue_execution",
        toRoom: "reconcile_fill",
        label: "Venue → Reconcile / Fill",
      } satisfies HqRoomHandoffPayload,
    });

    push({
      kind: "broker_telemetry",
      stage: "reconcile_fill",
      queueStatus: "completed",
      unitId: unit.id,
      unitLabel: unit.label,
      botRunId,
      orderIntentId,
      brokerOrderId,
      correlationId,
      payload: {
        adapter: "inprocess",
        environment: "paper",
        operation: "fill",
        status: "filled",
        latencyMs: Math.floor(5 + rand() * 40),
        detail: `Filled ${symbol} at sim mid`,
      } satisfies HqBrokerTelemetryPayload,
    });

    push({
      kind: "queue_state",
      stage: "reconcile_fill",
      queueStatus: "completed",
      unitId: unit.id,
      unitLabel: unit.label,
      botRunId,
      orderIntentId,
      brokerOrderId,
      correlationId,
      payload: { status: "completed", label: `${signal} ${symbol}`, detail: "Paper fill recorded" },
    });
  }

  const meta: HqSimSessionMeta = {
    label: `Simulation Lab · seed ${seed}`,
    seed,
    source: "synthetic",
    eventCount: events.length,
    durationMs: replayDurationMs(events),
    units,
  };
  return { meta, events };
}

/** Input shape for worker / API writers (id & seq assigned by persistence). */
export type HqEventWriteInput = {
  workspaceId: string;
  sessionId?: string | null;
  kind: HqEventKind;
  stage?: HqRoom | null;
  queueStatus?: HqQueueStatus | null;
  unitId?: string | null;
  unitLabel?: string | null;
  botRunId?: string | null;
  orderIntentId?: string | null;
  brokerOrderId?: string | null;
  correlationId?: string | null;
  source: HqEventSource;
  payload: Record<string, unknown>;
};

export function parseHqEventRow(row: {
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
  createdAt: Date | string;
}): HqEvent {
  return hqEventSchema.parse({
    schemaVersion: row.schemaVersion === HQ_EVENT_SCHEMA_VERSION ? HQ_EVENT_SCHEMA_VERSION : HQ_EVENT_SCHEMA_VERSION,
    id: row.id,
    seq: typeof row.seq === "bigint" ? Number(row.seq) : row.seq,
    workspaceId: row.workspaceId,
    sessionId: row.sessionId,
    kind: row.kind,
    stage: row.stage,
    queueStatus: row.queueStatus,
    unitId: row.unitId,
    unitLabel: row.unitLabel,
    botRunId: row.botRunId,
    orderIntentId: row.orderIntentId,
    brokerOrderId: row.brokerOrderId,
    correlationId: row.correlationId,
    source: row.source,
    payload: (row.payloadJson && typeof row.payloadJson === "object" ? row.payloadJson : {}) as Record<
      string,
      unknown
    >,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : row.createdAt.toISOString(),
  });
}

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HQ_EVENT_SCHEMA_VERSION,
  eventsVisibleAt,
  filterHqEvents,
  generateSyntheticHqSession,
  hqEventSchema,
  parseHqEventRow,
  replayDurationMs,
  stepReplayIndex,
} from "../src/hq-events.js";

test("generateSyntheticHqSession is deterministic for a seed", () => {
  const a = generateSyntheticHqSession({ seed: 7, unitCount: 3 });
  const b = generateSyntheticHqSession({ seed: 7, unitCount: 3 });
  assert.equal(a.meta.eventCount, b.meta.eventCount);
  assert.equal(a.events.length, b.events.length);
  assert.deepEqual(
    a.events.map((e) => e.id),
    b.events.map((e) => e.id),
  );
  assert.ok(a.events.length >= 20);
  assert.equal(a.meta.source, "synthetic");
  assert.ok(a.events.every((e) => e.source === "simulation"));
  assert.ok(a.events.every((e) => e.schemaVersion === HQ_EVENT_SCHEMA_VERSION));
});

test("synthetic session includes queue, decision, handoff, and broker kinds", () => {
  const { events } = generateSyntheticHqSession({ seed: 99 });
  const kinds = new Set(events.map((e) => e.kind));
  assert.ok(kinds.has("queue_state"));
  assert.ok(kinds.has("decision_trace"));
  assert.ok(kinds.has("room_handoff"));
  assert.ok(kinds.has("broker_telemetry"));
  const rooms = new Set(events.map((e) => e.stage).filter(Boolean));
  assert.ok(rooms.has("quant_desk"));
  assert.ok(rooms.has("risk_boardroom"));
  assert.ok(rooms.has("venue_execution"));
  assert.ok(rooms.has("reconcile_fill"));
});

test("filterHqEvents keeps Decision Inspector scannable by unit/stage/status", () => {
  const { events } = generateSyntheticHqSession({ seed: 3 });
  const unitId = events.find((e) => e.unitId)?.unitId;
  assert.ok(unitId);
  const filtered = filterHqEvents(events, { unitId, kind: "decision_trace" });
  assert.ok(filtered.length > 0);
  assert.ok(filtered.every((e) => e.unitId === unitId && e.kind === "decision_trace"));
});

test("replay engine: step, scrub by time, duration", () => {
  const { events } = generateSyntheticHqSession({ seed: 11 });
  assert.equal(stepReplayIndex(events, 0, 1), 1);
  assert.equal(stepReplayIndex(events, events.length - 1, 1), events.length - 1);
  assert.equal(stepReplayIndex(events, 2, -5), 0);
  const dur = replayDurationMs(events);
  assert.ok(dur > 0);
  const mid = eventsVisibleAt(events, dur / 2);
  assert.ok(mid.length > 0);
  assert.ok(mid.length < events.length);
  const all = eventsVisibleAt(events, dur + 1);
  assert.equal(all.length, events.length);
});

test("hqEventSchema and parseHqEventRow round-trip", () => {
  const { events } = generateSyntheticHqSession({ seed: 1 });
  const e = events[0]!;
  const parsed = hqEventSchema.parse(e);
  assert.equal(parsed.id, e.id);
  const fromRow = parseHqEventRow({
    id: e.id,
    seq: BigInt(e.seq),
    workspaceId: e.workspaceId!,
    sessionId: e.sessionId ?? null,
    kind: e.kind,
    stage: e.stage ?? null,
    queueStatus: e.queueStatus ?? null,
    unitId: e.unitId ?? null,
    unitLabel: e.unitLabel ?? null,
    botRunId: e.botRunId ?? null,
    orderIntentId: e.orderIntentId ?? null,
    brokerOrderId: e.brokerOrderId ?? null,
    correlationId: e.correlationId ?? null,
    source: e.source,
    schemaVersion: e.schemaVersion,
    payloadJson: e.payload,
    createdAt: new Date(e.createdAt),
  });
  assert.equal(fromRow.seq, e.seq);
  assert.equal(fromRow.kind, e.kind);
});

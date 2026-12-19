import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyHqClientFilters,
  builtInSimSession,
  parseHqHistorySearchParams,
  serializeHqEvents,
} from "../src/lib/hq-api.js";

test("parseHqHistorySearchParams reads filters and clamps limit", () => {
  const q = parseHqHistorySearchParams(
    new URL(
      "http://localhost/api/v1/hq/events?afterSeq=10&limit=9999&unitId=a1&stage=quant_desk&queueStatus=queued&kind=decision_trace&source=paper&liveOnly=1",
    ),
  );
  assert.equal(q.afterSeq, 10);
  assert.equal(q.limit, 500);
  assert.equal(q.unitId, "a1");
  assert.equal(q.stage, "quant_desk");
  assert.equal(q.queueStatus, "queued");
  assert.equal(q.kind, "decision_trace");
  assert.equal(q.source, "paper");
  assert.equal(q.liveOnly, true);
});

test("parseHqHistorySearchParams ignores invalid enums", () => {
  const q = parseHqHistorySearchParams(
    new URL("http://localhost/api/v1/hq/events?stage=not_a_room&kind=nope"),
  );
  assert.equal(q.stage, undefined);
  assert.equal(q.kind, undefined);
});

test("builtInSimSession and serializeHqEvents feed Simulation Lab without broker keys", () => {
  const built = builtInSimSession(42);
  assert.ok(built.events.length > 0);
  const serialized = serializeHqEvents(built.events);
  assert.equal(serialized.length, built.events.length);
  assert.equal(serialized[0]!.source, "simulation");
  const filtered = applyHqClientFilters(built.events, { kind: "room_handoff" });
  assert.ok(filtered.every((e) => e.kind === "room_handoff"));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { emitHqEvent, hqSourceFromBotMode } from "../src/lib/hq-events.js";

test("hqSourceFromBotMode maps live* to live and everything else to paper", () => {
  assert.equal(hqSourceFromBotMode("paper"), "paper");
  assert.equal(hqSourceFromBotMode("live_shadow"), "live");
  assert.equal(hqSourceFromBotMode("live_limited"), "live");
  assert.equal(hqSourceFromBotMode("live_full"), "live");
});

test("emitHqEvent never awaits and swallows create failures", async () => {
  let created = 0;
  const prisma = {
    hqEvent: {
      create: async () => {
        created += 1;
        throw new Error("db down");
      },
    },
  };
  // Must return immediately without throwing.
  emitHqEvent(prisma as never, {
    workspaceId: "ws-1",
    kind: "queue_state",
    source: "paper",
    queueStatus: "queued",
    payload: { status: "queued" },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(created, 1);
});

test("emitHqEvent passes structured fields to prisma create", async () => {
  const rows: unknown[] = [];
  const prisma = {
    hqEvent: {
      create: async (args: { data: unknown }) => {
        rows.push(args.data);
        return { id: "e1" };
      },
    },
  };
  emitHqEvent(prisma as never, {
    workspaceId: "ws-1",
    kind: "decision_trace",
    stage: "quant_desk",
    unitId: "a1",
    unitLabel: "Alpha",
    botRunId: "run-1",
    correlationId: "run-1",
    source: "paper",
    payload: { thesis: "mean reversion" },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(rows.length, 1);
  const data = rows[0] as Record<string, unknown>;
  assert.equal(data.workspaceId, "ws-1");
  assert.equal(data.kind, "decision_trace");
  assert.equal(data.stage, "quant_desk");
  assert.equal(data.source, "paper");
  assert.deepEqual(data.payloadJson, { thesis: "mean reversion" });
});

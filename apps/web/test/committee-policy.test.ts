import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateBoardImmediateApply } from "../src/lib/committee-policy";

test("board can apply pause immediately", () => {
  const res = evaluateBoardImmediateApply({ kind: "pause" });
  assert.equal(res.allowed, true);
});

test("board can apply strict reduce_notional immediately (explicit or 50% default without flooring above current)", () => {
  const explicit = evaluateBoardImmediateApply({
    kind: "reduce_notional",
    currentMaxNotionalUsd: 40,
    requestedMaxNotionalUsd: 25,
  });
  assert.deepEqual(explicit, { allowed: true, nextNotionalUsd: 25 });

  const defaultHalf = evaluateBoardImmediateApply({
    kind: "reduce_notional",
    currentMaxNotionalUsd: 40,
    requestedMaxNotionalUsd: null,
  });
  assert.deepEqual(defaultHalf, { allowed: true, nextNotionalUsd: 20 });
});

test("board resume and size increase/no-op are refused immediate apply and stay pending", () => {
  const resume = evaluateBoardImmediateApply({ kind: "resume" });
  assert.equal(resume.allowed, false);

  const increase = evaluateBoardImmediateApply({
    kind: "reduce_notional",
    currentMaxNotionalUsd: 40,
    requestedMaxNotionalUsd: 60,
  });
  assert.equal(increase.allowed, false);

  const same = evaluateBoardImmediateApply({
    kind: "reduce_notional",
    currentMaxNotionalUsd: 40,
    requestedMaxNotionalUsd: 40,
  });
  assert.equal(same.allowed, false);

  const missingCurrent = evaluateBoardImmediateApply({
    kind: "reduce_notional",
    currentMaxNotionalUsd: null,
    requestedMaxNotionalUsd: 20,
  });
  assert.equal(missingCurrent.allowed, false);

  const note = evaluateBoardImmediateApply({ kind: "note" });
  assert.equal(note.allowed, false);
});

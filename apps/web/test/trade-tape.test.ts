import { test } from "node:test";
import assert from "node:assert/strict";
import { TapeSendTracker, formatTapePnlPct, roundHalfUp, tapePnlPct } from "../src/lib/trade-tape";

test("tape: first update is sent even when the tape is empty", () => {
  const t = new TapeSendTracker();
  assert.equal(t.shouldSend(""), true, "empty first snapshot must be sent");
  assert.equal(t.shouldSend(""), false, "unchanged snapshot pings");
  assert.equal(t.shouldSend("a:1"), true);
  assert.equal(t.shouldSend("a:1"), false);
});

test("tape: first update is sent when rows already exist", () => {
  const t = new TapeSendTracker();
  assert.equal(t.shouldSend("a:1|b:2"), true);
});

test("tape: percent is rounded half-up to 2 decimals, including negatives", () => {
  assert.equal(tapePnlPct(1.005, 100), 1.01);
  assert.equal(tapePnlPct(-1.005, 100), -1.01);
  assert.equal(tapePnlPct(0.125, 10), 1.25);
  assert.equal(tapePnlPct(1, 3), 33.33);
  assert.equal(tapePnlPct(2, 3), 66.67);
  assert.equal(roundHalfUp(2.675, 2), 2.68);
});

test("tape: percent is null when it cannot be computed", () => {
  assert.equal(tapePnlPct(1, 0), null);
  assert.equal(tapePnlPct(1, null), null);
  assert.equal(tapePnlPct(null, 10), null);
  assert.equal(tapePnlPct(Number.NaN, 10), null);
  assert.equal(formatTapePnlPct(null), "—");
  assert.equal(formatTapePnlPct(1.5), "+1.50%");
  assert.equal(formatTapePnlPct(-0.4), "-0.40%");
});

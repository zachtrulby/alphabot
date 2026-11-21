import { test } from "node:test";
import assert from "node:assert/strict";
import { usEquityMarketClock } from "../src/market-clock.js";

test("open mid-session on a normal weekday (EDT)", () => {
  const c = usEquityMarketClock(new Date("2026-10-27T15:00:00Z")); // Tue 11:00 ET
  assert.equal(c.isOpen, true);
  assert.equal(c.minutesToClose, 300);
  assert.equal(c.minutesSinceOpen, 90);
});

test("closed before open, on weekends and holidays", () => {
  assert.equal(usEquityMarketClock(new Date("2026-10-27T13:00:00Z")).isOpen, false); // 9:00 ET
  assert.equal(usEquityMarketClock(new Date("2026-10-25T15:00:00Z")).isOpen, false); // Sunday
  assert.equal(usEquityMarketClock(new Date("2026-11-26T16:00:00Z")).isOpen, false); // Thanksgiving
});

test("early close day after Thanksgiving (EST)", () => {
  const c = usEquityMarketClock(new Date("2026-11-27T17:30:00Z")); // 12:30 ET
  assert.equal(c.isOpen, true);
  assert.equal(c.minutesToClose, 30);
  assert.equal(usEquityMarketClock(new Date("2026-11-27T18:30:00Z")).isOpen, false);
});

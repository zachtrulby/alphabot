import { test } from "node:test";
import assert from "node:assert/strict";
import { clearChartCache, isMockSourceId, loadChartBars, normalizeBars } from "../src/lib/chart-bars";

const bar = (ts: number, close: number) => ({ ts, open: close, high: close + 1, low: close - 1, close, volume: 10 });
const T0 = Date.UTC(2026, 11, 21, 15, 0);

test("chart: returns real feed bars, oldest first, and never invents bars", async () => {
  clearChartCache();
  let calls = 0;
  const res = await loadChartBars({
    workspaceId: "ws-a",
    symbol: "F",
    timeframe: "1h",
    limit: 120,
    resolveSource: async () => ({
      id: "alpaca-iex",
      getBars: async () => {
        calls++;
        return [bar(T0 + 3_600_000, 11), bar(T0, 10)];
      },
    }),
  });
  assert.equal(res.status, "ok");
  assert.equal(res.source, "alpaca-iex");
  assert.deepEqual(res.bars.map((b) => b.close), [10, 11]);
  assert.equal(calls, 1);
});

test("chart: short cache serves repeat requests, keyed per workspace", async () => {
  clearChartCache();
  let calls = 0;
  const src = async () => ({
    id: "alpaca-iex",
    getBars: async () => {
      calls++;
      return [bar(T0, 10)];
    },
  });
  const base = { symbol: "F", timeframe: "1h", limit: 120, resolveSource: src, now: 1_000_000 };
  await loadChartBars({ ...base, workspaceId: "ws-a" });
  const second = await loadChartBars({ ...base, workspaceId: "ws-a", now: 1_005_000 });
  assert.equal(second.cached, true);
  assert.equal(calls, 1);
  await loadChartBars({ ...base, workspaceId: "ws-b", now: 1_005_000 });
  assert.equal(calls, 2, "another workspace must not read the first workspace's cache");
  const later = await loadChartBars({ ...base, workspaceId: "ws-a", now: 1_000_000 + 15_001 });
  assert.equal(later.cached, false);
  assert.equal(calls, 3);
});

test("chart: no real feed (null or mock) is unavailable with no bars", async () => {
  clearChartCache();
  const none = await loadChartBars({ workspaceId: "w", symbol: "F", timeframe: "1h", limit: 120, resolveSource: async () => null });
  assert.equal(none.status, "unavailable");
  assert.deepEqual(none.bars, []);
  clearChartCache();
  const mock = await loadChartBars({
    workspaceId: "w",
    symbol: "F",
    timeframe: "1h",
    limit: 120,
    resolveSource: async () => ({ id: "mock", getBars: async () => [bar(T0, 99)] }),
  });
  assert.equal(mock.status, "unavailable");
  assert.deepEqual(mock.bars, []);
  assert.equal(isMockSourceId("composite(mock)"), true);
  assert.equal(isMockSourceId("composite(alpaca-iex,tiingo-iex)"), false);
});

test("chart: feed failure is unavailable; empty feed answer is empty", async () => {
  clearChartCache();
  const failed = await loadChartBars({
    workspaceId: "w",
    symbol: "F",
    timeframe: "1h",
    limit: 120,
    resolveSource: async () => ({
      id: "alpaca-iex",
      getBars: async () => {
        throw new Error("boom");
      },
    }),
  });
  assert.equal(failed.status, "unavailable");
  assert.deepEqual(failed.bars, []);
  const empty = await loadChartBars({
    workspaceId: "w",
    symbol: "F",
    timeframe: "1h",
    limit: 120,
    resolveSource: async () => ({ id: "alpaca-iex", getBars: async () => [] }),
  });
  assert.equal(empty.status, "empty");
  assert.deepEqual(empty.bars, []);
});

test("chart: drops malformed bars and trims to limit", () => {
  const raw = [bar(T0, 10), { ...bar(T0 + 1, 10), close: Number.NaN }, bar(T0 + 2, 12), bar(T0 + 3, 13)];
  const out = normalizeBars(raw, 2);
  assert.deepEqual(out.map((b) => b.close), [12, 13]);
});

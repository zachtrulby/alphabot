import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FLOOR_SCAN_STALE_MS,
  buildLiveScanFromRun,
  formatScanAge,
  isFloorLedgerRow,
  latestRunByAgent,
  mergeTapePeekWithLiveScan,
} from "../src/lib/floor-live-scan.js";

test("isFloorLedgerRow keeps buys/sells; holds only when MTM ≠ 0", () => {
  assert.equal(isFloorLedgerRow("buy", 0), true);
  assert.equal(isFloorLedgerRow("sell", -1.2), true);
  assert.equal(isFloorLedgerRow("hold", 0), false);
  assert.equal(isFloorLedgerRow("hold", 0.05), true);
});

test("buildLiveScanFromRun surfaces HOLD and quote errors", () => {
  const hold = buildLiveScanFromRun(
    {
      id: "r1",
      agentId: "a1",
      symbol: "SOFI",
      status: "completed",
      createdAt: new Date(),
      completedAt: new Date(),
      cards: [
        {
          id: "c1",
          cardType: "Signal",
          title: "HOLD",
          summary: "No setup (z=0.12)",
          createdAt: new Date(),
        },
      ],
    },
    Date.now(),
  );
  assert.ok(hold);
  assert.equal(hold!.kind, "hold");
  assert.equal(hold!.symbol, "SOFI");
  assert.match(hold!.detail ?? "", /No setup/);

  const err = buildLiveScanFromRun(
    {
      id: "r2",
      agentId: "a1",
      symbol: "BTC/USDT",
      status: "rejected",
      createdAt: new Date(),
      completedAt: new Date(),
      cards: [
        {
          id: "c2",
          cardType: "ErrorOrReject",
          title: "No quote · BTC/USDT",
          summary: "HTTP 400 invalid symbol",
          createdAt: new Date(),
        },
      ],
    },
    Date.now(),
  );
  assert.ok(err);
  assert.equal(err!.kind, "error");
  assert.match(err!.title, /No quote/);
});

test("mergeTapePeekWithLiveScan prefers fresh HOLD over empty ledger", () => {
  const scan = buildLiveScanFromRun(
    {
      id: "r1",
      agentId: "a1",
      symbol: "F",
      status: "completed",
      createdAt: new Date(),
      completedAt: new Date(),
      cards: [
        { id: "c1", cardType: "Signal", title: "HOLD", summary: "No setup", createdAt: new Date() },
      ],
    },
    Date.now(),
  );
  const peek = mergeTapePeekWithLiveScan([], scan);
  assert.equal(peek.length, 1);
  assert.equal(peek[0]!.side, "hold");
  assert.equal(peek[0]!.live, true);

  const stale = mergeTapePeekWithLiveScan([], {
    ...scan!,
    stale: true,
    at: new Date(Date.now() - FLOOR_SCAN_STALE_MS - 1_000).toISOString(),
  });
  assert.equal(stale.length, 0);
});

test("latestRunByAgent keeps first (newest) run per agent", () => {
  const map = latestRunByAgent([
    {
      id: "new",
      agentId: "a1",
      symbol: "F",
      status: "completed",
      createdAt: new Date(),
      completedAt: null,
      cards: [],
    },
    {
      id: "old",
      agentId: "a1",
      symbol: "T",
      status: "completed",
      createdAt: new Date(Date.now() - 60_000),
      completedAt: null,
      cards: [],
    },
  ]);
  assert.equal(map.get("a1")?.id, "new");
});

test("formatScanAge returns relative labels", () => {
  const now = Date.now();
  assert.equal(formatScanAge(new Date(now - 12_000).toISOString(), now), "12s ago");
  assert.equal(formatScanAge(new Date(now - 120_000).toISOString(), now), "2m ago");
});

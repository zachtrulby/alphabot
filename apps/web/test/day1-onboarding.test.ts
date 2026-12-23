import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CRO_RISK_POSTURES,
  FUNDAMENTALS_GROUP,
  createDefaultDay1State,
  deployFundamentalsGroup,
  isMarketplaceScoutMode,
  marketplaceDayStage,
  markKillSwitchDryRunDone,
  maybeCompleteDay1,
  parseDay1State,
  signFirmCharter,
} from "../src/lib/day1-onboarding.js";
import {
  buildPathToFirstLiveTrade,
  countPreflightGates,
  liveReadinessPillLabel,
  pathGatesDoneCount,
} from "../src/lib/path-to-first-live-trade.js";
import {
  buildProvenanceAuditStamp,
  isSafeReturnHeadline,
} from "../src/lib/provenance-audit-stamp.js";

test("Day-1 default state is incomplete with $100 starter cash", () => {
  const s = createDefaultDay1State("ws-1");
  assert.equal(s.version, 1);
  assert.equal(s.completed, false);
  assert.equal(s.startingBudgetUsd, 100);
  assert.equal(s.charterSigned, false);
  assert.equal(s.fundamentalsDeployed, false);
});

test("parseDay1State rejects foreign workspace and bad version", () => {
  const badWs = parseDay1State({ version: 1, workspaceId: "other" }, "ws-1");
  assert.equal(badWs.workspaceId, "ws-1");
  assert.equal(badWs.charterSigned, false);

  const badVer = parseDay1State({ version: 2, workspaceId: "ws-1", charterSigned: true }, "ws-1");
  assert.equal(badVer.charterSigned, false);
});

test("signFirmCharter + deployFundamentalsGroup advance Day-1", () => {
  let s = createDefaultDay1State("ws-1");
  s = signFirmCharter(s, { firmName: "Atlas Desk", croPosture: "conservative" });
  assert.equal(s.charterSigned, true);
  assert.equal(s.firmName, "Atlas Desk");
  assert.equal(s.croPosture, "conservative");
  assert.equal(CRO_RISK_POSTURES.conservative.dayStopUsd, 5);

  s = deployFundamentalsGroup(s);
  assert.equal(s.fundamentalsDeployed, true);
  assert.equal(s.deployedMemberIds.length, FUNDAMENTALS_GROUP.length);
  assert.ok(FUNDAMENTALS_GROUP.some((m) => m.archetype === "specialist"));
  assert.ok(FUNDAMENTALS_GROUP.some((m) => m.archetype === "sector_scout"));
});

test("marketplaceDayStage + Scout Mode honor demo sandbox unlock", () => {
  let s = createDefaultDay1State("ws-1");
  assert.equal(marketplaceDayStage(s), 1);
  assert.equal(isMarketplaceScoutMode({ day1: s, demoSandbox: false }), true);
  assert.equal(isMarketplaceScoutMode({ day1: s, demoSandbox: true }), false);

  s = signFirmCharter(s, { firmName: "Atlas", croPosture: "standard" });
  s = deployFundamentalsGroup(s);
  assert.equal(marketplaceDayStage(s), 2);
  assert.equal(isMarketplaceScoutMode({ day1: s, demoSandbox: false }), true);

  s = maybeCompleteDay1(markKillSwitchDryRunDone(s));
  assert.equal(s.completed, true);
  assert.equal(marketplaceDayStage(s), 3);
  assert.equal(isMarketplaceScoutMode({ day1: s, demoSandbox: false }), false);
});

test("Path to First Live Trade builds 5 linear gates", () => {
  let day1 = createDefaultDay1State("ws-1");
  let gates = buildPathToFirstLiveTrade({ day1, paperSoakProgress: 0 });
  assert.equal(gates.length, 5);
  assert.equal(gates[0]!.status, "active");
  assert.equal(pathGatesDoneCount(gates), 0);

  day1 = signFirmCharter(day1, { firmName: "Atlas", croPosture: "standard" });
  day1 = deployFundamentalsGroup(day1);
  gates = buildPathToFirstLiveTrade({
    day1,
    paperSoakProgress: 0.4,
    liveReadiness: {
      ready: false,
      items: [
        { code: "BROKER", ok: false, label: "Broker" },
        { code: "PAPER_HIT_RATE", ok: false, label: "Paper" },
        { code: "LOSS_LIMIT", ok: true, label: "Loss" },
        { code: "MARKET_DATA", ok: true, label: "Data" },
        { code: "BUDGET", ok: true, label: "Budget" },
      ],
    },
  });
  assert.equal(gates[0]!.status, "done");
  assert.equal(gates[1]!.status, "done");
  assert.equal(gates[2]!.status, "active");
  assert.equal(gates[2]!.id, "paper_soak");
  assert.ok((gates[2]!.progress ?? 0) > 0);
  assert.equal(gates[3]!.cta, "Connect in parallel →");

  const { passed, total } = countPreflightGates({
    ready: false,
    items: [
      { code: "A", ok: true, label: "A" },
      { code: "B", ok: false, label: "B" },
    ],
  });
  assert.equal(passed, 1);
  assert.equal(total, 2);

  assert.match(
    liveReadinessPillLabel({ botMode: "paper", liveReadiness: { ready: false, items: [{ code: "A", ok: true, label: "A" }] } }),
    /Paper Mode · 1\/1/,
  );
  assert.equal(
    liveReadinessPillLabel({ botMode: "live_limited", killSwitch: false, liveReadiness: { ready: true, items: [] } }),
    "Live Guardrailed",
  );
});

test("Provenance Audit Stamp never headlines return without DD + OOS", () => {
  const stamp = buildProvenanceAuditStamp({
    hitRate: 0.62,
    tradeCount: 40,
    profitUsd: 120,
    maxDrawdownPct: 7.5,
    marketplaceEligible: true,
    oosExpectancy: 1.2,
    isExpectancy: 1.5,
    cleanFeed: true,
    t1Hygiene: true,
  });
  assert.match(stamp.summaryLine, /DD/);
  assert.match(stamp.summaryLine, /OOS/);
  assert.equal(stamp.cues.length, 4);
  assert.ok(stamp.cues.some((c) => c.id === "cue-oos-survival"));
  assert.ok(stamp.cues.some((c) => c.id === "cue-execution-fidelity"));
  assert.equal(isSafeReturnHeadline({ hasReturn: true, hasDrawdown: true, hasOosSurvival: true }), true);
  assert.equal(isSafeReturnHeadline({ hasReturn: true, hasDrawdown: false, hasOosSurvival: true }), false);
  assert.equal(isSafeReturnHeadline({ hasReturn: true, hasDrawdown: true, hasOosSurvival: false }), false);
});

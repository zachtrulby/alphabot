/**
 * Path to First Live Trade — 5-gate progress helpers (display only).
 * Does NOT alter live-preflight, PAPER_HIT_RATE, lossLimitUsd, or settledCashUsd guards.
 */

import type { Day1OnboardingState } from "./day1-onboarding";
import { CRO_RISK_POSTURES } from "./day1-onboarding";

export type LiveGateStatus = "done" | "active" | "todo";

export type PathGateId =
  | "risk_charter"
  | "fundamentals_live"
  | "paper_soak"
  | "webull_funded"
  | "cro_signoff";

export type PathGate = {
  id: PathGateId;
  label: string;
  status: LiveGateStatus;
  /** Optional progress 0–1 for the active soak gate. */
  progress?: number;
  /** Inline CTA hint for parallel connect. */
  cta?: string;
};

export type LiveReadinessLite = {
  ready: boolean;
  items: { code: string; ok: boolean; label: string; detail?: string }[];
};

export type PathToFirstLiveInput = {
  day1: Day1OnboardingState;
  /** Workspace live readiness checklist (read-only). */
  liveReadiness?: LiveReadinessLite | null;
  /**
   * Paper soak proof progress 0–1 from PAPER_HIT_RATE / clean sessions.
   * Display-only; does not retune the gate.
   */
  paperSoakProgress?: number;
  /** Settled cash USD when known (Webull). */
  settledCashUsd?: number | null;
  /** Bot mode for pill copy. */
  botMode?: string;
};

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function itemOk(readiness: LiveReadinessLite | null | undefined, code: string): boolean {
  return Boolean(readiness?.items.find((i) => i.code === code)?.ok);
}

/** Count of preflight gates currently green (for header pill). */
export function countPreflightGates(readiness: LiveReadinessLite | null | undefined): {
  passed: number;
  total: number;
} {
  const items = readiness?.items ?? [];
  const total = items.length > 0 ? items.length : 5;
  const passed = items.filter((i) => i.ok).length;
  return { passed, total };
}

/** Header status pill label for Live Readiness. */
export function liveReadinessPillLabel(input: {
  botMode?: string;
  killSwitch?: boolean;
  liveReadiness?: LiveReadinessLite | null;
}): string {
  const mode = input.botMode ?? "paper";
  const live = mode === "live_limited" || mode === "live_full";
  if (input.killSwitch) return "Kill Switch ON";
  if (live && input.liveReadiness?.ready) return "Live Guardrailed";
  if (live) return "Live · Preflight incomplete";
  const { passed, total } = countPreflightGates(input.liveReadiness);
  return `Paper Mode · ${passed}/${total} Preflight Gates`;
}

/**
 * Build the pinned 5-gate Path to First Live Trade bar.
 * Gate order is linear; first incomplete gate is `active`.
 */
export function buildPathToFirstLiveTrade(input: PathToFirstLiveInput): PathGate[] {
  const soak = clamp01(input.paperSoakProgress ?? 0);
  const brokerOk = itemOk(input.liveReadiness, "BROKER") || itemOk(input.liveReadiness, "LIVE_BROKER");
  const funded =
    brokerOk &&
    (input.settledCashUsd == null || input.settledCashUsd >= 100);
  const paperProofOk = itemOk(input.liveReadiness, "PAPER_HIT_RATE");
  const croReady = Boolean(input.liveReadiness?.ready) || paperProofOk;

  const raw: { id: PathGateId; label: string; done: boolean; progress?: number; cta?: string }[] = [
    {
      id: "risk_charter",
      label: "Risk Charter & Hard Stops Set",
      done: input.day1.charterSigned,
    },
    {
      id: "fundamentals_live",
      label: "Fundamentals Group Live on Clean Data",
      done: input.day1.fundamentalsDeployed,
    },
    {
      id: "paper_soak",
      label: "Paper Soak Proof",
      done: paperProofOk || soak >= 1,
      progress: paperProofOk ? 1 : soak,
    },
    {
      id: "webull_funded",
      label: "Webull Cash Connected & Funded ($100+ settled)",
      done: funded,
      cta: "Connect in parallel →",
    },
    {
      id: "cro_signoff",
      label: "CRO Sign-Off (live-preflight green → Arm First Live Trade)",
      done: croReady && funded && (paperProofOk || soak >= 1),
    },
  ];

  let foundActive = false;
  return raw.map((g) => {
    if (g.done) return { id: g.id, label: g.label, status: "done" as const, progress: g.progress, cta: g.cta };
    if (!foundActive) {
      foundActive = true;
      return { id: g.id, label: g.label, status: "active" as const, progress: g.progress, cta: g.cta };
    }
    return { id: g.id, label: g.label, status: "todo" as const, progress: g.progress, cta: g.cta };
  });
}

export function pathGatesDoneCount(gates: PathGate[]): number {
  return gates.filter((g) => g.status === "done").length;
}

/** CRO brief banner copy for Floor after Day-1 deploy. */
export function floorCroBrief(day1: Day1OnboardingState): string {
  const posture = CRO_RISK_POSTURES[day1.croPosture];
  const firm = day1.firmName.trim() || "Your firm";
  return `${firm} desk is running on live US market data in Budget-Matched Paper Mode ($100 simulated T+1 cash). Real firms prove their quants before risking capital—and your Webull connection approves in parallel. CRO posture: ${posture.blurb}.`;
}

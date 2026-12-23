"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import {
  loadDay1State,
  markKillSwitchDryRunDone,
  maybeCompleteDay1,
  resetDay1State,
  type Day1OnboardingState,
} from "@/lib/day1-onboarding";
import { Day1OnboardingWizard } from "../components/day1-onboarding-wizard";
import { KillSwitchDryRun } from "../components/kill-switch-dry-run";

/**
 * Day-1 onboarding used to live on the Floor page. The Floor page is now the Trading HQ
 * overview, so the same overlays run here and behave as before.
 */
export function HqDay1Overlays() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [day1, setDay1] = useState<Day1OnboardingState | null>(null);
  const [showWizard, setShowWizard] = useState(false);
  const [showKillDryRun, setShowKillDryRun] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const w = await api<{ workspaceId: string; tradingBudgetUsd?: number | null }>("/api/v1/workspace");
      if (!w.ok || cancelled) return;
      setWorkspaceId(w.body.workspaceId);
      if (searchParams?.get("day1") === "replay") {
        setDay1(resetDay1State(w.body.workspaceId));
        setShowWizard(true);
        setShowKillDryRun(false);
        router.replace("/dashboard/floor");
        return;
      }
      const state = loadDay1State(w.body.workspaceId);
      setDay1(state);
      if (!state.charterSigned || !state.fundamentalsDeployed) {
        setShowWizard(true);
      } else {
        setShowWizard(false);
        if (!state.killSwitchDryRunDone) setShowKillDryRun(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router, searchParams]);

  if (!day1) return null;
  return (
    <>
      <Day1OnboardingWizard
        open={showWizard}
        state={day1}
        onChange={setDay1}
        onDeployed={(next) => {
          setDay1(next);
          setShowWizard(false);
          setShowKillDryRun(!next.killSwitchDryRunDone);
        }}
      />
      <KillSwitchDryRun
        open={showKillDryRun && !showWizard}
        onComplete={() => {
          if (!workspaceId) return;
          setDay1(maybeCompleteDay1(markKillSwitchDryRunDone(day1)));
          setShowKillDryRun(false);
        }}
        onSkip={() => {
          setDay1(maybeCompleteDay1(markKillSwitchDryRunDone(day1)));
          setShowKillDryRun(false);
        }}
      />
    </>
  );
}


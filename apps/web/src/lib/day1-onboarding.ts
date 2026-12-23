/**
 * Day-1 Fundamentals Group onboarding — workspace-keyed localStorage only.
 * ZERO Prisma migrations / DB schema changes.
 */

export const DAY1_STORAGE_PREFIX = "alphabot.day1.v1";

export type CroRiskPosture = "conservative" | "standard" | "aggressive";

export type FundamentalsArchetype = "specialist" | "sector_scout";

export type FundamentalsMember = {
  id: string;
  displayName: string;
  archetype: FundamentalsArchetype;
  /** Plain-English mandate — no strategy knobs. */
  mandate: string;
  symbols: string[];
  /** Out-of-sample survival ratio (display). */
  oosSurvivalRatio: number;
  /** Max drawdown % (display). */
  maxDrawdownPct: number;
};

export type Day1OnboardingState = {
  version: 1;
  workspaceId: string;
  /** Wizard finished (charter + deploy + first Floor arrival). */
  completed: boolean;
  firmName: string;
  /** Always $100 starter cash for Day-1 — whole shares · T+1 · no margin. */
  startingBudgetUsd: 100;
  croPosture: CroRiskPosture;
  /** Step 1 charter signed. */
  charterSigned: boolean;
  /** Fundamentals Group deployed to paper Floor. */
  fundamentalsDeployed: boolean;
  /** Deployed member ids (avatar seeds). */
  deployedMemberIds: string[];
  /** Kill-switch Pause → Resume dry-run completed once. */
  killSwitchDryRunDone: boolean;
  /** ISO timestamp when Day-1 completed. */
  completedAt: string | null;
  updatedAt: string;
};

/** CRO postures expressed in real dollars for $100 starter cash. */
export const CRO_RISK_POSTURES: Record<
  CroRiskPosture,
  { label: string; dayStopUsd: number; firmKillUsd: number; blurb: string }
> = {
  conservative: {
    label: "Conservative",
    dayStopUsd: 5,
    firmKillUsd: 15,
    blurb: "−$5/day stop · −$15 firm kill switch",
  },
  standard: {
    label: "Standard",
    dayStopUsd: 8,
    firmKillUsd: 20,
    blurb: "−$8/day stop · −$20 firm kill switch",
  },
  aggressive: {
    label: "Aggressive",
    dayStopUsd: 12,
    firmKillUsd: 30,
    blurb: "−$12/day stop · −$30 firm kill switch",
  },
};

/** Curated $100 whole-share T+1 Fundamentals Group starter pod. */
export const FUNDAMENTALS_GROUP: readonly FundamentalsMember[] = [
  {
    id: "fg-specialist-intc",
    displayName: "Intel Sentinel",
    archetype: "specialist",
    mandate: "Specialist desk on one liquid sub-$30 name — whole shares only, patient entries.",
    symbols: ["INTC"],
    oosSurvivalRatio: 0.82,
    maxDrawdownPct: 6.4,
  },
  {
    id: "fg-scout-chip",
    displayName: "Chip Sector Scout",
    archetype: "sector_scout",
    mandate: "Sector Scout watching 4 cheap liquid chip names — rotates whole shares as cash settles.",
    symbols: ["INTC", "MU", "AMD", "SOFI"],
    oosSurvivalRatio: 0.74,
    maxDrawdownPct: 8.1,
  },
  {
    id: "fg-scout-liquid",
    displayName: "Liquid Value Scout",
    archetype: "sector_scout",
    mandate: "Sector Scout on 3–5 sub-$25 liquid names — T+1 cash hygiene first, no margin.",
    symbols: ["F", "BAC", "PFE", "KO", "T"],
    oosSurvivalRatio: 0.71,
    maxDrawdownPct: 7.2,
  },
] as const;

export function day1StorageKey(workspaceId: string): string {
  return `${DAY1_STORAGE_PREFIX}:${workspaceId}`;
}

export function createDefaultDay1State(workspaceId: string): Day1OnboardingState {
  return {
    version: 1,
    workspaceId,
    completed: false,
    firmName: "",
    startingBudgetUsd: 100,
    croPosture: "standard",
    charterSigned: false,
    fundamentalsDeployed: false,
    deployedMemberIds: [],
    killSwitchDryRunDone: false,
    completedAt: null,
    updatedAt: new Date(0).toISOString(),
  };
}

export function parseDay1State(raw: unknown, workspaceId: string): Day1OnboardingState {
  const fallback = createDefaultDay1State(workspaceId);
  if (!raw || typeof raw !== "object") return fallback;
  const o = raw as Partial<Day1OnboardingState>;
  if (o.workspaceId != null && o.workspaceId !== workspaceId) return fallback;
  if (o.version !== 1) return fallback;
  const posture: CroRiskPosture =
    o.croPosture === "conservative" || o.croPosture === "aggressive" || o.croPosture === "standard"
      ? o.croPosture
      : "standard";
  return {
    version: 1,
    workspaceId,
    completed: Boolean(o.completed),
    firmName: typeof o.firmName === "string" ? o.firmName.slice(0, 64) : "",
    startingBudgetUsd: 100,
    croPosture: posture,
    charterSigned: Boolean(o.charterSigned),
    fundamentalsDeployed: Boolean(o.fundamentalsDeployed),
    deployedMemberIds: Array.isArray(o.deployedMemberIds)
      ? o.deployedMemberIds.filter((id): id is string => typeof id === "string").slice(0, 8)
      : [],
    killSwitchDryRunDone: Boolean(o.killSwitchDryRunDone),
    completedAt: typeof o.completedAt === "string" ? o.completedAt : null,
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : fallback.updatedAt,
  };
}

type BrowserStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

function storage(): BrowserStorage | null {
  try {
    const g = globalThis as { localStorage?: BrowserStorage };
    return g.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadDay1State(workspaceId: string): Day1OnboardingState {
  const store = storage();
  if (!store) return createDefaultDay1State(workspaceId);
  try {
    const raw = store.getItem(day1StorageKey(workspaceId));
    if (!raw) return createDefaultDay1State(workspaceId);
    return parseDay1State(JSON.parse(raw) as unknown, workspaceId);
  } catch {
    return createDefaultDay1State(workspaceId);
  }
}

export function saveDay1State(state: Day1OnboardingState): Day1OnboardingState {
  const next = { ...state, updatedAt: new Date().toISOString() };
  const store = storage();
  if (store) {
    try {
      store.setItem(day1StorageKey(state.workspaceId), JSON.stringify(next));
    } catch {
      /* ignore quota */
    }
  }
  return next;
}

export function signFirmCharter(
  state: Day1OnboardingState,
  input: { firmName: string; croPosture: CroRiskPosture },
): Day1OnboardingState {
  const name = input.firmName.trim().slice(0, 64);
  if (!name) return state;
  return saveDay1State({
    ...state,
    firmName: name,
    croPosture: input.croPosture,
    startingBudgetUsd: 100,
    charterSigned: true,
  });
}

export function deployFundamentalsGroup(state: Day1OnboardingState): Day1OnboardingState {
  if (!state.charterSigned) return state;
  return saveDay1State({
    ...state,
    fundamentalsDeployed: true,
    deployedMemberIds: FUNDAMENTALS_GROUP.map((m) => m.id),
  });
}

export function markKillSwitchDryRunDone(state: Day1OnboardingState): Day1OnboardingState {
  const next = saveDay1State({ ...state, killSwitchDryRunDone: true });
  return maybeCompleteDay1(next);
}

export function maybeCompleteDay1(state: Day1OnboardingState): Day1OnboardingState {
  if (state.completed) return state;
  if (!state.charterSigned || !state.fundamentalsDeployed || !state.killSwitchDryRunDone) {
    return state;
  }
  return saveDay1State({
    ...state,
    completed: true,
    completedAt: new Date().toISOString(),
  });
}

/** Reset Day-1 so Replay Onboarding can start from ground zero. */
export function resetDay1State(workspaceId: string): Day1OnboardingState {
  const fresh = createDefaultDay1State(workspaceId);
  return saveDay1State(fresh);
}

/** Marketplace progressive stage: 1–2 = pre-First Live Trade; 3+ = interactive ready. */
export type MarketplaceDayStage = 1 | 2 | 3;

export function marketplaceDayStage(state: Day1OnboardingState): MarketplaceDayStage {
  if (!state.charterSigned) return 1;
  if (!state.fundamentalsDeployed || !state.completed) return 2;
  return 3;
}

/**
 * Scout Mode (browse-only) during Stages 1–2 unless demo sandbox unlocks
 * Stage 3+ interactive playtesting.
 */
export function isMarketplaceScoutMode(input: {
  day1: Day1OnboardingState;
  demoSandbox: boolean;
}): boolean {
  if (input.demoSandbox) return false;
  return marketplaceDayStage(input.day1) < 3;
}

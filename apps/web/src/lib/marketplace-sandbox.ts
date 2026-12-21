/**
 * Demo sandbox persistence — localStorage keyed by workspace ID.
 * ZERO Prisma schema migrations; client-only playtesting state.
 */
import {
  DEMO_SANDBOX_STARTING_CREDITS,
  DEMO_SANDBOX_TOP_UP_CREDITS,
  canAcquireItem,
  canEquipItem,
  isMarketplaceDemoSandboxEnabled,
} from "./marketplace-entitlements.js";
import {
  catalogItemKind,
  catalogPriceCredits,
  getMarketplaceScroll,
  getMarketplaceTonic,
  getMarketplaceTrait,
} from "./marketplace-catalog.js";

export const MARKETPLACE_SANDBOX_STORAGE_PREFIX = "alphabot.mkt.sandbox.v1";

export type QuantSandboxLoadout = {
  /** Equipped tonic ids (may be multiple; duration tracked separately). */
  tonicIds: string[];
  /** Equipped trait ids (slotted). */
  traitIds: string[];
  /** Equipped scroll ids (achievement bypass toggled on). */
  scrollIds: string[];
  /** ISO timestamp when each tonic was equipped (for duration badge). */
  tonicEquippedAt: Record<string, string>;
};

export type MarketplaceSandboxState = {
  version: 1;
  workspaceId: string;
  credits: number;
  ownedItemIds: string[];
  /** agentId → loadout */
  loadouts: Record<string, QuantSandboxLoadout>;
  updatedAt: string;
};

export function sandboxStorageKey(workspaceId: string): string {
  return `${MARKETPLACE_SANDBOX_STORAGE_PREFIX}:${workspaceId}`;
}

export function emptyLoadout(): QuantSandboxLoadout {
  return { tonicIds: [], traitIds: [], scrollIds: [], tonicEquippedAt: {} };
}

export function createDefaultSandboxState(workspaceId: string): MarketplaceSandboxState {
  return {
    version: 1,
    workspaceId,
    credits: DEMO_SANDBOX_STARTING_CREDITS,
    ownedItemIds: [],
    loadouts: {},
    updatedAt: new Date(0).toISOString(),
  };
}

function clampLoadout(raw: Partial<QuantSandboxLoadout> | undefined): QuantSandboxLoadout {
  const base = emptyLoadout();
  if (!raw) return base;
  return {
    tonicIds: Array.isArray(raw.tonicIds) ? raw.tonicIds.filter((id) => Boolean(getMarketplaceTonic(id))) : [],
    traitIds: Array.isArray(raw.traitIds) ? raw.traitIds.filter((id) => Boolean(getMarketplaceTrait(id))) : [],
    scrollIds: Array.isArray(raw.scrollIds)
      ? raw.scrollIds.filter((id) => Boolean(getMarketplaceScroll(id)))
      : [],
    tonicEquippedAt:
      raw.tonicEquippedAt && typeof raw.tonicEquippedAt === "object" ? { ...raw.tonicEquippedAt } : {},
  };
}

export function parseSandboxState(
  raw: unknown,
  workspaceId: string,
): MarketplaceSandboxState {
  const fallback = createDefaultSandboxState(workspaceId);
  if (!raw || typeof raw !== "object") return fallback;
  const o = raw as Record<string, unknown>;
  if (o.workspaceId != null && o.workspaceId !== workspaceId) return fallback;
  const owned = Array.isArray(o.ownedItemIds)
    ? o.ownedItemIds.filter((id): id is string => typeof id === "string" && catalogItemKind(id) != null)
    : [];
  const loadouts: Record<string, QuantSandboxLoadout> = {};
  if (o.loadouts && typeof o.loadouts === "object") {
    for (const [agentId, lo] of Object.entries(o.loadouts as Record<string, unknown>)) {
      loadouts[agentId] = clampLoadout(lo as Partial<QuantSandboxLoadout>);
    }
  }
  const credits =
    typeof o.credits === "number" && Number.isFinite(o.credits)
      ? Math.max(0, Math.floor(o.credits))
      : DEMO_SANDBOX_STARTING_CREDITS;
  return {
    version: 1,
    workspaceId,
    credits,
    ownedItemIds: owned,
    loadouts,
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : new Date().toISOString(),
  };
}

type BrowserStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

function browserLocalStorage(): BrowserStorage | null {
  try {
    const g = globalThis as { localStorage?: BrowserStorage };
    return g.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadSandboxState(workspaceId: string): MarketplaceSandboxState {
  const store = browserLocalStorage();
  if (!store) return createDefaultSandboxState(workspaceId);
  try {
    const raw = store.getItem(sandboxStorageKey(workspaceId));
    if (!raw) return createDefaultSandboxState(workspaceId);
    return parseSandboxState(JSON.parse(raw) as unknown, workspaceId);
  } catch {
    return createDefaultSandboxState(workspaceId);
  }
}

export function saveSandboxState(state: MarketplaceSandboxState): void {
  const store = browserLocalStorage();
  if (!store) return;
  try {
    const next = { ...state, updatedAt: new Date().toISOString() };
    store.setItem(sandboxStorageKey(state.workspaceId), JSON.stringify(next));
  } catch {
    /* ignore quota / private mode */
  }
}

export function resetSandboxState(workspaceId: string): MarketplaceSandboxState {
  const fresh = createDefaultSandboxState(workspaceId);
  fresh.updatedAt = new Date().toISOString();
  saveSandboxState(fresh);
  return fresh;
}

export function topUpSandboxCredits(
  state: MarketplaceSandboxState,
  amount: number = DEMO_SANDBOX_TOP_UP_CREDITS,
): MarketplaceSandboxState {
  const next: MarketplaceSandboxState = {
    ...state,
    credits: state.credits + Math.max(0, Math.floor(amount)),
    updatedAt: new Date().toISOString(),
  };
  saveSandboxState(next);
  return next;
}

export type SandboxMutationResult =
  | { ok: true; state: MarketplaceSandboxState }
  | { ok: false; detail: string };

export function acquireSandboxItem(
  state: MarketplaceSandboxState,
  itemId: string,
  demoSandbox: boolean = isMarketplaceDemoSandboxEnabled(),
): SandboxMutationResult {
  const decision = canAcquireItem(itemId, {
    demoSandbox,
    ownedItemIds: state.ownedItemIds,
    credits: state.credits,
  });
  if (!decision.ok) {
    if (decision.reason === "unknown_item" || decision.reason === "feature_locked") {
      return { ok: false, detail: decision.detail };
    }
    if (decision.reason === "insufficient_credits") {
      return { ok: false, detail: decision.detail };
    }
  }
  if (state.ownedItemIds.includes(itemId)) {
    return { ok: true, state };
  }
  const price = catalogPriceCredits(itemId) ?? 0;
  const next: MarketplaceSandboxState = {
    ...state,
    credits: Math.max(0, state.credits - price),
    ownedItemIds: [...state.ownedItemIds, itemId],
    updatedAt: new Date().toISOString(),
  };
  saveSandboxState(next);
  return { ok: true, state: next };
}

function ensureLoadout(
  state: MarketplaceSandboxState,
  agentId: string,
): QuantSandboxLoadout {
  return clampLoadout(state.loadouts[agentId]);
}

export function equipSandboxItem(
  state: MarketplaceSandboxState,
  agentId: string,
  itemId: string,
  demoSandbox: boolean = isMarketplaceDemoSandboxEnabled(),
  achievementUnlocked = false,
): SandboxMutationResult {
  const kind = catalogItemKind(itemId);
  if (!kind) return { ok: false, detail: `Unknown item: ${itemId}` };
  const decision = canEquipItem(itemId, {
    demoSandbox,
    ownedItemIds: state.ownedItemIds,
    credits: state.credits,
    achievementUnlocked,
  });
  if (!decision.ok) return { ok: false, detail: decision.detail };

  const loadout = ensureLoadout(state, agentId);
  const now = new Date().toISOString();

  if (kind === "tonic") {
    if (!loadout.tonicIds.includes(itemId)) {
      loadout.tonicIds = [...loadout.tonicIds, itemId];
      loadout.tonicEquippedAt = { ...loadout.tonicEquippedAt, [itemId]: now };
    }
  } else if (kind === "trait") {
    if (!loadout.traitIds.includes(itemId)) {
      loadout.traitIds = [...loadout.traitIds, itemId];
    }
  } else if (kind === "scroll") {
    if (!loadout.scrollIds.includes(itemId)) {
      loadout.scrollIds = [...loadout.scrollIds, itemId];
    }
  }

  const next: MarketplaceSandboxState = {
    ...state,
    loadouts: { ...state.loadouts, [agentId]: loadout },
    updatedAt: now,
  };
  saveSandboxState(next);
  return { ok: true, state: next };
}

export function unequipSandboxItem(
  state: MarketplaceSandboxState,
  agentId: string,
  itemId: string,
): SandboxMutationResult {
  const kind = catalogItemKind(itemId);
  if (!kind) return { ok: false, detail: `Unknown item: ${itemId}` };
  const loadout = ensureLoadout(state, agentId);

  if (kind === "tonic") {
    loadout.tonicIds = loadout.tonicIds.filter((id) => id !== itemId);
    const nextEquippedAt = { ...loadout.tonicEquippedAt };
    delete nextEquippedAt[itemId];
    loadout.tonicEquippedAt = nextEquippedAt;
  } else if (kind === "trait") {
    loadout.traitIds = loadout.traitIds.filter((id) => id !== itemId);
  } else if (kind === "scroll") {
    loadout.scrollIds = loadout.scrollIds.filter((id) => id !== itemId);
  }

  const next: MarketplaceSandboxState = {
    ...state,
    loadouts: { ...state.loadouts, [agentId]: loadout },
    updatedAt: new Date().toISOString(),
  };
  saveSandboxState(next);
  return { ok: true, state: next };
}

/** Trading days remaining for an equipped tonic (approx: calendar days as proxy in sandbox). */
export function tonicDaysRemaining(
  tonicId: string,
  equippedAtIso: string | undefined,
  nowMs: number = Date.now(),
): number {
  const tonic = getMarketplaceTonic(tonicId);
  if (!tonic || !equippedAtIso) return 0;
  const start = Date.parse(equippedAtIso);
  if (!Number.isFinite(start)) return tonic.durationTradingDays;
  const elapsedDays = Math.floor(Math.max(0, nowMs - start) / 86_400_000);
  return Math.max(0, tonic.durationTradingDays - elapsedDays);
}

export type LoadoutBadge = {
  id: string;
  kind: "tonic" | "trait" | "scroll";
  shortLabel: string;
  title: string;
  rarity: string;
  /** Present for tonics with active duration. */
  daysRemaining?: number;
};

const TONIC_SHORT: Record<string, string> = {
  "tonic-volatility-calibrated": "Vol",
  "tonic-spread-tightener": "Sprd",
  "tonic-regime-clarity": "Reg",
  "tonic-volume-proof": "Volu",
  "tonic-t1-cash-velocity": "T+1",
};

const TRAIT_SHORT: Record<string, string> = {
  "trait-asymmetric-mean-reversion": "AMR",
  "trait-adaptive-lookback": "Look",
  "trait-passive-limit-patience": "Pasv",
  "trait-drawdown-aware-throttle": "DD↓",
};

const SCROLL_SHORT: Record<string, string> = {
  "scroll-saddle-point-fraction": "Kelly",
  "scroll-local-extrema-bounds": "Extr",
  "scroll-peak-to-trough-ratchet": "Rtch",
  "scroll-convex-risk-budgeting": "Pool",
};

export function loadoutBadgesForAgent(
  state: MarketplaceSandboxState | null | undefined,
  agentId: string,
  nowMs: number = Date.now(),
): LoadoutBadge[] {
  if (!state) return [];
  const lo = state.loadouts[agentId];
  if (!lo) return [];
  const badges: LoadoutBadge[] = [];

  for (const id of lo.tonicIds) {
    const t = getMarketplaceTonic(id);
    if (!t) continue;
    const days = tonicDaysRemaining(id, lo.tonicEquippedAt[id], nowMs);
    if (days <= 0) continue;
    badges.push({
      id,
      kind: "tonic",
      shortLabel: TONIC_SHORT[id] ?? "Ton",
      title: `${t.name} · ${days}d left`,
      rarity: t.rarity,
      daysRemaining: days,
    });
  }
  for (const id of lo.traitIds) {
    const t = getMarketplaceTrait(id);
    if (!t) continue;
    badges.push({
      id,
      kind: "trait",
      shortLabel: TRAIT_SHORT[id] ?? "Trt",
      title: t.name,
      rarity: t.rarity,
    });
  }
  for (const id of lo.scrollIds) {
    const s = getMarketplaceScroll(id);
    if (!s) continue;
    badges.push({
      id,
      kind: "scroll",
      shortLabel: SCROLL_SHORT[id] ?? "Scr",
      title: `${s.name} (bypass)`,
      rarity: s.rarity,
    });
  }
  return badges;
}

export function getAgentLoadout(
  state: MarketplaceSandboxState,
  agentId: string,
): QuantSandboxLoadout {
  return clampLoadout(state.loadouts[agentId]);
}

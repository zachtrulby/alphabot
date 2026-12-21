/**
 * Marketplace entitlement / gating abstraction.
 *
 * Demo sandbox unlocks catalog items via local desk credits. Future on-chain
 * marketplace locking swaps the resolver without rewriting UI — call
 * `resolveMarketplaceEntitlement` everywhere purchases / equip are gated.
 *
 * ZERO Prisma migrations: demo state lives in localStorage (see marketplace-sandbox).
 */
import {
  catalogItemKind,
  catalogPriceCredits,
  getMarketplaceScroll,
  getMarketplaceTrait,
  getMarketplaceTonic,
  type MarketplaceItemKind,
} from "./marketplace-catalog.js";

/** Feature flag — default true on the demo sandbox branch. */
export function isMarketplaceDemoSandboxEnabled(
  env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
): boolean {
  const raw = env.NEXT_PUBLIC_MARKETPLACE_DEMO_SANDBOX;
  if (raw == null || raw === "") return true;
  const v = raw.trim().toLowerCase();
  return !(v === "0" || v === "false" || v === "off" || v === "no");
}

export type EntitlementDecision =
  | { ok: true; source: "demo_sandbox" | "owned" | "achievement" | "on_chain" }
  | {
      ok: false;
      reason: "feature_locked" | "insufficient_credits" | "not_owned" | "unknown_item";
      detail: string;
      priceCredits?: number;
    };

export type EntitlementContext = {
  /** When false, acquire/equip is locked pending on-chain marketplace. */
  demoSandbox: boolean;
  /** Owned item ids (acquired in sandbox or future chain). */
  ownedItemIds: readonly string[];
  /** Current demo desk-credit balance. */
  credits: number;
  /** Scroll achievement already cleared for this quant (optional). */
  achievementUnlocked?: boolean;
};

/** Can the desk acquire (purchase) this catalog item? */
export function canAcquireItem(itemId: string, ctx: EntitlementContext): EntitlementDecision {
  const kind = catalogItemKind(itemId);
  if (!kind) {
    return { ok: false, reason: "unknown_item", detail: `Unknown marketplace item: ${itemId}` };
  }
  if (ctx.ownedItemIds.includes(itemId)) {
    return { ok: true, source: "owned" };
  }
  if (!ctx.demoSandbox) {
    return {
      ok: false,
      reason: "feature_locked",
      detail: "On-chain marketplace locking is not enabled yet. Demo sandbox flag is off.",
      priceCredits: catalogPriceCredits(itemId) ?? undefined,
    };
  }
  const price = catalogPriceCredits(itemId) ?? 0;
  if (ctx.credits < price) {
    return {
      ok: false,
      reason: "insufficient_credits",
      detail: `Need ${price} demo credits (have ${ctx.credits}).`,
      priceCredits: price,
    };
  }
  return { ok: true, source: "demo_sandbox" };
}

/** Can the desk equip this item onto a quant? */
export function canEquipItem(itemId: string, ctx: EntitlementContext): EntitlementDecision {
  const kind = catalogItemKind(itemId);
  if (!kind) {
    return { ok: false, reason: "unknown_item", detail: `Unknown marketplace item: ${itemId}` };
  }
  if (ctx.achievementUnlocked && kind === "scroll") {
    return { ok: true, source: "achievement" };
  }
  if (ctx.ownedItemIds.includes(itemId)) {
    return { ok: true, source: "owned" };
  }
  if (!ctx.demoSandbox) {
    return {
      ok: false,
      reason: "feature_locked",
      detail: "Equip requires ownership or on-chain entitlement.",
    };
  }
  return {
    ok: false,
    reason: "not_owned",
    detail: "Acquire this item in the demo sandbox before equipping.",
    priceCredits: catalogPriceCredits(itemId) ?? undefined,
  };
}

export type ResolvedCatalogAccess = {
  itemId: string;
  kind: MarketplaceItemKind;
  name: string;
  priceCredits: number;
  owned: boolean;
  canAcquire: EntitlementDecision;
  canEquip: EntitlementDecision;
};

export function resolveMarketplaceEntitlement(
  itemId: string,
  ctx: EntitlementContext,
): ResolvedCatalogAccess | null {
  const kind = catalogItemKind(itemId);
  if (!kind) return null;
  const tonic = getMarketplaceTonic(itemId);
  const trait = getMarketplaceTrait(itemId);
  const scroll = getMarketplaceScroll(itemId);
  const name = tonic?.name ?? trait?.name ?? scroll?.name ?? itemId;
  const priceCredits = tonic?.priceCredits ?? trait?.priceCredits ?? scroll?.priceCredits ?? 0;
  return {
    itemId,
    kind,
    name,
    priceCredits,
    owned: ctx.ownedItemIds.includes(itemId),
    canAcquire: canAcquireItem(itemId, ctx),
    canEquip: canEquipItem(itemId, ctx),
  };
}

export const DEMO_SANDBOX_BANNER =
  "DEMO SANDBOX — Unlocked for Local Testing (Pre-On-Chain)" as const;

export const DEMO_SANDBOX_TOP_UP_CREDITS = 500;
export const DEMO_SANDBOX_STARTING_CREDITS = 1000;

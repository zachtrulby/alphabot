import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import {
  isGamifiedAgentsEnabled,
  lazyBackfillAgentsFromProfiles,
  serializeSnapshot,
} from "@/lib/agents";
import {
  FLOOR_PROGRESSION_OUTCOME_LIMIT,
  buildAgentProgressionSummary,
  progressionModeForBotMode,
} from "@/lib/progression";
import {
  MARKETPLACE_SCROLLS,
  MARKETPLACE_TONICS,
  MARKETPLACE_TRAITS,
  MARKETPLACE_VALUATION_CUES,
} from "@/lib/marketplace-catalog";
import { isMarketplaceDemoSandboxEnabled } from "@/lib/marketplace-entitlements";
import { buildProvenanceFromSummary } from "@/lib/marketplace-listings";
import { snapshotForMode, workspaceLane } from "@/lib/gamified-agents";

/** Paper-safe Quants Marketplace aggregate: listings + Floor Chief catalog. */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  await lazyBackfillAgentsFromProfiles(ws.id);

  const progressionMode = progressionModeForBotMode(ws.botMode);
  const lane = workspaceLane(ws.botMode);

  const agents = await prisma.agent.findMany({
    where: { workspaceId: ws.id },
    orderBy: { updatedAt: "desc" },
    include: {
      activeVersion: true,
      metricSnapshots: { where: { scopeKey: "", window: "30d" } },
      tradeOutcomes: {
        orderBy: { resolvedAt: "desc" },
        take: FLOOR_PROGRESSION_OUTCOME_LIMIT,
        select: {
          side: true,
          hit: true,
          pnlUsd: true,
          resolvedAt: true,
          metricMode: true,
        },
      },
    },
  });

  const listings = agents.map((a) => {
    const archived = Boolean(a.archivedAt);
    const metrics = a.metricSnapshots.map(serializeSnapshot);
    const snap = snapshotForMode(metrics, lane, "30d");
    const progression = buildAgentProgressionSummary({
      metricMode: progressionMode,
      outcomes: a.tradeOutcomes,
      snapshots: a.metricSnapshots,
      activeVersion: a.activeVersion
        ? { configHash: a.activeVersion.configHash, version: a.activeVersion.version }
        : null,
    });
    const ledgerHit = snap?.hitRate ?? 0;
    const tradeCount = snap?.decisionCount ?? 0;
    const profitUsd = snap?.profitUsd ?? 0;
    const dossier = buildProvenanceFromSummary({
      agentId: a.id,
      displayName: a.displayName,
      slug: a.slug,
      archived,
      hitRate: ledgerHit,
      tradeCount,
      profitUsd,
      maxDrawdownPct: snap?.maxDrawdownPct ?? null,
      score: snap?.score ?? 0,
      progression,
    });

    return {
      ...dossier,
      archivedAt: a.archivedAt?.toISOString() ?? null,
      metrics,
      progression,
    };
  });

  // Surfaced first: eligible / legacy premium, then climbing, then watch.
  const tierRank: Record<string, number> = {
    legacy_premium: 0,
    listed: 1,
    climbing: 2,
    watch: 3,
  };
  listings.sort((a, b) => {
    const tr = (tierRank[a.valuation.tier] ?? 9) - (tierRank[b.valuation.tier] ?? 9);
    if (tr !== 0) return tr;
    return b.ledger.hitRate - a.ledger.hitRate || b.ledger.profitUsd - a.ledger.profitUsd;
  });

  const demoSandbox = isMarketplaceDemoSandboxEnabled();

  return NextResponse.json({
    botMode: ws.botMode,
    metricMode: progressionMode,
    paperSafe: true,
    /** On-chain purchases stay off; demo sandbox uses localStorage entitlements. */
    purchasesEnabled: false,
    demoSandbox,
    workspaceId: ws.id,
    listings,
    tonics: MARKETPLACE_TONICS,
    traits: MARKETPLACE_TRAITS,
    scrolls: MARKETPLACE_SCROLLS,
    valuationCues: MARKETPLACE_VALUATION_CUES,
  });
}

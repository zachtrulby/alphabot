import { prisma } from "./prisma";

export type BoardSentiment = "bullish" | "cautious" | "bearish";

export type FloorPnlSnapshot = {
  metricMode: string;
  agentCount: number;
  decisionCount: number;
  tradeCount: number;
  profitUsd: number;
  sentiment: BoardSentiment;
  stakeholderLine: string;
};

/** Floor-wide paper/live rollup that pivots board tone toward stakeholders. */
export async function floorWidePnl(
  workspaceId: string,
  metricMode = "paper",
): Promise<FloorPnlSnapshot> {
  const snaps = await prisma.agentMetricSnapshot.findMany({
    where: {
      scopeKey: "",
      window: "30d",
      metricMode,
      agent: { workspaceId, archivedAt: null },
    },
    select: {
      profitUsd: true,
      decisionCount: true,
      tradeCount: true,
    },
  });
  const profitUsd = snaps.reduce((s, r) => s + Number(r.profitUsd), 0);
  const decisionCount = snaps.reduce((s, r) => s + r.decisionCount, 0);
  const tradeCount = snaps.reduce((s, r) => s + r.tradeCount, 0);
  const agentCount = snaps.length;

  let sentiment: BoardSentiment = "cautious";
  if (decisionCount >= 3 && profitUsd > 25) sentiment = "bullish";
  else if (decisionCount >= 3 && profitUsd < -25) sentiment = "bearish";
  else if (tradeCount === 0 && decisionCount > 0) sentiment = "cautious";

  const stakeholderLine =
    sentiment === "bullish"
      ? "Stakeholders are warm — protect the relationship with disciplined size, not complacency."
      : sentiment === "bearish"
        ? "Stakeholder patience is thinning — board wants a clear recovery plan or tighter risk."
        : "Stakeholders are watching quietly — board prefers steady paper proof before rhetoric.";

  return {
    metricMode,
    agentCount,
    decisionCount,
    tradeCount,
    profitUsd,
    sentiment,
    stakeholderLine,
  };
}

export type CannedReport = {
  id: string;
  title: string;
  body: string;
};

/** Manager-ready canned packets the board expects (or that auto-reply to board tone). */
export function cannedReportsFor(snap: FloorPnlSnapshot): CannedReport[] {
  const pnl = snap.profitUsd.toFixed(2);
  const base = `Floor (${snap.metricMode}) · ${snap.agentCount} quant(s) · n=${snap.decisionCount} decisions · trades=${snap.tradeCount} · net P/L $${pnl}.\n\n${snap.stakeholderLine}`;

  if (snap.sentiment === "bullish") {
    return [
      {
        id: "bullish-update",
        title: "Stakeholder update — Floor net positive",
        body:
          `${base}\n\nRecommendation: keep paper cadence, avoid premature live pressure, and brief stakeholders on hit-rate quality — not just P/L.`,
      },
      {
        id: "bullish-hold-course",
        title: "Board brief — hold course",
        body:
          `${base}\n\nManager action: no strategy pivot. Continue Basic/active quants; flag any single-name drawdown > budget day risk.`,
      },
    ];
  }
  if (snap.sentiment === "bearish") {
    return [
      {
        id: "bearish-recovery",
        title: "Stakeholder recovery note — Floor under water",
        body:
          `${base}\n\nRecommendation: pause weakest quant, reduce notional on the next board directive, and send a recovery timeline to stakeholders within one session.`,
      },
      {
        id: "bearish-risk-cut",
        title: "Board brief — risk cut requested",
        body:
          `${base}\n\nManager action: execute open pause/reduce directives from the board inbox; draft a stakeholder apology-free facts packet.`,
      },
    ];
  }
  return [
    {
      id: "cautious-steady",
      title: "Stakeholder check-in — steady / mixed",
      body:
        `${base}\n\nRecommendation: keep paper-first proof. Board will retune at the next opportune or misopportune print — not before.`,
    },
    {
      id: "cautious-watch",
      title: "Board brief — watch list",
      body:
        `${base}\n\nManager action: refresh hiring candidates only if hit-rate composites beat Floor; otherwise hold roster steady.`,
    },
  ];
}

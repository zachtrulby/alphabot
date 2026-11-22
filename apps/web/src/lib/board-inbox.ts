import { PAPER_AGENT_PAUSE_LOSS_USD } from "@alphabot/core-domain";
import { prisma } from "./prisma";
import { applyTradingDecision, serializeTradingDecision } from "./committee";
import { cannedReportsFor, floorWidePnl, type BoardSentiment, type CannedReport } from "./board-sentiment";

/**
 * Ensure the board has left the Manager at least one actionable directive today,
 * tuned to Floor-wide net P/L (profit + stakeholder relationship tone).
 * Single-agent paper bleed past PAPER_AGENT_PAUSE_LOSS_USD auto-applies pause (trading autonomy).
 */
export async function ensureBoardDirectives(workspaceId: string, metricMode = "paper") {
  const snap = await floorWidePnl(workspaceId, metricMode);
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);

  const autoPaused = await maybeAutoPauseDrawdown(workspaceId, dayStart);
  if (autoPaused) {
    return { snap, created: true as const, autoPaused: true as const };
  }

  const openNotes = await prisma.committeeTradingDecision.count({
    where: {
      workspaceId,
      status: "open",
      createdAt: { gte: dayStart },
    },
  });
  if (openNotes > 0) {
    return { snap, created: false as const };
  }

  const { summary, detail, kind, agentId, payloadJson } = await directiveForSentiment(
    workspaceId,
    snap.sentiment,
    snap.profitUsd,
  );

  await prisma.committeeTradingDecision.create({
    data: {
      workspaceId,
      kind,
      status: "open",
      agentId,
      summary,
      detail,
      payloadJson: payloadJson ?? undefined,
      createdBy: "board",
    },
  });

  return { snap, created: true as const };
}

async function maybeAutoPauseDrawdown(workspaceId: string, dayStart: Date): Promise<boolean> {
  const weakest = await prisma.agentMetricSnapshot.findFirst({
    where: {
      scopeKey: "",
      window: "30d",
      metricMode: "paper",
      agent: { workspaceId, archivedAt: null },
      profitUsd: { lte: -PAPER_AGENT_PAUSE_LOSS_USD },
    },
    orderBy: { profitUsd: "asc" },
    select: {
      agentId: true,
      profitUsd: true,
      agent: { select: { displayName: true } },
    },
  });
  if (!weakest) return false;

  const already = await prisma.committeeTradingDecision.findFirst({
    where: {
      workspaceId,
      agentId: weakest.agentId,
      kind: "pause",
      status: { in: ["open", "applied"] },
      createdAt: { gte: dayStart },
    },
  });
  if (already) return false;

  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { userId: true } });
  if (!ws) return false;

  const decision = await prisma.committeeTradingDecision.create({
    data: {
      workspaceId,
      kind: "pause",
      status: "open",
      agentId: weakest.agentId,
      summary: `Auto-pause ${weakest.agent.displayName} — paper P/L $${Number(weakest.profitUsd).toFixed(2)}`,
      detail: `Board trading autonomy: agent paper loss breached −$${PAPER_AGENT_PAUSE_LOSS_USD} floor. Pause applied without President (HR hire/fire still propose-until-confirm).`,
      payloadJson: {
        profitUsd: Number(weakest.profitUsd),
        pauseLossUsd: PAPER_AGENT_PAUSE_LOSS_USD,
        auto: true,
      },
      createdBy: "board",
    },
  });

  await applyTradingDecision({
    workspaceId,
    userId: ws.userId,
    decisionId: decision.id,
  });
  return true;
}

async function directiveForSentiment(
  workspaceId: string,
  sentiment: BoardSentiment,
  profitUsd: number,
): Promise<{
  summary: string;
  detail: string;
  kind: "note" | "pause" | "reduce_notional";
  agentId: string | null;
  payloadJson?: { maxNotionalUsd?: number; sentiment?: string; profitUsd?: number };
}> {
  const weakest = await prisma.agentMetricSnapshot.findFirst({
    where: {
      scopeKey: "",
      window: "30d",
      metricMode: "paper",
      agent: { workspaceId, archivedAt: null },
    },
    orderBy: { profitUsd: "asc" },
    select: { agentId: true, profitUsd: true, agent: { select: { displayName: true } } },
  });

  if (sentiment === "bearish" && weakest) {
    return {
      kind: "pause",
      agentId: weakest.agentId,
      summary: `Pause ${weakest.agent.displayName} — Floor net $${profitUsd.toFixed(2)}`,
      detail:
        "Board cares about profit and longstanding stakeholder relationships. Floor-wide failure pivots sentiment bearish; manager should pause the weakest book and send a recovery packet upstairs.",
      payloadJson: { sentiment, profitUsd },
    };
  }
  if (sentiment === "bullish") {
    return {
      kind: "note",
      agentId: null,
      summary: `Protect the win — Floor net $${profitUsd.toFixed(2)}`,
      detail:
        "Board is bullish with stakeholders. Do not chase size. Manager: send the bullish stakeholder update and keep paper discipline.",
      payloadJson: { sentiment, profitUsd },
    };
  }
  return {
    kind: "note",
    agentId: null,
    summary: `Watch brief — Floor net $${profitUsd.toFixed(2)}`,
    detail:
      "Board tone is cautious. Retune only at a clear opportune or misopportune print. Manager may send the steady stakeholder check-in.",
    payloadJson: { sentiment, profitUsd },
  };
}

export async function loadBoardInbox(workspaceId: string, metricMode = "paper") {
  const { snap } = await ensureBoardDirectives(workspaceId, metricMode);
  const decisions = await prisma.committeeTradingDecision.findMany({
    where: { workspaceId, status: "open" },
    include: { agent: { select: { id: true, displayName: true } } },
    orderBy: { createdAt: "desc" },
    take: 30,
  });
  const canned: CannedReport[] = cannedReportsFor(snap);
  return {
    floor: snap,
    directives: decisions.map(serializeTradingDecision),
    cannedReports: canned,
  };
}

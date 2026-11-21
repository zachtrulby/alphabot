import type { Prisma } from "@prisma/client";
import type { PrismaClient } from "@alphabot/db";
import type { MindMapCardType, MindMapEdgeKind } from "@alphabot/core-domain";

/**
 * Appends cards to a BotRun as a causal chain (each card links from the previous one), so a run
 * reads as a Markov chain: snapshot → features → signal → policy → order → venue → fills.
 * Execution and reconciliation resume the run of the intent they act on.
 */
export class CardChain {
  private constructor(
    private readonly prisma: PrismaClient,
    readonly runId: string,
    readonly workspaceId: string,
    private readonly botInstanceId: string | null,
    private lastCardId: string | null,
  ) {}

  static async start(
    prisma: PrismaClient,
    input: {
      workspaceId: string;
      botInstanceId: string | null;
      symbol: string | null;
      agentId?: string | null;
      agentVersionId?: string | null;
      meta?: Prisma.InputJsonValue;
    },
  ): Promise<CardChain> {
    const baseMeta =
      input.meta && typeof input.meta === "object" && !Array.isArray(input.meta)
        ? (input.meta as Record<string, unknown>)
        : {};
    const metaJson = {
      engine: "signal-tick-v2",
      schemaVersion: 2,
      ...baseMeta,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.agentVersionId ? { agentVersionId: input.agentVersionId } : {}),
    } as Prisma.InputJsonValue;
    const run = await prisma.botRun.create({
      data: {
        workspaceId: input.workspaceId,
        botInstanceId: input.botInstanceId,
        agentId: input.agentId ?? null,
        agentVersionId: input.agentVersionId ?? null,
        symbol: input.symbol,
        status: "running",
        metaJson,
      },
    });
    return new CardChain(prisma, run.id, input.workspaceId, input.botInstanceId, null);
  }

  static async resume(prisma: PrismaClient, runId: string): Promise<CardChain | null> {
    const run = await prisma.botRun.findUnique({ where: { id: runId } });
    if (!run) return null;
    const last = await prisma.mindMapCard.findFirst({ where: { botRunId: runId }, orderBy: { createdAt: "desc" } });
    return new CardChain(prisma, run.id, run.workspaceId, run.botInstanceId, last?.id ?? null);
  }

  async add(
    cardType: MindMapCardType,
    title: string,
    summary: string,
    payload: Prisma.InputJsonValue,
    opts: { orderIntentId?: string; edgeKind?: MindMapEdgeKind; edgeLabel?: string; from?: string | null } = {},
  ): Promise<string> {
    const from = opts.from === undefined ? this.lastCardId : opts.from;
    const card = await this.prisma.mindMapCard.create({
      data: {
        workspaceId: this.workspaceId,
        botRunId: this.runId,
        botInstanceId: this.botInstanceId,
        cardType,
        title,
        summary,
        payloadJson: payload,
        parentCardId: from,
        orderIntentId: opts.orderIntentId,
      },
    });
    if (from) {
      await this.prisma.mindMapEdge.create({
        data: {
          workspaceId: this.workspaceId,
          botRunId: this.runId,
          fromCardId: from,
          toCardId: card.id,
          kind: opts.edgeKind ?? "causal",
          label: opts.edgeLabel ?? "→",
        },
      });
    }
    this.lastCardId = card.id;
    return card.id;
  }

  async finish(status: "completed" | "rejected" | "error" | "working" = "completed"): Promise<void> {
    await this.prisma.botRun.update({
      where: { id: this.runId },
      data: { status, completedAt: status === "working" ? null : new Date() },
    });
  }
}

export function json(v: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(v ?? null)) as Prisma.InputJsonValue;
}

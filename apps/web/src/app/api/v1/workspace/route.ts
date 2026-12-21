import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isLiveMode, paperStartingCashUsd, riskProfileSchema, validateLossLimit, type BotMode } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { liveReadiness } from "@/lib/broker";
import { GETTING_STARTED_FLAG } from "@/lib/onboarding";
import { lossLimitRecommendationFor } from "@/lib/risk";

const patchSchema = z.object({
  botMode: z.enum(["paper", "live_shadow", "live_limited", "live_full"]).optional(),
  /** USD cap on deployed capital; null clears it (paper only: live requires a budget). */
  tradingBudgetUsd: z.number().positive().nullable().optional(),
  /** Restart the budget period: PnL for the loss limit is measured from now. */
  resetBudgetPeriod: z.boolean().optional(),
  lossLimitUsd: z.number().positive().optional(),
  fractionalEnabled: z.boolean().optional(),
  /**
   * Required for choices the bot flags (loss limit above the profile ceiling, turning fractional on,
   * or switching into live_limited / live_full).
   */
  confirm: z.boolean().optional(),
});

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const user = await prisma.user.findUnique({ where: { id: session.user.id } });
  const rp = riskProfileSchema.safeParse(ws.riskProfile);
  const gettingStarted = await prisma.featureFlag.findUnique({
    where: { workspaceId_key: { workspaceId: ws.id, key: GETTING_STARTED_FLAG } },
  });
  return NextResponse.json({
    workspaceId: ws.id,
    botMode: ws.botMode,
    killSwitch: user?.killSwitch ?? false,
    tradingBudgetUsd: ws.tradingBudgetUsd != null ? Number(ws.tradingBudgetUsd) : null,
    tradingBudgetConsumedUsd: Number(ws.tradingBudgetConsumedUsd),
    budgetStartedAt: ws.budgetStartedAt,
    lossLimitUsd: ws.lossLimitUsd != null ? Number(ws.lossLimitUsd) : null,
    pnlSinceBudgetStartUsd: Number(ws.pnlSinceBudgetStartUsd),
    fractionalEnabled: ws.fractionalEnabled,
    liveTradingEnabled: ws.liveTradingEnabled,
    riskLevel: rp.success ? rp.data.level : null,
    gettingStartedCompleted: gettingStarted?.enabled === true,
    liveReadiness: await liveReadiness(ws),
  });
}

export async function PATCH(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!body.success) return NextResponse.json({ error: body.error.flatten() }, { status: 400 });
  const ws = await getWorkspaceForUser(session.user.id);
  const b = body.data;
  const data: {
    botMode?: string;
    tradingBudgetUsd?: number | null;
    budgetStartedAt?: Date;
    lossLimitUsd?: number;
    fractionalEnabled?: boolean;
  } = {};

  if (b.tradingBudgetUsd !== undefined) {
    if (b.tradingBudgetUsd === null && isLiveMode(ws.botMode as BotMode)) {
      return NextResponse.json({ error: "Live trading requires a budget. Switch to paper first." }, { status: 409 });
    }
    data.tradingBudgetUsd = b.tradingBudgetUsd;
    if (!ws.budgetStartedAt) data.budgetStartedAt = new Date();
  }
  if (b.resetBudgetPeriod) data.budgetStartedAt = new Date();

  if (b.lossLimitUsd !== undefined) {
    const rec = await lossLimitRecommendationFor({ ...ws, tradingBudgetUsd: (data.tradingBudgetUsd ?? ws.tradingBudgetUsd) as typeof ws.tradingBudgetUsd });
    if (!rec) return NextResponse.json({ error: "Complete the risk questionnaire first." }, { status: 409 });
    const v = validateLossLimit(b.lossLimitUsd, rec.rec);
    if (!v.ok) return NextResponse.json({ error: v.message }, { status: 400 });
    if (v.requiresConfirmation && !b.confirm) {
      return NextResponse.json({ error: v.message, requiresConfirmation: true, recommendation: rec.rec }, { status: 409 });
    }
    data.lossLimitUsd = b.lossLimitUsd;
  }

  if (b.fractionalEnabled !== undefined) {
    if (b.fractionalEnabled && !ws.fractionalEnabled && !b.confirm) {
      return NextResponse.json(
        {
          error:
            "Fractional orders are market orders with no price control. The bot only sends them when the spread is tight and the quote is fresh. Confirm to turn them on.",
          requiresConfirmation: true,
        },
        { status: 409 },
      );
    }
    data.fractionalEnabled = b.fractionalEnabled;
  }

  if (b.botMode !== undefined && b.botMode !== ws.botMode) {
    if (isLiveMode(b.botMode)) {
      const readiness = await liveReadiness({ ...ws, ...data } as typeof ws);
      if (!readiness.ready) {
        return NextResponse.json({ error: "Not ready for live trading", liveReadiness: readiness }, { status: 409 });
      }
      if (!b.confirm) {
        return NextResponse.json(
          {
            error:
              "Live trading places real orders in your brokerage. Confirm that you intend to run quant bots with real money.",
            requiresConfirmation: true,
            fromMode: ws.botMode,
            toMode: b.botMode,
          },
          { status: 409 },
        );
      }
    } else if (b.botMode === "live_shadow") {
      const broker = await prisma.venueConnection.count({ where: { workspaceId: ws.id, venueKind: "broker", status: "validated" } });
      if (!broker) return NextResponse.json({ error: "Shadow mode needs a validated broker connection." }, { status: 409 });
    }
    data.botMode = b.botMode;
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "No updatable fields" }, { status: 400 });
  }
  const updated = await prisma.workspace.update({ where: { id: ws.id }, data });

  // Keep an idle paper book aligned with the trading budget so paper fidelity matches live cash rules.
  if (data.tradingBudgetUsd != null) {
    const paper = await prisma.paperPortfolio.findUnique({ where: { workspaceId: ws.id } });
    const positions = (paper?.positions as unknown[] | null) ?? [];
    if (paper && positions.length === 0) {
      await prisma.paperPortfolio.update({
        where: { id: paper.id },
        data: { cashUsd: paperStartingCashUsd(Number(updated.tradingBudgetUsd)) },
      });
    }
  }

  const meta = JSON.parse(JSON.stringify({ ...data, confirm: b.confirm ?? false }));
  await prisma.auditEvent.create({
    data: { userId: session.user.id, action: "workspace_updated", metaJson: meta },
  });
  if (data.botMode && isLiveMode(data.botMode as BotMode)) {
    await prisma.auditEvent.create({
      data: {
        userId: session.user.id,
        action: "live_mode_enabled",
        metaJson: { fromMode: ws.botMode, toMode: data.botMode, confirm: true },
      },
    });
  }
  return NextResponse.json({
    ok: true,
    botMode: updated.botMode,
    tradingBudgetUsd: updated.tradingBudgetUsd != null ? Number(updated.tradingBudgetUsd) : null,
    tradingBudgetConsumedUsd: Number(updated.tradingBudgetConsumedUsd),
    lossLimitUsd: updated.lossLimitUsd != null ? Number(updated.lossLimitUsd) : null,
    fractionalEnabled: updated.fractionalEnabled,
  });
}

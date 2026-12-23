import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { usEquityMarketClock } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import {
  MAX_CONCURRENT_QUANTS,
  countRunningBots,
  pauseBotForAgent,
  startBotForAgent,
  stopBotForAgent,
} from "@/lib/concurrent-bots";

/** Workspace bot summary — Phase 2 returns all instances + concurrent cap. */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const bots = await prisma.botInstance.findMany({
    where: { workspaceId: ws.id },
    orderBy: { createdAt: "asc" },
  });
  const running = bots.filter((b) => b.status === "running");
  return NextResponse.json({
    /** @deprecated Prefer `bots` — kept for Phase 0 callers (first running, else first). */
    bot: running[0] ?? bots[0] ?? null,
    bots,
    runningCount: running.length,
    maxConcurrent: MAX_CONCURRENT_QUANTS,
    market: usEquityMarketClock(),
  });
}

const postSchema = z.object({
  action: z.enum(["start", "pause", "stop"]),
  /** Optional: start/stop a single quant. Omit to fan out across armed agents. */
  agentId: z.string().optional(),
});

/**
 * start without agentId: start every armed (isActive profile) quant up to the concurrent ceiling.
 * stop without agentId: stop every running bot in the workspace.
 */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = postSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const ws = await getWorkspaceForUser(session.user.id);
  const user = await prisma.user.findUnique({ where: { id: session.user.id } });

  if (parsed.data.agentId) {
    if (parsed.data.action === "start") {
      const result = await startBotForAgent({
        workspaceId: ws.id,
        agentId: parsed.data.agentId,
        userId: session.user.id,
        killSwitch: user?.killSwitch ?? false,
      });
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
      return NextResponse.json({
        bot: result.bot,
        runningCount: await countRunningBots(ws.id),
        maxConcurrent: MAX_CONCURRENT_QUANTS,
      });
    }
    if (parsed.data.action === "pause") {
      const result = await pauseBotForAgent({
        workspaceId: ws.id,
        agentId: parsed.data.agentId,
        userId: session.user.id,
      });
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
      return NextResponse.json({
        bot: result.bot,
        runningCount: await countRunningBots(ws.id),
        maxConcurrent: MAX_CONCURRENT_QUANTS,
      });
    }
    const result = await stopBotForAgent({
      workspaceId: ws.id,
      agentId: parsed.data.agentId,
      userId: session.user.id,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({
      bot: result.bot,
      runningCount: await countRunningBots(ws.id),
      maxConcurrent: MAX_CONCURRENT_QUANTS,
    });
  }

  if (parsed.data.action === "pause") {
    await prisma.botInstance.updateMany({
      where: { workspaceId: ws.id, status: "running" },
      data: { status: "paused" },
    });
    await prisma.auditEvent.create({
      data: {
        userId: session.user.id,
        action: "bot_pause",
        metaJson: { mode: ws.botMode, scope: "workspace" },
      },
    });
    return NextResponse.json({
      bot: null,
      runningCount: 0,
      maxConcurrent: MAX_CONCURRENT_QUANTS,
    });
  }

  if (parsed.data.action === "stop") {
    await prisma.botInstance.updateMany({
      where: { workspaceId: ws.id, status: { in: ["running", "paused"] } },
      data: { status: "stopped" },
    });
    await prisma.auditEvent.create({
      data: {
        userId: session.user.id,
        action: "bot_stop",
        metaJson: { mode: ws.botMode, scope: "workspace" },
      },
    });
    return NextResponse.json({
      bot: null,
      runningCount: 0,
      maxConcurrent: MAX_CONCURRENT_QUANTS,
    });
  }

  if (user?.killSwitch) {
    return NextResponse.json({ error: "Turn off the kill switch first." }, { status: 409 });
  }

  const armed = await prisma.strategyProfile.findMany({
    where: { workspaceId: ws.id, isActive: true, agentId: { not: null } },
    select: { agentId: true },
  });
  const agentIds = armed.map((p) => p.agentId!).filter(Boolean);
  if (agentIds.length === 0) {
    return NextResponse.json(
      { error: "Activate / arm at least one quant before starting." },
      { status: 409 },
    );
  }

  const started = [];
  const errors: string[] = [];
  for (const agentId of agentIds) {
    const result = await startBotForAgent({
      workspaceId: ws.id,
      agentId,
      userId: session.user.id,
      killSwitch: false,
    });
    if (result.ok) started.push(result.bot);
    else if (result.status === 409 && result.error.includes("At most")) {
      errors.push(result.error);
      break;
    } else {
      errors.push(result.error);
    }
  }

  return NextResponse.json({
    bot: started[0] ?? null,
    bots: started,
    runningCount: await countRunningBots(ws.id),
    maxConcurrent: MAX_CONCURRENT_QUANTS,
    errors: errors.length ? errors : undefined,
  });
}

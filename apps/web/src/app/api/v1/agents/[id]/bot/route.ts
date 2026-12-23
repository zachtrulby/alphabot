import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { usEquityMarketClock } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import {
  MAX_CONCURRENT_QUANTS,
  countRunningBots,
  pauseBotForAgent,
  startBotForAgent,
  stopBotForAgent,
} from "@/lib/concurrent-bots";

type Ctx = { params: Promise<{ id: string }> };

const postSchema = z.object({ action: z.enum(["start", "pause", "stop"]) });

export async function GET(_req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }
  const { id } = await ctx.params;
  const agent = await prisma.agent.findFirst({ where: { id, workspaceId: ws.id } });
  if (!agent) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const bot = await prisma.botInstance.findFirst({
    where: { workspaceId: ws.id, OR: [{ agentId: id }, { agentVersion: { agentId: id } }] },
    orderBy: { createdAt: "asc" },
  });
  const runningCount = await countRunningBots(ws.id);
  return NextResponse.json({
    bot,
    runningCount,
    maxConcurrent: MAX_CONCURRENT_QUANTS,
    market: usEquityMarketClock(),
  });
}

export async function POST(req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }
  const { id } = await ctx.params;
  const parsed = postSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const user = await prisma.user.findUnique({ where: { id: session.user.id } });
  if (parsed.data.action === "start") {
    const result = await startBotForAgent({
      workspaceId: ws.id,
      agentId: id,
      userId: session.user.id,
      killSwitch: user?.killSwitch ?? false,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    const runningCount = await countRunningBots(ws.id);
    return NextResponse.json({
      bot: result.bot,
      runningCount,
      maxConcurrent: MAX_CONCURRENT_QUANTS,
    });
  }

  if (parsed.data.action === "pause") {
    const result = await pauseBotForAgent({
      workspaceId: ws.id,
      agentId: id,
      userId: session.user.id,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    const runningCount = await countRunningBots(ws.id);
    return NextResponse.json({
      bot: result.bot,
      runningCount,
      maxConcurrent: MAX_CONCURRENT_QUANTS,
    });
  }

  const result = await stopBotForAgent({
    workspaceId: ws.id,
    agentId: id,
    userId: session.user.id,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  const runningCount = await countRunningBots(ws.id);
  return NextResponse.json({
    bot: result.bot,
    runningCount,
    maxConcurrent: MAX_CONCURRENT_QUANTS,
  });
}

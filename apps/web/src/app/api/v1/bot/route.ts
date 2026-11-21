import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { usEquityMarketClock } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const bot = await prisma.botInstance.findFirst({ where: { workspaceId: ws.id }, orderBy: { createdAt: "asc" } });
  return NextResponse.json({ bot, market: usEquityMarketClock() });
}

const postSchema = z.object({ action: z.enum(["start", "stop"]) });

/** Running bots are ticked by the worker scheduler (market hours for broker modes, always for paper). */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = postSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const ws = await getWorkspaceForUser(session.user.id);
  const user = await prisma.user.findUnique({ where: { id: session.user.id } });
  if (parsed.data.action === "start") {
    if (user?.killSwitch) return NextResponse.json({ error: "Turn off the kill switch first." }, { status: 409 });
    const profile = await prisma.strategyProfile.findFirst({ where: { workspaceId: ws.id, isActive: true } });
    if (!profile) return NextResponse.json({ error: "Activate a strategy profile first." }, { status: 409 });
  }
  const existing = await prisma.botInstance.findFirst({ where: { workspaceId: ws.id }, orderBy: { createdAt: "asc" } });
  const status = parsed.data.action === "start" ? "running" : "stopped";
  const bot = existing
    ? await prisma.botInstance.update({ where: { id: existing.id }, data: { status } })
    : await prisma.botInstance.create({ data: { workspaceId: ws.id, status } });
  await prisma.auditEvent.create({ data: { userId: session.user.id, action: `bot_${parsed.data.action}`, metaJson: { mode: ws.botMode } } });
  return NextResponse.json({ bot });
}

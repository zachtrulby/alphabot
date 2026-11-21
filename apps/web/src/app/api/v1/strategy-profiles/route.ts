import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { strategyProfileSchema } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { ensureAgentForProfile } from "@/lib/agents";

const postSchema = z.object({
  name: z.string().min(1),
  config: z.unknown(),
});

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const rows = await prisma.strategyProfile.findMany({
    where: { workspaceId: ws.id },
    orderBy: { updatedAt: "desc" },
  });
  return NextResponse.json({
    profiles: rows.map((r) => ({
      id: r.id,
      name: r.name,
      isActive: r.isActive,
      config: r.configJson,
      agentId: r.agentId,
    })),
  });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = postSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const config = strategyProfileSchema.parse(parsed.data.config);
  const ws = await getWorkspaceForUser(session.user.id);
  const row = await prisma.strategyProfile.create({
    data: {
      workspaceId: ws.id,
      name: parsed.data.name,
      configJson: config,
      isActive: false,
    },
  });
  // Dual-write Agent + AgentVersion so StrategyProfile is never a parallel-only UX.
  const agent = await ensureAgentForProfile(ws.id, row.id);
  return NextResponse.json({ id: row.id, agentId: agent?.id ?? null }, { status: 201 });
}

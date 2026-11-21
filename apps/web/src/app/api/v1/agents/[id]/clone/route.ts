import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { agentVersionConfigSchema } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import {
  createAgentWithVersion,
  isGamifiedAgentsEnabled,
  serializeVersion,
} from "@/lib/agents";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  displayName: z.string().min(1).max(80).optional(),
  versionId: z.string().min(1).optional(),
  activate: z.boolean().optional().default(false),
});

export async function POST(req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { id } = await ctx.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body", details: parsed.error.flatten() }, { status: 400 });
  }

  const source = await prisma.agent.findFirst({
    where: { id, workspaceId: ws.id },
    include: {
      activeVersion: true,
      versions: { orderBy: { version: "desc" }, take: 1 },
    },
  });
  if (!source) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const versionRow = parsed.data.versionId
    ? await prisma.agentVersion.findFirst({
        where: { id: parsed.data.versionId, agentId: source.id },
      })
    : (source.activeVersion ?? source.versions[0] ?? null);
  if (!versionRow) return NextResponse.json({ error: "No version to clone" }, { status: 404 });

  const config = agentVersionConfigSchema.parse(versionRow.configJson);
  const displayName = parsed.data.displayName ?? `${source.displayName} (copy)`;

  const { agent, version } = await createAgentWithVersion({
    workspaceId: ws.id,
    userId: session.user.id,
    displayName,
    origin: "clone",
    config: { ...config, name: displayName },
    changeSummary: `Cloned from ${source.slug}@v${versionRow.version}`,
    activate: parsed.data.activate,
    createdBy: "user",
  });

  return NextResponse.json(
    {
      id: agent.id,
      slug: agent.slug,
      displayName: agent.displayName,
      origin: agent.origin,
      version: serializeVersion(version),
    },
    { status: 201 },
  );
}

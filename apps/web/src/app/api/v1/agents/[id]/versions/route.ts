import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { publishAgentVersionBodySchema } from "@alphabot/core-domain";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled, publishAgentVersion, serializeVersion } from "@/lib/agents";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = publishAgentVersionBodySchema.extend({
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

  const version = await publishAgentVersion({
    workspaceId: ws.id,
    userId: session.user.id,
    agentId: id,
    config: parsed.data.config,
    changeSummary: parsed.data.changeSummary,
    activate: parsed.data.activate,
  });
  if (!version) return NextResponse.json({ error: "Not found" }, { status: 404 });

  return NextResponse.json({ version: serializeVersion(version) }, { status: 201 });
}

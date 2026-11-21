import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { activateAgentVersionBodySchema } from "@alphabot/core-domain";
import { getWorkspaceForUser } from "@/lib/workspace";
import { activateAgentVersion, isGamifiedAgentsEnabled, serializeVersion } from "@/lib/agents";

type Ctx = { params: Promise<{ id: string; versionId: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { id, versionId } = await ctx.params;
  const parsed = activateAgentVersionBodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body", details: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const result = await activateAgentVersion({
      workspaceId: ws.id,
      userId: session.user.id,
      agentId: id,
      versionId,
      resetPaper: parsed.data.resetPaper,
    });
    return NextResponse.json({
      ok: true,
      activeVersion: serializeVersion(result.version),
      strategyProfileId: result.profile.id,
    });
  } catch (e) {
    if (e instanceof Error && e.message === "VERSION_NOT_FOUND") {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    throw e;
  }
}

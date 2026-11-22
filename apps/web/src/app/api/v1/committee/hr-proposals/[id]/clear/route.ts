import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { executeHrProposal } from "@/lib/committee";

type Ctx = { params: Promise<{ id: string }> };

/** Board President clears an HR proposal → execute Hire / Modify / Fire. */
export async function POST(_req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { id } = await ctx.params;
  const result = await executeHrProposal({
    workspaceId: ws.id,
    userId: session.user.id,
    proposalId: id,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true, result: result.result });
}

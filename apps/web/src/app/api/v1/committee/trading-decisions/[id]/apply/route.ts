import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { applyTradingDecision } from "@/lib/committee";

type Ctx = { params: Promise<{ id: string }> };

/** Board applies a trading decision — no President vote. */
export async function POST(_req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { id } = await ctx.params;
  const result = await applyTradingDecision({
    workspaceId: ws.id,
    userId: session.user.id,
    decisionId: id,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true });
}

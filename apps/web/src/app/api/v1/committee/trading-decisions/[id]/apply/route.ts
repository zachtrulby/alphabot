import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { applyTradingDecision } from "@/lib/committee";

type Ctx = { params: Promise<{ id: string }> };

/** Apply a trading decision. Board actor may only apply pause and strict reduce_notional; ownerApproval required for risk-adding actions. */
export async function POST(req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const body = (await req.json().catch(() => ({}))) as { ownerApproval?: boolean };
  const { id } = await ctx.params;
  const result = await applyTradingDecision({
    workspaceId: ws.id,
    userId: session.user.id,
    decisionId: id,
    actor: body?.ownerApproval === true ? "owner" : "board",
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true });
}

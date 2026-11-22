import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";

type Ctx = { params: Promise<{ id: string }> };

/** Board dismisses an open trading evaluation without applying. */
export async function POST(_req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { id } = await ctx.params;
  const decision = await prisma.committeeTradingDecision.findFirst({
    where: { id, workspaceId: ws.id },
  });
  if (!decision) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (decision.status !== "open") {
    return NextResponse.json({ error: `Decision is ${decision.status}` }, { status: 409 });
  }

  await prisma.committeeTradingDecision.update({
    where: { id },
    data: { status: "dismissed" },
  });

  await prisma.auditEvent.create({
    data: {
      userId: session.user.id,
      action: "committee_trading_dismissed",
      metaJson: { decisionId: id, kind: decision.kind },
    },
  });

  return NextResponse.json({ ok: true });
}

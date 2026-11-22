import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { serializeBoardReport } from "@/lib/board-reports";

type Ctx = { params: Promise<{ id: string }> };

/** Send a draft report to the Boardroom inbox. */
export async function POST(_req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { id } = await ctx.params;
  const report = await prisma.boardReport.findFirst({
    where: { id, workspaceId: ws.id },
  });
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (report.status === "sent") {
    return NextResponse.json({ report: serializeBoardReport(report) });
  }

  const updated = await prisma.boardReport.update({
    where: { id },
    data: { status: "sent", sentAt: new Date() },
  });

  await prisma.auditEvent.create({
    data: {
      userId: session.user.id,
      action: "board_report_sent",
      metaJson: { reportId: id },
    },
  });

  return NextResponse.json({ report: serializeBoardReport(updated) });
}

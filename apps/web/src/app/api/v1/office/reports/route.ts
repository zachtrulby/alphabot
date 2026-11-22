import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { serializeBoardReport } from "@/lib/board-reports";

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const status = new URL(req.url).searchParams.get("status");
  const rows = await prisma.boardReport.findMany({
    where: {
      workspaceId: ws.id,
      ...(status === "sent" || status === "draft" ? { status } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return NextResponse.json({ reports: rows.map(serializeBoardReport) });
}

const createSchema = z.object({
  title: z.string().min(1).max(160),
  body: z.string().min(1).max(8000),
  /** If true, create already marked sent to Boardroom. */
  send: z.boolean().optional().default(false),
});

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const parsed = createSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body", details: parsed.error.flatten() }, { status: 400 });
  }

  const now = parsed.data.send ? new Date() : null;
  const report = await prisma.boardReport.create({
    data: {
      workspaceId: ws.id,
      title: parsed.data.title.trim(),
      body: parsed.data.body.trim(),
      status: parsed.data.send ? "sent" : "draft",
      createdByUserId: session.user.id,
      sentAt: now,
    },
  });

  await prisma.auditEvent.create({
    data: {
      userId: session.user.id,
      action: parsed.data.send ? "board_report_sent" : "board_report_drafted",
      metaJson: { reportId: report.id },
    },
  });

  return NextResponse.json({ report: serializeBoardReport(report) }, { status: 201 });
}

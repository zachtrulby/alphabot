import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { applyTradingDecision } from "@/lib/committee";
import { serializeBoardReport } from "@/lib/board-reports";
import { cannedReportsFor, floorWidePnl } from "@/lib/board-sentiment";
import { loadBoardInbox } from "@/lib/board-inbox";

/** Manager’s Office inbox: board directives + Floor sentiment + canned stakeholder packets. */
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const mode =
    new URL(req.url).searchParams.get("mode") ??
    (ws.botMode.startsWith("live") ? "live" : "paper");
  const inbox = await loadBoardInbox(ws.id, mode);
  return NextResponse.json(inbox);
}

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("apply_directive"),
    decisionId: z.string().min(1),
  }),
  z.object({
    action: z.literal("dismiss_directive"),
    decisionId: z.string().min(1),
  }),
  z.object({
    action: z.literal("send_canned"),
    cannedId: z.string().min(1),
    /** When true, mark report sent to Boardroom immediately. */
    send: z.boolean().optional().default(true),
  }),
  z.object({
    action: z.literal("refresh"),
  }),
]);

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const parsed = postSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body", details: parsed.error.flatten() }, { status: 400 });
  }

  const mode = ws.botMode.startsWith("live") ? "live" : "paper";

  if (parsed.data.action === "refresh") {
    const inbox = await loadBoardInbox(ws.id, mode);
    return NextResponse.json(inbox);
  }

  if (parsed.data.action === "apply_directive") {
    const result = await applyTradingDecision({
      workspaceId: ws.id,
      userId: session.user.id,
      decisionId: parsed.data.decisionId,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    const inbox = await loadBoardInbox(ws.id, mode);
    return NextResponse.json({ ok: true, inbox });
  }

  if (parsed.data.action === "dismiss_directive") {
    const row = await prisma.committeeTradingDecision.findFirst({
      where: { id: parsed.data.decisionId, workspaceId: ws.id, status: "open" },
    });
    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await prisma.committeeTradingDecision.update({
      where: { id: row.id },
      data: { status: "dismissed" },
    });
    await prisma.auditEvent.create({
      data: {
        userId: session.user.id,
        action: "committee_trading_dismissed",
        metaJson: { decisionId: row.id, via: "office_inbox" },
      },
    });
    const inbox = await loadBoardInbox(ws.id, mode);
    return NextResponse.json({ ok: true, inbox });
  }

  if (parsed.data.action === "send_canned") {
    const { cannedId, send } = parsed.data;
    const snap = await floorWidePnl(ws.id, mode);
    const canned = cannedReportsFor(snap).find((c) => c.id === cannedId);
    if (!canned) return NextResponse.json({ error: "Unknown canned report" }, { status: 404 });
    const markSent = send !== false;
    const now = markSent ? new Date() : null;
    const report = await prisma.boardReport.create({
      data: {
        workspaceId: ws.id,
        title: canned.title,
        body: canned.body,
        status: markSent ? "sent" : "draft",
        createdByUserId: session.user.id,
        sentAt: now,
      },
    });
    await prisma.auditEvent.create({
      data: {
        userId: session.user.id,
        action: markSent ? "board_report_sent" : "board_report_drafted",
        metaJson: { reportId: report.id, cannedId: canned.id, via: "office_inbox" },
      },
    });
    const inbox = await loadBoardInbox(ws.id, mode);
    return NextResponse.json({ ok: true, report: serializeBoardReport(report), inbox });
  }

  return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
}

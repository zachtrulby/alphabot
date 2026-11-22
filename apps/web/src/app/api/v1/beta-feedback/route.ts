import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import {
  BETA_FEEDBACK_CATEGORIES,
  serializeBetaFeedback,
} from "@/lib/beta-feedback";

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);

  const category = new URL(req.url).searchParams.get("category");
  const rows = await prisma.betaFeedback.findMany({
    where: {
      workspaceId: ws.id,
      ...(category && (BETA_FEEDBACK_CATEGORIES as readonly string[]).includes(category)
        ? { category }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return NextResponse.json({ feedback: rows.map(serializeBetaFeedback) });
}

const createSchema = z.object({
  category: z.enum(BETA_FEEDBACK_CATEGORIES),
  rating: z.number().int().min(1).max(5).optional().nullable(),
  body: z.string().min(1).max(4000),
  pageRoute: z.string().min(1).max(240),
});

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);

  const parsed = createSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body", details: parsed.error.flatten() }, { status: 400 });
  }

  const pageRoute = parsed.data.pageRoute.trim().slice(0, 240);
  const row = await prisma.betaFeedback.create({
    data: {
      workspaceId: ws.id,
      category: parsed.data.category,
      rating: parsed.data.rating ?? null,
      body: parsed.data.body.trim(),
      pageRoute: pageRoute.startsWith("/") ? pageRoute : `/${pageRoute}`,
      createdByUserId: session.user.id,
    },
  });

  await prisma.auditEvent.create({
    data: {
      userId: session.user.id,
      action: "beta_feedback_submitted",
      metaJson: { feedbackId: row.id, category: row.category, pageRoute: row.pageRoute },
    },
  });

  return NextResponse.json({ feedback: serializeBetaFeedback(row) }, { status: 201 });
}

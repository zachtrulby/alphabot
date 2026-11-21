import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";

const postSchema = z.object({
  symbol: z.string(),
  score: z.number().min(-1).max(1),
  source: z.string().default("manual"),
});

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const rows = await prisma.sentimentSnapshot.findMany({
    where: { workspaceId: ws.id },
    orderBy: { ts: "desc" },
    take: 50,
  });
  return NextResponse.json({ snapshots: rows });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = postSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const ws = await getWorkspaceForUser(session.user.id);
  const row = await prisma.sentimentSnapshot.create({
    data: {
      workspaceId: ws.id,
      symbol: parsed.data.symbol,
      score: parsed.data.score,
      source: parsed.data.source,
    },
  });
  return NextResponse.json({ id: row.id });
}

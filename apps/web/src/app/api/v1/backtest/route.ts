import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { backtestQueue } from "@/lib/queues";

const schema = z.object({
  strategyProfileId: z.string(),
  seed: z.number().int().optional(),
});

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const ws = await getWorkspaceForUser(session.user.id);
  const sp = await prisma.strategyProfile.findFirst({
    where: { id: parsed.data.strategyProfileId, workspaceId: ws.id },
  });
  if (!sp) return NextResponse.json({ error: "Profile not found" }, { status: 404 });

  const job = await backtestQueue.add("run", {
    workspaceId: ws.id,
    strategyProfileId: sp.id,
    seed: parsed.data.seed,
  });
  return NextResponse.json({ jobId: job.id, status: "queued" });
}

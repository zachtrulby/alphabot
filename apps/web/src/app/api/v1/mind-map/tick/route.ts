import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getWorkspaceForUser } from "@/lib/workspace";
import { signalQueue } from "@/lib/queues";

const bodySchema = z.object({
  symbol: z.string().optional(),
  botInstanceId: z.string().optional(),
});

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const job = await signalQueue.add("tick", {
    workspaceId: ws.id,
    botInstanceId: parsed.data.botInstanceId ?? null,
    symbol: parsed.data.symbol ?? null,
  });

  return NextResponse.json({ jobId: job.id, status: "queued" });
}

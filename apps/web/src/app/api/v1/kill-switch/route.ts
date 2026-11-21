import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { reconcileQueue } from "@/lib/queues";

const schema = z.object({ enabled: z.boolean() });

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  await prisma.user.update({
    where: { id: session.user.id },
    data: { killSwitch: parsed.data.enabled },
  });
  const ws = await getWorkspaceForUser(session.user.id);
  if (parsed.data.enabled) {
    await prisma.botInstance.updateMany({ where: { workspaceId: ws.id, status: "running" }, data: { status: "stopped" } });
    // Cancels every open bot order at the broker; positions are left alone (selling is a separate decision).
    await reconcileQueue.add("reconcile", { workspaceId: ws.id, cancelAll: "kill_switch" }, { priority: 1 });
  }
  await prisma.auditEvent.create({
    data: {
      userId: session.user.id,
      action: parsed.data.enabled ? "kill_switch_on" : "kill_switch_off",
      metaJson: {},
    },
  });
  return NextResponse.json({ ok: true, killSwitch: parsed.data.enabled });
}

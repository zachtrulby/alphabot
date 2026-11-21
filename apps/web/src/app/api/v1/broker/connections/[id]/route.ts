import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { SidecarBroker } from "@alphabot/venues";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { brokerFor, findBrokerConnection } from "@/lib/broker";

/** Revokes the connection: open bot orders must be cancelled first (kill switch does that). */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const ws = await getWorkspaceForUser(session.user.id);
  const vc = await findBrokerConnection(ws.id, id);
  if (!vc) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const open = await prisma.brokerOrder.count({
    where: { venueConnectionId: vc.id, status: { in: ["submitting", "submitted", "partially_filled", "unknown"] } },
  });
  if (open > 0) {
    return NextResponse.json({ error: `${open} bot order(s) still open. Turn on the kill switch to cancel them first.` }, { status: 409 });
  }
  try {
    const port = brokerFor(vc);
    if (port instanceof SidecarBroker) await port.unregister();
  } catch {
    // The sidecar may already have forgotten it; revoking locally is what matters.
  }
  await prisma.venueConnection.update({
    where: { id: vc.id },
    data: { status: "revoked", encryptedSessionToken: null, statusDetail: "Revoked by user" },
  });
  await prisma.auditEvent.create({ data: { userId: session.user.id, action: "broker_revoked", metaJson: { connectionId: vc.id } } });
  return NextResponse.json({ ok: true });
}

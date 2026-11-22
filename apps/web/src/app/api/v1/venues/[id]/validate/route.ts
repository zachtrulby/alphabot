import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { decryptSecret } from "@alphabot/core-domain/crypto";
import { createVenueFromPayload } from "@alphabot/venues";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const key = process.env.ENCRYPTION_KEY;
  if (!key) return NextResponse.json({ error: "Server missing ENCRYPTION_KEY" }, { status: 500 });
  const { id } = await ctx.params;
  const ws = await getWorkspaceForUser(session.user.id);
  const vc = await prisma.venueConnection.findFirst({
    where: { id, workspaceId: ws.id },
  });
  if (!vc) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const payload = decryptSecret(vc.encryptedPayload, key);
    const venue = createVenueFromPayload(vc.venueKind, payload);
    const balances = await venue.getBalances();
    await prisma.venueConnection.update({
      where: { id: vc.id },
      data: { lastValidatedAt: new Date() },
    });
    return NextResponse.json({ ok: true, balances: balances.slice(0, 30) });
  } catch (e) {
    return NextResponse.json(
      { ok: false, message: e instanceof Error ? e.message : "Validation failed" },
      { status: 502 },
    );
  }
}

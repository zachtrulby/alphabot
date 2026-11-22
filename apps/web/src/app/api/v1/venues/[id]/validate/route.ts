import { auth } from "@/auth";
import { decryptSecret } from "@alphabot/core-domain/crypto";
import { createVenueFromPayload } from "@alphabot/venues";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { v1DeprecatedJson } from "@/lib/v1-deprecated";

/** @deprecated V1 soft-deprecated — prefer Campus / Floor / broker connections APIs. */

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return v1DeprecatedJson({ error: "Unauthorized" }, { status: 401 });
  const key = process.env.ENCRYPTION_KEY;
  if (!key) return v1DeprecatedJson({ error: "Server missing ENCRYPTION_KEY" }, { status: 500 });
  const { id } = await ctx.params;
  const ws = await getWorkspaceForUser(session.user.id);
  const vc = await prisma.venueConnection.findFirst({
    where: { id, workspaceId: ws.id },
  });
  if (!vc) return v1DeprecatedJson({ error: "Not found" }, { status: 404 });

  try {
    const payload = decryptSecret(vc.encryptedPayload, key);
    const venue = createVenueFromPayload(vc.venueKind, payload);
    const balances = await venue.getBalances();
    await prisma.venueConnection.update({
      where: { id: vc.id },
      data: { lastValidatedAt: new Date() },
    });
    return v1DeprecatedJson({ ok: true, balances: balances.slice(0, 30) });
  } catch (e) {
    return v1DeprecatedJson(
      { ok: false, message: e instanceof Error ? e.message : "Validation failed" },
      { status: 502 },
    );
  }
}

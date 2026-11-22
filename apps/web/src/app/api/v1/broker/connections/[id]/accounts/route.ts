import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { brokerPayloadSchema } from "@alphabot/core-domain";
import { decryptSecret, encryptSecret } from "@alphabot/core-domain/crypto";
import { SidecarBroker } from "@alphabot/venues";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { brokerFor, encryptionKeyOrThrow, findBrokerConnection } from "@/lib/broker";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const ws = await getWorkspaceForUser(session.user.id);
  const vc = await findBrokerConnection(ws.id, id);
  if (!vc) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const payload = brokerPayloadSchema.parse(JSON.parse(decryptSecret(vc.encryptedPayload, encryptionKeyOrThrow())));
    const accounts = await brokerFor(vc).listAccounts();
    return NextResponse.json({
      accounts: accounts.map((a) => ({
        ...a,
        // Alpaca paper/live trading accounts are eligible; Webull stays cash-only.
        eligible:
          payload.broker === "alpaca" ||
          payload.broker === "mock" ||
          a.accountType.toLowerCase() === "cash",
      })),
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}

const postSchema = z.object({ accountId: z.string().min(1) });

/** Binds the connection to one cash account (margin accounts are out of scope for the beta). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = postSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const { id } = await ctx.params;
  const ws = await getWorkspaceForUser(session.user.id);
  const vc = await findBrokerConnection(ws.id, id);
  if (!vc) return NextResponse.json({ error: "Not found" }, { status: 404 });

  try {
    const accounts = await brokerFor(vc).listAccounts();
    const account = accounts.find((a) => a.accountId === parsed.data.accountId);
    if (!account) return NextResponse.json({ error: "Account not found on this connection" }, { status: 404 });
    const key = encryptionKeyOrThrow();
    const payload = brokerPayloadSchema.parse(JSON.parse(decryptSecret(vc.encryptedPayload, key)));
    if (payload.broker === "webull" && account.accountType.toLowerCase() !== "cash") {
      return NextResponse.json({ error: `Only cash accounts are supported (this one is ${account.accountType}).` }, { status: 409 });
    }
    const updated = await prisma.venueConnection.update({
      where: { id: vc.id },
      data: {
        encryptedPayload: encryptSecret(JSON.stringify({ ...payload, accountId: account.accountId }), key),
        statusDetail: `Account ${account.label ?? account.accountId}`,
      },
    });
    const port = brokerFor(updated);
    if (port instanceof SidecarBroker) await port.register();
    return NextResponse.json({ ok: true, accountId: account.accountId });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}

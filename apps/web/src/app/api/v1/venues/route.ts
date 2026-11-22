import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { venueKindSchema, cexCredentialsSchema } from "@alphabot/core-domain";
import { encryptSecret } from "@alphabot/core-domain/crypto";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";

const postSchema = z.object({
  venueKind: venueKindSchema,
  label: z.string().min(1),
  cex: z
    .object({
      useMock: z.boolean().optional(),
      exchangeId: z.string().optional(),
      apiKey: z.string().optional(),
      apiSecret: z.string().optional(),
      passphrase: z.string().optional(),
    })
    .optional(),
});

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const list = await prisma.venueConnection.findMany({
    where: { workspaceId: ws.id },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      venueKind: true,
      label: true,
      lastValidatedAt: true,
      createdAt: true,
    },
  });
  return NextResponse.json({ venues: list });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const key = process.env.ENCRYPTION_KEY;
  if (!key) {
    return NextResponse.json({ error: "Server missing ENCRYPTION_KEY" }, { status: 500 });
  }
  const parsed = postSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const ws = await getWorkspaceForUser(session.user.id);
  const { venueKind, label, cex } = parsed.data;

  let payloadJson: string;
  if (venueKind === "cex") {
    if (cex?.useMock) {
      payloadJson = JSON.stringify({ useMock: true });
    } else {
      const creds = cexCredentialsSchema.parse({
        exchangeId: cex?.exchangeId ?? "binance",
        apiKey: cex?.apiKey ?? "",
        apiSecret: cex?.apiSecret ?? "",
        passphrase: cex?.passphrase,
      });
      payloadJson = JSON.stringify(creds);
    }
  } else if (venueKind === "prediction") {
    payloadJson = JSON.stringify({});
  } else {
    payloadJson = JSON.stringify({ stub: true });
  }

  const encrypted = encryptSecret(payloadJson, key);
  const row = await prisma.venueConnection.create({
    data: {
      workspaceId: ws.id,
      venueKind,
      label,
      encryptedPayload: encrypted,
    },
  });
  return NextResponse.json({ id: row.id });
}

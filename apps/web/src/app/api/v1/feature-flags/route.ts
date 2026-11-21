import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";

const patchSchema = z.object({
  key: z.string().min(1),
  enabled: z.boolean(),
});

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const flags = await prisma.featureFlag.findMany({ where: { workspaceId: ws.id } });
  return NextResponse.json({ flags });
}

export async function PUT(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const ws = await getWorkspaceForUser(session.user.id);
  const row = await prisma.featureFlag.upsert({
    where: {
      workspaceId_key: { workspaceId: ws.id, key: parsed.data.key },
    },
    create: {
      workspaceId: ws.id,
      key: parsed.data.key,
      enabled: parsed.data.enabled,
    },
    update: { enabled: parsed.data.enabled },
  });
  return NextResponse.json({ ok: true, flag: row });
}

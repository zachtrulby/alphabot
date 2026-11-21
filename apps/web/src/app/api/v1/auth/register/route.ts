import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { strategyPresets, strategyProfileSchema } from "@alphabot/core-domain";

const bodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().optional(),
});

export async function POST(req: Request) {
  const json = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  const { email, password, name } = parsed.data;
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    return NextResponse.json({ error: "Email already registered" }, { status: 409 });
  }
  const passwordHash = await bcrypt.hash(password, 12);
  const balanced = strategyProfileSchema.parse(strategyPresets.balanced);
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash,
      name: name ?? null,
      workspace: {
        create: {
          botMode: "paper",
          paperPortfolio: { create: { cashUsd: 100_000, positions: [] } },
          strategyProfiles: {
            create: {
              name: balanced.name,
              configJson: balanced,
              isActive: true,
            },
          },
        },
      },
    },
    include: { workspace: true },
  });
  return NextResponse.json({
    ok: true,
    userId: user.id,
    workspaceId: user.workspace?.id,
  });
}

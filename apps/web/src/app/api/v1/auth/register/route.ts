import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { strategyPresets, strategyProfileSchema } from "@alphabot/core-domain";
import { ensureGamifiedAgentsFlag, lazyBackfillAgentsFromProfiles } from "@/lib/agents";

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
      // Local lab accounts remain disarmed even before their first restart.
      killSwitch: process.env.ALPHABOT_LOCAL_LAB === "1",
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

  // V2 bootstrap: Agent + Version for the default profile, flag on, BotInstance bound.
  if (user.workspace) {
    await ensureGamifiedAgentsFlag(user.workspace.id);
    await lazyBackfillAgentsFromProfiles(user.workspace.id);
    const agent = await prisma.agent.findFirst({
      where: { workspaceId: user.workspace.id },
      include: { strategyProfile: true },
    });
    if (agent?.activeVersionId) {
      const existingBot = await prisma.botInstance.findFirst({
        where: { workspaceId: user.workspace.id },
        orderBy: { createdAt: "asc" },
      });
      const bind = {
        strategyProfileId: agent.strategyProfile?.id ?? null,
        agentVersionId: agent.activeVersionId,
      };
      if (existingBot) {
        await prisma.botInstance.update({ where: { id: existingBot.id }, data: bind });
      } else {
        await prisma.botInstance.create({
          data: { workspaceId: user.workspace.id, status: "stopped", ...bind },
        });
      }
    }
  }

  return NextResponse.json({
    ok: true,
    userId: user.id,
    workspaceId: user.workspace?.id,
  });
}

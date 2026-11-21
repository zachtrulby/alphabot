import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { deriveRiskProfile, riskAnswersSchema, riskProfileSchema } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { lossLimitRecommendationFor } from "@/lib/risk";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const rp = riskProfileSchema.safeParse(ws.riskProfile);
  const recommendation = rp.success ? await lossLimitRecommendationFor(ws) : null;
  return NextResponse.json({
    riskProfile: rp.success ? rp.data : null,
    recommendation: recommendation?.rec ?? null,
    riskSource: recommendation?.riskSource ?? null,
    lossLimitUsd: ws.lossLimitUsd != null ? Number(ws.lossLimitUsd) : null,
  });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = riskAnswersSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const ws = await getWorkspaceForUser(session.user.id);
  const profile = deriveRiskProfile(parsed.data);
  const updated = await prisma.workspace.update({ where: { id: ws.id }, data: { riskProfile: profile } });
  await prisma.auditEvent.create({ data: { userId: session.user.id, action: "risk_profile_saved", metaJson: { level: profile.level } } });
  const recommendation = await lossLimitRecommendationFor(updated);
  return NextResponse.json({ riskProfile: profile, recommendation: recommendation?.rec ?? null, riskSource: recommendation?.riskSource ?? null });
}

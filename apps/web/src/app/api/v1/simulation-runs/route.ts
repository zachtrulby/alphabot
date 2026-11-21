import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const runs = await prisma.simulationRun.findMany({
    where: { workspaceId: ws.id },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  return NextResponse.json({
    runs: runs.map((r) => ({
      id: r.id,
      profileHash: r.profileHash,
      metrics: r.metricsJson,
      createdAt: r.createdAt,
    })),
  });
}

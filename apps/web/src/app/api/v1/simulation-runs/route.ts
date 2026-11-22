import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { v1DeprecatedJson } from "@/lib/v1-deprecated";

/** @deprecated V1 — prefer Arena / agent performance snapshots. Soft-kept for clients/MCP. */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return v1DeprecatedJson({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const runs = await prisma.simulationRun.findMany({
    where: { workspaceId: ws.id },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  return v1DeprecatedJson({
    runs: runs.map((r) => ({
      id: r.id,
      profileHash: r.profileHash,
      metrics: r.metricsJson,
      createdAt: r.createdAt,
    })),
  });
}

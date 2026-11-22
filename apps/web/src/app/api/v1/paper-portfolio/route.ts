import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { v1DeprecatedJson } from "@/lib/v1-deprecated";

/** @deprecated V1 — prefer Floor / Desk paper book surfaces. Soft-kept for clients/MCP. */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return v1DeprecatedJson({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const paper = await prisma.paperPortfolio.findUnique({ where: { workspaceId: ws.id } });
  if (!paper) {
    return v1DeprecatedJson({ cashUsd: 100_000, positions: [] });
  }
  return v1DeprecatedJson({
    cashUsd: Number(paper.cashUsd),
    positions: paper.positions,
  });
}

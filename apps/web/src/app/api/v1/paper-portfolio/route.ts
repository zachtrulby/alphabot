import { auth } from "@/auth";
import { paperStartingCashUsd } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { v1DeprecatedJson } from "@/lib/v1-deprecated";

/** @deprecated V1 soft-deprecated — prefer Campus / Floor / broker connections APIs. */

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return v1DeprecatedJson({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const paper = await prisma.paperPortfolio.findUnique({ where: { workspaceId: ws.id } });
  if (!paper) {
    return v1DeprecatedJson({
      cashUsd: paperStartingCashUsd(ws.tradingBudgetUsd != null ? Number(ws.tradingBudgetUsd) : null),
      positions: [],
    });
  }
  return v1DeprecatedJson({
    cashUsd: Number(paper.cashUsd),
    positions: paper.positions,
  });
}

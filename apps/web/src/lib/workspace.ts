import { paperStartingCashUsd } from "@alphabot/core-domain";
import { prisma } from "./prisma";

export async function getWorkspaceForUser(userId: string) {
  let ws = await prisma.workspace.findUnique({ where: { userId } });
  if (!ws) {
    const cashUsd = paperStartingCashUsd(null);
    ws = await prisma.workspace.create({
      data: {
        userId,
        botMode: "paper",
        paperPortfolio: { create: { cashUsd, positions: [] } },
      },
    });
  }
  if (!(await prisma.paperPortfolio.findUnique({ where: { workspaceId: ws.id } }))) {
    await prisma.paperPortfolio.create({
      data: {
        workspaceId: ws.id,
        cashUsd: paperStartingCashUsd(ws.tradingBudgetUsd != null ? Number(ws.tradingBudgetUsd) : null),
        positions: [],
      },
    });
  }
  return ws;
}

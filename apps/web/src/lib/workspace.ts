import { prisma } from "./prisma";

export async function getWorkspaceForUser(userId: string) {
  let ws = await prisma.workspace.findUnique({ where: { userId } });
  if (!ws) {
    ws = await prisma.workspace.create({
      data: {
        userId,
        botMode: "paper",
        paperPortfolio: { create: { cashUsd: 100_000, positions: [] } },
      },
    });
  }
  if (!(await prisma.paperPortfolio.findUnique({ where: { workspaceId: ws.id } }))) {
    await prisma.paperPortfolio.create({
      data: { workspaceId: ws.id, cashUsd: 100_000, positions: [] },
    });
  }
  return ws;
}

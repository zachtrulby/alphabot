-- Additive only: creates the balance snapshot table. No existing table, column or row is changed.
-- The running stack applies schema changes with "prisma db push"; this migration records the same change for "prisma migrate".

-- CreateTable
CREATE TABLE "BalanceSnapshot" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cashUsd" DECIMAL(20,8),
    "positionsValueUsd" DECIMAL(20,8),
    "totalBalanceUsd" DECIMAL(20,8),
    "status" TEXT NOT NULL DEFAULT 'ok',
    "source" TEXT,
    "detail" TEXT,

    CONSTRAINT "BalanceSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BalanceSnapshot_workspaceId_mode_capturedAt_idx" ON "BalanceSnapshot"("workspaceId", "mode", "capturedAt");

-- AddForeignKey
ALTER TABLE "BalanceSnapshot" ADD CONSTRAINT "BalanceSnapshot_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

import { recommendLossLimit, riskProfileSchema, strategyProfileSchema, type LossLimitRecommendation } from "@alphabot/core-domain";
import { estimateDayRisk95 } from "@alphabot/quant";
import type { Workspace } from "@alphabot/db";
import { prisma } from "./prisma";
import { workspaceMarketData } from "./broker";

const DEFAULT_BUDGET_USD = 100;

/**
 * Loss-limit recommendation for the workspace's budget, using the 95% one-day loss of the active strategy's
 * first symbol from real hourly bars (falls back to a 2% day when bars are unavailable).
 */
export async function lossLimitRecommendationFor(ws: Workspace): Promise<{ rec: LossLimitRecommendation; riskSource: string } | null> {
  const rp = riskProfileSchema.safeParse(ws.riskProfile);
  if (!rp.success) return null;
  const budgetUsd = ws.tradingBudgetUsd != null ? Number(ws.tradingBudgetUsd) : DEFAULT_BUDGET_USD;
  const active = await prisma.strategyProfile.findFirst({ where: { workspaceId: ws.id, isActive: true } });
  const profile = active ? strategyProfileSchema.safeParse(active.configJson) : null;
  const symbol = profile?.success ? profile.data.symbols[0] : "SPLG";

  let fraction = 0.02;
  let riskSource = "default 2% day (no bars available)";
  try {
    const md = await workspaceMarketData(ws.id);
    const bars = md ? await md.getBars(symbol ?? "SPLG", "1h", 200) : [];
    if (bars.length >= 30) {
      const r = estimateDayRisk95({ closes: bars.map((b) => b.close), barsPerDay: 7, paths: 2000, seed: 7 });
      fraction = r.fraction;
      riskSource = `${symbol}: ${r.sampleSize} hourly returns, ${r.paths} paths${md?.id === "mock" ? " (mock data)" : ""}`;
    }
  } catch {
    // keep default
  }
  return { rec: recommendLossLimit({ profile: rp.data, budgetUsd, dayRisk95Usd: fraction * budgetUsd }), riskSource };
}

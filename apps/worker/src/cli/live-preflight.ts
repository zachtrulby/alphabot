/**
 * Dry-run preflight for custodial live trading. Does not place orders.
 *
 *   node apps/worker/dist/cli/live-preflight.js you@example.com
 *   npm run live-preflight -- you@example.com
 *   docker compose -f infra/docker-compose.yml exec worker node apps/worker/dist/cli/live-preflight.js you@example.com
 *
 * Exit 0 when the workspace is ready for live_limited against a live broker.
 * Exit 1 when gates fail or the broker cannot be read. Exit 2 on usage errors.
 */
import {
  LIVE_MIN_PAPER_DECISIONS,
  LIVE_MIN_PAPER_HIT_RATE,
  evaluateLiveReadiness,
  pickPreferredBrokerConnection,
  riskProfileSchema,
} from "@alphabot/core-domain";
import { PrismaClient } from "@alphabot/db";
import { getActiveBroker } from "../lib/connections.js";

const prisma = new PrismaClient();

async function main() {
  const email = process.argv[2];
  if (!email || email.startsWith("-")) {
    console.error("usage: live-preflight.js <email>");
    process.exitCode = 2;
    return;
  }

  const user = await prisma.user.findUnique({ where: { email }, include: { workspace: true } });
  if (!user?.workspace) {
    console.error(`No user/workspace for ${email}`);
    process.exitCode = 1;
    return;
  }
  const ws = user.workspace;
  const brokers = await prisma.venueConnection.findMany({
    where: { workspaceId: ws.id, venueKind: "broker" },
  });
  const feeds = await prisma.venueConnection.count({
    where: { workspaceId: ws.id, venueKind: "market_data", status: "validated" },
  });
  const rp = riskProfileSchema.safeParse(ws.riskProfile);
  const paperProof = await prisma.agentMetricSnapshot.findFirst({
    where: {
      scopeKey: "",
      window: "30d",
      metricMode: "paper",
      decisionCount: { gte: LIVE_MIN_PAPER_DECISIONS },
      hitRate: { gte: LIVE_MIN_PAPER_HIT_RATE },
      agent: { workspaceId: ws.id, archivedAt: null },
    },
    orderBy: [{ hitRate: "desc" }, { decisionCount: "desc" }],
    select: { hitRate: true, decisionCount: true, agent: { select: { displayName: true } } },
  });

  const readiness = evaluateLiveReadiness({
    liveTradingEnabled: ws.liveTradingEnabled,
    riskProfileOk: rp.success,
    brokers: brokers.map((b) => ({
      status: b.status,
      environment: b.environment,
      tradeTestPassedAt: b.tradeTestPassedAt,
      updatedAt: b.updatedAt,
    })),
    marketDataFeedsValidated: feeds,
    tradingBudgetUsd: ws.tradingBudgetUsd != null ? Number(ws.tradingBudgetUsd) : null,
    lossLimitUsd: ws.lossLimitUsd != null ? Number(ws.lossLimitUsd) : null,
    killSwitch: user.killSwitch,
    paperProof: paperProof
      ? {
          hitRate: Number(paperProof.hitRate),
          decisionCount: paperProof.decisionCount,
          displayName: paperProof.agent.displayName,
        }
      : null,
    paperHitRateLabel: `Paper proof ≥ ${(LIVE_MIN_PAPER_HIT_RATE * 100).toFixed(0)}% hit-rate (n≥${LIVE_MIN_PAPER_DECISIONS})`,
    novice: rp.success && rp.data.level === "novice",
  });

  const preferred = pickPreferredBrokerConnection(brokers);
  console.log(`Preflight for ${email}`);
  console.log(`  workspace=${ws.id}`);
  console.log(`  botMode=${ws.botMode}`);
  console.log(
    `  preferredBroker=${
      preferred ? `${preferred.label} · ${preferred.environment ?? "?"} · ${preferred.status}` : "(none)"
    }`,
  );
  console.log("  readiness:");
  for (const item of readiness.items) {
    console.log(`    ${item.ok ? "OK" : "FAIL"}  ${item.code.padEnd(22)} ${item.label}${item.detail ? ` — ${item.detail}` : ""}`);
  }

  if (!readiness.ready) {
    console.error("\nNot ready for live trading. Fix FAIL items above (no orders were placed).");
    process.exitCode = 1;
    return;
  }

  if (!process.env.ENCRYPTION_KEY) {
    console.error("\nENCRYPTION_KEY is not set; cannot decrypt broker credentials to ping balances.");
    process.exitCode = 1;
    return;
  }

  const active = await getActiveBroker(prisma, ws.id);
  if (!active) {
    console.error("\nNo active validated broker after readiness passed (unexpected).");
    process.exitCode = 1;
    return;
  }
  if (active.environment !== "live") {
    console.error(`\nPreferred broker environment is "${active.environment}", not live. Refusing.`);
    process.exitCode = 1;
    return;
  }

  try {
    const [cash, positions, open] = await Promise.all([
      active.broker.getCashBalances(),
      active.broker.getPositions(),
      active.broker.listOpenOrders(),
    ]);
    console.log("\n  live broker ping (read-only):");
    console.log(
      `    cash settled=$${cash.settledCashUsd.toFixed(2)} unsettled=$${cash.unsettledCashUsd.toFixed(2)} frozen=$${cash.frozenCashUsd.toFixed(2)}`,
    );
    console.log(`    positions=${positions.length} openOrders=${open.length}`);
    console.log("\nREADY — Connect → Live (limited)… → confirm → Start bot. Kill switch cancels open bot orders (does not flatten).");
  } catch (e) {
    console.error(`\nBroker read failed: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

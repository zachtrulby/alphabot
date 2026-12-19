#!/usr/bin/env node
/**
 * Seed a rich paper-trading showcase workspace (no live broker keys).
 *
 * Usage (from repo root, with Postgres up and .env loaded):
 *   node --env-file=.env scripts/showcase/seed-demo.mjs
 *
 * Credentials (override with SHOWCASE_EMAIL / SHOWCASE_PASSWORD):
 *   showcase@alphabot.local / ShowcaseDemo1!
 */
import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import { strategyPresets } from "@alphabot/core-domain";

const prisma = new PrismaClient();

const EMAIL = process.env.SHOWCASE_EMAIL ?? "showcase@alphabot.local";
const PASSWORD = process.env.SHOWCASE_PASSWORD ?? "ShowcaseDemo1!";

const QUANTS = [
  {
    displayName: "Nova Momentum",
    slug: "nova-momentum",
    config: { ...strategyPresets.balanced, name: "Nova Momentum", rngSeed: 101 },
    pnls: [42, -12, 28, 15, -8, 33, 9, -5, 21, 18, -11, 27, 14, 6, -9, 31, 12, -4, 22, 19],
    running: true,
  },
  {
    displayName: "Harbor Mean-Revert",
    slug: "harbor-mean-revert",
    config: { ...strategyPresets.conservative, name: "Harbor Mean-Revert", rngSeed: 202 },
    pnls: [18, -6, 12, 8, -4, 15, 5, -3, 11, 9, -7, 14, 7, 3, -5, 16],
    running: true,
  },
  {
    displayName: "Pulse Scalp",
    slug: "pulse-scalp",
    config: {
      ...strategyPresets.experimental,
      name: "Pulse Scalp",
      symbols: ["BTC/USDT", "ETH/USDT", "SOL/USDT"],
      rngSeed: 303,
      maxNotionalUsd: 1500,
    },
    pnls: [55, -22, 31, -14, 40, 12, -9, 27, 8, -18, 36, 15],
    running: true,
  },
  {
    displayName: "Atlas Equity Desk",
    slug: "atlas-equity",
    config: {
      version: 1,
      name: "Atlas Equity Desk",
      symbols: ["SPLG", "QQQ", "IWM"],
      timeframes: ["1h", "24h"],
      monteCarloPaths: 2000,
      rngSeed: 404,
      maxNotionalUsd: 2500,
      maxDailyOrders: 30,
      maxDrawdownPct: 10,
      stdDevEntryMultiplier: 1.6,
      sentimentWeight: 0.15,
      slippageBps: 12,
      feeBps: 1,
    },
    pnls: [24, -8, 19, 11, -6, 17, 7, -3, 13, 10],
    running: false,
  },
];

const CARD_CHAIN = [
  ["MarketSnapshot", "Market snapshot", "BTC/USDT mid 67,420 · lag 42ms"],
  ["FeatureVector", "Multi-TF features", "z1h +0.82 · z24h +0.41 · vol regime mid"],
  ["Signal", "Entry signal", "Long bias · stdDev × 1.5 clear"],
  ["PolicyDecision", "Policy clear", "Budget OK · kill off · paper lane"],
  ["OrderIntent", "Order intent", "BUY BTC/USDT · $1,250 notional"],
  ["VenueResponse", "Venue ack", "Paper fill · mock quote"],
  ["PnLUpdate", "Fill · MTM", "+$18.40 unrealized on open"],
];

function configHash(config) {
  return createHash("sha256").update(JSON.stringify(config)).digest("hex");
}

function hoursAgo(h) {
  return new Date(Date.now() - h * 3600_000);
}

async function upsertUser() {
  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  const existing = await prisma.user.findUnique({
    where: { email: EMAIL },
    include: { workspace: true },
  });
  if (existing?.workspace) {
    // Wipe prior showcase rows for idempotent re-seeds.
    const wsId = existing.workspace.id;
    await prisma.hqEvent.deleteMany({ where: { workspaceId: wsId } });
    await prisma.hqSimSession.deleteMany({ where: { workspaceId: wsId } });
    await prisma.mindMapEdge.deleteMany({ where: { workspaceId: wsId } });
    await prisma.mindMapCard.deleteMany({ where: { workspaceId: wsId } });
    await prisma.botRun.deleteMany({ where: { workspaceId: wsId } });
    await prisma.agentTradeOutcome.deleteMany({ where: { workspaceId: wsId } });
    const agentIds = (
      await prisma.agent.findMany({ where: { workspaceId: wsId }, select: { id: true } })
    ).map((a) => a.id);
    if (agentIds.length) {
      await prisma.agentMetricSnapshot.deleteMany({ where: { agentId: { in: agentIds } } });
    }
    await prisma.shadowOpenLot.deleteMany({ where: { workspaceId: wsId } });
    await prisma.committeeHrProposal.deleteMany({ where: { workspaceId: wsId } });
    await prisma.committeeTradingDecision.deleteMany({ where: { workspaceId: wsId } });
    await prisma.boardReport.deleteMany({ where: { workspaceId: wsId } });
    await prisma.orderIntent.deleteMany({ where: { workspaceId: wsId } });
    await prisma.botInstance.deleteMany({ where: { workspaceId: wsId } });
    await prisma.ohlcvBar.deleteMany({ where: { workspaceId: wsId } });
    await prisma.strategyProfile.deleteMany({ where: { workspaceId: wsId } });
    // Clear activeVersion FK before deleting versions / agents.
    await prisma.agent.updateMany({
      where: { workspaceId: wsId },
      data: { activeVersionId: null },
    });
    await prisma.agentVersion.deleteMany({
      where: { agent: { workspaceId: wsId } },
    });
    await prisma.agent.deleteMany({ where: { workspaceId: wsId } });
    await prisma.venueConnection.deleteMany({ where: { workspaceId: wsId } });
    await prisma.featureFlag.deleteMany({ where: { workspaceId: wsId } });
    await prisma.user.update({
      where: { id: existing.id },
      data: { passwordHash, killSwitch: false, name: "Showcase President" },
    });
    await prisma.workspace.update({
      where: { id: wsId },
      data: { botMode: "paper", liveTradingEnabled: false },
    });
    await prisma.paperPortfolio.upsert({
      where: { workspaceId: wsId },
      create: {
        workspaceId: wsId,
        cashUsd: 94_280,
        positions: [
          { symbol: "BTC/USDT", quantity: 0.12, avgCost: 64_200 },
          { symbol: "ETH/USDT", quantity: 1.8, avgCost: 3_150 },
          { symbol: "SPLG", quantity: 40, avgCost: 68.4 },
        ],
      },
      update: {
        cashUsd: 94_280,
        positions: [
          { symbol: "BTC/USDT", quantity: 0.12, avgCost: 64_200 },
          { symbol: "ETH/USDT", quantity: 1.8, avgCost: 3_150 },
          { symbol: "SPLG", quantity: 40, avgCost: 68.4 },
        ],
      },
    });
    return { user: existing, workspaceId: wsId, created: false };
  }

  const user = await prisma.user.create({
    data: {
      email: EMAIL,
      passwordHash,
      name: "Showcase President",
      killSwitch: false,
      workspace: {
        create: {
          botMode: "paper",
          liveTradingEnabled: false,
          paperPortfolio: {
            create: {
              cashUsd: 94_280,
              positions: [
                { symbol: "BTC/USDT", quantity: 0.12, avgCost: 64_200 },
                { symbol: "ETH/USDT", quantity: 1.8, avgCost: 3_150 },
                { symbol: "SPLG", quantity: 40, avgCost: 68.4 },
              ],
            },
          },
        },
      },
    },
    include: { workspace: true },
  });
  return { user, workspaceId: user.workspace.id, created: true };
}

async function createQuant(workspaceId, userId, spec, index) {
  const agent = await prisma.agent.create({
    data: {
      workspaceId,
      slug: spec.slug,
      displayName: spec.displayName,
      origin: "preset",
    },
  });
  const version = await prisma.agentVersion.create({
    data: {
      agentId: agent.id,
      version: 1,
      configJson: spec.config,
      configHash: configHash(spec.config),
      changeSummary: "Showcase seed",
      createdBy: "preset",
    },
  });
  await prisma.agent.update({
    where: { id: agent.id },
    data: { activeVersionId: version.id },
  });
  await prisma.strategyProfile.create({
    data: {
      workspaceId,
      name: spec.displayName,
      configJson: spec.config,
      isActive: true,
      agentId: agent.id,
    },
  });
  const bot = await prisma.botInstance.create({
    data: {
      workspaceId,
      agentId: agent.id,
      agentVersionId: version.id,
      status: spec.running ? "running" : "stopped",
    },
  });

  const symbols = spec.config.symbols;
  const outcomes = [];
  for (let i = 0; i < spec.pnls.length; i++) {
    const pnl = spec.pnls[i];
    const side = pnl >= 0 && i % 7 === 0 ? "hold" : pnl >= 0 ? "sell" : i % 5 === 0 ? "buy" : "sell";
    const symbol = symbols[i % symbols.length];
    const resolvedAt = hoursAgo(spec.pnls.length - i + index);
    const notional = 400 + (i % 5) * 150;
    outcomes.push({
      workspaceId,
      agentId: agent.id,
      agentVersionId: version.id,
      metricMode: "paper",
      symbol,
      side: side === "buy" ? "buy" : side === "hold" ? "hold" : "sell",
      decisionAt: new Date(resolvedAt.getTime() - 45 * 60_000),
      resolvedAt,
      hit: pnl > 0,
      pnlUsd: pnl,
      notionalUsd: notional,
      idempotencyKey: `showcase:${spec.slug}:${i}`,
    });
  }
  await prisma.agentTradeOutcome.createMany({ data: outcomes });

  const profitUsd = spec.pnls.reduce((s, n) => s + n, 0);
  const hitRate = spec.pnls.filter((n) => n > 0).length / spec.pnls.length;
  const tradeCount = spec.pnls.length;
  const score = profitUsd * hitRate;
  for (const window of ["all", "7d", "30d"]) {
    await prisma.agentMetricSnapshot.create({
      data: {
        agentId: agent.id,
        agentVersionId: null,
        scopeKey: "",
        metricMode: "paper",
        window,
        hitRate,
        profitUsd,
        profitVolumeUsd: Math.abs(profitUsd) * 1.4,
        tradeCount,
        decisionCount: tradeCount,
        unit: "usd",
        score,
        scoreFormulaVersion: 1,
        sourceWatermark: hoursAgo(1),
      },
    });
  }

  return { agent, version, bot };
}

async function seedMindMap(workspaceId, quant) {
  const symbol = quant.config.symbols[0];
  const run = await prisma.botRun.create({
    data: {
      workspaceId,
      botInstanceId: quant.bot.id,
      agentId: quant.agent.id,
      agentVersionId: quant.version.id,
      symbol,
      status: "completed",
      completedAt: new Date(),
      metaJson: { showcase: true },
    },
  });

  let parentId = null;
  const cardIds = [];
  for (let i = 0; i < CARD_CHAIN.length; i++) {
    const [cardType, title, summary] = CARD_CHAIN[i];
    const card = await prisma.mindMapCard.create({
      data: {
        workspaceId,
        botRunId: run.id,
        botInstanceId: quant.bot.id,
        cardType,
        title,
        summary,
        payloadJson: {
          symbol,
          showcase: true,
          stage: i + 1,
          why:
            cardType === "Signal"
              ? "Momentum z-score cleared entry band with supportive 24h trend."
              : cardType === "PolicyDecision"
                ? "Paper budget remaining; kill switch off; max notional respected."
                : undefined,
        },
        parentCardId: parentId,
        createdAt: hoursAgo(0.5 - i * 0.02),
      },
    });
    if (parentId) {
      await prisma.mindMapEdge.create({
        data: {
          workspaceId,
          botRunId: run.id,
          fromCardId: parentId,
          toCardId: card.id,
          kind: "next",
          label: "then",
        },
      });
    }
    parentId = card.id;
    cardIds.push(card.id);
  }
  return { run, cardIds };
}

async function seedCampusExtras(workspaceId, userId, quants) {
  await prisma.featureFlag.createMany({
    data: [
      { workspaceId, key: "gamified_agents", enabled: true },
      { workspaceId, key: "getting_started_completed", enabled: true },
    ],
    skipDuplicates: true,
  });

  // Archived legacy quant for Wall of Legacies plaque.
  const legacyConfig = { ...strategyPresets.conservative, name: "Retired Scalper" };
  const legacy = await prisma.agent.create({
    data: {
      workspaceId,
      slug: "retired-scalper",
      displayName: "Retired Scalper",
      origin: "custom",
      archivedAt: hoursAgo(48),
    },
  });
  const legacyVer = await prisma.agentVersion.create({
    data: {
      agentId: legacy.id,
      version: 1,
      configJson: legacyConfig,
      configHash: configHash(legacyConfig),
      changeSummary: "Archived for showcase",
      createdBy: "user",
    },
  });
  await prisma.agent.update({
    where: { id: legacy.id },
    data: { activeVersionId: legacyVer.id },
  });

  await prisma.committeeHrProposal.create({
    data: {
      workspaceId,
      action: "hire",
      status: "pending",
      createdBy: "board",
      payloadJson: {
        displayName: "Echo Volatility",
        config: { ...strategyPresets.balanced, name: "Echo Volatility" },
        changeSummary: "Board proposes hire from MC Universe",
      },
    },
  });

  await prisma.committeeTradingDecision.create({
    data: {
      workspaceId,
      kind: "reduce_notional",
      status: "open",
      agentId: quants[0].agent.id,
      summary: "Trim Nova size 25% after session heat",
      detail: "Board asks President to reduce notional on Nova Momentum.",
      payloadJson: { reducePct: 25 },
      createdBy: "board",
    },
  });

  await prisma.boardReport.create({
    data: {
      workspaceId,
      title: "Floor brief · paper session",
      body: "Three quants running on paper. Nova leading session PnL. Simulation Lab replay available in HQ.",
      status: "sent",
      createdByUserId: userId,
      sentAt: hoursAgo(2),
    },
  });

  // Mock market-data venue (encrypted payload placeholder — never used for live).
  await prisma.venueConnection.create({
    data: {
      workspaceId,
      venueKind: "market_data",
      label: "Mock quotes",
      encryptedPayload: "showcase-mock",
      adapter: "mock",
      status: "validated",
      lastValidatedAt: new Date(),
    },
  });
}

async function main() {
  const { user, workspaceId, created } = await upsertUser();
  console.log(`${created ? "Created" : "Re-seeded"} user ${EMAIL} · workspace ${workspaceId}`);

  const quants = [];
  for (let i = 0; i < QUANTS.length; i++) {
    const q = await createQuant(workspaceId, user.id, QUANTS[i], i);
    quants.push({ ...q, config: QUANTS[i].config });
    console.log(`  quant ${QUANTS[i].displayName} (${q.bot.status})`);
  }

  await seedMindMap(workspaceId, quants[0]);
  await seedMindMap(workspaceId, quants[1]);
  await seedCampusExtras(workspaceId, user.id, quants);

  console.log(
    JSON.stringify(
      {
        ok: true,
        email: EMAIL,
        password: PASSWORD,
        workspaceId,
        primaryAgentId: quants[0].agent.id,
        agentIds: quants.map((q) => q.agent.id),
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

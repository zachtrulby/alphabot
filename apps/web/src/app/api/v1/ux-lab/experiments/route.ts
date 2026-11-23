import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { strategyProfileSchema, evaluateOrderIntent } from "@alphabot/core-domain";
import { computeSignal, runMonteCarloBacktest } from "@alphabot/quant";
import { prisma } from "@/lib/prisma";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { ENGINE, SCENARIOS, scenarioDataset } from "./scenarios";

export const runtime = "nodejs";
/** Read only persisted synthetic experiments in the authenticated workspace. */
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const query = z.object({ agentId: z.string().min(1).optional(), comparisonId: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(50).default(30) }).strict().safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!query.success) return NextResponse.json({ error: "Invalid experiment filters" }, { status: 400 });
  const ws = await prisma.workspace.findUnique({ where: { userId: session.user.id } });
  if (!ws || !(await isGamifiedAgentsEnabled(ws.id))) return NextResponse.json({ error: "Workspace unavailable" }, { status: 404 });
  if (query.data.agentId && !await prisma.agent.findFirst({ where: { id: query.data.agentId, workspaceId: ws.id } })) return NextResponse.json({ error: "Agent not found" }, { status: 404 });
  const runs = await prisma.botRun.findMany({
    where: { workspaceId: ws.id, ...(query.data.agentId ? { agentId: query.data.agentId } : {}), AND: [
      { metaJson: { path: ["engine"], equals: ENGINE } },
      ...(query.data.comparisonId ? [{ metaJson: { path: ["comparisonId"], equals: query.data.comparisonId } }] : []),
    ] },
    take: query.data.limit, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: { agent: true, agentVersion: true, _count: { select: { cards: true } }, cards: { where: { cardType: { in: ["Signal", "PolicyDecision"] } } } },
  });
  return NextResponse.json({ runs: runs.map(r => ({
    id: r.id, agentId: r.agentId, agentVersionId: r.agentVersionId, agentDisplayName: r.agent?.displayName ?? null,
    version: r.agentVersion?.version ?? null, config: r.agentVersion?.configJson ?? null,
    symbol: r.symbol, status: r.status, cardCount: r._count.cards, createdAt: r.createdAt.toISOString(), metaJson: r.metaJson,
    signal: r.cards.find(c => c.cardType === "Signal")?.payloadJson ?? null,
    policy: r.cards.find(c => c.cardType === "PolicyDecision")?.payloadJson ?? null,
  })) });
}

const requestSchema = z.object({
  agentId: z.string().min(1),
  versionIds: z.array(z.string().min(1)).min(1).max(2).refine(v => new Set(v).size === v.length),
  scenario: z.enum(SCENARIOS),
  seed: z.number().int().min(0).max(4294967295),
}).strict();

/** Synchronous, bounded synthetic simulation. No queue/broker/portfolio/outcome writer imports. */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = requestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose an agent, up to two distinct versions, scenario, and integer seed." }, { status: 400 });
  const ws = await prisma.workspace.findUnique({ where: { userId: session.user.id }, include: { user: true } });
  if (!ws || !(await isGamifiedAgentsEnabled(ws.id))) return NextResponse.json({ error: "Workspace unavailable" }, { status: 404 });
  if (ws.botMode !== "paper") return NextResponse.json({ error: "UX experiments require paper mode. No mode was changed." }, { status: 409 });
  const { agentId, versionIds, scenario, seed } = parsed.data;
  const agent = await prisma.agent.findFirst({ where: { id: agentId, workspaceId: ws.id, archivedAt: null } });
  if (!agent) return NextResponse.json({ error: "Agent not found" }, { status: 404 });
  const versions = await prisma.agentVersion.findMany({ where: { id: { in: versionIds }, agentId } });
  if (versions.length !== versionIds.length) return NextResponse.json({ error: "Version not found for this agent" }, { status: 404 });
  const ordered = versionIds.map(id => versions.find(v => v.id === id)!);
  const configs = ordered.map(v => strategyProfileSchema.safeParse(v.configJson));
  if (configs.some(c => !c.success)) return NextResponse.json({ error: "A saved version has an invalid strategy configuration." }, { status: 422 });
  const profiles = configs.map(c => { if (!c.success) throw new Error("Invalid config"); return c.data; });
  if (profiles.some(p => !p.symbols.length || p.symbols.length > 8 || p.monteCarloPaths > 5000)) {
    return NextResponse.json({ error: "This prototype supports 1–8 symbols and at most 5,000 paths. Save a bounded configuration version; the lab will not silently change it." }, { status: 422 });
  }
  const dataset = scenarioDataset(profiles, scenario, seed);
  const comparisonId = randomUUID();
  // All comparisons use this same immutable in-memory dataset and seed.
  const evaluated = profiles.map(profile => {
    const symbol = profile.symbols[0]!;
    const data = dataset.bars[symbol]!;
    const signal = computeSignal({
      closes1h: data["1h"]!.map(b => b.close), closes24h: data["24h"]!.map(b => b.close),
      holding: false, entryK: profile.stdDevEntryMultiplier,
    });
    // Explicit diagnostic sandbox: fresh fictional cash/book, actual workspace kill permission.
    // It explains rules; it never authorizes execution or reads/writes the real paper book.
    const policy = evaluateOrderIntent({ symbol, side: signal.action === "sell" ? "sell" : "buy", notionalUsd: profile.maxNotionalUsd }, profile, {
      mode: "paper", killSwitch: ws.user.killSwitch, ordersToday: 0, currentDrawdownPct: 0, openNotionalUsd: 0,
      budget: { tradingBudgetUsd: profile.maxNotionalUsd, deployedCapitalUsd: 0 },
      cash: { settledCashUsd: profile.maxNotionalUsd, frozenCashUsd: 0 }, heldNotionalUsd: 0,
    });
    const result = runMonteCarloBacktest({ profile, barsBySymbolTf: dataset.bars, seed });
    if (![...Object.values(result.metrics), ...result.equityCurve].every(Number.isFinite)) throw new Error("Simulation returned non-finite results");
    return { profile, symbol, signal, policy, ...result };
  });
  const results = await prisma.$transaction(async tx => {
    const saved = [];
    for (const [i, value] of evaluated.entries()) {
      const version = ordered[i]!;
      const meta = {
        engine: ENGINE, source: "synthetic", scenario, seed, dataHash: dataset.dataHash,
        generatorVersion: dataset.generatorVersion, comparisonId, agentVersionId: version.id,
        configHash: version.configHash, metrics: value.metrics,
        label: "Synthetic simulation — not historical performance",
      };
      const sim = await tx.simulationRun.create({ data: {
        workspaceId: ws.id, profileHash: version.configHash,
        metricsJson: { ...value.metrics, uxLab: meta }, equityCurve: value.equityCurve,
      } });
      const run = await tx.botRun.create({ data: {
        workspaceId: ws.id, agentId, agentVersionId: version.id, symbol: value.symbol,
        status: "completed", completedAt: new Date(), metaJson: { ...meta, simulationRunId: sim.id },
      } });
      const cards = [
        { cardType: "MarketSnapshot", title: `SYNTHETIC · ${scenario} · seed ${seed}`, summary: "Normalized generated prices, fixed synthetic clock. These are not historical market observations.", payloadJson: { source: "synthetic", dataHash: dataset.dataHash, generatorVersion: dataset.generatorVersion, barsBySymbolTf: dataset.bars, config: value.profile, configHash: version.configHash } },
        { cardType: "Signal", title: `Synthetic final-bar diagnostic · ${value.signal.action.toUpperCase()}`, summary: `${value.signal.reason}. First configured symbol only; starting with no position. This is not a replay of Monte Carlo path trades.`, payloadJson: { ...value.signal, symbol: value.symbol, holding: false, sentiment: "not supplied", config: value.profile } },
        { cardType: "PolicyDecision", title: "Execution policy diagnostic · no order created", summary: "Uses actual workspace kill protection and a fresh synthetic book/cash. A HOLD uses a hypothetical BUY to explain permissions. Diagnostic only; MC paths are independently simulated.", payloadJson: { ...value.policy, checks: value.policy.checks, context: { mode: "paper", killSwitch: ws.user.killSwitch, ordersToday: 0, currentDrawdownPct: 0, openNotionalUsd: 0, syntheticCashUsd: value.profile.maxNotionalUsd }, notionalUsd: value.profile.maxNotionalUsd } },
        { cardType: "MonteCarloSummary", title: "SYNTHETIC · engine outcomes", summary: `${value.metrics.paths} simulated paths. Aggregate engine outputs; no executed trades, real profit, rankings, or portfolio changes.`, payloadJson: { ...meta, equityCurve: value.equityCurve, limitations: ["first configured symbol", "20 synthetic steps per path", "aggregate paths, not trade replay", "existing return matrix calibration considers at most two bars", "no independent signal/path decision trace"] } },
      ];
      const cardIds: string[] = [];
      for (const [index, card] of cards.entries()) {
        const parentCardId = index === 0 ? null : index === 2 ? cardIds[1]! : cardIds[0]!;
        const created: { id: string } = await tx.mindMapCard.create({ data: { ...card, workspaceId: ws.id, botRunId: run.id, parentCardId } });
        cardIds.push(created.id);
      }
      for (const [from, to, kind, label] of [
        [0, 1, "causal", "Final-bar signal diagnostic"],
        [1, 2, "causal", "Hypothetical permission check"],
        [0, 3, "performance_link", "Independent Monte Carlo distribution"],
      ] as const) {
        await tx.mindMapEdge.create({ data: { workspaceId: ws.id, botRunId: run.id, fromCardId: cardIds[from]!, toCardId: cardIds[to]!, kind, label } });
      }
      saved.push({ runId: run.id, simulationRunId: sim.id, versionId: version.id, version: version.version, ...meta });
    }
    await tx.auditEvent.create({ data: { userId: session.user.id, action: "ux_lab_synthetic_simulation", metaJson: { comparisonId, scenario, seed, dataHash: dataset.dataHash, runIds: saved.map(r => r.runId) } } });
    return saved;
  }, { timeout: 15000 });
  return NextResponse.json({ comparisonId, source: "synthetic", results }, { status: 201 });
}

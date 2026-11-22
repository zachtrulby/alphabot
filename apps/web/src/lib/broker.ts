import {
  LIVE_MIN_PAPER_DECISIONS,
  LIVE_MIN_PAPER_HIT_RATE,
  riskProfileSchema,
} from "@alphabot/core-domain";
import { decryptSecret, encryptSecret } from "@alphabot/core-domain/crypto";
import {
  CompositeMarketData,
  MockMarketData,
  SidecarBroker,
  brokerFromConnectionRow,
  createMarketData,
  sidecarEnvFromProcess,
  type BrokerPort,
  type MarketDataPort,
} from "@alphabot/venues";
import type { VenueConnection, Workspace } from "@alphabot/db";
import { prisma } from "./prisma";

export function encryptionKeyOrThrow(): string {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) throw new Error("Server missing ENCRYPTION_KEY");
  return key;
}

/** Mock brokers go through the sidecar when it is configured, so web and worker share one mock account. */
export function defaultAdapterFor(broker: "alpaca" | "webull" | "mock"): "sidecar" | "inprocess" {
  if (broker === "alpaca") return "inprocess";
  if (broker === "webull") return "sidecar";
  return sidecarEnvFromProcess() ? "sidecar" : "inprocess";
}

export function brokerFor(vc: VenueConnection): BrokerPort {
  return brokerFromConnectionRow(vc, encryptionKeyOrThrow(), sidecarEnvFromProcess());
}

export async function findBrokerConnection(workspaceId: string, id: string) {
  return prisma.venueConnection.findFirst({ where: { id, workspaceId, venueKind: "broker" } });
}

export async function persistSessionToken(vc: VenueConnection, broker: BrokerPort) {
  if (!(broker instanceof SidecarBroker)) return null;
  const status = await broker.session();
  if (status.sessionToken) {
    const key = encryptionKeyOrThrow();
    const next = JSON.stringify(status.sessionToken);
    const current = vc.encryptedSessionToken ? decryptSecret(vc.encryptedSessionToken, key) : null;
    if (current !== next) {
      await prisma.venueConnection.update({ where: { id: vc.id }, data: { encryptedSessionToken: encryptSecret(next, key) } });
    }
  }
  return status;
}

export function publicConnection(vc: VenueConnection) {
  return {
    id: vc.id,
    venueKind: vc.venueKind,
    label: vc.label,
    adapter: vc.adapter,
    environment: vc.environment,
    status: vc.status,
    statusDetail: vc.statusDetail,
    tradeTestPassedAt: vc.tradeTestPassedAt,
    lastValidatedAt: vc.lastValidatedAt,
    createdAt: vc.createdAt,
  };
}

export async function workspaceMarketData(workspaceId: string, allowMock = true): Promise<MarketDataPort | null> {
  const key = encryptionKeyOrThrow();
  const conns = await prisma.venueConnection.findMany({
    where: { workspaceId, venueKind: "market_data", status: { in: ["validated", "pending"] } },
  });
  const sources: MarketDataPort[] = [];
  for (const c of conns) {
    try {
      sources.push(createMarketData(decryptSecret(c.encryptedPayload, key)));
    } catch {
      // skip broken feed configs
    }
  }
  if (sources.length === 0) return allowMock ? new MockMarketData({ source: "mock" }) : null;
  return sources.length === 1 ? sources[0]! : new CompositeMarketData(sources);
}

export type ReadinessItem = { code: string; ok: boolean; label: string; detail?: string };

const SANDBOX_DAYS_NOVICE = 7;

/** Everything that must be true before a workspace may switch to live_limited / live_full. */
export async function liveReadiness(ws: Workspace): Promise<{ ready: boolean; items: ReadinessItem[] }> {
  const brokers = await prisma.venueConnection.findMany({ where: { workspaceId: ws.id, venueKind: "broker" } });
  const validated = brokers.filter((b) => b.status === "validated");
  const sandboxPassed = brokers
    .filter((b) => b.environment === "sandbox" && b.tradeTestPassedAt)
    .map((b) => b.tradeTestPassedAt!.getTime())
    .sort((a, b) => a - b)[0];
  const feeds = await prisma.venueConnection.count({ where: { workspaceId: ws.id, venueKind: "market_data", status: "validated" } });
  const rp = riskProfileSchema.safeParse(ws.riskProfile);
  const novice = rp.success && rp.data.level === "novice";
  const sandboxDays = sandboxPassed ? (Date.now() - sandboxPassed) / 86_400_000 : 0;
  const user = await prisma.user.findUnique({ where: { id: ws.userId } });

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

  const items: ReadinessItem[] = [
    { code: "LIVE_BETA", ok: ws.liveTradingEnabled, label: "Workspace is in the live beta", detail: ws.liveTradingEnabled ? undefined : "An operator enables this" },
    { code: "RISK_PROFILE", ok: rp.success, label: "Risk questionnaire completed" },
    { code: "BROKER", ok: validated.length > 0, label: "Broker connection validated" },
    { code: "SANDBOX_TRADE_TEST", ok: !!sandboxPassed, label: "Sandbox test order placed and cancelled" },
    { code: "MARKET_DATA", ok: feeds > 0, label: "Real-time market data feed connected" },
    { code: "BUDGET", ok: ws.tradingBudgetUsd != null && Number(ws.tradingBudgetUsd) > 0, label: "Trading budget set" },
    { code: "LOSS_LIMIT", ok: ws.lossLimitUsd != null, label: "Loss limit set" },
    { code: "KILL_SWITCH_OFF", ok: !(user?.killSwitch ?? false), label: "Kill switch is off" },
    {
      code: "PAPER_HIT_RATE",
      ok: !!paperProof,
      label: `Paper proof ≥ ${(LIVE_MIN_PAPER_HIT_RATE * 100).toFixed(0)}% hit-rate (n≥${LIVE_MIN_PAPER_DECISIONS})`,
      detail: paperProof
        ? `${paperProof.agent.displayName}: ${(Number(paperProof.hitRate) * 100).toFixed(1)}% · n=${paperProof.decisionCount}`
        : "No quant clears the paper floor yet — stay paper-first",
    },
  ];
  if (novice) {
    items.push({
      code: "NOVICE_SANDBOX_DAYS",
      ok: sandboxDays >= SANDBOX_DAYS_NOVICE,
      label: `${SANDBOX_DAYS_NOVICE} days on sandbox before live (new traders)`,
      detail: `${Math.floor(sandboxDays)} of ${SANDBOX_DAYS_NOVICE} days`,
    });
  }
  return { ready: items.every((i) => i.ok), items };
}

import {
  LIVE_MIN_PAPER_DECISIONS,
  LIVE_MIN_PAPER_HIT_RATE,
  evaluateLiveReadiness,
  riskProfileSchema,
  type LiveReadinessItem,
} from "@alphabot/core-domain";
import { decryptSecret, encryptSecret } from "@alphabot/core-domain/crypto";
import { marketDataPayloadSchema } from "@alphabot/core-domain";
import {
  CompositeMarketData,
  MockMarketData,
  SidecarBroker,
  brokerFromConnectionRow,
  createMarketData,
  selectMarketDataSources,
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
  const selected = selectMarketDataSources(sources);
  if (selected.length === 0) return allowMock ? new MockMarketData({ source: "mock" }) : null;
  return selected.length === 1 ? selected[0]! : new CompositeMarketData(selected);
}

/** Revoke stored Mock market-data rows when a real provider is connected. */
export async function revokeMockMarketDataConnections(workspaceId: string, key = encryptionKeyOrThrow()): Promise<number> {
  const rows = await prisma.venueConnection.findMany({
    where: { workspaceId, venueKind: "market_data", status: { in: ["validated", "pending", "error"] } },
  });
  let revoked = 0;
  for (const row of rows) {
    try {
      const payload = marketDataPayloadSchema.parse(JSON.parse(decryptSecret(row.encryptedPayload, key)));
      if (payload.vendor !== "mock") continue;
      await prisma.venueConnection.update({
        where: { id: row.id },
        data: { status: "revoked", statusDetail: "Superseded by a real market-data provider" },
      });
      revoked += 1;
    } catch {
      // skip undecryptable / non-mock rows
    }
  }
  return revoked;
}

/** True when the workspace already has a non-Mock market-data connection. */
export async function hasRealMarketDataConnection(workspaceId: string, key = encryptionKeyOrThrow()): Promise<boolean> {
  const rows = await prisma.venueConnection.findMany({
    where: { workspaceId, venueKind: "market_data", status: { not: "revoked" } },
  });
  for (const row of rows) {
    try {
      const payload = marketDataPayloadSchema.parse(JSON.parse(decryptSecret(row.encryptedPayload, key)));
      if (payload.vendor !== "mock") return true;
    } catch {
      // skip
    }
  }
  return false;
}

export type ReadinessItem = LiveReadinessItem;

/** Everything that must be true before a workspace may switch to live_limited / live_full. */
export async function liveReadiness(ws: Workspace): Promise<{ ready: boolean; items: ReadinessItem[] }> {
  const brokers = await prisma.venueConnection.findMany({ where: { workspaceId: ws.id, venueKind: "broker" } });
  const feeds = await prisma.venueConnection.count({
    where: { workspaceId: ws.id, venueKind: "market_data", status: "validated" },
  });
  const rp = riskProfileSchema.safeParse(ws.riskProfile);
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

  return evaluateLiveReadiness({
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
    killSwitch: user?.killSwitch ?? false,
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
}

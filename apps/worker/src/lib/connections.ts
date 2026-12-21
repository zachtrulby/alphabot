import type { PrismaClient } from "@alphabot/db";
import { pickPreferredBrokerConnection } from "@alphabot/core-domain";
import { encryptSecret, decryptSecret } from "@alphabot/core-domain/crypto";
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
  type QuoteSample,
} from "@alphabot/venues";

export const encryptionKey = process.env.ENCRYPTION_KEY ?? "";

export type ActiveBroker = {
  connectionId: string;
  environment: string;
  broker: BrokerPort;
  tradeTestPassedAt: Date | null;
  createdAt: Date;
};

/**
 * The workspace's preferred validated broker, or null.
 * Live connections win over sandbox/paper so live_limited never silently hits a paper API
 * when live keys are also validated.
 */
export async function getActiveBroker(prisma: PrismaClient, workspaceId: string): Promise<ActiveBroker | null> {
  if (!encryptionKey) return null;
  const rows = await prisma.venueConnection.findMany({
    where: { workspaceId, venueKind: "broker", status: "validated" },
  });
  const vc = pickPreferredBrokerConnection(rows);
  if (!vc) return null;
  const broker = brokerFromConnectionRow(vc, encryptionKey, sidecarEnvFromProcess());
  return {
    connectionId: vc.id,
    environment: vc.environment ?? "sandbox",
    broker,
    tradeTestPassedAt: vc.tradeTestPassedAt,
    createdAt: vc.createdAt,
  };
}

/** Persist the sidecar's refreshed 2FA token (encrypted) so it survives sidecar restarts. */
export async function persistSessionToken(prisma: PrismaClient, connectionId: string, broker: BrokerPort): Promise<void> {
  if (!(broker instanceof SidecarBroker) || !encryptionKey) return;
  const status = await broker.session().catch(() => null);
  if (!status?.sessionToken) return;
  const vc = await prisma.venueConnection.findUnique({ where: { id: connectionId } });
  const current = vc?.encryptedSessionToken ? decryptSecret(vc.encryptedSessionToken, encryptionKey) : null;
  const next = JSON.stringify(status.sessionToken);
  if (current === next) return;
  await prisma.venueConnection.update({
    where: { id: connectionId },
    data: { encryptedSessionToken: encryptSecret(next, encryptionKey) },
  });
}

/**
 * Free vendor feeds configured for the workspace, plus the broker's own quotes only when the
 * `broker_quotes` flag is on (Webull quotes are used only if they are free; WEBULL_PLAN 9.1).
 * Paper mode without any feed falls back to the deterministic mock.
 */
export async function getMarketData(
  prisma: PrismaClient,
  workspaceId: string,
  opts: { broker?: BrokerPort | null; allowMock: boolean },
): Promise<MarketDataPort | null> {
  const sources: MarketDataPort[] = [];
  if (encryptionKey) {
    const conns = await prisma.venueConnection.findMany({
      where: { workspaceId, venueKind: "market_data", status: { in: ["validated", "pending"] } },
    });
    for (const c of conns) {
      try {
        sources.push(createMarketData(decryptSecret(c.encryptedPayload, encryptionKey)));
      } catch {
        // A broken feed config must not take down the others.
      }
    }
  }
  const brokerQuotes = await prisma.featureFlag.findUnique({ where: { workspaceId_key: { workspaceId, key: "broker_quotes" } } });
  if (brokerQuotes?.enabled && opts.broker instanceof SidecarBroker) sources.push(opts.broker);
  const selected = selectMarketDataSources(sources);
  if (selected.length === 0) return opts.allowMock ? new MockMarketData({ source: "mock" }) : null;

  return new CompositeMarketData(selected, {
    onSamples: (samples: QuoteSample[]) => {
      const rows = samples.filter((s) => s.ok);
      if (rows.length === 0) return;
      void prisma.marketDataSample
        .createMany({
          data: rows.map((s) => ({
            workspaceId,
            source: s.source,
            symbol: s.symbol,
            lagMs: Math.round(s.lagMs),
            spreadBps: Number.isFinite(s.spreadBps) ? s.spreadBps : 0,
          })),
        })
        .catch(() => undefined);
    },
  });
}

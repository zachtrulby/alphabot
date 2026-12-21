import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { marketDataPayloadSchema } from "@alphabot/core-domain";
import { encryptSecret } from "@alphabot/core-domain/crypto";
import { createMarketData, quoteAgeMs, quoteSpreadBps } from "@alphabot/venues";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import {
  encryptionKeyOrThrow,
  hasRealMarketDataConnection,
  publicConnection,
  revokeMockMarketDataConnections,
} from "@/lib/broker";

const TEST_SYMBOL = "SPLG";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const rows = await prisma.venueConnection.findMany({
    where: { workspaceId: ws.id, venueKind: "market_data", status: { not: "revoked" } },
    orderBy: { createdAt: "desc" },
  });
  const since = new Date(Date.now() - 7 * 86_400_000);
  const stats = await prisma.marketDataSample.groupBy({
    by: ["source"],
    where: { workspaceId: ws.id, ts: { gte: since } },
    _avg: { lagMs: true, spreadBps: true, fillGapBps: true },
    _count: { _all: true },
  });
  return NextResponse.json({
    connections: rows.map(publicConnection),
    comparison: stats.map((s) => ({
      source: s.source,
      samples: s._count._all,
      avgLagMs: s._avg.lagMs,
      avgSpreadBps: s._avg.spreadBps,
      avgFillGapBps: s._avg.fillGapBps,
    })),
  });
}

/** Adds a free real-time feed and proves it with a live quote. */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = marketDataPayloadSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const ws = await getWorkspaceForUser(session.user.id);
  let key: string;
  try {
    key = encryptionKeyOrThrow();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }

  // Mock is for demo/dev only — refuse it once a real feed is already connected.
  if (parsed.data.vendor === "mock" && (await hasRealMarketDataConnection(ws.id, key))) {
    return NextResponse.json(
      { error: "Mock market data cannot be added while a real market-data provider is connected. Revoke the real feed first." },
      { status: 409 },
    );
  }

  const payloadJson = JSON.stringify(parsed.data);

  let status = "validated";
  let statusDetail: string | null = null;
  let test: Record<string, unknown> | null = null;
  try {
    const md = createMarketData(payloadJson);
    const q = await md.getQuote(TEST_SYMBOL);
    test = { symbol: q.symbol, bid: q.bid, ask: q.ask, last: q.last, ageMs: quoteAgeMs(q), spreadBps: quoteSpreadBps(q), hasBidAsk: md.hasBidAsk !== false };
    if (md.hasBidAsk === false) statusDetail = "Trades only (no bid/ask): used for freshness, never for limit prices";
  } catch (e) {
    status = "error";
    statusDetail = (e as Error).message;
  }

  // A validated real feed supersedes any leftover Mock connection from Getting Started.
  if (status === "validated" && parsed.data.vendor !== "mock") {
    await revokeMockMarketDataConnections(ws.id, key);
  }

  const vc = await prisma.venueConnection.create({
    data: {
      workspaceId: ws.id,
      venueKind: "market_data",
      label: parsed.data.vendor[0]!.toUpperCase() + parsed.data.vendor.slice(1),
      encryptedPayload: encryptSecret(payloadJson, key),
      status,
      statusDetail,
      lastValidatedAt: status === "validated" ? new Date() : null,
    },
  });
  return NextResponse.json({ connection: publicConnection(vc), test }, { status: status === "validated" ? 200 : 502 });
}

import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { brokerEnvironmentSchema, brokerPayloadSchema } from "@alphabot/core-domain";
import { encryptSecret } from "@alphabot/core-domain/crypto";
import { SidecarBroker } from "@alphabot/venues";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import {
  brokerFor,
  defaultAdapterFor,
  encryptionKeyOrThrow,
  hasRealMarketDataConnection,
  publicConnection,
  revokeMockMarketDataConnections,
} from "@/lib/broker";

const postSchema = z.object({
  broker: z.enum(["alpaca", "webull", "mock"]),
  environment: brokerEnvironmentSchema,
  label: z.string().min(1).max(80).optional(),
  appKey: z.string().optional(),
  appSecret: z.string().optional(),
  keyId: z.string().optional(),
  secretKey: z.string().optional(),
});

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  const rows = await prisma.venueConnection.findMany({
    where: { workspaceId: ws.id, venueKind: "broker", status: { not: "revoked" } },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({ connections: rows.map(publicConnection) });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = postSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const ws = await getWorkspaceForUser(session.user.id);
  const { broker, environment, appKey, appSecret, keyId, secretKey } = parsed.data;

  if (environment === "live") {
    if (!ws.liveTradingEnabled) {
      return NextResponse.json({ error: "Live connections are limited to the live beta." }, { status: 403 });
    }
    const sandboxPassed = await prisma.venueConnection.count({
      where: { workspaceId: ws.id, venueKind: "broker", environment: "sandbox", tradeTestPassedAt: { not: null } },
    });
    if (!sandboxPassed) {
      return NextResponse.json({ error: "Pass the sandbox test order before connecting a live account." }, { status: 409 });
    }
  }

  const payload = brokerPayloadSchema.safeParse(
    broker === "mock"
      ? { broker, environment: "sandbox" }
      : broker === "alpaca"
        ? { broker, environment, keyId, secretKey }
        : { broker, environment, appKey, appSecret },
  );
  if (!payload.success) return NextResponse.json({ error: payload.error.flatten() }, { status: 400 });

  let key: string;
  try {
    key = encryptionKeyOrThrow();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  const labelDefault =
    broker === "alpaca" ? "Alpaca" : broker === "webull" ? "Webull" : "Mock broker";
  const vc = await prisma.venueConnection.create({
    data: {
      workspaceId: ws.id,
      venueKind: "broker",
      label: parsed.data.label ?? `${labelDefault} (${payload.data.environment})`,
      encryptedPayload: encryptSecret(JSON.stringify(payload.data), key),
      adapter: defaultAdapterFor(broker),
      environment: payload.data.environment,
      status: "pending",
    },
  });
  await prisma.auditEvent.create({
    data: { userId: session.user.id, action: "broker_connected", metaJson: { connectionId: vc.id, broker, environment } },
  });

  try {
    const port = brokerFor(vc);
    if (broker === "alpaca") {
      // Prove keys immediately: read cash so onboarding can show account balance.
      const cash = await port.getCashBalances();
      const accounts = await port.listAccounts();
      const detail = `Cash $${cash.settledCashUsd.toFixed(2)}${accounts[0]?.label ? ` · ${accounts[0].label}` : ""}`;
      const updated = await prisma.venueConnection.update({
        where: { id: vc.id },
        data: { status: "pending", statusDetail: detail, lastValidatedAt: new Date() },
      });
      // Also stash the same keys as a market-data feed when missing (IEX quotes).
      // A prior Mock feed must not block Alpaca — revoke Mock and create the real feed.
      if (payload.data.broker === "alpaca") {
        const hasReal = await hasRealMarketDataConnection(ws.id, key);
        if (!hasReal) {
          await revokeMockMarketDataConnections(ws.id, key);
          await prisma.venueConnection.create({
            data: {
              workspaceId: ws.id,
              venueKind: "market_data",
              label: "Alpaca",
              encryptedPayload: encryptSecret(
                JSON.stringify({ vendor: "alpaca", keyId: payload.data.keyId, secretKey: payload.data.secretKey }),
                key,
              ),
              status: "validated",
              lastValidatedAt: new Date(),
            },
          });
        }
      }
      return NextResponse.json({
        connection: publicConnection(updated),
        session: { state: "ready" as const, detail },
        balance: cash,
        accounts,
      });
    }
    const status = port instanceof SidecarBroker ? await port.register() : { state: "ready" as const };
    return NextResponse.json({ connection: publicConnection(vc), session: { state: status.state, detail: status.detail } });
  } catch (e) {
    await prisma.venueConnection.update({ where: { id: vc.id }, data: { status: "error", statusDetail: (e as Error).message } });
    return NextResponse.json({ connection: publicConnection(vc), error: (e as Error).message }, { status: 502 });
  }
}

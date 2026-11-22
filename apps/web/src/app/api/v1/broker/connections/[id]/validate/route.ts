import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { brokerPayloadSchema } from "@alphabot/core-domain";
import { decryptSecret } from "@alphabot/core-domain/crypto";
import { roundToTick } from "@alphabot/quant";
import { SidecarBroker, type BrokerOrder, type BrokerPort } from "@alphabot/venues";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { brokerFor, encryptionKeyOrThrow, findBrokerConnection, publicConnection, workspaceMarketData } from "@/lib/broker";

const TRADE_TEST_SYMBOL = process.env.TRADE_TEST_SYMBOL ?? "F";

/**
 * Proves the connection end to end: session, cash balances, positions, and (sandbox only) a far-from-market
 * limit buy that is placed and cancelled. A live connection is validated without a test order; the
 * sandbox test is a prerequisite for creating one.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const ws = await getWorkspaceForUser(session.user.id);
  const vc = await findBrokerConnection(ws.id, id);
  if (!vc) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const steps: { step: string; ok: boolean; detail: string }[] = [];
  const fail = async (status = 502) => {
    const detail = steps.find((s) => !s.ok)?.detail ?? "Validation failed";
    await prisma.venueConnection.update({ where: { id: vc.id }, data: { status: "error", statusDetail: detail } });
    return NextResponse.json({ ok: false, steps }, { status });
  };

  try {
    const payload = brokerPayloadSchema.parse(JSON.parse(decryptSecret(vc.encryptedPayload, encryptionKeyOrThrow())));
    const broker = brokerFor(vc);

    if (broker instanceof SidecarBroker) {
      const s = await broker.session();
      steps.push({ step: "session", ok: s.state === "ready", detail: s.state === "ready" ? "Session active" : `Session ${s.state}${s.detail ? `: ${s.detail}` : ""}` });
      if (s.state !== "ready") return fail(409);
    }
    if (payload.broker === "webull" && !payload.accountId) {
      steps.push({ step: "account", ok: false, detail: "Pick a cash account first" });
      return fail(409);
    }

    const cash = await broker.getCashBalances();
    steps.push({ step: "balances", ok: true, detail: `Settled cash $${cash.settledCashUsd.toFixed(2)}, unsettled $${cash.unsettledCashUsd.toFixed(2)}` });
    const positions = await broker.getPositions();
    steps.push({ step: "positions", ok: true, detail: `${positions.length} position(s) visible (your own holdings are never traded by the bot)` });

    let tradeTestPassedAt = vc.tradeTestPassedAt;
    if (vc.environment === "sandbox") {
      const result = await tradeTest(broker, ws.id);
      steps.push(result);
      if (!result.ok) return fail();
      tradeTestPassedAt = new Date();
    }

    const updated = await prisma.venueConnection.update({
      where: { id: vc.id },
      data: { status: "validated", statusDetail: null, lastValidatedAt: new Date(), tradeTestPassedAt },
    });
    await prisma.auditEvent.create({
      data: { userId: session.user.id, action: "broker_validated", metaJson: { connectionId: vc.id, environment: vc.environment } },
    });
    return NextResponse.json({ ok: true, steps, connection: publicConnection(updated) });
  } catch (e) {
    steps.push({ step: "error", ok: false, detail: (e as Error).message });
    return fail();
  }
}

async function tradeTest(broker: BrokerPort, workspaceId: string): Promise<{ step: string; ok: boolean; detail: string }> {
  let ref = 1;
  try {
    const md = await workspaceMarketData(workspaceId);
    if (md) ref = (await md.getQuote(TRADE_TEST_SYMBOL)).bid * 0.7;
  } catch {
    // fall back to $1
  }
  const limitPrice = roundToTick(Math.max(0.5, ref), "buy").toFixed(2);
  const clientOrderId = `tt${randomUUID().replace(/-/g, "").slice(0, 28)}`;
  const placed = await broker.placeOrder({
    clientOrderId,
    symbol: TRADE_TEST_SYMBOL,
    side: "buy",
    sizing: { kind: "quantity", quantity: "1" },
    orderType: "limit",
    limitPrice,
    timeInForce: "day",
    session: "core",
  });
  if (placed.status === "rejected") {
    return { step: "trade_test", ok: false, detail: `Test order rejected: ${placed.rejectReason ?? "no reason given"}` };
  }
  await broker.cancelOrder(clientOrderId);
  const final = await poll(broker, clientOrderId, (o) => o.status === "cancelled" || o.status === "filled" || o.status === "rejected");
  if (final?.status === "cancelled") {
    return { step: "trade_test", ok: true, detail: `Placed and cancelled 1 ${TRADE_TEST_SYMBOL} @ $${limitPrice}` };
  }
  return {
    step: "trade_test",
    ok: false,
    detail: final ? `Test order ended ${final.status}${final.rejectReason ? `: ${final.rejectReason}` : ""}` : "Could not confirm the test order was cancelled",
  };
}

async function poll(broker: BrokerPort, coid: string, done: (o: BrokerOrder) => boolean, timeoutMs = 10_000) {
  const until = Date.now() + timeoutMs;
  let last: BrokerOrder | null = null;
  while (Date.now() < until) {
    last = await broker.getOrder(coid);
    if (last && done(last)) return last;
    await new Promise((r) => setTimeout(r, 750));
  }
  return last;
}

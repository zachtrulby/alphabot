import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { generateSyntheticHqSession, HQ_EVENT_SCHEMA_VERSION } from "@alphabot/core-domain";
import type { Prisma } from "@alphabot/db";
import { builtInSimSession, serializeHqEvents } from "@/lib/hq-api";

const createBody = z.object({
  seed: z.number().int().optional(),
  label: z.string().min(1).max(120).optional(),
  persist: z.boolean().optional(),
  unitCount: z.number().int().min(1).max(20).optional(),
});

/** List Simulation Lab sessions + built-in demo metadata. */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const builtin = builtInSimSession(42);
  const rows = await prisma.hqSimSession.findMany({
    where: { workspaceId: ws.id },
    orderBy: { createdAt: "desc" },
    take: 20,
  });

  return NextResponse.json({
    botMode: ws.botMode,
    modeBanner: "simulation_lab",
    builtin: {
      id: "builtin-42",
      ...builtin.meta,
    },
    sessions: rows.map((r) => ({
      id: r.id,
      label: r.label,
      seed: r.seed,
      source: r.source,
      eventCount: r.eventCount,
      durationMs: r.durationMs,
      createdAt: r.createdAt.toISOString(),
    })),
  });
}

/**
 * Create a Simulation Lab session.
 * Default: return synthetic events without requiring broker keys.
 * Optional persist=true writes HqSimSession + HqEvent rows for shared replay.
 */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const body = createBody.safeParse(await req.json().catch(() => ({})));
  if (!body.success) return NextResponse.json({ error: body.error.flatten() }, { status: 400 });

  const seed = body.data.seed ?? 42;
  const generated = generateSyntheticHqSession({
    seed,
    workspaceId: ws.id,
    unitCount: body.data.unitCount ?? 3,
  });
  const label = body.data.label ?? generated.meta.label;

  if (!body.data.persist) {
    return NextResponse.json({
      modeBanner: "simulation_lab",
      session: {
        id: generated.meta.source === "synthetic" ? `ephemeral-${seed}` : `ephemeral-${seed}`,
        label,
        seed,
        source: "synthetic",
        eventCount: generated.meta.eventCount,
        durationMs: generated.meta.durationMs,
        ephemeral: true,
      },
      events: serializeHqEvents(generated.events),
    });
  }

  const row = await prisma.hqSimSession.create({
    data: {
      workspaceId: ws.id,
      label,
      seed,
      source: "synthetic",
      eventCount: generated.meta.eventCount,
      durationMs: generated.meta.durationMs,
      metaJson: { units: generated.meta.units, schemaVersion: HQ_EVENT_SCHEMA_VERSION },
    },
  });

  // Best-effort bulk insert — Simulation Lab must not affect live trading.
  try {
    await prisma.hqEvent.createMany({
      data: generated.events.map((e) => ({
        workspaceId: ws.id,
        sessionId: row.id,
        kind: e.kind,
        stage: e.stage ?? null,
        queueStatus: e.queueStatus ?? null,
        unitId: e.unitId ?? null,
        unitLabel: e.unitLabel ?? null,
        botRunId: e.botRunId ?? null,
        orderIntentId: e.orderIntentId ?? null,
        brokerOrderId: e.brokerOrderId ?? null,
        correlationId: e.correlationId ?? null,
        source: "simulation",
        schemaVersion: HQ_EVENT_SCHEMA_VERSION,
        payloadJson: e.payload as Prisma.InputJsonValue,
        createdAt: new Date(e.createdAt),
      })),
    });
  } catch (err) {
    console.warn("[hq/sim] persist events failed", err instanceof Error ? err.message : err);
  }

  return NextResponse.json({
    modeBanner: "simulation_lab",
    session: {
      id: row.id,
      label: row.label,
      seed: row.seed,
      source: row.source,
      eventCount: row.eventCount,
      durationMs: row.durationMs,
      ephemeral: false,
      createdAt: row.createdAt.toISOString(),
    },
    events: serializeHqEvents(
      generated.events.map((e) => ({ ...e, sessionId: row.id, workspaceId: ws.id })),
    ),
  });
}

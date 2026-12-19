import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { isGamifiedAgentsEnabled } from "@/lib/agents";
import { generateSyntheticHqSession } from "@alphabot/core-domain";
import { builtInSimSession, mapHqEventRows, serializeHqEvents } from "@/lib/hq-api";

type Ctx = { params: Promise<{ sessionId: string }> };

/** Load a Simulation Lab session for replay (built-in, ephemeral seed, or persisted). */
export async function GET(_req: Request, ctx: Ctx) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ws = await getWorkspaceForUser(session.user.id);
  if (!(await isGamifiedAgentsEnabled(ws.id))) {
    return NextResponse.json({ error: "Feature disabled" }, { status: 404 });
  }

  const { sessionId } = await ctx.params;

  if (sessionId === "builtin-42" || sessionId.startsWith("builtin-")) {
    const seed = Number(sessionId.replace("builtin-", "")) || 42;
    const built = builtInSimSession(seed);
    return NextResponse.json({
      modeBanner: "simulation_lab",
      session: { id: `builtin-${seed}`, ...built.meta, ephemeral: true },
      events: serializeHqEvents(built.events),
    });
  }

  if (sessionId.startsWith("ephemeral-")) {
    const seed = Number(sessionId.replace("ephemeral-", "")) || 42;
    const generated = generateSyntheticHqSession({ seed, workspaceId: ws.id, sessionId });
    return NextResponse.json({
      modeBanner: "simulation_lab",
      session: {
        id: sessionId,
        label: generated.meta.label,
        seed,
        source: "synthetic",
        eventCount: generated.meta.eventCount,
        durationMs: generated.meta.durationMs,
        ephemeral: true,
      },
      events: serializeHqEvents(generated.events),
    });
  }

  const row = await prisma.hqSimSession.findFirst({
    where: { id: sessionId, workspaceId: ws.id },
  });
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const eventRows = await prisma.hqEvent.findMany({
    where: { workspaceId: ws.id, sessionId: row.id },
    orderBy: { seq: "asc" },
    take: 2000,
  });

  let events = mapHqEventRows(eventRows);
  if (events.length === 0) {
    // Fallback: regenerate from seed if persist failed partially.
    const generated = generateSyntheticHqSession({
      seed: row.seed,
      workspaceId: ws.id,
      sessionId: row.id,
    });
    events = generated.events;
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
    events: serializeHqEvents(events),
  });
}

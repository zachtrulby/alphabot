import { auth } from "@/auth";
import { z } from "zod";
import type { Timeframe } from "@alphabot/core-domain";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { synthesizeOhlcv } from "@alphabot/quant";
import { v1DeprecatedJson } from "@/lib/v1-deprecated";

/** @deprecated V1 soft-deprecated — prefer Campus / Floor / broker connections APIs. */

const schema = z.object({
  symbol: z.string(),
  timeframes: z.array(z.enum(["5m", "15m", "30m", "1h", "24h"])),
  bars: z.number().int().min(32).max(500).default(120),
  seed: z.number().int().optional(),
});

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return v1DeprecatedJson({ error: "Unauthorized" }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return v1DeprecatedJson({ error: "Invalid body" }, { status: 400 });
  const ws = await getWorkspaceForUser(session.user.id);
  const { symbol, timeframes, bars, seed } = parsed.data;
  let inserted = 0;
  for (const tf of timeframes as Timeframe[]) {
    const synth = synthesizeOhlcv(symbol, tf, bars, seed ?? 42);
    for (const b of synth) {
      await prisma.ohlcvBar.upsert({
        where: {
          workspaceId_symbol_timeframe_ts: {
            workspaceId: ws.id,
            symbol,
            timeframe: tf,
            ts: new Date(b.ts),
          },
        },
        create: {
          workspaceId: ws.id,
          symbol,
          timeframe: tf,
          ts: new Date(b.ts),
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
        },
        update: {
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
        },
      });
      inserted++;
    }
  }
  return v1DeprecatedJson({ ok: true, inserted });
}

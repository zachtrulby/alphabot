import { auth } from "@/auth";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getWorkspaceForUser } from "@/lib/workspace";
import { backtestQueue } from "@/lib/queues";
import { v1DeprecatedJson } from "@/lib/v1-deprecated";

const schema = z.object({
  strategyProfileId: z.string(),
  seed: z.number().int().optional(),
});

/** @deprecated V1 — prefer Arena / agent backtest flows. Soft-kept for clients/MCP. */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return v1DeprecatedJson({ error: "Unauthorized" }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return v1DeprecatedJson({ error: "Invalid body" }, { status: 400 });
  const ws = await getWorkspaceForUser(session.user.id);
  const sp = await prisma.strategyProfile.findFirst({
    where: { id: parsed.data.strategyProfileId, workspaceId: ws.id },
  });
  if (!sp) return v1DeprecatedJson({ error: "Profile not found" }, { status: 404 });

  const job = await backtestQueue.add("run", {
    workspaceId: ws.id,
    strategyProfileId: sp.id,
    seed: parsed.data.seed,
  });
  return v1DeprecatedJson({ jobId: job.id, status: "queued" });
}

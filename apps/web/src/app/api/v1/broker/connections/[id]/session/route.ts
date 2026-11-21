import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { getWorkspaceForUser } from "@/lib/workspace";
import { brokerFor, findBrokerConnection, persistSessionToken } from "@/lib/broker";

/** Polled by the wizard while the user approves the 2FA token in the Webull app. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const ws = await getWorkspaceForUser(session.user.id);
  const vc = await findBrokerConnection(ws.id, id);
  if (!vc) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const status = await persistSessionToken(vc, brokerFor(vc));
    if (!status) return NextResponse.json({ state: "ready" });
    return NextResponse.json({
      state: status.state,
      detail: status.detail,
      tokenExpiresAt: status.sessionToken ? new Date(status.sessionToken.expires).toISOString() : null,
    });
  } catch (e) {
    return NextResponse.json({ state: "error", detail: (e as Error).message }, { status: 502 });
  }
}

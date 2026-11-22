import { Suspense } from "react";
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { MindMapClient } from "./mind-map-client";

export default async function MindMapPage({
  searchParams,
}: {
  searchParams: Promise<{ runId?: string; focus?: string; agentId?: string; symbol?: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const sp = await searchParams;
  return (
    <Suspense fallback={<main style={{ maxWidth: 1200, margin: "2rem auto", padding: "0 1.25rem" }}>Loading mind map…</main>}>
      <MindMapClient
        initialRunId={sp.runId ?? null}
        initialFocus={sp.focus ?? null}
        initialAgentId={sp.agentId ?? null}
        initialSymbol={sp.symbol ?? null}
      />
    </Suspense>
  );
}

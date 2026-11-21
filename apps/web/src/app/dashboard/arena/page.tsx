import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { ArenaClient } from "./arena-client";
import type { MetricMode } from "@/lib/gamified-agents";

const MODES: MetricMode[] = ["backtest", "shadow", "paper", "live"];

export default async function ArenaPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; highlight?: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const sp = await searchParams;
  const mode = MODES.includes(sp.mode as MetricMode) ? (sp.mode as MetricMode) : undefined;
  return <ArenaClient initialMode={mode} highlightId={sp.highlight} />;
}

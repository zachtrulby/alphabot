import { Suspense } from "react";
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { TradingHqOverview } from "../trading-hq/overview-client";
import { HqDay1Overlays } from "../trading-hq/hq-day1-overlays";

/** Trading HQ overview (approved calmer layout). The quant cards moved to /dashboard/floor/quants. */
export default async function FloorPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return (
    <Suspense fallback={<main className="thq-page"><p className="muted">Loading Trading HQ…</p></main>}>
      <TradingHqOverview />
      <HqDay1Overlays />
    </Suspense>
  );
}


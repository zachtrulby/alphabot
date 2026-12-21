import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { MarketplaceClient } from "./marketplace-client";

export default async function MarketplacePage({
  searchParams,
}: {
  searchParams: Promise<{ agentId?: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const sp = await searchParams;
  return <MarketplaceClient initialAgentId={sp.agentId} />;
}

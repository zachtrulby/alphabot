import { auth } from "@/auth";
import { redirect } from "next/navigation";

/**
 * Former V1 wizard-first dashboard entry.
 * Redirect-only: keep the client module in-tree for later wiring reconciliation;
 * do not hard-delete. Primary product surface is V2 IA under /dashboard.
 */
export default async function LegacyDashboardPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  redirect("/dashboard");
}

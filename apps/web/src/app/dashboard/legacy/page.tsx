import { auth } from "@/auth";
import { redirect } from "next/navigation";

/** Deprecated V1/V2: Legacies / legacy dashboard → Marketplace (unified). */
export default async function LegacyDashboardPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  redirect("/dashboard/marketplace");
}

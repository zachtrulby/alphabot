import { auth } from "@/auth";
import { redirect } from "next/navigation";

/** Deprecated: V1 paper/OHLCV wizard dashboard → Campus HQ. */
export default async function LegacyDashboardPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  redirect("/dashboard/campus");
}

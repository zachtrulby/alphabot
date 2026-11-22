import { auth } from "@/auth";
import { redirect } from "next/navigation";

/** Phase 6: Campus (Ticker House) is the authenticated home. */
export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  redirect("/dashboard/campus");
}

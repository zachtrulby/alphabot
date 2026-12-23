import { auth } from "@/auth";
import { redirect } from "next/navigation";

/** V3: Floor is the authenticated home (Day-1 onboarding overlays when needed). */
export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  redirect("/dashboard/floor");
}

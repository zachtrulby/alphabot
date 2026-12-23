import { auth } from "@/auth";
import { redirect } from "next/navigation";

/** Wall of Legacies lives under Marketplace in V3. */
export default async function LegaciesPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  redirect("/dashboard/marketplace");
}

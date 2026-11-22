import { auth } from "@/auth";
import { redirect } from "next/navigation";

/** Deprecated: Agents collection → Trading Floor. */
export default async function AgentsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  redirect("/dashboard/floor");
}

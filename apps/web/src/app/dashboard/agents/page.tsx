import { auth } from "@/auth";
import { redirect } from "next/navigation";

/** Agents collection moved to Trading Floor. */
export default async function AgentsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  redirect("/dashboard/floor");
}

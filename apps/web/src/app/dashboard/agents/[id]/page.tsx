import { auth } from "@/auth";
import { redirect } from "next/navigation";

/** Deprecated: Agent detail → Live Desk under Floor. */
export default async function AgentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const { id } = await params;
  redirect(`/dashboard/floor/${id}`);
}

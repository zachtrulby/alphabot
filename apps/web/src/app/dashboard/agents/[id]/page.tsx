import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { AgentDetailClient } from "./agent-detail-client";

export default async function AgentDetailPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return <AgentDetailClient />;
}

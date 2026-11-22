import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { DeskClient } from "./desk-client";

export default async function DeskPage({ params }: { params: Promise<{ agentId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const { agentId } = await params;
  return <DeskClient agentId={agentId} />;
}

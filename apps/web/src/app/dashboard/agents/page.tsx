import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { AgentsClient } from "./agents-client";

export default async function AgentsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return <AgentsClient />;
}

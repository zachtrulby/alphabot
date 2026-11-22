import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { CommitteeClient } from "./committee-client";

export default async function CommitteePage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return <CommitteeClient />;
}

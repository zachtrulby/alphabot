import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { PresidentClient } from "./president-client";

export default async function PresidentPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return <PresidentClient />;
}


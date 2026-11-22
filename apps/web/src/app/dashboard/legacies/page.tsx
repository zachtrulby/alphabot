import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { LegaciesClient } from "./legacies-client";

export default async function LegaciesPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return <LegaciesClient />;
}

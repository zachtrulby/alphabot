import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { ArenaClient } from "./arena-client";

export default async function ArenaPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return <ArenaClient />;
}

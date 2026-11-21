import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { GettingStartedClient } from "./getting-started-client";

export default async function GettingStartedPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return <GettingStartedClient />;
}

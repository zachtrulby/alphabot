import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { HqClient } from "./hq-client";

/** Trading HQ Live view + Simulation Lab — same dashboard, crystal-clear mode banners. */
export default async function HqPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return <HqClient />;
}

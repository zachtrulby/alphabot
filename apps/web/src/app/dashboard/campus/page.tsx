import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { CampusClient } from "./campus-client";

/** Phase 6: kitschy Campus HQ map — authenticated home front door. */
export default async function CampusPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return <CampusClient />;
}

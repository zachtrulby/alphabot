import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { OfficeClient } from "./office-client";

export default async function ManagerOfficePage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return <OfficeClient />;
}

import { auth } from "@/auth";
import { redirect } from "next/navigation";

/** V2 Campus map → V3 Floor (deep links preserved via redirect). */
export default async function CampusPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  redirect("/dashboard/floor");
}

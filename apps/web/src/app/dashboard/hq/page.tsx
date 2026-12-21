import { auth } from "@/auth";
import { redirect } from "next/navigation";

/** V2 HQ Live / Sim Lab → V3 Floor (Execution Trace stays at /dashboard/mind-map). */
export default async function HqPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  redirect("/dashboard/floor");
}

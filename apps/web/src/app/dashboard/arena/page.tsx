import { auth } from "@/auth";
import { redirect } from "next/navigation";

/** V2 Arena → V3 Floor. */
export default async function ArenaPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  redirect("/dashboard/floor");
}

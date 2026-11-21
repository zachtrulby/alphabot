import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { ConnectWebullClient } from "./wizard";

export default async function ConnectWebullPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return <ConnectWebullClient />;
}

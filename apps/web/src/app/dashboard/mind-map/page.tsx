import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { MindMapClient } from "./mind-map-client";

export default async function MindMapPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return <MindMapClient />;
}

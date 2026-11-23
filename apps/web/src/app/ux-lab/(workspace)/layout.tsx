import { Suspense } from "react";
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { LabShell } from "../shared";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/ux-lab/sign-in");
  return <Suspense fallback={<p>Loading workspace…</p>}><LabShell name={session.user.name ?? session.user.email ?? "Your workspace"} localLab={process.env.ALPHABOT_LOCAL_LAB === "1"}>{children}</LabShell></Suspense>;
}

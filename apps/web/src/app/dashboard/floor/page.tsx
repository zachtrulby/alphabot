import { Suspense } from "react";
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { FloorClient } from "./floor-client";

export default async function FloorPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return (
    <Suspense fallback={<main className="ag-shell"><p className="muted">Loading Floor…</p></main>}>
      <FloorClient />
    </Suspense>
  );
}

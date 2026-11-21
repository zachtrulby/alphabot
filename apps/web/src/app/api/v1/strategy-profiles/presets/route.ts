import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { equityPresets, strategyPresets } from "@alphabot/core-domain";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ presets: strategyPresets, equityPresets });
}

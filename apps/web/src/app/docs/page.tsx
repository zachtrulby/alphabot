import { redirect } from "next/navigation";
import { docsUrl } from "@/lib/docs-url";

/** Canonical docs live on GitHub Pages — one-way from the app. */
export default function DocsHomeRedirect() {
  redirect(docsUrl());
}

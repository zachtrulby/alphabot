import { redirect } from "next/navigation";
import { docsUrl } from "@/lib/docs-url";

export default function DocsAccountsRedirect() {
  redirect(docsUrl("accounts"));
}

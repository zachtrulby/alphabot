import { redirect } from "next/navigation";
import { docsUrl } from "@/lib/docs-url";

export default function DocsFloorRedirect() {
  redirect(docsUrl("floor"));
}

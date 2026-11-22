import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { FeedbackInboxClient } from "./feedback-inbox-client";

export default async function FeedbackInboxPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return <FeedbackInboxClient />;
}

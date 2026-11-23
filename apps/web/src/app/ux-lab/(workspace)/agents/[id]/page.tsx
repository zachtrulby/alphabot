import { AgentExperience } from "../../../agent-experience";
export default async function AgentPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ runId?: string }>;
}) {
  const { id } = await params;
  const { runId } = await searchParams;
  return <AgentExperience agentId={id} initialRunId={runId} />;
}

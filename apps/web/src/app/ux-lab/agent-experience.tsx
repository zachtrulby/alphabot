"use client";
import { StrategyLab } from "./strategy-lab";
export function AgentExperience({ agentId }: { agentId: string; initialRunId?: string }) { return <StrategyLab agentId={agentId} />; }

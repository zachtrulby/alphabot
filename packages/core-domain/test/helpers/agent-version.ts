import { createHash } from "node:crypto";
import {
  agentVersionConfigSchema,
  type AgentOrigin,
  type AgentVersionConfig,
} from "../../src/gamified-agents.js";

/** In-memory AgentVersion helpers for QA (architecture §3.1 ease-of-use rules). */

export type AgentVersionRecord = {
  id: string;
  agentId: string;
  version: number;
  configJson: AgentVersionConfig;
  configHash: string;
  changeSummary?: string | null;
  createdBy: "user" | "system" | "preset";
};

export type AgentRecord = {
  id: string;
  workspaceId: string;
  slug: string;
  displayName: string;
  activeVersionId: string | null;
  origin: AgentOrigin;
  archivedAt: Date | null;
};

export function configHash(config: AgentVersionConfig): string {
  return createHash("sha256").update(JSON.stringify(sortKeys(config))).digest("hex");
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return Object.keys(obj)
      .sort()
      .reduce<Record<string, unknown>>((acc, k) => {
        acc[k] = sortKeys(obj[k]);
        return acc;
      }, {});
  }
  return value;
}

/** displayName / archive do not bump; config edits always fork. */
export function shouldBumpVersion(patch: {
  displayName?: string;
  archivedAt?: Date | null;
  config?: AgentVersionConfig;
}): boolean {
  return patch.config !== undefined;
}

export function nextVersionNumber(existing: AgentVersionRecord[]): number {
  if (existing.length === 0) return 1;
  return Math.max(...existing.map((v) => v.version)) + 1;
}

export function forkAgentVersion(input: {
  agentId: string;
  existing: AgentVersionRecord[];
  config: AgentVersionConfig;
  changeSummary?: string;
  createdBy?: AgentVersionRecord["createdBy"];
  id?: string;
}): AgentVersionRecord {
  const parsed = agentVersionConfigSchema.parse(input.config);
  return {
    id: input.id ?? `ver_${input.agentId}_${nextVersionNumber(input.existing)}`,
    agentId: input.agentId,
    version: nextVersionNumber(input.existing),
    configJson: parsed,
    configHash: configHash(parsed),
    changeSummary: input.changeSummary ?? null,
    createdBy: input.createdBy ?? "user",
  };
}

export function activateAgentVersion(agent: AgentRecord, version: AgentVersionRecord): AgentRecord {
  if (version.agentId !== agent.id) throw new Error("VERSION_AGENT_MISMATCH");
  return { ...agent, activeVersionId: version.id };
}

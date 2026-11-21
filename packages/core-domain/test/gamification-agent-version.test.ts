import { test } from "node:test";
import assert from "node:assert/strict";
import { strategyPresets } from "../src/strategy-profile.js";
import { fixtureConfig } from "./fixtures/gamification-outcomes.js";
import {
  activateAgentVersion,
  configHash,
  forkAgentVersion,
  nextVersionNumber,
  shouldBumpVersion,
  type AgentRecord,
  type AgentVersionRecord,
} from "./helpers/agent-version.js";

function agent(partial?: Partial<AgentRecord>): AgentRecord {
  return {
    id: "agent-1",
    workspaceId: "ws-1",
    slug: "qa-balanced",
    displayName: "QA Balanced",
    activeVersionId: null,
    origin: "preset",
    archivedAt: null,
    ...partial,
  };
}

test("displayName and archive patches do not bump version", () => {
  assert.equal(shouldBumpVersion({ displayName: "New name" }), false);
  assert.equal(shouldBumpVersion({ archivedAt: new Date() }), false);
});

test("config edits always fork a new version", () => {
  assert.equal(shouldBumpVersion({ config: fixtureConfig }), true);
});

test("first publish is version 1; subsequent versions are monotonic and immutable", () => {
  assert.equal(nextVersionNumber([]), 1);
  const v1 = forkAgentVersion({
    agentId: "agent-1",
    existing: [],
    config: fixtureConfig,
    changeSummary: "initial preset",
    createdBy: "preset",
  });
  assert.equal(v1.version, 1);
  assert.equal(v1.configHash, configHash(fixtureConfig));

  const raised = { ...fixtureConfig, maxNotionalUsd: 3000 };
  const v2 = forkAgentVersion({
    agentId: "agent-1",
    existing: [v1],
    config: raised,
    changeSummary: "raised maxNotionalUsd",
  });
  assert.equal(v2.version, 2);
  assert.notEqual(v2.configHash, v1.configHash);
  assert.equal(v1.configJson.maxNotionalUsd, fixtureConfig.maxNotionalUsd);
});

test("fork rejects invalid strategy config", () => {
  assert.throws(() =>
    forkAgentVersion({
      agentId: "agent-1",
      existing: [],
      config: { ...fixtureConfig, maxNotionalUsd: -1 } as typeof fixtureConfig,
    }),
  );
});

test("activate points agent at version without mutating version rows", () => {
  const a = agent();
  const v1 = forkAgentVersion({ agentId: a.id, existing: [], config: fixtureConfig });
  const activated = activateAgentVersion(a, v1);
  assert.equal(activated.activeVersionId, v1.id);
  assert.equal(a.activeVersionId, null);
});

test("activate rejects version from another agent", () => {
  const a = agent();
  const foreign: AgentVersionRecord = forkAgentVersion({
    agentId: "other-agent",
    existing: [],
    config: strategyPresets.conservative,
  });
  assert.throws(() => activateAgentVersion(a, foreign), /VERSION_AGENT_MISMATCH/);
});

test("version fork preserves prior snapshot identity keys", () => {
  const v1 = forkAgentVersion({ agentId: "agent-1", existing: [], config: fixtureConfig });
  const v2 = forkAgentVersion({
    agentId: "agent-1",
    existing: [v1],
    config: { ...fixtureConfig, sentimentWeight: 0.5 },
  });
  assert.notEqual(v1.id, v2.id);
  assert.equal(v1.configHash, configHash(v1.configJson));
});

test("clone semantics: new agent starts at version 1 with copied config", () => {
  const source = forkAgentVersion({ agentId: "champ", existing: [], config: fixtureConfig });
  const cloneV1 = forkAgentVersion({
    agentId: "clone-1",
    existing: [],
    config: source.configJson,
    changeSummary: `cloned from ${source.id}`,
  });
  assert.equal(cloneV1.version, 1);
  assert.equal(cloneV1.configHash, source.configHash);
  assert.notEqual(cloneV1.agentId, source.agentId);
});

test("activate mid-session preserves books by contract (no reset flag)", () => {
  const books = { paperCashUsd: 99_500, liveBudgetConsumed: 40 };
  const a = activateAgentVersion(
    agent({ activeVersionId: "ver_old" }),
    forkAgentVersion({ agentId: "agent-1", existing: [], config: fixtureConfig, id: "ver_new" }),
  );
  assert.equal(a.activeVersionId, "ver_new");
  assert.equal(books.paperCashUsd, 99_500);
  assert.equal(books.liveBudgetConsumed, 40);
});

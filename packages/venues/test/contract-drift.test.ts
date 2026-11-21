import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { contractKeys } from "../src/contract-keys.js";

const schemaPath = fileURLToPath(new URL("../../../../services/broker-sidecar/contract.schema.json", import.meta.url));

test("TypeScript contract matches the sidecar's Pydantic contract", () => {
  const schema = JSON.parse(readFileSync(schemaPath, "utf8")) as Record<string, string[]>;
  assert.deepEqual(Object.keys(schema).sort(), Object.keys(contractKeys).sort());
  for (const [name, keys] of Object.entries(contractKeys)) {
    assert.deepEqual(Object.keys(keys).sort(), schema[name], `${name} drifted`);
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Guards against template-literal syntax written as plain JSX text, which renders literally.
// In JSX text, a dollar sign followed by {x} parses as the text "...$" plus the JSX expression {x},
// so that adjacency is what this check looks for. Uses the TypeScript parser.

export function literalTemplateUses(fileName: string, src: string): string[] {
  const sf = ts.createSourceFile(fileName, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
      const kids = node.children;
      for (let k = 0; k + 1 < kids.length; k++) {
        const a = kids[k]!;
        const b = kids[k + 1]!;
        if (ts.isJsxText(a) && /\$$/.test(a.text) && ts.isJsxExpression(b) && b.expression) {
          hits.push(fileName + ":" + (sf.getLineAndCharacterOfPosition(b.getStart()).line + 1));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".tsx")) out.push(p);
  }
  return out;
}

const D = "$";

test("flags template syntax written as JSX text, not real template literals", () => {
  assert.equal(literalTemplateUses("a.tsx", "const a = <p>x · " + D + "{count} gates</p>;").length, 1);
  assert.equal(literalTemplateUses("a.tsx", "const a = <p>x · {count} gates</p>;").length, 0);
  assert.equal(literalTemplateUses("a.tsx", "const a = <p>{`" + D + "{count}`}</p>;").length, 0);
  assert.equal(literalTemplateUses("a.tsx", "<p title={" + D + "{x}}><b>{y}</b> cost " + D + "5</p>;").length, 0);
  assert.equal(literalTemplateUses("a.tsx", "const a = <p>{cond ? (<b>" + D + "{x}</b>) : null}</p>;").length, 1);
  assert.equal(literalTemplateUses("a.tsx", "const a = <p>{\"$\"}{x}</p>;").length, 0);
});

// Files added or changed on the Trading HQ branch (relative to apps/web/src).
const BRANCH_FILES = [
  "app/dashboard/committee/committee-client.tsx",
  "app/dashboard/floor/[agentId]/desk-client.tsx",
  "app/dashboard/floor/office/office-client.tsx",
  "app/dashboard/floor/page.tsx",
  "app/dashboard/floor/quants/floor-client.tsx",
  "app/dashboard/floor/quants/page.tsx",
  "app/dashboard/president/page.tsx",
  "app/dashboard/president/president-client.tsx",
  "app/dashboard/trading-hq/boardroom-stage.tsx",
  "app/dashboard/trading-hq/hq-day1-overlays.tsx",
  "app/dashboard/trading-hq/overview-client.tsx",
  "app/dashboard/trading-hq/trading-hq-frame.tsx",
  "app/dashboard/trading-hq/trading-hq-header.tsx",
];

test("Trading HQ branch .tsx files do not write template-literal syntax as JSX text", () => {
  const root = fileURLToPath(new URL("../../src", import.meta.url));
  const files = walk(root).filter((f) => BRANCH_FILES.includes(relative(root, f)));
  assert.equal(files.length, BRANCH_FILES.length, "all branch files found");
  const bad = files.flatMap((f) => literalTemplateUses(relative(root, f), readFileSync(f, "utf8")));
  assert.deepEqual(bad, []);
});

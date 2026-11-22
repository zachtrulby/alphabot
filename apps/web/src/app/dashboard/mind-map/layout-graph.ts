import type { Edge, Node } from "@xyflow/react";
import type { CardRow } from "./card-view";

export type EdgeRow = {
  id: string;
  fromCardId: string;
  toCardId: string;
  kind: string;
  label: string | null;
  weight: number | null;
};

const COL_GAP = 220;
const ROW_GAP = 110;

/** Layer cards by causal depth so the canvas reads left → right along the tick. */
export function layoutMindMapGraph(
  cards: CardRow[],
  edges: EdgeRow[],
): { nodes: Node[]; flowEdges: Edge[] } {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const children = new Map<string, string[]>();
  const indeg = new Map<string, number>();
  for (const c of cards) indeg.set(c.id, 0);
  for (const e of edges) {
    if (!byId.has(e.fromCardId) || !byId.has(e.toCardId)) continue;
    const list = children.get(e.fromCardId) ?? [];
    list.push(e.toCardId);
    children.set(e.fromCardId, list);
    indeg.set(e.toCardId, (indeg.get(e.toCardId) ?? 0) + 1);
  }

  const depth = new Map<string, number>();
  const queue = cards.filter((c) => (indeg.get(c.id) ?? 0) === 0).map((c) => c.id);
  for (const id of queue) depth.set(id, 0);
  while (queue.length) {
    const id = queue.shift()!;
    const d = depth.get(id) ?? 0;
    for (const child of children.get(id) ?? []) {
      const next = Math.max(depth.get(child) ?? 0, d + 1);
      if (!depth.has(child) || next > (depth.get(child) ?? 0)) {
        depth.set(child, next);
        queue.push(child);
      }
    }
  }

  // Fallback: chronological for orphans / cycles.
  cards.forEach((c, i) => {
    if (!depth.has(c.id)) depth.set(c.id, i);
  });

  const layers = new Map<number, string[]>();
  for (const c of cards) {
    const d = depth.get(c.id) ?? 0;
    const row = layers.get(d) ?? [];
    row.push(c.id);
    layers.set(d, row);
  }

  const nodes: Node[] = cards.map((c) => {
    const d = depth.get(c.id) ?? 0;
    const row = layers.get(d) ?? [c.id];
    const idx = row.indexOf(c.id);
    return {
      id: c.id,
      type: "mindCard",
      position: { x: d * COL_GAP, y: idx * ROW_GAP },
      data: { card: c },
      draggable: false,
    };
  });

  const flowEdges: Edge[] = edges
    .filter((e) => byId.has(e.fromCardId) && byId.has(e.toCardId))
    .map((e) => ({
      id: e.id,
      source: e.fromCardId,
      target: e.toCardId,
      type: "smoothstep",
      animated: e.kind === "causal",
      label: e.weight != null ? `p=${e.weight}` : (e.label ?? undefined),
      className: e.kind === "alternative_branch" ? "mm-edge-alt" : "mm-edge-causal",
      data: { kind: e.kind, weight: e.weight, label: e.label },
    }));

  return { nodes, flowEdges };
}

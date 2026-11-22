"use client";

import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useEffect, useMemo } from "react";
import { fillNotionalUsd, type CardRow } from "./card-view";
import { layoutMindMapGraph, type EdgeRow } from "./layout-graph";

const ACCENT: Record<string, string> = {
  ErrorOrReject: "var(--danger)",
  PolicyDecision: "#a78bfa",
  OrderIntent: "var(--accent)",
  Reprice: "#f59e0b",
  VenueResponse: "#38bdf8",
  PnLUpdate: "var(--ok)",
  RiskRecommendation: "#f472b6",
  Signal: "#34d399",
  MarketSnapshot: "#64748b",
};

const STAGE_LABEL: Record<string, string> = {
  MarketSnapshot: "Market",
  FeatureVector: "Features",
  RegimeOrCovariance: "Regime",
  MonteCarloSummary: "Monte Carlo",
  Signal: "Signal",
  PolicyDecision: "Policy",
  OrderIntent: "Order",
  Reprice: "Reprice",
  VenueResponse: "Venue",
  PnLUpdate: "Fill",
  ErrorOrReject: "Reject",
  RiskRecommendation: "Risk",
};

type MindCardData = { card: CardRow };

function MindCardNode({ data, selected }: NodeProps<Node<MindCardData>>) {
  const card = data.card;
  const accent = ACCENT[card.cardType] ?? "var(--border)";
  const stage = STAGE_LABEL[card.cardType] ?? card.cardType;
  const isFill = card.cardType === "PnLUpdate";
  const notional = isFill ? fillNotionalUsd(card) : null;

  return (
    <div
      className={`mm-flow-card${selected ? " is-selected" : ""}${isFill ? " is-fill" : ""}`}
      style={{ borderLeftColor: accent }}
    >
      <div className="mm-flow-card-stage" style={{ color: accent }}>
        {stage}
      </div>
      <div className="mm-flow-card-title">{card.title}</div>
      {card.summary ? <div className="mm-flow-card-summary">{card.summary}</div> : null}
      {notional != null ? (
        <div className="mm-amount ok" style={{ fontSize: "1.1rem", marginTop: 4 }}>
          +${notional.toFixed(2)}
        </div>
      ) : null}
    </div>
  );
}

const nodeTypes = { mindCard: MindCardNode };

type Props = {
  cards: CardRow[];
  edges: EdgeRow[];
  focusId: string | null;
  enteringIds?: Set<string>;
  onSelectCard: (cardId: string | null) => void;
};

function CanvasInner({ cards, edges, focusId, onSelectCard }: Props) {
  const laid = useMemo(() => layoutMindMapGraph(cards, edges), [cards, edges]);
  const [nodes, setNodes, onNodesChange] = useNodesState(laid.nodes);
  const [flowEdges, setEdges, onEdgesChange] = useEdgesState(laid.flowEdges);

  useEffect(() => {
    setNodes(
      laid.nodes.map((n) => ({
        ...n,
        selected: n.id === focusId,
        className: n.id === focusId ? "mm-flow-node-focus" : undefined,
      })),
    );
    setEdges(laid.flowEdges);
  }, [laid, focusId, setNodes, setEdges]);

  return (
    <div className="mm-canvas">
      <ReactFlow
        nodes={nodes}
        edges={flowEdges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        minZoom={0.35}
        maxZoom={1.6}
        proOptions={{ hideAttribution: true }}
        onNodeClick={(_e, node: Node) => onSelectCard(node.id)}
        onPaneClick={() => onSelectCard(null)}
        nodesConnectable={false}
        elementsSelectable
      >
        <Background gap={18} size={1} color="color-mix(in srgb, var(--border) 70%, transparent)" />
        <Controls showInteractive={false} />
        <MiniMap
          pannable
          zoomable
          nodeColor={(n) => {
            const card = (n.data as { card?: CardRow } | undefined)?.card;
            return ACCENT[card?.cardType ?? ""] ?? "#334155";
          }}
          maskColor="rgba(8, 12, 18, 0.55)"
        />
      </ReactFlow>
    </div>
  );
}

export function MindMapCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

import { z } from "zod";

/** V2 mind-map card kinds (extend as pipeline grows). */
export const mindMapCardTypes = [
  "MarketSnapshot",
  "FeatureVector",
  "RegimeOrCovariance",
  "MonteCarloSummary",
  "Signal",
  "PolicyDecision",
  "OrderIntent",
  "VenueResponse",
  "PnLUpdate",
  "ErrorOrReject",
  "Reprice",
  "RiskRecommendation",
] as const;

export type MindMapCardType = (typeof mindMapCardTypes)[number];

export const mindMapEdgeKinds = ["causal", "alternative_branch", "performance_link"] as const;
export type MindMapEdgeKind = (typeof mindMapEdgeKinds)[number];

export const mindMapCardTypeSchema = z.enum(mindMapCardTypes);
export const mindMapEdgeKindSchema = z.enum(mindMapEdgeKinds);

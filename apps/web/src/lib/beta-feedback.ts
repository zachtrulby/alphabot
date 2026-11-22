export const BETA_FEEDBACK_CATEGORIES = [
  "bug",
  "ux",
  "copy",
  "performance",
  "other",
] as const;

export type BetaFeedbackCategory = (typeof BETA_FEEDBACK_CATEGORIES)[number];

export const BETA_FEEDBACK_CATEGORY_LABELS: Record<BetaFeedbackCategory, string> = {
  bug: "Bug",
  ux: "UX / flow",
  copy: "Copy / tone",
  performance: "Performance",
  other: "Other",
};

export function isBetaFeedbackCategory(v: string): v is BetaFeedbackCategory {
  return (BETA_FEEDBACK_CATEGORIES as readonly string[]).includes(v);
}

export function serializeBetaFeedback(r: {
  id: string;
  workspaceId: string;
  category: string;
  rating: number | null;
  body: string;
  pageRoute: string;
  createdByUserId: string | null;
  createdAt: Date;
}) {
  return {
    id: r.id,
    workspaceId: r.workspaceId,
    category: r.category,
    rating: r.rating,
    body: r.body,
    pageRoute: r.pageRoute,
    createdByUserId: r.createdByUserId,
    createdAt: r.createdAt.toISOString(),
  };
}

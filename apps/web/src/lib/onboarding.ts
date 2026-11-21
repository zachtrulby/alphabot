/** Feature flag: new-user Getting Started walkthrough finished or skipped. */
export const GETTING_STARTED_FLAG = "getting_started_completed";

/** Official Webull developer docs used in the paper-trading signup path. */
export const WEBULL_LINKS = {
  developerPortal: "https://developer.webull.com/",
  apiApplication:
    "https://developer.webull.com/apis/docs/authentication/IndividualApplicationAPI.md",
  authOverview: "https://developer.webull.com/apis/docs/authentication/overview.md",
  sdks: "https://developer.webull.com/apis/docs/sdk.md",
} as const;

export type GettingStartedStepId =
  | "workspace"
  | "paper_account"
  | "api_keys"
  | "quotes"
  | "decision_chain";

export const GETTING_STARTED_STEPS: {
  id: GettingStartedStepId;
  label: string;
  title: string;
}[] = [
  { id: "workspace", label: "Workspace", title: "Your quant workspace" },
  { id: "paper_account", label: "Paper account", title: "Webull paper trading signup" },
  { id: "api_keys", label: "API keys", title: "Configure Webull keys in Alphabot" },
  { id: "quotes", label: "Quotes", title: "Free real-time market data" },
  { id: "decision_chain", label: "Decision chain", title: "Watch the strategy mind map" },
];

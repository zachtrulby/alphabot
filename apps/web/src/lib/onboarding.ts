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

/** Alpaca paper / API docs for the primary optional broker path. */
export const ALPACA_LINKS = {
  signup: "https://app.alpaca.markets/signup",
  paperDashboard: "https://app.alpaca.markets/paper/dashboard/overview",
  apiKeys: "https://app.alpaca.markets/paper/dashboard/overview/api-keys",
  docs: "https://docs.alpaca.markets/docs/getting-started",
} as const;

export type GettingStartedStepId =
  | "workspace"
  | "broker"
  | "quotes"
  | "decision_chain";

export const GETTING_STARTED_STEPS: {
  id: GettingStartedStepId;
  label: string;
  title: string;
}[] = [
  { id: "workspace", label: "Workspace", title: "Your quant workspace" },
  { id: "broker", label: "Broker (optional)", title: "Connect a broker — or skip" },
  { id: "quotes", label: "Quotes", title: "Free real-time market data" },
  { id: "decision_chain", label: "Floor", title: "Enter Campus / Floor on paper" },
];

export type OptionalBrokerChoice = "alpaca" | "webull" | "skip";

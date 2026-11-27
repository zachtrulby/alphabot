import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Alphabot Docs",
  description: "Redirects to the public GitHub Pages docs site.",
};

/** In-app /docs/* only redirects to Pages — no duplicate chrome. */
export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return children;
}

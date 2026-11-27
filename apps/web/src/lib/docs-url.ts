/**
 * Canonical product docs on the repo GitHub Pages site (static).
 * Override for local preview of `docs/site`, e.g. NEXT_PUBLIC_DOCS_URL=http://127.0.0.1:4173
 */
export const PUBLIC_DOCS_ORIGIN = (
  process.env.NEXT_PUBLIC_DOCS_URL ?? "https://zachtrulby.github.io/alphabot"
).replace(/\/$/, "");

/** Build a docs URL. Paths map to Pages folders: `accounts` → `/accounts/`. */
export function docsUrl(path = ""): string {
  const clean = path.replace(/^\/+|\/+$/g, "");
  return clean ? `${PUBLIC_DOCS_ORIGIN}/${clean}/` : `${PUBLIC_DOCS_ORIGIN}/`;
}

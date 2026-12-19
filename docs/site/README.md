# Alphabot product docs (GitHub Pages)

Static Ticker House docs site. Deployed from this folder to
**https://zachtrulby.github.io/alphabot/** via `.github/workflows/deploy-docs-pages.yml`.

| Path | Page |
|------|------|
| `/` | Overview |
| `/accounts/` | Alpaca · Webull · Skip |
| `/floor/` | Trading Floor get-started |
| `/trades/` | Paper vs Live · holds/fills |
| `/showcase/` | Product trailer + UX screenshots |

**Local preview:** from repo root, `npm run docs:preview` → http://127.0.0.1:4173

**App wiring:** Campus / Getting Started / Connect link out via `NEXT_PUBLIC_DOCS_URL` (default Pages URL). In-app `/docs/*` redirects to the same origin. One-way — this site does not deep-link into a hosted app.

After the first successful Actions deploy, enable **Settings → Pages → Source: GitHub Actions** if not already set.

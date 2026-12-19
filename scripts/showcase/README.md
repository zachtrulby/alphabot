# Showcase capture pipeline

Repeatable paper-trading demo seed + Playwright/ffmpeg capture for product screenshots and the trailer.

## Prerequisites

- Node 22, Postgres, Redis (host-native or Docker Compose)
- `.env` from `.env.example` with secrets set
- Built web app (`npm run build -w web`) or `npm run docker:up`
- Playwright Chromium: `npx playwright install chromium`
- `ffmpeg` on PATH

## Credentials

Default showcase user (override with `SHOWCASE_EMAIL` / `SHOWCASE_PASSWORD`):

- Email: `showcase@alphabot.local`
- Password: `ShowcaseDemo1!`

## Commands

From repo root (with `DATABASE_URL` / Redis available):

```bash
# 1. Seed rich paper state (multi-quant Floor, tape, mind-map, Campus peeks)
npm run showcase:seed

# 2. Start the app (pick one)
npm run start -w web          # after npm run build
# or: npm run docker:up
# or: npm run dev

# 3. Capture screenshots + scene clips
npm run showcase:capture

# 4. Assemble 30–60s trailer (MP4 + WebM) into docs/site/assets/showcase/
npm run showcase:trailer
```

Outputs:

| Path | Contents |
|------|----------|
| `media/showcase/*.png` | Hero screenshots (also copied under docs) |
| `docs/site/assets/showcase/` | Pages-served stills + `alphabot-product-trailer.{mp4,webm}` |
| `/tmp/alphabot-showcase/clips/` | Raw scene WebMs (local only) |

Screens captured:

1. Getting Started / easy paper setup  
2. Ticker House Campus  
3. Trading Floor  
4. Live Quant Desk  
5. HQ Live & Simulation Lab (`/dashboard/hq`)

No live broker API keys are required — paper mode + Simulation Lab synthetic sessions.

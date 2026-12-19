#!/usr/bin/env node
/**
 * Capture polished UX screenshots + trailer scene clips from the live Alphabot app.
 *
 * Prerequisites:
 *   - Web on http://localhost:3000 (or SHOWCASE_BASE_URL)
 *   - Showcase user seeded (scripts/showcase/seed-demo.mjs)
 *   - Playwright Chromium installed
 *
 * Usage:
 *   node --env-file=.env scripts/showcase/capture.mjs
 *
 * Outputs:
 *   media/showcase/*.png
 *   docs/site/assets/showcase/*.png (compressed copies)
 *   /tmp/alphabot-showcase/clips/*.webm (raw scene clips for trailer assembly)
 */
import { mkdir, copyFile, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const MEDIA = path.join(ROOT, "media/showcase");
const DOCS_ASSETS = path.join(ROOT, "docs/site/assets/showcase");
const CLIP_DIR = "/tmp/alphabot-showcase/clips";
const META_PATH = "/tmp/alphabot-showcase/seed-meta.json";

const BASE = process.env.SHOWCASE_BASE_URL ?? "http://localhost:3000";
const EMAIL = process.env.SHOWCASE_EMAIL ?? "showcase@alphabot.local";
const PASSWORD = process.env.SHOWCASE_PASSWORD ?? "ShowcaseDemo1!";

const VIEWPORT = { width: 1440, height: 900 };

async function ensureDirs() {
  await mkdir(MEDIA, { recursive: true });
  await mkdir(DOCS_ASSETS, { recursive: true });
  await mkdir(CLIP_DIR, { recursive: true });
}

async function login(page) {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await Promise.all([
    page.waitForURL(/\/dashboard/, { timeout: 30_000 }),
    page.click('button[type="submit"]'),
  ]);
  // Dismiss coachmarks that may overlay content.
  for (let i = 0; i < 4; i++) {
    const dismiss = page.locator("button", { hasText: /got it|dismiss|close/i }).first();
    if (await dismiss.isVisible().catch(() => false)) {
      await dismiss.click().catch(() => {});
      await page.waitForTimeout(200);
    } else break;
  }
}

async function settle(page, ms = 900) {
  await page.waitForTimeout(ms);
  await page.evaluate(async () => {
    // Allow fonts / charts a beat.
    if (document.fonts?.ready) await document.fonts.ready;
  });
}

async function shot(page, name, opts = {}) {
  const file = path.join(MEDIA, `${name}.png`);
  await page.screenshot({
    path: file,
    fullPage: Boolean(opts.fullPage),
    animations: "disabled",
    ...opts,
  });
  // Compress for docs via ffmpeg png→jpeg-ish png optimization when available.
  const docsFile = path.join(DOCS_ASSETS, `${name}.png`);
  try {
    execFileSync(
      "ffmpeg",
      ["-y", "-i", file, "-vf", "scale=1440:-1", "-compression_level", "100", docsFile],
      { stdio: "pipe" },
    );
  } catch {
    await copyFile(file, docsFile);
  }
  console.log(`  ✓ screenshot ${name}`);
  return file;
}

/**
 * Record a scene by opening a dedicated browser context with video.
 */
async function captureSceneVideo(browser, cookies, name, durationMs, setup) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    recordVideo: { dir: CLIP_DIR, size: VIEWPORT },
    colorScheme: "dark",
    deviceScaleFactor: 1,
  });
  await context.addCookies(cookies);
  const page = await context.newPage();
  await setup(page);
  await settle(page, 800);
  // Let animations run for the trailer (do not disable).
  await page.waitForTimeout(durationMs);
  const video = page.video();
  await page.close();
  await context.close();
  const raw = video ? await video.path() : null;
  if (!raw || !existsSync(raw)) {
    console.warn(`  ! no video for ${name}`);
    return null;
  }
  const dest = path.join(CLIP_DIR, `${name}.webm`);
  // Normalize clip length / encode for assembly.
  try {
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-i",
        raw,
        "-t",
        String(Math.ceil(durationMs / 1000) + 0.5),
        "-an",
        "-c:v",
        "libvpx-vp9",
        "-b:v",
        "1.8M",
        "-vf",
        "scale=1440:900:force_original_aspect_ratio=decrease,pad=1440:900:(ow-iw)/2:(oh-ih)/2",
        dest,
      ],
      { stdio: "pipe" },
    );
    console.log(`  ✓ clip ${name}`);
    return dest;
  } catch (err) {
    await copyFile(raw, dest);
    console.warn(`  ~ clip ${name} (raw copy)`, err.message?.slice?.(0, 80));
    return dest;
  }
}

async function dismissOverlays(page) {
  // Coachmark dismiss / "Got it"
  const buttons = page.locator("button");
  const count = await buttons.count();
  for (let i = 0; i < count; i++) {
    const b = buttons.nth(i);
    const text = ((await b.textContent().catch(() => "")) || "").trim().toLowerCase();
    if (/got it|dismiss|close coach|skip tour/.test(text)) {
      await b.click().catch(() => {});
    }
  }
  // Also click any coachmark primary if present.
  const coach = page.locator(".coachmark button, [class*='coach'] button").first();
  if (await coach.isVisible().catch(() => false)) await coach.click().catch(() => {});
}

async function main() {
  await ensureDirs();

  let meta = {};
  if (existsSync(META_PATH)) {
    meta = JSON.parse(await readFile(META_PATH, "utf8"));
  }

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: VIEWPORT,
    colorScheme: "dark",
    deviceScaleFactor: 2, // crisp screenshots
  });
  const page = await context.newPage();

  console.log(`Logging in as ${EMAIL} @ ${BASE}`);
  await login(page);
  await dismissOverlays(page);

  // Resolve primary agent if not in meta.
  if (!meta.primaryAgentId) {
    const floor = await page.request.get(`${BASE}/api/v1/floor`);
    const body = await floor.json();
    meta.primaryAgentId = body.agents?.[0]?.id;
    meta.agentIds = (body.agents ?? []).map((a) => a.id);
  }
  const agentId = meta.primaryAgentId;
  if (!agentId) throw new Error("No agents found — run seed-demo.mjs first");

  // —— Screenshots ——
  console.log("Capturing screenshots…");

  // 1. Getting Started — jump to broker step for “easy paper / skip” story
  await page.goto(`${BASE}/dashboard/getting-started`, { waitUntil: "networkidle" });
  await settle(page);
  // Click Broker step for the skip-friendly panel.
  const brokerBtn = page.getByRole("button", { name: /Broker/i }).first();
  if (await brokerBtn.isVisible().catch(() => false)) await brokerBtn.click();
  await settle(page, 500);
  await dismissOverlays(page);
  await shot(page, "01-easy-setup");

  // 2. Campus
  await page.goto(`${BASE}/dashboard/campus`, { waitUntil: "networkidle" });
  await settle(page, 1200);
  await dismissOverlays(page);
  await shot(page, "02-ticker-house-campus");

  // 3. Trading Floor
  await page.goto(`${BASE}/dashboard/floor`, { waitUntil: "networkidle" });
  await settle(page, 1400);
  await dismissOverlays(page);
  await shot(page, "03-trading-floor");

  // 4. Live Desk — taller frame so decision strip is in view
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(`${BASE}/dashboard/floor/${agentId}`, { waitUntil: "networkidle" });
  await settle(page, 2200);
  await dismissOverlays(page);
  const strip = page.locator(".desk-decision-strip").first();
  if (await strip.isVisible().catch(() => false)) {
    await strip.scrollIntoViewIfNeeded().catch(() => {});
    await settle(page, 400);
  }
  await shot(page, "04-live-quant-desk");

  // 5. HQ / Simulation Lab — mid-replay with queue + inspector visible
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(`${BASE}/dashboard/hq`, { waitUntil: "networkidle" });
  await settle(page, 500);
  const simTab = page.getByRole("tab", { name: /Simulation Lab/i });
  if (await simTab.isVisible().catch(() => false)) await simTab.click();
  const speed5 = page.getByRole("button", { name: /^5×$|^5x$/i });
  if (await speed5.isVisible().catch(() => false)) await speed5.click().catch(() => {});
  await settle(page, 7000);
  const hqGrid = page.locator(".hq-grid").first();
  if (await hqGrid.isVisible().catch(() => false)) {
    await hqGrid.scrollIntoViewIfNeeded().catch(() => {});
    await settle(page, 600);
  }
  await shot(page, "05-trading-hq-sim-lab");
  // Also keep a composed header+rooms crop at default height for README hero
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.setViewportSize(VIEWPORT);
  await settle(page, 300);
  await shot(page, "05b-trading-hq-hero");

  const cookies = await context.cookies();

  await page.close();
  await context.close();

  // —— Trailer clips (separate contexts with video) ——
  console.log("Recording trailer clips…");
  const scenes = [
    {
      name: "scene-setup",
      ms: 5000,
      setup: async (p) => {
        await p.goto(`${BASE}/dashboard/getting-started`, { waitUntil: "networkidle" });
        const b = p.getByRole("button", { name: /Broker/i }).first();
        if (await b.isVisible().catch(() => false)) await b.click();
      },
    },
    {
      name: "scene-campus",
      ms: 5500,
      setup: async (p) => {
        await p.goto(`${BASE}/dashboard/campus`, { waitUntil: "networkidle" });
      },
    },
    {
      name: "scene-floor",
      ms: 6000,
      setup: async (p) => {
        await p.goto(`${BASE}/dashboard/floor`, { waitUntil: "networkidle" });
      },
    },
    {
      name: "scene-desk",
      ms: 7000,
      setup: async (p) => {
        await p.goto(`${BASE}/dashboard/floor/${agentId}`, { waitUntil: "networkidle" });
        await p.waitForTimeout(1500);
      },
    },
    {
      name: "scene-hq",
      ms: 9000,
      setup: async (p) => {
        await p.goto(`${BASE}/dashboard/hq`, { waitUntil: "networkidle" });
        const tab = p.getByRole("tab", { name: /Simulation Lab/i });
        if (await tab.isVisible().catch(() => false)) await tab.click();
        const play = p.getByRole("button", { name: /play|resume/i }).first();
        if (await play.isVisible().catch(() => false)) await play.click().catch(() => {});
        const spd = p.getByRole("button", { name: /^2×$|^2x$/i });
        if (await spd.isVisible().catch(() => false)) await spd.click().catch(() => {});
      },
    },
  ];

  const clipPaths = [];
  for (const scene of scenes) {
    const dest = await captureSceneVideo(browser, cookies, scene.name, scene.ms, scene.setup);
    if (dest) clipPaths.push({ name: scene.name, path: dest, ms: scene.ms });
  }

  await writeFile(
    "/tmp/alphabot-showcase/capture-manifest.json",
    JSON.stringify({ agentId, clips: clipPaths, screenshots: MEDIA }, null, 2),
  );

  await browser.close();
  console.log("Capture complete.");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

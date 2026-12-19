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
const CAMPUS_VIEWPORT = { width: 1440, height: 1100 };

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
  await dismissOverlays(page);
}

async function settle(page, ms = 900) {
  await page.waitForTimeout(ms);
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
  });
}

async function dismissOverlays(page) {
  for (let round = 0; round < 5; round++) {
    const gotIt = page.getByRole("button", { name: /got it|dismiss|skip tour|close coach/i }).first();
    if (await gotIt.isVisible().catch(() => false)) {
      await gotIt.click().catch(() => {});
      await page.waitForTimeout(250);
      continue;
    }
    const coach = page.locator(".coachmark button, [class*='coachmark'] button").first();
    if (await coach.isVisible().catch(() => false)) {
      await coach.click().catch(() => {});
      await page.waitForTimeout(250);
      continue;
    }
    break;
  }
}

async function smoothMove(page, locator, steps = 12) {
  const el = typeof locator === "string" ? page.locator(locator).first() : locator;
  if (!(await el.isVisible().catch(() => false))) return;
  const box = await el.boundingBox();
  if (!box) return;
  const x = box.x + box.width * 0.45;
  const y = box.y + box.height * 0.45;
  await page.mouse.move(x, y, { steps });
  await page.waitForTimeout(280);
}

async function hoverPath(page, selectors) {
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    if (await loc.isVisible().catch(() => false)) {
      await smoothMove(page, loc);
      await loc.hover().catch(() => {});
      await page.waitForTimeout(450);
    }
  }
}

async function shot(page, name, opts = {}) {
  const file = path.join(MEDIA, `${name}.png`);
  await page.screenshot({
    path: file,
    fullPage: Boolean(opts.fullPage),
    animations: "disabled",
  });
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
 * Record a scene: setup navigates, act() performs interactive motion while the camera rolls.
 */
async function captureSceneVideo(browser, cookies, name, { viewport = VIEWPORT, setup, act }) {
  const context = await browser.newContext({
    viewport,
    recordVideo: { dir: CLIP_DIR, size: viewport },
    colorScheme: "dark",
    deviceScaleFactor: 1,
  });
  await context.addCookies(cookies);
  const page = await context.newPage();
  await setup(page);
  await dismissOverlays(page);
  await settle(page, 500);
  const t0 = Date.now();
  await act(page);
  const elapsed = Date.now() - t0;
  // Hold a beat so the last interaction reads.
  await page.waitForTimeout(Math.max(600, 1200 - (elapsed % 1000)));
  const durationMs = Date.now() - t0 + 500;
  const video = page.video();
  await page.close();
  await context.close();
  const raw = video ? await video.path() : null;
  if (!raw || !existsSync(raw)) {
    console.warn(`  ! no video for ${name}`);
    return null;
  }
  const dest = path.join(CLIP_DIR, `${name}.webm`);
  try {
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-i",
        raw,
        "-t",
        String(Math.min(14, Math.ceil(durationMs / 1000) + 0.4)),
        "-an",
        "-c:v",
        "libvpx-vp9",
        "-b:v",
        "1.8M",
        "-vf",
        `scale=${viewport.width}:${viewport.height}:force_original_aspect_ratio=decrease,pad=${viewport.width}:${viewport.height}:(ow-iw)/2:(oh-ih)/2`,
        dest,
      ],
      { stdio: "pipe" },
    );
    console.log(`  ✓ clip ${name} (~${Math.round(durationMs / 1000)}s)`);
    return dest;
  } catch (err) {
    await copyFile(raw, dest);
    console.warn(`  ~ clip ${name} (raw copy)`, err.message?.slice?.(0, 80));
    return dest;
  }
}

/** Drive Simulation Lab to ~15–25s where IN FLIGHT (or QUEUED) + RECENT are active. */
async function playHqToMid(page) {
  await page.getByRole("button", { name: /Load demo/i }).click().catch(() => {});
  await page.waitForTimeout(400);
  const spd = page.getByRole("button", { name: /^5x$/i });
  if (await spd.isVisible().catch(() => false)) await spd.click().catch(() => {});
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(200);
    const inflight =
      Number(await page.locator(".hq-queue-col").nth(1).locator(".hq-count").textContent().catch(() => "0")) || 0;
    const recent =
      Number(await page.locator(".hq-queue-col").nth(2).locator(".hq-count").textContent().catch(() => "0")) || 0;
    const queued =
      Number(await page.locator(".hq-queue-col").nth(0).locator(".hq-count").textContent().catch(() => "0")) || 0;
    const label = (await page.locator(".hq-scrub span").last().textContent().catch(() => "")) || "";
    const sec = parseFloat(label);
    const mid = sec >= 15 && sec <= 26;
    if (mid && recent > 0 && (inflight > 0 || queued > 0)) {
      const pause = page.getByRole("button", { name: /^Pause$/i });
      if (await pause.isVisible().catch(() => false)) await pause.click().catch(() => {});
      await page.waitForTimeout(350);
      return;
    }
  }
  const pause = page.getByRole("button", { name: /^Pause$/i });
  if (await pause.isVisible().catch(() => false)) await pause.click().catch(() => {});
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
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();

  console.log(`Logging in as ${EMAIL} @ ${BASE}`);
  await login(page);
  await dismissOverlays(page);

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

  // 1. Easy setup — broker / skip panel
  await page.setViewportSize(VIEWPORT);
  await page.goto(`${BASE}/dashboard/getting-started`, { waitUntil: "networkidle" });
  await settle(page);
  const brokerBtn = page.getByRole("button", { name: /Broker/i }).first();
  if (await brokerBtn.isVisible().catch(() => false)) await brokerBtn.click();
  await settle(page, 500);
  await dismissOverlays(page);
  await shot(page, "01-easy-setup");

  // 2. Campus — taller viewport so HQ / Legacies plaques aren't clipped
  await page.setViewportSize(CAMPUS_VIEWPORT);
  await page.goto(`${BASE}/dashboard/campus`, { waitUntil: "networkidle" });
  await settle(page, 1200);
  await dismissOverlays(page);
  const legacies = page.locator(".campus-zone", { hasText: /Wall of Legacies/i }).first();
  if (await legacies.isVisible().catch(() => false)) {
    await legacies.scrollIntoViewIfNeeded().catch(() => {});
    await settle(page, 300);
  }
  // Scroll map into a composed frame: keep header + full plaque grid
  await page.evaluate(() => {
    const map = document.querySelector(".campus-map");
    if (map) map.scrollIntoView({ block: "start", behavior: "instant" });
  });
  await settle(page, 400);
  await shot(page, "02-ticker-house-campus");

  // 3. Trading Floor
  await page.setViewportSize(VIEWPORT);
  await page.goto(`${BASE}/dashboard/floor`, { waitUntil: "networkidle" });
  await settle(page, 1400);
  await dismissOverlays(page);
  await shot(page, "03-trading-floor");

  // 4. Live Desk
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

  // 5. HQ mid-replay (~15–25s) so QUEUED / IN FLIGHT show alongside RECENT
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.goto(`${BASE}/dashboard/hq`, { waitUntil: "networkidle" });
  await settle(page, 600);
  const simTab = page.getByRole("tab", { name: /Simulation Lab/i });
  if (await simTab.isVisible().catch(() => false)) await simTab.click();
  await settle(page, 500);
  await playHqToMid(page);
  const hqGrid = page.locator(".hq-grid").first();
  if (await hqGrid.isVisible().catch(() => false)) {
    await hqGrid.scrollIntoViewIfNeeded().catch(() => {});
    await settle(page, 400);
  }
  await shot(page, "05-trading-hq-sim-lab", { fullPage: true });

  const cookies = await context.cookies();
  await page.close();
  await context.close();

  // —— Trailer clips with interactive motion ——
  console.log("Recording trailer clips…");

  const scenes = [
    {
      name: "scene-setup",
      setup: async (p) => {
        await p.goto(`${BASE}/dashboard/getting-started`, { waitUntil: "networkidle" });
      },
      act: async (p) => {
        // Walk the paper-first path with visible interaction.
        await smoothMove(p, p.getByRole("button", { name: /Workspace/i }).first());
        await p.waitForTimeout(500);
        const broker = p.getByRole("button", { name: /Broker/i }).first();
        await smoothMove(p, broker);
        await broker.click();
        await p.waitForTimeout(700);
        await hoverPath(p, [
          ".gs-broker-card:has-text('Alpaca')",
          ".gs-broker-card:has-text('Webull')",
          ".gs-broker-card--skip, .gs-broker-card:has-text('Skip')",
        ]);
        const skip = p.locator(".gs-broker-card--skip, .gs-broker-card", { hasText: /Skip for now/i }).first();
        await smoothMove(p, skip);
        await skip.click();
        await p.waitForTimeout(800);
        const cont = p.getByRole("button", { name: /^Continue$/i }).first();
        if (await cont.isVisible().catch(() => false)) {
          await smoothMove(p, cont);
          await cont.click();
          await p.waitForTimeout(900);
        }
        await hoverPath(p, [".gs-panel", ".mm-pipeline"]);
      },
    },
    {
      name: "scene-campus",
      viewport: CAMPUS_VIEWPORT,
      setup: async (p) => {
        await p.goto(`${BASE}/dashboard/campus`, { waitUntil: "networkidle" });
      },
      act: async (p) => {
        await dismissOverlays(p);
        await p.waitForTimeout(400);
        const zones = p.locator(".campus-zone");
        const n = await zones.count();
        for (let i = 0; i < n; i++) {
          const z = zones.nth(i);
          await z.scrollIntoViewIfNeeded().catch(() => {});
          await smoothMove(p, z, 16);
          await z.hover().catch(() => {});
          await p.waitForTimeout(650);
        }
        // Drift back across the Floor plaque
        const floor = p.locator(".campus-zone", { hasText: /Trading Floor/i }).first();
        await smoothMove(p, floor, 18);
        await floor.hover().catch(() => {});
        await p.waitForTimeout(700);
      },
    },
    {
      name: "scene-floor",
      setup: async (p) => {
        await p.goto(`${BASE}/dashboard/floor`, { waitUntil: "networkidle" });
      },
      act: async (p) => {
        await dismissOverlays(p);
        await p.waitForTimeout(400);
        await smoothMove(p, p.getByRole("button", { name: /Hire quant/i }).first());
        await p.waitForTimeout(500);
        const cards = p.locator(".floor-card, [class*='floor'] .card, article.card").filter({
          hasText: /LIVE|IDLE|PAPER|PnL/i,
        });
        let count = await cards.count();
        if (count === 0) {
          // Fallback: any card-like quant blocks on the floor grid
          const alt = p.locator("main .card").filter({ hasText: /Modify|Fire|Start|Stop/ });
          count = await alt.count();
          for (let i = 0; i < Math.min(count, 4); i++) {
            const c = alt.nth(i);
            await c.scrollIntoViewIfNeeded().catch(() => {});
            await smoothMove(p, c, 14);
            await c.hover().catch(() => {});
            await p.waitForTimeout(700);
          }
        } else {
          for (let i = 0; i < Math.min(count, 4); i++) {
            const c = cards.nth(i);
            await c.scrollIntoViewIfNeeded().catch(() => {});
            await smoothMove(p, c, 14);
            await c.hover().catch(() => {});
            await p.waitForTimeout(700);
          }
        }
        await p.mouse.wheel(0, 180);
        await p.waitForTimeout(500);
        await p.mouse.wheel(0, -120);
        await p.waitForTimeout(400);
      },
    },
    {
      name: "scene-desk",
      viewport: { width: 1440, height: 1000 },
      setup: async (p) => {
        await p.goto(`${BASE}/dashboard/floor/${agentId}`, { waitUntil: "networkidle" });
        await p.waitForTimeout(1200);
      },
      act: async (p) => {
        await dismissOverlays(p);
        await p.waitForTimeout(400);
        await hoverPath(p, [".desk-layout", "svg", ".trade-tape, [class*='tape']"]);
        const tf = p.locator("select").nth(1);
        if (await tf.isVisible().catch(() => false)) {
          await smoothMove(p, tf);
          await tf.selectOption({ index: 0 }).catch(() => {});
          await p.waitForTimeout(600);
        }
        const stripEl = p.locator(".desk-decision-strip").first();
        if (await stripEl.isVisible().catch(() => false)) {
          await stripEl.scrollIntoViewIfNeeded();
          await smoothMove(p, stripEl, 16);
          await p.waitForTimeout(800);
          const stages = stripEl.locator(".mm-pipeline-step, [class*='pipeline'] span, button");
          const sc = Math.min(await stages.count(), 5);
          for (let i = 0; i < sc; i++) {
            await smoothMove(p, stages.nth(i), 8);
            await p.waitForTimeout(280);
          }
        }
        const why = p.getByRole("link", { name: /Why/i }).first();
        if (await why.isVisible().catch(() => false)) {
          await smoothMove(p, why, 14);
          await why.hover().catch(() => {});
          await p.waitForTimeout(700);
        }
        await p.mouse.wheel(0, -200);
        await p.waitForTimeout(500);
      },
    },
    {
      name: "scene-hq",
      viewport: { width: 1440, height: 1000 },
      setup: async (p) => {
        await p.goto(`${BASE}/dashboard/hq`, { waitUntil: "networkidle" });
        const tab = p.getByRole("tab", { name: /Simulation Lab/i });
        if (await tab.isVisible().catch(() => false)) await tab.click();
        await p.waitForTimeout(400);
      },
      act: async (p) => {
        // Play into mid-session so queue columns light up, then keep motion going.
        await playHqToMid(p);
        const play = p.getByRole("button", { name: /^Play$/i });
        if (await play.isVisible().catch(() => false)) await play.click();
        const spd = p.getByRole("button", { name: /^2x$/i });
        if (await spd.isVisible().catch(() => false)) await spd.click().catch(() => {});
        await p.waitForTimeout(800);
        const grid = p.locator(".hq-grid").first();
        if (await grid.isVisible().catch(() => false)) {
          await grid.scrollIntoViewIfNeeded();
          await smoothMove(p, grid, 12);
        }
        await hoverPath(p, [".hq-anim", ".hq-queue-cols", ".hq-trace-list"]);
        await p.waitForTimeout(3500);
        await smoothMove(p, p.locator(".hq-scrub input[type=range]").first(), 10);
        await p.waitForTimeout(600);
      },
    },
  ];

  const clipPaths = [];
  for (const scene of scenes) {
    const dest = await captureSceneVideo(browser, cookies, scene.name, scene);
    if (dest) clipPaths.push({ name: scene.name, path: dest });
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

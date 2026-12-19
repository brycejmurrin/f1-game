#!/usr/bin/env node
// menu-capture.mjs — library for layout-audit --gallery / --screen= (not a CLI).
// @doc Library (not a CLI): `runMenuShot` / `runMenuGallery` behind `layout-audit --gallery` / `--screen=`.
// @skill survey-ui-matrix
//
//   import { runMenuShot, runMenuGallery } from "./menu-capture.mjs";
//
// Single cell:
//   await runMenuShot({ screen: "settings", viewport: "ios-iphone-landscape" });
//
// Batch (one boot per viewport, parallel jobs, resumable):
//   await runMenuGallery({ jobs: 2, force: false });
//
// CLI: node tools/ui/layout-audit.mjs --gallery | --screen=ID | --list | --report
import { imageSize } from "./issue-shots.mjs";
import { menuReady, previewMapSettled } from "./menu-readiness.mjs";
import fs from "node:fs";
import { escapeHtml as galleryEscape, screenshotCard, renderGallery } from "../lib/screenshot-gallery.cjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyScale, parseScales, scaleTag } from "./ui-scale-axis.mjs";
import { parseCircuits, circuitTag } from "./circuit-axis.mjs";
import { launchChromium, shutdown, startStaticServer } from "../lib/harness.mjs";
import { collectDomInfo } from "./css-play.mjs";
import { resetToTitleState, titleUsable as isTitleUsable } from "./ui-reset.mjs";
import {
  SCREENS,
  VIEWPORTS,
  OVERLAY_IDS,
  pickScreens,
  pickViewports,
  listScreenIds,
  getScreen,
  seedOwnerProfile,
  settle,
  monzaLive,
} from "./menu-screens.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_OUT = path.join(ROOT, "artifacts", "layout-audit", "gallery");

export { SCREENS, VIEWPORTS, OVERLAY_IDS, listScreenIds, getScreen, pickScreens, pickViewports };

// ── The UI archive profile (#13770): `layout-audit --gallery --archive`. The off-repo archive
// (brycejmurrin/f1-game-ui-archive) names its shots in kebab case; this map is the one bridge from a SCREENS id.
// The issue verified camera-tuner, settings-a11y and datahub-telemetry; the rest follow the same word split.
export const ARCHIVE_NAMES = Object.freeze({
  photostudio: "photo-studio", photostudiocircuit: "photo-studio-circuit", title: "title", select: "circuit-select",
  garage: "garage", "season-setup": "season-setup", career: "career", datahub: "datahub",
  trackdesigner: "track-designer", howtoplay: "how-to-play", settings: "settings",
  settingscontrols: "settings-controls", settingsdriving: "settings-driving", settingsdisplay: "settings-display",
  settingsgraphics: "settings-graphics", settingsvisual: "settings-visual", settingsprogress: "settings-progress",
  settingscredits: "settings-credits", settingsfiles: "settings-files", settingspractice: "settings-practice",
  settingsstrategy: "settings-strategy", settingsreview: "settings-review", settingsappearance: "settings-appearance",
  settingsa11y: "settings-a11y", vsfriend: "vs-friend", teampicker: "team-picker", racesettings: "race-settings",
  duelpicker: "duel-picker", results: "results", pause: "pause", hud: "hud", hudpause: "hud-pause",
  trackdetail: "track-detail", quali: "quali", standings: "standings", customize: "customize", advanced: "advanced",
  audioset: "audio-settings", spotify: "spotify", loading: "loading", careerguide: "career-guide", bench: "bench",
  careerhub: "career-hub", careerhistory: "career-history", careeroffers: "career-offers",
  garagelivery: "garage-livery", garageteam: "garage-team", datatelemetry: "datahub-telemetry",
  dataschedule: "datahub-schedule", lightingtuner: "lighting-tuner", cameratuner: "camera-tuner",
  flybyeditor: "flyby-editor", lightingtunerfly: "lighting-tuner-fly", photocontrols: "photo-controls",
  datastandings: "datahub-standings", dataresults: "datahub-results", datalive: "datahub-live",
  dataexport: "datahub-export", resultsseason: "results-season", hudtouch: "hud-touch", hudbuttons: "hud-buttons",
  garagewheels: "garage-wheels", hudmanual: "hud-manual",
});
// Archive shots no SCREENS entry opens yet: listed in the plan so the gap is visible, never silently dropped.
export const ARCHIVE_UNMAPPED = Object.freeze(["pause-quit-confirm"]);
// The axes {default, bryce} × {portrait, landscape, desktop}. bryce-* phone cells boot on his live settings export
// (seedOwnerProfile); his desktop is the 16-inch MacBook Pro cell.
export const ARCHIVE_VIEWPORTS = Object.freeze({
  default: Object.freeze({ portrait: "ios-iphone-portrait", landscape: "ios-iphone-landscape", desktop: "desktop-1440x900" }),
  bryce: Object.freeze({ portrait: "bryce-portrait", landscape: "bryce-standalone", desktop: "desktop-macbook-pro-16-m4" }),
});

/** The archive name for a SCREENS id; throws on an id the map does not cover (a new screen must be named here). */
export function archiveName(id) {
  const name = ARCHIVE_NAMES[id];
  if (!name) throw new Error(`no archive name for screen "${id}": add it to ARCHIVE_NAMES in tools/ui/menu-capture.mjs`);
  return name;
}

/** The archive VIEWPORTS entries, in profile × form order. */
export function archiveViewports() {
  return Object.values(ARCHIVE_VIEWPORTS).flatMap((forms) => pickViewports(VIEWPORTS, Object.values(forms).join(",")));
}

/** Browser-free plan of the archive matrix: one row per screen × profile × form, with the archive name. */
export function archivePlan(screens = SCREENS) {
  const rows = [];
  for (const [profile, forms] of Object.entries(ARCHIVE_VIEWPORTS)) {
    for (const [form, viewport] of Object.entries(forms)) {
      for (const s of screens) rows.push({ archive: archiveName(s.id), screen: s.id, profile, form, viewport });
    }
  }
  return rows;
}

/** A gallery row's archive fields (manifest.json under --archive); a non-archive viewport gets nulls. */
export function archiveCell(row) {
  for (const [profile, forms] of Object.entries(ARCHIVE_VIEWPORTS)) {
    for (const [form, viewport] of Object.entries(forms)) {
      if (row.viewport === viewport || row.viewport.startsWith(`${viewport}@`)) {
        return { archive: ARCHIVE_NAMES[row.screen] || null, profile, form };
      }
    }
  }
  return { archive: ARCHIVE_NAMES[row.screen] || null, profile: null, form: null };
}

export function printArchivePlan(screens = SCREENS, log = console.log) {
  const rows = archivePlan(screens);
  log(rows.map((r) => `${r.archive.padEnd(22)} ${r.screen.padEnd(19)} ${r.profile.padEnd(8)} ${r.form.padEnd(10)} ${r.viewport}`).join("\n"));
  log(`\n${rows.length} cells = ${screens.length} screens x ${Object.keys(ARCHIVE_VIEWPORTS).length} profiles x 3 forms` +
    ` (dry run: no browser)`);
  log(`archive shots with no SCREENS id: ${ARCHIVE_UNMAPPED.join(", ")}`);
  return rows;
}

export function listViewports() {
  return VIEWPORTS.map(([name, , why]) => ({ name, why }));
}

/** A `lang` run (layout-audit `--lang=`) is its own cell: it never resumes an English shot. */
export function cellFileBase(screenId, vpName, lang = null) {
  const tag = lang ? String(lang).trim() : "";
  return `${screenId}__${vpName}` + (tag ? `__lang-${tag}` : "");
}

/** Append `?lang=` for layout-audit pseudo-locale / translation stress runs. */
export function urlWithLang(baseUrl, lang) {
  if (!lang) return baseUrl;
  const tag = String(lang).trim();
  if (!tag) return baseUrl;
  const u = new URL(baseUrl);
  u.searchParams.set("lang", tag);
  return u.href;
}

export function cellPaths(outDir, screenId, vpName, lang = null) {
  const base = cellFileBase(screenId, vpName, lang);
  return {
    png: path.join(outDir, "shots", `${base}.png`),
    dom: path.join(outDir, "dom", `${base}.dom.json`),
    relShot: `shots/${base}.png`,
    relDom: `dom/${base}.dom.json`,
  };
}

export function cellRecorded(outDir, screenId, vpName, options) {
  const { png, dom } = cellPaths(outDir, screenId, vpName, options?.lang);
  if (!fs.existsSync(png) || !fs.existsSync(dom)) return false;
  if (!options?.viewport) return true;
  // A gallery directory may still contain the former 2× iPhone captures.
  const fd = fs.openSync(png, "r");
  try {
    const header = Buffer.alloc(24);
    if (fs.readSync(fd, header) !== header.length) return false;
    const size = imageSize(header);
    const dpr = options.deviceScaleFactor || 1;
    return size?.type === "png" && size.width === options.viewport.width * dpr && size.height === options.viewport.height * dpr;
  } finally { fs.closeSync(fd); }
}

function resolveViewport(name) {
  const hit = VIEWPORTS.find(([n]) => n === name);
  if (!hit) throw new Error(`unknown viewport: ${name}. Use --list`);
  return hit;
}

// Sweep rank (menu-screens.mjs §race): menu screens, then the survey HUD fakes, then
// the live Monza group (one build, shared), then the tail that finishes the race.
const RACE_RANK = { live: 2, tail: 3 };
const raceRank = (s) => (!s.race ? 0 : RACE_RANK[s.race] || 1);

/** Stable sort: menu screens, survey race fakes, `race: "live"`, then `race: "tail"`. */
export function orderScreens(screens) {
  return [...screens].sort((a, b) => raceRank(a) - raceRank(b));
}

function expandScreens(screens, circuitsAxis) {
  const expanded = [];
  for (const s of orderScreens(screens)) {
    if (s.mapAxis && circuitsAxis[0] != null) {
      for (const c of circuitsAxis) expanded.push({ ...s, id: s.id + circuitTag(c), circuit: c });
    } else expanded.push(s);
  }
  return expanded;
}

export async function bootPage(page, base, { hideGame = true, scale = null, timeout = 90000, lang = null } = {}) {
  const url = urlWithLang(base, lang);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout });
  await page.waitForFunction(() => window.__apex && window.__apex.race, null, {
    polling: 100,
    timeout: 60000,
  });
  await page.evaluate((hide) => {
    window.__apex.headless(true);
    if (hide) {
      const g = document.querySelector("#game");
      if (g) g.style.visibility = "hidden";
    }
  }, hideGame);
  if (scale != null) await applyScale(page, scale);
  if (lang) {
    const wantLang = String(lang).trim();
    await page.waitForFunction(
      (expected) => window.I18n && window.I18n.lang() === expected,
      wantLang,
      { polling: 100, timeout: 15000 },
    ).catch(() => {});
  }
  page.setDefaultTimeout(12000);
}

export async function resetToTitle(page, base, hideGame, lang = null) {
  const url = urlWithLang(base, lang);
  // ONE reset for every layout tool (ui-reset.mjs): each layer leaves through its
  // own door; `hidden = true` only for what a door could not close, and logged.
  await resetToTitleState(page, { tag: "menu-capture" });
  await settle(page);
  // Sized AND hittable (layout-audit 2026-09-30): a covering layer leaves #mb-race
  // full-sized but inert — size-only checks passed and every later click timed out.
  const titleUsable = await page.evaluate(isTitleUsable);
  if (!titleUsable) {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.__apex, null, { polling: 100, timeout: 60000 });
    await page.evaluate((hide) => {
      window.__apex.headless(true);
      if (hide) {
        const g = document.querySelector("#game");
        if (g) g.style.visibility = "hidden";
      }
      const tip = document.getElementById("ios-install");
      if (tip) tip.hidden = true;
      const chip = document.getElementById("install-chip");
      if (chip) chip.hidden = true;
    }, hideGame);
    await page.waitForFunction(isTitleUsable, null, { polling: 100, timeout: 15000 }).catch(() => {});
  }
}

/**
 * In-page: close every layer above the running race (pause, SETTINGS, a tuner, the
 * free camera) through its own door, and leave the race live. {ok:false} when a
 * layer would not move: the caller then resets to the title instead.
 */
export async function closeRaceLayers() {
  const top = () => { try { return window.UiLayers && window.UiLayers.top ? window.UiLayers.top() : null; } catch (_) { return null; } };
  const open = (el) => !!el && el.isConnected !== false && !el.hidden && !(el.tagName === "DIALOG" && el.open === false);
  const press = (id) => { const b = id && document.getElementById(id); if (!b || b.disabled) return false; b.click(); return true; };
  const until = async (pred, ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (pred()) return true; await new Promise((r) => setTimeout(r, 50)); }
    return pred();
  };
  const closed = [];
  for (let i = 0; i < 12; i++) {
    const layer = top();
    if (!layer || layer.id === "overlay" || layer.id === "hud") break;
    const door = layer.getAttribute ? layer.getAttribute("data-esc-close") : null;
    let how = null;
    if (layer.id === "pausemenu" && press("pm-resume")) how = "pm-resume";
    else if (window.TopModal && typeof window.TopModal.escapeTop === "function" && window.TopModal.escapeTop()) how = "escapeTop";
    else if (door && press(door)) how = "door:" + door;
    else if (layer.tagName === "DIALOG" && typeof layer.close === "function") { layer.close(); how = "dialog.close"; }
    if (!how || !(await until(() => !open(layer) || top() !== layer, 5000))) return { ok: false, stuck: layer.id || "?", closed };
    closed.push(layer.id + ":" + how);
  }
  const pm = document.getElementById("pausemenu");
  if (pm && !pm.hidden) pm.hidden = true;   // the `pause` cell shows it by hidden=false, outside the layer stack
  const cls = document.body.classList;
  const ok = !cls.contains("photo-mode") && !cls.contains("lt-open");
  return { ok, stuck: ok ? null : "body." + (cls.contains("photo-mode") ? "photo-mode" : "lt-open"), closed };
}

/**
 * Between two cells: keep a live Monza race when the previous cell left one and this
 * cell races too (#13769: one build per sweep, not one per cell); otherwise, or when
 * a layer would not close, the full reset to the title. Returns true on a reuse.
 */
export async function prepareCell(page, screen, { raceUp = false, base, hideGame = true, lang = null } = {}) {
  // Only a `live` cell reuses: a `tail` cell finishes the race, and one finished after
  // ten cells of running paints a different classification (lap times, HIGHLIGHTS)
  // than the fresh race its baseline was captured on — so it builds its own.
  if (raceUp && screen.race === "live") {
    const r = await page.evaluate(closeRaceLayers).catch(() => ({ ok: false }));
    if (r && r.ok && await page.evaluate(monzaLive).catch(() => false)) return true;
  }
  await resetToTitle(page, base, hideGame, lang);
  return false;
}

export async function waitScreenReady(page, screen, { requireReady = false } = {}) {
  await page.waitForFunction(menuReady, screen.root, { polling: 100, timeout: 5000 }).catch((error) => {
    if (requireReady) throw error;
  });
  await settle(page);
  if (screen.id.split("#")[0] === "select") {
    await page.waitForFunction(previewMapSettled, null, { polling: 100, timeout: 5000 }).catch(() => {});
  }
}

export async function applyInsets(page, insets) {
  if (!insets) return;
  await page.evaluate((i) => {
    const d = document.documentElement.style;
    d.setProperty("--sat", i.t + "px");
    d.setProperty("--sar", i.r + "px");
    d.setProperty("--sab", i.b + "px");
    d.setProperty("--sal", i.l + "px");
    if (window.SheetShape) SheetShape.reclassify();
  }, insets);
  await settle(page);
}

export async function captureOpenScreen(page, screen, { insets, requireReady } = {}) {
  await screen.open(page, screen.circuit);
  await waitScreenReady(page, screen, { requireReady });
  await applyInsets(page, insets);
}

export async function writeMenuCapture(page, screen, outDir, vpName, lang = null) {
  fs.mkdirSync(path.join(outDir, "shots"), { recursive: true });
  fs.mkdirSync(path.join(outDir, "dom"), { recursive: true });
  const paths = cellPaths(outDir, screen.id, vpName, lang);
  const dom = await page.evaluate(collectDomInfo, { root: screen.root });
  fs.writeFileSync(paths.dom, JSON.stringify(dom, null, 2));
  await page.screenshot({ path: paths.png, timeout: 300000 });
  return { ...paths, domData: dom };
}

/**
 * Capture one (screen × viewport) cell — one browser boot.
 * @param {object} opts
 */
export async function runMenuShot(opts = {}) {
  const screenId = opts.screen || "title";
  const screen = typeof screenId === "string" ? getScreen(screenId) : screenId;
  if (!screen) throw new Error(`unknown screen: ${screenId}`);
  const vpName = opts.viewport || "ios-iphone-landscape";
  const [baseName, vpOpts, , insets] = resolveViewport(vpName);
  const scale = opts.scale ?? null;
  const vpTag = baseName + scaleTag(scale);
  const outDir = opts.outDir || DEFAULT_OUT;
  const force = !!opts.force;

  if (!force && cellRecorded(outDir, screen.id, vpTag, { ...vpOpts, lang: opts.lang })) {
    const paths = cellPaths(outDir, screen.id, vpTag, opts.lang);
    return { ok: true, skipped: true, screen: screen.id, viewport: vpTag, ...paths };
  }

  const srv = await startStaticServer(ROOT);
  let browser;
  try {
    browser = await launchChromium({ args: ["--use-angle=swiftshader", "--hide-scrollbars"] });
    const ctx = await browser.newContext({ ...vpOpts, colorScheme: "dark" });
    await seedOwnerProfile(ctx, resolveViewport(vpName));   // bryce-* cells boot on his live settings export
    const page = await ctx.newPage();
    await bootPage(page, srv.url, { hideGame: opts.hideGame !== false, scale, lang: opts.lang });
    await resetToTitle(page, srv.url, opts.hideGame !== false, opts.lang);
    await captureOpenScreen(page, screen, { insets });
    const written = await writeMenuCapture(page, screen, outDir, vpTag, opts.lang);
    await ctx.close();
    return {
      ok: true,
      skipped: false,
      screen: screen.id,
      viewport: vpTag,
      shot: written.relShot,
      dom: written.relDom,
      outDir,
    };
  } finally {
    await shutdown();
    await srv.close();
  }
}

export function writeCaptureIndex(outDir, rows) {
  const screens = new Map();
  for (const row of rows) {
    if (row.skipped || !row.shot) continue;
    if (!screens.has(row.screen)) screens.set(row.screen, []);
    screens.get(row.screen).push(screenshotCard({ title: row.viewport, image: row.shot,
      caption: row.screen, links: row.dom ? `<a href="${galleryEscape(row.dom)}">DOM snapshot</a>` : "",
    }));
  }
  const skipped = rows.filter((row) => row.skipped || !row.shot);
  const skippedList = skipped.length ? `<details open><summary>SKIPPED (${skipped.length})</summary><ul>${skipped.map((row) =>
    `<li>${galleryEscape(row.screen)} · ${galleryEscape(row.viewport)}${row.skipped ? ` — ${galleryEscape(row.skipped)}` : ""}</li>`).join("")}</ul></details>` : "";
  fs.writeFileSync(path.join(outDir, "index.html"), renderGallery({ title: "Apex menu screenshots", links: skippedList,
    summary: `${rows.filter((row) => row.shot && !row.skipped).length} captures · ${screens.size} screens`,
    groups: [...screens].map(([title, cards]) => ({ title, cards })),
  }));
}

/**
 * Batch gallery — one boot per (viewport × scale), screens swept in-page.
 */
export async function runMenuGallery(opts = {}) {
  const outDir = opts.outDir || DEFAULT_OUT;
  const force = !!opts.force;
  const jobs = Math.max(1, opts.jobs ?? 2);
  const screens = opts.screens || SCREENS;
  const viewports = opts.viewports || VIEWPORTS;
  const scales = opts.scales ?? [null];
  const circuitsAxis = opts.circuits ?? [];
  const onCell = opts.onCell || ((msg) => console.log(msg));

  fs.mkdirSync(path.join(outDir, "shots"), { recursive: true });
  fs.mkdirSync(path.join(outDir, "dom"), { recursive: true });

  // Test seam (#11493 m2): the launchers, so a unit test can prove a failed launch frees the server.
  const deps = { startStaticServer, launchChromium, shutdown, ...opts.deps };
  let srv;
  let browser;
  const rows = [];
  const queue = [];
  for (const vp of viewports) for (const sc of scales) queue.push([vp, sc]);

  async function sweepViewport(vpEntry, scale) {
    const [baseName, vpOpts, why, insets] = vpEntry;
    const vpName = baseName + scaleTag(scale);
    const ctx = await browser.newContext({ ...vpOpts, colorScheme: "dark" });
    await seedOwnerProfile(ctx, vpEntry);   // bryce-* cells boot on his live settings export
    const page = await ctx.newPage();
    let booted = false;
    try {
      await bootPage(page, srv.url, { hideGame: true, scale, lang: opts.lang });
      booted = true;
    } catch (e) {
      onCell(`${vpName}: BOOT FAILED — ${e.message.split("\n")[0]}`);
    }
    const expanded = expandScreens(screens, circuitsAxis);
    let raceUp = false;   // the last captured cell left a live Monza race this one may reuse
    for (const screen of expanded) {
      const cell = { viewport: vpName, why, screen: screen.id, screenName: screen.name };
      if (!booted) {
        cell.skipped = "boot failed";
        rows.push(cell);
        onCell(`${cell.screen.padEnd(13)} ${vpName.padEnd(28)} SKIPPED: boot failed`);
        continue;
      }
      if (!force && cellRecorded(outDir, screen.id, vpName, { ...vpOpts, lang: opts.lang })) {
        const paths = cellPaths(outDir, screen.id, vpName, opts.lang);
        cell.shot = paths.relShot;
        cell.dom = paths.relDom;
        cell.skipped = false;
        cell.resumed = true;
        rows.push(cell);
        onCell(`${cell.screen.padEnd(13)} ${vpName.padEnd(28)} resumed ${cell.shot}`);
        continue;
      }
      try {
        if (await prepareCell(page, screen, { raceUp, base: srv.url, lang: opts.lang })) cell.raceReused = true;
        await captureOpenScreen(page, screen, { insets, requireReady: opts.requireReady });
        const written = await writeMenuCapture(page, screen, outDir, vpName, opts.lang);
        cell.shot = written.relShot;
        cell.dom = written.relDom;
      } catch (e) {
        cell.skipped = e.message.split("\n")[0].slice(0, 120);
      }
      raceUp = !cell.skipped && screen.race === "live";
      rows.push(cell);
      onCell(`${cell.screen.padEnd(13)} ${vpName.padEnd(28)} ` +
        (cell.skipped ? `SKIPPED: ${cell.skipped}` : `shot ${cell.shot}  dom ${cell.dom}`));
    }
    await ctx.close();
  }

  try {
    // Both launches sit inside the try: a Chromium launch failure still closes the server.
    srv = await deps.startStaticServer(ROOT);
    browser = await deps.launchChromium({ args: ["--use-angle=swiftshader", "--hide-scrollbars"] });
    const workers = Array.from({ length: Math.min(jobs, queue.length) }, async () => {
      while (queue.length) {
        const job = queue.shift();
        if (job) await sweepViewport(job[0], job[1]);
      }
    });
    await Promise.all(workers);
  } finally {
    await browser?.close();
    await srv?.close();
    await deps.shutdown();
  }

  const manifest = {
    when: new Date().toISOString(),
    build: JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8")).build,
    lang: opts.lang || null,
    viewports: viewports.map(([n, , w]) => ({ name: n, why: w })),
    screens: screens.map((s) => ({ id: s.id, name: s.name, root: s.root })),
    archive: !!opts.archive,
    cells: rows.map((r) => ({
      screen: r.screen,
      ...(opts.archive ? archiveCell(r) : {}),
      viewport: r.viewport,
      shot: r.shot || null,
      dom: r.dom || null,
      skipped: r.skipped || null,
      resumed: r.resumed || false,
      raceReused: r.raceReused || false,   // opened on the previous cell's live Monza race (#13769)
    })),
  };
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  writeCaptureIndex(outDir, rows);
  const skipped = rows.filter((r) => r.skipped && r.skipped !== false);
  return { ok: skipped.length === 0, outDir, rows, manifest, skipped: skipped.length };
}

export function reportMenuGallery(outDir = DEFAULT_OUT) {
  const manifestPath = path.join(outDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    console.log("no manifest yet — run: node tools/ui/layout-audit.mjs --gallery");
    return { ok: false };
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const cells = manifest.cells || [];
  const done = cells.filter((c) => c.shot && !c.skipped);
  const skipped = cells.filter((c) => c.skipped);
  const resumed = cells.filter((c) => c.resumed);
  console.log(`cells: ${cells.length}  captured: ${done.length}  resumed: ${resumed.length}  skipped: ${skipped.length}`);
  console.log(`out: ${outDir}`);
  if (skipped.length) {
    console.log("\nskipped:");
    for (const c of skipped.slice(0, 20)) console.log(`  ${c.screen} @ ${c.viewport}: ${c.skipped}`);
  }
  return { ok: skipped.length === 0, manifest };
}

export function printMenuCatalog() {
  console.log("screens:", listScreenIds().join(", "));
  console.log("\nviewports:");
  for (const { name, why } of listViewports()) console.log(`  ${name.padEnd(24)} ${why}`);
}

export function parseMenuGalleryArgv(argv) {
  const has = (f) => argv.includes(f);
  const arg = (prefix) => {
    const hit = argv.find((a) => a.startsWith(prefix));
    return hit ? hit.slice(prefix.length) : null;
  };
  return {
    list: has("--list"),
    report: has("--report"),
    force: has("--force"),
    jobs: Number(arg("--jobs=") || "2") || 2,
    screens: arg("--screens=") ? pickScreens(SCREENS, arg("--screens=")) : SCREENS,
    viewports: arg("--viewports=")
      ? pickViewports(VIEWPORTS, arg("--viewports="))
      : pickViewports(VIEWPORTS, "ios-iphone-landscape,ios-iphone-portrait"),
    scales: parseScales(argv),
    circuits: parseCircuits(argv),
    outDir: arg("--out=") ? path.resolve(ROOT, arg("--out=")) : DEFAULT_OUT,
    screen: arg("--screen=") || argv.find((a) => !a.startsWith("--")) || null,
    viewport: arg("--viewport=") || "ios-iphone-landscape",
  };
}

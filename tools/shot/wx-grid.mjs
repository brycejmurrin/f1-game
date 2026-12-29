#!/usr/bin/env node
// @doc Weather×time 24-cell grid + luminance.json (6 weathers incl. storm × 4 TOD). One Chrome boot; --track --turn.
// Full description: One Chromium boot shoots dry|wet|rain|storm|overcast|fog × dawn|day|dusk|night at a curated
//   turn apex (def.turns). Prefers WebGPU, falls back to three then webgl2 and prints which ran. Writes a labelled
//   contact sheet PNG + luminance.json (mean L, mean RGB, saturation per cell) under artifacts/ (never commit).
//   node tools/shot/wx-grid.mjs monza
//   node tools/shot/wx-grid.mjs --track monaco [--turn 1 | --frac 0.12] [--out DIR] [--backend auto|webgpu|three|webgl2]
//   [--seed 42] [--eye 4.25] [--fov 60] [--viewport 720x405] [--plan]
// @skill playwright-probe
/*
 * wx-grid.mjs — REPEATABLE weather×time MEASUREMENT for the lighting lane (#3387).
 *
 * look-survey has no storm column; executors hand-wrote one-off matrices. This is the
 * durable tool: 24 cells, seed/eye/FOV pinned, luminance ratios for storm-vs-rain day
 * and fog-night / dry-night milky fog. Does NOT change lighting code.
 */
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { assertOutputDir } from "../lib/output-paths.mjs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { loadavg } from "node:os";
import sharp from "sharp";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { launchChromium, shutdown, startStaticServer } from "../lib/harness.mjs";
import { installProbeInit, gotoGame, mutateCaptureScene, screenshotPresentedCanvas, chromiumArgsForBackend } from "./probe-page.mjs";
import { pixelEvidence } from "./capture-contract.mjs";
import {
  TODS, WEATHERS, CELL_COUNT, DEFAULT_EYE_H, DEFAULT_FOV, DEFAULT_SEED,
  gridGallery, cellLayout, sheetSize, luminanceStats, lightingRatios, turnFrac, sortCombosMinRebuild,
} from "./lib/wx-grid.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(import.meta.url);
const { CIRCUITS } = require(path.join(ROOT, "tools/manifest.cjs"));

const argv = process.argv.slice(2);
exitIfHelp(argv, `wx-grid — 6 weathers × 4 times contact sheet + luminance.json

  node tools/shot/wx-grid.mjs monza
  node tools/shot/wx-grid.mjs --track monaco [--turn 1 | --frac 0.12]
    [--out artifacts/wx-grid/<track>-T<n>] [--backend auto|webgpu|three|webgl2]
    [--seed 42] [--eye 4.25] [--fov 60] [--viewport 720x405] [--port 0]
    [--prefer-dark] [--plan] [--repack]

Defaults to Turn 1. Open index.html for the gallery. ZIP requires the zip command.
--repack verifies and packages an existing grid without launching Chromium.

Defaults: seed ${DEFAULT_SEED}, eye ${DEFAULT_EYE_H} m, FOV ${DEFAULT_FOV}°, backend auto
(WebGPU → three → webgl2). Output under artifacts/ or scratch/ only.`);

const die = (msg) => { console.error("wx-grid: " + msg); process.exit(2); };
const options = {};
for (const name of ["track", "turn", "frac", "out", "backend", "seed", "eye", "fov", "viewport", "port"]) options[name] = { type: "string" };
for (const name of ["plan", "prefer-dark", "repack"]) options[name] = { type: "boolean" };
let parsed;
try { parsed = parseArgs({ args: argv, allowPositionals: true, options }); }
catch (err) { die(err.message); }
const { values, positionals } = parsed;
const arg = (name, def) => values[name] ?? def;
const has = (name) => !!values[name];
if (positionals.length > 1 || (positionals.length && has("track"))) die("provide exactly one circuit");
const TRACK = (values.track ?? positionals[0] ?? "").trim().toLowerCase().replace(/[ -]+/g, "_");
const FRAC_RAW = arg("frac", null);
const TURN_RAW = arg("turn", FRAC_RAW == null ? "1" : null);
const OUT = arg("out", null);
if (OUT === "") die("--out requires a directory");
const BACKEND_REQ = arg("backend", "auto");
const SEED = Number(arg("seed", String(DEFAULT_SEED)));
const EYE_H = Number(arg("eye", String(DEFAULT_EYE_H)));
const FOV = Number(arg("fov", String(DEFAULT_FOV)));
const VIEWPORT = arg("viewport", "720x405");
const PORT = +arg("port", "0");
const PLAN = has("plan");
const PREFER_DARK = has("prefer-dark");
const BACKENDS_AUTO = ["webgpu", "three", "webgl2"];

if (!TRACK) die("--track <id> required");
if (!CIRCUITS.includes(TRACK)) die(`unknown track "${TRACK}" — ${CIRCUITS.join(", ")}`);
if (TURN_RAW != null && FRAC_RAW != null) die("choose either --turn or --frac");
if (TURN_RAW != null && !/^[1-9]\d*$/.test(TURN_RAW)) die("--turn must be a positive integer");
if (FRAC_RAW != null && (!FRAC_RAW.trim() || !(+FRAC_RAW >= 0 && +FRAC_RAW <= 1))) die("--frac must be 0..1");
if (!(Number.isInteger(SEED) && SEED >= 0 && SEED <= 0xffffffff)) die(`--seed must be uint32 (got ${SEED})`);
if (!(Number.isFinite(EYE_H) && EYE_H > 0 && EYE_H < 50)) die(`--eye must be metres in (0,50) (got ${EYE_H})`);
if (!(Number.isFinite(FOV) && FOV >= 5 && FOV <= 170)) die(`--fov must be degrees in 5..170 (got ${FOV})`);
if (!/^\d+x\d+$/.test(VIEWPORT)) die(`--viewport must be WxH (got ${VIEWPORT})`);
const [VW, VH] = VIEWPORT.split("x").map(Number);
if (!(VW >= 64 && VW <= 1920 && VH >= 64 && VH <= 1080)) die("viewport bounds: 64..1920 × 64..1080");
if (!(PORT >= 0 && PORT < 65536)) die(`--port must be 0..65535 (got ${PORT})`);
if (BACKEND_REQ !== "auto" && !BACKENDS_AUTO.includes(BACKEND_REQ)) {
  die(`--backend must be auto|${BACKENDS_AUTO.join("|")} (got ${BACKEND_REQ})`);
}

const outDir = path.resolve(ROOT, OUT || path.join(
  "artifacts", "wx-grid",
  TURN_RAW != null ? `${TRACK}-T${TURN_RAW}` : `${TRACK}-f${FRAC_RAW}`,
));
const relOut = path.relative(ROOT, outDir);
try { assertOutputDir(outDir, ROOT); } catch (err) { die(err.message); }

const cells = cellLayout();
if (cells.length !== CELL_COUNT) die(`internal: expected ${CELL_COUNT} cells, got ${cells.length}`);

if (PLAN) {
  console.log(JSON.stringify({
    track: TRACK, turn: TURN_RAW, frac: FRAC_RAW, seed: SEED, eye: EYE_H, fov: FOV,
    viewport: { width: VW, height: VH }, backend: BACKEND_REQ, out: relOut,
    cells: CELL_COUNT, tods: TODS, weathers: WEATHERS,
  }, null, 2));
  process.exit(0);
}

if (has("repack")) {
  const source = path.join(outDir, "luminance.json");
  if (!fs.lstatSync(source).isFile()) die("expected a regular capture report");
  const report = JSON.parse(fs.readFileSync(source, "utf8"));
  if (report.track !== TRACK || report.tool !== "wx-grid") die("capture report does not match track");
  if ((has("turn") && report.turn !== +TURN_RAW) || (has("frac") && report.frac !== +FRAC_RAW)) die("camera position differs from report");
  try { await packageGrid(report); } catch (err) { die(err.message); }
  console.log("gallery " + path.join(relOut, "index.html"));
  process.exit(0);
}

const avg = loadavg()[0];
if (avg >= 3) die(`loadavg ${avg.toFixed(2)} ≥ 3 — refuse a 24-cell browser run (AGENTS.md rule 5)`);

// Only use canonical filenames. A previous capture, unrelated files and partial
// attempts in the same directory must never end up in the downloadable archive.
async function packageGrid(report, dir = outDir) {
  const seen = new Map();
  const files = [];
  for (const { key, tod, weather } of cells) {
    const file = key + ".png", row = report.cells[key];
    if (row?.tod !== tod || row.weather !== weather || row.file !== file) throw Error("Incomplete report for " + key);
    const src = path.join(dir, file);
    if (!fs.lstatSync(src, { throwIfNoEntry: false })?.isFile()) throw Error("Missing screenshot " + file);
    const buf = fs.readFileSync(src);
    const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    if (info.width !== report.viewport.width || info.height !== report.viewport.height) throw Error("Unexpected size for " + key);
    if (!(await pixelEvidence(buf)).meaningful) throw Error("Missing scene in " + key);
    const hash = createHash("sha256").update(data).digest("hex");
    if (seen.has(hash)) throw Error(key + " duplicates " + seen.get(hash));
    seen.set(hash, key);
    if (+luminanceStats(data, info.width, info.height, info.channels).meanL.toFixed(4) !== row.meanL)
      throw Error("Image differs from report for " + key);
    files.push(file);
  }
  const sheet = TRACK + "-wx-grid.png";
  if (!fs.lstatSync(path.join(dir, sheet)).isFile()) throw Error("Missing contact sheet");

  const archive = TRACK + "-wx-grid.zip";
  const tmp = fs.mkdtempSync(path.join(dir, ".pack-"));
  try {
    fs.writeFileSync(path.join(tmp, "index.html"), gridGallery(report));
    fs.renameSync(path.join(tmp, "index.html"), path.join(dir, "index.html"));

    const target = path.join(tmp, archive);
    execFileSync("zip", ["-q", "-0", target, ...files, sheet, "luminance.json", "index.html"], { cwd: dir });
    fs.renameSync(target, path.join(dir, archive));
    files.push(archive);
  } catch (err) {
    if (err.code !== "ENOENT" || err.path !== "zip") throw err;
    console.warn("ZIP unavailable. Install zip and rerun with --repack. The gallery is ready.");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return [...files, sheet, "luminance.json", "index.html"];
}

async function statsFromPng(buf) {
  const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return luminanceStats(data, info.width, info.height, info.channels);
}

async function composeSheet(cellBufs, meta) {
  const tileW = Math.round(VW / 2);
  const tileH = Math.round(VH / 2);
  const labelH = 18;
  const { width, height, cellH } = sheetSize(WEATHERS.length, TODS.length, tileW, tileH, labelH);
  const base = sharp({
    create: { width, height, channels: 3, background: { r: 18, g: 18, b: 20 } },
  });
  const composites = [];
  for (const cell of cells) {
    const buf = cellBufs[cell.key];
    if (!buf) continue;
    const tile = await sharp(buf).resize(tileW, tileH, { fit: "fill" }).png().toBuffer();
    const x = cell.col * tileW;
    const y = cell.row * cellH;
    const label = Buffer.from(
      `<svg width="${tileW}" height="${labelH}">` +
      `<rect width="100%" height="100%" fill="#1c1c20"/>` +
      `<text x="6" y="13" font-family="monospace" font-size="11" fill="#e6e6e6">` +
      `${meta.track} ${cell.tod}|${cell.weather}</text></svg>`,
    );
    composites.push({ input: label, left: x, top: y });
    composites.push({ input: tile, left: x, top: y + labelH });
  }
  return base.composite(composites).png().toBuffer();
}

async function bootBackend(backend) {
  const srv = await startStaticServer(ROOT, { port: PORT });
  const browser = await launchChromium({
    args: chromiumArgsForBackend(backend),
    ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : {}),
  });
  const page = await browser.newPage({ viewport: { width: VW, height: VH } });
  page.on("pageerror", (e) => console.error("PAGEERROR", String(e).slice(0, 160)));
  await installProbeInit(page, { backend });
  await gotoGame(page, srv.url, 180000);
  await page.addStyleTag({ content: "#btn-cam,#announce{display:none!important}" });
  return { srv, browser, page, backend };
}

async function resolveFrac(page) {
  if (FRAC_RAW != null) {
    const f = Number(FRAC_RAW);
    return { frac: f, turn: null };
  }
  const turns = await page.evaluate((id) => {
    const def = (typeof Tracks !== "undefined" && Tracks.LIST)
      ? Tracks.LIST.find((t) => t && t.id === id) : null;
    return def && Array.isArray(def.turns) ? def.turns.slice() : null;
  }, TRACK);
  if (!turns) throw Error(`track "${TRACK}" has no def.turns after boot`);
  const turn = Number(TURN_RAW);
  return { frac: turnFrac(turns, turn), turn, turns };
}

async function startSolo(page) {
  await page.evaluate(async ([id, seed]) => {
    const a = window.__apex;
    a.seed(seed);
    a.headless(false);
    // One car prevents passing traffic from changing the measured brightness.
    if (!await a.tt(id, "day")) throw Error("Could not start " + id);
    a.go();
    a.freeze(true);
    if (typeof DrivingLine !== "undefined") DrivingLine.setPhoto(false);
  }, [TRACK, SEED]);
  await page.waitForFunction((id) => window.__apex.info().track === id, TRACK, {
    timeout: 180000, polling: 200,
  });
}

async function settleCell(page, tod, weather, frac, prevTod) {
  return mutateCaptureScene(page, async ([t, w, f, eyeH, fov, prev]) => {
    const a = window.__apex;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const dark = (x) => x !== "day";
    const rebuilt = prev == null || dark(prev) !== dark(t);
    if (a.setTimeOfDay && a.setTimeOfDay() !== t) a.setTimeOfDay(t);
    if (a.weather && a.weather() !== w) a.weather(w);
    if (rebuilt) {
      // loadTrack rebuild on day ↔ dawn/dusk/night — poll present / builtNight
      for (let i = 0; i < 50; i++) {
        await wait(120);
        if (a.awaitPresent) {
          try { await a.awaitPresent(1000); break; } catch (_) { /* keep polling */ }
        }
        const ls = a.lightState ? a.lightState() : null;
        if (ls && ls.builtNight != null) break;
      }
    } else {
      await wait(250);
    }
    a.park(f);
    a.freeze(true);
    if (a.hud) a.hud(false);
    const overlay = document.getElementById("overlay");
    if (overlay) overlay.hidden = true;
    document.querySelectorAll(".screen").forEach((el) => { el.hidden = true; });
    // eyeAt alone thins the fog to 15%. Keep the race density in every cell.
    const placed = a.eyeAt(f, 0, eyeH);
    if (!placed?.eye) throw Error("Could not place grid camera");
    const camera = a.view({ ...placed, fov, fog: 1 });
    if (camera?.fog !== 1 || camera.fov !== fov) throw Error("Could not pin camera");
    a.step(0, 1);
    const diag = a.diag ? a.diag({ download: false }) : null;

    return {
      track: a.info().track,
      tod: a.setTimeOfDay ? a.setTimeOfDay() : t,
      weather: a.weather ? a.weather() : w,
      backend: diag && diag.env && diag.env.backend,
      camera,
    };
  }, [tod, weather, frac, EYE_H, FOV, prevTod]);
}

async function shootAll(backend, destination) {
  let handle;
  try {
    handle = await bootBackend(backend);
    const { page } = handle;
    // Boot race once so Tracks.LIST + def.turns are live
    await startSolo(page);
    const placed = await resolveFrac(page);
    console.log(`wx-grid: ${TRACK} turn=${placed.turn ?? "-"} frac=${placed.frac.toFixed(4)} ` +
      `seed=${SEED} eye=${EYE_H} fov=${FOV} backend=${backend}`);

    const order = sortCombosMinRebuild(cells, PREFER_DARK);
    const cellBufs = {};
    const cellStats = {};
    let prevTod = null;
    let actualBackend = backend;
    let completed = 0, camera;

    for (const cell of order) {
      // One boot race above; settleCell flips tod/weather (rebuild only on day↔dark)
      const settled = await settleCell(page, cell.tod, cell.weather, placed.frac, prevTod);
      camera ??= settled.camera;
      if (JSON.stringify(camera) !== JSON.stringify(settled.camera)) throw Error("Camera moved at " + cell.key);
      if (settled.track !== TRACK || settled.tod !== cell.tod || settled.weather !== cell.weather)
        throw Error("Condition mismatch for " + cell.key + ": " + JSON.stringify(settled));
      if (completed && settled.backend && settled.backend !== actualBackend) throw Error("Renderer changed during capture");
      if (settled.backend) actualBackend = settled.backend;
      const shot = await screenshotPresentedCanvas(page, {
        path: path.join(destination, `${cell.key}.png`),
        awaitMs: 60000,
        pauseRender: true,
      });
      const pix = await pixelEvidence(shot.buf);
      if (!pix.meaningful) throw Error(cell.key + ": " + pix.classification);
      completed++;
      const stats = await statsFromPng(shot.buf);
      cellBufs[cell.key] = shot.buf;
      cellStats[cell.key] = {
        tod: cell.tod,
        weather: cell.weather,
        meanL: +stats.meanL.toFixed(4),
        meanRGB: stats.meanRGB.map((v) => +v.toFixed(4)),
        saturation: +stats.saturation.toFixed(6),
        file: `${cell.key}.png`,
        evidence: pix.classification,
      };
      console.log(`  [${completed}/${CELL_COUNT}] ${cell.key.padEnd(14)} L=${stats.meanL.toFixed(1).padStart(6)} ` +
        `sat=${stats.saturation.toFixed(3)} ${pix.classification}`);
      prevTod = cell.tod;
    }

    const ratios = lightingRatios(cellStats);
    const sheetBuf = await composeSheet(cellBufs, { track: TRACK });
    const sheetName = `${TRACK}-wx-grid.png`;
    fs.writeFileSync(path.join(destination, sheetName), sheetBuf);

    const report = {
      tool: "wx-grid",
      track: TRACK,
      camera,
      turn: placed.turn,
      frac: placed.frac,
      seed: SEED,
      eye: EYE_H,
      fov: FOV,
      viewport: { width: VW, height: VH },
      backendRequested: backend,
      backend: actualBackend,
      sheet: sheetName,
      cells: cellStats,
      ratios: {
        stormVsRainDay: +ratios.stormVsRainDay.toFixed(4),
        fogNightVsDryNight: +ratios.fogNightVsDryNight.toFixed(4),
        overcastNightVsDryNight: +ratios.overcastNightVsDryNight.toFixed(4),
        values: Object.fromEntries(
          Object.entries(ratios.values).map(([k, v]) => [k, +v.toFixed(4)]),
        ),
      },
      capturedAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(destination, "luminance.json"), JSON.stringify(report, null, 2) + "\n");
    console.log(`ratios: storm/rain day=${report.ratios.stormVsRainDay} ` +
      `fog/dry night=${report.ratios.fogNightVsDryNight}`);
    return report;
  } finally {
    await shutdown();
  }
}

// Share the interactive driver’s browser slot. Repack and plan never need it.
const { browserOccupant } = await import("../mcp/debug-chrome.mjs");
const { liveSpecRun } = await import("../ci/test-bg.mjs");
const { writeLock, lockPayload } = await import("../mcp/job-admission.mjs");
const busy = browserOccupant({ ppid: -1 }) || liveSpecRun();
if (busy) die("browser busy: " + busy);
const lock = path.join(ROOT, "scratch/apex-browser.lock");
fs.mkdirSync(path.dirname(lock), { recursive: true });
const owner = lockPayload("wx-grid");
if (writeLock(lock, owner)) die("browser slot already taken");
process.on("exit", () => {
  try { if (JSON.parse(fs.readFileSync(lock, "utf8")).token === owner.token) fs.unlinkSync(lock); }
  catch { /* already gone */ }
});
fs.mkdirSync(outDir, { recursive: true });

// Capture in isolation so a failed retry cannot mix new frames into a prior grid.
const staging = fs.mkdtempSync(path.join(outDir, ".capture-"));
console.log("capture in progress " + path.relative(ROOT, staging));
const tryList = BACKEND_REQ === "auto" ? BACKENDS_AUTO : [BACKEND_REQ];
let lastErr = null, captured;
for (const be of tryList) {
  try {
    captured = await shootAll(be, staging);
    lastErr = null;
    break;
  } catch (e) {
    lastErr = e;
    const msg = e && e.message ? e.message : String(e);
    console.warn(`wx-grid: backend ${be} failed: ${msg}`);
    if (BACKEND_REQ !== "auto" && !e?.fallback) break;
    console.warn(`wx-grid: falling back…`);
  }
}
if (lastErr) {
  console.error("wx-grid: " + (lastErr.stack || lastErr));
  process.exit(1);
}
for (const file of await packageGrid(captured, staging))
  fs.renameSync(path.join(staging, file), path.join(outDir, file));
fs.rmdirSync(staging);
console.log("gallery " + path.join(relOut, "index.html"));
console.log(`= run passed (${CELL_COUNT} cells, backend ${captured.backend})`);

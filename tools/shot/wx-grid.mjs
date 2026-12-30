#!/usr/bin/env node
// @doc Weather×time 24-cell grid + luminance.json (6 weathers incl. storm × 4 TOD). One Chrome boot; --track --turn.
// Full description: One Chromium boot shoots dry|wet|rain|storm|overcast|fog × dawn|day|dusk|night at a curated
//   turn apex (def.turns). Prefers WebGPU, falls back to three then webgl2 and prints which ran. Writes a labelled
//   contact sheet PNG + luminance.json (mean L, mean RGB, saturation per cell) under artifacts/ (never commit).
//   node tools/shot/wx-grid.mjs monza
//   node tools/shot/wx-grid.mjs --tracks spa,monza,suzuka --jobs 3 --turns 1,5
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
import vm from "node:vm";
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
import { installProbeInit, gotoGame, awaitCaptureReady, mutateCaptureScene, screenshotPresentedCanvas, chromiumArgsForBackend } from "./probe-page.mjs";
import { applyCaptureProfile } from "./capture-options.mjs";
import { pixelEvidence } from "./capture-contract.mjs";
import {
  TODS, WEATHERS, CELL_COUNT, DEFAULT_EYE_H, DEFAULT_FOV, DEFAULT_SEED,
  gridGallery, gridViews, roadVisibility, weatherMatches, weatherMatchesByView, snapGridRoad, verifyRoadWetness, yawTarget, cellLayout, sheetSize, luminanceStats, lightingRatios, turnFrac, sortCombosMinRebuild,
} from "./lib/wx-grid.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(import.meta.url);
const { CIRCUITS } = require(path.join(ROOT, "tools/manifest.cjs"));

const argv = process.argv.slice(2);
exitIfHelp(argv, `wx-grid — 6 weathers × 4 times contact sheet + luminance.json

  node tools/shot/wx-grid.mjs monza
  node tools/shot/wx-grid.mjs --tracks spa,monza,suzuka --jobs 3 --turns 1,5
  node tools/shot/wx-grid.mjs spa --turns 1,5 [--angles 0,30]
  node tools/shot/wx-grid.mjs --track monaco [--turn 1 | --frac 0.12]
    [--out artifacts/wx-grid/<track>-T<n>] [--backend auto|webgpu|three|webgl2]
    [--seed 42] [--eye 4.25] [--fov 60] [--viewport 720x405] [--port 0]
    [--prefer-dark] [--plan] [--repack]

--refresh dawn-dry,night-rain updates selected conditions in a matching grid.
Rain includes storm. Reuse only when every other lighting condition is unchanged.
Batch mode uses a single browser, WebGL2 by default and 1–3 independent pages.
Each turn × angle captures 24 shots. Angles are degrees relative to the road
(positive right, negative left, e.g. --angles=-30,0,30). Defaults to Turn 1. Open index.html for the gallery. ZIP requires the zip command.
--repack verifies and packages an existing grid without launching Chromium.

Defaults: seed ${DEFAULT_SEED}, eye ${DEFAULT_EYE_H} m, FOV ${DEFAULT_FOV}°, backend auto
(WebGPU → three → webgl2). Output under artifacts/ or scratch/ only.`);

const die = (msg) => { console.error("wx-grid: " + msg); process.exit(2); };
const options = {};
for (const name of ["track", "tracks", "jobs", "refresh", "turn", "turns", "angles", "frac", "out", "backend", "seed", "eye", "fov", "viewport", "port"]) options[name] = { type: "string" };
for (const name of ["plan", "prefer-dark", "repack"]) options[name] = { type: "boolean" };
// parseArgs treats a negative first yaw as a new option unless joined with "=".
const angleIndex = argv.indexOf("--angles");
if (angleIndex >= 0 && /^-\d/.test(argv[angleIndex + 1]))
  argv.splice(angleIndex, 2, "--angles=" + argv[angleIndex + 1]);
let parsed;
try { parsed = parseArgs({ args: argv, allowPositionals: true, options }); }
catch (err) { die(err.message); }
const { values, positionals } = parsed;
const arg = (name, def) => values[name] ?? def;
const has = (name) => !!values[name];
if (positionals.length > 1 || (positionals.length && has("track"))) die("provide exactly one circuit");
const batch = has("tracks");
if (batch && (positionals.length || has("track") || has("repack"))) die("--tracks requires a list without --track or --repack");
if (!batch && has("jobs")) die("--jobs requires --tracks");
const jobs = Number(arg("jobs", batch ? "2" : "1"));
if (!Number.isInteger(jobs) || jobs < 1 || jobs > 3) die("--jobs must be 1..3");
const tracks = (batch ? values.tracks.split(",") : [values.track ?? positionals[0] ?? ""])
  .map(id => id.trim().toLowerCase().replace(/[ -]+/g, "_"));
if (new Set(tracks).size !== tracks.length) die("duplicate track");
const FRAC_RAW = arg("frac", null);
if ("turn" in values && "turns" in values) die("choose either --turn or --turns");
const TURN_RAW = arg("turns", arg("turn", FRAC_RAW == null ? "1" : null));
const OUT = arg("out", null);
if (OUT === "") die("--out requires a directory");
const BACKEND_REQ = arg("backend", batch ? "webgl2" : "auto");
const SEED = Number(arg("seed", String(DEFAULT_SEED)));
const EYE_H = Number(arg("eye", String(DEFAULT_EYE_H)));
const FOV = Number(arg("fov", String(DEFAULT_FOV)));
const VIEWPORT = arg("viewport", "720x405");
const PORT = +arg("port", "0");
const PLAN = has("plan");
const PREFER_DARK = has("prefer-dark");
const BACKENDS_AUTO = ["webgpu", "three", "webgl2"];

if (batch && BACKEND_REQ === "auto") die("select one renderer for the whole batch");
for (const track of tracks) {
  if (!track) die("--track <id> required");
  if (!CIRCUITS.includes(track)) die(`unknown track "${track}" — ${CIRCUITS.join(", ")}`);
}
if (TURN_RAW != null && FRAC_RAW != null) die("choose either --turn or --frac");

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

const cells = cellLayout();
if (cells.length !== CELL_COUNT) die(`internal: expected ${CELL_COUNT} cells, got ${cells.length}`);
const refresh = has("refresh");
const selected = new Set();
if (refresh) {
  if (has("repack")) die("choose either --refresh or --repack");
  for (const key of values.refresh.split(",").map(s => s.trim())) {
    const cell = cells.find(c => c.key === key);
    if (!cell) die("unknown refresh condition: " + key);
    selected.add(key);
    if (cell.weather === "rain") selected.add(cell.tod + "-storm");
  }
}
const targets = refresh ? cells.filter(cell => selected.has(cell.key)) : cells;

function prepare(TRACK) {
  let views;
  try {
    views = gridViews(TURN_RAW, FRAC_RAW, arg("angles", "0"));
    // Use the circuit's own turn list for --plan too, before committing to a long run.
    if (FRAC_RAW == null && !has("repack")) {
      const filename = path.join(ROOT, "js/circuits", TRACK + ".js");
      const window = {};
      vm.runInNewContext(fs.readFileSync(filename, "utf8"), { window }, { filename, timeout: 1000 });
      const turns = window.TrackDefs.find(d => d.id === TRACK)?.turns;
      for (const view of views) view.frac = turnFrac(turns, view.turn);
    }
  }
  catch (err) { die(err.message); }
  const multi = views.length > 1;
  const total = views.length * targets.length;
  const viewNames = views.map(v => v.id).join("_");
  const suffix = viewNames.length <= 180 ? viewNames : views.length + "-views-" + createHash("sha256").update(viewNames).digest("hex").slice(0, 12);
  const outDir = OUT && batch ? path.resolve(ROOT, OUT, TRACK)
    : path.resolve(ROOT, OUT || path.join("artifacts", "wx-grid", TRACK + "-" + suffix));
  const relOut = path.relative(ROOT, outDir);
  try { assertOutputDir(outDir, ROOT); } catch (err) { die(err.message); }
  return { TRACK, views, multi, total, relOut, outDir };
}

const plans = tracks.map(prepare);
// Check all input reports before taking the shared browser slot.
function readBaseline({ TRACK, views, multi, outDir }) {
  return views.map(view => {
    const dir = multi ? path.join(outDir, view.id) : outDir;
    assertOutputDir(dir, ROOT);
    const file = path.join(dir, "luminance.json");
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw Error("missing baseline report: " + file);
    const report = JSON.parse(fs.readFileSync(file, "utf8"));
    if (report.tool !== "wx-grid" || report.track !== TRACK || report.turn !== view.turn ||
        report.frac !== view.frac || report.angle !== view.angle || report.eye !== EYE_H || report.fov !== FOV ||
        report.viewport?.width !== VW || report.viewport?.height !== VH || report.seed !== SEED ||
        !BACKENDS_AUTO.includes(report.backend) || (BACKEND_REQ !== "auto" && report.backend !== BACKEND_REQ))
      throw Error("incompatible baseline for " + TRACK + " " + view.id);
    if (!PLAN) {
      if (!report.camera || !report.capturedAt) throw Error("missing baseline metadata for " + view.id);
      for (const { key, tod, weather } of cells) {
        if (selected.has(key)) continue;
        const row = report.cells?.[key];
        if (row?.tod !== tod || row.weather !== weather || row.file !== key + ".png")
          throw Error("Incomplete report for " + key);
        verifyRoadWetness(weather, row.wetness);
        if (!fs.lstatSync(path.join(dir, row.file), { throwIfNoEntry: false })?.isFile())
          throw Error("Missing screenshot " + row.file);
      }
    }
    return { dir, report };
  });
}

if (refresh) {
  try {
    for (const plan of plans) {
      plan.baselines = readBaseline(plan);
      if (plan.baselines.some(b => b.report.backend !== plan.baselines[0].report.backend))
        die("inconsistent baseline renderers");
    }
  } catch (err) { die(err.message); }
}

if (PLAN) {
  const grids = plans.map(({ TRACK, views, total, relOut }) => ({
    track: TRACK, turn: TURN_RAW, frac: FRAC_RAW, seed: SEED, eye: EYE_H, fov: FOV,
    viewport: { width: VW, height: VH }, backend: BACKEND_REQ, out: relOut,
    ...(refresh ? { refresh: targets.map(c => c.key), reused: views.length * CELL_COUNT - total } : {}),
    views, cells: total, tods: TODS, weathers: WEATHERS,
  }));
  console.log(JSON.stringify(batch ? { jobs: Math.min(jobs, grids.length), grids } : grids[0], null, 2));
  process.exit(0);
}

if (has("repack")) {
  const { TRACK, views, multi, outDir, relOut } = plans[0];
  try {
    const reports = views.map(view => {
      const dir = multi ? path.join(outDir, view.id) : outDir;
      assertOutputDir(dir, ROOT);
      const source = path.join(dir, "luminance.json");
      if (!fs.lstatSync(source).isFile()) throw Error("expected a regular capture report");
      const report = JSON.parse(fs.readFileSync(source, "utf8"));
      if (report.track !== TRACK || report.tool !== "wx-grid") throw Error("capture report does not match track");
      if (((has("turn") || has("turns") || multi) && report.turn !== view.turn) ||
          (FRAC_RAW != null && report.frac !== view.frac) || (report.angle ?? 0) !== view.angle)
        throw Error("camera position differs from report");
      return report;
    });
    await packageViews(reports, outDir, plans[0]);
  } catch (err) { die(err.message); }
  console.log("gallery " + path.join(relOut, "index.html"));
  process.exit(0);
}

const total = plans.reduce((sum, plan) => sum + plan.total, 0);
const avg = loadavg()[0];
if (avg >= 3) die(`loadavg ${avg.toFixed(2)} ≥ 3 — refuse a ${total}-cell browser run (AGENTS.md rule 5)`);

// Only use canonical filenames. A previous capture, unrelated files and partial
// attempts in the same directory must never end up in the downloadable archive.
async function verifyGrid(report, dir, seen, TRACK) {
  const files = [];
  for (const { key, tod, weather } of cells) {
    const file = key + ".png", row = report.cells[key];
    if (row?.tod !== tod || row.weather !== weather || row.file !== file) throw Error("Incomplete report for " + key);
    if ("wetness" in row) verifyRoadWetness(weather, row.wetness);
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

  return [...files, sheet, "luminance.json"];
}

async function packageViews(reports, dir, { TRACK, views, multi }) {
  const seen = new Map(), files = [];
  for (const [i, report] of reports.entries()) {
    const prefix = multi ? views[i].id + "/" : "";
    const first = reports[0];
    if (["seed", "eye", "fov", "backend", "renderScale", "tier"].some(field => report[field] !== first[field]) ||
        report.viewport.width !== first.viewport.width || report.viewport.height !== first.viewport.height)
      throw Error("Inconsistent capture settings for " + views[i].id);
    const names = await verifyGrid(report, path.join(dir, prefix), seen, TRACK);
    for (const name of names) files.push(prefix + name);
  }
  const archive = TRACK + "-wx-grid.zip";
  const tmp = fs.mkdtempSync(path.join(dir, ".pack-"));
  try {
    const comparisons = multi ? reports.map((report, i) => ({ report, id: views[i].id })) : null;
    fs.writeFileSync(path.join(tmp, "index.html"), gridGallery(reports[0], comparisons));
    fs.renameSync(path.join(tmp, "index.html"), path.join(dir, "index.html"));

    const target = path.join(tmp, archive);
    execFileSync("zip", ["-q", "-0", target, ...files, "index.html"], { cwd: dir });
    fs.renameSync(target, path.join(dir, archive));
    files.push(archive);
  } catch (err) {
    if (err.code !== "ENOENT" || err.path !== "zip") throw err;
    console.warn("ZIP unavailable. Install zip and rerun with --repack. The gallery is ready.");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return [...files, "index.html"];
}

async function statsFromPng(buf, track, view) {
  const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { ...luminanceStats(data, info.width, info.height, info.channels),
    visibility: roadVisibility(data, info.width, info.height, { track, turn: view.turn, angle: view.angle, eye: EYE_H, fov: FOV }) };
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

async function openBrowser(backend) {
  const srv = await startStaticServer(ROOT, { port: PORT });
  const browser = await launchChromium({
    args: chromiumArgsForBackend(backend),
    ...(process.env.APEX_CHROMIUM ? { executablePath: process.env.APEX_CHROMIUM } : {}),
  });
  return { srv, browser };
}

async function bootBackend(backend, { srv, browser }) {
  const page = await browser.newPage({ viewport: { width: VW, height: VH } });
  try {
    page.on("pageerror", (e) => console.error("PAGEERROR", String(e).slice(0, 160)));
    await installProbeInit(page, { backend });
    await gotoGame(page, srv.url, 180000);
    await page.addStyleTag({ content: "#btn-cam,#announce{display:none!important}" });
    return page;
  } catch (error) {
    await page.context().close();
    throw error;
  }
}

async function startSolo(page, TRACK) {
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

async function settleCell(page, tod, weather, view, prevTod) {
  const state = await page.evaluate(async ([t, w, f, eye, target, fov, prev]) => {
    const a = window.__apex;
    // The previous shot paused rendering after its fresh present.
    a.headless(false);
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
    }
    // Hold off rendering until the camera and road agree.
    a.headless(true);
    a.park(f);
    a.freeze(true);
    if (a.hud) a.hud(false);
    const overlay = document.getElementById("overlay");
    if (overlay) overlay.hidden = true;
    document.querySelectorAll(".screen").forEach((el) => { el.hidden = true; });
    // eyeAt alone thins the fog to 15%. Keep the race density in every cell.
    const camera = a.view({ eye, target, fov, fog: 1 });
    if (camera?.fog !== 1 || camera.fov !== fov) throw Error("Could not pin camera");
    const diag = a.diag ? a.diag({ download: false }) : null;

    return {
      track: a.info().track,
      tod: a.setTimeOfDay ? a.setTimeOfDay() : t,
      weather: a.weather ? a.weather() : w,
      backend: diag && diag.env && diag.env.backend,
      camera,
    };
  }, [tod, weather, view.frac, view.eye, view.target, FOV, prevTod]);
  // Mark freshness after the snap so the screenshot waits for the corrected frame.
  verifyRoadWetness(weather, await mutateCaptureScene(page, snapGridRoad));
  await page.evaluate(() => window.__apex.headless(false));
  return state;
}

async function shootAll(backend, destination, { TRACK, views, multi, total, baselines }, shared) {
  let page;
  try {
    page = await bootBackend(backend, shared ?? await openBrowser(backend));
    await startSolo(page, TRACK);
    // A long survey can otherwise shrink the software canvas and shed lighting effects mid-grid.
    const profile = await applyCaptureProfile(page, { profile: "comparison" });
    // Resolve road-relative poses once. World rebuilds must reuse the same coordinates.
    const poses = await page.evaluate(([points, height]) =>
      points.map(f => window.__apex.eyeAt(f, 0, height)), [views.map(v => v.frac), EYE_H]);
    const runs = views.map((position, i) => {
      const { eye, target } = poses[i];
      if (!eye || !target) throw Error("Could not place camera for " + position.id);
      const view = { ...position, eye, target: yawTarget(eye, target, position.angle) };
      const dir = multi ? path.join(destination, view.id) : destination;
      fs.mkdirSync(dir, { recursive: true });
      return { view, dir, stats: {}, camera: null };
    });
    console.log(`wx-grid: ${TRACK} views=${views.map(v => v.id)} seed=${SEED} eye=${EYE_H} fov=${FOV} backend=${backend}`);
    const samples = [];
    if (baselines) {
      for (const [i, run] of runs.entries()) {
        const { report } = baselines[i];
        if (report.renderScale !== profile.scale.scale || report.tier !== profile.tier.tier)
          throw Error("baseline capture profile differs for " + run.view.id);
        run.camera = report.camera;
      }
      for (const cell of cells.filter(c => !selected.has(c.key))) {
        const thumbnails = [];
        for (const [i, run] of runs.entries()) {
          const { dir, report } = baselines[i];
          const row = report.cells[cell.key], file = cell.key + ".png";
          const src = path.join(dir, file);
          if (!fs.lstatSync(src).isFile()) throw Error("invalid baseline file " + src);
          fs.copyFileSync(src, path.join(run.dir, file));
          // Older reports may have sampled the island. Remeasure the copied pixels.
          const visibility = TRACK === "hockenheim" && run.view.turn === 5
            ? (await statsFromPng(fs.readFileSync(path.join(run.dir, file)), TRACK, run.view)).visibility
            : row.visibility;
          run.stats[cell.key] = { ...row, visibility, fromBaseline: row.fromBaseline ?? report.capturedAt };
          thumbnails.push(await sharp(path.join(run.dir, file)).removeAlpha().resize(80, 45, { fit: "fill" }).raw().toBuffer());
        }
        samples.push({ ...cell, views: thumbnails });
      }
    }
    let prevTod = null, actualBackend = backend, completed = 0;
    // Capture the same conditions together to avoid rebuilding the world per view.
    for (const cell of sortCombosMinRebuild(targets, PREFER_DARK)) for (const run of runs) {
      const settled = await settleCell(page, cell.tod, cell.weather, run.view, prevTod);
      run.camera ??= settled.camera;
      if (JSON.stringify(run.camera) !== JSON.stringify(settled.camera)) throw Error("Camera moved at " + run.view.id + " " + cell.key);
      if (settled.track !== TRACK || settled.tod !== cell.tod || settled.weather !== cell.weather)
        throw Error("Condition mismatch for " + cell.key + ": " + JSON.stringify(settled));
      if ((completed || refresh) && settled.backend && settled.backend !== actualBackend) throw Error("Renderer changed during capture");
      if (settled.backend) actualBackend = settled.backend;
      // Pause in the same task as the fresh present, including on the soft
      // canvas path. Keep the page idle through encoding, readback and checks.
      await awaitCaptureReady(page, { timeoutMs: 90000, pauseRender: true });
      const shot = await screenshotPresentedCanvas(page, {
        skipAwait: true,
        pauseRender: true,
      });
      const wetness = verifyRoadWetness(cell.weather, await page.evaluate(() => window.__apex.lightState().wetness));
      const size = await sharp(shot.buf).metadata();
      if (size.width !== VW || size.height !== VH)
        throw Error(`${run.view.id} ${cell.key} is ${size.width}x${size.height}, expected ${VIEWPORT}`);
      const pix = await pixelEvidence(shot.buf);
      if (!pix.meaningful) throw Error(cell.key + ": " + pix.classification);
      fs.writeFileSync(path.join(run.dir, `${cell.key}.png`), shot.buf);
      completed++;
      const stats = await statsFromPng(shot.buf, TRACK, run.view);
      run.thumbnail = await sharp(shot.buf).removeAlpha().resize(80, 45, { fit: "fill" }).raw().toBuffer();
      if (stats.visibility.flags.length)
        console.log("Review", run.view.id, cell.key, stats.visibility.flags.join(", "));
      if (run === runs.at(-1)) {
        samples.push({ ...cell, views: runs.map(v => v.thumbnail) });
        for (const pair of weatherMatches(samples).filter(p => p.second === cell.key))
          console.log("Similar weather", pair.first, pair.second, "mean RGB difference", pair.distance);
      }
      run.stats[cell.key] = {
        visibility: stats.visibility,
        tod: cell.tod,
        weather: cell.weather,
        wetness,
        meanL: +stats.meanL.toFixed(4),
        meanRGB: stats.meanRGB.map((v) => +v.toFixed(4)),
        saturation: +stats.saturation.toFixed(6),
        file: `${cell.key}.png`,
        evidence: pix.classification,
      };
      console.log(`${batch ? TRACK : ""}  [${completed}/${total}] ${run.view.id} ${cell.key.padEnd(14)} L=${stats.meanL.toFixed(1).padStart(6)} ` +
        `road=${wetness} sat=${stats.saturation.toFixed(3)} ${pix.classification}`);
      prevTod = cell.tod;
    }

    const reports = [];
    const matches = weatherMatchesByView(samples, runs.length);
    for (const [i, run] of runs.entries()) {
      for (const pair of matches[i])
        console.log("Review weather", run.view.id, pair.first, pair.second, "RGB difference", pair.distance);
      reports.push(await writeReport(run, backend, actualBackend, profile, TRACK, matches[i]));
    }
    return reports;
  } finally {
    if (shared) await page?.context().close();
    else await shutdown();
  }
}

async function writeReport({ view: placed, dir: destination, stats: cellStats, camera }, backend, actualBackend, profile, TRACK, similarWeather) {
  const ratios = lightingRatios(cellStats);
  const cellBufs = Object.fromEntries(cells.map(c => [c.key, fs.readFileSync(path.join(destination, c.key + ".png"))]));
  const sheetBuf = await composeSheet(cellBufs, { track: TRACK + " " + placed.id });
  const sheetName = `${TRACK}-wx-grid.png`;
  fs.writeFileSync(path.join(destination, sheetName), sheetBuf);
  const report = {
    tool: "wx-grid",
    track: TRACK,
    camera,
    renderScale: profile.scale.scale,
    tier: profile.tier.tier,
    turn: placed.turn,
    angle: placed.angle,
    frac: placed.frac,
    seed: SEED,
    eye: EYE_H,
    fov: FOV,
    viewport: { width: VW, height: VH },
    backendRequested: backend,
    backend: actualBackend,
    sheet: sheetName,
    cells: cellStats,
    similarWeather,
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
async function capture(plan, shared) {
  const { TRACK, views, multi, total, outDir, relOut } = plan;
  fs.mkdirSync(outDir, { recursive: true });

  // Capture in isolation so a failed retry cannot mix new frames into a prior grid.
  const staging = fs.mkdtempSync(path.join(outDir, ".capture-"));
  console.log("capture in progress " + path.relative(ROOT, staging));
  const tryList = plan.baselines ? [plan.baselines[0].report.backend]
    : BACKEND_REQ === "auto" ? BACKENDS_AUTO : [BACKEND_REQ];
  let lastErr = null, captured;
  for (const be of tryList) {
    try {
      captured = await shootAll(be, staging, plan, shared);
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
  if (lastErr) throw lastErr;
  const files = await packageViews(captured, staging, plan);
  if (multi) for (const { id } of views) {
    const dir = path.join(outDir, id);
    assertOutputDir(dir, ROOT);
    fs.mkdirSync(dir, { recursive: true });
  }
  for (const file of files) fs.renameSync(path.join(staging, file), path.join(outDir, file));
  if (multi) for (const { id } of views) fs.rmdirSync(path.join(staging, id));
  fs.rmdirSync(staging);
  console.log("gallery " + path.join(relOut, "index.html"));
  console.log(`= run passed (${total} cells, backend ${captured[0].backend})`);
}

// One admission and one browser per batch. Each page has its own context,
// camera and staging directory. A failed track does not discard its siblings.
try {
  const shared = batch ? await openBrowser(BACKEND_REQ) : null;
  const queue = [...plans];
  async function worker() {
    while (queue.length && (!shared || shared.browser.isConnected())) {
      const plan = queue.shift();
      try {
        await capture(plan, shared);
      } catch (err) {
        console.error("wx-grid: " + plan.TRACK + ": " + (err.stack || err));
        process.exitCode = 1;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, worker));
  if (queue.length) throw Error("Browser closed with pending tracks: " + queue.map(p => p.TRACK).join(", "));
} finally {
  if (batch) await shutdown();
}

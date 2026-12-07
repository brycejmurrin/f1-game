#!/usr/bin/env node
// track-session.mjs — ONE booted game, many track shots: the server half of apex_track.
// @doc Persistent track session (`--serve`): boot once, then JSON-line shot/eval/track/sheet/diff ops in seconds each.
// @skill survey-track
//
// Every shot.mjs call boots Chromium, defines __apex (10–13 s) and builds the
// track (~16 s) before its one frame, so a 45-shot survey spent ~35 min mostly
// re-booting the same circuit (2026-10-03). This keeps the page and the built
// track alive and answers one JSON line per op on stdin:
//
//   {"id":1,"shot":"t3-eye","frac":0.12,"cam":"eye"}        → {id, ok, png, spread, kb, frame}
//   {"id":2,"eval":"a.trackInfo({what:'corners'})"}           → {id, ok, value}
//   {"id":3,"track":"monaco"}                                 → {id, ok, track, buildMs}
//   {"id":4,"sheet":"overview"}                               → {id, ok, png, n}   (every shot so far)
//   {"id":5,"diff":["t3-eye","t3-eye-night"]}                 → {id, ok, delta, png}
//   {"id":6,"status":true}                                    → {id, ok, track, shots, uptimeMs}
//
// Cameras are shot.mjs's: park | eye | orbit | cinematic | trackside, with
// az/el/dist/side/tod/hud, plus h: metres above the road (eye: eye height;
// orbit: the aim point, so a prop 200 m up can be framed). On eye, el is the
// pitch (view() free-look); without it eye looks ahead as before. The first
// line it prints is {"ready":true,…}; stdin EOF closes the browser. Usage:
//   node tools/shot/track-session.mjs --serve --track spa --out artifacts/track-session
import { performance } from "node:perf_hooks";
import { cameraControls } from "../lib/survey-scenarios.mjs";
import { loadSurveyDesigns } from "../lib/custom-survey-locations.mjs";
import { randomUUID } from "node:crypto";
import { mkdirSync, existsSync, writeFileSync, realpathSync } from "node:fs";
import { join, resolve, basename, dirname, relative, isAbsolute, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { pixelEvidence } from "./capture-contract.mjs";
import { launchChromium, shutdown, startStaticServer, chromiumLaunchInfo } from "../lib/harness.mjs";
import { awaitCaptureReady, mutateCaptureScene, installProbeInit, screenshotPresentedCanvas } from "./probe-page.mjs";

import { parseCaptureOptions, captureContextOptions, captureLaunchOptions, captureScreenshotOptions,
  captureExtension, applyCaptureProfile } from "./capture-options.mjs";
import { captureBrowserDiagnostics, assertCaptureGpuCapability, startCaptureTrace } from "./capture-diagnostics.mjs";
import { parseFlags } from "../lib/cli-args.mjs";
import { loadAllModels, loadPlayerModels, readCaptureFallbacks, summarizeCaptureFallbacks, formatCaptureFallbacks, skipBatchesWarning } from "./capture-fallbacks.mjs";
import { escapeHtml } from "../lib/screenshot-gallery.cjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");
const options = parseCaptureOptions(process.argv.slice(2));
const argv = options.positionals;
parseFlags(argv, ["--serve", "--track", "--out", "--backend", "--output-root", "--designs"]);
const flag = (n, d) => { const i = argv.indexOf(n); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d; };
const BOOT_MS = 45000, TRACK_MS = 60000, PRESENT_MS = 90000;
const CAMS = new Set(["park", "eye", "orbit", "cinematic", "trackside"]);
const TODS = new Set(["day", "dusk", "dawn", "night"]);
const WEATHERS = new Set(["dry", "wet", "rain", "overcast", "fog", "storm"]);
const NAME_RE = /^[A-Za-z0-9._-]{1,80}$/;

if (!argv.includes("--serve")) {
  console.error("usage: track-session.mjs --serve --track <id> [--out <dir under artifacts/ or scratch/>] [--profile preview|comparison] [--scope scene|page] [--gpu swiftshader|llvmpipe|hardware|lavapipe] [--browser auto|chromium|shell] [--trace] [--cache-assets]");
  process.exit(2);
}
let outDir = resolve(ROOT, flag("--out", "artifacts/track-session"));
const outputRoot = resolve(ROOT, flag("--output-root", outDir));
const designs = flag("--designs", "") ? loadSurveyDesigns(resolve(ROOT, flag("--designs", ""))) : null;
mkdirSync(outDir, { recursive: true });
const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");

const started = Date.now();
const shots = [];                  // {name, png, frac, cam, tod}
let page = null, track = null, trace = null, diagnostics = null;
let documentVersion = 0;
let pageCrashed = false;
const backend = String(flag("--backend", "three"));
const documentChanged = (version) => pageCrashed || page.isClosed() || version !== documentVersion;

function lostDocument(error) {
  const message = error ? `Game document lost: ${error.message}` : "Game document lost";
  return Object.assign(new Error(message, { cause: error }), { code: "game_document_lost" });
}

// The scene stays resident while idle; each rendering op restores the caller's state.
async function withRendering(fn) {
  const version = documentVersion;
  let previous;
  let result;
  let failure;
  let lost = false;
  try {
    previous = await page.evaluate((startRendering) => {
      const a = window.__apex;
      if (typeof a?.headless !== "function") return null;
      const before = a.headless();
      if (startRendering) a.headless(false);
      return { before };
    }, backend !== "webgl2");
    if (previous) result = await fn();
    else lost = true;
  } catch (error) {
    failure = error;
  }
  if (!documentChanged(version) && previous) {
    try {
      lost = !await page.evaluate(({ before }) => {
        const a = window.__apex;
        if (typeof a?.headless !== "function") return false;
        a.headless(before);
        return true;
      }, previous);
    } catch (error) {
      failure ??= error;
    }
  }
  if (lost || documentChanged(version)) throw lostDocument(failure);
  if (failure) throw failure;
  return result;
}
async function closeSession() {
  try { if (trace) send({ trace: await trace.stop() }); }
  catch (error) { send({ traceError: String(error.message || error) }); process.exitCode = 1; }
  finally { await shutdown(); }
}

async function buildTrack(id) {
  const t0 = Date.now();
  if (backend === "webgl2") {
    // Match single-frame capture on software GL. Preloading the whole pack
    // and presenting frames during race entry compete with track construction.
    await loadPlayerModels(page, id, { log: console.error });
    await page.evaluate(async (t) => {
      const apex = window.__apex;
      apex.headless(true);
      await apex.race(t);
      apex.freeze(true);
    }, id);
  } else {
    await page.evaluate((t) => window.__apex.race(t), id);
  }
  await page.waitForFunction((t) => window.__apex.info().track === t, id, { timeout: TRACK_MS, polling: 100 });
  track = id;
  return Date.now() - t0;
}

async function captureShot(op) {
  const shotStarted = performance.now();
  const cam = String(op.cam || "orbit");
  const controls = cameraControls({ ...op, cam });
  if (!CAMS.has(cam)) throw new Error(`cam must be one of ${[...CAMS].join("|")}`);
  const tod = String(op.tod || "day");
  if (!TODS.has(tod)) throw new Error(`tod must be one of ${[...TODS].join("|")}`);
  const weather = op.weather == null || op.weather === "" ? null : String(op.weather);
  if (weather && !WEATHERS.has(weather)) throw new Error(`weather must be one of ${[...WEATHERS].join("|")}`);
  const frac = Number(op.frac ?? 0.1);
  if (!(frac >= 0 && frac <= 1)) throw new Error("frac must be 0..1");
  const name = op.shot === true || op.shot == null ? `shot-${shots.length + 1}` : String(op.shot);
  if (!NAME_RE.test(name)) throw new Error("shot name: letters, digits, . _ - only");
  const num = (v, d) => (v == null || v === "" ? d : Number(v));
  const args = { frac, cam, tod, weather, az: num(op.az, 45), el: num(op.el, 18), dist: num(op.dist, 45),
    side: Number(op.side) === -1 ? -1 : 1, hud: !!op.hud,
    // eye: an explicit el is the pitch (degrees, + up); none keeps eyeAt's look-ahead.
    pitch: op.el == null || op.el === "" ? null : Number(op.el),
    // metres above the road at frac: eye = eye height (eyeAt h, default 2.5),
    // orbit = aim point (orbit h, default 1.5) — frames a prop high in the air.
    h: op.h == null || op.h === "" ? null : Number(op.h),
    // clear (shot.mjs parity, __apex orbit/cinematic/view): step round a building, hill
    // or tree between eye and car instead of landing inside a pit building at frac 0.
    // op.through keeps the asked-for placement.
    clear: !op.through, ...controls };
  for (const k of ["az", "el", "dist", "h"]) {
    if (args[k] != null && !Number.isFinite(args[k])) throw new Error(`${k} must be a finite number`);
  }
  const frame = await mutateCaptureScene(page, (o) => {
    const a = window.__apex;
    a.headless(false);
    a.go(); a.park(o.frac); a.freeze(true);
    if (a.setTimeOfDay && a.setTimeOfDay() !== o.tod) a.setTimeOfDay(o.tod);
    if (o.weather && a.weather && a.weather() !== o.weather) a.weather(o.weather);
    if (a.hud) a.hud(o.hud);
    if (o.cam === "eye") {
      const r = a.eyeAt(o.frac, o.lat || 0, o.h == null ? 2.5 : o.h, o.lookFrac);
      // Re-aim by pitch along the same heading: view() free-look, yaw 0 = -Z.
      if (o.pitch != null && o.lookFrac == null && r) {
        const yaw = Math.atan2(r.target[0] - r.eye[0], -(r.target[2] - r.eye[2])) * 180 / Math.PI;
        a.view({ eye: r.eye, yaw, pitch: o.pitch });
      }
    } else if (o.cam === "orbit") a.orbit(o.frac, o.az, o.el, o.dist, o.h == null ? 1.5 : o.h, { clear: o.clear });
    else if (o.cam === "cinematic") a.cinematic(o.frac, { dist: o.dist, el: o.el, clear: o.clear });
    else if (o.cam === "trackside") a.view({ s: o.frac, side: o.side, dist: o.dist, height: o.h == null ? Math.max(3, o.el * 0.35) : o.h, look: "in", clear: o.clear });
    else a.snapCam();
    if (o.fov != null || o.target != null) {
      const pose = a.viewState();
      if (!pose?.eye || !pose?.tgt) throw new Error("Camera pose unavailable for framing controls");
      a.view({ eye: pose.eye, target: o.target || pose.tgt, fov: o.fov || pose.fov });
    }
    if (a.step) a.step(1 / 60, 4);
    const vs = a.viewState ? a.viewState() : null, cs = a.camState ? a.camState() : null;
    return { track: a.info().track, dbgCamActive: !!(vs && vs.dbgCamActive) || !!(cs && cs.debug), camState: cs };
  }, args);
  const sceneDone = performance.now();
  const pauseRender = backend === "webgl2";
  const readiness = await awaitCaptureReady(page, { timeoutMs: PRESENT_MS, pauseRender });
  const readyDone = performance.now();
  const png = join(outDir, `${name}.${captureExtension(options)}`);
  const { scope, ...imageOptions } = captureScreenshotOptions(options);
  const cap = scope === "page" || args.hud
    ? await screenshotPresentedCanvas(page, { ...imageOptions, skipAwait: true, forceCdp: true, pauseRender: true, clip: { x: 0, y: 0, ...page.viewportSize() }, timeout: 60000 })
    : await screenshotPresentedCanvas(page, { ...imageOptions, skipAwait: true, pauseRender, timeout: 60000 });
  const imageDone = performance.now();
  const pixels = await pixelEvidence(cap.buf);
  if (!pixels.meaningful) throw new Error(`frame scene evidence is ${pixels.classification}`);
  const st = await sharp(cap.buf).stats();
  const spread = Math.max(...st.channels.slice(0, 3).map((c) => c.stdev));
  if ((st.channels.length >= 4 && st.channels[3].max === 0) || spread < 2) {
    throw new Error(`frame is blank (pixel spread ${spread.toFixed(2)})`);
  }
  return { name, png, frac, cam, tod, weather, frame, readiness, pixels, cap, spread, shotStarted,
    scope: scope === "page" || args.hud ? "page" : "scene",
    timings: { sceneMs: sceneDone-shotStarted, readyMs: readyDone-sceneDone, captureMs: imageDone-readyDone, evidenceMs: performance.now()-imageDone } };
}

async function shot(op) {
  const { name, png, frac, cam, tod, weather, frame, readiness, pixels, cap, spread, scope, timings, shotStarted } =
    await withRendering(() => captureShot(op));
  const writeStarted = performance.now();
  writeFileSync(png, cap.buf);
  const writeDone = performance.now();
  const prev = shots.findIndex((s) => s.name === name);
  const rec = { name, png, frac, cam, tod, weather, track: frame.track || track };
  if (prev >= 0) shots[prev] = rec; else shots.push(rec);
  return { track: rec.track, timings: { ...timings, writeMs: writeDone-writeStarted, totalMs: writeDone-shotStarted },
    png, spread: +spread.toFixed(1), kb: +(cap.buf.length / 1024).toFixed(1), frame, readiness, pixels, scope, profile: options.profile };
}

const pngOf = (ref) => {
  const s = shots.find((x) => x.name === ref);
  if (s) return s.png;
  const p = resolve(outDir, String(ref));
  const rel = relative(outDir, p);   // not startsWith(outDir): a sibling "<outDir>-x/…" shares the prefix
  if (!rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel) || !existsSync(p)) throw new Error(`unknown shot ${ref}`);
  return p;
};

async function sheet(name, cols) {
  if (!shots.length) throw new Error("no shots yet");
  const cell = 360, first = await sharp(shots[0].png).metadata();
  const ch = Math.round(cell * first.height / first.width), PAD = 10, LAB = 18;
  const n = cols || Math.min(shots.length, Math.max(1, Math.round(Math.sqrt(shots.length * 1.6))));
  const rows = Math.ceil(shots.length / n);
  const W = n * (cell + PAD) + PAD, H = rows * (ch + LAB + PAD) + PAD;
  const esc = escapeHtml;
  const comp = [], svg = [];
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i], x = PAD + (i % n) * (cell + PAD), y = PAD + ((i / n) | 0) * (ch + LAB + PAD);
    comp.push({ input: await sharp(s.png).resize(cell, ch, { fit: "fill" }).toBuffer(), left: x, top: y });
    svg.push(`<text x="${x}" y="${y + ch + 13}" fill="#e6e9ef" font-family="monospace" font-size="11">${esc(`${s.name} · ${s.track} ${s.frac} ${s.cam} ${s.tod}`)}</text>`);
  }
  comp.push({ input: Buffer.from(`<svg width="${W}" height="${H}">${svg.join("")}</svg>`), left: 0, top: 0 });
  const file = join(outDir, `${name}.png`);
  await sharp({ create: { width: W, height: H, channels: 3, background: "#14161c" } }).composite(comp).png().toFile(file);
  return { png: file, n: shots.length };
}

async function diff(a, b) {
  const [pa, pb] = [pngOf(a), pngOf(b)];
  const { width, height } = await sharp(pa).metadata();
  const raw = (p) => sharp(p).resize(width, height, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const [ra, rb] = await Promise.all([raw(pa), raw(pb)]);
  const over = Buffer.alloc(ra.length);
  let changed = 0;
  for (let i = 0; i < ra.length; i += 3) {
    const d = Math.abs(ra[i] - rb[i]) + Math.abs(ra[i + 1] - rb[i + 1]) + Math.abs(ra[i + 2] - rb[i + 2]);
    if (d > 30) { changed++; over[i] = 255; over[i + 1] = 40; over[i + 2] = 40; }
    else { const g = (rb[i] + rb[i + 1] + rb[i + 2]) / 9; over[i] = over[i + 1] = over[i + 2] = g; }
  }
  const file = join(outDir, `diff-${basename(pa, ".png")}-vs-${basename(pb, ".png")}.png`);
  await sharp(over, { raw: { width, height, channels: 3 } }).png().toFile(file);
  return { delta: +(changed / (width * height)).toFixed(4), png: file };
}

async function handle(op) {
  if (op.status) return { track, shots: shots.length, uptimeMs: Date.now() - started, profile: options.profile, diagnostics };
  if (op.track) {
    if (!/^(?:[a-z0-9_]{2,40}|custom-[a-f0-9]{8})$/.test(String(op.track))) throw new Error("bad track id");
    const nextOut = op.out == null ? outDir : resolve(ROOT, String(op.out));
    const rel = relative(outputRoot, nextOut);
    if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new Error('output must stay under session output root');
    let ancestor = nextOut;
    while (!existsSync(ancestor) && dirname(ancestor) !== ancestor) ancestor = dirname(ancestor);
    const physical = relative(realpathSync(outputRoot), realpathSync(ancestor));
    if (physical === '..' || physical.startsWith('..' + sep) || isAbsolute(physical)) throw new Error('output symlink escapes session output root');
    const { buildMs, renderer } = await withRendering(async () => {
      const buildMs = await buildTrack(String(op.track));
      return { buildMs, renderer: await sessionRenderer() };
    });
    mkdirSync(nextOut, { recursive: true });
    outDir = nextOut;
    shots.length = 0;
    return { track, out: outDir, buildMs, renderer };
  }
  if (op.eval != null) {
    const r = await page.evaluate(async (expr) => {
      try {
        const v = await new Function("a", "return (async()=>(" + expr + "))()")(window.__apex);
        return { value: v === undefined ? null : JSON.parse(JSON.stringify(v)) };
      } catch (e) { return { err: String((e && e.message) || e) }; }
    }, String(op.eval));
    if (r.err) throw new Error(r.err);
    return { value: r.value };
  }
  if (op.sheet) return sheet(op.sheet === true ? "sheet" : String(op.sheet), Number(op.cols) || 0);
  if (op.diff) return diff(op.diff[0], op.diff[1]);
  if (op.shot != null || op.frac != null || op.cam != null) return shot(op);
  throw new Error("unknown op: send shot | eval | track | sheet | diff | status");
}

// What this session's frames lack against a player's page (capture-fallbacks.mjs), on the ready line, and on stderr
// when the prop batches are skipped: those frames show stands as bare slabs (#8420).
async function sessionCaptureState(trackId) {
  let state;
  try { state = await page.evaluate(readCaptureFallbacks, trackId); } catch (e) { state = { tlx: false, err: String((e && e.message) || e) }; }
  const sum = summarizeCaptureFallbacks(state);
  console.error(formatCaptureFallbacks(sum));
  const warn = skipBatchesWarning(sum);
  if (warn) console.error(warn);
  return sum;
}

async function sessionRenderer() {
  const renderer = await page.evaluate(() => {
    const env = window.__apex.diag({ download: false }).env;
    return { backend: env?.backend ?? null, api: env?.backendState?.api ?? null };
  });
  if (backend === "webgl2" && (renderer.backend !== "webgl2" || renderer.api !== "webgl2")) {
    throw new Error(`Requested WebGL2, observed ${JSON.stringify(renderer)}`);
  }
  return renderer;
}

(async () => {
  const id = String(flag("--track", "monza"));
  const srv = await startStaticServer(ROOT, options.cacheAssets ? { immutableAssets: { namespace: randomUUID() } } : {});
  let readyDocument;
  try {
    const browser = await launchChromium(captureLaunchOptions(options, { backend }));
    diagnostics = await captureBrowserDiagnostics(browser, {
      requested: { gpu: options.gpu, flavor: options.browser }, executable: chromiumLaunchInfo(browser),
    });
    assertCaptureGpuCapability(diagnostics, options);
    if (options.trace) trace = await startCaptureTrace(browser, { path: options.tracePath || join(outDir, `capture-${Date.now()}.trace.json`) });
    page = await browser.newPage(captureContextOptions(options, { width: 1280, height: 720 }));
    page.on("framenavigated", frame => { if (frame === page.mainFrame()) documentVersion++; });
    page.on("crash", () => { pageCrashed = true; });
    if (designs) await page.addInitScript(items => {
      localStorage.setItem('apex26.customTracks', JSON.stringify({ v: 1, items }));
    }, designs.designs);
    // tlxBatches (#8420): on a software adapter TLX/WebGPU skips every TrackGraph prop batch (skipBatches), so a
    // look check filed stands with no crowd, fence or tecpro as a renderer defect. A player's GPU draws them.
    await installProbeInit(page, { backend, tlxForceGL: options.gpu === "llvmpipe", tlxBatches: true });
    const url = new URL(srv.snapshotUrl || srv.url);
    if (options.seed != null) url.searchParams.set("seed", options.seed);
    await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: BOOT_MS });
    await page.waitForFunction(() => window.__apex != null, null, { timeout: BOOT_MS, polling: 100 });
    readyDocument = documentVersion;
    await page.evaluate(() => window.__apex.agentHelp());
    await applyCaptureProfile(page, options);
    // Keep the established whole-pack behavior for the default renderer.
    if (backend !== "webgl2") await loadAllModels(page);
    const buildMs = await buildTrack(id);
    await page.evaluate(() => window.__apex.headless(true));
    const captureState = await sessionCaptureState(id);
    const renderer = await sessionRenderer();
    if (documentChanged(readyDocument)) throw lostDocument();
    send({ ready: true, track, out: outDir, bootMs: Date.now() - started, buildMs, profile: options.profile, diagnostics, captureState, renderer });
  } catch (error) {
    if (readyDocument !== undefined && error.code !== "game_document_lost") {
      const apiPresent = !documentChanged(readyDocument) &&
        await page.evaluate(() => typeof window.__apex?.headless === "function").catch(() => !documentChanged(readyDocument));
      if (!apiPresent) error = lostDocument(error);
    }
    send({ ready: false, error: String(error.message || error), code: error.code });
    await closeSession();
    process.exit(1);
  }
  // Ops run strictly in order: one page, one camera.
  let chain = Promise.resolve();
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let op;
    try { op = JSON.parse(line); } catch { send({ ok: false, error: "line is not JSON" }); return; }
    chain = chain.then(async () => {
      try { send({ id: op.id, ok: true, ...(await handle(op)) }); }
      catch (e) { send({ id: op.id, ok: false, error: String(e.message || e), code: e.code }); }
    });
  });
  rl.on("close", async () => { await chain; await closeSession(); process.exit(process.exitCode || 0); });
})();

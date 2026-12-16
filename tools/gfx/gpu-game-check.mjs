#!/usr/bin/env node
// @doc Portable sibling of gfx-probe (no Lavapipe, no Linux paths): boots the game on the runner's real GPU and dumps errors.
/* gpu-game-check.mjs — run the ACTUAL GAME on whatever GPU this machine has,
 * and report the renderer's own verdict.
 *
 * The portable sibling of tools/gfx/gfx-probe.mjs. gfx-probe is tuned for this
 * container (Lavapipe ICD, soft-present blit, Linux paths); this one assumes
 * nothing but Playwright and a static server, so it runs on a GitHub macOS or
 * Windows image where a real adapter may exist. It answers the question the
 * software container cannot: with a hardware GPU, does the three.js/WebGPU path
 * boot, present, and reach zero uncaptured Dawn errors?
 *
 * It reads the SAME hooks the ?gfxdebug=1 overlay prints, so a CI answer and a
 * player's copy-pasted answer are directly comparable.
 *
 * Run: node tools/gfx/gpu-game-check.mjs [track] [--json out.json] [--shot out.png]
 *      [--backend three|webgl2|webgpu] [--path webgpu|webgl2] [--boot-timeout MS]
 *      [--ls apex26.key=value ...] [--gl-err-drain] [--mem-switch] [--mem-cycles N] [--help]
 *
 * Memory (#1648, I-3): every leg's gfx object carries mem.usedJSHeapSize
 * (Chrome performance.memory), mem.geometries / textures / uniformBuffers /
 * rObj from __tlx.memState(), and tier / crashStrikes. --mem-switch adds an
 * A-B-A race() leg (this track, the other of montreal|monza, this track again)
 * and reports heap and those counts after each build. It is off by default:
 * two extra track builds per census leg.
 *
 * GLX getError: drained ONCE PER BEAT (~1 Hz) through GLX.drainGpuErrors(),
 * not on every present — GL error flags are sticky until read, so the
 * gpuErrors > 0 gate loses nothing, and the per-present drain a player never
 * pays (4.92 ms/frame at spa dusk, hunt 4 I2) is out of the measurement.
 * --gl-err-drain restores the old apex26.glErrDrain=1 per-present drain.
 *
 * It checkpoints the --json file after every phase, so a step timeout leaves a
 * diagnosis on disk rather than nothing at all.
 */
import { chromium } from "playwright";
import http from "node:http";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join, extname, resolve, dirname, relative, isAbsolute, sep } from "node:path";
import { fileURLToPath } from "node:url";
// The spike-train verdict, shared with tools/gfx/frame-hitch.mjs rather than
// reimplemented: it is unit-tested both ways in
// tests/unit/frame-hitch-analyse.test.mjs, and a second copy of a periodicity
// test is a second copy of its bugs.
import { gpuMemInitSource, gpuMemSnapshot, createAttribution } from "./gpu-mem-webgpu.mjs";
import { analyse, analysePasses, analysePassKinds, analyseCpu, analyseSpikeCpu, analyseSpikeWork, analyseSpikePassKinds, analysePassOps, analyseUploads, analyseMirrorChurn, analyseMirrorAllocs, analyseDepthTargets, analyseWindow, analyseGapWork, analyseRaceEntrySpans, analyseRaceEntryLoaf, analyseDepthDiscard, installGpuFrameSampler } from "./frame-hitch.mjs";
import { gpuObjectCounter, memCyclesVerdict } from "./mem-cycles-lib.mjs";
import { WEBGPU_LAVAPE_CHROMIUM_ARGS, WEBGPU_LAVAPE_ENV } from "../lib/harness.mjs";
import { ENTRIES, parseEntry, parseCam, parseWeather, raceArgs, WEATHERS, switchBeat, menuPrepReady, raceGate, prepTimelineStart, prepTimelineRead } from "../lib/census-entry.mjs";
import { fullChromiumPath, launchBrowser } from "../lib/chromium-path.mjs";
import { argReader } from "../lib/cli-args.mjs";

function parseCensusLabs(cli, ls, tlxWebGpu) {
  const relay = "apex26.measureLabs=";
  const allowed = new Set([
    "traaRejectEarly", "ssrReceiverEarly", "csmIndexSlot", "instCellGroups", "uboRangeMerge",
    "velocityStoreDiscard", "bloomUpPairs", "hdrPeakEarly", "skyCacheExactWarm", "qualiPacedBuild",
  ]);
  const values = [...cli, ...ls.filter((kv) => kv.startsWith(relay)).map((kv) => kv.slice(relay.length))];
  const requested = [...new Set(values.flatMap((value) => String(value ?? "").split(",").map((name) => name.trim())))];
  for (const name of requested) {
    if (!allowed.has(name)) return { error: `unknown lab "${name}". Supported: ${[...allowed].join(",")}` };
  }
  if (cli.length && !tlxWebGpu) return { error: "--lab requires --backend three --path webgpu" };
  return { requested, selected: tlxWebGpu ? requested : [], storage: ls.filter((kv) => !kv.startsWith(relay)) };
}

// Evaluated on the page. Native screenshots need an explicit completed
// render fence. rAF alone also advances during a paused or warming renderer.
async function captureFreshFrame(verifyNative) {
  const g = typeof GLX !== "undefined" ? GLX : null;
  const t0 = performance.now();
  const waitMs = () => Math.round(performance.now() - t0);
  const st = () => { try { const s = g && g.softPresentState ? g.softPresentState() : null;
    return s ? (s.gen != null ? s.gen : (s.shownGen != null ? s.shownGen : s.seq)) : null; } catch (_) { return null; } };
  let soft = false;
  try { soft = !!g?.softPresent?.(); } catch (_) { /* the native fence must still answer */ }
  if (soft) {
    const genBefore = st();
    try {
      g.invalidateSoftPresent?.();
      await g.awaitSoftPresent(8000);
      return { mode: "soft", genBefore, gen: st(), waitMs: waitMs() };
    } catch (e) {
      return { mode: "soft", genBefore, gen: st(), waitMs: waitMs(), error: String(e?.message || e).slice(0, 100) };
    }
  }
  const missing = (reason) => ({ mode: "native", fresh: false, reason, waitMs: waitMs() });
  if (!verifyNative) {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return missing("native freshness not requested for this screenshot");
  }
  if (typeof g?.awaitSoftPresent !== "function") return missing("native frame fence unavailable");
  try {
    const tlx = g.__tlx;
    const genBefore = tlx ? tlx.backendState?.().presents : window.__gcNativeFrame || 0;
    if (!Number.isSafeInteger(genBefore)) return missing("native render marker unavailable");
    const frame = await g.awaitSoftPresent(8000, "frame");
    if (frame !== "frame") return missing(frame === "stale" ? "no completed native render" : "native frame fence unavailable");
    if (g.warming?.() || window.__apex?.info?.()?.warming) return missing("renderer warming");
    const gen = tlx ? tlx.backendState?.().presents : (window.__gcNativeFrame = genBefore + 1);
    if (!Number.isSafeInteger(gen) || gen <= genBefore) return missing("native render marker did not advance");
    const canvas = document.getElementById("game"), style = canvas && getComputedStyle(canvas);
    const rect = canvas?.getBoundingClientRect();
    const left = Math.max(0, rect?.left ?? innerWidth), right = Math.min(innerWidth, rect?.right ?? 0);
    const top = Math.max(0, rect?.top ?? innerHeight), bottom = Math.min(innerHeight, rect?.bottom ?? 0);
    if (document.visibilityState === "hidden" || !canvas?.width || !canvas.height || style?.display === "none" ||
        style?.visibility !== "visible" || style.opacity === "0" || right <= left || bottom <= top) {
      return missing("native game canvas is not visible");
    }
    return { mode: "native", fresh: true, genBefore, gen, epoch: performance.timeOrigin,
      marker: tlx ? "TLX completed present" : "GLX completed frame fence",
      scene: [left / innerWidth, top / innerHeight, right / innerWidth, bottom / innerHeight], waitMs: waitMs() };
  } catch (e) {
    return missing(String(e?.message || e).slice(0, 100));
  }
}

function abFrameFreshness(frames) {
  if (frames.length !== 3 || frames.some((p) => !p || p.error)) return "capture frame receipt unavailable";
  if (frames.every((p) => p.mode === "soft")) {
    if (frames.every((p) => p.gen != null && p.genBefore != null && p.gen > p.genBefore) &&
        new Set(frames.map((p) => p.gen)).size === frames.length) return null;
    return "soft blit generations did not advance";
  }
  if (frames.every((p) => p.mode === "native")) {
    const first = frames[0];
    const bad = frames.find((p) => p.fresh !== true || !Number.isSafeInteger(p.gen) ||
      !Number.isSafeInteger(p.genBefore) || p.gen <= p.genBefore || !p.marker ||
      !Number.isFinite(p.epoch) || p.epoch !== first.epoch || p.marker !== first.marker);
    if (bad) return bad.reason || "native completed-render marker unavailable or changed";
    if (frames.every((p, i) => i === 0 || p.gen > frames[i - 1].gen)) return null;
    return "native render markers did not increase in capture order";
  }
  return "A/B presentation modes differ";
}

function abScreenshotOptions(path, present) {
  // The HUD, menus and loading screens are siblings of #game. Hide them from
  // native comparisons so even a centered HUD badge cannot certify a blank canvas.
  return present?.mode === "native"
    ? { path, style: "body > :not(#game) { display: none !important; }" }
    : { path };
}

// The saved race-entry snapshot, from __apex.raceEntryProfile() read between
// page clocks a and b. Marks are ms from the window's begin, so the origin is
// the snapshot's OWN winT0 (page clock). Rebuilding it as the read's midpoint
// minus windowMs ran late once the window had ended: windowMs is then
// winT1 - winT0, not now() - winT0 (#11017). clockErrMs is the read's half-width.
function raceEntryOrigin(s, a, b) {
  return { supported: s.supported, armed: s.armed, windowMs: s.windowMs,
    winT0: s.windowMs > 0 && Number.isFinite(s.winT0) ? +s.winT0.toFixed(2) : null, clockErrMs: +((b - a) / 2).toFixed(3),
    blockMs: s.blockMs, maxBlockMs: s.maxBlockMs, longTasks: Array.isArray(s.longTasks) ? s.longTasks.length : null,
    legs: s.legs || [], marks: s.marks || [] };
}

function hasNativeScenePixels(image, scene) {
  if (!Array.isArray(scene) || scene.length !== 4 || !scene.every(Number.isFinite)) return false;
  const { data, info: { width, height, channels } } = image;
  const [l, t, r, b] = scene;
  if (l < 0 || t < 0 || r > 1 || b > 1 || l >= r || t >= b) return false;
  // Examine the central canvas area and avoid the HUD edges. Reject a flat
  // compositor clear colour without imposing a brightness threshold on night.
  const x0 = Math.floor(width * (l + (r - l) / 4)), x1 = Math.ceil(width * (r - (r - l) / 4));
  const y0 = Math.floor(height * (t + (b - t) * 0.38)), y1 = Math.ceil(height * (b - (b - t) * 0.38));
  const first = (y0 * width + x0) * channels;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * width + x) * channels;
    if (data[i] !== data[first] || data[i + 1] !== data[first + 1] || data[i + 2] !== data[first + 2]) return true;
  }
  return false;
}

function compareAbImages(frames, images) {
  const { width, height } = images[0]?.info || {};
  if (!width || !height || images.length !== 3 || images.some(({ data, info }) =>
    info.width !== width || info.height !== height || info.channels !== 3 || data.length !== width * height * 3)) {
    throw new Error("screenshots differ in dimensions or have invalid RGB pixels");
  }
  if (frames[0].mode === "native" && images.some((image, i) => !hasNativeScenePixels(image, frames[i].scene))) {
    throw new Error("native screenshot lacks visible scene pixels in the canvas");
  }
  const diffOf = (a, b) => {
    let diff = 0, maxd = 0, sum = 0;
    for (let i = 0; i < a.data.length; i += 3) {
      const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]),
                         Math.abs(a.data[i + 2] - b.data[i + 2]));
      if (d > 2) diff++;
      maxd = Math.max(maxd, d);
      sum += d;
    }
    const n = width * height;
    return { differing: diff, ofTotal: n, pctDiffering: +(100 * diff / n).toFixed(3),
      maxChannelDelta: maxd, meanAbsDelta: +(sum / n).toFixed(3) };
  };
  const noiseFloor = diffOf(images[0], images[1]);
  const pixels = { ...diffOf(images[0], images[2]), width, height };
  return { freshFrames: true, noiseFloor, pixels,
    aboveFloor: pixels.pctDiffering > Math.max(0.01, noiseFloor.pctDiffering * 2) };
}

// fileURLToPath, NOT `new URL(..).pathname`. On Windows that pathname is
// `/D:/a/f1-game/f1-game/` and resolve() prefixes the cwd's drive, giving a
// path that cannot exist — the server then 404s every file, the game never
// boots, and the boot wait below burns its whole timeout saying nothing.
// That is exactly what happened on windows-latest; docs/PERF-FINDINGS.md 2f.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg",
  ".webp": "image/webp", ".svg": "image/svg+xml", ".wasm": "application/wasm",
  ".ico": "image/x-icon", ".txt": "text/plain", ".map": "application/json",
};
const PINNED = fullChromiumPath();   // tools/lib/chromium-path.mjs: APEX_CHROMIUM, then the installed full Chromium

const argv = process.argv.slice(2);
// --help answers before anything launches: no server, no browser, exit 0.
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(`gpu-game-check — boot the game on this machine's GPU and report the renderer's verdict.

  node tools/gfx/gpu-game-check.mjs [track] [options]

  --backend three|webgl2|webgpu   three = TLX (default), webgl2 = GLX, webgpu = WGX
  --path webgpu|webgl2            three.js path for --backend three (default webgpu)
  --tod day|night|dawn|dusk       time of day the track is BUILT with (bakes lamps)
  --clock H                       hour the in-run A/B pins (default 12)
  --weather dry|wet|rain|storm|overcast|fog
                                  race weather (third argument of __apex.race; menu entry picks
                                  it in RACE SETUP); omitted = dry, as every census before
  --beats N                       driven window, one beat a second (default 15)
  --no-drive                      keep the car parked for the window
  --cam ID                        player camera (a CamModes id: helmet, chase, ...) set at boot,
                                  before race(); omitted = the game's default (helmet). chase
                                  is how TLX's mirror mip cap (A-H5) shows: helmet/cockpit
                                  glass latches the full mirror chain for the session.
                                  A>B (e.g. chase>cockpit) switches to B halfway through the
                                  driven window — where the lazy mirror warm is paid
  --entry api|menu|menu-full      how the race starts: api = __apex.race() (default); menu =
                                  title > RACE > RACE SETUP, wait for __apex.menuPrep(), START
                                  RACE (harness intro); menu-full = the same at player pace
  --menu-timeout MS               menu entry: longest wait for the menu prep (default 150000)
  --ls apex26.k=v                 extra localStorage (repeatable; after the defaults)
  --lab NAME[,NAME...]            TLX WebGPU lab names, also accepted via --ls apex26.measureLabs=NAME[,NAME...]
  --mem-cycles N                  after the window: N race>QUIT TO MENU cycles alternating this track and
                                  montreal|monza; per cycle the live GPUBuffer/GPUTexture count and MB
                                  (device-side counter, mem-cycles-lib.mjs), three's render objects and
                                  heap; out.memCycles.verdict = plateau|growing over the second half
  --lavapipe                      Dawn on Mesa Lavapipe (the gfx-probe pair): three's WebGPU path in a
                                  GPU-less container, for COUNTS (passes, store ops, mips), never ms
  --gl-err-drain                  GLX: drain getError() on EVERY present (apex26.glErrDrain=1);
                                  default drains once per beat via GLX.drainGpuErrors()
  --ls apex26.measurePostSubmit=1     TLX WebGPU post submission A/B, with separate submit and timing windows
  --ls apex26.garageEvidence=phone|desktop  opt-in menu-full TLX/WebGPU garage trace, six frames and video
  --json out.json  --shot out.png   checkpointed JSON; screenshots (+ per-A/B captures)
  --boot-timeout MS  --race-timeout MS
  --profile DIR  --port N         a PERSISTENT browser profile and a fixed server port: run twice
                                  with the same pair and the second run is a returning player's
                                  launch (shader, HTTP and storage caches warm — Chrome keys them
                                  by origin, so the port must not change). out.profile says which
`);
  process.exit(0);
}
const flag = argReader(argv, { eq: false, stop: "", missing: "next" });   // space form only, any next token is the value (as before)
// The track is the first bare word that is not some flag's value.
const VALUE_FLAGS = new Set(["--json", "--shot", "--backend", "--path", "--cam", "--tod", "--clock", "--weather", "--beats", "--ls", "--lab",
  "--boot-timeout", "--race-timeout", "--entry", "--menu-timeout", "--profile", "--port", "--mem-cycles"]);
// --weather (#7835 census): the race weather, the third argument of __apex.race (js/agent/apex.js race()).
const weather = parseWeather(flag("--weather", ""));
if (weather === null) { console.error(`gpu-game-check: --weather ${flag("--weather")} is not ${WEATHERS.join("|")}`); process.exit(2); }
const memCycles = Math.max(0, Math.min(24, parseInt(flag("--mem-cycles", "0"), 10) || 0));
const track = argv.find((a, i) => !a.startsWith("--") && !VALUE_FLAGS.has(argv[i - 1])) || "montreal";
// --cam ID (hunt 4 H5): the player camera, set right after boot so no frame of
// race entry draws through another one. The default camera is helmet
// (apex26.camMode 19), whose cockpit glass latches TLX's FULL mirror mip chain
// for the session (A-H5), so the mirror-mip cap is invisible unless a leg
// drives chase. Omitted = the game's own default, exactly as before.
// `A>B` (hunt 5 E): start on A, switch to B at the window's middle beat
// (tools/lib/census-entry.mjs) — chase>cockpit pays the opt-in lazy mirror warm.
const camSpec = parseCam(flag("--cam", null));
if (!camSpec) { console.error(`gpu-game-check: --cam ${flag("--cam")} is not ID or ID>ID`); process.exit(2); }
const cam = camSpec.start;
// --entry (hunt 5 E): how the race starts — api (race(), as every census before)
// or the player's menu path, which runs the menu's car prep and program warm.
const entry = parseEntry(flag("--entry", "api"));
if (!entry) { console.error(`gpu-game-check: --entry ${flag("--entry")} is not one of ${ENTRIES.join("|")}`); process.exit(2); }
const menuTimeout = Math.max(1000, Number(flag("--menu-timeout", 150000)) || 150000);
const backend = flag("--backend", "three");
// --ls key=value (repeatable), same contract as gfx-probe: drive a knob the
// pins do not know about — apex26.tlxForceHw above all, which is how the
// real-GPU content path is reproduced on a software adapter.
const path3 = flag("--path", "webgpu");
const values = (name) => argv.flatMap((arg, i) => arg === name ? [argv[i + 1]] : []);
const labs = parseCensusLabs(values("--lab"), values("--ls").filter(Boolean), backend === "three" && path3 === "webgpu");
if (labs.error) {
  console.error("gpu-game-check: " + labs.error);
  process.exit(2);
}
const extraLs = labs.storage;
// --beats N: the measured window, one beat a second (default 15). The window
// used to open at arm() with the car PARKED at the lights, and the pre-race
// phase (race entry + the TLX program warm) takes 10-15 s on macos-latest
// (census 200-207, beats: memState.presentMs=0 and the governor ring at n=1
// until the race), so fifteen beats held 0-5 s of a parked race. The race
// gate below waits for the race itself; --beats sizes what it then measures.
const beats = Math.max(1, Math.round(Number(flag("--beats", 15))) || 15);
// --no-drive keeps the car parked for the window (the pre-2026-09-22 census).
// The default DRIVES: a parked car streams nothing, and the hitch this tool
// exists to find is scenery reaching a moving car.
const drive = !process.argv.includes("--no-drive");
const glErrDrainEveryPresent = argv.includes("--gl-err-drain");

// The static server's path rule, kept pure (only node:path names) so
// tests/unit/gpu-game-check-static.test.mjs can lift it out of this file and
// run it: the script itself cannot be imported, it races at top level (#12399).
// A file under root, or null. `f.startsWith(root)` was the old containment test
// and it passed a SIBLING `<root>-x`, since the prefix carries no separator;
// path.relative is exact. Dot segments (.git/, .env) are refused too, and a
// malformed %-escape is a 404, not an exception thrown out of the handler.
function resolveStatic(root, rawUrl) {
  let url;
  try { url = decodeURIComponent(String(rawUrl || "/").split("?")[0]); } catch (_) { return null; }
  const f = join(root, url === "/" ? "index.html" : url.replace(/^[\\/]+/, ""));
  const rel = relative(root, f);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  if (rel.split(sep).some((seg) => seg.startsWith("."))) return null;
  return f;
}

function serve() {
  // A server rooted at the wrong directory answers 404 to everything, which is
  // INDISTINGUISHABLE from a slow boot: both are silence until a timeout. Fail
  // here, in milliseconds, naming the path — the Windows outage cost two
  // sessions and ~30 min of runner time precisely because it did not.
  if (!existsSync(join(ROOT, "index.html"))) {
    throw new Error(`gpu-game-check: no index.html under ROOT ${ROOT} — the ` +
      `server would 404 every request and the boot wait would time out saying nothing`);
  }
  return new Promise((res, rej) => {
    const s = http.createServer((req, rp) => {
      const f = resolveStatic(ROOT, req.url);
      if (!f || !existsSync(f)) { rp.writeHead(404); rp.end("nope"); return; }
      try {
        rp.writeHead(200, { "content-type": MIME[extname(f)] || "application/octet-stream" });
        rp.end(readFileSync(f));
      } catch (_) { rp.writeHead(500); rp.end("err"); }
    });
    // Without this a bind failure is an unhandled 'error' event: the process
    // dies before any JSON is written and the gate reports "produced nothing".
    s.once("error", rej);
    s.listen(Number(flag("--port", 0)) || 0, "127.0.0.1", () => res({ server: s, port: s.address().port }));
  });
}

const jsonAt = flag("--json", null);
const t0 = Date.now();
// A killed step leaves NOTHING behind: no log (a job's log is a 404 until the
// job ends) and no artifact. So write the JSON after every phase — whatever
// phase the run reached is then on disk when the step timeout fires, and a
// hang becomes evidence instead of a blank. `phase` is the load-bearing field.
function checkpoint(phase, extra) {
  out.phase = phase;
  out.elapsedMs = Date.now() - t0;
  if (extra) Object.assign(out, extra);
  if (jsonAt) { try { writeFileSync(jsonAt, JSON.stringify(out, null, 2)); } catch (_) { /* disk */ } }
  console.log(`[game-check] ${phase} +${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
const log = (m) => console.log(`[game-check] ${m}`);
const out = { platform: process.platform, arch: process.arch, track, backend, path: path3,
  glErrDrain: glErrDrainEveryPresent ? "present" : "beat", entry };
if (labs.requested.length) out.labs = { requested: labs.requested, resolved: [], state: labs.selected.length ? "pending" : "other renderer leg" };
const { server, port } = await serve();
const LAVAPIPE = argv.includes("--lavapipe");
const launchOpts = {
  ...(PINNED ? { executablePath: PINNED } : { channel: "chromium" }),
  args: LAVAPIPE ? [...WEBGPU_LAVAPE_CHROMIUM_ARGS, "--headless=new"]
    : ["--enable-unsafe-webgpu", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
  ...(LAVAPIPE ? { env: { ...process.env, ...WEBGPU_LAVAPE_ENV } } : {}),
};
// --profile: one persistent context in place of browser + newContext. `launch` says whether the
// profile already held a run (a returning player's launch) or was empty (the first ever).
const PROFILE = flag("--profile", null);
// Diagnostic-only capture; the existing workflow forwards --ls without another dispatch input.
// https://playwright.dev/docs/videos and /docs/api/class-video (context close flushes video).
const garageCapture = !PROFILE && entry === "menu-full" && backend === "three" && path3 === "webgpu"
  ? (extraLs.join(" ").match(/apex26\.garageEvidence=(phone|desktop)\b/) || [])[1] : null;
const garageViewport = garageCapture === "phone" ? { width: 844, height: 390 } : { width: 1280, height: 720 };
let captureContext = null, captureVideo = null;
let persistent = null, browser;
if (PROFILE) {
  out.profile = { dir: PROFILE, launch: existsSync(join(PROFILE, "Default")) ? "warm" : "cold", port };
  persistent = await launchBrowser(chromium, { ...launchOpts, viewport: { width: 1280, height: 720 } }, { userDataDir: PROFILE });
  browser = { close: () => persistent.close(), on: (ev, fn) => persistent.on(ev === "disconnected" ? "close" : ev, fn) };
} else browser = await launchBrowser(chromium, launchOpts);
checkpoint("browser-launched");
// ABOVE the try, deliberately. This was `const console_ = []` INSIDE the try
// while the finally below reads it — sibling scopes, so the finally threw
// `ReferenceError: console_ is not defined` on EVERY run, success or failure.
// Everything after that line was dead: out.console (the diagnostic lines a
// previous round moved into the finally precisely so a FAILING run would keep
// them), out.root (added to name the Windows path bug — never once set on a
// real run), the bounded browser/server teardown, and the final process.exit,
// so the tool always exited non-zero even when ok:true. `continue-on-error:
// true` on all four census steps swallowed it, and checkpoint() had already
// written the JSON, so nothing ever looked wrong. docs/PERF-FINDINGS.md 2l.
const console_ = [];
try {
  const ctx = persistent || await browser.newContext({ viewport: garageViewport,
    ...(garageCapture ? { recordVideo: { dir: dirname(jsonAt || "."), size: garageViewport } } : {}),
    ...(garageCapture === "phone" ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2,
      userAgent: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36" } : {}) });
  const page = await ctx.newPage();
  if (garageCapture) { captureContext = ctx; captureVideo = page.video(); }
  page.on("console", (m) => { if (console_.length < 200) console_.push(`${m.type()}: ${m.text()}`.slice(0, 300)); });
  page.on("pageerror", (e) => console_.push("pageerror: " + String(e && e.message).slice(0, 300)));
  // A renderer crash makes every later page.evaluate hang FOREVER rather than
  // throw — which is how two macOS runs burned 20 minutes each and reported
  // nothing but "timed out". Playwright emits this; nobody was listening.
  page.on("crash", () => { out.crashed = true; checkpoint("renderer-crashed"); });
  page.on("close", () => { out.pageClosed = true; });
  browser.on("disconnected", () => { out.browserGone = true; });
  if (memCycles) await page.addInitScript(gpuObjectCounter);
  await page.addInitScript(installGpuFrameSampler);
  // The WebGPU allocation wrapper (tools/gfx/gpu-mem-webgpu.mjs, #4783 row 3 / #4710): requested bytes by format and
  // an UNSAMPLED label + stack row per createBuffer / createTexture in the armed window. A no-op without a GPUDevice.
  await page.addInitScript(gpuMemInitSource({ armed: false }));
  await page.addInitScript(([be, p, ls, drainEvery, pick]) => {
    // THE SPIKE TRAIN, recorded on the machine that has a real GPU.
    //
    // Everything else this file measures is a SETTLED number: fps is an EMA,
    // floorMs a derived budget, and PerfGov's own frameStats() is percentiles
    // over a ring, so the summary can only aggregate per-beat percentiles and
    // a max-of-p95 collapses onto the single worst stall (census 195 printed
    // p95 == p99 == max on all four legs for exactly that reason). None of
    // them can answer the actual report — "it hitches every few seconds" —
    // which is a question about the PERIOD of the tail.
    //
    // So record every rAF callback's own wall cost, the way frame-hitch.mjs
    // does in the container, and let analyse() find the spikes and ask whether
    // they are evenly spaced. Installed before any page script so it wraps the
    // game's own rAF chain, preallocated so the recorder never allocates
    // inside the frame it is timing, and armed later so the track build and
    // the first laps of warm-up are not counted as hitches.
    const _hCAP = 40000;
    const _hT = new Float64Array(_hCAP), _hD = new Float64Array(_hCAP);
    const _hP = new Int16Array(_hCAP);
    let _hN = 0, _hArmed = false, _hPass = 0, _hSigCur = [], _hSub = 0, _hOpsCur = [], _hDraws = 0;
    let _hSubHook = false, _hBuffers = 0, _hSubmitWallMs = 0;
    // #4783 row 6: every armed pass with a depth attachment, keyed "depth view | colour attachments" (analyseDepthTargets).
    const _hDepthT = new Map();
    const _hSig = [], _hOps = [], _hSubs = [], _hSubBuffers = [], _hSubmitWall = [];   // first 600 callbacks
    // THE PASS CENSUS, and the reason it belongs HERE rather than only in the
    // container. tlx-shadow.js sizes its maps by `softwareGL`: SUN_SIZE is 512
    // on a software adapter and 2048 on a real desktop, CAR_SIZE 256 against
    // 1024. macos-latest reports softAdapter=false, so this job is the only
    // place this project can see what the shadow rebuild actually costs at the
    // size a player renders it — sixteen times the pixels the container
    // measured. Resolution is the fingerprint; GPUTextureView carries no size,
    // so tag the view as it is created from a texture that does.
    // WHAT THE RESOURCE BURST IS MADE OF. Run 197's beats showed the uniform
    // buffer count go 90 -> 558 in one second as the race started, then climb
    // to 755 while groupVer went 3 -> 190 and fps halved, with frames of 258,
    // 346, 441 and 556 ms landing in that window. A new uniform buffer is a
    // new three RenderObject; whether it also cost a PIPELINE COMPILE is the
    // difference between "allocate faster" and "warm the programs", and the
    // beats cannot tell them apart. Count the calls: they are exact even
    // where milliseconds are not.
    const _hWork = new Map();
    // WHO COMPILES. Run 198 counted 25 synchronous createRenderPipeline calls
    // in the race window on the TLX/WebGPU leg against 1 on WGX, and the
    // spike counts track them one for one. A count says the renderer is
    // compiling mid-race; it does not say which draw asked for a program the
    // warm never built. Capture a bounded sample of stacks per compile and
    // aggregate by signature — the answer wanted is a function name in our
    // own files, below three's, so keep enough frames to walk through three.
    const _hStacks = new Map();
    // UPLOAD ATTRIBUTION (perf hunt 6): writeBuffer / createBuffer in the armed window, keyed by the first
    // game-side frames of the caller. 1 call in UP_EVERY is stack-sampled (n and KB are scaled back up), so the
    // runner pays ~11 stacks a frame, not ~90; out.uploads ranks the sites by KB. Random, not every 8th call: a
    // frame whose call count is a multiple of 8 would sample the same call sites every frame and never the rest.
    const UP_EVERY = 8, _hUp = new Map();
    // GPU hunt 3: EVERY armed writeBuffer (and createBuffer, keyed "create:<group>") by its buffer's group (three labels a uniform buffer
    // "bindingBuffer<id>_<group>_(stages)"; the id is per buffer, so the sampled rows above scatter one
    // group over hundreds of keys and the top-60 cut drops most of it). Exact, unsampled; unlabeled = "(none)".
    const _hUpGroup = new Map();
    const _upGroup = (bytes, buf, kind) => {
      if (!_hArmed) return;
      // The id reads "undefined" for a buffer three made outside a bindings group (run 42943667972: 23 rows named
      // bindingBufferundefined_UniformBuffer_N), so strip that spelling too.
      const l = (buf && buf.label) || "", g = l ? l.replace(/^bindingBuffer(?:\d+|undefined)_?/, "").replace(/_?\(.*\)$/, "") || l : "(none)";
      const k = kind ? kind + ":" + g : g;
      const r = _hUpGroup.get(k) || { n: 0, b: 0, sizes: new Map() };
      r.n++; r.b += bytes;
      // The write sizes of the group (#4783 row 4: a uniform group writes whole blocks, so its strides are few).
      if (r.sizes.has(bytes) || r.sizes.size < 8) r.sizes.set(bytes, (r.sizes.get(bytes) || 0) + 1);
      _hUpGroup.set(k, r);
    };
    const _upNote = (kind, kb, buf) => {
      if (!_hArmed || Math.random() * UP_EVERY >= 1) return;
      let site = "?", lib = "";
      try {
        const prevLimit = Error.stackTraceLimit;
        Error.stackTraceLimit = 60;
        let raw;
        try { raw = (new Error().stack || "").split("\n").slice(3); } finally { Error.stackTraceLimit = prevLimit; }
        const fr = raw.map((l) => l.trim().replace(/^at\s+/, "").replace(/\?v=[a-z0-9]+/g, "").replace(/https?:\/\/[^\s)]*\//g, ""));
        const ours = fr.filter((l) => !/three\.webgpu|three\.core|three\.tsl|gpu-game-check|<anonymous>/.test(l) && /\.js:/.test(l));
        // three's own path names WHAT is uploaded (a uniform group, an attribute, an index): its function names
        // only (the minified line:col changes per build).
        lib = fr.filter((l) => /three\.webgpu/.test(l)).slice(0, 3).map((l) => l.split(" ")[0]).join("<");
        site = ours.slice(0, 3).join(" <- ") || "(three only)";
      } catch (_) { /* the totals still stand */ }
      const tag = (buf && buf.label ? buf.label : "") + "#" + Math.round(kb * 1024) + "B";
      const key = kind + " :: " + tag + " :: " + lib + " :: " + site, r = _hUp.get(key) || { n: 0, kb: 0 };
      r.n += UP_EVERY; r.kb += kb * UP_EVERY;
      _hUp.set(key, r);
    };
    let _hStackBudget = 200;
    // createShaderModule, not createRenderPipeline: patch 7 moved the lazy
    // WebGPU path to createRenderPipelineAsync, so run 202 had nothing to
    // attribute but the mipmap pipeline. A shader module is exactly one per
    // new program on both paths, and it is created right after the codegen
    // that census 202 named as the cost.
    const STACK_KINDS = { "gpu.createShaderModule": 1, "gpu.createRenderPipeline": 1, "gl.linkProgram": 1 };
    // PER FRAME as well as per window: census 208 counted 778 createBuffer
    // and 705 createBindGroup calls over a driven window beside eleven
    // 130-310 ms callbacks, and a window total cannot say whether the spike
    // frames made them. One record per callback that made any call.
    let _hWorkCur = null;
    const _hWorkFrames = [];
    // THE GAP VIEW (hunt 4 §A gap ii). analyseSpikeWork keys on a CALLBACK of
    // >= 100 ms, so it never sees a 4 s rAF GAP — the opening first-draw stall
    // is time in which no callback ran at all. Always on (armed or not, from
    // page load): every rendering step (callbacks sharing one rAF timestamp)
    // keeps its wrapped-call work and summed callback time, work done between
    // steps is kept apart, and a step that starts >= 500 ms after the previous
    // one records both, so the stall names the frame before it.
    const GAP_MS = 500;
    // _gFrameCb: callbacks in the step (hunt 5 E) — one long callback and many
    // short ones summing to the same prevFrameMs are different stalls.
    let _gFrameTs = null, _gFrameStart = -1, _gFrameDur = 0, _gFrameCb = 0, _gFrameWork = null, _gBetween = null, _gInCb = false;
    const _gGaps = [];
    const _gapAdd = (k, n) => {
      const o = _gInCb ? (_gFrameWork || (_gFrameWork = {})) : (_gBetween || (_gBetween = {}));
      o[k] = (o[k] || 0) + n;
    };
    const _bumpWorkN = (k, n) => {
      _gapAdd(k, n);
      if (!_hArmed) return;
      // Window totals carry the BYTES as well as the counts (upload KB).
      if (k.endsWith("KB")) _hWork.set(k, (_hWork.get(k) || 0) + n);
      if (_hWorkCur === null) _hWorkCur = {};
      _hWorkCur[k] = (_hWorkCur[k] || 0) + n;
      // Every timed kind also feeds one per-frame total, so the analyser can
      // print how much of a spike frame the wrapped calls explain at all.
      if (k.endsWith("Ms") && k !== "gpu.wrappedMs") _hWorkCur["gpu.wrappedMs"] = (_hWorkCur["gpu.wrappedMs"] || 0) + n;
    };
    const _bumpWork = (k) => {
      if (!_hArmed) { _gapAdd(k, 1); return; }
      _hWork.set(k, (_hWork.get(k) || 0) + 1);
      _bumpWorkN(k, 1);
      if (!STACK_KINDS[k] || _hStackBudget <= 0) return;
      _hStackBudget--;
      let sig = "?";
      try {
        // THE WHOLE STACK for the OURS filter. Run 199 kept fifteen frames
        // and every WebGPU compile came back "(none in window)": three's
        // render path from _getRenderPipeline up to renderer.render() is
        // deeper than that, and the frame that names a fix sits above it.
        // A bounded sample (200) of full stacks is cheap; a window that
        // never reaches our code is worthless.
        // V8 captures 10 frames by default; three's render path from
        // createRenderPipeline up to renderer.render() is longer than that, so
        // run 200 read every WebGPU compile as "(none in window)" with the
        // slice already removed — the window was the engine's, not ours.
        const prevLimit = Error.stackTraceLimit;
        Error.stackTraceLimit = 80;
        let raw;
        try { raw = (new Error().stack || "").split("\n").slice(3); } finally { Error.stackTraceLimit = prevLimit; }
        const fr = raw.map((l) => l.trim().replace(/^at\s+/, "").replace(/\?v=[a-z0-9]+/g, "").replace(/https?:\/\/[^\s)]*\//g, ""));
        const ours = fr.filter((l) => !/three\.webgpu|three\.core|three\.tsl/.test(l));
        sig = fr.slice(0, 2).join(" <- ") + "  ||OURS|| " + (ours.slice(0, 5).join(" <- ") || "(none in window)");
      } catch (_) { /* no stack: the count still stands */ }
      const key = k + " :: " + sig;
      _hStacks.set(key, (_hStacks.get(key) || 0) + 1);
    };
    try {
      // Count AND time: census 209 put 45% of the time inside the >= 100 ms
      // callbacks at (idle) — the VM off the stack inside a synchronous
      // callback, which is a native wait — beside 2x the submits and
      // writeBuffers of a normal frame. The wall time of each wrapped call,
      // summed per frame as <kind>Ms, names the call that waits.
      const wrapCall = (proto, name, kind) => {
        if (!proto || typeof proto[name] !== "function") return;
        const orig = proto[name];
        proto[name] = function () {
          _bumpWork(kind);
          const t = performance.now();
          try { return orig.apply(this, arguments); } finally { _bumpWorkN(kind + "Ms", performance.now() - t); }
        };
      };
      const GD = window.GPUDevice && window.GPUDevice.prototype;
      wrapCall(GD, "createRenderPipeline", "gpu.createRenderPipeline");
      wrapCall(GD, "createRenderPipelineAsync", "gpu.createRenderPipelineAsync");
      wrapCall(GD, "createShaderModule", "gpu.createShaderModule");
      wrapCall(GD, "createBindGroup", "gpu.createBindGroup");
      wrapCall(GD, "createBuffer", "gpu.createBuffer");
      if (GD && typeof GD.createBuffer === "function") {
        const origCB = GD.createBuffer;
        GD.createBuffer = function (desc) { try { _upNote("createBuffer", ((desc && desc.size) || 0) / 1024, desc); _upGroup((desc && desc.size) || 0, desc, "create"); } catch (_) { /* count only */ } return origCB.apply(this, arguments); };
      }
      // The upload side: how many writes a frame makes and how many KB they
      // carry (size is elements for a typed array, bytes for an ArrayBuffer).
      const GQ = window.GPUQueue && window.GPUQueue.prototype;
      if (GQ && typeof GQ.writeBuffer === "function") {
        const origWB = GQ.writeBuffer;
        GQ.writeBuffer = function (buffer, offset, data, dataOffset, size) {
          _bumpWork("gpu.writeBuffer");
          try {
            const per = (data && data.BYTES_PER_ELEMENT) || 1;
            const bytes = size != null ? size * per : ((data && data.byteLength) || 0) - ((dataOffset || 0) * per);
            _bumpWorkN("gpu.writeBufferKB", Math.max(0, bytes) / 1024);
            _upNote("writeBuffer", Math.max(0, bytes) / 1024, buffer);
            _upGroup(Math.max(0, bytes), buffer);
          } catch (_) { /* the count stands without the size */ }
          const t = performance.now();
          try { return origWB.apply(this, arguments); } finally { _bumpWorkN("gpu.writeBufferMs", performance.now() - t); }
        };
      }
      if (GQ && typeof GQ.submit === "function") {
        const origSub = GQ.submit;
        GQ.submit = function (buffers) {
          const inRow = _hArmed && _gInCb;
          if (inRow) {
            _hSub++;
            if (_hBuffers !== null) _hBuffers = Array.isArray(buffers) ? _hBuffers + buffers.length : null;
          }
          _bumpWork("gpu.submit");
          const t = performance.now();
          try { return origSub.apply(this, arguments); } finally {
            const ms = performance.now() - t;
            _bumpWorkN("gpu.submitMs", ms);
            if (inRow) _hSubmitWallMs += ms;
          }
        };
        _hSubHook = true;
      }
      wrapCall(GQ, "writeTexture", "gpu.writeTexture");
      wrapCall(GQ, "copyExternalImageToTexture", "gpu.copyExternalImageToTexture");
      wrapCall(GD, "createTexture", "gpu.createTexture");
      wrapCall(GD, "createCommandEncoder", "gpu.createCommandEncoder");
      const GB = window.GPUBuffer && window.GPUBuffer.prototype;
      wrapCall(GB, "getMappedRange", "gpu.getMappedRange");
      wrapCall(GB, "unmap", "gpu.unmap");
      const GCE = window.GPUCommandEncoder && window.GPUCommandEncoder.prototype;
      wrapCall(GCE, "finish", "gpu.encoderFinish");
      // THE SWAPCHAIN ACQUIRE. Census 210 timed every wrapped call inside the
      // >= 100 ms frames at under 90 ms in total and still found 46% of their
      // time with the VM idle: a native wait that is none of the above. On
      // Metal getCurrentTexture() blocks until the compositor frees a
      // drawable, and WGX on this runner soft-presents and never calls it.
      const GCC = window.GPUCanvasContext && window.GPUCanvasContext.prototype;
      wrapCall(GCC, "getCurrentTexture", "gpu.getCurrentTexture");
      const GRP = window.GPURenderPassEncoder && window.GPURenderPassEncoder.prototype;
      wrapCall(GRP, "end", "gpu.passEnd");
      // Draws in the armed window (#4783 row 4: object-group writes are bounded by them). Counted, not timed: a
      // timer on every draw would cost more than the draw's own encode.
      for (const dn of ["draw", "drawIndexed", "drawIndirect", "drawIndexedIndirect"]) {
        if (!GRP || typeof GRP[dn] !== "function") continue;
        const origD = GRP[dn];
        GRP[dn] = function () { if (_hArmed) _hDraws++; return origD.apply(this, arguments); };
      }
      wrapCall(GD, "createBindGroupLayout", "gpu.createBindGroupLayout");
      wrapCall(GD, "createPipelineLayout", "gpu.createPipelineLayout");
      wrapCall(GD, "createSampler", "gpu.createSampler");
      const G2 = window.WebGL2RenderingContext && window.WebGL2RenderingContext.prototype;
      wrapCall(G2, "linkProgram", "gl.linkProgram");
      wrapCall(G2, "compileShader", "gl.compileShader");
      wrapCall(G2, "getProgramParameter", "gl.getProgramParameter");
      // THE WebGL2 UPLOAD SIDE (hunt 4 §A gap i). The three/WebGL2 and GLX legs
      // reported "no resource calls observed" because only the compile calls
      // were wrapped, while three's DynamicDraw rule re-uploads instance
      // buffers every pass. Count, time and size the uploads the way
      // GPUQueue.writeBuffer is: <kind>, <kind>Ms and <kind>KB per frame.
      // Sizes are exact for typed arrays; an image source is counted at
      // 4 B/texel and a PBO offset upload at w*h*4 (both marked estimates in
      // the docs, never mistaken for zero).
      const viewBytes = (v, srcOffset, length) => {
        if (!v || typeof v.byteLength !== "number") return 0;
        const per = v.BYTES_PER_ELEMENT || 1;
        return length ? length * per : v.byteLength - (srcOffset || 0) * per;
      };
      const srcTexels = (s) => (s ? (s.naturalWidth || s.videoWidth || s.displayWidth || s.width || 0)
        * (s.naturalHeight || s.videoHeight || s.displayHeight || s.height || 0) : 0);
      // pixels: a typed array (exact), null (allocation only), a number (PBO
      // offset) or an image source; w*h*d texels otherwise at 4 B each.
      const texBytes = (p, srcOffset, texels) => (p == null ? 0
        : (typeof p === "object" && typeof p.byteLength === "number") ? viewBytes(p, srcOffset) : texels * 4);
      const GL_BYTES = {
        bufferData: (a) => (typeof a[1] === "number" ? 0 : viewBytes(a[1], a[3], a[4])),   // a size alone uploads nothing
        bufferSubData: (a) => viewBytes(a[2], a[3], a[4]),
        texImage2D: (a) => (a.length === 6 ? srcTexels(a[5]) * 4 : texBytes(a[8], a[9], a[3] * a[4])),
        texSubImage2D: (a) => (a.length === 7 ? srcTexels(a[6]) * 4 : texBytes(a[8], a[9], a[4] * a[5])),
        texImage3D: (a) => texBytes(a[9], a[10], a[3] * a[4] * a[5]),
        texSubImage3D: (a) => texBytes(a[10], a[11], a[5] * a[6] * a[7]),
      };
      for (const name of Object.keys(GL_BYTES)) {
        if (!G2 || typeof G2[name] !== "function") continue;
        const orig = G2[name], kind = "gl." + name, bytesOf = GL_BYTES[name];
        G2[name] = function () {
          _bumpWork(kind);
          try { const b = bytesOf(arguments); if (b > 0) _bumpWorkN(kind + "KB", b / 1024); } catch (_) { /* the count stands */ }
          const t = performance.now();
          try { return orig.apply(this, arguments); } finally { _bumpWorkN(kind + "Ms", performance.now() - t); }
        };
      }
      wrapCall(G2, "generateMipmap", "gl.generateMipmap");
    } catch (_) { /* a frozen prototype leaves this column absent, not zero */ }
    try {
      const TP = window.GPUTexture && window.GPUTexture.prototype;
      if (TP && typeof TP.createView === "function") {
        const origCV = TP.createView;
        TP.createView = function () {
          const _t0 = performance.now();
          const v = origCV.apply(this, arguments);
          _bumpWorkN("gpu.createViewMs", performance.now() - _t0);
          try { v.__sig = this.width + "x" + this.height + "/" + this.format; } catch (_) { /* expando refused */ }
          return v;
        };
      }
      const CE = window.GPUCommandEncoder && window.GPUCommandEncoder.prototype;
      if (CE && typeof CE.beginRenderPass === "function") {
        const origBRP = CE.beginRenderPass;
        CE.beginRenderPass = function (desc) {
          if (_hArmed && _gInCb) {
            _hPass++;
            if (_hSigCur.length < 64) {
              let sig = "";
              try {
                const ca = (desc && desc.colorAttachments) || [];
                for (let i = 0; i < ca.length; i++) {
                  const v = ca[i] && (ca[i].view || ca[i].resolveTarget);
                  sig += (i ? "+" : "") + ((v && v.__sig) || "?");
                }
                if (!ca.length) sig = "depth-only";
                if (desc && desc.depthStencilAttachment) sig += "|d";
                const lo = ca.length && ca[0] ? ca[0].loadOp
                  : (desc && desc.depthStencilAttachment && desc.depthStencilAttachment.depthLoadOp);
                if (lo) sig += ":" + lo;
              } catch (_) { sig = "?"; }
              _hSigCur.push(sig);
              try {
                const parts = [], ca = (desc && desc.colorAttachments) || [], ds = desc && desc.depthStencilAttachment;
                for (let i = 0; i < ca.length; i++) {
                  const v = ca[i] && (ca[i].view || ca[i].resolveTarget);
                  if (ca[i]) parts.push(((v && v.__sig) || "?") + ":" + ca[i].loadOp + ">" + ca[i].storeOp);
                }
                const colourN = parts.length;
                if (ds) parts.push("d:" + ds.depthLoadOp + ">" + ds.depthStoreOp);
                _hOpsCur.push(parts.join("+") || "empty");
                if (ds) {
                  const dk = ((ds.view && ds.view.__sig) || "?") + " | " + (parts.slice(0, colourN).join("+") || "none");
                  _hDepthT.set(dk, (_hDepthT.get(dk) || 0) + 1);
                }
              } catch (_) { _hOpsCur.push("?"); }
            }
          }
          const _t1 = performance.now();
          try { return origBRP.apply(this, arguments); } finally { _bumpWorkN("gpu.beginRenderPassMs", performance.now() - _t1); }
        };
      }
    } catch (_) { /* WebGL2 legs have no GPUCommandEncoder; the timing still runs */ }
    try {
      // THE DRIVER. tests/specs/autopilot.spec.js's closed-loop law — a braking
      // envelope over scan() (v_now^2 = v_corner^2 + 2 a d for every look-ahead
      // point), pure pursuit on probe() — run from the RAW rAF against the live
      // loop: setInput() only, the game steps itself. It binds the un-wrapped
      // requestAnimationFrame on purpose: the hitch recorder below wraps every
      // callback, and a second callback per frame would halve every per-frame
      // statistic it reports.
      const _rawRaf = window.requestAnimationFrame.bind(window), _rawCaf = window.cancelAnimationFrame.bind(window);
      const DISTS = []; for (let d = 5; d <= 160; d += 6) DISTS.push(d);
      const VMAX = 94, A_LAT = 13, A_BRAKE = 24, KP = 2.4;
      let _dOn = false, _dRaf = 0, _dPrev = 0, _dHold = 30, _dStalled = 0, _dLastProg = null, _dLastS = null;
      let _dFrames = 0, _dDist = 0, _dSpeedSum = 0, _dOff = 0, _dErr = null;
      const tick = (ts) => {
        if (!_dOn) return;
        _dRaf = _rawRaf(tick);
        const A = window.__apex;
        if (!A || !A.probe || !A.scan || !A.setInput) return;
        const dt = _dPrev ? Math.min(0.1, Math.max(0.001, (ts - _dPrev) / 1000)) : 1 / 60; _dPrev = ts;
        let p = null, pts = null;
        try { p = A.probe(); pts = p ? A.scan(DISTS) : null; } catch (e) { _dErr = String(e && e.message).slice(0, 80); return; }
        if (!p || !pts) return;
        let kSteer = p.k; const steerLook = Math.max(9, p.speed * 0.4);
        let vT = Math.abs(p.k) > 1e-4 ? Math.sqrt(A_LAT / Math.abs(p.k)) : VMAX;
        for (let j = 0; j < pts.length; j++) {
          const d = DISTS[j], k = Math.abs(pts[j].k);
          if (d <= steerLook) kSteer = pts[j].k;
          const vCorner = k > 1e-4 ? Math.sqrt(A_LAT / k) : VMAX;
          const vAllow = Math.sqrt(vCorner * vCorner + 2 * A_BRAKE * d);
          if (vAllow < vT) vT = vAllow;
        }
        vT = Math.max(11, Math.min(VMAX, vT));
        _dHold = Math.min(vT, _dHold + 30 * dt); vT = _dHold;
        const L = Math.max(8, Math.min(38, p.speed * 0.6));
        const latTarget = kSteer * L * L * 0.5;
        let steer = KP * (Math.atan2(latTarget - p.x, L) - p.angle);
        steer = Math.max(-1, Math.min(1, steer));
        const offRoad = Math.abs(p.x) - p.hw > 0.4;
        if (_dLastProg != null && p.s - _dLastProg < 0.05 && p.speed < 3) _dStalled++; else _dStalled = 0;
        _dLastProg = p.s;
        let throttle = p.speed < vT, brake = p.speed > vT * 1.04;
        if (_dStalled > 10) { steer = Math.max(-0.4, Math.min(0.4, steer)); throttle = true; brake = false; }
        else if (offRoad) { throttle = false; }
        try { A.setInput({ steer, throttle, brake }); } catch (e) { _dErr = String(e && e.message).slice(0, 80); }
        _dFrames++; _dSpeedSum += p.speed; if (offRoad) _dOff++;
        if (_dLastS != null) { const ds = p.s - _dLastS; if (ds > 0 && ds < 50) _dDist += ds; }
        _dLastS = p.s;
      };
      window.__gcDrive = {
        start() {
          if (_dOn) return;
          // park(0.1) FREEZES the sim for a deterministic screenshot (apex.js
          // park: G.frozen = true), so a driver over a parked car goes nowhere
          // — the first local dry run ticked 14 frames for 0 m. Lift the
          // freeze and release the field, then drive.
          const A = window.__apex;
          try { if (A && A.freeze) A.freeze(false); } catch (_) { /* pre-park */ }
          try { if (A && A.go) A.go(); } catch (_) { /* no race yet */ }
          _dOn = true; _dPrev = 0; _dRaf = _rawRaf(tick);
        },
        stop() {
          _dOn = false;
          try { _rawCaf(_dRaf); } catch (_) { /* already fired */ }
          const A = window.__apex;
          try { if (A && A.clearInput) A.clearInput(); } catch (_) { /* input hook absent */ }
          // Put the car back where every later phase (feature A/B, shots)
          // expects it: parked at 0.1, frozen — the state before the window.
          try { if (A && A.park) A.park(0.1); } catch (_) { /* the A/B re-parks on its own */ }
        },
        stats: () => ({ frames: _dFrames, distM: Math.round(_dDist), meanSpeed: _dFrames ? +(_dSpeedSum / _dFrames).toFixed(1) : 0,
                        offRoadFrames: _dOff, error: _dErr }),
      };
    } catch (_) { /* no driver: the window measures a parked car, and the race: row says PARKED */ }
    // THE DRIVEN WINDOW IN GAME FRAMES (hunt 4 I4). The governor's end
    // snapshot is a 2048-frame ring that also holds the frozen-sim A/B
    // phases, and the rAF series counts ~2 callbacks per game frame on the
    // WebGPU legs. LoopHealth.state().frames moves once per FINISHED game
    // frame, so its delta over arm()..disarm() is the window's frame count and
    // the callbacks that move it time the frame intervals.
    const _lhFrames = () => {
      try { return typeof LoopHealth !== "undefined" && LoopHealth.state ? LoopHealth.state().frames : -1; } catch (_) { return -1; }
    };
    const _gfT = new Float64Array(_hCAP);
    let _gfN = 0, _lhLast = -1;
    const _win = { t0: null, t1: null, f0: null, f1: null };
    try {
      const _raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = function (cb) {
        return _raf(function (ts) {
          const a = performance.now();
          if (ts !== _gFrameTs) {
            // A new rendering step: was the one before it followed by a gap?
            if (_gFrameStart >= 0 && a - _gFrameStart >= GAP_MS && _gGaps.length < 64) {
              _gGaps.push({ at: _gFrameStart, gapMs: a - _gFrameStart, prevFrameMs: _gFrameDur, prevCallbacks: _gFrameCb,
                prevWork: _gFrameWork, between: _gBetween, armed: _hArmed });
            }
            _gFrameTs = ts; _gFrameStart = a; _gFrameDur = 0; _gFrameCb = 0; _gFrameWork = null; _gBetween = null;
          }
          _gFrameCb++;
          _gInCb = true;
          try { return cb(ts); } finally {
            _gInCb = false; _gFrameDur += performance.now() - a;
            if (_hArmed && _hN < _hCAP) {
              _hT[_hN] = a; _hD[_hN] = performance.now() - a;
              _hP[_hN] = _hPass > 32767 ? 32767 : _hPass;
              if (_hN < 4000) _hSig.push(_hSigCur);
              if (_hN < 600) {
                _hOps.push(_hOpsCur);
                _hSubs.push(_hSubHook ? _hSub : null);
                _hSubBuffers.push(_hSubHook ? _hBuffers : null);
                _hSubmitWall.push(_hSubHook ? _hSubmitWallMs : null);
              }
              if (_hWorkCur !== null && _hWorkFrames.length < 4000) _hWorkFrames.push([_hN, _hWorkCur]);
              _hN++;
              const lf = _lhFrames();
              if (lf >= 0 && lf !== _lhLast && _gfN < _hCAP) { _gfT[_gfN++] = performance.now(); _lhLast = lf; }
            }
            _hPass = 0; _hSigCur = []; _hOpsCur = []; _hSub = 0; _hBuffers = 0; _hSubmitWallMs = 0; _hWorkCur = null;
          }
        });
      };
      window.__gcHitch = {
        arm() { _hArmed = true; _hN = 0; _hSig.length = 0; _hOps.length = 0; _hSubs.length = 0; _hSubBuffers.length = 0; _hSubmitWall.length = 0;
          _hWork.clear(); _hStacks.clear(); _hUp.clear(); _hUpGroup.clear(); _hStackBudget = 200; _hWorkFrames.length = 0; _hWorkCur = null; _hDraws = 0; _hDepthT.clear();
          window.__gpuFrameSampler?.start();
          try { const gm = window.GPUDevice && window.GPUDevice.prototype.__gmw; if (gm) { gm.sites.clear(); gm.armedCreates = 0; gm.armedBuffers = 0; gm.armedTextures = 0; gm.siteOverflow = 0; gm.armed = true; } } catch (_) { /* no WebGPU on this leg */ }
          _gfN = 0; _lhLast = _lhFrames(); _win.t0 = performance.now(); _win.f0 = _lhLast; _win.t1 = _win.f1 = null; },
        // Close the window where the DRIVING stops, so the A/B phases that
        // follow never enter the per-frame series or the spike analysis.
        disarm() { if (!_hArmed) return; _hArmed = false; _win.t1 = performance.now(); _win.f1 = _lhFrames();
          try { const gm = window.GPUDevice && window.GPUDevice.prototype.__gmw; if (gm) gm.armed = false; } catch (_) { /* no WebGPU on this leg */ } },
        dump: () => ({ win: Object.assign({}, _win), gameFrameT: Array.from(_gfT.subarray(0, _gfN)),
                       gaps: _gGaps, marks: window.__apexMarks || {}, longTasks: window.__apexLongTasks || [],
                       loaf: window.__apexLoaf || [], loafObserver: window.__apexLoafObserver,
                       t0: Array.from(_hT.subarray(0, _hN)), dur: Array.from(_hD.subarray(0, _hN)),
                       passes: Array.from(_hP.subarray(0, _hN)), passSig: _hSig, opsSig: _hOps,
                       submits: _hSubs, commandBuffers: _hSubBuffers, submitWallMs: _hSubmitWall,
                       work: [..._hWork.entries()].sort((a, b) => b[1] - a[1]),
                       workFrames: _hWorkFrames,
                       stacks: [..._hStacks.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30),
                       uploads: [..._hUp.entries()].map(([k, r]) => ({ site: k, n: r.n, kb: +r.kb.toFixed(1) }))
                         .sort((a, b) => b.kb - a.kb || b.n - a.n).slice(0, 60),
                       uploadGroups: [..._hUpGroup.entries()].map(([g, r]) => ({ group: g, n: r.n, kb: +(r.b / 1024).toFixed(2), sizes: [...r.sizes.entries()].sort((a, b) => b[1] - a[1]) }))
                         .sort((a, b) => b.n - a.n),
                       draws: _hDraws, depthTargets: [..._hDepthT.entries()] }),
      };
    } catch (_) { /* a frozen rAF just means this leg reports no hitch series */ }
    try {
      localStorage.setItem("apex26.gfxBackend", be);
      if (be === "three") localStorage.setItem("apex26.tlxForceGL", p === "webgl2" ? "1" : "0");
      localStorage.setItem("apex26.gfxWgxAllowSoftware", "1");
      // GLX drains gl.getError() for the first 30 presents, then only under
      // apex26.glErrDrain=1 — a blocking IPC on EVERY present that cost
      // 4.92 ms/frame at spa dusk (hunt 4 I2) and no player pays. The census
      // drains once per beat instead (GLX.drainGpuErrors(), below); flags are
      // sticky until read, so the gpuErrors > 0 gate keeps full coverage.
      if (drainEvery) localStorage.setItem("apex26.glErrDrain", "1");
      // MENU ENTRY: the picker opens on the circuit asked for, as for a player
      // who raced it last (select-screen.js stores the pick as JSON "trackId").
      if (pick) localStorage.setItem("apex26.trackId", JSON.stringify(pick));
    } catch (_) { /* blocked storage: the defaults still boot */ }
    for (const kv of ls || []) {
      const i = kv.indexOf("=");
      if (i > 0) { try { localStorage.setItem(kv.slice(0, i), kv.slice(i + 1)); } catch (_) { /* blocked */ } }
    }
    // RACE-ENTRY ATTRIBUTION (2026-09-16), for the multithreading plan's gate
    // (docs/notes/MULTITHREADING-PLAN-2026-09-16.md §4). That plan asks three
    // questions about MAIN-THREAD JAVASCRIPT, not about the GPU, and says this
    // container cannot answer them. Two of the three need only a real CPU;
    // the third — is the block the track build, or upload back-pressure
    // wearing a costume, which this repository has already caught once — needs
    // a real driver, and macos-latest is the one image the census has measured
    // as anyHardware:true (docs/notes/CI-RENDERING-PERFORMANCE.md).
    //
    // A long task is the browser own definition of a main-thread block: a task
    // over 50 ms. `buffered: true` and an init script together mean the window
    // starts before the first line of game code runs, so nothing is missed.
    // Costs nothing on a run that does not read it.
    window.__apexLongTasks = [];
    window.__apexMarks = {};
    window.__apexMark = (n) => { try { window.__apexMarks[n] = performance.now(); } catch (_) { /* no clock */ } };
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (window.__apexLongTasks.length < 4000) window.__apexLongTasks.push([+e.startTime.toFixed(1), +e.duration.toFixed(1)]);
        }
      }).observe({ type: "longtask", buffered: true });
      window.__apexLongTaskObserver = true;
    } catch (_) {
      // Absence must not read as "no blocking". The reader below reports
      // supported:false rather than a zero, because a zero here would say the
      // item is dead when nothing had looked.
      window.__apexLongTaskObserver = false;
    }
    // LONG ANIMATION FRAMES (hunt 5 E): the same window, with SCRIPT
    // ATTRIBUTION — each script's invokerType (user-callback = a rAF callback,
    // resolve-promise = an await continuation, ...), invoker, function and URL.
    // A long task cannot say whether a ~1 s block was one rAF step or yield
    // continuations landing inside it; this can. Compact, capped, from page load;
    // analyseRaceEntryLoaf keeps the longest frames in race entry.
    // https://developer.chrome.com/docs/web-platform/long-animation-frames
    window.__apexLoaf = [];
    try {
      const cut = (v, n) => (v == null ? "" : String(v).slice(0, n));
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (window.__apexLoaf.length >= 1500) break;
          const s = Array.from(e.scripts || []).sort((a, b) => b.duration - a.duration).slice(0, 8)
            .map((x) => ({ it: x.invokerType, inv: cut(x.invoker, 120), fn: cut(x.sourceFunctionName, 80), url: cut(x.sourceURL, 120),
              t: +x.startTime.toFixed(1), d: +x.duration.toFixed(1) }));
          window.__apexLoaf.push({ t: +e.startTime.toFixed(1), d: +e.duration.toFixed(1), rs: +(e.renderStart || 0).toFixed(1),
            bd: e.blockingDuration != null ? +e.blockingDuration.toFixed(1) : null, s });
        }
      }).observe({ type: "long-animation-frame", buffered: true });
      window.__apexLoafObserver = true;
    } catch (_) { window.__apexLoafObserver = false; }
  }, [backend, path3, extraLs, glErrDrainEveryPresent, entry === "api" ? null : track]);

  // Bounded: a wedged renderer must not turn the diagnosis into another blank.
  const bounded = (fn, ms, label) => Promise.race([
    fn(),
    new Promise((_, rj) => setTimeout(() => rj(new Error(label + " timeout")), ms)),
  ]).catch((err) => ({ error: String((err && err.message) || err).slice(0, 120) }));
  const freshFrame = (label, verifyNative = false) =>
    bounded(() => page.evaluate(captureFreshFrame, verifyNative), 15000, "fresh-" + label);

  // THE PLAYER'S ENTRY (hunt 5 E; --entry menu|menu-full). title > RACE > RACE
  // SETUP, then WAIT for the menu's own prep — menuFinish's car assets and TLX
  // program warm (__apex.menuPrep(), tools/lib/census-entry.mjs menuPrepReady)
  // and race settings' garage prewarm — and press START RACE, so startRaceBody
  // meets the warm caches and the `_warmKey` a player's RACE! does. A prep that
  // never settles is RECORDED (prepReady false) and the race is started anyway:
  // the leg then measures what a player who taps early gets, and says so.
  async function enterViaMenu(tod) {
    const t0m = Date.now(), m = { entry, steps: [] };
    const step = (name) => { m.steps.push([name, Date.now() - t0m]); checkpoint("menu-" + name, { menu: m }); };
    const shown = (id) => page.waitForFunction((i) => { const e = document.getElementById(i); return !!(e && !e.hidden); },
      id, { polling: 100, timeout: 60000 });
    const prep = () => page.evaluate(() => { try { return window.__apex.menuPrep(); } catch (e) { return { error: String((e && e.message) || e).slice(0, 100) }; } });
    try {
      await page.waitForFunction(() => { const A = window.__apex; return !!(A && A.info().state === "menu" && A.menuPrep); },
        null, { polling: 100, timeout: 60000 });
      await page.locator("#mb-race").click({ timeout: 60000 });
      await shown("select"); step("select");
      // The init script preset apex26.trackId; a picker that opened elsewhere gets the tile tapped.
      const p0 = await prep();
      if (!p0 || p0.trackId !== track) {
        m.tileTapped = await page.evaluate((id) => {
          const i = Tracks.LIST.findIndex((t) => t.id === id);
          const row = document.querySelector(`.track-row[data-track-idx="${i}"]`);
          if (row) row.click(); return !!row;
        }, track);
      }
      await page.locator("#sel-go").click({ timeout: 60000 });
      await shown("race-settings"); step("race-settings");
      if (tod) {
        try { await page.selectOption("#rs-time-sel", tod, { timeout: 10000 }); m.tod = await page.$eval("#rs-time-sel", (s) => s.value); }
        catch (e) { m.todError = String((e && e.message) || e).slice(0, 100); }
      }
      if (garageCapture) await page.selectOption("#rs-weather-sel", garageCapture === "phone" ? "rain" : "dry");
      else if (weather) {
        try { await page.selectOption("#rs-weather-sel", weather, { timeout: 10000 }); m.weather = await page.$eval("#rs-weather-sel", (s) => s.value); }
        catch (e) { m.weatherError = String((e && e.message) || e).slice(0, 100); }
      }
      const tw = Date.now();
      await page.evaluate(prepTimelineStart).catch(() => {});
      try { await page.waitForFunction(menuPrepReady, null, { polling: 100, timeout: menuTimeout }); m.prepReady = true; }
      catch (_) { m.prepReady = false; m.prepNote = `menu prep not ready after ${menuTimeout} ms — START RACE pressed anyway`; }
      // Race settings' garage prewarm runs after menuFinish: a player reading the sheet gets it; bounded.
      try {
        await page.waitForFunction(() => { const g = window.__apex.garagePrebuild && window.__apex.garagePrebuild();
          return !g || g.garageReady || !!(g.last && g.last.want === "settings"); }, null, { polling: 100, timeout: 30000 });
      } catch (_) { m.garageNote = "garage prewarm still running after 30 s"; }
      m.prepWaitMs = Date.now() - tw;
      m.prepTimeline = await page.evaluate(prepTimelineRead).catch(() => null);
      m.warmHistory = await page.evaluate(() => {
        const t = (typeof GLX !== "undefined" && GLX) ? GLX.__tlx : null, w = t && t.memState ? t.memState().warm : null;
        return w && w.history ? w.history : null;
      }).catch(() => null);
      step("prepared");
      m.atGo = await prep();
      m.garage = await page.evaluate(() => { const g = window.__apex.garagePrebuild && window.__apex.garagePrebuild();
        return g ? { ready: g.ready, garageReady: g.garageReady, last: g.last } : null; }).catch(() => null);
      if (garageCapture) {
        await page.waitForFunction(() => { const e = window.__apex.garageCam().exterior;
          return e?.status === "ready" && e.weather === document.getElementById("rs-weather-sel").value && e.tod === document.getElementById("rs-time-sel").value;
        }, null, { polling: 100, timeout: 30000 });
        m.garageEvidence = { profile: garageCapture, viewport: garageViewport, source: process.env.GITHUB_SHA || null, frames: [],
          before: await page.evaluate(() => ({ exterior: __apex.garageCam().exterior, saved: localStorage.getItem("apex26.camMode"),
            weather: document.getElementById("rs-weather-sel").value, tod: document.getElementById("rs-time-sel").value, help: __apex.agentHelp() })) };
        await page.evaluate(() => { window.__garageEvidence = []; window.__garageEvidenceOn = true;
          const at = performance.now(); function tick() { if (!window.__garageEvidenceOn) return;
            if (window.__garageEvidence.length < 1200) window.__garageEvidence.push({ t: performance.now() - at,
              phase: document.getElementById("loading").dataset.phase, exterior: __apex.garageCam().exterior, state: __apex.info().state });
            requestAnimationFrame(tick); } requestAnimationFrame(tick); });
      }
      await page.evaluate(() => window.__apexMark("raceCall"));
      await page.locator("#rs-go").click({ timeout: 60000 });
      step("start-race");
      if (garageCapture) {
        await page.waitForFunction(() => document.getElementById("loading").dataset.phase === "garage", null, { polling: 100, timeout: 60000 });
        for (let i = 0; i < 6; i++) {
          const shotAt = (jsonAt || "game-capture.json").replace(/\.json$/, ".garage-" + i + ".png");
          const fresh = await freshFrame("garage-" + i);
          if (fresh && fresh.error) throw new Error("Garage frame refresh failed: " + fresh.error);
          await page.screenshot({ path: shotAt, timeout: 15000 });
          m.garageEvidence.frames.push({ path: shotAt, at: Date.now(), observed: await page.evaluate(() => ({
            phase: document.getElementById("loading").dataset.phase, state: __apex.info().state, exterior: __apex.garageCam().exterior })) });
          checkpoint("garage-capture", { menu: m });
          await page.waitForTimeout(1900);
        }
        m.garageEvidence.after = await page.evaluate(() => { window.__garageEvidenceOn = false;
          return { trace: window.__garageEvidence, saved: localStorage.getItem("apex26.camMode") }; });
        if (!m.garageEvidence.after.trace.some(x => x.phase === "garage" && x.exterior?.visible && x.exterior.weather === m.garageEvidence.before.weather && x.exterior.tod === m.garageEvidence.before.tod)) throw new Error("Garage exterior was not drawn");
        if (m.garageEvidence.before.saved !== m.garageEvidence.after.saved) throw new Error("Garage changed saved driving camera");
      }
      m.ok = true;
    } catch (e) {
      m.ok = false; m.error = String((e && e.message) || e).slice(0, 160);
    }
    m.ms = Date.now() - t0m;
    return m;
  }

  // menu-full: PLAYER PACE (LoadingScreen.isAutomation honours ?fullIntro=1) —
  // the garage drive-out and the flyby a harness otherwise skips.
  const bootUrl = new URL(`http://127.0.0.1:${port}/index.html`);
  if (!garageCapture) bootUrl.searchParams.set("gfxdebug", "1");
  if (entry === "menu-full") bootUrl.searchParams.set("fullIntro", "1");
  if (labs.selected.length) bootUrl.searchParams.set("lab", labs.selected.join(","));
  await page.goto(bootUrl.href, { waitUntil: "domcontentloaded", timeout: 120000 });
  checkpoint("navigated");
  // 120 s. This was once raised to 300 s on the theory that windows-latest was
  // "a software rasteriser that is ALSO a slow disk" — it was not. ROOT was
  // computed with a Windows-broken idiom, so the server 404'd index.html and
  // the page could never boot at ANY timeout; the raise turned a 2-minute
  // failure into a 5-minute one and taught nothing. Widening a tolerance to
  // make something pass is forbidden outright (AGENTS.md); this is the revert.
  await page.waitForFunction(() => window.__apex != null, null,
    { polling: 100, timeout: Number(flag("--boot-timeout", 120000)) });
  if (labs.selected.length) {
    const resolved = await page.evaluate(() => {
      if (typeof GLX === "undefined" || GLX.__tlx?.renderer?.backend?.isWebGPUBackend !== true) return null;
      return (new URLSearchParams(location.search).get("lab") || "").split(",").filter(Boolean);
    });
    if (resolved?.join(",") !== labs.selected.join(",")) {
      out.labs.state = resolved == null ? "TLX WebGPU did not bind" : "lab query changed during boot";
      throw new Error(out.labs.state);
    }
    out.labs = { ...out.labs, resolved, state: "TLX WebGPU URL" };
    log("labs=" + resolved.join(","));
  }
  checkpoint("booted");
  out.adapter = await page.evaluate(async () => {
    if (!navigator.gpu) return { hasGpu: false };
    try {
      const a = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
      const i = (a && a.info) || {};
      return { hasGpu: true, vendor: i.vendor, architecture: i.architecture, description: i.description };
    } catch (e) { return { hasGpu: true, error: String((e && e.message) || e) }; }
  });
  // THE CAMERA, before race() (hunt 4 H5). camera() persists apex26.camMode,
  // which race entry then reads; an unknown id returns false and is NAMED.
  out.cam = await bounded(() => page.evaluate((c) => {
    const A = window.__apex;
    const now = () => { try { return A.camera().mode; } catch (_) { return null; } };
    if (c == null) return { asked: null, set: now() };
    let r = false;
    try { r = A.camera(c); } catch (e) { return { asked: c, set: now(), error: String((e && e.message) || e).slice(0, 100) }; }
    return r ? { asked: c, set: r.mode } : { asked: c, set: now(), error: "not a CamModes id: " + c };
  }, cam), 10000, "camera");

  // race() and park() were the last unbounded evaluates. A renderer that
  // wedges DURING the track load hangs them forever, and then the beats below
  // — the whole diagnosis — never run at all.
  // TIME OF DAY IS A BUILD INPUT, NOT A RENDER ONE — which is what census 153
  // established, by printing the gate instead of leaving it to be inferred:
  //
  //   LAMP BRANCH DID NOT RUN — 0 lamp draws vs 312 plain;
  //   perChunkLights=0 allLights=-1
  //
  // allLights null means the track carries no baked lamps at all. Lamps are
  // baked when the track is BUILT, and this called race(t) with no time of day,
  // so no clock setting afterwards can add them. The --clock work of the
  // previous commit pins the SKY, and pinning the sky at 02:00 over a track
  // built without lamps is a dark scene with nothing to light it — which is why
  // the night leg looked exactly like noon.
  const tod = flag("--tod", "");
  if (entry === "api") {
    out.raceCall = await bounded(() => page.evaluate((args) => {
      window.__apexMark("raceCall");
      return window.__apex.race(...args);   // tools/lib/census-entry.mjs raceArgs
    }, raceArgs(track, tod, weather)), 60000, "race");
  } else {
    out.menu = await enterViaMenu(tod);
    checkpoint("menu-entry", { menu: out.menu });
    if (garageCapture && !out.menu.ok) throw new Error("Garage capture failed: " + out.menu.error);
  }
  out.timeOfDay = tod || "(default)";
  out.weather = weather || "(default)";
  checkpoint("race-called");
  // 300 s was a guess made against a software rasteriser; on a real GPU the
  // load is seconds, so a long wait here only delays the beats that carry the
  // answer. Fail fast and let the beat trace speak.
  out.trackReady = await bounded(
    () => page.waitForFunction(() => window.__apex.info().track != null, null,
      { polling: 100, timeout: 120000 }), 130000, "track-ready");
  checkpoint("track-ready");
  await bounded(() => page.evaluate(() => window.__apexMark("trackReady")), 10000, "mark-track-ready");
  // THE PACK SCENE (--ls apex26.gcScene=pack). The owner's report: TLX lags at
  // the start "with other cars being rendered" and recovers once the car leads.
  // park(0.1) puts the player alone, so no leg ever measured the field in view.
  // Here the race starts with the player at the back of the grid, the field is
  // FROZEN in place (rendering continues), and two windows are sampled from
  // raw rAF intervals: NEAR (all rivals in view, chase cam) and FAR (the player
  // jumped half a lap away from the same frozen field). The difference is the
  // per-rival render cost on this GPU. The governor's scale/tier ride along so
  // an automatic resolution shed cannot hide it.
  if (extraLs.some((kv) => /^apex26\.gcScene=("?)pack\1$/.test(kv))) {
    const sample = (label, ms) => bounded(() => page.evaluate(async ([label, ms]) => {
      const A = window.__apex, d = [], sampler = window.__gpuFrameSampler;
      sampler.start();
      const tl = (typeof GLX !== "undefined" && GLX) ? GLX.__tlx : null; const m0 = tl && tl.memState ? tl.memState() : null;
      await new Promise((res) => { let last = performance.now(); const t0 = last;
        const f = (t) => { d.push(t - last); last = t; if (t - t0 < ms) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
      d.sort((x, y) => x - y);
      const q = (p) => +d[Math.min(d.length - 1, Math.floor(p * d.length))].toFixed(1);
      let g = null; try { g = A.renderScale(); } catch (_) { /* absent */ }
      const t = (typeof GLX !== "undefined" && GLX) ? GLX.__tlx : null; const m = t && t.memState ? t.memState() : null;
      const gpuSample = sampler.sample();
      return { label, frames: d.length, mean: +(d.reduce((a, b) => a + b, 0) / Math.max(1, d.length)).toFixed(1),
        p50: q(0.5), p95: q(0.95), max: +d[d.length - 1].toFixed(1), draws: m ? m.draws : null,
        // three's info.render.calls is cumulative here: the delta over the
        // window divided by the frames is draw calls PER FRAME.
        callsPerFrame: m && m0 && m.calls != null && m0.calls != null ? Math.round((m.calls - m0.calls) / Math.max(1, d.length)) : null,
        pool: m ? m.pool : null,
        gpuMs: gpuSample.ms > 0 ? +gpuSample.ms.toFixed(2) : null,
        gpuSample: gpuSample.source === "three-render-frame" ? gpuSample : undefined, scale: g ? g.scale : null, tier: g ? g.tier : null };
    }, [label, ms]), ms + 30000, "pack-" + label).catch((e) => ({ label, error: String((e && e.message) || e).slice(0, 120) }));
    out.pack = { note: "player at the back of the frozen grid (near) vs half a lap away (far)" };
    out.pack.setup = await bounded(() => page.evaluate(async () => {
      const A = window.__apex; A.camera("chase");
      // Same quality for both windows: floor the tier at 1 (where the governor
      // took the first run's FAR window on its own) and stop resolution scaling.
      try { PerfGov.setUserTier(1); PerfGov.setAutoRes(false); } catch (_) { /* older build */ }
      A.go();
      // Wait out the lights AND TLX's warm, so the NEAR window measures the
      // field, not the compile stalls of the first seconds.
      const t0 = performance.now();
      while (performance.now() - t0 < 45000) {
        const i = A.info(); const t = (typeof GLX !== "undefined" && GLX) ? GLX.__tlx : null;
        if (i && i.state === "race" && !(t && t.warming && t.warming())) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      await new Promise((r) => setTimeout(r, 1500));
      A.freeze(true); A.snapCam && A.snapCam();
      return { cam: A.camera().mode, waitedMs: Math.round(performance.now() - t0) };
    }), 60000, "pack-setup").catch((e) => ({ error: String((e && e.message) || e).slice(0, 120) }));
    await new Promise((r) => setTimeout(r, 2000));
    out.pack.near = await sample("near", 6000);
    await bounded(() => page.evaluate(() => { const A = window.__apex; A.freeze(false); A.jump(0.5, 60, 0); A.freeze(true); A.snapCam && A.snapCam(); }), 20000, "pack-jump").catch(() => null);
    await new Promise((r) => setTimeout(r, 2000));
    out.pack.far = await sample("far", 6000);
    checkpoint("pack", out.pack);
    console.log("PACK " + JSON.stringify(out.pack));
    await bounded(() => page.evaluate(() => window.__apex.freeze(false)), 10000, "pack-unfreeze").catch(() => null);
  }
  out.parkCall = await bounded(() => page.evaluate(() => { window.__apexMark("parked"); return window.__apex.park(0.1); }), 60000, "park");
  // WHAT IS THE FRAME BOUND BY. The one question that decides whether "render
  // only what we can see" is the right lever: occlusion culling removes
  // fragments, vertices and draw calls together, so it pays hugely on a
  // fragment-bound frame and modestly on a draw-call-bound one. The census
  // rejected it once on the argument that the frame cost is draw calls and
  // uploads — an argument, never a measurement. gpuTimer() is the measurement,
  // and pinning apex26.resMode across two runs is the A/B: GPU time that
  // scales with pixel count is fragment-bound.
  out.gpuTimerStart = await bounded(() => page.evaluate(() => window.__apex.gpuTimer(true)), 20000, "gpu-timer-on");
  checkpoint("racing", { track });
  // THE RACE GATE. park() sits the car at the lights and the TLX program warm
  // holds the whole loop (game.js tickBody returns while gfx.warming()) — 10 to
  // 15 s on macos-latest, measured across census 200-207 — so a window armed
  // here timed the lights and 0-5 s of a parked race, whatever it reported.
  // Wait for state "race" with no warm pending, then drive, THEN arm.
  const _gateT0 = Date.now();
  out.race = { beats, drive, reached: false };
  try {
    // tools/lib/census-entry.mjs raceGate: race state, nothing compiling, and
    // the entry's TLX warm finished — only when race entry ASKED for one
    // (warm:request). No warm requested (pack gate, skipped-menu, noop) passes
    // on !warming instead of waiting for a warm.done that never comes (hunt 5 E).
    await page.waitForFunction(raceGate, null, { polling: 100, timeout: Number(flag("--race-timeout", 90000)) });
    out.race.reached = true;
  } catch (e) {
    out.race.note = "RACE NOT REACHED: " + String((e && e.message) || e).slice(0, 100);
  }
  out.race.gateMs = Date.now() - _gateT0;
  // WHICH WARM THIS ENTRY ASKED FOR (hunt 5 E): RaceEntryProfile's warm mark
  // (warm:request | warm:skipped-menu | warm:noop | null = requestWarm never
  // ran, e.g. the pack gate) — copied to raceEntry below.
  const _gate = await bounded(() => page.evaluate(() => {
    const g = window.__raceGate || {};
    return { warmMark: g.warmMark != null ? g.warmMark : null, warmRequested: g.warmRequested === true, profiled: !!g.profiled };
  }), 10000, "gate-read");
  out.race.warmMark = _gate && !_gate.error ? _gate.warmMark : null;
  out.race.warmRequested = _gate && !_gate.error ? _gate.warmRequested : null;
  // The warm's own timeline (tlx.js memState().warm): how long the lights held
  // for a player on this GPU, by stage. Absent on GLX/WGX, which have no warm.
  out.race.warm = await bounded(() => page.evaluate(() => {
    const t = (typeof GLX !== "undefined" && GLX) ? GLX.__tlx : null;
    const m = t && t.memState ? t.memState() : null;
    return m && m.warm ? m.warm : null;
  }), 10000, "warm-read").catch(() => null);
  // THE RACE-ENTRY MARKS (hunt 4 B-F3.3). raceProfile() below keeps the legs as
  // durations only, so hunter B could name warmCarAssets' 1.1-2.1 s tasks from
  // timing alone. Save the whole snapshot — legs, marks (ms from the window's
  // begin) — with the window origin on the page clock: the snapshot's own
  // winT0 (raceEntryOrigin above; #11017). analyseRaceEntrySpans (below,
  // with the gaps) then names the span each long task and rAF gap fell in.
  // Read here, after the race gate: the window has ended (present:ready + 2
  // frames) and nothing later in this run begins another.
  const _rep = await bounded(() => page.evaluate(() => {
    const A = window.__apex;
    if (!A || typeof A.raceEntryProfile !== "function") return { note: "no __apex.raceEntryProfile — this build predates it" };
    const a = performance.now(); const s = A.raceEntryProfile(); const b = performance.now();
    if (!s) return { note: "raceEntryProfile() returned null — RaceEntryProfile is not loaded" };
    return { s: { supported: s.supported, armed: s.armed, windowMs: s.windowMs, winT0: s.winT0, blockMs: s.blockMs,
      maxBlockMs: s.maxBlockMs, longTasks: s.longTasks, legs: s.legs, marks: s.marks }, a, b };
  }), 10000, "race-entry-profile");
  out.raceEntryProfile = _rep && _rep.s ? raceEntryOrigin(_rep.s, _rep.a, _rep.b) : _rep;
  if (drive && out.race.reached) {
    out.race.driver = await bounded(() => page.evaluate(() => {
      if (!window.__gcDrive) return "absent";
      window.__gcDrive.start(); return "started";
    }), 10000, "drive-start").catch((e) => "failed: " + String((e && e.message) || e).slice(0, 60));
  }
  checkpoint("race-gate", out.race);
  // Poll instead of one blind sleep. The question after park() is whether the
  // page is STILL ANSWERING, and a single waitForTimeout cannot tell a healthy
  // wait from a wedged renderer — on Apple Metal both three paths went silent
  // here and the run learned nothing for twenty minutes. Each poll carries its
  // own short timeout, so the last successful beat is recorded either way.
  // TWO consecutive misses, not one. MEASURED (census 72/73/74, macos-latest):
  // a TLX leg stalls its main thread past a whole 8 s beat — webgpu answered
  // once at 16.6 s then went silent, webgl2 missed the very FIRST beat — while
  // GLX and WGX answered all fifteen 1 s apart on the same runs. Bailing on the
  // first miss ended the settle at 5-7 frames, which then reported as a slow
  // renderer (fps 4.9-9) and an env probe that never latched, and cost four
  // dispatches chasing a resolution theory that was never the cause. A stall is
  // not a death: the long pole is the TSL graph rebuild, which is why pinning
  // resMode made BOTH three legs miss (run 74) when only webgpu had before.
  // The 8 s per-beat timeout is UNCHANGED — this is not a widened tolerance,
  // it is refusing to call one slow beat a corpse, the same reason tlx.js
  // heals on HEAL_MIN_FRAMES = 2 rather than on a single transient.
  out.beats = [];
  // Arm AFTER the track build and the boot ladder: an opening stall is a
  // different report (out.raceProfile answers that one) and counting it here
  // would put one 1.4 s frame in the spike list and call the run periodic.
  // THE DEPTH-DISCARD ROW (hunt 4 A-P1): TLX post.state().depth at both ends of
  // the window, so the count is the window's own. null on GLX/WGX (no TLX post).
  const readDepth = () => bounded(() => page.evaluate(() => {
    const t = (typeof GLX !== "undefined" && GLX) ? GLX.__tlx : null;
    if (!t || typeof t.postState !== "function") return null;
    const s = t.postState();
    return s ? Object.assign({ on: s.on !== false }, s.depth || {}) : null;
  }), 10000, "depth-read");
  // GPU hunt 3: the mirror's and the TLX churn counters at BOTH ends of the armed window. The
  // backends' mirror `renders` is reset by a target re-allocation on WGX and GLX (a lifetime count
  // on TLX), so one end-of-window read cannot compare cadence across legs; the deltas can.
  const readMirChurn = () => bounded(() => page.evaluate(() => {
    const A = window.__apex;
    let m = null, c = null;
    try { m = A.mirror ? A.mirror() : null; } catch (_) { /* no mirror pass */ }
    try { const t = (typeof GLX !== "undefined" && GLX) ? GLX.__tlx : null; const s = t && t.memState ? t.memState() : null; c = s && s.churn ? Object.assign({}, s.churn) : null; } catch (_) { /* not TLX */ }
    const b = (m && m.backend) || {};
    return { drawn: m ? m.drawn : null, quality: m ? m.quality : null, renders: b.renders, glass: b.glass, allocs: b.allocs, churn: c };
  }), 10000, "mirror-churn-read").catch((e) => ({ error: String((e && e.message) || e).slice(0, 80) }));
  const _mc0 = await readMirChurn();
  const _depth0 = await readDepth();
  try { await page.evaluate(() => window.__gcHitch && window.__gcHitch.arm()); } catch (_) { /* no recorder on this leg */ }
  // WHERE THE CPU TIME GOES over the same window, by function. Census 201
  // moved every lazy pipeline compile off the main thread (createRenderPipeline
  // 26 -> 1) and the 18-25 s spikes stayed, so the stall is one step upstream
  // in the same first-draw path — node-graph codegen, per-object bind-group
  // cloning, uniform-buffer allocation, or something not yet named. Those are
  // CPU time, which V8's sampling profiler measures honestly (the heap sampler
  // was the wrong tool for garbage; this one has no such gap). And it has to
  // run HERE: the burst is scenery streaming into view as the car reaches new
  // track, and the container's car drives into the first wall, so its
  // profile is flat — 40% idle, no function above 2.3%.
  let _cpu = null, _cpuProfile = null, _cpuPageAtStart = null;
  try {
    _cpu = await page.context().newCDPSession(page);
    await _cpu.send("Profiler.enable");
    await _cpu.send("Profiler.setSamplingInterval", { interval: 500 });
    await _cpu.send("Profiler.start");
    // The clock join for the spike attribution: the page clock as the profile
    // began, within one CDP round trip (analyseSpikeCpu prints its coverage).
    _cpuPageAtStart = await page.evaluate(() => performance.now());
  } catch (e) { out.cpuProfileError = String((e && e.message) || e).slice(0, 120); _cpu = null; }
  let missed = 0;
  for (let i = 0; i < beats; i++) {
    if (out.crashed || out.browserGone) break;
    // --cam A>B (hunt 5 E): the mid-window switch, e.g. chase>cockpit — the first
    // mirrorBegin then pays an owed lazy mirror warm (memState().warm.mirrorLazy,
    // read as out.warmEnd below); `at` is the page clock, to join with the gaps.
    if (camSpec.switchTo && i === switchBeat(beats)) {
      out.camSwitch = await bounded(() => page.evaluate((c) => {
        const A = window.__apex, at = +performance.now().toFixed(1);
        let r = false;
        try { r = A.camera(c); } catch (e) { return { to: c, at, error: String((e && e.message) || e).slice(0, 100) }; }
        return r ? { to: c, at, set: r.mode } : { to: c, at, error: "not a CamModes id: " + c };
      }, camSpec.switchTo), 10000, "camera-switch");
      out.camSwitch.beat = i;
      if (out.cam && out.camSwitch.set) out.cam.switchedTo = out.camSwitch.set;
    }
    try {
      const beat = await Promise.race([
        // `f` READ info().fps, WHICH DOES NOT EXIST — so every beat of every leg
        // of every census has logged f: 0, and the one per-second time series on
        // real hardware has always been blank. The governor snapshot is where fps
        // lives (renderScale()/perf()); tier and scale come with it for free, so a
        // leg that starts at 60 and decays now shows the CURVE instead of one
        // settled number. A settled number cannot see a decay, which is exactly
        // the shape a player reports as "fine for a few seconds, then not".
        page.evaluate(() => {
          const A = window.__apex; let g = null;
          try { g = A && A.renderScale && A.renderScale(); } catch (_) { /* pre-boot */ }
          const gpuSample = window.__gpuFrameSampler?.sample();
          // THE ~1 Hz GL ERROR DRAIN (hunt 4 I2): one getError() round per
          // beat instead of one per present. Sticky flags make this lossless
          // for the gate; null where the bound backend has no GL context.
          let ge = null;
          try { ge = (typeof GLX !== "undefined" && GLX && typeof GLX.drainGpuErrors === "function") ? GLX.drainGpuErrors() : null; } catch (_) { /* not GLX */ }
          return {
            ge,
            t: (A && A.info && A.info().track) || null,
            f: g && g.fps != null ? Math.round(g.fps) : 0,
            ms: g && g.floorMs != null ? +(+g.floorMs).toFixed(1) : null,
            ti: g ? g.tier : null,
            sc: g && g.scale != null ? +(+g.scale).toFixed(2) : null,
            gms: gpuSample?.ms > 0 ? +gpuSample.ms.toFixed(2) : null,
            gpuSample: gpuSample?.source === "three-render-frame" ? gpuSample : undefined,
            // TLX uniform-buffer census (tlx.js memState): how many uniform
            // buffers three holds and how many KB — the shared frame block
            // (apex26.tlxSharedUniforms) is a structural count change, so this
            // is the one census number that does not need a quiet runner.
            ubo: (() => { try { const t = (typeof GLX !== "undefined" && GLX) ? GLX.__tlx : null; const m = t && t.memState ? t.memState() : null;
              return m && m.rUbo != null ? { n: m.rUbo, kb: m.rUboKB, ver: m.groupVer, pms: m.presentMs, dr: m.draws } : null; } catch (_) { return null; } })(),
            // Programs and materials as the car drives: three's program count is
            // the lazy-program tally of the window, and matMiss/matEvict say
            // whether tlx.js is minting materials (MAT_CACHE_CAP evictions
            // re-mint a material and so a program). The container measured
            // this parked; the driven window is where it can move.
            // #4710 item 2: the mirror target's allocation count and size at every beat, so a re-allocation has a beat
            // and a size change beside it (analyseMirrorAllocs).
            mir: (() => { try { const m = A && A.mirror ? A.mirror() : null, b = (m && m.backend) || null; return b ? { allocs: b.allocs, w: b.w, h: b.h, mips: b.mips, q: m.quality } : null; } catch (_) { return null; } })(),
            mm: (() => { try { const t = (typeof GLX !== "undefined" && GLX) ? GLX.__tlx : null; const m = t && t.memState ? t.memState() : null;
              return m ? { progs: m.progs, mats: m.mats, pool: m.pool, hit: m.matHit, miss: m.matMiss, evict: m.matEvict, keys: m.matMissKeys || null } : null; } catch (_) { return null; } })(),
            // THE HITCH SIGNATURE. p99 against p50 over the last 2048 frames:
            // a healthy p50 beside a p99 several times larger IS a spike train,
            // and no settled average can show it. `open` carries the worst
            // single frame of the race's first 600 for the opening-stall
            // question, which is a different report.
            ft: (() => { try { const q = g && g.frameTimes; return q ? { p50: +(+q.p50).toFixed(1), p95: +(+q.p95).toFixed(1), p99: +(+q.p99).toFixed(1), max: +(+q.maxMs).toFixed(1), n: q.frames } : null; } catch (_) { return null; } })(),
            open: (() => { try { const o = g && g.open; return o ? { maxMs: +(+o.maxMs).toFixed(1), slow: o.slow, frames: o.frames } : null; } catch (_) { return null; } })(),
          };
        }),
        new Promise((_, rj) => setTimeout(() => rj(new Error("beat timeout")), 8000)),
      ]);
      out.beats.push({ s: +((Date.now() - t0) / 1000).toFixed(1), ...beat });
      missed = 0;
    } catch (e) {
      missed++;
      out.beats.push({ s: +((Date.now() - t0) / 1000).toFixed(1), missed,
                       dead: String((e && e.message) || e).slice(0, 80) });
      if (missed >= 2) { checkpoint("page-stopped-answering"); break; }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  // The driven window ends with the last beat (hunt 4 I4).
  await bounded(() => page.evaluate(() => window.__gcHitch && window.__gcHitch.disarm()), 10000, "disarm");
  const _depth1 = await readDepth();
  const _mc1 = await readMirChurn();
  // WHICH CAMERA THE WINDOW DROVE, and the mirror it left (hunt 4 H5): the
  // director or a cut could have moved it, and mipFull says whether the
  // cockpit glass latched the full chain. backend fields per gfx.mirrorState().
  const _camEnd = await bounded(() => page.evaluate(() => {
    const A = window.__apex;
    let mode = null, m = null;
    try { mode = A.camera().mode; } catch (_) { /* no camera hook */ }
    try { m = A.mirror ? A.mirror() : null; } catch (_) { /* no mirror pass */ }
    const b = (m && m.backend) || {};
    const pick = (o, ks) => { const r = {}; for (const k of ks) if (o[k] !== undefined) r[k] = o[k]; return r; };
    return { mode, mirror: m ? { ...pick(m, ["mode", "shown", "cam", "drawn"]),
      backend: pick(b, ["ready", "renders", "glass", "w", "h", "mips", "mipCap", "mipFull", "glassLod"]) } : null };
  }), 10000, "camera-end");
  if (out.cam) out.cam.atWindowEnd = _camEnd && !_camEnd.error ? _camEnd.mode : null;
  out.mirror = _camEnd && !_camEnd.error ? _camEnd.mirror : { note: "mirror read failed: " + ((_camEnd && _camEnd.error) || "?") };
  // THE WARM TIMELINE AFTER THE WINDOW (hunt 5 E). out.race.warm is read at the
  // race gate, before any camera switch; a lazy mirror warm (mirrorDeferred at
  // entry, mirrorLazy {ms, drawn, ok} once a mirror view asked for it) lands
  // later, so read tlx.js memState().warm again here. null on GLX/WGX.
  out.warmEnd = await bounded(() => page.evaluate(() => {
    const t = (typeof GLX !== "undefined" && GLX) ? GLX.__tlx : null;
    const m = t && t.memState ? t.memState() : null;
    return m && m.warm ? m.warm : null;
  }), 10000, "warm-end-read");
  if (_cpu) {
    try { const { profile } = await _cpu.send("Profiler.stop"); _cpuProfile = profile; out.cpu = analyseCpu(profile, 24); }
    catch (e) { out.cpu = { note: "profile stop failed: " + String((e && e.message) || e).slice(0, 120) }; }
  } else {
    out.cpu = { note: "no CPU profile: " + (out.cpuProfileError || "CDP unavailable") };
  }
  // The driver stops HERE, before the A/B phases below pin the clock and
  // freeze the sim; stop() also clears the input override it held.
  if (out.race && out.race.driver === "started") {
    out.race.driven = await bounded(() => page.evaluate(() => {
      const d = window.__gcDrive; if (!d) return null;
      const st = d.stats(); d.stop(); return st;
    }), 10000, "drive-stop").catch((e) => ({ error: String((e && e.message) || e).slice(0, 80) }));
  }
  // THE PERIOD OF THE TAIL, from the raw per-callback series rather than from
  // aggregated per-beat percentiles. bounded() because a leg whose renderer
  // crashed leaves every later evaluate hanging for ever.
  let _loaf = { note: "hitch read failed before the LoAF series" };
  out.hitch = await bounded(async () => {
    const d = await page.evaluate(() => (window.__gcHitch ? window.__gcHitch.dump() : null));
    // READ THE WINDOW, NOT THE GOVERNOR'S END STATE (hunt 4 I4): frames, fps
    // and frame-interval percentiles over the driven window only.
    out.window = d ? analyseWindow(d.win, d.gameFrameT || [], (d.dur || []).length) : { note: "no recorder on this leg" };    // THE GAPS: every rAF interval >= 500 ms since page load, keyed to the
    // work of the step before it (hunt 4 §A gap ii), whether or not armed.
    out.gapWork = d ? analyseGapWork(d.gaps || [], { marks: d.marks, win: d.win, longTasks: d.longTasks })
      : { note: "no recorder on this leg" };
    // THE SAME GAPS AND LONG TASKS, NAMED BY RACE-ENTRY SPAN (hunt 4 B-F3.3).
    out.raceEntrySpans = d ? analyseRaceEntrySpans({ rep: out.raceEntryProfile, warm: out.race && out.race.warm,
      censusMarks: d.marks, gaps: d.gaps || [], longTasks: d.longTasks || [], win: d.win }) : { note: "no recorder on this leg" };
    // ...AND THE LONG ANIMATION FRAMES, with script attribution (hunt 5 E);
    // written as raceEntry.loaf below, beside the longtask window it explains.
    _loaf = d ? analyseRaceEntryLoaf({ loaf: d.loaf, supported: d.loafObserver, rep: out.raceEntryProfile,
      warm: out.race && out.race.warm, censusMarks: d.marks, win: d.win }) : { note: "no recorder on this leg" };
    if (!d || !d.dur || d.dur.length < 30) return { note: "no rAF series — the recorder never armed, or the leg drew too few frames" };
    const a = analyse(d.t0, d.dur);
    // The pass census rides the same series: same frames, same window, so
    // "wide frames cost Nx" compares like with like.
    out.passes = analysePasses(d.passes || [], d.t0 || [], d.dur || [], a.spikeThresholdMs);
    // Absent, never zero: a leg whose prototypes could not be wrapped has not
    // proved that nothing compiled.
    out.gpuWork = (d.work && d.work.length) ? Object.fromEntries(d.work)
      : { note: "no resource calls observed — wrapping failed, or this leg creates none" };
    out.compileStacks = d.stacks || [];
    // Per-frame upload sites (perf hunt 6): n and KB over the armed window, divide by window.frames for /f.
    out.uploads = d.uploads || [];
    out.passKinds = analysePassKinds(d.passSig || [], d.passes || []);
    out.passOps = analysePassOps(d.opsSig, d.submits, d.commandBuffers, d.submitWallMs);
    if (out.passOps.rows && out.gpuTimerStart?.on) {
      out.passOps.submitNote = "GPU timing was enabled at entry; timestamp resolution can submit a command buffer.";
    }
    out.uploadsSummary = analyseUploads(out.uploads, out.window && out.window.frames);
    out.mirrorWindow = analyseMirrorChurn(_mc0, _mc1, out.window && out.window.frames);
    // GPU hunt 3: writeBuffer per frame by buffer group, every call counted (not sampled).
    { const f = out.window && out.window.frames;
      out.uploadGroups = f > 0 && d.uploadGroups ? d.uploadGroups.map((r) => ({ group: r.group, nPerFrame: +(r.n / f).toFixed(2), kbPerFrame: +(r.kb / f).toFixed(3), sizes: r.sizes }))
        : { note: "no writeBuffer groups recorded" };
      // #4783 rows 4 and 6: draws a frame (the bound on object-group writes) and the depth-target inventory.
      out.draws = f > 0 && d.draws > 0 ? { total: d.draws, perFrame: +(d.draws / f).toFixed(2) } : { note: "no WebGPU draw count on this leg" };
      out.depthTargets = analyseDepthTargets(d.depthTargets, f);
      out.mirrorAllocs = analyseMirrorAllocs(out.beats); }
    // #4783 row 3 / #4710: requested WebGPU bytes by format at the end of the window, and who created what inside it.
    try {
      out.gpuMem = await bounded(() => page.evaluate(gpuMemSnapshot, 60), 10000, "gpu-mem-read");
      out.createAttribution = createAttribution(out.gpuMem, out.window && out.window.frames);
    } catch (e) { out.gpuMem = null; out.createAttribution = { note: "gpu-mem read failed: " + String((e && e.message) || e).slice(0, 80) }; }
    // WHAT IS INSIDE THE SPIKES: the profile joined to the frames at or over
    // 100 ms (the ones a player feels), and the resource calls those frames
    // made against the rest.
    out.spikeCpu = analyseSpikeCpu(_cpuProfile, d.t0, d.dur, 100, _cpuPageAtStart);
    out.spikeWork = analyseSpikeWork(d.workFrames || [], d.dur, 100);
    out.spikePasses = analyseSpikePassKinds(d.passSig || [], d.dur, 100);
    return a;
  }, 30000, "hitch-series").catch((e) => ({ note: "hitch read failed: " + String((e && e.message) || e).slice(0, 80) }));
  // Outside the hitch read, so a failed series still leaves the depth row.
  out.depth = analyseDepthDiscard(_depth0, _depth1, out.window && out.window.frames);
  checkpoint("settled");

  // THE RACE-ENTRY WINDOW: race() called -> the track is there. Everything the
  // multithreading plan calls "race entry" happens inside it.
  //
  // `longestBlockMs` is the plan condition 1 verbatim — CONTIGUOUS block, not
  // the sum, because a worker overlaps a freeze and does nothing for a window
  // that is already yielding. `otherBlockMs` is condition 3: main-thread work
  // in the same window that a moved build could overlap WITH. Condition 2
  // (build vs upload back-pressure) is NOT answered here and must not be
  // guessed from these numbers; it needs per-subsystem attribution that does
  // not exist yet.
  out.raceEntry = await bounded(() => page.evaluate(() => {
    const marks = window.__apexMarks || {}, tasks = window.__apexLongTasks || [];
    const r = { supported: window.__apexLongTaskObserver === true, marks, longTasksSeen: tasks.length };
    if (!r.supported) { r.note = "no longtask PerformanceObserver in this browser — nothing was measured"; return r; }
    const a = marks.raceCall, b = marks.trackReady;
    if (a == null || b == null) { r.note = "the window never closed (race or track-ready did not mark)"; return r; }
    const win = tasks.filter((t) => t[0] + t[1] > a && t[0] < b);
    const dur = win.map((t) => t[1]);
    const total = dur.reduce((x, y) => x + y, 0), longest = dur.length ? Math.max.apply(null, dur) : 0;
    r.entryMs = +(b - a).toFixed(1);
    r.blockMs = +total.toFixed(1);
    r.longestBlockMs = +longest.toFixed(1);
    r.otherBlockMs = +(total - longest).toFixed(1);
    r.tasks = win.length;
    r.longest5 = win.slice().sort((x, y) => y[1] - x[1]).slice(0, 5).map((t) => ({ at: t[0], ms: t[1] }));
    return r;
  }), 20000, "race-entry");
  if (out.raceEntry && typeof out.raceEntry === "object") {
    out.raceEntry.loaf = _loaf;
    out.raceEntry.warmRequested = out.race ? out.race.warmRequested : null;
    out.raceEntry.warmMark = out.race ? out.race.warmMark : null;
  }
  // WHICH JavaScript. The window above says the block is main-thread JS; this
  // says which phase of the build it is, which is the half of condition 2 the
  // hardware-vs-software comparison cannot reach.
  out.buildProfile = await bounded(() => page.evaluate(() => {
    const p = window.__apex && window.__apex.buildProfile && window.__apex.buildProfile();
    if (!p || !p.length) return { note: "no buildProfile — this build predates it, or the track never built" };
    const legacyWorker = p.some(r => r.k === "off" && !r.thread);
    const additive = p.filter(r => r.additive !== false && (!legacyWorker || r.k === "off"));
    const sum = rows => rows.reduce((a, r) => a + (Number.isFinite(r.ms) ? r.ms : 0), 0);
    const main = additive.filter(r => r.thread !== "worker" && r.k !== "off");
    const worker = additive.filter(r => r.thread === "worker" || r.k === "off");
    const mainCpu = sum(main), geo = sum(main.filter(r => r.k === "geo"));
    const rounded = n => +n.toFixed(1);
    const top = additive.slice().sort((a, b) => b.ms - a.ms).slice(0, 4).map(r => `${r.n}/${r.k}=${r.ms}`);
    return { totalMs: rounded(sum(additive)), mainCpuMs: legacyWorker ? null : rounded(mainCpu),
      workerCpuMs: rounded(sum(worker)), workerPrepareMs: rounded(sum(worker.filter(r => r.k === "prepare"))),
      mainPrepareMs: rounded(sum(main.filter(r => r.k === "prepare"))), gpuWaitMs: null,
      geoMs: rounded(geo), upMs: rounded(sum(main.filter(r => r.k === "up"))),
      geoShare: mainCpu ? +(geo / mainCpu).toFixed(3) : null, top, rows: p,
      attribution: legacyWorker ? "legacy worker profile omits main replay CPU" : "CPU phases; GPU wait is not measured" };
  }), 20000, "build-profile");
  // ONE LEVEL OUT. buildProfile says which part of the BUILD costs; this says
  // whether the build is the part of RACE ENTRY that costs at all. On real
  // hardware it is 23 % of the block, so the rest of this list is where the
  // freeze actually lives.
  out.raceProfile = await bounded(() => page.evaluate(() => {
    const p = window.__apex && window.__apex.raceProfile && window.__apex.raceProfile();
    if (!p || !p.length) return { note: "no raceProfile — this build predates it, or startRace never ran" };
    const total = p.reduce((a, b) => a + b.ms, 0);
    return { totalMs: +total.toFixed(1),
      top: p.slice().sort((a, b) => b.ms - a.ms).slice(0, 4).map((r) => `${r.n}=${r.ms}`), rows: p };
  }), 20000, "race-profile");
  // Median rather than mean: one stalled beat is not the frame cost.
  // Worst tail across the run: the LAST beat's ring covers the most frames,
  // and the max over beats catches a spike that a later quiet stretch would
  // otherwise average away.
  const _ft = out.beats.map((b) => b.ft).filter(Boolean);
  out.frameTail = _ft.length
    ? { p50: _ft[_ft.length - 1].p50,
        p95: Math.max(..._ft.map((x) => x.p95)),
        p99: Math.max(..._ft.map((x) => x.p99)),
        max: Math.max(..._ft.map((x) => x.max)),
        // The ratio is the call: a spike train has a healthy p50 and a p99
        // several times it. Constant slowness moves both together.
        p99OverP50: +(Math.max(..._ft.map((x) => x.p99)) / Math.max(0.1, _ft[_ft.length - 1].p50)).toFixed(1),
        beats: _ft.length }
    : { note: "no frameTimes — this build predates the ring on renderScale()" };
  const _g = out.beats.map((b) => b.gms).filter((x) => x != null).sort((a, b) => a - b);
  const _sc = out.beats.map((b) => b.sc).filter((x) => x != null);
  out.gpuFrame = _g.length
    ? { medianMs: _g[Math.floor(_g.length / 2)], samples: _g.length,
        scale: _sc.length ? _sc[_sc.length - 1] : null,
        canvas: await bounded(() => page.evaluate(() => { const c = document.getElementById("game"); return c ? { w: c.width, h: c.height } : null; }), 10000, "canvas") }
    : { note: "no GPU timer samples — EXT_disjoint_timer_query_webgl2 absent or no result landed" };
  const _fresh = out.beats.map((b) => b.gpuSample).filter(Boolean);
  if (_fresh.length) {
    out.gpuFrame.source = "three-render-frame";
    out.gpuFrame.samples ??= 0;
    out.gpuFrame.states = Object.fromEntries([...new Set(_fresh.map((s) => s.state))]
      .map((state) => [state, _fresh.filter((s) => s.state === state).length]));
    if (!_g.length) out.gpuFrame.note = "no fresh TLX WebGPU timestamps in the driven window";
  }
  // OCCLUSION CULLING, counted not timed. A renderer unit test is not evidence
  // that a GL pass runs (AGENTS.md); this is the live boot that says whether
  // the queries link, issue and come back with a sane answer on real hardware.
  out.occlusion = await bounded(() => page.evaluate(() => {
    const A = window.__apex;
    if (!A || !A.occlusionCull) return { note: "no occlusionCull hook — this build predates it" };
    try { return A.occlusionCull(); } catch (e) { return { error: String(e && e.message) }; }
  }), 20000, "occlusion");
  // THE IN-RUN A/B — the only honest way to compare two flag states.
  //
  // Runs 131-136 compared occlusion on against off across SEPARATE census runs
  // and the comparison was worthless twice over: different commits (a merge of
  // another session landed between them) and cloud drift, which this repo has
  // already recorded as a Metal-CI flake. Same commit, same runner, same parked
  // camera, seconds apart, and the render clock PINNED so sky and cloud cannot
  // move — then the difference is the flag or it is nothing.
  //
  // Two answers, because the counted oracle answers neither: does it cost less
  // GPU TIME, and does it change the IMAGE. A per-pixel diff is what "no hole
  // in the world" actually needs; a whole-frame mean luma can hide a hole.
  const shotBase = flag("--shot", null);
  // ONE A/B, RUN PER FEATURE. There are two levers now and they pull opposite
  // ways — occlusion removes vertices and adds draw calls, multi-draw removes
  // draw calls and touches nothing else — so each needs its own three captures
  // and its own noise floor. Parameterising beats copying: a second copy of
  // this block would drift from the first exactly where it matters.
  // WHICH CLOCK THE A/B RUNS AT, and it decides which draw path is measured.
  //
  // Census 146 found this the hard way: the A/B pinned 12:00, at noon there are
  // no lamps, so `perChunk` is false and every hardware A/B this project has
  // taken measured the PLAIN branch. The per-chunk lamp branch — the one that
  // ships live at night, the one vegas exists to exercise, the one the grouping
  // fix rewrote — had never been measured at all. The giveaway was a counted
  // row that did not print: perChunkDraws was 0.
  //
  // So the hour is a parameter. 12 keeps every earlier run comparable; 2 is
  // night, where the lamps are up and the branch under test actually runs.
  const abClock = +flag("--clock", "12");
  let postSubmitDeadline;
  const probeFeature = async (name, value) => {
    if (name === "postSubmit") postSubmitDeadline?.throwIfAborted();
    return page.evaluate(([feature, setting]) => {
      if (feature === "postSubmit") {
        const t = GLX.__tlx;
        if (!t?.renderer?.backend?.isWebGPUBackend || typeof t.postSubmit !== "function") return { supported: false };
        return { supported: true, enabled: t.postSubmit(setting) };
      }
      const api = feature === "mirrorRoadCull" ? GLX : window.__apex;
      return typeof api?.[feature] === "function" ? api[feature](setting) : { supported: false };
    }, [name, value]);
  };
  // Resolving timestamp queries submits its own command buffer. Keep the
  // queue census separate from the timed windows and let pending queries drain.
  const countPostSubmits = async () => {
    const rows = await page.evaluate(async () => {
      const A = window.__apex, t = GLX.__tlx, h = window.__gcHitch;
      const next = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const timerWasOn = A.gpuTimer().on;
      try {
        A.gpuTimer(false);
        for (let i = 0; i < 12; i++) await next();
        const before = t.backendState();
        const post = t.postState();
        h.arm();
        for (let i = 0; i < 120; i++) await next();
        h.disarm();
        const d = h.dump(), after = t.backendState();
        return { presentAttempts: after.presents - before.presents, timerOn: A.gpuTimer().on,
          gpuErrors: after.gpuErrors - before.gpuErrors, softAdapter: before.softAdapter, softBlit: before.softBlit,
          blocks: post.blocks, target: post.targets, submitHold: t.postState().submitHold, tier: A.govHold().tier, scale: A.renderScale({ lite: true }).scale,
          passOps: d.opsSig, submits: d.submits, commandBuffers: d.commandBuffers, submitWallMs: d.submitWallMs };
      } finally {
        h.disarm();
        A.gpuTimer(timerWasOn);
      }
    });
    const { passOps, submits, commandBuffers, submitWallMs, ...receipt } = rows;
    const stats = analysePassOps(passOps, submits, commandBuffers, submitWallMs);
    return { ...receipt, ...stats,
      callsPerRenderCallback: stats.totalSubmits != null ? stats.totalSubmits / stats.frames : null,
      buffersPerRenderCallback: stats.totalCommandBuffers != null ? stats.totalCommandBuffers / stats.frames : null };
  };
  const abFor = (feature) => async () => {
    const A = { feature, clock: abClock };
    const captures = {};
    const has = await page.evaluate(() => !!window.__apex?.gpuTimer);
    if (!has) return { note: "no " + feature + "/gpuTimer hooks" };
    // NOTHING TO A/B (hunt 4 I4). Both features are GLX-only: WGX and the two
    // three.js legs report supported:false, yet each still spent three
    // captures and 40 interleaved samples per feature with the sim frozen —
    // frames that then sat in the governor ring the end snapshot reads.
    const st0 = await probeFeature(feature);
    if (st0 && st0.supported === false) {
      return { feature, skipped: true, stats: st0, note: feature + " reports supported:false on this backend — A/B skipped" };
    }
    // Pin the clock FIRST: everything below depends on the two captures being
    // the same instant of weather.
    A.clockPinned = await page.evaluate((h) => {
      try { window.__apex.renderClock(h, true); return true; } catch (_) { return false; }
    }, abClock);
    // AND FREEZE THE SIMULATION. Pinning the render clock stops sky and cloud;
    // it does NOT stop the AI field, which keeps driving between captures. Run
    // 138 measured that cost: the three legs where occlusion does nothing still
    // diffed at 0.088 %, 0.271 % and 7.533 % against their own second capture,
    // purely from cars moving — so the instrument could not resolve anything
    // smaller than the traffic.
    A.simFrozen = await page.evaluate(() => {
      try { return window.__apex.freeze(true) === true; } catch (_) { return false; }
    });
    const settle = async (n) => {
      for (let i = 0; i < n; i++) await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    };
    const sampleGpu = async (n) => {
      const boundary = await page.evaluate(() => window.__gpuFrameSampler.start());
      const xs = [];
      let state = null;
      for (let i = 0; i < n; i++) {
        await settle(1);
        const sample = await page.evaluate(() => window.__gpuFrameSampler.sample());
        state = sample.state;
        if (sample.ms > 0) xs.push(sample.ms);
      }
      xs.sort((a, b) => a - b);
      return { median: xs.length ? +xs[Math.floor(xs.length / 2)].toFixed(2) : null, n: xs.length,
        ...(boundary.source === "three-render-frame" ? { source: boundary.source, state: xs.length ? "fresh" : state } : {}) };
    };
    // GPU TIME IS SAMPLED INTERLEAVED, not in two blocks.
    //
    // Run 141 measured the floor for the first time and it was 17.9 % on one
    // leg and 45.2 % on another — the SAME state, twice. Every GPU delta this
    // session had quoted (2.1, 14.3, 15.8, 20.2 %) sits inside that, and so
    // does the 2.9 % the draw-call-bound conclusion rests on. Two blocks of
    // twelve samples cannot resolve any of it: whatever drifts between the
    // blocks — clocks, thermals, scheduling — lands entirely on the
    // difference.
    //
    // Interleaving cancels drift to first order: toggle, settle, one sample,
    // toggle back, settle, one sample, and repeat, so both states are spread
    // across the same span of wall time. The paired medians then differ by the
    // flag rather than by when they were taken. The off/off2 floor stays, and
    // is now the honest test of whether the sampler is good enough yet.
    const isPostSubmit = feature === "postSubmit";
    const timing = !isPostSubmit || await page.evaluate(() => window.__apex.gpuTimer().on);
    const interleave = async (rounds) => {
        const xs = { off: [], on: [] };
        for (let r = 0; r < rounds; r++) {
          const pair = {};
          for (const k of ["off", "on"]) {
            await probeFeature(feature, k === "on");
            await settle(k === "on" ? 10 : 4);
            const boundary = await page.evaluate(() => window.__gpuFrameSampler.start());
            // Legacy legs already settled above. TLX must also render after the new source-frame boundary.
            if (boundary.source === "three-render-frame") await settle(1);
            const sample = await page.evaluate(() => window.__gpuFrameSampler.sample());
            if (sample.ms > 0) {
              if (isPostSubmit) pair[k] = sample.ms;
              else xs[k].push(sample.ms);
            }
          }
          if (isPostSubmit && pair.off != null && pair.on != null) {
            xs.off.push(pair.off); xs.on.push(pair.on);
          }
        }
        const med = (a) => { a.sort((x, y) => x - y); return a.length ? +a[Math.floor(a.length / 2)].toFixed(2) : null; };
        return { off: med(xs.off), on: med(xs.on), samples: xs.off.length + xs.on.length,
          ...(isPostSubmit ? { rounds, pairedRounds: xs.off.length } : {}) };
    };

    // THREE captures, not two. "off" and "off2" are the same state, so their
    // diff is this run's OWN noise floor — everything the harness cannot hold
    // still. A difference between off and on only means something if it clears
    // that floor, and borrowing a floor from another leg or another run is what
    // produced two withdrawn conclusions already.
    const captureOrder = isPostSubmit ? ["off", "on", "off2"] : ["off", "off2", "on"];
    for (const key of captureOrder) {
      const on = key === "on";
      // COUNT THE FRAMES the counters accumulate over. Both features' counters
      // are cumulative and are zeroed by toggling the flag OFF, so a raw total
      // is only interpretable against the number of frames that produced it.
      // Run 143 is the cost of not doing this: "4,709 calls for 4,853 ranges"
      // could not be turned into a per-frame figure, so a grouping defect and a
      // scene with few visible chunks were indistinguishable, and the number
      // ended up labelled unexplained instead of answered.
      await probeFeature(feature, on);
      await page.evaluate(() => {
        if (!window.__abTick) {
          window.__abTick = true;
          const t = () => { window.__abFrames = (window.__abFrames | 0) + 1; requestAnimationFrame(t); };
          requestAnimationFrame(t);
        }
        window.__abFrames = 0;
      });
      await settle(on ? 24 : 8);            // ON needs long enough for the queries to answer
      A[key] = timing ? await sampleGpu(12) : { median: null, n: 0, note: "GPU timer unavailable" };
      A[key].stats = await probeFeature(feature);
      A[key].frames = await page.evaluate(() => window.__abFrames | 0);
      if (isPostSubmit) A[key].queue = await countPostSubmits();
      if (shotBase) {
        A[key].present = await freshFrame("ab-" + key, true);
        const shot = shotBase.replace(/\.png$/, "") + "." + feature + "-" + key + ".png";
        const r = await bounded(() => page.screenshot(abScreenshotOptions(shot, A[key].present)), 30000, "ab-shot");
        if (Buffer.isBuffer(r)) { captures[key] = r; A[key].shot = shot; }
        else A[key].shotError = r?.error || "screenshot did not return image bytes";
      }
    }
    if (isPostSubmit) {
      const { off, on, off2 } = A;
      const arms = [off.queue, on.queue, off2.queue];
      const shape = (q) => JSON.stringify([q.blocks, q.target, q.tier, q.scale, q.rows]);
      A.queueComparable = arms.every((q) => q.timerOn === false && q.gpuErrors === 0
        && q.callsPerRenderCallback != null && q.buffersPerRenderCallback != null && shape(q) === shape(arms[0]))
        && off.queue.submitHold?.on === false && off2.queue.submitHold?.on === false
        && on.queue.submitHold?.on === true && on.queue.submitHold.held > 0;
    } else {
      await page.evaluate(() => { try { window.__apex.renderClock(null, false); window.__apex.freeze(false); } catch (_) {} });
      await probeFeature(feature, false);
    }
    try {
      const arms = ["off", "off2", "on"];
      const frames = arms.map((key) => A[key].present);
      const stale = abFrameFreshness(captureOrder.map((key) => A[key].present));
      if (stale) throw new Error(shotBase ? stale : "no --shot requested");
      if (arms.some((key) => !captures[key])) throw new Error("a screenshot failed");
      const sharp = (await import("sharp")).default;
      const images = await Promise.all(arms.map((key) =>
        sharp(captures[key]).toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true })));
      Object.assign(A, compareAbImages(frames, images));
    } catch (e) {
      if (shotBase) A.freshFrames = false;
      A.pixels = { error: String(e?.message || e).slice(0, 140) };
    }
    // The interleaved pass is the one to believe; the block medians above stay
    // only because the floor is computed from them.
    A.paired = timing ? await interleave(20) : { off: null, on: null, samples: 0, note: "GPU timer unavailable" };
    if (A.paired.off && A.paired.on) A.gpuDeltaPct = +(100 * (A.paired.on / A.paired.off - 1)).toFixed(1);
    else if (!isPostSubmit && A.off.median && A.on.median) A.gpuDeltaPct = +(100 * (A.on.median / A.off.median - 1)).toFixed(1);
    // The GPU noise floor too: off against off2, same state, so whatever this
    // reads is what the clock cannot resolve.
    if (A.off.median && A.off2.median) A.gpuNoisePct = +(100 * (A.off2.median / A.off.median - 1)).toFixed(1);
    return A;
  };
  out.occlusionAB = await bounded(abFor("occlusionCull"), 180000, "occlusion-ab");
  out.multiDrawAB = await bounded(abFor("multiDraw"), 180000, "multidraw-ab");
  if (backend === "three" && extraLs.includes("apex26.measureMirrorRoad=1")) {
    const before = await page.evaluate(() => {
      const A = window.__apex;
      const quality = A.renderScale({ lite: true });
      const previous = { mirror: A.mirror().mode, cull: GLX.mirrorRoadCull?.().enabled,
        scale: quality.scale, auto: quality.auto, hold: quality.tierHold };
      A.govHold(true);
      A.renderScale(1);
      A.mirror("on");
      return previous;
    });
    try {
      out.mirrorRoadAB = await bounded(abFor("mirrorRoadCull"), 180000, "mirror-road-ab");
    } finally {
      await page.evaluate(({ mirror, cull, scale, auto, hold }) => {
        const A = window.__apex;
        GLX.mirrorRoadCull?.(cull);
        A.mirror(mirror);
        GLX.setRenderScale(scale);
        PerfGov.setAutoRes(auto);
        A.govHold(hold);
      }, before);
    }
  }
  if (extraLs.includes("apex26.measurePostSubmit=1")) {
    const before = await page.evaluate(() => {
      const A = window.__apex;
      const t = GLX.__tlx;
      if (!t?.renderer?.backend?.isWebGPUBackend || typeof t.postSubmit !== "function") return null;
      const quality = A.renderScale({ lite: true });
      const timerWasOn = A.gpuTimer().on;
      A.govHold(true);
      PerfGov.setAutoRes(false);
      const timer = A.gpuTimer(true);
      return { enabled: t.postSubmit(), auto: quality.auto, hold: quality.tierHold,
        frozen: A.freeze(), clock: A.renderClock(), timerWasOn, timerSupported: timer.supported };
    });
    if (!before) out.postSubmitAB = { skipped: true, note: "TLX WebGPU postSubmit hook unavailable" };
    else {
      try {
        postSubmitDeadline = AbortSignal.timeout(175000);
        out.postSubmitAB = await bounded(abFor("postSubmit"), 180000, "post-submit-ab");
        out.postSubmitAB.timerSupported = before.timerSupported;
      } finally {
        await page.evaluate(({ enabled, auto, hold, frozen, clock, timerWasOn }) => {
          GLX.__tlx.postSubmit(enabled);
          window.__apex.renderClock(clock, false);
          window.__apex.freeze(frozen);
          PerfGov.setAutoRes(auto);
          window.__apex.govHold(hold);
          window.__apex.gpuTimer(timerWasOn);
        }, before);
      }
    }
  }
  checkpoint("feature-ab");

  // AND THE SAME THING IN MOTION. park() gives a static camera, and every
  // popping risk this feature has lives in movement: a chunk hidden while the
  // camera was elsewhere stays hidden for as many frames as its query takes to
  // answer. So drive, then read the counters again. A parked sample alone would
  // have been the easy measurement rather than the useful one.
  out.occlusionMoving = await bounded(() => page.evaluate(async () => {
    const A = window.__apex;
    if (!A || !A.occlusionCull || !A.go || !A.step) return { note: "no drive hooks" };
    try {
      A.go();
      for (let i = 0; i < 40; i++) { A.step(1 / 60, 3); await new Promise((r) => requestAnimationFrame(r)); }
      return A.occlusionCull();
    } catch (e) { return { error: String(e && e.message) }; }
  }), 60000, "occlusion-moving");
  checkpoint("race-entry-read");

  out.overlay = await bounded(() => page.evaluate(() => {
    const el = document.getElementById("gfx-debug");
    return el ? el.innerText : null;
  }), 20000, "overlay");
  out.gfx = await bounded(() => page.evaluate(() => {
    const g = typeof GLX !== "undefined" ? GLX : null;
    if (!g) return { glx: false };
    // The last drain: whatever the A/B phases left in GLX's sticky flags is
    // counted before the gate reads the total (hunt 4 I2).
    try { if (typeof g.drainGpuErrors === "function") g.drainGpuErrors(); } catch (_) { /* not GLX */ }
    const r = { glx: true, gpuErrors: g.gpuErrors ? g.gpuErrors() : null,
      gpuFirstError: g.gpuFirstError ? g.gpuFirstError() : null };
    // WGX only: softPresent() is exported by the native WebGPU backend, so its
    // presence says WGX bound (not a GLX fallback) and its value says whether
    // the frame reaches #game through the swapchain or the CPU blit.
    r.wgx = typeof g.softPresent === "function";
    // ...but GLX exports softPresent too (the headless overlay), so on its own
    // that read "WGX bound" on every GLX leg and on a WGX leg that FELL BACK to
    // GLX. The bound backend's api settles it: GLX says "webgl2" and has no
    // __tlx (hunt 4 I3). softPresent/softPresentState are kept for every leg.
    try { const bs = g.backendState ? g.backendState() : null; r.api = bs && bs.api ? bs.api : null; } catch (_) { r.api = null; }
    if (r.wgx && r.api === "webgl2" && !g.__tlx) r.wgx = false;
    try { r.softPresent = typeof g.softPresent === "function" ? !!g.softPresent() : null; } catch (_) { r.softPresent = null; }
    try { r.softPresentState = g.softPresentState ? g.softPresentState() : null; } catch (_) { r.softPresentState = null; }
    if (r.wgx) { try { r.wgxSoftPresent = !!g.softPresent(); } catch (e) { r.wgxSoftPresentError = String(e && e.message); } }
    // WGX classifies a HeadlessChrome UA as software on purpose (the swapchain
    // was measured never to composite there), so on a headless runner a
    // hardware adapter still soft-presents; the Verdict needs to tell that
    // expected case from a real regression.
    try { r.headlessUa = /HeadlessChrome/i.test(navigator.userAgent); } catch (_) { /* no navigator */ }
    if (g.__tlx) {
      try { r.backendState = g.__tlx.backendState(); } catch (e) { r.backendStateError = String(e && e.message); }
      try { r.envState = g.__tlx.envState(); } catch (_) { /* pre-probe */ }
      try { r.envFailStack = g.__tlx.envFailStack ? g.__tlx.envFailStack() : null; } catch (_) { /* older build */ }
      try { r.skyState = g.__tlx.skyState(); } catch (_) { /* no sky yet */ }
    }
    // THE GOVERNOR, because envReady alone cannot say why a probe is cold.
    // PerfGov rung 1 is "env probe off" and game.js gates the producer on
    // `PerfGov.tier() < 1`, so a leg reporting envReady=false, envFail=0,
    // gaveUp=false has two indistinguishable explanations: the probe ran out
    // of frames, or the tier gate meant it was never ASKED. envState().face
    // (consecutive baked faces) separates those — face > 0 is progress, face
    // === 0 after parked frames is the gate — and only the tier says which
    // rung closed it. Recording neither is what left the 30 % luma gap between
    // three's two backends an open lead after run 25 (docs/PERF-FINDINGS.md 2t).
    try { const a = window.__apex; if (a && a.renderScale) r.gov = a.renderScale(); } catch (e) { r.govError = String(e && e.message); }
    // DESKTOP TIERS: per GfxQuality feature, on vs ran (js/perf/gfx-debug-overlay.js tiers(); census-verdict.mjs tierRows).
    try { r.tiers = typeof GfxDebug !== "undefined" && GfxDebug.tiers ? GfxDebug.tiers() : null; if (!r.tiers) r.tiersError = "GfxDebug.tiers absent (no ?gfxdebug=1 overlay)"; } catch (e) { r.tiersError = String(e && e.message).slice(0, 160); }
    try { r.engine = document.getElementById("game").getAttribute("data-engine"); } catch (_) { /* no canvas */ }
    // I-3 (#1648). Counts the renderer already tracks; no extra allocation.
    r.mem = {};
    try {
      const pm = performance.memory;
      if (pm && typeof pm.usedJSHeapSize === "number") r.mem.usedJSHeapSize = pm.usedJSHeapSize;
    } catch (_) { /* not Chromium */ }
    try {
      const ms = g.__tlx && g.__tlx.memState && g.__tlx.memState();
      if (ms) {
        r.mem.geometries = ms.rGeo;
        r.mem.textures = ms.rTex;
        r.mem.uniformBuffers = ms.rUbo;
        r.mem.rObj = ms.rObj;
      }
    } catch (e) { r.mem.memStateError = String(e && e.message).slice(0, 120); }
    try {
      const rs = window.__apex && window.__apex.renderScale && window.__apex.renderScale();
      if (rs) { r.mem.tier = rs.tier; r.mem.crashStrikes = rs.crashStrikes; }
    } catch (_) { /* governor not up */ }
    return r;
  }), 20000, "gfx");
  // bounded() turns ANY failure into a value, so a gfx read that threw or timed
  // out still left phase "done" and ok true while every reported field came out
  // undefined — indistinguishable from a backend that simply has nothing to
  // say. That is what made the Windows webgpu leg unreadable. Name it.
  if (out.gfx && out.gfx.error) out.gfxReadFailed = "read failed: " + out.gfx.error;
  else if (out.gfx && out.gfx.glx === false) out.gfxReadFailed = "GLX was undefined in the page";
  if (out.gfx && out.gfx.mem) {
    const m = out.gfx.mem;
    const mb = typeof m.usedJSHeapSize === "number" ? (m.usedJSHeapSize / 1048576).toFixed(1) + "MB" : "n/a";
    console.log(`[game-check] mem heap=${mb} rObj=${m.rObj ?? "?"} geo=${m.geometries ?? "?"} tex=${m.textures ?? "?"} tier=${m.tier ?? "?"} crashStrikes=${m.crashStrikes ?? "?"}`);
  }
  if (argv.includes("--mem-switch")) {
    const other = track === "monza" ? "montreal" : "monza";
    out.memSwitch = await bounded(() => page.evaluate(async (ids) => {
      const A = window.__apex;
      if (!A || !A.race || !A.info) return { error: "no __apex.race" };
      const sample = () => {
        const row = { track: null };
        try { row.track = A.info().track; } catch (_) { /* mid-build */ }
        try {
          const pm = performance.memory;
          if (pm) row.usedJSHeapSize = pm.usedJSHeapSize;
        } catch (_) { /* not Chromium */ }
        try {
          const g = typeof GLX !== "undefined" ? GLX : null;
          const ms = g && g.__tlx && g.__tlx.memState && g.__tlx.memState();
          if (ms) { row.geometries = ms.rGeo; row.textures = ms.rTex; row.rObj = ms.rObj; }
        } catch (_) { /* no TLX */ }
        return row;
      };
      const steps = [];
      for (const id of ids) {
        try { await A.race(id); } catch (e) { steps.push({ id, error: String(e && e.message).slice(0, 140) }); break; }
        const info = A.info();
        steps.push(Object.assign({ id, state: info && info.state }, sample()));
      }
      return { steps };
    }, [track, other, track]), 240000, "mem-switch");
    checkpoint("mem-switch");
  }
  if (memCycles) {
    // RACE > QUIT, the player's loop (A·H11 H2 measured it on SwiftShader; this is the GPU's answer).
    const other = track === "monza" ? "montreal" : "monza";
    const rows = [];
    for (let i = 0; i < memCycles && !out.crashed; i++) {
      const id = i % 2 ? other : track;
      const r = await bounded(() => page.evaluate(async (id) => {
        const A = window.__apex, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
        if (!A || !A.race) return { error: "no __apex.race" };
        await A.race(id);
        await sleep(6000);
        const pb = document.getElementById("pausebtn"); if (pb) pb.click();
        await sleep(400);
        // Two presses: the pause card's confirm guard (js/ui/pause-opts.js) swallows the first and arms it.
        const q = document.getElementById("pm-quit"); if (q) { q.click(); await sleep(150); q.click(); }
        await sleep(4000);
        const row = { id, state: A.info && A.info().state };   // "menu" after a real quit
        try { Object.assign(row, window.__apexGpuObjects ? window.__apexGpuObjects() : {}); } catch (_) { /* no WebGPU */ }
        try { const ro = GLX.__tlx.renderer._objects; if (ro && ro._renderObjects) row.rObj = ro._renderObjects.size; } catch (_) { /* not TLX */ }
        try { if (performance.memory) row.heapMB = +(performance.memory.usedJSHeapSize / 1048576).toFixed(1); } catch (_) { /* not Chromium */ }
        return row;
      }, id), 180000, "mem-cycle");
      rows.push(Object.assign({ cycle: i + 1 }, r));
      if (r && r.error) break;
      console.log(`[game-check] mem-cycle ${i + 1}/${memCycles} ${id} state=${r.state} buffers=${r.buffers ?? "?"} (${r.bufMB ?? "?"} MB) textures=${r.textures ?? "?"} (${r.texMB ?? "?"} MB) rObj=${r.rObj ?? "?"} heap=${r.heapMB ?? "?"}MB`);
    }
    out.memCycles = { rows, ...memCyclesVerdict(rows.filter((r) => !r.error)) };
    console.log(`[game-check] mem-cycles verdict=${out.memCycles.verdict} perCycle=${JSON.stringify(out.memCycles.perCycle || {})}`);
    checkpoint("mem-cycles");
  }
  if (out.overlay && out.overlay.error) out.overlayReadFailed = "read failed: " + out.overlay.error;
  // WHAT THE GPU TIMER SPANS (hunt 4 I5). The three backends' gpuMs time
  // different work, so gpuFrame.medianMs is comparable within a backend only.
  // The per-pass timer that would make them comparable is not built (the
  // MEASURING-GPU-PERF note §7 says why); this labels the span the number has.
  if (out.gpuFrame && out.gpuFrame.medianMs != null && out.gfx && !out.gfx.error) {
    const be = out.gfx.backendState ? "tlx" : out.gfx.wgx ? "wgx" : out.gfx.glx ? "glx" : null;
    out.gpuFrame.span = be ? { tlx: "three-render-passes", wgx: "lit-pass", glx: "main+post" }[be] : null;
    out.gpuFrame.spanNote = be ? {
      tlx: "three's summed render-pass timestamps per frame (resolveTimestampsAsync('render'))",
      wgx: "the lit scene pass only (timestampWrites on litPass): no shadow, env, mirror or post",
      glx: "one TIME_ELAPSED query from begin() to the end of post: main scene + post; sun/lamp/car shadow, env and mirror passes run before begin()",
    }[be] : "bound backend unknown";
  }
  checkpoint("gfx-read");
  if (labs.selected.length && out.gfx?.backendState?.api !== "webgpu") {
    out.labs.state = "TLX WebGPU did not stay bound";
    throw new Error(out.labs.state);
  }
  const shot = flag("--shot", null);
  if (shot) {
    // THE SOFT BLIT MUST HAVE PAINTED. Where the frame reaches the page through
    // #game-soft (the headless readback), a resize clears that canvas and the
    // next blit lands a few frames later; a screenshot in the gap read luma
    // 3.4-3.7 on censuses 222 and 223 while the overlay said "nothing blitted
    // yet" and the same leg's A/B shots showed the full scene. Wait for any
    // non-zero pixel (the overlay's own test), bounded, and SAY whether it
    // came: a frame that is really black still reads black, a blank canvas
    // now reads as blank.
    out.present = await freshFrame("shot");   // hunt 4 I1: mode + blit gen of the final capture
    const t0 = Date.now();
    out.softBlitAtShot = await page.waitForFunction(() => {
      const c = document.getElementById("game-soft");
      if (!c || !c.width || !c.height) return "no-soft-canvas";
      try {
        const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        for (let i = 0; i < d.length; i += 4) if (d[i] | d[i + 1] | d[i + 2]) return "painted";
      } catch (_) { return "unreadable"; }
      return false;
    }, null, { polling: 100, timeout: 10000 }).then((h) => h.jsonValue(), () => "blank-after-10s");
    out.softBlitWaitMs = Date.now() - t0;
    const r = await bounded(() => page.screenshot({ path: shot, fullPage: false }), 30000, "screenshot");
    out.shot = (r && r.error) ? null : shot;
    if (r && r.error) out.shotError = r.error;
  }
  // APPEARANCE. gpu-census.yml has always printed `meanLuma=${frame.meanLuma}`
  // and this tool never once wrote out.frame — the word "frame" did not appear
  // in this file — so that column read "n/a" on every leg, every image, every
  // run since it was added. The gate deliberately does not BLOCK on appearance
  // (a brightness floor is the kind of threshold that goes flaky and then gets
  // widened, which AGENTS.md forbids), but "reported for a human" was not true
  // either: there was nothing to report. docs/PERF-FINDINGS.md 2l.
  //
  // Read it from the SCREENSHOT, not from the page. The in-page reads used
  // elsewhere do not generalise: gfx-probe's getContext("2d") works only where
  // WGX/TLX route through the soft-present blit, GLX.capturePixels does not
  // exist on GLX at all, and drawImage of a WebGL canvas reads solid black
  // outside the frame (measured, PERF-FINDINGS 2d). A composited screenshot is
  // the one source that works for every backend on every image.
  if (out.shot) {
    try {
      const sharp = (await import("sharp")).default;
      const { data, info } = await sharp(out.shot).raw().toBuffer({ resolveWithObject: true });
      let sum = 0, max = 0, n = 0;
      for (let i = 0; i + 2 < data.length; i += info.channels) {
        const l = (data[i] + data[i + 1] + data[i + 2]) / 3;
        sum += l; if (l > max) max = l; n++;
      }
      out.frame = n
        ? { meanLuma: +(sum / n).toFixed(1), maxLuma: max, w: info.width, h: info.height }
        : null;
      if (!n) out.frameReadFailed = "screenshot decoded to zero pixels";
    } catch (e) {
      // Named, never silent — a tool that cannot measure appearance must say so
      // rather than leave the same empty column it left for months.
      out.frameReadFailed = "luma read failed: " + String((e && e.message) || e).slice(0, 160);
    }
  } else {
    out.frameReadFailed = shot ? "screenshot failed, so there is nothing to measure" : "no --shot requested";
  }
  // --profile: the next launch must find the pick PROVED. game.js disarms the boot
  // canary after PROVE_FRAMES (300) world presents; a cold leg that closed at 284
  // (census 39504425366) left it armed, so the warm leg booted GLX ("three never
  // presented a frame last load") and timed the wrong renderer.
  if (PROFILE) {
    const t = Date.now();
    let armed = null;
    while (Date.now() - t < 30000) {
      armed = await page.evaluate(() => localStorage.getItem("apex26.gfxBackendProbe")).catch(() => "unreadable");
      if (!armed || armed === "unreadable") break;
      await new Promise((r) => setTimeout(r, 250));
    }
    out.profile.probeArmedAtClose = armed || null;
    out.profile.proofWaitMs = Date.now() - t;
  }
  if (garageCapture) {
    out.garageCameraControl = { before: await page.evaluate(() => ({ saved: localStorage.getItem("apex26.camMode"), garageOn: __apex.garageCam().on })) };
    if (out.garageCameraControl.before.garageOn) throw new Error("Garage still owns race camera");
    if (garageCapture === "phone") await page.locator("#btn-cam").tap();
    else await page.locator("#btn-cam").click();
    await page.waitForFunction(saved => localStorage.getItem("apex26.camMode") !== saved, out.garageCameraControl.before.saved, { polling: 100, timeout: 5000 });
    out.garageCameraControl.after = await page.evaluate(() => ({ saved: localStorage.getItem("apex26.camMode"), garageOn: __apex.garageCam().on }));
  }
  out.ok = true;
  checkpoint("done");
} catch (e) {
  out.ok = false;
  out.error = String((e && e.message) || e);
  checkpoint("failed");
} finally {
  // In the finally, not the success path: a run that FAILED is the one whose
  // console lines decide the diagnosis, and assigning this at the end of try
  // meant every failure threw them away.
  out.console = console_.filter((l) => /error|warn|refus|fail|WGX|TLX/i.test(l)).slice(0, 40);
  out.root = ROOT;
  if (captureVideo) {
    try {
      await Promise.race([captureContext.close(), new Promise((_, reject) => setTimeout(() => reject(new Error("video context close timeout")), 20000))]);
      out.garageVideo = (jsonAt || "game-capture.json").replace(/\.json$/, ".garage.webm");
      await Promise.race([captureVideo.saveAs(out.garageVideo), new Promise((_, reject) => setTimeout(() => reject(new Error("video save timeout")), 20000))]);
    } catch (e) { out.garageVideoError = String(e); out.ok = false; }
  }
  // browser.close() HANGS after a WebGPU/Metal session: run 4's WebGPU check
  // reached phase "done" at +42.4s and the step was then killed at 20 minutes
  // with the process still in this line. A teardown hang must not masquerade
  // as a renderer hang — bound it and let the reported phases stand.
  await Promise.race([
    browser.close().catch(() => {}),
    new Promise((r) => setTimeout(() => { out.closeHung = true; r(); }, 20000)),
  ]);
  server.close();
}
console.log(JSON.stringify(out, null, 2));
if (jsonAt) writeFileSync(jsonAt, JSON.stringify(out, null, 2));
// A lingering GPU-process handle keeps node alive after close() gives up, so
// exit explicitly rather than waiting on the event loop.
process.exit(out.ok ? 0 : 1);

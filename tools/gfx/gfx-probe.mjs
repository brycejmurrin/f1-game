#!/usr/bin/env node
// gfx-probe.mjs — WEBGPU (WGX), THREE (TLX) and WebGL2 (GLX) screenshot probe with logging.
// @doc WebGL2 (GLX), WEBGPU + THREE screenshot probe with software, Lavapipe or verified hardware Chromium paths.
// @skill renderer-debug / mcp-probe
//
// Software adapters (WGX + TLX WebGPU): primary gate is visible #game /
// #game-soft after GLX.awaitSoftPresent() (soft-present 2D blit). THREE
// pins tlxForceGL=1 unless --tlx-webgpu. capturePixels readback →
// frame.png is optional and runs AFTER the visible check. Playwright uses
// tools/lib/webgpu-chrome-args.cjs; MCP chrome-devtools uses the same flags.
//
// Usage:
//   node tools/gfx/gfx-probe.mjs [--backend webgpu|three|webgl2] [--lite] [--iphone]
//                            [--tlx-webgpu] [--lavapipe]
//                            [--retries N] [--retry-delay MS]
//                            [trackId] [--cam orbit|eye|park] [--out DIR]
//
// --backend three defaults to apex26.tlxForceGL=1 (SwiftShader WebGL2 — the
// spec pin). --tlx-webgpu unpins that (apex26.tlxForceGL=0) and launches with
// the Dawn flags so three's WebGPU backend can claim the canvas. SwiftShader
// Dawn still dies on three's mappedAtCreation uploads; pair --tlx-webgpu with
// --lavapipe (Mesa ICD + WEBGPU_LAVAPE_*) for a software WebGPU TLX probe.
//
// Logs go to stderr (live) and <out>/probe.log (always). Final JSON on stdout.

import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  startStaticServer, launchChromium, shutdown, sleep,
  WEBGPU_CHROMIUM_ARGS, WEBGPU_LAVAPE_CHROMIUM_ARGS, WEBGPU_LAVAPE_ENV,
} from "../lib/harness.mjs";
import { chromiumLaunchOptionsForBackend, requireHardwareWebGpu } from "../shot/probe-page.mjs";

import { presentationDeadline, presentationDiagnostics, acquirePresentationResource } from "../lib/presentation.mjs";
import { loadAllModels } from "../shot/capture-fallbacks.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const DIAG_STAGE_RECEIPT_SCHEMA = 1;

class GfxStageReceipt {
  constructor({ arm, outPath, chromium, adapter = null, extra = {} }) {
    this.arm = arm;
    this.outPath = outPath;
    this.chromium = chromium;
    this.adapter = adapter;
    this.extra = extra;
    this.stages = [];
    this.lastCompletedStage = null;
    this.exitStatus = null;
    this.startedAt = new Date().toISOString();
    this.finishedAt = null;
    mkdirSync(dirname(outPath), { recursive: true });
    this.flush();
  }
  setChromiumVersion(version) {
    this.chromium = { ...this.chromium, version: version ?? null };
    this.flush();
  }
  setAdapter(adapter) {
    this.adapter = adapter;
    this.flush();
  }
  complete(stage, detail = {}) {
    this.stages.push({ stage, at: new Date().toISOString(), ok: true, ...detail });
    this.lastCompletedStage = stage;
    return this.flush();
  }
  recordFailure(stage, error, detail = {}) {
    this.stages.push({
      stage, at: new Date().toISOString(), ok: false,
      error: String(error?.message || error).slice(0, 500), ...detail,
    });
    return this.flush();
  }
  recordDeadline(stage, label) {
    return this.recordFailure(stage, `presentation wall deadline exceeded: ${label}`, { deadline: true });
  }
  finish(exitStatus) {
    this.exitStatus = exitStatus;
    this.finishedAt = new Date().toISOString();
    return this.flush();
  }
  snapshot() {
    return {
      schemaVersion: DIAG_STAGE_RECEIPT_SCHEMA,
      arm: this.arm,
      chromium: this.chromium,
      adapter: this.adapter,
      lastCompletedStage: this.lastCompletedStage,
      exitStatus: this.exitStatus,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      stages: this.stages,
      ...this.extra,
    };
  }
  flush() {
    writeFileSync(this.outPath, JSON.stringify(this.snapshot(), null, 2) + "\n");
    return this.snapshot();
  }
}

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 " +
  "(KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";

function parseArgs(argv) {
  const o = {
    backend: "webgpu",
    track: "montreal",
    cam: "park",
    lite: false,
    iphone: false,
    viewport: null,   // "WxH"; default 1280x720 (640x360 for TLX WebGL2, 320x180 for GLX)
    tod: null,
    weather: null,   // dry | wet | rain | overcast | fog (needs --tod too; default dry)
    tune: [],        // --tune cloudCover=0.9 (repeatable): __apex.lightTune after the race starts
    tlxWebgpu: false,
    lavapipe: false,
    hardware: false,
    outDir: null,
    retries: 2,
    retryDelayMs: 3000,
    ls: [],
    presentMs: 0,   // 0 = default: 60 s, 180 s for software WebGL2 or --backend webgpu (seconds per frame)
  };
  const skip = new Set();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--backend") { o.backend = next(); skip.add(o.backend); }
    else if (a === "--cam") { o.cam = next(); skip.add(o.cam); }
    else if (a === "--out") { o.outDir = next(); skip.add(o.outDir); }
    else if (a === "--retries") o.retries = Math.max(1, parseInt(next(), 10) || 1);
    else if (a === "--retry-delay") o.retryDelayMs = Math.max(0, parseInt(next(), 10) || 0);
    else if (a === "--tod") { o.tod = next(); skip.add(o.tod); }
    else if (a === "--weather") { o.weather = next(); skip.add(o.weather); }
    else if (a === "--tune") { const kv = next(); skip.add(kv); if (kv) o.tune.push(kv); }
    else if (a === "--lite") o.lite = true;
    else if (a === "--iphone") o.iphone = true;
    else if (a === "--viewport") { const v = next(); skip.add(v); o.viewport = v; }
    else if (a === "--tlx-webgpu") o.tlxWebgpu = true;
    else if (a === "--lavapipe") o.lavapipe = true;
    else if (a === "--hardware") o.hardware = true;
    else if (a === "--ls") { const kv = next(); skip.add(kv); if (kv) o.ls.push(kv); }
    else if (a === "--present-timeout") { const v = next(); skip.add(v); o.presentMs = Math.max(1000, parseInt(v, 10) || 60000); }
    else if (a === "--no-stale-check") o.noStaleCheck = true;
    else if (a === "--help" || a === "-h") {
      console.log(`gfx-probe — WEBGPU/THREE/WebGL2 screenshot probe with logging + retry

  node tools/gfx/gfx-probe.mjs [--backend webgpu|three|webgl2] [--lite] [--iphone]
                           [--tod day|dusk|dawn|night] [--weather dry|wet|rain|overcast|fog]
                           [--tune knob=value]…  (lighting knob after the race starts)
                           [--tlx-webgpu] [--lavapipe] [--hardware]
                           [--retries N] [--retry-delay MS]
                           [track] [--cam orbit|eye|park] [--out DIR]

  --backend webgl2  native GLX on SwiftShader at 320x180 by default, with GL error checks
  --tlx-webgpu  with --backend three, unpin tlxForceGL (three's WebGPU path)
  --lavapipe    Dawn via Mesa Lavapipe ICD (pair with --tlx-webgpu on Cloud)
  --hardware    use full Chromium with platform-native GPU flags; require identifiable, non-fallback WebGPU hardware
  --ls k=v      set a localStorage key before boot (repeatable)
  --viewport WxH page size (default 1280x720, TLX WebGL2 640x360, GLX 320x180)
  --present-timeout MS   total attempt page-operation wall budget (default 60000; 180000 for the SwiftShader WebGL2 pin
                         and for --backend webgpu without --hardware)
  --no-stale-check       skip the second capture (a soft-present frame that does not
                         change across a camera move is STALE and fails the run —
                         on llvmpipe a phone-resolution three-WebGPU lit frame reads
                         back in tens of seconds; use a small viewport or this flag)

  stderr + <out>/probe.log: phased progress; stdout: final JSON result.`);
      process.exit(0);
    } else if (!a.startsWith("--") && !skip.has(a)) {
      o.track = a;
      skip.add(a);
    }
  }
  if (!o.outDir) {
    o.outDir = join("artifacts", "tmp", "gfx-probe",
      `${o.backend}${o.lite ? "-lite" : ""}${o.iphone ? "-iphone" : ""}` +
      `${o.tlxWebgpu ? "-tlxgpu" : ""}${o.lavapipe ? "-lvp" : ""}-${o.track}`);
  }
  return o;
}

const opts = parseArgs(process.argv.slice(2));
const glx = opts.backend === "webgl2";
const softGl = glx || (!opts.hardware && !opts.lavapipe && opts.backend === "three" && !opts.tlxWebgpu);
// Native WebGPU on a software adapter: soft-present 30-50 s plus the stale check 13-20 s (#16104).
const softWgx = opts.backend === "webgpu" && !opts.hardware;
if (!opts.presentMs) opts.presentMs = softGl || softWgx ? 180000 : 60000;
if (glx && (opts.tlxWebgpu || opts.lavapipe || opts.hardware || opts.lite)) {
  console.error("gfx-probe: --backend webgl2 cannot use --tlx-webgpu, --lavapipe, --hardware or --lite");
  process.exit(2);
}
if (opts.backend !== "webgpu" && opts.backend !== "three" && !glx) {
  console.error("gfx-probe: --backend must be webgpu, three or webgl2");
  process.exit(1);
}

// --lavapipe launches Chromium with the Mesa Vulkan ICD, which is a WebGPU
// stack; pairing it with the WebGL2 pin (--backend three WITHOUT --tlx-webgpu)
// produces a browser that never finishes booting the page — three 90 s
// waitForFunction timeouts that read exactly like a boot regression in the
// game. Measured 2026-08-28: the same tree boots in 9 s once --lavapipe is
// dropped. Refuse the combination instead of letting it look like a bug.
if (opts.lavapipe && opts.backend === "three" && !opts.tlxWebgpu) {
  console.error("gfx-probe: --lavapipe needs --tlx-webgpu (it is a WebGPU stack); " +
    "for the WebGL2 pin run: --backend three  [no --lavapipe]");
  process.exit(2);
}
if (opts.hardware && opts.lavapipe) {
  console.error("gfx-probe: --hardware and --lavapipe are mutually exclusive");
  process.exit(2);
}
if (opts.hardware && opts.backend === "three" && !opts.tlxWebgpu) {
  console.error("gfx-probe: --hardware with --backend three requires --tlx-webgpu");
  process.exit(2);
}

mkdirSync(opts.outDir, { recursive: true });
const logPath = join(opts.outDir, "probe.log");
writeFileSync(logPath, "", "utf8");

const ATTEMPT_ARTIFACTS = ["canvas.png", "frame.png", "page-hud.png", "state.json", "console.txt", "presentation.json", "canvas-2.png"];

function clearAttemptArtifacts() {
  // The default output directory is stable across runs. Remove only files this
  // tool owns so a failed optional readback cannot masquerade as a fresh frame.
  for (const name of ATTEMPT_ARTIFACTS) rmSync(join(opts.outDir, name), { force: true });
}

function artifactFiles() {
  // state.json is written immediately after the result object is assembled.
  return [...ATTEMPT_ARTIFACTS, "probe.log"]
    .filter((name) => name === "state.json" || existsSync(join(opts.outDir, name)));
}

function log(phase, msg, extra) {
  const ts = new Date().toISOString().slice(11, 23);
  const line = extra !== undefined
    ? `[gfx-probe ${ts}] ${phase}: ${msg} ${JSON.stringify(extra)}`
    : `[gfx-probe ${ts}] ${phase}: ${msg}`;
  process.stderr.write(line + "\n");
  appendFileSync(logPath, line + "\n", "utf8");
}

function isRetryable(err) {
  const m = String((err && err.message) || err || "");
  return /timeout|timed out|Target closed|Execution context|ECONNRESET|detached|crashed|interrupted/i.test(m);
}

async function retryProbeStep(label, fn, { attempts = 3, delayMs = 1500, wait = sleep } = {}) {
  let last;
  for (let n = 1; n <= attempts; n++) {
    try {
      log(label, n === 1 ? "start" : `retry ${n}/${attempts}`);
      const v = await fn(n);
      log(label, "ok");
      return v;
    } catch (e) {
      last = e;
      log(label, `fail (${n}/${attempts})`, { error: String(e.message || e).slice(0, 240) });
      if (n < attempts && isRetryable(e)) {
        await wait(delayMs * n);
        continue;
      }
      throw e;
    }
  }
  throw last;
}

// Evaluated in the page. Native GLX exposes its software blit without the
// optional capturePixels method. Check the live facade, since backend pins
// can be overridden and TLX's WebGL2 path does support readback.
function readPresentedCanvas() {
  const g = document.getElementById("game-soft") || document.getElementById("game");
  if (!g || typeof g.toDataURL !== "function") throw new Error("presented canvas has no toDataURL");
  const live = typeof GLX !== "undefined" && GLX;
  const state = live && live.capturePixels === undefined && live.backendState?.();
  return {
    el: "#" + g.id, png: g.toDataURL("image/png").split(",")[1],
    blitOnly: state?.api === "webgl2" && state.softPresent === true,
  };
}

// The run's verdict on what the page reported; throws on the first failure. Every backend must report exactly 0 GPU
// errors (#15401): software WebGPU's normal count is 0 too, and null means nothing counted them, which is not a pass.
function assertProbePayload(payload, opts) {
  const expectBackend = opts.backend;
  const boundOk = payload.backend === expectBackend ||
    (payload.backend && String(payload.backend).startsWith(expectBackend));
  if (!boundOk) {
    throw new Error(`backend mismatch: expected ${expectBackend}, got ${payload.backend}` +
      (payload.bound ? ` (gfxBound=${payload.bound})` : "") +
      (payload.fail ? ` (gfxWgxFail=${payload.fail})` : ""));
  }
  if (payload.gpuErrors !== 0) {
    const error = new Error(`${expectBackend} gpuErrors=${String(payload.gpuErrors)}` +
      (payload.gpuFirstError ? ` (first: ${String(payload.gpuFirstError).slice(0, 200)})` : ""));
    error.final = true;   // a clean second attempt would hide the first one's errors
    throw error;
  }
  if (opts.hardware) {
    const state = payload.backendState || {};
    const problems = [];
    if (state.api !== "webgpu") problems.push(`renderer API=${state.api || "unknown"}`);
    if (opts.backend === "three") {
      if (state.softAdapter !== false) problems.push(`softAdapter=${String(state.softAdapter)}`);
      if (state.liteGpu !== false) problems.push(`liteGpu=${String(state.liteGpu)}`);
    } else {
      if (state.lite !== false) problems.push(`lite=${String(state.lite)}`);
      if (state.minimal !== false) problems.push(`minimal=${String(state.minimal)}`);
    }
    if (problems.length) throw new Error(`hardware WebGPU did not stay on the full adapter path: ${problems.join(", ")}`);
  }
}

function mayRetry(error, attempt, retries) { return attempt < retries && !error.final; }

async function runProbeAttempt(attemptNum) {
  // Brightness of the presented frame, filled in by whichever soft-present
  // branch runs; null when the backend never took one.
  let frameStats = null;
  let latestDiagnostics = null;
  let phase = "launch";
  let attemptExit = 1;
  const stageReceipt = new GfxStageReceipt({
    arm: "gfx-probe",
    outPath: join(opts.outDir, "stage-receipt.json"),
    chromium: { source: "tools/lib/harness.mjs#launchChromium", executable: null, version: null },
    extra: { backend: opts.backend, track: opts.track, presentMs: opts.presentMs },
  });
  stageReceipt.complete("attempt-start", { attempt: attemptNum });
  const markStage = (name, detail = {}) => { phase = name; stageReceipt.complete(name, detail); };
  const bounded = presentationDeadline(opts.presentMs);
  const retryStep = (label, fn, settings) => retryProbeStep(label, () => bounded(label, fn), {
    ...settings, wait: (ms) => bounded("retry delay", () => sleep(ms)),
  });
  let browser = null;
  const consoleLines = [];
  try {
    const srv = await acquirePresentationResource(bounded, "static server", () => startStaticServer(ROOT),
      (lateServer) => lateServer.close());
    markStage("static-server", { url: srv.url });
    log("attempt", `${attemptNum}/${opts.retries} — server ${srv.url}`);

    let launchOptions;
    let launchEnv;
    if (opts.hardware) {
      const renderer = opts.backend === "three" ? "three" : "webgpu";
      launchOptions = chromiumLaunchOptionsForBackend(renderer, { gpu: "hardware" });
    } else if (opts.lavapipe) {
      launchOptions = { args: [...WEBGPU_LAVAPE_CHROMIUM_ARGS, "--headless=new"] };
      launchEnv = { ...process.env, ...WEBGPU_LAVAPE_ENV };
    } else if (opts.backend === "webgpu" || opts.tlxWebgpu) {
      launchOptions = { args: [...WEBGPU_CHROMIUM_ARGS] };
    } else {
      launchOptions = { args: ["--headless=new", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox"] };
    }
    log("browser", "launch", {
      args: launchOptions.args.length,
      lavapipe: opts.lavapipe,
      hardware: opts.hardware,
      tlxWebgpu: opts.tlxWebgpu,
    });

    browser = await acquirePresentationResource(bounded, "browser launch", () => launchChromium({
      ...launchOptions,
      ...(launchEnv ? { env: launchEnv } : {}),
    }), (lateBrowser) => lateBrowser.close());
    markStage("browser-launch", { args: launchOptions.args?.length, lavapipe: opts.lavapipe, hardware: opts.hardware });
    const viewport = opts.iphone
      ? { width: 844, height: 390 }
      : (() => {
        const m = /^(\d+)x(\d+)$/.exec(opts.viewport || "");
        if (m) return { width: +m[1], height: +m[2] };
        if (glx) return { width: 320, height: 180 };
        return softGl ? { width: 640, height: 360 } : { width: 1280, height: 720 };
      })();
    const rawPage = await bounded("new page", () => browser.newPage({
      viewport,
      userAgent: opts.iphone ? IPHONE_UA : undefined,
      isMobile: opts.iphone,
      hasTouch: opts.iphone,
      deviceScaleFactor: opts.iphone ? 3 : 1,
    }));
    // Every page operation shares one Node wall deadline, including evaluate/rAF.
    const page = new Proxy(rawPage, { get(target, key) {
      const value = target[key];
      if (typeof value !== "function") return value;
      if (["on", "setDefaultTimeout"].includes(key)) return value.bind(target);
      return (...args) => { phase = String(key); return bounded(phase, () => value.apply(target, args)); };
    } });
    const snapshot = async () => {
      latestDiagnostics = await page.evaluate(presentationDiagnostics);
      writeFileSync(join(opts.outDir, "presentation.json"), JSON.stringify({ ok: false, phase, diagnostics: latestDiagnostics }, null, 2));
    };
    page.on("console", (m) => {
      const t = m.type();
      const text = m.text();
      if (t === "error" || t === "warning" || /WGX|TLX|gfx/i.test(text)) {
        consoleLines.push(`[${t}] ${text.slice(0, 400)}`);
      }
    });
    page.on("pageerror", (e) => {
      consoleLines.push(`[pageerror] ${String(e).slice(0, 400)}`);
    });

    await page.addInitScript(([be, wantLite, wantTlxGpu, extraLs]) => {
      localStorage.removeItem("apex26.gfxWgxFail");
      localStorage.removeItem("apex26.gfxWgxLevel");
      localStorage.removeItem("apex26.gfxBackendProbe");
      // GLX drains gl.getError() only for the first 120 presents unless this
      // is set; the probe reads gpuErrors() at the END of the run.
      localStorage.setItem("apex26.glErrDrain", "1");
      localStorage.removeItem("apex26.gfxTlxFail");
      sessionStorage.removeItem("apex26.gfxBound");
      sessionStorage.removeItem("apex26.gfxClaimFail");
      if (be === "webgl2") {
        localStorage.setItem("apex26.gfxBackend", "webgl2");
      } else if (be === "webgpu") {
        localStorage.setItem("apex26.gfxBackend", "webgpu");
        localStorage.setItem("apex26.gfxWgxAllowSoftware", "1");
        sessionStorage.setItem("apex26.wgxCapture", "1");
        if (wantLite) localStorage.setItem("apex26.gfxWgxLite", "1");
        else localStorage.removeItem("apex26.gfxWgxLite");
      } else {
        localStorage.setItem("apex26.gfxBackend", "three");
        localStorage.setItem("apex26.tlxForceGL", wantTlxGpu ? "0" : "1");
        if (wantTlxGpu) sessionStorage.setItem("apex26.wgxCapture", "1");
      }
      // --ls key=value (repeatable): any apex26.* knob, set AFTER the backend
      // pins so a probe can drive a switch the pins do not know about.
      for (const kv of extraLs || []) {
        const i = kv.indexOf("=");
        if (i > 0) localStorage.setItem(kv.slice(0, i), kv.slice(i + 1));
      }
    }, [opts.backend, opts.lite, opts.tlxWebgpu, opts.ls]);

    const url = srv.url + "index.html";
    await retryStep("goto", () => page.goto(url, { waitUntil: "domcontentloaded", timeout: 90000 }));
    markStage("goto");

    await retryStep("boot", () => page.waitForFunction(
      () => window.__apex,
      null, { polling: 100, timeout: 90000 },
    ));
    markStage("boot");

    const hardwareAdapter = opts.hardware
      ? await retryStep("hardware-adapter", () => requireHardwareWebGpu(page), { attempts: 1 })
      : null;
    if (hardwareAdapter) {
      stageReceipt.setAdapter(hardwareAdapter);
      log("hardware-adapter", "verified identifiable non-fallback adapter", hardwareAdapter);
    }

    log("assets", "loadModels start");
    await loadAllModels(page, { log: (line) => log("assets", line) });
    log("assets", "loadModels done");

    await page.evaluate(async ({ id, tod, weather }) => {
      const race = await (tod || weather ? __apex.race(id, tod || "day", weather || "dry") : __apex.race(id));
      if (!race || race.track !== id) throw new Error("race setup rejected " + id);
      __apex.go();
    }, { id: opts.track, tod: opts.tod, weather: opts.weather });
    log("race", `started track=${opts.track}` + (opts.tod ? ` tod=${opts.tod}` : "") + (opts.weather ? ` weather=${opts.weather}` : ""));
    markStage("race-start");
    if (opts.tune.length) {
      const tune = {};
      for (const kv of opts.tune) { const i = kv.indexOf("="); if (i > 0) tune[kv.slice(0, i)] = parseFloat(kv.slice(i + 1)); }
      await page.evaluate((t) => { __apex.lightTune(t); }, tune);
      log("tune", JSON.stringify(tune));
    }

    await retryStep("track-ready", () => page.waitForFunction(
      () => { try { return !!__apex.info().track; } catch { return false; } },
      null, { polling: 100, timeout: 180000 },
    ), { attempts: 2, delayMs: 4000 });
    markStage("track-ready");

    await bounded("scene settle", () => sleep(2000));

    await page.evaluate(({ camMode }) => {
      __apex.park(0.12);
      __apex.freeze(true);
      if (camMode === "eye") __apex.eyeAt(0.12, 0, 2.5);
      else if (camMode === "orbit") __apex.orbit(0.12, 45, 18, 55);
      __apex.jump(0.12, 65);
      if (camMode !== "orbit") __apex.snapCam();
    }, { camMode: opts.cam });
    log("camera", opts.cam);

    // Live rAF renders — step() is physics-only and headless() skips render(),
    // which left soft-present showing a stale / blown-out frame (orbit into
    // Montreal floodlights read as solid white). wgx-capture.mjs uses this path.
    await snapshot();
    // 45 frames, or a third of the presentation budget (≤ 30 s), whichever comes first: TLX
    // WebGL2 on SwiftShader at 1280×720 draws a frame every few seconds, so a bare 45-frame
    // wait outran even a 240 s deadline (#3685). Zero frames in the budget is a real hang.
    const rafBudgetMs = Math.min(30000, Math.round(opts.presentMs / 3));
    log("frames", `rAF 45 (budget ${rafBudgetMs} ms)`);
    const rafSeen = await page.evaluate(({ n, ms }) => new Promise((res) => {
      let i = 0;
      const t0 = performance.now();
      const tick = () => { if (++i >= n || performance.now() - t0 >= ms) res(i); else requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      setTimeout(() => res(i), ms + 1000);   // rAF itself may never fire again
    }), { n: 45, ms: rafBudgetMs });
    if (!(rafSeen > 0)) throw new Error(`no animation frame in ${rafBudgetMs} ms (render loop hung)`);
    log("frames", `${rafSeen} rAF frames`);

    const canvasPath = join(opts.outDir, "canvas.png");
    const pagePath = join(opts.outDir, "page-hud.png");

    if (glx || opts.backend === "webgpu" || opts.tlxWebgpu) {
      // Visible #game is the 2D soft-present blit — check it BEFORE capturePixels
      // (concurrent mapAsync readbacks on SwiftShader can poison the device).
      // TLX WebGPU uses the same WGX-style blit (softOutRT → putImageData).
      frameStats = await retryStep("soft-present", () => page.evaluate(async (ms) => {
        if (typeof GLX === "undefined" || !GLX.awaitSoftPresent) {
          throw new Error("no GLX.awaitSoftPresent on software backend");
        }
        // A forced hardware-path run (--ls apex26.tlxForceHw=...) does far more
        // llvmpipe work per frame than the software default; --present-timeout
        // keeps a SLOW-but-correct run from being reported as a broken one.
        await GLX.awaitSoftPresent(ms);
        // WGX blits onto #game itself; TLX inserts a SEPARATE #game-soft 2D
        // sibling and leaves #game as the WebGPU-claimed node (see tlx.js
        // "Soft-present overlay"). Looking only at #game therefore measured the
        // wrong element on the TLX-WebGPU path — a blank read there said
        // nothing about whether a frame was presented.
        const soft = document.getElementById("game-soft");
        const g = soft || document.getElementById("game");
        const which = soft ? "#game-soft" : "#game";
        const ctx = g && g.getContext("2d");
        if (!ctx) throw new Error(which + " has no 2D display context");
        // SAMPLE THE WHOLE FRAME, not the top-left 64x64. That corner is SKY on
        // every circuit, and a dusk/night sky is near-black — so the old read
        // reported maxLuma=0 for frames that were fully rendered everywhere
        // else. It cost this session several rounds of chasing a "black" frame
        // that measured mean-luma 32.6 with 0.5% near-black pixels once the
        // whole canvas was measured. Stride the full canvas instead.
        const id = ctx.getImageData(0, 0, g.width, g.height);
        let max = 0, sum = 0, n = 0;
        for (let i = 0; i < id.data.length; i += 4) {
          const l = id.data[i] + id.data[i + 1] + id.data[i + 2];
          if (l > max) max = l;
          sum += l; n++;
        }
        const mean = n ? sum / n : 0;
        if (max < 8) {
          throw new Error("visible " + which + " blank after soft-present (maxLuma=" + max +
            ", meanLuma=" + mean.toFixed(1) +
            ", size=" + g.width + "x" + g.height +
            ", softPresent=" + (GLX.softPresent ? GLX.softPresent() : "n/a") + ")");
        }
        // Report the frame's brightness, not just "not blank". A dark frame is
        // the symptom this tool exists to catch, and a pass/fail bit cannot
        // compare two runs.
        return { el: which, maxLuma: max, meanLuma: +(mean / 3).toFixed(1), w: g.width, h: g.height };
      }, opts.presentMs), { attempts: 2, delayMs: 2000 });
      markStage("soft-present", { ...frameStats, path: glx ? "glx" : opts.backend, firstPresentComplete: true });
      // putImageData keeps mutating #game — Playwright's locator screenshot
      // waits for "stability" and times out. Dump the 2D bitmap instead.
      const { png: canvasB64, el, blitOnly } = await page.evaluate(readPresentedCanvas);
      writeFileSync(canvasPath, Buffer.from(canvasB64, "base64"));
      log("canvas", `visible ${el} canvas.png saved`);

      // TWO CAPTURES OR IT IS NOT A FRAME. The soft-present overlay keeps the
      // last frame that read back; when the readback wedges (a slow lit frame
      // on llvmpipe, a phone under load) the overlay shows the FIRST frame it
      // ever read while the game moves on, and a single capture reports that
      // stale image as a live PASS — this tool did exactly that for a whole
      // session (2026-09-03). Move the camera,
      // wait for a NEWER blit, capture again: byte-identical means stale.
      let stale = false;
      if (opts.noStaleCheck) {
        log("stale-check", "SKIPPED (--no-stale-check): canvas.png is one soft-present read, not proven live");
        if (frameStats) frameStats.stale = null;
      } else try {
        // orbit() moves the camera without asking for a fresh blit, and a
        // back-pressured soft present (#2226) renders nothing while a read is
        // in flight — so request one, as snapCam()/mutateCaptureScene do.
        await page.evaluate(() => {
          __apex.orbit(0.12, 120, 25, 60);
          if (GLX.invalidateSoftPresent) GLX.invalidateSoftPresent();
        });
        // GLX waits for a strictly newer blit generation. Waiting another 20 software
        // frames first can consume the entire attempt budget before we compare pixels.
        if (!glx) await page.evaluate((n) => new Promise((res) => {
          let i = 0;
          const tick = () => { if (++i > n) res(); else requestAnimationFrame(tick); };
          requestAnimationFrame(tick);
        }), 20);
        await page.evaluate((ms) => GLX.awaitSoftPresent(ms), Math.min(opts.presentMs, 45000));
        const secondB64 = await page.evaluate(() => {
          const g = document.getElementById("game-soft") || document.getElementById("game");
          return g.toDataURL("image/png").split(",")[1];
        });
        stale = secondB64 === canvasB64;
        writeFileSync(join(opts.outDir, "canvas-2.png"), Buffer.from(secondB64, "base64"));
      } catch (e) {
        log("stale-check", "second capture failed", { error: String(e.message || e).slice(0, 120) });
        throw e;   // Only two identical captures establish a stale frame.
      }
      if (!opts.noStaleCheck) {
        if (frameStats) frameStats.stale = stale;
        if (stale) {
          throw new Error("soft-present is STALE: the visible frame did not change across a camera move " +
            "(the readback wedged; canvas.png is not a live frame)");
        }
        log("stale-check", "ok — a newer frame blitted after the camera move (canvas-2.png)");
      }

      // TLX's blit already used mapAsync on softOutRT. A second
      // capturePixels races that readback and times out on Lavapipe
      // (~90 s) without adding a better picture than #game.
      if (glx && blitOnly) {
        log("capture", "GLX software blit saved as canvas.png (no separate GPU readback)");
      } else if (!opts.tlxWebgpu) {
      let frameCap = null;
      try {
        frameCap = await retryStep("capture-pixels", () => page.evaluate(async () => {
          if (typeof GLX === "undefined" || !GLX.capturePixels) {
            throw new Error("no GLX.capturePixels on live backend");
          }
          const cap = await Promise.race([
            GLX.capturePixels(),
            new Promise((_, rej) => setTimeout(() => rej(new Error("capturePixels timeout")), 90000)),
          ]);
          const c = document.createElement("canvas");
          c.width = cap.width; c.height = cap.height;
          c.getContext("2d").putImageData(new ImageData(cap.data, cap.width, cap.height), 0, 0);
          let sum = 0, max = 0, n = 0;
          for (let i = 0; i < cap.data.length; i += 401 * 4) {
            const l = (cap.data[i] + cap.data[i + 1] + cap.data[i + 2]) / 3;
            sum += l; if (l > max) max = l;
            n++;
          }
          if (max < 8) throw new Error("capturePixels frame blank (maxLuma=" + max + ")");
          return {
            png: c.toDataURL("image/png").split(",")[1],
            width: cap.width, height: cap.height,
            meanLuma: sum / n, maxLuma: max,
          };
        }), { attempts: 1, delayMs: 0 });
        writeFileSync(join(opts.outDir, "frame.png"), Buffer.from(frameCap.png, "base64"));
        log("capture", `capturePixels ${frameCap.width}x${frameCap.height} meanLuma=${frameCap.meanLuma.toFixed(1)} maxLuma=${frameCap.maxLuma}`);
      } catch (e) {
        log("capture", "skipped (optional GPU readback)", { error: String(e.message || e).slice(0, 120) });
      }
      }
    } else {
      await retryStep("soft-present", () => page.evaluate(async () => {
        if (typeof GLX !== "undefined" && GLX.awaitSoftPresent) {
          await GLX.awaitSoftPresent(15000);
        }
      }));
      markStage("soft-present", { path: "tlx-webgl2", firstPresentComplete: true });
      // TLX on WebGL2 needs a frame-synced readback from its native canvas.
      const canvasB64Glx = await retryStep("screenshot-canvas", () => page.evaluate(() => {
        const g = document.getElementById("game-soft") || document.getElementById("game");
        if (!g || typeof g.toDataURL !== "function") throw new Error("presented canvas has no toDataURL");
        return g.toDataURL("image/png").split(",")[1];
      }));
      writeFileSync(canvasPath, Buffer.from(canvasB64Glx, "base64"));
      log("canvas", "visible presented canvas.png saved");
      try {
        const frameCap = await retryStep("capture-pixels", () => page.evaluate(async () => {
          if (typeof GLX === "undefined" || !GLX.capturePixels) {
            throw new Error("no GLX.capturePixels on live backend");
          }
          // No soft blit (TLX's WebGL2 pin): readPixels only sees the frame in the task that drew
          // it (no preserveDrawingBuffer), so read in the microtask after a render resolves.
          const synced = GLX.softPresent && !GLX.softPresent() && GLX.awaitSoftPresent
            ? GLX.awaitSoftPresent(30000, "frame").then(() => GLX.capturePixels())
            : GLX.capturePixels();
          const cap = await Promise.race([
            synced,
            new Promise((_, rej) => setTimeout(() => rej(new Error("capturePixels timeout")), 30000)),
          ]);
          const c = document.createElement("canvas");
          c.width = cap.width; c.height = cap.height;
          c.getContext("2d").putImageData(new ImageData(cap.data, cap.width, cap.height), 0, 0);
          let sum = 0, max = 0, n = 0;
          for (let i = 0; i < cap.data.length; i += 401 * 4) {
            const l = (cap.data[i] + cap.data[i + 1] + cap.data[i + 2]) / 3;
            sum += l; if (l > max) max = l;
            n++;
          }
          if (max < 8) throw new Error("capturePixels frame blank (maxLuma=" + max + ")");
          return {
            png: c.toDataURL("image/png").split(",")[1],
            width: cap.width, height: cap.height,
            meanLuma: sum / n, maxLuma: max,
          };
        }), { attempts: 1, delayMs: 0 });
        writeFileSync(join(opts.outDir, "frame.png"), Buffer.from(frameCap.png, "base64"));
        // TLX's WebGL2 pin has no #game-soft, so the toDataURL above read a cleared (black) canvas:
        // the frame-synced readback is the real picture.
        if (opts.backend === "three") writeFileSync(canvasPath, Buffer.from(frameCap.png, "base64"));
        log("capture", `capturePixels ${frameCap.width}x${frameCap.height} meanLuma=${frameCap.meanLuma.toFixed(1)} maxLuma=${frameCap.maxLuma}`);
      } catch (e) {
        log("capture", "skipped (optional GPU readback)", { error: String(e.message || e).slice(0, 120) });
      }
    }

    await retryStep("screenshot-page", () =>
      page.screenshot({ path: pagePath, type: "png", timeout: 60000 }));

    const payload = await page.evaluate(() => {
      const diag = __apex.diag({ download: false });
      const env = diag.env || {};
      const view = __apex.render({ what: "view", cols: 80, rows: 24 });
      const lutSrc = (typeof WGX !== "undefined" && WGX.roadLutReady) ? WGX
        : ((typeof GLX !== "undefined" && GLX.roadLutReady) ? GLX : null);
      return {
        backend: env.backend,
        backendState: env.backendState || null,
        // TLX post attachments (#2649 format flags) and the mirror's: a flag arm must show its format here.
        postFormats: (() => { try { const s = GLX.__tlx.postState(); return s && s.formats ? Object.assign({ tagOn: s.attachments > 1 }, s.formats) : null; } catch { return null; } })(),
        mirror: (() => { try { const m = GLX.mirrorState && GLX.mirrorState(); return m ? { ready: m.ready, hdr: m.hdr, w: m.w, h: m.h } : null; } catch { return null; } })(),
        pick: (() => { try { return localStorage.getItem("apex26.gfxBackend"); } catch { return null; } })(),
        bound: (() => { try { return sessionStorage.getItem("apex26.gfxBound"); } catch { return null; } })(),
        fail: (() => { try { return localStorage.getItem("apex26.gfxWgxFail"); } catch { return null; } })(),
        msaa: env.msaa,
        mobile: env.mobile,
        // Ask the BOUND backend, not just WGX. This read was WGX-only, so on
        // the three backend the field could never be anything but null — and a
        // black TLX-WebGPU frame was reported for a whole session as
        // "gpuErrors: null", which read as "no errors" and meant "no reader".
        // GLX carries the bound backend's methods (game.js descriptor-copy).
        gpuErrors:
          (typeof GLX !== "undefined" && GLX.gpuErrors) ? GLX.gpuErrors()
          : (typeof WGX !== "undefined" && WGX.gpuErrors) ? WGX.gpuErrors()
          : null,
        gpuFirstError:
          (typeof GLX !== "undefined" && GLX.gpuFirstError) ? GLX.gpuFirstError() : null,
        // Same trap as gpuErrors above, one lever along. The TLX mirror sweep
        // reports what it FREED, not that it ran, and the probe did not read it
        // at all — so an A/B of the release that blanked a player's phone came
        // back byte-identical in both arms with no way to tell "ran and was
        // harmless" from "never ran". Two earlier versions of that same lever
        // freed ZERO bytes (PERF-FINDINGS 2m, 2r), so "never ran" is the
        // likelier reading and the one the probe could not rule out.
        tlxMirror: (() => {
          try {
            const t = (typeof GLX !== "undefined" && GLX) ? GLX.__tlx : null;
            const m = t && t.memState ? t.memState() : null;
            return (m && m.mirror) || null;
          } catch { return null; }
        })(),
        // Uniform-buffer census for the shared frame block (tlx.js memState):
        // rUbo/rUboKB from three's info.memory, groupVer = the render group's
        // version (must advance per renderer.render() or the frame block is
        // frozen), presentMs = EMA of JS time inside the render calls. Counts
        // are valid on a software adapter; the milliseconds are not.
        tlxMem: (() => {
          try {
            const t = (typeof GLX !== "undefined" && GLX) ? GLX.__tlx : null;
            const m = t && t.memState ? t.memState() : null;
            return m ? { draws: m.draws, calls: m.calls, rUbo: m.rUbo, rUboKB: m.rUboKB,
                         groupVer: m.groupVer, presentMs: m.presentMs, shared: m.sharedUniforms,
                         backendData: m.backendData } : null;
          } catch { return null; }
        })(),
        hasWGX: typeof WGX !== "undefined",
        hasTLX: typeof TLX !== "undefined",
        hasGpu: !!navigator.gpu,
        coveragePct: view && view.coveragePct,
        roadLutReady: lutSrc ? lutSrc.roadLutReady() : null,
        softPresent: (typeof GLX !== "undefined" && GLX.softPresentState)
          ? GLX.softPresentState() : null,
        sky: (function () {
          const g = document.getElementById("game-soft") || document.getElementById("game");
          const ctx = g && g.getContext("2d");
          if (!ctx) return null;
          const p = ctx.getImageData(g.width >> 1, 8, 1, 1).data;
          return [p[0], p[1], p[2]];
        })(),
      };
    });

    assertProbePayload(payload, opts);

    if (consoleLines.length) {
      writeFileSync(join(opts.outDir, "console.txt"), consoleLines.join("\n") + "\n", "utf8");
      log("console", `${consoleLines.length} lines → console.txt`);
    }

    await snapshot();
    const presentation = { ok: true, diagnostics: latestDiagnostics,
      boundary: "renderer display completion; not physical scanout" };
    writeFileSync(join(opts.outDir, "presentation.json"), JSON.stringify(presentation, null, 2));
    stageReceipt.setAdapter(hardwareAdapter || payload.backendState || (payload.hasGpu ? { hasGpu: true } : { hasGpu: false }));
    markStage("artifacts", { backend: payload.backend, softPresent: payload.softPresent });
    attemptExit = 0;
    return { ...payload, hardwareAdapter, frame: frameStats, presentation, stageReceiptPath: stageReceipt.outPath };
  } catch (error) {
    // A blocked page cannot supply a timeout snapshot; retain the last milestone.
    try { latestDiagnostics = await presentationDeadline(1000)("failure diagnostics", () => browser?.contexts()[0]?.pages()[0]?.evaluate(presentationDiagnostics)); } catch (_) { /* retain milestone */ }
    const message = String(error.message || error);
    if (/presentation wall deadline exceeded/.test(message)) stageReceipt.recordDeadline(phase, message.replace(/^presentation wall deadline exceeded:\s*/, ""));
    else stageReceipt.recordFailure(phase, error);
    attemptExit = 1;
    error.presentation = { ok: false, phase, diagnostics: latestDiagnostics, error: message };
    writeFileSync(join(opts.outDir, "presentation.json"), JSON.stringify(error.presentation, null, 2));
    writeFileSync(join(opts.outDir, "console.txt"), consoleLines.join("\n"));
    throw error;
  } finally {
    markStage("shutdown", { attemptExit });
    stageReceipt.finish(attemptExit);
    // Harness shutdown force-reaps owned BrowserServer processes after its
    // bounded graceful close, drains servers, and invalidates pending launches.
    // Keep ownership until that path finishes rather than swallowing close timeouts.
    await shutdown();
  }
}

let exitCode = 0;
let result = null;
let lastError = null;

log("start", JSON.stringify({
  backend: opts.backend, track: opts.track, lite: opts.lite, iphone: opts.iphone,
  tlxWebgpu: opts.tlxWebgpu, lavapipe: opts.lavapipe, hardware: opts.hardware,
  cam: opts.cam, outDir: opts.outDir, retries: opts.retries,
}));

for (let attempt = 1; attempt <= opts.retries; attempt++) {
  clearAttemptArtifacts();
  try {
    const payload = await presentationDeadline(opts.presentMs + 7000)("whole attempt", () => runProbeAttempt(attempt));
    result = {
      ok: true,
      attempt,
      outDir: opts.outDir,
      track: opts.track,
      backend: opts.backend,
      lite: opts.lite,
      iphone: opts.iphone,
      tlxWebgpu: opts.tlxWebgpu,
      lavapipe: opts.lavapipe,
      hardware: opts.hardware,
      cam: opts.cam,
      logPath,
      ...payload,
      files: artifactFiles(),
    };
    writeFileSync(join(opts.outDir, "state.json"), JSON.stringify(result, null, 2));
    log("done", "PASS", { attempt, backend: payload.backend });
    break;
  } catch (e) {
    lastError = e;
    log("attempt", `FAIL ${attempt}/${opts.retries}`, { error: String(e.message || e).slice(0, 300) });
    if (mayRetry(e, attempt, opts.retries)) {
      log("attempt", `waiting ${opts.retryDelayMs}ms before retry`);
      await sleep(opts.retryDelayMs);
      await shutdown();
      continue;
    }
    exitCode = 1;
    result = {
      ok: false,
      attempt,
      outDir: opts.outDir,
      track: opts.track,
      backend: opts.backend,
      lite: opts.lite,
      iphone: opts.iphone,
      tlxWebgpu: opts.tlxWebgpu,
      lavapipe: opts.lavapipe,
      hardware: opts.hardware,
      cam: opts.cam,
      logPath,
      error: String(e.message || e),
      presentation: e.presentation || { ok: false, diagnostics: null },
      files: artifactFiles(),
    };
    writeFileSync(join(opts.outDir, "state.json"), JSON.stringify(result, null, 2));
    log("done", "FAIL", { error: result.error });
    break;
  }
}

try {
  console.log(JSON.stringify(result, null, 2));
} finally {
  await shutdown();
}
process.exit(exitCode);

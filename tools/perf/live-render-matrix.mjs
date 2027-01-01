#!/usr/bin/env node
// live-render-matrix.mjs — #2572 render live-debug matrix on a runner that can draw.
// @doc #2572 render matrix: rebuild A/B, context loss, quality tiers, visibility/resize, night/mirror per backend.
// @skill renderer-debug
//
//   node tools/perf/live-render-matrix.mjs --backend three|webgl2 | --leg glx|tlx-gl|tlx-native [--gl-fallback 1|0] [--cap-scale N] [--max-frames N]
//        [--tracks bahrain,monaco] [--cycles 3] [--rows 1,2,3,4,5] [--json PATH]
//
// Rows (issue #2572 "Done when"):
//   1 rebuild   race(a), race(b) x cycles: GL create-delete live count per visit; the SAME circuit must
//               return to the same live count on visits 2..N (visit 1 pays one-time caches). TLX adds
//               renderer.info.memory geometries/textures, the only figures on WebGPU; without them: skip.
//   2 ctxloss   WEBGL_lose_context.loseContext() 400 ms after a race() call (inside the track build) and
//               again on a settled race; verdict = frames advance again and the canvas is not stuck black
//               within the deadline (a reload is accepted: the probe re-boots and checks the same).
//   3 tiers     renderScale 1 -> 0.6 -> 1, govHold on/off with mirror on; NaN scan of every uniform upload
//               (sun direction, camera matrices, light positions arrive as uniform*fv / uniformMatrix*fv).
//   4 vis       visibilitychange hidden/visible and pageshow{persisted:true}; resize 844x390 <-> 390x844.
//   5 night     race(…, "night") with mirror on/off and matTex(0/1).
// --max-frames N caps every frames-advance wait (the 15- and 20-frame waits shrink to N; a value above a
// wait raises nothing). --min-frames is its old name, kept as an alias (gpu-census.yml passes it as a cap).
// The browser is FULL Chromium, as in gpu-census.mjs: harness.mjs's default does not know the Mac layout of Chrome for
// Testing and fell through to the headless shell there (#16107). When the native leg still binds WebGL2, `fallback` in
// the JSON and the `=` line is the renderer's own reason.
// Every row ends in a verdict: pass | fail | skip (with why). A scenario that throws is a fail with the
// error, never silently dropped. The JSON is checkpointed after every row so a CI timeout keeps the rest.
// No js/ edit: this only drives __apex and wraps WebGL2 at the prototype, before any page script runs.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startStaticServer, launchChromium, shutdown, sleep } from "../lib/harness.mjs";
import { fullChromiumPath } from "../lib/chromium-path.mjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const KINDS = ["VertexArray", "Program", "Shader", "Buffer", "Texture", "Framebuffer", "Renderbuffer"];

function parseArgs(argv) {
  const o = { backend: "three", glFallback: null, leg: "", capScale: 1, maxFrames: 20, tracks: ["bahrain", "monaco"], cycles: 3, rows: [1, 2, 3, 4, 5], json: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === "--backend") o.backend = next();
    else if (a === "--leg") o.leg = next();
    else if (a === "--cap-scale") o.capScale = Math.max(0.5, +next() || 1);
    else if (a === "--max-frames" || a === "--min-frames") o.maxFrames = Math.max(2, +next() | 0);   // a CAP on each wait; --min-frames is the old name
    else if (a === "--gl-fallback") o.glFallback = next() !== "0";
    else if (a === "--tracks") o.tracks = next().split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--cycles") o.cycles = Math.max(2, +next() | 0);
    else if (a === "--rows") o.rows = next().split(",").map(Number).filter(Boolean);
    else if (a === "--json") o.json = next();
    else if (a === "-h" || a === "--help") { console.log("usage: node tools/perf/live-render-matrix.mjs --backend three|webgl2 | --leg glx|tlx-gl|tlx-native [--gl-fallback 1|0] [--cap-scale N] [--max-frames N] [--tracks a,b] [--cycles N] [--rows 1,2,3,4,5] [--json PATH]\n  --max-frames N  cap each frames-advance wait at N frames (default 20; a larger value raises nothing). --min-frames N is an alias (the old name)."); process.exit(0); }
    else throw new Error("unknown argument " + a);
  }
  if (o.leg) {
    const L = { glx: ["webgl2", false], "tlx-gl": ["three", true], "tlx-native": ["three", false] }[o.leg];
    if (!L) throw new Error("--leg must be glx, tlx-gl or tlx-native");
    [o.backend, o.glFallback] = L;
  }
  if (!["three", "webgl2"].includes(o.backend)) throw new Error("--backend must be three or webgl2");
  if (o.tracks.length < 2) throw new Error("--tracks needs two circuits");
  if (o.glFallback === null) o.glFallback = o.backend === "three" ? process.env.CENSUS_TLX_GL !== "0" : false;
  return o;
}

// Init script (runs before any page script): GL object counters, context registry, NaN uniform scan.
function initScript([kinds]) {
  if (window.__lrm) return;
  const L = window.__lrm = { gl: {}, ctxs: [], nan: { count: 0, first: null }, uploads: 0, frames: 0 };
  for (const k of kinds) L.gl[k] = { c: 0, d: 0 };
  const P = window.WebGL2RenderingContext && window.WebGL2RenderingContext.prototype;
  if (P) {
    for (const k of kinds) {
      const cr = P["create" + k], de = P["delete" + k];
      if (cr) P["create" + k] = function (...a) { const r = cr.apply(this, a); if (r) L.gl[k].c++; return r; };
      if (de) P["delete" + k] = function (o, ...a) { if (o) L.gl[k].d++; return de.call(this, o, ...a); };
    }
    const scan = (name, dataIdx) => {
      const f = P[name]; if (!f) return;
      P[name] = function (...a) {
        L.uploads++;
        const d = a[dataIdx];
        if (d && d.length) for (let i = 0; i < d.length; i++) if (d[i] !== d[i]) { L.nan.count++; if (!L.nan.first) L.nan.first = name + "[" + i + "] " + (new Error().stack || "").split("\n").slice(2, 4).join(" | "); break; }
        return f.apply(this, a);
      };
    };
    for (const n of ["uniform1fv", "uniform2fv", "uniform3fv", "uniform4fv"]) scan(n, 1);
    for (const n of ["uniformMatrix3fv", "uniformMatrix4fv"]) scan(n, 2);
  }
  // WebGPU promises the renderer awaits. A shader warm holds the game until each one settles, so a stuck warm is named by
  // what is still here (gpuPending, #16190). Counts and labels only. A rejection
  // nobody handles counts here (`reasons`) and no longer raises a page error.
  const G = L.gpu = { open: new Map(), n: 0, settled: 0, rejected: 0, reasons: {}, slowest: [0, ""], device: null, lost: null };
  const track = (proto, name, label) => {
    const f = proto && proto[name]; if (!f) return;
    proto[name] = function (...a) {
      const r = f.apply(this, a), id = ++G.n, at = performance.now(), by = name === "getCompilationInfo" && /_reportShaderDiagnostics/.test(new Error().stack) ? " (three, after a failed pipeline)" : "",
        what = name + by + (label ? " " + label(a) : "");
      if (label && !G.device) { G.device = this; this.lost.then((i) => { G.lost = String(i.reason) + ": " + String(i.message).slice(0, 200); }); }
      G.open.set(id, { what, at });
      const done = (ok, why) => { G.open.delete(id); G.settled++; if (!ok) { G.rejected++; const k = name + ": " + String((why && why.message) || why).slice(0, 300); G.reasons[k] = (G.reasons[k] || 0) + 1; } const ms = Math.round(performance.now() - at); if (ms > G.slowest[0]) G.slowest = [ms, what]; };
      r.then(() => done(true), (e) => done(false, e));
      return r;
    };
  };
  const D = window.GPUDevice && window.GPUDevice.prototype, lab = (a) => String((a[0] && a[0].label) || "").slice(0, 80);
  track(D, "createRenderPipelineAsync", lab); track(D, "createComputePipelineAsync", lab); track(D, "popErrorScope");
  track(window.GPUQueue && window.GPUQueue.prototype, "onSubmittedWorkDone");
  track(window.GPUShaderModule && window.GPUShaderModule.prototype, "getCompilationInfo");
  const gc = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (t, ...r) {
    const c = gc.call(this, t, ...r);
    if (c && /webgl/.test(t) && !L.ctxs.includes(c)) L.ctxs.push(c);
    return c;
  };
  const tick = () => { L.frames++; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}

const none = (n) => !(n > 0);   // absent or zero count: no coerced compare to 0
export const readState = () => {
  const L = window.__lrm, out = { gl: {}, frames: L.frames, nan: L.nan.count, uploads: L.uploads, lost: L.ctxs.map((c) => c.isContextLost()) };
  for (const k in L.gl) out.gl[k] = L.gl[k].c - L.gl[k].d;
  try {
    // window.renderer exists only under ?three-devtools=1; __tlx.memState() reads the same info.memory without it.
    const st = GLX.backendState ? GLX.backendState() : null, m = GLX.__tlx ? GLX.__tlx.memState() : null;
    out.api = st ? st.api : null;
    if (st && st.api !== "webgpu") {   // the renderer's own decision inputs: tlx-debug.js backendState()
      out.bind = {};
      for (const k of ["pin", "hasGpu", "gpuAdapterOk", "gpuCanvasOk", "autoStayGL", "webkitStayGL", "initSwapGL", "forceWebGL"]) out.bind[k] = st[k];
    }
    if (m && Number.isFinite(m.rGeo) && Number.isFinite(m.rTex)) out.tlxMem = { geometries: m.rGeo, textures: m.rTex };
    if (m && Number.isFinite(m.presents)) out.presents = m.presents;
  } catch (_) { /* no renderer yet: the fields stay absent, and rebuildVerdict skips on that */ }
  if (out.api !== "webgpu") {
    try { out.tlxFail = localStorage.getItem("apex26.gfxTlxFail") || undefined; } catch (_) { /* storage blocked */ }
    try { const w = Log.records({ ns: "gfx", level: "warn" }).map((x) => String(x.msg)).filter((x) => /WebGPU|WebGL2|GPU error/.test(x)); if (w.length) out.gfxWarn = w[w.length - 1].slice(0, 300); } catch (_) { /* no Log */ }
  }
  try { out.gpuErrors = window.GLX && GLX.gpuErrors ? GLX.gpuErrors() : undefined; } catch (_) { /* no GLX */ }
  return out;
};

// What a stuck shader warm waits on (#16190): the renderer's own warm record and stage, and the WebGPU promises still open,
// oldest first. `queueAnswers` says whether the same device still finishes new work: false is a wedged GPU process.
export const warmDiag = async () => {
  const out = {}, G = window.__lrm.gpu, now = performance.now();
  try { out.stage = GLX.warmStage ? GLX.warmStage() : null; out.queued = GLX.warmQueued ? GLX.warmQueued() : null; } catch (e) { out.stage = String(e); }
  try { out.warm = GLX.__tlx.memState().warm; } catch (e) { out.warm = String(e); }
  try { out.gpuErrors = GLX.gpuErrors(); } catch (_) { /* no GLX */ }
  try { out.gfxLog = Log.records({ ns: "gfx" }).slice(-8).map((r) => String(r.msg).slice(0, 240)); } catch (_) { /* no Log */ }
  if (!G) return out;
  out.gpu = { calls: G.n, settled: G.settled, rejected: G.rejected, reasons: G.reasons, slowest: G.slowest, lost: G.lost, open: G.open.size,
    oldest: [...G.open.values()].slice(0, 12).map((x) => [x.what, Math.round(now - x.at)]) };
  if (G.device) out.queueAnswers = await Promise.race([G.device.queue.onSubmittedWorkDone().then(() => true, (e) => String(e)), new Promise((r) => setTimeout(r, 3000, false))]);
  if (out.gpu) out.gpu.openAfterProbe = G.open.size - (out.queueAnswers === false ? 1 : 0);   // fewer than `open`: the late answers were waiting for device traffic
  return out;
};

// Why the renderer is not on WebGPU, from one readState() sample: tlx.js's forceWebGL decision in its own order, then what
// it recorded (gfxTlxFail, the last gfx warning). null = it is on WebGPU, or no renderer has bound and none has failed.
export function fallbackReason(s) {
  if (s.api === "webgpu" || (!s.api && !s.tlxFail)) return null;
  const b = s.bind || {};
  const why = !s.api ? "TLX unavailable, the game bound GLX"
    : b.pin === "1" ? "pinned to WebGL2 (apex26.tlxForceGL=1)"
    : b.hasGpu === false ? "no navigator.gpu in this browser"
    : b.gpuAdapterOk === false ? "requestAdapter() gave no adapter"
    : b.gpuCanvasOk === false ? "no webgpu canvas context"
    : b.autoStayGL ? "this tab lost WebGPU earlier (session tlxAutoGL)"
    : b.webkitStayGL ? "this device failed WebGPU earlier (tlxWebKitGL)"
    : b.initSwapGL ? "three swapped in its WebGL2 backend during init"
    : b.forceWebGL ? "WebGPU init failed" : "no reason reported";
  return [why, s.tlxFail, s.gfxWarn].filter(Boolean).join(" | ");
}

// Full Chromium: a known layout, else the path Playwright itself installs to. Never the headless shell.
export const browserPath = (known = fullChromiumPath, bundled = () => createRequire(import.meta.url)("playwright").chromium.executablePath()) => known() || bundled();

// The `=` line's payload, saved as report.summary.
export const summarize = (o, report) => ({
  backend: o.backend, glFallback: o.glFallback, verdicts: Object.fromEntries(Object.entries(report.rows).map(([k, v]) => [k, v.verdict])),
  leg: o.leg, fallback: report.fallback, pageErrors: report.errors.length, fatal: !!report.fatal,
});

// Row 1's verdict. Visit 1 pays one-time caches, so visits 2..N are compared with visit 2. "Nothing changed" is a pass
// only when something that can leak was read (#15401): the GL counters see nothing on WebGPU, so there it takes tlxMem.
export function rebuildVerdict(visits, tracks, wantApi = null) {
  const skip = (skipWhy) => ({ verdict: "skip", skipWhy });
  const flat = {}, basis = new Set();
  for (const id of tracks) {
    const vs = visits.filter((v) => v.track === id).slice(1);
    if (vs.length < 2) return skip(id + ": needs 3 visits, visit 1 is not compared");
    const other = wantApi && vs.find((v) => v.api !== wantApi);
    if (other) return skip(`${id}: this leg measures ${wantApi}, the renderer ran on ${other.api || "unknown"} (${fallbackReason(other) || "no reason reported"})`);
    const mem = vs.every((v) => v.tlxMem), gl = vs.every((v) => v.api !== "webgpu" && KINDS.some((k) => v.gl[k] > 0));
    if (!mem && !gl) return skip(id + ": no renderer memory figures and no live GL objects to compare");
    if (gl) basis.add("gl-live-objects");
    if (mem) basis.add("renderer.info.memory");
    flat[id] = vs.every((v) => (!gl || KINDS.every((k) => v.gl[k] === vs[0].gl[k]))
      && (!mem || (v.tlxMem.geometries === vs[0].tlxMem.geometries && v.tlxMem.textures === vs[0].tlxMem.textures)));
  }
  return { verdict: Object.values(flat).every(Boolean) ? "pass" : "fail", basis: [...basis], sameLiveCountAfterFirstVisit: flat };
}

// Did the renderer draw between two readState() samples, and what says so: TLX's own present counter on WebGPU, GL
// uniform uploads with a live context otherwise, and rAF frames (which prove no drawing) only when neither exists.
export function drawingEvidence(before, after) {
  const presents = Number.isFinite(before.presents) && Number.isFinite(after.presents);
  if (presents && (after.api === "webgpu" || !after.lost.length)) return { drawing: after.presents > before.presents, drawingBasis: "tlx-presents" };
  if (after.lost.length) return { drawing: after.uploads > before.uploads && !after.lost.every(Boolean), drawingBasis: "gl-uniform-uploads" };
  return { drawing: after.frames > before.frames, drawingBasis: "raf-frames-only" };
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const srv = await startStaticServer(ROOT);
  const args = ["--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--enable-precise-memory-info"];
  if (process.platform === "linux") args.push("--use-angle=swiftshader");
  const executablePath = browserPath();
  const browser = await launchChromium({ args, executablePath });
  const wantApi = o.backend === "three" && !o.glFallback ? "webgpu" : null;
  const report = { backend: o.backend, glFallback: o.glFallback, platform: process.platform, chromium: { version: browser.version(), exe: executablePath.split("/").pop() }, fallback: null, rows: {}, errors: [] };
  const save = () => { if (o.json) { mkdirSync(dirname(o.json), { recursive: true }); writeFileSync(o.json, JSON.stringify(report, null, 2)); } };
  const read = async (page) => {
    const s = await page.evaluate(readState);
    if (wantApi && !report.fallback) report.fallback = fallbackReason(s);   // the first one: a later boot can only repeat it
    return s;
  };
  const frames = (page) => page.evaluate(() => window.__lrm.frames);
  const framesAdvance = async (page, n = 20, ms = 90000) => {
    n = Math.min(n, o.maxFrames); ms *= o.capScale;
    const f0 = await frames(page);
    try { await page.waitForFunction(([f, k]) => window.__lrm.frames >= f + k, [f0, n], { polling: 100, timeout: ms }); return true; } catch (_) { return false; }
  };
  const drawing = async (page) => {
    try {
      const before = await read(page);
      await framesAdvance(page, 3, 30000);
      return drawingEvidence(before, await read(page));
    } catch (e) { return { drawing: false, drawingBasis: "unreadable: " + String(e && e.message || e).slice(0, 120) }; }
  };
  const mkPage = async () => {
    const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
    await ctx.addInitScript(([be, force]) => {
      window.__TEST_MODE = true;
      try {
        localStorage.setItem("apex26.gfxBackend", be);
        if (force) localStorage.setItem("apex26.tlxForceGL", "1");
        localStorage.setItem("apex26.tyreWear", JSON.stringify("off"));
      } catch (_) { /* storage blocked */ }
    }, [o.backend, o.backend === "three" && o.glFallback]);
    await ctx.addInitScript(initScript, [KINDS]);
    await ctx.route("https://api.jolpi.ca/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
    await ctx.route("https://api.openf1.org/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
    const page = await ctx.newPage();
    page.on("pageerror", (e) => report.errors.push(String(e).slice(0, 300)));
    await page.goto(srv.url, { waitUntil: "load" });
    await page.waitForFunction(() => window.__apex && window.__apex.info && typeof Tracks !== "undefined", null, { polling: 100, timeout: 120000 });
    return { ctx, page };
  };
  const tr = (m) => console.log("  " + new Date().toISOString().slice(11, 19) + " " + m);
  const raceTo = async (page, id, tod) => {
    tr("raceTo " + id + (tod ? " " + tod : "") + ": ensureCircuit");
    await page.evaluate(async (t) => { const i = Tracks.LIST.findIndex((x) => x.id === t); if (i >= 0) await window.__apex.ensureCircuit(i); }, id).catch(async (e) => {
      const lazy = await page.evaluate(() => { try { return Log.records().filter((r) => /lazy load timed out|circuit payload/.test(String(r.msg))).map((r) => String(r.msg).slice(0, 160)); } catch (_) { return null; } }).catch(() => null);
      console.log("= lazy-load " + id + " " + JSON.stringify(lazy));
      throw e;
    });
    tr("raceTo " + id + ": race()");
    await page.evaluate(([t, d]) => (d ? window.__apex.race(t, d) : window.__apex.race(t)), [id, tod || ""]);
    tr("raceTo " + id + ": waiting for info().track");
    await page.waitForFunction((t) => { const i = window.__apex.info(); return i.track != null && (i.track === t || (i.track && i.track.id === t)); }, id, { polling: 100, timeout: 120000 });
    tr("raceTo " + id + ": track up, waiting for frames");
    await framesAdvance(page, 15);
    tr("raceTo " + id + ": done");
  };
  // Page state at a timeout: where the row was stuck (info, last Log lines, frames, context-lost flags).
  const diag = (pg) => Promise.race([
    pg.evaluate(() => { let info = null, log = []; try { info = window.__apex.info(); } catch (e) { info = String(e); } let lazy = []; try { const rs = Log.records(); log = rs.slice(-12).map((r) => String(r.msg).slice(0, 140)); lazy = rs.filter((r) => /lazy load timed out|circuit payload/.test(String(r.msg))).map((r) => String(r.msg).slice(0, 160)); } catch (_) { /* no Log */ } return { info, log, lazy, frames: window.__lrm.frames, lost: window.__lrm.ctxs.map((c) => c.isContextLost()) }; }),
    sleep(5000).then(() => ({ blocked: "page.evaluate did not answer in 5 s (main thread stuck)" })),
  ]).catch((e) => ({ err: String(e) }));
  // Each row is capped (a hung row used to eat the whole job) and a failed row gets a fresh page, so one
  // failure does not poison the rows after it.
  const ROW_CAP = { rebuild: 200000 * o.capScale, ctxloss: 150000 * o.capScale, visibility: 120000 * o.capScale, tiers: 100000 * o.capScale, night: 100000 * o.capScale }, DEFAULT_CAP = 90000 * o.capScale;   // a capped row is "timeout" (inconclusive), never a silent pass
  const row = async (n, name, fn) => {
    if (!o.rows.includes(n)) return;
    const r = report.rows[name] = { verdict: "fail", notes: [] };
    const t0 = Date.now();
    console.log("= row " + name + " start");
    let timer;
    try {
      const cap = new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error("row timeout " + (ROW_CAP[name] || DEFAULT_CAP) + " ms"), { timedOut: true })), ROW_CAP[name] || DEFAULT_CAP); });
      Object.assign(r, await Promise.race([fn(r), cap]));
    } catch (e) { r.verdict = e && e.timedOut ? "timeout" : "fail"; r.error = String(e && e.message || e).slice(0, 400); }
    clearTimeout(timer);
    if (r.verdict === "timeout" || r.verdict === "fail") { r.diag = await diag(page); console.log("= diag " + name + " " + JSON.stringify(r.diag).slice(0, 1500)); }
    if (wantApi) {   // a finished row says so too: failed pipelines and slow answers are evidence either way
      r.warm = await Promise.race([page.evaluate(warmDiag), sleep(8000).then(() => ({ blocked: true }))]).catch((e) => ({ err: String(e) })); console.log("= warm " + name + " " + JSON.stringify(r.warm).slice(0, 6000)); }
    r.ms = Date.now() - t0;
    { const { diag: _d, warm: _w, ...pub } = r; console.log("= result " + name + " " + JSON.stringify(pub).slice(0, 3500)); }
    console.log("= row " + name + " " + r.verdict + (r.error ? " " + r.error : ""));
    save();
    if (r.verdict === "fail" || r.verdict === "timeout") {
      try { await ctx.close(); } catch (_) { /* already gone */ }
      ({ ctx, page } = await mkPage());
    }
  };
  let ctx, page;
  try {
    ({ ctx, page } = await mkPage());
    report.boot = await read(page);
    const [A, B] = o.tracks;

    await row(1, "rebuild", async () => {
      const visits = [];
      for (let c = 1; c <= o.cycles; c++) for (const id of [A, B]) {
        await raceTo(page, id);
        await sleep(2000);
        visits.push({ cycle: c, track: id, ...(await read(page)) });
      }
      return { ...rebuildVerdict(visits, [A, B], wantApi), visits };
    });

    await row(2, "ctxloss", async () => {
      const out = { phases: {} };
      const lose = (p) => p.evaluate(() => { const c = window.__lrm.ctxs.find((x) => !x.isContextLost()); const e = c && c.getExtension("WEBGL_lose_context"); if (!e) return "no-ext"; e.loseContext(); return "lost"; });
      // After a loss the game must end drawing again: GLX/TLX self-heal by reloading the page on a timer
      // (glx.js "SELF-HEAL"), or the context is restored. A context that stays lost with the page still up is the
      // stuck-black-frame failure #2572 asks about.
      const afterLoss = async (p, label) => {
        const ph = out.phases[label];
        ph.reloaded = await p.waitForEvent("framenavigated", { timeout: 30000, predicate: (f) => f === p.mainFrame() }).then(() => true).catch(() => false);
        if (ph.reloaded) {
          await p.waitForFunction(() => window.__apex && window.__apex.info, null, { polling: 100, timeout: 120000 });
        } else {
          ph.stillLost = await p.evaluate(() => window.__lrm.ctxs.map((c) => c.isContextLost())).catch(() => null);
          ph.stuck = !!ph.stillLost && ph.stillLost.every(Boolean);
        }
        tr("ctxloss " + label + ": reloaded=" + ph.reloaded + (ph.stuck ? " STUCK (context lost, page not reloaded)" : ""));
      };
      out.phases.duringBuild = {};
      await raceTo(page, A);
      const call = page.evaluate((t) => window.__apex.race(t), B).catch(() => {});
      await sleep(400);
      out.phases.duringBuild.lose = await lose(page);
      await call;
      await afterLoss(page, "duringBuild");
      await raceTo(page, A);
      out.phases.settled = {};
      out.phases.settled.lose = await lose(page);
      await afterLoss(page, "settled");
      await raceTo(page, A);
      const advanced = await framesAdvance(page, 4, 60000), drew = await drawing(page);
      out.endsDrawing = advanced && drew.drawing; out.drawingBasis = drew.drawingBasis;
      const noExt = out.phases.duringBuild.lose === "no-ext" || out.phases.settled.lose === "no-ext";
      const stuck = out.phases.duringBuild.stuck || out.phases.settled.stuck;
      return { ...out, verdict: noExt ? "skip" : (out.endsDrawing && !stuck) ? "pass" : "fail", ...(noExt ? { skipWhy: "WEBGL_lose_context unavailable on this context (WebGPU-backed or blocked)" } : {}) };
    });

    await row(3, "tiers", async () => {
      await raceTo(page, A);
      const before = await read(page);
      const seq = [];
      const step = async (label, fn) => { tr("tiers: " + label); await page.evaluate(fn); await framesAdvance(page, 20, 90000); seq.push({ label, ...(await read(page)) }); };
      await page.evaluate(() => { try { window.__apex.mirror && window.__apex.mirror("on"); } catch (_) { /* hook absent */ } });
      await step("renderScale 0.6", () => window.__apex.renderScale(0.6));
      await step("govHold on", () => window.__apex.govHold(true));
      await step("renderScale 1", () => window.__apex.renderScale(1));
      await step("govHold off", () => window.__apex.govHold(false));
      const perf = await page.evaluate(() => { try { return window.__apex.perf(); } catch (_) { return null; } });
      const after = seq[seq.length - 1];
      const nan = after.nan - before.nan;
      return { verdict: none(nan) && none(after.gpuErrors) ? "pass" : "fail", nanUploadsDuringTiers: nan, firstNan: await page.evaluate(() => window.__lrm.nan.first), uploadsScanned: after.uploads - before.uploads, seq, perf };
    });

    await row(4, "visibility", async () => {
      // The game pauses itself on a hidden tab (platform-session.js "hidden-tab") and does not render while the
      // pause card is up, so: hide -> show -> expect the pause card -> RESUME -> expect GL uploads again. Then rotate
      // while PAUSED and look at the canvas (2 screenshots in all): a resize clears the drawing buffer.
      const out = { cycles: [] };
      const hide = () => page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      const show = () => page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
        Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      });
      const paused = () => page.evaluate(() => { const d = document.getElementById("pausemenu"); return !!d && !d.hidden; });
      const resume = () => page.evaluate(() => { const b = document.getElementById("pm-resume"); if (b) b.click(); });
      const luma = async () => {   // mean luminance (0-255) of the #game canvas, with the pause card hidden for the shot
        await page.addStyleTag({ content: "#pausemenu{visibility:hidden !important}" });
        const png = await page.locator("#game").screenshot({ timeout: 90000 }).catch(() => null);
        await page.evaluate(() => { for (const t of [...document.querySelectorAll("style")]) if (/#pausemenu\{visibility:hidden/.test(t.textContent)) t.remove(); });
        if (!png) return null;
        return page.evaluate(async (b64) => {
          const bmp = await createImageBitmap(await (await fetch("data:image/png;base64," + b64)).blob());
          const c = document.createElement("canvas"); c.width = 32; c.height = 32;
          const x = c.getContext("2d"); x.drawImage(bmp, 0, 0, 32, 32);
          const d = x.getImageData(0, 0, 32, 32).data; let s = 0;
          for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
          return Math.round(s / (32 * 32) * 10) / 10;
        }, png.toString("base64"));
      };
      await raceTo(page, A);
      for (let i = 0; i < 3; i++) {
        tr("visibility: cycle " + i + " hide");
        await hide(); await sleep(1500); await show(); await sleep(500);
        const pausedAfterShow = await paused();
        await resume();
        const adv = await framesAdvance(page, 4, 90000);
        const drew = await drawing(page);
        out.cycles.push({ i, pausedAfterShow, framesAdvance: adv, drawingAfterResume: drew.drawing, drawingBasis: drew.drawingBasis, ...(await read(page)) });
      }
      tr("visibility: rotate while paused");
      await hide(); await sleep(1000); await show();
      out.resizePaused = [];
      for (const [w, h] of [[844, 390], [390, 844]]) {
        const u0 = await page.evaluate(() => window.__lrm.uploads);
        await page.setViewportSize({ width: w, height: h });
        await sleep(2500);
        const u1 = await page.evaluate(() => window.__lrm.uploads);
        out.resizePaused.push({ w, h, paused: await paused(), uploadsDuringResize: u1 - u0, canvasLuma: w === 390 ? await luma() : undefined });
      }
      await resume();
      out.resizeResume = [];
      for (const [w, h] of [[844, 390], [390, 844], [844, 390]]) {
        await page.setViewportSize({ width: w, height: h });
        const adv = await framesAdvance(page, 4, 90000);
        out.resizeResume.push({ w, h, framesAdvance: adv, ...(await drawing(page)), ...(await read(page)) });
      }
      out.canvasLumaAfterResume = await luma();
      const ok = out.cycles.every((c) => c.pausedAfterShow && c.framesAdvance && c.drawingAfterResume && !c.lost.some(Boolean) && none(c.gpuErrors))
        && out.resizeResume.every((c) => c.framesAdvance && c.drawing && !c.lost.some(Boolean) && none(c.gpuErrors));
      const blackWhilePaused = out.resizePaused.some((r) => r.canvasLuma != null && r.canvasLuma < 3);
      return { ...out, blackWhilePaused, verdict: ok ? "pass" : "fail" };
    });

    await row(5, "night", async () => {
      await raceTo(page, A, "night");
      const out = { toggles: [] };
      const snap = async (label, fn) => {
        tr("night: " + label);
        if (fn) await page.evaluate(fn);
        const adv = await framesAdvance(page, 20, 90000);
        out.toggles.push({ label, framesAdvance: adv, ...(await drawing(page)), lights: await page.evaluate(() => { try { return window.__apex.lightState(); } catch (_) { return null; } }), ...(await read(page)) });
      };
      await snap("night baseline");
      await snap("mirror off", () => window.__apex.mirror("off"));
      await snap("mirror on", () => window.__apex.mirror("on"));
      await snap("matTex 0", () => window.__apex.matTex(0));
      await snap("matTex 1", () => window.__apex.matTex(1));
      const ok = out.toggles.every((t) => t.framesAdvance && t.drawing && none(t.nan) && none(t.gpuErrors));
      return { ...out, verdict: ok ? "pass" : "fail" };
    });
    await ctx.close().catch(() => {});
  } catch (e) {
    report.fatal = String(e && e.stack || e).slice(0, 800);
  } finally {
    await browser.close().catch(() => {});
    await srv.close?.();
    shutdown();
  }
  report.summary = summarize(o, report);
  save();
  console.log("= live-render-matrix " + JSON.stringify(report.summary));
  process.exit(report.fatal ? 2 : 0);
}

if (isMain(import.meta.url)) main().catch((e) => { console.error(e && e.stack || e); shutdown(); process.exit(2); });

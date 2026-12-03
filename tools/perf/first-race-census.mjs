#!/usr/bin/env node
// tools/perf/first-race-census.mjs — every render pipeline three builds AFTER the lights on a page's FIRST race (#3673).
// @doc First-race pipeline census: TLX WebGPU on Lavapipe, one driven first lap; every createRenderPipeline after
// @doc lights-out with its material key (TLX matCache), object, attributes, render target and winding sign.
//
// The iPhone 14 evidence (docs/notes/DEVICE-FARM-ANALYSIS-2026-10-24.md §4 lever 2): the first race on a unit gets two
// frames over 100 ms that the second race does not, with or without apex26.tlxWarmPlus=1. A pipeline the entry warm
// did not build is compiled synchronously inside the race frame that first draws it. This census names each one so
// the warm list (tlx.js _LATE_LIT / _LATE_FX, the #3640 pattern) can pre-mint it. Read NAMES and COUNTS: build ms on
// Lavapipe are not a phone's.
//
//   node tools/perf/first-race-census.mjs [--track monza] [--tod day] [--lap 100] [--cam helmet] [--no-lavapipe] [--go] [--cpu] [--wx-flip rain] [--cam-flip chase] [--finish]
//        [--ls "apex26.k=v ..."] [--json artifacts/perf/first-race-census.json]
//
// Output: `= first-race-census track=… api=… warm=… pre=N post=M sync=S misses=K dist=…m docs=D navigations=N` and one line per pipeline built
// after lights-out: `  +<s> <state> key=<matCache key|-> <obj> <mat> rt=<target> sx=<±1> attrs=<…> <build ms>`.
// An invalid run saves a partial JSON receipt, prints FAILED plus the reason, and exits 1.
import { exitIfHelp } from "../lib/cli-args.mjs";
exitIfHelp(process.argv[1]?.endsWith("/first-race-census.mjs") ? process.argv.slice(2) : [], "Usage: node tools/perf/first-race-census.mjs [options]\nFirst-race pipeline census: TLX WebGPU on Lavapipe, one driven first lap; every createRenderPipeline after\n--help prints this and exits 0.");
import { startStaticServer, launchChromium, WEBGPU_LAVAPE_CHROMIUM_ARGS, WEBGPU_LAVAPE_ENV } from "../lib/harness.mjs";
import { gotoGame } from "../shot/probe-page.mjs";
import { raceGate } from "../lib/census-entry.mjs";
import { driver } from "../gfx/live-frame-census.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isMain } from "../lib/is-main.mjs";

export function parseArgs(argv) {
  const o = { track: "monza", tod: null, lap: 100, cam: "helmet", lavapipe: true, go: false, cpu: false, wxFlip: null, camFlip: null, finish: false, ls: [], json: "artifacts/perf/first-race-census.json" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === "--track") { o.track = String(v); i++; }
    else if (a === "--tod") { o.tod = String(v); i++; }
    else if (a === "--lap") { o.lap = Math.max(10, Math.min(600, +v || 100)); i++; }
    else if (a === "--cam") { o.cam = String(v); i++; }
    else if (a === "--no-lavapipe") o.lavapipe = false;
    else if (a === "--go") o.go = true;
    else if (a === "--cpu") o.cpu = true;
    else if (a === "--wx-flip") { o.wxFlip = String(v); i++; }
    else if (a === "--cam-flip") { o.camFlip = String(v); i++; }
    else if (a === "--finish") o.finish = true;
    else if (a === "--ls") { o.ls = String(v || "").split(/\s+/).filter(Boolean).map((kv) => { const k = kv.indexOf("="); return k > 0 ? [kv.slice(0, k), kv.slice(k + 1)] : null; }).filter(Boolean); i++; }
    else if (a === "--json") { o.json = String(v); i++; }
    else throw new Error("unknown flag: " + a);
  }
  return o;
}

// Page side, after boot: name every pipeline three's backend builds, stamped with the game state it landed in.
export function hookPipelines() {
  const T = typeof GLX !== "undefined" ? GLX.__tlx : null, be = T && T.renderer && T.renderer.backend;
  if (!be || typeof be.createRenderPipeline !== "function") return "no three backend";
  const P = { pipes: [], lightsAt: null, backend: be, wrapper: null };
  const o = be.createRenderPipeline;
  P.wrapper = be.createRenderPipeline = function (ro, promises) {
    const a = performance.now();
    try { return o.apply(this, arguments); } finally {
      try {
        let st = null; try { st = window.__apex.info().state; } catch (_) { /* booting */ }
        if (st === "race" && P.lightsAt == null) P.lightsAt = a;
        const m = ro.material || {}, ob = ro.object || {}, g = ro.geometry || {}, c = ro.context || {};
        let key = null; try { key = T.matKeyOf ? T.matKeyOf(m) : null; } catch (_) { /* older TLX */ }
        const det = ob.matrixWorld && ob.matrixWorld.determinant ? ob.matrixWorld.determinant() : 1;
        const rt = c.renderTarget ? (c.renderTarget.texture && c.renderTarget.texture.name || c.renderTarget.name || "rt") + ":" + c.width + "x" + c.height : "canvas";
        if (P.pipes.length < 600) P.pipes.push({ at: Math.round(a), ms: +(performance.now() - a).toFixed(1), async: !!promises, state: st, key,
          mat: (m.type || "") + ":" + (m.name || ""), transparent: !!m.transparent, side: m.side,
          obj: (ob.type || "") + ":" + (ob.name || "") + (ob.isInstancedMesh ? ":inst" : ""), sx: det < 0 ? -1 : 1,
          attrs: Object.keys(g.attributes || {}).sort().join(","), indexed: !!g.index, rt });
      } catch (_) { /* naming is best-effort; the build itself already returned */ }
    }
  };
  window.__frc = P;
  // Lights-out by the clock too: a race whose first frame builds nothing still marks it.
  (function poll() { try { if (P.lightsAt == null && window.__apex.info().state === "race") P.lightsAt = performance.now(); } catch (_) { /* booting */ }
    if (P.lightsAt == null) requestAnimationFrame(poll); })();
  return "ok " + (be.isWebGPUBackend ? "webgpu" : be.isWebGLBackend ? "webgl2" : "unknown");
}

// Page side: per-stage ms of the last count frames and the first race frames (#3673 goal 3: the device's first race frame
// spent 65 ms in physics). One row per game frame: [state, frame ms, {stage: ms}] from PerfSpans begin/end pairs.
// cpu (--cpu): console.profile() around race frames 1-3 and 120-122; the CDP session saves both .cpuprofile files.
export function hookFrames(cpu) {
  if (typeof PerfSpans === "undefined" || window.__frcFrames) return "no PerfSpans";
  const F = window.__frcFrames = { count: [], race: [], n: 0 };
  let cur = null; const open = {};
  const b0 = PerfSpans.begin, e0 = PerfSpans.end;
  PerfSpans.begin = function (n) { const t = performance.now();
    if (n === "frame") { let st = null; try { st = window.__apex.info().state; } catch (_) { /* booting */ } cur = { st, t, ms: {} };
      if (st === "race" && ++F.n && cpu) { if (F.n === 1) console.profile("first"); if (F.n === 120) console.profile("steady"); } }
    open[n] = t; return b0.apply(this, arguments); };
  PerfSpans.end = function (n) { const t = performance.now();
    if (cur && open[n] != null) { cur.ms[n] = +((cur.ms[n] || 0) + t - open[n]).toFixed(1); open[n] = null; }
    if (n === "frame" && cur) { const row = [cur.st, +(t - cur.t).toFixed(1), cur.ms];
      if (cpu && cur.st === "race") { if (F.n === 3) console.profileEnd("first"); if (F.n === 122) console.profileEnd("steady"); }
      if (cur.st === "count") { F.count.push(row); if (F.count.length > 10) F.count.shift(); } else if (cur.st === "race" && F.race.length < 15) F.race.push(row); cur = null; }
    return e0.apply(this, arguments); };
  return "ok";
}

// Init-script body (#5283): the hooks used to go in with a one-shot page.evaluate after boot, so a reload between
// the hook and the final read (race entry, a boot-guard repair) dropped window.__frc and the read threw. As an init
// script they re-install in every document once GLX.__tlx / PerfSpans exist, and a document's pipelines are carried
// over a reload in sessionStorage (pagehide) so window.__frcPrev lists the earlier documents.
export function installScript(cpu) {
  return `(() => {
  const hookPipelines = ${hookPipelines.toString()};
  const hookFrames = ${hookFrames.toString()};
  const KEY = "apex26.frcPrev";
  try { window.__frcPrev = JSON.parse(sessionStorage.getItem(KEY) || "[]"); } catch (_) { window.__frcPrev = []; }
  addEventListener("pagehide", () => { try { const P = window.__frc;
    if (P) sessionStorage.setItem(KEY, JSON.stringify([...window.__frcPrev, { url: location.href, hook: window.__frcHook || null, pipes: P.pipes, lightsAt: P.lightsAt }])); } catch (_) { /* quota: best-effort */ } });
  let pipesOk = false, framesOk = false, tries = 0;
  (function tryHook() {   // every 50 ms until both hook, for at most ~4 min (the boot's own ceiling is 180 s)
    try { if (!pipesOk) { const r = hookPipelines(); if (r.startsWith("ok")) { pipesOk = true; window.__frcHook = r; } } } catch (_) { /* booting */ }
    try { if (!framesOk) { const r = hookFrames(${cpu ? "true" : "false"}); framesOk = r === "ok" || !!window.__frcFrames; } } catch (_) { /* booting */ }
    if ((!pipesOk || !framesOk) && ++tries < 4800) setTimeout(tryHook, 50);
  })();
})();`;
}

/** Page-side receipt. Verify the wrapper is still bound to the current backend. */
export function readPost() {
  const P = window.__frc, D = window.__lfDrive || {};
  const T = typeof GLX !== "undefined" ? GLX.__tlx : null, be = T?.renderer?.backend;
  let ms = null;
  try { ms = T?.memState?.(); } catch (_) { /* material diagnostics are optional */ }
  return { hookActive: !!(P?.wrapper && P.backend === be && be.createRenderPipeline === P.wrapper),
    api: be?.isWebGPUBackend === true ? "webgpu" : be?.isWebGLBackend === true ? "webgl2" : null,
    pipes: P?.pipes ?? null, lightsAt: P?.lightsAt ?? null, prev: window.__frcPrev || [],
    dist: D.dist ?? null, off: D.off, err: D.err, matMissKeys: ms?.matMissKeys,
    frames: window.__frcFrames || null, mat: ms ? [ms.matHit, ms.matMiss, ms.matEvict] : null };
}

/** The console summary and exit code of a complete or partial census. */
export function summarize(r, o) {
  const post = r.post || {};
  const hookLost = post.hookActive !== true || !Array.isArray(post.pipes);
  const targetDist = o.lap * 50;
  const failures = [];
  if (hookLost) failures.push("hookLost");
  if (post.api !== "webgpu") failures.push("wrongBackend");
  if (!Number.isFinite(post.dist) || post.dist < targetDist) failures.push("incompleteDrive");
  if (r.error) failures.push(r.error.stage);
  const docs = [...(post.prev || []), { pipes: post.pipes || [], lightsAt: post.lightsAt }];
  const all = docs.flatMap((d) => d.pipes || []);
  const late = [], groups = [];
  for (const d of docs) { const x = latePipelines(d.pipes, d.lightsAt); late.push(...x.late); groups.push(...x.groups.map((g) => ({ ...g, lightsAt: d.lightsAt }))); }
  const missNew = (post.matMissKeys || []).filter((k) => !((r.pre || {}).matMissKeys || []).includes(k));
  const navs = (r.navigations || []).length;
  const lines = [];
  lines.push(`= first-race-census${failures.length ? " FAILED " + failures.join(",") : ""} track=${o.track} tod=${o.tod || "default"} hook=${r.hook} lavapipe=${o.lavapipe} ` +
    `pre=${all.length - late.length} post=${late.length} sync=${late.filter((p) => !p.async).length} groups=${groups.length} misses=${missNew.length} dist=${Number.isFinite(post.dist) ? Math.round(post.dist) + "m" : "unknown"}` +
    ` docs=${docs.length} navigations=${navs}` +
    // matMiss / matEvict deltas over the lap: an evicted warm material is re-minted as a NEW identity, so its pipelines build again.
    (r.pre && r.pre.mat && post.mat ? ` matMiss=+${post.mat[1] - r.pre.mat[1]} matEvict=+${post.mat[2] - r.pre.mat[2]} (pre ${r.pre.mat.join("/")})` : ""));
  // One line per driven event: the pipelines stamped from it up to the next event.
  const evs = [["wx-flip " + o.wxFlip, r.wxFlipAt], ["cam-flip " + o.camFlip, r.camFlipAt], ["finish", r.finishAt]].filter((e) => e[1] != null);
  for (const [i, [name, at]] of evs.entries()) { const end = i + 1 < evs.length ? evs[i + 1][1] : Infinity;
    lines.push(`  ${name} at ${at}ms: ${all.filter((p) => p.at >= at && p.at < end).length} pipelines built after it`); }
  if (hookLost) lines.push("  hookLost: no active pipeline hook on the final document; navigations: " +
    JSON.stringify(r.navigations || []));
  if (post.api !== "webgpu") lines.push(`  wrongBackend: expected TLX WebGPU, read ${post.api || "no TLX backend"}`);
  if (failures.includes("incompleteDrive")) lines.push(`  incompleteDrive: ${post.dist ?? "unknown"}m of ${targetDist}m`);
  if (r.error) lines.push(`  ${r.error.stage}: ${r.error.message}`);
  for (const p of groups) lines.push(`  +${((p.at - (p.lightsAt || p.at)) / 1000).toFixed(1)}s x${p.n} ${p.state} key=${p.key || "-"} ${p.obj} ${p.mat} ` +
    `rt=${p.rt} sx=${p.sx} tr=${p.transparent} attrs=${p.attrs}${p.indexed ? " idx" : ""} ${p.ms}ms${p.async ? " async" : ""}`);
  for (const k of missNew) lines.push(`  miss ${k}`);
  const fr = post.frames;
  if (fr) for (const [i, row] of [...fr.count.slice(-3), ...fr.race.slice(0, 6)].entries()) lines.push(`  frame ${i} ${row[0]} ${row[1]}ms ${JSON.stringify(row[2])}`);
  if (r.profiles) lines.push("profiles: " + r.profiles.join(" ") + "  (node tools/perf/cpuprofile-summary.mjs <file>)");
  lines.push("json: " + o.json);
  return { hookLost, failures, lines, exitCode: failures.length ? 1 : 0 };
}

/** The pipelines built after lights-out (state "race"), grouped by what a pre-mint keys on. Pure: the unit test runs it. */
export function latePipelines(pipes, lightsAt) {
  const late = (pipes || []).filter((p) => p.state === "race" || (lightsAt != null && p.at >= lightsAt));
  const groups = new Map();
  for (const p of late) {
    const g = `${p.key || p.mat}|${p.obj.replace(/:inst$/, "")}|sx=${p.sx}|${p.attrs}|${p.rt}`;
    const e = groups.get(g); if (e) e.n++; else groups.set(g, { n: 1, first: p });
  }
  return { late, groups: [...groups.values()].map((e) => ({ n: e.n, ...e.first })) };
}

async function run(o) {
  let server, browser, page, stage = "server";
  const out = { started: new Date().toISOString(), ...o };
  try {
    server = await startStaticServer(process.cwd());
    stage = "browser";
    browser = await launchChromium(o.lavapipe ? { args: [...WEBGPU_LAVAPE_CHROMIUM_ARGS, "--headless=new"], env: { ...process.env, ...WEBGPU_LAVAPE_ENV } }
      : { args: ["--enable-unsafe-webgpu", "--disable-background-timer-throttling"] });
    const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 1.5, hasTouch: true, isMobile: true });
    page = await ctx.newPage();
    await page.addInitScript((ls) => {
      window.__TEST_MODE = true;
      localStorage.setItem("apex26.gfxBackend", "three");
      localStorage.setItem("apex26.tlxForceGL", "0");
      localStorage.setItem("apex26.gfxPreset", '"medium"');
      localStorage.setItem("apex26.gfxBootStepMs", "45000");
      for (const [k, v] of ls) localStorage.setItem(k, v);
    }, o.ls);
    await page.addInitScript(driver);
    await page.addInitScript({ content: installScript(o.cpu) });
    // Every main-frame navigation, so a reload between the hook and the final read is named, not guessed (#5283).
    const t0 = Date.now();
    out.navigations = [];
    page.on("framenavigated", (f) => { if (f === page.mainFrame()) out.navigations.push({ atMs: Date.now() - t0, url: f.url() }); });
    const profs = {};
    if (o.cpu) { const cdp = await ctx.newCDPSession(page); await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 100 });
      cdp.on("Profiler.consoleProfileFinished", (e) => { profs[e.title] = e.profile; }); }
    stage = "boot";
    await gotoGame(page, server.url, 180000);
    // The init script hooks once the backend exists; a TLX without createRenderPipeline never reports ok.
    out.hook = await page.waitForFunction(() => window.__frcHook, null, { polling: 100, timeout: 10000 }).then((h) => h.jsonValue()).catch(() => "no three backend");
    out.hookFrames = await page.evaluate(() => (window.__frcFrames ? "ok" : "no PerfSpans"));
    if (out.hook !== "ok webgpu") return out;
    // The device's entry (devicefarm-iphone.mjs KICK_API): race() and the lights run out on their own. --go skips the
    // countdown, so state is "race" before the entry warm even starts and every warm build reads as post-lights.
    stage = "raceEntry";
    await page.evaluate(async ([t, tod, cam, go]) => { const A = window.__apex; await (tod ? A.race(t, tod, "dry") : A.race(t, undefined, "dry"));
      try { A.camera(cam); } catch (_) { /* unknown mode: keep default */ }
      if (go) A.go(); }, [o.track, o.tod, o.cam, o.go]);
    await page.waitForFunction(raceGate, null, { polling: 500, timeout: 300000 });
    out.pre = await page.evaluate(() => { let ms = null; try { ms = GLX.__tlx.memState(); } catch (_) { /* none */ }
      return { matMissKeys: ms && ms.matMissKeys, mat: ms && [ms.matHit, ms.matMiss, ms.matEvict], warm: ms && ms.warm }; });
    stage = "drive";
    await page.evaluate(() => window.__lfDrive.start());
    // --wx-flip <weather>: drive half the distance in the entry weather, flip live (__apex.weather), drive the rest.
    // Every pipeline stamped at or after out.wxFlipAt is one the first wet (or dry) frames compiled mid-race.
    if (o.wxFlip) {
      await page.waitForFunction((m) => window.__lfDrive.dist >= m, o.lap * 25, { polling: 2000, timeout: o.lap * 3000 });
      out.wxFlipAt = await page.evaluate((w) => { const t = Math.round(performance.now()); window.__apex.weather(w); return t; }, o.wxFlip);
    }
    // --cam-flip <mode>: cut to another camera at three quarters distance (a camera the entry warm did not draw with).
    if (o.camFlip) {
      await page.waitForFunction((m) => window.__lfDrive.dist >= m, o.lap * 37.5, { polling: 2000, timeout: o.lap * 4500 });
      out.camFlipAt = await page.evaluate((c) => { const t = Math.round(performance.now()); window.__apex.camera(c); return t; }, o.camFlip);
    }
    await page.waitForFunction((m) => window.__lfDrive.dist >= m, o.lap * 50, { polling: 2000, timeout: o.lap * 6000 });
    await page.evaluate(() => window.__lfDrive.stop());
    // --finish: take the flag (results camera, ceremony, results sheet) and let it draw for 12 s.
    if (o.finish) {
      stage = "finish";
      out.finishAt = await page.evaluate(() => { const t = Math.round(performance.now()); window.__apex.finishRace({ ceremony: true }); return t; });
      await page.waitForTimeout(12000);
    }
    stage = "profiles";
    if (o.cpu) { mkdirSync("artifacts/profiles", { recursive: true });
      out.profiles = Object.entries(profs).map(([k, p]) => { const f = `artifacts/profiles/first-race-${k}.cpuprofile`; writeFileSync(f, JSON.stringify(p)); return f; }); }
  } catch (e) {
    out.error = { stage, message: String(e?.message || e) };
  } finally {
    if (page && !page.isClosed()) {
      let timer;
      try {
        out.post = await Promise.race([page.evaluate(readPost), new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("final page read timed out")), 10000);
        })]);
      } catch (e) {
        out.error ??= { stage: "readPost", message: String(e?.message || e) };
      } finally { clearTimeout(timer); }
    }
    const { failures, exitCode } = summarize(out, o);
    out.verdict = { failures, exitCode };
    mkdirSync(path.dirname(o.json), { recursive: true });
    writeFileSync(o.json, JSON.stringify(out, null, 1));
    if (browser) await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 15000))]);
    if (server?.close) server.close();
  }
  return out;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const r = await run(o);
  const { lines, exitCode } = summarize(r, o);
  for (const l of lines) console.log(l);
  if (exitCode) process.exitCode = exitCode;
}

if (isMain(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });

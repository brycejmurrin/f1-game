#!/usr/bin/env node
// backend-compare — the SAME deterministic scene, screenshotted on each render
// @doc Same deterministic scene on GLX/TLX/WGX + numeric pixel diff (MAD, %px changed) and per-backend console errors.
// @skill playwright-probe
// Workflow: docs/ARCHITECTURE.md §Cross-backend parity (docs/ARCHITECTURE.md is a redirect stub; the folded cross-backend-parity skill).
// backend (GLX webgl2 / TLX three / WGX webgpu), plus a numeric pixel diff.
//
// WHY. The parity suite proves each backend's SURFACE answers; nothing proves
// the pixels agree. Every TLX/WGX look defect so far (transparent cars, ghosted
// opaques, missing sky) shipped past green unit tests because no tool put the
// two frames side by side. This is that tool: one framing, N backends, one
// manifest with per-backend console errors and a mean-abs-diff you can put in
// a commit message.
//
// Usage:
//   node tools/shot/backend-compare.mjs [track] [frac] [cam] \
//     [--backends webgl2,three] [--tod day|dusk|dawn|night] \
//     [--az N] [--el N] [--dist N] [--side -1|1] [--out DIR] [--label NAME]
//   cam = orbit | eye | cinematic | trackside | park   (default: orbit)
//
// Output: <out>/<label>-<backend>.png + <label>-manifest.json. Default out dir
// scratch/captures/backend-compare/ (regenerable, gitignored).
//
// Notes that are traps elsewhere:
//   - The backend pick lives in localStorage and must be set BEFORE the page
//     boots — addInitScript, not evaluate-then-reload.
//   - --backends three pins apex26.tlxForceGL=1 (the spec pin): three's own
//     WebGPU path dies under SwiftShader inside mappedAtCreation uploads.
//   - The diff decodes the CAPTURED PNGs in a 2d canvas. Never diff the live
//     WebGL canvas via drawImage — the drawing buffer is cleared after
//     compositing and you measure the clear, not the frame.
//   - webgpu pixels are blank in-container (Dawn validates, does not execute
//     on this box) — a webgpu row is lifecycle evidence only.
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  launchChromium,
  shutdown,
  sleep,
  startStaticServer,
  WEBGPU_CHROMIUM_ARGS,
} from "../lib/harness.mjs";
import { assertSafePathToken, resolveRepoDefault } from "../lib/output-paths.mjs";
import { fileURLToPath } from "node:url";
import { awaitPresentedFrame, screenshotPresentedCanvas } from "./probe-page.mjs";
import { isMain } from "../lib/is-main.mjs";
import { argReader, exitIfHelp } from "../lib/cli-args.mjs";
import { loadAllModels, reportCaptureFallbacks } from "./capture-fallbacks.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");

// Space form only, and the next token is the value even when it is a flag.
const flag = (argv, name, fallback) => argReader(argv, { eq: false, stop: "" })(name, fallback);

// A shot under this many PNG bytes is a blank canvas (#11019): the run still writes its manifest, then exits 1.
export const BLANK_SHOT_BYTES = 5000;
export function blankShots(shots) { return shots.filter((s) => !(s.bytes >= BLANK_SHOT_BYTES)); }
export function compareExitCode(shots) { return blankShots(shots).length ? 1 : 0; }

// #15401: a comparison is evidence only when each side ran on the renderer it is named after.
export const BACKENDS = ["webgl2", "three", "webgpu"];
export function parseBackends(value) {
  const list = String(value ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const unknown = list.filter((b) => !BACKENDS.includes(b));
  if (!list.length || unknown.length) throw new Error(`--backends takes ${BACKENDS.join(", ")}` + (unknown.length ? `; unknown: ${unknown.join(", ")}` : "; got none"));
  if (new Set(list).size !== list.length) throw new Error(`--backends names one renderer twice: ${list.join(",")}`);
  return list;
}
// One line per shot whose live renderer, before or after the shot, was not the requested one (unreadable counts).
export function rendererMismatches(shots) {
  return shots.flatMap((s) => {
    const wrong = [s.state?.backend, s.state?.backendAfterShot].filter((b) => b !== s.backend);
    return wrong.length ? [`requested ${s.backend}, got ${wrong[0] || "unknown"}`] : [];
  });
}
// The localStorage pick for one side. Always explicit: an unset gfxBackend means TLX, not GLX.
export function backendPins(backend) {
  return { "apex26.gfxBackend": backend, ...(backend === "three" ? { "apex26.tlxForceGL": "1" } : {}) };
}
// Why these shots are not a comparison, one line each; any line makes the run exit 1.
export function comparisonProblems(shots) {
  const wrong = rendererMismatches(shots), blank = blankShots(shots);
  return [
    ...(wrong.length ? [`wrong renderer: ${wrong.join("; ")}`] : []),
    ...(blank.length ? [`blank shot(s) under ${BLANK_SHOT_BYTES} bytes: ${blank.map((s) => s.backend).join(", ")}`] : []),
  ];
}

if (isMain(import.meta.url)) await main();

async function main() {
  const argv = process.argv.slice(2);
  exitIfHelp(argv, `backend-compare — same scene on GLX/TLX/WGX + pixel diff

  node tools/shot/backend-compare.mjs [track] [frac] [cam]
    [--backends webgl2,three] [--tod day] [--out DIR] [--az N] [--el N] [--dist N]
    [--side -1|1]                 trackside cam: which side of the road (default 1)
    [--label NAME]                output file stem (default <track>-<frac%>-<cam>-<tod>)
    [--ls apex26.key=value ...]   (repeatable: localStorage pins set before boot, for kill-switch A/Bs)
    [--gov-free]                  let the perf governor shed tiers / scale during the capture (default: pinned)
    [--lamps-live]                keep the lamp warm-up ramp and flicker (default: pinned off — a night capture
                                  otherwise carries whichever warm-up stage its first presented frame hit)

Default: monza 0.1 orbit → scratch/captures/backend-compare/.`);
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) { if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) i++; continue; }
    positionals.push(argv[i]);
  }
  const [trackId = "monza", fracArg = "0.1", cam = "orbit"] = positionals;
  const safeTrackId = assertSafePathToken(trackId, "track id");
  const safeCam = assertSafePathToken(cam, "camera");
  const frac = parseFloat(fracArg);
  const az = parseFloat(flag(argv, "--az", "45"));
  const el = parseFloat(flag(argv, "--el", "18"));
  const dist = parseFloat(flag(argv, "--dist", "45"));
  const side = parseInt(flag(argv, "--side", "1"), 10) || 1;
  const tod = flag(argv, "--tod", "day");
  // --ls apex26.k=v (repeatable): extra localStorage pins set in the init script,
  // so a kill switch (apex26.tlxAoFold=0 ...) can be A/B'd on the same scene.
  const lsPins = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === "--ls" && i + 1 < argv.length) lsPins.push(argv[++i]);
  let backends;
  try { backends = parseBackends(flag(argv, "--backends", "webgl2,three")); }
  catch (e) { console.error("backend-compare: " + e.message); process.exit(2); }
  const live = argv.includes("--live");   // skip headless(true): screenshot the live loop
  // The governor is PINNED by default (render scale 1, no auto-res, tier hold): SwiftShader frames are
  // slow enough that it shed lamp shadows / post tiers in the ~3 s before the freeze on some runs and not
  // others, so two captures of ONE tree differed by 1.35 mean luma (vegas night, 2026-10-13). --gov-free
  // restores the old behaviour; the manifest's state.perf records tier/scale either way.
  const govFree = argv.includes("--gov-free");
  // The lamp WARM-UP and FLICKER are pinned off by default (lightTune lampWarmup 0, lampFlicker 0): a night
  // capture is the first frame presented after the time-of-day flip, and js/lighting/frame-lights.js ramps
  // every lamp from a dim sodium strike to full over 4-8 s of wall clock. SwiftShader presents a crowded
  // night grid every 6-12 s at tier 0, so the stage that frame carries depends on how slow the tree under
  // test renders — two trees that match at MAD 0.000 with the ramp pinned differed by 13 mean luma with it
  // live (montreal grid chase night, 2026-10-14). --lamps-live keeps the ramp; the manifest's state.lamps
  // says which.
  const lampsLive = argv.includes("--lamps-live");
  const label = assertSafePathToken(
    flag(argv, "--label", `${safeTrackId}-${Math.round(frac * 100)}-${safeCam}-${tod}`), "label");
  const outDir = flag(argv, "--out", null)
    ? resolve(flag(argv, "--out", null))
    : resolveRepoDefault(ROOT, "scratch", "captures", "backend-compare");
  mkdirSync(outDir, { recursive: true });

  const srv = await startStaticServer(ROOT);
  const shots = [];

  async function captureBackend(backend) {
    // WGX needs the full-Chromium WebGPU pins; the others render on SwiftShader GL.
    const args = backend === "webgpu"
      ? [...WEBGPU_CHROMIUM_ARGS]
      : ["--use-angle=swiftshader", "--no-sandbox"];
    const browser = await launchChromium({ args });
    const consoleLines = [];
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      page.on("console", (m) => {
        const t = m.type();
        if (t === "error" || t === "warning") consoleLines.push(`[${t}] ${m.text()}`);
      });
      await page.addInitScript(({ pick, pins }) => {
        try {
          for (const k in pick) localStorage.setItem(k, pick[k]);
          for (const kv of pins) { const eq = kv.indexOf("="); if (eq > 0) localStorage.setItem(kv.slice(0, eq), kv.slice(eq + 1)); }
          sessionStorage.clear();
        } catch (_) {}
      }, { pick: backendPins(backend), pins: lsPins });
      await page.goto(srv.url);
      await page.waitForFunction(() => window.__apex != null, null, { polling: 100, timeout: 30_000 });

      // Models resident BEFORE the build so scenery bakedModel() emits identically.
      await loadAllModels(page);
      await page.evaluate((id) => window.__apex.race(id), safeTrackId);
      await page.waitForFunction(() => window.__apex.info().track != null, null, { polling: 100, timeout: 60_000 });
      if (!govFree) await page.evaluate(() => {
        const a = window.__apex;
        if (a.renderScale) a.renderScale(1);   // scale 1.0 and PerfGov.setAutoRes(false)
        if (typeof PerfGov !== "undefined" && PerfGov.setTierHold) PerfGov.setTierHold(true);
      });
      await sleep(1200);

      // The time-of-day flip settles over frames: set it before the freeze and wait until the game reports
      // it, or the shot can be the previous time of day on a slow software frame.
      if (tod) for (let i = 0; i < 20; i++) {
        const ok = await page.evaluate((tod) => { const a = window.__apex; if (!a.setTimeOfDay) return true; a.setTimeOfDay(tod); return a.setTimeOfDay() === tod; }, tod);
        if (ok) break;
        await sleep(250);
      }
      const state = await page.evaluate(({ frac, cam, az, el, dist, side, tod, lampsLive }) => {
        const a = window.__apex;
        a.go();
        a.park(frac);
        a.freeze(true);
        if (a.setTimeOfDay) a.setTimeOfDay(tod);
        if (!lampsLive && a.lightTune) a.lightTune({ lampWarmup: 0, lampFlicker: 0 });
        if (a.hud) a.hud(false);
        if (cam === "eye") a.eyeAt(frac, 0, 2.5);
        else if (cam === "orbit") a.orbit(frac, az, el, dist);
        else if (cam === "cinematic") a.cinematic(frac, { dist, el });
        else if (cam === "trackside")
          a.view({ s: frac, side, dist, height: Math.max(3, el * 0.35), look: "in" });
        else a.snapCam(); // park/chase only — NEVER after a free-cam call
        a.step && a.step(1 / 60, 4);
        return {
          backend: typeof GLX !== "undefined" ? (GLX.backend || "webgl2") : "none",
          diagBackend: a.diag ? (a.diag({ download: false }).env || {}).backend : null,
          camera: a.camera(),
          perf: a.perf ? (({ tier, autoTier, autoShed, scale, userTier, tierFloor, auto }) => ({ tier, autoTier, autoShed, scale, userTier, tierFloor, auto }))(a.perf()) : null,
          lamps: lampsLive ? "live" : "pinned",
          tod: a.setTimeOfDay ? a.setTimeOfDay() : null,
        };
      }, { frac, cam: safeCam, az, el, dist, side, tod, lampsLive });

      await sleep(1500); // present a few frames with the final framing
      // The chase cam auto-cuts to a broadcast angle after ~2 s idle (mcp-probe
      // traps-camera.md §The chase cam auto-cuts) — for park/chase re-snap
      // immediately before the shot so both backends capture the identical framing.
      if (safeCam === "park") {
        await page.evaluate(() => window.__apex.snapCam());
        await sleep(250);
      }
      await awaitPresentedFrame(page);
      if (!live) {
        await page.evaluate(() => window.__apex.headless(true)); // stop the loop; canvas keeps the last frame
        await sleep(100);
      }
      const path = resolve(outDir, `${label}-${backend}.png`);
      const shot = await screenshotPresentedCanvas(page, { path, skipAwait: true, timeout: 60_000 });
      // A device loss or a self-heal can swap the renderer after `state` was read.
      state.backendAfterShot = await page.evaluate(() => typeof GLX !== "undefined" ? (GLX.backend || "webgl2") : "none");
      const buf = shot.buf;
      const blank = shot.bytes < BLANK_SHOT_BYTES;
      console.log(`  ${backend}: ${path} (${(buf.length / 1024).toFixed(1)} KB) bound=${state.backendAfterShot}`
        + (blank ? "  ⚠ looks blank" : ""));
      // #5790: the software-renderer fallbacks and the models loaded beyond the player's set, beside the image.
      const fallbacks = await reportCaptureFallbacks(page, safeTrackId, (line) => console.log("    " + line));
      shots.push({ backend, path, bytes: buf.length, state, fallbacks, consoleLines });
    } finally {
      await browser.close();
    }
  }

  function pngDataUrl(buf) { return "data:image/png;base64," + Buffer.from(buf).toString("base64"); }

  // Decode both PNGs in a throwaway page and diff — browser-side, no PNG dep.
  // Also writes a contrast-boosted diff-map PNG so the drift is locatable.
  async function diffShots(a, b, diffPath) {
    const browser = await launchChromium({ args: ["--no-sandbox"] });
    try {
      const page = await browser.newPage();
      const { readFileSync, writeFileSync: wf } = await import("node:fs");
      const res = await page.evaluate(async ([ua, ub]) => {
        const load = (u) => new Promise((res, rej) => {
          const img = new Image();
          img.onload = () => res(img); img.onerror = rej; img.src = u;
        });
        const [ia, ib] = await Promise.all([load(ua), load(ub)]);
        const w = Math.min(ia.width, ib.width), h = Math.min(ia.height, ib.height);
        const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
        const ctx = cv.getContext("2d", { willReadFrequently: true });
        const px = (img) => { ctx.clearRect(0, 0, w, h); ctx.drawImage(img, 0, 0); return ctx.getImageData(0, 0, w, h).data; };
        const pa = px(ia), pb = px(ib);
        let sum = 0, diffPx = 0, meanA = 0, meanB = 0;
        const n = w * h;
        const dm = ctx.createImageData(w, h);
        for (let i = 0; i < n * 4; i += 4) {
          const d = Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2]);
          sum += d;
          if (d > 30) diffPx++;
          meanA += pa[i] + pa[i + 1] + pa[i + 2];
          meanB += pb[i] + pb[i + 1] + pb[i + 2];
          const v = Math.min(255, d * 2); // contrast boost
          dm.data[i] = v; dm.data[i + 1] = v; dm.data[i + 2] = v; dm.data[i + 3] = 255;
        }
        ctx.putImageData(dm, 0, 0);
        return {
          w, h,
          meanAbsDiff: +(sum / (n * 3)).toFixed(2),
          pctDiffPixels: +((diffPx / n) * 100).toFixed(2),
          meanRGB: [+(meanA / (n * 3)).toFixed(1), +(meanB / (n * 3)).toFixed(1)],
          diffPng: cv.toDataURL("image/png"),
        };
      }, [pngDataUrl(readFileSync(a.path)), pngDataUrl(readFileSync(b.path))]);
      if (diffPath && res.diffPng) {
        wf(diffPath, Buffer.from(res.diffPng.split(",")[1], "base64"));
      }
      delete res.diffPng;
      return res;
    } finally {
      await browser.close();
    }
  }

  try {
    console.log(`backend-compare: ${safeTrackId} frac=${frac} cam=${safeCam} tod=${tod} → ${outDir}`);
    for (const be of backends) await captureBackend(be);

    const mismatches = rendererMismatches(shots);
    const diffs = [];
    // No diff numbers for a wrong renderer: a near-zero one would read as parity.
    for (let i = 1; i < shots.length && !mismatches.length; i++) {
      const diffPath = resolve(outDir, `${label}-diff-${shots[0].backend}-vs-${shots[i].backend}.png`);
      const d = await diffShots(shots[0], shots[i], diffPath);
      diffs.push({ pair: `${shots[0].backend} vs ${shots[i].backend}`, diffPath, ...d });
      console.log(`  diff ${shots[0].backend} vs ${shots[i].backend}: meanAbsDiff=${d.meanAbsDiff} pctDiffPixels=${d.pctDiffPixels}% meanRGB=${d.meanRGB}`);
    }

    // A parity capture only when every shot drew the full content a real GPU draws and loaded only the player's set.
    const parity = shots.length > 0 && !mismatches.length && shots.every((s) => s.fallbacks && s.fallbacks.parity);
    if (!parity) console.log("  parity: false — a fallback or the wrong renderer was active, or extra models were loaded (see each capture-state line); not a parity capture");
    const manifest = {
      track: safeTrackId, frac, cam: safeCam, tod, az, el, dist, side, parity, mismatches,
      shots: shots.map((s) => ({ ...s, path: s.path })),
      diffs,
    };
    const mPath = resolve(outDir, `${label}-manifest.json`);
    writeFileSync(mPath, JSON.stringify(manifest, null, 2));
    console.log(`wrote ${mPath}`);
    const errs = shots.flatMap((s) => s.consoleLines.filter((l) => l.startsWith("[error]")).map((l) => `${s.backend}: ${l}`));
    if (errs.length) { console.log("console errors:"); for (const e of errs) console.log("  " + e); }
    for (const p of comparisonProblems(shots)) {
      console.error(`backend-compare: ${p} — not a comparison`);
      process.exitCode = 1;
    }
  } catch (err) {
    console.error("backend-compare failed:", err && err.stack || err);
    process.exitCode = 1;
  } finally {
    await shutdown();
  }
}

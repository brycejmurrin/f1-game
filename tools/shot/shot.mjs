#!/usr/bin/env node
// Deterministic scene screenshot via __apex camera hooks + headless Chromium.
// @doc One Chromium session for one or many framed shots (`--batch`); JPEG/raster modes for cheaper sweeps.
// @skill playwright-probe
// Usage:
//   node tools/shot/shot.mjs <trackId> <frac> [cam] [out.png|out.jpg]
//     [--az N] [--el N] [--dist N] [--side -1|1] [--hud] [--tod day|dusk|dawn|night]
//     [--weather dry|wet|rain|overcast|fog]
//     [--jpeg] [--raster] [--team <id>] [--wait <s>]
//   node tools/shot/shot.mjs --batch jobs.json [--jpeg] [--raster]
//
// cam = park | eye | orbit | cinematic | trackside   (default: orbit)
//
// Free-cam modes (eye/orbit/cinematic/trackside) set G.dbgCam instantly —
// NEVER call snapCam() after them (it clears dbgCam back to chase). Only
// `park` uses snapCam, because the chase camera eases.
//
// When assets/pack has baked models, this waits for Assets.loadModels() and
// rebuilds the race once they are resident so scenery()'s bakedModel() calls
// actually emit geometry (boot's first loadTrack can race the prefetch).
//
// Screenshots use screenshotPresentedCanvas (soft/#game-soft → CDP), not
// locator.screenshot: a continuously-animating WebGL canvas never passes
// Playwright's stability check.

import { fileURLToPath } from "node:url";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { dirname } from "node:path";
import {
  launchChromium,
  shutdown,
  chromiumLaunchInfo,
  startStaticServer,
} from "../lib/harness.mjs";
import sharp from "sharp";
import { invoked, pixelEvidence, rendererEvidence } from "./capture-contract.mjs";
import { prefetchCaptureModels, reportCaptureFallbacks, skipBatchesWarning } from "./capture-fallbacks.mjs";
import { awaitCaptureReady, mutateCaptureScene, installProbeInit, screenshotPresentedCanvas, requireHardwareWebGpu } from "./probe-page.mjs";
import {
  SHOT_USAGE,
  parseShotArgv,
  groupJobsByTrack,
  shotSessionKey,
} from "./shot-jobs.mjs";

import { captureContextOptions, captureLaunchOptions, applyCaptureProfile } from "./capture-options.mjs";
import { captureBrowserDiagnostics, assertCaptureGpuCapability, startCaptureTrace } from "./capture-diagnostics.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");
function sourceRevision() {
  try {
    const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", timeout: 3000 }).trim();
    return { head: git("rev-parse", "HEAD"), dirty: !!git("status", "--porcelain", "--untracked-files=no") };
  } catch { return { head: null, dirty: null }; }
}
const SOURCE = sourceRevision();
const reportCapturePhases = process.env.APEX_CAPTURE_PHASES === "1";
let capturePhaseName = "launch";
const capturePhase = (name) => {
  capturePhaseName = name;
  if (reportCapturePhases) console.error(`[capture-phase] ${name}`);
};
const reportCaptureFailure = () => {
  if (reportCapturePhases) console.error(`[capture-failure] ${capturePhaseName}`);
};

// Only the single managed capture worker requests these checkpoints. The
// launcher can prove pre-boot failures and snapshot identities before teardown.
async function captureLeaseCheckpoint(phase) {
  if (process.env.APEX_CAPTURE_LEASE_CONTROL !== "1") return;
  if (!process.connected) throw new Error("Managed capture browser lease channel is unavailable");
  await new Promise((resolve, reject) => {
    const disconnect = () => finish(new Error("Managed capture browser lease channel closed"));
    const reply = (message) => { if (message?.captureLeaseAck === phase) finish(); };
    const timer = setTimeout(() => finish(new Error(`Managed capture ${phase} checkpoint timed out`)), 6500);
    function finish(error) {
      clearTimeout(timer);
      process.off("message", reply);
      process.off("disconnect", disconnect);
      if (error) reject(error);
      else resolve();
    }
    process.on("message", reply);
    process.once("disconnect", disconnect);
    process.send({ captureLeaseCheckpoint: phase }, (error) => { if (error) finish(error); });
  });
}

// Team ORDER is the roster order in js/data/teams.js, which is what the stored
// index means. Read from the source rather than duplicated here.
function teamIdsFromSource() {
  const src = readFileSync(new URL("../../js/data/teams.js", import.meta.url), "utf8");
  return Array.from(src.matchAll(/^ *id: "([a-z]+)",/gm)).map((m) => m[1]);
}

async function pinTeam(page, team) {
  if (!team) return;
  const ids = teamIdsFromSource();
  const idx = ids.indexOf(team);
  if (idx < 0) {
    throw new Error(`unknown team "${team}" — one of: ${ids.join(", ")}`);
  }
  await page.addInitScript((i) => {
    try {
      localStorage.setItem("apex26.team", String(i));
      localStorage.setItem("apex26.driver", "0");
    } catch (_) { /* ignore */ }
  }, idx);
}

async function raceTrack(page, job) {
  const { trackId, tod, weather } = job;
  const traceEntry = reportCapturePhases;
  const entryMessage = (message) => {
    if (message.text().startsWith("[capture-entry] ")) console.error(message.text());
  };
  if (traceEntry) page.on("console", entryMessage);
  let ready;
  try {
    ready = await page.evaluate(async ({ trackId, tod, weather, traceEntry }) => {
      const a = window.__apex;
      let previous;
      const reportEntry = () => {
        if (typeof RaceEntryProfile === "undefined") return;
        // The public profiler hook can build the track while race entry owns it.
        const { marks, legs } = RaceEntryProfile.snapshot();
        const mark = marks.at(-1);
        const status = JSON.stringify({
          mark: mark?.n, markMs: mark?.t, leg: legs.at(-1),
          loading: document.getElementById("loading")?.dataset.phase,
          failed: !!document.getElementById("ld-fail"), visibility: document.visibilityState,
        });
        if (status !== previous) console.info("[capture-entry] " + status);
        previous = status;
      };
      const timer = traceEntry ? setInterval(reportEntry, 5000) : null;
      try {
        a.headless(true);
        const started = await a.race(trackId, tod, weather);
        const info = a.info();
        a.freeze(true);
        a.headless(true);
        return { started, track: info.track, state: info.state };
      } finally {
        if (timer !== null) {
          clearInterval(timer);
          reportEntry();
        }
      }
    }, { trackId, tod, weather, traceEntry });
  } finally {
    if (traceEntry) page.off("console", entryMessage);
  }
  if (ready.started?.track !== trackId || ready.track !== trackId) {
    throw new Error(`race did not enter ${trackId}: ${JSON.stringify(ready)}`);
  }
}

async function frameCamera(page, job) {
  return mutateCaptureScene(page,
    ({ frac, cam, az, el, dist, side, tod, weather, showHud, clear, traffic, noLine, raceCamera, visor }) => {
      const a = window.__apex;
      a.headless(false);
      a.go();
      let lineMode = null, sceneFrac = frac, trafficCars = [];
      if (traffic) {
        // Keep the AI field near the grid for traffic photography. park()
        // deliberately shifts every AI car back 600 m.
        a.jump(frac, 0, 0);
        if (noLine && a.drivingLine) {
          const line = a.drivingLine("off");
          lineMode = line?.mode ?? null;
          if (lineMode !== "off") throw new Error(`could not disable the driving line: ${JSON.stringify(line)}`);
        }
        if (a.step) a.step(1 / 60, 240);
        trafficCars = a.cars ? a.cars().filter((car) => !car.p) : [];
        if (trafficCars.length < 2) throw new Error(`traffic capture needs at least two AI cars; found ${trafficCars.length}`);
        const total = a.info?.().total;
        if (trafficCars.length && Number.isFinite(total) && total > 0) {
          const meanProg = trafficCars.reduce((sum, car) => sum + car.prog, 0) / trafficCars.length;
          sceneFrac = ((meanProg % total) + total) % total / total;
        }
        a.freeze(true);
      } else a.park(frac);
      a.freeze(true);
      if (a.setTimeOfDay && a.setTimeOfDay() !== tod) a.setTimeOfDay(tod);
      // After the tod reload, so the reload cannot reset it; every job pins one (default dry).
      if (a.weather && a.weather() !== weather) a.weather(weather);
      if (a.hud) a.hud(!!showHud);
      if (raceCamera) a.camera(raceCamera);
      if (visor) {
        if (typeof CockpitOpts === "undefined") throw new Error("visor settings unavailable");
        CockpitOpts.setVisor(visor);
      }

      let placed = null;
      if (cam === "eye") a.eyeAt(sceneFrac, 0, 2.5);
      else if (cam === "orbit") placed = a.orbit(sceneFrac, az, el, dist, 1.5, { clear });
      else if (cam === "cinematic") placed = a.cinematic(sceneFrac, { dist, el, clear });
      else if (cam === "trackside")
        placed = a.view({ s: sceneFrac, side, dist, height: Math.max(3, el * 0.35), look: "in", clear });
      else a.snapCam();

      a.step && a.step(1 / 60, 4);
      const vs = a.viewState ? a.viewState() : null;
      const cs = a.camState ? a.camState() : null;
      const dbgCamActive = !!(vs && vs.dbgCamActive) || !!(cs && cs.debug);
      const camera = a.camera();
      if (dbgCamActive && cam !== "park" && camera && typeof camera === "object") {
        camera.mode = cam;
        camera.freeCam = true;
      }
      const raster = a.render ? a.render({ what: "view", cols: 48, rows: 18 }) : null;
      return {
        camera,
        sceneFrac,
        lineMode,
        trafficCars,
        trafficCount: trafficCars.length,
        dbgCamActive,
        models: typeof Assets !== "undefined" && Assets.models ? Assets.models().length : 0,
        camState: cs,
        raster,
        clear: placed && placed.clear ? placed.clear : null,
      };
    },
    job,
  );
}

async function captureJob(page, job, waitMs, modelInfo, diagnostics) {
  capturePhase("frame-camera");
  const frame = await frameCamera(page, job);

  if (job.raster) {
    mkdirSync(dirname(job.out), { recursive: true });
    const payload = {
      out: job.out.replace(/\.(png|jpe?g)$/i, ".raster.json"),
      trackId: job.trackId,
      frac: job.frac,
      cam: job.cam,
      raster: frame.raster,
      camera: frame.camera,
    };
    writeFileSync(payload.out, JSON.stringify(payload, null, 2));
    console.log(`wrote ${payload.out} (raster, no Chromium pixels)`);
    console.log(JSON.stringify({ modelsPrefetch: modelInfo, frame: { camera: frame.camera, dbgCamActive: frame.dbgCamActive } }, null, 2));
    return;
  }

  mkdirSync(dirname(job.out), { recursive: true });
  const presentMs = Math.min(waitMs, 90000);
  capturePhase("present");
  const readiness = await awaitCaptureReady(page, { timeoutMs: presentMs, pauseRender: true });
  const pageScope = job.showHud || job.capture.scope === "page";
  capturePhase("read-png");
  const shot = await screenshotPresentedCanvas(page, {
    path: job.out, skipAwait: true, pauseRender: true, timeout: 60000, type: job.type,
    ...(job.type === "jpeg" ? { quality: job.quality ?? 85 } : {}),
    ...(pageScope ? { forceCdp: true, clip: { x: 0, y: 0, ...page.viewportSize() } } : {}),
  });
  const buf = shot.buf;
  const kb = (buf.length / 1024).toFixed(1);
  capturePhase("verify-pixels");
  const pixels = await pixelEvidence(buf);
  if (!pixels.meaningful) throw new Error(`wrote ${job.out} but scene evidence is ${pixels.classification}`);
  const state = await page.evaluate((wantVisorEvidence) => {
    const a = window.__apex, diag = a.diag({ download: false });
    let visor, lapFraction;
    const info = a.info();
    if (wantVisorEvidence) {
      const position = a.probe()?.s;
      lapFraction = Number.isFinite(position) && info.total > 0 ? position / info.total : null;
      const { body } = document;
      const hud = document.getElementById("hud");
      const hudStyle = hud && getComputedStyle(hud);
      const portStyle = hud && getComputedStyle(hud, "::before");
      visor = {
        setting: typeof CockpitOpts === "undefined" ? null : CockpitOpts.visor(),
        helmet: body.hasAttribute("data-helmet-cam"),
        portPresent: body.hasAttribute("data-visor-port"),
        portDisplayed: !!(hud && !hud.hidden && !body.classList.contains("hud-hidden") &&
          hudStyle.display !== "none" && hudStyle.visibility === "visible" &&
          portStyle.content !== "none" && portStyle.display !== "none" &&
          portStyle.backgroundImage.startsWith("url(")),
      };
    }
    return { diag: { env: { backend: diag.env?.backend, backendState: diag.env?.backendState } },
      seed: a.seed(), renderClock: a.renderClock(), render: a.renderScale(), camera: a.cameraState(), info,
      ...(visor ? { visor, lapFraction } : {}) };
  }, !!job.visor);
  const renderer = rendererEvidence(state.diag, pixels, job.backend);
  let fallbackLine = "";
  const fallbacks = await reportCaptureFallbacks(page, job.trackId, (line) => { fallbackLine = line; });
  if (job.capture.gpu === "hardware" && (job.backend === "webgpu" || job.capture.tlxWebgpu)) {
    const gpu = state.diag.env?.backendState;
    const threeWebgpu = job.capture.tlxWebgpu;
    const invalidAdapter = threeWebgpu
      ? gpu?.softAdapter !== false || gpu?.liteGpu !== false || gpu?.softBlit !== false
      : gpu?.lite !== false || gpu?.minimal !== false || gpu?.softGpu !== false;
    if (gpu?.api !== "webgpu" || invalidAdapter || gpu?.gpuErrors !== 0) {
      throw new Error(`shot: hardware WebGPU renderer gate failed: ${JSON.stringify(gpu)}`);
    }
  }
  writeFileSync(`${job.out}.capture.json`, JSON.stringify({ version: 1, source: SOURCE,
    viewport: page.viewportSize(), frame: { camera: frame.camera, clear: frame.clear, dbgCamActive: frame.dbgCamActive,
      traffic: job.traffic ? { count: frame.trafficCount, cars: frame.trafficCars } : null,
      drivingLine: frame.lineMode ?? undefined },
    job, browser: diagnostics, state, renderer, fallbacks, readiness, pixels,
    image: { path: job.out, bytes: shot.bytes, via: shot.via, scope: pageScope ? "page" : "scene" } }, null, 2) + "\n");
  if (!renderer.positive) throw new Error(`capture requested ${job.backend} but renderer evidence is not healthy: ${JSON.stringify(renderer)}`);
  const st = await sharp(buf).stats();
  const spread = Math.max(...st.channels.slice(0, 3).map((c) => c.stdev));
  const opaque = st.channels.length < 4 || st.channels[3].max > 0;
  if (!opaque || spread < 2) {
    throw new Error(`wrote ${job.out} but it is blank (${opaque ? `pixel spread ${spread.toFixed(2)}` : "every pixel transparent"})`);
  }
  const camWarn = job.cam !== "park" && !frame.dbgCamActive
    ? "  ⚠ free-cam inactive (chase?)"
    : "";
  console.log(`wrote ${job.out} (${kb} KB, ${job.type}, pixel spread ${spread.toFixed(1)})${camWarn}`);
  console.log(`  ${fallbackLine}`);
  const batchWarn = skipBatchesWarning(fallbacks);
  if (batchWarn) console.error(batchWarn);
  console.log(JSON.stringify({ modelsPrefetch: modelInfo, fallbacks, readiness, pixels, renderer, scope: pageScope ? "page" : "scene", frame: { camera: frame.camera, dbgCamActive: frame.dbgCamActive, models: frame.models, clear: frame.clear } }, null, 2));
}

/** Open the same capture path used by the single-shot and batch CLI. Callers
 * sequence capture() and give each request its own outer process deadline. */
export async function openShotSession(plan) {
  let trace, context, page, sessionKey, modelInfo, currentTrack, diagnostics;
  const teamIds = teamIdsFromSource();
  const srv = await startStaticServer(ROOT, plan.capture.cacheAssets
    ? { immutableAssets: { namespace: randomUUID() } } : {});
  function validateJob(job) {
    if (job.capture.gpu !== plan.capture.gpu || job.capture.browser !== plan.capture.browser) {
      throw new Error("batch GPU/browser profiles must match the command's --gpu/--browser flags");
    }
    if (plan.capture.tlxWebgpu && (plan.capture.gpu !== "hardware" || job.backend !== "three")) {
      throw new Error("--tlx-webgpu requires --backend three --gpu hardware for this capture path");
    }
    if (job.team && !teamIds.includes(job.team)) throw new Error(`unknown team "${job.team}"`);
  }
  async function close() {
    try { await captureLeaseCheckpoint("shutdown"); }
    catch (error) { console.error("[shot] capture lease:", error.message); }
    try { await context?.close(); }
    catch (error) {
      reportCaptureFailure();
      throw error;
    } finally {
      capturePhase("shutdown");
      try { if (trace) console.error(`[shot] trace: ${JSON.stringify(await trace.stop())}`); }
      catch (error) { console.error("shot trace failed:", error.message); process.exitCode = 1; }
      await shutdown();
    }
  }

  try {
    // GPU/binary are browser-process choices: fail before launch for mixed requests.
    for (const job of plan.jobs) validateJob(job);
    await captureLeaseCheckpoint("launch");
    const browser = await launchChromium(captureLaunchOptions(plan.capture, {
      backend: plan.jobs.some((job) => job.backend === "webgpu") ? "webgpu" : "three",
    }));
    diagnostics = await captureBrowserDiagnostics(browser, {
      requested: { gpu: plan.capture.gpu, flavor: plan.capture.browser }, executable: chromiumLaunchInfo(browser),
    });
    assertCaptureGpuCapability(diagnostics, plan.capture);
    console.error(`[shot] browser: ${JSON.stringify(diagnostics)}`);
    if (plan.capture.trace) trace = await startCaptureTrace(browser, {
      path: plan.capture.tracePath || `${plan.jobs[0].out}.trace.json`,
    });
    return { capture, close };

    async function capture(job) {
      validateJob(job);
      const key = shotSessionKey(job);
      if (!context || key !== sessionKey || job.capture.isolated) {
        if (context) await context.close();
        // Background service worker updates can reload the page between race
        // entry and framing. Serve the current checkout directly.
        context = await browser.newContext({ ...captureContextOptions(job.capture, { width: 1280, height: 720 }),
          serviceWorkers: "block" });
        page = await context.newPage();
        sessionKey = key;
        currentTrack = null;
        await installProbeInit(page, { backend: job.backend, tlxForceGL: plan.capture.gpu === "llvmpipe",
          ultra: plan.capture.ultra, hardware: plan.capture.gpu === "hardware", tlxWebgpu: plan.capture.tlxWebgpu,
          tlxBatches: true }); // #8472: TLX draws TrackGraph prop batches on SwiftShader too (#8420)
        await pinTeam(page, job.team);
        const url = new URL(srv.snapshotUrl || srv.url);
        if (job.capture.seed != null) url.searchParams.set("seed", job.capture.seed);
        capturePhase("page-boot");
        await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: plan.waitMs });
        await page.waitForFunction(() => window.__apex != null, null, { timeout: plan.waitMs, polling: 100 });
        if (plan.capture.gpu === "hardware" && (job.backend === "webgpu" || plan.capture.tlxWebgpu)) {
          diagnostics.webgpuAdapter = await requireHardwareWebGpu(page);
        }
        await applyCaptureProfile(page, job.capture);
        // #6037 §2: default = models a player's page loads for this track; --all-models opts into the whole pack.
        modelInfo = await prefetchCaptureModels(page, { trackId: job.trackId, allModels: plan.allModels });
      }
      if (currentTrack !== job.trackId) {
        capturePhase("race-entry");
        await raceTrack(page, job);
        currentTrack = job.trackId;
        if (!plan.allModels) modelInfo = await prefetchCaptureModels(page, { trackId: job.trackId, allModels: false });
      }
      try { await captureJob(page, job, plan.waitMs, modelInfo, diagnostics); }
      finally { await page.evaluate(() => window.__apex.headless(true)).catch(() => {}); }
    }
  } catch (error) {
    reportCaptureFailure();
    await close();
    throw error;
  }
}

async function main(argv) {
  exitIfHelp(argv, SHOT_USAGE);
  let plan;
  try { plan = parseShotArgv(argv, ROOT); }
  catch (error) { console.error("shot:", error.message); process.exitCode = 2; return; }
  let session;
  try {
    session = await openShotSession(plan);
    const groups = groupJobsByTrack(plan.jobs);
    if (plan.mode === "batch") {
      console.error(`[shot] batch: ${plan.jobs.length} job(s), ${groups.length} compatible scene group(s), one Chromium`);
    }
    for (const group of groups) {
      for (const job of group.jobs) await session.capture(job);
    }
  } catch (error) {
    if (session) reportCaptureFailure();
    console.error("shot failed:", error.message);
    process.exitCode = 1;
  } finally {
    try { await session?.close(); }
    catch (error) { console.error("shot failed:", error.message); process.exitCode = 1; }
  }
}

if (invoked(import.meta.url)) await main(process.argv.slice(2));

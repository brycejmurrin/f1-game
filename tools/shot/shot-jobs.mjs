// @doc Pure helpers for shot.mjs: CLI/batch job parse, output format, track grouping.
import { readFileSync } from "node:fs";
import { resolve, extname } from "node:path";
import { makeFlags } from "../lib/cli-args.mjs";
import { assertSafePathToken, resolveRepoDefault } from "../lib/output-paths.mjs";

import { parseCaptureOptions, captureViewport, captureScreenshotOptions } from "./capture-options.mjs";

const CAMS = new Set(["park", "eye", "orbit", "cinematic", "trackside"]);
export const WEATHERS = ["dry", "wet", "rain", "overcast", "fog"];

export function flag(argv, name, fallback) {
  const i = argv.indexOf(name);
  if (i < 0 || i + 1 >= argv.length) return fallback;
  return argv[i + 1];
}

export function has(argv, name) {
  return argv.includes(name);
}

function finiteNumber(name, raw) {
  const value = parseFloat(raw);
  if (!Number.isFinite(value)) throw new Error(`bad ${name}: ${raw}`);
  return value;
}

/** Infer capture type from path / --jpeg. JPEG is for human review; PNG for diffs. */
export function imageFormatFor(outPath, { jpegFlag = false } = {}) {
  const ext = extname(String(outPath || "")).toLowerCase();
  if (jpegFlag || ext === ".jpg" || ext === ".jpeg") {
    return { type: "jpeg", quality: 85 };
  }
  return { type: "png", quality: undefined };
}

function defaultOutPath(ROOT, { trackId, frac, cam, type = "png" }) {
  const safeTrackId = assertSafePathToken(trackId, "track id");
  const safeCam = assertSafePathToken(cam, "camera");
  const ext = type === "jpeg" ? "jpg" : "png";
  return resolveRepoDefault(
    ROOT,
    "scratch",
    "captures",
    "playwright-probe",
    `${safeTrackId}-${Math.round(frac * 100)}-${safeCam}.${ext}`,
  );
}

/**
 * One capture job. Defaults match the historical single-shot CLI.
 */
export function normalizeJob(raw, defaults = {}) {
  const trackId = assertSafePathToken(String(raw.trackId ?? raw.track ?? defaults.trackId ?? "monza"), "track id");
  const cam = assertSafePathToken(String(raw.cam ?? defaults.cam ?? "orbit"), "camera");
  if (!CAMS.has(cam)) throw new Error(`unknown cam "${cam}" — park|eye|orbit|cinematic|trackside`);
  const frac = parseFloat(raw.frac ?? defaults.frac ?? 0.1);
  if (!Number.isFinite(frac)) throw new Error(`bad frac: ${raw.frac}`);
  const az = finiteNumber("az", raw.az ?? defaults.az ?? 45);
  const el = finiteNumber("el", raw.el ?? defaults.el ?? 18);
  const dist = finiteNumber("dist", raw.dist ?? defaults.dist ?? 45);
  const side = parseInt(raw.side ?? defaults.side ?? 1, 10) || 1;
  const tod = String(raw.tod ?? defaults.tod ?? "day");
  const weather = String(raw.weather ?? defaults.weather ?? "dry");
  if (!WEATHERS.includes(weather)) throw new Error(`unknown weather "${weather}" — ${WEATHERS.join("|")}`);
  const showHud = !!(raw.hud ?? raw.showHud ?? defaults.showHud);
  const raceCamera = raw.raceCamera ?? defaults.raceCamera;
  const visor = raw.visor ?? defaults.visor;
  if (raceCamera != null && (cam !== "park" || raceCamera !== "helmet")) {
    throw new Error("race camera must be helmet with park placement");
  }
  if (visor != null && (raceCamera !== "helmet" || !showHud || !["clear", "smoke", "off"].includes(visor))) {
    throw new Error("visor must be clear, smoke or off and requires helmet camera with HUD enabled");
  }
  const traffic = !!(raw.traffic ?? defaults.traffic);
  const noLine = !!(raw.noLine ?? defaults.noLine);
  const team = raw.team ?? defaults.team ?? null;
  const baseCapture = defaults.capture || parseCaptureOptions([]);
  const captureArgs = ["--profile", String(raw.profile ?? baseCapture.profile)];
  for (const key of ["width", "height", "dpr", "scope", "gpu", "browser", "type", "quality", "seed"]) {
    const value = raw[key] ?? (raw.profile == null ? baseCapture[key] : key === "width" || key === "height" || key === "type" || key === "quality" ? null : baseCapture[key]);
    if (value != null) captureArgs.push(`--${key}`, String(value));
  }
  if (raw.isolated ?? baseCapture.isolated) captureArgs.push("--isolated");
  const capture = parseCaptureOptions(captureArgs);
  capture.gpuExplicit = raw.gpu != null || baseCapture.gpuExplicit;
  const viewport = captureViewport(capture, { width: 1280, height: 720 });
  const backend = String(raw.backend ?? defaults.backend ?? "three");
  if (!["three", "webgl2", "webgpu"].includes(backend)) throw new Error(`unknown backend "${backend}"`);
  if (!["day", "dusk", "dawn", "night"].includes(tod)) throw new Error(`unknown time of day "${tod}"`);
  const jpegFlag = !!(raw.jpeg ?? defaults.jpeg);
  let out = raw.out ? resolve(String(raw.out)) : null;
  const fmtHint = capture.type ? captureScreenshotOptions(capture) : out ? imageFormatFor(out, { jpegFlag }) : imageFormatFor("", { jpegFlag: jpegFlag || !!defaults.jpeg });
  if (!out) {
    out = defaultOutPath(defaults.ROOT, { trackId, frac, cam, type: fmtHint.type });
  }
  const format = capture.type ? captureScreenshotOptions(capture) : imageFormatFor(out, { jpegFlag: jpegFlag || fmtHint.type === "jpeg" });
  return {
    trackId, frac, cam, az, el, dist, side, tod, weather, showHud, team, out, backend, capture, viewport,
    ...(raceCamera == null ? {} : { raceCamera }),
    ...(visor == null ? {} : { visor }),
    type: format.type,
    quality: format.type === "jpeg" ? capture.quality ?? format.quality ?? 85 : undefined,
    raster: !!(raw.raster ?? defaults.raster),
    // orbit / cinematic / trackside re-site the eye out of scenery (__apex opts.clear, #2253); opt-in so
    // existing shots and survey baselines keep their framing.
    clear: !!(raw.clear ?? defaults.clear), traffic, noLine,
  };
}

/** Parse --batch file: JSON array, `{jobs:[…]}`, or JSONL (one object per line). */
export function loadBatchFile(path) {
  const text = readFileSync(path, "utf8");
  const trimmed = text.trim();
  if (!trimmed) return [];
  // Whole-file JSON first — a JSONL file of `{…}` lines fails this parse.
  try {
    const data = JSON.parse(trimmed);
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.jobs)) return data.jobs;
    throw new Error("batch JSON must be an array or { jobs: [...] }");
  } catch (e) {
    if (/batch JSON must/.test(e.message)) throw e;
  }
  return trimmed.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).map((l, i) => {
    try { return JSON.parse(l); }
    catch (e) { throw new Error(`batch JSONL line ${i + 1}: ${e.message}`); }
  });
}

const SHOT_VALUE_FLAGS = ["--batch", "--team", "--wait", "--backend", "--az", "--el", "--dist", "--side", "--tod", "--weather", "--race-camera", "--visor"];
const SHOT_BOOL_FLAGS = ["--raster", "--jpeg", "--hud", "--clear", "--traffic", "--no-line", "--all-models"];

/** Single-shot positionals + flags → one job. */
export function parseShotArgv(argv, ROOT) {
  const capture = parseCaptureOptions(argv);
  argv = capture.positionals;
  // An unknown bare flag used to be skipped as a "value-taking" flag and the shot ran on defaults.
  const f = makeFlags(argv, [...SHOT_VALUE_FLAGS, ...SHOT_BOOL_FLAGS]);
  const batchPath = f.flag("--batch", null);
  const raster = f.has("--raster");
  const jpeg = f.has("--jpeg");
  const allModels = f.has("--all-models");
  const TEAM = f.flag("--team", null);
  const waitS = parseFloat(f.flag("--wait", "120"));
  if (!Number.isFinite(waitS)) throw new Error(`bad --wait: ${f.flag("--wait")}`);
  const WAIT_MS = Math.max(5, waitS) * 1000;
  const defaults = {
    ROOT, capture, backend: f.flag("--backend", "three"),
    az: f.flag("--az", "45"),
    el: f.flag("--el", "18"),
    dist: f.flag("--dist", "45"),
    side: f.flag("--side", "1"),
    tod: f.flag("--tod", "day"),
    weather: f.flag("--weather", "dry"),
    showHud: f.has("--hud"),
    raceCamera: f.flag("--race-camera", null),
    visor: f.flag("--visor", null),
    team: TEAM,
    jpeg,
    raster,
    clear: f.has("--clear"),
    traffic: f.has("--traffic"),
    noLine: f.has("--no-line"),
  };

  if (batchPath) {
    const jobs = loadBatchFile(resolve(batchPath)).map((raw) => normalizeJob(raw, defaults));
    if (!jobs.length) throw new Error("batch file has no jobs");
    return { mode: "batch", jobs, waitMs: WAIT_MS, team: TEAM, raster, capture, allModels };
  }

  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      if (SHOT_VALUE_FLAGS.includes(argv[i]) && i + 1 < argv.length && !argv[i + 1].startsWith("--")) i++;
      continue;
    }
    positionals.push(argv[i]);
  }
  const [trackId = "monza", fracArg = "0.1", cam = "orbit", outArg] = positionals;
  const job = normalizeJob({
    trackId, frac: fracArg, cam, out: outArg || undefined,
  }, defaults);
  return { mode: "single", jobs: [job], waitMs: WAIT_MS, team: TEAM, raster, capture, allModels };
}

/** Team/backend/viewport boundaries require a fresh isolated browser context. */
export function shotSessionKey(job) {
  return JSON.stringify([job.team ?? null, job.backend ?? "three", job.viewport?.width ?? 1280,
    job.viewport?.height ?? 720, job.capture?.dpr ?? 1, job.capture?.profile ?? "custom", job.capture?.seed ?? null]);
}

/** Stable grouping keeps compatible scenes warm without changing another team's boot. */
export function groupJobsByTrack(jobs) {
  const order = [];
  const map = new Map();
  for (const [index, j] of jobs.entries()) {
    const key = JSON.stringify([shotSessionKey(j), j.trackId, j.tod, j.weather ?? "dry", j.capture?.isolated ? index : null]);
    if (!map.has(key)) {
      map.set(key, []);
      order.push(key);
    }
    map.get(key).push(j);
  }
  return order.map((key) => ({ trackId: map.get(key)[0].trackId, sessionKey: shotSessionKey(map.get(key)[0]), jobs: map.get(key) }));
}

export const SHOT_USAGE = `usage: node tools/shot/shot.mjs <trackId> <frac> [cam] [out.png|out.jpg]
       node tools/shot/shot.mjs --batch <jobs.json|jsonl> [--jpeg] [--raster] [--wait S]
  One Chromium boot; --batch groups compatible track/team/tod/weather/backend/viewport jobs.
  --tod day|dusk|dawn|night --weather dry|wet|rain|overcast|fog (batch fields tod/weather)
  --profile preview|comparison --width N --height N --dpr N --scope scene|page
  --gpu swiftshader|llvmpipe|hardware|lavapipe --browser auto|chromium|shell
  --backend three|webgl2|webgpu --tlx-webgpu (hardware Three.js/WebGPU) --trace[=path] --cache-assets --isolated --seed N
  --ultra pins the game's Ultra preset; --traffic stages nearby AI cars; --no-line hides the suggested driving line.
  cam: park | eye | orbit | cinematic | trackside.
  --race-camera helmet pins the driving mode with park placement. --visor clear|smoke|off also requires --hud.
  --clear: orbit/cinematic/trackside re-site the eye out of scenery (batch field clear).
  --jpeg / .jpg → JPEG q85 (human review). --raster → __apex.render view only (no PNG).
  --all-models: prefetch the WHOLE pack (default loads only the models a player's page would for the track, #6037).
  Default out: scratch/captures/playwright-probe/<track>-<frac%>-<cam>.png`;

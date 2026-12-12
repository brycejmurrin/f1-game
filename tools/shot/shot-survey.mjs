#!/usr/bin/env node
// shot-survey.mjs — multi-track apex_shot_survey CLI (job backend for apex_job_start kind shot_survey).
// @doc Multi-track shot survey CLI (job backend): track-session boots, resume, progress/findings JSON.
// @skill survey-track
import fs from "node:fs";
import { loadSurveyDesigns } from "../lib/custom-survey-locations.mjs";
import { SURVEY_LOCATIONS, CAMERA_RECIPES, listSurveyLocations, sourceIdentity, surveyGlEnvironment } from "../lib/survey-scenarios.mjs";
import manifest from "../manifest.cjs";
import path from "node:path";
import { spawn } from "node:child_process";
import { parseFlags } from "../lib/cli-args.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  estimateSurveyPlansMs,
  surveyTerminalState,
  normalizeSurveyTracks,
  writeSurveyGalleryFromReports,
  writeSurveyProgress,
} from "../lib/track-shot-survey.mjs";
import { prepareSurveyPlans, runSurvey, surveyBackend } from "./lib/survey-runner.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]$/, "");
const argv = process.argv.slice(2);
const helpRequested = argv.includes("--help") || argv.includes("-h");
// --help answers before anything else is parsed or loaded (a bad --designs must not break it).
const F = helpRequested ? null : parseFlags(argv, ["--angles", "--backend", "--cold-sessions", "--count", "--designs", "--dry-run", "--fracs", "--gl", "--label",
  "--list-locations", "--location", "--locations", "--no-index", "--no-panel", "--out", "--plan-file", "--plan-json",
  "--preset", "--profile", "--reports", "--resume", "--save-plan", "--seed", "--select", "--tod", "--track", "--tracks",
  "--weather", "--weathers"]);
// Values read through the shared reader: `--x=v` works and a following flag is never swallowed as the value.
const flag = (n, d) => (F ? F.flag(n, d) : d);
const has = (n) => (F ? F.has(n) : argv.includes(n));

function usage(code = 2) {
  console.error(`usage: node tools/shot/shot-survey.mjs --tracks id[,id…] | --track id [--preset scenery|quick|dual_lite|night_pass|lap|dual|inspect|full|custom]
       [--label name] [--out dir] [--resume] [--no-panel] [--no-index] [--backend three|webgl2] [--gl llvmpipe|swiftshader|hardware|lavapipe]
       [--location spa/eau-rouge|monaco/turn-1 --angles overview,reverse,overhead --weathers dry,rain]
       [--profile preview|comparison --seed N --select name,name --plan-file FILE --plan-json JSON --save-plan FILE --list-locations]
       [--locations ID,ID --designs native-collection.json --cold-sessions]
       [--reports findings.json[,findings.json…]] [--fracs 0,0.5] [--count N] [--tod day|dusk|dawn|night] [--weather dry|wet|rain|overcast|fog] [--dry-run]`);
  process.exit(code);
}

if (helpRequested) usage(0);
const selectors = argv.map((arg) => arg.split("=", 1)[0])
  .filter((arg) => arg === "--track" || arg === "--tracks" || arg === "--reports");
if (selectors.length > 1) throw new Error("Pass only one of --track, --tracks or --reports");
const [selector] = selectors;
const designsFile = flag("--designs", "");
const customDesigns = designsFile ? loadSurveyDesigns(path.resolve(ROOT, designsFile)) : null;

function selectedTracks() {
  if (!selector) throw new Error("Pass --track or --tracks");
  const value = flag(selector, "").trim();
  if (!value) throw new Error(`${selector} needs a circuit ID${selector === "--tracks" ? " list" : ""}`);
  const args = selector === "--track" ? { track: value } : { tracks: value.split(",").map((id) => id.trim()) };
  return normalizeSurveyTracks(args, [...manifest.CIRCUITS, ...(customDesigns?.locations.keys() ?? [])]);
}

if (has("--list-locations")) {
  if (selector === "--reports") throw new Error("--list-locations cannot be combined with --reports");
  const tracks = selector ? selectedTracks() : [];
  if (tracks.length > 1) throw new Error("--list-locations needs a single circuit ID");
  const [track] = tracks;
  console.log(JSON.stringify({ locations: track ? listSurveyLocations(track, customDesigns, { oneTrack: true }) : SURVEY_LOCATIONS,
    ...(track ? { track } : { hint: "Pass --track ID to list authored turns and anchors for any circuit." }),
    cameras: CAMERA_RECIPES }, null, 2));
  process.exit(0);
}

// Rebuild a portable gallery from saved surveys without booting Chromium.
if (selector === "--reports") {
  const reports = flag("--reports", "").split(",").map((s) => s.trim()).filter(Boolean).map((s) => path.resolve(ROOT, s));
  if (!reports.length) throw new Error("--reports needs at least one findings.json path");
  const out = path.resolve(ROOT, flag("--out", "artifacts/track-survey/gallery"));
  if (has("--dry-run")) console.log(JSON.stringify({ ok: true, dryRun: true, reports, out, browser: false }));
  else console.log(JSON.stringify({ ok: true, browser: false, indexHtml: writeSurveyGalleryFromReports(out, reports), out }));
  process.exit(0);
}

const tracks = selectedTracks();
const preset = flag("--preset", "scenery");
const label = flag("--label", "survey");
const outRoot = path.resolve(ROOT, flag("--out", `artifacts/track-survey/${tracks.join("-")}-${label}`));
const resume = has("--resume");
const wantPanel = !has("--no-panel");
const wantIndex = !has("--no-index");
const gl = flag("--gl", "");
if (has("--gl") && !gl) throw new Error("--gl needs a GPU mode");
const sessionEnv = surveyGlEnvironment(process.env, gl);
const backend = surveyBackend(flag("--backend", "three"));
const tod = flag("--tod", "");
const weather = flag("--weather", "");
const count = flag("--count", "");
const fracsRaw = flag("--fracs", "");
const dryRun = has("--dry-run");

const seed = Number(flag("--seed", "2391"));
if (!Number.isSafeInteger(seed) || seed < 0 || seed > 4294967295) throw new Error("seed must be a integer in 0..4294967295");
const planArgs = { preset, label, track: tracks[0], tracks, customDesigns };
// --plan-json: the plan-shaping options the flags below do not name (cam/cams/az/el/dist/h/side/hud/shots/cols/sheetName)
const planJson = flag("--plan-json", "");
if (planJson) Object.assign(planArgs, JSON.parse(planJson), { preset, label });
if (tod) planArgs.tod = tod;
if (weather) planArgs.weather = weather;
if (count) {
  planArgs.count = Number(count);
  if (!Number.isInteger(planArgs.count) || planArgs.count < 1) throw new Error(`--count must be a positive integer (got "${count}")`);
}
if (fracsRaw) {
  planArgs.fracs = fracsRaw.split(",").map((x) => (x.trim() === "" ? NaN : Number(x)));
  if (planArgs.fracs.some((x) => !Number.isFinite(x))) throw new Error(`--fracs must be comma-separated numbers (got "${fracsRaw}")`);
}
if (has("--location")) planArgs.location = flag("--location", "");
if (has("--locations")) planArgs.locations = flag("--locations", "").split(',');
if (has("--angles")) planArgs.angles = flag("--angles", "").split(",");
if (has("--weathers")) planArgs.weathers = flag("--weathers", "").split(",");
if (has("--plan-file")) Object.assign(planArgs, JSON.parse(fs.readFileSync(flag("--plan-file", ""), "utf8")));
if (has('--select')) planArgs.select = flag('--select', '').split(',');
const profile = flag('--profile', planArgs.location || planArgs.locations ? 'preview' : 'comparison');
if (!['preview', 'comparison'].includes(profile)) throw new Error('profile must be preview or comparison');
const plans = prepareSurveyPlans(planArgs, tracks);
const plan = plans.get(tracks[0]);
for (const p of plans.values()) if (new Set(p.shots.map(s=>s.name)).size !== p.shots.length) throw new Error("Shot names must be unique");
if (has('--save-plan') && planArgs.locations && tracks.length > 1) throw new Error('Save named-location plans one track at a time');
if (has("--save-plan")) {
  // One file per track: several tracks used to save only the first.
  const base = flag("--save-plan", "");
  for (const [id, p] of plans) {
    const file = plans.size > 1 ? base.replace(/(\.json)?$/, `.${id}$1`) : base;
    fs.writeFileSync(file, JSON.stringify({ preset: "custom", label, shots: p.shots }, null, 2));
  }
}
const source = sourceIdentity(ROOT);
if (customDesigns) source.designsHash = customDesigns.digest;
const estimateMs = estimateSurveyPlansMs(plans);

if (dryRun) {
  console.log(JSON.stringify({
    ok: true, dryRun: true, profile, backend, seed, source, tracks, out: outRoot, preset: plan.preset, label: plan.label,
    shotsPerTrack: plan.shots.length, estimateMs, resume, gl: sessionEnv.APEX_GPU, shots: plan.shots,
    plans: Object.fromEntries(plans),
  }, null, 2));
  process.exit(0);
}

fs.mkdirSync(outRoot, { recursive: true });
writeSurveyProgress(outRoot, {
  state: "starting", tracks, preset: plan.preset, label: plan.label,
  shotsPerTrack: plan.shots.length, estimateMs, trackIndex: 0, shotIndex: 0,
});

function stopSessionChild(child, state) {
  if (state.stopping) return state.stopping;
  if (state.dead || !child.pid) return Promise.resolve();
  state.stopping = new Promise((resolve, reject) => {
    const term = setTimeout(() => child.kill('SIGTERM'), 8000);
    const limit = setTimeout(() => {
      clearTimeout(term);
      reject(new Error('Track session did not finish shutting down; refusing another browser'));
    }, 23000);
    child.once('exit', () => { clearTimeout(term); clearTimeout(limit); resolve(); });
    child.stdin.end();
  });
  return state.stopping;
}

function runSession(track, outDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      path.join(ROOT, "tools/shot/track-session.mjs"),
      "--serve", "--track", track, "--out", outDir, "--profile", profile, "--seed", String(seed),
      "--backend", backend,
      '--output-root', outRoot, ...(designsFile ? ['--designs', path.resolve(ROOT, designsFile)] : []),
    ], { cwd: ROOT, env: sessionEnv, stdio: ["pipe", "pipe", "pipe"] });
    const state = { buf: "", pending: new Map(), seq: 0, ready: false, track, out: outDir };
    const fail = (error) => {
      stopSessionChild(child, state).then(
        () => reject(error),
        (cleanupError) => reject(Object.assign(error, { cleanupError })),
      );
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      state.buf += d;
      let i;
      while ((i = state.buf.indexOf("\n")) >= 0) {
        const line = state.buf.slice(0, i); state.buf = state.buf.slice(i + 1);
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if ("ready" in msg) {
          state.ready = !!msg.ready;
          if (!msg.ready) fail(Object.assign(new Error(msg.error || "track session not ready"), { code: msg.code }));
          else resolve({
            child, state, boot: msg,
            send(cmd, timeoutMs = 240000) {
              if (state.dead) return Promise.reject(new Error('track session has exited'));
              return new Promise((res, rej) => {
                const id = ++state.seq;
                const timer = setTimeout(() => { state.pending.delete(id); rej(new Error(`no reply within ${timeoutMs} ms`)); }, timeoutMs);
                state.pending.set(id, { resolve: res, reject: rej, timer });
                child.stdin.write(JSON.stringify({ id, ...cmd }) + "\n");
              });
            },
            close() { return stopSessionChild(child, state); },
          });
          continue;
        }
        const p = state.pending.get(msg.id);
        if (p) { state.pending.delete(msg.id); clearTimeout(p.timer); p.resolve(msg); }
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d) => process.stderr.write(`[shot-survey ${track}] ${String(d).trim().slice(0, 300)}\n`));
    child.on("exit", (code, sig) => {
      state.dead = true;
      for (const p of state.pending.values()) { clearTimeout(p.timer); p.reject(new Error(`track-session exited (${code ?? sig})`)); }
      state.pending.clear();
      if (!state.ready) fail(new Error(`track-session exited before ready (${code ?? sig})`));
    });
    child.on("error", fail);
    setTimeout(() => { if (!state.ready) fail(new Error("track session boot timeout 180s")); }, 180000).unref();
  });
}

let sess = null;
const realHost = {
  log(line) { process.stderr.write(line.endsWith("\n") ? line : line + "\n"); },
  async sessionFor(track, outDir) {
    if (!sess) {
      sess = await runSession(track, outDir);
      sess.record = { ...sess.boot, reusedSession: false };
      return sess;
    }
    const switched = await sess.send({ track, out: outDir });
    if (!switched.ok) throw Object.assign(new Error(switched.error || "track switch failed"), { code: switched.code });
    sess.record = { ...sess.boot, ...switched, reusedSession: true, bootMs: 0 };
    return sess;
  },
  async close() {
    if (!sess) return;
    const cur = sess;
    sess = null;
    await cur.close();
  },
};
// Test seam (tests/unit/shot-survey-runner.test.mjs): a module whose default export builds the host replaces the child-process one.
const host = process.env.APEX_SURVEY_HOST_MODULE
  ? (await import(pathToFileURL(path.resolve(process.env.APEX_SURVEY_HOST_MODULE)).href)).default({ outRoot })
  : realHost;
const run = await runSurvey({
  tracks, plans, outRoot, resume, wantPanel, wantIndex, profile, backend, seed, source,
  gpu: sessionEnv.APEX_GPU, coldSessions: has("--cold-sessions"), estimateMs,
}, host);
const { trackResults, hardFail, compareIndex, cleanupError } = run;

writeSurveyProgress(outRoot, {
  state: surveyTerminalState(trackResults, hardFail), tracks, trackResults: trackResults.map((t) => ({
    track: t.track, captured: t.captured, failed: t.failed, unattempted: t.unattempted?.length, error: t.error,
  })),
  compareIndex, estimateMs, cleanupError,
});

const summary = {
  ok: !hardFail && trackResults.every((t) => !t.error && (t.captured > 0 || t.skipped)),
  tracks, out: outRoot, preset: plan.preset, label: plan.label, source, profile, backend, seed,
  estimateMs, compareIndex, trackResults, cleanupError,
  hint: cleanupError ? "Confirm browser teardown before retrying. Check progress.json / findings.json."
    : hardFail
    ? "Retry with --resume to skip finished cells; check progress.json / findings.json."
    : "Open index.html (or per-track galleries); watch progress.json during long runs.",
};
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.ok ? 0 : 1);

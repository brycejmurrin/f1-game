/* census-verdict.test.mjs — the real-GPU gate of gpu-census.yml, as functions.
 *
 * tools/gfx/census-verdict.mjs was a ~570-line single-quoted `node -e` script
 * inside the workflow's Verdict step (audit G4, 2026-10-14): reachable only by
 * regex, and one apostrophe in a comment ended it (run 33757119814). These
 * cases drive the exported functions and the CLI with fixtures shaped like
 * what the legs write (tools/gfx/gpu-game-check.mjs; the shapes were checked
 * against the macos-latest artifacts of runs 38550895790, 38530819387 and
 * 38516126440, whose Verdict output the extracted tool reproduces line for
 * line). The older behaviour cases live in gfx-backend-canary.test.mjs and
 * run the same CLI. The nightly gate step of the workflow is executed here
 * too, against a scratch git repo with a stub `gh`.
 *
 * Run: node --test tests/unit/census-verdict.test.mjs
 */
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parse as parseYAML } from "yaml";
import { capOverride, verdict, legReport, readArtifacts, main, LEGS, lsDetail, tierGate, drawPassGate, judgeWarmPipelines, DRAWS_PER_FRAME_CEILING, MAX_PASSES_CEILING, WARM_PIPELINE_CEILING } from "../../tools/gfx/census-verdict.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
const TOOL = path.join(ROOT, "tools/gfx/census-verdict.mjs");
const WF = parseYAML(fs.readFileSync(path.join(ROOT, ".github/workflows/gpu-census.yml"), "utf8"));

test("the census runs only tracked tools: four controls, no scratch/ scripts, no pinned old run ids, no non-circuit track", (t) => {
  const plan = WF.jobs.plan, split = plan.steps.find((s) => s.id === "split");
  const steps = WF.jobs.census.steps;
  // The opt-in relaunch step (#3235) is not a control: ci-gpu-census.test.mjs pins it.
  const controls = steps.filter((s) => s.name?.startsWith("Game check —") && !s.name.includes("first and second launch"));
  assert.equal(controls.length, 4);
  for (const step of controls) assert.equal(step.if, "${{ needs.plan.outputs.census_only != 'true' }}");
  assert.equal(steps.find((s) => s.name === "Verdict — fail the job on what the game reported").if,
    "${{ !cancelled() && needs.plan.outputs.census_only != 'true' }}");
  // scratch/ is untracked (only .gitkeep), so a step running a script from it can only fail.
  const text = fs.readFileSync(path.join(ROOT, ".github/workflows/gpu-census.yml"), "utf8");
  assert.doesNotMatch(text.replace(/^\s*#.*$/gm, ""), /node scratch\//, "no step runs an untracked scratch/ script");
  assert.doesNotMatch(text, /run-id:/, "no step downloads artifacts of a fixed (expiring) run");
  assert.deepEqual(Object.keys(WF.jobs), ["plan", "census", "report-red"]); // report-red: #13546
  for (const out of ["garage_ab", "reanalysis", "livery"]) assert.equal(plan.outputs[out], undefined, `${out} output retired`);

  const py = split.run.slice(split.run.indexOf("\n", split.run.indexOf("<<'PY'")) + 1).split("\nPY")[0];
  const dir = mkTmpDir("census-experiment-");
  try {
    fs.mkdirSync(path.join(dir, ".github"));
    const output = (event, req) => {
      fs.writeFileSync(path.join(dir, ".github/gpu-census-request.json"), JSON.stringify(req));
      const r = spawnSync("python3", ["-c", py], { cwd: dir, encoding: "utf8", timeout: 5000,
        env: { PATH: process.env.PATH, EVENT: event } });
      if (r.error?.code === "ENOENT") { t.skip("no python3 on this box"); return null; }
      assert.equal(r.status, 0, r.stderr || String(r.error || ""));
      return Object.fromEntries(r.stdout.trim().split("\n").map((line) => {
        const at = line.indexOf("="); return [line.slice(0, at), line.slice(at + 1)];
      }));
    };
    const dispatch = output("workflow_dispatch", { leg: "render-live-matrix-2572" });
    if (!dispatch) return;
    assert.equal(dispatch.live_matrix, "false", "a dispatch ignores an inherited request leg");
    assert.equal(dispatch.census_only, "false", "the ordinary four controls still run");
    assert.equal(output("push", { leg: "render-live-matrix-2572", census_only: true }).live_matrix, "true", "the matrix opts in by leg");
    assert.equal(output("push", { leg: "live-frame", census_only: true }).live_frame, "true", "the frame census opts in by leg");
    assert.equal(output("schedule", { leg: "live-frame" }).live_frame, "false", "nightlies never run a request leg");
    const retired = output("push", { images: "macos-13,ubuntu-20.04,macos-14" });
    assert.equal(retired.images, '["macos-latest"]', "retired runner images are not on the allowlist");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the plan's validate step fails fast on a non-circuit track or an off-allowlist input, reading inputs from env", (t) => {
  const plan = WF.jobs.plan, ids = plan.steps.map((s) => s.id);
  const v = plan.steps.find((s) => s.id === "validate");
  assert.ok(v && ids.indexOf("validate") < ids.indexOf("split"), "validate runs before split");
  assert.equal(plan.steps[0].if, undefined, "dispatch checks out too: validate reads tools/manifest.cjs");
  assert.doesNotMatch(v.run, /\$\{\{/, "no expression is inlined into the script; inputs arrive through env");
  for (const k of ["INPUT_TRACK", "INPUT_IMAGES", "INPUT_LS", "INPUT_FORCE"]) assert.match(v.env[k], /^\$\{\{ inputs\./, k);
  const js = v.run.slice(v.run.indexOf("\n", v.run.indexOf("<<'JS'")) + 1).split("\nJS")[0];
  const run = (env) => spawnSync(process.execPath, ["-"], { cwd: ROOT, input: js, encoding: "utf8", timeout: 10000,
    env: { PATH: process.env.PATH, EVENT: "workflow_dispatch", ...env } });
  assert.equal(run({}).status, 0, run({}).stdout + run({}).stderr);
  assert.equal(run({ INPUT_TRACK: "monaco,spa", INPUT_LS: "apex26.garageEvidence=phone apex26.forceMobileTier=1",
    INPUT_FORCE: "sky,env", INPUT_CLOCK: "0", INPUT_TOD: "night", INPUT_CAM: "chase>cockpit", INPUT_ENTRY: "menu-full",
    INPUT_MEM_CYCLES: "16", INPUT_IMAGES: "macos-latest,windows-latest" }).status, 0);
  for (const [env, why] of [[{ INPUT_TRACK: "urban-gallery" }, "not a circuit id"], [{ INPUT_IMAGES: "macos-13" }, "is not one of"],
    [{ INPUT_LS: "apex26.a=1 $(id)" }, "is not apex26"], [{ INPUT_FORCE: "1;id" }, "comma list"], [{ INPUT_CLOCK: "24" }, "hour 0-23"],
    [{ INPUT_TOD: "noon" }, "day|night"], [{ INPUT_MEM_CYCLES: "17" }, "0-16"], [{ INPUT_CAM: "drone" }, "helmet|chase"],
    [{ INPUT_ENTRY: "teleport" }, "api|menu"]]) {
    const r = run(env);
    assert.equal(r.status, 1, JSON.stringify(env));
    assert.match(r.stdout, new RegExp(`::error title=gpu-census input::.*${why.replace(/[|$()]/g, "\\$&")}`), JSON.stringify(env));
  }
});

// What a healthy macos-latest run writes (run 38550895790): both TLX legs
// carry backendState + envState with softBlit false; GLX and WGX carry
// neither; WGX is bound on the swapchain; every UA is HeadlessChrome.
const tlx = (gfx = {}, top = {}) => ({
  phase: "done", ok: true, frame: { meanLuma: 41.2 },
  gfx: {
    glx: true, gpuErrors: 0, gpuFirstError: null, wgx: true, wgxSoftPresent: false, headlessUa: true,
    backendState: { api: "webgpu", forceWebGL: false, softAdapter: false, headless: true, softBlit: false, skipBatches: false, gpuErrFrames: 0 },
    envState: { on: true, face: 6, ready: true, blank: false, fail: 0, failMsg: "", gaveUp: false },
    gov: { tier: 0, autoTier: 0, userTier: null, scale: 1, fps: 59.8, floorMs: 18.2, open: { frames: 600 } },
    ...gfx,
  },
  ...top,
});
const glx = (gfx = {}) => ({ phase: "done", ok: true, frame: { meanLuma: 52 }, glErrDrain: "beat",
  gfx: { glx: true, gpuErrors: 0, gpuFirstError: null, wgx: false, headlessUa: true, ...gfx } });
const wgx = (gfx = {}) => ({ phase: "done", ok: true, frame: { meanLuma: 60 },
  gfx: { glx: true, gpuErrors: 0, gpuFirstError: null, wgx: true, wgxSoftPresent: false, headlessUa: true, ...gfx } });
const HW = { anyHardware: true, runs: [] }, SW = { anyHardware: false, runs: [] };
const healthy = (over = {}) => ({ webgpu: tlx(), webgl2: tlx({ backendState: { ...tlx().gfx.backendState, api: "webgl2", forceWebGL: true } }), glx: glx(), wgx: wgx(), ...over });
const run = (o) => verdict({ image: "macos-latest", census: HW, legs: healthy(), ...o });

// The fixtures above are hand copies of what the legs write; this pins them to
// the producers so a renamed field fails here instead of leaving the gate green.
test("healthy() fixture keys exist in the producers (tlx.js envState/backendState, gpu-game-check)", () => {
  const tlxSrc = fs.readFileSync(path.join(ROOT, "js/render/three/tlx-debug.js"), "utf8");   // the producers moved out of tlx.js (#6821)
  const from = tlxSrc.lastIndexOf("backendState() {");
  assert.ok(from >= 0 && tlxSrc.indexOf("envState() {") >= 0, "tlx.js producers missing");
  const e = tlxSrc.indexOf("envState() {");
  const producers = {
    envState: tlxSrc.slice(e, tlxSrc.indexOf("envFailStack", e)),
    backendState: tlxSrc.slice(from, from + 6000),
  };
  const fx = tlx().gfx;
  for (const k of Object.keys(fx.envState)) assert.match(producers.envState, new RegExp(`\\b${k}\\b`), `envState().${k}`);
  for (const k of Object.keys(fx.backendState)) assert.match(producers.backendState, new RegExp(`\\b${k}\\b`), `backendState().${k}`);
  const check = fs.readFileSync(path.join(ROOT, "tools/gfx/gpu-game-check.mjs"), "utf8");
  for (const k of ["gpuErrors", "gpuFirstError", "wgxSoftPresent", "headlessUa", "backendState", "envState", "glErrDrain", "race\\.reached", "race\\.gateMs"]) {
    assert.match(check, new RegExp(`\\b${k}\\b`), `gpu-game-check no longer writes ${k}`);
  }
  for (const k of Object.keys(glx().gfx).filter((x) => x !== "glx" && x !== "wgx")) assert.match(check, new RegExp(`\\b${k}\\b`), k);
});

test("capOverride: only a NON-zero apex26.wgxCapture in the dispatch ls overrides the pin, last one wins", () => {
  assert.equal(capOverride(""), null);
  assert.equal(capOverride(undefined), null);
  assert.equal(capOverride("apex26.instCellCache=1"), null);
  assert.equal(capOverride("apex26.wgxCapture=0"), null, "restating the pin is not an override");
  assert.equal(capOverride("apex26.wgxCapture=1"), "1");
  assert.equal(capOverride("apex26.a=1  apex26.wgxCapture=1\napex26.b=2"), "1");
  assert.equal(capOverride("apex26.wgxCapture=1 apex26.wgxCapture=0"), null, "gpu-game-check applies --ls in order; the last value is the one the page sees");
  assert.equal(capOverride("xapex26.wgxCapture=1"), null, "a different key is not this key");
});

test("a raised draw or pass count fails the stored macos ceiling, and the recorded CI counts pass (#16441)", () => {
  const recorded = { draws: { perFrame: DRAWS_PER_FRAME_CEILING }, passes: { maxPasses: MAX_PASSES_CEILING } };
  assert.deepEqual(drawPassGate(recorded, { hardware: true }).bad, []);
  assert.equal(drawPassGate({ draws: { perFrame: DRAWS_PER_FRAME_CEILING + 0.01 }, passes: { maxPasses: MAX_PASSES_CEILING } }, { hardware: true }).bad.length, 1);
  assert.equal(drawPassGate({ draws: { perFrame: DRAWS_PER_FRAME_CEILING }, passes: { maxPasses: MAX_PASSES_CEILING + 1 } }, { hardware: true }).bad.length, 1);
  assert.deepEqual(drawPassGate({ draws: { perFrame: DRAWS_PER_FRAME_CEILING + 1 }, passes: { maxPasses: MAX_PASSES_CEILING + 1 } }, { hardware: false }).bad, []);
  const raised = legReport("webgpu", tlx({}, recorded), { hardware: true });
  assert.deepEqual(raised.bad, []);
  const over = legReport("webgpu", tlx({}, { draws: { perFrame: DRAWS_PER_FRAME_CEILING + 1 }, passes: { maxPasses: MAX_PASSES_CEILING } }), { hardware: true });
  assert.equal(over.bad.length, 1);
  assert.equal(over.bad[0], `webgpu: draws ${DRAWS_PER_FRAME_CEILING + 1}/f exceed ceiling ${DRAWS_PER_FRAME_CEILING} (macos-latest gpu-census CI)`);
});

test("a raised warm-up pipeline count fails the stored CI ceiling (#16441)", () => {
  assert.equal(WARM_PIPELINE_CEILING, 40);
  assert.equal(judgeWarmPipelines(40).ok, true);
  assert.equal(judgeWarmPipelines(41).ok, false);
  assert.deepEqual(judgeWarmPipelines(41).bad, ["warm pipelines 41 exceed ceiling 40 (Pages CI junit)"]);
  assert.equal(judgeWarmPipelines(undefined).ok, false);
});

test("a healthy hardware run passes and prints one block per leg in the fixed order", () => {
  const { rows, bad } = run();
  assert.deepEqual(bad, [], rows.join("\n"));
  assert.equal(rows[0], "## macos-latest — real-GPU verdict");
  assert.equal(rows[3], "census anyHardware: true");
  const heads = rows.filter((r) => /^(webgpu|webgl2|glx|wgx)\s+phase=/.test(r)).map((r) => r.split(/\s/)[0]);
  assert.deepEqual(heads, LEGS);
  assert.ok(!rows.includes("**FAILED**"));
  assert.ok(rows.some((r) => /path:  api=webgpu forceWebGL=false softBlit=no \(direct present\)/.test(r)));
  assert.ok(rows.some((r) => /wgx: {3}bound=true softPresent=false headlessUa=true$/.test(r)));
});

test("a leg with an upload summary prints one uploads: row, its classes, and at most five sites (perf hunt 6)", () => {
  const site = (i) => `writeBuffer :: #256B :: updateBinding :: car.js:${i} <- ` + "x".repeat(300);
  const uploadsSummary = { kbPerFrame: 214, callsPerFrame: 90.6,
    rows: Array.from({ length: 8 }, (_, i) => ({ site: site(i), kbPerFrame: 20 - i, nPerFrame: 4, share: 0.1 })),
    groups: [{ cls: "uniform", share: 0.612 }, { cls: "attribute", share: 0.3 }] };
  const { rows } = legReport("webgpu", tlx({}, { uploadsSummary }), { hardware: true });
  const at = rows.findIndex((r) => /^\s+uploads: /.test(r));
  assert.equal(rows.filter((r) => /^\s+uploads: /.test(r)).length, 1);
  assert.equal(rows[at].trim(), "uploads: 90.6 calls/f 214 KB/f — uniform 61% attribute 30%");
  const sites = rows.slice(at + 1).filter((r) => /KB\/f\s+4x writeBuffer/.test(r));
  assert.equal(sites.length, 5);
  assert.ok(sites.every((r) => r.length < 220), "a site is truncated");
  assert.equal(legReport("webgpu", tlx(), { hardware: true }).rows.filter((r) => /^\s+uploads: /.test(r)).length, 0, "no summary, no row");
});

test("a leg prints one ugroups: row and one mirror: row when the census carries them (GPU hunt 3)", () => {
  const uploadGroups = [{ group: "object", nPerFrame: 60.2, kbPerFrame: 6.6 }, { group: "render", nPerFrame: 20, kbPerFrame: 2.7 }];
  const mirrorWindow = { frames: 500, quality: ["lite", "lite"], drawnPerFrame: 1, glassPerFrame: 1, rendersPerFrame: 1, allocs: 0, churnPerFrame: { poolNew: 0.2 } };
  const { rows } = legReport("webgpu", tlx({}, { uploadGroups, mirrorWindow }), { hardware: true });
  assert.deepEqual(rows.filter((r) => /^\s+ugroups: /.test(r)).map((r) => r.trim()), ["ugroups: object 60.2/f 6.6KB | render 20/f 2.7KB"]);
  assert.deepEqual(rows.filter((r) => /^\s+mirror: /.test(r)).map((r) => r.trim()),
    ["mirror: drawn 1/f glass 1/f renders 1/f allocs 0 rung lite>lite churn poolNew=0.2/f"]);
  const bare = legReport("webgpu", tlx(), { hardware: true }).rows;
  assert.equal(bare.filter((r) => /^\s+(ugroups|mirror): /.test(r)).length, 0, "no data, no rows");
});

test("TLX off the direct present path fails a hardware run while the native pin is in force (promoted 2026-10-14)", () => {
  const blit = { backendState: { ...tlx().gfx.backendState, softBlit: true } };
  let r = run({ legs: healthy({ webgpu: tlx(blit) }) });
  assert.equal(r.bad.length, 1, r.bad.join("\n"));
  assert.equal(r.bad[0], "webgpu: TLX is soft-blitting (GPU readback + putImageData every frame) on a hardware adapter with apex26.wgxCapture=0 pinned — the pin is no longer honoured, and every number on this leg timed the readback");
  // Absence is not a pass: a TLX leg that stopped reporting softBlit fails.
  const gone = { backendState: { ...tlx().gfx.backendState, softBlit: undefined } };
  r = run({ legs: healthy({ webgl2: tlx(gone) }) });
  assert.equal(r.bad.join("\n"), "webgl2: NO softBlit reported on a hardware TLX leg — the present-path check would pass vacuously");
  // A dispatch that overrides the pin asked for the readback: reported, not gated.
  r = run({ legs: healthy({ webgpu: tlx(blit) }), cap: "1" });
  assert.deepEqual(r.bad, []);
  assert.ok(r.rows.some((x) => /softBlit=YES \(headless readback/.test(x)), "the row still says which path it took");
  // A software image blits by design.
  r = run({ census: SW, legs: healthy({ webgpu: tlx(blit) }) });
  assert.deepEqual(r.bad, []);
  // GLX and WGX have no TLX backendState: never gated on softBlit.
  assert.deepEqual(legReport("glx", glx(), { hardware: true }).bad, []);
});

test("WGX off the swapchain fails a hardware run whether or not the UA is headless; the old exemption is gone", () => {
  for (const headlessUa of [true, false]) {
    const r = run({ legs: healthy({ wgx: wgx({ wgxSoftPresent: true, headlessUa }) }) });
    assert.equal(r.bad.length, 1, `headlessUa=${headlessUa}: ${r.bad.join("\n")}`);
    assert.equal(r.bad[0], "wgx: WGX is soft-presenting (CPU blit) on a hardware adapter with apex26.wgxCapture=0 pinned — the swapchain path is off, every frame pays a readback + putImageData");
  }
  const r = run({ legs: healthy({ wgx: wgx({ wgxSoftPresent: true }) }), cap: "1" });
  assert.deepEqual(r.bad, [], "an overridden pin is reported, not gated");
  assert.ok(r.rows.some((x) => /apex26\.wgxCapture=1 from the dispatch ls overrides the native pin/.test(x)));
  // Not bound wins over soft-present: one root cause, one line.
  const nb = run({ legs: healthy({ wgx: wgx({ wgx: false, wgxSoftPresent: undefined }) }) });
  assert.equal(nb.bad.length, 1);
  assert.equal(nb.bad[0], "wgx: WGX did not bind on a hardware adapter (fell back to GLX, or the surface stopped reporting) — this leg proved nothing about js/render/webgpu/");
});

test("every pre-existing gate still fails: missing leg, unfinished leg, GPU and shader errors, env faces, softAdapter, unknown census", () => {
  const cases = [
    [{ legs: healthy({ glx: null }) }, /glx: game-glx-macos-latest\.json missing/],
    [{ legs: healthy({ wgx: { ...wgx(), ok: false, phase: "boot", error: "timeout" } }) }, /wgx: did not finish \(phase=boot, ok=false\) — timeout/],
    [{ legs: healthy({ glx: glx({ gpuErrors: 2, gpuFirstError: "INVALID_OPERATION" }) }) }, /glx: 2 uncaptured GPU errors — INVALID_OPERATION/],
    [{ legs: healthy({ glx: glx({ gpuErrors: undefined }) }) }, /glx: NO gpuErrors count reported/],
    [{ legs: healthy({ webgpu: tlx({}, { console: ["error: Render pipeline creation failed: x"] }) }) }, /webgpu: 1 shader\/pipeline console errors/],
    [{ legs: healthy({ webgpu: tlx({ envState: { fail: 3, failMsg: "face", gaveUp: false } }) }) }, /webgpu: 3 env-probe faces FAILED — face/],
    [{ legs: healthy({ webgl2: tlx({ envState: undefined }) }) }, /webgl2: NO env-probe fail count reported/],
    [{ legs: healthy({ webgpu: tlx({ envState: { fail: 0, gaveUp: true } }) }) }, /env probe stood down/],
    [{ legs: healthy({ webgpu: tlx({ backendState: { ...tlx().gfx.backendState, softAdapter: true } }) }) }, /softAdapter TRUE/],
    [{ census: null }, /the census measured NOTHING/],
    [{ census: { anyHardware: null } }, /the census measured NOTHING/],
  ];
  for (const [o, re] of cases) {
    const r = run(o);
    assert.ok(r.bad.some((b) => re.test(b)), `${re} not raised; bad=\n${r.bad.join("\n")}`);
    assert.ok(r.rows.includes("**FAILED**"));
  }
});

test("a leg that asked for a race and never reached it fails the verdict, on any image; reached or never asked passes (#15397)", () => {
  const race = (reached) => ({ beats: 20, drive: true, reached, gateMs: 90012 });
  for (const leg of LEGS) {
    const base = healthy()[leg];
    const missed = run({ legs: healthy({ [leg]: { ...base, race: race(false) } }) });
    assert.deepEqual(missed.bad, [`${leg}: RACE NOT REACHED in 90012 ms — this leg timed the start lights, not the race`]);
    assert.ok(missed.rows.some((r) => /race: {2}NOT REACHED in 90012 ms/.test(r)), "the report row stays");
    assert.deepEqual(run({ legs: healthy({ [leg]: { ...base, race: race(true) } }) }).bad, []);
    assert.equal(base.race, undefined);
    assert.deepEqual(run({ legs: healthy({ [leg]: base }) }).bad, [], "a leg with no race is unaffected");
  }
  assert.equal(legReport("glx", { ...glx(), race: race(false) }, { hardware: false }).bad.length, 1, "software image too");
});

test("readArtifacts reads the files the legs write and maps unreadable ones to null", () => {
  const dir = mkTmpDir("census-verdict-");
  try {
    fs.writeFileSync(path.join(dir, "census-macos-latest.json"), JSON.stringify(HW));
    fs.writeFileSync(path.join(dir, "game-glx-macos-latest.json"), JSON.stringify(glx()));
    fs.writeFileSync(path.join(dir, "game-wgx-macos-latest.json"), "{ half a fi");
    const a = readArtifacts(dir, "macos-latest");
    assert.deepEqual(a.census, HW);
    assert.equal(a.legs.glx.phase, "done");
    assert.equal(a.legs.wgx, null, "a truncated JSON reads as missing, which the gate names");
    assert.equal(a.legs.webgpu, null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the CLI: step env in, rows to the summary and stdout, ::error:: lines and exit 1 on a failed gate", () => {
  const dir = mkTmpDir("census-verdict-");
  try {
    fs.writeFileSync(path.join(dir, "census-macos-latest.json"), JSON.stringify(HW));
    for (const [leg, json] of Object.entries(healthy())) fs.writeFileSync(path.join(dir, `game-${leg}-macos-latest.json`), JSON.stringify(json));
    const summary = path.join(dir, "summary.md");
    const env = { PATH: process.env.PATH, IMAGE: "macos-latest", CENSUS_LS: "", GITHUB_STEP_SUMMARY: summary };
    let r = spawnSync(process.execPath, [TOOL], { cwd: dir, encoding: "utf8", env });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(fs.readFileSync(summary, "utf8"), /^## macos-latest — real-GPU verdict/);
    fs.writeFileSync(path.join(dir, "game-wgx-macos-latest.json"), JSON.stringify(wgx({ wgxSoftPresent: true })));
    r = spawnSync(process.execPath, [TOOL], { cwd: dir, encoding: "utf8", env });
    assert.equal(r.status, 1);
    assert.equal(r.stderr, "::error::REAL-GPU GATE: wgx: WGX is soft-presenting (CPU blit) on a hardware adapter with apex26.wgxCapture=0 pinned — the swapchain path is off, every frame pays a readback + putImageData\n");
    r = spawnSync(process.execPath, [TOOL], { cwd: dir, encoding: "utf8", env: { ...env, CENSUS_LS: "apex26.wgxCapture=1" } });
    assert.equal(r.status, 0, "CENSUS_LS reaches the gate: an overridden pin is not gated");
    // Flags beat env, so the same tool runs by hand on a downloaded artifact.
    r = spawnSync(process.execPath, [TOOL, "--dir", dir, "--image", "macos-latest", "--ls", "apex26.wgxCapture=1", "--summary", ""], { encoding: "utf8", env: { PATH: process.env.PATH } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.equal(main(["--help"], {}), 0);
  assert.equal(main([], {}), 2, "no image is a usage error, not a pass");
  assert.throws(() => main(["--bogus"], {}), /unknown argument/);
});

test("the Verdict step runs the tool with the image and the job's CENSUS_LS", () => {
  const steps = WF.jobs.census.steps;
  const v = steps.find((s) => /^Verdict — /.test(s.name || ""));
  assert.equal(v.run, "node tools/gfx/census-verdict.mjs");
  assert.equal(v.env.IMAGE, "${{ matrix.image }}");
  assert.equal(v.if, "${{ !cancelled() && needs.plan.outputs.census_only != 'true' }}",
    "a failed producer still reaches the verdict; cancellation must not fabricate a hardware failure");
  assert.equal(WF.jobs.census.env.CENSUS_LS, "${{ needs.plan.outputs.ls }}", "the gate reads the dispatch ls from the job env");
  // The files the legs write are the files the tool reads.
  const jsons = steps.map((s) => String(s.run || "").match(/--json "game-(\w+)-\$\{\{ matrix\.image \}\}\.json"/)).filter(Boolean).map((m) => m[1]);
  assert.deepEqual(jsons, LEGS);
});

// The plan gate, executed. Nightly (audit G1): skip only on a KNOWN, EMPTY diff over
// the renderer paths from the last green nightly; every unknown runs.
test("the plan gate: the nightly skips an unchanged renderer, an inherited push request skips, every unknown runs", (t) => {
  const gate = WF.jobs.plan.steps.find((s) => s.id === "gate");
  const git = (cwd, ...a) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd, encoding: "utf8" });
  if (git(ROOT, "--version").status !== 0) { t.skip("no git on this box"); return; }
  const dir = mkTmpDir("census-gate-");
  try {
    const repo = path.join(dir, "repo"), bin = path.join(dir, "bin");
    fs.mkdirSync(path.join(repo, "js/render"), { recursive: true });
    fs.mkdirSync(bin);
    assert.equal(git(repo, "init", "-q").status, 0);
    const commit = (file, text) => {
      fs.writeFileSync(path.join(repo, file), text);
      git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", file);
      return git(repo, "rev-parse", "HEAD").stdout.trim();
    };
    const A = commit("js/render/gfx.js", "a");
    const B = commit("notes.txt", "b");          // nothing under the renderer paths since A
    const C = commit("js/render/gfx.js", "c");   // renderer change since A
    // A stub gh that answers the runs query with $FAKE_LAST, or fails.
    fs.writeFileSync(path.join(bin, "gh"), "#!/bin/sh\n[ -n \"$FAKE_FAIL\" ] && exit 1\necho \"$FAKE_LAST\"\n", { mode: 0o755 });
    const gateRun = (sha, env) => {
      const out = path.join(dir, `out-${Math.random().toString(36).slice(2)}`);
      const r = spawnSync("bash", ["-e", "-c", gate.run], { cwd: repo, encoding: "utf8",
        env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_OUTPUT: out, GITHUB_SHA: sha, REPO: "o/r", BRANCH: "main", ...env } });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      return (fs.readFileSync(out, "utf8").match(/^run=(\w+)$/m) || [])[1];
    };
    const nightly = (sha, env) => gateRun(sha, { EVENT: "schedule", ...env });
    assert.equal(nightly(B, { FAKE_LAST: A }), "false", "nothing under the renderer paths moved: skip");
    assert.equal(nightly(C, { FAKE_LAST: A }), "true", "a renderer change since the last green nightly: run");
    assert.equal(nightly(B, { FAKE_LAST: "" }), "true", "no green nightly yet: run");
    assert.equal(nightly(B, { FAKE_LAST: "0123456789abcdef0123456789abcdef01234567" }), "true", "a base this clone lacks: run");
    assert.equal(nightly(B, { FAKE_FAIL: "1" }), "true", "the API failed: run");
    assert.equal(gateRun(B, { EVENT: "workflow_dispatch" }), "true", "a dispatch always runs");

    // THE PUSH REQUEST (2026-09-24 rule): only the branch's own first-parent,
    // non-merge commits that edited the request run; one inherited by merge
    // does not; the deploy branch always runs.
    fs.mkdirSync(path.join(repo, ".github"), { recursive: true });
    const D = commit(".github/gpu-census-request.json", "{\"leg\":\"d\"}");
    const push = (before, sha, branch = "cursor/x-1234") => gateRun(sha, { EVENT: "push", BEFORE: before, BRANCH: branch });
    assert.equal(push(C, D), "true", "this push's own commit edited the request");
    assert.equal(git(repo, "checkout", "-q", "-b", "side").status, 0);
    commit(".github/gpu-census-request.json", "{\"leg\":\"e\"}");
    assert.equal(git(repo, "checkout", "-q", "-").status, 0);
    const F = commit("notes.txt", "f");
    assert.equal(git(repo, "merge", "-q", "--no-ff", "--no-edit", "side").status, 0);
    const M = git(repo, "rev-parse", "HEAD").stdout.trim();
    assert.equal(push(F, M), "false", "a request that arrived by merge was measured where it was made");
    assert.equal(push(F, M, "claude/f1-game-project-26h3ng"), "true", "the deploy branch always runs");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- THE DESKTOP TIERS (docs/notes/TIER-CENSUS-TEST-2026-11-20.md) -------------------------------------------------
// gfx.tiers is GfxDebug.tiers() (js/perf/gfx-debug-overlay.js): per GfxQuality feature, need / on / ran (null + why
// where the path has no signal). FEATURES here is the real table, read from js/perf/quality-preset.js.
const FEATURES = (() => {
  const src = fs.readFileSync(path.join(ROOT, "js/perf/quality-preset.js"), "utf8");
  // Evaluated, not parsed: its scenery rows are derived from GfxQuality.LodLadder (#7919 m10).
  const ctx = vm.createContext({ Log: { info() {}, warn() {} } });
  vm.runInContext(src + "\nthis.GfxQuality = GfxQuality;", ctx, { filename: absSrc("js/perf/quality-preset.js") });
  return { ...ctx.GfxQuality.FEATURES };
})();
const SHED = ["lightsHi", "raysHi", "ssaoHi", "gtao", "ssrHi", "superSample", "ssgi"];
const tierRec = (detail, ran = () => true, { shed = 0, cinema = false } = {}) => ({ detail, shed, cinema, shedOrder: SHED,
  features: Object.fromEntries(Object.entries(FEATURES).map(([n, need]) => {
    const on = need <= detail + (cinema && detail >= 2 ? 1 : 0) && !(SHED.indexOf(n) >= SHED.length - shed);
    const r = on ? ran(n) : false;
    return [n, r === null ? { need, on, ran: null, why: "no signal on this path" } : { need, on, ran: r }];
  })) });
const tierLeg = (rec, tod = "day", be = {}) => tlx({ tiers: rec, backendState: { ...tlx().gfx.backendState, ...be } }, { timeOfDay: tod });
const tierRun = (rec, ls, o = {}) => verdict({ image: "macos-latest", census: HW, legs: healthy({ webgpu: tierLeg(rec, o.tod, o.be) }), level: lsDetail(ls), ...o.v });

test("lsDetail: apex26.gfxDetail=1|2 in the dispatch ls, the last one wins, anything else is 0", () => {
  assert.equal(lsDetail(""), 0);
  assert.equal(lsDetail("apex26.gfxDetail=2"), 2);
  assert.equal(lsDetail("apex26.a=1 apex26.gfxDetail=1"), 1);
  assert.equal(lsDetail("apex26.gfxDetail=2 apex26.gfxDetail=0"), 0);
  assert.equal(lsDetail("apex26.gfxDetail=3"), 0);
});

test("tiers: detail 2 with every feature ran passes, one GATED row per expected feature; night-only lamps skip by day", () => {
  const { rows, bad } = tierRun(tierRec(2, (n) => n !== "lampShadows"), "apex26.gfxDetail=2");
  assert.deepEqual(bad, [], rows.join("\n"));
  assert.ok(rows.some((r) => /tiers: detail=2 \(asked 2\) shed=0\/7 cinema=0 tod=day {2}GATED$/.test(r)), rows.join("\n"));
  for (const n of Object.keys(FEATURES).filter((k) => FEATURES[k] <= 2)) {
    assert.equal(rows.filter((r) => new RegExp(`^\\s+${n}\\s+need=`).test(r)).length, 1, n);
  }
  assert.ok(rows.some((r) => /lampShadows\s+need=2 on=1 ran=0 {2}skipped — needs a night build/.test(r)));
  assert.ok(rows.some((r) => /above this level: dof motionBlur ss2x/.test(r)), "CINEMA features are not expected outside CINEMA");
});

test("tiers: a feature on at the level that did not run FAILS naming it; lamps that did not run at night fail too", () => {
  const off = tierRun(tierRec(2, (n) => n !== "csm" && n !== "lampShadows"), "apex26.gfxDetail=2");
  assert.deepEqual(off.bad, ["webgpu: tiers: csm is on at detail 2 but did NOT run — its build fell back silently"]);
  assert.ok(off.rows.some((r) => /csm\s+need=2 on=1 ran=0 {2}DID NOT RUN — silent fallback/.test(r)));
  const night = tierRun(tierRec(2, (n) => n !== "lampShadows"), "apex26.gfxDetail=2", { tod: "night" });
  assert.deepEqual(night.bad, ["webgpu: tiers: lampShadows is on at detail 2 but did NOT run — its build fell back silently"]);
  // A feature with no signal on this path is information: never a pass by assumption, never a fail.
  const nul = tierRun(tierRec(2, (n) => (n === "crowd3d" ? null : n !== "lampShadows")), "apex26.gfxDetail=2");
  assert.deepEqual(nul.bad, []);
  assert.ok(nul.rows.some((r) => /crowd3d\s+need=2 on=1 ran=- {2}no signal — no signal on this path/.test(r)));
});

test("tiers: the level not applied, a gate that answers off, or no record at all fail on hardware; shed extras are excused", () => {
  assert.match(tierRun(tierRec(0), "apex26.gfxDetail=2").bad.join("\n"), /asked .* but GfxQuality\.detail\(\) reports 0 — the level never applied/);
  const gateOff = tierRec(2, (n) => n !== "lampShadows");
  gateOff.features.traa.on = false;
  assert.deepEqual(tierRun(gateOff, "apex26.gfxDetail=2").bad, ["webgpu: tiers: traa is off at detail 2 although the level turns it on (feature() answered false)"]);
  assert.match(tierRun(null, "apex26.gfxDetail=1").bad.join("\n"), /detail 1 was asked but NO tiers record came back/);
  const shed = tierRun(tierRec(2, (n) => n !== "lampShadows", { shed: 2 }), "apex26.gfxDetail=2");
  assert.deepEqual(shed.bad, []);
  assert.ok(shed.rows.some((r) => /shed by the governor: superSample ssgi/.test(r)));
  // HELD extras (apex26.gfxHoldExtras=1): the governor's count says shed, feature() still answers on, so the
  // feature is judged, not excused. One that then did not run is a silent fallback like any other.
  const held = tierRec(2, (n) => n !== "lampShadows" && n !== "ssgi", { shed: 2 });
  for (const n of ["superSample", "ssgi"]) held.features[n].on = true;
  held.features.superSample.ran = true; held.features.ssgi.ran = false;
  const hv = tierRun(held, "apex26.gfxDetail=2");
  assert.deepEqual(hv.bad, ["webgpu: tiers: ssgi is on at detail 2 but did NOT run — its build fell back silently"]);
  assert.ok(hv.rows.some((r) => /superSample\s+need=1 on=1 ran=1 {2}ran/.test(r)), hv.rows.join("\n"));
  assert.ok(!hv.rows.some((r) => /shed by the governor/.test(r)));
});

test("tiers: informational (no fail) on a software adapter, a lite GPU or three's WebGL2 backend; detail 0 runs unchanged", () => {
  const broken = tierRec(2, () => false);
  for (const [o, why] of [[{ v: { census: SW } }, /census found no hardware adapter/], [{ be: { liteGpu: true } }, /liteGpu/], [{ be: { api: "webgl2" } }, /api=webgl2/]]) {
    const { rows } = tierRun(broken, "apex26.gfxDetail=2", o);
    assert.deepEqual(tierGate(tierLeg(broken, "day", o.be), { hardware: !o.v, level: 2 }).bad, [], JSON.stringify(o));
    assert.ok(rows.some((x) => /tiers: .*informational: /.test(x) && why.test(x)), rows.join("\n"));
  }
  // Detail 0: no tiers rows at all, the verdict is exactly today's, record or not.
  const zero = tierRun(broken, "");
  assert.deepEqual(zero.bad, []);
  assert.deepEqual(zero.rows.filter((r) => /tiers:/.test(r)), []);
  assert.equal(zero.rows.length, run().rows.length);
  assert.deepEqual(tierGate(tierLeg(broken), { hardware: true, level: 0 }), { rows: [], bad: [] });
});

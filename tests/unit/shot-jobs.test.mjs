// Pure shot.mjs job parse / batch / format helpers (no Chromium).
// Run: node --test tests/unit/shot-jobs.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  imageFormatFor,
  normalizeJob,
  parseShotArgv,
  groupJobsByTrack,
  shotSessionKey,
  loadBatchFile,
  SHOT_USAGE,
} from "../../tools/shot/shot-jobs.mjs";
import { ROOT } from "../helpers/root.mjs";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { parseCaptureOptions, assertCaptureFlagsSupported, splitTrackAndDir } from "../../tools/shot/capture-options.mjs";
import { evalLaunchArgs, evalVerdict } from "../../tools/shot/apex-eval.mjs";
import { chromiumArgsForBackend } from "../../tools/shot/probe-page.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const TMP = path.join(ROOT, "artifacts", "tmp", "shot-jobs-test");

test("imageFormatFor: extension and --jpeg", () => {
  assert.equal(imageFormatFor("a.png").type, "png");
  assert.equal(imageFormatFor("a.jpg").type, "jpeg");
  assert.equal(imageFormatFor("a.png", { jpegFlag: true }).type, "jpeg");
  assert.equal(imageFormatFor("a.jpeg").quality, 85);
});

test("normalizeJob defaults and safety", () => {
  const j = normalizeJob({}, { ROOT });
  assert.equal(j.trackId, "monza");
  assert.equal(j.cam, "orbit");
  assert.equal(j.type, "png");
  assert.match(j.out, /playwright-probe[/\\]monza-10-orbit\.png$/);
  const jpg = normalizeJob({ out: path.join(TMP, "x.jpg") }, { ROOT });
  assert.equal(jpg.type, "jpeg");
  assert.throws(() => normalizeJob({ cam: "nope" }, { ROOT }), /unknown cam/);
});

test("parseShotArgv single + batch + raster", () => {
  fs.mkdirSync(TMP, { recursive: true });
  const batch = path.join(TMP, "jobs.json");
  fs.writeFileSync(batch, JSON.stringify([
    { track: "monza", frac: 0.1, cam: "orbit" },
    { track: "spa", frac: 0.2, cam: "eye", out: path.join(TMP, "spa.jpg") },
    { track: "monza", frac: 0.5, cam: "park" },
  ]));
  const single = parseShotArgv(["monaco", "0.25", "eye"], ROOT);
  assert.equal(single.mode, "single");
  assert.equal(single.jobs[0].trackId, "monaco");
  assert.equal(single.jobs[0].frac, 0.25);

  const multi = parseShotArgv(["--batch", batch, "--jpeg"], ROOT);
  assert.equal(multi.mode, "batch");
  assert.equal(multi.jobs.length, 3);
  assert.equal(multi.jobs[1].type, "jpeg");
  const groups = groupJobsByTrack(multi.jobs);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].trackId, "monza");
  assert.equal(groups[0].jobs.length, 2);

  const raster = parseShotArgv(["monza", "0.1", "--raster"], ROOT);
  assert.equal(raster.jobs[0].raster, true);
  assert.ok(SHOT_USAGE.includes("--batch"), "usage documents --batch");
});

test("--clear is opt-in: off by default, on from the flag or a batch field (#2253)", () => {
  assert.equal(parseShotArgv(["monza", "0.1", "orbit"], ROOT).jobs[0].clear, false);
  const flagged = parseShotArgv(["monza", "0.1", "--clear", "cinematic"], ROOT).jobs[0];
  assert.equal(flagged.clear, true);
  assert.equal(flagged.cam, "cinematic", "--clear takes no value, so the next positional is still the cam");
  assert.equal(normalizeJob({ track: "vegas", cam: "orbit", clear: true }, { ROOT }).clear, true);
  assert.ok(SHOT_USAGE.includes("--clear"), "usage documents --clear");
});

test("traffic and racing-line shot flags preserve AI cars and hide the suggested line", () => {
  const plan = parseShotArgv(["--ultra", "--traffic", "--no-line", "singapore", "0.11", "trackside"], ROOT);
  assert.equal(plan.capture.ultra, true);
  assert.equal(plan.jobs[0].traffic, true);
  assert.equal(plan.jobs[0].noLine, true);
  assert.equal(plan.jobs[0].cam, "trackside");
});

test("loadBatchFile accepts JSONL", () => {
  fs.mkdirSync(TMP, { recursive: true });
  const f = path.join(TMP, "jobs.jsonl");
  fs.writeFileSync(f, [
    '{"track":"monza","frac":0.1}',
    "# comment",
    '{"track":"spa","frac":0.2}',
  ].join("\n"));
  assert.equal(loadBatchFile(f).length, 2);
});


test("batch groups only compatible warm scenes, including an unpinned first team", () => {
  const raws = [
    { track: "monza", team: null },
    { track: "spa", team: "ferrari" },
    { track: "monza", team: "ferrari" },
    { track: "monza", team: null, frac: 0.3 },
    { track: "monza", team: null, tod: "night" },
    { track: "monza", team: null, backend: "webgl2" },
    { track: "monza", team: null, width: 640, height: 360 },
    { track: "monza", team: null, dpr: 2 },
  ];
  const jobs = raws.map((raw) => normalizeJob(raw, { ROOT }));
  const groups = groupJobsByTrack(jobs);
  assert.equal(groups.length, 7);
  assert.deepEqual(groups[0].jobs.map((j) => j.frac), [0.1, 0.3]);
  assert.notEqual(shotSessionKey(jobs[0]), shotSessionKey(jobs[2]));
  assert.equal(shotSessionKey(jobs[0]), shotSessionKey(jobs[4])); // lighting can change in-place
  for (const index of [5, 6, 7]) assert.notEqual(shotSessionKey(jobs[0]), shotSessionKey(jobs[index]));
});

test("shared capture flags do not consume shot positionals and preview controls output", () => {
  const plan = parseShotArgv(["--profile", "preview", "--trace", "--cache-assets", "monaco", "0.25", "eye", "--backend", "webgl2"], ROOT);
  const job = plan.jobs[0];
  assert.equal(job.trackId, "monaco");
  assert.equal(job.cam, "eye");
  assert.equal(job.backend, "webgl2");
  assert.equal(job.type, "jpeg");
  assert.equal(job.quality, 80);
  assert.deepEqual(job.viewport, { width: 640, height: 360 });
  assert.match(job.out, /monaco-25-eye\.jpg$/);
  assert.equal(plan.capture.trace, true);
  assert.equal(plan.capture.cacheAssets, true);
  assert.throws(() => parseShotArgv(["--dpr", "8", "monza"], ROOT), /--dpr/);
});

test("isolated batches keep every job in its own group", () => {
  const capture = parseShotArgv(["monza", "--isolated"], ROOT).capture;
  const jobs = [0.1, 0.2].map((frac) => normalizeJob({ track: "monza", frac }, { ROOT, capture }));
  assert.equal(groupJobsByTrack(jobs).length, 2);
});

test("job-specific comparison profile resets preview encoder and size", () => {
  const capture = parseShotArgv(["monza", "--profile", "preview"], ROOT).capture;
  const job = normalizeJob({ profile: "comparison" }, { ROOT, capture });
  assert.equal(job.type, "png");
  assert.deepEqual(job.viewport, { width: 1280, height: 720 });
  assert.equal(job.quality, undefined);
  assert.throws(() => normalizeJob({ tod: "bad" }, { ROOT }), /time of day/);
  assert.throws(() => normalizeJob({ backend: "bad" }, { ROOT }), /backend/);
});


test("per-job isolation is retained even when the batch otherwise reuses warm scenes", () => {
  const job = normalizeJob({ track: "monza", isolated: true }, { ROOT });
  assert.equal(job.capture.isolated, true);
  assert.equal(groupJobsByTrack([job, job]).length, 2);
});

test("--weather parses, validates, and splits batch groups", () => {
  const plan = parseShotArgv(["monaco", "0.47", "orbit", "--tod", "dusk", "--weather", "rain"], ROOT);
  assert.equal(plan.jobs[0].weather, "rain");
  assert.equal(plan.jobs[0].tod, "dusk");
  assert.equal(plan.jobs[0].cam, "orbit");
  assert.equal(parseShotArgv(["monza"], ROOT).jobs[0].weather, "dry");
  assert.throws(() => parseShotArgv(["monza", "--weather", "snow"], ROOT), /unknown weather/);
  assert.throws(() => normalizeJob({ weather: "hail" }, { ROOT }), /unknown weather/);
  const jobs = [{ weather: "fog" }, { weather: "dry" }, { frac: 0.3, weather: "fog" }, { frac: 0.4 }]
    .map((raw) => normalizeJob({ track: "monza", ...raw }, { ROOT }));
  const groups = groupJobsByTrack(jobs);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((g) => g.jobs.map((j) => j.weather)), [["fog", "fog"], ["dry", "dry"]]);
  assert.equal(shotSessionKey(jobs[0]), shotSessionKey(jobs[1])); // weather changes in place, like tod
  assert.match(SHOT_USAGE, /--weather dry\|wet\|rain\|overcast\|fog/);
});

// A/B imports must preserve existing pairs and refuse misleading image geometry.
import sharp from 'sharp';
import {addPair, recipePairs, selectionFields} from '../../tools/shot/ab-gallery.mjs';
test('A/B gallery validates capture recipes before launching a browser',()=>{
 const pair={id:'test',scene:{weather:'storm'},b:{visor:'clear',visorRefraction:'strong'}};
 assert.equal(recipePairs({pairs:[pair]})[0].scene.weather,'storm');
 for(const invalid of [{...pair,id:'../bad'},{...pair,scene:{frac:1}},{...pair,b:{unknown:'x'}}])assert.throws(()=>recipePairs({pairs:[invalid]}));
 assert.throws(()=>recipePairs({pairs:[pair,pair]}),/duplicate/);
});
test('A/B append, replace and failed imports preserve valid comparisons',async()=>{
 const tmp=mkTmpDir('apex-ab-');
 try{
  const gallery=path.join(tmp,'gallery'),a=path.join(tmp,'a.png'),b=path.join(tmp,'b.png'),wrong=path.join(tmp,'wrong.png');
  await sharp({create:{width:32,height:18,channels:3,background:'#123456'}}).png().toFile(a);
  await sharp({create:{width:32,height:18,channels:3,background:'#abcdef'}}).png().toFile(b);
  await sharp({create:{width:16,height:9,channels:3,background:'#000'}}).png().toFile(wrong);
  const add=extra=>addPair({gallery,id:'first',a,b,...extra});
  await add({title:'First'});await add({id:'second',title:'Second'});await add({title:'Updated'});
  const read=()=>JSON.parse(fs.readFileSync(path.join(gallery,'comparisons.json'),'utf8'));
  assert.equal(read().pairs.length,2);assert.equal(read().pairs.find(p=>p.id==='first').title,'Updated');
  {
    const file = read().pairs[0].a.file;
    const prefix = 'comparison-images/', suffix = '.webp';
    assert.ok(file.startsWith(prefix) && file.endsWith(suffix), 'stored under comparison-images/*.webp');
    const hash = file.slice(prefix.length, -suffix.length);
    assert.equal(hash.length, 64);
    assert.equal([...hash].every((c) => '0123456789abcdef'.includes(c)), true, 'content-addressed sha256 hex');
  }
  for(const file of ['comparisons.html','comparisons.js','comparisons.css'])assert.ok(fs.existsSync(path.join(gallery,file)));
  const before=fs.readFileSync(path.join(gallery,'comparisons.json'),'utf8');
  await assert.rejects(add({b:wrong}),/dimensions/);await assert.rejects(add({id:'../escape'}),/slug/);
  fs.writeFileSync(path.join(gallery,'.comparisons.lock'),'');await assert.rejects(add(),/EEXIST/);fs.unlinkSync(path.join(gallery,'.comparisons.lock'));
  assert.equal(fs.readFileSync(path.join(gallery,'comparisons.json'),'utf8'),before);
  const {execFileSync}=await import('node:child_process');
  execFileSync(process.execPath,[path.join(ROOT,'tools/shot/visor-lab-export.mjs'),gallery],{cwd:ROOT});
  assert.ok(read().pairs.some(p=>p.id==='first'));assert.ok(read().pairs.some(p=>p.id==='second'));
  assert.ok(read().pairs.some(p=>p.id==='bahrain-rain-optics'));

 }finally{fs.rmSync(tmp,{recursive:true,force:true})}
});

test('A/B selectors derive scene metadata and isolate individual lens effects',()=>{
 const pairs=recipePairs({pairs:[{id:'reflection',scene:{track:'monza',tod:'day',weather:'dry',frac:.2},a:{visor:'clear'},b:{visor:'clear',visorReflections:'strong'}},{id:'refraction',a:{visor:'clear'},b:{visor:'clear',visorRefraction:'strong'}}]});
 assert.deepEqual(pairs[0].selection,{race:'monza',timing:'day',weather:'dry',camera:'helmet',effect:'reflections',position:'0.2'});
 assert.equal(pairs[1].selection.effect,'refraction');
 assert.equal(selectionFields({race:'Monza GP',position:'0.18'}).position,'0.18');
 for(const invalid of [{timing:'tomorrow'},{weather:'hail'},{position:1},{position:'bad'},{effect:{}}])assert.throws(()=>selectionFields(invalid));
});

// #7228: tools/shot argv handling (no Chromium)

const run = (tool, args, env) => spawnSync(process.execPath, [path.join(ROOT, "tools/shot", tool), ...args], { cwd: ROOT, encoding: "utf8", timeout: 60000, env });

test("shot.mjs reads --name=value like --name value", () => {
  const eq = parseShotArgv(["monza", "0.1", "--weather=wet", "--tod=dusk", "--az=90", "--team=ferrari", "--wait=30"], ROOT);
  const sp = parseShotArgv(["monza", "0.1", "--weather", "wet", "--tod", "dusk", "--az", "90", "--team", "ferrari", "--wait", "30"], ROOT);
  assert.equal(eq.jobs[0].weather, "wet");
  assert.equal(eq.jobs[0].tod, "dusk");
  assert.equal(eq.jobs[0].az, 90);
  assert.equal(eq.team, "ferrari");
  assert.equal(eq.waitMs, 30000);
  assert.deepEqual(eq.jobs[0], sp.jobs[0]);
  assert.equal(eq.jobs[0].trackId, "monza");
});

test("shot.mjs rejects non-numeric --wait/--az and never lets a flag be a value", () => {
  assert.throws(() => parseShotArgv(["monza", "--wait", "abc"], ROOT), /--wait/);
  assert.throws(() => parseShotArgv(["monza", "--az=abc"], ROOT), /az/);
  const j = parseShotArgv(["monza", "0.1", "--team", "--hud"], ROOT);
  assert.equal(j.team, null);
  assert.equal(j.jobs[0].showHud, true);
});

test("apex-capture: bogus command exits 2, --ultra exits 2", () => {
  const bad = run("apex-capture.mjs", ["bogus"]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown command/);
  const ultra = run("apex-capture.mjs", ["cameras", "--ultra"]);
  assert.equal(ultra.status, 2);
  assert.match(ultra.stderr, /--ultra/);
  assert.equal(run("apex-capture.mjs", ["tracks", "--tlx-webgpu"]).status, 2);
});

test("capture-options helper refuses a flag the tool does not read", () => {
  const o = parseCaptureOptions(["--ultra"]);
  assert.throws(() => assertCaptureFlagsSupported(o, "x", ["ultra"]), /--ultra/);
  assert.doesNotThrow(() => assertCaptureFlagsSupported(parseCaptureOptions([]), "x", ["ultra", "tlxWebgpu"]));
});

test("apex-eval: a bare -- ends the options, so the next argument is the expression (#16051)", () => {
  const r = run("apex-eval.mjs", ["monza", "--", "6 * 7", "--vm"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout), 42);
});

test("apex-eval: unknown flag exits non-zero; undefined result prints null", () => {
  const r = run("apex-eval.mjs", ["--bogus"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown flag --bogus/);
  assert.equal(run("apex-eval.mjs", ["--seed", "5", "monza", "a.info()"]).status, 2);
  assert.equal(evalVerdict({ ok: true, val: undefined }).out, null);
});

test("apex-eval: a bare -- is not the track or the expr, and flags after it still read", () => {
  for (const args of [["monza", "--", "6 * 7", "--vm"], ["--vm", "--", "monza", "6 * 7"]]) {
    const r = run("apex-eval.mjs", args);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout), 42);
  }
});

test("apex-eval launches the shared Chromium flags of the backend it was given", () => {
  for (const backend of ["three", "webgl2", "webgpu"]) {
    const args = evalLaunchArgs(backend);
    for (const flag of chromiumArgsForBackend(backend)) assert.ok(args.includes(flag), `${backend} ${flag}`);
    assert.ok(args.includes("--disable-background-timer-throttling"));
  }
  const src = fs.readFileSync(path.join(ROOT, "tools/shot/apex-eval.mjs"), "utf8");
  assert.match(src, /args: evalLaunchArgs\(backend\)/);
  assert.match(src, /installProbeInit\(page, \{ backend/);
});

test("shot-survey: --help ignores a bad --designs; bad --count/--fracs throw; --save-plan covers every track", () => {
  const help = run("shot-survey.mjs", ["--help", "--designs", "/nonexistent.json"]);
  assert.equal(help.status, 0);
  assert.match(help.stderr, /usage/);
  assert.notEqual(run("shot-survey.mjs", ["--tracks", "monza", "--count", "abc", "--dry-run"]).status, 0);
  assert.notEqual(run("shot-survey.mjs", ["--tracks", "monza", "--fracs", "a,b", "--dry-run"]).status, 0);
  const tmp = mkTmpDir("shot-argv-");
  try {
    const plan = path.join(tmp, "plan.json");
    const r = run("shot-survey.mjs", ["--tracks=monza,spa", "--preset=quick", `--save-plan=${plan}`, "--dry-run"]);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(path.join(tmp, "plan.monza.json")) && fs.existsSync(path.join(tmp, "plan.spa.json")));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("shot-survey validates selectors and the effective GPU before writing a dry-run plan", () => {
  const tmp = mkTmpDir("shot-survey-validation-");
  try {
    const out = path.join(tmp, "output");
    const plan = path.join(tmp, "plan.json");
    const env = cleanEnv({ APEX_GPU: "", APEX_GL: "", GL: "" });
    const survey = (args, childEnv = env) => run("shot-survey.mjs", [...args, "--dry-run", "--out", out, "--save-plan", plan], childEnv);
    for (const [args, message, childEnv] of [
      [["--track", "missing_circuit"], "unknown track missing_circuit"],
      [["--track", "custom-12345678"], "unknown track custom-12345678"],
      [["--track", "monza,spa"], "bad track id monza,spa"],
      [["--tracks", "monza,,spa"], "bad track id"],
      [["--tracks="], "--tracks needs a circuit ID list"],
      [["--track", "monza", "--tracks=spa"], "Pass only one of --track, --tracks or --reports"],
      [["--track", "monza", "--reports", "findings.json"], "Pass only one of --track, --tracks or --reports"],
      [["--track", "monza", "--gl", "invalid"], "Unsupported survey GPU: invalid"],
      [["--track", "monza", "--gl="], "--gl needs a GPU mode"],
      [["--track", "monza"], "Unsupported survey GPU: invalid", cleanEnv({ APEX_GPU: "invalid" })],
    ]) {
      const result = survey(args, childEnv);
      assert.equal(result.status, 1, result.stderr);
      assert.equal(result.stdout, "");
      const diagnostic = result.stderr.split("\n").find((line) => line.startsWith("Error: "));
      assert.equal(diagnostic?.slice("Error: ".length).trimEnd(), message, result.stderr);
      assert.deepEqual(fs.readdirSync(tmp), []);
    }
    for (const gl of ["swiftshader", "llvmpipe", "hardware", "lavapipe"]) {
      const result = survey(["--track", "monza", "--preset", "quick", "--gl", gl], cleanEnv({ APEX_GPU: "invalid" }));
      assert.equal(result.status, 0, result.stderr);
      const body = JSON.parse(result.stdout);
      assert.deepEqual(body.tracks, ["monza"]);
      assert.equal(body.gl, gl);
      assert.equal(body.shots.length, 4);
    }
    assert.ok(fs.existsSync(plan));
    assert.equal(fs.existsSync(out), false);
    const inherited = run("shot-survey.mjs", ["--tracks", "monza,spa", "--preset", "quick", "--dry-run"], cleanEnv({ APEX_GPU: "hardware" }));
    assert.equal(inherited.status, 0, inherited.stderr);
    const body = JSON.parse(inherited.stdout);
    assert.deepEqual(body.tracks, ["monza", "spa"]);
    assert.equal(body.gl, "hardware");
    const gallery = run("shot-survey.mjs", ["--reports", "findings.json", "--dry-run"], cleanEnv({ APEX_GPU: "invalid" }));
    assert.equal(gallery.status, 0, gallery.stderr);
    assert.equal(JSON.parse(gallery.stdout).browser, false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("cameras: a path argument is the outdir, not the track", () => {
  assert.deepEqual(splitTrackAndDir(["scratch/x"]), { track: "monza", dir: "scratch/x" });
  assert.deepEqual(splitTrackAndDir(["spa", "./out"]), { track: "spa", dir: "./out" });
  assert.deepEqual(splitTrackAndDir([]), { track: "monza", dir: null });
});

test("capture-set plans contiguous menu and same-track race reuse in recipe order", async () => {
  const { groupCaptureSetCells, planCaptureSet } = await import("../../tools/mcp/capture-set-plan.mjs");
  const plan = planCaptureSet({ cells: [
    { id: "title", surface: "menu", screen: "title" },
    { id: "settings", surface: "menu", screen: "settings" },
    { id: "garage", surface: "garage" },
    { id: "bahrain-clear", surface: "race", track: "bahrain", fraction: 0.2, visor: "clear" },
    { id: "bahrain-off", surface: "race", track: "bahrain", fraction: 0.8, visor: "off" },
    { id: "monza", surface: "race", track: "monza" },
    { id: "bahrain-return", surface: "race", track: "bahrain" },
    { id: "title-return", surface: "menu", screen: "title" },
  ] });
  assert.equal(plan.browserBoots, 6);
  assert.deepEqual(groupCaptureSetCells(plan.cells).map((group) => group.map(({ id }) => id)), [
    ["title", "settings"], ["garage"], ["bahrain-clear", "bahrain-off"], ["monza"], ["bahrain-return"], ["title-return"],
  ]);
  assert.deepEqual(plan.cells.slice(3, 5).map(({ fraction, raceCamera, visor }) => [fraction, raceCamera, visor]),
    [[0.2, "helmet", "clear"], [0.8, "helmet", "off"]]);
});

test("capture-set warm sessions retain each cell and restart after a clean timeout", async () => {
  const { planCaptureSet } = await import("../../tools/mcp/capture-set-plan.mjs");
  const { openWarmRace, runCaptureSet } = await import("../../tools/shot/capture-set.mjs");
  const dir = mkTmpDir("capture-set-warm-");
  const plan = planCaptureSet({ timeoutS: 30, seed: 37, cells: [
    { id: "title", surface: "menu", screen: "title" },
    { id: "settings", surface: "menu", screen: "settings" },
    { id: "visor-clear", surface: "race", visor: "clear" },
    { id: "visor-off", surface: "race", visor: "off" },
    { id: "visor-smoke", surface: "race", visor: "smoke" },
  ] });
  const actual = [];
  let elapsed = 0, session = 0;
  const result = await runCaptureSet(dir, "00000000-0000-0000-0000-000000000001", plan, {
    now: () => elapsed,
    runCell: async () => assert.fail("all these cells are planned in warm groups"),
    openWarm: (_, __, seed) => {
      assert.equal(seed, plan.seed);
      const worker = ++session;
      actual.push(["open", worker]);
      return {
        capture: async (cell, _, limit) => {
          actual.push([cell.id, worker, limit, cell.visor]);
          elapsed += 2000;
          return cell.id === "visor-off" ? { error: "cell_timeout", cleanupComplete: true } : {};
        },
        close: async () => { actual.push(["close", worker]); return true; },
      };
    },
    verify: async (_, folder) => ({ path: path.join(folder, "shot.png") }),
  });
  assert.equal(plan.browserBoots, 2);
  assert.deepEqual(actual, [
    ["open", 1], ["title", 1, 30000, undefined], ["settings", 1, 28000, undefined], ["close", 1],
    ["open", 2], ["visor-clear", 2, 26000, "clear"], ["visor-off", 2, 24000, "off"], ["close", 2],
    ["open", 3], ["visor-smoke", 3, 22000, "smoke"], ["close", 3],
  ]);
  assert.equal(result.state, "partial");
  assert.deepEqual(result.cells.map(({ status }) => status), ["verified", "verified", "verified", "failed", "verified"]);
  assert.equal(result.cells[3].log, "artifacts/capture-sets/00000000-0000-0000-0000-000000000001/visor-clear/capture.log");
  assert.equal(result.cells[4].evidence.path.endsWith("/visor-smoke/shot.png"), true);

  const opened = [], captured = [];
  const race = await openWarmRace(plan.cells[2], dir, plan.seed, async (shotPlan) => {
    opened.push(shotPlan.capture.seed);
    return { close: async () => {}, capture: async (job) => captured.push([job.visor, job.capture.seed]) };
  });
  try {
    await race.capture(plan.cells[2], dir);
    await race.capture(plan.cells[4], dir);
  } finally { await race.close(); }
  assert.deepEqual(opened, [plan.seed]);
  assert.deepEqual(captured, [["clear", plan.seed], ["smoke", plan.seed]]);
});

test("capture-set warm cleanup failure preserves bytes without reporting a clean outcome", async () => {
  const { planCaptureSet } = await import("../../tools/mcp/capture-set-plan.mjs");
  const { captureSetEvidenceCells } = await import("../../tools/mcp/capture-set-evidence.mjs");
  const { runCaptureSet } = await import("../../tools/shot/capture-set.mjs");
  const dir = mkTmpDir("capture-set-warm-cleanup-");
  const plan = planCaptureSet({ cells: [
    { id: "a", surface: "race", fraction: 0.2 },
    { id: "b", surface: "race", fraction: 0.8 },
  ] });
  const result = await runCaptureSet(dir, "00000000-0000-0000-0000-000000000002", plan, {
    openWarm: () => ({ capture: async () => ({}), close: async () => false }),
    verify: async (_, folder) => ({ path: path.join(folder, "shot.png") }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.state, "partial");
  assert.equal(result.cleanupComplete, false);
  assert.equal(result.verified, 2);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, result.report), "utf8"));
  assert.deepEqual(captureSetEvidenceCells(result, saved).map(({ id }) => id), ["a", "b"]);
  assert.deepEqual(captureSetEvidenceCells(result, { ...saved, cleanupComplete: true }), []);
});

test("consecutive same-team garage cells reuse a worker and fall back only after verified close", async () => {
  const { groupCaptureSetCells, planCaptureSet } = await import("../../tools/mcp/capture-set-plan.mjs");
  const { runCaptureSet } = await import("../../tools/shot/capture-set.mjs");
  const plan = planCaptureSet({ timeoutS: 30, cells: [
    { id: "bay", surface: "garage", frame: "bay" },
    { id: "front", surface: "garage", frame: "bayFront" },
    { id: "floor", surface: "garage", frame: "bay" },
    { id: "other-team", surface: "garage", team: "mclaren", frame: "bay" },
    { id: "return", surface: "garage", frame: "bay" },
  ] });
  assert.equal(plan.browserBoots, 3);
  assert.deepEqual(groupCaptureSetCells(plan.cells).map((group) => group.map(({ id }) => id)), [
    ["bay", "front", "floor"], ["other-team"], ["return"],
  ]);

  for (const mode of ["warm", "cold-fallback", "cleanup-unverified"]) {
    const clean = mode !== "cleanup-unverified";
    const dir = mkTmpDir("capture-set-garage-warm-");
    let elapsed = 0;
    const calls = [];
    const result = await runCaptureSet(dir, randomUUID(), plan, {
      now: () => elapsed,
      openWarm: (_, log, __, first) => {
        calls.push(["open", first.team, path.basename(log)]);
        return {
          capture: async (cell) => { calls.push(["warm", cell.id, cell.frame]); elapsed += 1000; return {}; },
          close: async () => { calls.push(["close", clean]); elapsed += 1000; return clean; },
        };
      },
      runCell: async (_, out, __, budget) => {
        calls.push(["cold", path.basename(out), budget]);
        return {};
      },
      verify: async (_, out, cell) => {
        if (mode !== "warm" && cell.id === "front" && calls.at(-1)[0] === "warm") {
          throw new Error("warm pose failed evidence verification");
        }
        return { path: path.join(out, "shot.png") };
      },
    });
    const warmCalls = [["open", "ferrari", "warm-capture.log"], ["warm", "bay", "bay"], ["warm", "front", "bayFront"]];
    assert.deepEqual(calls, {
      warm: [...warmCalls, ["warm", "floor", "bay"], ["close", true], ["cold", "other-team", 26000], ["cold", "return", 26000]],
      "cold-fallback": [...warmCalls, ["close", true], ["cold", "front", 27000], ["cold", "floor", 27000],
        ["cold", "other-team", 27000], ["cold", "return", 27000]],
      "cleanup-unverified": [...warmCalls, ["close", false]],
    }[mode]);
    assert.deepEqual(result.cells.map(({ status }) => status), clean ? plan.cells.map(() => "verified")
      : ["verified", "failed", "skipped", "skipped", "skipped"]);
    assert.equal(result.cleanupComplete, clean);
  }
});

test("garage capture worker rejects the wrong team without launching Chromium", { timeout: 5000 }, async (t) => {
  const { planCaptureSet } = await import("../../tools/mcp/capture-set-plan.mjs");
  const { captureCellCommand } = await import("../../tools/shot/capture-set.mjs");
  const plan = planCaptureSet({ cells: [{ id: "bay", surface: "garage", frame: "bay" }] });
  const setDir = path.join(ROOT, "artifacts", "capture-sets", randomUUID());
  const cellDir = path.join(setDir, plan.cells[0].id);
  fs.mkdirSync(cellDir, { recursive: true });
  t.after(() => fs.rmSync(setDir, { recursive: true, force: true }));
  const argv = captureCellCommand(plan.cells[0], cellDir, plan, ROOT);
  const child = spawn(argv[0], [...argv.slice(1), "--serve-capture-cells"], {
    cwd: ROOT, env: { ...cleanEnv(), APEX_SUBAGENT: "1" }, stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  const closed = once(child, "close");
  try {
    const pending = once(child, "message");
    child.send({ cell: { ...plan.cells[0], team: "mclaren" }, dir: cellDir });
    const [reply] = await Promise.race([pending, closed.then((exit) => assert.fail(`worker exited early: ${exit}`))]);
    assert.equal(reply.status.message, "Garage capture worker needs a named camera for its original team.");
    const wrongOutput = once(child, "message");
    child.send({ cell: { ...plan.cells[0], id: "other" }, dir: cellDir });
    assert.equal((await wrongOutput)[0].status.message, "Garage capture worker needs its own cell directory.");
    child.send({ close: true });
    assert.deepEqual(await closed, [0, null]);
  } finally {
    if (child.connected) child.disconnect();
    await closed;
  }
});

test("capture-set warm IPC rejects an unconfined cell and closes without a browser", { timeout: 5000 }, async () => {
  const child = spawn(process.execPath, [path.join(ROOT, "tools/shot/capture-set.mjs"), "--serve-cells", "37"], {
    cwd: ROOT, env: { ...cleanEnv(), APEX_SUBAGENT: "1" }, stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  const closed = once(child, "close");
  try {
    const pending = once(child, "message");
    child.send({ cell: { id: "title", surface: "menu", screen: "title" }, dir: ROOT });
    const [reply] = await pending;
    assert.equal(reply.id, "title");
    assert.equal(reply.status.error, "cell_process_failed");
    assert.equal(reply.status.message.split(" is not inside ")[0], `--out ${ROOT}`);
    child.send({ close: true });
    assert.deepEqual(await closed, [0, null]);
    const { planCaptureSetRetry } = await import("../../tools/mcp/capture-set-retry.mjs");
    const originalArgs = { cells: [{ id: "title", surface: "menu", screen: "title" }] };
    const { retry } = planCaptureSetRetry({
      state: "failed", cleanupComplete: true, cells: [{ ...originalArgs.cells[0], status: "failed", ...reply.status }],
    }, { jobState: "failed", originalArgs });
    assert.deepEqual(retry.args.cells, originalArgs.cells);
  } finally {
    if (child.connected) child.disconnect();
  }
});

test("capture-set warm worker requires an acknowledged clean exit before claiming graceful cleanup", { timeout: 5000 }, async () => {
  const { superviseWarmProcess } = await import("../../tools/shot/capture-set.mjs");
  const cases = [
    { worker: 'process.send({ closed: true }, () => process.disconnect())', expected: true },
    { worker: 'process.disconnect()', expected: false },
    { worker: 'process.exitCode = 7; process.send({ closed: true }, () => process.disconnect())', expected: false },
    { worker: 'process.kill(process.pid, "SIGTERM")', expected: false },
  ];
  for (const { worker, expected } of cases) {
    const child = spawn(process.execPath, ["-e", `process.on("message", () => { ${worker}; });`], {
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    try { assert.equal(await superviseWarmProcess(child).close(), expected, worker); }
    finally { if (child.connected) child.disconnect(); }
  }
});

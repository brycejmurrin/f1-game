// slider-effect.test.mjs — the no-browser LIGHTING TUNER classifier.
//
// Guards tools/lighting/slider-effect.mjs: TUNE_DEFS parse, gate/risk filters, and
// the documented failure-mode classes (docs/LIGHTING-TUNER-SLIDERS.md).
// No Chromium. Pixel MAD is the wrong instrument; this is consumer + gates.
//
// Run: node --test tests/unit/slider-effect.test.mjs  (npm run test:tooling-fast)

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { requireTool } from "../helpers/require-tool.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const TOOL = path.join(ROOT, "tools/lighting/slider-effect.mjs");

function run(args, env) {
  return spawnSync(process.execPath, [TOOL, ...args], {
    encoding: "utf8", cwd: ROOT, timeout: 20000, ...(env ? { env: cleanEnv(env) } : {}),
  });
}

function json(args) {
  const r = run(args);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout);
}

test("the tool exists", () => {
  assert.ok(existsSync(TOOL), "tools/lighting/slider-effect.mjs missing");
});

test("--help exits 0 and documents --live visual filter plus the failure-mode table", () => {
  const r = run(["--help"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /--live/);
  assert.match(r.stdout, /--all/);
  assert.match(r.stdout, /--shots/);
  assert.match(r.stdout, /--levels/);
  assert.match(r.stdout, /lampLevel/);
  assert.match(r.stdout, /filter\.png/);
  assert.match(r.stdout, /APPLY_RACE_IDS/);
  assert.match(r.stdout, /LIGHTING-TUNER-SLIDERS/);
});

test("--json lists every TUNE_DEFS knob with id/group", async () => {
  const data = json(["--json"]);
  const knobs = data.knobs;
  assert.ok(Array.isArray(knobs), "expected { knobs: [...] }");
  const { loadTuneDefs } = await import("../../tools/lighting/slider-effect.mjs");
  assert.equal(knobs.length, loadTuneDefs(ROOT).length, "--json must list exactly the TUNE_DEFS registry");
  assert.ok(knobs.length > 100, `only ${knobs.length} knobs — the registry parse broke`);
  for (const k of knobs) {
    assert.equal(typeof k.id, "string");
    assert.ok(k.id.length, "empty id");
    assert.equal(typeof k.group, "string");
    assert.ok(k.group.length, `${k.id} missing group`);
  }
  assert.equal(data.counts.total, knobs.length);
});

test("nightAmbLift is classified as night-gated / ambient", () => {
  const { knobs } = json(["--json"]);
  const k = knobs.find((x) => x.id === "nightAmbLift");
  assert.ok(k, "nightAmbLift missing from TUNE_DEFS parse");
  assert.ok(k.gates.includes("night"), `gates=${JSON.stringify(k.gates)}`);
  assert.equal(k.consumer, "ambient");
  assert.ok(k.moves.includes("ambientSky") || k.moves.includes("ambientGround"),
    `moves=${JSON.stringify(k.moves)}`);
  assert.equal(k.class, "apply-only");
});

test("overcastFogMul / fogWxMul are weather-gated", () => {
  const { knobs } = json(["--json"]);
  const ovc = knobs.find((x) => x.id === "overcastFogMul");
  const fog = knobs.find((x) => x.id === "fogWxMul");
  assert.ok(ovc && fog, "missing overcastFogMul or fogWxMul");
  assert.equal(ovc.weatherGated, true, `overcastFogMul gates=${JSON.stringify(ovc.gates)}`);
  assert.equal(fog.weatherGated, true, `fogWxMul gates=${JSON.stringify(fog.gates)}`);
  assert.ok(ovc.gates.includes("overcast"), `overcastFogMul gates=${JSON.stringify(ovc.gates)}`);
  assert.ok(fog.gates.includes("fog"), `fogWxMul gates=${JSON.stringify(fog.gates)}`);
});

test("--gate night returns a non-empty subset smaller than all knobs", () => {
  const all = json(["--json"]);
  const night = json(["--gate", "night", "--json"]);
  assert.ok(night.knobs.length > 0, "night gate matched nothing");
  assert.ok(night.knobs.length < all.knobs.length,
    `night ${night.knobs.length} should be < all ${all.knobs.length}`);
  assert.ok(night.knobs.every((k) => k.gates.includes("night")));
});

test("--risk reapply flags apply-only knobs missing from APPLY_RACE_IDS (non-empty: floodEmitMul is one today)", () => {
  const { knobs } = json(["--risk", "reapply", "--json"]);
  // Not "empty ok": an empty list makes the loop below pass for any classifier.
  // floodEmitMul is consumed outside applyRaceSettings, so it must classify as
  // apply-only+reapply; if the registry ever fixes it the lane must name a new one.
  assert.ok(knobs.length > 0, "--risk reapply matched nothing, so the classification is unguarded");
  assert.ok(knobs.some((k) => k.id === "floodEmitMul"), "floodEmitMul is the known apply-only/reapply knob");
  for (const k of knobs) {
    assert.ok(k.risks.includes("reapply"), k.id);
    assert.equal(k.applyRace, false, `${k.id} is in APPLY_RACE_IDS but flagged reapply`);
    assert.equal(k.class, "apply-only");
  }
});

test("--live without an id/--all/--group exits 2 and does not mention a browser launch", () => {
  const r = run(["--live"]);
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}\n${r.stderr}`, /--live <id>|--all|lampLevel/);
  assert.doesNotMatch(`${r.stdout}\n${r.stderr}`, /launchChromium|playwright/i);
});

test("--live lampLevel --dry-run prints a night chase recipe and launches nothing", () => {
  const r = run(["--live", "lampLevel", "--dry-run", "--from", "0", "--to", "0.55"]);
  assert.equal(r.status, 0, r.stderr);
  const plan = JSON.parse(r.stdout);
  assert.equal(plan.id, "lampLevel");
  assert.equal(plan.tod, "night");
  assert.equal(plan.from, 0);
  assert.equal(plan.to, 0.55);
  assert.ok(plan.track);
  assert.doesNotMatch(r.stderr, /PAGEERR|playwright/i);
});

function hasViewDeps() {
  const r = spawnSync("python3", ["-c", "from PIL import Image; import numpy"], {
    encoding: "utf8",
  });
  return r.status === 0;
}
// Absent: skip loudly and count it (`# skipped N: Pillow/numpy missing` at exit); a FAILURE when the
// job opted in with APEX_REQUIRE_TOOLS=1 or a list naming pillow / numpy.
const VIEW_DEPS = requireTool("Pillow/numpy", hasViewDeps(), { ids: ["pillow", "numpy"], hint: "pip install pillow numpy" });

test("slider-effect-view.py isolates changed pixels on a synthetic pair", {
  skip: VIEW_DEPS.skip(),
}, () => {
  const dir = mkTmpDir("slider-effect-");
  try {
    const mk = spawnSync("python3", ["-c", `
from pathlib import Path
from PIL import Image
d = Path(${JSON.stringify(dir)})
a = Image.new("RGB", (32, 16), (10, 10, 10))
b = Image.new("RGB", (32, 16), (10, 10, 10))
for x in range(8, 16):
    for y in range(6, 12):
        b.putpixel((x, y), (220, 40, 20))
a.save(d / "a.png"); b.save(d / "b.png")
`], { encoding: "utf8" });
    assert.equal(mk.status, 0, mk.stderr);
    const view = path.join(ROOT, "tools/lighting/slider-effect-view.py");
    const r = spawnSync("python3", [view, path.join(dir, "a.png"), path.join(dir, "b.png"),
      "--out", dir, "--hud-crop", "0"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(path.join(dir, "filter.png")));
    assert.ok(existsSync(path.join(dir, "sheet.png")));
    const stats = JSON.parse(r.stdout.trim().split("\n")[0]);
    assert.ok(stats.changedPct > 1, `changedPct=${stats.changedPct}`);
    assert.ok(stats.changedPct < 50, `changedPct=${stats.changedPct} too high`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every TUNE_DEFS knob has a valid live recipe (no browser)", async () => {
  const { classifyKnobs, loadTuneDefs } = await import("../../tools/lighting/slider-effect.mjs");
  const { livePlan, RECIPE_BY_ID } = await import("../../tools/lighting/slider-effect-live.mjs");
  const knobs = classifyKnobs(ROOT);
  const defs = loadTuneDefs(ROOT);
  const byDef = new Map(defs.map((d) => [d.id, d]));
  assert.equal(knobs.length, defs.length, "catalog and TUNE_DEFS length drifted");
  const TODS = new Set(["dawn", "day", "dusk", "night"]);
  const WXS = new Set(["dry", "wet", "rain", "fog", "overcast"]);
  for (const knob of knobs) {
    const def = byDef.get(knob.id);
    assert.ok(def, `missing TUNE_DEFS for ${knob.id}`);
    const plan = livePlan({ id: knob.id }, knob, def, ROOT);
    assert.ok(TODS.has(plan.tod), `${knob.id} tod=${plan.tod}`);
    assert.ok(WXS.has(plan.weather), `${knob.id} weather=${plan.weather}`);
    assert.ok(Number.isFinite(plan.frac) && plan.frac >= 0 && plan.frac < 1, `${knob.id} frac`);
    assert.ok(Number.isFinite(plan.from), `${knob.id} from`);
    assert.ok(Number.isFinite(plan.to) && plan.to !== plan.from, `${knob.id} to==from`);
    assert.equal(plan.shots, 2, `${knob.id} default shots`);
    assert.deepEqual(plan.levels, [plan.from, plan.to], `${knob.id} default levels`);
    assert.match(plan.camera, /^(chase|sky|horizon)$/, `${knob.id} camera`);
    assert.ok(plan.bucket.includes(plan.track), `${knob.id} bucket`);
  }
  for (const id of Object.keys(RECIPE_BY_ID)) {
    assert.ok(byDef.has(id), `RECIPE_BY_ID stale id ${id}`);
  }
});

test("documented live recipes: weather / far-clip / traffic / stars", async () => {
  const { classifyKnobs, loadTuneDefs } = await import("../../tools/lighting/slider-effect.mjs");
  const { livePlan } = await import("../../tools/lighting/slider-effect-live.mjs");
  const knobs = Object.fromEntries(classifyKnobs(ROOT).map((k) => [k.id, k]));
  const defs = Object.fromEntries(loadTuneDefs(ROOT).map((d) => [d.id, d]));
  const plan = (id) => livePlan({ id }, knobs[id], defs[id], ROOT);

  assert.equal(plan("fogWxMul").weather, "fog");
  assert.equal(plan("overcastFogMul").weather, "overcast");
  assert.equal(plan("moonShadow").tod, "night");
  assert.equal(plan("moonShadow").weather, "wet");
  assert.equal(plan("renderDistMul").track, "spa");
  assert.equal(plan("renderDistMul").tod, "day");
  assert.equal(plan("renderDistMul").frac, 0.50);
  assert.equal(plan("starBright").track, "bahrain");
  assert.equal(plan("starBright").tod, "night");
  assert.equal(plan("starBright").camera, "sky");
  assert.equal(plan("lampReach").track, "singapore");
  assert.ok(Math.abs(plan("lampReach").frac - 0.55) < 1e-9);
  assert.equal(plan("floodDay").tod, "day");
  assert.equal(plan("sunElev").tod, "dawn");
  assert.equal(plan("lampCull").traffic, true);
  assert.equal(plan("tailLightMul").traffic, true);
  assert.equal(plan("drizzleCount").weather, "wet");
  assert.notEqual(plan("drizzleCount").weather, "rain");
  assert.equal(plan("rainCount").weather, "rain");
  assert.equal(plan("cloudDef").camera, "horizon");
});

test("--live --all --dry-run prints a plan for every knob, batched by condition", async () => {
  const r = run(["--live", "--all", "--dry-run"]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /PAGEERR|playwright|launchChromium/i);
  const data = JSON.parse(r.stdout);
  const { loadTuneDefs } = await import("../../tools/lighting/slider-effect.mjs");
  assert.equal(data.count, loadTuneDefs(ROOT).length, "a plan per TUNE_DEFS knob");
  assert.equal(data.plans.length, data.count);
  assert.ok(data.bucketCount >= 4, `bucketCount=${data.bucketCount} (one recipe is not enough)`);
  assert.ok(data.bucketCount < data.count, "should park once per condition, not per knob");
  const byId = Object.fromEntries(data.plans.map((p) => [p.id, p]));
  assert.equal(byId.fogWxMul.weather, "fog");
  assert.equal(byId.renderDistMul.track, "spa");
  assert.equal(byId.starBright.camera, "sky");
  assert.ok(data.buckets.every((b) => b.ids.length >= 1));
});

test("--live --ids dry-run is an explicit subset and launches nothing", () => {
  const r = run(["--live", "--ids", "fogWxMul,renderDistMul,starBright", "--dry-run"]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /PAGEERR|playwright|launchChromium/i);
  const data = JSON.parse(r.stdout);
  assert.equal(data.count, 3);
  assert.deepEqual(data.plans.map((p) => p.id).sort(), ["fogWxMul", "renderDistMul", "starBright"]);
  assert.equal(data.plans.find((p) => p.id === "fogWxMul").weather, "fog");
});

test("--live --group LAMPS --dry-run is a subset, still night-heavy", () => {
  const r = run(["--live", "--group", "LAMPS", "--dry-run"]);
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.ok(data.count >= 15 && data.count < 80, `LAMPS count=${data.count}`);
  assert.ok(data.plans.every((p) => p.id));
  const flood = data.plans.find((p) => p.id === "floodDay");
  assert.ok(flood, "floodDay is in LAMPS");
  assert.equal(flood.tod, "day");
});

test("inventory tags: chunk-lamps / saturate / sparse-pixels / wet-drizzle", () => {
  const { knobs } = json(["--json"]);
  const byId = Object.fromEntries(knobs.map((k) => [k.id, k]));
  assert.ok(byId.perChunkLights.tags.includes("chunk-lamps"), byId.perChunkLights.tags);
  assert.ok(byId.roadChunkLamps.tags.includes("chunk-lamps"));
  assert.ok(byId.lampFogBase.tags.includes("saturate"));
  assert.ok(byId.starBright.tags.includes("sparse-pixels"));
  const drizzle = knobs.find((k) => k.id.startsWith("drizzle"));
  assert.ok(drizzle, "expected a drizzle* knob");
  assert.ok(drizzle.tags.includes("wet-drizzle"), drizzle.id);
  const glx = json(["--tag", "chunk-lamps", "--json"]);
  assert.deepEqual(glx.knobs.map((k) => k.id).sort(), ["perChunkLights", "roadChunkLamps"]);
});

test("--shots 5 --dry-run linspaces TUNE_DEFS min→max", async () => {
  const r = run(["--live", "lampLevel", "--shots", "5", "--dry-run"]);
  assert.equal(r.status, 0, r.stderr);
  const plan = JSON.parse(r.stdout);
  assert.equal(plan.id, "lampLevel");
  assert.equal(plan.shots, 5);
  assert.equal(plan.levels.length, 5);
  assert.equal(plan.levels[0], 0);
  const { loadTuneDefs } = await import("../../tools/lighting/slider-effect.mjs");
  const def = loadTuneDefs(ROOT).find((d) => d.id === "lampLevel");
  assert.equal(plan.levels[0], def.min);
  assert.equal(plan.levels[4], def.max, "the last of five shots is the knob's own max");
  assert.equal(plan.from, plan.levels[0]);
  assert.equal(plan.to, plan.levels[4]);
  assert.ok(plan.levels[2] > plan.levels[1]);
});

test("--levels sets explicit values and wins over --shots", () => {
  const r = run(["--live", "lampLevel", "--shots", "5", "--levels", "0,0.26,0.55", "--dry-run"]);
  assert.equal(r.status, 0, r.stderr);
  const plan = JSON.parse(r.stdout);
  assert.deepEqual(plan.levels, [0, 0.26, 0.55]);
  assert.equal(plan.shots, 3);
  assert.equal(plan.from, 0);
  assert.equal(plan.to, 0.55);
});

test("--from/--to without --shots stays a 2-shot A/B", () => {
  const r = run(["--live", "lampLevel", "--from", "0", "--to", "0.55", "--dry-run"]);
  assert.equal(r.status, 0, r.stderr);
  const plan = JSON.parse(r.stdout);
  assert.deepEqual(plan.levels, [0, 0.55]);
  assert.equal(plan.shots, 2);
});

test("sampleLevels rejects shots < 2 and a single --levels value", async () => {
  const { loadTuneDefs } = await import("../../tools/lighting/slider-effect.mjs");
  const { sampleLevels } = await import("../../tools/lighting/slider-effect-live.mjs");
  const def = loadTuneDefs(ROOT).find((d) => d.id === "lampLevel");
  assert.throws(() => sampleLevels(def, { shots: 1 }), /shots/);
  assert.throws(() => sampleLevels(def, { levels: "0.26" }), /levels/);
});

test("glareStr recipe uses night + full 0→max range", async () => {
  const { classifyKnobs, loadTuneDefs } = await import("../../tools/lighting/slider-effect.mjs");
  const { livePlan } = await import("../../tools/lighting/slider-effect-live.mjs");
  const knobs = Object.fromEntries(classifyKnobs(ROOT).map((k) => [k.id, k]));
  const defs = Object.fromEntries(loadTuneDefs(ROOT).map((d) => [d.id, d]));
  const plan = livePlan({ id: "glareStr" }, knobs.glareStr, defs.glareStr, ROOT);
  console.log("[slider-effect] glareStr plan:", JSON.stringify({ tod: plan.tod, from: plan.from, to: plan.to }));
  console.log("[slider-effect] glareStr def max:", defs.glareStr?.max);
  assert.equal(plan.tod, "night", "glareStr must use night (lamp halos only fire at night)");
  assert.equal(plan.from, 0, "glareStr from should be 0 (min)");
  const glareMax = defs.glareStr.max;
  assert.equal(plan.to, glareMax, `glareStr to should be max (${glareMax})`);
});

/* The view pipeline tests build their OWN image pair, so they depend on neither the
   gitignored artifacts/ tree nor a prior live batch run. Pillow/numpy are the only
   requirement (absent on GitHub-hosted CI runners, where these skip loudly unless APEX_REQUIRE_TOOLS opts in). */
const VIEW = path.join(ROOT, "tools/lighting/slider-effect-view.py");
function synthPair(dir, name = "") {
  const mk = spawnSync("python3", ["-c", `
from pathlib import Path
from PIL import Image
d = Path(${JSON.stringify(dir)}); n = ${JSON.stringify(name)}
a = Image.new("RGB", (64, 32), (10, 10, 10)); b = Image.new("RGB", (64, 32), (10, 10, 10))
for x in range(16, 32):
    for y in range(12, 24):
        b.putpixel((x, y), (230, 200, 120))      # B brighter here, nowhere else
a.save(d / (n + "a.png")); b.save(d / (n + "b.png"))
`], { encoding: "utf8" });
  assert.equal(mk.status, 0, mk.stderr);
}

test("slider-effect-view.py --batch-summary produces summary.png from a synthetic batch", { skip: VIEW_DEPS.skip() }, () => {
  const dir = mkTmpDir("se-batch-");
  try {
    synthPair(dir);
    const files = { a: path.join(dir, "a.png"), b: path.join(dir, "b.png") };
    const batchJson = path.join(dir, "batch.json");
    writeFileSync(batchJson, JSON.stringify({ results: [
      { id: "lampLevel", tod: "night", weather: "dry", from: 0, to: 0.5, files, pixels: { mad: 4.2 } },
      { id: "glareStr", tod: "night", weather: "dry", from: 0, to: 1, files, pixels: { mad: 1.1 } },
    ] }));
    const r = spawnSync("python3", [VIEW, "--batch-summary", batchJson], { encoding: "utf8", cwd: ROOT, timeout: 30000 });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.match(r.stdout, /summary\.png/);
    const summary = path.join(dir, "summary.png");
    assert.ok(existsSync(summary), "summary.png not written beside batch.json");
    const dims = spawnSync("python3", ["-c", `from PIL import Image; im = Image.open(${JSON.stringify(summary)}); print(im.width, im.height)`], { encoding: "utf8" });
    const [w, h] = dims.stdout.trim().split(" ").map(Number);
    assert.ok(h >= 2 * 180 && h < 2 * 180 + 40, `two 180 px rows plus a thin header, got ${h}`);
    assert.ok(w > 3 * 100, `summary width ${w}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("slider-effect-view.py writes filter/heat/diff/sheet/view.json and signs the diff", { skip: VIEW_DEPS.skip() }, () => {
  const tmp = mkTmpDir("se-view-");
  try {
    synthPair(tmp);
    const out = path.join(tmp, "out");
    const r = spawnSync("python3", [VIEW, path.join(tmp, "a.png"), path.join(tmp, "b.png"), "--out", out, "--hud-crop", "0"],
      { encoding: "utf8", cwd: ROOT, timeout: 20000 });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    for (const f of ["filter.png", "heat.png", "diff.png", "sheet.png", "view.json"]) {
      assert.ok(existsSync(path.join(out, f)), `${f} not written`);
    }
    const view = JSON.parse(readFileSync(path.join(out, "view.json"), "utf8"));
    // 16 x 12 of 64 x 32 pixels changed = 9.375 %.
    assert.ok(Math.abs(view.changedPct - 9.375) < 0.5, `changedPct=${view.changedPct}`);
    // diff.png: red = B brighter. The changed block must read red, the rest must not.
    const px = spawnSync("python3", ["-c", `
from PIL import Image
im = Image.open(${JSON.stringify(path.join(out, "diff.png"))}).convert("RGB")
print(*im.getpixel((24, 18)), *im.getpixel((2, 2)))`], { encoding: "utf8" });
    const [r1, , b1, r2, , b2] = px.stdout.trim().split(" ").map(Number);
    assert.ok(r1 > b1, `brighter-in-B region should be red-leaning (r=${r1} b=${b1})`);
    assert.ok(Math.abs(r2 - b2) < 30, `an unchanged pixel should be neutral (r=${r2} b=${b2})`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("negative flag values parse as values, not flags (#11539 m1b)", async () => {
  const { parseArgs } = await import("../../tools/lighting/slider-effect.mjs");
  assert.equal(parseArgs(["--live", "sunTemp", "--levels", "-3,0,8"]).levels, "-3,0,8");
  const o = parseArgs(["--live", "sunElev", "--from", "-1", "--to", "-.5"]);
  assert.equal(o.from, -1);
  assert.equal(o.to, -0.5);
  assert.throws(() => parseArgs(["--live", "x", "--from", "--bogus"]), /unknown flag/);
});

test("--filter with python3 off PATH prints an error and exits 2 (#11539 m1c)", () => {
  const empty = mkTmpDir("se-nopy-");
  const r = run(["--filter", "--a", "a.png", "--b", "b.png", "--out", empty], { PATH: empty });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(r.stderr.split(" (")[0], "--filter: cannot run python3", r.stderr);
});

test("packResult: camera drift makes cam.stable false (#11539 m2a)", async () => {
  const { packResult } = await import("../../tools/lighting/slider-effect-live.mjs");
  const plan = { knob: { id: "lampLevel", class: "uniform" }, track: "monaco", tod: "night", weather: "dry", camera: "chase" };
  const shot = (x) => ({ stored: x, state: {}, eye: [x === 0 ? 0 : 5, 0, 0], tgt: [0, 0, 0] });
  const drift = packResult(plan, shot(0), shot(1), {}, null, {}, []);
  assert.equal(drift.cam.delta, 5);
  assert.equal(drift.cam.stable, false);
  const still = packResult(plan, { ...shot(0), eye: [1, 2, 3] }, { ...shot(1), eye: [1, 2, 3] }, {}, null, {}, []);
  assert.equal(still.cam.stable, true);
});

test("captureBatch: a failure on knob 2 of 3 still writes 3 rows to batch.json (#11539 m2b)", async () => {
  const { captureBatch } = await import("../../tools/lighting/slider-effect-live.mjs");
  const dir = mkTmpDir("se-batch-");
  const index = path.join(dir, "batch.json");
  const plans = ["k1", "k2", "k3"].map((id) => ({ knob: { id }, bucket: "monaco|night|dry" }));
  const buckets = [{ key: "monaco|night|dry", ids: ["k1", "k2", "k3"] }];
  const { results, failed } = await captureBatch({
    buckets, plans, index,
    setup: async () => {},
    capture: async (p) => { if (p.knob.id === "k2") throw new Error("boom"); return { id: p.knob.id }; },
  });
  assert.equal(failed, 1);
  assert.equal(results.length, 3);
  const disk = JSON.parse(readFileSync(index, "utf8"));
  assert.deepEqual(disk.results.map((r) => r.id), ["k1", "k2", "k3"]);
  assert.equal(disk.results[1].error, "boom");
});

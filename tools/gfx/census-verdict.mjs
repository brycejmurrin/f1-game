#!/usr/bin/env node
// census-verdict.mjs — the real-GPU gate of .github/workflows/gpu-census.yml.
// @doc Reads one image's census + four game-check JSONs, prints the Verdict rows and fails on what the game reported.
// @skill renderer-debug
//
// This was a ~570-line single-quoted `node -e` script inside the workflow's
// Verdict step: testable only by regex over its source, and an apostrophe in
// a comment ended it once (run 33757119814). It is a module now, so the rows
// and the gate are plain functions with fixture tests
// (tests/unit/census-verdict.test.mjs, and the behaviour cases in
// tests/unit/gfx-backend-canary.test.mjs).
//
//   node tools/gfx/census-verdict.mjs [--image ID] [--dir DIR] [--ls "k=v ..."] [--summary FILE]
//
// Defaults come from the step env: IMAGE, CENSUS_LS, GITHUB_STEP_SUMMARY; DIR
// is the cwd. Exit 1 when any gate fails, 0 otherwise.
//
// Errors gate; APPEARANCE is only reported. A brightness floor is the kind of
// threshold that goes flaky and then gets widened to pass, which AGENTS.md
// forbids outright — meanLuma goes in the summary for a human.
import fs from "node:fs";
import path from "node:path";
import { isMain } from "../lib/is-main.mjs";

export const LEGS = ["webgpu", "webgl2", "glx", "wgx"];
const IND = " ".repeat(8);

/** The value CENSUS_LS gives apex26.wgxCapture when it OVERRIDES the "0" pin
 *  every leg carries (the dispatcher's --ls comes after the pin on the command
 *  line, so the last one wins), else null. "0" restated is not an override. */
export function capOverride(ls) {
  let v = null;
  for (const kv of String(ls || "").split(/\s+/)) {
    const m = kv.match(/^apex26\.wgxCapture=(.*)$/);
    if (m) v = m[1];
  }
  return v != null && v !== "0" ? v : null;
}

/** The desktop detail level CENSUS_LS forces (apex26.gfxDetail=1|2, the last one wins), else 0. */
export function lsDetail(ls) {
  let d = 0;
  for (const kv of String(ls || "").split(/\s+/)) {
    const m = kv.match(/^apex26\.gfxDetail=(.*)$/);
    if (m) d = m[1] === "1" || m[1] === "2" ? +m[1] : 0;
  }
  return d;
}

// Features a census scene cannot run whatever the build: declared, each with its reason and the condition that
// lifts it. Everything else that the level turns on must report ran=true, or name why it has no signal.
export const TIER_SKIPS = Object.freeze({
  lampShadows: { why: "needs a night build (the floodlight maps only exist with baked lamps)", unless: (o) => o.night },
});

/** The real test of the desktop tiers (docs/notes/TIER-CENSUS-TEST-2026-11-20.md), TLX WebGPU leg only: when the
 *  dispatch forced a detail level, every feature that level turns on must have RUN. A feature whose build threw
 *  falls back to today's path and still reads gpuErrors=0, so on=true + ran=false is a FAIL naming it. Gated only on
 *  a hardware, non-software, non-lite adapter on three's WebGPU backend; elsewhere the rows are information. */
export function tierGate(g, { hardware = false, level = 0 } = {}) {
  const rows = [], bad = [];
  if (!(level > 0)) return { rows, bad };
  const gfx = g.gfx || {}, be = gfx.backendState || {}, rec = gfx.tiers;
  const night = /night/i.test(String(g.timeOfDay || ""));
  const why = !hardware ? "census found no hardware adapter" : be.softAdapter !== false ? `softAdapter=${be.softAdapter}`
    : be.liteGpu ? "liteGpu (the lite lab builds no extras)" : be.api !== "webgpu" ? `api=${be.api} (the extras are built for WebGPU)` : "";
  const gate = !why;
  if (!rec || !rec.features) {
    rows.push(`${IND}tiers: NO RECORD — ${gfx.tiersError || "the leg wrote no gfx.tiers"}`);
    if (gate) bad.push(`detail ${level} was asked but NO tiers record came back — the silent-fallback check would pass vacuously${gfx.tiersError ? " — " + gfx.tiersError : ""}`);
    return { rows, bad };
  }
  const have = rec.detail + (rec.cinema && rec.detail >= 2 ? 1 : 0), order = rec.shedOrder || [];
  rows.push(`${IND}tiers: detail=${rec.detail} (asked ${level}) shed=${rec.shed}/${order.length} cinema=${rec.cinema ? 1 : 0} tod=${g.timeOfDay || "?"}` +
    (gate ? "  GATED" : `  informational: ${why}`));
  if (rec.detail !== level) (gate ? bad : []).push(`detail ${level} was asked (ls apex26.gfxDetail) but GfxQuality.detail() reports ${rec.detail} — the level never applied`);
  const offLevel = [], shed = [];
  for (const [name, f] of Object.entries(rec.features)) {
    const i = order.indexOf(name);
    if (f.need > have) { offLevel.push(name); continue; }
    // Shed by the governor, unless the run holds the extras (apex26.gfxHoldExtras=1): then feature() still
    // answers on and the feature is judged like any other.
    if (i >= 0 && i >= order.length - rec.shed && !f.on) { shed.push(name); continue; }
    const skip = TIER_SKIPS[name];
    let state;
    if (!f.on) { state = "GATE OFF — feature() answers false at this level"; if (gate) bad.push(`tiers: ${name} is off at detail ${rec.detail} although the level turns it on (feature() answered false)`); }
    else if (f.ran === true) state = "ran";
    else if (skip && !skip.unless({ night })) state = `skipped — ${skip.why}`;
    else if (f.ran === false) { state = "DID NOT RUN — silent fallback to today's path"; if (gate) bad.push(`tiers: ${name} is on at detail ${rec.detail} but did NOT run — its build fell back silently`); }
    else state = `no signal — ${f.why || "?"}`;
    rows.push(`${IND}  ${name.padEnd(12)} need=${f.need} on=${f.on ? 1 : 0} ran=${f.ran == null ? "-" : f.ran ? 1 : 0}  ${state}`);
  }
  if (shed.length) rows.push(`${IND}  shed by the governor: ${shed.join(" ")}`);
  if (offLevel.length) rows.push(`${IND}  above this level: ${offLevel.join(" ")}`);
  return { rows, bad };
}

/** Read census-<image>.json and game-<leg>-<image>.json from dir; an absent or
 *  unparseable file is null (the gate then names it). */
export function readArtifacts(dir, image) {
  const read = (p) => { try { return JSON.parse(fs.readFileSync(path.join(dir, p), "utf8")); } catch (_) { return null; } };
  const legs = {};
  for (const leg of LEGS) legs[leg] = read(`game-${leg}-${image}.json`);
  return { census: read(`census-${image}.json`), legs };
}

/** The whole verdict: { rows, bad }. `cap` is capOverride(CENSUS_LS). */
export function verdict({ image, census, legs, cap = null, level = 0 }) {
  // Only a machine the census called hardware can be held to the hardware
  // expectations; a software image legitimately reports softAdapter true and
  // a skipped (blank) env probe.
  // TRI-STATE, deliberately not coerced: `!!` mapped BOTH "measured, no
  // hardware" and "measured nothing" to false, which switches off the
  // hardware-only clauses, so a census that failed to launch downgraded this
  // gate to a software gate (docs/PERF-FINDINGS.md 2j).
  const hardware = !!(census && census.anyHardware === true);
  const censusUnknown = !census || census.anyHardware == null;
  const bad = [];
  if (censusUnknown) bad.push(
    `census-${image}.json: the census measured NOTHING (anyHardware ` +
    `null or file unreadable) — this run cannot tell hardware from ` +
    `software, so the hardware-only checks below would pass vacuously`);
  const rows = [`## ${image} — real-GPU verdict`, "", "```",
    `census anyHardware: ${hardware}`];
  // GLX rows carry no backendState / envState (gpu-game-check reads those only
  // when g.__tlx exists), so every env/backend check below is absent-safe or
  // scoped to tlxLeg.
  for (const path3 of LEGS) {
    const file = `game-${path3}-${image}.json`;
    const g = legs[path3];
    if (!g) { bad.push(`${path3}: ${file} missing — the check produced nothing`); continue; }
    const r = legReport(path3, g, { hardware, cap, level });
    rows.push(...r.rows);
    bad.push(...r.bad);
  }
  rows.push("```", "");
  if (bad.length) rows.push("**FAILED**", "", ...bad.map((b) => `- ${b}`));
  return { rows, bad };
}

/** One leg: its report rows and its gate failures. */
export function legReport(path3, g, { hardware, cap = null, level = 0 }) {
  const rows = [], bad = [];
  const gfx = g.gfx || {}, env = gfx.envState || {}, be = gfx.backendState || {};
  // The two TLX legs are three.js BY CONSTRUCTION (--backend three), so they
  // MUST bring an env probe. Scoped on the leg name, not on "has a __tlx": a
  // TLX leg that fell back to GLX loses envState too, and that is a regression.
  const tlxLeg = path3 === "webgpu" || path3 === "webgl2";
  const frame = g.frame || {};
  rows.push(`${path3.padEnd(7)} phase=${g.phase} ok=${g.ok} ` +
    `gpuErrors=${gfx.gpuErrors} envFail=${env.fail} envReady=${env.ready} ` +
    `envBlank=${env.blank} gaveUp=${env.gaveUp} softAdapter=${be.softAdapter} ` +
    `headless=${be.headless} meanLuma=${frame.meanLuma != null ? frame.meanLuma : "n/a"}` +
    (g.softBlitAtShot ? ` blit=${g.softBlitAtShot}/${g.softBlitWaitMs}ms` : "") +
    // HOW gpuErrors was drained on GLX: "beat" = ~1 Hz explicit drain (hunt 4 I2), "present" = --gl-err-drain.
    (path3 === "glx" && g.glErrDrain ? ` glErrDrain=${g.glErrDrain}` : "") +
    (g.present ? ` shot=${g.present.mode}${g.present.gen != null ? "@" + g.present.gen : ""}` : ""));
  rows.push(...detailRows(path3, g, { tlxLeg }));
  if (tlxLeg) rows.push(`${IND}path:  api=${be.api} forceWebGL=${be.forceWebGL} softBlit=${be.softBlit === true ? "YES (headless readback — NOT the path a player takes)" : be.softBlit === false ? "no (direct present)" : "?"} skipBatches=${be.skipBatches} gpuErrFrames=${be.gpuErrFrames}`);
  rows.push(...envRows(env, gfx));
  // Print the REASON: a Windows outage once read as contentless and got
  // misfiled as "WARP is slow" for two sessions (docs/PERF-FINDINGS.md 2f).
  if (g.error) rows.push(`${IND}error: ${String(g.error).slice(0, 200)}`);
  if (g.root) rows.push(`${IND}root:  ${g.root}`);
  // bounded() turns a failed read into a VALUE, so the run still says done/ok
  // and every gfx field reads undefined — name why.
  if (g.gfxReadFailed) rows.push(`${IND}gfx:   ${g.gfxReadFailed}`);
  if (g.overlayReadFailed) rows.push(`${IND}ovl:   ${g.overlayReadFailed}`);
  // Why meanLuma is empty — an empty column is not a dark frame (PERF-FINDINGS 2l).
  if (g.frameReadFailed) rows.push(`${IND}luma:  ${g.frameReadFailed}`);

  // ---- THE GATES ----
  const compileErrors = (g.console || []).filter((line) => /(?:Async render pipeline creation failed|Render pipeline creation failed|ShaderModule|fragment error|vertex error)/i.test(String(line)));
  if (compileErrors.length) bad.push(`${path3}: ${compileErrors.length} shader/pipeline console errors — ${String(compileErrors[0]).slice(0, 200)}`);
  if (g.ok !== true || g.phase !== "done") bad.push(`${path3}: did not finish (phase=${g.phase}, ok=${g.ok})${g.error ? " — " + String(g.error).slice(0, 200) : ""}`);
  // A missed race gate times the start lights and still finishes done/ok (#15397). On every image: the frame times are
  // not a race's whichever adapter drew them. A leg that never asked for a race writes no `race`.
  if (g.race && g.race.reached === false) bad.push(`${path3}: RACE NOT REACHED in ${g.race.gateMs} ms — this leg timed the start lights, not the race`);
  // An ABSENT count must not read as clean (PERF-FINDINGS 2e). Hardware-only:
  // on a software image a leg that cannot bring its backend up is information,
  // not a regression signal.
  if (hardware && g.gfxReadFailed) bad.push(`${path3}: the gfx read failed, so this leg proved NOTHING — ${g.gfxReadFailed}`);
  else if (hardware && gfx.gpuErrors == null) bad.push(`${path3}: NO gpuErrors count reported — the error check would pass vacuously (see docs/PERF-FINDINGS.md 2e)`);
  else if (gfx.gpuErrors > 0) bad.push(`${path3}: ${gfx.gpuErrors} uncaptured GPU errors — ${String(gfx.gpuFirstError || "").slice(0, 160)}`);
  // envState().fail is `_envFailN`, initialised 0 and always a number once the
  // surface exists — so on a hardware TLX leg an ABSENT count means the surface
  // is gone or envState() threw, never "no failures" (PERF-FINDINGS 2j).
  if (hardware && tlxLeg && env.fail == null) bad.push(`${path3}: NO env-probe fail count reported — the env check would pass vacuously`);
  else if (env.fail > 0) bad.push(`${path3}: ${env.fail} env-probe faces FAILED — ${String(env.failMsg || "").slice(0, 160)}`);
  // gaveUp lives on the same envState object, so its absence is already failed above.
  if (env.gaveUp) bad.push(`${path3}: the env probe stood down — it could not succeed`);
  if (hardware && be.softAdapter === true) bad.push(`${path3}: softAdapter TRUE on an adapter the census called hardware — the classification regressed and the game is running the degraded content path`);
  // THE PLAYER'S PRESENT PATH ON TLX (promoted from report to gate
  // 2026-10-14; softBlit=no on every hardware TLX leg, 66 of 66). Every leg
  // pins apex26.wgxCapture=0 and tlx.js arms its soft blit only when
  // `_capPref !== "0"`, so a readback here means the pin stopped being
  // honoured. A dispatcher who overrides the pin through `ls` asked for the
  // blit, and the row above reports it.
  if (hardware && tlxLeg && cap == null && be.softBlit !== false) {
    bad.push(be.softBlit === true
      ? `${path3}: TLX is soft-blitting (GPU readback + putImageData every frame) on a hardware adapter with apex26.wgxCapture=0 pinned — the pin is no longer honoured, and every number on this leg timed the readback`
      : `${path3}: NO softBlit reported on a hardware TLX leg — the present-path check would pass vacuously`);
  }
  // #4783 rows 4 and 6: TLX on WebGPU (Bryce's path). The WGX leg is its own renderer and labels nothing this way.
  if (path3 === "webgpu") {
    for (const r of [uploadGate(g, { hardware }), shadowGate(g, { hardware }), tierGate(g, { hardware, level }), drawPassGate(g, { hardware })]) {
      rows.push(...r.rows);
      bad.push(...r.bad.map((b) => `${path3}: ${b}`));
    }
  }
  if (path3 === "wgx") {
    rows.push(`${IND}wgx:   bound=${gfx.wgx} softPresent=${gfx.wgxSoftPresent} headlessUa=${gfx.headlessUa}` +
      (cap != null ? ` (apex26.wgxCapture=${cap} from the dispatch ls overrides the native pin — soft-present is not gated)` : ""));
    if (hardware && gfx.wgx !== true) bad.push(`wgx: WGX did not bind on a hardware adapter (fell back to GLX, or the surface stopped reporting) — this leg proved nothing about js/render/webgpu/`);
    // THE SWAPCHAIN (promoted 2026-10-14; softPresent=false on every hardware
    // run since the hunt 4 I3 pin, 15 of 15). The old clause exempted a
    // headless UA, and gpu-game-check always launches headless, so it could
    // never fire (headlessUa=true in 65 of 65 runs). The pin is what makes
    // the headless run take the player's path, so the pin is the condition.
    else if (hardware && cap == null && gfx.wgxSoftPresent !== false) {
      bad.push(gfx.wgxSoftPresent === true
        ? `wgx: WGX is soft-presenting (CPU blit) on a hardware adapter with apex26.wgxCapture=0 pinned — the swapchain path is off, every frame pays a readback + putImageData`
        : `wgx: NO softPresent state reported for a bound WGX — the swapchain check would pass vacuously${gfx.wgxSoftPresentError ? " — " + String(gfx.wgxSoftPresentError).slice(0, 160) : ""}`);
    }
  }
  return { rows, bad };
}

/** #16441: draws and passes per frame on the real-Mac TLX WebGPU leg, held to ceilings recorded from CI.
 *  draws.perFrame ceiling 87.84 is the highest of macos-latest gpu-census runs 52689715988, 52857623641,
 *  52911273378, 53030184042 and 53049356169 (83.65–87.84). maxPasses ceiling 25 is every one of those runs.
 *  Hardware only, like the other macos gates. A missing count is left to uploadGate, which already fails a
 *  vacuous object/render bound; the hand-built healthy fixtures carry no draws block. */
export const DRAWS_PER_FRAME_CEILING = 87.84;
export const MAX_PASSES_CEILING = 25;

export function drawPassGate(g, { hardware = false } = {}) {
  const rows = [], bad = [];
  const draws = g.draws && typeof g.draws.perFrame === "number" ? g.draws.perFrame : null;
  const passes = g.passes && typeof g.passes.maxPasses === "number" ? g.passes.maxPasses : null;
  if (draws == null && passes == null) {
    rows.push(`${IND}draw:  NOT MEASURED — the leg wrote no draws.perFrame or passes.maxPasses`);
    return { rows, bad };
  }
  rows.push(`${IND}draw:  ${draws != null ? draws : "?"} /f (ceiling ${DRAWS_PER_FRAME_CEILING})  passes max ${passes != null ? passes : "?"} (ceiling ${MAX_PASSES_CEILING})`);
  if (hardware && draws != null && draws > DRAWS_PER_FRAME_CEILING) {
    bad.push(`draws ${draws}/f exceed ceiling ${DRAWS_PER_FRAME_CEILING} (macos-latest gpu-census CI)`);
  }
  if (hardware && passes != null && passes > MAX_PASSES_CEILING) {
    bad.push(`max passes ${passes} exceed ceiling ${MAX_PASSES_CEILING} (macos-latest gpu-census CI)`);
  }
  return { rows, bad };
}

/** #16441: pipelines built through the idle-churn warm-up. Ceiling 40 is the junit `windows` annotation
 *  of tests/specs/perf-idle-pipeline-churn.spec.js on Pages CI runs 52546871182 (2026-12-29T15:13:07Z)
 *  and 52577216984 (2026-12-29T18:06:25Z), both `40 pipelines through warm-up`. */
export const WARM_PIPELINE_CEILING = 40;

export function judgeWarmPipelines(warm, ceiling = WARM_PIPELINE_CEILING) {
  const bad = [];
  if (!(typeof warm === "number" && Number.isFinite(warm))) bad.push("NO warm pipeline count — the warm-up check would pass vacuously");
  else if (warm > ceiling) bad.push(`warm pipelines ${warm} exceed ceiling ${ceiling} (Pages CI junit)`);
  return { ok: bad.length === 0, bad, ceiling, warm };
}

/** #4783 row 4: writeBuffer per uniform group on the TLX WebGPU leg. Three invariants, each one something the
 *  renderer's design promises (tsl-lit.js SHARED_UNIFORMS, tlx.js backendState), checked against what the leg counted:
 *    object   three refreshes an object-group block at most once per draw, so object writes a frame <= draws a frame.
 *             (Not "== draws x stride": three skips an unchanged block, run 42943667972 wrote 33.66 a frame.)
 *    render   the shared frame block is one buffer per program, written at most once per pass, so render-group writes
 *             a frame <= programs x the most passes any frame encoded.
 *    rUbo     three's uniform-buffer bytes are flat over a PARKED window. A driven window brings meshes into view
 *             (81.3 -> 98.3 KB over 20 beats in that run), so there it is reported and pass-census --park gates it.
 *  Gated on hardware only, like every other row. An ABSENT count fails rather than passing vacuously when the leg
 *  itself proves the recorder ran (it counted gpu.writeBuffer calls); a leg with no WebGPU work at all says NOT MEASURED. */
export function uploadGate(g, { hardware = false } = {}) {
  const rows = [], bad = [];
  const groups = Array.isArray(g.uploadGroups) ? g.uploadGroups : null;
  const draws = g.draws && typeof g.draws.perFrame === "number" ? g.draws.perFrame : null;
  const of = (name) => (groups || []).find((r) => r.group === name) || null;
  const strides = (r) => (Array.isArray(r.sizes) && r.sizes.length ? " strides " + r.sizes.map(([b, n]) => `${b}Bx${n}`).join(",") : "");
  if (!groups) {
    rows.push(`${IND}ubo-w: NOT MEASURED — ${(g.uploadGroups && g.uploadGroups.note) || "the leg wrote no writeBuffer groups"}`);
    if (hardware && g.gpuWork && g.gpuWork["gpu.writeBuffer"] > 0) bad.push(`NO writeBuffer groups recorded beside ${g.gpuWork["gpu.writeBuffer"]} counted writeBuffer calls — the uniform-write gates would pass vacuously`);
    return { rows, bad };
  }
  const obj = of("object"), ren = of("render");
  if (obj) {
    rows.push(`${IND}ubo-w: object ${obj.nPerFrame}/f ${obj.kbPerFrame}KB vs draws ${draws != null ? draws + "/f (" + Math.round(100 * obj.nPerFrame / (draws || 1)) + "%)" : "?"}${strides(obj)}`);
    if (hardware && draws == null) bad.push("NO draw count recorded — the object-group write bound would pass vacuously");
    else if (hardware && obj.nPerFrame > draws) bad.push(`object-group writes ${obj.nPerFrame}/f exceed draws ${draws}/f — an object block is written more than once per draw`);
  } else rows.push(`${IND}ubo-w: no object-group write in the window`);
  if (ren) {
    const progs = Math.max(0, ...(g.beats || []).map((b) => (b && b.mm && +b.mm.progs) || 0));
    const passes = g.passes && typeof g.passes.maxPasses === "number" ? g.passes.maxPasses : null;
    const bound = progs > 0 && passes != null ? progs * passes : null;
    rows.push(`${IND}       render ${ren.nPerFrame}/f ${ren.kbPerFrame}KB vs bound ${bound != null ? `${bound} (${progs} programs x ${passes} passes)` : "?"}${strides(ren)}`);
    if (hardware && bound == null) bad.push("NO program or pass count recorded — the render-group write bound would pass vacuously");
    else if (hardware && ren.nPerFrame > bound) bad.push(`render-group writes ${ren.nPerFrame}/f exceed ${bound} (${progs} programs x ${passes} passes) — the shared frame block is written more than once per program per pass`);
  } else rows.push(`${IND}       no render-group write in the window`);
  const ubo = (g.beats || []).map((b) => b && b.ubo).filter((u) => u && typeof u.kb === "number");
  if (ubo.length >= 4) {
    const half = ubo.slice(Math.floor(ubo.length / 2)), lo = Math.min(...half.map((u) => u.kb)), hi = Math.max(...half.map((u) => u.kb));
    const parked = !!(g.race && g.race.drive === false);
    rows.push(`${IND}       rUbo ${ubo[0].kb} -> ${ubo[ubo.length - 1].kb} KB over ${ubo.length} beats, second half ${lo}..${hi} KB` +
      (parked ? "" : "  (driven window: reported, not gated; pass-census --park gates the parked frame)"));
    if (hardware && parked && lo !== hi) bad.push(`rUboKB is not flat on a parked window: ${lo}..${hi} KB over the second half of the beats`);
  } else rows.push(`${IND}       rUbo: fewer than 4 beats reported memState().rUboKB`);
  return { rows, bad };
}

/** #4783 row 6: a shadow-map pass on WebGPU stores no colour. The WebGL2 twin is tlx-shadow.js S.colorDiscards; here
 *  the evidence is the beginRenderPass inventory (frame-hitch analyseDepthTargets): every pass whose depth attachment
 *  is a square of side >= 256 must have no colour attachment, or only ones whose storeOp is "discard". `colorPcss`
 *  (the one case a shadow map's colour is read) is WebGL2-only (tlx-shadow.js: `!isWebGPU && ...`), so on this leg
 *  there is no exemption to apply. */
export function shadowGate(g, { hardware = false } = {}) {
  const rows = [], bad = [];
  const dt = g.depthTargets;
  if (!dt || !Array.isArray(dt.rows)) {
    rows.push(`${IND}shadow: NOT MEASURED — ${(dt && dt.note) || "the leg wrote no depth-target inventory"}`);
    if (hardware && g.passOps && Array.isArray(g.passOps.rows)) bad.push("NO depth-target inventory recorded beside a pass inventory — the shadow-target discard check would pass vacuously");
    return { rows, bad };
  }
  const shadow = dt.rows.filter((r) => r.shadow);
  if (!shadow.length) { rows.push(`${IND}shadow: no shadow-map pass in the window (${dt.rows.length} depth-target kinds, none square >= 256)`); return { rows, bad }; }
  const stores = (r) => r.color !== "none" && r.color.split("+").some((a) => !a.endsWith(">discard"));
  rows.push(`${IND}shadow: ` + shadow.slice(0, 6).map((r) => `${r.perFrame}/f ${r.depth} colour=${r.color}`).join(" | "));
  for (const r of shadow.filter(stores)) bad.push(`shadow-map pass ${r.depth} stores a colour attachment (${r.color}, ${r.perFrame}/f) — nothing reads it on WebGPU`);
  return { rows, bad };
}

/** The report-only rows between a leg's head row and its path row. */
function detailRows(path3, g, { tlxLeg }) {
  const rows = [];
  const gfx = g.gfx || {}, env = gfx.envState || {};
  const gov = gfx.gov || {};
  // THE WINDOW ITSELF: did the gate wait for the race and drive the car, how
  // long the lights held by warm stage, how far the car went (census 207).
  const _rc = g.race;
  if (_rc && _rc.reached === false) {
    rows.push(`${IND}race:  NOT REACHED in ${_rc.gateMs} ms — every row below timed the LIGHTS, not the race` +
      (_rc.warm ? `  (warm: scene=${_rc.warm.scene} post=${_rc.warm.post} shadow=${_rc.warm.shadow} total=${_rc.warm.total} ms, pending=${_rc.warm.pending})` : ""));
  } else if (_rc) {
    const _w = _rc.warm, _d = _rc.driven;
    rows.push(`${IND}race:  gate=${_rc.gateMs}ms beats=${_rc.beats}` +
      (_rc.warmMark !== undefined ? ` entryWarm=${_rc.warmMark || "none"}` : "") +
      (_w ? `  warm scene=${_w.scene} post=${_w.post} shadow=${_w.shadow} total=${_w.total} ms attempts=${_w.attempts} failed=${_w.failed}` : "  warm: none (no TLX warm on this leg)") +
      (_d ? `  | driven ${_d.frames}f ${_d.distM} m mean ${_d.meanSpeed} m/s offRoad=${_d.offRoadFrames}f${_d.error ? " driverError=" + _d.error : ""}` : _rc.drive ? `  | driver ${_rc.driver || "not started"}` : "  | PARKED (--no-drive)"));
  } else {
    rows.push(`${IND}race:  no race gate in this build — the window opened at arm(), car parked`);
  }
  // Programs and materials over the window, first beat to last: a climbing
  // program count is the lazy-program tally; climbing miss/evict is tlx.js
  // minting materials on the road (MAT_CACHE_CAP).
  const _mmB = (g.beats || []).filter((b) => b && b.mm);
  if (_mmB.length >= 2) {
    const a = _mmB[0].mm, z = _mmB[_mmB.length - 1].mm;
    const d = (k) => (a[k] != null && z[k] != null) ? `${k} ${a[k]}→${z[k]} (+${z[k] - a[k]})` : `${k} ?`;
    rows.push(`${IND}mats:  ${["progs", "mats", "pool", "miss", "evict"].map(d).join("  ")}`);
    const _k0 = new Set(a.keys || []), _kNew = (z.keys || []).filter((k) => !_k0.has(k));
    if (_kNew.length) rows.push(`${IND}       minted: ${_kNew.slice(-8).join(" | ")}`);
  }
  // THE TAIL, which fps cannot show: p99 against p50 tells a spike train from
  // plain slowness. Top level (out.frameTail), not under gfx.
  const _ft = g.frameTail;
  if (_ft && _ft.p99 != null) {
    rows.push(`${IND}tail:  p50=${_ft.p50} p95=${_ft.p95} p99=${_ft.p99} max=${_ft.max} p99/p50=${_ft.p99OverP50}x` +
      `  (beats=${_ft.beats})`);
  } else if (_ft && _ft.note) {
    rows.push(`${IND}tail:  ${_ft.note}`);
  }
  // THE PERIOD OF THE TAIL: analyse() over every rAF callback — how many
  // frames cost far more than this leg's typical frame, and whether they are
  // evenly spaced (low CV = a mechanism on a clock).
  const _h = g.hitch;
  if (_h && _h.ok) {
    rows.push(`${IND}hitch: ${_h.spikes} spikes/${_h.frames}f over ${_h.spikeThresholdMs}ms` +
      `  every ~${_h.gapMedianS}s (CV ${_h.gapCV}) periodic=${_h.periodic}  max=${_h.max}ms`);
  } else if (_h && _h.note) {
    rows.push(`${IND}hitch: ${_h.note}`);
  }
  // THE PASS CENSUS at the size a player renders (shadow maps are sized by
  // softwareGL, so the container measures a sixteenth of the pixels).
  const _p = g.passes, _pk = g.passKinds;
  if (_p && _p.medianPasses != null) {
    rows.push(`${IND}pass:  median=${_p.medianPasses} max=${_p.maxPasses} wide=${_p.widerThanMedian}` +
      ` every ~${_p.gapMedianS}s (CV ${_p.gapCV})` +
      (_p.wideCostRatio != null ? `  cost ${_p.wideCostRatio}x normal (${_p.wideMeanMs} vs ${_p.normalMeanMs}ms) spikeEnrich ${_p.spikeEnrichmentOnWide}x` : ""));
  }
  if (_pk && _pk.verdict) rows.push(`${IND}kinds: ${_pk.verdict}`);
  // THE STORE INVENTORY (#2649): submits and stored/discarded attachments a frame, then the passes.
  const _po = g.passOps;
  if (_po && _po.rows) {
    rows.push(`${IND}store: submits=${_po.medianSubmits} stored=${_po.storedPerFrame}/f discarded=${_po.discardedPerFrame}/f`);
    for (const r of _po.rows.slice(0, 16)) rows.push(`${IND}  ${String(r.perFrame).padStart(5)}x ${r.pass}`);
  }
  // THE UPLOAD SITES (perf hunt 6): writes and KB a frame by class, then the top five call sites.
  const _up = g.uploadsSummary;
  if (_up && _up.rows) {
    rows.push(`${IND}uploads: ${_up.callsPerFrame} calls/f ${_up.kbPerFrame} KB/f — ` +
      _up.groups.map((c) => `${c.cls} ${Math.round(c.share * 100)}%`).join(" "));
    for (const r of _up.rows.slice(0, 5)) rows.push(`${IND}  ${String(r.kbPerFrame).padStart(7)} KB/f ${String(r.nPerFrame).padStart(5)}x ${r.site.slice(0, 160)}`);
  }
  // GPU hunt 3: every writeBuffer by buffer group (unsampled), then the mirror and churn rates over the window.
  if (Array.isArray(g.uploadGroups)) rows.push(`${IND}ugroups: ` + g.uploadGroups.slice(0, 8).map((r) => `${r.group} ${r.nPerFrame}/f ${r.kbPerFrame}KB`).join(" | "));
  // #4710: who created a buffer or a texture inside the window (unsampled), and when the mirror target re-allocated.
  const _ca = g.createAttribution;
  if (_ca && _ca.rows) {
    rows.push(`${IND}creates: ${_ca.buffersPerFrame} createBuffer/f ${_ca.texturesPerFrame} createTexture/f over ${_ca.frames} frames (${_ca.creates} calls${_ca.unattributed ? ", " + _ca.unattributed + " past the site cap" : ""})`);
    for (const r of _ca.rows.slice(0, 8)) rows.push(`${IND}  ${String(r.perFrame).padStart(6)}/f ${String(r.n).padStart(4)}x ${String(r.kb).padStart(8)} KB  ${r.site.slice(0, 220)}`);
  }
  const _ma = g.mirrorAllocs;
  if (_ma && _ma.events) rows.push(`${IND}mirallocs: ${_ma.allocs} over ${_ma.beats} beats` + (_ma.events.length ? " — " + _ma.events.map((e) => `beat ${e.beat} +${e.allocs} ${e.sizeChanged ? e.from + " -> " + e.to : "SAME " + e.to}`).join("; ") : ""));
  // #4783 row 3: the requested WebGPU bytes at the end of the window (descriptors, not driver residency).
  const _gm = g.gpuMem;
  if (_gm && _gm.cat) rows.push(`${IND}gpumem: textures ${_gm.texMB} MB (${_gm.tex}) buffers ${_gm.bufMB} MB (${_gm.buffers}) — ` + _gm.cat.slice(0, 5).map((c) => `${c.k} ${c.mb}MB x${c.n}`).join(" | "));
  const _mw = g.mirrorWindow;
  if (_mw && !_mw.note) rows.push(`${IND}mirror: drawn ${_mw.drawnPerFrame}/f glass ${_mw.glassPerFrame}/f renders ${_mw.rendersPerFrame}/f allocs ${_mw.allocs}` +
    ` rung ${(_mw.quality || []).join(">")}` + (_mw.churnPerFrame ? " churn " + Object.entries(_mw.churnPerFrame).map(([k, v]) => `${k}=${v}/f`).join(" ") : ""));
  // PIPELINE COMPILES: only a compile count separates "allocate faster" from
  // "warm the programs" (run 197).
  const _w = g.gpuWork;
  if (_w && !_w.note) {
    const keys = Object.keys(_w).sort((a, b) => _w[b] - _w[a]).slice(0, 6);
    rows.push(`${IND}work:  ${keys.map((k) => `${k}=${_w[k]}`).join(" ")}`);
  } else if (_w && _w.note) {
    rows.push(`${IND}work:  ${_w.note}`);
  }
  // WHERE THE CPU TIME GOES, by function, over the race window (self time).
  const _cpu = g.cpu;
  if (_cpu && !_cpu.note) {
    rows.push(`${IND}cpu:   ${_cpu.totalMs} ms sampled — ${(_cpu.files || []).slice(0, 4).map((f) => `${f.file}=${(f.share * 100).toFixed(0)}%`).join(" ")}`);
    for (const r of (_cpu.rows || []).slice(0, 14)) {
      rows.push(`${IND}  ${String((r.share * 100).toFixed(1)).padStart(5)}%  ${String(r.ms).padStart(8)} ms  ${r.site}`);
    }
  } else if (_cpu && _cpu.note) {
    rows.push(`${IND}cpu:   ${_cpu.note}`);
  }
  // The compile stacks, one row per signature.
  const _cs = g.compileStacks || [];
  for (const [sig, count] of _cs.slice(0, 12)) {
    rows.push(`${IND}stack: x${count}  ${String(sig).slice(0, 300)}`);
  }
  // INSIDE THE SPIKES: the profile joined to the frames at or over 100 ms.
  const _sc = g.spikeCpu, _sw = g.spikeWork;
  if (_sc && _sc.spikes != null && _sc.spikes > 0) {
    rows.push(`${IND}spike: ${_sc.spikes} frames >= ${_sc.thresholdMs} ms, ${_sc.spikeMs} ms of callbacks, ${_sc.sampledMs} ms sampled inside (join ${_sc.coverage}x)`);
    for (const r of (_sc.rows || []).slice(0, 8)) rows.push(`${IND}  ${String((r.share * 100).toFixed(1)).padStart(5)}%  ${String(r.ms).padStart(8)} ms  ${r.site}${r.path ? "  <- " + String(r.path).slice(0, 160) : ""}`);
    if (_sw && _sw.frames != null) rows.push(`${IND}       work inside vs rest: ${_sw.summary}`);
    if (_sw && _sw.timed) rows.push(`${IND}       wall time inside vs rest: ${_sw.timed}`);
    if (_sw && _sw.remainder) rows.push(`${IND}       ${_sw.remainder}`);
    const _sp = g.spikePasses;
    if (_sp && _sp.summary) rows.push(`${IND}       passes in spike frames vs rest: ${_sp.summary}`);
  } else if (_sc && _sc.note) {
    rows.push(`${IND}spike: ${_sc.note}`);
  }
  // THE GAPS (hunt 4 §A gap ii): rAF intervals >= 500 ms the spike rows cannot see.
  const _gw = g.gapWork;
  if (_gw && _gw.rows && _gw.rows.length) {
    rows.push(`${IND}gaps:  ${_gw.summary}`);
    for (const x of _gw.rows.slice(0, 6)) {
      rows.push(`${IND}  ${String(x.gapMs).padStart(6)} ms [${x.phase}] at +${x.atMs} ms: step before ${x.prevFrameMs} ms${x.prevCallbacks != null ? ` (${x.prevCallbacks} cb)` : ""}, long tasks ${x.longTaskMs} ms — prev: ${x.prev} | between: ${x.between}`);
    }
  } else if (_gw && (_gw.summary || _gw.note)) {
    rows.push(`${IND}gaps:  ${_gw.summary || _gw.note}`);
  }
  // RACE ENTRY BY NAMED SPAN (hunt 4 B-F3.3).
  const _rs = g.raceEntrySpans;
  if (_rs && _rs.events) {
    rows.push(`${IND}marks: ${_rs.summary}`);
    for (const x of _rs.events.slice(0, 6)) {
      rows.push(`${IND}  ${String(x.ms).padStart(7)} ms ${x.kind.padEnd(8)} at +${x.atMs} ms -> ${x.span ? `${x.span} (${Math.round(100 * x.share)}%)` : "(no span)"}` +
        (x.also && x.also.length ? ` also ${x.also.join(", ")}` : "") + ` | after ${x.after || "-"}, before ${x.before || "-"}`);
    }
  } else if (_rs && _rs.note) {
    rows.push(`${IND}marks: ${_rs.note}`);
  }
  // THE DRIVEN WINDOW (hunt 4 I4), in game frames — the number to compare
  // across legs and runs (the gov row is the end-of-run ring).
  const _win = g.window;
  if (_win && _win.frames != null) {
    rows.push(`${IND}window: ${_win.frames} frames in ${_win.ms} ms = ${_win.fps} fps` +
      (_win.msPerFrame != null ? ` (${_win.msPerFrame} ms/frame)` : "") +
      (_win.p50 != null ? `  interval p50=${_win.p50} p95=${_win.p95} p99=${_win.p99} max=${_win.max} ms` : "") +
      (_win.callbacksPerFrame != null ? `  rAF/frame=${_win.callbacksPerFrame}` : "") + `  [${_win.source}]`);
  } else if (_win && _win.note) {
    rows.push(`${IND}window: ${_win.note}`);
  }
  // THE DEPTH-DISCARD ROW (hunt 4 A-P1): TLX only; a TLX leg that lost it says why.
  const _dd = g.depth;
  if (_dd && _dd.supported) rows.push(`${IND}depth: ${_dd.summary}`);
  else if (tlxLeg) rows.push(`${IND}depth: NOT MEASURED — ${(_dd && _dd.note) || "the leg wrote no depth row"}`);
  // THE CAMERA THE WINDOW DROVE (hunt 4 H5) and the mirror chain it left.
  const _cam = g.cam, _mir = g.mirror || {}, _mb = _mir.backend || {};
  if (_cam) {
    const _sw = g.camSwitch, _endWant = _cam.switchedTo || _cam.set;
    const off = _cam.error || (_cam.asked && _cam.set !== _cam.asked) || (_cam.atWindowEnd && _endWant && _cam.atWindowEnd !== _endWant) || (_sw && _sw.error);
    rows.push(`${IND}cam:   ${_cam.set || "?"} (asked ${_cam.asked || "game default"}, at window end ${_cam.atWindowEnd || "?"})` +
      (_sw ? `  switch>${_sw.to} at beat ${_sw.beat}` : "") +
      (_mir.mode !== undefined ? `  mirror=${_mir.mode} shown=${_mir.shown}` : "") +
      (_mb.mips !== undefined ? ` mips=${_mb.mips} cap=${_mb.mipCap} full=${_mb.mipFull}` : "") +
      (off ? `   <- CAMERA NOT AS ASKED${_cam.error ? ": " + _cam.error : _sw && _sw.error ? ": " + _sw.error : ""}` : ""));
  }
  const _we = g.warmEnd;
  if (_we && (_we.mirrorDeferred || _we.mirrorLazy)) {
    const _ml = _we.mirrorLazy;
    rows.push(`${IND}mirwarm: deferred=${_we.mirrorDeferred} lazy=` +
      (_ml ? `${_ml.ms} ms drawn=${_ml.drawn} ok=${_ml.ok}` : "not paid (no mirror view asked)") + ` entryMirror=${_we.mirror}`);
  }
  if (g.entry && g.entry !== "api") {
    const _mn = g.menu || {}, _at = _mn.atGo || {}, _mc = _at.cars;
    rows.push(`${IND}menu:  entry=${g.entry} ok=${_mn.ok} prepReady=${_mn.prepReady} waited=${_mn.prepWaitMs}ms` +
      ` done=${_at.done} warmed=${_at.warmed}${_at.warmable ? "" : "(no warm)"} garage=${_mn.garage ? _mn.garage.garageReady : "?"}` +
      (_mc ? `  cars=${_mc.cars} steps=${_mc.steps} lod=${_mc.lod} cpu=${_mc.cpuMs}ms max=${_mc.maxCpuMs}ms` : "  cars: no prep recorded") +
      (_mn.error ? `   <- MENU ENTRY FAILED: ${_mn.error}` : _mn.prepNote ? `   <- ${_mn.prepNote}` : ""));
  }
  rows.push(`${IND}gov:   tier=${gov.tier} autoTier=${gov.autoTier} userTier=${gov.userTier} ` +
    `scale=${gov.scale} fps=${gov.fps} floorMs=${gov.floorMs} envFace=${env.face} frames=${(gov.open && gov.open.frames) != null ? gov.open.frames : "?"}`
    // floorMs 16.6 is the value PerfGov is INITIALISED with: a leg that never
    // fed it reports a perfect fps=60 that is not a measurement (PERF-FINDINGS 2t).
    + (Math.abs((gov.floorMs || 0) - 16.6) < 0.2 ? "   <- fps UNFED (floorMs is the init value); not a measurement" : ""));
  // A LEG THAT RENDERED ALMOST NOTHING MEASURED NOTHING (runs 54, 72). Not a
  // gate: a slow runner is not a defect in the build.
  if (tlxLeg && (gov.open && gov.open.frames) != null && gov.open.frames < 60) {
    rows.push(`${IND}run:   ONLY ${gov.open.frames} frames rendered — INCONCLUSIVE: this leg measured the runner, not the build, and its appearance and env numbers are not comparable with any other run`);
  }
  rows.push(...entryRows(g));
  rows.push(...abRows(g));
  return rows;
}

/** Race entry, build, startRace, GPU time and occlusion — the multithreading
 *  plan gate (its section 4). REPORTED, NOT GATED: a timing floor goes flaky
 *  and then gets widened. EVERY absence prints (PERF-FINDINGS 2j, 2l). */
function entryRows(g) {
  const rows = [];
  // longestBlockMs is CONTIGUOUS block, the condition as written.
  const re = g.raceEntry || {};
  if (re.supported === false || re.note || re.error) {
    rows.push(`${IND}entry: NOT MEASURED — ${re.note || re.error || "no longtask observer"}`);
  } else if (re.longestBlockMs == null) {
    rows.push(`${IND}entry: NOT MEASURED — the leg wrote no raceEntry at all (it died before the read)`);
  } else if (re.longestBlockMs != null) {
    const verdict = re.longestBlockMs > 400
      ? (re.otherBlockMs >= 300 ? "conditions 1 and 3 HOLD"
        : "condition 1 holds, condition 3 FAILS: too little other work to overlap, so a worker buys a spinner")
      : "condition 1 FAILS: the block is under 400 ms, so the plan says record the item as DEAD";
    rows.push(`${IND}entry: window=${re.entryMs}ms longestBlock=${re.longestBlockMs}ms ` +
      `otherBlock=${re.otherBlockMs}ms tasks=${re.tasks}`);
    rows.push(`${IND}       ${verdict}`);
  }
  const _lf = re.loaf;
  if (_lf && _lf.summary) {
    rows.push(`${IND}loaf:  ${_lf.summary}`);
    for (const f of (_lf.longest || []).slice(0, 4)) {
      rows.push(`${IND}  ${String(f.duration).padStart(7)} ms at +${f.atMs} ms${f.span ? " [" + f.span + "]" : ""}: ` +
        ((f.scripts || []).slice(0, 3).map((s) => `${s.invokerType} ${s.invoker || "?"}${s.sourceFunctionName ? " " + s.sourceFunctionName : ""} ${s.duration} ms`).join(" | ") || "no script attributed"));
    }
  } else if (_lf && _lf.note) {
    rows.push(`${IND}loaf:  NOT MEASURED — ${_lf.note}`);
  }
  // WHICH HALF a worker would move: the track build, and which phase of it.
  const bp = g.buildProfile || {};
  if (bp.note || bp.error) {
    rows.push(`${IND}build: NOT MEASURED — ${bp.note || bp.error}`);
  } else if (bp.totalMs != null) {
    rows.push(`${IND}build: cpuTotal=${bp.totalMs}ms main=${bp.mainCpuMs ?? "unknown"}ms worker=${bp.workerCpuMs ?? "unknown"}ms geo=${bp.geoMs}ms finalize=${bp.upMs}ms geoShare=${bp.geoShare}`);
    rows.push(`${IND}       hottest: ${(bp.top || []).join("  ")}`);
    // CONDITION 2, computed — two ratios: against the longest single task (the
    // condition as written) and against ALL blocking in the window (what
    // decides whether a worker helps).
    const lb = re.longestBlockMs, tb = (re.longestBlockMs || 0) + (re.otherBlockMs || 0);
    const mainCpu = bp.mainCpuMs === undefined ? bp.totalMs : bp.mainCpuMs;
    if (lb && mainCpu != null) {
      const ofLongest = Math.round(100 * mainCpu / lb), ofAll = Math.round(100 * mainCpu / tb);
      rows.push(`${IND}       cond2: main build CPU is ${ofLongest}% of the longest block, ${ofAll}% of ALL blocking in the window`);
      rows.push(`${IND}       ${ofAll >= 50
        ? "condition 2 HOLDS on both ratios"
        : ofLongest >= 50
          ? `condition 2 holds as WRITTEN but fails on the ratio that decides: moving the whole build off-thread leaves ${100 - ofAll}% of the freeze in place`
          : "condition 2 FAILS on both ratios — the build is not the block"}`);
    }
  }
  // startRace phase by phase.
  const rp = g.raceProfile || {};
  if (rp.note || rp.error) {
    rows.push(`${IND}enter: NOT MEASURED — ${rp.note || rp.error}`);
  } else if (rp.totalMs != null) {
    rows.push(`${IND}enter: startRace total=${rp.totalMs}ms  hottest: ${(rp.top || []).join("  ")}`);
  }
  // GPU time against pixel count — the fragment-bound test.
  const gf = g.gpuFrame || {};
  if (gf.note || gf.error) {
    rows.push(`${IND}gpu:   ${gf.note || gf.error}`);
  } else if (gf.medianMs != null) {
    const px = gf.canvas && gf.canvas.w ? gf.canvas.w * gf.canvas.h : null;
    rows.push(`${IND}gpu:   median=${gf.medianMs}ms over ${gf.samples} samples  scale=${gf.scale}`
      + (px ? `  canvas=${gf.canvas.w}x${gf.canvas.h} (${(px / 1e6).toFixed(2)} MP)` : "")
      // hunt 4 I5: the backends time different work; compare within one span only.
      + (gf.span ? `  span=${gf.span} (compare within a backend only)` : ""));
  }
  // Occlusion culling: counted, never timed.
  const oc = g.occlusion || {};
  if (oc.note || oc.error) {
    rows.push(`${IND}occl:  NOT MEASURED — ${oc.note || oc.error}`);
  } else if (oc.supported === false) {
    rows.push(`${IND}occl:  not supported on this backend (GLX only)`);
  } else if (oc.on === false) {
    rows.push(`${IND}occl:  off (apex26.occlusionCull unset) — supported=${oc.supported}`);
  } else {
    rows.push(`${IND}occl:  ON  tested=${oc.tested} culled=${oc.culled} queries=${oc.queries} passes=${oc.passes}`
      + (oc.tested ? `  -> ${Math.round(100 * oc.culled / oc.tested)}% of candidate chunks skipped` : "  <- NOTHING TESTED: the pass never ran"));
    rows.push(`${IND}       query lag: max=${oc.lagMax} avg=${oc.lagAvg} passes`
      + (oc.lagMax > 4 ? "   <- SLOW: a flag this late pops when the camera moves" : ""));
  }
  // The same counters after DRIVING: a parked camera hides every popping risk.
  const om = g.occlusionMoving || {};
  if (om.tested != null) {
    rows.push(`${IND}       moving: tested=${om.tested} culled=${om.culled} lagMax=${om.lagMax} lagAvg=${om.lagAvg}`
      + (om.tested ? `  -> ${Math.round(100 * om.culled / om.tested)}% skipped` : ""));
  } else if (om.note || om.error) {
    rows.push(`${IND}       moving: NOT MEASURED — ${om.note || om.error}`);
  }
  return rows;
}

/** THE IN-RUN A/B: same commit, same runner, clock pinned — the only honest
 *  comparison of two flag states this workflow can make. */
function abRows(g) {
  const rows = [];
  for (const ab of [g.occlusionAB, g.multiDrawAB]) {
    if (!ab) continue;
    const tag = (ab.feature === "multiDraw" ? "mdraw" : "occl ").padEnd(5);
    if (ab.skipped) {
      rows.push(`${IND}${tag} A/B: skipped — ${ab.note}`);
    } else if (ab.note || ab.error) {
      rows.push(`${IND}${tag} A/B: NOT MEASURED — ${ab.note || ab.error}`);
    } else if (ab.off && ab.on) {
      const pr = ab.paired || {};
      rows.push(`${IND}${tag} A/B: gpu off=${pr.off != null ? pr.off : ab.off.median}ms on=${pr.on != null ? pr.on : ab.on.median}ms  delta=${ab.gpuDeltaPct}% (interleaved, ${pr.samples || 0} samples)  `
        + `clock=${ab.clock != null ? ab.clock + ":00" : "?"} clockPinned=${ab.clockPinned} simFrozen=${ab.simFrozen}`
        + (ab.gpuDeltaPct != null && ab.gpuDeltaPct > 0 ? "   <- COSTS time here" : "   <- saves time here"));
      // THE FLOOR FIRST: off against off2 is the same state twice; the effect
      // only means anything if it clears it.
      const nf = ab.noiseFloor || {}, px = ab.pixels || {};
      if (nf.pctDiffering != null) {
        rows.push(`${IND}       floor:  same state twice -> ${nf.pctDiffering}% of pixels, gpu ${ab.gpuNoisePct}%`);
      }
      // WHICH FRAMES WERE SHOT (hunt 4 I1): equal gens are one frame shot three times.
      const pv = ["off", "off2", "on"].map((k) => (ab[k] && ab[k].present) || null);
      if (pv.some(Boolean)) {
        rows.push(`${IND}       frames: ${pv.map((p, i) => `${["off", "off2", "on"][i]}=${p ? p.mode + (p.gen != null ? "@" + p.gen : "") + (p.error ? "(" + p.error + ")" : "") : "?"}`).join(" ")}`
          + (ab.freshFrames === false ? "   <- STALE: the captures are not fresh frames; the pixel rows below compare the HUD" : ""));
      }
      if (px.error) rows.push(`${IND}       pixels: diff FAILED — ${px.error}`);
      else if (px.differing != null) {
        rows.push(`${IND}       pixels: ${px.differing} of ${px.ofTotal} differ (${px.pctDiffering}%) maxDelta=${px.maxChannelDelta} meanAbs=${px.meanAbsDelta}`
          + (ab.aboveFloor === true ? "   <- ABOVE the floor: the image CHANGED"
            : ab.aboveFloor === false ? "   (at the floor — no visible change)" : ""));
      }
      const st = (ab.on && ab.on.stats) || {};
      // COUNTED, AND PER FRAME: a raw total says nothing without its frames (run 143).
      const fr = (ab.on && ab.on.frames) || 0;
      const per = (n) => (fr > 0 && n != null ? (n / fr).toFixed(1) : "?");
      if (st.drawElementsAvoided != null) {
        rows.push(`${IND}       counted: ${st.multiCalls} multi-draw calls, ${st.rangesSubmitted} ranges, ${st.drawElementsAvoided} drawElements AVOIDED`
          + ` over ${fr} frames -> ${per(st.rangesSubmitted)} ranges/frame in ${per(st.multiCalls)} calls/frame`);
      }
      // THE GROUPING ORACLE: visible chunks -> groups by NEIGHBOUR -> groups by
      // light SET. When the lamp branch did NOT run, say why.
      if (st.plainFrames != null && !st.perChunkDraws) {
        rows.push(`${IND}       grouping: LAMP BRANCH DID NOT RUN — ${st.lampFrames} lamp draws vs ${st.plainFrames} plain;`
          + ` perChunkLights=${st.perChunkKnob} allLights=${st.allLightsLen} (gate needs knob>0 AND a lights array)`);
      }
      if (st.perChunkDraws) {
        rows.push(`${IND}       grouping: ${per(st.perChunkDraws)} visible chunks/frame -> ${per(st.consecutiveGroups)} groups by NEIGHBOUR -> ${per(st.setGroups)} by SET`
          + (st.setGroups > 0 ? `  (${(st.consecutiveGroups / st.setGroups).toFixed(2)}x fewer calls)` : ""));
      }
    }
  }
  return rows;
}

/** The env probe's own bookkeeping (run 54), the cube readback (run 75), the
 *  mip pass (PERF-FINDINGS 2t) and a failed governor read. REPORTED, NOT GATED. */
function envRows(env, gfx) {
  const rows = [];
  if (env.begins != null) {
    rows.push(`${IND}env:   mask=${env.mask} begins=${env.begins} ends=${env.ends} ` +
      `ready=${env.ready} badProbes=${env.badProbes}`);
  }
  // envBlank is a BRANCH MARKER (software clear path only); this reads the cube back.
  if (env.cube && env.cube.faces) {
    const f = env.cube.faces.map((c) => c.m).join("/");
    rows.push(`${IND}cube:  mean=${env.cube.mean} max=${env.cube.max} hdr=${env.cube.hdr} faces=${f}`
      + (env.cube.max <= 0.002 ? "   <- the cube is BLACK: the probe captured nothing" : ""));
  } else if (env.cube && env.cube.error) {
    rows.push(`${IND}cube:  readback FAILED: ${String(env.cube.error).slice(0, 90)}`);
  }
  // mipFn is typeof renderer.generateMipmaps: "undefined" = a SILENT no-op guard.
  if (env.mipFn != null) {
    rows.push(`${IND}mip:   fn=${env.mipFn} via=${env.mipWhere} ran=${env.mipRan}`
      + (env.mipErr ? ` err=${String(env.mipErr).slice(0, 120)}` : "")
      + (env.ready === true && env.mipRan === 0
        ? "   <- cube LATCHED with no mip pass; empty mips read black" : ""));
  }
  if (gfx.govError) rows.push(`${IND}gov:   read failed: ${gfx.govError}`);
  return rows;
}

function parseArgs(argv, env) {
  const o = { image: env.IMAGE || "", dir: process.cwd(), ls: env.CENSUS_LS || "", summary: env.GITHUB_STEP_SUMMARY || "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") o.help = true;
    else if (a === "--image") o.image = argv[++i];
    else if (a === "--dir") o.dir = argv[++i];
    else if (a === "--ls") o.ls = argv[++i];
    else if (a === "--summary") o.summary = argv[++i];
    else throw new Error(`unknown argument: ${a}`);
  }
  return o;
}

/** The CLI the workflow step runs. Returns the exit code. */
export function main(argv = process.argv.slice(2), env = process.env) {
  const o = parseArgs(argv, env);
  if (o.help) {
    console.log("usage: node tools/gfx/census-verdict.mjs [--image ID] [--dir DIR] [--ls \"apex26.k=v ...\"] [--summary FILE]\n" +
      "  defaults: IMAGE, cwd, CENSUS_LS, GITHUB_STEP_SUMMARY from the environment; exit 1 when a gate fails");
    return 0;
  }
  if (!o.image) { console.error("census-verdict: no image (--image or IMAGE)"); return 2; }
  const { census, legs } = readArtifacts(o.dir, o.image);
  const { rows, bad } = verdict({ image: o.image, census, legs, cap: capOverride(o.ls), level: lsDetail(o.ls) });
  if (o.summary) { try { fs.appendFileSync(o.summary, rows.join("\n") + "\n"); } catch (_) { /* summary is best-effort */ } }
  console.log(rows.join("\n"));
  for (const b of bad) console.error(`::error::REAL-GPU GATE: ${b}`);
  return bad.length ? 1 : 0;
}

if (isMain(import.meta.url)) {
  process.exitCode = main();
}

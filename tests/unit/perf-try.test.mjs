/* perf-try.test.mjs — baked renderer gates; no pause-menu toggles.

   The four PerfTry pause SETTINGS switches (skyLate, flareGate, envCull,
   lampFogGate) shipped default-ON. They were renderer A/B flags, not lighting
   knobs, so they were baked as the product path and the PERF tab was removed
   rather than moved into the lighting tuner.

   This file keeps its name so the suite count does not churn. It now
   freezes: no PerfTry module / no PERF tab; late sky is unconditional;
   env-probe radial cull is 150 m without a toggle; GLSL/WGSL/TSL keep only
   the gated (ON) path.

   HOW IT PINS THINGS (2026-09 rewrite). Two of the source-text pins in this
   file broke on a one-token refactor that changed no behaviour, so every
   assertion is now one of:
     - BEHAVIOUR through a harness — js/game.js frames pumped in
       tools/lib/game-vm.cjs with a recording GLX stub, js/render/glx/glx.js booted on
       the tests/helpers/glx-mock.mjs WebGL2 mock, js/track/scenery/models.js in a VM;
     - a SHADER-TEXT pin, kept because a Node test has no GPU and the composed
       GLSL/WGSL/TSL is the only observable — matched on the comment-stripped
       source, loosely, on the identifier and the shape of the gate;
     - a STRUCTURE pin (a tab must not exist, a flag must stay off).
   Nothing here quotes a comment, an argument order or exact whitespace.

   Run: node --test tests/unit/perf-try.test.mjs   (~4 s: one shared game-vm boot)
*/
import { readCssSource } from "../helpers/css-source.mjs";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { bootGlx } from "../helpers/glx-mock.mjs";
import { cssRules, ruleFor } from "../helpers/css-rules.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";
// Shader files are GLSL/WGSL/TSL-as-data; strip JS and shader comments so a
// pin can only match CODE, and a comment edit can neither fail nor satisfy it.
const shader = (p) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
// The knob registry (js/lighting/knobs.js) evaluated alone — the defaults the
// backends read through PostCommon.knob.
const tuneDefs = () => {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(read("js/lighting/knobs.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/lighting/knobs.js") });
  return sb.LightKnobs.TUNE_DEFS;
};
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

/* ── the shared headless game (draw order, cull maths, props fuse) ──────── */
let g = null;
const drawLog = [];                    // [name, args] per GLX call on the recorded surface
const FRUSTUM = { planes: null };      // when set, makeFrustumPlanes answers these
const RECORDED = ["begin", "draw", "drawChunked", "drawInstanced", "drawSky", "drawGlow", "present",
  "drawDecal", "drawShadow", "drawSkidBatch", "envFaceBegin", "envFaceEnd", "cullInstances"];
// Gribb–Hartmann planes from a column-major view-projection: p·(x,y,z,1) ≥ 0 inside.
function planesFromVP(m, out) {
  const row = (i) => [m[i], m[4 + i], m[8 + i], m[12 + i]];
  const r = [row(0), row(1), row(2), row(3)];
  const P = out || [];
  let k = 0;
  for (let axis = 0; axis < 3; axis++) for (const s of [1, -1]) {
    const p = P[k] || (P[k] = [0, 0, 0, 0]);
    for (let j = 0; j < 4; j++) p[j] = r[3][j] + s * r[axis][j];
    const l = Math.hypot(p[0], p[1], p[2]) || 1;
    for (let j = 0; j < 4; j++) p[j] /= l;
    k++;
  }
  return P;
}
const meshBufs = [];                  // every buffer Tracks.build handed createMesh / createChunkedMesh
before(async () => {
  // Pin the player seat to the pre-GarageDefaults car (McLaren, empty sheet).
  // Shipped garage defaults (js/data/garage-defaults.js) change the miss-path
  // team/parts and the player mesh draw count; this file measures frustum
  // culling maths, not the garage.
  g = await createGame({ storage: { team: 2, "parts.mclaren": {} } });
  const GLX = g.sandbox.GLX;
  for (const n of ["createMesh", "createChunkedMesh"]) {
    const orig = GLX[n];
    GLX[n] = (buf, ...rest) => { meshBufs.push(buf); return orig(buf, ...rest); };
  }
  for (const n of RECORDED) {
    GLX[n] = (...a) => { drawLog.push([n, a]); return n === "cullInstances" ? 0 : n === "envFaceBegin" ? new Float32Array(16) : undefined; };
  }
  GLX.makeFrustumPlanes = (vp, out) => (FRUSTUM.planes ? FRUSTUM.planes.map((p) => p.slice()) : planesFromVP(vp, out));
  GLX.aabbInFrustum = () => true;
  GLX.envProbeReady = () => false;
  await g.race("monza", "night", "dry");   // night: frame.lights exists, so drawGlow is live
  g.apex.setInput({ throttle: true }); g.step(30); g.apex.clearInput();
});
after(() => { if (g) g.close(); });

/** Pump one render frame and return the recorded call names in order.
 *  Pass `now` to pin `tick`'s timestamp — two pumps at the same `now` have dt=0. */
function pumpNames(now) {
  drawLog.length = 0;
  g.pumpFrame(now);
  return drawLog.map((c) => c[0]);
}
const lastWorldDraw = (names) => Math.max(names.lastIndexOf("drawChunked"), names.lastIndexOf("drawInstanced"));

test("PerfTry module and the PERF tab are gone", () => {
  assert.equal(fs.existsSync(path.join(ROOT, "js/game/perf-try.js")), false);
  const html = read("index.html");
  assert.doesNotMatch(html, /pm-tab-performance|pm-panel-performance|perf-try\.js/);
  assert.doesNotMatch(read("tools/manifest.cjs"), /js\/game\/perf-try\.js/);
  assert.doesNotMatch(read("js/ui/settings-tabs.js"), /"performance"/);
  for (const f of ["js/lighting/knobs.js", "js/lighting/track-lights.js", "js/lighting/frame-lights.js", "js/lighting/lighting.js"])
    assert.doesNotMatch(read(f), /skyLate|flareGate|envCull|lampFogGate/);
  assert.doesNotMatch(read("js/game.js"), /_skyLate|PerfTry/);
});

test("late sky is the only world draw order: world meshes → sky → glow → present", () => {
  const names = pumpNames();
  assert.ok(names.includes("drawSky") && names.includes("present"), `frame drew: ${[...new Set(names)].join(",")}`);
  const sky = names.lastIndexOf("drawSky");
  assert.ok(lastWorldDraw(names) < sky, "every world mesh draws BEFORE the sky (early-Z: the sky fills only what the world left)");
  assert.ok(sky < names.indexOf("present"), "sky draws before present");
  const glow = names.indexOf("drawGlow");
  assert.ok(glow > sky, "night lens glow draws after the sky, in the same frame");
  assert.ok(names.indexOf("begin") < lastWorldDraw(names), "begin() opens the frame before the first world draw");
});

test("env-probe face uses the same opaque → sky order as the main camera", () => {
  // The stub's envFaceBegin returns an inverse VP, which is game.js's cue to
  // draw the face; the face must close with drawSky, then envFaceEnd.
  let names = null;
  for (let i = 0; i < 12 && !(names && names.includes("envFaceBegin")); i++) names = pumpNames();
  assert.ok(names.includes("envFaceBegin"), "the env probe never rendered a face in twelve frames");
  const b = names.indexOf("envFaceBegin"), e = names.indexOf("envFaceEnd", b);
  assert.ok(e > b, "envFaceBegin is paired with envFaceEnd");
  const face = names.slice(b + 1, e);
  const faceSky = face.lastIndexOf("drawSky");
  assert.ok(faceSky >= 0, "the probe face draws the sky");
  const faceWorld = Math.max(lastWorldDraw(face), face.lastIndexOf("draw"));
  assert.ok(faceWorld < faceSky, "probe face: opaque world first, sky last");
  assert.ok(!face.includes("drawGlow"), "glow stays off on the probe face");
  assert.ok(face.includes("draw"), "the probe face draws nearby world (floor/water/gate), not just the sky");
  assert.ok(!face.includes("drawInstanced"), "probe skips city instances");
  assert.ok(!face.includes("drawChunked"), "probe skips chunked city/terrain/road");
});

test("race entry preserves the renderer probe opt-out, and stationary captures retry failures", async () => {
  const game = await createGame();
  try {
    const renderer = game.sandbox.GLX;
    renderer.envProbeOptOut = true;
    const attempts = [], submitted = [];
    let refuse = true, reject = false;
    renderer.envFaceBegin = face => {
      attempts.push(face);
      if (face === 2 && refuse) { refuse = false; return null; }
      return new Float32Array(16);
    };
    renderer.envFaceEnd = face => {
      submitted.push(face);
      if (face === 5 && reject) { reject = false; return false; }
    };
    await game.race("monza", "day", "dry");
    const pump = () => { for (let i = 0; i < 18; i++) game.pumpFrame(1200); };
    game.apex.park(0.2, 0);
    pump();
    assert.equal(renderer.envProbeOptOut, true);
    assert.deepEqual(attempts, [], "the renderer opts out throughout entry and the race");
    renderer.envProbeOptOut = false;
    pump();
    assert.deepEqual(attempts, [0, 1, 2, 2, 3, 4, 5], "a transient refusal retries the same face");
    assert.deepEqual(submitted, [0, 1, 2, 3, 4, 5], "the complete cube holds while parked");
    attempts.length = submitted.length = 0;
    reject = true;
    game.apex.park(0.7, 0);
    pump();
    assert.deepEqual(attempts, [0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 4, 5],
      "a rejected replacement is rebuilt even though the previous cube was ready");
  } finally { game.close(); }
});

test("main camera cullDist contains the far-plane corners (not the 150 m probe cap)", () => {
  pumpNames();
  const cull = g.G.frame.cullDist;
  // farPlane is 900 m at the default RENDER DISTANCE; the corner-containing
  // sphere is strictly larger, and nothing like the probe's 150 m cap.
  assert.ok(Number.isFinite(cull) && cull > 900, `cullDist ${cull} must exceed the 900 m far plane`);
  assert.ok(cull < 900 * 2, `cullDist ${cull} is not a corner-bounding sphere of a 900 m frustum`);
});

test("AI cars outside an 8 m frustum sphere are not drawn — shadows enqueued first only with apex26.fieldLod=0", () => {
  // One plane at a time, all others wide open. p·x + d < -r culls, so a plane
  // with normal 0 reads as d < -8: -7.99 keeps every rival, -8.01 drops them.
  const open = [0, 0, 0, 1e6];
  const withD = (d) => [[0, 0, 0, d], open, open, open, open, open];
  const counts = (names) => ({ draw: names.filter((n) => n === "draw").length, shadow: names.filter((n) => n === "drawShadow").length, decal: names.filter((n) => n === "drawDecal").length });
  // Two live rAF stamps are different frames: the caster set is still settling
  // (13 on the opening frames, 12 from the third on) and cars can cross the
  // behind-camera cull (which drops a shadow BEFORE enqueue). Either path
  // flakes 13 vs 12. Pin lastFrame, then measure both plane sets at the same
  // `now` so dt=0 — only the stub frustum changes.
  const t = 1e6;
  const measure = (lodOn) => {
    g.sandbox.FieldLod.setEnabled(lodOn);
    g.pumpFrame(t);
    FRUSTUM.planes = withD(-7.99);
    const kept = counts(pumpNames(t));
    FRUSTUM.planes = withD(-8.01);
    const culled = counts(pumpNames(t));
    FRUSTUM.planes = null;
    return { kept, culled };
  };
  try {
    // apex26.fieldLod=0: the legacy order — every pooled caster (and its blob)
    // survives the side cull, so an off-FOV rival still casts onto the road.
    const legacy = measure(false);
    assert.ok(legacy.kept.draw > legacy.culled.draw + 20, `culling every rival must drop many draws: ${legacy.kept.draw} → ${legacy.culled.draw}`);
    assert.ok(legacy.kept.decal > legacy.culled.decal, "culled rivals draw no decals");
    assert.equal(legacy.kept.shadow, legacy.culled.shadow, `shadows must survive side cull (kept ${legacy.kept.shadow} vs culled ${legacy.culled.shadow})`);
    assert.ok(legacy.culled.shadow >= 2, "the player and the rivals' shadows are still drawn");
    // FieldLod (default): a culled rival is not pushed at all — no blob, no
    // map caster (js/car/field-lod.js); the player's shadow always stays.
    const lod = measure(true);
    assert.ok(lod.kept.draw > lod.culled.draw, `culling every rival must drop draws: ${lod.kept.draw} → ${lod.culled.draw}`);
    assert.ok(lod.kept.shadow > lod.culled.shadow, `culled rivals push no caster (kept ${lod.kept.shadow} vs culled ${lod.culled.shadow})`);
    assert.ok(lod.culled.shadow >= 1, "the player's shadow is still drawn");
  } finally { g.sandbox.FieldLod.setEnabled(true); }
});

test("GLX skips equal tuner-uniform re-uploads (lit / sky / composite)", () => {
  const h = bootGlx();
  const frame = h.frame({ tune: { bounceK: 0.3 } });
  h.GLX.begin(frame);
  h.reset();
  h.GLX.begin(frame);
  const again = h.calls.filter((c) => c[0] === "uniform1f").map((c) => c[1][0].name);
  // uTime is frame-global and cached via uf1 (perf(frame)): an identical
  // begin() — same frame.time — uploads nothing, including the clock.
  assert.deepEqual(again, [], "an identical begin() re-uploads no lit uniforms (uTime cached)");
  assert.equal(h.count("uniform3fv"), 0, "sun / ambient / fog vec3s are skipped when unchanged");
  h.reset();
  h.GLX.begin(h.frame({ tune: { bounceK: 0.5 } }));
  assert.ok(h.count("uniform1f", (a) => a[0].name === "uBounceK") === 1, "a changed tuner value uploads once");
  // Sky program: the gradient knob is cached the same way.
  const sky = { invViewProj: new Float32Array(16), sunDir: [0, 1, 0], sunColor: [1, 1, 1], zenith: [0.2, 0.3, 0.7], horizon: [0.6, 0.7, 0.9], time: 0 };
  h.GLX.drawSky(sky); h.reset(); h.GLX.drawSky(sky);
  assert.equal(h.count("uniform1f", (a) => a[0].name === "uSkyGrad"), 0, "sky gradient skips an equal re-upload");
  // Composite: grade knobs cached; per-frame grain time always uploads.
  h.GLX.begin(frame); h.GLX.present({}); h.reset();
  h.GLX.begin(frame); h.GLX.present({});
  assert.equal(h.count("uniform1f", (a) => a[0].name === "uContrast"), 0, "composite contrast skips an equal re-upload");
  assert.equal(h.count("uniform1f", (a) => a[0].name === "uGrainTime"), 1, "per-frame grain time still uploads unconditionally");
});

test("props fuse uses sealed typed accumulators", () => {
  // The model helper in a VM: scratch() hands out growable typed accumulators
  // and sealGeometry() trims them to exact-length TypedArrays.
  const ctx = vm.createContext({ Math, Number, Array, Float64Array, Float32Array, Uint32Array, Object, JSON });
  vm.runInContext(read("js/track/scenery/geo-buffers.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/track/scenery/geo-buffers.js") });
  vm.runInContext(read("js/track/scenery/models.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/track/scenery/models.js") });
  const TM = vm.runInContext("TrackModels", ctx);
  const geo = TM.scratch(4);
  assert.equal(geo.pos.length, 0);
  for (let i = 0; i < 40; i++) geo.pos.push(i, i + 0.5, i + 0.25);   // grows past the 4-vertex estimate
  geo.idx.push(0, 1, 2); geo.idx.push(2, 3);
  assert.equal(geo.pos.length, 120);
  assert.equal(geo.idx.length, 5);
  const sealed = TM.sealGeometry(geo);
  assert.ok(sealed.pos instanceof Float64Array || Object.getPrototypeOf(sealed.pos).constructor.name === "Float64Array", "positions seal to Float64Array (f64 on purpose — graph parity)");
  assert.equal(sealed.pos.length, 120, "sealed length is the pushed length, not the capacity");
  assert.equal(sealed.pos[119], 39.25);
  assert.equal(Object.getPrototypeOf(sealed.idx).constructor.name, "Uint32Array", "indices seal to Uint32Array");
  assert.equal(sealed.idx.length, 5);
  assert.deepEqual(Array.from(sealed.idx), [0, 1, 2, 2, 3]);
  // And the real build hands those sealed buffers to the renderer: the fused
  // props mesh reaches createMesh as typed arrays, never a plain growable list.
  const typed = meshBufs.filter((b) => b && b.pos && b.pos.BYTES_PER_ELEMENT === 8 && b.idx && b.idx.BYTES_PER_ELEMENT === 4);
  assert.ok(typed.length >= 1, `no createMesh call received a sealed (Float64Array pos + Uint32Array idx) buffer out of ${meshBufs.length}`);
  assert.ok(typed.some((b) => b.pos.length > 3000), "the fused props buffer is a large sealed mesh, not a stray helper");
});

test("already-landed leftovers stay in the product path", () => {
  const props = read("js/track/scenery/build-props.js");
  assert.match(props, /\bMASS_CELL\s*=\s*\d+/, "the mass grid keeps a cell size");
  assert.match(props, /\bmassGridInsert\b/, "masses are inserted into the grid, not scanned linearly");
  const geom = shader("js/track/core/geom.js");
  assert.match(geom, /\(i\s*\+\s*1\)\s*\/\s*seg\s*\*\s*6\.2832/, "ring tables close with (i+1)/seg, never with an integer %seg wrap");
  // Angle wrap via %seg moves the last edge (6.2832 ≠ 2π). Integer %seg on
  // a ring-vertex table (addMountain) is the correct close and is allowed.
  assert.doesNotMatch(geom, /(?:a1|ring)\([^)]*%\s*seg/);
});

test("env-probe radial cull is 150 m without a toggle", () => {
  // GLX: BEHAVIOUR on the mock — the probe caps a no-cull frame at 150 m and
  // keeps a tighter main-camera cull, restoring the caller's value after.
  const h = bootGlx();
  const free = h.frame({ cullDist: 0 });
  h.GLX.envFaceBegin(0, [1, 2, 3], free);
  assert.equal(free.cullDist, 150, "a no-cull (0) main frame probes at 150 m");
  h.GLX.envFaceEnd(0);
  assert.equal(free.cullDist, 0, "envFaceEnd restores the main camera's cull");
  const tight = h.frame({ cullDist: 120 });
  h.GLX.envFaceBegin(1, [1, 2, 3], tight);
  assert.equal(tight.cullDist, 120, "a tighter main-camera cull (tier-3 fog) is kept, never widened to 150");
  h.GLX.envFaceEnd(1);
  assert.equal(tight.cullDist, 120);
  const glx = shader("js/render/glx/glx.js");
  assert.doesNotMatch(glx, /typeof PerfTry|PerfTry\.(on|defines|withWgslConsts)/);

  // game.js: the chunk-ribbon and probe gates are tier reads, not a toggle.
  const game = shader("js/game.js");
  // ...and chunkTerrain is TLX alone, at every tier (#14443).
  assert.match(game, /chunkRibbons:\s*PerfGov\.tier\(\)\s*<\s*3,\s*chunkTerrain:\s*gfx\?\.chunkedTrackCoords\s*===\s*false/);
  assert.doesNotMatch(game, /envCull|PerfTry/);
  assert.match(game, /drawWorldMeshes\(frame,\s*night,\s*wet,\s*_floodEmit,\s*true\)/,
    "probe face passes envProbe so drawWorldMeshes can skip city/chunked");

  // WGX / TLX: the same 150 m cap, read from source (no shared mock-device
  // harness in this file; the WGX one lives in webgpu-lifecycle.test.mjs).
  const wgx = shader("js/render/webgpu/wgx.js");
  assert.match(wgx, /\bENV_CULL_M\s*=\s*150\b/);
  assert.match(wgx, /cullDist\s*=\s*\w+\s*>\s*0\s*\?\s*Math\.min\(\s*\w+\s*,\s*ENV_CULL_M\s*\)\s*:\s*ENV_CULL_M/, "WGX probe caps at 150 m and keeps a tighter cull");
  assert.doesNotMatch(wgx, /_perfWgsl|typeof PerfTry|PerfTry\.(on|defines|withWgslConsts)/);
  const tlx = shader("js/render/three/tlx.js");
  assert.match(tlx, /\bENV_CULL_M\s*=\s*InstCells\.ENV_CULL_M\b/, "TLX reads the shared 150 m cap (#9283 m2; glx-tlx-cull-glow pins the value)");
  assert.match(tlx, /cullDist\s*=\s*_envSvCull\s*>\s*0\s*\?\s*Math\.min\(\s*_envSvCull\s*,\s*ENV_CULL_M\s*\)\s*:\s*ENV_CULL_M/);
  assert.match(tlx, /if\s*\(\s*rec\.chunked\s*\)\s*\{/, "the probe face still walks the drawList for chunked recs");
  assert.match(tlx, /if\s*\(\s*rec\.chunked\s*\)[\s\S]{0,280}?continue/, "hardware probe skips chunked recs (city/road/terrain)");
  assert.match(tlx, /function\s+_restoreEnvFrame\s*\(/);
  assert.doesNotMatch(tlx, /typeof PerfTry|PerfTry\.(on|defines|withWgslConsts)/);
});

test("GLSL / WGSL / TSL keep only the gated ON path", () => {
  const post = shader("js/render/glx/shaders/glsl-post.js");
  const lit = shader("js/render/glx/shaders/glsl-lit.js");
  assert.doesNotMatch(post, /#ifdef OPT_FLAREGATE|#else/);
  assert.match(post, /sunVis\s*=\s*\(\s*uFlareStr\s*>\s*0\.0\s*&&\s*uSunUV\.x\s*>=\s*0\.0/);
  assert.doesNotMatch(lit, /#ifdef OPT_LAMPFOGGATE/);
  assert.match(lit, /if\s*\(\s*uLampFog\s*>\s*0\.0\s*\)/);

  const chunks = shader("js/render/webgpu/wgsl-chunks.js");
  const wgslPost = shader("js/render/webgpu/wgsl-post.js");
  assert.doesNotMatch(chunks, /OPT_LAMPFOGGATE/);
  assert.match(chunks, /if\s*\(\s*F\.params8\.x\s*>\s*0\.0\s*\)/);
  assert.doesNotMatch(wgslPost, /OPT_FLAREGATE/);
  assert.match(wgslPost, /flareStr\s*>\s*0\.0\s*&&\s*sunUV\.x\s*>=\s*0\.0/);

  const tslLit = shader("js/render/three/tsl-lit.js");
  const tslPost = shader("js/render/three/tsl-post.js");
  assert.match(tslLit, /If\(\s*U\.lampFog\.greaterThan\(\s*0\.0\s*\)/);
  assert.doesNotMatch(tslLit, /lampFogGate|PerfTry/);
  assert.match(tslPost, /If\(\s*C\.flareStr\.greaterThan\(\s*0\.0\s*\)/);
  assert.doesNotMatch(tslPost, /flareGate|PerfTry/);
});

test("SETTINGS still has GRAPHICS: HIGH and a door-index stack", () => {
  const html = read("index.html");
  // Mount point in the GRAPHICS › RENDERER fold: GfxQuality.replaceChilds this
  // with SettingRow at init. The live label is `GRAPHICS: ${preset}` in
  // js/perf/quality-preset.js — HIGH remains the desktop default preset.
  assert.match(html, /id="pm-gfx"[^>]*>GRAPHICS: HIGH/);
  assert.doesNotMatch(html, /GRAPHICS: STANDARD/);
  const gfx = read("js/perf/quality-preset.js");
  assert.match(gfx, /return `GRAPHICS: \$\{current\(\)\.label\}`/);
  assert.match(gfx, /\{ id: "high",\s+label: "HIGH"/);
  assert.match(gfx, /SettingRow\.build\("pm-gfx", "GRAPHICS"/);
  for (const id of ["pm-open-controls", "pm-open-display", "pm-advanced", "pm-lighting"]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  const nav = read("js/ui/settings-tabs.js");
  assert.match(nav, /controls: Object\.freeze\(\{[\s\S]*?door: \(\) => document\.getElementById\("pm-open-controls"\)/);
  assert.match(nav, /Object\.entries\(routes\).*route\.door\(\)/);
  assert.match(nav, /for \(const \[id, door\] of Object\.entries\(doors\)\) if \(door\) door\.onclick = \(\) => \{/);
  // Exercise the door callback and BACK rather than pinning the shape of the
  // shared entry function, which also serves contextual Settings cross-links.
  const dom = makeDom(), selected = [];
  const sb = { document: dom.document, window: {}, Log: { info() {}, warn() {} } };
  loadDom(sb);
  vm.runInNewContext(nav.replace(/^const SettingsNav/m, "var SettingsNav"), sb, { filename: absSrc("js/ui/settings-tabs.js") });
  const navigation = sb.SettingsNav.create(null, id => selected.push(id));
  const door = dom.byId("pm-open-controls");
  door.onclick();
  assert.equal(navigation.current(), "controls");
  assert.deepEqual(selected, ["controls"]);
  assert.equal(navigation.back(), false);
  assert.equal(navigation.current(), "home");
  assert.equal(dom.document.activeElement, door);
  assert.doesNotMatch(html, /id="pm-category-tabs"|id="pm-tab-more"|id="pm-panel-more"/);
  const rules = cssRules(readCssSource("css/components.css"));
  assert.ok(ruleFor(rules, /^\.balanced-row\s*>\s*:not\(\[hidden\]\)$/), "the balanced-row child rule exists");
  // Scoped to the settings TAB strip: Appearance's accent swatches are also a
  // four-column grid (two even rows of four pills), which is not a tab row.
  assert.ok(!rules.some((r) => /tab/i.test(r.selector) && r.decls.get("grid-template-columns") === "repeat(4, minmax(0, 1fr))"),
    "no four-column tab grid — the PERF tab's column is gone");
});

test("sun GGX and clearcoat skip backfaces on all three backends", () => {
  // specCol is * litNoL (= NoL * …); ccCol is * NoLg. A backface paid two
  // GGX evals for 0. Same shape as the lamp NoLl gate already in the tree.
  const lit = shader("js/render/glx/shaders/glsl-lit.js");
  assert.match(lit, /if\s*\(\s*keySpecNoL\s*>\s*0\.0\s*\)\s*\{\s*float\s+keySpecNoH\s*=\s*max\(dot\(N, H\), 0\.0\);[\s\S]{0,120}?float\s+D\s*=\s*D_GGX/);
  assert.match(lit, /NoLg\s*=\s*max\(\s*dot\(\s*Ngeo\s*,\s*L\s*\)\s*,\s*0\.0\s*\);[\s\S]{0,300}?if\s*\(\s*NoLg\s*>\s*0\.0\s*\)/);
  const chunks = shader("js/render/webgpu/wgsl-chunks.js");
  assert.match(chunks, /if\s*\(\s*NoL\s*>\s*0\.0\s*\)\s*\{\s*let\s+Dg\s*=\s*D_GGX/);
  assert.match(chunks, /NoLg\s*=\s*max\(\s*dot\(\s*Ngeo\s*,\s*L\s*\)\s*,\s*0\.0\s*\);[\s\S]{0,300}?if\s*\(\s*NoLg\s*>\s*0\.0\s*\)/);
  const tsl = shader("js/render/three/tsl-lit.js");
  assert.match(tsl, /If\(\s*keySpecNoL\.greaterThan\(\s*0\.0\s*\)\s*,/);   // the sun spec gate reads the final N (#7672), as GLX
  assert.match(tsl, /If\(\s*NoLg\.greaterThan\(\s*0\.0\s*\)\s*,/);
});

test("composite skips dummy SSAO / bloom / godray fetches", () => {
  const post = shader("js/render/glx/shaders/glsl-post.js");
  assert.match(post, /uniform\s+float\s+uHaveGodray\b/);
  assert.match(post, /aoV\s*=\s*1\.0;\s*if\s*\(\s*uAOTexel\.x\s*>\s*0\.0\s*\)/);
  assert.doesNotMatch(post, /else\s+aoV\s*=\s*texture\(\s*uSSAO/);
  assert.match(post, /if\s*\(\s*uHaveGodray\s*>\s*0\.5\s*\)\s*c\s*\+=\s*texture\(\s*uGodray/);
  assert.match(post, /if\s*\(\s*uBloomAmt\s*>\s*0\.001\s*\)\s*\{\s*bloomSample\s*=\s*texture\(\s*uBloom/);
  assert.match(post, /if\s*\(\s*uSunShaft\s*>\s*0\.0\s*&&\s*uBloomAmt\s*>\s*0\.001\s*\)/);

  // GLX present(): BEHAVIOUR on the mock. The MSAA depth resolve is skipped
  // only when NOTHING will read depth; an OMITTED carReflect is the 0.05 tuner
  // default and so still counts as SSR-on (that omission once skipped the blit
  // on a dry night with AO/godray/flare off). uHaveGodray rides the cache.
  const h = bootGlx();
  // The omitted-knob default comes from the registry (PostCommon.knob ->
  // LightKnobs.TUNE_DEFS). knobs.js loads AFTER glx.js in the manifest (it
  // reads GLX.isMobile at eval), so the GLX-only mock never has it: run it in.
  vm.runInContext(read("js/lighting/knobs.js").replace(/^const\b/gm, "var"), h.sandbox, { filename: absSrc("js/lighting/knobs.js") });
  const blitMask = (frame, opts) => {
    h.GLX.begin(frame); h.reset(); h.GLX.present(opts);
    const blit = h.calls.find((c) => c[0] === "blitFramebuffer");
    assert.ok(blit, "the MSAA resolve blit ran");
    return blit[1][8];
  };
  const C = h.gl.COLOR_BUFFER_BIT, D = h.gl.DEPTH_BUFFER_BIT;   // minted on first access
  const night = h.frame({ sunDir: [0, -1, 0] });   // sun down: no flare pre-check
  assert.equal(blitMask(night, {}), C | D, "omitted carReflect = 0.05 default → SSR marches → depth is resolved");
  assert.equal(blitMask(night, { carReflect: 0, reflect: 0 }), C, "AO/godray/SSR/flare all off → colour-only resolve");
  assert.equal(blitMask(night, { carReflect: 0, reflect: 0, ssao: 0.5 }), C | D, "SSAO reads depth");
  assert.equal(blitMask(night, { carReflect: 0, reflect: 0.4 }), C | D, "road SSR reads depth");
  assert.equal(h.count("uniform1f", (a) => a[0].name === "uHaveGodray" && a[1] === 0), 0,
    "uHaveGodray goes through the redundancy cache — an unchanged 0 is not re-uploaded");

  const wgsl = shader("js/render/webgpu/wgsl-post.js");
  assert.match(wgsl, /fn\s+ssaoViewPosFromD\s*\(/);
  assert.match(wgsl, /if\s*\(\s*bloomAmt\s*>\s*0\.001\s*\)\s*\{\s*bloomSample\s*=\s*textureSampleLevel\(\s*bloomTex/);
  assert.match(wgsl, /if\s*\(\s*U\.lift\.w\s*>\s*0\.5\s*\)\s*\{\s*c\s*=\s*c\s*\+\s*textureSampleLevel\(\s*godrayTex/);

  const wgx = shader("js/render/webgpu/wgx.js");
  assert.match(wgx, /_needDepth\s*=\s*_haveAOEarly\s*\|\|\s*_haveGREarly\s*\|\|\s*_ssrEarly\s*\|\|\s*_flareEarly/);
  assert.match(wgx, /if\s*\(\s*_needDepth\s*&&\s*_passSamples\s*>\s*1\s*&&\s*pDepthResolve/);
  // The omitted-carReflect default is the TUNE_DEFS def (0.05) via PostCommon.knob.
  assert.match(wgx, /_carReflEarly\s*=\s*o\.carReflect\s*!=\s*null\s*\?\s*o\.carReflect[\s\S]{0,120}?:\s*PostCommon\.knob\(o\.tune, "carReflect"\)/, "WGX omitted carReflect is the tuner default");
  // Road SSR gates on po.reflect alone (game.js sheds it), so a dry-night sheen marches as on GLX/TLX.
  assert.match(wgx, /_ssrEarly = !!\(frameHaveProj && _ssrReady && \(\s*_ssrStrEarly\s*>\s*0\.001\s*\|\|\s*_carReflEarly\s*>\s*0\.001\)\)/);
  assert.match(wgx, /\(_ssrStr\s*>\s*0\.001\s*\|\|\s*_carRefl\s*>\s*0\.001\)\)/);
  assert.doesNotMatch(wgx, /_wetEarly|_wet\s*>\s*0\.01\s*&&\s*_ssrStr/, "no wetness-only road gate on WGX");
  // Skipped SSAO / bloom / godray no longer pay a dummy clear.
  assert.doesNotMatch(wgx, /_clearTarget\(\s*(?:godrayView|ssaoView|bloomLv)/);

  const tslPost = shader("js/render/three/tsl-post.js");
  assert.match(tslPost, /haveGodray:\s*uniform\(\s*0\s*\)/);
  assert.match(tslPost, /If\(\s*C\.haveGodray\.greaterThan\(\s*0\.5\s*\)/);
  assert.match(tslPost, /If\(\s*C\.bloomAmt\.greaterThan\(\s*0\.001\s*\)/);
  assert.match(tslPost, /If\(\s*C\.sunShaft\.greaterThan\(\s*0\.0\s*\)\.and\(\s*C\.bloomAmt\.greaterThan\(\s*0\.001\s*\)\s*\)/);
  assert.match(shader("js/render/three/tlx-post.js"), /C\.haveGodray\.value\s*=\s*haveGR\s*\?\s*1\s*:\s*0/);
});

test("SSAO reconstructs the centre from one depth sample", () => {
  const post = shader("js/render/glx/shaders/glsl-post.js");
  assert.match(post, /vec3\s+viewPosD\s*\(\s*vec2\s+uv\s*,\s*float\s+d\s*\)/);
  assert.match(post, /vec3\s+P\s*=\s*viewPosD\(\s*vLogUV\s*,\s*d\s*\);/);
  // The 1-arg wrapper stays for contact-shadow sample sites (no overload in ES 3.00).
  assert.match(post, /vec3\s+viewPos\s*\(\s*vec2\s+uv\s*\)\s*\{\s*return\s+viewPosD\(\s*uv\s*,\s*texture\(\s*uDepth\s*,\s*uv\s*\*\s*uUVScale\s*\)\.r\s*\);\s*\}/);
  const wgsl = shader("js/render/webgpu/wgsl-post.js");
  assert.match(wgsl, /dCentre\s*=\s*ssaoDepth\(\s*in\.uv\s*\);\s*let\s+P\s*=\s*ssaoViewPosFromD\(\s*in\.uv\s*,\s*dCentre\s*\)/);
  const tsl = shader("js/render/three/tsl-post.js");
  assert.match(tsl, /ssaoViewPosFromD\s*=\s*\(\s*uvGl\s*,\s*d\s*\)\s*=>/);
  assert.match(tsl, /P0\s*=\s*vec3\(\s*ssaoViewPosFromD\(\s*vUV\s*,\s*d\s*\)\s*\)\.toVar\(\)/);
});

test("frustum-plane helpers are exported by GLX and TLX for the car cull", () => {
  const h = bootGlx();
  const planes = h.GLX.makeFrustumPlanes(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), null);
  assert.equal(planes.length, 6, "GLX.makeFrustumPlanes returns the six planes game.js tests the 8 m sphere against");
  for (const p of planes) assert.ok(p.length >= 4 && Number.isFinite(p[3]), "each plane is (nx, ny, nz, d)");
  const out = Array.from({ length: 6 }, () => [0, 0, 0, 0]);
  assert.equal(h.GLX.makeFrustumPlanes(new Float32Array(16).fill(0.5), out), out, "a preallocated `out` is filled in place and returned (no per-frame allocation)");
  assert.ok(out.some((p) => p[3] !== 0), "the planes were written into `out`");
  const tlx = shader("js/render/three/tlx.js");
  assert.match(tlx, /makeFrustumPlanes\s*\(\s*viewProj\s*,\s*out\s*\)\s*\{\s*return\s+TLXShaders\.makeFrustumPlanes\(\s*viewProj\s*,\s*out\s*\)/);
});

test("fog stack skips pow/exp when density and mist are off", () => {
  // fd==0 → f==0 → mix is identity. Setup preview / carview / tuner-zero
  // used to still pay two sunAmt pows + tint + exp. Mist keeps its own
  // gate so a density-0 + mist-on tuner frame still tints.
  const lit = shader("js/render/glx/shaders/glsl-lit.js");
  assert.match(lit, /if\s*\(\s*uFogDensity\s*>\s*0\.0\s*\|\|\s*uGroundMist\s*>\s*0\.001\s*\)/);
  assert.match(lit, /if\s*\(\s*uFogDensity\s*>\s*0\.0\s*\)\s*\{\s*float\s+heightAtten/);
  // The sun powers live INSIDE the gate. They were pow(sunAmt, 4.0) /
  // pow(sunAmt, 16.0); since 2026-09-02 they are the exact multiplies
  // sunAmt4 / sunAmt16 (renderer audit, GLX 10) — still gated, still skipped
  // when the density is 0.
  assert.match(lit, /if\s*\(\s*uFogDensity\s*>\s*0\.0\s*\)\s*\{[\s\S]*?sunAmt4\s*=\s*sunAmt2\s*\*\s*sunAmt2[\s\S]*?sunAmt16\s*\*=\s*sunAmt16/);
  assert.doesNotMatch(lit, /pow\(\s*sunAmt\s*,\s*(4|16)\.0\s*\)/, "the integer sun powers are multiplies now, not pow()");
  const chunks = shader("js/render/webgpu/wgsl-chunks.js");
  assert.match(chunks, /if\s*\(\s*fogDensity\s*>\s*0\.0\s*\|\|\s*mistK\s*>\s*0\.001\s*\)/);
  assert.match(chunks, /if\s*\(\s*fogDensity\s*>\s*0\.0\s*\)\s*\{[\s\S]*?pow\(\s*sunAmt\s*,\s*4\.0\s*\)/);
  const tsl = shader("js/render/three/tsl-lit.js");
  assert.match(tsl, /If\(\s*U\.fogDensity\.greaterThan\(\s*0\.0\s*\)\.or\(\s*U\.groundMist\.greaterThan\(\s*0\.001\s*\)\s*\)/);
  assert.match(tsl, /If\(\s*U\.fogDensity\.greaterThan\(\s*0\.0\s*\)\s*,/);
});

test("the fog's eye distance is measured per FRAGMENT on all three backends", () => {
  // GLX carried it as a VERTEX varying, and an interpolated length is a
  // weighted average of the corners' lengths: the 4-vertex ground floor
  // (mesh.js buildFloor, corners >= 1400 m out) read >= 1400 m everywhere, so
  // fog and ground mist painted it >= 44 % fog colour 150 m from the car on a
  // clear day and 100 % at night or in the wet. TLX and WGX measure per
  // fragment; every other GLX distance fade now does too, as theirs do.
  const lit = shader("js/render/glx/shaders/glsl-lit.js");
  const vs = lit.slice(0, lit.indexOf("const LIT_FS")), fs = lit.slice(lit.indexOf("const LIT_FS"));
  assert.ok(vs.length > 1000 && fs.length > 1000, "LIT_VS / LIT_FS split moved");
  assert.doesNotMatch(vs, /\bvDist\b/, "LIT_VS must not hand the eye distance down as a varying");
  assert.doesNotMatch(fs, /\bin\s+float\s+vDist\b/, "LIT_FS must not read an interpolated eye distance");
  assert.match(fs, /void main\(\)\s*\{\s*float vDist = length\(vWorldPos - uEye\);/, "LIT_FS measures it per fragment, first thing in main()");
  assert.match(fs, /float fd = vDist \* uFogDensity \* heightAtten;/, "the height fog reads it");
  assert.match(fs, /float dRamp = clamp\(\(vDist - 8\.0\) \/ 45\.0, 0\.0, 1\.0\);/, "…and the ground mist");
  assert.match(shader("js/render/three/tsl-lit.js"), /const vd = length\(wp\.sub\(cameraPosition\)\)\.toVar\(\);/, "TLX: per fragment");
  assert.match(shader("js/render/three/tsl-lit.js"), /const wp = vec3\(positionWorld\)\.toVar\(\);/, "TLX: from the interpolated world position");
  assert.match(shader("js/render/webgpu/wgsl-chunks.js"), /let vDist = length\(in\.wpos - F\.eye\.xyz\);/, "WGX: per fragment");
});

test("window sun flash skips pow(_,22) when wet or the knobs are off", () => {
  // Term is * (1-wetSheen)*uWindowSunFlash*uKeyMul. Wet road forces
  // envBlend high then multiplies the flash by 0.
  const lit = shader("js/render/glx/shaders/glsl-lit.js");
  assert.match(lit, /if\s*\(\s*\(\s*1\.0\s*-\s*wetSheen\s*\)\s*\*\s*uWindowSunFlash\s*\*\s*uKeyMul\s*>\s*0\.001\s*\)\s*\{[\s\S]{0,300}?pow\(\s*max\(\s*envSunAlign\s*,\s*1e-4\s*\)\s*,\s*22\.0\s*\)/);
  const chunks = shader("js/render/webgpu/wgsl-chunks.js");
  assert.match(chunks, /if\s*\(\s*\(\s*1\.0\s*-\s*wetSheen\s*\)\s*\*\s*F\.params9\.z\s*\*\s*keyMul\s*>\s*0\.001\s*\)\s*\{[\s\S]{0,300}?pow\(\s*max\(\s*envSunAlign\s*,\s*1e-4\s*\)\s*,\s*22\.0\s*\)/);
  const tsl = shader("js/render/three/tsl-lit.js");
  assert.match(tsl, /If\(\s*wetSheen\.oneMinus\(\)\.mul\(\s*U\.windowSunFlash\s*\)\.mul\(\s*U\.keyMul\s*\)\.greaterThan\(\s*0\.001\s*\)/);
});

test("sky sunset-band guards admit low solar keys but reject high sun and every night moon key", () => {
  // Evaluate the actual enclosing production predicate, not a mirrored gate.
  // GLSL/WGSL scalar comparisons are also valid JS; TSL needs only two scalar
  // node operations here. This does not execute the rest of the sky shader.
  const scalar = (value) => ({ value,
    lessThan: (other) => scalar(value < other),
    and: (other) => scalar(value && other.value),
  });
  for (const file of ["js/render/glx/shaders/glsl-sky.js", "js/render/webgpu/wgsl-chunks.js", "js/render/three/tsl-sky.js"]) {
    const source = shader(file), band = source.indexOf("goldenAmt");
    assert.ok(band >= 0, file + ": sunset band exists");
    const guards = [...source.slice(0, band).matchAll(/\b(if|If)\s*\(/g)];
    const guard = guards.at(-1);
    assert.ok(guard, file + ": sunset band has an enclosing guard");
    const start = guard.index + guard[0].length;
    let end = start, depth = 1;
    for (; end < source.length && depth; end++) {
      if (source[end] === "(") depth++;
      if (source[end] === ")") depth--;
    }
    assert.equal(depth, 0, file + ": balanced guard expression");
    const tsl = guard[1] === "If";
    const expression = source.slice(start, end - 1).replace(/,\s*\(\)\s*=>[\s\S]*$/, "");
    const permits = (nightSky, sunE) => {
      const result = vm.runInNewContext(expression, tsl
        ? { D: { nightSky: scalar(nightSky) }, sunE: scalar(sunE) }
        : { nightSky, sunE }, { filename: absSrc(file) });
      return tsl ? result.value : result;
    };
    for (const sunE of [0, 0.15, 0.719999]) assert.equal(permits(0, sunE), true, file + ": low solar key");
    for (const sunE of [0.72, 0.95, 1]) assert.equal(permits(0, sunE), false, file + ": high solar key");
    for (const sunE of [0, 0.15, 0.719999, 0.72, 1]) assert.equal(permits(1, sunE), false, file + ": moon key cannot create sunset bands");
  }
});

test("WGX composite godray fetch is gated on lift.w haveGR", () => {
  // lift.w is the only spare CompositeU float after SSR remul. Keep
  // `let ssrWet = U.lift.w` so Dawn still compiles a leftover use. The
  // producer side (lift.w = haveGR, 0 with no godray) is pinned as BEHAVIOUR
  // by webgpu-lifecycle.test.mjs ("lift.w is haveGR — harness present() has
  // no godray"), so it is not repeated as source text here.
  const post = shader("js/render/webgpu/wgsl-post.js");
  assert.match(post, /let\s+ssrWet\s*=\s*U\.lift\.w/);
  assert.match(post, /if\s*\(\s*U\.lift\.w\s*>\s*0\.5\s*\)\s*\{\s*c\s*=\s*c\s*\+\s*textureSampleLevel\(\s*godrayTex/);
  assert.equal((post.match(/textureSampleLevel\(\s*godrayTex/g) || []).length, 1,
    "godray fetch must exist exactly once, inside the haveGR gate");
  assert.doesNotMatch(shader("js/render/webgpu/wgx.js"), /_clearTarget\(/);
});

test("sky twilight cloud wash skips pow(sd,2.5) when twilight is 0", () => {
  // twilight = smoothstep(0.02,0.22,sunE)*(1-dayGate)*(1-nightSky).
  // Identically 0 on default day (~0.95) and night. Default cloud is 0.4
  // so the cloud block is live — the pow was * 0. WGSL has no twilight wash.
  assert.match(shader("js/render/glx/shaders/glsl-sky.js"), /if\s*\(\s*twilight\s*>\s*0\.001\s*\)\s*\{\s*lit\s*\+=\s*uSunColor\s*\*\s*pow\(\s*sd\s*,\s*2\.5\s*\)\s*\*\s*twilight/);
  assert.match(shader("js/render/three/tsl-sky.js"), /If\(\s*twilight\.greaterThan\(\s*0\.001\s*\)\s*,\s*\(\)\s*=>\s*\{[\s\S]{0,300}?pow\(\s*sd\s*,\s*2\.5\s*\)/);
});

test("godray sun HG and TSL sun-half skip when shaft strength is 0", () => {
  // Night haveGR is lampVol with uStr=0. GLSL/WGSL already gated the
  // 16-step sun march; TSL did not. HG sqrt's only consumer is * uStr.
  const post = shader("js/render/glx/shaders/glsl-post.js");
  assert.match(post, /if\s*\(\s*uStr\s*>\s*0\.0\s*\)\s*\{\s*float\s+hSun/);
  assert.match(post, /vec3\s+sunTerm\s*=\s*vec3\(\s*0\.0\s*\);\s*if\s*\(\s*uStr\s*>\s*0\.0\s*\)\s*\{/);
  assert.match(post, /outColor\s*=\s*vec4\(\s*sunTerm\s*\+\s*lampAccum\s*,\s*1\.0\s*\)/);
  const wgsl = shader("js/render/webgpu/wgsl-post.js");
  assert.match(wgsl, /var\s+sunTerm\s*=\s*vec3<f32>\(\s*0\.0\s*\);\s*if\s*\(\s*uStr\s*>\s*0\.0\s*\)\s*\{/);
  assert.match(wgsl, /return\s+vec4<f32>\(\s*sunTerm\s*\+\s*lampAccum\s*,\s*1\.0\s*\)/);
  const tsl = shader("js/render/three/tsl-post.js");
  assert.match(tsl, /If\(\s*grU\.str\.greaterThan\(\s*0\.0\s*\)\s*,\s*\(\)\s*=>\s*\{[\s\S]*?gCloud\(\s*p\s*\)/);
  assert.match(tsl, /If\(\s*grU\.lampStr\.greaterThan\(\s*0\.0\s*\)[\s\S]*?hLamp\s*=\s*exp/);
  assert.match(tsl, /If\(\s*grU\.str\.greaterThan\(\s*0\.0\s*\)\s*,\s*\(\)\s*=>\s*\{[\s\S]*?hgAniso/);
});

test("TSL heat-haze tests the plume before the scene-tag fetch", () => {
  const tsl = shader("js/render/three/tsl-post.js");
  assert.match(tsl, /hm\s*=\s*exp\(\s*dot\(\s*hd\s*,\s*hd\s*\)\.mul\(\s*-70\.0\s*\)\s*\)[\s\S]{0,120}?If\(\s*hm\.greaterThan\(\s*0\.003\s*\)[\s\S]{0,200}?tagT\.sample/);
  assert.doesNotMatch(tsl, /tagT\.sample\(\s*TL\(\s*vUV\s*\)\s*\)[\s\S]{0,200}?dot\(\s*hd\s*,\s*hd\s*\)/);
});

test("WGX SSR pass omitted carReflect is the 0.05 tuner default", () => {
  // leftover-2 armed _ssrEarly / gain.w at 0.05 but the march still
  // defaulted to 0 — HIGH dry paid the depth resolve then skipped the
  // pass, and COMPOSITE fetched a target that never ran. Both reads of
  // the option must share the default; the GLX twin of this rule is the
  // blit-mask behaviour test above.
  const wgx = shader("js/render/webgpu/wgx.js");
  // Both reads resolve the omitted knob through PostCommon.knob — the ONE
  // default source (TUNE_DEFS carReflect def, pinned at 0.05 here).
  const carReflectDef = tuneDefs().find((d) => d.id === "carReflect");
  assert.equal(carReflectDef && carReflectDef.def, 0.05, "TUNE_DEFS carReflect def is the 0.05 the SSR gate was tuned for");
  for (const [name, T] of [["_carRefl", "T"], ["_carReflEarly", "o\\.tune"]]) {
    assert.match(wgx, new RegExp(`${name}\\s*=\\s*o\\.carReflect\\s*!=\\s*null\\s*\\?\\s*o\\.carReflect[\\s\\S]{0,120}?:\\s*PostCommon\\.knob\\(${T}, "carReflect"\\)`),
      `${name} must default an omitted carReflect through PostCommon.knob`);
  }
});

test("env-probe holds after a full 6-face cycle until the player moves", () => {
  // Last in the shared-VM file: park() shoves AI cars back and would break the
  // frustum-cull test above. Pin tier 0 — a long suite can shed the producer
  // (tier≥1) and make begins look like a stuck hold. Drain → fresh cycle →
  // silence → teleport dirty.
  const gov = g.sandbox.PerfGov;
  gov.setUserTier(0); gov.setTierHold(true);
  g.apex.park(0.20, 0);
  for (let i = 0; i < 24; i++) pumpNames();
  g.apex.park(0.70, 0);
  let begins = 0;
  for (let i = 0; i < 8; i++) if (pumpNames().includes("envFaceBegin")) begins++;
  assert.equal(begins, 6, `fresh parked cycle is exactly 6 faces, got ${begins}`);
  let extra = 0;
  for (let j = 0; j < 10; j++) if (pumpNames().includes("envFaceBegin")) extra++;
  assert.equal(extra, 0, "held probe must not redraw faces while parked");
  g.apex.park(0.15, 0);
  let dirtyBegins = 0;
  for (let i = 0; i < 8; i++) if (pumpNames().includes("envFaceBegin")) dirtyBegins++;
  assert.ok(dirtyBegins >= 1, `move >4 m must break the hold (begins=${dirtyBegins})`);
  gov.setTierHold(false);
});

// visor-optics.test.mjs — the HELMET shield's eye-port and its lighting→visor mapping (js/fx/visor-optics.js),
// driven in a VM with DOM/canvas stubs. Visual-only module: these pin the GEOMETRY (a clear centre and a wide
// port on every aspect), the LIGHT MAPPING (additive terms proportional to the light in the scene, zero in the
// dark; sun and lamp glints projected through the camera so they slide with heading) and the GATES (helmet cam
// only, reflections OFF paints nothing, the port image is rebuilt only when size or tint change). A browser
// capture is the sign-off. Run: node --test tests/unit/visor-optics.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { gameSource } from "../helpers/game-source.mjs";

function ctx2d(calls) {
  const grad = { addColorStop() {} };
  return {
    globalAlpha: 1, globalCompositeOperation: "source-over", fillStyle: "", strokeStyle: "", lineWidth: 1,
    clearRect: () => { calls.clear++; }, fillRect() {}, fill() {}, stroke: () => { calls.stroke++; },
    setTransform(...args) { calls.transforms++; calls.transform = args; }, save() {}, restore() {}, translate() {}, scale() {}, beginPath() {}, arc: () => { calls.arc++; },
    moveTo() {}, lineTo() {}, closePath() {},
    createRadialGradient: () => { calls.gradients++; return grad; }, createLinearGradient: () => { calls.gradients++; return grad; },
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
  };
}

function load({ helmet = true, visor = "clear", reflections = "light", refraction = "off", beams = 1, style = "classic", quality = "auto", color = "neutral", intensity = "light", apex = null, win = { innerWidth: 844, innerHeight: 390 }, picker = undefined, search = "", G = undefined } = {}) {
  const calls = { transforms: 0, portWrites: 0, clear: 0, stroke: 0, arc: 0, gradients: 0, bendMaps: 0, inserted: null, props: {}, attrs: {} };
  const live = { visor, helmet, shape: "standard", style, quality };
  const game = { parentNode: { insertBefore: (n) => { calls.inserted = n; } }, nextSibling: null };
  const body = {
    hasAttribute: (k) => k === "data-helmet-cam" && live.helmet,
    setAttribute: (k, v) => { calls.attrs[k] = v; },
    removeAttribute: (k) => { delete calls.attrs[k]; },
    style: { setProperty: (k, v) => { if (k === "--visor-port") calls.portWrites++; calls.props[k] = v; }, removeProperty: (k) => { delete calls.props[k]; } },
    appendChild() {},
  };
  const document = {
    body,
    getElementById: (id) => (id === "game" ? game : null),
    createElement: () => ({ width: 300, height: 150, hidden: false, setAttribute() {}, getContext: () => ctx2d(calls), toDataURL: () => { calls.bendMaps++; return "data:,"; } }),
    createElementNS: () => ({ setAttribute() {}, appendChild() {}, style: {}, querySelectorAll: () => [] }),
  };
  class Path2D { constructor(d) { this.d = d; } }
  const listeners = [];
  const lens = { amber: "#503d20", neutral: "rgb(12, 12, 20)", ice: " #233b50 " }[color] || "";   // what css/helmet-visor.css resolves --visor-lens to
  const ctx = vm.createContext({
    Math, Float32Array, Uint8Array, Uint8ClampedArray, Object, Path2D, performance: { now: () => 0 },
    getComputedStyle: () => ({ getPropertyValue: (k) => (k === "--visor-lens" ? lens : "") }),
    document, window: { ...win, __apex: apex, location: { search } }, URLSearchParams, Date,
    CockpitOpts: { visor: () => live.visor, visorShape: () => live.shape, visorLightStyle: () => live.style, visorQuality: () => live.quality, visorReflections: () => reflections, visorRefraction: () => refraction, visorBeams: () => beams, visorColor: () => color, visorIntensity: () => intensity, onWheel: (fn) => listeners.push(fn) },
    GfxQuality: { current: () => "high" },
    ...(picker ? { RendererPicker: picker } : {}),
    ...(G ? { G } : {}),
  });
  seedLog(ctx);
  // The light model and port geometry load first (the LAZY_RACE_SESSION order, #9278 m2).
  for (const f of ["js/fx/visor-optics-light.js", "js/fx/visor-optics-port.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const V = vm.runInContext(read("js/fx/visor-optics.js") + ";VisorOptics", ctx, { filename: absSrc("js/fx/visor-optics.js") });
  // lightMap returns its POOLED map (the live tick reads it synchronously, #10661 F3); these tests keep several maps
  // at once, so the harness asks for a detached copy. `rawV` is the module as the live tick sees it.
  const detached = { ...V, lightMap: (scene, w, h, opts) => V.lightMap(scene, w, h, { detach: true, ...opts }) };
  return { V: detached, rawV: V, calls, listeners, live, ctx, win: ctx.window };
}

const DAY = { eye: [0, 1, 0], tgt: [0, 1, -10], fov: 62, sunDir: [0.3, 0.7, -0.65], sunColor: [1.1, 1.0, 0.9], exposure: 1, ambientSky: [0.5, 0.6, 0.8], lights: null, tailStart: 0, floodEmit: 0 };
const NIGHT = { ...DAY, sunDir: [0, -0.4, 0.9], sunColor: [0.02, 0.02, 0.03], ambientSky: [0.01, 0.01, 0.02] };
// One stride-15 lamp at (x, z), 10 m up, aimed down: [x,y,z, r,g,b, rad, dir, cosInner, cosOuter, bleed, vol, glare].
// The colour is the fixture's energy (track-lights.js ePhys sizes a flood in the thousands).
const lamp = (x, z, rgb = [12000, 11500, 10000]) => [x, 10, z, ...rgb, 40, 0, -1, 0, 0.9, 0.5, 0.1, 1, 1];

test("cached refraction stops on LOW, shedding and lifecycle exits, then recovers", () => {
  const arm = load({ apex: { visorScene: () => DAY }, refraction: "medium" });
  const { V, calls, ctx, live } = arm;
  let quality = "high", pressure = 0;
  ctx.GfxQuality.current = () => quality;
  ctx.GLX = { isMobile: true };
  ctx.PerfGov = { autoShed: () => pressure, lookPostShed: () => false };
  const active = () => calls.attrs["data-visor-bend-active"] === "1";
  V.tick(1 / 60, true, 0, false);
  assert.equal(active(), true);
  assert.equal(calls.bendMaps, 1);
  quality = "low";
  V.tick(0, true, 0, false);
  assert.equal(active(), false, "LOW disables an already-created CSS displacement map");
  quality = "high";
  V.tick(0, true, 0, false);
  assert.equal(active(), true);
  pressure = 2;
  V.tick(0, true, 0, false);
  assert.equal(active(), false);
  pressure = 0;
  for (const exit of [() => V.tick(0, false, 0, false), () => { live.helmet = false; V.tick(0, true, 0, false); }, () => { live.visor = "off"; V.tick(0, true, 0, false); }, () => V.clear()]) {
    live.helmet = true; live.visor = "clear";
    V.tick(0, true, 0, false);
    assert.equal(active(), true);
    exit();
    assert.equal(active(), false);
  }
  assert.equal(calls.bendMaps, 1, "recovery reuses the displacement map");
});

test("a bend canvas with no 2D context is tried once per size, not every tick (#11404)", () => {
  const { V, calls, ctx, win } = load({ apex: { visorScene: () => DAY }, refraction: "medium" });
  const make = ctx.document.createElement;
  let canvases = 0, noBendCtx = false;
  // The reflection canvas keeps its context; the bend map (asked for willReadFrequently) loses its own once
  // `noBendCtx` is set.
  ctx.document.createElement = (tag) => {
    if (tag === "canvas") canvases++;
    const el = make(tag), get = el.getContext;
    el.getContext = (kind, opts) => (noBendCtx && opts && opts.willReadFrequently ? null : get(kind, opts));
    return el;
  };
  const active = () => calls.attrs["data-visor-bend-active"] === "1";
  V.tick(1 / 60, true, 0, false);
  assert.deepEqual([canvases, calls.bendMaps, active(), V.stats().bend], [2, 1, true, "medium"], "reflection + bend canvas, bend on");
  // Resize with the context gone: the old map is dropped, the bend goes off, and nothing is retried.
  noBendCtx = true; win.innerWidth = 852; win.innerHeight = 393;
  for (let i = 0; i < 100; i++) V.tick(1 / 60, true, 0, false);
  assert.equal(canvases, 2, "100 ticks without a 2D context allocate no canvas");
  assert.deepEqual([calls.bendMaps, active(), V.stats().bend], [1, false, ""], "no map, no bend filter, stats say so");
});

test("paused visor setting edits repaint once without advancing the scene", () => {
  const { V, ctx, listeners } = load({ apex: { visorScene: () => DAY } });
  let beams = 1, reflections = "light";
  ctx.CockpitOpts.visorBeams = () => beams;
  ctx.CockpitOpts.visorReflections = () => reflections;
  V.tick(1 / 60, true, 0, false);
  let paints = V.stats().paints;
  for (const setting of ["visorBeams", "visorReflections"]) {
    if (setting === "visorBeams") beams = 2;
    else reflections = "strong";
    for (const notify of listeners) notify(setting);
    V.tick(0, true, 0, false);
    assert.equal(V.stats().paints, ++paints, `${setting} refreshes the paused preview`);
    V.tick(0, true, 0, false);
    assert.equal(V.stats().paints, paints, "an unchanged paused preview does not repaint");
  }
});

test("visor public surface drops the unused _reset test hook", () => {
  const { V } = load();
  assert.equal(V._reset, undefined, "VisorOptics._reset had zero callers — removed from the export");
  assert.equal(typeof V.sceneFromG, "function");
  assert.equal(typeof V.stats, "function");
});

test("visor port: a wide aperture with a clear centre on the phone, the desktop and a tall phone", () => {
  const { V } = load();
  for (const [w, h] of [[844, 390], [1920, 1080], [390, 844], [1280, 720]]) {
    const b = V.portBox(w, h);
    assert.ok(b.pw / b.ph >= 1.6, `${w}x${h}: the port is wide (${(b.pw / b.ph).toFixed(2)})`);
    assert.ok(b.pw >= w * 0.9, `${w}x${h}: the port spans the width`);
    assert.ok(b.x0 >= 0 && b.x1 <= w && b.y0 >= 0 && b.y1 <= h, `${w}x${h}: inside the viewport`);
    // The HUD's centre strip — the LCD, the timing row, the track ahead — stays inside the port: on a landscape
    // screen nearly the full height, on a tall phone a wide slot across the middle (a helmet, not a tall oval).
    if (w >= h) assert.ok(b.y0 < h * 0.2 && b.y1 > h * 0.78, `${w}x${h}: the centre column is clear (${b.y0.toFixed(0)}..${b.y1.toFixed(0)} of ${h})`);
    else assert.ok(b.y0 < h * 0.4 && b.y1 > h * 0.6, `${w}x${h}: a slot across the middle (${b.y0.toFixed(0)}..${b.y1.toFixed(0)} of ${h})`);
    const d = V.portPath(w, h);
    const legs = d.replace(/[-\d., ]+/g, "").split("");   // the command letters only: M, then the brow + corners + straight edges, then Z
    assert.deepEqual(legs, ["M", "C", "C", "L", "C", "L", "C", "L", "C", "Z"], "a brow, four rounded corners and three straight edges, closed");
    // The brow is near-straight: its two corner points sit within 8 % of the port height of each other and the apex.
    const nums = d.match(/-?[\d.]+/g).map(Number);
    assert.ok(Math.abs(nums[1] - nums[7]) < 1 && (nums[1] - nums[3]) < b.ph * 0.08, "the brow is a shallow arch, not a dome");
    assert.ok(V.portPath(w, h, 8) !== d, "an inset changes the outline");
  }
  const img = V.portImage(844, 390, { tint: [80, 61, 32], tintAlpha: 0.18 });
  assert.ok(img.startsWith('url("data:image/svg+xml,') && img.includes("fill-opacity='0.18'"), "the tint is baked into the port image");
  assert.ok(!V.portImage(844, 390).includes("rgb(80,61,32)"), "no tint for the clear visor");
});

test("changing the opening updates the bezel and refraction together while paused", () => {
  const { V, calls, live } = load({ refraction: "medium", reflections: "off" });
  for (const [w, h] of [[852, 393], [393, 852]]) {
    assert.ok(V.portBox(w, h, "slit").ph < V.portBox(w, h).ph);
    assert.ok(V.portBox(w, h).ph < V.portBox(w, h, "panoramic").ph);
  }
  for (const [i, shape] of ["standard", "slit", "panoramic", "rounded", "square", "standard"].entries()) {
    live.shape = shape;
    V.tick(0, true, 0, false);
    assert.equal(calls.props["--visor-port"], V.portImage(844, 390, { shape }));
    V.tick(0, true, 0, false);
    assert.equal(calls.bendMaps, i + 1);
  }
});

test("visor presets keep the reflection canvas and reuse the bezel and bend map while driving", () => {
  const { V, calls, live, listeners } = load({ apex: { visorScene: () => DAY }, refraction: "medium" });
  const outlines = new Set();
  for (const [i, shape] of ["standard", "rounded", "square"].entries()) {
    live.shape = shape;
    outlines.add(V.portPath(852, 393, 0, shape));
    V.tick(1 / 60, true, 0, false);
    for (const fn of listeners) fn("visorRain", "heavy");
    for (let frame = 0; frame < 120; frame++) V.tick(1 / 60, true, 0, false);
    assert.equal(calls.transforms, 1);
    assert.equal(calls.portWrites, i + 1);
    assert.equal(calls.bendMaps, i + 1);
  }
  assert.equal(outlines.size, 3);
});

test("visor mapping: nothing is added in the dark, and every term scales with the reflections level", () => {
  const { V } = load();
  const dark = V.lightMap(NIGHT, 844, 390, { level: 1 });
  assert.equal(dark.sun, null); assert.equal(dark.rim, null); assert.equal(dark.glints.length, 0);
  assert.ok(dark.haze < 0.01 && dark.fringe === 0, "no haze, no fringe without light");
  const day = V.lightMap(DAY, 844, 390, { level: 1, fringe: 1 });
  assert.ok(day.sun && day.sun.k > 0.1, "the sun glints by day");
  assert.ok(day.sun.y < 0 && day.sun.y >= -0.08 * 390, "a high sun glows from the top edge of the shield");
  assert.equal(day.ghost, null, "no ghost for a sun outside the frame");
  const far = V.lightMap({ ...DAY, sunDir: [0, 0.99, -0.14] }, 844, 390, { level: 1 });
  assert.equal(far.sun, null, "a sun 45°+ past the frame no longer reaches the inner shield");
  assert.ok(day.rim && day.rim.k > 0.01, "the rim catches the sun");
  assert.ok(day.haze > 0.02 && day.fringe > 0.05, "sky haze and a chromatic fringe exist by day");
  const strong = V.lightMap(DAY, 844, 390, { level: 1.5, fringe: 1 });
  assert.ok(strong.sun.k > day.sun.k && strong.rim.k > day.rim.k && strong.fringe > day.fringe, "STRONG adds more light");
  const off = V.lightMap(DAY, 844, 390, { level: 0 });
  assert.equal(off.sun, null); assert.equal(off.glints.length, 0);
  assert.ok(V.lightMap(DAY, 844, 390, { level: 1, fringe: 0 }).fringe === 0, "refraction OFF: no fringe");
});

test("visor mapping: the sun's glint sits where the sun is and slides across as the heading turns", () => {
  const { V } = load();
  const ahead = V.lightMap({ ...DAY, sunDir: [0, 0.5, -0.87] }, 844, 390, { level: 1 });
  assert.ok(Math.abs(ahead.sun.x - 422) < 1, "sun dead ahead: glint on the centre line");
  assert.ok(ahead.sun.y < 195, "a sun above the horizon glints above the centre");
  const right = V.lightMap({ ...DAY, sunDir: [0.5, 0.3, -0.81] }, 844, 390, { level: 1 });
  assert.ok(right.sun.x > 500, "sun to the right of the nose: glint to the right");
  assert.ok(right.ghost.x < 344, "its ghost mirrors through the centre");
  assert.ok(right.rim.dx > 0.5, "the rim sheen leans to the sun's side");
  // Turn the car to face the sun: the same world sun now projects to the centre.
  const turned = V.lightMap({ ...DAY, tgt: [5, 1, -7.1], sunDir: [0.5, 0.5, -0.71] }, 844, 390, { level: 1 });
  assert.ok(Math.abs(turned.sun.x - 422) < 20, `facing the sun recentres the glint (${turned.sun.x.toFixed(0)})`);
  const behind = V.lightMap({ ...DAY, sunDir: [0, 0.5, 0.87] }, 844, 390, { level: 1 });
  assert.equal(behind.sun, null, "a sun behind the eye has no glint…");
  assert.equal(behind.rim, null, "…and the helmet shell shades the rim from it (A·W46: it used to peak there)");
  const set = V.lightMap({ ...DAY, sunDir: [0, -0.2, -0.98] }, 844, 390, { level: 1 });
  assert.equal(set.sun, null); assert.equal(set.rim, null);
  // God rays only for a sun in the frame, anchored on its glint; none for the high sun that only glows at the rim.
  assert.ok(ahead.rays && ahead.rays.x === ahead.sun.x && ahead.rays.k > 0.05, "a sun in the frame streaks across the shield");
  assert.equal(V.lightMap(DAY, 844, 390, { level: 1 }).rays, null, "a sun past the frame edge has no rays");
});

test("visor sun rays and ghost fade beyond the frame without moving their source onto the rim", () => {
  const { V } = load();
  const at = (degrees) => {
    const a = degrees * Math.PI / 180;
    return V.lightMap({ ...DAY, sunDir: [0, Math.sin(a), -Math.cos(a)] }, 852, 393, { level: 1.6, beams: 2 });
  };
  const edge = at(31), justOutside = at(31.1), outside = at(35), gone = at(38);
  assert.ok(justOutside.rays && justOutside.ghost, "crossing the edge retains both effects");
  assert.ok(Math.abs(justOutside.rays.k - edge.rays.k) < 0.01, "no full-strength ray pop at the boundary");
  assert.ok(outside.rays.k < justOutside.rays.k && outside.ghost.k < justOutside.ghost.k, "both fade as the source leaves");
  assert.ok(outside.rays.y < outside.sun.y, "rays stay at the actual source beyond the clamped rim glow");
  assert.equal(outside.ghost.y, 393 - outside.rays.y, "ghost mirrors the actual source");
  assert.equal(gone.rays, null); assert.equal(gone.ghost, null);
});

test("visor sun-behind (A·W46): no glare from a sun behind the eye; lamps glint against the daylight they compete with", () => {
  const { V } = load();
  // sunFacing: the sun direction's forward component → how much of it reaches the shield.
  assert.equal(V.sunFacing(-1), 0, "sun straight behind: nothing");
  assert.equal(V.sunFacing(-0.5), 0, "~120° off the nose: nothing");
  assert.equal(V.sunFacing(0.2), 1); assert.equal(V.sunFacing(1), 1, "ahead and just past level: full");
  assert.ok(V.sunFacing(0) > 0.6 && V.sunFacing(0) < 0.8, "level with the eye: most of it (it rakes the shield)");
  for (let z = -1; z < 1; z += 0.05) assert.ok(V.sunFacing(z + 0.05) >= V.sunFacing(z), "monotonic in the forward component");
  // A low dusk sun (COTA's start straight at dusk, measured): behind → no rim, no glint; ahead → the shipped glint.
  const DUSK = { ...DAY, sunDir: [0, 0.094, -0.996], sunColor: [1.068, 0.618, 0.202], exposure: 1.03, ambientSky: [0.209, 0.246, 0.3] };
  for (const lv of [0.6, 1, 1.6]) {
    const behind = V.lightMap({ ...DUSK, sunDir: [0, 0.094, 0.996] }, 844, 390, { level: lv });
    assert.equal(behind.sun, null); assert.equal(behind.rays, null); assert.equal(behind.rim, null, `level ${lv}: no rim sheen from a sun behind`);
  }
  const ahead = V.lightMap(DUSK, 844, 390, { level: 1 });
  assert.ok(ahead.sun && ahead.sun.k > 1 && ahead.rays, "a low sun ahead still blinds: glint and rays kept");
  // lampAdapt: night keeps every lamp glint; a dusk sky dims them to about a third; brighter keeps falling.
  assert.equal(V.lampAdapt(0), 1); assert.equal(V.lampAdapt(0.14), 1, "night (moon key + sky ≈ 0.14) is untouched");
  assert.ok(V.lampAdapt(0.95) > 0.25 && V.lampAdapt(0.95) < 0.35, `dusk ≈ 0.3 (${V.lampAdapt(0.95).toFixed(2)})`);
  assert.ok(V.lampAdapt(1.5) < V.lampAdapt(0.95), "more daylight, fainter glints");
  // The same pit-lane lamps ahead: full glints at night, few and faint at dusk.
  const lamps = [...lamp(-3, -20, [400, 300, 200]), ...lamp(3, -25, [400, 300, 200]), ...lamp(0, -35, [400, 300, 200])];
  const night = V.lightMap({ ...NIGHT, lights: lamps }, 844, 390, { level: 1 });
  const dusk = V.lightMap({ ...DUSK, sunDir: [0, 0.094, 0.996], lights: lamps }, 844, 390, { level: 1 });
  assert.equal(night.glints.length, 3, "night: every lamp glints");
  const sum = (m) => m.glints.reduce((a, g) => a + g.k, 0);
  assert.ok(sum(dusk) < sum(night) * 0.4, `dusk: the lamps no longer flood the shield (${sum(dusk).toFixed(2)} vs ${sum(night).toFixed(2)})`);
});

test("visor mapping: a bright flood leaves a beam along its aim; BLOOM AMOUNT and LENS GLARE scale the halos", () => {
  const { V } = load();
  const L = new Float32Array(lamp(0, -40));                       // aimed straight down, 10 m up
  const m = V.lightMap({ ...NIGHT, lights: L }, 844, 390, { level: 1 });
  assert.ok(m.glints[0].beam && m.glints[0].beam.dy > 0.9, "the beam points down the screen, the way the fixture aims");
  const big = V.lightMap({ ...NIGHT, lights: L }, 844, 390, { level: 1, bloom: 2.5 });
  assert.ok(big.glints[0].r > m.glints[0].r, "more bloom: wider halos");
  const soft = new Float32Array(lamp(0, -40, [3000, 3000, 3000]));   // under the clamp, so the knob shows
  const glare = V.lightMap({ ...NIGHT, lights: soft }, 844, 390, { level: 1, glare: 0.3 });
  assert.ok(glare.glints[0].k > V.lightMap({ ...NIGHT, lights: soft }, 844, 390, { level: 1 }).glints[0].k, "more lens glare: brighter cores");
  assert.ok(m.glints[0].star && m.glints[0].star.len > m.glints[0].r * 2, "the brightest flood gets a star flare wider than its halo");
  const many = V.lightMap({ ...NIGHT, lights: new Float32Array(Array.from({ length: 6 }, (_, i) => lamp(i * 3 - 8, -40)).flat()) }, 844, 390, { level: 1 });
  assert.equal(many.glints.filter((g) => g.star).length, 3, "stars on the three brightest only");
  const dim = V.lightMap({ ...NIGHT, lights: new Float32Array(lamp(0, -40, [150, 150, 150])) }, 844, 390, { level: 1 });
  assert.ok(dim.glints.length === 0 || !dim.glints[0].beam, "a weak glint carries no beam");
});

test("visor lamps honor fixture halo and volume weights and keep bright-source controls distinct", () => {
  const { V } = load();
  const fixture = lamp(0, -24), fill = lamp(3, -24);
  fill[14] = 0;
  assert.equal(V.lightMap({ ...NIGHT, lights: fill }, 852, 393).glints.length, 0, "fixture-less fill produces no phantom glint");
  const map = (record, level = 1) => V.lightMap({ ...NIGHT, lights: record }, 852, 393, { level }).glints[0];
  const dimHalo = fixture.slice(); dimHalo[14] = 0.25;
  assert.ok(map(dimHalo).k < map(fixture).k, "the source halo weight affects brightness");
  const noVolume = fixture.slice(); noVolume[13] = 0;
  assert.equal(map(noVolume).beam, null, "a source without volumetric scattering has no aimed wedge");
  assert.ok(map(noVolume).star && map(noVolume).k === map(fixture).k, "visor diffraction and the core remain independent of volume");
  const weakVolume = fixture.slice(); weakVolume[13] = 0.25;
  assert.ok(map(weakVolume).beam.k < map(fixture).beam.k, "the fixture scattering weight scales its wedge");
  const strengths = [0.6, 1, 1.6].map((level) => map(fixture, level).k);
  assert.ok(strengths[0] < strengths[1] && strengths[1] < strengths[2], "a bright nearby lamp retains light, medium and strong settings");
  assert.ok(strengths[2] <= 1.2, "the strongest setting remains bounded");
});

test("visor beams: VISOR BEAMS scales the lamp beams, the sun's rays and the star flares, and OFF keeps the glints alone", () => {
  const { V } = load();
  const L = new Float32Array(lamp(0, -40));
  const med = V.lightMap({ ...NIGHT, lights: L }, 844, 390, { level: 1, beams: V.BEAMS.medium });
  const strong = V.lightMap({ ...NIGHT, lights: L }, 844, 390, { level: 1, beams: V.BEAMS.strong });
  const light = V.lightMap({ ...NIGHT, lights: L }, 844, 390, { level: 1, beams: V.BEAMS.light });
  const off = V.lightMap({ ...NIGHT, lights: L }, 844, 390, { level: 1, beams: V.BEAMS.off });
  assert.ok(strong.glints[0].beam.len > med.glints[0].beam.len && med.glints[0].beam.len > light.glints[0].beam.len, "STRONG > MEDIUM > LIGHT beam length");
  assert.ok(strong.glints[0].beam.k > med.glints[0].beam.k && strong.glints[0].star.k > med.glints[0].star.k, "STRONG: brighter beams and star flares");
  assert.equal(off.glints.length, med.glints.length, "OFF keeps every glint…");
  assert.equal(off.glints[0].beam, null); assert.equal(off.glints[0].star, null);
  assert.ok(Math.abs(off.glints[0].k - med.glints[0].k) < 1e-9 && off.glints[0].r === med.glints[0].r, "…at the same brightness and size: beams never touch the glints");
  const sunIn = { ...DAY, sunDir: [0, 0.5, -0.87] };
  assert.ok(V.lightMap(sunIn, 844, 390, { level: 1, beams: V.BEAMS.strong }).rays.len > V.lightMap(sunIn, 844, 390, { level: 1, beams: V.BEAMS.medium }).rays.len, "STRONG: longer god rays");
  assert.equal(V.lightMap(sunIn, 844, 390, { level: 1, beams: 0 }).rays, null, "OFF: no god rays, the sun's glint stays");
  assert.ok(V.lightMap(sunIn, 844, 390, { level: 1, beams: 0 }).sun.k > 0.1);
  assert.ok(V.lightMap(sunIn, 844, 390, { level: 1, beams: NaN }).rays, "a non-numeric level falls back to MEDIUM");
  // The tick reads the cockpit slider (a 0..2 factor): 0 still paints the glints (the layer is not the reflections
  // gate); a level word from an old URL or a stub maps through BEAMS; a slider drag never rebuilds the port image.
  const apex = { visorScene: () => ({ ...NIGHT, lights: L }) };
  const noBeams = load({ apex, beams: 0 });
  noBeams.V.tick(1 / 60, true, 0, false);
  assert.ok(noBeams.V.stats().paints === 1 && noBeams.V.stats().glints >= 1, "VISOR BEAMS 0 %: the glints still paint");
  const word = load({ apex, beams: "off" });
  word.V.tick(1 / 60, true, 0, false);
  assert.ok(word.V.stats().paints === 1 && word.V.stats().glints >= 1, "a level word still reads");
  const { V: live, calls, listeners } = load({ apex, beams: 2 });
  live.tick(1 / 60, true, 0, false);
  const port = calls.props["--visor-port"];
  for (const fn of listeners) fn("visorBeams", 1.5);
  live.tick(1 / 60, true, 0, false);
  assert.equal(calls.props["--visor-port"], port, "a beams change does not rebuild the port image…");
  assert.equal(live.stats().paints, 2, "…but repaints the light at once");
});

test("visor mapping: lamps glint where they project, the brightest first, capped and with tail-lights in their colour", () => {
  const { V } = load();
  const L = new Float32Array([...lamp(-6, -40), ...lamp(6, -40), ...lamp(0, 30), ...lamp(0, -120, [400, 400, 400]), ...lamp(0, -25, [9000, 600, 600])]);
  const m = V.lightMap({ ...NIGHT, lights: L }, 844, 390, { level: 1 });
  assert.ok(m.glints.length >= 3 && m.glints.length <= V.MAX_GLINTS, `glints: ${m.glints.length}`);
  assert.ok(m.glints.every((g) => g.x > -130 && g.x < 974), "every glint is on or just off the frame");
  const left = m.glints.find((g) => g.x < 400), rightG = m.glints.find((g) => g.x > 444);
  assert.ok(left && rightG, "the pair of lamps sits either side of the nose");
  for (let i = 1; i < m.glints.length; i++) assert.ok(m.glints[i - 1].k >= m.glints[i].k, "brightest first");
  const red = m.glints.find((g) => g.rgb[0] === 255 && g.rgb[1] < 40);
  assert.ok(red, "a tail-light glints red");
  assert.ok(!m.glints.some((g) => g.y > 390), "a lamp behind the eye never glints (nothing projects below the frame)");
  assert.ok(m.glints[0].k > 0.3 && m.glints[0].k <= 1.2, `a flood 40 m out is a clear glint (${m.glints[0].k.toFixed(2)})`);
  const dim = V.lightMap({ ...NIGHT, lights: new Float32Array(lamp(0, -120, [400, 400, 400])) }, 844, 390, { level: 1 });
  assert.equal(dim.glints.length, 0, "a weak fixture 120 m out adds nothing");
  // The nearer lamp smears wider; a far dim one is dropped or a pinprick.
  assert.ok(red.r >= m.glints[m.glints.length - 1].r, "near lamps smear wider than far ones");
  const many = new Float32Array(Array.from({ length: 20 }, (_, i) => lamp(i - 10, -30 - i * 4)).flat());
  assert.equal(V.lightMap({ ...NIGHT, lights: many }, 844, 390, { level: 1 }).glints.length, V.MAX_GLINTS, "capped");
});

test("visor tick: helmet cam only, the port image per size and tint, reflections OFF paints nothing", () => {
  const apex = { visorScene: () => DAY };
  const { V, calls } = load({ apex });
  V.tick(1 / 60, true, 0, false);
  assert.ok(calls.inserted && calls.inserted.id === "fx-visor", "the canvas is built beside #game");
  assert.ok(calls.attrs["data-visor-port"] === "1" && String(calls.props["--visor-port"]).startsWith('url("data:image/svg+xml,'), "the port image lands on body");
  assert.equal(calls.inserted.hidden, false, "the light layer shows");
  assert.ok(V.stats().paints >= 1 && V.stats().sun > 0, "the first tick paints (a resize paints at once)");
  const portBefore = calls.props["--visor-port"];
  for (let i = 0; i < 30; i++) V.tick(1 / 60, true, 0, false);
  assert.equal(calls.props["--visor-port"], portBefore, "the port image is not rebuilt per frame");
  assert.ok(V.stats().paints < 12, `~15 Hz, not 60 (${V.stats().paints} paints in 31 frames)`);
  V.tick(0, true, 0, false);
  const p = V.stats().paints;
  V.tick(0, true, 0, false);
  assert.equal(V.stats().paints, p, "paused keeps the last paint");

  const off = load({ apex, reflections: "off" });
  off.V.tick(1 / 60, true, 0, false);
  assert.ok(off.calls.attrs["data-visor-port"] === "1", "the eye-port stands with reflections OFF…");
  assert.equal(off.V.stats().paints, 0, "…and nothing is painted");
  const none = load({ apex, visor: "off" });
  none.V.tick(1 / 60, true, 0, false);
  assert.equal(none.V.stats().paints, 0, "visor OFF: no light layer");
  assert.equal(none.calls.attrs["data-visor-port"], undefined, "visor OFF: no eye-port frame (Bryce: OFF kept the oval)");
  assert.equal(none.calls.props["--visor-port"], undefined, "…and no port image");
  const chase = load({ apex, helmet: false });
  chase.V.tick(1 / 60, true, 0, false);
  assert.equal(chase.calls.attrs["data-visor-port"], undefined, "not a helmet cam: no port, no paint");
  assert.equal(chase.V.stats().paints, 0);
  const smoke = load({ apex, visor: "smoke", color: "amber", intensity: "strong" });
  smoke.V.tick(1 / 60, true, 0, false);
  assert.ok(String(smoke.calls.props["--visor-port"]).includes("rgb(80,61,32)"), "TINTED amber bakes the lens colour into the port");
  assert.ok(smoke.V.stats().sun > V.stats().sun, "a tinted lens reflects harder");
});

test("visor tick: switching HELMET VISOR to OFF mid-race takes the oval eye-port down (and CLEAR brings it back)", () => {
  const apex = { visorScene: () => DAY };
  const { V, calls, listeners, live } = load({ apex, visor: "clear" });
  V.tick(1 / 60, true, 0, false);
  assert.equal(calls.attrs["data-visor-port"], "1", "CLEAR: the eye-port stands");
  live.visor = "off";
  for (const fn of listeners) fn("visor", "off");
  V.tick(1 / 60, true, 0, false);
  assert.equal(calls.attrs["data-visor-port"], undefined, "OFF: the stale port attribute is cleared");
  assert.equal(calls.props["--visor-port"], undefined, "OFF: the port image is cleared");
  live.visor = "clear";
  for (const fn of listeners) fn("visor", "clear");
  V.tick(1 / 60, true, 0, false);
  assert.equal(calls.attrs["data-visor-port"], "1", "back to CLEAR: rebuilt");
  // css/hud.css's static frame (the no-JS / first-frame fallback) is keyed off the same choice.
  assert.match(read("css/hud.css"), /body\[data-helmet-cam\]:not\(\[data-helmet-visor="off"\]\) #hud::before \{/, "the static oval frame skips visor OFF");
});

test("visor tick: falls back to camState + lightState without visorScene, and reads nothing without __apex", () => {
  const apex = { camState: () => ({ eye: DAY.eye, tgt: DAY.tgt, fov: 62 }), lightState: () => ({ skySunDir: DAY.sunDir, sunColor: DAY.sunColor, exposure: 1, ambientSky: DAY.ambientSky, floodEmit: 0 }) };
  const { V } = load({ apex });
  V.tick(1 / 60, true, 0, false);
  assert.ok(V.stats().sun > 0 && V.stats().glints === 0, "the fallback has the sun but no lamp positions");
  const bare = load({ apex: null });
  bare.V.tick(1 / 60, true, 0, false);
  assert.equal(bare.V.stats().paints, 0, "no scene source at all: the port stands, nothing is painted");
  assert.ok(bare.calls.attrs["data-visor-port"] === "1");
  assert.equal(bare.calls.inserted.hidden, true, "…and the empty light layer is not shown before a scene exists");
});

test("visor tick: a Pages build WITHOUT the dev API (__apex null) still paints the glint from game.js's G", () => {
  // Perf hunt 9: readScene() returned null unless window.__apex existed, and only bindAgent (the LAZY_AGENT
  // inject) set visorScene — so a player's build never painted the helmet visor glint (0 paints in 30 ticks).
  // #5964: that fix read `typeof G` by name, which a browser never satisfies (G is a function-scoped const in
  // game.js's IIFE; this test used to put G on the VM global, which hid it). game.js now calls VisorOptics.bind(G).
  const G = { camEye: DAY.eye, camTgt: DAY.tgt, camFov: DAY.fov, _lastFloodEmit: 0,
    frame: { sunDir: DAY.sunDir, sunColor: DAY.sunColor, exposure: 1, ambientSky: DAY.ambientSky, lights: null, tailStart: 0 } };
  const { V, calls } = load({ apex: null, G });
  for (let i = 0; i < 5; i++) V.tick(1 / 60, true, 0, false);
  assert.equal(V.stats().paints, 0, "a G on the global scope alone is not read: only the bound façade is");
  V.bind(G);
  for (let i = 0; i < 30; i++) V.tick(1 / 60, true, 0, false);
  const st = V.stats();
  assert.ok(st.paints > 0, `paints from G with no __apex (${st.paints})`);
  assert.ok(st.sun > 0, "the sun glint is lit");
  assert.equal(calls.inserted.hidden, false, "the light layer shows once a scene painted");
});

test("visor paints the live bloom value without the developer API", () => {
  const { V, ctx, calls } = load({ beams: 0 });
  const tune = ctx.LightTune = { LT: { bloomMul: 0, glareStr: 0.12 } };
  V.bind({ camEye: NIGHT.eye, camTgt: NIGHT.tgt, camFov: NIGHT.fov, _lastFloodEmit: 1,
    frame: { ...NIGHT, lights: lamp(0, -30), tailStart: 1 } });
  const gradients = () => {
    const before = calls.gradients;
    V.tick(1 / 15, true, 55, false);
    assert.equal(V.stats().glints, 1);
    return calls.gradients - before;
  };
  const zero = gradients();
  tune.LT.bloomMul = 1;
  assert.equal(gradients(), zero + 1, "one bloom halo for the visible lamp");
  tune.LT.bloomMul = 0;
  assert.equal(gradients(), zero, "turning bloom off takes effect on the next paint");
});

test("visor tick: a bad knob or a throwing canvas never reaches the render loop", () => {
  const { V, ctx } = load({ apex: { visorScene: () => DAY } });
  ctx.LightTune = { LT: { bloomMul: "nope", glareStr: null } };
  V.tick(1 / 60, true, 0, false);
  assert.ok(V.stats().paints === 1 && V.stats().errors === 0, "a non-numeric knob falls back to the shipped default");
  const boom = load({ apex: { visorScene: () => ({ ...DAY, sunColor: [NaN, NaN, NaN] }) } });
  assert.doesNotThrow(() => boom.V.tick(1 / 60, true, 0, false), "a NaN scene paints nothing and throws nothing");
});

test("visor tint: the lens colour is the resolved --visor-lens token (css/tokens.css), the table only as a fallback", () => {
  assert.deepEqual([...load({ color: "amber" }).V.tintRGB("amber")], [80, 61, 32], "#rrggbb");
  assert.deepEqual([...load({ color: "neutral" }).V.tintRGB("neutral")], [12, 12, 20], "rgb()");
  assert.deepEqual([...load({ color: "ice" }).V.tintRGB("ice")], [35, 59, 80], "whitespace around the token");
  assert.deepEqual([...load({ color: "rose" }).V.tintRGB("rose")], [76, 45, 60], "an unresolved token falls back to the table");
});

test("visor tint: the lens colour is read once per port build, never per repaint (a forced style recalc)", () => {
  const { V, ctx, listeners } = load({ visor: "smoke", color: "amber", apex: { visorScene: () => DAY } });
  let reads = 0;
  const gcs = ctx.getComputedStyle;
  ctx.getComputedStyle = (el) => { reads++; return gcs(el); };
  for (let i = 0; i < 60; i++) V.tick(1 / 15, true, 0, false);
  assert.ok(V.stats().paints >= 30, "the light layer repainted all along");
  assert.equal(reads, 1, "one --visor-lens read for the port build, none per paint");
  for (const fn of listeners) fn("visorColor", "ice");
  V.tick(1 / 15, true, 0, false);
  assert.equal(reads, 2, "a lens colour change re-reads it with the port rebuild");
});

test("visor clear (audit4 R1): Droplets.clear() at race exit takes the light layer down with the water", () => {
  // render() stops ticking Droplets (and so VisorOptics) in menu/results, so the last paint stayed over Home.
  const { V, calls, ctx } = load({ apex: { visorScene: () => DAY } });
  V.tick(1 / 60, true, 0, false);
  assert.equal(V.stats().shown, true, "racing in helmet cam: the layer shows");
  const D = vm.runInContext(read("js/fx/droplets.js") + ";Droplets", ctx, { filename: absSrc("js/fx/droplets.js") });
  D.clear();
  assert.equal(V.stats().shown, false, "Droplets.clear() hides the visor layer");
  assert.equal(calls.inserted.hidden, true, "…and its canvas");
});

test("visor exit (#4751 row 15): leaving the onboard cam in the dry still takes the shed layer down", () => {
  // The visor's own exit (hide, clear the shed/budget attributes) must run on the frame the onboard cam ends, dry or wet.
  const arm = load({ apex: { visorScene: () => DAY } });
  arm.ctx.GLX = { isMobile: true };
  arm.ctx.PerfGov = { lookPostShed: () => true };
  arm.V.tick(1 / 60, true, 30, false);
  assert.deepEqual([arm.V.stats().shed, arm.calls.attrs["data-visor-shed"]], [true, "1"], "onboard, dry, under pressure: the visor sheds");
  arm.V.tick(1 / 60, false, 30, false);
  assert.deepEqual([arm.V.stats().shown, arm.V.stats().shed, arm.calls.attrs["data-visor-shed"], arm.calls.attrs["data-visor-budget"]], [false, false, undefined, undefined]);
});

test("visor heartbeat (#7926 m12): game.js render ticks VisorOptics ungated, just before Droplets, with the same inputs", () => {
  // Droplets.tick's onboard/rain gate returns early off-board and in the dry; the visor tick must never sit behind it.
  assert.doesNotMatch(read("js/fx/droplets.js"), /VisorOptics\.tick\s*\(/, "Droplets no longer drives the visor");
  const lines = gameSource().split("\n");
  const d = lines.findIndex((l) => /^\s*Droplets\.tick\(/.test(l));
  assert.ok(d > 0, "game.js render calls Droplets.tick");
  const v = lines[d - 1];
  assert.match(v, /^\s*if \(typeof VisorOptics !== "undefined"\) VisorOptics\.tick\(fxDt, onboard && !photoState\.mode, player \? vStd\(player\.speed\) : 0, motionReduced\(\)\);/,
    "the line before Droplets.tick ticks the visor with Droplets' dt, on, vs and reduced");
  const args = lines[d].match(/Droplets\.tick\((.*)\);/)[1];
  for (const a of ["fxDt", "onboard && !photoState.mode", "player ? vStd(player.speed) : 0", "motionReduced()"])
    assert.ok(args.includes(a), "Droplets.tick still passes " + a);
});

test("visor size (audit4 R2): turning the visor ON mid-helmet sizes the new canvas before its first paint", () => {
  const { V, calls, listeners, live, ctx } = load({ apex: { visorScene: () => DAY }, visor: "off" });
  let width = 390, height = 844, reads = 0;
  ctx.document.documentElement = { get clientWidth() { reads++; return width; }, get clientHeight() { reads++; return height; } };
  for (let i = 0; i < 120; i++) V.tick(1 / 60, true, 0, false);
  assert.equal(reads, 0, "disabled optics need no viewport measurements");
  width = 844; height = 390;
  live.visor = "clear";
  for (const fn of listeners) fn("visor", "clear");
  V.tick(1 / 60, true, 0, false);
  assert.ok(calls.inserted, "the canvas is built");
  assert.deepEqual([calls.inserted.width, calls.inserted.height], [422, 195], "the first paint uses the half-size light surface");
  assert.deepEqual(calls.transform, [.5, 0, 0, .5, 0, 0], "geometry stays in CSS pixels");
  assert.ok(V.stats().paints >= 1, "and it paints at once");
  for (let i = 1; i < 120; i++) V.tick(1 / 60, true, 0, false);
  assert.equal(reads, 240, "one width and height measurement per active tick");
});

test("visor refraction: the rim bend map and its three filters are built once per size when refraction is on", () => {
  const apex = { visorScene: () => DAY };
  const { V } = load({ apex, refraction: "medium" });
  V.tick(1 / 60, true, 0, false);
  assert.equal(V.stats().bend, "medium", "the displacement map is built for the port");
  const { V: off } = load({ apex, refraction: "off" });
  off.tick(1 / 60, true, 0, false);
  assert.equal(off.stats().bend, "", "refraction OFF builds no map");
});

test("visor refraction builds and resizes with reflections OFF in a fresh helmet session", () => {
  const { V, calls, win } = load({ reflections: "off", refraction: "medium" });
  V.tick(1 / 60, true, 0, false);
  assert.equal(V.stats().bend, "medium", "the world filter exists without reflection painting");
  assert.equal(calls.bendMaps, 1);
  assert.equal(calls.inserted, null, "no reflection canvas is needed");
  assert.equal(V.stats().paints, 0);
  V.tick(1 / 60, true, 0, false);
  assert.equal(calls.bendMaps, 1, "unchanged viewport reuses the map");
  win.innerWidth = 390; win.innerHeight = 844;
  V.tick(0, true, 0, false);
  assert.equal(calls.bendMaps, 2, "paused resize rebuilds the map for the new aperture");
  assert.equal(V.stats().paints, 0, "reflections stay off after resize");
});

test("sky-only reflections keep the painted bitmap until its pixels or canvas change", () => {
  const scene = { ...DAY, tgt: [0, 1, 10] };
  const { V, win, live } = load({ apex: { visorScene: () => scene } });
  const paint = () => { V.tick(1 / 15, true, 40, false); return V.stats().paints; };
  assert.equal(paint(), 1);
  scene.tgt = [0.05, 1, 10];
  assert.equal(paint(), 1, "a moving camera still sees the same sky gradient");
  scene.ambientSky = [0.1, 0.1, 0.2];
  assert.equal(paint(), 2, "sky brightness changed");
  win.innerHeight++;
  assert.equal(paint(), 3, "viewport changed");
  scene.tgt = DAY.tgt;
  assert.equal(paint(), 4, "a sun glint appeared");
  scene.tgt = [0, 1, 10];
  assert.equal(paint(), 5, "remove the glint from the canvas");
  live.visor = "off";
  paint();
  live.visor = "clear";
  assert.equal(paint(), 6, "restore the cleared reflection canvas");
  scene.ambientSky = [0, 0, 0];
  assert.equal(paint(), 6, "an unlit shield needs no reflection paint");
  assert.equal(V.stats().shown, false);
  scene.ambientSky = DAY.ambientSky;
  assert.equal(paint(), 7, "sky light returns");
});

test("only visible optics fold into the final scene, with draining water above world refraction", () => {
  const { V, ctx, calls } = load({ apex: { visorScene: () => DAY }, refraction: "medium" });
  const hud = { hidden: false }, water = { hidden: true };
  const lookup = ctx.document.getElementById;
  ctx.document.getElementById = id => id === "hud" ? hud : id === "fx-droplets" ? water : lookup(id);
  water.parentNode = lookup("game").parentNode;
  ctx.document.body.matches = () => true;
  ctx.document.body.toggleAttribute = (key, on) => { calls.attrs[key] = on; };
  V.tick(1 / 60, true, 0, false);
  const frame = V.frameLens();
  assert.equal(frame.light, calls.inserted);
  assert.equal(frame.bend.data.length, 128 * 128 * 4);
  assert.equal(frame.bend.y, 32 / 390);
  assert.equal(frame.revision, 1);
  V.folded(2);
  assert.equal(calls.attrs["data-visor-light-folded"], true);
  water.hidden = false;
  assert.equal(V.frameLens().light, null);
  assert.equal(V.frameLens().bend, frame.bend);
  V.folded(1);
  assert.equal(calls.attrs["data-visor-light-folded"], false);
  hud.hidden = true;
  assert.equal(V.frameLens(), null);
  V.clear();
  assert.equal(calls.attrs["data-visor-folded"], false);
});

test("visor blend (#3657): plus-lighter on WebGPU only; WebGL2, GLX and an unknown backend composite as plain over", () => {
  const apex = { visorScene: () => DAY };
  const arm = (picker, search) => { const r = load({ apex, picker, search }); r.V.tick(1 / 60, true, 0, false); return r; };
  const gpu = arm({ liveThreeApi: () => "webgpu", liveBackend: () => "three" });
  assert.equal(gpu.calls.attrs["data-visor-blend"], "add", "TLX on WebGPU keeps the additive blend");
  assert.equal(gpu.V.stats().blend, "add");
  assert.equal(arm({ liveThreeApi: () => null, liveBackend: () => "webgpu" }).calls.attrs["data-visor-blend"], "add", "WGX is WebGPU too");
  assert.equal(arm({ liveThreeApi: () => "webgl2", liveBackend: () => "three" }).calls.attrs["data-visor-blend"], "over", "TLX on WebGL2: over");
  assert.equal(arm({ liveThreeApi: () => null, liveBackend: () => "webgl2" }).calls.attrs["data-visor-blend"], "over", "GLX: over");
  assert.equal(arm(undefined).calls.attrs["data-visor-blend"], "over", "no picker loaded: over");
  assert.equal(arm({ liveThreeApi: () => { throw new Error("mid-boot"); } }).calls.attrs["data-visor-blend"], "over", "a throwing picker: over");
  assert.equal(arm({ liveThreeApi: () => "webgl2" }, "?visorblend=add").calls.attrs["data-visor-blend"], "add", "?visorblend=add forces the old arm on WebGL2");
  assert.equal(arm({ liveThreeApi: () => "webgpu" }, "?apex=1&visorblend=over").calls.attrs["data-visor-blend"], "over", "?visorblend=over forces it on WebGPU");
  assert.equal(arm({ liveThreeApi: () => "webgl2" }, "?visorblend=bogus").calls.attrs["data-visor-blend"], "over", "an unknown value is ignored");
  const off = load({ apex, visor: "off", picker: { liveThreeApi: () => "webgl2" } });
  off.V.tick(1 / 60, true, 0, false);
  assert.equal(off.calls.attrs["data-visor-blend"], undefined, "visor OFF never touches the blend");
  for (const [api, param, want] of [["webgpu", null, "add"], ["webgl2", null, "over"], [null, null, "over"], ["webgl2", "add", "add"]]) {
    assert.equal(gpu.V.blendMode(api, param), want, `blendMode(${api}, ${param})`);
  }
  const css = read("css/helmet-visor.css");
  assert.equal(decl(cssRules(css), 'body[data-visor-blend="over"] #fx-visor', "mix-blend-mode"), "normal", "the stylesheet drops the blend on the over arm");
});

test("mobile visor pressure suspends moving optics and recovers immediately while paused", () => {
  const { V, ctx, calls } = load({ apex: { visorScene: () => DAY }, refraction: "medium" });
  let pressure = false, writes = 0;
  ctx.GLX = { isMobile: true };
  ctx.PerfGov = { lookPostShed: () => pressure };
  const set = ctx.document.body.setAttribute;
  ctx.document.body.setAttribute = (k, v) => { if (k === "data-visor-shed") writes++; set(k, v); };
  V.tick(1 / 60, true, 30, false);
  const before = V.stats().paints, port = calls.props["--visor-port"], maps = calls.bendMaps;
  pressure = true;
  for (let i = 0; i < 600; i++) V.tick(1 / 60, true, 30, false);
  assert.deepEqual([V.stats().paints, calls.bendMaps, calls.inserted.hidden, V.stats().shed, writes], [before, maps, true, true, 1]);
  assert.deepEqual([calls.attrs["data-visor-shed"], calls.props["--visor-port"]], ["1", port]);
  pressure = false;
  V.tick(0, true, 30, false);
  assert.deepEqual([V.stats().paints, V.stats().shed, calls.inserted.hidden, calls.attrs["data-visor-shed"], calls.props["--visor-port"]], [before + 1, false, false, undefined, port]);
  V.tick(0, true, 30, false);
  assert.equal(V.stats().paints, before + 1, "a paused recovery paints once");
});

test("mobile visor pressure avoids cold canvas and refraction builds; desktop and absent governor stay active", () => {
  const mobile = load({ apex: { visorScene: () => DAY }, refraction: "strong" });
  mobile.ctx.GLX = { isMobile: true };
  mobile.ctx.PerfGov = { lookPostShed: () => true };
  for (let i = 0; i < 600; i++) mobile.V.tick(1 / 60, true, 30, false);
  assert.deepEqual([mobile.V.stats().paints, mobile.calls.bendMaps, mobile.calls.inserted, mobile.calls.attrs["data-visor-port"]], [0, 0, null, "1"]);
  for (const [isMobile, gov] of [[false, { lookPostShed: () => true }], [true, undefined], [true, {}]]) {
    const { V, ctx } = load({ apex: { visorScene: () => DAY } });
    ctx.GLX = { isMobile };
    if (gov) ctx.PerfGov = gov;
    for (let i = 0; i < 600; i++) V.tick(1 / 60, true, 30, false);
    assert.deepEqual([V.stats().paints, V.stats().shed], [150, false]);
  }
});

test("mobile visor shedding clears on race exit, visor OFF, non-onboard and non-helmet views", () => {
  for (const exit of [({ V }) => V.clear(), ({ V }) => V.tick(0, false, 0, false), ({ V, live }) => { live.visor = "off"; V.tick(0, true, 0, false); }, ({ V, live }) => { live.helmet = false; V.tick(0, true, 0, false); }]) {
    const arm = load({ apex: { visorScene: () => DAY } });
    arm.ctx.GLX = { isMobile: true };
    arm.ctx.PerfGov = { lookPostShed: () => true };
    arm.V.tick(1 / 60, true, 0, false);
    assert.deepEqual([arm.V.stats().shed, arm.calls.attrs["data-visor-shed"]], [true, "1"]);
    exit(arm);
    assert.deepEqual([arm.V.stats().shed, arm.calls.attrs["data-visor-shed"]], [false, undefined]);
  }
});

test("adaptive visor budgets reduce cadence and lamp work without changing canvas size", () => {
  const scene = { ...NIGHT, lights: new Float32Array(Array.from({ length: 8 }, (_, i) => lamp((i - 4) * 1.5, -30 - i)).flat()), tailStart: 8, floodEmit: 1 };
  const rows = [];
  for (const [pressure, name, hz, glints] of [[0, "full", 15, 8], [1, "reduced", 10, 4], [2, "minimal", 6, 2]]) {
    const { V, ctx, calls } = load({ apex: { visorScene: () => scene }, reflections: "strong", refraction: "medium" });
    ctx.GLX = { isMobile: true };
    ctx.GfxQuality.current = () => "medium";
    ctx.PerfGov = { autoShed: () => pressure, lookPostShed: () => false, tier: () => 2 };
    for (let i = 0; i < 600; i++) V.tick(1 / 60, true, 30, false);
    const s = V.stats();
    assert.deepEqual([s.budget, s.paintHz, s.paints, s.glints, s.w, s.h], [name, hz, hz * 10, glints, 844, 390]);
    assert.equal(calls.bendMaps, pressure < 2 ? 1 : 0);
    rows.push(calls.gradients / s.paints);
  }
  assert.ok(rows[0] > rows[1] && rows[1] > rows[2] && rows[2] > 0, `gradient work decreases while retaining highlights: ${rows}`);
});

test("adaptive visor transitions repaint once while paused and rebuild deferred refraction on recovery", () => {
  const { V, ctx, calls, win } = load({ apex: { visorScene: () => DAY }, refraction: "medium", beams: 0 });
  let pressure = 0;
  ctx.GLX = { isMobile: true };
  ctx.PerfGov = { autoShed: () => pressure, lookPostShed: () => false };
  V.tick(1 / 60, true, 30, false);
  let paints = V.stats().paints;
  const gradients = calls.gradients;
  for (const p of [1, 2, 0]) {
    pressure = p;
    V.tick(0, true, 30, false);
    assert.equal(V.stats().paints, ++paints);
    V.tick(0, true, 30, false);
    assert.equal(V.stats().paints, paints);
  }
  assert.equal(calls.gradients - gradients, gradients * 3, "beams OFF remains OFF after recovery in the same daylight scene");
  pressure = 2;
  V.tick(0, true, 30, false);
  win.innerWidth = 390; win.innerHeight = 844;
  V.tick(0, true, 30, false);
  assert.equal(calls.bendMaps, 1, "minimal resize defers displacement-map allocation");
  pressure = 0;
  V.tick(0, true, 30, false);
  assert.deepEqual([calls.bendMaps, V.stats().w, V.stats().h], [2, 390, 844]);
  V.tick(0, true, 30, false);
  assert.equal(calls.bendMaps, 2);
});

test("adaptive visor respects reduced motion, avoids catch-up bursts and ignores desktop pressure", () => {
  for (const [mobile, pressure, reduced, expectedHz] of [[true, 1, true, 8], [true, 2, true, 6], [false, 2, false, 15]]) {
    const { V, ctx } = load({ apex: { visorScene: () => DAY } });
    ctx.GLX = { isMobile: mobile };
    ctx.PerfGov = { autoShed: () => pressure, lookPostShed: () => false };
    V.tick(1 / 60, true, 30, reduced);
    assert.equal(V.stats().paintHz, expectedHz);
    const before = V.stats().paints;
    V.tick(10, true, 30, reduced);
    assert.equal(V.stats().paints, before + 1, "a long frame produces only one paint");
    V.tick(0, true, 30, reduced);
    assert.equal(V.stats().paints, before + 1, "no paused catch-up");
  }
});

test("adaptive visor clears profile attributes on every exit from each pressure level", () => {
  for (const pressure of [1, 2, 4]) {
    for (const exit of [({ V }) => V.clear(), ({ V }) => V.tick(0, false, 0, false), ({ V, live }) => { live.visor = "off"; V.tick(0, true, 0, false); }, ({ V, live }) => { live.helmet = false; V.tick(0, true, 0, false); }]) {
      const arm = load({ apex: { visorScene: () => DAY } });
      arm.ctx.GLX = { isMobile: true };
      arm.ctx.PerfGov = { autoShed: () => pressure, lookPostShed: () => pressure === 4 };
      arm.V.tick(1 / 60, true, 30, false);
      assert.ok(arm.calls.attrs["data-visor-budget"]);
      exit(arm);
      assert.deepEqual([arm.calls.attrs["data-visor-budget"], arm.calls.attrs["data-visor-shed"], arm.V.stats().paintHz], [undefined, undefined, 0]);
    }
  }
});

test("#5018 visor projects through the lens the world was drawn with: the fitted FOV (G.lens.fovY) and the camera roll", () => {
  const DEG = Math.PI / 180, fitted = 46.62, raw = 64;
  const G = { camEye: DAY.eye, camTgt: DAY.tgt, camFov: raw, camRoll: 0, lens: { fovY: fitted * DEG }, _lastFloodEmit: 0,
    frame: { sunDir: [0.3, 0.2, -0.93], sunColor: DAY.sunColor, exposure: 1, ambientSky: DAY.ambientSky, lights: null, tailStart: 0 } };
  const { V } = load({ apex: null, G });
  const scene = V.sceneFromG(G);
  assert.ok(Math.abs(scene.fov - fitted) < 1e-9, "the fitted FOV, not the raw camFov");
  const sun = V.lightMap(scene, 844, 390, { level: 1 }).sun, old = V.lightMap({ ...scene, fov: raw }, 844, 390, { level: 1 }).sun;
  // The pinhole the renderer uses: x = w/2 + (h/2)/tan(fovY/2) * right·d / fwd·d  (camera looks down -z, right = +x).
  const want = 422 + (195 / Math.tan(fitted * DEG / 2)) * 0.3 / 0.93;
  assert.ok(Math.abs(sun.x - want) < 0.5, `glint at the M4 projection (${sun.x.toFixed(1)} vs ${want.toFixed(1)})`);
  const k = (old.x - 422) / (sun.x - 422);
  assert.ok(Math.abs(k - Math.tan(fitted * DEG / 2) / Math.tan(raw * DEG / 2)) < 0.01, `the raw camFov sat ${(100 - k * 100).toFixed(0)} % too near the centre`);
  // Before the first rendered frame (lens.fovY 0) the raw FOV is the fallback.
  assert.equal(V.sceneFromG({ ...G, lens: { fovY: 0 } }).fov, raw);
  // Roll: game.js tilts up by right·sin(roll); a sun dead ahead and above then leans off the centre line.
  const up = { ...scene, sunDir: [0, 0.3, -0.954] };
  const level = V.lightMap(up, 844, 390, { level: 1 }).sun;
  const rolled = V.lightMap({ ...up, roll: 0.2 }, 844, 390, { level: 1 }).sun;
  assert.ok(Math.abs(level.x - 422) < 0.5);
  const r = Math.hypot(level.x - 422, level.y - 195), ang = Math.atan(Math.sin(0.2));   // the view matrix's actual tilt
  assert.ok(Math.abs(rolled.x - (422 - r * Math.sin(ang))) < 0.5 && Math.abs(rolled.y - (195 - r * Math.cos(ang))) < 0.5,
    `the glint rolls with the horizon (${rolled.x.toFixed(1)}, ${rolled.y.toFixed(1)})`);
  assert.equal(V.sceneFromG({ ...G, camRoll: 0.2 }).roll, 0.2);
});

test("maximum visor effects keep flood halos and beams local to their sources", () => {
  const { V } = load();
  const lights = new Float32Array(Array.from({ length: 8 }, (_, i) => lamp(i * 2 - 7, -12)).flat());
  const m = V.lightMap({ ...NIGHT, lights }, 852, 393, { level: 1.6, beams: 2, bloom: 2.5, fringe: 1 });
  assert.ok(m.glints.length > 0);
  for (const glint of m.glints) {
    assert.ok(glint.r < 393 * 0.14, "a nearby flood halo stays below 14% of viewport height");
    if (glint.beam) assert.ok(glint.beam.len < 393 * 0.5, "a beam stays within half the viewport height");
  }
  assert.ok(m.fringe <= 0.28, "the strongest chromatic rim stays translucent");
  const sun = V.lightMap({ ...DAY, sunDir: [0, 0.1, -0.995] }, 852, 393, { level: 1.6, beams: 2 });
  assert.ok(sun.rays && sun.rays.len < Math.hypot(852, 393) * 0.5);
  assert.ok(sun.ghost.k < sun.sun.k * 0.2);
});

test("visor lamp glare follows distance and height fog without changing clear weather", () => {
  const { V } = load();
  const source = { ...NIGHT, lights: new Float32Array(lamp(0, -80, [2000, 2000, 2000])) };
  const map = (fogDensity, fogHeight = 0) => V.lightMap({ ...source, fogDensity, fogHeight }, 844, 390);
  const clear = V.lightMap(source, 844, 390), zero = map(0), mist = map(0.008), fog = map(0.025);
  assert.equal(clear.glints.length, 1);
  assert.equal(zero.glints[0].k, clear.glints[0].k, "fog disabled preserves the existing lamp response");
  assert.ok(mist.glints.length === 1 && mist.glints[0].k < clear.glints[0].k, "mist attenuates the point source");
  assert.equal(fog.glints.length, 0, "a distant lamp hidden by fog cannot retain its sharp visor glint");
  const high = map(0.025, 0.3);
  assert.ok(high.glints.length === 1 && high.glints[0].k > mist.glints[0].k, "an elevated fixture above shallow fog retains more direct light");
  const near = V.lightMap({ ...source, lights: new Float32Array(lamp(0, -20, [2000, 2000, 2000])), fogDensity: 0.025 }, 844, 390);
  assert.ok(near.glints.length === 1, "nearby lamps remain visible in the same fog");
});

test("live visor scene uses the renderer's effective fog settings, including zero overrides", () => {
  const { V, ctx } = load();
  const G = { camEye: NIGHT.eye, camTgt: NIGHT.tgt, camFov: 62,
    frame: { ...NIGHT, fogDensity: 0.02, fogHeight: 0.04 } };
  assert.equal(V.sceneFromG(G).fogDensity, 0.02);
  assert.equal(V.sceneFromG(G).fogHeight, 0.04);
  ctx.LightTune = { LT: { fogDensityMul: 2, fogHeight: 0.12 } };
  assert.equal(V.sceneFromG(G).fogDensity, 0.04);
  assert.equal(V.sceneFromG(G).fogHeight, 0.12);
  ctx.LightTune.LT = { fogDensityMul: 0, fogHeight: 0 };
  assert.equal(V.sceneFromG(G).fogDensity, 0);
  assert.equal(V.sceneFromG(G).fogHeight, 0);
});

test("visor light styles preserve Classic by default and leave refraction fringe independent", () => {
  const { V } = load();
  const scene = { ...DAY, sunDir: [0, 0.1, -0.995], lights: lamp(0, -20) };
  const opts = { level: 1.6, beams: 2, fringe: 1, bloom: 2 };
  const original = V.lightMap(scene, 852, 393, opts);
  for (const style of ["classic", "unknown", null]) {
    assert.deepEqual(V.lightMap(scene, 852, 393, { ...opts, style }), original, "missing or invalid style preserves the classic map");
  }
  for (const style of ["compact", "scratches"]) {
    const m = V.lightMap(scene, 852, 393, { ...opts, style });
    assert.equal(m.fringe, original.fringe, "light style does not change the player's refraction fringe");
    assert.equal(m.ghost, null);
    assert.equal(m.bloom, original.bloom * 0.5);
    assert.equal(m.sun.k, original.sun.k * 0.8);
    assert.equal(m.sun.r, original.sun.r * 0.7);
    if (style === "compact") assert.equal(m.rays, null);
    else {
      assert.ok(m.rays.short && m.rays.len < original.rays.len * 0.3);
      assert.ok(m.rays.k < original.rays.k * 0.2);
    }
  }
});

test("compact cores are source-local, bounded and retain strength ordering", () => {
  const { V } = load();
  const source = lamp(-12, -24), added = lamp(16, -16);
  for (const style of ["compact", "scratches"]) {
    const map = (lights, level = 1) => V.lightMap({ ...NIGHT, lights }, 852, 393, { style, level, beams: 2 });
    const single = map(source).glints[0];
    const pair = map([...source, ...added]).glints.find((g) => g.x === single.x);
    assert.deepEqual(pair, single, "a brighter unrelated lamp cannot change an existing source or its spokes");
    const ks = [0.6, 1, 1.6].map((level) => map(source, level).glints[0].k);
    assert.ok(ks[0] < ks[1] && ks[1] < ks[2], "reflection strength remains increasing");
    const m = map(Array.from({ length: 8 }, (_, i) => lamp(i - 4, -12)).flat(), 1.6);
    assert.equal(m.glints.length, 8);
    assert.ok(m.glints.every((g) => g.k <= 0.3 && g.beam === null));
    assert.ok(m.glints.reduce((sum, g) => sum + g.k, 0) <= 2.4 + 1e-12, "eight core amplitudes remain bounded");
    if (style === "compact") assert.ok(m.glints.every((g) => g.star === null));
    else assert.ok(m.glints.every((g) => g.star.short && g.star.len < g.r * 2.3 && g.star.k <= 0.15));
  }
});

test("short rays honor beams zero and reflection gates and paint four fixed lamp spokes", () => {
  const scene = { ...NIGHT, lights: lamp(0, -24) };
  const { V } = load();
  const sun = { ...DAY, sunDir: [0, 0.1, -0.995], lights: scene.lights };
  for (const style of ["compact", "scratches"]) {
    const off = V.lightMap(sun, 852, 393, { style, beams: 0 });
    assert.equal(off.rays, null);
    assert.ok(off.sun && off.sun.k > 0, "beams zero preserves the solar core");
    // Daylight adaptation can legitimately hide lamp glints. Exercise the lamp gate in the night fixture
    // where its source is visible, independently of the daytime solar-ray gate above.
    const lampOff = V.lightMap(scene, 852, 393, { style, beams: 0 });
    const lampOn = V.lightMap(scene, 852, 393, { style, beams: 1 });
    assert.equal(lampOff.glints.length, 1);
    assert.ok(lampOff.glints.every((g) => !g.beam && !g.star));
    assert.equal(lampOff.glints[0].k, lampOn.glints[0].k, "beams zero preserves the lamp core");
    for (const source of [sun, scene]) {
      const dark = V.lightMap(source, 852, 393, { style, level: 0 });
      assert.equal(dark.sun, null); assert.equal(dark.glints.length, 0);
    }
    const hidden = load({ apex: { visorScene: () => scene }, style, reflections: "off" });
    hidden.V.tick(1 / 60, true, 0, false);
    assert.equal(hidden.V.stats().paints, 0);
  }
  const short = load({ apex: { visorScene: () => scene }, style: "scratches", reflections: "strong" });
  short.V.tick(1 / 60, true, 0, false);
  assert.equal(short.calls.stroke, 4, "each lamp uses two opposed pairs without the classic six-spoke fan");
});

test("light styles respect minimal budgets and repaint once when changed while paused", () => {
  const scene = { ...NIGHT, lights: Array.from({ length: 8 }, (_, i) => lamp(i - 4, -24)).flat() };
  const arm = load({ apex: { visorScene: () => scene }, style: "scratches", reflections: "strong" });
  arm.ctx.GLX = { isMobile: true };
  arm.ctx.PerfGov = { autoShed: () => 2, lookPostShed: () => false };
  arm.V.tick(1 / 60, true, 0, false);
  assert.equal(arm.V.stats().glints, 2);
  assert.equal(arm.V.stats().budget, "minimal");
  assert.equal(arm.calls.stroke, 0, "minimal budget suppresses all scratch spokes");
  const paused = load({ apex: { visorScene: () => scene }, reflections: "strong" });
  paused.V.tick(1 / 60, true, 0, false);
  const before = paused.V.stats(), port = paused.calls.props["--visor-port"];
  paused.live.style = "compact";
  for (const fn of paused.listeners) fn("visorLightStyle", "compact");
  paused.V.tick(0, true, 0, false);
  assert.equal(paused.V.stats().paints, before.paints + 1);
  assert.ok(paused.V.stats().lamp < before.lamp * 0.3, "the paused canvas receives compact source strengths");
  assert.equal(paused.calls.props["--visor-port"], port, "style does not rebuild the bezel");
  paused.V.tick(0, true, 0, false);
  assert.equal(paused.V.stats().paints, before.paints + 1, "no repeated paused repaint");
});

const haloBlocker = () => ({
  triangles: new Float32Array([-0.12, 0, -2, 0.12, 0, -2, 0.12, 3, -2,
    -0.12, 0, -2, 0.12, 3, -2, -0.12, 3, -2]),
  bounds: [-0.12, 0, -2, 0.12, 3, -2],
});
const identityModel = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
function visorScene(V, frame, eye = frame.eye, tgt = frame.tgt) {
  return V.sceneFromG({ camEye: eye, camTgt: tgt, camFov: frame.fov, frame });
}

test("opaque halo blocks complete sun and lamp effects in every light style, with visible sources preserved", () => {
  const { V } = load();
  V.setCockpitOccluder(haloBlocker(), identityModel());
  const sun = { ...DAY, sunDir: [0, 0.1, -0.995] };
  for (const style of ["classic", "compact", "scratches"]) {
    const blocked = V.lightMap(visorScene(V, sun), 852, 393, { style, level: 1.6, beams: 2 });
    assert.equal(blocked.sun, null); assert.equal(blocked.ghost, null); assert.equal(blocked.rays, null);
    assert.equal(blocked.rim, null, "blocked direct sunlight cannot generate a rim reflection");
    const aside = V.lightMap(visorScene(V, { ...sun, sunDir: [0.3, 0.1, -0.949] }), 852, 393, { style });
    assert.ok(aside.sun, "a source beside the pillar still lights the shield");
    const lamps = V.lightMap(visorScene(V, { ...NIGHT, lights: [...lamp(0, -24), ...lamp(6, -24)] }), 852, 393, { style });
    assert.equal(lamps.glints.length, 1, "only the unobstructed lamp retains its core and associated effects");
    assert.ok(lamps.glints[0].x > 426);
  }
  const crowded = [...Array.from({ length: 8 }, () => lamp(0, -20)).flat(), ...lamp(6, -40)];
  const visible = V.lightMap(visorScene(V, { ...NIGHT, lights: crowded }), 852, 393, { glintLimit: 2 });
  assert.equal(visible.glints.length, 1, "eight blocked bright sources do not displace the visible lower-ranked lamp");
  V.setCockpitOccluder(null, null);
  assert.ok(V.lightMap(visorScene(V, sun), 852, 393).sun, "HALO OFF restores the same source");
});

test("halo ray test uses the actual affine draw transform and stops at finite lamp sources", () => {
  const { V } = load();
  const sun = { ...DAY, sunDir: [0, 0.1, -0.995] };
  const moved = identityModel(); moved[12] = 3;
  V.setCockpitOccluder(haloBlocker(), moved);
  moved[12] = 99; // Caller can reuse its draw matrix after publication.
  assert.ok(V.lightMap(visorScene(V, sun), 852, 393).sun, "translated halo leaves the original sightline clear");
  assert.equal(V.lightMap(visorScene(V, sun, [3, 1, 0], [3, 1, -10]), 852, 393).sun, null, "eye movement follows the actual translated blocker");
  const rotated = new Float32Array([0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1]);
  V.setCockpitOccluder(haloBlocker(), rotated);
  const turned = { ...sun, tgt: [-10, 1, 0], sunDir: [-0.995, 0.1, 0] };
  assert.equal(V.lightMap(visorScene(V, turned), 852, 393).sun, null, "yaw rotates the mesh and sightline together");
  const scaled = identityModel(); scaled[0] = -2; scaled[5] = 0.5;
  V.setCockpitOccluder(haloBlocker(), scaled);
  assert.equal(V.lightMap(visorScene(V, sun), 852, 393).sun, null, "scaled and mirrored geometry still blocks from either triangle side");
  V.setCockpitOccluder(haloBlocker(), identityModel());
  const near = lamp(0, -1.5); near[1] = 1;
  assert.equal(V.lightMap(visorScene(V, { ...NIGHT, lights: near }), 852, 393).glints.length, 1, "a lamp in front of the halo is not blocked by geometry behind it");
  const back = identityModel(); back[14] = 4;
  V.setCockpitOccluder(haloBlocker(), back);
  assert.ok(V.lightMap(visorScene(V, sun), 852, 393).sun, "geometry behind the eye cannot block forward light");
});

test("halo occlusion clears on lifecycle exits and rejects a singular draw transform", () => {
  const { V, live } = load();
  const sun = { ...DAY, sunDir: [0, 0.1, -0.995] };
  for (const exit of [() => V.clear(), () => V.tick(0, false, 0, false),
    () => { live.helmet = false; V.tick(0, true, 0, false); live.helmet = true; },
    () => { live.visor = "off"; V.tick(0, true, 0, false); live.visor = "clear"; }]) {
    V.setCockpitOccluder(haloBlocker(), identityModel());
    assert.equal(V.lightMap(visorScene(V, sun), 852, 393).sun, null);
    exit();
    assert.ok(V.lightMap(visorScene(V, sun), 852, 393).sun, "stale cockpit geometry is released on exit");
  }
  V.setCockpitOccluder(haloBlocker(), new Float32Array(16));
  assert.equal(visorScene(V, sun).occluder, null);
});

test("paused halo toggles and draw transforms refresh visibility without raising the moving paint cadence", () => {
  const arm = load({ reflections: "strong" });
  const frame = { ...DAY, sunDir: [0, 0.1, -0.995] };
  arm.V.bind({ camEye: frame.eye, camTgt: frame.tgt, camFov: frame.fov, frame });
  const geometry = haloBlocker(), matrix = identityModel();
  arm.V.tick(1 / 60, true, 0, false);
  assert.ok(arm.V.stats().sun > 0);
  arm.V.setCockpitOccluder(geometry, matrix);
  arm.V.tick(0, true, 0, false);
  assert.equal(arm.V.stats().sun, 0, "enabling the halo removes its blocked sunlight while paused");
  arm.V.setCockpitOccluder(null, null);
  arm.V.tick(0, true, 0, false);
  assert.ok(arm.V.stats().sun > 0, "disabling the halo restores the source while paused");
  arm.V.setCockpitOccluder(geometry, matrix);
  arm.V.tick(0, true, 0, false);
  matrix[12] = 3;
  arm.V.setCockpitOccluder(geometry, matrix);
  arm.V.tick(0, true, 0, false);
  assert.ok(arm.V.stats().sun > 0, "a changed cockpit transform refreshes the paused sightline");
  const paints = arm.V.stats().paints;
  for (let i = 0; i < 60; i++) {
    matrix[12] = 3 + i * 0.001;
    arm.V.setCockpitOccluder(geometry, matrix);
    arm.V.tick(1 / 60, true, 0, false);
  }
  assert.equal(arm.V.stats().paints - paints, 15, "moving cockpit transforms retain the 15Hz light budget");
});

test("finite source coverage produces partial sun and lamp eclipses and rejects clear cones before sampling", () => {
  const { V } = load();
  const matrix = identityModel(); matrix[12] = 0.12;
  V.setCockpitOccluder(haloBlocker(), matrix);
  const sun = { ...DAY, sunDir: [0, 0.1, -0.995] };
  const raw = V.lightMap(sun, 852, 393).sun.k;
  for (const samples of [5, 9]) {
    const m = V.lightMap(visorScene(V, sun), 852, 393, { visibilitySamples: samples });
    assert.ok(m.sun && m.sun.k > 0 && m.sun.k < raw, "a source disk crossing an opaque edge is partially visible");
    const lamps = V.lightMap(visorScene(V, { ...NIGHT, lights: lamp(0, -24) }), 852, 393, { visibilitySamples: samples });
    const clear = V.lightMap({ ...NIGHT, lights: lamp(0, -24) }, 852, 393);
    assert.ok(lamps.glints[0].k > 0 && lamps.glints[0].k < clear.glints[0].k, "lamp aperture coverage attenuates the entire effect");
  }
  assert.equal(V.lightMap(visorScene(V, sun), 852, 393, { visibilitySamples: 1 }).sun, null, "Low uses the inexpensive centre-ray eclipse");
  const before = V.stats().visibilityRays;
  const aside = { ...sun, sunDir: [0.5, 0.1, -0.86] };
  assert.ok(V.lightMap(visorScene(V, aside), 852, 393, { visibilitySamples: 9 }).sun);
  assert.equal(V.stats().visibilityRays, before, "a disk wholly outside blocker bounds needs no triangle sample rays");
});

test("partial visibility smoothing never leaves glare behind a fully opaque blocker", () => {
  const { V } = load();
  const sun = { ...DAY, sunDir: [0, 0.1, -0.995] };
  const opts = { visibilitySamples: 9, smoothVisibility: true, visibilityDt: 1 / 30 };
  const matrix = identityModel(); matrix[12] = 1;
  const geometry = haloBlocker();
  V.setCockpitOccluder(geometry, matrix);
  const clear = V.lightMap(visorScene(V, sun), 852, 393, opts);
  matrix[12] = 0.12; V.setCockpitOccluder(geometry, matrix);
  const raw = V.lightMap(visorScene(V, sun), 852, 393, { visibilitySamples: 9 });
  const partial = V.lightMap(visorScene(V, sun), 852, 393, opts);
  assert.ok(partial.sun.k < clear.sun.k && partial.sun.k > raw.sun.k, "only partial coverage is eased over time");
  matrix[12] = 0; V.setCockpitOccluder(geometry, matrix);
  const hidden = V.lightMap(visorScene(V, sun), 852, 393, opts);
  assert.equal(hidden.sun, null); assert.equal(hidden.rays, null); assert.equal(hidden.ghost, null);
});

// #8222: zero-coverage candidates must not claim a new easing slot and evict a visible source's history.
const glintSmoothOpts = { visibilitySamples: 9, smoothVisibility: true, visibilityDt: 1 / 30, level: 1, glintLimit: 8 };
const partialLamp8222 = lamp(0, -24);
const blockedLamp8222 = (i = 0) => lamp(i * 0.01, -20, [25000, 24000, 22000]);
const blockedLamps8222 = () => Array.from({ length: 9 }, (_, i) => blockedLamp8222(i)).flat();
function partialCoverageTail(V, withBlockedLamps) {
  const geometry = haloBlocker(), matrix = identityModel();
  const map = (lights, occlX) => {
    matrix[12] = occlX;
    V.setCockpitOccluder(geometry, matrix);
    V.lightMap(visorScene(V, { ...NIGHT, lights }), 852, 393, glintSmoothOpts);
  };
  V.clear();
  map(partialLamp8222, 1);
  map(partialLamp8222, 0.12);
  if (withBlockedLamps) for (let i = 0; i < 9; i++) map(blockedLamp8222(i), 0);
  map(partialLamp8222, 0.12);
  return V.peekCoverage(partialLamp8222[0], partialLamp8222[1], partialLamp8222[2]);
}

test("#8222 fully blocked lamps do not evict a visible glint's smoothing history", () => {
  const { V } = load({ win: { innerWidth: 852, innerHeight: 393 } });
  const isolated = partialCoverageTail(V, false);
  const crowded = partialCoverageTail(V, true);
  assert.ok(isolated > 0.4, "the partial lamp keeps eased visibility coverage in isolation");
  assert.ok(Math.abs(crowded - isolated) < 1e-6,
    "nine fully blocked brighter lamps do not change the partial lamp's eased coverage");
});

test("#8222 blocked-lamp candidates do not raise the visibility query count", () => {
  const { V } = load({ win: { innerWidth: 852, innerHeight: 393 } });
  const geometry = haloBlocker(), matrix = identityModel();
  matrix[12] = 0;
  V.setCockpitOccluder(geometry, matrix);
  const before = V.stats().visibilityCandidates;
  for (let i = 0; i < 9; i++) {
    V.lightMap(visorScene(V, { ...NIGHT, lights: blockedLamp8222(i) }), 852, 393, glintSmoothOpts);
  }
  assert.equal(V.stats().visibilityCandidates - before, 9,
    "each fully blocked lamp is examined once without extra occlusion work");
});

test("#8222 hidden then unoccluded lamps keep their easing slot", () => {
  const { V } = load({ win: { innerWidth: 852, innerHeight: 393 } });
  const [sx, sy, sz] = partialLamp8222;
  const geometry = haloBlocker(), matrix = identityModel();
  V.setCockpitOccluder(geometry, matrix);
  matrix[12] = 0.12;
  V.lightMap(visorScene(V, { ...NIGHT, lights: partialLamp8222 }), 852, 393, glintSmoothOpts);
  matrix[12] = 0;
  V.setCockpitOccluder(geometry, matrix);
  V.lightMap(visorScene(V, { ...NIGHT, lights: partialLamp8222 }), 852, 393, glintSmoothOpts);
  matrix[12] = 0.12;
  V.setCockpitOccluder(geometry, matrix);
  const raw = V.lightMap(visorScene(V, { ...NIGHT, lights: partialLamp8222 }), 852, 393,
    { ...glintSmoothOpts, smoothVisibility: false }).glints[0]?.k;
  V.lightMap(visorScene(V, { ...NIGHT, lights: partialLamp8222 }), 852, 393, glintSmoothOpts);
  assert.ok(V.peekCoverage(sx, sy, sz) > raw, "unoccluding reuses the slot updated while hidden");
});

test("indexed cockpit BVH and world source blockers share the same visible-source gate", () => {
  const { V, ctx } = load();
  const base = haloBlocker();
  const indexed = { positions: base.triangles, indices: new Uint32Array([0, 1, 2, 3, 4, 5]), bounds: base.bounds,
    nodes: new Float32Array([...base.bounds, -1, -1, 0, 2]) };
  V.setCockpitOccluder(indexed, identityModel());
  const sun = { ...DAY, sunDir: [0, 0.1, -0.995] };
  assert.equal(V.lightMap(visorScene(V, sun), 852, 393, { visibilitySamples: 9 }).sun, null);
  V.setCockpitOccluder(null, null);
  const track = { _lightOccluders: { bounds: [-10, -10, -10, 10, 10, -1], boxes: [{}] } };
  let queries = 0;
  ctx.TrackGeom = { lightBlocked: () => { queries++; return true; } };
  assert.equal(V.lightMap({ ...sun, track }, 852, 393, { visibilitySamples: 5 }).sun, null);
  assert.equal(queries, 5, "world blockers participate in bounded source-disk samples");
  ctx.TrackGeom.lightBlocked = () => false;
  assert.ok(V.lightMap({ ...sun, track }, 852, 393, { visibilitySamples: 5 }).sun);
});

// #7885 member 5: the build defers the occluder binning (cells null). A live frame never
// bins in place: tick() warms it a slice per paint and the world occludes only once binned.
// A snapshot scene (Photo Studio) bins it to the end, so a photo keeps exact occlusion.
test("a deferred world index: live ticks warm it in slices and skip it until binned; a photo bins it", () => {
  const arm = load({ reflections: "strong" });
  const frame = { ...DAY, sunDir: [0, 0.1, -0.995] };
  const held = { boxes: [{}], cells: null, bounds: null };
  const track = { _lightOccluders: held };
  let clock = 0, steps = 0, drains = 0, queries = 0;
  arm.ctx.performance = { now: () => clock };
  const binned = () => ({ cells: new Map(), bounds: [-10, -10, -10, 10, 10, -1] });
  arm.ctx.TrackGeom = {
    // Eight slices of 1 ms each: a 2 ms warm budget takes two per painted tick.
    *lightBinSteps() { for (let i = 0; i < 8; i++) { steps++; clock += 1; yield; } return binned(); },
    lightIndexReady: (index) => { drains++; return Object.assign(index, binned()); },
    lightBlocked: () => { queries++; return true; },
  };
  arm.V.bind({ camEye: frame.eye, camTgt: frame.tgt, camFov: frame.fov, frame, track });
  arm.V.tick(1 / 60, true, 0, false);
  assert.equal(drains, 0, "a live frame never bins in place");
  assert.equal(queries, 0, "and skips the world until binned");
  assert.ok(steps > 0 && steps <= 3, "one budgeted slice per tick: " + steps);
  assert.ok(arm.V.stats().sun > 0, "the sun shows while the index is still binning");
  for (let i = 0; i < 8; i++) arm.V.tick(1 / 60, true, 0, false);
  assert.equal(steps, 8, "the binning ran once, to the end, over several ticks");
  assert.ok(held.cells instanceof Map, "and published in place");
  arm.V.tick(0, true, 0, false);
  assert.ok(queries > 0, "a binned index occludes the live sun");
  assert.equal(arm.V.stats().sun, 0);
  held.cells = null; held.bounds = null; queries = 0;
  const photo = arm.V.lightMap({ ...visorScene(arm.V, frame), track }, 852, 393, { visibilitySamples: 5 });
  assert.equal(drains, 1, "a photo scene bins the deferred index to the end");
  assert.ok(queries > 0 && photo.sun === null, "and its world occlusion holds");
});

test("visor quality requests bounded cadence and detail while reduced motion and pressure take priority", () => {
  const frame = { ...NIGHT, lights: Array.from({ length: 8 }, (_, i) => lamp(i - 4, -24)).flat() };
  for (const [quality, pressure, reduced, hz, count] of [["auto", 0, false, 15, 8], ["low", 0, false, 10, 4],
    ["high", 0, false, 30, 8], ["high", 1, false, 10, 4], ["high", 0, true, 8, 8]]) {
    const arm = load({ apex: { visorScene: () => frame }, quality, style: "scratches" });
    arm.ctx.GLX = { isMobile: true };
    arm.ctx.PerfGov = { autoShed: () => pressure, lookPostShed: () => false };
    for (let i = 0; i < 120; i++) arm.V.tick(1 / 60, true, 0, reduced);
    assert.equal(arm.V.stats().paintHz, hz);
    assert.equal(arm.V.stats().glints, count);
    assert.ok(arm.V.stats().paints <= hz * 2 + 1, "no frame-rate uploads beyond the requested cap");
    if (quality === "low" || pressure) assert.equal(arm.calls.stroke, 0, "low detail drops decorative spokes");
  }
});

test("Auto increases updates for substantial camera movement but ignores tiny helmet jitter", () => {
  const make = () => {
    const arm = load({ style: "compact" });
    // A directional sun remains visible after the camera travels beyond the point lamp; this isolates
    // update cadence from the independent optimization that hides an entirely unlit reflection canvas.
    const G = { camEye: [0, 1, 0], camTgt: [0, 1, -10], camFov: 62, frame: { ...DAY, sunDir: [0, 0.1, -0.995], lights: lamp(0, -24) } };
    arm.V.bind(G); return { ...arm, G };
  };
  const jitter = make(), moving = make();
  for (let i = 0; i < 120; i++) {
    jitter.G.camTgt[0] = Math.sin(i) * 0.001;
    jitter.V.tick(1 / 60, true, 0, false);
    moving.G.camEye[0] = i * 0.6; moving.G.camTgt[0] = i * 0.6;
    moving.V.tick(1 / 60, true, 0, false);
  }
  assert.equal(jitter.V.stats().paintHz, 15);
  assert.equal(moving.V.stats().paintHz, 30);
  assert.ok(moving.V.stats().paints <= 61, "moving paint remains capped at 30Hz");
});

test("water lighting field reuses slots, shares visible source colors and clears on exit", () => {
  const frame = { ...NIGHT, lights: lamp(0, -24, [12000, 3000, 1000]) };
  const arm = load({ apex: { visorScene: () => frame }, reflections: "strong" });
  const field = arm.V.lightField(), slot = field.sources[0], rgb = slot.rgb;
  arm.V.tick(1 / 60, true, 0, false);
  assert.equal(arm.V.lightField(), field); assert.equal(field.sources[0], slot); assert.equal(slot.rgb, rgb);
  assert.equal(field.count, 1); assert.equal(field.active, true);
  assert.ok(slot.x > 0 && slot.x < 1 && slot.y > 0 && slot.y < 1 && slot.r > 0 && slot.r < 1);
  assert.equal(slot.rgb[0], 1); assert.ok(slot.rgb[1] > slot.rgb[2]);
  assert.ok(field.ambientStrength > 0);
  arm.V.tick(0, false, 0, false);
  assert.equal(field.active, false); assert.equal(field.count, 0); assert.equal(field.ambientStrength, 0);
});

test("lens water on cockpit, hood and T-cam reaches the post pass only while the field exists", () => {
  const { V, ctx } = load({ reflections: "off", refraction: "off" });
  const water = { data: new Uint8Array(16), size: 2, x: 0.2, y: 0.3, revision: 4 };
  const hud = { hidden: false, isConnected: true };
  ctx.Droplets = { waterLens: () => water };
  ctx.document.getElementById = (id) => (id === "hud" ? hud : null);
  ctx.document.body.matches = (sel) => sel.indexOf("data-helmet-cam") < 0;
  const frame = V.frameLens();
  assert.equal(frame.water, water);
  assert.equal(frame.bend, null);
  assert.equal(frame.light, null);
  ctx.Droplets = { waterLens: () => null };
  assert.equal(V.frameLens(), null);
  ctx.Droplets = { waterLens: () => water };
  ctx.document.body.matches = () => false;
  assert.equal(V.frameLens(), null);
});

test("frame lens can carry water displacement independently of dry visor reflection", () => {
  const { V, ctx } = load({ reflections: "off", refraction: "off" });
  const water = { data: new Uint8Array(16), size: 2, x: 0.01, y: 0.02, revision: 1 };
  ctx.Droplets = { waterLens: () => water };
  ctx.document.body.matches = () => true;
  ctx.document.getElementById = id => id === "hud" ? { hidden: false } : null;
  const frame = V.frameLens();
  assert.equal(frame.water, water); assert.equal(frame.light, null); assert.equal(frame.bend, null);
  ctx.document.body.matches = () => false;
  assert.equal(V.frameLens(), null, "hidden HUD does not expose water to the post pass");
});

test("visor scene diagnostics omit spatial indexes without losing live occlusion references", () => {
  const { V } = load();
  const track = { _lightOccluders: { boxes: [{ secretLargeGeometry: new Float32Array(4096) }] } };
  const G = { camEye: DAY.eye, camTgt: DAY.tgt, camFov: 62, frame: DAY, track };
  V.setCockpitOccluder(haloBlocker(), identityModel());
  const first = V.sceneFromG(G), second = V.sceneFromG(G);
  assert.equal(first, second, "sceneFromG reuses one hoisted object");
  assert.equal(first.track, track); assert.ok(first.occluder.triangles.length > 0);
  const snap = V.captureSnapshot(G);
  const json = JSON.parse(JSON.stringify(snap.scene));
  assert.equal(json.track, undefined); assert.equal(json.occluder, undefined);
  assert.deepEqual(json.eye, DAY.eye);
  assert.ok(JSON.stringify(snap.scene).length < 1000, "diagnostic output cannot balloon with cockpit or world geometry");
  G.track = {};
  assert.equal(V.sceneFromG(G).track, G.track);
  assert.equal(snap.scene.track, track, "captureSnapshot keeps the prior track reference");
});

test("fully occluded lamp lists have bounded candidate and sample work without inventing glare", () => {
  const { V } = load();
  V.setCockpitOccluder(haloBlocker(), identityModel());
  const lights = Array.from({ length: 100 }, () => lamp(0, -24)).flat();
  const scene = visorScene(V, { ...NIGHT, lights });
  for (const [glintLimit, visibilitySamples, candidates] of [[8, 9, 32], [8, 5, 32], [4, 1, 16], [2, 1, 16], [0, 9, 0]]) {
    const before = V.stats();
    const map = V.lightMap(scene, 852, 393, { glintLimit, visibilitySamples });
    assert.equal(map.glints.length, 0, "fully hidden sources never produce substitute glare");
    assert.equal(V.stats().visibilityCandidates - before.visibilityCandidates, candidates);
    assert.equal(V.stats().visibilityRays - before.visibilityRays, candidates * visibilitySamples,
      "even 100 blocked sources cannot exceed the candidate disk-sample budget");
  }
  const dimVisibleTail = [...lights, ...lamp(6, -40)];
  const omitted = V.lightMap(visorScene(V, { ...NIGHT, lights: dimVisibleTail }), 852, 393, { glintLimit: 8, visibilitySamples: 9 });
  assert.equal(omitted.glints.length, 0, "a visible but lower-ranked source past the ceiling is intentionally omitted");
});

test("real foliage index removes all hidden solar effects while preserving adjacent sky", () => {
  const { V, ctx } = load();
  const geom = vm.runInContext(read("js/track/core/geom.js") + ";TrackGeom", ctx, { filename: absSrc("js/track/core/geom.js") });
  ctx.TrackGeom = geom;
  vm.runInContext(read("js/track/scenery/geo-buffers.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/track/scenery/geo-buffers.js") });
  const models = vm.runInContext(read("js/track/scenery/models.js") + ";TrackModels", ctx, { filename: absSrc("js/track/scenery/models.js") });
  const records = [];
  models.lightPrimitive(records, { _mat: geom.MAT.FOLIAGE }, "cone", [[0, 0, -20], 4, 12, [.2, .4, .1], 7]);
  const track = { _lightOccluders: geom.lightIndex(records) };
  for (const samples of [1, 5, 9]) {
    const hidden = V.lightMap({ ...DAY, track, sunDir: [0, 0.1, -0.995] }, 852, 393, { visibilitySamples: samples });
    assert.equal(hidden.sun, null); assert.equal(hidden.rays, null); assert.equal(hidden.ghost, null); assert.equal(hidden.rim, null);
    const clear = V.lightMap({ ...DAY, track, sunDir: [.4, .1, -.91] }, 852, 393, { visibilitySamples: samples });
    assert.ok(clear.sun && clear.rays, "sun beside the crown still lights the visor");
  }
});

test("photo visor lighting paints the captured angle without changing the driving lens or clearing the scene", () => {
  const { V, calls, live } = load({ helmet: false });
  const g = ctx2d(calls), canvas = { width: 3840, height: 2160, getContext: () => g };
  let saves = 0, restores = 0;
  g.save = () => saves++; g.restore = () => restores++;
  const G = { camEye: DAY.eye, camTgt: DAY.tgt, camFov: DAY.fov, camRoll: 0, frame: { ...DAY, sunDir: [.15, .15, -1] } };
  const stats = JSON.stringify(V.stats());
  assert.equal(V.captureLight(canvas, G, { level: "off" }), null);
  assert.equal(calls.gradients, 0);
  const sun = V.captureLight(canvas, G, { level: "medium", beams: "medium", style: "classic" });
  assert.ok(sun.sun && sun.rays); assert.ok(calls.gradients > 0);
  assert.equal(calls.clear, 0, "the rendered photograph must survive compositing");
  assert.equal(saves, restores);
  assert.equal(live.helmet, false); assert.equal(calls.portWrites, 0);
  assert.equal(JSON.stringify(V.stats()), stats, "photo exports do not mutate driving optic state");
  const coated = V.captureLight(canvas, G, { level: "medium", beams: "off", style: "compact" });
  assert.equal(coated.rays, null); assert.equal(coated.ghost, null);
  const snapshot = V.captureSnapshot(G);
  const originalX = G.frame.sunDir[0];
  G.frame.sunDir[0] = 99;
  assert.equal(snapshot.scene.sunDir[0], originalX, "snapshot does not retain mutable lighting vectors");
  const frozen = V.captureLight(canvas, { ...G, camTgt: [0, 1, 10] }, { level: "medium", snapshot });
  assert.ok(frozen.sun, "readback delay cannot change the rendered camera pose");
  G.frame.sunDir[0] = originalX;
  const behind = V.captureLight(canvas, { ...G, camTgt: [0, 1, 10] }, { level: "medium" });
  assert.equal(behind.sun, null, "changing the shot changes projected sun glare");
  const night = V.captureLight(canvas, { ...G, frame: { ...NIGHT, lights: lamp(0, -25) } }, { level: "strong", style: "scratches" });
  assert.ok(night.glints.length > 0, "night lamps also feed photo lighting");
});

// #6397: a photo from outside the car painted the helmet's port rim (the "visor surround").
// The port outline (rim sheen, fringe) is the HELMET seat's; any other angle gets light without it.
test("photo visor light strokes the port outline only for a HELMET photo; capturePort paints the bezel", () => {
  const { V, calls } = load({ helmet: false });
  const g = ctx2d(calls), canvas = { width: 1920, height: 1080, getContext: () => g };
  const strokes = [], fills = [];
  g.stroke = (p) => { calls.stroke++; strokes.push(p); };
  g.fill = (p, rule) => { if (p && p.d) fills.push({ p, rule, alpha: g.globalAlpha, filter: g.filter }); };   // path fills only (glows fill arcs)
  const G = { camEye: DAY.eye, camTgt: DAY.tgt, camFov: DAY.fov, camRoll: 0, frame: { ...DAY, sunDir: [.15, .15, -1] } };
  const outside = V.captureLight(canvas, G, { level: "strong", beams: "medium", style: "classic" });
  assert.ok(outside.rim, "the sun gives the visor a rim term to paint");
  assert.equal(strokes.filter((p) => p && p.d).length, 0, "no port-shaped stroke from outside the car");
  strokes.length = 0;
  V.captureLight(canvas, G, { level: "strong", beams: "medium", style: "classic", helmet: true });
  const port = strokes.filter((p) => p && p.d);
  assert.ok(port.length >= 1, "the helmet photo carries the rim sheen");
  for (const p of port) assert.ok(p.d.startsWith("M") && p.d.includes("C") && p.d.endsWith("Z"), "traced on the eye port");
  assert.equal(fills.length, 0, "light never fills a port-shaped path");
  assert.equal(V.capturePort(canvas), true);
  assert.equal(fills.length, 2, "soft falloff, then the edge");
  assert.deepEqual(fills.map((f) => [f.rule, f.alpha]), [["evenodd", 0.55], ["evenodd", 0.93]]);
  for (const f of fills) assert.ok(f.p.d.startsWith("M-400,-400H2320V1480H-400ZM"), "an over-sized frame, then the port cut out of it");
  assert.equal(fills[1].p.d, "M-400,-400H2320V1480H-400Z" + V.portPath(1920, 1080, 0), "the edge is the true port");
  assert.equal(V.capturePort({ width: 0, height: 0, getContext: () => g }), false);
});

// #8172: a Helmet NARROW photo drew whichever port the last rendered camera left behind (the Standard
// 72 px slot after a Chase frame, the 54.72 px slit after a Helmet frame). The aperture is the saved setting's.
test("#8172 photo port and rim follow the saved visor shape, not the previously rendered camera", () => {
  const shot = (V, calls) => {
    const g = ctx2d(calls), canvas = { width: 1920, height: 1080, getContext: () => g }, paths = [];
    g.stroke = (p) => { if (p && p.d) paths.push(p.d); };
    g.fill = (p) => { if (p && p.d) paths.push(p.d); };
    const G = { camEye: DAY.eye, camTgt: DAY.tgt, camFov: DAY.fov, camRoll: 0, frame: { ...DAY, sunDir: [.15, .15, -1] } };
    V.captureLight(canvas, G, { level: "strong", beams: "medium", style: "classic", helmet: true });
    assert.equal(V.capturePort(canvas), true);
    return paths;
  };
  const narrow = load({ apex: { visorScene: () => DAY } });
  narrow.live.shape = "slit";
  const slitEdge = narrow.V.portPath(1920, 1080, 0, "slit");
  narrow.live.helmet = false;
  narrow.V.tick(1 / 60, true, 0, false);                      // a Chase frame: no helmet seat, the port is never sized
  const afterChase = shot(narrow.V, narrow.calls);
  narrow.live.helmet = true;
  narrow.V.tick(1 / 60, true, 0, false);                      // a driving Helmet frame
  const afterHelmet = shot(narrow.V, narrow.calls);
  assert.deepEqual(afterChase, afterHelmet, "the same saved shot gives the same aperture after either camera");
  assert.ok(afterChase.some((d) => d.endsWith(slitEdge)), "the photo bezel is the NARROW port");
  // A shape changed while another camera rendered: the photo follows the setting, not the last helmet frame.
  const changed = load({ apex: { visorScene: () => DAY } });
  changed.V.tick(1 / 60, true, 0, false);                     // helmet frame at STANDARD
  changed.live.shape = "slit"; changed.live.helmet = false;
  changed.V.tick(1 / 60, true, 0, false);                     // then Chase
  assert.deepEqual(shot(changed.V, changed.calls), afterHelmet);
});

test("#7385 A8: lightMap pools glint records instead of allocating per paint", () => {
  const { V } = load();
  const scene = { ...NIGHT, lights: new Float32Array(lamp(0, -40)) };
  V.lightMap(scene, 844, 390, { level: 1 });
  const pooled = V.peekGlintPool(0);
  const first = V.lightMap(scene, 844, 390, { level: 1 });
  // #11671 C3: identity across paints, no marker field written per glint.
  assert.equal(V.peekGlintPool(0), pooled, "internal glint records are reused");
  assert.equal(pooled.x, first.glints[0].x, "the pooled record carries this paint's glint");
  const second = V.lightMap(scene, 844, 390, { level: 1 });
  assert.deepEqual(second, first, "numeric output stays identical");
});

test("#7385 A10: frameLens caches hud and droplet nodes across repeated presents", () => {
  let lookups = 0;
  const { V, ctx } = load({ apex: { visorScene: () => DAY }, refraction: "medium" });
  const hud = { hidden: false, isConnected: true };
  const drops = { hidden: true, isConnected: true };
  ctx.document.body.matches = () => true;
  ctx.document.getElementById = (id) => {
    lookups++;
    return id === "hud" ? hud : id === "fx-droplets" ? drops : null;
  };
  V.tick(1 / 60, true, 0, false);
  lookups = 0;
  for (let i = 0; i < 100; i++) V.frameLens();
  assert.ok(lookups <= 2, `cached DOM nodes, got ${lookups} getElementById calls over 100 presents`);
});

test("a paused Helmet FOV change reprojects the glint once, at the new FOV (#8165)", () => {
  const scene = { ...DAY, sunDir: [0.2, 0.15, -0.968], fov: 62 };
  const { V } = load({ apex: { visorScene: () => scene } });
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const sunAt = () => { const f = V.lightField(); return f.active && f.count ? [r3(f.sources[0].x), r3(f.sources[0].y)] : null; };   // 0..1 of the frame
  V.tick(1 / 60, true, 0, false);
  V.tick(0, true, 0, false);
  const paints = V.stats().paints, before = sunAt();
  assert.ok(before, "the sun glint is published in view");
  V.tick(0, true, 0, false);
  assert.equal(V.stats().paints, paints, "an unchanged paused view does not repaint");
  scene.fov = 80;                                   // the world camera's new FOV, pause held
  V.tick(0, true, 0, false);
  assert.equal(V.stats().paints, paints + 1, "the paused FOV change repaints without a resume");
  const want = V.lightMap(scene, 844, 390).sun;
  assert.deepEqual(sunAt(), [r3(want.x / 844), r3(want.y / 390)], "the glint uses the new FOV's projection");
  assert.notDeepEqual(sunAt(), before, "the glint moved with the FOV");
  V.tick(0, true, 0, false);
  assert.equal(V.stats().paints, paints + 1, "it refreshes once, not every paused frame");
  // The same holds for a paused tuner offset: every projection slot (eye, tgt, roll) counts, once each.
  let n = paints + 1;
  for (const edit of [() => { scene.eye = [0, 1.2, 0]; }, () => { scene.tgt = [0.5, 1, -10]; }, () => { scene.roll = 0.05; }]) {
    edit();
    V.tick(0, true, 0, false);
    assert.equal(V.stats().paints, ++n, "a paused camera offset repaints once");
    V.tick(0, true, 0, false);
    assert.equal(V.stats().paints, n, "and only once");
  }
});

// #9278 m2 characterization pin: the light model (lightMap, lightField) and the port geometry (portBox, portPath,
// portImage) for fixed inputs, recorded on tip 912d964f. A carve that splits visor-optics.js must leave every
// digest unchanged; a digest that moves is a behaviour change, not a re-pin.
function pinDigest(v) {
  const walk = (x, d) => {
    if (x === null || typeof x === "number" || typeof x === "string" || typeof x === "boolean") return x;
    if (x === undefined) return "<u>";
    if (typeof x === "function") return "<fn>";
    if (typeof x !== "object" || d > 6) return "<ref>";
    return ArrayBuffer.isView(x) || Array.isArray(x) ? Array.from(x, (e) => walk(e, d + 1))
      : Object.fromEntries(Object.keys(x).sort().map((k) => [k, walk(x[k], d + 1)]));
  };
  return createHash("sha256").update(JSON.stringify(walk(v, 0))).digest("hex").slice(0, 16);
}
// field re-pinned by #11209 v1: the haze-only NIGHT scene now keeps its published field (ambient lane) instead of wiping it.
const OPTICS_PIN = { port: "6d8be244412fc5d4", light: "2cf506c781782139", field: "769737d6da2b5cb7" };
test("#9278 m2: visor light model and port geometry are pinned for fixed inputs", () => {
  const { V } = load();
  const sizes = [[844, 390], [852, 393], [1728, 1117], [390, 844]], shapes = ["standard", "slit", "panoramic"];
  const port = sizes.flatMap(([w, h]) => shapes.map((shape) => [V.portBox(w, h, shape), V.portPath(w, h, 0, shape), V.portPath(w, h, 7.5, shape),
    V.portImage(w, h, { shape }), V.portImage(w, h, { shape, tint: [80, 61, 32], tintAlpha: 0.4 })]));
  const lamps = new Float32Array(Array.from({ length: 6 }, (_, i) => lamp(i * 3 - 8, -40 + i * 5)).flat());
  const scenes = [DAY, NIGHT, { ...NIGHT, lights: lamps }, { ...DAY, sunDir: [0.5, 0.3, -0.81] }, { ...DAY, sunDir: [0, 0.99, -0.14] }];
  const opts = [{ level: 1 }, { level: 1.5, fringe: 1 }, { level: 1, smoke: true, tint: [80, 61, 32] }, { level: 1, style: "modern", beams: 2 },
    { level: 1, glare: 0.3, bloom: 1.4, visibilitySamples: 4 }];
  const light = scenes.flatMap((sc) => opts.map((o) => pinDigest(V.lightMap(sc, 844, 390, o))));   // digest at once: a pooled result is overwritten
  const field = [];
  for (const sc of scenes) {
    const arm = load({ apex: { visorScene: () => sc }, reflections: "strong" });
    arm.V.tick(1 / 60, true, 0, false);
    field.push(pinDigest(arm.V.lightField()));
  }
  const got = { port: pinDigest(port), light: pinDigest(light), field: pinDigest(field) };
  if (process.env.PIN_PRINT) console.log("optics", JSON.stringify(got));
  assert.deepEqual(got, OPTICS_PIN, "the visor light/port snapshot moved");
});

// #10661 F1: the disk's "up" axis had ux/uz sign-flipped (u·dir = −sin 2·elev), so vertical samples slid along the ray.
test("#10661 F1: occlusion disk samples stay perpendicular to the source at every elevation", () => {
  const { ctx } = load();
  const L = vm.runInContext("VisorLight", ctx);
  for (const elev of [0, 20, 45, 70]) {
    for (const az of [0, 35, 120, 250]) {
      const e = elev * Math.PI / 180, a = az * Math.PI / 180;
      const dir = [Math.cos(e) * Math.sin(a), Math.sin(e), -Math.cos(e) * Math.cos(a)];
      const { rx, rz, ux, uy, uz } = L.diskBasis(dir[0] * 3, dir[1] * 3, dir[2] * 3);   // an unnormalised direction
      assert.ok(Math.abs(ux * dir[0] + uy * dir[1] + uz * dir[2]) < 1e-9, `up ⟂ dir at ${elev}°/${az}°`);
      assert.ok(Math.abs(rx * dir[0] + rz * dir[2]) < 1e-9, `right ⟂ dir at ${elev}°/${az}°`);
      assert.ok(Math.abs(Math.hypot(ux, uy, uz) - 1) < 1e-9, "up is a unit vector");
    }
  }
});

test("#10661 F1: a blocker over the lower half of a 45° sun gives a partial eclipse", () => {
  const { V } = load();
  const s = Math.SQRT1_2, dir = [0, s, -s], up = [0, s, s], right = [1, 0, 0];
  // A 10 m plane facing the sun, covering the disk below an edge just under its centre: the three lower samples.
  const P = (a, b) => [0, 1, 2].map((k) => 10 * dir[k] + a * right[k] + b * up[k]);
  const [p0, p1, p2, p3] = [P(-5, -5), P(5, -5), P(5, -0.01), P(-5, -0.01)];
  const tri = [...p0, ...p1, ...p2, ...p0, ...p2, ...p3];
  const bounds = [0, 1, 2].map((k) => Math.min(p0[k], p1[k], p2[k], p3[k])).concat([0, 1, 2].map((k) => Math.max(p0[k], p1[k], p2[k], p3[k])));
  V.setCockpitOccluder({ triangles: new Float32Array(tri), bounds }, identityModel());
  V.lightMap(visorScene(V, { ...DAY, eye: [0, 0, 0], tgt: [0, 0, -10], sunDir: dir }), 852, 393, { visibilitySamples: 9, smoothVisibility: true });
  const vis = V.peekCoverage(Infinity, 0, 0);
  assert.ok(vis > 0 && vis < 1, `half-covered sun is partially visible (got ${vis})`);
});

// #10661 F3: the live tick reads lightMap synchronously, so it gets the pooled map; photo capture still detaches.
test("#10661 F3: live lightMap reuses its pooled map; captureLight returns a detached copy", () => {
  const { rawV, calls } = load({ helmet: false });
  const frame = { ...NIGHT, lights: lamp(0, -25) };
  const scene = visorScene(rawV, frame);
  const a = rawV.lightMap(scene, 852, 393), g0 = a.glints[0];
  assert.ok(g0, "the lamp lights a glint");
  const b = rawV.lightMap(scene, 852, 393);
  assert.equal(b, a); assert.equal(b.glints[0], g0, "consecutive live calls reuse the pooled glint");
  const k = g0.k;
  const g = ctx2d(calls), canvas = { width: 852, height: 393, getContext: () => g };
  const shot = rawV.captureLight(canvas, { camEye: frame.eye, camTgt: frame.tgt, camFov: frame.fov, camRoll: 0, frame }, { level: "light" });
  assert.ok(shot.glints.length > 0);
  assert.notEqual(shot.glints[0], rawV.lightMap(scene, 852, 393).glints[0], "the photo map is not the pool");
  shot.glints[0].k = 999; shot.glints[0].rgb[0] = 999;
  const next = rawV.lightMap(scene, 852, 393);
  assert.equal(next.glints[0].k, k); assert.notEqual(next.glints[0].rgb[0], 999, "mutating the photo copy leaves the next map unchanged");
  const det = rawV.lightMap(scene, 852, 393, { detach: true });
  assert.notEqual(det.glints[0], next.glints[0], "detach returns a fresh map");
});

// #10711 F6: frameLens runs once per present; the helmet gate and the HUD gate share ONE selector match.
test("#10711 F6: frameLens asks body.matches at most once per present", () => {
  const { V, ctx } = load({ reflections: "off", refraction: "off" });
  const water = { data: new Uint8Array(16), size: 2, x: 0.2, y: 0.3, revision: 4 };
  const hud = { hidden: false, isConnected: true };
  ctx.Droplets = { waterLens: () => water };
  ctx.document.getElementById = (id) => (id === "hud" ? hud : null);
  let n = 0, up = true;
  ctx.document.body.matches = () => { n++; return up; };
  for (const helmet of [false, true]) {
    ctx.document.body.hasAttribute = (k) => k === "data-helmet-cam" && helmet;
    n = 0; up = true;
    assert.equal(V.frameLens().water, water, `water reaches the post pass (helmet ${helmet})`);
    assert.equal(n, 1, `one match per present (helmet ${helmet})`);
    n = 0; up = false;
    assert.equal(V.frameLens(), null, `a hidden HUD gates both (helmet ${helmet})`);
    assert.equal(n, 1);
  }
});

// #11209 v1: a haze-only hide (dim sky, no sun, no lamps) keeps the field it just published: droplets still read the
// ambient lane, and the revision steps once per paint instead of twice (publish, then clear).
test("#11209 v1: a haze-only hide keeps the published light field and its ambient", () => {
  const frame = { ...NIGHT, lights: null };
  const arm = load({ apex: { visorScene: () => frame }, reflections: "strong" });
  assert.ok(arm.V.lightMap(frame, 844, 390, { level: 1.6 }).haze < 0.004, "the fixture is a haze-only hide");
  const field = arm.V.lightField(), rev = field.revision;
  arm.V.tick(1 / 60, true, 0, false);
  assert.equal(arm.calls.inserted.hidden, true, "the visor layer stays hidden");
  assert.equal(field.active, true, "the field stays published");
  assert.ok(field.ambientStrength > 0 && field.ambient[2] > 0, "the ambient lane survives the hide");
  assert.equal(field.revision, rev + 1, "one revision step per paint");
  arm.V.tick(0, false, 0, false);
  assert.equal(field.active, false, "a real exit still clears it");
});

// #11209 v2: lightMap pools its lamp candidates and the sun colour; the output is unchanged on a lamp-heavy fixture.
const LAMP_FIELD_PIN = "42e0bbe273c6eaeb";
test("#11209 v2: lightMap's pooled lamp loop keeps its output and allocates no per-lamp arrays", () => {
  const { V } = load();
  const tints = [[12000, 11500, 10000], [12000, 3000, 1000], [400, 400, 400], [3000, 9000, 12000]];
  const lamps = new Float32Array(Array.from({ length: 48 }, (_, i) => {
    const r = lamp((i % 12) * 4 - 22, -12 - Math.floor(i / 12) * 18 + (i % 3), tints[i % 4]);
    if (i % 7 === 0) r[2] = 30;                 // behind the eye
    if (i % 11 === 0) r[14] = 0;                // a fixture-less fill
    return r;
  }).flat());
  const scenes = [{ ...NIGHT, lights: lamps }, { ...DAY, sunDir: [0.2, 0.15, -0.97], lights: lamps }, { ...DUSK_PIN, lights: lamps }];
  const opts = [{ level: 1 }, { level: 1.6, beams: 2, glare: 0.3 }, { level: 1, style: "compact" }, { level: 1, style: "scratches", glintLimit: 3 },
    { level: 1.2, smoke: true, tint: [80, 61, 32] }];
  const got = pinDigest(scenes.flatMap((sc) => opts.map((o) => pinDigest(V.lightMap(sc, 852, 393, o)))));
  if (process.env.PIN_PRINT) console.log("lamps", got);
  assert.equal(got, LAMP_FIELD_PIN, "lightMap output moved");
  const src = read("js/fx/visor-optics-light.js");
  const loop = src.slice(src.indexOf("function lightMap("), src.indexOf("_glintBuf.sort(glintSort)"));
  assert.ok(loop.length > 1000, "the lamp loop is found");
  assert.ok(!loop.includes("lum(["), "no temp array for a lamp's luminance");
  assert.ok(!/rgb: \[L\[/.test(loop) && !/const rgb = \[/.test(loop), "no fresh rgb arrays per lamp or for the sun");
});
const DUSK_PIN = { ...DAY, sunDir: [0, 0.094, -0.996], sunColor: [1.2, 0.7, 0.4], ambientSky: [0.12, 0.1, 0.14] };

// #11209 v3: setOccluder returns a bitmask (bit 0 repaint, bit 1 paint now).
test("#11209 v3: setOccluder's bitmask for set, same-matrix, moved and drop", () => {
  const { ctx } = load();
  const L = vm.runInContext("VisorLight", ctx), geo = haloBlocker(), m = identityModel();
  assert.equal(L.setOccluder(null, null), 0, "no blocker, none before: nothing");
  assert.equal(L.setOccluder(geo, m), 3, "set: repaint and paint now");
  assert.equal(L.setOccluder(geo, m), 0, "same geometry, same matrix: nothing");
  const moved = identityModel(); moved[12] = 0.5;
  assert.equal(L.setOccluder(geo, moved), 1, "same geometry, moved matrix: repaint only");
  assert.equal(L.setOccluder(haloBlocker(), moved), 3, "a new geometry: repaint and paint now");
  assert.equal(L.setOccluder(null, null), 3, "drop: repaint and paint now");
  assert.equal(L.setOccluder(null, null), 0, "drop again: nothing");
  L.setOccluder(geo, m);
  assert.equal(L.setOccluder(geo, new Float32Array(16)), 3, "a singular matrix drops the blocker");
});

// #11671 C1a: a dry frame without the helmet camera returns before the selector match.
test("#11671 C1a: frameLens skips body.matches on a dry non-helmet frame", () => {
  const { V, ctx } = load({ reflections: "off", refraction: "off" });
  ctx.Droplets = { waterLens: () => null };
  ctx.document.getElementById = (id) => (id === "hud" ? { hidden: false, isConnected: true } : null);
  let n = 0;
  ctx.document.body.matches = () => { n++; return true; };
  ctx.document.body.hasAttribute = () => false;
  for (let i = 0; i < 5; i++) assert.equal(V.frameLens(), null);
  assert.equal(n, 0, "no selector match on a dry non-helmet present");
  ctx.document.body.hasAttribute = (k) => k === "data-helmet-cam";
  assert.equal(V.frameLens(), null, "an idle helmet lens (no bend, not shown) is dry too");
  assert.equal(n, 0);
});

// #11671 C1b + C2: unblock keeps the inverse for the next same-geometry set; a drop releases the mesh arrays.
test("#11671 C1b/C2: setOccluder reuses the inverse across unblock and releases arrays on a drop", () => {
  const { ctx } = load();
  const L = vm.runInContext("VisorLight", ctx), geo = haloBlocker(), m = identityModel();
  m[12] = 0.25;
  assert.equal(L.setOccluder(geo, m), 3);
  const blocker = L.occluder();
  assert.ok(blocker && blocker.triangles === geo.triangles, "the blocker holds the mesh");
  blocker.inverse[0] = 999;                     // a sentinel: a recompute would overwrite it
  L.unblock();
  assert.equal(L.occluder(), null, "unblocked");
  assert.equal(L.setOccluder(geo, m), 3, "re-blocked after an unblock: repaint and paint now, as before");
  assert.equal(L.occluder().inverse[0], 999, "same geometry and matrix: the inverse is not recomputed");
  const moved = identityModel(); moved[12] = 0.5;
  L.setOccluder(geo, moved);
  assert.equal(L.occluder().inverse[0], 1, "a moved matrix recomputes it");
  L.setOccluder(null, null);
  assert.equal(L.occluder(), null);
  for (const k of ["triangles", "positions", "indices", "nodes", "bounds"]) assert.equal(blocker[k], null, `${k} released after setOccluder(null)`);
  L.setOccluder(geo, m);
  L.setOccluder(geo, new Float32Array(16));
  for (const k of ["triangles", "positions", "indices", "nodes", "bounds"]) assert.equal(blocker[k], null, `${k} released after a singular matrix`);
  assert.equal(L.setOccluder(geo, m), 3, "a set after a drop recomputes");
  assert.ok(blocker.triangles === geo.triangles && blocker.inverse[0] === 1);
});

test("only selected visor glints need their fixture's beam weight", () => {
  const { V } = load();
  const lamps = Array.from({ length: 48 }, (_, i) => lamp(0, i - 80)).flat();
  const reads = new Set();
  for (let i = 0; i < 48; i++) {
    Object.defineProperty(lamps, 15 * i + 13, { get() { reads.add(i); return 1; } });
  }
  const scene = { ...NIGHT, lights: lamps };
  const map = V.lightMap(scene, 852, 393, { glintLimit: 2 });
  assert.equal(map.glints.length, 2);
  assert.ok(map.glints.every(g => g.beam && g.beam.dy > 0.9));
  assert.deepEqual([...reads], [47, 46], "the brightest fixtures are last in the source buffer");
  reads.clear();
  const off = V.lightMap(scene, 852, 393, { beams: 0 });
  assert.equal(off.glints.length, 8);
  assert.equal(reads.size, 0, "disabling beams skips every volume read");
});

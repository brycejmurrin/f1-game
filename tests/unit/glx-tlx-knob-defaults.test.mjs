/* glx-tlx-knob-defaults.test.mjs — GLX and TLX lit passes fall back to ONE
 * default per lighting-tuner knob (#6499, master plan #6495, #6479 item 1).
 *
 * When frame.tune lacks a knob, GLX (js/render/glx/glx.js) and TLX
 * (js/render/three/tsl-lit.js, its `k(id, lit)` helper) each upload a
 * fallback. Those fallbacks must be the TUNE_DEFS `def` (js/lighting/knobs.js)
 * — the registry PostCommon.knob reads — so a default changes in one place.
 * GLX reads either `T && T.x != null ? T.x : <lit>` or `PostCommon.knob(T,
 * "x")` (= def); the frozen table below is the effective default per id and
 * holds identically before and after the carve that moved GLX onto knob().
 *
 * The scans say which ids are read; the "uploads" test below runs both real lit
 * passes and says where each value lands. WGX's half needs the mock GPU device:
 * "WGX packs every shared lit knob" in webgpu-lifecycle.test.mjs.
 *
 * Exempt (render drift decision D4 on #6495, not settled here):
 *   fogHeight  — falls back to frame.fogHeight, not def 0.018 (both backends;
 *                not numeric, so the scans skip it);
 *   carEnvCube — literal 0 (probe off), the safe side of the tier-gated def.
 *
 * Run: node --test tests/unit/glx-tlx-knob-defaults.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { bootGlx } from "../helpers/glx-mock.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");

function tuneDefs() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(read("js/lighting/knobs.js") + "\n;this.LightKnobs = LightKnobs;", ctx,
    { filename: absSrc("js/lighting/knobs.js") });
  return ctx.LightKnobs.TUNE_DEFS;
}

const ROWS = tuneDefs();
const DEFS = Object.assign(Object.create(null), Object.fromEntries(ROWS.map((r) => [r.id, r.def])));
const GLX = stripComments(read("js/render/glx/glx.js"));
const TSL = stripComments(read("js/render/three/tsl-lit.js"));
// \s+: glx.js column-aligns its uf1 blocks (`T && T.bounceK     != null ? ...`).
const LIT_RE = /T && T\.(\w+)\s+!= null \? T\.\1\s+: (-?[\d.]+)/g;

/** id -> effective GLX fallback, from both read forms. */
function glxTable() {
  const out = Object.create(null);
  const put = (id, v) => {
    if (id in out) assert.equal(out[id], v, `glx.js reads ${id} with two different fallbacks`);
    out[id] = v;
  };
  for (const m of GLX.matchAll(LIT_RE)) put(m[1], Number(m[2]));
  for (const m of GLX.matchAll(/PostCommon\.knob\(T, "(\w+)"\)/g)) put(m[1], DEFS[m[1]]);
  // #6822: the shadow fade reads shadowStr + moonShadow through PostCommon.sunShadowStrength (knob() inside).
  if (/PostCommon\.sunShadowStrength\(/.test(GLX)) for (const id of ["shadowStr", "moonShadow"]) put(id, DEFS[id]);
  return out;
}

// Effective GLX lit-pass defaults on tip 700f50c8 (before the carve): 33 ids. Frozen.
const GLX_EXPECTED = {
  ambientMul: 1, keyMul: 1, shadowTintAmt: 0, windDir: 35, windSpeed: 1,
  matTexMix: 1, fogDensityMul: 1, shadowBias: 0.001, moonShadow: 0.25,
  shadowStr: 1.15, shadowRange: 80, mistDensity: 1, cloudShadowDim: 0.8,
  carSunGlint: 12, windowSunFlash: 1, ambContactDark: 1, specKnee: 4,
  carEnvCube: 0,
  bounceK: 0.04, mistShare: 1.5, fogClip: 0.7, glowAmp: 2.3, neonBoost: 0.6,
  pcssPen: 80, fogTint: 0, mistHeight: 0.3, wetDark: 1, puddles: 1,
  carSparkle: 1.6, fogSunCore: 0.6, lampNearClamp: 4, skyRimGlow: 1, lampWallSpill: 1,
};
const EXEMPT = new Set(["carEnvCube"]);

test("GLX lit-pass knob fallbacks match the frozen table", () => {
  assert.deepEqual({ ...glxTable() }, GLX_EXPECTED);
});

test("every non-exempt GLX fallback is the TUNE_DEFS def", () => {
  for (const [id, v] of Object.entries(glxTable())) {
    if (EXEMPT.has(id)) continue;
    assert.ok(id in DEFS, `${id} is not a TUNE_DEFS id`);
    assert.equal(v, DEFS[id], `glx.js falls back to ${v} for ${id}, TUNE_DEFS def is ${DEFS[id]}`);
  }
});

test("tsl-lit.js reads every knob GLX reads, and restates no literal", () => {
  assert.doesNotMatch(TSL, /\bk\("\w+", /, "tsl-lit.js restates a knob literal: k(id) reads TUNE_DEFS");
  const ids = new Set([...TSL.matchAll(/\bk\("(\w+)"\)/g)].map((m) => m[1]));
  if (/PostCommon\.sunShadowStrength\(/.test(TSL)) for (const id of ["shadowStr", "moonShadow"]) ids.add(id);
  assert.deepEqual(Object.keys(GLX_EXPECTED).filter((id) => !EXEMPT.has(id) && !ids.has(id)), []);
});

// A frame on which every knob is visible: unit amounts under the multipliers, a full key light, the sun map on.
const FRAME = { ambientSky: [1, 1, 1], ambientGround: [1, 1, 1], fogDensity: 1, groundMist: 1, sunColor: [1, 1, 1] };
// ...and the dim clear night where MOON SHADOWS, not the key, sets the shadow strength.
const NIGHT = { ...FRAME, sunColor: [0, 0, 0], moonGate: 1 };

/** GLX: the last value begin() sent to each lit uniform. */
function glxUploads() {
  const h = bootGlx();
  h.GLX.setMaterialMaps({ albedo: {}, normal: {}, scales: Array(17).fill(2) });
  const at = Object.create(null);
  return (frame) => {
    h.reset();
    h.GLX.begin(h.frame(frame));
    for (const [name, a] of h.calls) {
      if (!/^uniform\d/.test(name) || !a[0]) continue;
      at[a[0].name] = typeof a[1] === "number" && a.length > 2 ? a.slice(1) : a[1].length ? [...a[1]] : [a[1]];
    }
    return { ...at };
  };
}

/** TLX: every uniform of the real lit factory after updateFrame(), under GLX's uniform names. */
async function tlxUploads() {
  installThreeGlobals();
  globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
  const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
  for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/post-common.js", "js/render/shared/assets.js",
    "js/render/three/tsl-chunks.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js"])
    vm.runInThisContext(read(f), { filename: absSrc(f) });
  const m4 = new THREE.Matrix4().elements;
  const lit = globalThis.TLXShaders.lit(THREE, THREE.TSL, { chunks: globalThis.TLXShaders.chunks(THREE, THREE.TSL), maxLights: 16,
    shadow: { sunTex: new THREE.DepthTexture(1, 1), sunSize: 1, S: { enabled: true, lightVP: m4, lampLightVP: m4, lampArmed: false, lampIdx: -1 } } });
  return (frame) => {
    lit.updateFrame({ sunDir: [0, 1, 0], eye: [0, 2, 0], ...frame });
    const at = Object.create(null);
    for (const [name, u] of Object.entries(lit.uniforms)) {
      const v = u && u.value;
      if (typeof v === "number") at["u" + name[0].toUpperCase() + name.slice(1)] = [v];
      else if (v && v.toArray) at["u" + name[0].toUpperCase() + name.slice(1)] = v.toArray();
    }
    return at;
  };
}

// Where a knob's value lands: the uniform its registry row names (`u`), or the shared one written here.
const wind = (deg, speed) => [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180), speed];
const LANDS = {
  ambientMul: (v) => ({ uAmbSky: [v, v, v], uAmbGround: [v, v, v] }),
  windDir: (v) => ({ uWind: wind(v, DEFS.windSpeed) }),
  windSpeed: (v) => ({ uWind: wind(DEFS.windDir, v) }),
  moonShadow: (v) => ({ uShadowStr: [DEFS.shadowStr * v] }),
};
const near = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 1e-6 * Math.max(1, Math.abs(b[i])));

test("GLX and TLX upload every shared knob to its own uniform, and its def when frame.tune lacks it", async () => {
  for (const [backend, upload] of [["GLX", glxUploads()], ["TLX", await tlxUploads()]]) {
    for (const id of Object.keys(GLX_EXPECTED).filter((k) => !EXEMPT.has(k))) {
      const frame = id === "moonShadow" ? NIGHT : FRAME;
      const lands = LANDS[id] || ((v) => ({ [ROWS.find((r) => r.id === id).u]: [v] }));
      const probe = DEFS[id] * 0.5 + 0.2;
      const base = upload({ ...frame, tune: {} }), moved = upload({ ...frame, tune: { [id]: probe } });
      for (const [at, v, what] of [[base, DEFS[id], "no tune"], [moved, probe, `tune.${id} = ${probe}`]])
        for (const [u, want] of Object.entries(lands(v)))
          assert.ok(at[u] && near(at[u], want), `${backend} ${id}, ${what}: ${u} is ${at[u]}, expected ${want}`);
      const changed = Object.keys(moved).filter((u) => !base[u] || !near(moved[u], base[u])).sort();
      assert.deepEqual(changed, Object.keys(lands(probe)).sort(), `${backend}: ${id} moves another knob's uniform`);
    }
  }
});

test("glx.js reads knobs through PostCommon.knob, literals only for the exempt ids", () => {
  const lit = [...GLX.matchAll(LIT_RE)].map((m) => m[1]);
  assert.deepEqual(lit, ["carEnvCube"], "a GLX knob fallback restates a literal: use PostCommon.knob(T, id)");
});

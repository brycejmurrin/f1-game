// surface-id-parity — a car surface id means the same thing in all three
// shading languages, or it means nothing.
//
// A Car3D surface id (js/car/car3d.js SURFACES) is not a uniform: it rides in
// the vertex stream and every backend's lit shader branches on it by hand.
// GLX writes `surfaceId == 24`, WGSL writes `surfaceId == 24`, TSL writes
// `surfaceId.equal(24.0)` — three hand-maintained copies of one table, in three
// languages, in three files. Adding a surface means editing all three, and
// forgetting one is silent: the id simply falls through to the default branch
// on that backend and the car looks subtly wrong there and nowhere else.
//
// backend-surface-parity.test.mjs guards the JS METHOD surface. It does not see
// this: it passed unchanged through the commit that added SURFACES.visor to
// three shaders, because method names did not move. This file is the shader-side
// half of that guard.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeFakeGL, installThreeGlobals } from "../helpers/fake-webgl2.mjs";
import { bootGlx } from "../helpers/glx-mock.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { ROOT, read } from "../helpers/root.mjs";


// The three lit shaders and how each spells "this fragment's surface is N".
const BACKENDS = {
  GLX: { file: "js/render/glx/shaders/glsl-lit.js", re: /surfaceId\s*==\s*(\d+)\b/g,
         bound: /classifiedCar\s*=\s*surfaceId\s*>=\s*20\s*&&\s*surfaceId\s*<=\s*(\d+)/ },
  WGX: { file: "js/render/webgpu/wgsl-chunks.js", re: /surfaceId\s*==\s*(\d+)\b/g,
         bound: /classifiedCar\s*=\s*surfaceId\s*>=\s*20\s*&&\s*surfaceId\s*<=\s*(\d+)/ },
  TLX: { file: "js/render/three/tsl-lit.js", re: /surfaceId\.equal\((\d+)(?:\.0)?\)/g,
         bound: /surfaceId\.lessThanEqual\((\d+)(?:\.0)?\)/ },
};

// Comments out first: a commented-out `surfaceId == 24` branch must not satisfy
// the scan (shader text lives in template strings, which use the same // and /* */).
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/[^\n]*/g, "$1");
const idsIn = (b) => {
  const src = stripComments(read(b.file));
  return { ids: new Set([...src.matchAll(b.re)].map((m) => Number(m[1]))),
           bound: Number((src.match(b.bound) || [])[1]) };
};

test("every car surface id is branched on in all three shading languages", () => {
  const seen = Object.fromEntries(Object.entries(BACKENDS).map(([k, b]) => [k, idsIn(b)]));
  // Tripwire: a regex that silently stops matching reads as "no gaps".
  for (const [name, { ids }] of Object.entries(seen))
    assert.ok(ids.size >= 8, `${name}: found only ${ids.size} surface-id branches — the scanner stopped matching`);

  const union = new Set(Object.values(seen).flatMap(({ ids }) => [...ids]));
  for (const [name, { ids }] of Object.entries(seen)) {
    const missing = [...union].filter((id) => !ids.has(id)).sort((a, b) => a - b);
    assert.deepEqual(missing, [],
      `${name} (${BACKENDS[name].file}) never branches on surface id ${missing.join(", ")} — ` +
      `the other backends do, so that surface silently falls through to the default there`);
  }
});

test("classifiedCar's upper bound covers every id each backend branches on", () => {
  for (const [name, b] of Object.entries(BACKENDS)) {
    const { ids, bound } = idsIn(b);
    assert.ok(Number.isFinite(bound), `${name}: could not read the classifiedCar upper bound`);
    const over = [...ids].filter((id) => id >= 20 && id > bound).sort((a, b2) => a - b2);
    assert.deepEqual(over, [],
      `${name}: surface id ${over.join(", ")} is branched on but sits ABOVE classifiedCar's ${bound}, ` +
      `so the branch is dead — the id takes the non-car path before it is ever reached`);
  }
});

test("every id the shaders branch on is a real Car3D surface, and vice versa", () => {
  // SURFACES / FINISH_SURFACE live in car-materials.js (pure-moved from car3d); the
  // REAL tables, evaluated, not a regex over them.
  const ctx = vm.createContext({});
  vm.runInContext(read("js/car/car-materials.js").replace(/^const CarMaterials\b/m, "var CarMaterials"), ctx, { filename: absSrc("js/car/car-materials.js") });
  const { SURFACES, FINISH_SURFACE } = ctx.CarMaterials;
  const all = new Set([...Object.values(SURFACES), ...Object.values(FINISH_SURFACE)]);
  // The low ids are the unclassified path (custom: 0 takes the default shading):
  // no shader may branch on one, and every one must sit below classifiedCar's 20.
  const low = [...all].filter((id) => id < 20);
  assert.deepEqual(low, [SURFACES.custom], "the only low surface id is `custom`, the default path");
  for (const [name, b] of Object.entries(BACKENDS)) {
    const lowBranch = [...idsIn(b).ids].filter((id) => id < 20);
    assert.deepEqual(lowBranch, [], `${name} branches on low surface id ${lowBranch.join(", ")}: classifiedCar never reaches it`);
  }
  const declared = new Set([...all].filter((n) => n >= 20));
  assert.ok(declared.size >= 8, `only ${declared.size} car surfaces parsed — the scanner stopped matching`);

  const shader = idsIn(BACKENDS.GLX).ids;
  const ghosts = [...shader].filter((id) => id >= 20 && !declared.has(id)).sort((a, b) => a - b);
  assert.deepEqual(ghosts, [], `the shaders branch on surface id ${ghosts.join(", ")}, which car-materials.js never assigns`);
  const unhandled = [...declared].filter((id) => !shader.has(id)).sort((a, b) => a - b);
  assert.deepEqual(unhandled, [], `car-materials.js assigns surface id ${unhandled.join(", ")}, which no shader branches on`);
});

test("the visor's dielectric reflection constants agree across the three backends", () => {
  // Structural parity above proves each backend KNOWS about id 32. It does not
  // prove they treat it the same. The visor's whole fix is one pair of numbers —
  // the angle-independent mirror term, cut from glass's 0.14/0.72 so a tinted
  // visor stays dark head-on and keeps only its grazing rim — and tuning that
  // pair in one shader while the other two keep the old one is invisible until
  // somebody renders the same car on two backends and sees two visors.
  const pair = (file, re) => {
    const m = read(file).match(re);
    assert.ok(m, `${file}: could not find the visor's baseRefl override — has the fix been removed?`);
    return [Number(m[1]), Number(m[2])];
  };
  const got = {
    GLX: pair("js/render/glx/shaders/glsl-lit.js",
              /if\s*\(visorSurface\)\s*baseRefl\s*=\s*mix\(([\d.]+),\s*([\d.]+),\s*probeLive\)/),
    WGX: pair("js/render/webgpu/wgsl-chunks.js",
              /if\s*\(visorSurface\)\s*\{\s*baseRefl\s*=\s*mix\(([\d.]+),\s*([\d.]+),\s*probeLive\)/),
    TLX: pair("js/render/three/tsl-lit.js",
              /select\(visorSurface,\s*mix\(float\(([\d.]+)\),\s*float\(([\d.]+)\),\s*probeLive\)/),
  };
  const [g0, g1] = got.GLX;
  for (const [name, v] of Object.entries(got))
    assert.deepEqual(v, [g0, g1],
      `${name} reflects the visor at ${v.join("/")} but GLX uses ${g0}/${g1} — the same visor would look different per backend`);
  // ...and it must actually be dimmer than the chrome term it replaced, or the
  // override is present but doing nothing.
  assert.ok(g1 < 0.72 * 0.5,
    `the visor's live-probe mirror term is ${g1}, not meaningfully below glass's 0.72 — this is chrome again, which is the defect`);
});

test("the baked normal map's tangent frame is the tile's world axes on every backend", () => {
  // Three copies of applyMaterialTexNormal perturbed N along
  // `cross(up, N)` until 2026-10-01 — a frame that is degenerate on the ground
  // (N is up, so T was whatever tilt the procedural bump had left) and
  // mirrored on +x / -z walls. The tile coordinate is world (x, z) on the
  // ground and (hc, y) on walls, so the frame must be those axes, picked by
  // the same an.x > an.z test matTexUV uses — in every language, or the same
  // brick wall lights differently per backend
  // (the graphics-detail survey note of 2026-10-01, PR #656).
  const body = (file, start) => {
    const src = read(file);
    const i = src.indexOf(start);
    assert.ok(i >= 0, `${file}: ${start} not found`);
    return src.slice(i, i + 4000);
  };
  const fns = {
    GLX: body("js/render/glx/shaders/glsl-lit.js", "void applyMaterialTexNormal("),
    WGX: body("js/render/webgpu/wgsl-chunks.js", "fn applyMaterialTexNormal("),
    TLX: body("js/render/three/tsl-lit.js", "const applyMaterialTexNormal ="),
  };
  for (const [name, s] of Object.entries(fns)) {
    const fn = s.slice(0, s.indexOf("\n}\n") > 0 ? s.indexOf("\n}\n") : s.length);
    assert.ok(!/cross\(/.test(fn),
      `${name}: applyMaterialTexNormal builds its tangent frame with cross() again — degenerate on the ground, mirrored on two wall faces`);
    assert.ok(/an\.x\s*>\s*an\.z|an\.x\.greaterThan\(an\.z\)/.test(fn),
      `${name}: the tangent frame must pick the wall axis with the same an.x > an.z test as matTexUV`);
    assert.ok(/\(0\.0,\s*0\.0,\s*1\.0\)/.test(fn) && /\(1\.0,\s*0\.0,\s*0\.0\)/.test(fn) && /\(0\.0,\s*1\.0,\s*0\.0\)/.test(fn),
      `${name}: the tangent frame must be built from the world axes (+x, +y, +z), not derived from N`);
  }
});

test("puddles follow the road shape on every backend — crown drains, the low side of a camber pools", () => {
  // The puddle mask was value noise on a flat threshold until 2026-10-01: water
  // pooled equally on the crown and in the gutter and a banked turn held it on
  // the high side (the second graphics-detail survey, item 13). On the road
  // ribbon the noise is weighted 0.7 (centre) → 1.2 (edge) and by the lateral
  // downhill read from the screen derivatives of trk.y against the geometric
  // normal — the same constants in every language.
  const wet = (file, start, end) => { const src = read(file); const i = src.indexOf(start); assert.ok(i >= 0, start); return src.slice(i, src.indexOf(end, i)); };
  const glx = wet("js/render/glx/shaders/glsl-lit.js", "float pn = vnoise(vWorldPos.xz", "RAIN RIPPLES");
  // 2026-10-14: the crown→edge weight became a smoothstep toward the gutter (puddles.test.mjs pins every constant)
  assert.match(glx, /mix\(0\.75, 1\.25, smoothstep\(0\.35, 0\.95, abs\(lat\)\)\) \* clamp\(1\.0 \+ downhill \* lat \* 4\.0, 0\.5, 1\.5\)/);
  assert.match(read("js/render/glx/shaders/glsl-lit.js"), /vec2 trkRightXZ = dFdx\(vWorldPos\.xz\) \* dFdx\(vTrk\.y\) \+ dFdy\(vWorldPos\.xz\) \* dFdy\(vTrk\.y\)/);
  assert.match(glx, /dot\(trkRightXZ \/ rl, Ngeo\.xz\)/);
  assert.match(glx, /smoothstep\(plo, plo \+ 0\.20, pn \* pool\) \* pg \* upFace/);
  const tlx = wet("js/render/three/tsl-lit.js", "const pn = vnoise(wp.xz", "RAIN RIPPLES");
  assert.match(tlx, /mix\(float\(0\.75\), float\(1\.25\), smoothstep\(0\.35, 0\.95, abs\(lat\)\)\)\.mul\(clamp\(float\(1\.0\)\.add\(downhill\.mul\(lat\)\.mul\(4\.0\)\), 0\.5, 1\.5\)\)/);
  // B8 (TLX-PERF-HUNT 2026-10-11): the slope derivatives sit under the uniform wetness gate
  // (dry fragments pay nothing); the expression itself is unchanged.
  assert.match(read("js/render/three/tsl-lit.js"), /If\(U\.wetMax\.greaterThan\(0\.6\)\.and\(U\.puddles\.greaterThan\(0\.0\)\), \(\) => \{\s*trkRightXZ\.assign\(dFdx\(wp\.xz\)\.mul\(dFdx\(trkA\.y\)\)\.add\(dFdy\(wp\.xz\)\.mul\(dFdy\(trkA\.y\)\)\)\)/);
  assert.match(tlx, /dot\(trkRightXZ\.div\(rl\), Ngeo\.xz\)\.negate\(\)/);
  assert.match(tlx, /smoothstep\(plo, plo\.add\(0\.20\), pn\.mul\(pool\)\)\.mul\(pg\)\.mul\(upFace\)/);
  const wgx = wet("js/render/webgpu/wgsl-chunks.js", "let pn = svnoise(in.wpos.xz", "RAIN RIPPLES");
  assert.match(wgx, /mix\(0\.75, 1\.25, smoothstep\(0\.35, 0\.95, abs\(lat\)\)\) \* clamp\(1\.0 \+ downhill \* lat \* 4\.0, 0\.5, 1\.5\)/);
  assert.match(read("js/render/webgpu/wgsl-chunks.js"), /let trkRightXZ = dpdx\(in\.wpos\.xz\) \* dpdx\(vTrk\.y\) \+ dpdy\(in\.wpos\.xz\) \* dpdy\(vTrk\.y\)/, "WGX takes the derivatives before the first branch (uniform control flow)");
  assert.match(wgx, /-dot\(trkRightXZ \/ rl, Ngeo\.xz\)/);
  assert.match(wgx, /smoothstep\(plo, plo \+ 0\.20, pn \* pool\) \* pg \* upFace/);
});

test("particles are lit by the frame hemisphere and fogged by the lit pass's fog on every backend", () => {
  // Every particle was unlit and unfogged until 2026-10-01 (the second
  // graphics-detail survey, item 9): the alpha group must read the hemisphere
  // ambient on the quad's up plus a wrap of the key with a floodlit floor, and
  // both groups must apply the lit pass's exp² fog on the eye distance.
  const g = read("js/render/glx/shaders/glsl-fx.js");
  const glx = g.slice(g.indexOf("const PARTICLE_FS"), g.indexOf("const LINE_VS"));
  assert.match(glx, /mix\(uAmbGround, uAmbSky, vUV\.y \* 0\.5 \+ 0\.5\) \+ uSunColor \* 0\.45/);
  assert.match(glx, /max\(lit, vec3\(0\.18\)\)/);
  assert.match(glx, /float fog = 1\.0 - exp\(-fd \* fd\);/);
  const t = read("js/render/three/tsl-fx.js");
  const tlx = t.slice(t.indexOf("function particleMaterial"), t.indexOf("const decalCache"));
  assert.match(tlx, /mix\(vec3\(U\.ambGround\), vec3\(U\.ambSky\), up\)\.add\(vec3\(U\.sunColor\)\.mul\(0\.45\)\)/);
  assert.match(tlx, /max\(lit, vec3\(0\.18\)\)/);
  assert.match(tlx, /exp\(fd\.mul\(fd\)\.negate\(\)\)/);
  assert.match(t, /U\.fogDensity\.value = \(frame\.fogDensity != null \? frame\.fogDensity : 0\) \* _kn\(T, "fogDensityMul", 1\)/, "TLX refreshes the fog uniform per frame");
  const w = read("js/render/webgpu/wgsl-fx.js");
  const wgx = w.slice(w.indexOf("const PARTICLE ="), w.indexOf("// 2c. LINE"));
  assert.match(wgx, /mix\(U\.ambGnd\.xyz, U\.ambSky\.xyz, in\.uv\.y \* 0\.5 \+ 0\.5\) \+ U\.sunFog\.xyz \* 0\.45/);
  assert.match(wgx, /max\(lit, vec3<f32>\(0\.18\)\)/);
  assert.match(wgx, /let fog = 1\.0 - exp\(-fd \* fd\);/);
  assert.match(wgx, /size 144/);
  assert.match(w, /PARTICLE_UNIFORM_BYTES:\s+144/);
  assert.match(read("js/render/webgpu/wgx.js"), /writeBuffer\(particleUBO\[i\], 0, s, 0, 36\)/, "WGX uploads all 36 floats of ParticleU");
});

test("the sun disc sits behind the cloud deck on every backend", () => {
  // The cloud pass hoists the coverage along the ray (GLX cityCov, TLX cityCov,
  // WGX covRay) and the stars and the moon already fade by it; until 2026-10-01
  // the sun corona and disc were ADDED after the clouds with only the global
  // overcast damp, so a cumulus passing over the sun never hid the disc (the
  // second graphics-detail survey, item 12). The disc and the tight ring must
  // carry the full (1 − coverage); the aureole most of it.
  const block = (file, start) => {
    const src = read(file);
    const i = src.indexOf(start);
    assert.ok(i >= 0, `${file}: ${start} not found`);
    return src.slice(i, i + 3200);
  };
  const b = {
    GLX: block("js/render/glx/shaders/glsl-sky.js", "float coronaDamp = "),
    TLX: block("js/render/three/tsl-sky.js", "const coronaDamp = "),
    WGX: block("js/render/webgpu/wgsl-chunks.js", "let coronaDamp = "),
  };
  const discLine = (s, re) => { const m = re.exec(s); assert.ok(m, "no disc line"); return m[0]; };
  assert.match(discLine(b.GLX, /float disc = [^\n]*/), /\* sunClear;/, "GLX: the disc must be scaled by the ray's cloud coverage");
  assert.match(b.GLX, /float sunClear = 1\.0 - cityCov;/);
  assert.match(discLine(b.GLX, /uSunCorona[^\n]*/), /\* sunClear/, "GLX: the tight ring too");
  assert.match(discLine(b.TLX, /const disc = [\s\S]*?toVar\(\);/), /cityCov\.oneMinus\(\)/, "TLX: the disc must be scaled by cityCov");
  assert.match(discLine(b.TLX, /U\.sunCorona[^\n]*/), /cityCov\.oneMinus\(\)/, "TLX: the tight ring too");
  assert.match(discLine(b.WGX, /let disc = [^\n]*/), /\(1\.0 - covRay\)/, "WGX: the disc must be scaled by covRay");
  assert.match(discLine(b.WGX, /sunCorona \* coronaDamp[^\n]*/), /\(1\.0 - covRay\)/, "WGX: the tight ring too");
});

test("the moon disc hangs on the night key light, not a constant, on every backend", () => {
  // Three sky shaders drew the moon at a literal (0.42, 0.72, 0.55) until
  // 2026-10-01 while the lit pass, the wet-road glint and the shadow map used
  // the palette's sunDir (which at night IS the moon key — the NIGHT gate
  // comment in glsl-sky.js). Singapore's moon sat up-left of the pit straight
  // with the shadows falling toward it (the second graphics-detail survey).
  const moonBlock = (file, start) => {
    const src = read(file);
    const i = src.indexOf(start);
    assert.ok(i >= 0, `${file}: ${start} not found`);
    return src.slice(i, i + 600);
  };
  const blocks = {
    GLX: moonBlock("js/render/glx/shaders/glsl-sky.js", "if (uMoon > 0.0 && uStars > 0.5)"),
    TLX: moonBlock("js/render/three/tsl-sky.js", "If(U.moon.greaterThan(0.0).and(U.stars.greaterThan(0.5))"),
    WGX: moonBlock("js/render/webgpu/wgsl-chunks.js", "if (moon > 0.0 && stars > 0.5)"),
  };
  for (const [name, s] of Object.entries(blocks)) {
    assert.ok(!/moonDir\s*=\s*normalize\(vec3(<f32>)?\(\s*[\d.]+,\s*[\d.]+,\s*[\d.]+\s*\)\)/.test(s),
      `${name}: the moon disc direction is a literal vector again — it must follow the night key light`);
    assert.ok(/moonDir\s*=\s*normalize\((uSunDir|U\.sunDir|sunDir)\)/.test(s),
      `${name}: the moon disc must be placed on the sun/moon key direction uniform`);
  }
});

test("car materials: wet look, ground AO, metal env, sidewall and carbon agree on every backend", () => {
  // The car-material batch of 2026-10-03, pinned constant for constant. Each
  // backend spells the same maths in its own language, and a drift here is a
  // car that looks different on one renderer and nowhere else.
  const src = {
    GLX: read("js/render/glx/shaders/glsl-lit.js"),
    TLX: read("js/render/three/tsl-lit.js"),
    WGX: read("js/render/webgpu/wgsl-chunks.js"),
  };
  const pins = {
    // The road's world-keyed wet block (noise puddles, ripple cells) must not
    // reach a car: in rain they slid across the moving body.
    roadWetSkipsCars: { GLX: /if \(uWetness > 0\.001 && !classifiedCar\)/,
                        TLX: /offCar = \(c\) => CAR \? c\.and\(classifiedCar\.not\(\)\) : c,[\s\S]*If\(offCar\(U\.wetMax\.greaterThan\(0\.001\)\), \(\) => \{/,   // wetMax: the global or any sector slot (#6909); offCar: a chunked draw is never a car (#15678)
                        WGX: /if \(wetness > 0\.001 && !classifiedCar\)/ },
    carWetDarken: { GLX: /albedo \*= 1\.0 - 0\.20 \* uWetness;/,
                    TLX: /albedo\.mulAssign\(U\.wetness\.mul\(0\.20\)\.oneMinus\(\)\)/,
                    WGX: /albedo = albedo \* \(1\.0 - 0\.20 \* wetness\);/ },
    carWetGloss: { GLX: /rough \*= 1\.0 - 0\.25 \* uWetness;/,
                   TLX: /rough\.mulAssign\(U\.wetness\.mul\(0\.25\)\.oneMinus\(\)\)/,
                   WGX: /rough = rough \* \(1\.0 - 0\.25 \* wetness\);/ },
    groundAO: { GLX: /1\.0 - smoothstep\(0\.02, 0\.40, vObjPos\.y\)[\s\S]{0,40}vec3 amb = mix\(uAmbGround \* \(1\.0 - 0\.50 \* gpao\), uAmbSky \* \(1\.0 - 0\.06 \* gpao\)/,
                TLX: /smoothstep\(0\.02, 0\.40, objP\.y\)\.oneMinus\(\)[\s\S]{0,80}mul\(gpao\.mul\(0\.50\)\.oneMinus\(\)\)[\s\S]{0,40}mul\(gpao\.mul\(0\.06\)\.oneMinus\(\)\)/,
                WGX: /1\.0 - smoothstep\(0\.02, 0\.40, in\.objPos\.y\)[\s\S]{0,120}F\.ambGround\.xyz \* \(1\.0 - 0\.50 \* gpao\), F\.ambSky\.xyz \* \(1\.0 - 0\.06 \* gpao\)/ },
    metalEnv: { GLX: /F_Schlick\(NoV, albedo, 1\.0 - rough \* 0\.5\) \* \(metalness \* \(1\.0 - rough \* 0\.7\) \* ccTrans\)/,
                TLX: /F_Schlick\(NoV, albedo, rough\.mul\(0\.5\)\.oneMinus\(\)\)\)\s*\.mul\(metalness\.mul\(rough\.mul\(0\.7\)\.oneMinus\(\)\)\.mul\(ccTrans\)\)/,
                WGX: /F_Schlick\(NoV, albedo, 1\.0 - rough \* 0\.5\) \* \(metalness \* \(1\.0 - rough \* 0\.7\) \* ccTrans\)/ },
    sidewallRough: { GLX: /if \(sidewallSurface\) rough = clamp\(rough, 0\.55, 0\.65\);/,
                     TLX: /If\(sidewallSurface, \(\) => \{ rough\.assign\(clamp\(rough, 0\.55, 0\.65\)\); \}\)/,
                     WGX: /if \(sidewallSurface\) \{ rough = clamp\(rough, 0\.55, 0\.65\); \}/ },
    carbonLacquer: { GLX: /\(carbonSurface \|\| carbonFinish\) \? min\(uClearcoat, 0\.42\)/,
                     TLX: /select\(carbonSurface\.or\(carbonFinish\), min\(matU\.clearcoat, 0\.42\)/,
                     WGX: /if \(carbonSurface \|\| carbonFinish\) \{ clearcoat = min\(D\.mat1\.z, 0\.42\); \}/ },
    weaveNormal: { GLX: /N = normalize\(N \+ \(wT \* wvT\.x \+ wB \* wvT\.y\) \* 0\.26\);/,
                   TLX: /N\.assign\(normalize\(N\.add\(wT\.mul\(wvT\.x\)\.add\(wB\.mul\(wvT\.y\)\)\.mul\(0\.26\)\)\)\)/,
                   WGX: /N = normalize\(N \+ \(wT \* wvT\.x \+ wB \* wvT\.y\) \* 0\.26\);/ },
  };
  for (const [what, by] of Object.entries(pins))
    for (const [name, re] of Object.entries(by))
      assert.match(src[name], re, `${name}: ${what} drifted from the other two backends`);
  // The ground AO is an AMBIENT term: it may never multiply the final colour.
  for (const [name, s] of Object.entries(src))
    assert.ok(!/color\s*(\*=|\.mulAssign\()[^;\n]*gpao/.test(s) && !/color = color \*[^;\n]*gpao/.test(s),
      `${name}: the ground AO darkens the whole colour — it must stay on the ambient term`);
});

// Full-line comments out, so prose that names a statement cannot satisfy or
// trip a pin on it.
const code = (p) => read(p).replace(/^[ \t]*\/\/.*$/gm, "");

test("lamps and the baked lamp pools light the base BEFORE the lacquer's ccTrans absorb on every backend", () => {
  // The clearcoat env mirror darkens the base it sits over (color *= ccTrans)
  // and then adds the reflection. GLX and TLX run the bake + punctual-lamp loop
  // before that multiply; WGX ran them after it, so at night car paint, glass
  // and visors took lamp light the other two darken (~1.4x face-on).
  const order = {
    GLX: ["js/render/glx/shaders/glsl-lit.js", /for \(int i = 0; i < MAX_LIGHTS; i\+\+\)/, /float bakeW = /,
          /color = max\(color, vec3\(0\.0\)\);/, /color \*= ccTrans;/],
    TLX: ["js/render/three/tsl-lit.js", /Loop\(\{ start: int\(0\), end: int\(MAX_LIGHTS\)/, /const bakeW = /,
          /color\.assign\(max\(color, vec3\(0\.0\)\)\);/, /color\.mulAssign\(ccTrans\)/],
    WGX: ["js/render/webgpu/wgsl-chunks.js", /let r = lampContrib\(/, /let bakeW = /,
          /color = max\(color, vec3<f32>\(0\.0\)\);/, /color = color \* ccTrans;/],
  };
  for (const [name, [file, lamp, bake, clamp, cc]] of Object.entries(order)) {
    const s = code(file);
    const at = (re) => { const m = s.match(re); assert.ok(m, `${name}: ${re} not found in ${file}`); return m.index; };
    const ccAt = at(cc);
    assert.equal(s.match(new RegExp(cc.source, "g")).length, 1, `${name}: expected exactly one ccTrans absorb`);
    for (const [what, re] of [["the first lamp loop", lamp], ["the baked lamp-pool weight", bake], ["the >= 0 clamp after the lamps", clamp]])
      assert.ok(at(re) < ccAt, `${name}: ${what} runs AFTER the lacquer's ccTrans absorb — lamp light escapes the darkening the other backends apply`);
  }
  // WGX has two loops (per-chunk baked + global); neither may follow the absorb.
  const w = code("js/render/webgpu/wgsl-chunks.js");
  const wcc = w.indexOf("color = color * ccTrans;");
  const calls = [...w.matchAll(/let r = lampContrib\(/g)].map((m) => m.index);
  assert.equal(calls.length, 2, "WGX: expected the per-chunk and the global lamp loop");
  assert.ok(calls.every((i) => i < wcc), "WGX: a lampContrib loop runs after color = color * ccTrans");
});

test("road paint reaches the edge lines on WGX: roadMarkings is not gated on the asphalt id", () => {
  // GLX/TLX call roadMarkings on every fragment (it returns on hw <= 0.5). WGX
  // gated it on vMatId == 16, but its road ids come from the LUT with an inset,
  // so the 0.2 m edge-line band was never asphalt and never painted.
  const glx = code("js/render/glx/shaders/glsl-lit.js");
  assert.match(glx, /applyMaterial\(int\(vMat \+ 0\.5\), albedo, rough, vDist\);\s*\n\s*roadMarkings\(albedo, rough\);/,
    "GLX: roadMarkings follows applyMaterial unconditionally (the reference)");
  const w = code("js/render/webgpu/wgsl-chunks.js");
  const call = w.indexOf("roadMarkings(&albedo, &rough, vTrk, fwTrk, F.pitLane, F.pitBox);");
  assert.ok(call > 0, "WGX: the roadMarkings call moved — re-point this pin");
  const before = w.slice(w.lastIndexOf("applyMaterial(i32(vMatId + 0.5)", call), call);
  assert.ok(before.length > 0 && !/vMatId[^;\n]*== 16|if \(/.test(before),
    "WGX: roadMarkings is gated again (" + before.trim().split("\n").pop() + ") — the edge lines sit outside the asphalt id");
  // The surface under the paint: GLX stamps ASPHALT out to |x| = hw, so the
  // per-fragment LUT inset must stay inside the 0.2 m edge-line band.
  const inset = w.match(/let lutAsphalt = abs\(fromWorld\.y\) < fromWorld\.z - ([\d.]+);/);
  assert.ok(inset, "WGX: the per-fragment asphalt classification moved — re-point this pin");
  assert.ok(Number(inset[1]) <= 0.2,
    `WGX: the asphalt inset ${inset[1]} m leaves bare FLAT tarmac outside the edge line, where GLX has ASPHALT`);
});

test("the baked normal map has its own fade on WGX, not the procedural bump's early returns", () => {
  // GLX/TLX apply the baked map as a separate call after the procedural bump.
  // WGX called it from INSIDE applyMaterialNormal, after that function's own
  // footprint early-returns, so the baked relief cut out in a seam well inside
  // its own (fp/sc - 0.02)/0.30 fade.
  const w = code("js/render/webgpu/wgsl-chunks.js");
  const body = w.match(/fn applyMaterialNormal\([^)]*\)[^{]*\{[\s\S]*?\n\}/);
  assert.ok(body, "WGX: fn applyMaterialNormal not found");
  assert.ok(!/applyMaterialTexNormal\(/.test(body[0]),
    "WGX: applyMaterialNormal calls applyMaterialTexNormal again — the baked map inherits the bump's early returns");
  const bump = w.indexOf("applyMaterialNormal(i32(vMatId + 0.5), &N");
  const tex = w.indexOf("applyMaterialTexNormal(i32(vMatId + 0.5), &N");
  assert.ok(bump > 0 && tex > bump, "WGX fs_main: applyMaterialTexNormal must run right after applyMaterialNormal, as GLX does");
  const glx = code("js/render/glx/shaders/glsl-lit.js");
  assert.match(glx, /applyMaterialNormal\(int\(vMat \+ 0\.5\), N, vDist\);\s*\n\s*applyMaterialTexNormal\(int\(vMat \+ 0\.5\), N, vDist\);/,
    "GLX: the two normal calls are separate statements (the reference)");
});

test("no material pack means no baked mix on WGX, as on GLX", () => {
  // GLX uploads uMatTexMix = matAlbedoTex ? mix : 0. WGX packed the knob
  // regardless, and the 1x1 placeholder's alpha 255 read as roughness 1.0, so
  // a failed or pending pack pushed every world surface toward matte.
  assert.match(code("js/render/glx/materials.js"), /"matTexMix", matAlbedoTex \? mix : 0\)/, "GLX reference moved — re-point this pin");
  const d135 = code("js/render/webgpu/wgx.js").match(/d\[135\] = ([^;]+);/);
  assert.ok(d135, "WGX: the params8.w (matTexMix) write moved — re-point this pin");
  // The gate only; the packed value itself is run in webgpu-lifecycle.test.mjs ("WGX packs every shared lit knob").
  assert.match(d135[1], /^_matAlbedoOn \?[\s\S]*: 0$/,
    `WGX: d[135] = ${d135[1]} — it must be 0 unless a baked albedo array is bound`);
  // ...and a MAT with no baked layer (scale 0) keeps its procedural look on the
  // hoisted path too (GLX matTexUV and TLX both require scale > 0).
  const w = code("js/render/webgpu/wgsl-chunks.js");
  const fn = w.match(/fn applyMaterial\([^)]*\)[^{]*\{[\s\S]*?\n\}/);
  assert.ok(fn, "WGX: fn applyMaterial not found");
  assert.match(fn[0], /let hoisted = packOn && [^;]*matScale\(mid\) > 0\.0;/,
    "WGX: the hoisted baked-albedo path must require matScale(mid) > 0, as GLX/TLX do");
});

// #14321: TLX (the default renderer) enforces the same rule differently: it uploads the knob as is, and every baked
// read is gated on the MAT's layer scale, which setMaterialMaps zeroes without a pack. The real lit factory runs here.
test("TLX uploads the live matTexMix knob, and no material pack means no baked mix there either", async () => {
  installThreeGlobals();
  globalThis.Log = globalThis.Log || { info() {}, warn() {}, error() {}, debug() {} };
  const THREE = await import(pathToFileURL(path.join(ROOT, "vendor/three-0.187.0/three.webgpu.min.js")).href);
  for (const f of ["js/render/shared/light-budget.js", "js/lighting/knobs.js", "js/render/shared/post-common.js", "js/render/shared/assets.js",
    "js/render/three/tsl-chunks.js", "js/render/three/tsl-road-marks.js", "js/render/three/tsl-pbr.js", "js/render/three/tsl-lit.js"])
    vm.runInThisContext(read(f), { filename: absSrc(f) });
  const S = globalThis.TLXShaders;
  const texel = () => new THREE.DataArrayTexture(new Uint8Array(4 * 14), 1, 1, 14);
  const albedo = texel(), normal = texel();
  const lit = S.lit(THREE, THREE.TSL, { chunks: S.chunks(THREE, THREE.TSL), maxLights: 16, matMaps: { albedo, normal } });
  const mix = lit.uniforms.matTexMix, scales = () => [...lit.uniforms.matTexScale.array].slice(0, 17);
  const upload = (tune) => { lit.updateFrame({ tune }); return mix.value; };
  assert.equal(upload({ matTexMix: 0.35 }), 0.35, "the upload follows the knob");
  assert.equal(upload({ matTexMix: 0 }), 0, "__apex.matTex(0), the A/B switch, reaches the shader");
  assert.equal(upload({ matTexMix: 0.8 }), 0.8, "and it comes back on, not latched");
  assert.equal(upload(undefined), 1, "a frame with no tune ships the pack ON (TUNE_DEFS def)");

  // No pack: the mix stays at 1 on TLX, so the zero scales are what keep the placeholder out.
  assert.ok(scales().every((v) => v === 0), "no layer is live before a pack arrives: " + scales());
  lit.setMaterialMaps({ albedo, normal, scales: Array(17).fill(2) });
  assert.ok(scales().every((v) => v === 2), "a pack's scales reach the shader: " + scales());
  lit.setMaterialMaps(null);
  assert.ok(scales().every((v) => v === 0), "unloading the pack turns every layer off: " + scales());

  // ...and every branch the built shader opens on the mix also needs a layer scale above 0. If() is recorded while
  // three compiles the material, once as the default program and once as the EXTREME matDetail one (its own branches);
  // a condition is an && tree of comparisons over the lit uniforms.
  const terms = (n) => (n.op === "&&" ? [...terms(n.aNode), ...terms(n.bNode)] : [n]);
  for (const matDetail of [false, true]) {
    const gates = [];
    const TSL = { ...THREE.TSL, If: (cond, ...rest) => { gates.push(terms(cond)); return THREE.TSL.If(cond, ...rest); } };
    const fg = makeFakeGL();
    const renderer = new THREE.WebGPURenderer({ canvas: fg.canvas, context: fg.gl, forceWebGL: true, antialias: false });
    await renderer.init();
    const built = S.lit(THREE, TSL, { chunks: S.chunks(THREE, THREE.TSL), maxLights: 16, matMaps: { albedo, normal }, detail: { matDetail } });
    const geo = new THREE.BufferGeometry();
    for (const [n, k] of [["position", 3], ["normal", 3], ["color", 3], ["mat", 1], ["trk", 3]])
      geo.setAttribute(n, new THREE.BufferAttribute(new Float32Array(k * 3), k));
    const mesh = new THREE.Mesh(geo, built.makeMaterial({})), scene = new THREE.Scene();
    mesh.frustumCulled = false; scene.add(mesh);
    renderer.render(scene, new THREE.PerspectiveCamera());
    renderer.dispose();
    const U = built.uniforms;
    const onMix = gates.filter((g) => g.some((t) => t.aNode === U.matTexMix));
    assert.ok(onMix.length >= 2, `TLX matDetail ${matDetail}: expected the baked normal and albedo branches, found ${onMix.length}`);
    const needsScale = (g) => g.some((t) => t.op === ">" && t.aNode.node === U.matTexScale && t.bNode.value >= 0);
    assert.equal(onMix.filter((g) => !needsScale(g)).length, 0, `TLX matDetail ${matDetail}: a baked branch opens at layer scale 0`);
  }
});

// garage-perf-2026-10-20 finding 2: the finish 60-85 AA inputs + tint switch run on car-paint draws only, behind a
// per-draw flag (GLX uCarFinish, WGX DrawU.mat3.z, TLX packB.w; the TLX half is in tlx-hunt3). These run the real code.
test("carFinish: every car-paint source sets it, and GLX / WGX hand it to the shader per draw", () => {
  const ctx = vm.createContext({ M4: { clamp: (v, a, b) => Math.min(b, Math.max(a, v)) } });
  vm.runInContext(read("js/fx/grade-tint.js") + "\n;this.GradeTint = GradeTint;", ctx, { filename: absSrc("js/fx/grade-tint.js") });
  const LT = { carGloss: 1, carMetal: 1, carSpecular: 1, carClearcoat: 1, carGlow: 1 };
  const GT = ctx.GradeTint;
  for (const k of ["PAINT_WET_NIGHT", "PAINT_WET_DAY", "PAINT_DRY_NIGHT", "PAINT_DRY_DAY"])
    assert.equal(GT.carPaint(GT[k], LT).carFinish, true, `${k}: the race / mirror / garage turntable car paint bag`);
  // The garage floor reflection draws the car with its own bag: it keeps the finish tints too.
  const scene = read("js/garage/scene.js"), at = scene.indexOf("const MIRROR_RESOLVE = ");
  assert.ok(at > 0, "MIRROR_RESOLVE moved — re-point this check");
  const lit = scene.slice(at + "const MIRROR_RESOLVE = ".length, scene.indexOf(";", at));
  const mirror = vm.runInNewContext("(" + lit + ")", {});
  assert.equal(mirror.carFinish, true, "the garage floor reflection");
  assert.equal(mirror.noDepthTest, undefined, "a noDepthTest mirror smears a duplicate car under the floor slab");
  // tools/carview.html (the dev car viewer) paints with its own bag, at every reflectivity.
  const paintFromRefl = vm.runInNewContext("(" + fnSource(read("tools/carview.html"), "function paintFromRefl(") + ")", {});
  for (const refl of [0, 0.5, 1]) assert.equal(paintFromRefl(refl).carFinish, true, `carview paintFromRefl(${refl})`);

  const h = bootGlx();
  const mesh = h.GLX.createMesh({ pos: [0, 0, 0, 1, 0, 0, 0, 1, 0], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0], col: [1, 1, 1, 1, 1, 1, 1, 1, 1], idx: [0, 1, 2] });
  const model = new Float32Array(16); model[0] = model[5] = model[10] = model[15] = 1;
  const flag = () => h.calls.filter((c) => c[0] === "uniform1f" && c[1][0] && c[1][0].name === "uCarFinish").map((c) => c[1][1]);
  h.GLX.begin(h.frame());
  h.reset(); h.GLX.draw(mesh, model, { carPaint: 1, carFinish: true });
  assert.deepEqual(flag(), [1], "GLX: a car-paint draw uploads uCarFinish = 1");
  h.reset(); h.GLX.draw(mesh, model, { roughness: 0.6 });
  assert.deepEqual(flag(), [0], "GLX: a non-car draw turns it off");

  const wgx = read("js/render/webgpu/wgx.js");
  const ring = new Float32Array(64 * 2);
  const writeDraw = vm.runInNewContext("(" + fnSource(wgx, "function _writeDraw(") + ")", {
    DRAW_F32_STRIDE: 64, drawRing: ring, IDENT: new Float32Array(16), LAMP_MASK_ALL: 16777215 });
  writeDraw(0, null, { carPaint: 1, carFinish: true });
  writeDraw(1, null, { roughness: 0.6 });
  assert.equal(ring[30], 1, "WGX: DrawU.mat3.z (lane 30) is 1 on a car-paint draw");
  assert.equal(ring[64 + 30], 0, "WGX: 0 on every other draw (ring slots are reused)");
});

// #14251 C1: a glossy car-paint pixel with a live probe took two cube fetches at the same LOD (the clearcoat
// mirror along Rg, then the envBlend tap along R). The clearcoat tap is now stored in ccCubeTap and the envBlend
// block fetches only when the pixel took none (or is a metal finish, whose dents live in N), so the plain
// car-paint path reaches exactly one cubeTexture site there.
test("TLX car paint: one probe cube fetch per pixel (the envBlend tap reuses the clearcoat tap)", () => {
  const tsl = stripComments(read("js/render/three/tsl-lit.js"));
  const from = tsl.indexOf("const ccCubeTap = "), to = tsl.indexOf("If(metalEnvSurface, ", from);
  assert.ok(from > 0 && to > from, "ccCubeTap or the metal env block moved — re-point this check");
  const body = tsl.slice(from, to);
  const sites = [...body.matchAll(/cubeTexture\(/g)].map((m) => m.index);
  const ccAt = body.indexOf("ccCubeTap.assign(vec4(cubeTexture(");
  assert.ok(ccAt > 0, "the clearcoat mirror stores its tap in ccCubeTap");
  // The gate: fetch only without a clearcoat tap, on a metal finish (the metal block reflects this tap) or,
  // under envAll, off the car (another LOD). A missing gate leaves no site before it and fails below.
  const gate = body.indexOf("If(ENV_ALL ? fetchOwn.or(classifiedCar.not()) : fetchOwn, ");
  assert.deepEqual(sites.filter((i) => i < gate), [ccAt + "ccCubeTap.assign(vec4(".length],
    "on the car-paint path only the clearcoat cubeTexture runs unguarded; every later site is behind the gate");
  assert.equal(sites.length, 3, "clearcoat + envAll + plain envBlend taps: a new site here needs the same gate");
});

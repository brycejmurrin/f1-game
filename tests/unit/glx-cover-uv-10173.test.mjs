/* glx-cover-uv-10173 — GLX mobile square-cover post UV (#10173, batch rows 1-3).
 * On a phone the post targets allocate a max(w,h)² cover and POST_VS writes
 * vUV = p * uUVScale (PHYSICAL texture UV). Screen-space math must read the
 * LOGICAL varying vLogUV instead; texture fetches keep vUV (or scale a logical
 * UV by uUVScale).
 *  1. SSAO / godray / SSR unprojection, the sun shafts + flare, the vignette,
 *     the CA radius and the haze plume read vLogUV.
 *  2. SGSR uViewport is the SOURCE texture's alloc size (vUV is physical).
 *  3. POST_VS documents both varyings.
 * Run: node --test tests/unit/glx-cover-uv-10173.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bootGlx } from "../helpers/glx-mock.mjs";

const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const CHROME_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

const S = bootGlx({ userAgent: CHROME_UA }).sandbox.GLXShaders;
/** GLSL with // and block comments removed, so prose about the old code never matches. */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
const SCREEN = ["SSAO_FS", "GODRAY_FS", "SSR_FS", "COMPOSITE_FS"];

/** Every match of `re` (global) in `src`, as capture group 1 (or the whole match). */
const all = (src, re) => [...src.matchAll(re)].map((m) => (m[1] !== undefined ? m[1] : m[0]));
const uniq = (xs) => [...new Set(xs)].sort();
/** The labels of `[src, re, label]` rows whose pattern is present: a "none of these" check. */
const present = (rows) => rows.filter(([src, re]) => re.test(src)).map((r) => r[2]);

// ---- row 3 + the varying itself ----
test("POST_VS writes vLogUV = p (logical) and vUV = p * uUVScale (physical)", () => {
  const vs = code(S.POST_VS);
  assert.deepEqual(all(vs, /\bout vec2 (\w+);/g), ["vUV", "vLogUV"]);
  assert.deepEqual(Object.fromEntries([...vs.matchAll(/\b(vUV|vLogUV) = ([^;]+);/g)].map((m) => [m[1], m[2]])),
    { vLogUV: "p", vUV: "p * uUVScale" });
  assert.deepEqual(all(vs, /uniform (\w+ vec2) uUVScale;/g), ["highp vec2"], "highp, so a fragment stage may share it");
});

test("row 3: the POST_VS comment names both varyings and their ranges", async () => {
  const fs = await import("node:fs");
  const txt = fs.readFileSync(new URL("../../js/render/glx/shaders/glsl-post.js", import.meta.url), "utf8");
  const head = txt.slice(0, txt.indexOf("const POST_VS"));
  assert.deepEqual([...head.matchAll(/-\s+(vLogUV|vUV) in (0\.\.\w+)/g)].map((m) => [m[1], m[2]]),
    [["vLogUV", "0..1"], ["vUV", "0..uUVScale"]]);
  assert.deepEqual(present([[head, /vUV in 0\.\.1 over the LOGICAL image/, "the drifted line"]]), []);
});

// ---- row 1 ----
test("row 1: every screen-space unprojection takes logical UV, never vUV", () => {
  // First argument of each unprojection CALL (definitions start with a type).
  const UNPROJ = /\b(?:invProjP|viewPosD|worldPos)\(\s*(?!vec2\b)([A-Za-z_]\w*)/g;
  const args = Object.fromEntries(SCREEN.map((n) => [n, uniq(all(code(S[n]), UNPROJ))]));
  assert.deepEqual(args, {
    SSAO_FS: ["uv", "vLogUV"],     // viewPosD(vLogUV, d); viewPos(uv) -> viewPosD(uv, ...)
    GODRAY_FS: ["vLogUV"],
    SSR_FS: ["uv", "vLogUV"],      // invProjP(vLogUV * 2.0 - 1.0, ...); ssrViewPos(uv)
    COMPOSITE_FS: [],
  });
  const bad = SCREEN.flatMap((name) => [
    [code(S[name]), /vUV\s*\*\s*2\.0\s*-\s*1\.0/, `${name}: vUV * 2.0 - 1.0`],
    [code(S[name]), /\b(invProjP|viewPosD|viewPos|worldPos|ssrViewPos)\(\s*vUV\b/, `${name}: unprojects vUV`],
  ]);
  bad.push([code(S.SSR_FS), /texture\(uScene, hitUV/, "SSR hit colour fetched without ssrScene (physical)"]);
  bad.push([code(S.SSR_FS), /vUV\.y/, "SSR top cutoff compares the physical row"]);
  assert.deepEqual(present(bad), []);
  // The helpers that take a logical uv fetch depth through uUVScale.
  assert.deepEqual(uniq(all(code(S.SSAO_FS) + code(S.SSR_FS), /texture\(uDepth, (uv[^)]*)\)/g)), ["uv * uUVScale"]);
  assert.deepEqual(uniq(all(code(S.SSAO_FS), /clamp\((\w+) \+ k \* scr/g)), ["vLogUV"], "SSAO taps step in logical UV");
});

test("row 1: the composite's sun flare, shafts, vignette, CA and haze read vLogUV", () => {
  const fs = code(S.COMPOSITE_FS);
  assert.deepEqual(uniq(all(fs, /uSunUV\s*-\s*(\w+)/g)), ["vLogUV"], "every uSunUV - <uv> reads vLogUV");
  assert.deepEqual(uniq(all(fs, /length\((\w+) - \(uSunUV/g)), ["vLogUV"], "lens ghosts");
  assert.deepEqual(uniq(all(fs, /abs\((\w+)\.[xy] - uSunUV/g)), ["vLogUV"], "anamorphic streaks");
  // vignette + CA centre (caScene: uv / uUVScale - 0.5); uAOTexel / gLuma are texel and luma math.
  assert.deepEqual(uniq(all(fs, /(\w+) - 0\.5\b/g)), ["gLuma", "uAOTexel", "uUVScale", "vLogUV"]);
  assert.deepEqual(present([[fs, /vUV\s*-\s*uHazeUV/, "haze plume reads vUV"]]), []);
  // Logical UVs that reach a texture fetch are scaled to physical.
  assert.deepEqual(uniq(all(fs, /texture\(uDepth, (uSunUV[^)]*)\)/g)), ["uSunUV * uUVScale"], "flare occlusion");
  assert.deepEqual(uniq(all(fs, /texture\(uBloom, (suv[^)]*)\)/g)), ["suv * uUVScale"], "shaft taps");
});

test("row 1: a stage that reads vLogUV / uUVScale declares it (highp, matching POST_VS)", () => {
  const missing = [];
  for (const [name, src] of Object.entries(S)) {
    if (typeof src !== "string" || name === "POST_VS") continue;
    const fs = code(src);
    if (/\bvLogUV\b/.test(fs) && !/in vec2 vLogUV;/.test(fs)) missing.push(`${name}: in vLogUV`);
    if (/\buUVScale\b/.test(fs) && !/uniform highp vec2 uUVScale;/.test(fs)) missing.push(`${name}: highp uUVScale`);
  }
  assert.deepEqual(missing, []);
});

// ---- row 2 ----
function presentUpscaled(userAgent) {
  const h = bootGlx({ userAgent, extensions: ["EXT_color_buffer_float"] });
  h.GLX.setRenderScale(0.7);
  h.GLX.setSpatialUpscale(true);
  h.GLX.begin(h.frame()); h.reset();
  h.GLX.present({ bloom: 0 });
  const vp = h.calls.filter(([fn, a]) => fn === "uniform4f" && a[0] && a[0].name === "uViewport").map(([, a]) => a.slice(1));
  return { h, vp };
}

test("row 2: phone cover — SGSR uViewport is the alloc (source texture) size", () => {
  const { h, vp } = presentUpscaled(IPHONE_UA);
  const W = h.GLX.width, H = h.GLX.height;
  assert.notEqual(W, H, "need a non-square logical size");
  // The alloc as the composite sees it (uTapTexel = 1/alloc, #9145 row 1). A shrunk
  // render scale keeps the earlier, larger square while it still fits (#3311).
  const tap = h.calls.find(([fn, a]) => fn === "uniform2f" && a[0] && a[0].name === "uTapTexel")[1];
  const AW = 1 / tap[1], AH = 1 / tap[2];
  assert.equal(AW, AH, "the cover is square");
  assert.ok(AW >= Math.max(W, H) && AW !== W, "cover alloc differs from the logical width");
  assert.equal(vp.length, 1, "SGSR ran once");
  assert.deepEqual(vp[0], [1 / AW, 1 / AH, AW, AH], "uViewport = (1/allocW, 1/allocH, allocW, allocH)");
});

test("row 2: desktop exact-size targets — SGSR uViewport is unchanged (logical == alloc)", () => {
  const { h, vp } = presentUpscaled(CHROME_UA);
  const W = h.GLX.width, H = h.GLX.height;
  assert.equal(vp.length, 1, "SGSR ran once");
  assert.deepEqual(vp[0], [1 / W, 1 / H, W, H]);
});

test("phone SGSR grows its FXAA source with the cover and reuses it on rotation", () => {
  const h = bootGlx({ userAgent: IPHONE_UA, extensions: ["EXT_color_buffer_float"] });
  h.GLX.setRenderScale(0.7);
  h.GLX.setSpatialUpscale(true);
  const sizes = new Map();
  function present(w, height) {
    h.sandbox.innerWidth = h.canvas.clientWidth = w;
    h.sandbox.innerHeight = h.canvas.clientHeight = height;
    h.GLX.resize();
    h.GLX.begin(h.frame());
    h.GLX.present({ bloom: 0 });
    let bound, source;
    for (const [fn, args] of h.calls) {
      if (fn === "bindTexture" && args[0] === h.gl.TEXTURE_2D) bound = args[1];
      if (fn === "texImage2D" && args[0] === h.gl.TEXTURE_2D) sizes.set(bound, args.slice(3, 5));
      if (fn === "uniform4f" && args[0]?.name === "uViewport") {
        source = bound;
        assert.deepEqual(sizes.get(source), args.slice(3), "SGSR samples the physical size it advertises");
      }
    }
    assert.ok(source, "SGSR ran");
    return source;
  }
  const initial = present(640, 360);
  h.reset();
  const grown = present(1200, 600);
  assert.notEqual(grown, initial);
  assert.equal(h.count("deleteTexture", ([tex]) => tex === initial), 1);
  h.reset();
  assert.equal(present(600, 1200), grown);
});

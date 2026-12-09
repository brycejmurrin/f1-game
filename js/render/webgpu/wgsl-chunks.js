/*
 * Apex 26 — WGSL shader chunks (WGSLChunks). Shared WGSL math leaves plus
 * SKY/LIT/SHADOW/BLIT/BLOCKER shader strings for WGX. Mirror names with
 * js/render/glx/shaders/glsl-chunks.js where applicable. WGSL: texture+sampler split,
 * vec3<f32>, @builtin(vertex_index). See docs/research/WEBGPU-PARITY.md.
 *
 * NO build step: plain JS template strings, one global WGSLChunks.
 */
"use strict";

const WGSLChunks = (function () {
  const hash = `
fn hash2(p_in: vec2<f32>) -> f32 {
  var p = fract(p_in * vec2<f32>(127.1, 311.7));
  p = p + dot(p, p + 34.5);
  return fract(p.x * p.y);
}
fn hash3(p_in: vec3<f32>) -> f32 {
  var p = fract(p_in * 0.3183099 + vec3<f32>(0.1, 0.2, 0.3));
  p = p * 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}`;

  //    js/render/glx/shaders/glsl-chunks.js) ──
  // Depends on `hash` (uses hash2). The old GLSL vnoise/vnoise2 duplication is
  // gone — the sky-family GLSL copy lives once there, under this chunk's name.
  const vnoise = `
fn vnoise(p_in: vec2<f32>) -> f32 {
  let i = floor(p_in);
  var f = fract(p_in);
  f = f * f * (3.0 - 2.0 * f);
  let a = hash2(i);
  let b = hash2(i + vec2<f32>(1.0, 0.0));
  let c = hash2(i + vec2<f32>(0.0, 1.0));
  let d = hash2(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
fn fbm(p_in: vec2<f32>) -> f32 {
  var p = p_in;
  var s = 0.0;
  var a = 0.5;
  for (var i = 0; i < 4; i = i + 1) {
    s = s + a * vnoise(p);
    p = p * 2.02;
    a = a * 0.5;
  }
  return s;
}`;

  //    of the "single-source" candidates (acesTonemap, js/render/glx/shaders/glsl-chunks.js). Not used
  //    by the sky (which outputs HDR straight to an LDR swapchain here), but
  //    included as the seed of the shared post-math the Composite port will use.
  // Coefficients are passed in (TONE CURVE knobs on the composite and mirror
  // paths; the fallback BLIT passes the shipped defaults). Defaults 2.51/0.03/2.43/0.59/0.14
  // reproduce the Narkowicz curve byte-for-byte. e is floored >0 by the slider
  // min so the denominator can't reach 0 for x>=0.
  // Surface-family hash/noise (GLXChunks.surfaceNoise / ignoise). Distinct from
  // the sky-family hash2/vnoise above — procedural MAT ids are welded to these.
  const matLib = `
fn hash21(p_in: vec2<f32>) -> f32 {
  var p = fract(p_in * vec2<f32>(123.34, 456.21));
  p = p + dot(p, p + 45.32);
  return fract(p.x * p.y);
}
fn svnoise(p_in: vec2<f32>) -> f32 {
  let i = floor(p_in);
  var f = fract(p_in);
  f = f * f * (3.0 - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2<f32>(1.0, 0.0));
  let c = hash21(i + vec2<f32>(0.0, 1.0));
  let d = hash21(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
fn ignoise(p: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}
// Object-space orange-peel (GLX LIT_FS / TLX tsl-lit). Surface-family
// svnoise (hash21), not sky vnoise (hash2) — GLX interpolates surfaceNoise
// which redefines vnoise. amt=1 is the full wobble; SAA hoists that at
// fs_main top (uniform CF) then mixes by per-fragment carPaint.
fn paintPeelN(N: vec3<f32>, objPos: vec3<f32>, vDist: f32, amt: f32) -> vec3<f32> {
  // amt is uniform per draw (the caller gates on D.mat1.w), so this early
  // return is uniform control flow: road/terrain/building draws — where the
  // peel is mixed by 0 anyway — skip 6 svnoise + 2 normalize + 2 cross per
  // fragment. The caller's dpdx(Npeel) stays at fs_main top level (legal:
  // a uniform-return callee does not poison the call site).
  if (amt <= 0.0) { return N; }
  let pFade = clamp(1.0 - (vDist - 18.0) / 50.0, 0.0, 1.0);
  let puv = objPos.xz * 34.0 + objPos.y * 29.0;
  let fuv = objPos.xz * 130.0 + objPos.y * 111.0;
  let pe = 0.09;
  let pb0 = svnoise(puv) * 0.6 + svnoise(fuv) * 0.4;
  let pbx = (svnoise(puv + vec2<f32>(pe, 0.0)) * 0.6 + svnoise(fuv + vec2<f32>(pe * 3.8, 0.0)) * 0.4) - pb0;
  let pby = (svnoise(puv + vec2<f32>(0.0, pe)) * 0.6 + svnoise(fuv + vec2<f32>(0.0, pe * 3.8)) * 0.4) - pb0;
  let pT = normalize(cross(N, vec3<f32>(0.0, 1.0, 0.001)) + vec3<f32>(1e-4));
  let pB = cross(N, pT);
  return normalize(N + (pT * pbx + pB * pby) * (0.28 * amt * pFade));
}
fn matScale(mid: i32) -> f32 {
  if (mid < 0 || mid > 16) { return 0.0; }
  return MatS.s[mid / 4][mid % 4];
}
fn matWallLike(mid: i32) -> bool {
  return mid == 1 || mid == 2 || mid == 4 || mid == 5 || mid == 7 || mid == 12 || mid == 13 || mid == 14;
}
fn matBumpHeight(mid: i32, uv: vec2<f32>) -> f32 {
  let hc = uv.x; let y = uv.y;
  if (mid == 1) {
    let seam = smoothstep(0.05, 0.0, abs(fract(y / 1.25) - 0.5) - 0.46);
    return svnoise(uv * 6.0) * 0.6 - seam * 0.5;
  } else if (mid == 2) {
    let ch = 0.20; let bl = 0.42; let mort = 0.06;
    let row = floor(y / ch); let off = (row % 2.0) * 0.5 * bl;
    let bx = fract((hc + off) / bl); let by = fract(y / ch);
    let joint = max(smoothstep(mort, 0.0, min(bx, 1.0 - bx) * bl),
                    smoothstep(mort, 0.0, min(by, 1.0 - by) * ch));
    return (1.0 - joint) * 0.5 + svnoise(vec2<f32>(floor((hc + off) / bl), row) * 4.0) * 0.10;
  } else if (mid == 4) { return svnoise(vec2<f32>(hc * 55.0, y * 3.0)) * 0.3;
  } else if (mid == 5) {
    let seam = smoothstep(0.05, 0.0, abs(fract(hc / 0.35) - 0.5) - 0.46);
    return (1.0 - seam) * 0.4 + svnoise(vec2<f32>(hc * 3.0, y * 22.0)) * 0.16;
  } else if (mid == 6) { return svnoise(uv * 3.2) * 0.5 + svnoise(uv * 11.0) * 0.3;
  } else if (mid == 7) { return sin(hc * 38.0) * 0.15 + sin(y * 38.0) * 0.15;
  } else if (mid == 8) { return sin(hc * 3.0 + svnoise(uv * 0.3) * 6.0) * 0.5 + svnoise(uv * 8.0) * 0.2;
  } else if (mid == 9) { return svnoise(uv * 6.0) * 0.4 + svnoise(uv * 20.0) * 0.25;
  } else if (mid == 10) { return svnoise(uv * 1.3) * 0.6 + svnoise(uv * 4.5) * 0.3 + svnoise(uv * 15.0) * 0.15;
  } else if (mid == 11) { return svnoise(uv * 1.8) * 0.45 + svnoise(uv * 21.0) * 0.18;
  } else if (mid == 12) {
    let ty = fract(y / 0.34);
    return sin(ty * 3.14159) * 0.5 + svnoise(vec2<f32>(hc * 2.0, floor(y / 0.34)) * 3.0) * 0.08;
  } else if (mid == 13) {
    let cell = floor(uv * 1.3);
    let f = fract(uv * 1.3) - hash21(cell) * 0.12;
    let d = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
    return smoothstep(0.0, 0.16, d) * 0.55 + svnoise(uv * 5.0) * 0.15;
  } else if (mid == 14) { return sin(hc * 7.5) * 0.55 + svnoise(uv * 6.0) * 0.10;
  } else if (mid == 16) { return svnoise(uv * 9.0) * 0.34 + svnoise(uv * 26.0) * 0.16; }
  return 0.0;
}
fn matTexUV(mid: i32, nrm: vec3<f32>, wpos: vec3<f32>, uv_ptr: ptr<function, vec2<f32>>) -> bool {
  if (F.params8.w <= 0.001 || mid <= 0 || mid > 16) { return false; }
  let sc = matScale(mid);
  if (sc <= 0.0) { return false; }
  let an = abs(normalize(nrm));
  if (matWallLike(mid)) {
    *uv_ptr = vec2<f32>(select(wpos.x, wpos.z, an.x > an.z), wpos.y) / sc;
  } else {
    *uv_ptr = wpos.xz / sc;
  }
  return true;
}
// UV for a CONSTANT layer id (fs_main hoist). Same wall-vs-xz rule as
// matTexUV; scale 0 still divides by 1e-4 so the unused sample is defined.
fn matUvLit(mid: i32, nrm: vec3<f32>, wpos: vec3<f32>) -> vec2<f32> {
  let sc = max(matScale(mid), 1e-4);
  let an = abs(normalize(nrm));
  if (matWallLike(mid)) {
    return vec2<f32>(select(wpos.x, wpos.z, an.x > an.z), wpos.y) / sc;
  }
  return wpos.xz / sc;
}
// Baked pack is 256² (assets/pack/manifest.json). textureSampleLevel(..., 0)
// locked every layer to mip 0 — at range tarmac read as a flat smear vs GLX's
// implicit LOD. Footprint from fwWpos (hoisted in fs_main) picks a mip without
// needing derivative-bearing textureSample inside a matId branch.
fn matTexLod(fwUv: vec2<f32>) -> f32 {
  // Geometric mean, not max(): max(ddx,ddy) at chase grazing is the
  // foreshortened axis and jumps to mip 7–8 (flat smear). GLX texture() +
  // aniso 4 tracks the minor axis. textureSampleLevel cannot use aniso, so
  // the LOD itself has to stay closer to that minor axis.
  let sx = max(fwUv.x, 1e-6) * 256.0;
  let sy = max(fwUv.y, 1e-6) * 256.0;
  return clamp(log2(sqrt(sx * sy)) - 0.35, 0.0, 8.0);
}
// nGeo: the PRE-BUMP normal — the tile plane (matTexUV) and the tangent frame
// are picked from it, as GLX picks from vNrm; the bumped N was a parity gap
// on walls near 45 degrees.
fn applyMaterialTexNormal(mid: i32, N_ptr: ptr<function, vec3<f32>>, vd: f32, wpos: vec3<f32>, fwWpos: vec3<f32>, litNrm: vec4<f32>, packOn: bool, nGeo: vec3<f32>) {
  var uv = vec2<f32>(0.0);
  if (!matTexUV(mid, nGeo, wpos, &uv)) { return; }
  let fade = clamp(1.0 - (vd - 22.0) / 58.0, 0.0, 1.0);
  if (fade <= 0.005) { return; }
  let sc = matScale(mid);
  let an = abs(normalize(nGeo));
  let fwUv = select(fwWpos.xz, vec2<f32>(select(fwWpos.x, fwWpos.z, an.x > an.z), fwWpos.y), matWallLike(mid)) / max(sc, 1e-4);
  let fp = max(fwUv.x, fwUv.y);
  let aa = clamp(1.0 - (fp - 0.02) / 0.30, 0.0, 1.0);
  if (aa <= 0.005) { return; }
  // Pack layers 1..16 (except glass/flag) are hoisted in fs_main with
  // textureSample — implicit LOD + aniso 4, GLX texture() parity.
  // textureSampleLevel cannot use aniso (washed walls / ribbon).
  let hoisted = packOn && mid >= 1 && mid <= 16 && mid != 3 && mid != 15;
  // if, not select(): both select arms evaluate, so hoisted materials (nearly
  // all) still paid this dependent sample + matTexLod's log2/sqrt.
  // textureSampleLevel (explicit LOD) is legal in non-uniform control flow.
  var nrmSample = litNrm;
  if (!hoisted) {
    nrmSample = textureSampleLevel(matNormalTex, matSamp, uv, mid, matTexLod(fwUv));
  }
  let dxy = (nrmSample.xy - 0.5) * 2.0;
  // Tangent frame = the world axes the tile coordinate maps to (GLX
  // applyMaterialTexNormal): wall-like (hc, y) -> T along hc, B = up; ground
  // (x, z) -> T = +x, B = +z. The old up-cross-N frame was degenerate on the ground and
  // mirrored on +x / -z faces.
  let wall = matWallLike(mid);
  let T = select(vec3<f32>(1.0, 0.0, 0.0), select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), an.x > an.z), wall);
  let B = select(vec3<f32>(0.0, 0.0, 1.0), vec3<f32>(0.0, 1.0, 0.0), wall);
  let amt = select(0.55, 0.10, mid == 16) * F.params8.w * fade * aa;
  *N_ptr = normalize(*N_ptr + (T * dxy.x + B * dxy.y) * amt);
}
// Procedural bump ONLY. The baked map is applied by fs_main straight after,
// as GLX/TLX do: called from here it shared these early returns (wall fp >=
// 0.26 m, ground fp >= 0.65 m) and cut out in a seam inside its own fade.
fn applyMaterialNormal(mid: i32, N_ptr: ptr<function, vec3<f32>>, vd: f32, wpos: vec3<f32>, fwWpos: vec3<f32>) {
  if (mid == 0 || mid == 3 || mid == 15 || mid >= 20) { return; }
  let bumpFade = clamp(1.0 - (vd - 22.0) / 58.0, 0.0, 1.0);
  if (bumpFade <= 0.005) { return; }
  var N = *N_ptr;
  if (matWallLike(mid)) {
    let an = abs(N);
    let hc = select(wpos.x, wpos.z, an.x > an.z);
    let y = wpos.y;
    let fwHc = select(fwWpos.x, fwWpos.z, an.x > an.z);
    let fwY = fwWpos.y;
    let fp = max(fwHc, fwY);
    let aaFade = clamp(1.0 - (fp - 0.04) / 0.22, 0.0, 1.0);
    if (aaFade <= 0.005) { return; }
    // T = the world axis hc runs along (GLX applyMaterialNormal): a seam is a
    // groove on every face, where the old up-cross-N frame mirrored +x / -z walls.
    let T = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), an.x > an.z);
    let e = 0.05;
    let h0 = matBumpHeight(mid, vec2<f32>(hc, y));
    let hx = matBumpHeight(mid, vec2<f32>(hc + e, y));
    let hy = matBumpHeight(mid, vec2<f32>(hc, y + e));
    let amt = select(select(0.05, 0.09, mid == 12 || mid == 14), 0.10, mid == 2 || mid == 13);
    N = normalize(N + (T * (h0 - hx) + vec3<f32>(0.0, 1.0, 0.0) * (h0 - hy)) * (amt * bumpFade * aaFade / e));
  } else {
    let p = wpos.xz;
    let fpG = max(fwWpos.x, fwWpos.z);
    let aaG = clamp(1.0 - (fpG - 0.10) / 0.55, 0.0, 1.0);
    if (aaG <= 0.005) { return; }
    let e = 0.22;
    let h0 = matBumpHeight(mid, p);
    let hx = matBumpHeight(mid, p + vec2<f32>(e, 0.0));
    let hz = matBumpHeight(mid, p + vec2<f32>(0.0, e));
    let amt = select(select(select(0.07, 0.025, mid == 16), 0.14, mid == 10), 0.16, mid == 8);
    N = normalize(N + vec3<f32>(h0 - hx, 0.0, h0 - hz) * (amt * bumpFade * aaG / e));
  }
  *N_ptr = N;
}
fn applyMaterial(mid: i32, albedo_ptr: ptr<function, vec3<f32>>, rough_ptr: ptr<function, f32>, vd: f32, wpos: vec3<f32>, nrm: vec3<f32>, fwWpos: vec3<f32>, litPack: vec4<f32>, packOn: bool) {
  if (mid == 0) { return; }
  let far = clamp(1.0 - (vd - 90.0) / 170.0, 0.0, 1.0);
  if (far <= 0.001) { return; }
  let near = clamp(1.0 - (vd - 26.0) / 64.0, 0.0, 1.0);
  let an = abs(normalize(nrm));
  let wall = an.y < 0.6;
  let hc = select(wpos.x, wpos.z, an.x > an.z);
  let y = wpos.y;
  let fwHc = select(fwWpos.x, fwWpos.z, an.x > an.z);
  let fwY = fwWpos.y;
  var albedo = *albedo_ptr;
  var rough = *rough_ptr;
  // Exact-zero gates (perf hunt 9): near is 0 past 90 m, each named fade past
  // its own range; a term scaled by an exactly-zero weight (or a mix() at t == 0)
  // is skipped, so the output is bit-identical. No derivatives inside: fwWpos
  // (fwY/fwHc) is hoisted by the caller (WGSL uniformity, WEBGPU-PARITY §5a).
  if (mid == 1) {
    albedo = albedo * (1.0 + (svnoise(wpos.xz * 0.09 + y * 0.05) - 0.5) * 0.16 * far);
    if (near > 0.0) {
      albedo = albedo * (1.0 + (svnoise(vec2<f32>(hc, y) * 6.0) - 0.5) * 0.10 * near);
      if (wall) {
        albedo = albedo * (1.0 - smoothstep(max(0.05, fwY / 1.25), 0.0, abs(fract(y / 1.25) - 0.5) - 0.46) * 0.14 * near);
      }
    }
    rough = min(1.0, rough + 0.08 * far);
  } else if (mid == 2) {
    let ch = 0.20; let bl = 0.42; let mort = 0.06;
    let row = floor(y / ch); let off = (row % 2.0) * 0.5 * bl;
    let bh = svnoise(vec2<f32>(floor((hc + off) / bl), row) * 1.3);
    let brick = albedo * (0.82 + bh * 0.42) * vec3<f32>(1.06, 0.99, 0.92);
    if (near > 0.0) {
      let bx = fract((hc + off) / bl); let by = fract(y / ch);
      let mortAA = max(mort, max(fwHc, fwY));
      let joint = max(smoothstep(mortAA, 0.0, min(bx, 1.0 - bx) * bl),
                      smoothstep(mortAA, 0.0, min(by, 1.0 - by) * ch));
      let mortar = mix(albedo, vec3<f32>(0.60, 0.58, 0.55), 0.6);
      albedo = mix(brick, mortar, joint * near);
    } else {
      albedo = brick;   // == mix(brick, mortar, 0.0)
    }
    rough = min(1.0, rough + 0.12 * far);
  } else if (mid == 3) {
    let pw = 1.6; let ph = 1.4; let mull = 0.11;
    albedo = albedo * (1.0 + (svnoise(vec2<f32>(floor(hc / pw), floor(y / ph)) * 1.7) - 0.5) * 0.5 * far);
    if (near > 0.0) {
      let gx = fract(hc / pw); let gy = fract(y / ph);
      let mullAA = max(mull, max(fwHc / pw, fwY / ph));
      let bar = max(smoothstep(mullAA, 0.0, min(gx, 1.0 - gx)),
                    smoothstep(mullAA, 0.0, min(gy, 1.0 - gy)));
      albedo = mix(albedo, albedo * 0.32, bar * near);
      rough = mix(rough, min(rough, 0.12), near);
    }
  } else if (mid == 4) {
    let brushFade = clamp(1.0 - (vd - 26.0) / 29.0, 0.0, 1.0);
    if (brushFade > 0.0) {
      albedo = albedo * (1.0 + (svnoise(vec2<f32>(hc * 40.0, y * 2.0)) - 0.5) * 0.12 * brushFade);
    }
    rough = clamp(rough - 0.15 * far, 0.05, 1.0);
  } else if (mid == 5) {
    if (near > 0.0) {
      albedo = albedo * (1.0 + (svnoise(vec2<f32>(hc * 3.0, y * 22.0)) - 0.5) * 0.18 * near);
      albedo = albedo * (1.0 - smoothstep(max(0.05, fwHc / 0.35), 0.0, abs(fract(hc / 0.35) - 0.5) - 0.46) * 0.16 * near);
    }
  } else if (mid == 6) {
    var d = svnoise(wpos.xz * 2.4 + wpos.y * 1.6) * 0.6;
    if (near > 0.0) { d = d + svnoise(wpos.xz * 9.0) * 0.4 * near; }
    albedo = albedo * (1.0 + (d - 0.5) * 0.34 * far);
    albedo.g = albedo.g * (1.0 + (d - 0.5) * 0.10 * far);
  } else if (mid == 7) {
    let weaveFade = clamp(1.0 - (vd - 26.0) / 34.0, 0.0, 1.0);
    if (weaveFade > 0.0) {
      albedo = albedo * (1.0 + (svnoise(vec2<f32>(hc, y) * 26.0) - 0.5) * 0.14 * weaveFade);
    }
  } else if (mid == 8) {
    var m8 = 1.0;
    if (near > 0.0) { m8 = m8 + (svnoise(wpos.xz * 5.0) - 0.5) * 0.12 * near; }
    albedo = albedo * (m8 + sin(wpos.x * 0.7 + svnoise(wpos.xz * 0.2) * 6.0) * 0.05 * far);
  } else if (mid == 9) {
    var g = svnoise(wpos.xz * 3.5) * 0.6;
    if (near > 0.0) { g = g + svnoise(wpos.xz * 14.0) * 0.4 * near; }
    g = g - 0.5;
    albedo = albedo * (1.0 + g * 0.22 * far);
    albedo.g = albedo.g * (1.0 + g * 0.08 * far);
  } else if (mid == 10) {
    let r = svnoise(wpos.xz * 0.9 + y * 0.6) * 0.6 + svnoise(wpos.xz * 4.5) * 0.4 - 0.5;
    albedo = albedo * (1.0 + r * 0.30 * far);
    rough = min(1.0, rough + 0.16 * far);
  } else if (mid == 11) {
    let s = svnoise(wpos.xz * 1.6 + y * 0.4) - 0.5;
    albedo = albedo * (1.0 + s * 0.10 * far);
    albedo.b = albedo.b * (1.0 - s * 0.05 * far);
    let sparkleFade = clamp(1.0 - (vd - 26.0) / 34.0, 0.0, 1.0);
    if (sparkleFade > 0.0) {
      albedo = albedo * (1.0 + (svnoise(wpos.xz * 24.0) - 0.5) * 0.06 * sparkleFade);
    }
    rough = clamp(rough - 0.10 * far, 0.05, 1.0);
  } else if (mid == 12) {
    let ty = fract(y / 0.34);
    let shadeAA = clamp(1.0 - (fwY / 0.34) * 6.0, 0.0, 1.0);
    albedo = albedo * (0.88 + sin(ty * 3.14159) * shadeAA * 0.16);
    if (near > 0.0) {
      albedo = albedo * (1.0 + (svnoise(vec2<f32>(hc * 2.0, floor(y / 0.34)) * 3.0) - 0.5) * 0.14 * near);
    }
    rough = min(1.0, rough + 0.10 * far);
  } else if (mid == 13) {
    let mortar = mix(albedo, vec3<f32>(0.42, 0.40, 0.37), 0.65);
    if (near > 0.0) {
      let cell = floor(vec2<f32>(hc, y) * 1.3);
      let f = fract(vec2<f32>(hc, y) * 1.3) - hash21(cell) * 0.12;
      let d = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
      let jointAA = max(0.16, max(fwHc * 1.3, fwY * 1.3));
      let joint = smoothstep(0.0, jointAA, d);
      let block = albedo * (0.80 + hash21(cell) * 0.4);
      albedo = mix(mortar, block, joint * near);
    } else {
      albedo = mortar;   // == mix(mortar, block, 0.0)
    }
    rough = min(1.0, rough + 0.18 * far);
  } else if (mid == 14) {
    let ridgePhase = hc * 7.5;
    let ridgeAA = clamp(1.0 - (fwHc * 7.5) * 3.0, 0.0, 1.0);
    albedo = albedo * (0.85 + sin(ridgePhase) * ridgeAA * 0.18);
    let rust = smoothstep(0.55, 0.9, svnoise(vec2<f32>(hc * 0.8, y * 0.35) + 5.0));
    albedo = mix(albedo, albedo * vec3<f32>(0.62, 0.42, 0.28), rust * 0.5 * far);
    rough = min(1.0, rough + 0.14 * far);
  } else if (mid == 16) {
    albedo = albedo * (1.0 + (svnoise(wpos.xz * 0.035) - 0.5) * 0.10 * far);
    if (near > 0.0) {
      albedo = albedo * (1.0 + (svnoise(wpos.xz * 7.0) - 0.5) * 0.13 * near);
    }
    rough = min(1.0, rough + 0.10 * far);
  }
  var tuv = vec2<f32>(0.0);
  // matScale > 0: a MAT with no baked layer keeps its procedural look (GLX
  // matTexUV returns false at scale 0); the hoisted sample goes unused.
  let hoisted = packOn && mid >= 1 && mid <= 16 && mid != 3 && mid != 15 && matScale(mid) > 0.0;
  if (hoisted) {
    // Implicit-LOD + aniso sample hoisted in fs_main (GLX texture()).
    let k = F.params8.w * far;
    albedo = mix(albedo, albedo * litPack.rgb * 2.0, k);
    rough = clamp(mix(rough, litPack.a, k * 0.8), 0.04, 1.0);
  } else if (matTexUV(mid, nrm, wpos, &tuv)) {
    let scT = matScale(mid);
    let fwUvT = select(fwWpos.xz, vec2<f32>(select(fwWpos.x, fwWpos.z, an.x > an.z), fwWpos.y), matWallLike(mid)) / max(scT, 1e-4);
    let t = textureSampleLevel(matAlbedoTex, matSamp, tuv, mid, matTexLod(fwUvT));
    let k = F.params8.w * far;
    albedo = mix(albedo, albedo * t.rgb * 2.0, k);
    rough = clamp(mix(rough, t.a, k * 0.8), 0.04, 1.0);
  }
  *albedo_ptr = albedo;
  *rough_ptr = rough;
}
// MUST match PitLane.laneWidth(): the lane yields to the racing surface on a
// narrow circuit (a flat lane would leave Monaco only 6.7 m to race on).
const PIT_LANE_W = 3.2;
const PIT_LANE_MIN = 2.4;
const PIT_MIN_RACING = 7.0;
fn pitLaneWidth(hw: f32) -> f32 { return min(PIT_LANE_W, max(PIT_LANE_MIN, 2.0 * hw - PIT_MIN_RACING)); }
// The pit lane is NOT a track marking and must not be painted like one — the
// first cut used the edge lines' white 3 m inboard of one and read as a doubled
// edge line. Mirrors GLXChunks.lit pitPaint / pitFloor.
const PIT_PAINT = vec3<f32>(0.10, 0.36, 0.86);
const PIT_FLOOR = vec3<f32>(0.15, 0.16, 0.19);
fn roadMarkings(albedo_ptr: ptr<function, vec3<f32>>, rough_ptr: ptr<function, f32>, trk: vec3<f32>, fwTrk: vec3<f32>, pit: vec4<f32>, box: vec4<f32>, worldXZ: vec2<f32>) {
  let hw = trk.z;
  if (hw <= 0.0) { return; }
  let s = trk.x; let x = trk.y;
  let paint = vec3<f32>(0.95, 0.95, 0.97);
  // UNCLAMPED lateral footprint drives minification fade. GLX clamps first then
  // feeds the same value into mip — when fw hits the 0.30 AA ceiling, mip is
  // exactly 0 and every edge/centre line vanishes. That ceiling is routine on
  // phone WGX (lite DPR 1.5 + chase grazing), which is why WebGPU tarmac reads
  // as a bare ribbon while WebGL2 on the same device still shows paint.
  let fwX = max(fwTrk.y, 1e-4);
  let aaX = min(fwX, 0.30);
  let dEdge = roadEdgeDistance(worldXZ, abs(abs(x) - (hw - 0.10)));
  let edge = 1.0 - smoothstep(0.10 - aaX, 0.10 + aaX, dEdge);
  let band = 1.0 - smoothstep(0.30 - aaX, 0.30 + aaX, abs(x));
  let ph = fract(s / 7.0);
  let fwS = max(fwTrk.x, 1e-4);
  let aaS = min(fwS / 7.0, 0.24);
  let dash = 1.0 - smoothstep(0.25 - aaS, 0.25 + aaS, abs(ph - 0.25));
  // Soft knee on the RAW footprint: still gone by ~0.65 m/px, but a saturated
  // AA clamp (fwX==0.30) keeps ~64% amplitude instead of erasing the paint.
  let mip = clamp(1.0 - (fwX - 0.10) / 0.55, 0.0, 1.0);
  var m = max(edge, band * dash) * mip;
  // THE PIT LANE (mirror of GLX roadMarkings): the outermost strip of the road
  // across the window, separated by a solid line. Painted rather than built —
  // this engine is one ribbon with one arc coordinate, so a road that branches
  // and rejoins cannot be expressed. The window WRAPS the start/finish line, so
  // this is a wrapped-interval test.
  var pitLine = 0.0;
  var pitFill = 0.0;
  if (pit.y > 0.0) {
    let L = pit.w;
    let through = (s - pit.x + L) % L;
    if (through <= pit.y) {
      let lx = (hw - pitLaneWidth(hw)) * pit.z;
      let fadeIn = smoothstep(0.0, 2.0, through);
      let fadeOut = smoothstep(0.0, 6.0, pit.y - through);
      let inLane = step(0.0, (x - lx) * pit.z);
      let line = (1.0 - smoothstep(0.20 - aaX, 0.20 + aaX, abs(x - lx))) * fadeIn;
      // THE ENTRANCE bar — not gated by fadeIn, for the GLX reason: fading in
      // the mark that says "it starts here" defeats the mark.
      let bar = (smoothstep(0.4, 1.0, through) - smoothstep(2.4, 3.0, through)) * inLane;
      // YOUR BOX, mirroring GLX: two transverse ends and two rails, so it reads
      // as a bay you park IN rather than a line you cross. A zero halfLen means
      // no box, the same "length 0 = absent" convention pit.y uses.
      var boxM = 0.0;
      if (box.y > 0.0) {
        let dBox = abs(through - box.x);
        let ends = 1.0 - smoothstep(0.12, 0.30, abs(dBox - box.y));
        let span = 1.0 - step(box.y, dBox);
        let rails = max(1.0 - smoothstep(0.12, 0.30, abs(x - lx)),
                        1.0 - smoothstep(0.12, 0.30, abs(abs(x) - hw)));
        boxM = max(ends * inLane, span * rails * inLane);
      }
      pitLine = max(max(line, bar), boxM) * fadeOut * mip;
      pitFill = inLane * fadeIn * fadeOut;
    }
  }
  *albedo_ptr = mix(*albedo_ptr, paint, m);
  *rough_ptr = mix(*rough_ptr, 0.55, m);
  *albedo_ptr = mix(*albedo_ptr, PIT_FLOOR, pitFill * 0.35);
  *albedo_ptr = mix(*albedo_ptr, PIT_PAINT, pitLine);
  *rough_ptr = mix(*rough_ptr, 0.55, pitLine);
}
`;

  const tonemap = `
fn acesTonemap(x0: vec3<f32>, a: f32, b: f32, c: f32, d: f32, e: f32) -> vec3<f32> {
  // Sign guard, mirroring GLXChunks.tonemap: the curve rises back out of the
  // negatives (x=-0.2417 clips to pure WHITE), and SHARPEN's overshoot is
  // unclamped, so a negative here paints a white fringe on a dark edge.
  let x = max(x0, vec3<f32>(0.0));
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}`;

  //    gl_VertexID trick, js/render/glx/shaders/glsl-sky.js / post.js). draw(3) with no vertex buffers; WGSL
  //    generates the NDC positions from @builtin(vertex_index).
  // The post-ACES COLOUR GRADE (GLX glsl-post.js COLOUR_GRADE) and the output
  // DITHER (DITHER_LSB), as parameterised leaves: WGSLPost.COMPOSITE and the
  // BLIT that draws the rear-view mirror / broadcast PiP call the same code.
  //   grade = (contrast, vibrance, saturation, tint)
  //   shadowStr = (split-tone shadow tint xyz, gradeStr), hiLift = (highlight tint xyz, blackLift)
  const colourGradeLeaf = `
fn colourGradeP(c_in : vec3<f32>, grade : vec4<f32>, shadowStr : vec4<f32>, hiLift : vec4<f32>) -> vec3<f32> {
  var c : vec3<f32> = c_in;
  let LUMA = vec3<f32>(0.299, 0.587, 0.114);
  c = c * vec3<f32>(1.015, 1.008, 0.992);                 // gain
  c = c * (1.0 + c * 0.13) / (1.0 + c * 0.20);            // soft S-curve
  c = pow(max(c, vec3<f32>(1e-6)), vec3<f32>(grade.x));   // midtone contrast; pow(0, n) NaNs on mobile GPUs, black stays black
  // Vibrance: pull dull pixels toward colour more than vivid ones.
  let luma = dot(c, LUMA);
  let sat = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
  c = mix(vec3<f32>(luma), c, 1.0 + (1.0 - clamp(sat * 1.5, 0.0, 1.0)) * grade.y);
  c = mix(vec3<f32>(dot(c, LUMA)), c, grade.z);           // global saturation
  c = c * vec3<f32>(1.0 + 0.07 * grade.w, 1.0, 1.0 - 0.07 * grade.w);   // white-balance tint
  // Cinematic split-tone (shadows vs highlights); gradeStr 0 = neutral.
  let toneTint = mix(shadowStr.xyz, hiLift.xyz, smoothstep(0.0, 0.85, dot(c, LUMA)));
  c = mix(c, c * toneTint, shadowStr.w);
  // Raised (slightly warm) black floor.
  return max(c, vec3<f32>(hiLift.w, hiLift.w * 0.8, hiLift.w * 0.6));
}
// Triangular-PDF dither (~1 LSB) on pixel coords, stepped per frame by the
// golden-ratio IGN offset — breaks 8-bit banding, never a frozen speckle.
fn ditherLSB(c : vec3<f32>, px : vec2<f32>, time : f32) -> vec3<f32> {
  let dhc = px + 5.588238 * (floor(time * 60.0) % 64.0);
  let dh0 = fract(52.9829189 * fract(dot(dhc, vec2<f32>(0.06711056, 0.00583715))));
  let dh1 = fract(52.9829189 * fract(dot(dhc + 17.31, vec2<f32>(0.00583715, 0.06711056))));
  return c + vec3<f32>((dh0 + dh1 - 1.0) / 255.0);
}`;

  const fullscreenTri = `
fn fsTriNDC(vi: u32) -> vec2<f32> {
  // p = vec2((vi<<1)&2, vi&2) * 2 - 1  — the exact GLX SKY_VS derivation.
  let x = f32((vi << 1u) & 2u);
  let y = f32(vi & 2u);
  return vec2<f32>(x, y) * 2.0 - vec2<f32>(1.0);
}`;

  //    Verbatim port of GLX's D_GGX / V_SmithGGX / F_Schlick (js/render/glx/shaders/glsl-lit.js),
  //    the single-source math leaf the migration plan names (§2a). Any future
  //    edit to the microfacet model happens here, mirrored into the GLSL leaf.
  const brdf = `
const PI : f32 = 3.14159265359;
// GGX_A_MIN (#7604): floor a at 0.024 so the 1e-6 guard never engages (GLX/TLX: the same).
fn D_GGX(NoH: f32, aIn: f32) -> f32 {
  let a = max(aIn, 0.024);
  let a2 = a * a;
  let d = (NoH * NoH) * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 1e-6);
}
// Height-correlated Smith visibility (folds in the 1/(4 NoL NoV) denominator).
fn V_SmithGGX(NoV: f32, NoL: f32, a: f32) -> f32 {
  let a2 = a * a;
  let gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  let gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-5);
}
// Roughness-aware Schlick (f90 = 1-roughness, Frostbite grazing cap).
fn F_Schlick(VoH: f32, f0: vec3<f32>, f90: f32) -> vec3<f32> {
  let v = 1.0 - VoH; let v2 = v * v;
  return f0 + (vec3<f32>(f90) - f0) * (v2 * v2 * v);
}`;

  // FrameU — the lit pass's frame block (wgx.js _writeFrame). Its own string so
  // the car-decal module (wgsl-fx.js DECAL, group 1 = the lit frame group) reads
  // the very same layout instead of a copy that could drift.
  const FRAME_U = `
struct FrameU {
  viewProj   : mat4x4<f32>,   // off   0
  eye        : vec4<f32>,     // off  64  (xyz eye)
  sunDir     : vec4<f32>,     // off  80
  sunColor   : vec4<f32>,     // off  96
  ambSky     : vec4<f32>,     // off 112
  ambGround  : vec4<f32>,     // off 128
  skyZenith  : vec4<f32>,     // off 144
  skyHorizon : vec4<f32>,     // off 160
  fogColor   : vec4<f32>,     // off 176
  params0    : vec4<f32>,     // off 192  (fogDensity, fogHeight, time, numLights)
  params1    : vec4<f32>,     // off 208  (keyMul, glowAmp, wetness, cloud)
  lightVP    : mat4x4<f32>,   // off 224  sun light-space view-proj (shadow, Phase 3)
  params2    : vec4<f32>,     // off 288  (shadowOn, shadowStrength, shadowTexel, shadowBias)
  params3    : vec4<f32>,     // off 304  (bounceK, fogTint, groundMist, mistHeight) — live tuner knobs
  params4    : vec4<f32>,     // off 320  (pcssPen, shadowTintAmt, rain, specKnee) — SSR is same-frame in COMPOSITE, car reflection is analytic-sky / params5.x
  params5    : vec4<f32>,     // off 336  (envProbeStr, cloudSpeed, cloudShadowDim, mistShare) — env-cube probe strength (0 = analytic sky only), cloud-shadow drift rate, cloud-shadow depth, ground-mist share of the lamp-fog glow
  shadowCtr  : vec4<f32>,     // off 352  (xyz unsnapped shadow-box anchor — fade origin; w shadowRange = box half-size m)
  params6    : vec4<f32>,     // off 368  (wetDark, carShadowOn, carSparkle, fogSunCore) — wet darkening + car-shadow arm flag + pure-look sparkle/fog knobs (zw always packed; WGSL reads them directly)
  carLightVP : mat4x4<f32>,   // off 384  Z01-remapped car-shadow view-proj (per-frame car-only map)
  params7    : vec4<f32>,     // off 448  (fogClip, carSunGlint, neonBoost, lampNearClamp)
  lampLightVP: mat4x4<f32>,   // off 464  Z01-remapped nearest-floodlight spot VP
  params8    : vec4<f32>,     // off 528  (lampFog, lampShadowOn, lampIdx, matTexMix)
  params9    : vec4<f32>,     // off 544  (ambContactDark, lampWallSpill, windowSunFlash, skyRimGlow)
  params10   : vec4<f32>,     // off 560  (chunkShadowIdx — ABSOLUTE index of the armed shadow
                              //           lamp in the baked trackLights array, -1 unarmed; y PUDDLES knob;
                              //           zw = wind.xy unit direction in world xz — GLX uWind.xy)
  pitLane    : vec4<f32>,     // off 576  (entry s, window length, pit side, lap length) — the
                              //           PAINTED pit lane; length 0 = no lane (roadMarkings)
  pitBox     : vec4<f32>,     // off 592  (through, half length, wind.z speed, 0) — YOUR box in
                              //          the row; a zero half length means no box. z = GLX uWind.z
                              //          (foliage sway speed); roadMarkings reads only xy.
  bakeA      : vec4<f32>,     // off 608  BAKED LAMP POOLS: (origin x, origin z, size x m, size z m)
  bakeB      : vec4<f32>,     // off 624  (scale rgb = frame.lampBakeScale, on)
  bakeC      : vec4<f32>,     // off 640  (shadow lamp's baked rgb = LampBake.shadowCol, T texels per tile)
  bakeD      : vec4<f32>,     // off 656  (tilesX, tilesY, atlas texture w, atlas texture h = 2 atlasH)
};                            // size 672
`;
  // LIT: WGSL port of js/render/glx/shaders/glsl-lit.js (LIT_VS/LIT_FS). Uniform layout must match wgx.js _writeFrame/_writeDraw.
  const LIT = `${FRAME_U}struct Light {
  posRad   : vec4<f32>,       // xyz pos, w radius
  colBleed : vec4<f32>,       // xyz colour*intensity, w out-of-beam bleed
  dirVol   : vec4<f32>,       // xyz beam aim, w volW (godray — unused here)
  cone     : vec4<f32>,       // x cosInner, y cosOuter, z glareW (unused), w liveOnly (not baked)
};                            // size 64
struct DrawU {
  model : mat4x4<f32>,        // off  0
  mat0  : vec4<f32>,          // off 64  (emissive, alpha, roughness, metalness)
  mat1  : vec4<f32>,          // off 80  (specular, detail, clearcoat, carPaint)
  mat2  : vec4<f32>,          // off 96  (sparkle, instanced, surfaceId, buryRibbon)
  mat3  : vec4<f32>,          // off 112 (lampMask lo24, lampMask hi24, carFinish, 0) — chunk-AABB
                              //         lamp cull, bit-exact (see the lamp loop); each mask
                              //         float holds a 24-bit integer exactly. All-ones
                              //         (16777215) = unmasked, the default for every draw.
  lampRange : vec4<f32>,      // off 128 (chunkLampIdx offset, count, per-chunk-active flag,
                              //          packDraw: 0 = no fragment can take a pack material)
};                            // size 144
struct MatScaleU { s : array<vec4<f32>, 5> };
@group(0) @binding(0) var<uniform> F : FrameU;
@group(0) @binding(1) var<storage, read> lights : array<Light, 48>;
@group(0) @binding(2) var shadowTex  : texture_depth_2d;
@group(0) @binding(3) var shadowSamp : sampler_comparison;
// ── Phase-4 deferred bindings (wgx.js binds real resources; placeholders are safe) ──
//   @binding(4) envCube   : texture_cube<f32>  — environment reflection probe
//                           (mirrors GLX uCarReflect env-mirror). 1×1 placeholder
//                           when no probe is captured; carReflect=0 makes it a no-op.
//   @binding(5) envSamp   : sampler            — filtering sampler for SSR + PCSS blocker
//                           (NOT the cube — cube anisotropy is envCubeSamp).
//   @binding(6) ssrTex    : texture_2d<f32>    — screen-space-reflection result
//                           (Phase-4 post pass, wgsl-post.js). 1×1 placeholder is safe;
//                           ssrStrength=0 or non-up/dry surfaces make it a no-op.
@group(0) @binding(4) var envCube : texture_cube<f32>;
@group(0) @binding(5) var envSamp : sampler;
@group(0) @binding(6) var ssrTex  : texture_2d<f32>;
@group(0) @binding(7) var blockerTex : texture_2d<f32>;      // PCSS-lite min-depth blocker map (512², r32float, textureLoad)
@group(0) @binding(8) var carShadowTex : texture_depth_2d;   // per-frame car-only shadow map (shares shadowSamp)
@group(0) @binding(9) var matAlbedoTex : texture_2d_array<f32>;
@group(0) @binding(10) var matNormalTex : texture_2d_array<f32>;
@group(0) @binding(11) var matSamp : sampler;
@group(0) @binding(12) var lampShadowTex : texture_depth_2d;
@group(0) @binding(13) var<uniform> MatS : MatScaleU;
@group(0) @binding(14) var envCubeSamp : sampler;            // 4× aniso, GLX env cube
// Per-chunk lamps: the WHOLE baked track-lamp set (runtime-sized — legal for
// read-only storage) + the concatenated per-chunk index table from LampChunks.
// Chunked draws with D.lampRange.z > 0.5 loop their slice of chunkLampIdx over
// trackLights; everything else keeps the per-frame lights set at binding 1.
@group(0) @binding(15) var<storage, read> trackLights : array<Light>;
@group(0) @binding(16) var<storage, read> chunkLampIdx : array<u32>;
// BAKED LAMP POOLS (js/lighting/lamp-bake.js): rgba16float sparse TILE ATLAS,
// two stacked halves — rows [0,atlasH) diffuse pool, [atlasH,2 atlasH) bounce
// fill; alpha = surface Y. Each kept tile is a (T+2)^2 slot with a 1-texel
// gutter; lampBakeIdx (tilesX x tilesY, textureLoad) holds each tile's slot
// origin in texels, -1 = empty. 1x1 placeholders until a bake lands (bakeB.w = 0
// gates it off either way).
@group(0) @binding(17) var lampBakeTex : texture_2d<f32>;
@group(0) @binding(18) var lampBakeIdx : texture_2d<f32>;
@group(1) @binding(0) var<uniform> D : DrawU;
@group(2) @binding(0) var<storage, read> matTrkArr : array<vec4<f32>>;
// The LUT tail starts with a segment count followed by world-XZ stripe centres
// on fold-clamped shoulders. The bound buffer can include zero-filled padding.
// Close to a stored segment it replaces the chord-based distance for paint.
fn roadEdgeDistance(worldXZ: vec2<f32>, nominal: f32) -> f32 {
  if (matTrkArr[0].x != 12345.0) { return nominal; }
  let grid = matTrkArr[1];
  let first = 2u + u32(grid.z) * u32(grid.w) * 16u;
  let end = arrayLength(&matTrkArr);
  if (first >= end) { return nominal; }
  let count = min(u32(matTrkArr[first].x), end - first - 1u);
  var closest = 1.0;
  for (var i = 0u; i < count; i += 1u) {
    let edge = matTrkArr[first + 1u + i];
    let segment = edge.zw - edge.xy;
    let t = clamp(dot(worldXZ - edge.xy, segment) / max(dot(segment, segment), 1e-8), 0.0, 1.0);
    closest = min(closest, distance(worldXZ, edge.xy + segment * t));
  }
  return select(nominal, closest, closest < 1.0);
}
// Reconstruct (mat, s, x, hw) from world XZ via the 32×32×16 centerline LUT
// uploaded by WGX._makeRoadLUT. Magic 12345 distinguishes a LUT from the
// dummy / per-vertex attr buffer. Uniform 16-iteration loop — no data-
// dependent break — so the caller may take dpdx of the result.
fn trkFromWorld(wp: vec3<f32>) -> vec4<f32> {
  let h0 = matTrkArr[0];
  let h1 = matTrkArr[1];
  let gated = h0.x == 12345.0;
  let ext = max(h1.xy, vec2<f32>(1.0));
  let gw = max(h1.z, 1.0);
  let gh = max(h1.w, 1.0);
  let uv = clamp((wp.xz - h0.yz) / ext, vec2<f32>(0.0), vec2<f32>(0.999));
  let gx = u32(uv.x * gw);
  let gz = u32(uv.y * gh);
  let base = select(0u, 2u + (gx + gz * u32(gw)) * 16u, gated);
  var bestD = 1e20;
  var best = vec4<f32>(0.0);
  var best2 = vec4<f32>(0.0);
  var bestD2 = 1e20;
  // ALONG-TRACK WINDOW. best2 exists only to give best a tangent, so it has to
  // be best's neighbour ALONG THE LAP. Spatial distance cannot tell that: the
  // grid is 32x32 over a whole circuit and every sample is binned into its four
  // neighbours too, so where the track runs back near itself the second-nearest
  // sample is easily one from a different part of the lap. The frame built from
  // it points ACROSS the ribbon — lateral x starts measuring distance along the
  // lap and the markings paint down the LENGTH of the road.
  // h0.w is the baked sample spacing in metres (_roadLutTable); a few spacings
  // is wide enough for a real neighbour and far too narrow for a fold-back.
  // Zero means a table baked before the header carried it: keep the old
  // behaviour rather than rejecting every pair.
  let sWin = select(1e20, h0.w * 4.0, h0.w > 0.01);
  for (var i = 0u; i < 16u; i = i + 1u) {
    let p = matTrkArr[base + i];
    let d = select(1e20, dot(wp.xz - p.xy, wp.xz - p.xy), gated);
    let take = d < bestD;
    // A new nearest hands its predecessor down to best2 — but only if the two
    // are along-track neighbours. Without this the demotion path smuggles in
    // exactly the far-lap sample the take2 test below rejects.
    let handDown = take && abs(best.z - p.z) <= sWin && best.w > 0.5;
    best2 = select(best2, best, handDown);
    bestD2 = select(bestD2, bestD, handDown);
    best = select(best, p, take);
    bestD = select(bestD, d, take);
    // Require a spatially distinct second sample — a lone centerline point
    // left best2 at the origin and produced a garbage tangent, so lateral x
    // blew past hw and terrain discard never punched the ribbon footprint.
    let sep = dot(p.xy - best.xy, p.xy - best.xy);
    let near = abs(p.z - best.z) <= sWin;
    let take2 = (d < bestD2) && !take && sep > 0.25 && near;
    best2 = select(best2, p, take2);
    bestD2 = select(bestD2, d, take2);
  }
  let tangRaw = best2.xy - best.xy;
  // best2.w carries sample hw — origin placeholder (w=0) must not invent a tangent.
  // FINAL PAIR CHECK. The in-loop window narrows the SEARCH, but best2 is only
  // ever qualified against the best that was current when it was taken — a
  // later nearest replaces best and leaves a stale partner behind. Measured:
  // with the in-loop guards alone baku still paired samples 2.9 km apart along
  // the lap. Validate the pair that actually came out.
  // The start/finish wrap is deliberately NOT special-cased: two genuinely
  // adjacent samples across the line differ by a whole lap in s and are
  // rejected here, so the frame falls back to the tangent-free circle test for
  // a few metres. That is correct-but-coarse, which is the right failure.
  let pairNear = abs(best2.z - best.z) <= sWin;
  let tangOk = best2.w > 0.5 && dot(tangRaw, tangRaw) > 1e-4 && pairNear;
  let tang = normalize(select(vec2<f32>(1.0, 0.0), tangRaw, tangOk));
  // Face +s so lateral x does not flip when the nearest sample swaps, and
  // dashed paint can use a continuous along-track s (nearest-bin s stair-steps).
  let sSign = select(1.0, sign(best2.z - best.z), abs(best2.z - best.z) > 1e-3);
  let tangFwd = tang * sSign;
  let right = vec2<f32>(tangFwd.y, -tangFwd.x);
  let x = select(0.0, dot(wp.xz - best.xy, right), tangOk);
  let ds = select(0.0, dot(wp.xz - best.xy, tangFwd), tangOk);
  // Two-sample s-blend warped the near dash (measured). Nearest + ds
  // stair-steps at cell swaps but keeps rectangular paint.
  let s = best.z + ds;
  let hw = best.w;
  let dCenter = sqrt(bestD);
  // Prefer perpendicular distance when a real tangent exists. Point-distance
  // alone rejects on-ribbon fragments: 32×32 cells are tens of metres across,
  // so the nearest centerline sample can sit far along-track.
  // Hole is tarmac + kerb lip only (~0.55 m). hw+2.4 ate the barrier line
  // and the first terrain rail (verge / berms at ~hw+2.2). Without a tangent,
  // a circle of radius hw+0.8 stays on the ribbon — hw+8 ate a disk of walls.
  let onRibbon = select(dCenter <= hw + 0.8, abs(x) <= hw + 0.55, tangOk);
  let valid = gated && hw > 0.5 && onRibbon;
  // xyz = track (s, lateral x, half-width); w = 1 when the LUT hit is valid.
  // Asphalt vs verge: vs_main stamps abs(x) < hw - 0.45 (a flat id spans the
  // whole triangle, so the margin keeps kerb vertices clear of LUT error);
  // fs_main classifies the rest per fragment at abs(x) < hw - 0.10.
  return select(vec4<f32>(0.0), vec4<f32>(s, x, hw, 1.0), valid);
}
// fs_main gate: need comes from the per-draw uniform D (uniform control flow),
// and a helper keeps the entry branch-free above its derivatives. No dpdx here.
fn trkFromWorldIf(wp: vec3<f32>, need: bool) -> vec4<f32> {
  var r = vec4<f32>(0.0); if (need) { r = trkFromWorld(wp); }
  return r;
}
${hash}
${vnoise}
${brdf}
${matLib}

// Drifting cloud-shadow dapple (GLX parity, js/render/glx/shaders/glsl-lit.js
// cloudFBM/cloudShadow): FBM sampled where the sun ray through the receiver
// meets a 360 m cloud deck, drifted by time × CLOUD SPEED so the ground dapple
// moves in lockstep with the sky. cover = F.params1.w, cloudSpeed = F.params5.y.
// Was entirely missing from the WebGPU port — partly-cloudy day tracks read
// uniformly lit while WebGL2 showed cloud shadows crossing the track.
fn cloudFBM(p_in: vec2<f32>) -> f32 {
  var p = p_in; var s = 0.0; var a = 0.5;
  for (var i = 0; i < 2; i = i + 1) { s = s + a * svnoise(p); p = p * 2.03 + 1.7; a = a * 0.5; }
  return s;
}
fn cloudShadow(wp: vec3<f32>) -> f32 {
  let cover = F.params1.w;
  // Divisor floored at 0.15 (not the 0.06 cutoff): near-grazing sun rays blow
  // the deck-intersection offset up and over-sample the noise into stripes —
  // same fix as GLX.
  if (cover <= 0.001 || F.sunDir.y <= 0.06) { return 0.0; }
  let t = (360.0 - wp.y) / max(F.sunDir.y, 0.15);
  let cT = F.params0.z * F.params5.y;
  let cp = (wp.xz + F.sunDir.xz * t) * 0.0052 + vec2<f32>(cT * 0.012, cT * 0.005);
  // cloudFBM(cp) unrolled with an edge0 early-out (perf hunt 9): octave 2 adds
  // 0.25 * svnoise <= 0.25 (svnoise is a mix of fract() hashes, <= 1), so when
  // octave 1 plus 0.2501 cannot pass edge0 the smoothstep is exactly 0 and the
  // second octave is skipped. Same ops and order as cloudFBM otherwise.
  let edge0 = 0.54 - cover * 0.40;
  let s1 = 0.0 + 0.5 * svnoise(cp);
  if (s1 + 0.2501 <= edge0) { return 0.0; }
  let s = s1 + 0.25 * svnoise(cp * 2.03 + 1.7);
  return smoothstep(edge0, 0.92, s) * cover;
}

// NEAREST reads (GLX's blocker sampler): the map is r32float, unfilterable.
fn blockerAt(uv : vec2<f32>) -> f32 {
  let dims = vec2<i32>(textureDimensions(blockerTex));
  let px = clamp(vec2<i32>(uv * vec2<f32>(dims)), vec2<i32>(0), max(dims - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(blockerTex, px, 0).r;
}
fn findBlocker(suv : vec2<f32>, bt : f32) -> f32 {
  let d0 = blockerAt(suv + vec2<f32>(-bt,  bt));
  let d1 = blockerAt(suv + vec2<f32>( bt,  bt));
  let d2 = blockerAt(suv + vec2<f32>(-bt, -bt));
  let d3 = blockerAt(suv + vec2<f32>( bt, -bt));
  return min(min(d0, d1), min(d2, d3));
}

struct VSOut {
  @builtin(position) clip  : vec4<f32>,
  @location(0)       nrm   : vec3<f32>,
  @location(1)       col   : vec3<f32>,
  @location(2)       wpos  : vec3<f32>,
  // vec3, not vec4: Dawn drops location-3 .w and that poisoned interpolated s.
  // Default perspective — @interpolate(linear) shattered dashes at chase
  // angle (measured).
  @location(3)       trk : vec3<f32>,
  @location(4) @interpolate(flat) matId : f32,
  @location(5)       objPos : vec3<f32>,
  @location(6) @interpolate(flat) worldMatPresent : u32,
};

@vertex
fn vs_main(
  @builtin(vertex_index) vid : u32,
  @location(0) aPos : vec3<f32>,
  @location(1) aNrm : vec4<f32>,
  @location(2) aCol : vec3<f32>,
  @location(5) aInst0 : vec4<f32>,
  @location(6) aInst1 : vec4<f32>,
  @location(7) aInst2 : vec4<f32>,
  @location(8) aInst3 : vec4<f32>,
  @location(9) aInstColor : vec3<f32>,
) -> VSOut {
  var o : VSOut;
  var model = D.model;
  var col = aCol;
  if (D.mat2.y > 0.5) {
    model = mat4x4<f32>(aInst0, aInst1, aInst2, aInst3);
    col = aCol * aInstColor;
  }
  // Material ids travel in normal.w, independent of indexed vertex_index.
  // World ids use a +1 prefix so authored MAT0 differs from a missing lane;
  // restore the integer snorm word before decoding fractional FLAG/foliage ids.
  // Code 18 includes the rounded upper edge of valid world ids below 17.
  // Decode BEFORE the model transform so FLAG wave can displace object-space
  // pos (GLX LIT_VS) and FOLIAGE sway can read the same fractional weight.
  let packedWorldCode = round(aNrm.w * 32767.0) / 256.0;
  let hasWorldMat = packedWorldCode >= 1.0 && packedWorldCode <= 18.0;
  // Keep the existing integer-car encoding and its priority over world ids.
  let packedCarId = floor(aNrm.w * (32767.0 / 256.0) + 0.5);
  // World mat (with fraction) when present; car ids win later for o.matId.
  // Motion gates on the world id only — car codes never equal FLAG/FOLIAGE.
  let motionMat = select(0.0, packedWorldCode - 1.0, hasWorldMat);
  let mid = i32(motionMat + 0.5);
  let mfr = clamp(motionMat - f32(mid), 0.0, 1.0);
  var pos = aPos;
  // FLAG material (id 15, 15.0..15.4): cloth wind-wave. Fraction = per-vertex
  // wave weight (0 = hoist pinned, 0.4 → weight 1). GLX LIT_VS / TLX vertexMotionNode.
  if (mid == 15) {
    let fw = mfr * 2.5;
    let ph = F.params0.z * 5.5 + aPos.x * 1.9 + aPos.z * 1.9;
    pos += aNrm.xyz * ((sin(ph) * 0.085 + sin(ph * 2.17 + 1.3) * 0.045) * fw);
  }
  var wp = model * vec4<f32>(pos, 1.0);
  // Upper-left 3x3 of the (column-major) model matrix — GLX mat3(uModel).
  let nm = mat3x3<f32>(model[0].xyz, model[1].xyz, model[2].xyz);
  // FOLIAGE (id 6, 6.0..6.45): wind sway in WORLD space. Fraction = height
  // weight (TrackGeom.SWAY_FRAC = 0.45). params10.zw = wind.xy, pitBox.z = speed
  // (GLX uWind). Bare FOLIAGE (fraction 0) keeps the exact static path.
  if (mid == 6 && mfr > 0.002) {
    let w = clamp(mfr / 0.45, 0.0, 1.0);
    let spd = F.pitBox.z;
    let windX = F.params10.z;
    let windY = F.params10.w;
    let along = wp.x * windX + wp.z * windY;
    let gust = F.params0.z * (spd * 1.1 + 0.6) - along * 0.07;
    let bend = sin(gust) * 0.55 + sin(gust * 2.31 + along * 0.19 + 1.7) * 0.25 + 0.45;
    let amp = spd * 0.32 * w * w;
    let wn = nm * aNrm.xyz;
    let flPh = F.params0.z * (spd * 3.2 + 1.5) + wp.x * 1.3 + wp.z * 1.1 + wp.y * 0.7;
    wp = vec4<f32>(wp.xyz + vec3<f32>(windX, 0.0, windY) * (bend * amp) + wn * (sin(flPh) * spd * 0.05 * w), wp.w);
  }
  // No 4th vertex attribute — Dawn zeros it (and pos fetch) even in a
  // separate stride-16 slot. Road pieces bind authored storage[vid]
  // (mat,s,x,hw). The LUT (magic 12345) is only a fallback when group 2
  // is the world grid — using it at every road vertex stair-steps dashes.
  var pulled = vec4<f32>(0.0);
  if (matTrkArr[0].x != 12345.0) {
    pulled = matTrkArr[vid];
  } else if (D.mat2.z > 15.5 && D.mat2.z < 16.5) {
    let wt = trkFromWorld(wp.xyz);
    if (wt.w > 0.5) {
      let roadMid = select(0.0, 16.0, abs(wt.y) < wt.z - 0.45);
      pulled = vec4<f32>(roadMid, wt.x, wt.y, wt.z);
    }
  }
  // Do not lift the ribbon. An 8 cm Y bump won the floor/terrain depth
  // fight and then buried cars, AI, and fence feet in the tarmac.
  o.trk = pulled.yzw;           // s, x, hw — vec3 at location 3
  let worldMatId = select(pulled.x, packedWorldCode - 1.0, hasWorldMat);
  o.matId = select(worldMatId, packedCarId, packedCarId >= 20.0 && packedCarId <= 85.0);
  o.worldMatPresent = select(0u, 1u, hasWorldMat);
  o.nrm  = nm * aNrm.xyz;
  o.col  = col;
  o.wpos = wp.xyz;
  o.objPos = aPos;              // object space: paint flake / orange-peel (GLX vObjPos)
  o.clip = F.viewProj * wp;
  return o;
}

// One punctual lamp's full contribution (diffuse pool + bounce fill + GGX spec
// + clearcoat glint + fog in-scatter) — verbatim the loop body that lived in
// fs_main, factored so the global per-frame loop and the per-chunk baked loop
// share it. Takes the Light BY VALUE (storage-pointer params are an extension);
// isShadowLamp replaces the loop-index compare so the caller decides slot vs
// absolute-index semantics. textureSampleCompareLevel takes an explicit level,
// so calling this in non-uniform control flow is legal — keep derivatives out.
struct LampAcc { col : vec3<f32>, fog : vec3<f32> };
fn lampContrib(Lt : Light, isShadowLamp : bool, wpos : vec3<f32>, N : vec3<f32>, V : vec3<f32>,
               albedo : vec3<f32>, metalness : f32, wetSheen : f32, rough : f32, a : f32,
               f0 : vec3<f32>, NoV : f32, clearcoat : f32, bakeW : f32) -> LampAcc {
  var acc : LampAcc;
  acc.col = vec3<f32>(0.0);
  acc.fog = vec3<f32>(0.0);
  let LP = Lt.posRad.xyz - wpos;
  let rad = Lt.posRad.w;
  // Squared-distance reject before the sqrt — the godray loop's shape
  // (wgsl-post.js); saves a sqrt per rejected light per fragment, and most
  // of up to 48 lights reject here on night circuits.
  let ld2 = dot(LP, LP);
  if (ld2 > rad * rad) { return acc; }
  let dist = sqrt(ld2);
  let Ld = LP / max(dist, 1e-3);
  let dn = dist / rad;
  let win = clamp(1.0 - dn * dn * dn * dn, 0.0, 1.0);
  let distC = max(dist, F.params7.w);   // LAMP NEAR CLAMP knob (uLampNearClamp, def 4.0)
  let att = (win * win) / (distC * distC + 1.0);
  if (att < 1e-6) { return acc; }
  let lcol  = Lt.colBleed.xyz;
  let bleed = Lt.colBleed.w;
  let cd = dot(-Ld, Lt.dirVol.xyz);
  let beam = smoothstep(Lt.cone.y, Lt.cone.x, cd);
  // F.params8.x = uLampFog is 0 in daylight, so skip the accumulate on
  // day frames. Uniform CF (params8.x), safe for WGSL.
  if (F.params8.x > 0.0) {
    acc.fog = acc.fog + lcol * (att * mix(0.35, 1.0, beam));   // Block 6 in-scatter
  }
  let spotD = mix(bleed, 1.0, beam);
  let NoLl = max(dot(N, Ld), 0.0);
  var lampSh = 1.0;
  if (F.params8.y > 0.5 && isShadowLamp && NoLl > 0.0) {
    let lpc = F.lampLightVP * vec4<f32>(wpos, 1.0);
    if (lpc.w > 0.0) {
      let lps = lpc.xyz / lpc.w;
      let luv = vec2<f32>(lps.x * 0.5 + 0.5, 0.5 - lps.y * 0.5);
      if (luv.x > 0.002 && luv.x < 0.998 && luv.y > 0.002 && luv.y < 0.998 && lps.z < 1.0) {
        let lpz = lps.z - (0.0012 + 0.004 * (1.0 - NoLl));
        let lpt = 1.5 / 512.0;
        lampSh = ( textureSampleCompareLevel(lampShadowTex, shadowSamp, luv + vec2<f32>(-lpt, -lpt), lpz)
                 + textureSampleCompareLevel(lampShadowTex, shadowSamp, luv + vec2<f32>( lpt, -lpt), lpz)
                 + textureSampleCompareLevel(lampShadowTex, shadowSamp, luv + vec2<f32>(-lpt,  lpt), lpz)
                 + textureSampleCompareLevel(lampShadowTex, shadowSamp, luv + vec2<f32>( lpt,  lpt), lpz) ) * 0.25;
      }
    }
  }
  // On a baked fragment the live diffuse steps aside (1 - bakeW) and the
  // shadow-mapped lamp carves its shadow out of the pool in the pool's own
  // steady colour (bakeC.xyz; 1 - lampSh is 0 for every other lamp).
  // LIVE-ONLY (cone.w = 1, LampBake.liveOnlyAt): a lamp left out of the bake gets no step-aside.
  let bakeWl = bakeW * (1.0 - Lt.cone.w);
  acc.col = acc.col + albedo * (lcol * (lampSh * (1.0 - bakeWl)) - F.bakeC.xyz * ((1.0 - lampSh) * bakeWl))
          * (att * spotD) * NoLl * (1.0 - metalness) * (1.0 - wetSheen * 0.85);
  // Bounce fill: pool light bounced off the road washes nearby surfaces (walls,
  // kerbs, car flanks) with the lamp tint even outside the beam — a near-free
  // stand-in for local ambient probes, with a soft NoL floor (mirrors GLX
  // js/render/glx/shaders/glsl-lit.js; BOUNCE = params3.x = uBounceK, default 0.04).
  if (F.params3.x > 0.0) {
    acc.col = acc.col + albedo * lcol * (att * F.params3.x * (0.55 + 0.45 * NoLl)) * (1.0 - metalness) * (1.0 - bakeWl);
  }
  // A lamp facing away (NoLl == 0) zeroes every term below: skip GGX + clearcoat
  // (GLX glsl-lit.js and TLX gate the same; dominant on 28-32-lamp nights — perf hunt 7).
  if (NoLl > 0.0) {
    // GGX specular from the lamp (same microfacet BRDF as the sun).
    // LAMP WALL SPILL (params9.y = uLampWallSpill): out-of-beam reflection floor
    // so wet roads / walls still streak a lamp you can see, not only the pool.
    let spotS = mix(mix(0.16, 0.30, wetSheen) * F.params9.y, 1.0, beam);
    let Hl = normalize(Ld + V);
    let NoHl = max(dot(N, Hl), 0.0);
    let VoHl = max(dot(V, Hl), 0.0);
    let Dl = D_GGX(NoHl, a);
    let Vl = V_SmithGGX(NoV, NoLl, a);
    let Fll = F_Schlick(VoHl, f0, clamp(1.0 - rough, 0.0, 1.0));
    let radianceS = lcol * (att * spotS * lampSh);
    var lspec = (Dl * Vl) * Fll * radianceS * NoLl;
    lspec = lspec / (1.0 + lspec);
    acc.col = acc.col + lspec;
    // [Block 2 — lamp portion] The clearcoat lacquer catches the floodlights too: a
    // crisp low-roughness lens glint over the softer base highlight (GLX js/render/glx/shaders/glsl-lit.js).
    if (clearcoat > 0.001) {
      let Dcc = D_GGX(NoHl, 0.03);
      let Vcc = V_SmithGGX(NoV, NoLl, 0.01);
      let Fcc = F_Schlick(VoHl, vec3<f32>(0.05), 1.0).x;
      var ccl = vec3<f32>(Dcc * Vcc * Fcc) * radianceS * NoLl * clearcoat;
      acc.col = acc.col + 2.2 * ccl / (2.2 + ccl);
    }
  }
  return acc;
}

@fragment
fn fs_main(in : VSOut, @builtin(front_facing) ff : bool) -> @location(0) vec4<f32> {
  // Screen-space derivatives MUST be computed in uniform control flow at the top level
  // before any branching or early exit.
  // Hammered cotangent inputs: every derivative precedes divergent flow.
  let hmUV = in.objPos.xz + in.objPos.y * vec2<f32>(0.73, -0.61);
  let hmDP1 = dpdx(in.wpos); let hmDP2 = dpdy(in.wpos);
  let hmDUV1 = dpdx(hmUV); let hmDUV2 = dpdy(hmUV);
  let fwWpos = abs(hmDP1) + abs(hmDP2);
  let fwTrkAttr = abs(dpdx(in.trk)) + abs(dpdy(in.trk));
  let isRoadDraw = D.mat2.z > 15.5 && D.mat2.z < 16.5;
  // Only road (markings, asphalt/verge) and buryRibbon draws consume the
  // 16-iteration LUT search; every other lit fragment paid it for a value
  // select()ed away (largest WGX-only fragment cost, 2026-09-01 audit). A
  // matId-0 prop over the ribbon now shades with its own surfaceId, as on GLX.
  let fromWorld = trkFromWorldIf(in.wpos, isRoadDraw || D.mat2.w > 0.5);
  // fromWorld.xyz is (s, x, hw) — not .yzw (that was x/hw/valid and smashed dash AA).
  let fwWorld = abs(dpdx(fromWorld.xyz)) + abs(dpdy(fromWorld.xyz));
  // Location-3 in.trk shards dashes on Dawn (loc5 / linear / perspective
  // all measured). Road markings reconstruct (s,x,hw) per fragment from
  // interpolated wpos + the world LUT — bind group 2 is the LUT, not
  // authored storage[vid]. LUT miss on a road draw zeros trk so we do
  // not fall back to the shattered interpolator.
  let useWorldTrk = fromWorld.w > 0.5;
  let vTrk = select(select(vec3<f32>(0.0), in.trk, !isRoadDraw), fromWorld.xyz, useWorldTrk);
  // GLX stamps the WHOLE running surface ASPHALT (buildRoad columns 2..11, out
  // to |x| = hw). 0.10 m, not the vertex test's 0.45: the 0.2 m edge-line paint
  // covers what is left, and a kerb (from hw + 0.05 out) turns ASPHALT only
  // where the LUT's lateral error tops 0.15 m (0-2% of kerb inner-rail points
  // across monza/monaco/baku/singapore/spa/suzuka; 0-0.7% at the old 0.45).
  let lutAsphalt = abs(fromWorld.y) < fromWorld.z - 0.10;
  let vsMat = in.matId;
  let classified = select(select(0.0, 16.0, lutAsphalt), vsMat, vsMat > 0.5);
  // surfaceId 16 is the isRoadDraw flag, not a material stamp. Forcing 16
  // on every fragment painted kerbs, grass shoulders, and skirts as asphalt.
  // Non-road authored MAT0 (and fractions below .5) must remain authoritative:
  // zero is a real material, while a missing packed lane uses the draw fallback.
  // Road draws retain their existing per-fragment LUT classification.
  let worldVertexMat = in.worldMatPresent > 0u && !isRoadDraw;
  let resolvedMat = select(classified, vsMat, worldVertexMat);
  let vMatId = select(D.mat2.z, resolvedMat, isRoadDraw || classified > 0.5 || worldVertexMat);
  let fwTrk = select(fwTrkAttr, fwWorld, useWorldTrk);
  // The puddle shape's lateral direction (wet block below): the world xz
  // direction of increasing track x, from derivatives — taken HERE, before the
  // first branch, because WGSL derivatives must sit in uniform control flow.
  let trkRightXZ = dpdx(in.wpos.xz) * dpdx(vTrk.y) + dpdy(in.wpos.xz) * dpdy(vTrk.y);
  let vDist = length(in.wpos - F.eye.xyz);
  // ONE dynamic-layer sample, not a 30-sample hoist (13 albedo + 13 normal +
  // 2 road layers sampled, 28 discarded per fragment). WGSL only
  // requires that textureSample (implicit LOD + aniso) sit in UNIFORM CONTROL
  // FLOW — the layer index and UV may be non-uniform EXPRESSIONS. That is
  // exactly GLX's texture(matTex, vec3(uv, layer)) path: same implicit LOD,
  // same aniso, same quad divergence at material seams (GLX ships it).
  // matUvLit(16) is the road UV (road is not wall-like, same wpos.xz/sc),
  // so the road folds into the same lookup. Identity layers (0/3/15) still
  // sample — the result is select()ed away. The whole tap pair (below the
  // derivatives) is skipped on a UNIFORM gate (GLX matTexUV's early return): pack off, or a draw whose
  // mesh holds no pack material (cars 20-40, identity-only props — wgx.js
  // _packDraw). Both readers ignore the pack then (hoisted needs packOn and
  // a 1..16 mid), so the gate is pixel-identical.
  let topNgeo = normalize(in.nrm);
  let identPack = vec4<f32>(0.5, 0.5, 0.5, 0.5);
  let packOn = F.params8.w > 0.001;
  let midClamp = clamp(i32(vMatId + 0.5), 0, 16);
  let isIdentMat = midClamp == 0 || midClamp == 3 || midClamp == 15;
  let uvSel = matUvLit(midClamp, topNgeo, in.wpos);
  // GLX takes dFdx(N) AFTER orange-peel + applyMaterialNormal. The matId
  // bump is non-uniform — a dpdx after that branch is the NaN-white-road
  // class. Peel is a function of interpolators only, so hoist it here
  // (uniform CF), take both geometric and peel derivatives, then mix SAA
  // by per-fragment carPaint. Clearcoat stays on geometric N (GLX Ngeo).
  let ccDx = dpdx(topNgeo);
  let ccDy = dpdy(topNgeo);
  // Same value — reuse explicitly rather than rely on the compiler to CSE a
  // second dpdx/dpdy pair of topNgeo across divergent later uses.
  let saaDxGeo = ccDx;
  let saaDyGeo = ccDy;
  // Car finish anti-alias inputs (finishes 60-85, glsl-lit.js): object-space metres per pixel, and 1 on a hard panel edge.
  // Not gated on carFinish like GLX/TLX: every WGSL derivative sits above fs_main's first branch (WebKit
  // uniformity; webgpu-lifecycle.test.mjs), and fnCrease reuses ccDx, so this is one dpdx/dpdy pair.
  let fnPx = max(length(abs(dpdx(in.objPos)) + abs(dpdy(in.objPos))), 1e-5);
  let fnCrease = smoothstep(0.02, 0.20, dot(ccDx, ccDx) + dot(ccDy, ccDy));
  // Paint peel ran for EVERY fragment — road, terrain, buildings — feeding a
  // mix whose factor (carPaint, D.mat1.w) is 0 on all of them. The gate lives
  // INSIDE paintPeelN as a uniform early return (see its header) so these
  // derivatives stay at fs_main top level, before any branch. Non-paint
  // draws get Npeel == topNgeo, so saaDxPeel == ccDx — mixed by 0 regardless.
  let peelAmt = select(0.0, 1.0, D.mat1.w > 0.001);
  let Npeel = paintPeelN(topNgeo, in.objPos, vDist, peelAmt);
  let saaDxPeel = dpdx(Npeel);
  let saaDyPeel = dpdy(Npeel);
  // The gated pack taps sit AFTER every derivative (the first branch of
  // fs_main must follow the last dpdx) and before any non-uniform branch.
  var sampAlbedo = identPack;
  var sampNormal = identPack;
  if (packOn && D.lampRange.w > 0.5) {
    sampAlbedo = textureSample(matAlbedoTex, matSamp, uvSel, midClamp);
    sampNormal = textureSample(matNormalTex, matSamp, uvSel, midClamp);
  }
  let litPack = select(sampAlbedo, identPack, isIdentMat);
  let litNrm = select(sampNormal, identPack, isIdentMat);
  // Floor + terrain only. The 1600 m scenery slab is skipped on WGX
  // (G.roadLutReady); a screen-footprint "slab" test also punched long
  // barrier / grandstand faces that sit on the ribbon.
  let bury = D.mat2.w > 0.5;
  if (bury && !isRoadDraw && fromWorld.w > 0.5) {
    discard;
  }

  var N = topNgeo;
  // Two-sided lighting: flip N to face the viewer on back faces (double-sided
  // wheel/body draws) — GLX LIT_FS gl_FrontFacing branch (js/render/glx/shaders/glsl-lit.js).
  // Skip that on the road. buildRoad writes upOf = cross(right, tangent)
  // (track-up). _expandPull swaps winding so Dawn rasterizes the tops, which
  // makes them back-facing under frontFace cw — the ff flip would invert
  // authored +Y and light the underside (featureless grey + horizon rim).
  if (!ff && !isRoadDraw) { N = -N; }
  if (isRoadDraw && N.y < 0.0) { N = -N; }

  // ── Deferred material scalars (Phase 4) — all read from the already-plumbed
  //    DrawU/FrameU fields; a 0 value makes each block below a no-op so existing
  //    looks are unchanged. detail=mat1.y, clearcoat=mat1.z, carPaint=mat1.w,
  //    sparkle=mat2.x, wetness=F.params1.z.
  let detail    = D.mat1.y;
  var clearcoat = D.mat1.z;
  var carPaint  = D.mat1.w;
  let sparkle   = D.mat2.x;
  let wetness   = F.params1.z;
  // Car3D surface ids are isolated above TrackGeom's 0..15 range. Keep id 0 on
  // the legacy whole-draw path for imported/custom meshes.
  // FINISHES 60-85 (CarMaterials.FINISH_RESERVED): ride an existing base branch, tinted after the metal block
  // (js/render/glx/shaders/glsl-lit.js). The rows test surfaceId (surface-id-parity).
  var surfaceId = i32(vMatId + 0.5);
  let finishId = surfaceId;
  if (surfaceId == 62 || surfaceId == 67 || surfaceId == 68 || surfaceId == 69 || surfaceId == 70 || surfaceId == 74 || surfaceId == 81
    || surfaceId == 82 || surfaceId == 83 || surfaceId == 84) { surfaceId = 20; }
  if (surfaceId == 61 || surfaceId == 71 || surfaceId == 85) { surfaceId = 28; }
  if (surfaceId == 63 || surfaceId == 65) { surfaceId = 29; }
  if (surfaceId == 72) { surfaceId = 34; }
  if (surfaceId == 60) { surfaceId = 39; }
  if (surfaceId == 66) { surfaceId = 31; }
  let classifiedCar = surfaceId >= 20 && surfaceId <= 90;
  // 34 = METALLIC FLAKE, 35 = CANDY: paint responses (see js/render/glx/shaders/glsl-lit.js); the grain / saturation / rim
  // are layered in the albedo and env blocks (CarMaterialShade.FLAKE / .CANDY).
  let flakeSurface = surfaceId == 34;
  let candySurface = surfaceId == 35;
  let paintSurface = surfaceId == 20 || flakeSurface || candySurface;
  let carbonSurface = surfaceId == 21;
  let rubberSurface = surfaceId == 22;
  // TYRE SIDEWALL (car3d.js SURFACES.sidewall = 33): satin rubber wall, band and
  // lettering vs the matte tread — mirrors js/render/glx/shaders/glsl-lit.js.
  let sidewallSurface = surfaceId == 33;
  let metalSurface = surfaceId == 23;
  let glassSurface = surfaceId == 24;
  let emissiveSurface = surfaceId == 25;
  let panelSurface = surfaceId == 26;
  // MIRROR: chrome livery finish (car3d.js SURFACES.mirror = 27). Paint-like
  // (keeps clearcoat + env lobe) but metallic and nearly smooth.
  // 36 = TINTED CHROME: mirror response with the lacquer reflection tinted by the livery hue (CarMaterialShade.TINTED).
  let tintedSurface = surfaceId == 36;
  // 40 = GOLD PLATE: chrome's mirror response with a FIXED warm gold albedo and hue, livery ignored (CarMaterialShade.GOLDPLATE).
  // 38 = FORGED carbon, 39 = GUNMETAL (mirrors js/render/glx/shaders/glsl-lit.js).
  let goldSurface = surfaceId == 40;
  let mirrorSurface = surfaceId == 27 || tintedSurface || goldSurface;
  let forgedSurface = surfaceId == 38;
  let gunSurface = surfaceId == 39;
  // EXPANDED FINISHES: independent surface identities; no new material resources.
  let holoSurface = surfaceId == 41;
  let velvetSurface = surfaceId == 42;
  let hammerSurface = surfaceId == 43;
  let anodSurface = surfaceId == 44;
  // END EXPANDED FINISHES
  // Three more livery finishes, mirroring js/render/glx/shaders/glsl-lit.js. A finish
  // costs a SURFACE ID, not a uniform: car3d.js FINISH_SURFACE remaps a painted
  // vertex. Carbon needs no id — 21 already exists and the finish points at it.
  let matteSurface = surfaceId == 28;
  let satinMetalSurface = surfaceId == 29;
  // 37 = CHAMELEON: pearl's response with a wider sweep and a fixed second hue (CarMaterialShade.CHAMELEON).
  let chamSurface = surfaceId == 37;
  let iriSurface = surfaceId == 30 || chamSurface;
  let carbonFinish = surfaceId == 31;   // bare weave OVER the livery colour
  // CARBON WEAVE (GLX): finish 31 and the carbon parts 21, faded to its mean
  // over 8-16 m so the 3.3 cm cross-hatch cannot moire at range. Computed
  // here, ahead of the roughness ripple below and the albedo twill further on.
  // wvT = the twill's ANALYTIC slope (same fade): tilts N below, no derivative.
  var weave = 0.5;
  var wvT = vec2<f32>(0.0);
  if (carbonFinish || carbonSurface) {
    let wv = in.objPos.xz * 190.0 + vec2<f32>(in.objPos.y * 190.0);
    let wvFade = clamp(1.0 - (vDist - 10.0) / 10.0, 0.0, 1.0);
    weave = 0.5 + 0.5 * sin(wv.x) * sin(wv.y) * wvFade;
    wvT = vec2<f32>(cos(wv.x) * sin(wv.y), sin(wv.x) * cos(wv.y)) * wvFade;
  }
  // FORGED CARBON (38): irregular chips (max of two object-space cell hashes, one grid skewed), faded to the mean 2/3
  // over 10-20 m like the weave (CarMaterialShade.FORGED; glsl-lit.js).
  var fgM = 0.667;
  if (forgedSurface) {
    let fgF = clamp(1.0 - (vDist - 10.0) / 10.0, 0.0, 1.0);
    if (fgF > 0.0) {
      let fgA = floor(in.objPos * 60.0);
      let fgB = floor(vec3<f32>(in.objPos.x + in.objPos.z, in.objPos.y - in.objPos.x, in.objPos.z + in.objPos.y) * 95.0);
      fgM = mix(0.667, max(hash21(fgA.xy + fgA.z * 19.7), hash21(fgB.xz + fgB.y * 7.3)), fgF);
    }
  }
  // HELMET VISOR (car3d.js SURFACES.visor = 32): glass-like roughness and
  // clearcoat, but a DIELECTRIC env response, not chrome — see baseRefl below.
  let visorSurface = surfaceId == 32;
  let paintLike = paintSurface || mirrorSurface || iriSurface || satinMetalSurface || forgedSurface || gunSurface || holoSurface || hammerSurface || anodSurface;
  if (classifiedCar) {
    if (paintLike) {
      carPaint = D.mat1.w;
      clearcoat = D.mat1.z;
      if (candySurface) { clearcoat = max(D.mat1.z, 0.90); }
      if (mirrorSurface) { clearcoat = max(D.mat1.z, 0.85); }
      if (iriSurface) { clearcoat = max(D.mat1.z, 0.70); }
      if (satinMetalSurface) { clearcoat = min(D.mat1.z, 0.25); }
      if (forgedSurface) { clearcoat = clamp(D.mat1.z, 0.40, 0.60); }
      if (gunSurface) { clearcoat = min(D.mat1.z, 0.30); }
    } else {
      carPaint = 0.0;
      clearcoat = select(0.0, D.mat1.z * 0.45, glassSurface || visorSurface);
      if (matteSurface) { clearcoat = 0.0; }
      // Carbon: a thin lacquer (min 0.42) — glsl-lit.js / CarMaterialShade.CARBON.
      if (carbonSurface || carbonFinish) { clearcoat = min(D.mat1.z, 0.42); }
    }
  }
  // EXPANDED FINISHES: only the newly classified surfaces take these coats.
  if (holoSurface) { clearcoat = max(D.mat1.z, 0.80); }
  if (velvetSurface) { clearcoat = 0.0; }
  if (hammerSurface) { clearcoat = min(D.mat1.z, 0.15); }
  if (anodSurface) { clearcoat = min(D.mat1.z, 0.08); }
  // END EXPANDED FINISHES
  let envSurface = (carPaint > 0.001 || glassSurface || visorSurface) && clearcoat > 0.001;

  // [Block 1a] Ground/terrain detail MICRO-NORMAL (mirrors GLX LIT_FS js/render/glx/shaders/glsl-lit.js).
  // Two-scale value-noise gradient perturbs N so procedurally-textured ground gets
  // real bumps (sun/lamp glints break up over the surface instead of one polished
  // sheet). Distance-faded (would alias to shimmer) and wetness-faded (the water
  // film levels the surface).
  if (detail > 0.001) {
    var mnFade = clamp(1.0 - (vDist - 25.0) / 70.0, 0.0, 1.0) * (1.0 - wetness * 0.75);
    // Footprint fade (GLX glsl-lit.js): grazing road pixels span metres; without this
    // the fixed 0.22 m noise gradient aliases into wavy "shadows" crawling under
    // the car. Distance fade alone misses a near-but-grazing patch.
    // Derived from fwWpos computed in top-level uniform control flow.
    let mnFpAbs = max(fwWpos.x, fwWpos.z);
    mnFade = mnFade * clamp(1.0 - (mnFpAbs - 0.15) / 0.70, 0.0, 1.0);
    if (mnFade > 0.01) {
      let mnp = in.wpos.xz * 1.7;
      let e = 0.22;
      let h0 = svnoise(mnp) * 0.7 + svnoise(mnp * 3.9) * 0.3;
      let hx = svnoise(mnp + vec2<f32>(e, 0.0)) * 0.7 + svnoise(mnp * 3.9 + vec2<f32>(e * 3.9, 0.0)) * 0.3;
      let hz = svnoise(mnp + vec2<f32>(0.0, e)) * 0.7 + svnoise(mnp * 3.9 + vec2<f32>(0.0, e * 3.9)) * 0.3;
      N = normalize(N + vec3<f32>(h0 - hx, 0.0, h0 - hz) * ((detail * 0.4 * mnFade) / e));
    }
  }
  // Geometric normal snapshot for the smooth clearcoat lobe + flake tangent frame:
  // orange-peel/flake live UNDER the lacquer, so they must not roughen the mirror
  // shell (GLX LIT_FS js/render/glx/shaders/glsl-lit.js).
  let Ngeo = N;
  // [Block 3a] Car-paint ORANGE-PEEL micro-normal (mirrors GLX LIT_FS js/render/glx/shaders/glsl-lit.js).
  // Coarse waviness + fine flake wobble perturb N so the sun streak / sky reflection
  // shimmer live on the panels. Keyed to OBJECT space (in.objPos / GLX vObjPos)
  // so the peel does not swim as the car translates. Distance-faded.
  if (carPaint > 0.001) {
    N = paintPeelN(N, in.objPos, vDist, carPaint);
  }
  // CARBON WEAVE NORMAL (glsl-lit.js): tilt N along the twill's analytic slope in
  // the peel's N-built tangent frame. No derivative: legal after the branches.
  if (carbonFinish || carbonSurface) {
    let wT = normalize(cross(N, vec3<f32>(0.0, 1.0, 0.001)) + vec3<f32>(1e-4));
    let wB = cross(N, wT);
    N = normalize(N + (wT * wvT.x + wB * wvT.y) * 0.26);
  }
  // EXPANDED FINISHES: smooth object-space dimples; no derivative after divergent flow.
  if (hammerSurface) {
    N = Ngeo;
    let hmF = clamp(1.0 - (vDist - 8.0) / 14.0, 0.0, 1.0);
    if (hmF > 0.0) {
      let hmP = (in.objPos.xz + in.objPos.y * vec2<f32>(0.73, -0.61)) * 90.0;
      let hmT = sin(hmP + sin(hmP.yx * 0.73) * 0.80);
      let hmC1 = cross(hmDP2, Ngeo); let hmC2 = cross(Ngeo, hmDP1);
      let hmU = hmC1 * hmDUV1.x + hmC2 * hmDUV2.x;
      let hmV = hmC1 * hmDUV1.y + hmC2 * hmDUV2.y;
      let hmOrient = select(1.0, -1.0, dot(hmDP1, hmC1) < 0.0);
      let hmScale = hmOrient / sqrt(max(max(dot(hmU, hmU), dot(hmV, hmV)), 1e-12));
      let hmTilt = (hmU * hmT.x + hmV * hmT.y) * hmScale;
      N = normalize(Ngeo + hmTilt * (0.42 * hmF));
    }
  }
  // END EXPANDED FINISHES
  // Wall/MAT bump AFTER detail + peel, matching GLX glsl-lit.js. Lighting
  // still uses the bumped N; SAA does not (Nsaa / geo+peel mix).
  // The baked normal map composes on top with its OWN fade (GLX/TLX call it
  // separately); NmatPre, the pre-bump N, picks its tile plane + tangent frame.
  let NmatPre = N;
  applyMaterialNormal(i32(vMatId + 0.5), &N, vDist, in.wpos, fwWpos);
  applyMaterialTexNormal(i32(vMatId + 0.5), &N, vDist, in.wpos, fwWpos, litNrm, packOn, NmatPre);
  let V = normalize(F.eye.xyz - in.wpos);
  let L = F.sunDir.xyz;
  let H = normalize(L + V + vec3<f32>(1e-5));   // +eps: normalize(0) NaNs at V==-L
  let NoL = max(dot(N, L), 0.0);
  let NoV = max(dot(N, V), 1e-4);
  let NoH = max(dot(N, H), 0.0);
  let VoH = max(dot(V, H), 0.0);

  var albedo    = in.col;
  var emissive  = D.mat0.x;
  let alpha     = D.mat0.y;
  var metalness = D.mat0.w;
  var specular  = D.mat1.x;
  var rough     = clamp(D.mat0.z, 0.04, 1.0);
  let keyMul    = F.params1.x;
  if (classifiedCar) {
    metalness = select(0.0, max(D.mat0.w, 0.82), metalSurface);
    if (mirrorSurface) { metalness = max(D.mat0.w, 0.55); }
    if (carbonSurface || carbonFinish) { metalness = 0.08; }
    // PAINT gets metalness rather than the 0.0 base — mirrors
    // js/render/glx/shaders/glsl-lit.js. game.js sets 0.12 on every PAINT_* for the
    // metallic-flake tint; the 0.0 discarded it and left CAR METALLIC dead.
    if (paintSurface) { metalness = D.mat0.w; }
    if (flakeSurface) { metalness = max(D.mat0.w, 0.35); }
    if (satinMetalSurface) { metalness = max(D.mat0.w, 0.60); }
    if (iriSurface) { metalness = max(D.mat0.w, 0.25); }
    if (matteSurface) { metalness = 0.0; }
    if (forgedSurface) { metalness = 0.08; specular = 0.48; }
    if (gunSurface) { metalness = max(D.mat0.w, 0.85); specular = 0.90; }
    // EXPANDED FINISHES: pin independent optical responses.
    if (holoSurface) { metalness = 0.35; specular = 0.90; }
    if (velvetSurface) { metalness = 0.0; specular = 0.08; }
    if (hammerSurface) { metalness = 0.90; specular = 0.90; }
    if (anodSurface) { metalness = 0.90; specular = 0.90; }
    // END EXPANDED FINISHES
    if (rubberSurface) { specular = 0.18; }
    if (sidewallSurface) { specular = 0.35; }
    if (metalSurface || mirrorSurface) { specular = 1.0; }
    if (carbonSurface || carbonFinish) { specular = 0.48; }
    if (panelSurface) { specular = 0.35; }
    if (satinMetalSurface) { specular = 0.82; }
    if (matteSurface) { specular = 0.11; }
    emissive = select(0.0, D.mat0.x, paintLike);
    if (emissiveSurface) { emissive = max(D.mat0.x, 1.0); }
    if (carbonSurface || carbonFinish) { rough = max(rough, 0.52) + (weave - 0.5) * 0.12; }   // the twill's roughness ripple
    if (rubberSurface) { rough = max(rough, 0.90); }
    if (sidewallSurface) { rough = clamp(rough, 0.55, 0.65); }   // satin wall vs the matte tread
    if (metalSurface) { rough = min(rough, 0.18); }
    if (glassSurface || visorSurface) { rough = min(rough, 0.13); }
    if (emissiveSurface) { rough = max(rough, 0.32); }
    if (panelSurface) { rough = max(rough, 0.72); }
    if (mirrorSurface) { rough = min(rough, 0.09); }
    if (matteSurface) { rough = max(rough, 0.92); }
    if (satinMetalSurface) { rough = clamp(rough, 0.24, 0.40); }
    if (iriSurface) { rough = min(rough, 0.22); }
    if (forgedSurface) { rough = clamp(rough, 0.28, 0.42) + (fgM - 0.667) * 0.20; }
    if (gunSurface) { rough = clamp(rough, 0.16, 0.28); }
    // EXPANDED FINISHES: distinct narrow-coat, fabric and satin-metal lobes.
    if (holoSurface) { rough = 0.18; }
    if (velvetSurface) { rough = max(rough, 0.96); }
    if (hammerSurface) { rough = clamp(rough, 0.24, 0.36); }
    if (anodSurface) { rough = clamp(rough, 0.30, 0.42); }
    // END EXPANDED FINISHES
  }
  // [Block 1b] Procedural ground ALBEDO grain (mirrors GLX LIT_FS js/render/glx/shaders/glsl-lit.js):
  // coarse+fine value-noise grain + repair-patch tint/roughness + sparse crack lines.
  // Multiplicative, so it darkens as much as it lightens. Crack ridge AA uses the
  // hoisted fwWpos footprint (GLX uses fwidth(cr)) — a dpdx(cr) here would sit
  // AFTER the non-uniform matId bump branch and re-open the NaN-white-road class.
  var patchM = 0.5;
  if (detail > 0.0) {
    let wp = in.wpos.xz;
    let fineFade = clamp(1.0 - (vDist - 35.0) / 90.0, 0.0, 1.0);
    // Exact-zero gates (GLX LIT_FS parity, perf hunt 8): past 125 m the fine octave and past
    // 63 m the crack block multiply by 0, so their noise is skipped; the result is unchanged.
    var n = svnoise(wp * 0.35) * 0.60;
    if (fineFade > 0.0) { n = n + svnoise(wp * 2.1) * 0.40 * fineFade; }
    albedo = albedo * (1.0 + (n - 0.5) * detail);
    patchM = svnoise(wp * 0.055 + vec2<f32>(9.1));
    let pm = smoothstep(0.52, 0.72, patchM);
    albedo = albedo * (1.0 - pm * 0.05 * min(detail * 4.0, 1.0));
    // Sparse cracks (GLX lit.js): ridge-noise lines, zone-masked, near-field only.
    let crackFade = clamp(1.0 - (vDist - 18.0) / 45.0, 0.0, 1.0);
    if (crackFade > 0.0) {
      let cr = abs(svnoise(wp * 0.9 + vec2<f32>(3.3)) * 2.0 - 1.0);
      let crAA = max(0.075, 0.015 + max(fwWpos.x, fwWpos.z) * 0.9);
      let crack = (1.0 - smoothstep(0.015, crAA, cr))
                * smoothstep(0.40, 0.70, svnoise(wp * 0.11 + vec2<f32>(7.7)));
      albedo = albedo * (1.0 - crack * 0.30 * crackFade * min(detail * 4.0, 1.0));
    }
    albedo = max(albedo, vec3<f32>(0.0));
  }
  // PEARLESCENT / FLIP PAINT (mirrors js/render/glx/shaders/glsl-lit.js). Interference
  // flakes reflect a wavelength that depends on view angle, approximated by
  // rotating albedo through a cosine palette driven by the Fresnel term. No
  // derivative and no texture, so it is uniform-control-flow safe and stable
  // under motion; face-on it returns the livery's own colour.
  // CARBON FINISH (mirrors js/render/glx/shaders/glsl-lit.js): crush the livery colour
  // toward dark resin and lay a fine cross-hatch over it, keeping a trace of
  // the team tint. sin*sin, so no derivative and no control-flow hazard.
  if (carbonFinish) {
    albedo = mix(albedo * 0.16 + vec3<f32>(0.030, 0.031, 0.035), albedo * 0.28, vec3<f32>(0.25));
    albedo = albedo * (0.84 + 0.32 * weave);
  } else if (carbonSurface) {
    albedo = albedo * (0.88 + 0.24 * weave);
  }
  // METALLIC FLAKE (34) and CANDY (35): see js/render/glx/shaders/glsl-lit.js.
  if (flakeSurface) {
    let fkF = clamp(1.0 - (vDist - 10.0) / 16.0, 0.0, 1.0);
    if (fkF > 0.0) {
      let fkC = floor(in.objPos * 140.0);
      let fkH = hash21(fkC.xy + fkC.z * 19.7);
      let fkS = smoothstep(0.82, 1.0, fkH);
      albedo = albedo * (1.0 + ((fkH - 0.5) * 0.30 + (fkS - 0.09) * 0.90) * fkF);
      specular = min(1.0, specular + fkS * 0.40 * fkF);
    }
  }
  if (candySurface) {
    let cdL = dot(albedo, vec3<f32>(0.299, 0.587, 0.114));
    albedo = max(mix(vec3<f32>(cdL), albedo, vec3<f32>(1.35)), vec3<f32>(0.0)) * 0.62;
  }
  // FORGED (38) resin + chips, GUNMETAL (39) dark anodised livery hue, GOLD PLATE (40) fixed gold (glsl-lit.js).
  if (forgedSurface) {
    albedo = mix(albedo * 0.10 + vec3<f32>(0.026, 0.027, 0.03), albedo * 0.22, vec3<f32>(0.20)) * (1.0 + (fgM - 0.667) * 0.90);
  } else if (gunSurface) {
    albedo = mix(vec3<f32>(0.2, 0.205, 0.22), albedo / max(max(albedo.r, max(albedo.g, albedo.b)), 0.04) * 0.24, vec3<f32>(0.40));
  } else if (goldSurface) {
    albedo = vec3<f32>(0.83, 0.65, 0.23);
  }
  // EXPANDED FINISHES: diffuse fabric absorption and bright anodised pigment.
  if (velvetSurface) { albedo = albedo * 0.65; }
  if (anodSurface) {
    let anHue = albedo / max(max(albedo.r, max(albedo.g, albedo.b)), 0.04);
    albedo = anHue * 0.78 + albedo * 0.22;
  }
  // END EXPANDED FINISHES
  if (finishId == 74) { albedo = vec3<f32>(0.012, 0.012, 0.012); }   // JPS GOLD: gloss black, set before lighting
  if (finishId == 84) { albedo = vec3<f32>(0.016, 0.007, 0.030); }   // MIDNIGHT PURPLE: own violet base
  var chamFlip = 0.0;
  var chamHue = vec3<f32>(1.0);
  if (chamSurface) {
    // CHAMELEON: team hue face-on, flip toward a fixed blue at grazing angles, applied to the lit colour after the metal block
    // (mirrors js/render/glx/shaders/glsl-lit.js; CarMaterialShade.CHAMELEON).
    let fres = 1.0 - clamp(dot(N, V), 0.0, 1.0);
    chamFlip = smoothstep(0.58, 1.00, fres);
    chamHue = albedo / max(max(albedo.r, max(albedo.g, albedo.b)), 0.04);
  } else if (iriSurface) {
    let fres = 1.0 - clamp(dot(N, V), 0.0, 1.0);
    let shift = 0.5 + 0.5 * cos(6.2831853 * (vec3<f32>(0.0, 0.33, 0.67) + vec3<f32>(fres * 1.4)));
    // MULTIPLY the base colour, do not mix toward the interference colour — a
    // pearl coat tints what is under it. Mixing at 0.75 turned a Ferrari mint.
    albedo = albedo * mix(vec3<f32>(1.0), 0.60 + 0.80 * shift,
                          vec3<f32>(smoothstep(0.30, 0.92, fres) * 0.40));
  }
  // Repair patches read glossier: fold the patch mask into roughness (max
  // +-0.08) before the specular AA below widens it (GLX glsl-lit.js parity).
  if (detail > 0.0) {
    rough = clamp(rough + (patchM - 0.5) * 0.16 * min(detail * 4.0, 1.0), 0.04, 1.0);
  }
  applyMaterial(i32(vMatId + 0.5), &albedo, &rough, vDist, in.wpos, in.nrm, fwWpos, litPack, packOn);
  // Unconditional, as GLX/TLX call it: roadMarkings requires positive width,
  // and vTrk is zero off the ribbon (LUT miss) and on every non-road draw once
  // the LUT exists. Gating on vMatId == 16 dropped the EDGE LINES: they sit in
  // the outer 0.2 m, outside the asphalt inset, so that id never reached them.
  roadMarkings(&albedo, &rough, vTrk, fwTrk, F.pitLane, F.pitBox, in.wpos.xz);

  var f0 = mix(vec3<f32>(0.08 * specular), albedo, metalness);

  // SPECULAR ANTI-ALIASING BEFORE wet (GLX glsl-lit.js). Widen roughness by how
  // fast the normal is changing in SCREEN space, so a thin bright GGX lobe
  // on a geometry edge or peel sheens smoothly. Then wet recomputes a from
  // the polished roughness — doing SAA after wet extra-widened puddle edges.
  // Geometric + peel derivatives are taken in top-level uniform CF; mix by
  // carPaint (paint gets peel SAA). Material/wall bump stays out of SAA on
  // all three backends — a dpdx after the matId branch is illegal WGSL, and
  // GLX/TLX snapshot Nsaa before applyMaterialNormal so brick/concrete
  // match this mix.
  let saaVarGeo = dot(saaDxGeo, saaDxGeo) + dot(saaDyGeo, saaDyGeo);
  let saaVarPeel = dot(saaDxPeel, saaDxPeel) + dot(saaDyPeel, saaDyPeel);
  let saaVar = mix(saaVarGeo, saaVarPeel, saturate(carPaint));
  rough = min(1.0, sqrt(rough * rough + saaVar * 0.35));

  var a = rough * rough;

  // [Block 5] WET-ROAD material response (mirrors GLX LIT_FS js/render/glx/shaders/glsl-lit.js). Rain
  // darkens + polishes up-facing ground; a value-noise mask pools puddles that go
  // near-mirror. Lowers effective roughness and lifts f0 toward a water film so the
  // sun/lamp GGX speculars (which read rough/a/f0) elongate into wet streaks. Scene
  // SSR is the half-res post pass (wgsl-post.js SSR → composite); rain ripples
  // tilt N below when puddle*rain > 0. Analytic envBlend is the gloss fallback
  // when SSR sheds (tier / LITE) or a march misses.
  var wet = 0.0;
  var wetSheen = 0.0;
  var puddle = 0.0;   // read again by the env mirror below (Block 5b)
  // Share the porous classification with the post-SSR receiver metadata even
  // when dry: grass/foliage/rock/sand/snow never become polished mirrors.
  let wmid = i32(vMatId + 0.5);
  let porousSurface = wmid == 9 || wmid == 6 || wmid == 10 || wmid == 8 || wmid == 11;
  // NOT on a car: this block is world-keyed (noise puddles, ripple cells, the
  // tarmac absorb) and slid across the moving body in rain — glsl-lit.js.
  if (wetness > 0.001 && !classifiedCar) {
    let upFace = smoothstep(0.50, 0.90, N.y);   // flat ground only
    // Porous ground (grass/foliage/rock/sand/snow) drinks the water: it
    // darkens but never polishes. Reflection-side terms key off wetSheen.
    let porous = select(0.0, 1.0, porousSurface);
    wet = wetness * upFace;
    // STANDING-WATER PUDDLES (2026-10-14) — js/render/shared/puddles.js is the
    // reference; GLX glsl-lit.js constant for constant: two octaves of
    // world-space surface noise (~7.7 m, ~3.4 m), fixed real locations.
    // Exact-zero gate (as GLX/TLX): puddle carries pg * upFace * (1 - porous), so skip the noise where it is 0.
    let pg = clamp(smoothstep(0.6, 1.0, wetness) * F.params10.y, 0.0, 1.0);
    if (pg > 0.0 && upFace > 0.0 && porous < 0.5) {
      let pn = svnoise(in.wpos.xz * 0.13 + vec2<f32>(4.7)) * 0.70 + svnoise(in.wpos.xz * 0.29 + vec2<f32>(11.3)) * 0.30;
      // PUDDLES FOLLOW THE ROAD SHAPE — GLX LIT_FS constant for constant: crown
      // drains to the gutters (0.75 → 1.25), the low side of a banked turn holds
      // the water (lateral downhill from dpdx/dpdy of vTrk.y and wpos.xz vs Ngeo).
      var pool = 1.0;
      if (vTrk.z > 0.5) {
        let lat = clamp(vTrk.y / vTrk.z, -1.0, 1.0);
        let rl = length(trkRightXZ);   // hoisted above the first branch (uniform control flow)
        let downhill = select(0.0, -dot(trkRightXZ / rl, Ngeo.xz), rl > 1e-6);
        // the gutters and kerb hollows hold the water (0.75 crown → 1.25 edge)
        pool = mix(0.75, 1.25, smoothstep(0.35, 0.95, abs(lat))) * clamp(1.0 + downhill * lat * 4.0, 0.5, 1.5);
      }
      // GROWTH: none below wetness 0.6; threshold 1.0 → 0.62 as it grows, so
      // drying shrinks the pools to their deepest spots first. params10.y = PUDDLES.
      let plo = 1.0 - 0.38 * pg;
      puddle = smoothstep(plo, plo + 0.20, pn * pool) * pg * upFace * (1.0 - porous);
    }
    // RAIN RIPPLES — mirrors GLX LIT_FS (js/render/glx/shaders/glsl-lit.js)
    // constant for constant: two cell grids of impact rings as a normal tilt
    // on the pooled water; the GGX lobes and the sky reflection below read N.
    // params4.z = frame.rain (rain FALLING, 0..1), params0.z = time.
    if (puddle > 0.001 && F.params4.z > 0.001) {
      var rg = vec2<f32>(0.0);
      for (var k: i32 = 0; k < 2; k++) {
        let fk = f32(k);
        let sc = select(2.9, 1.7, k == 0);
        let rp = in.wpos.xz * sc + vec2<f32>(fk * 7.3);
        let ci = floor(rp);
        let cf = fract(rp) - vec2<f32>(0.5);
        let hh = hash21(ci + vec2<f32>(fk * 19.0));
        let t = fract(F.params0.z * (0.8 + 0.5 * fk) + hh);
        let r = length(cf) + 1e-4;
        let ph = (r - t * 0.45) * 40.0;
        let amp = (1.0 - t) * t * 4.0 * exp(-r * 5.0) * step(r, t * 0.45 + 0.08);
        rg += cos(ph) * (cf / r) * amp;
      }
      N = normalize(N + vec3<f32>(rg.x, 0.0, rg.y) * (0.10 * F.params4.z * puddle));
    }
    // POROUS MUST BE DARKER THAN THE ROAD, not lighter. Two independently
    // clamped coefficients transpose the order: 0.42 fades SLOWER than 0.58, so
    // at wetDark 1.0 porous sat at 0.58 against the road's 0.42 — verges and
    // gravel traps reading 38% BRIGHTER than the tarmac they border, which is
    // the flooded-canal-with-pale-banks silhouette inverted. As a FRACTION of
    // the road's own absorption the two saturate together and porous stays
    // strictly darker across the whole range, with no clip order to get wrong.
    // GLX carries the fixed form in js/render/glx/shaders/glsl-lit.js.
    let absorbRoad = clamp(1.0 - 0.58 * F.params6.x, 0.0, 1.0);
    let absorb = mix(absorbRoad, absorbRoad * 0.66, porous);
    albedo = albedo * mix(1.0, absorb, wet);
    albedo = albedo * mix(1.0, 0.40, puddle);   // standing water: darker than the sheet
    wetSheen = wet * (1.0 - porous);
    rough = mix(rough, 0.30, wetSheen);
    rough = mix(rough, 0.02, puddle);   // near-mirror inside the pool
    f0 = mix(f0, vec3<f32>(0.04), wetSheen * 0.6);    // thin water film dielectric
    a = rough * rough;
  }
  // CAR WET LOOK (glsl-lit.js, constant for constant): uniform, nothing world-
  // keyed; the dull surfaces darken a little and gain a little gloss and a
  // water-film f0. No puddles, no ripples, wetSheen stays 0.
  if (wetness > 0.001 && classifiedCar) {
    if (carbonSurface || carbonFinish || rubberSurface || sidewallSurface || matteSurface || panelSurface || velvetSurface) {
      albedo = albedo * (1.0 - 0.20 * wetness);
      rough = rough * (1.0 - 0.25 * wetness);
      a = rough * rough;
      f0 = mix(f0, max(f0, vec3<f32>(0.04)), vec3<f32>(0.6 * wetness));
    }
  }

  // Hemisphere ambient + Lambert sun (== GLX base diffuse when metalness==0).
  // Ground fill is NOT scaled by anything — matches GLX js/render/glx/shaders/glsl-lit.js
  // amb = mix(uAmbGround, uAmbSky, N.y*0.5+0.5). BOUNCE (params3.x) is the
  // per-lamp bounce-fill strength (== GLX uBounceK), consumed in the lamp loop below.
  // GROUND-PROXIMITY AO (glsl-lit.js): ambient only, car BODY draws (the draw's
  // carPaint D.mat1.w > 0.5; wheels draw with 0) minus the tyre ids. Object-space
  // height above the road (the car origin sits on it); weighted to the ground
  // half of the hemisphere (x0.5 at the road) and a touch of the sky (x0.94).
  let gpao = select(0.0, 1.0 - smoothstep(0.02, 0.40, in.objPos.y),
                    D.mat1.w > 0.5 && !rubberSurface && !sidewallSurface);
  let amb = mix(F.ambGround.xyz * (1.0 - 0.50 * gpao), F.ambSky.xyz * (1.0 - 0.06 * gpao), N.y * 0.5 + 0.5);
  // Sun shadow (Phase 3): project the world pos into the sun's light-space clip,
  // then 3×3-PCF compare against the depth map (WebGPU NDC z is already [0,1], so
  // no -1..1 remap). shadowSamp is a comparison sampler — Level variant is legal
  // in non-uniform control flow. shadow = fraction lit (1 = fully lit).
  //
  // PHASE 4: PCSS-STYLE PENUMBRA (F.params4.x = pcssPen). Near-field (inside
  // 80% of the shadow range, pcssPen > 0) runs a REAL blocker search: a 4-tap
  // min-depth read of blockerTex (findBlocker above) scales the PCF step with
  // the receiver-blocker gap, so contact edges stay crisp while the body
  // softens. Far field drops to 4-tap. pcssPen=0 skips the blocker search.
  //
  // GLX parity (js/render/glx/shaders/glsl-lit.js sampleShadow + composite):
  //   * params2.y (shadowStrength) <= 0 → skip all PCF/blocker/car taps (return
  //     unshadowed). wgx.js packs the key-luminance-faded strength into this
  //     slot the same way GLX drives uShadowStr to 0 on overcast nights.
  //   * NoL / clearcoat gate — back-faces throw the result away (litNoL *= NoL)
  //     except clearcoat on Ngeo, so skip the taps when they cannot contribute.
  var shadow = 1.0;
  if (NoL > 0.0 || clearcoat > 0.001) {
    if (F.params2.x > 0.5 && F.params2.y > 0.0) {
      let sc = F.lightVP * vec4<f32>(in.wpos, 1.0);
      let ndc = sc.xyz / sc.w;
      let suv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
      // Distance + border fade (GLX sampleShadow parity, js/render/glx/shaders/glsl-lit.js).
      // Fade from eye XZ + look-target Y (yaw-invariant). The box still recentres
      // in sBox/4 = 16 m snaps; an unfaded BOX-anchored border jumped 16 m while
      // driving, and a look-biased fade origin swept on yaw. UV border fade stays
      // as a safety clamp. shadowCtr.w = shadowRange (box half-size, m).
      let shRange = max(F.shadowCtr.w, 1.0);
      // Yaw-invariant fade origin (eye XZ, look-target Y) — glsl-lit.js sampleShadow.
      let fadeCtr = vec3<f32>(F.eye.x, F.shadowCtr.y, F.eye.z);
      var edgeFade = 1.0 - smoothstep(shRange * 0.62, shRange * 0.84, distance(in.wpos, fadeCtr));
      let ef = smoothstep(vec2<f32>(0.0), vec2<f32>(0.03), suv)
             * (1.0 - smoothstep(vec2<f32>(0.97), vec2<f32>(1.0), suv));
      edgeFade = edgeFade * ef.x * ef.y;
      if (edgeFade > 0.0 && ndc.z <= 1.0) {
        // Slope-scale bias (GLX parity, js/render/glx/shaders/glsl-lit.js sampleShadow):
        // a constant-only bias can't cover grazing sun angles on walls / banked
        // kerbs — acne that shimmers while driving — and raising the constant
        // knob to hide it peter-pans flat ground instead. Same clamp band, and
        // the knob contributes HALVED exactly like GLX (uShadowBias * 0.5).
        let cosT = clamp(dot(Ngeo, F.sunDir.xyz), 0.05, 1.0);
        let slopeB = F.params2.z * 1.5 * (sqrt(1.0 - cosT * cosT) / cosT);
        // STATIC map only: biasTerm × (shadowRange/80) — GLX glsl-lit.js sampleShadow.
        // Unscaled, the same absolute push is ~25× too much at SHADOW DISTANCE 16
        // and barely covers acne at 200. Car map below uses biasTerm × params6.y
        // (carBoxScale when armed — GLX uCarBiasScale).
        let biasTerm = clamp(slopeB, 0.0005, 0.004) + max(F.params2.w, 0.0) * 0.5;
        let refD = ndc.z - biasTerm * (shRange / 80.0);
        // True PCSS-Lite for WebGPU: blocker search scales the penumbra dynamically
        let aDist = distance(in.wpos, fadeCtr);
        let near = aDist < shRange * 0.80;
        let boxK = min(1.0, 80.0 / shRange);
        var R = 3.0;
        if (near && F.params4.x > 0.0) {
          let bt = (1.5 / 512.0) * boxK;
          let zb = findBlocker(suv, bt);
          let pen = clamp((refD - zb) * F.params4.x, 0.0, 1.0);
          R = mix(1.5, 6.0, pen);
        }
        let ign = ignoise(floor(suv / max(F.params2.z, 1e-6)));
        let ang = ign * 6.2831853;
        let cr = cos(ang); let sr = sin(ang);
        let k = F.params2.z * R * boxK;
        let rot0 = vec2<f32>(cr, -sr) * k;
        let rot1 = vec2<f32>(sr, cr) * k;
        var s = textureSampleCompareLevel(shadowTex, shadowSamp, suv + rot0 * -0.94201624 + rot1 * -0.39906216, refD)
              + textureSampleCompareLevel(shadowTex, shadowSamp, suv + rot0 *  0.94558609 + rot1 * -0.76890725, refD)
              + textureSampleCompareLevel(shadowTex, shadowSamp, suv + rot0 * -0.09418410 + rot1 * -0.92938870, refD)
              + textureSampleCompareLevel(shadowTex, shadowSamp, suv + rot0 *  0.34495938 + rot1 *  0.29387760, refD);
        var sh : f32;
        if (near) {
          s = s + textureSampleCompareLevel(shadowTex, shadowSamp, suv + rot0 * -0.91588581 + rot1 *  0.45771432, refD)
                + textureSampleCompareLevel(shadowTex, shadowSamp, suv + rot0 * -0.81544232 + rot1 * -0.87912464, refD)
                + textureSampleCompareLevel(shadowTex, shadowSamp, suv + rot0 * -0.38277543 + rot1 *  0.27676845, refD)
                + textureSampleCompareLevel(shadowTex, shadowSamp, suv + rot0 *  0.97484398 + rot1 *  0.75648379, refD);
          sh = s * 0.125;
        } else {
          sh = s * 0.25;
        }
        // Dynamic CAR shadows (GLX parity): min-combine the per-frame car-only
        // map — cars can't live in the snap-cached static map, so without this
        // they cast nothing. biasTerm × params6.y (= carBoxScale when armed, 0
        // when not — same gate as GLX uCarBiasScale); carLightVP is the
        // Z01-remapped matrix the car map was rasterised with.
        // S2 exact-zero gate: csh >= 0, so min(0.0, csh) == 0 — skip the car taps when every static tap read 0.
        if (F.params6.y > 0.5 && sh > 0.0) {
          let cc = F.carLightVP * vec4<f32>(in.wpos, 1.0);
          let cn = cc.xyz / cc.w;
          let cuv = vec2<f32>(cn.x * 0.5 + 0.5, 0.5 - cn.y * 0.5);
          if (cuv.x > 0.0 && cuv.x < 1.0 && cuv.y > 0.0 && cuv.y < 1.0 && cn.z <= 1.0) {
            let crefD = cn.z - biasTerm * F.params6.y;
            let ct = (1.0 / 1024.0) * 0.75;   // CAR_SHADOW_SIZE texel, tightened
            let csh = ( textureSampleCompareLevel(carShadowTex, shadowSamp, cuv + vec2<f32>(-ct, -ct), crefD)
                      + textureSampleCompareLevel(carShadowTex, shadowSamp, cuv + vec2<f32>( ct, -ct), crefD)
                      + textureSampleCompareLevel(carShadowTex, shadowSamp, cuv + vec2<f32>(-ct,  ct), crefD)
                      + textureSampleCompareLevel(carShadowTex, shadowSamp, cuv + vec2<f32>( ct,  ct), crefD) ) * 0.25;
            sh = min(sh, csh);
          }
        }
        // Clamped like GLX: SHADOW DARKNESS reaches 2.0 and mix() extrapolates
        // above t=1 — unclamped, sh~0 went NEGATIVE (negative light -> psychedelic
        // grade output in shadowed areas).
        shadow = max(0.0, mix(1.0, sh, F.params2.y * edgeFade));   // params2.y = shadow strength
      }
    }
    // Cloud dapple multiplies the cast shadow exactly like GLX (LIT_FS composite):
    // applied outside the depth-map gate, so broken cloud still shades the ground
    // even where/when the sun shadow map is off — but still inside the NoL gate,
    // matching glsl-lit.js (cloudShadow is skipped on back-faces too).
    // CLOUD SHADOW DEPTH knob (F.params5.z; GLX parity). _writeFrame always packs
    // the resolved value (0.80 default), so 0 here means a real "no cloud shade".
    // S1 exact-zero gate: shadow >= 0 here, and 0 * (1 - cloud * dim) == 0 — skip cloudShadow's FBM there.
    if (shadow > 0.0) { shadow = shadow * (1.0 - cloudShadow(in.wpos) * F.params5.z); }
  }
  let litNoL = NoL * keyMul * shadow;
  var color = albedo * (amb + F.sunColor.xyz * litNoL * (1.0 - metalness));
  // SHADOW COOLNESS (GLX glsl-lit.js): bias sun-starved pixels toward cool blue.
  let shadowTintAmt = max(F.params4.y, 0.0);
  if (shadowTintAmt > 0.001) {
    color = color * mix(vec3<f32>(1.0), vec3<f32>(0.90, 0.96, 1.12),
      shadowTintAmt * clamp(1.0 - litNoL, 0.0, 1.0));
  }

  // Physically-based punctual lights (floodlights / street lamps) — verbatim
  // math from GLX LIT_FS (js/render/glx/shaders/glsl-lit.js), factored into lampContrib
  // above: windowed 1/d² falloff, aimed spot cone, diffuse pool + GGX spec. No
  // per-light shadows (cost); the cone shapes the light. The nearest floodlight
  // also 4-tap-PCF-samples lampShadowTex. ORDER (GLX/TLX parity): the bake and
  // both lamp loops run HERE, before the sun spec and the lacquer's ccTrans
  // absorb, so the clearcoat env mirror darkens lamp light like it does in GLX.
  var lampFog = vec3<f32>(0.0);   // lamp irradiance reaching the fog column (Block 6)
  // BAKED LAMP POOLS (GLX/TLX parity): an upward-facing fragment near the baked
  // surface height takes EVERY lamp's diffuse pool and bounce from the light
  // map, and each live lamp's diffuse/bounce steps aside by bakeW. Level-0
  // samples: no implicit derivative, legal in any control flow.
  let bUv = (in.wpos.xz - F.bakeA.xy) / max(F.bakeA.zw, vec2<f32>(1e-3));
  // Tile atlas: the indirection names this tile's slot (empty -> live loop);
  // the slot's gutter holds the neighbours, so the bilinear tap matches the
  // full grid and never crosses slots. Bounce = the same slot + 0.5 v.
  // Taps gated like GLX (glsl-lit.js): no bake, a non-upward normal or an
  // out-of-grid fragment skips the load and both samples. Outside the gate
  // bSlot stays -1, so bIn is false and bakeW 0; at N.y <= 0.55 the weight
  // was smoothstep(0.55, ...) == 0 anyway, so the colour adds are unchanged.
  let bG = bUv * F.bakeD.xy;
  let bTile = clamp(floor(bG), vec2<f32>(0.0), max(F.bakeD.xy - 1.0, vec2<f32>(0.0)));
  var bSlot = vec2<f32>(-1.0);
  var bT = vec4<f32>(0.0);
  var bB = vec3<f32>(0.0);
  if (F.bakeB.w > 0.5 && N.y > 0.55 && all(bUv > vec2<f32>(0.0)) && all(bUv < vec2<f32>(1.0))) {
    bSlot = textureLoad(lampBakeIdx, vec2<i32>(bTile), 0).xy;
    if (bSlot.x >= 0.0) {
      let bUvD = (bSlot + (bG - bTile) * F.bakeC.w + 1.0) / max(F.bakeD.zw, vec2<f32>(1.0));
      bT = textureSampleLevel(lampBakeTex, envSamp, bUvD, 0.0);
      bB = textureSampleLevel(lampBakeTex, envSamp, bUvD + vec2<f32>(0.0, 0.5), 0.0).rgb * F.bakeB.xyz;
    }
  }
  let bIn = all(bUv > vec2<f32>(0.0)) && all(bUv < vec2<f32>(1.0)) && bSlot.x >= 0.0;
  let bakeW = select(0.0, smoothstep(0.55, 0.85, N.y) * (1.0 - smoothstep(0.75, 2.5, abs(in.wpos.y - bT.a))),
                     F.bakeB.w > 0.5 && bIn);
  color = color + albedo * bT.rgb * F.bakeB.xyz * bakeW * (1.0 - metalness) * (1.0 - wetSheen * 0.85)
                + albedo * bB * (F.params3.x * bakeW) * (1.0 - metalness);
  if (D.lampRange.z > 0.5) {
    // Per-chunk mode (chunked draws only): this draw's lamps are its slice of
    // the baked chunkLampIdx table over the full trackLights set. The shadow
    // compare is an ABSOLUTE track-light index (F.params10.x), so the
    // per-chunk reorder needs no slot remap — GLX's setLampShadowSlot dance
    // is structural here. Uniform CF: lampRange is uniform per draw.
    let lrOff = u32(D.lampRange.x);
    let lrCnt = u32(D.lampRange.y);
    let sIdx = i32(F.params10.x);
    for (var i = 0u; i < lrCnt; i = i + 1u) {
      let idx = chunkLampIdx[lrOff + i];
      let r = lampContrib(trackLights[idx], i32(idx) == sIdx, in.wpos, N, V,
                          albedo, metalness, wetSheen, rough, a, f0, NoV, clearcoat, bakeW);
      color = color + r.col;
      lampFog = lampFog + r.fog;
    }
  } else {
    let nL = i32(F.params0.w);
    // Chunk-AABB lamp cull (bit-exact): drawChunked sets a bit only for lights
    // whose radius reaches the chunk's AABB, so a cleared bit is precisely a
    // light lampContrib's ld2 > rad*rad reject would discard for EVERY
    // fragment of this draw — same output, ~3 ALU instead of the distance
    // math per culled light. Non-chunked draws carry all-ones masks (no cull).
    let lampM0 = u32(D.mat3.x);
    let lampM1 = u32(D.mat3.y);
    for (var i = 0; i < nL; i = i + 1) {
      // Both select arms evaluate — mask the shift amounts so the unselected
      // arm's underflowed count stays a defined shift (WGSL: >=32 is indeterminate).
      let lampBit = u32(i);
      let masked = select((lampM1 >> ((lampBit - 24u) & 31u)) & 1u,
                          (lampM0 >> (lampBit & 31u)) & 1u, i < 24);
      if (masked == 0u) { continue; }
      let r = lampContrib(lights[i], i == i32(F.params8.z), in.wpos, N, V,
                          albedo, metalness, wetSheen, rough, a, f0, NoV, clearcoat, bakeW);
      color = color + r.col;
      lampFog = lampFog + r.fog;
    }
  }
  // (lampSh - bakeW) carving can undershoot a baked fragment; never below black.
  color = max(color, vec3<f32>(0.0));

  // Cook-Torrance sun specular, soft-clipped so highlights sheen not clip.
  // specCol is * litNoL; a backface paid two GGX evals for 0.
  if (NoL > 0.0) {
    let Dg = D_GGX(NoH, a);
    let Vg = V_SmithGGX(NoV, NoL, a);
    let Fg = F_Schlick(VoH, f0, clamp(1.0 - rough, 0.0, 1.0));
    var specCol = (Dg * Vg) * Fg * F.sunColor.xyz * litNoL;
    // soft knee, asymptote params4.w (SUN GLINT RANGE, def 4): sun glints can reach bloom (GLX uSpecKnee)
    specCol = specCol / (1.0 + specCol / max(F.params4.w, 0.5));
    color = color + specCol;
  }

  // Specular AA variance for clearcoat + lacquer env disc (GLX parity).
  // ccDx/ccDy are hoisted to uniform control flow (see where Ngeo is bound).
  let ccSaaVar = dot(ccDx, ccDx) + dot(ccDy, ccDy);

  // [Block 2] CLEARCOAT 2nd specular lobe (mirrors GLX LIT_FS js/render/glx/shaders/glsl-lit.js). A
  // second, fixed low-roughness (a=0.035) GGX lobe over the base coat catches a crisp
  // sun glint on the smooth lacquer even where the base coat is rough — the glossy
  // showroom read. Uses the UNPERTURBED geometric normal (Ngeo) so the flake wobble
  // roughens only the base coat and this streak stays sharp. Soft-clipped to a 2.6
  // HDR ceiling so the hot core punches past the bloom threshold.
  if (clearcoat > 0.001) {
    let Hg = normalize(L + V);
    let NoHg = max(dot(Ngeo, Hg), 0.0);
    let NoVg = max(dot(Ngeo, V), 1e-4);
    let NoLg = max(dot(Ngeo, L), 0.0);
    if (NoLg > 0.0) {
    // Specular AA (GLX parity): widen the fixed lobe by the geometric-normal
    // variance so the streak stops strobing on tight curvature; flat panels
    // keep the crisp 0.035. Capped so silhouette edges can't matte it out.
    let ccA = min(sqrt(0.035 * 0.035 + ccSaaVar * 0.25), 0.30);
    let Dc = D_GGX(NoHg, ccA);
    let Vc = V_SmithGGX(NoVg, NoLg, ccA);
    let Fc = F_Schlick(max(dot(V, Hg), 0.0), vec3<f32>(0.05), 1.0).x;
    // keyMul: GLX includes uKeyMul so KEY LIGHT dims this lobe with the rest of
    // the direct sun (glsl-lit.js). Without it a keyMul of 0 left every clearcoated
    // car with a full-brightness sun streak on WebGPU.
    var ccCol = vec3<f32>(Dc * Vc * Fc) * F.sunColor.xyz * NoLg * shadow * keyMul * clearcoat;
    ccCol = 2.6 * ccCol / (2.6 + ccCol);
    color = color + ccCol;
    }
  }

  // [Block 7] ENV lacquer mirror (GLX energy-conserving clearcoat env — glsl-lit.js).
  // Gate on envSurface + clearcoat (not carReflect — that slot drives composite
  // SSR). envProbeStr scales probeLive (baseRefl 0.14→0.72); probe 0 still gets
  // a gentle analytic sheen. Energy-conserving: darken base under envW, then add.
  let envProbeStr = max(F.params5.x, 0.0);
  // ccTrans: the share the lacquer lets through to the base (glsl-lit.js); the
  // metal env term further down reflects only that share.
  var ccTrans = 1.0;
  if (envSurface) {
    let Rg = reflect(-V, Ngeo);
    let NoVc = max(dot(Ngeo, V), 1e-4);
    let ccFb = 1.0 - NoVc;
    let ccF = ccFb * ccFb;
    let probeLive = clamp(envProbeStr, 0.0, 1.0);
    // A TINTED VISOR IS A DIELECTRIC, NOT CHROME — mirrors the GLX split in
    // js/render/glx/shaders/glsl-lit.js. baseRefl is the ANGLE-INDEPENDENT
    // mirror term; cutting it for the visor leaves the 0.28*ccF grazing rim, so
    // the visor keeps an edge sheen and stays dark head-on instead of reading
    // as the pale sky-blue band the macos-latest GPU photographed on 2026-09-09.
    var baseRefl = mix(0.14, 0.72, probeLive);
    if (visorSurface) { baseRefl = mix(0.05, 0.16, probeLive); }
    let envW = clamp(clearcoat * (baseRefl + 0.28 * ccF) * (1.0 - rough * 0.25), 0.0, 0.96);
    // Probe faces are rendered y-DOWN (WebGPU RTT) with GL up-vectors, so each
    // face is stored mirrored vertically; sampling with -y (and the +-Y cameras
    // swapped in wgx.js ENV_FACES) reads the correct texel. Analytic sky uses Rg.
    let RgEnv = vec3<f32>(Rg.x, -Rg.y, Rg.z);
    var envCC : vec3<f32>;
    if (envProbeStr >= 0.999) {
      envCC = textureSampleLevel(envCube, envCubeSamp, RgEnv, rough * 2.5).rgb;
    } else {
      let horiz = smoothstep(-0.12, 0.30, Rg.y);
      let skyR = mix(F.skyHorizon.xyz * 1.2, F.skyZenith.xyz, sqrt(max(Rg.y, 0.0)));
      envCC = mix(F.ambGround.xyz * 0.6, skyR, horiz);
      if (envProbeStr > 0.001) {
        let envReal = textureSampleLevel(envCube, envCubeSamp, RgEnv, rough * 2.5).rgb;
        envCC = mix(envCC, envReal, clamp(envProbeStr, 0.0, 1.0));
      }
    }
    // Specular-AA sun disc in the mirror (GLX: alpha~0.0705 → exponent); glint 0
    // (the mirror pass) adds exactly 0, so skip it on that uniform.
    if (F.params7.y != 0.0) {
      let ccDiscA = sqrt(0.0705 * 0.0705 + ccSaaVar * 0.25);
      let ccDiscExp = max(2.0 / (ccDiscA * ccDiscA) - 2.0, 32.0);
      envCC = envCC + F.sunColor.xyz * pow(max(dot(Rg, F.sunDir.xyz), 1e-4), ccDiscExp)
            * F.params7.y * shadow * keyMul;
    }
    ccTrans = 1.0 - envW * 0.94;
    color = color * ccTrans;
    var addCC = envCC * envW;
    // TINTED CHROME: the reflection takes the livery hue (albedo / its brightest channel, 88 % mixed in).
    if (tintedSurface) { addCC = addCC * mix(vec3<f32>(1.0), albedo / max(max(albedo.r, max(albedo.g, albedo.b)), 0.04), vec3<f32>(0.88)); }
    // GOLD PLATE: the reflection takes the fixed gold hue (not the livery's).
    if (goldSurface) { addCC = addCC * mix(vec3<f32>(1.0), vec3<f32>(1.0, 0.78, 0.27), vec3<f32>(0.88)); }
    // CANDY: the lacquer is tinted (55 %) and the Fresnel rim glows in the saturated livery hue.
    if (candySurface) {
      let cdHue = albedo / max(max(albedo.r, max(albedo.g, albedo.b)), 0.04);
      addCC = addCC * mix(vec3<f32>(1.0), cdHue, vec3<f32>(0.55));
      color = color + cdHue * ccF * 0.45;
    }
    color = color + addCC / (1.0 + addCC * 0.35);
  }

  // [Block 4] Metallic-flake SPARKLE (mirrors GLX LIT_FS js/render/glx/shaders/glsl-lit.js). A
  // view-dependent micro-glint: each tiny cell gets a random flake tilt and flashes
  // only when its facet half-aligns with the sun. sparkle DEFAULTS TO 1, so the
  // effect is gated on carPaint>0 AND on a non-dark albedo — non-paint meshes
  // (carPaint=0) and the dark carbon/tyre parts stay untouched. Cells in object
  // space (in.objPos / GLX vObjPos) so glitter stays welded to the bodywork.
  // Faded out at range AND inside 4 m, where a cell is several pixels (GLX).
  if (carPaint > 0.001 && litNoL > 0.0 && sparkle > 0.001) {
    var spFade = clamp(1.0 - (vDist - 14.0) / 30.0, 0.0, 1.0) * smoothstep(1.5, 4.0, vDist) * sparkle;
    spFade = spFade * smoothstep(0.06, 0.22, max(albedo.r, max(albedo.g, albedo.b)));
    if (spFade > 0.01) {
      let cell = floor(in.objPos * 220.0);
      let h1 = hash21(cell.xy + cell.z * 19.7);
      let h2 = hash21(cell.yz + cell.x * 7.3);
      // Mirror the GLSL finite-basis guard: malformed/degenerate geometry must
      // not feed normalize(0) and spray NaN glints across the paint.
      var nN = vec3<f32>(0.0, 1.0, 0.0);
      if (length(Ngeo) > 1e-4) {
        nN = normalize(Ngeo);
      }
      let fT = normalize(cross(nN, vec3<f32>(0.0, 1.0, 0.001)) + vec3<f32>(1e-4));
      let fB = cross(nN, fT);
      let gN = normalize(nN + (fT * (h1 * 2.0 - 1.0) + fB * (h2 * 2.0 - 1.0)) * 0.5);
      let glint = smoothstep(0.990, 1.0, dot(gN, H));
      // CAR SPARKLE knob (F.params6.z; GLX parity, def 1.6). Read directly — 0 is
      // a valid "no sparkle", so the uploader always packs the resolved value.
      color = color + F.sunColor.xyz * litNoL * glint * F.params6.z * carPaint * spFade;
    }
  }

  // [Block 5b] WET-ROAD grazing SHEEN (mirrors GLX LIT_FS js/render/glx/shaders/glsl-lit.js).
  // On wet up-facing ground a boosted grazing Fresnel tints the surface with the sky
  // gradient reflected in the view ray — the plain-gloss fallback beside the post SSR
  // pass (and the only wet mirror when SSR is shed).
  var envBlend = clamp((0.40 - rough) / 0.30, 0.0, 1.0) * specular;
  envBlend = max(envBlend, max(wetSheen * 0.55, puddle * 0.90));   // PUDDLES: strong mirror even with SSR shed
  if (envBlend > 0.001) {
    let Rw = reflect(-V, N);
    let skyT = pow(max(Rw.y, 1e-4), 0.40);
    var envColor = mix(F.skyHorizon.xyz, F.skyZenith.xyz, skyT);
    // the live env probe (params5.x) replaces the gradient near the car (GLX
    // uEnvStr; faded with eye distance — one cube is parallax-wrong far away).
    // Read with -y like every other probe tap: the faces are stored y-down
    // (see RgEnv above); the raw Rw showed wet road and glass the probe upside down.
    if (F.params5.x > 0.001) {
      let probeW = clamp(F.params5.x, 0.0, 1.0) * clamp(1.0 - (vDist - 60.0) / 90.0, 0.0, 1.0);
      if (probeW > 0.001) {
        envColor = mix(envColor, textureSampleLevel(envCube, envCubeSamp, vec3<f32>(Rw.x, -Rw.y, Rw.z), rough * 2.5).rgb, probeW);
      }
    }
    let envSunAlign = max(dot(Rw, F.sunDir.xyz), 0.0);
    envColor = mix(envColor, envColor * F.sunColor.xyz * 1.15, envSunAlign * envSunAlign * (1.0 - rough));
    // WINDOW SUN FLASH (params9.z = uWindowSunFlash): dry glossy glass catches
    // a tight sun glint. Gated (1-wetSheen) so wet road is unchanged; night
    // moonlight is naturally negligible (GLX js/render/glx/shaders/glsl-lit.js).
    // * (1-wetSheen): a fully-wet road paid pow(_,22) for a result of 0.
    if ((1.0 - wetSheen) * F.params9.z * keyMul > 0.001) {
      envColor = envColor + F.sunColor.xyz * pow(max(envSunAlign, 1e-4), 22.0) * (1.0 - wetSheen) * envBlend * 0.6 * F.params9.z * keyMul;
    }
    let ef0 = F_Schlick(max(dot(N, V), 0.0), vec3<f32>(0.04), 1.0).x;
    let envFresnel = mix(ef0, ef0 * ef0, wetSheen * 0.35);
    let envWet = envColor * (1.0 - wetSheen * 0.45 * (1.0 - puddle * 0.5));   // a puddle keeps more sky
    let envAdd = envWet * envFresnel * envBlend * (1.0 - rough * 0.7) * (1.0 - metalness);
    let envM = max(max(envAdd.r, envAdd.g), envAdd.b);
    color = color + envAdd / (1.0 + envM);
  }

  // METAL ENV REFLECTION (glsl-lit.js, constant for constant): the metal share
  // the block above drops with (1 - metalness) — env x Schlick(NoV, F0 = albedo)
  // x metalness; sky/ground split + live probe exactly as the lacquer's envCC
  // (same -y probe read), x ccTrans under a lacquer. No sun disc: GGX owns it.
  if (metalSurface || satinMetalSurface || mirrorSurface || gunSurface || hammerSurface || anodSurface) {
    let Rm = reflect(-V, N);
    let skyM = mix(F.skyHorizon.xyz * 1.2, F.skyZenith.xyz, sqrt(max(Rm.y, 0.0)));
    var envMet = mix(F.ambGround.xyz * 0.6, skyM, smoothstep(-0.12, 0.30, Rm.y));
    if (envProbeStr > 0.001) {
      envMet = mix(envMet, textureSampleLevel(envCube, envCubeSamp, vec3<f32>(Rm.x, -Rm.y, Rm.z), rough * 2.5).rgb,
                   vec3<f32>(clamp(envProbeStr, 0.0, 1.0)));
    }
    var metAdd = envMet * F_Schlick(NoV, albedo, 1.0 - rough * 0.5) * (metalness * (1.0 - rough * 0.7) * ccTrans);
    // Dark metals (halo titanium, exhaust) — CarMaterialShade.METAL.darkEnvBoost.
    if (metalSurface || gunSurface) {   // GUNMETAL reads on a phone through this same dark-metal boost
      let metLum = dot(albedo, vec3<f32>(0.299, 0.587, 0.114));
      metAdd = metAdd * (1.0 + (1.0 - clamp(metLum * 4.0, 0.0, 1.0)) * 0.32);
    }
    color = color + metAdd / (1.0 + max(max(metAdd.r, metAdd.g), metAdd.b));
  }
  // TINTED CHROME / CHAMELEON: the white lit terms take the livery hue (mirrors glsl-lit.js).
  if (tintedSurface) { color = color * (albedo / max(max(albedo.r, max(albedo.g, albedo.b)), 0.04)); }
  if (goldSurface) { color = color * vec3<f32>(1.0, 0.78, 0.27); }   // GOLD PLATE: lit terms take the fixed gold hue
  if (chamSurface) { color = color * mix(chamHue, vec3<f32>(0.25, 0.55, 1.0), vec3<f32>(chamFlip * 0.90)); }
  // EXPANDED FINISHES: responses use existing light, never emit their own.
  if (holoSurface) {
    let hoF = clamp(1.0 - NoV, 0.0, 1.0);
    let hoS = vec3<f32>(0.5) + 0.5 * cos(6.2831853 * (vec3<f32>(0.0, 0.33, 0.67) + vec3<f32>(hoF * 1.65)));
    let hoPeak = max(max(max(color.r, color.g), color.b), 0.0);
    color = mix(color, hoPeak * (vec3<f32>(0.25) + 0.75 * hoS), vec3<f32>(mix(0.28, 0.85, smoothstep(0.05, 0.60, hoF))));
  }
  if (velvetSurface) {
    let veF = clamp(1.0 - NoV, 0.0, 1.0);
    color = color * (1.0 + veF * veF * 1.50);
  }
  if (anodSurface) {
    let anHue = albedo / max(max(albedo.r, max(albedo.g, albedo.b)), 0.04);
    color = color * mix(vec3<f32>(1.0), anHue, vec3<f32>(0.72));
  }
  // END EXPANDED FINISHES
  // FINISH TINTS 60-85 (mirrors glsl-lit.js: geometric-normal angles, crease mask, footprint-faded cells). carFinish draws only.
  if (D.mat3.z > 0.5 && finishId >= 60 && finishId <= 85) {
    let pvHue = albedo / max(max(albedo.r, max(albedo.g, albedo.b)), 0.04);
    let pvG = 1.0 - clamp(dot(Ngeo, V), 0.0, 1.0);
    let pvL = dot(color, vec3<f32>(0.299, 0.587, 0.114));
    let pvA = max(dot(albedo, vec3<f32>(0.299, 0.587, 0.114)), 0.05);
    let pvLit = pvL / pvA;
    let pvSun = max(dot(Ngeo, F.sunDir.xyz), 0.0);
    let pvNH = max(dot(Ngeo, normalize(F.sunDir.xyz + V)), 0.0);
    let pvEdge = 1.0 - fnCrease;
    if (finishId == 60) {
      let film0 = 0.5 + 0.5 * cos(6.2831853 * (vec3<f32>(0.0, 0.33, 0.67) + pvG * 0.9 + in.objPos.y * 1.3 + in.objPos.z * 0.32 + in.objPos.x * 0.4));
      let film = mix(vec3<f32>(dot(film0, vec3<f32>(0.3333))), film0, vec3<f32>(0.75));
      color = mix(color, color * film * 2.4, vec3<f32>((0.35 + 0.65 * smoothstep(0.05, 0.6, pvG)) * mix(0.35, 1.0, pvEdge)));
    } else if (finishId == 61) {
      let frC = floor(in.objPos * 90.0);
      let frF = clamp(0.5 / (90.0 * fnPx) - 0.5, 0.0, 1.0);
      color = min((mix(color, vec3<f32>(pvL), vec3<f32>(0.6)) * vec3<f32>(0.80, 0.82, 0.86) + vec3<f32>(0.02))
        * (1.0 + (hash21(frC.xy + frC.z * 19.7) - 0.5) * 0.35 * frF), vec3<f32>(0.26)) * vec3<f32>(0.90, 0.94, 1.0);
      color = color + F.sunColor.xyz * mix(pvHue, vec3<f32>(1.0), vec3<f32>(0.6)) * ((pvA * 0.25 + 0.03) * pow(pvNH, 2.0) * pvSun);
      color = color + (F.ambSky.xyz + F.sunColor.xyz * 0.25) * vec3<f32>(0.78, 0.80, 0.86) * (smoothstep(0.15, 0.8, pvG) * 0.40 * pvEdge);
    } else if (finishId == 62) {
      let flS = max(pvHue.r, max(pvHue.g, pvHue.b)) - min(pvHue.r, min(pvHue.g, pvHue.b));
      let flH = mix(vec3<f32>(0.80, 1.0, 0.06), pow(pvHue, vec3<f32>(2.6)), vec3<f32>(smoothstep(0.20, 0.50, flS)));
      let flK = smoothstep(0.05, 0.14, pvA);
      color = color * mix(vec3<f32>(1.0), flH, vec3<f32>(0.6 * flK)) + flH * (F.ambSky.xyz * 1.6 + F.sunColor.xyz * (0.55 * pvSun) + vec3<f32>(0.22)) * flK;
    } else if (finishId == 63) {
      let t = clamp(0.5 - in.objPos.z * 0.30 + pvG * 0.10, 0.0, 1.0);
      var ox = vec3<f32>(0.85, 0.86, 0.88);
      ox = mix(ox, vec3<f32>(0.95, 0.82, 0.52), vec3<f32>(smoothstep(0.10, 0.25, t)));
      ox = mix(ox, vec3<f32>(0.92, 0.66, 0.30), vec3<f32>(smoothstep(0.25, 0.40, t)));
      ox = mix(ox, vec3<f32>(0.72, 0.42, 0.40), vec3<f32>(smoothstep(0.40, 0.55, t)));
      ox = mix(ox, vec3<f32>(0.50, 0.30, 0.75), vec3<f32>(smoothstep(0.55, 0.70, t)));
      ox = mix(ox, vec3<f32>(0.25, 0.45, 0.95), vec3<f32>(smoothstep(0.70, 0.88, t)));
      color = vec3<f32>(min(pvLit, 2.5)) * ox * 0.85;
    } else if (finishId == 65) {
      let abY = smoothstep(-0.3, 0.7, Ngeo.y);
      let abB = hash21(vec2<f32>(floor(in.objPos.y * 320.0), floor(in.objPos.x * 320.0)));
      let abF = clamp(0.5 / (320.0 * fnPx) - 0.5, 0.0, 1.0);
      color = vec3<f32>(min(pvLit, 3.0)) * vec3<f32>(0.60, 0.58, 0.54) * (mix(0.45, 1.25, abY) * (1.0 + (abB - 0.5) * 0.22 * abF))
        + (F.ambSky.xyz * 0.6 + F.sunColor.xyz * 0.2) * vec3<f32>(0.95, 0.97, 1.0) * (smoothstep(0.35, 0.9, pvG) * abY * 0.5);
    } else if (finishId == 66) {
      color = (vec3<f32>(pvL) * 1.7 + vec3<f32>(0.030)) * vec3<f32>(0.66, 0.68, 0.74)
        + F.sunColor.xyz * vec3<f32>(0.80, 0.84, 0.92) * (0.22 * pow(pvNH, 4.0) * pvSun);
    } else if (finishId == 67) {
      let fvN = abs(Ngeo);
      let fvC = select(in.objPos.y, in.objPos.x, fvN.y > max(fvN.x, fvN.z));
      let fvS = 0.5 + 0.5 * sin(fvC * 70.0 + sin(in.objPos.z * 1.7 + fvC * 9.0) * 1.2);
      let fvBr = smoothstep(-0.6, 0.2, sin(in.objPos.z * 4.0 + fvC * 37.0));
      let fvPer = 0.090 / fnPx;
      let fv = mix(smoothstep(0.50, 0.80, fvS) * fvBr, 0.30, 1.0 - smoothstep(1.5, 3.0, fvPer)) * (1.0 - smoothstep(0.2, 1.4, in.objPos.z));
      let fvGlow = mix(vec3<f32>(0.78, 1.0, 0.30), vec3<f32>(0.05, 0.14, 0.0), vec3<f32>(smoothstep(0.35, 0.75, pvA)))
        * (F.ambSky.xyz * 2.5 + F.sunColor.xyz * (0.6 * pvSun) + vec3<f32>(0.15));
      color = mix(color, fvGlow, vec3<f32>(fv));
    } else if (finishId == 68) {
      let cfW = in.objPos.xz * 120.0 + vec2<f32>(in.objPos.y * 120.0);
      let cfWv = 0.5 + 0.5 * sin(cfW.x) * sin(cfW.y) * saturate(0.052 / fnPx * 0.5 - 1.0);
      let cfN = sin(in.objPos.z * 9.0 + sin(in.objPos.x * 13.0) * 1.5) * 0.5 + sin(in.objPos.z * 23.0 + in.objPos.x * 7.0) * 0.25
        + sin(in.objPos.z * 61.0 + in.objPos.x * 29.0) * 0.35 + (hash21(floor(in.objPos.zx * 40.0)) - 0.5) * 0.6;
      let cfM = smoothstep(0.585, 0.615, in.objPos.y + cfN * 0.08);
      let cfC = vec3<f32>(min(pvLit, 3.0) * 0.11) * (0.62 + 0.76 * cfWv) * vec3<f32>(0.95, 0.97, 1.05)
        + F.sunColor.xyz * (0.30 * pow(pvNH, 6.0) * pvSun * (0.5 + cfWv));
      color = mix(cfC, color, vec3<f32>(cfM));
    } else if (finishId == 69) {
      let sfT = clamp(0.5 - in.objPos.z * 0.28, 0.0, 1.0);
      let sfN = abs(Ngeo);
      var sfUV = in.objPos.xy;
      if (sfN.y > max(sfN.x, sfN.z)) { sfUV = in.objPos.zx; } else if (sfN.x > sfN.z) { sfUV = in.objPos.zy; }
      let sfR = 0.62 * (1.0 - smoothstep(0.15, 0.85, sfT));
      let sfW = max(11.0 * fnPx, 0.02);
      var sfDot = 1.0 - smoothstep(sfR - sfW, sfR + sfW, length(fract(sfUV * 11.0) - vec2<f32>(0.5)));
      sfDot = mix(sfDot, min(3.14159 * sfR * sfR, 1.0), smoothstep(0.25, 0.45, sfW));
      let sfS = max(sfDot, 1.0 - smoothstep(0.08, 0.18, sfT));
      color = mix(vec3<f32>(min(pvLit, 3.0) * 0.035), vec3<f32>(pvLit) * vec3<f32>(0.70, 0.72, 0.76), vec3<f32>(sfS));
    } else if (finishId == 70) {
      let mfF = smoothstep(0.04, 0.30, pvG) * pvEdge;
      let mfFace = max(mix(vec3<f32>(pvL), color, vec3<f32>(1.4)), vec3<f32>(0.0)) * 1.7;
      let mfFlop = mix(color * 0.08, vec3<f32>(pvL * 0.12) * vec3<f32>(0.80, 0.84, 0.92), vec3<f32>(smoothstep(0.40, 0.80, pvA)));
      let mfC = floor(in.objPos * 150.0);
      let mfH = hash21(mfC.xy + mfC.z * 17.3);
      let mfSp = step(0.80, mfH) * smoothstep(0.6, 1.0, fract(mfH * 41.0 + pvNH * 3.0));
      color = mix(mfFace, mfFlop, vec3<f32>(mfF)) + F.sunColor.xyz * (pvSun * 1.2 * mix(0.03, mfSp, clamp(0.5 / (150.0 * fnPx) - 0.5, 0.0, 1.0)));
    } else if (finishId >= 81 && finishId <= 85) {
      // tint group B (81-85)
      let bL = pvA;
      let bLit = min(pvLit, 1.6);
      let bSun = pvSun;
      let bNH = pvNH;
      if (finishId == 81) {   // ghostpearl
        let gpK0 = vec3<f32>(1.0) - pvHue;
        let gpK = gpK0 / max(max(gpK0.r, max(gpK0.g, gpK0.b)), 0.04);
        let gpS = max(pvHue.r, max(pvHue.g, pvHue.b)) - min(pvHue.r, min(pvHue.g, pvHue.b));
        let gpC = mix(pvHue, mix(vec3<f32>(0.55, 0.40, 1.0), gpK, vec3<f32>(smoothstep(0.15, 0.5, gpS))), vec3<f32>(0.85));
        let gpE = (smoothstep(0.15, 0.55, pvG) * (1.0 - smoothstep(0.85, 1.0, pvG)) * (0.45 + 0.55 * bSun) + pow(bNH, 6.0) * 0.6) * pvEdge;
        color = mix(color, vec3<f32>(bLit) * gpC * 0.85, vec3<f32>(clamp(gpE, 0.0, 1.0) * 0.75));
      } else if (finishId == 82) {   // xirallic
        let xC = floor(in.objPos * 75.0);
        let xH = hash21(xC.xy + xC.z * 23.1);
        let xF = clamp(0.5 / (75.0 * fnPx) - 0.5, 0.0, 1.0);
        let xS = step(0.45, xH) * smoothstep(0.70, 1.0, fract(xH * 53.0 + bNH * 4.0));
        color = color * mix(1.04, 0.80, smoothstep(0.45, 0.85, bL) * xF)
          + (F.sunColor.xyz * (0.5 + 2.5 * bSun) + F.ambSky.xyz * 2.0) * vec3<f32>(0.92, 0.96, 1.0) * mix(0.08, xS * 3.0, xF)
          + F.sunColor.xyz * (0.55 * pow(bNH, 30.0) * bSun);
      } else if (finishId == 83) {   // mystichrome
        let mcT = clamp(pvG * 1.05 + in.objPos.y * 0.30 - in.objPos.z * 0.06 + 0.04, 0.0, 1.0);
        var mc = mix(vec3<f32>(0.05, 0.80, 0.30), vec3<f32>(0.06, 0.25, 1.0), vec3<f32>(smoothstep(0.05, 0.45, mcT)));
        mc = mix(mc, vec3<f32>(0.50, 0.05, 0.80), vec3<f32>(smoothstep(0.38, 0.68, mcT)));
        mc = mix(mc, vec3<f32>(0.012, 0.008, 0.02), vec3<f32>(smoothstep(0.62, 0.88, mcT)));
        color = vec3<f32>(min(pvLit, 1.3)) * mc * 0.95 + F.sunColor.xyz * (0.35 * pow(bNH, 24.0) * bSun);
      } else if (finishId == 84) {   // midnightpurple
        let mpH = pow(bNH, 16.0);
        color = color + F.sunColor.xyz * vec3<f32>(0.40, 0.20, 1.0) * (mpH * 0.35 + bSun * 0.006)
          + (F.ambSky.xyz + F.sunColor.xyz * 0.3) * vec3<f32>(0.60, 0.36, 0.12) * (smoothstep(0.50, 0.92, pvG) * 0.45 * pvEdge);
      } else {   // ultrablack
        color = vec3<f32>(0.010, 0.010, 0.011) * (1.0 + 0.6 * bLit) + F.ambSky.xyz * (0.010 * pvG);
      }
    } else if (finishId >= 71) {
      let aL = pvA;
      let lit = pvLit;
      if (finishId == 71) {   // truematte
        let tmAlb = mix(vec3<f32>(pvA), albedo, vec3<f32>(0.55));
        color = tmAlb * (pow(min(pvLit, 0.85), 0.55) * 0.82) + vec3<f32>(dot(F.ambSky.xyz, vec3<f32>(0.299, 0.587, 0.114)) * 0.10 + 0.03)
          + mix(vec3<f32>(0.62), albedo, vec3<f32>(0.35)) * (0.55 * smoothstep(0.25, 0.95, pvG) * pvEdge);
      } else if (finishId == 72) {
        var pwT = mix(vec3<f32>(1.0, 0.92, 0.80), vec3<f32>(0.70, 0.82, 1.05), vec3<f32>(smoothstep(0.10, 0.70, pvG)));
        pwT = mix(pwT, vec3<f32>(0.98, 0.86, 0.96), vec3<f32>(smoothstep(0.25, 0.45, pvG) * (1.0 - smoothstep(0.45, 0.65, pvG)) * 0.6));
        color = vec3<f32>(min(lit, 1.3)) * 0.85 * pwT;
      } else if (finishId == 74) {   // jpsgold
        let jgC = floor(in.objPos * 180.0);
        let jgH = hash21(jgC.xy + jgC.z * 19.7);
        let jg = smoothstep(0.975, 1.0, jgH) * smoothstep(0.55, 1.0, fract(jgH * 37.0 + pvNH * 3.0));
        color = color + vec3<f32>(1.0, 0.78, 0.32) * ((F.sunColor.xyz * pvSun + F.ambSky.xyz) * mix(0.010, jg * 6.0, clamp(0.5 / (180.0 * fnPx) - 0.5, 0.0, 1.0)))
          + F.sunColor.xyz * (0.30 * pow(pvNH, 40.0) * pvSun);
      }
    }
  }

  // Sky rim / fresnel (GLX js/render/glx/shaders/glsl-lit.js): grazing-angle atmospheric
  // brightening tinted by the horizon. SKY RIM GLOW = params9.w (def 1.0).
  {
    let rf = 1.0 - NoV;
    let rimFresnel = rf * rf * rf;
    let rimAmt = rimFresnel * (1.0 - rough * 0.85) * 0.18 * F.params9.w;
    color = color + F.skyHorizon.xyz * rimAmt;
  }

  // Ambient contact darkening (GLX js/render/glx/shaders/glsl-lit.js): extra crush on
  // downward faces. AMBIENT CONTACT DARK = params9.x (def 1.0 = 0.88 floor).
  {
    let ao = pow(max(N.y * 0.5 + 0.5, 1e-4), 0.35);
    color = color * mix(1.0 - 0.12 * F.params9.x, 1.0, ao);
  }

  // [Block 8] SSR consumption — NOT in LIT (see the closing note). Wet-road /
  // car-paint SSR is the half-res post pass in wgsl-post.js, consumed SAME-FRAME
  // in COMPOSITE (matching GLX COMPOSITE_FS). Sampling last present()'s ssrTex
  // here in LIT would lag wet road / lacquer by a frame. The texture stays bound
  // so a 1×1 placeholder cannot poison unused bindings; the mix lives in post.

  // Emissive: lerp to unlit albedo + HDR glow lift for bright/warm surfaces so
  // lit windows / neon / lamp lenses bloom (GLX LIT_FS js/render/glx/shaders/glsl-lit.js).
  if (emissive > 0.0) {
    color = mix(color, albedo, emissive);
    let bright = max(albedo.r, max(albedo.g, albedo.b));
    let glow = smoothstep(0.50, 0.95, bright) * emissive;
    // NEON BOOST knob (F.params7.z = uBloomBoost, def 0.6; GLX js/render/glx/shaders/glsl-lit.js):
    // albedos authored ABOVE white (neon bands ~2.5, lamp lenses 1.06-1.40) are the
    // "this surface IS a light source" tag — scale the extra HDR push by how far past
    // white the albedo is so neon/signage bloom harder without dragging every emissive
    // surface (and the fog) up with a bigger uGlowAmp.
    let hdrTag = max(bright - 1.0, 0.0);
    color = color + albedo * glow * F.params1.y * (1.0 + hdrTag * F.params7.z);   // params1.y = uGlowAmp
  }

  // Height-based fog + sun in-scatter (GLX LIT_FS js/render/glx/shaders/glsl-lit.js).
  // Same dummy-producer gate as GLX: skip pow/exp when density and mist are off.
  let fogDensity = F.params0.x;
  let mistK = max(F.params3.z, 0.0);
  if (fogDensity > 0.0 || mistK > 0.001) {
    let rd = normalize(in.wpos - F.eye.xyz);
    let sunAmt = max(dot(rd, F.sunDir.xyz), 1e-4);   // floor: pow(0,n) NaNs on mobile
    // [Block 6 — lamp-fog] Nearby floodlights/neon tint the DISTANT fog wall so it
    // glows around the lamps at night (mirrors GLX LIT_FS; F.params8.x = uLampFog).
    var lampFogC = vec3<f32>(0.0);
    if (F.params8.x > 0.0) {
      let lf = lampFog * F.params8.x;
    // FOG LAMP CLIP knob (F.params7.x = uLampFogClip, def 0.7; GLX js/render/glx/shaders/glsl-lit.js):
    // scales the soft-clip denominator so a lamp cluster can never push the fog wall
    // past the night bloom threshold into a white wash. lampFogC is reused by the
    // ground-mist glow below, so the knob shapes both halos.
      lampFogC = lf / (1.0 + max(max(lf.r, lf.g), lf.b) * F.params7.x);
    }
    if (fogDensity > 0.0) {
      let fogHeight  = F.params0.y;
      var heightAtten = 1.0;
      if (fogHeight > 0.0) {
        heightAtten = exp(-max(in.wpos.y - F.eye.y, 0.0) * fogHeight);
      }
      let fd = vDist * fogDensity * heightAtten;
      let fAmt = 1.0 - exp(-fd * fd);
      // In-scatter sun colour capped to max component 1.0 (GLX parity: a dusk HDR sun must not wash the fog).
      let fogSun = F.sunColor.xyz / max(1.0, max(F.sunColor.x, max(F.sunColor.y, F.sunColor.z)));
      var fogCol = mix(F.fogColor.xyz, fogSun, pow(sunAmt, 4.0));
      // FOG SUN CORE knob (F.params6.w; GLX parity, def 0.6). Read directly — 0 is a
      // valid "no hot core", so the uploader always packs the resolved value.
      fogCol = fogCol + fogSun * pow(sunAmt, 16.0) * F.params6.w;
      // FOG WARM / COOL white-balance (params3.y; GLX uFogTint asymmetric mix).
      let fTint = F.params3.y;
      fogCol = fogCol * vec3<f32>(
        1.0 + max(fTint, 0.0) * 0.25 - max(-fTint, 0.0) * 0.12,
        1.0 - abs(fTint) * 0.02,
        1.0 - max(fTint, 0.0) * 0.25 + max(-fTint, 0.0) * 0.18);
      fogCol = fogCol + lampFogC;
      color = mix(color, fogCol, fAmt);
    }

    // [Block 6 — ground mist] Low drifting FBM haze pooling near the surface (mirrors
    // GLX LIT_FS js/render/glx/shaders/glsl-lit.js). GROUND MIST (params3.z) carries frame.groundMist ×
    // mistDensity (uploaded wgx.js d[78], == GLX uGroundMist) and gates the whole block
    // exactly like GLX (if uGroundMist > 0.001) — no fogDensity proxy, so clear/dry
    // air is a true no-op. MIST HEIGHT (params3.w) sets the vertical falloff.
    // dRamp is 0 inside 8 m: mistAmt is then exactly 0 and mix(color, mistCol, 0)
    // == color, so the cloudFBM mist patch is skipped there (perf hunt 9).
    let dRamp = clamp((vDist - 8.0) / 45.0, 0.0, 1.0);
    if (mistK > 0.001 && dRamp > 0.0) {
      let mh = max(F.params3.w, 0.05);
      let lowH = max(in.wpos.y - (F.eye.y - 5.0), 0.0);
      // GLX parity (glsl-lit.js): band = exp(-lowH * (0.09 / mh)). The old WGX form
      // exp(-lowH/(mh*20)) == exp(-lowH*0.05/mh) fell off ~1.8× too slowly and
      // the extra *0.5 + 0.35 clamp stacked a denser low sheet than GLX's 0.45
      // ceiling — a washed translucent band over the road on misty day circuits.
      let band = exp(-lowH * (0.09 / mh));
      let mp = in.wpos.xz * 0.020 + vec2<f32>(F.params0.z * 0.010, F.params0.z * 0.006);
      // HEAVY MIST fill (GLX parity, glsl-lit.js): fog-weather mist closes its gaps.
      let mistFill = smoothstep(1.1, 1.5, mistK);
      let mistPatch = smoothstep(0.35, 0.72, cloudFBM(mp));
      let mistAmt = mistK * band * mix(mistPatch, 0.55 + 0.45 * mistPatch, mistFill) * dRamp;
      // MIST GLOW SHARE knob (F.params5.w; GLX uMistShare parity, def 1.5).
      let mistCol = mix(F.fogColor.xyz, F.sunColor.xyz, pow(sunAmt, 3.0)) + lampFogC * F.params5.w;
      color = mix(color, mistCol, clamp(mistAmt, 0.0, 0.45 + 0.2 * mistFill));
    }
  }

  // Opaque scene alpha carries SSR eligibility: 1 = world receiver, .75 =
  // porous exclusion, .35 = existing car-paint tag. Blended/noAlphaWrite
  // pipelines preserve destination alpha; retain their actual source opacity.
  let worldTag = select(alpha, 0.75, porousSurface && alpha >= 1.0);
  return vec4<f32>(color, select(worldTag, 0.35, carPaint > 0.001));
}`;

  //    (no fragment stage) — rasterises clip-space depth into the shadow map from
  //    the sun's POV. Model rides a dynamic-offset uniform so terrain / road /
  //    props share one buffer (one slot per castShadow* call).
  const SHADOW = `
struct ShadowU { lightVP : mat4x4<f32> };
struct ShadowModel { model : mat4x4<f32> };
@group(0) @binding(0) var<uniform> S : ShadowU;
@group(1) @binding(0) var<uniform> M : ShadowModel;
@vertex
fn vs_main(@location(0) aPos : vec3<f32>,
           @location(1) aInst0 : vec4<f32>,
           @location(2) aInst1 : vec4<f32>,
           @location(3) aInst2 : vec4<f32>,
           @location(4) aInst3 : vec4<f32>) -> @builtin(position) vec4<f32> {
  var model = M.model;
  // Instancing gate: castShadowInstanced writes a zero model (w=0);
  // every affine caster has model[3].w = 1. A dedicated flag would
  // match GLX uInstanced / LIT D.mat2.y, but the zero-matrix write is
  // the only caller of w<0.5 and IDENT/real models never trip it.
  if (M.model[3].w < 0.5) {
    model = mat4x4<f32>(aInst0, aInst1, aInst2, aInst3);
  }
  return S.lightVP * (model * vec4<f32>(aPos, 1.0));
}`;

  //    exposure + the shared ACES tonemap leaf, writes the LDR swapchain. A
  //    stand-in for the full Phase-4 post chain (bloom/SSAO/godray/SSR/grade/
  //    flare/FXAA). Fullscreen triangle; uv flips Y into texture space.
  const BLIT = `
// params: x = exposure, y > 0.5 = flip left-right, z = mip level (both the rear-view
// mirror; 0 elsewhere), w > 0.5 = colour grade + dither (the mirror / PiP: the
// frame's own look, GLX MIRROR_FS). aces = TONE CURVE a,b,c,d; tone = (e, whitePoint,
// time, _): the mirror packs the frame's knobs, the fallback blit + smoke tests the
// stand-in (wgx.js _blitParams). grade / shadowStr / hiLift: colourGradeP's inputs.
struct BlitU { params : vec4<f32>, aces : vec4<f32>, tone : vec4<f32>,
               grade : vec4<f32>, shadowStr : vec4<f32>, hiLift : vec4<f32> };
@group(0) @binding(0) var srcTex  : texture_2d<f32>;
@group(0) @binding(1) var srcSamp : sampler;
@group(0) @binding(2) var<uniform> B : BlitU;
${fullscreenTri}
${tonemap}
${colourGradeLeaf}
struct VOut {
  @builtin(position) pos : vec4<f32>,
  @location(0)       uv  : vec2<f32>,
};
@vertex
fn vs_main(@builtin(vertex_index) vi : u32) -> VOut {
  var o : VOut;
  let p = fsTriNDC(vi);
  o.pos = vec4<f32>(p, 0.0, 1.0);
  o.uv = vec2<f32>((p.x + 1.0) * 0.5, (1.0 - p.y) * 0.5);
  return o;
}
@fragment
fn fs_main(in : VOut) -> @location(0) vec4<f32> {
  let uv = vec2<f32>(select(in.uv.x, 1.0 - in.uv.x, B.params.y > 0.5), in.uv.y);
  let hdr = textureSampleLevel(srcTex, srcSamp, uv, B.params.z).rgb * B.params.x;
  let c = acesTonemap(hdr / max(B.tone.y, 1e-3), B.aces.x, B.aces.y, B.aces.z, B.aces.w, B.tone.x);
  let graded = ditherLSB(colourGradeP(c, B.grade, B.shadowStr, B.hiLift), in.pos.xy, B.tone.z);
  return vec4<f32>(select(c, graded, B.params.w > 0.5), 1.0);
}`;

  //    r16float blocker map (PCSS-lite blocker-search source; GLX BLOCKER_FS
  //    parity). This chunk was MISSING when wgx.js first referenced
  //    WGSLChunks.BLOCKER — createShaderModule({code: undefined}) threw and
  //    killed the whole WGX init (silent GLX fallback). Bindings must match
  //    blockerG0Layout in wgx.js: 0 = shadow depth texture, 1 = BlockerU
  //    (xy = 1/SHADOW_SIZE source texel). textureLoad, not textureSampleLevel:
  //    Safari / compat-mode rejects texture_depth_2d + a non-comparison sampler
  //    (gpuweb compatibility-mode.md), which fails the whole create().
  const BLOCKER = `
struct BlockerU { srcTexel : vec4<f32> };   // xy = 1/SHADOW_SIZE
@group(0) @binding(0) var depthTex : texture_depth_2d;
@group(0) @binding(1) var<uniform> B : BlockerU;
${fullscreenTri}
struct VOut {
  @builtin(position) pos : vec4<f32>,
  @location(0)       uv  : vec2<f32>,
};
fn loadDepth(uv : vec2<f32>) -> f32 {
  let dims = vec2<i32>(textureDimensions(depthTex));
  let px = clamp(vec2<i32>(uv * vec2<f32>(dims)), vec2<i32>(0), max(dims - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(depthTex, px, 0);
}
@vertex
fn vs_main(@builtin(vertex_index) vi : u32) -> VOut {
  var o : VOut;
  let p = fsTriNDC(vi);
  o.pos = vec4<f32>(p, 0.0, 1.0);
  o.uv = vec2<f32>((p.x + 1.0) * 0.5, (1.0 - p.y) * 0.5);
  return o;
}
// The MIN over this dest texel's WHOLE source footprint (k = SHADOW_SIZE / 512:
// all 16 texels at 2048; GLX BLOCKER_FS). The old 4 taps at +/-1 source texel
// missed a thin caster on the other 12.
@fragment
fn fs_main(in : VOut) -> @location(0) vec4<f32> {
  let dims = vec2<i32>(textureDimensions(depthTex));
  let foot = max(dims / vec2<i32>(512), vec2<i32>(1));   // source texels per blocker texel
  let base = vec2<i32>(in.pos.xy) * foot;
  var m = 1.0;
  for (var y = 0; y < 4; y++) {
    for (var x = 0; x < 4; x++) {
      if (x < foot.x && y < foot.y) {
        m = min(m, textureLoad(depthTex, min(base + vec2<i32>(x, y), dims - vec2<i32>(1)), 0));
      }
    }
  }
  return vec4<f32>(m, 0.0, 0.0, 1.0);
}`;

  //    (js/render/glx/shaders/glsl-sky.js) — gradient (zenith/horizon) with overcast
  //    grey-shift + azimuthal variation, golden-hour horizon warmth, procedural
  //    clouds with twilight horizon bank + lightning flash, Mie sun corona +
  //    disc, stars, moon, and city skyglow. Composed from the leaves above.
  //
  //    GLX SKY_FS parity: overcast grey-shift (night-gated), twilight horizon
  //    cloud-bank, and azimuthal gradient variation. SkyU is 240 B (p0–p5);
  //    p5.x is CLOUD DEFINITION (uCloudDef), p5.y is lightning (uLightning).
  //    The moon sits behind covRay like the stars.
  //
  //    Uniform block layout MUST match WGX._writeSky() (see wgx.js). vec3s are
  //    padded to vec4 per WGSL's 16-byte alignment.
  const SKY = `
struct SkyU {
  invViewProj : mat4x4<f32>,   // 64 B
  zenith      : vec4<f32>,     // xyz colour
  horizon     : vec4<f32>,     // xyz colour
  sunDir      : vec4<f32>,     // xyz
  sunColor    : vec4<f32>,     // xyz
  cityGlow    : vec4<f32>,     // xyz night light-pollution dome
  p0          : vec4<f32>,     // (stars, cloud, time, moon)
  p1          : vec4<f32>,     // (starBright, cloudSpeed, skyGrad, starDensity)
  p2          : vec4<f32>,     // (mieScatter, cloudSilver, coronaAureole, sunDiscSize) — pure-look knobs; read directly (0 is a real "off"), uploader always packs the resolved default
  p3          : vec4<f32>,     // (daySkyBlue, starSize, starTwinkle, moonDiscSize) — GLX-parity sky knobs; read directly, uploader always packs the resolved default (1.0 = as-shipped)
  p4          : vec4<f32>,     // (moonHalo, sunCorona, sunSquash, cityGlowReach) — GLX-parity sky knobs; read directly, uploader always packs the resolved default (1.0 = as-shipped)
  p5          : vec4<f32>,     // (cloudDef, lightning, _, _) — CLOUD DEFINITION billow-octave scale (def 1.0); p5.y = storm lightning flash 1→0
};
@group(0) @binding(0) var<uniform> U : SkyU;
${hash}
${vnoise}
${fullscreenTri}

struct VSOut {
  @builtin(position) pos : vec4<f32>,
  @location(0)       dir : vec3<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vi : u32) -> VSOut {
  var o : VSOut;
  let p = fsTriNDC(vi);
  o.pos = vec4<f32>(p, 1.0, 1.0);           // z = w -> depth 1.0 (far plane)
  let a = U.invViewProj * vec4<f32>(p, -1.0, 1.0);
  let b = U.invViewProj * vec4<f32>(p,  1.0, 1.0);
  o.dir = b.xyz / b.w - a.xyz / a.w;
  return o;
}

@fragment
fn fs_main(in : VSOut) -> @location(0) vec4<f32> {
  let dir = normalize(in.dir);
  let up = dir.y;
  let sunDir = U.sunDir.xyz;
  let sunColor = U.sunColor.xyz;
  let sd = max(dot(dir, sunDir), 0.0);
  let stars = U.p0.x;
  let cloud = U.p0.y;
  let time = U.p0.z;
  let moon = U.p0.w;
  let starBright = U.p1.x;
  let cloudSpeed = U.p1.y;
  // SKY GRADIENT / STAR DENSITY knobs (GLX parity). Defaults reproduce shipped.
  let skyGrad = select(0.35, U.p1.z, U.p1.z > 0.0);
  let starDensity = select(1.0, U.p1.w, U.p1.w > 0.0);
  // Pure-look knobs (GLX parity). Read DIRECTLY — 0 is a valid "off" for the
  // first three, so a select-on-zero would wrongly snap them back to 1.0. The
  // uploader always packs the resolved value (default 1.0 reproduces the ship).
  let mieScatter    = U.p2.x;
  let cloudSilver   = U.p2.y;
  let coronaAureole = U.p2.z;
  let sunDiscSize   = max(U.p2.w, 1e-3);   // disc size scales a divisor-like edge; keep > 0
  // DAY SKY BLUE knob (GLX parity, def 1.0). Read directly — 0 is a valid "no
  // deep-blue band", so the uploader always packs the resolved value.
  let daySkyBlue    = U.p3.x;
  // More GLX-parity sky knobs (def 1.0). Read directly — 0 is a valid "off" for
  // most; the two that scale a divisor (disc/halo sizes) are floored > 0. The
  // uploader always packs the resolved value.
  let starSize      = max(U.p3.y, 1e-3);   // scales a smoothstep radius; keep > 0
  let starTwinkle   = U.p3.z;
  let moonDiscSize  = max(U.p3.w, 1e-3);   // scales smoothstep edges; keep > 0
  let moonHaloK     = max(U.p4.x, 1e-3);   // divides a falloff; keep > 0
  let sunCorona     = U.p4.y;
  let sunSquash     = U.p4.z;
  let cityGlowReach = U.p4.w;
  let cloudDef      = U.p5.x;   // CLOUD DEFINITION; 0 is a valid "soft smear"
  let lightning     = U.p5.y;   // storm strike flash 1→0 (0 = none)

  let sunE = clamp(sunDir.y * 1.4, 0.0, 1.0);
  // NIGHT gate (parity with GLX): at night sunDir stays HIGH as the moon
  // key-light direction, which the sunElevation math reads as midday and paints
  // a bright white sun disc among the stars. Suppress the sun corona/disc at
  // night; the moon disc below is drawn separately.
  let nightSky = step(0.5, stars);
  // Gate daytime by (1 - nightSky) so the day-only deep-blue band never paints a
  // blue gradient among the stars (GLX js/render/glx/shaders/glsl-sky.js).
  let dayGate = smoothstep(0.35, 0.60, sunE);
  let daytime = dayGate * (1.0 - nightSky);
  // Match the atmosphere's phase-scaled grey targets: cloudy twilight keeps
  // its lower illumination instead of acquiring the midday ceiling.
  let greyLight = 0.35 + 0.65 * daytime;
  // TWILIGHT: low sun above the horizon, gated off night (GLX SKY_FS).
  let twilight = smoothstep(0.02, 0.22, sunE) * (1.0 - dayGate) * (1.0 - nightSky);
  // Overcast factor: fades the deep-blue band under heavy cloud so grey days are
  // untouched (GLX js/render/glx/shaders/glsl-sky.js).
  let overcast = smoothstep(0.5, 1.0, cloud);

  var c : vec3<f32>;
  if (up >= 0.0) {
    // Overcast grey-shift, night-gated (GLX SKY_FS). A day overcast ceiling
    // must not paint a pale lid over a night+rain session.
    let nightLid = (U.zenith.xyz + U.horizon.xyz) * 1.25;
    let greyZ = mix(vec3<f32>(0.55, 0.56, 0.58) * greyLight, nightLid, nightSky);
    let greyH = mix(vec3<f32>(0.58, 0.58, 0.60) * greyLight, nightLid, nightSky);
    let zenithO = mix(U.zenith.xyz, greyZ, overcast * 0.75);
    let horizonO = mix(U.horizon.xyz, greyH, overcast * 0.60);
    c = mix(horizonO, zenithO, pow(max(up, 0.0), skyGrad));
    // Day gradient LIFE (GLX js/render/glx/shaders/glsl-sky.js): a deeper
    // saturated blue pushed into the low/mid band so the gameplay sky strip isn't
    // a flat pale wash, plus faint azimuthal variation. Day-only and faded under
    // overcast, so dusk/dawn/night and grey days are untouched. DAY SKY BLUE knob
    // scales the band; clamp keeps the blend valid when the knob pushes past 1.
    // Exact-zero gates (perf hunt 9): both terms carry (1 - overcast), so a full
    // overcast (cloud >= 1) skips the block; the band is 0 at bandLM == 0 (up >=
    // 0.55) and the vnoise azimuth at azFade == 0 (up >= 0.5). Bit-identical.
    if (daytime > 0.0 && overcast < 1.0) {
      let bandLM = (1.0 - smoothstep(0.06, 0.55, up)) * smoothstep(0.0, 0.06, up);
      if (bandLM > 0.0) {
        let deepBlue = vec3<f32>(0.10, 0.30, 0.72);
        c = mix(c, mix(c, deepBlue, 0.30), clamp(daytime * (1.0 - overcast) * bandLM * daySkyBlue, 0.0, 1.0));
      }
      let azFade = 1.0 - smoothstep(0.0, 0.5, up);
      if (azFade > 0.0) {
        let az = vnoise(vec2<f32>(atan2(dir.z, dir.x) * 2.2, up * 6.0)) - 0.5;
        c = c * (1.0 + az * 0.05 * daytime * (1.0 - overcast) * azFade);
      }
    }
    // Golden-hour + low-sun band: both amounts are 0 when sunE >= 0.72
    // (GLX SKY_FS). Default day / night moon-key skip; dawn/dusk still enter.
    if (nightSky < 0.5 && sunE < 0.72) {
    // Golden-hour warm band near the horizon when the sun is low.
    let goldenAmt = (1.0 - smoothstep(0.0, 0.72, sunE)) * (1.0 - smoothstep(0.0, 0.32, up))
                  * (1.0 - overcast * 0.9);
    let goldenColor = mix(vec3<f32>(0.70, 0.22, 0.04), vec3<f32>(0.92, 0.55, 0.16),
                          clamp(sunE * 2.5, 0.0, 1.0));
    c = mix(c, c * 0.45 + goldenColor * 0.55, goldenAmt * 0.80);
    let lowBand = (1.0 - smoothstep(0.0, 0.60, sunE))
                * (1.0 - smoothstep(0.0, 0.18, up))
                * smoothstep(0.01, 0.06, up)
                * (1.0 - overcast * 0.85);
    let lowColor = mix(vec3<f32>(0.90, 0.26, 0.03), vec3<f32>(1.0, 0.66, 0.12),
                       clamp(sunE * 3.0, 0.0, 1.0));
    c = mix(c, lowColor, lowBand * 0.70);
    }
  } else {
    let gnd = clamp(-up * 5.0, 0.0, 1.0);
    c = mix(U.horizon.xyz * 0.85, vec3<f32>(0.035, 0.030, 0.022), gnd * gnd);
  }

  // covRay: cloud coverage seen along this ray, hoisted for the star-occlusion
  // term below (GLX parity — stars fade out behind the deck).
  var covRay = 0.0;
  var thickRay = 0.0;   // deck thickness along this ray (GLX cityThick), for the city-skyglow pickup
  if (cloud > 0.001 && up > 0.012) {
    let cp = dir.xz / up * 0.42;
    let cT = time * cloudSpeed;
    let evo = cT * 0.00035;   // very slow warp of the second octave: cloud SHAPE evolves, not just drifts
    let cp1 = cp + vec2<f32>(cT * 0.0028, cT * 0.0011);
    let cp2 = cp + vec2<f32>(cT * 0.0017, cT * 0.0023);
    let f = fbm(cp1);
    var cov = smoothstep(0.50 - cloud * 0.42, 0.84, f) * smoothstep(0.013, 0.05, up);
    // Billow octave + CLOUD DEFINITION (GLX SKY_FS / TLX tsl-sky). Day +
    // twilight get lumpy cumulus edges; deep night stays a soft smear.
    let cloudRich = max(daytime, twilight);
    if (cloudRich > 0.001) {
      let billow = fbm(cp1 * 2.3 + vec2<f32>(11.7, 4.3));
      let defined = smoothstep(0.42, 0.80, f * 0.6 + billow * 0.45)
                  * smoothstep(0.013, 0.05, up);
      cov = mix(cov, max(cov, defined), clamp(cloudRich * 0.85 * cloudDef, 0.0, 1.0));
      // Twilight / day horizon cloud-bank (GLX SKY_FS): distant cumulus on a
      // compressed plane so the low gameplay sky band isn't a plain wash.
      // Exact-zero gate (GLX SKY_FS hunt 2 G3): the band fade is exactly 0 once up >= 0.26,
      // so bankCov == 0 and max(cov, 0) is cov (cov >= 0). Skips the fbm(bp) (perf hunt 8).
      if (up < 0.27) {
        let bp = dir.xz / max(up, 0.02) * 0.16 + vec2<f32>(cT * 0.0028, cT * 0.0011) * 1.4;
        let bankThresh = 0.46 - cloud * 0.30 - twilight * 0.10;
        let bankCov = smoothstep(bankThresh, 0.80, fbm(bp))
                    * smoothstep(0.013, 0.030, up) * (1.0 - smoothstep(0.10, 0.26, up));
        cov = max(cov, bankCov * cloudRich * (1.0 - overcast * 0.5));
      }
      cov = mix(cov, smoothstep(0.18, 0.82, cov), cloudRich * 0.5);
    }
    covRay = cov;
    let thick = clamp(fbm(cp2 * 0.55 + vec2<f32>(3.1 + evo, 1.7)) * 2.0 - 0.55, 0.0, 1.0);
    thickRay = thick;
    let sl = pow(sd, 2.0);
    let sunBright = max(sunColor.r, max(sunColor.g, sunColor.b));
    // Deck shading = GLX SKY_FS, term for term. Before this port the deck
    // ignored overcast entirely (no clamped sun, no grey mix on tops or
    // bases), so a heavy-cloud sky read flatter and brighter here than on
    // GLX/TLX; golden-hour tops, pink undersides, the daytime cap/base
    // contrast, the twilight wash and the moon silver were all missing too.
    let effSunBright = mix(sunBright, min(sunBright, 0.55), overcast);
    let goldenCl = 1.0 - smoothstep(0.0, 0.45, sunE);   // 1 near the horizon, 0 high
    var cloudTop = mix(vec3<f32>(0.58, 0.62, 0.70), vec3<f32>(1.0, 0.97, 0.91), sl)
                 * (0.38 + 0.62 * effSunBright);
    cloudTop = mix(cloudTop, cloudTop * sunColor * mix(1.45, 2.6, goldenCl),
                   sl * (1.0 - sunE) * (0.55 + goldenCl * 0.40) * (1.0 - overcast));
    cloudTop = mix(cloudTop, vec3<f32>(0.62, 0.63, 0.65), overcast * 0.65);
    var cloudBot = vec3<f32>(0.26, 0.27, 0.34) * (0.24 + 0.44 * effSunBright);
    cloudBot = cloudBot + sunColor * vec3<f32>(0.9, 0.42, 0.5)
             * (0.22 * goldenCl * (1.0 - overcast) * (1.0 + twilight * 1.3));
    cloudBot = mix(cloudBot, vec3<f32>(0.19, 0.19, 0.22), overcast * 0.60);
    let capf = clamp(0.18 + (1.0 - thick) * 0.75, 0.0, 1.0);
    var lit = mix(cloudBot, cloudTop, capf);
    lit = mix(lit, mix(cloudBot * 0.80, cloudTop * 1.14, capf), daytime * 0.45);
    let silver = pow(sd, 6.0) * (1.0 - thick) * (0.55 + goldenCl) * (1.0 - overcast * 0.7);
    lit = lit + sunColor * silver * (1.3 + twilight * 1.6) * cloudSilver;   // CLOUD SILVER LINING knob
    if (twilight > 0.001) { lit = lit + sunColor * pow(sd, 2.5) * twilight * 0.30 * (1.0 - overcast * 0.6); }
    // Cloud radiance follows the same solar phase as the grey gradient. The
    // night cloud treatment stays intact; moon tint and lightning remain
    // separate additions below instead of being dimmed with twilight sunlight.
    lit = lit * mix(0.35 + 0.65 * daytime, 1.0, nightSky);
    if (moon > 0.0) { lit = mix(lit, lit + vec3<f32>(0.08, 0.10, 0.16), moon * cov * (1.0 - thick * 0.6) * 0.18); }
    // LIGHTNING: cool blue-white flash through the deck (GLX SKY_FS).
    if (lightning > 0.001) {
      let ltFlash = vec3<f32>(0.82, 0.94, 1.30) * (1.0 + thick * 1.2);
      lit = mix(lit, ltFlash, clamp(lightning * (0.40 + 0.60 * thick), 0.0, 1.0));
    }
    c = mix(c, lit, cov);
  }

  // LIGHTNING sky-gradient lift between clouds (GLX SKY_FS).
  if (lightning > 0.001 && up > 0.0) {
    c = c + vec3<f32>(0.10, 0.13, 0.20) * lightning * (1.0 - covRay * 0.6);
  }

  let upPos = max(up, 0.0);
  // The night key direction belongs to the moon. Preserve its cloud lighting
  // and disc/halo, but suppress the solar Mie lobe. Keep WGX's existing
  // daytime strength; overcast damping matches GLX/TLX (#6881 R8).
  let mieDamp = (1.0 - overcast * 0.85) * (1.0 - nightSky);
  // MIE SCATTER knob (clamp keeps the mix blend valid past 1).
  c = mix(c, sunColor, clamp(pow(sd, 5.0) * 0.22 * max(1.0 - upPos * 1.5, 0.0) * mieDamp * mieScatter, 0.0, 1.0));
  // SKIP THE WHOLE BLOCK ON A NIGHT FRAME (GLX SKY_FS) — don't mul-to-zero.
  // uStars/nightSky is a uniform, so the branch is uniform control flow.
  if (nightSky < 0.5) {
    let golden = 1.0 - smoothstep(0.0, 0.45, sunE);
    let coronaDamp = (1.0 - overcast * 0.92) * (1.0 - nightSky);   // overcast <= 1 keeps the first factor >= 0.08
    let sunWarm = mix(sunColor, sunColor * vec3<f32>(1.18, 0.52, 0.24), golden);
    c = c + sunWarm * pow(sd, mix(20.0, 8.0, golden)) * (0.55 + golden * 0.55) * coronaDamp * (1.0 - covRay * 0.6) * coronaAureole;   // SUN AUREOLE knob; behind the deck (GLX sunClear)
    c = c + sunWarm * pow(sd, 300.0) * 0.95 * sunCorona * coronaDamp * (1.0 - covRay);   // SUN CORONA RING knob
    let dd = dir - sunDir * sd;
    // SUN HORIZON SQUASH knob: scales the golden-hour vertical squash of the disc.
    let perp = length(vec2<f32>(length(dd.xz), dd.y * mix(1.0, mix(1.0, 1.6, golden), sunSquash)));
    // SUN DISC SIZE knob: scale both smoothstep edges to grow/shrink the disc.
    let disc = smoothstep(mix(0.018, 0.028, golden) * sunDiscSize, 0.006 * sunDiscSize, perp) * coronaDamp * (1.0 - covRay);
    let discCore = mix(vec3<f32>(2.3, 2.2, 1.9), sunWarm * 2.8, golden);
    c = c + discCore * disc;
  }

  if (stars > 0.5 && up > 0.05) {
    let SC = 180.0;
    let cell = floor(dir * SC);
    let h = hash3(cell);
    // STAR DENSITY knob (GLX parity): scale the (1 - threshold) spawn window,
    // clamped below 1 so a huge density can't reject every cell to a blank sky.
    if (h > min(0.9994, 1.0 - (1.0 - 0.9968) * starDensity)) {
      let jit = vec3<f32>(hash3(cell + 7.1), hash3(cell + 13.7), hash3(cell + 29.3)) - 0.5;
      let sdir = normalize((cell + 0.5 + jit * 0.8) / SC);
      let dstar = length(dir - sdir);
      let bright = 0.30 + 0.55 * hash3(cell + 43.0);
      let phase = hash3(cell + 31.0) * 6.2832;
      let twinkle = 0.80 + 0.20 * starTwinkle * sin(time * 1.4 + phase);   // STAR TWINKLE knob
      let giant = step(0.9995, h);
      let srad = mix(0.0016, 0.0028, giant) * starSize;   // STAR SIZE knob
      let star = smoothstep(srad, srad * 0.35, dstar) * min(0.88, bright * twinkle * (1.0 + giant * 0.6));
      // Cloud occlusion (GLX parity): stars sit behind the deck.
      c = c + vec3<f32>(star) * starBright * (1.0 - covRay);
    }
  }

  if (moon > 0.0 && stars > 0.5) {
    // The disc hangs on sunDir: at night it IS the moon key light (GLX parity).
    let moonDir = normalize(sunDir);
    let md = dot(dir, moonDir);
    let moonPerp = length(dir - moonDir * max(md, 0.0));
    let moonDisc = smoothstep(0.025 * moonDiscSize, 0.010 * moonDiscSize, moonPerp) * moon;   // MOON DISC SIZE knob
    let moonHalo = exp(-moonPerp * moonPerp * (140.0 / moonHaloK)) * 0.28 * moonHaloK * moon;   // MOON HALO knob
    if (up > 0.0 && md > 0.0) {
      // Cloud occlusion (GLX / TLX): the moon sits behind the deck.
      c = c + vec3<f32>(0.82, 0.88, 1.00) * (moonDisc * 1.10 + moonHalo) * (1.0 - covRay);
    }
  }

  if (U.cityGlow.x + U.cityGlow.y + U.cityGlow.z > 0.001) {
    let horiz = pow(clamp(1.0 - max(dir.y, 0.0) * 2.4, 0.0, 1.0), 3.0 * cityGlowReach);   // CITY GLOW REACH knob
    c = c + U.cityGlow.xyz * horiz;
    // Cloud pickup (GLX glsl-sky.js): the cloud deck over a lit city glows from
    // BELOW — thick bellies catch the most uplight, easing off toward the zenith.
    // Kept subtle (x0.45) so heavy cover reads as a warm overcast lid, not banding.
    let pickup = covRay * (0.35 + 0.65 * thickRay) * clamp(1.0 - dir.y * 1.6, 0.0, 1.0);
    c = c + U.cityGlow.xyz * pickup * 0.45;
  }

  // ~1/255 interleaved-gradient dither on the dome output (GLX SKY_FS parity):
  // breaks the night-gradient banding at scene write; time-stepped shimmer.
  let skyDth = fract(52.9829189 * fract(dot(
    in.pos.xy + 5.588238 * (floor(time * 60.0) % 64.0),
    vec2<f32>(0.06711056, 0.00583715))));
  c = c + vec3<f32>((skyDth - 0.5) * (1.0 / 255.0));

  return vec4<f32>(c, 1.0);
}`;

  // hash / vnoise / brdf stay module-local: only LIT/SKY interpolate them;
  // nothing outside this file reads WGSLChunks.hash|vnoise|brdf.
  return {
    // named leaves still composed by WGSLPost via window.WGSLChunks
    tonemap,
    fullscreenTri,
    colourGradeLeaf,
    // real shaders, pre-composed from the leaves above
    SKY,
    LIT,
    FRAME_U,
    BLIT,
    BLOCKER,
    SHADOW,
    // byte size of the SkyU uniform block (mat4 64 + 11*vec4 176 = 240)
    SKY_UNIFORM_BYTES: 240,
    // Lit-pipeline uniform block sizes (see the LIT struct comments; the JS-side
    // writers in wgx.js MUST agree with these).
    FRAME_UNIFORM_BYTES: 672,   // FrameU + lampLightVP + params8..10 + pitLane (the painted lane) + pitBox (your box) + bakeA..D
    SHADOW_LVP_BYTES: 64,       // ShadowU (lightVP mat4)
    SHADOW_MODEL_BYTES: 64,     // ShadowModel (model mat4), dynamic-offset stride 256
    LIGHT_STRIDE_BYTES: 64,     // one Light
    MAX_LIGHTS: 48,
    DRAW_UNIFORM_BYTES: 144,    // DrawU used bytes: mat3 lamp masks at 112 + lampRange at 128 (dynamic-offset stride is 256)
    BLIT_UNIFORM_BYTES: 96,     // BlitU
    DEPTH_RESOLVE: `
@group(0) @binding(0) var src : texture_depth_multisampled_2d;
struct DROut { @builtin(position) clip : vec4<f32> };
@vertex
fn vs_main(@builtin(vertex_index) vi : u32) -> DROut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var o : DROut;
  o.clip = vec4<f32>(p[vi], 0.0, 1.0);
  return o;
}
@fragment
fn fs_main(@builtin(position) pos : vec4<f32>) -> @builtin(frag_depth) f32 {
  let c = vec2<i32>(pos.xy);
  // MSAA_COUNT is 4 (or this pass is not created). min of only samples 0 and 1
  // was correct when the count was 2; after the spec-legal 4× fix it left
  // samples 2 and 3 out of the resolved depth used by SSAO/godray/SSR.
  return min(
    min(textureLoad(src, c, 0), textureLoad(src, c, 1)),
    min(textureLoad(src, c, 2), textureLoad(src, c, 3)));
}`,
  };
})();

// No-build global export (mirror GLX/Parts/Tracks style).
if (typeof window !== "undefined") window.WGSLChunks = WGSLChunks;

/* Apex 26 — PostCommon: backend-neutral post-chain helpers that were cloned
   verbatim into glx/post.js, wgx.js and tlx-post.js. One home so the three
   cannot drift: the LENS DIRT canvas generator, the god-ray nearest-K partial
   select, the neutral-HDR-grade test, the sun screen projection + flare/shaft
   gate, and the tune-knob default lookup (LightKnobs.TUNE_DEFS is the registry
   the sliders read — no backend restates a default literal).
   Loads before js/render/glx/post.js; the deferred backends call it at
   present()/init time only. */
"use strict";

const PostCommon = (function () {

  // Deterministic LENS DIRT grime map on a 2D canvas: value-noise base + soft
  // grime blobs + dust specks + wipe streaks, LCG-seeded so every load and every
  // backend gets the same lens. Returns the canvas (256x256) or null when there
  // is no document / 2D context (the caller keeps its black 1x1 fallback).
  // One dirt canvas for the process: LCG seed is fixed, so every backend and
  // every post-chain rebuild gets the same lens. Rebuilding 256² + noise on
  // each GLX/TLX/WGX init was pure cold-start churn on software GL.
  let _dirtCanvas = null;
  function makeDirtCanvas() {
    if (_dirtCanvas) return _dirtCanvas;
    if (typeof document === "undefined" || !document.createElement) return null;
    const S = 256;
    const cv = document.createElement("canvas");
    cv.width = cv.height = S;
    const c2 = cv.getContext("2d");
    if (!c2) return null;
    let seed = 0x9e3779b9;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    c2.fillStyle = "#000"; c2.fillRect(0, 0, S, S);
    // value-noise base: coarse random luminance grid, bilinearly upscaled
    const N = 16;
    const nc = document.createElement("canvas");
    nc.width = nc.height = N;
    const n2 = nc.getContext("2d");
    if (!n2) return null;
    const img = n2.createImageData(N, N);
    for (let i = 0; i < N * N; i++) {
      const v = (rnd() * 42) | 0;
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    n2.putImageData(img, 0, 0);
    c2.imageSmoothingEnabled = true;
    c2.globalCompositeOperation = "lighter";
    c2.drawImage(nc, 0, 0, N, N, 0, 0, S, S);
    // soft grime blobs (the "smudge" body)
    for (let i = 0; i < 130; i++) {
      const x = rnd() * S, y = rnd() * S, r = 3 + rnd() * rnd() * 30;
      const a = 0.03 + rnd() * rnd() * 0.12;
      const g = c2.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, "rgba(255,255,255," + a.toFixed(3) + ")");
      g.addColorStop(1, "rgba(255,255,255,0)");
      c2.fillStyle = g;
      c2.beginPath(); c2.arc(x, y, r, 0, 6.2832); c2.fill();
    }
    // bright dust specks
    for (let i = 0; i < 70; i++) {
      const x = rnd() * S, y = rnd() * S, r = 0.6 + rnd() * 1.7;
      c2.fillStyle = "rgba(255,255,255," + (0.10 + rnd() * 0.28).toFixed(3) + ")";
      c2.beginPath(); c2.arc(x, y, r, 0, 6.2832); c2.fill();
    }
    // faint diagonal wipe streaks
    for (let i = 0; i < 9; i++) {
      const x = rnd() * S, y = rnd() * S, len = 30 + rnd() * 100, ang = rnd() * 6.2832;
      c2.strokeStyle = "rgba(255,255,255," + (0.02 + rnd() * 0.05).toFixed(3) + ")";
      c2.lineWidth = 1 + rnd() * 3;
      c2.beginPath(); c2.moveTo(x, y);
      c2.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      c2.stroke();
    }
    _dirtCanvas = cv;
    return cv;
  }

  // Partial select nearest-K over a pool of {d} records: O(n*k) insertion
  // instead of sorting the whole floodlight list every night frame. Evicts by
  // SWAP, never overwrite — the pool objects are reused by index every frame,
  // so an overwrite aliased one object at two slots (a beam uploaded twice,
  // another lamp permanently unselectable). Keeping `sel` a permutation of
  // itself is the whole contract (tests/unit/godray-keep-nearest.test.mjs).
  function keepNearest(sel, total, k) {
    const n = Math.min(k, total);
    if (!(n > 0)) return 0; // k <= 0 / empty pool: nothing to keep (sel[n - 1] would be sel[-1])
    for (let i = 1; i < n; i++) {
      const cur = sel[i];
      let j = i - 1;
      while (j >= 0 && sel[j].d > cur.d) { sel[j + 1] = sel[j]; j--; }
      sel[j + 1] = cur;
    }
    for (let i = n; i < total; i++) {
      const cur = sel[i];
      if (cur.d >= sel[n - 1].d) continue;
      let j = n - 2;
      while (j >= 0 && sel[j].d > cur.d) j--;
      const insertAt = j + 1;
      const evicted = sel[n - 1];
      for (let m = n - 1; m > insertAt; m--) sel[m] = sel[m - 1];
      sel[insertAt] = cur;
      sel[i] = evicted;
    }
    return n;
  }

  // True when any IMAGE & COLOUR HDR knob is off its neutral value, i.e. the
  // shader's lift/gamma/gain/tone block would change a pixel. At neutral the
  // block is a mathematical no-op that still cost ~20 ALU per pixel.
  function hdrGradeOn(T) {
    return !!(T && (
      (T.blacks || 0) !== 0 || (T.shadows || 0) !== 0 || (T.midtones || 0) !== 0 ||
      (T.highlights || 0) !== 0 || (T.whites || 0) !== 0 || (T.toe || 0) !== 0 ||
      (T.shoulder || 0) !== 0 || (T.liftR || 0) !== 0 || (T.liftG || 0) !== 0 ||
      (T.liftB || 0) !== 0 || (T.gammaR != null && T.gammaR !== 1) ||
      (T.gammaG != null && T.gammaG !== 1) || (T.gammaB != null && T.gammaB !== 1) ||
      (T.gainR != null && T.gainR !== 1) || (T.gainG != null && T.gainG !== 1) ||
      (T.gainB != null && T.gainB !== 1)));
  }

  // Project the (infinitely distant) sun through a RAW GL view-proj to NDC and
  // derive the lens-flare / sun-shaft strengths. Writes `out`:
  //   visible  false when there is no sun/VP or the sun is behind the camera
  //   ndcx/y   GL NDC (y-up); GLX maps to uv = ndc*0.5+0.5, WGX flips y
  //   flare    peaks at GOLDEN HOUR (low sun) and fades as the sun climbs,
  //            gated by the sun's BRIGHTNESS so the dim night moon-key never
  //            streaks lamp heads skyward
  //   shaft    radial crepuscular strength, same gate
  function sunScreen(s, vp, sunColor, out) {
    out.visible = false; out.ndcx = -5; out.ndcy = -5; out.flare = 0; out.shaft = 0;
    if (!s || !vp) return out;
    const cx = vp[0] * s[0] + vp[4] * s[1] + vp[8] * s[2];
    const cy = vp[1] * s[0] + vp[5] * s[1] + vp[9] * s[2];
    const cw = vp[3] * s[0] + vp[7] * s[1] + vp[11] * s[2];
    if (!(cw > 0)) return out;
    out.visible = true;
    out.ndcx = cx / cw; out.ndcy = cy / cw;
    const sl = sunColor ? Math.max(sunColor[0], sunColor[1], sunColor[2]) : 1;
    const gate = Math.min(1, Math.max(0, (sl - 0.35) / 0.45));
    if (s[1] > -0.02) {
      const golden = 1.0 - Math.min(Math.max(s[1], 0) / 0.45, 1.0);
      out.flare = (0.14 + golden * 0.30) * gate;
    }
    if (s[1] > 0.05) out.shaft = s[1] * 0.8 * gate;
    return out;
  }

  // True when the composite's flare occlusion tap (texture(uDepth, uSunUV))
  // runs this frame: the sun is in front, its flare times the LENS FLARE knob
  // is > 0, and its screen UV lies inside [0,1]^2. Every shader guards the tap
  // with exactly those terms, so a CPU "keep the scene depth" decision that
  // asks less (any daytime sun, even behind the camera) stores a full-res
  // depth surface no pass reads. fround: the bound is tested on the float32
  // the uniform will hold, so the CPU and shader gates cannot disagree.
  function flareTapsDepth(sun, flareMul) {
    if (!(sun && sun.visible && sun.flare * (flareMul != null ? flareMul : 1) > 0)) return false;
    const ux = Math.fround(sun.ndcx * 0.5 + 0.5), uy = Math.fround(sun.ndcy * 0.5 + 0.5);
    return ux >= 0 && ux <= 1 && uy >= 0 && uy <= 1;
  }

  // Tune-knob read with the registry default: T[id] when the tuner set it,
  // else TUNE_DEFS' def for that id. The literal defaults the backends used to
  // restate (contrast 1.12, vignette 0.80, ...) are exactly those defs
  // (tests/unit/light-grid.test.mjs pins the ids). Cached on first use with a
  // populated registry so a harness that loads a backend alone still runs.
  let _defs = null;
  const _warned = Object.create(null);
  function defs() {
    if (_defs) return _defs;
    const reg = (typeof LightKnobs !== "undefined" && LightKnobs.TUNE_DEFS) || null;
    const d = Object.create(null);
    if (reg) { for (let i = 0; i < reg.length; i++) d[reg[i].id] = reg[i].def; _defs = d; }
    return d;
  }
  function knob(T, id) {
    const v = T ? T[id] : undefined;
    if (v != null) return v;
    const d = defs()[id];
    if (d === undefined && !_warned[id]) {
      _warned[id] = true;
      try { Log.warn("gfx", "PostCommon.knob: no TUNE_DEFS default for", id); } catch (_) { /* harness */ }
    }
    return d;
  }

  // Sun-shadow strength, the one home (GLX, WGX, TLX): SHADOW DARKNESS x a smoothstep fade over key luminance
  // 0.28..0.42, floored by MOON SHADOWS x frame.moonGate. TLX gates it on its own S.enabled.
  function sunShadowStrength(f, T) {
    const c = f.sunColor;
    let h = ((c ? Math.max(c[0], c[1], c[2]) : 1) - 0.28) / 0.14;
    h = h < 0 ? 0 : h > 1 ? 1 : h * h * (3 - 2 * h);
    return knob(T, "shadowStr") * Math.max(h, knob(T, "moonShadow") * (f.moonGate || 0));
  }

  // User LOW retains wet-road mirrors. Optional caller-owned state softens
  // measured cuts, then reaches exact zero so every backend can skip SSR.
  // Crash safety and explicit off/dry policy remain immediate. No allocation.
  // Lamp halo billboards: software GL blows out additive glow when the ladder
  // sheds bloom (#3610). Callers scale str before gfx.drawGlow().
  function softwareGlowScale(str) {
    if (!(str > 0) || typeof PerfGov === "undefined" || !PerfGov.softwareRaster()) return str;
    return str * (PerfGov.lookPostShed && PerfGov.lookPostShed() ? 0.22 : 0.55);
  }

  // One lamp-halo billboard, GLX + TLX drawGlow (#9283 m2; WGX keeps its copy, D-049). lights is the 15-float
  // frame.lights record stream, o a record offset. Writes [cx,cy,cz,r,g,b,brad] into out (Float64Array(7): the
  // callers compare Math.fround of these against their Float32 stream) and returns false for no halo: glareW
  // (field 14) 0 = a fixture-less light, or the lamp is past the 170 m near-field fade (lens glare is a near-field
  // veil; far lamps already bloom on their emissive heads). Colours carry PHYSICAL intensities: normalised to a
  // display-scale corona that keeps the hue. brad: a ~2 m lens halo scaled by the glare weight, not a beam cone.
  function glowLamp(lights, o, ex, ey, ez, out) {
    const glareW = lights[o + 14];
    if (!(glareW > 0)) return false;
    const cx = lights[o], cy = lights[o + 1], cz = lights[o + 2];
    const dxE = cx - ex, dyE = cy - ey, dzE = cz - ez;
    const fade = Math.min(1, Math.max(0, (170 - Math.sqrt(dxE * dxE + dyE * dyE + dzE * dzE)) / 110));
    if (fade <= 0) return false;
    const r = lights[o + 3], g = lights[o + 4], b = lights[o + 5];
    const cm = Math.max(r, g, b) || 1;
    const csc = Math.min(1, 3.2 / cm) * (0.5 + 0.5 * Math.min(1, cm / 40)) * fade * glareW;
    out[0] = cx; out[1] = cy; out[2] = cz; out[3] = r * csc; out[4] = g * csc; out[5] = b * csc;
    out[6] = Math.min(2.2, lights[o + 6] * 0.10) * (0.7 + 0.6 * Math.min(glareW, 2));
    return true;
  }

  // #7141 (#6479 rows 2+4). ONE table of what a backend uses when game.js's frame builder / atmosphere.js left a
  // field off (a garage or probe frame): fogColor is the TLX value (Bryce's D1, 2026-11-25). WGX is frozen (D-049)
  // and keeps its own [0.5,0.6,0.7]; tests/unit/render-frame-defaults.test.mjs pins the difference.
  const _v3 = (a, b, c) => Object.freeze([a, b, c]);   // shared by reference: a caller must never write into one
  const FRAME_DEFAULTS = Object.freeze({
    fogColor: _v3(0.04, 0.04, 0.06), ambientSky: _v3(0.3, 0.32, 0.36), ambientGround: _v3(0.2, 0.19, 0.18),
    skyZenith: _v3(0.18, 0.40, 0.78), skyHorizon: _v3(0.62, 0.74, 0.88), cloud: 0, cloudSpeed: 1,
  });
  function frameDefault(frame, key) {
    const v = frame && frame[key];
    return v != null ? v : FRAME_DEFAULTS[key];
  }
  // The union of every backend's old sniff (Bryce's D2). A bare `soft` is NOT in it: "Microsoft" matches that.
  const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|lavapipe|softpipe|subzero|microsoft basic render|gdi generic|software/i;
  function isSoftwareRenderer(name) { return SOFTWARE_RENDERER_RE.test(String(name || "")); }
  // Software-rasterizer race present. A full-res three/WebGL2 frame at 844×390
  // measured ~12.7 s of rAF on SwiftShader (2026-10-29, worst 28.7 s); the same
  // view at render scale 0.5 and the lowest look rung measured a render span
  // max of ~6.2 s. Tier 4 at full res did not move the 12 s gap. Off under
  // webdriver and the node game VM so pixel specs stay full-res. Knob
  // "1" / "0" is apex26.swRaceShed (force on / force off).
  function softwareRaceShed(softwareGL, nav, knob) {
    if (!softwareGL) return false;
    if (knob === "0") return false;
    if (knob === "1") return true;
    if (!nav || nav.webdriver) return false;
    if (/apex-game-vm/.test(nav.userAgent || "")) return false;
    return true;
  }

  // SGSR spatial-upscale gate, GLX + TLX (#9283 m1; WGX keeps its copy, D-049). Fails closed: without a linked SGSR
  // program the canvas must stay at render size, or a present-size canvas letterboxes the 3D view into the corner.
  // TLX's fixed-target branch runs before this (tlx.js wantSpatialUpscale).
  function spatialUpscaleOn(on, renderScale, post) {
    return on && renderScale < 0.98 && !!(post && post.spatialOk && post.spatialOk());
  }

  function roadReflection(opts, wetness, strength, tier, autoTier, transition, nowMs, emergency) {
    const wet = wetness > 0.01, target = autoTier >= 4 ? 0 : 1;
    let available = target;
    if (transition) {
      const now = Number.isFinite(nowMs) ? nowMs : transition.time;
      const initial = !Number.isFinite(transition.value);
      const changed = transition.target !== target;
      const elapsed = !initial && !changed && Number.isFinite(now - transition.time)
        ? Math.max(0, now - transition.time) : 0;
      if (emergency) transition.value = 0;
      else if (initial || !wet || !(strength > 0)) transition.value = target;
      else if (target < transition.value) transition.value = transition.value - target <= elapsed / 180 + 1e-9
        ? target : transition.value - elapsed / 180;
      else transition.value = target - transition.value <= elapsed / 400 + 1e-9
        ? target : transition.value + elapsed / 400;
      transition.target = target;
      if (Number.isFinite(now)) transition.time = initial || !Number.isFinite(transition.time)
        ? now : Math.max(transition.time, now);
      available = transition.value;
    }
    opts.reflect = emergency ? 0 : wet ? strength * available : tier >= 2 ? 0 : strength;
    opts.ssrQuality = tier >= 3 ? 2 : (tier >= 2 ? 1 : 0);
  }

  // THE HIGHEST MIP LOD A MESH'S IMPLICIT-LOD TAP CAN ASK FOR (perf hunt 5 F1: the cockpit glass's
  // mirror chain). Per triangle, perspective-correct uv = N/D with N, D affine in screen space, so
  // grad(uv) = (grad N - uv grad D) / D: the numerator's norm is convex in uv (max at a vertex) and
  // 1/D peaks at the vertex with the largest clip w, so their product bounds |d texel / d pixel|
  // everywhere inside. Per screen axis it takes sqrt2 (|du| + |dv|), the widest approximation of a
  // derivative's length the Vulkan scale-factor rules allow (an exact GPU takes the hypot). pos/uv/idx: the
  // mesh arrays; model, vp: column-major 4x4; W x H: the pass's target px; tw x th: level 0 texels.
  // A triangle wholly behind the eye or wholly past one side plane rasterizes nothing and is skipped;
  // Infinity (= the full chain) when one straddles the eye plane.
  // Scratch for mipFootprintLod: it runs per glass triangle every mirror frame, so no per-triangle
  // closures or arrays (#11577 m2). g holds the screen gradients of the barycentrics, (gx, gy) per vertex.
  const _mfSx = [0, 0, 0], _mfSy = [0, 0, 0], _mfQ = [0, 0, 0], _mfCx = [0, 0, 0], _mfCy = [0, 0, 0], _mfCw = [0, 0, 0];
  const _mfG = [0, 0, 0, 0, 0, 0];
  function mipFootprintLod(pos, uv, idx, model, vp, W, H, tw, th) {
    const m = model, p = vp, n = idx ? idx.length : pos.length / 3, sx = _mfSx, sy = _mfSy, q = _mfQ;
    const cx = _mfCx, cy = _mfCy, cw = _mfCw, g = _mfG;
    let worst = 0;
    for (let t = 0; t + 2 < n; t += 3) {
      for (let k = 0; k < 3; k++) {
        const i = idx ? idx[t + k] : t + k, x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
        const wx = m[0] * x + m[4] * y + m[8] * z + m[12], wy = m[1] * x + m[5] * y + m[9] * z + m[13];
        const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
        cx[k] = p[0] * wx + p[4] * wy + p[8] * wz + p[12]; cy[k] = p[1] * wx + p[5] * wy + p[9] * wz + p[13];
        cw[k] = p[3] * wx + p[7] * wy + p[11] * wz + p[15];
      }
      // all three vertices past one plane (behind the eye, or one side): no fragment
      if ((!(cw[0] > 1e-6) && !(cw[1] > 1e-6) && !(cw[2] > 1e-6))
          || (cx[0] > cw[0] && cx[1] > cw[1] && cx[2] > cw[2]) || (cx[0] < -cw[0] && cx[1] < -cw[1] && cx[2] < -cw[2])
          || (cy[0] > cw[0] && cy[1] > cw[1] && cy[2] > cw[2]) || (cy[0] < -cw[0] && cy[1] < -cw[1] && cy[2] < -cw[2])) continue;
      if (!(cw[0] > 1e-6 && cw[1] > 1e-6 && cw[2] > 1e-6)) return Infinity;
      for (let k = 0; k < 3; k++) { sx[k] = cx[k] / cw[k] * 0.5 * W; sy[k] = cy[k] / cw[k] * 0.5 * H; q[k] = 1 / cw[k]; }
      const e1x = sx[1] - sx[0], e1y = sy[1] - sy[0], e2x = sx[2] - sx[0], e2y = sy[2] - sy[0];
      const det = e1x * e2y - e1y * e2x;
      if (det === 0) continue;   // zero area: no fragment
      // screen gradients of the barycentrics l1, l2 (l0 = 1 - l1 - l2)
      g[0] = (e1y - e2y) / det; g[1] = (e2x - e1x) / det; g[2] = e2y / det; g[3] = -e2x / det; g[4] = -e1y / det; g[5] = e1x / det;
      let dDx = 0, dDy = 0, dUx = 0, dUy = 0, dVx = 0, dVy = 0, wMax = 0;
      for (let k = 0; k < 3; k++) {
        const i = idx ? idx[t + k] : t + k, u = uv[2 * i] * tw, v = uv[2 * i + 1] * th;
        const gx = g[2 * k], gy = g[2 * k + 1];
        dDx += q[k] * gx; dDy += q[k] * gy;
        dUx += q[k] * u * gx; dUy += q[k] * u * gy; dVx += q[k] * v * gx; dVy += q[k] * v * gy;
        wMax = Math.max(wMax, 1 / q[k]);
      }
      for (let k = 0; k < 3; k++) {
        const i = idx ? idx[t + k] : t + k, u = uv[2 * i] * tw, v = uv[2 * i + 1] * th;
        const a = dUx - u * dDx, b = dUy - u * dDy, c = dVx - v * dDx, d = dVy - v * dDy;
        worst = Math.max(worst, Math.SQRT2 * Math.max(Math.abs(a) + Math.abs(c), Math.abs(b) + Math.abs(d)) * wMax);
      }
    }
    // Math.max carries a NaN uv through; a poisoned mesh takes the full chain, not -Infinity (#11577 m2).
    if (worst !== worst) return Infinity;
    return worst > 0 ? Math.log2(worst) : -Infinity;
  }

  return { makeDirtCanvas, keepNearest, hdrGradeOn, sunScreen, flareTapsDepth, knob, FRAME_DEFAULTS, frameDefault, isSoftwareRenderer, sunShadowStrength, roadReflection, softwareGlowScale, softwareRaceShed, mipFootprintLod, spatialUpscaleOn, glowLamp };
})();
Object.freeze(PostCommon);

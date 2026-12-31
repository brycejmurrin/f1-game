/* Apex 26 — TLXShaders.sky: the procedural sky for the TLX backend (M5).
 *
 * A 1:1 port of js/render/glx/shaders/glsl-sky.js (SKY_VS/SKY_FS — the GLSL source of
 * truth) into three.js TSL nodes: gradient dome (overcast flattening, day
 * deep-blue band + azimuthal life, golden-hour + low-sun horizon band,
 * below-horizon earth), the full procedural cloud pass (two drift vectors +
 * evo warp, coverage, billow definition octave, the *0.16-plane horizon
 * cloud-bank, thickness FBM, cloudTop/Bot model, silver lining, twilight
 * wash, moon tint, lightning bleach), Mie forward scatter, the sun compass
 * horizon glow, corona + aureole + squashed HDR disc, the round-point star
 * field (spawn window, giants, twinkle, cloud occlusion), moon disc + halo,
 * the city light-pollution dome with cloud-belly pickup, and the 1/255
 * time-stepped IGN output dither. Static endpoints use the GLX night gate.
 * SunsetProgress drives a continuous stars fraction. The solar disc fades
 * out before the shared key takes over as the moon.
 *
 * DELIVERY: tlx.js nulls scene.backgroundNode; the sky is a scene mesh at
 * renderOrder 1e6 (far-plane depth, no depth write) AFTER the opaque world —
 * not three's background pass. This factory's TSL NODE is what that mesh
 * consumes (same GLX far-depth fullscreen-triangle ray setup). The RAY MATH
 * stays identical to SKY_VS: per-pixel NDC from
 * screenUV, unprojected through uInvViewProj on both z planes (frameSky
 * carries invViewProj each frame — the env-probe pass in game.js swaps it
 * per face, so update() must NOT derive the ray from three's camera nodes).
 * screenUV is top-left origin on BOTH backends (three normalises the WebGL
 * gl_FragCoord to the WebGPU convention), hence the 1-y in the NDC build.
 *
 * NOISE FAMILY: the SKY-family hash/vnoise/fbm (GLXChunks.hash + .vnoise —
 * hash2's 127.1/311.7/34.5 constants, hash3, 4-octave fbm) live HERE, not in
 * tsl-chunks.js: tsl-chunks holds the SURFACE family (hash21 123.34/456.21)
 * whose vnoise would collide by name, and the sky is this family's only TSL
 * consumer. ignoise is shared from ctx.chunks (the one genuinely common leaf).
 *
 * SHAPE CONTRACT (see tlx.js header): publishes a FACTORY,
 *     TLXShaders.sky = (THREE, TSL, ctx) =>
 *         ({ node, fallbackNode, uniforms, update,
 *            cacheStep, cacheWarm, cacheDrawWarm, cacheState, dispose })   // the cache five: no-ops without ctx.cache
 * fallbackNode is a zenith→horizon screen-Y mix (no ray reconstruction).
 * tlx.js arms it on software GL: the full SKY_FS node either misses
 * (fog Color → beige void) or reconstructs rays badly against the HDR
 * target. Real GPUs keep `node`.
 * ctx = { chunks, cache, cacheSize } (TLXShaders.chunks(THREE, TSL); optional —
 * ignoise falls back to a local copy; cache: build the E1 cloud cache). NEVER touches THREE/TSL at script eval — three
 * exists only inside TLX.create().
 *
 * STANDING RULE (tsl-lit.js header): every shared varying-derived node gets
 * an unconditional Fn-body .toVar() anchor before any conditional use —
 * here screenUV and the whole dir chain anchor at the top of the Fn.
 *
 * CLOUD NOISE CACHE (TLX perf hunt E1; ctx.cache, apex26.tlxSkyCache): see
 * makeCache() below. The four cloud FBMs are a pure function of the cloud-
 * plane point cp = dir.xz / up * 0.42 plus a per-channel drift TRANSLATION,
 * so they are baked once into a 2-D cp-plane texture and looked up at
 * cp + (drift now - drift at bake): the clouds keep moving every frame with
 * no staleness, and the texture is re-baked (in bands, into a second target)
 * only when that offset nears the window's margin. Everything else in the
 * sky stays per pixel. glsl-sky.js keeps the per-pixel FBMs (the cache is a
 * TLX-only cost change; the parity bound is in makeCache's header).
 */
"use strict";

(function () {
  /* SKY ATMO (EXTREME `skyAtmo`, GfxQuality.feature; docs/notes/DESKTOP-GRAPHICS-TIERS-2026-11-20.md).
   * Single-scattering Rayleigh + Mie along the view ray (AT.N steps) with a marched sun optical depth
   * (AT.NL steps) per sample, in KILOMETRES so float32 keeps the planet-scale squares (|p|^2 ~ 4e7)
   * inside its 24-bit mantissa. Constants: the Nishita / Bruneton sea-level values (Rayleigh scale
   * height 8 km, Mie 1.2 km, Cornette-Shanks Mie phase g 0.76). This is the CPU twin of the TSL
   * atmoFn in sky() below, line for line; the node tests run THIS (tests/unit/extreme-lights-sky.test.mjs), the
   * fake-GL test builds the node. Absolute radiance is in units of AT.SUN; derive() rescales it so the
   * model's zenith luminance equals the authored zenith's (the preset still owns brightness, the
   * model owns hue and the zenith-to-horizon shape). */
  const AT = Object.freeze({
    R: 6360, RT: 6420, H0: 0.2, HR: 8.0, HM: 1.2,
    BR: Object.freeze([5.802e-3, 13.558e-3, 33.1e-3]), BM: 10e-3, MEXT: 1.11, G: 0.76,
    N: 12, NL: 4, SUN: 20,
  });
  const PI = Math.PI;
  function phaseR(mu) { return 3 / (16 * PI) * (1 + mu * mu); }
  function phaseM(mu, g) {
    const gg = g === undefined ? AT.G : g, g2 = gg * gg;
    return 3 / (8 * PI) * ((1 - g2) * (1 + mu * mu)) / ((2 + g2) * Math.pow(Math.max(1 + g2 - 2 * gg * mu, 1e-4), 1.5));
  }
  // Far root of |o + t d| = r for a point inside the sphere (o, d unit); 0 when it misses.
  function exitT(ox, oy, oz, dx, dy, dz, r) {
    const b = ox * dx + oy * dy + oz * dz, c = ox * ox + oy * oy + oz * oz - r * r;
    return -b + Math.sqrt(Math.max(b * b - c, 0));
  }
  // [Rayleigh, Mie] optical depth (km of sea-level-equivalent air) from p toward s to the top.
  // Both marches use QUADRATIC segments (boundaries L (i/n)^2): the 1.2 km Mie layer next to the
  // start point gets short steps instead of one 15 km midpoint that skips it.
  function sunDepth(px, py, pz, sx, sy, sz, out) {
    const lt = exitT(px, py, pz, sx, sy, sz, AT.RT);
    let r = 0, m = 0;
    for (let j = 0; j < AT.NL; j++) {
      const a = j / AT.NL, b = (j + 1) / AT.NL, t0 = lt * a * a, t1 = lt * b * b, lds = t1 - t0, t = (t0 + t1) * 0.5;
      const qx = px + sx * t, qy = py + sy * t, qz = pz + sz * t;
      const h = Math.max(Math.hypot(qx, qy, qz) - AT.R, 0);
      r += Math.exp(-h / AT.HR) * lds; m += Math.exp(-h / AT.HM) * lds;
    }
    out[0] = r; out[1] = m;
    return out;
  }
  // Optical depth [R, M] of the whole view ray (the horizon is the long one).
  function viewDepth(d) {
    const oy = AT.R + AT.H0, tMax = exitT(0, oy, 0, d[0], d[1], d[2], AT.RT);
    let r = 0, m = 0;
    for (let i = 0; i < AT.N; i++) {
      const a = i / AT.N, b = (i + 1) / AT.N, t0 = tMax * a * a, t1 = tMax * b * b, ds = t1 - t0, t = (t0 + t1) * 0.5;
      const h = Math.max(Math.hypot(d[0] * t, oy + d[1] * t, d[2] * t) - AT.R, 0);
      r += Math.exp(-h / AT.HR) * ds; m += Math.exp(-h / AT.HM) * ds;
    }
    return [r, m];
  }
  // Transmittance of sunlight reaching the viewer (the sun disc's own colour).
  function sunTransmit(s) {
    const od = sunDepth(0, AT.R + AT.H0, 0, s[0], s[1], s[2], [0, 0]);
    return AT.BR.map((b) => Math.exp(-(b * od[0] + AT.BM * AT.MEXT * od[1])));
  }
  // In-scattered radiance along unit view dir d for unit sun dir s: [r, g, b] in units of AT.SUN.
  // Segments are QUADRATIC in t (boundaries tMax (i/N)^2): the dense air next to the viewer gets the
  // short ones. Each segment integrates exactly for its midpoint density (Hillaire 2020's
  // energy-conserving form): view transmittance at its start x sun transmittance x (1 - e^-st ds)/st,
  // so a long horizon segment whose blue optical depth is > 1 does not lose its in-scatter.
  const _od = [0, 0];
  function scatter(d, s) {
    const oy = AT.R + AT.H0, tMax = exitT(0, oy, 0, d[0], d[1], d[2], AT.RT), BMe = AT.BM * AT.MEXT;
    const sR = [0, 0, 0], sM = [0, 0, 0], tv = [1, 1, 1];
    for (let i = 0; i < AT.N; i++) {
      const a = i / AT.N, b = (i + 1) / AT.N, t0 = tMax * a * a, t1 = tMax * b * b, ds = t1 - t0, t = (t0 + t1) * 0.5;
      const px = d[0] * t, py = oy + d[1] * t, pz = d[2] * t;
      const h = Math.max(Math.hypot(px, py, pz) - AT.R, 0);
      const rr = Math.exp(-h / AT.HR), rm = Math.exp(-h / AT.HM);
      sunDepth(px, py, pz, s[0], s[1], s[2], _od);
      for (let k = 0; k < 3; k++) {
        const st = AT.BR[k] * rr + BMe * rm, seg = Math.exp(-st * ds);
        const w = tv[k] * Math.exp(-(AT.BR[k] * _od[0] + BMe * _od[1])) * (1 - seg) / Math.max(st, 1e-9);
        sR[k] += w * rr; sM[k] += w * rm; tv[k] *= seg;
      }
    }
    const mu = d[0] * s[0] + d[1] * s[1] + d[2] * s[2], pr = phaseR(mu), pm = phaseM(mu);
    return [0, 1, 2].map((k) => (sR[k] * AT.BR[k] * pr + sM[k] * AT.BM * pm) * AT.SUN);
  }
  const lum = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
  // The derive() exposure: authored zenith luminance over the model's, clamped so a sun far below the
  // horizon (model ~0) cannot blow up, and 0 when either is not a number.
  function exposure(sunDir, authoredZenith) {
    const z = scatter([0, 1, 0], sunDir), lz = lum(z), la = lum(authoredZenith);
    const k = la / Math.max(lz, 1e-6);
    return k > 0 && k < 1e4 ? k : (k >= 1e4 ? 1e4 : 0);
  }
  /* THE SKY-VIEW LUT (#14257 S1). For a fixed sun, scatter(d, s) depends only on the view elevation and on
   * the view azimuth relative to the sun's (the model is symmetric about the vertical and mirror-symmetric
   * about the sun's vertical plane), so the TSL march is baked into a W x H RGBA16F texture once per sun
   * move and the sky fragment takes one bilinear tap. u = phi / PI (0 toward the sun's compass, 1 away);
   * v = sqrt(elevation / (PI/2)) so the rows crowd the horizon, where the colour changes fastest (Hillaire
   * 2020's sky-view mapping). Texel centres sit on u, v = 0 and 1. 192 x 108 keeps the tap within 1/255
   * of scatter() x exposure (relative above 1) for any sun at or above the horizon; the earth-shadow edge
   * of a sun just below it costs up to ~3/255 (tests/unit/extreme-lights-sky.test.mjs). */
  const LUT = Object.freeze({ W: 192, H: 108, UP0: 0.0005 });
  // Unit view dir of LUT coordinate (u, v) for the sun's unit compass direction az = [x, z].
  function lutDir(u, v, az) {
    const up = Math.max(Math.sin(v * v * PI / 2), LUT.UP0), r = Math.sqrt(Math.max(1 - up * up, 0));
    const c = Math.cos(u * PI), s = Math.sin(u * PI);
    return [r * (c * az[0] - s * az[1]), up, r * (c * az[1] + s * az[0])];
  }
  // [u, v] of unit view dir d (its elevation clamped to UP0, as the fragment does).
  function lutCoord(d, az) {
    const up = Math.min(Math.max(d[1], LUT.UP0), 1);
    const cr = Math.abs(d[0] * az[1] - d[2] * az[0]), dt = d[0] * az[0] + d[2] * az[1];
    return [Math.atan2(cr, dt + 1e-7) / PI, Math.sqrt(Math.asin(up) / (PI / 2))];
  }
  // The sun's unit compass direction; straight overhead, any (the model has no azimuth then).
  function lutAz(s) { const l = Math.hypot(s[0], s[2]); return l > 1e-6 ? [s[0] / l, s[2] / l] : [1, 0]; }
  const SkyAtmo = Object.freeze({ AT, LUT, phaseR, phaseM, sunDepth, viewDepth, sunTransmit, scatter, exposure, lum, lutDir, lutCoord, lutAz });

  function sky(THREE, TSL, ctx) {
    const {
      Fn, If, Loop, uniform, texture, positionGeometry,
      float, int, vec2, vec3, vec4, sqrt,
      screenUV, screenCoordinate,
      fract, floor, dot, mix, smoothstep, clamp, pow, exp,
      abs, max, min, normalize, length, sin, cos, asin, atan, step,
    } = TSL;
    const { smoothstepDown } = ctx.chunks;   // tsl-chunks: the one declaration (#7926)
    // The 0..1 image uv of the scene pass: screenUV, or (fixed targets, #2655)
    // the fragment over the LOGICAL scene size (tsl-viewport.js).
    const imageUV = (ctx && ctx.vp && ctx.sceneView) ? ctx.vp.uv(ctx.sceneView) : screenUV;

    /* SKY-family noise (GLXChunks.hash + GLXChunks.vnoise, verbatim) */
    const hash3 = Fn(([pIn]) => {
      const p = fract(vec3(pIn).mul(0.3183099).add(vec3(0.1, 0.2, 0.3))).mul(17.0).toVar();
      return fract(p.x.mul(p.y).mul(p.z).mul(p.x.add(p.y).add(p.z)));
    }).setLayout({ name: "apexSkyHash3", type: "float", inputs: [{ name: "pIn", type: "vec3" }] });
    const hash2 = Fn(([pIn]) => {
      const p = fract(vec2(pIn).mul(vec2(127.1, 311.7))).toVar();
      p.addAssign(dot(p, p.add(34.5)));
      return fract(p.x.mul(p.y));
      // LAYOUTS, not style. Unlayouted, three inlines every Fn at every call:
      // fbm(4 vnoise) × 4 calls + 1 direct = 17 vnoise = 68 hash2 copies, and
      // the sky fragment carried 171 node variables for them. The names stay
      // apexSky* because this is a DIFFERENT noise family from tsl-chunks'
      // (127.1/311.7 here, 123.34/456.21 there) and the two must not read as
      // one at the WGSL level. All four are pure functions of their arguments.
    }).setLayout({ name: "apexSkyHash2", type: "float", inputs: [{ name: "pIn", type: "vec2" }] });
    const vnoise = Fn(([pIn]) => {
      const i = floor(pIn);
      const f = fract(pIn).toVar();
      f.assign(f.mul(f).mul(f.mul(-2.0).add(3.0)));   // f*f*(3-2f)
      const a = hash2(i), b = hash2(i.add(vec2(1, 0)));
      const c = hash2(i.add(vec2(0, 1))), d = hash2(i.add(vec2(1, 1)));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }).setLayout({ name: "apexSkyVnoise", type: "float", inputs: [{ name: "pIn", type: "vec2" }] });
    // 4-octave fbm (glsl-chunks.js: s += a*vnoise(p); p *= 2.02; a *= 0.5) unrolled.
    const fbm = Fn(([pIn]) => {
      const p = vec2(pIn).toVar();
      const s = vnoise(p).mul(0.5).toVar();
      p.mulAssign(2.02); s.addAssign(vnoise(p).mul(0.25));
      p.mulAssign(2.02); s.addAssign(vnoise(p).mul(0.125));
      p.mulAssign(2.02); s.addAssign(vnoise(p).mul(0.0625));
      return s;
    }).setLayout({ name: "apexSkyFbm", type: "float", inputs: [{ name: "pIn", type: "vec2" }] });
    // ignoise: the shared leaf from tsl-chunks (local fallback keeps the
    // factory self-sufficient if ctx.chunks is absent).
    const ignoise = (ctx && ctx.chunks && ctx.chunks.ignoise) || Fn(([p]) => {
      return fract(float(52.9829189).mul(fract(dot(p, vec2(0.06711056, 0.00583715)))));
    });

    // SKY ATMO switch (see the A uniforms below): once, at factory time. ctx.atmo === false forces it off.
    const ATMO = !(ctx && ctx.atmo === false) && TLXUtil.gfxFeature("skyAtmo", { strict: true });
    // APEX cloudsVol (#7919 m8a/m8b): the march below is built only when the key is on. Off (below
    // APEX, a phone, GLX/WGX, a factory that never heard of the key) this branch is not built, so the
    // sky graph stays today's. m8b lights each step and reads it from the cloud cache.
    const CLOUDS_VOL = TLXUtil.gfxFeature("cloudsVol", { strict: true });
    // Seven steps, ends on today's plane. i = 3 of 0..6 is h = 0.42 (dir.xz / up * 0.42). The
    // half-width 0.12 puts the end samples at 0.30 and 0.54 in that same noise scale.
    const VOL_N = 7, VOL_MID = 0.42, VOL_HALF = 0.12;
    /* cloudsVol CLEAR-SKY EARLY-OUT (#14257 S2), a LAB flag: off unless apex26.gfxx.cloudsVolSkip = "1" (GfxQuality's
     * override, no preset row) or ctx.volSkip,
     * until a frozen-frame diff passes. The march is skipped where the caller's own mid-slice tap (h = 0.42) is
     * clear by a margin: plane coverage 0, f below covLo - VOL_SKIP_M, and up >= VOL_SKIP_UP (lower, the end
     * slices sit too far from the mid one). No extra tap. It is not exact: the other six slices see other noise,
     * so a skipped column may have held a wisp (tests/unit/extreme-lights-sky.test.mjs bounds it on a seed). */
    const VOL_SKIP = CLOUDS_VOL && (ctx && ctx.volSkip !== undefined ? ctx.volSkip === true
      : TLXUtil.gfxFeature("cloudsVolSkip", { strict: true }));
    const VOL_SKIP_M = 0.15, VOL_SKIP_UP = 0.2;

    /* Shared sky uniforms (drawSky upload in js/render/glx/glx.js) */
    const U = {
      invViewProj:   uniform(new THREE.Matrix4()),
      zenith:        uniform(new THREE.Vector3(0.18, 0.40, 0.78)),
      horizon:       uniform(new THREE.Vector3(0.62, 0.74, 0.88)),
      sunDir:        uniform(new THREE.Vector3(0.4, 0.8, 0.4)),
      sunColor:      uniform(new THREE.Vector3(1.0, 0.98, 0.9)),
      stars:         uniform(0.0),
      fogBank:       uniform(0.0),
      cloud:         uniform(0.0),
      time:          uniform(0.0),
      moon:          uniform(0.0),
      cityGlow:      uniform(new THREE.Vector3()),
      starBright:    uniform(1.0),
      cloudSpeed:    uniform(1.0),
      skyGrad:       uniform(0.35),
      starDensity:   uniform(1.0),
      daySkyBlue:    uniform(1.0),
      mieScatter:    uniform(1.0),
      cloudSilver:   uniform(1.0),
      coronaAureole: uniform(1.0),
      sunDiscSize:   uniform(1.0),
      starSize:      uniform(1.0),
      starTwinkle:   uniform(1.0),
      moonDiscSize:  uniform(1.0),
      moonHalo:      uniform(1.0),
      sunCorona:     uniform(1.0),
      sunSquash:     uniform(1.0),
      cityGlowReach: uniform(1.0),
      cloudDef:      uniform(1.0),
      lightning:     uniform(0.0),
    };

    /* UNIFORM-ONLY TERMS, hoisted (TLX perf hunt E5). Every value below is a
     * pure function of the U uniforms, so the GPU used to evaluate it once per
     * uncovered sky pixel (~0.5 M a frame at 1080p, again in the mirror). They
     * now update when lighting changes, while drift and dither follow the clock.
     * The arithmetic matches the per-pixel graph (glsl-sky.js SKY_FS still spells them per pixel and
     * stays the source of truth; only float rounding may differ in the last
     * ulp). The noise, the ray and every per-pixel term are untouched. */
    const v3 = () => uniform(new THREE.Vector3());
    const v2 = () => uniform(new THREE.Vector2());
    const D = {
      sunE: uniform(0.0), daytime: uniform(0.0), twilight: uniform(0.0),
      nightSky: uniform(0.0), overcast: uniform(0.0), moonFade: uniform(0.0),
      zenithO: v3(), horizonO: v3(), dayClear: uniform(0.0),
      goldenK: uniform(0.0), goldenColor: v3(), lowK: uniform(0.0), lowColor: v3(),
      drift1: v2(), drift2: v2(), bankDrift: v2(), thickOff: v2(),
      covLo: uniform(0.0), cloudRich: uniform(0.0), defMix: uniform(0.0),
      bankThresh: uniform(0.0), bankK: uniform(0.0), deckShape: v2(),
      topK: uniform(0.0), topTint: v3(), topWarm: uniform(0.0), cloudBot: v3(),
      silverK: uniform(0.0), silverCol: v3(), washCol: v3(),
      mieK: uniform(0.0),
      sunHLen: uniform(0.0), sunHn: v2(), hGlowCol: v3(),
      coronaDamp: uniform(0.0), sunWarm: v3(), aurExp: uniform(0.0),
      aurCol: v3(), squash: uniform(0.0), discOut: uniform(0.0), discIn: uniform(0.0),
      discCore: v3(), starThresh: uniform(0.0), dthOff: uniform(0.0),
      // E1 cache lookup: on/off and the per-channel cp offset since the bake.
      cacheOn: uniform(0.0), cD1: v2(), cD3: v2(), cDb: v2(),
    };
    // The TLX circuit pass uses one bearing in world space, including probes and mirrors.
    // Unstyled factories retain the original graph. The isolated CPU harness has no ctx.
    const W = typeof ctx !== "undefined" && ctx && ctx.weatherStyle ? {
      style: null, bearing: v2(), rainDir: v2(), front: uniform(0), curtain: uniform(0), glow: uniform(0), form: uniform(0),
      deckSky: uniform(new THREE.Vector3(1, 1, 1)), deckBase: uniform(new THREE.Vector3(1, 1, 1)),
      downpour: uniform(0), layers: uniform(new THREE.Vector4(0, 0, 0, 0)),
      bank: uniform(new THREE.Vector4(0, 0, 0, 0)), tint: uniform(new THREE.Vector3(1, 1, 1)),
    } : null;
    /* SKY ATMO switch, decided once at factory time (a compile-time branch: off, the graph below is
     * today's node for node). ctx.atmo === false forces it off (tests, a caller that must not). The
     * A uniforms are derive()d: w = atmosphere weight (0 at night, under full overcast and whenever
     * ATMO is off), k = the exposure that pins the model's zenith luminance to the authored zenith,
     * shOff = the cloud-plane step toward the sun for the cloud self-shadow tap, shK / silK = the
     * cloud self-shadow and phase silver-lining strengths. A.on is ATMO (declared above U; the
     * typeof keeps a harness that evaluates only this stretch on today's path). */
    const A = { on: typeof ATMO !== "undefined" && ATMO === true,
      w: uniform(0.0), k: uniform(0.0), shOff: uniform(new THREE.Vector2()), shK: uniform(0.0), silK: uniform(0.0),
      // wT: the weight derive() wants; A.w carries it only once the sky-view LUT holds a bake (makeLut, #14257).
      // sun / az feed the bake; azB is the compass the LUT was baked with, the one the fragment's tap decodes by
      // (lutBake copies it), so a frame with no bake after a sun move reads the old LUT consistently.
      wT: 0, sunSet: false, sun: uniform(new THREE.Vector3(0, 1, 0)), az: uniform(new THREE.Vector2(1, 0)), azB: uniform(new THREE.Vector2(1, 0)) };
    let L = null;   // the sky-view LUT, built beside atmoFn below (ATMO only)
    const C = ctx && ctx.cache ? makeCache() : null;
    const optics = W ? v3() : null;   // airborne dust, mountain wave, sunlit shower
    const sunBreak = W ? v2() : null;   // deck erosion and backlit edge strength
    const sstep = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    const clamp01 = (x) => Math.min(1, Math.max(0, x));
    const lerp = (a, b, t) => a + (b - a) * t;
    const set3 = (u, x, y, z) => u.value.set(x, y, z);
    const lid = (a, b) => (a + b) * 1.25;
    // update()'s frameSky readers, hoisted: update runs every frame, so
    // no closure or array is minted per call (#3115 F8/F9).
    let lightingChanged = false;
    const s3 = (u, a, derived = true, r = 1, g = 1, b = 1) => {
      if (!a) return;
      const x = a[0] * r, y = a[1] * g, z = a[2] * b;
      if (u.value.x !== x || u.value.y !== y || u.value.z !== z) {
        u.value.set(x, y, z);
        if (derived) lightingChanged = true;
      }
    };
    // Sky size knobs scale smoothstep edges/radii: floor at 1e-3 like WGSL and
    // GLX (GLXPost.skySize) so 0 or a negative never makes a degenerate edge (#10308).
    const skySize = (v) => Math.max(v !== undefined ? v : 1, 1e-3);
    const s1 = (u, v, def) => {
      const next = v !== undefined ? v : def;
      if (u.value !== next) { u.value = next; lightingChanged = true; }
    };
    const NO_GLOW = Object.freeze([0, 0, 0]);
    function derive() {
      const sd = U.sunDir.value, sc = U.sunColor.value, ze = U.zenith.value, ho = U.horizon.value;
      const cloud = U.cloud.value;
      // Sun elevation, the day / twilight / night gates and overcast (SKY_FS head).
      const sunE = clamp01(sd.y * 1.4);
      const night = U.stars.value;   // SunsetProgress supplies the eased fraction
      const day0 = sstep(0.35, 0.60, sunE);
      const daytime = day0 * (1 - night);
      const twilight = sstep(0.02, 0.22, sunE) * (1 - day0) * (1 - night);
      const overcast = sstep(0.5, 1.0, cloud);
      D.sunE.value = sunE; D.daytime.value = daytime; D.twilight.value = twilight;
      D.nightSky.value = night; D.overcast.value = overcast;
      // Gradient: the overcast-flattened zenith / horizon (night lid = (z+h)*1.25).
      // Twilight fog already follows the horizon. Avoid covering that
      // match with a second grey lid. Cloud occlusion stays independent.
      const fog = U.fogBank.value * twilight;
      const kz = overcast * 0.75 * (1 - 0.72 * fog), kh = overcast * 0.60 * (1 - fog);
      // Match atmosphere's grey deck/fog target: heavy cloud loses solar colour
      // at twilight without inheriting the full daylight grey radiance.
      const greyLight = 0.35 + 0.65 * day0;   // night weight is applied once by lerp below
      const lx = lid(ze.x, ho.x), ly = lid(ze.y, ho.y), lz = lid(ze.z, ho.z);
      set3(D.zenithO,
        lerp(ze.x, lerp(0.55 * greyLight, lx, night), kz),
        lerp(ze.y, lerp(0.56 * greyLight, ly, night), kz),
        lerp(ze.z, lerp(0.58 * greyLight, lz, night), kz));
      set3(D.horizonO,
        lerp(ho.x, lerp(0.58 * greyLight, lx, night), kh),
        lerp(ho.y, lerp(0.58 * greyLight, ly, night), kh),
        lerp(ho.z, lerp(0.60 * greyLight, lz, night), kh));
      D.dayClear.value = daytime * (1 - overcast);
      // Golden hour + low-sun band: the sun-only factors and colours.
      D.goldenK.value = (1 - sstep(0.0, 0.72, sunE)) * (1 - overcast * 0.9) * (1 - night);
      const gc = clamp01(sunE * 2.5);
      set3(D.goldenColor, lerp(0.70, 0.92, gc), lerp(0.22, 0.55, gc), lerp(0.04, 0.16, gc));
      D.lowK.value = (1 - sstep(0.0, 0.60, sunE)) * (1 - overcast * 0.85) * (1 - night);
      const lc = clamp01(sunE * 3.0);
      set3(D.lowColor, lerp(0.90, 1.0, lc), lerp(0.26, 0.66, lc), lerp(0.03, 0.12, lc));
      // Clouds: coverage window, enrichment gates, the lit model's colours.
      D.covLo.value = 0.50 - cloud * 0.42;
      const rich = Math.max(daytime, twilight);
      D.cloudRich.value = rich;
      D.defMix.value = clamp01(rich * 0.85 * U.cloudDef.value);
      D.bankThresh.value = 0.46 - cloud * 0.30 - twilight * 0.10;
      D.bankK.value = rich * (1 - overcast * 0.5);
      const sunBright = Math.max(sc.x, Math.max(sc.y, sc.z));
      const eff = lerp(sunBright, Math.min(sunBright, 0.55), overcast);
      const golden = 1 - sstep(0.0, 0.45, sunE);   // goldenC == golden (the same expression)
      D.topK.value = eff * 0.62 + 0.38;
      const tk = lerp(1.45, 2.6, golden);
      set3(D.topTint, sc.x * tk, sc.y * tk, sc.z * tk);
      D.topWarm.value = (1 - sunE) * (golden * 0.40 + 0.55) * (1 - overcast);
      const bk = eff * 0.44 + 0.24, bw = golden * 0.22 * (1 - overcast) * (twilight * 1.3 + 1.0), bo = overcast * 0.60;
      set3(D.cloudBot,
        lerp(0.26 * bk + sc.x * 0.9 * bw, 0.19, bo),
        lerp(0.27 * bk + sc.y * 0.42 * bw, 0.19, bo),
        lerp(0.34 * bk + sc.z * 0.5 * bw, 0.22, bo));
      D.silverK.value = (golden + 0.55) * (1 - overcast * 0.7);
      const sk = (twilight * 1.6 + 1.3) * U.cloudSilver.value;
      set3(D.silverCol, sc.x * sk, sc.y * sk, sc.z * sk);
      const wk = twilight * 0.30 * (1 - overcast * 0.6);
      set3(D.washCol, sc.x * wk, sc.y * wk, sc.z * wk);
      // Mie + the horizon glow in the sun's compass direction.
      // sunDir is the moon key at night: solar lobes must not follow it.
      const mieDamp = (1 - overcast * 0.85) * (1 - night);
      D.mieK.value = 0.22 * mieDamp * U.mieScatter.value;
      const hLen = Math.hypot(sd.x, sd.z);
      D.sunHLen.value = hLen;
      if (hLen > 0.05) D.sunHn.value.set(sd.x / hLen, sd.z / hLen); else D.sunHn.value.set(0, 0);
      const hk = 0.22 * hLen * mieDamp;
      set3(D.hGlowCol, sc.x * hk, sc.y * hk, sc.z * hk);
      // Corona, aureole and disc.
      // Disc and halo share an axis. Fade them to black at their respective
      // branch boundaries so the midpoint never swaps two visible discs.
      const cd = (1 - overcast * 0.92) * (1 - sstep(0, 0.5, night));
      D.moonFade.value = sstep(0.5, 1, night);
      D.coronaDamp.value = cd;
      const sw0 = lerp(sc.x, sc.x * 1.18, golden), sw1 = lerp(sc.y, sc.y * 0.52, golden), sw2 = lerp(sc.z, sc.z * 0.24, golden);   // locals: no per-frame array
      set3(D.sunWarm, sw0, sw1, sw2);
      D.aurExp.value = lerp(20.0, 8.0, golden);
      const ak = (golden * 0.55 + 0.55) * cd * U.coronaAureole.value;
      set3(D.aurCol, sw0 * ak, sw1 * ak, sw2 * ak);
      D.squash.value = lerp(1.0, lerp(1.0, 1.6, golden), U.sunSquash.value);
      D.discOut.value = lerp(0.018, 0.028, golden) * U.sunDiscSize.value;
      D.discIn.value = U.sunDiscSize.value * 0.006;
      set3(D.discCore, lerp(2.3, sw0 * 2.8, golden), lerp(2.2, sw1 * 2.8, golden), lerp(1.9, sw2 * 2.8, golden));
      // Star spawn window.
      D.starThresh.value = Math.min(0.9994, 1.0 - U.starDensity.value * (1.0 - 0.9968));
      if (A.on) atmoDerive(night, overcast, rich, fog);
    }
    // SKY ATMO's per-frame uniforms. The exposure march (SkyAtmo.exposure, ~50 exp) re-runs only when
    // the sun direction or the authored zenith moved; the painted solar lobes (Mie mix, compass glow,
    // aureole) step aside by the atmosphere weight, because the model already draws its own Mie lobe.
    let _atX = NaN, _atY = NaN, _atZ = NaN, _atR = NaN, _atG = NaN, _atB = NaN;
    function atmoDerive(night, overcast, rich, fog) {
      const sd = U.sunDir.value, ze = U.zenith.value;
      const w = (1 - night) * (1 - overcast) * (1 - fog);
      A.wT = w;
      A.w.value = L && L.ready && !L.dead ? w : 0;
      if (w > 0 && (sd.x !== _atX || sd.y !== _atY || sd.z !== _atZ || ze.x !== _atR || ze.y !== _atG || ze.z !== _atB)) {
        const sunMoved = sd.x !== _atX || sd.y !== _atY || sd.z !== _atZ;
        _atX = sd.x; _atY = sd.y; _atZ = sd.z; _atR = ze.x; _atG = ze.y; _atB = ze.z;
        const l = Math.hypot(sd.x, sd.y, sd.z) || 1, s = [sd.x / l, sd.y / l, sd.z / l];
        A.k.value = SkyAtmo.exposure(s, [ze.x, ze.y, ze.z]);
        // The LUT is keyed by the sun alone (k scales it in the fragment): only a sun move re-bakes it.
        if (sunMoved) {
          const az = SkyAtmo.lutAz(s);
          A.sun.value.set(s[0], s[1], s[2]); A.az.value.set(az[0], az[1]);
          if (L) L.dirty = true;
        }
      }
      const damp = 1 - 0.85 * w;
      D.mieK.value *= damp;
      D.hGlowCol.value.multiplyScalar(damp);
      D.aurCol.value.multiplyScalar(1 - 0.6 * w);
      // Self-shadow tap: the sun's compass direction on the cloud plane, longer for a low sun (a deck
      // ~0.05 cp thick seen along the sun ray), capped at 0.2 cp so the tap plus a drift offset (re-baked
      // at MARGIN/2 = 0.25) stays inside the cache window's 0.5 cp margin.
      const reach = Math.min(0.2, 0.05 / Math.max(sd.y, 0.25));
      A.shOff.value.set(D.sunHn.value.x * reach, D.sunHn.value.y * reach);
      A.shK.value = rich * (1 - overcast * 0.7) * (1 - night) * 0.75;
      A.silK.value = D.silverK.value * (1 - night) * 0.9;
    }

    /* THE CLOUD NOISE CACHE (TLX perf hunt E1).
     *
     * WHAT IS CACHED: the four raw FBM values of the cloud block, which are all
     * of its noise (16 of the 17 vnoise per day sky pixel; `az` stays):
     *   R f      = fbm(cp + drift1)          G billow = fbm((cp + drift1)*2.3 + c)
     *   B thick  = fbm((cp + drift2)*0.55 + thickOff)
     *   A bank   = fbm(cp*AB + bankDrift)    (AB = 0.16/0.42; equal to the per-
     *              pixel dir.xz/max(up,0.02)*0.16 wherever up >= 0.02)
     * Every uniform-dependent step after them (coverage window, cloudRich,
     * defMix, bank threshold, the lit colour, moon, lightning, city glow) stays
     * per pixel, so weather, time of day and a lightning flash need no re-bake.
     *
     * KEYED BY THE CLOUD PLANE, not by direction: texel (s, t) of an S x S
     * RGBA16F target holds the channels at cp_t = (screenUV*2-1)*W, baked with
     * the drift values of the moment (F.o*). Each channel's argument is
     * A_k*cp + o_k(time), so its value NOW is the baked texel at
     * cp + (o_k(now) - o_k(bake))/A_k: D.cD1 (f, billow), D.cD3 (thick), D.cDb
     * (bank), recomputed every update(). The look is never stale; only the
     * WINDOW ages. W = R + MARGIN + 2 texels, R = the cp radius of the lowest
     * cached elevation (up = U0). When an offset passes MARGIN/2 a re-bake
     * starts into the back target, N_BANDS row bands a frame, then the two
     * swap; past MARGIN (a time jump, a CLOUD SPEED edit, a new session) the
     * sky takes the per-pixel FBMs until the swap. Below U0 (the last 3.4 deg
     * above the horizon, where 1/up^2 packs the most noise per degree) the
     * sky is always per pixel.
     *
     * NUMBERS (scratch/skycache/sim.mjs: the cloud block in float64 against a
     * bilinear, fp16-quantised bake; 960x540, vfov 55, pitch -4, 4 yaws, ACES +
     * sRGB luma): S 768, U0 0.06 -> R 6.99, W 7.53, texel h 0.0196 cp. The
     * highest octave is billow's 4th, 2.3 * 2.02^3 = 18.95 cells per cp, so
     * 2.7 texels per noise cell. Day (cloud 0.44): 0.011 LSB mean |diff| over
     * the sky, max 0.8, signed mean -0.003. Night (0.22): 0.075 mean, max 1.8,
     * signed -0.013. 87.5 % of the sky pixels (up > 0.012) take the cache.
     * Drift compensation checked at dt 30 s, CLOUD SPEED 2.5 (0.065 mean).
     * Re-bake cadence: the bank offset grows fastest (3.7x drift1, 0.011 cp/s
     * at CLOUD SPEED 1), so MARGIN/2 = 0.25 cp comes every ~23 s (9 s at 2.5);
     * a re-bake is 768^2 texels x 16 vnoise over 16 frames (36,864 texels a
     * frame, ~7 % of one day 1080p sky frame's noise, for 16 frames). */
    function makeCache() {
      const S = (ctx.cacheSize | 0) > 0 ? ctx.cacheSize | 0 : 768, U0 = 0.06, MARGIN = 0.5, N_BANDS = 16;
      const AB = 0.16 / 0.42;
      const R = 0.42 * Math.sqrt(1 - U0 * U0) / U0;
      // cloudsVol (#7919 m8b): the slab's top sample is 0.54, outside the 0.42 window. Widen only
      // while the march is built. Off, reach is R and W is today's number.
      const reach = CLOUDS_VOL ? R * (VOL_MID + VOL_HALF) / VOL_MID : R;
      const W = (reach + MARGIN) * (1 + 4 / S);   // + 2 texels for the bilinear edge
      const mkRT = () => {
        const rt = new THREE.RenderTarget(S, S, {
          type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
          generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
          wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
        });
        rt.texture.colorSpace = THREE.NoColorSpace;
        rt.texture.name = "tlx-sky-cache";
        return rt;
      };
      // The bake's drift origins (read by the fill pass) and the band's rows.
      const F = { o1: v2(), o2: v2(), oT: v2(), ob: v2(), y0: uniform(-1.0), y1: uniform(1.0) };
      // The four channels at this texel's cp. sample(uv) returns the texel
      // written at screenUV == uv on both of three's backends (GLSL flips both
      // screenCoordinate and render-target uvs; WGSL flips neither).
      const fill = Fn(() => {
        const cpt = vec2(screenUV).mul(2.0).sub(1.0).mul(W).toVar();
        const q1 = cpt.add(F.o1).toVar();
        return vec4(fbm(q1), fbm(q1.mul(2.3).add(vec2(11.7, 4.3))),
          fbm(cpt.add(F.o2).mul(0.55).add(F.oT)), fbm(cpt.mul(AB).add(F.ob)));
      })();
      const mat = new THREE.MeshBasicNodeMaterial();
      mat.fragmentNode = fill;
      mat.vertexNode = vec4(positionGeometry.x, mix(F.y0, F.y1, positionGeometry.y), 0.0, 1.0);
      mat.depthTest = false; mat.depthWrite = false; mat.side = THREE.DoubleSide;
      mat.lights = false; mat.fog = false; mat.toneMapped = false; mat.transparent = false;
      mat.blending = THREE.NoBlending;
      mat.customProgramCacheKey = () => "tlx-sky-cache";
      const geo = new THREE.BufferGeometry();
      // One band: x -1..1, y 0..1 (the vertex node maps y onto [y0, y1]).
      geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
      const scene = new THREE.Scene();
      scene.add(mesh);
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const rts = [mkRT(), mkRT()];
      return { S, U0, MARGIN, N_BANDS, AB, W, F, mat, geo, scene, cam, rts, tex: texture(rts[0].texture),
        front: 0, valid: false, filling: false, band: 0, dead: false,
        fo1: [0, 0], fo2: [0, 0], foT: [0, 0], fob: [0, 0], fills: 0, bands: 0, maxOff: Infinity };
    }
    // The front bake's offsets for THIS update's drifts, and whether they fit.
    function cacheSync() {
      const d1 = D.drift1.value, d2 = D.drift2.value, to = D.thickOff.value, bd = D.bankDrift.value;
      const ax = d1.x - C.fo1[0], ay = d1.y - C.fo1[1];
      const tx = (d2.x - C.fo2[0]) + (to.x - C.foT[0]) / 0.55, ty = (d2.y - C.fo2[1]) + (to.y - C.foT[1]) / 0.55;
      const bx = (bd.x - C.fob[0]) / C.AB, by = (bd.y - C.fob[1]) / C.AB;
      D.cD1.value.set(ax, ay); D.cD3.value.set(tx, ty); D.cDb.value.set(bx, by);
      C.maxOff = Math.max(Math.abs(ax), Math.abs(ay), Math.abs(tx), Math.abs(ty), Math.abs(bx), Math.abs(by));
      D.cacheOn.value = C.valid && !C.dead && C.maxOff <= C.MARGIN ? 1 : 0;
    }
    /** Once a frame (tlx.js present, before the scene pass): bake one band of
     * the back target when a re-bake is due. A no-op with no cloud (the block
     * is skipped), with the cache off or after a failure. Leaves the
     * renderer's target, MRT and autoClear as it found them. */
    let cacheWarmPending = 0, cacheRetireOwed = false, cacheRetired = false;
    function retireCache() {
      if (!C || cacheRetired) return;
      C.dead = true; C.filling = false; D.cacheOn.value = 0;
      if (cacheWarmPending) { cacheRetireOwed = true; return; }
      cacheRetired = true; cacheRetireOwed = false;
      // C.tex stays bound in the sky fragment: point it at a 1x1 placeholder first so a
      // later bind cannot lazily re-create the disposed 768² RGBA16F target (tsl-gi own()).
      try {
        const ph = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
        ph.colorSpace = THREE.NoColorSpace; ph.needsUpdate = true;
        C.tex.value = ph; C.ph = ph;
      } catch (_) { /* dispose proceeds regardless */ }
      TLXUtil.safeDispose(...C.rts, C.geo, C.mat);   // each in its own try: retire the remaining resources too
    }
    /* SKY-VIEW LUT bake (#14257 S1): the whole W x H target in one draw (~21 k texels of the march,
     * against ~1 M sky pixels a 1080p frame), only when the sun moved and the dome is in use. Leaves the
     * renderer's target, MRT and autoClear as it found them. A throw retires the LUT: A.w stays 0 and
     * the painted dome is the whole answer, as on any tier below EXTREME. */
    function lutBake(renderer) {
      const t = renderer.getRenderTarget(), mrt = renderer.getMRT ? renderer.getMRT() : null, ac = renderer.autoClear;
      try {
        if (mrt) renderer.setMRT(null);
        renderer.autoClear = false;   // every texel is written
        renderer.setRenderTarget(L.rt);
        renderer.render(L.scene, L.cam);
      } finally {
        renderer.autoClear = ac;
        renderer.setRenderTarget(t);
        if (mrt) renderer.setMRT(mrt);
      }
      L.bakes++;
      // A bake before any real sun (the draw warm ahead of the first update) only builds the pipeline: it
      // stays not-ready and dirty, so a frame that skips cacheStep never shows an overhead-sun LUT.
      L.ready = L.ready || A.sunSet; L.dirty = !A.sunSet;
      A.azB.value.copy(A.az.value);
      A.w.value = L.ready ? A.wT : 0;
    }
    // typeof: tests/unit/tlx-hunt4b.test.mjs evaluates this stretch without the LUT's declaration.
    const lutOf = () => (typeof L !== "undefined" ? L : null);
    // Retire once, the cloud cache's way (retireCache): a closure flag, not a field on the LUT record.
    let lutRetired = false;
    function retireLut() {
      const L = lutOf();
      if (!L || lutRetired) return;
      lutRetired = true; L.dead = true; A.w.value = 0;
      try {   // the fragment keeps the tap bound: a 1x1 stand-in, so no bind re-creates the disposed target
        const ph = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
        ph.colorSpace = THREE.NoColorSpace; ph.needsUpdate = true;
        L.tex.value = ph; L.ph = ph;
      } catch (_) { /* dispose proceeds regardless */ }
      TLXUtil.safeDispose(L.rt, L.geo, L.mat);
    }
    function lutStep(renderer) {
      const L = lutOf();
      if (!L || L.dead || !renderer || !L.dirty || !(A.wT > 0)) return;
      try { lutBake(renderer); } catch (e) { retireLut(); throw e; }
    }
    // Once a frame before the scene pass (tlx.js skyCacheStep): the LUT, then one cloud-cache band. A LUT
    // failure is re-thrown after the cloud step so tlx.js logs it without losing that band.
    function cacheStep(renderer) {
      let lutErr = null;
      try { lutStep(renderer); } catch (e) { lutErr = e; }
      cloudStep(renderer);
      if (lutErr) throw lutErr;
    }
    function cloudStep(renderer) {
      if (!C || C.dead || !renderer || !(U.cloud.value > 0.001)) return;
      if (!C.filling) {
        if (C.valid && C.maxOff <= C.MARGIN * 0.5) return;
        C.F.o1.value.copy(D.drift1.value); C.F.o2.value.copy(D.drift2.value);
        C.F.oT.value.copy(D.thickOff.value); C.F.ob.value.copy(D.bankDrift.value);
        C.filling = true; C.band = 0;
      }
      const k = C.band, N = C.N_BANDS;
      C.F.y0.value = -1 + 2 * k / N; C.F.y1.value = -1 + 2 * (k + 1) / N;
      const t = renderer.getRenderTarget(), mrt = renderer.getMRT ? renderer.getMRT() : null, ac = renderer.autoClear;
      try {
        if (mrt) renderer.setMRT(null);
        renderer.autoClear = false;   // the other bands stay: no clear, loadOp "load"
        renderer.setRenderTarget(C.rts[1 - C.front]);
        renderer.render(C.scene, C.cam);
      } catch (e) {
        C.dead = true; C.filling = false; D.cacheOn.value = 0;
        throw e;
      } finally {
        try {
          renderer.autoClear = ac;
          renderer.setRenderTarget(t);
          if (mrt) renderer.setMRT(mrt);
        } finally { if (C.dead) retireCache(); }
      }
      C.bands++;
      if (++C.band < N) return;
      // Complete: swap, adopt the bake's origins, re-derive the lookup now —
      // this frame's scene pass already samples the new front.
      C.front = 1 - C.front; C.filling = false; C.valid = true; C.fills++;
      C.tex.value = C.rts[C.front].texture;
      const F = C.F;
      C.fo1[0] = F.o1.value.x; C.fo1[1] = F.o1.value.y; C.fo2[0] = F.o2.value.x; C.fo2[1] = F.o2.value.y;
      C.foT[0] = F.oT.value.x; C.foT[1] = F.oT.value.y; C.fob[0] = F.ob.value.x; C.fob[1] = F.ob.value.y;
      cacheSync();
    }
    /** The draw warm (tlx.js drawWarmStage): one zero-height band into the
     * back target, so the bake's pipeline is built by render(), keyed exactly
     * as cacheStep's. cacheWarm's compileAsync takes renderer.depth (true)
     * while render() takes the target's depthBuffer (false here), so on WebGPU
     * the compiled pipeline never matched: census 41021224706 built it
     * mid-race from cacheStep. y0 = y1 collapses the band: no texel changes.
     * Returns the number of draws (0 or 1). */
    function cacheDrawWarm(renderer) {
      // The sky-view LUT warms by baking for real (a whole-target draw; harmless, and it builds the pipeline).
      let lutN = 0;
      const L = lutOf();
      // A throw here leaves the LUT dirty: the next lutStep retries, and retires and reports it if it fails again.
      if (L && !L.dead && renderer) { try { lutBake(renderer); lutN = 1; } catch (_) { /* lutStep reports it */ } }
      if (!C || C.dead || !renderer) return C ? 0 : lutN;
      const t = renderer.getRenderTarget(), mrt = renderer.getMRT ? renderer.getMRT() : null, ac = renderer.autoClear;
      const y0 = C.F.y0.value, y1 = C.F.y1.value;
      try {
        if (mrt) renderer.setMRT(null);
        renderer.autoClear = false;
        C.F.y0.value = -1; C.F.y1.value = -1;
        renderer.setRenderTarget(C.rts[1 - C.front]);
        renderer.render(C.scene, C.cam);
        return 1;
      } catch (_) {
        return 0;   // cacheStep reports a real failure; the warm only loses its head start
      } finally {
        C.F.y0.value = y0; C.F.y1.value = y1;
        renderer.autoClear = ac;
        renderer.setRenderTarget(t);
        if (mrt) renderer.setMRT(mrt);
      }
    }
    /** The warm scopes its target/MRT too: optional-cache retirement must
     * happen after these references are released, including compile rejection. */
    async function cacheWarm(renderer) {
      if (!C || C.dead || !renderer || !renderer.compileAsync || cacheWarmPending) return;
      const target = C.rts[1 - C.front];
      const previousTarget = renderer.getRenderTarget();
      const previousMRT = renderer.getMRT ? renderer.getMRT() : null;
      cacheWarmPending++;
      try {
        if (renderer.setMRT) renderer.setMRT(null);
        renderer.setRenderTarget(target);
        await renderer.compileAsync(C.scene, C.cam);
      } finally {
        try {
          // A successor may have taken the renderer while compilation awaited.
          // Restore only the target this task still owns, never its successor.
          if (renderer.getRenderTarget() === target) {
            renderer.setRenderTarget(previousTarget);
            if (renderer.setMRT) renderer.setMRT(previousMRT);
          }
        } finally {
          cacheWarmPending--;
          if (cacheRetireOwed) retireCache();
        }
      }
    }
    function cacheState() {
      return C ? { size: C.S, u0: C.U0, on: D.cacheOn.value, valid: C.valid, filling: C.filling, band: C.band,
        fills: C.fills, bands: C.bands, maxOff: +C.maxOff.toFixed(4), dead: C.dead,
        // Scalars only: __tlx.skyState() is JSON-stringified by the census harness (a live Texture is circular, #7451).
        texIsPlaceholder: !!C.ph && C.tex.value === C.ph, texW: (C.tex.value && C.tex.value.image && C.tex.value.image.width) | 0 } : null;
    }
    function atmoState() {
      const L = lutOf();
      return L ? { w: L.W, h: L.H, ready: L.ready, dirty: L.dirty, dead: L.dead, bakes: L.bakes, weight: A.w.value,
        azB: [A.azB.value.x, A.azB.value.y] } : null;
    }
    function dispose() { retireCache(); retireLut(); const L = lutOf(); if (L && L.ph) TLXUtil.safeDispose(L.ph); }
    // A steady sky still animates clouds and dithering as the clock advances.
    function updateClock() {
      const cT = U.time.value * U.cloudSpeed.value;
      // Bake origins and cache compensation both consume D. Keep the phase here so that
      // the flat deck, volumetric slab and shadow projection see the same cloud field.
      const style = W && W.style;
      if (style) {
        const x = cT * style.windX, z = cT * style.windZ;
        D.drift1.value.set(x + style.offsetX, z + style.offsetZ);
        // Retain the original ~32 degree shear between coverage and cloud thickness.
        D.drift2.value.set(style.offsetX + 0.806 * x - 0.505 * z, style.offsetZ + 0.505 * x + 0.806 * z);
        D.bankDrift.value.set(x * 1.4 + style.offsetX, z * 1.4 + style.offsetZ);
      } else {
        D.drift1.value.set(cT * 0.0028, cT * 0.0011);
        D.drift2.value.set(cT * 0.0017, cT * 0.0023);
        D.bankDrift.value.set(cT * 0.0028 * 1.4, cT * 0.0011 * 1.4);
      }
      D.thickOff.value.set(cT * 0.00035 + 3.1, 1.7);
      // Match the GPU's float32 time step.
      const step60 = Math.floor(Math.fround(Math.fround(U.time.value) * 60.0));
      D.dthOff.value = (step60 - 64 * Math.floor(step60 / 64)) * 5.588238;   // GLSL mod(): never negative
      if (C) cacheSync();
    }
    derive();
    updateClock();

    /** drawSky(frameSky) -> uniform values. Field names + defaults mirror the
     * js/render/glx/glx.js upload exactly (each frameSky field maps to the same-
     * named uniform; stars can be a boolean or an eased night fraction). Takes whatever
     * invViewProj the frame carries — the env-probe pass (M9) swaps it. */
    function update(sky) {
      if (!sky) return;
      if (sky.invViewProj) U.invViewProj.value.fromArray(sky.invViewProj);
      // Compare the final colours so a stable regional palette leaves the
      // solar LUT cached. Mirror and env faces use exactly the same inputs.
      const air = W ? sky.weatherStyle : null;
      s3(U.zenith, sky.zenith, true, air?.highR, air?.highG, air?.highB);
      s3(U.horizon, sky.horizon, true, air?.lowR, air?.lowG, air?.lowB);
      s3(U.sunDir, sky.sunDir);
      s3(U.sunColor, sky.sunColor);
      s1(U.stars, clamp01(+sky.stars || 0), 0);
      s1(U.cloud, sky.cloud, 0);
      U.time.value = sky.time !== undefined ? sky.time : 0;
      // Only controls read by derive() invalidate its lighting colors and factors.
      U.moon.value = sky.moon !== undefined ? sky.moon : 0;
      s3(U.cityGlow, sky.cityGlow || NO_GLOW, false, air?.lowR, air?.lowG, air?.lowB);
      U.starBright.value = sky.starBright !== undefined ? sky.starBright : 1;
      U.cloudSpeed.value = sky.cloudSpeed !== undefined ? sky.cloudSpeed : 1;
      U.skyGrad.value = sky.skyGrad !== undefined ? sky.skyGrad : 0.35;
      s1(U.starDensity, sky.starDensity, 1);
      U.daySkyBlue.value = sky.daySkyBlue !== undefined ? sky.daySkyBlue : 1;
      s1(U.mieScatter, sky.mieScatter, 1);
      s1(U.cloudSilver, sky.cloudSilver, 1);
      s1(U.coronaAureole, sky.coronaAureole, 1);
      s1(U.sunDiscSize, skySize(sky.sunDiscSize), 1);
      // Equal cloud amounts can be a clearing shower or an unbroken sheet.
      // Carry both blend weights through the fade, including the clock-only
      // path. Respect a lowered cloud slider and reset when the profile leaves.
      const deck = sstep(0.04, 0.50, U.cloud.value);
      // The billow octave sleeps at night. Higher definition opens more
      // wet gaps and softens the sheet's fill, exposing the deck beneath.
      // At the slider extremes gap × 0.90 and sheet × 0.78 both stay below 1.
      const detail = clamp01(+(sky.stars || 0)) * (Math.min(1.2, Math.max(0, sky.cloudDef ?? 1)) - 1);
      D.deckShape.value.set(deck * clamp01(sky.dampAir || 0) * (1 + 0.50 * detail),
        deck * clamp01(sky.stratus || 0) * (1 - 0.25 * detail));
      U.starSize.value = skySize(sky.starSize);
      U.starTwinkle.value = sky.starTwinkle !== undefined ? sky.starTwinkle : 1;
      U.moonDiscSize.value = skySize(sky.moonDiscSize);
      U.moonHalo.value = sky.moonHalo !== undefined ? sky.moonHalo : 1;
      s1(U.fogBank, clamp01(+sky.fogBank || 0), 0);
      U.sunCorona.value = sky.sunCorona !== undefined ? sky.sunCorona : 1;
      s1(U.sunSquash, sky.sunSquash, 1);
      U.cityGlowReach.value = sky.cityGlowReach !== undefined ? sky.cityGlowReach : 1;
      s1(U.cloudDef, sky.cloudDef, 1);
      U.lightning.value = sky.lightning !== undefined ? sky.lightning : 0;
      if (W) {
        const style = W.style = sky.weatherStyle || null;
        W.bearing.value.set(style ? style.bearingX : 0, style ? style.bearingZ : 0);
        W.rainDir.value.set(style ? (style.curtainX ?? style.bearingX) : 0, style ? (style.curtainZ ?? style.bearingZ) : 0);
        W.downpour.value = style?.downpour ?? 0;
        W.front.value = style ? style.front : 0;
        W.curtain.value = style ? style.curtain : 0;
        W.glow.value = style ? style.glow : 0;
        W.form.value = style ? style.form : 0;
        // Angular cell count, convective height, airborne dust and moisture. An
        // absent regional profile leaves this layer off, even after a track swap.
        W.bank.value.set(style?.stretch ? 3 / Math.sqrt(style.stretch) : 0, style?.tower ?? 0, style?.dust ?? 0, style?.humidity ?? 0);
        W.deckSky.value.set(style?.highR ?? 1, style?.highG ?? 1, style?.highB ?? 1);
        W.deckBase.value.set(style?.lowR ?? 1, style?.lowG ?? 1, style?.lowB ?? 1);
        W.tint.value.set(style?.tintR ?? 1, style?.tintG ?? 1, style?.tintB ?? 1);
      }
      updateClock();
      A.sunSet = true;   // a real frame sun: the factory's derive() ran on the default one
      if (lightingChanged) { derive(); lightingChanged = false; }
      // Fog and regional air can change without invalidating solar lighting.
      // Keep layer weights on the CPU and clear all four on an unstyled view.
      if (W) {
        // The same broken-cover envelope feeds the aerial shafts. A live
        // profile can change while the light itself is held (e.g. a front).
        const air = W.bank.value;
        const visible = (1 - D.nightSky.value) * (1 - (sky.fogBank ?? 0)) * (1 - (sky.stormFront ?? 0));
        const dry = visible * (1 - (sky.rainBand ?? 0)) * (1 - (sky.dampAir ?? 0));
        const sunY = U.sunDir.value.y;
        optics.value.set(
          dry * sstep(0.62, 0.96, air.z) * (0.32 + 0.68 * (sky.stratus ?? 0)),
          dry * sstep(0.43, 0.95, W.style?.relief ?? 0) * sstep(0.55, 0.9, air.w) * D.defMix.value
            * sstep(0.02, 0.25, U.cloud.value) * (1 - D.overcast.value),
          W.curtain.value > 0 ? visible * D.coronaDamp.value * sstep(0.015, 0.11, sunY) * (1 - sstep(0.5, 0.67, sunY)) : 0);
        const open = clamp01(W.style?.shaft ?? 0) * D.defMix.value * (1 - (W.front.value ?? 0)) * (1 - 0.86 * (sky.fogBank ?? 0));
        sunBreak.value.set(open * (0.46 + 0.48 * W.bank.value.y), open * (0.14 + 0.26 * D.twilight.value));
        if (W.bank.value.x > 0) {
          const air = W.bank.value, clear = (1 - D.overcast.value) * (1 - clamp01(sky.fogBank || 0));
          const high = sstep(0, 0.22, U.cloud.value) * D.cloudRich.value * clear * clamp01(U.cloudDef.value);
          W.layers.value.set(0.085 + 0.065 * air.w + 0.04 * air.z,
            clear * D.twilight.value * (0.88 - 0.30 * air.z),
            clear * clamp01(+(sky.stars || 0)) * (0.20 + 0.21 * W.glow.value),
            high * (0.34 + 0.18 * air.w - 0.16 * air.z));
        } else W.layers.value.set(0, 0, 0, 0);
      }
    }

    /* SKY ATMO: the TSL twin of SkyAtmo.scatter (top of this file), built only when ATMO is on. One
     * layouted function: AT.N view samples, each with an AT.NL-step march to the sun (48 exp pairs a
     * LUT texel, desktop EXTREME only: makeLut bakes it, the sky fragment never runs it). Heights clamp
     * at 0, so a sun below the horizon marches through the ground at full density and the sample goes
     * dark: the planet's shadow, with no branch. */
    const atmoFn = ATMO ? Fn(([dIn, sIn]) => {
      const d = vec3(dIn).toVar(), s = vec3(sIn).toVar();
      const oy = float(AT.R + AT.H0);
      const b = oy.mul(d.y).toVar();
      const tMax = b.negate().add(sqrt(max(b.mul(b).sub((AT.R + AT.H0) * (AT.R + AT.H0) - AT.RT * AT.RT), 0.0)));
      const tM = tMax.toVar();
      const bR = vec3(AT.BR[0], AT.BR[1], AT.BR[2]);
      const BMe = AT.BM * AT.MEXT;
      const sumR = vec3(0.0).toVar(), sumM = vec3(0.0).toVar(), tv = vec3(1.0).toVar();
      Loop({ start: int(0), end: int(AT.N), type: "int", condition: "<" }, ({ i }) => {
        // Quadratic segments, exact per-segment in-scatter: SkyAtmo.scatter, line for line.
        const a = float(i).div(AT.N), b1 = float(i).add(1.0).div(AT.N);
        const t0 = tM.mul(a).mul(a), t1 = tM.mul(b1).mul(b1);
        const ds = t1.sub(t0).toVar(), t = t0.add(t1).mul(0.5).toVar();
        const p = vec3(d.x.mul(t), d.y.mul(t).add(oy), d.z.mul(t)).toVar();
        const h = max(length(p).sub(AT.R), 0.0).toVar();
        const rr = exp(h.mul(-1 / AT.HR)).toVar(), rm = exp(h.mul(-1 / AT.HM)).toVar();
        const lb = dot(p, s).toVar();
        const lt = lb.negate().add(sqrt(max(lb.mul(lb).sub(dot(p, p).sub(AT.RT * AT.RT)), 0.0)));
        const lt2 = lt.toVar();
        const lR = float(0.0).toVar(), lM = float(0.0).toVar();
        Loop({ start: int(0), end: int(AT.NL), type: "int", condition: "<" }, ({ i: j }) => {
          const la = float(j).div(AT.NL), lb1 = float(j).add(1.0).div(AT.NL);
          const l0 = lt2.mul(la).mul(la), l1 = lt2.mul(lb1).mul(lb1);
          const lds = l1.sub(l0).toVar();
          const lh = max(length(p.add(s.mul(l0.add(l1).mul(0.5)))).sub(AT.R), 0.0).toVar();
          lR.addAssign(exp(lh.mul(-1 / AT.HR)).mul(lds));
          lM.addAssign(exp(lh.mul(-1 / AT.HM)).mul(lds));
        });
        const st = bR.mul(rr).add(rm.mul(BMe)).toVar();
        const seg = exp(st.mul(ds).negate()).toVar();
        const w = tv.mul(exp(bR.mul(lR).add(lM.mul(BMe)).negate())).mul(seg.oneMinus()).div(max(st, vec3(1e-9))).toVar();
        sumR.addAssign(w.mul(rr)); sumM.addAssign(w.mul(rm));
        tv.mulAssign(seg);
      });
      const mu = dot(d, s).toVar();
      const g = AT.G, g2 = g * g;
      const pR = mu.mul(mu).add(1.0).mul(3 / (16 * Math.PI));
      const pM = mu.mul(mu).add(1.0).mul(3 / (8 * Math.PI) * (1 - g2) / (2 + g2))
        .div(pow(max(mu.mul(-2 * g).add(1 + g2), 1e-4), 1.5));
      return sumR.mul(bR).mul(pR).add(sumM.mul(AT.BM).mul(pM)).mul(AT.SUN);
    }).setLayout({ name: "apexSkyAtmo", type: "vec3", inputs: [{ name: "dIn", type: "vec3" }, { name: "sIn", type: "vec3" }] }) : null;

    /* THE SKY-VIEW LUT (#14257 S1; mapping and bound: LUT at the top of this file). atmoFn runs only in
     * this bake material, once per texel per sun move; the sky fragment takes one bilinear tap. */
    function makeLut() {
      const { W, H, UP0 } = LUT;
      const rt = new THREE.RenderTarget(W, H, {
        type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
        generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
        wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
      });
      rt.texture.colorSpace = THREE.NoColorSpace;
      rt.texture.name = "tlx-sky-atmo-lut";
      // Texel centres on u, v = 0 and 1 (lutDir); screenUV addresses the target as sample() reads it.
      const fill = Fn(() => {
        const q = clamp(vec2(screenUV).sub(vec2(0.5 / W, 0.5 / H)).div(vec2(1 - 1 / W, 1 - 1 / H)), 0.0, 1.0).toVar();
        const up = max(sin(q.y.mul(q.y).mul(Math.PI / 2)), UP0).toVar();
        const r = sqrt(max(up.mul(up).oneMinus(), 0.0));
        const c = cos(q.x.mul(Math.PI)).toVar(), s = sin(q.x.mul(Math.PI)).toVar();
        const d = vec3(r.mul(c.mul(A.az.x).sub(s.mul(A.az.y))), up, r.mul(c.mul(A.az.y).add(s.mul(A.az.x))));
        return vec4(atmoFn(d, A.sun), 1.0);
      })();
      const mat = new THREE.MeshBasicNodeMaterial();
      mat.fragmentNode = fill;
      mat.vertexNode = vec4(positionGeometry.x, positionGeometry.y, 0.0, 1.0);
      mat.depthTest = false; mat.depthWrite = false; mat.side = THREE.DoubleSide;
      mat.lights = false; mat.fog = false; mat.toneMapped = false; mat.transparent = false;
      mat.blending = THREE.NoBlending;
      mat.customProgramCacheKey = () => "tlx-sky-atmo-lut";
      const geo = new THREE.BufferGeometry();   // one clip-space triangle over the whole target
      geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
      const scene = new THREE.Scene();
      scene.add(mesh);
      return { W, H, rt, mat, geo, scene, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), tex: texture(rt.texture),
        ready: false, dirty: true, dead: false, bakes: 0, ph: null };
    }
    L = ATMO ? makeLut() : null;

    /* APEX cloudsVol (#7919 m8a march, m8b light). One layouted march, built only when CLOUDS_VOL is
     * on. Seven samples of today's coverage field through a slab whose middle sample is today's plane
     * (scale 0.42). Each step takes its own thickness and a sunward Beer shadow, from the cloud cache
     * when the window holds (the bake is widened to the slab) and from fbm on a miss. rgb is the
     * density-weighted light; a is the column average. The caller floors that average with today's
     * coverage so the horizon bank stays, and keeps the flat grade for the bank. */
    const cloudVol = CLOUDS_VOL ? Fn(([dirIn, upIn, sdIn]) => {
      const dir = vec3(dirIn).toVar(), up = max(float(upIn), 0.012).toVar();
      const sd = max(float(sdIn), 0.0);
      const fade = smoothstep(0.013, 0.05, up);
      const acc = float(0.0).toVar(), col = vec3(0.0).toVar();
      const sl = pow(sd, 2.0);
      const silver = pow(sd, 6.0).toVar();   // loop-invariant: hoisted out of the step loop (#10301 m3)
      const cloudTop = mix(vec3(0.58, 0.62, 0.70), vec3(1.0, 0.97, 0.91), sl).mul(D.topK).toVar();
      cloudTop.assign(mix(cloudTop, cloudTop.mul(D.topTint), sl.mul(D.topWarm)));
      cloudTop.assign(mix(cloudTop, vec3(0.62, 0.63, 0.65), D.overcast.mul(0.65)));
      const useC = C ? D.cacheOn.greaterThan(0.5).and(up.greaterThanEqual(C.U0)).toVar() : null;
      const tapAt = C ? (p) => C.tex.sample(p.mul(0.5 / C.W).add(0.5)).level(float(0.0)) : null;
      Loop({ start: int(0), end: int(VOL_N), type: "int", condition: "<" }, ({ i }) => {
        const t = float(i).div(VOL_N - 1);
        const h = float(VOL_MID).add(float(VOL_HALF).mul(t.mul(2.0).sub(1.0)));
        const cpH = dir.xz.div(up).mul(h).toVar();
        const q1 = cpH.add(D.drift1);
        const sunOff = D.sunHn.mul(0.08);
        const f = float(0.0).toVar(), billow = float(0.0).toVar();
        const thickN = float(0.0).toVar(), fS = float(0.0).toVar();
        if (C) {
          If(useC, () => {
            const t1 = tapAt(cpH.add(D.cD1)).toVar();
            f.assign(t1.x); billow.assign(t1.y);
            thickN.assign(tapAt(cpH.add(D.cD3)).z);
            fS.assign(tapAt(cpH.add(D.cD1).add(sunOff)).x);
          }).Else(() => {
            f.assign(fbm(q1));
            billow.assign(fbm(q1.mul(2.3).add(vec2(11.7, 4.3))));
            thickN.assign(fbm(cpH.add(D.drift2).mul(0.55).add(D.thickOff)));
            fS.assign(fbm(q1.add(sunOff)));
          });
        } else {
          f.assign(fbm(q1));
          billow.assign(fbm(q1.mul(2.3).add(vec2(11.7, 4.3))));
          thickN.assign(fbm(cpH.add(D.drift2).mul(0.55).add(D.thickOff)));
          fS.assign(fbm(q1.add(sunOff)));
        }
        const dens = smoothstep(D.covLo, 0.84, f).mul(fade).toVar();
        const defined = smoothstep(0.42, 0.80, f.mul(0.6).add(billow.mul(0.45))).mul(fade);
        dens.assign(mix(dens, max(dens, defined), D.defMix));
        dens.assign(mix(dens, smoothstep(0.18, 0.82, dens), D.cloudRich.mul(0.5)));
        const thick = clamp(thickN.mul(2.0).sub(0.55), 0.0, 1.0);
        const sh = exp(smoothstep(D.covLo, 0.84, fS).mul(-2.2)).mul(0.6).add(0.4);
        const capf = clamp(thick.oneMinus().mul(0.75).add(0.18), 0.0, 1.0);
        const stepLit = mix(D.cloudBot, cloudTop, capf).mul(mix(0.78, 1.12, t)).mul(sh).toVar();
        stepLit.addAssign(D.silverCol.mul(silver.mul(thick.oneMinus()).mul(D.silverK)));
        stepLit.mulAssign(mix(D.daytime.mul(0.65).add(0.35), float(1.0), D.nightSky));
        col.addAssign(stepLit.mul(dens));
        acc.addAssign(dens);
      });
      return vec4(col.div(max(acc, 0.001)), acc.div(VOL_N));
    }).setLayout({
      name: "apexSkyCloudVol", type: "vec4",
      inputs: [{ name: "dirIn", type: "vec3" }, { name: "upIn", type: "float" }, { name: "sdIn", type: "float" }],
    }) : null;

    /* the fragment (SKY_VS ray math + SKY_FS in js/render/glx/shaders/glsl-sky.js) */
    const node = Fn(() => {
      // ANCHORS: screenUV + the whole ray chain, unconditional
      // Fixed targets: the scene is drawn into a top-left sub-rect of its target,
      // so the 0..1 image uv is the fragment over the LOGICAL scene size (VP).
      const suv = vec2(imageUV).toVar();
      // NDC: screenUV is top-left origin -> flip y (SKY_VS's p covers -1..1).
      const p = vec2(suv.x.mul(2.0).sub(1.0), float(1.0).sub(suv.y).mul(2.0).sub(1.0)).toVar();
      // SKY_VS: unproject both z planes through uInvViewProj, dir = far - near.
      const a4 = U.invViewProj.mul(vec4(p, -1.0, 1.0)).toVar();
      const b4 = U.invViewProj.mul(vec4(p, 1.0, 1.0)).toVar();
      const dir = normalize(b4.xyz.div(b4.w).sub(a4.xyz.div(a4.w))).toVar();

      const up = dir.y.toVar();
      const sd = max(dot(dir, U.sunDir), 0.0).toVar();

      // Sun-elevation factor: 0 = sun on/below horizon, 1 = overhead noon.
      // All five gates are derive()d uniforms (SKY_FS spells them per pixel).
      const sunE = D.sunE;
      // Bright-DAY gate (sun well up, ~25°+) + TWILIGHT gate (dawn/dusk).
      // NIGHT gate: at night uSunDir points HIGH (it doubles as the moon key
      // light) which reads as midday to sunE — derive() zeroes the sun-driven
      // day/twilight ENRICHMENTS so no daytime sun/cumulus paint among the stars.
      const daytime = D.daytime, twilight = D.twilight, nightSky = D.nightSky;
      // Overcast factor: grey-shift + corona damping under heavy cloud.
      const overcast = D.overcast;

      // --- Sky gradient ---
      const c = vec3(0.0).toVar();
      const paint = () => {
      If(up.greaterThanEqual(0.0), () => {
        // Under heavy overcast, flatten zenith/horizon toward a uniform grey.
        // NIGHT-GATED, like daytime/twilight above: this target is a DAYLIGHT
        // overcast ceiling, and overcast was the one cloud term the nightSky gate
        // never covered — a night+rain sky painted a pale grey lid ~20x the
        // authored zenith. One common target at night so it stays a FLATTEN.
        // Mirrors js/render/glx/shaders/glsl-sky.js (zenithO / horizonO: derive()).
        const zenithO = D.zenithO, horizonO = D.horizonO;
        // SKY GRADIENT knob (def 0.35 = as-shipped).
        c.assign(mix(horizonO, zenithO, pow(up, U.skyGrad)));
        // Day gradient LIFE: deep saturated-blue low/mid band + faint
        // azimuthal variation. Day-only, faded under overcast.
        // GATED ON daytime (GLX SKY_FS): the atan + vnoise below are
        // multiplied by daytime, which is 0 on every night frame and
        // every dawn/dusk frame with the sun under ~14.5°.
        If(daytime.greaterThan(0.0), () => {
          const bandLM = smoothstep(0.06, 0.55, up).oneMinus().mul(smoothstep(0.0, 0.06, up));
          const deepBlue = vec3(0.10, 0.30, 0.72);
          c.assign(mix(c, mix(c, deepBlue, 0.30),
            clamp(D.dayClear.mul(bandLM).mul(U.daySkyBlue), 0.0, 1.0)));
          // Exact-zero gate (GLX SKY_FS hunt 2 G3, WGX): 1 - smoothstep(0, 0.5, up)
          // is exactly 0 once up >= 0.5, so the atan + vnoise multiply c by 1.0.
          // The 0.51 margin keeps the gate clear of a GPU divide at the edge (#5777 R11).
          If(up.lessThan(0.51), () => {
            const az = vnoise(vec2(atan(dir.z, dir.x).mul(2.2), up.mul(6.0))).sub(0.5);
            c.mulAssign(az.mul(0.05).mul(D.dayClear)
              .mul(smoothstep(0.0, 0.5, up).oneMinus()).add(1.0));
          });
        });
        // Golden-hour + low-sun band: both amounts are 0 when sunE >= 0.72
        // (GLX SKY_FS). A low moon key must never activate sunset bands.
        If(D.nightSky.lessThan(1.0).and(sunE.lessThan(0.72)), () => {
        // Golden-hour: warm overlay near the horizon when the sun is low.
        const goldenAmt = D.goldenK.mul(smoothstep(0.0, 0.32, up).oneMinus());
        const goldenColor = D.goldenColor;
        c.assign(mix(c, c.mul(0.45).add(goldenColor.mul(0.55)), goldenAmt.mul(0.80)));
        // Low-sun horizon band: extra warm band just above the horizon.
        const lowBand = D.lowK.mul(smoothstep(0.0, 0.18, up).oneMinus())
          .mul(smoothstep(0.01, 0.06, up));
        const lowColor = D.lowColor;
        c.assign(mix(c, lowColor, lowBand.mul(0.70)));
        });
      }).Else(() => {
        // Below the horizon: dark earth tone blended from the horizon colour.
        const gnd = clamp(up.negate().mul(5.0), 0.0, 1.0);
        c.assign(mix(U.horizon.mul(0.85), vec3(0.035, 0.030, 0.022), gnd.mul(gnd)));
      });
      };
      // #14445: at A.w 1 the dome below replaces every painted pixel, so skip the painting (a uniform branch).
      if (ATMO) If(A.w.lessThan(1.0), paint); else paint();
      // SKY ATMO: the physical dome replaces the painted gradient by A.w (0 at night and under full
      // overcast, where the painted path above stays the whole answer). Below the horizon the earth
      // blends from the model's horizon (ray clamped to up = 0) so the seam matches the dome above it.
      if (ATMO) {
        If(A.w.greaterThan(0.0), () => {
          // One tap of the sky-view LUT (#14257 S1; SkyAtmo.lutCoord is the CPU twin of this mapping).
          const ad = normalize(vec3(dir.x, max(up, LUT.UP0), dir.z)).toVar();
          const cr = abs(ad.x.mul(A.azB.y).sub(ad.z.mul(A.azB.x)));
          const dt = ad.x.mul(A.azB.x).add(ad.z.mul(A.azB.y));
          const lq = vec2(atan(cr, dt.add(1e-7)).div(Math.PI), sqrt(asin(min(ad.y, 1.0)).div(Math.PI / 2)));
          const luv = lq.mul(vec2(1 - 1 / LUT.W, 1 - 1 / LUT.H)).add(vec2(0.5 / LUT.W, 0.5 / LUT.H));
          const phys = min(L.tex.sample(luv).level(float(0.0)).xyz.mul(A.k), vec3(8.0)).toVar();
          If(up.greaterThanEqual(0.0), () => {
            c.assign(mix(c, phys, A.w));
          }).Else(() => {
            const gnd = clamp(up.negate().mul(5.0), 0.0, 1.0);
            c.assign(mix(c, mix(phys.mul(0.85), vec3(0.035, 0.030, 0.022), gnd.mul(gnd)), A.w));
          });
        });
      }

      // Low sun through aerosols. Tie the colour to the authored sky and sun,
      // and keep the bright lobe off the moon key. Works over the physical LUT too.
      if (W) If(up.greaterThan(0.0).and(up.lessThan(0.54)), () => {
        const haze = smoothstep(0.0, 0.54, up).oneMinus().mul(smoothstep(0.0, 0.045, up)).toVar();
        const scatter = W.bank.z.mul(0.57).add(W.bank.w.mul(0.28)).mul(haze).toVar();
        c.mulAssign(mix(vec3(1.0), W.tint, haze.mul(0.72)));
        const sunward = sd.mul(sd).mul(D.coronaDamp).mul(U.mieScatter);
        c.addAssign(U.sunColor.mul(W.tint).mul(scatter).mul(sunward).mul(twilight.mul(0.36).add(0.16)));
      });

      // Earth shadow and the rose anti-twilight arch opposite the sun.
      // No longitude seam. Anchor the low edge to the fog horizon and let
      // the higher, sun-facing sky keep its original radiance.
      if (W) {
        If(W.layers.y.greaterThan(0.001).and(up.greaterThan(0)).and(up.lessThan(0.55)), () => {
          const away = smoothstep(-0.12, 0.92, dot(dir.xz, D.sunHn).negate()).mul(W.layers.y);
          const h = up.div(max(W.layers.x, 0.05)).toVar();
          const shade = smoothstep(0.0, 0.32, h).mul(smoothstep(0.5, 1.24, h).oneMinus());
          const arch = smoothstep(0.67, 1.25, h).mul(smoothstep(1.25, 2.70, h).oneMinus());
          c.assign(mix(c, D.zenithO, shade.mul(away).mul(0.83)));
          const rose = mix(D.zenithO, D.horizonO, vec3(0.94, 0.45, 0.53));
          c.assign(mix(c, rose, arch.mul(away).mul(0.82)));
        });
        // Nightfall darkens gaps above the lamp dome. Preserve the horizon,
        // stars, moon, city glow and all cloud / lightning contributions.
        If(W.layers.z.greaterThan(0.001), () => {
          const height = smoothstep(0.035, W.layers.x.add(0.32), up);
          c.mulAssign(height.mul(W.layers.z).oneMinus());
        });
      }

      // --- Procedural cloud layer ---
      // A world-space lobe (no atan seam or zenith divide). A flash only narrows the
      // existing seeded strike: no extra pulses or energy when flashes are disabled.
      const along = W ? dot(dir.xz, W.bearing).toVar() : null;
      const sector = W ? smoothstep(-0.35, 0.94, along).toVar() : null;
      const flash = W ? U.lightning.mul(mix(1.0, smoothstep(0.38, 0.97, along).mul(0.9).add(0.1), W.front)).toVar() : U.lightning;
      // Coverage/thickness along this ray, hoisted for the city-glow cloud
      // pickup + star occlusion below.
      const cityCov = float(0.0).toVar();
      const cityThick = float(0.0).toVar();
      If(U.cloud.greaterThan(0.001).and(up.greaterThan(0.012)), () => {
        const cp = dir.xz.div(up).mul(0.42);
        // Two independent slow drift vectors; CLOUD SPEED scales the rate
        // (time * cloudSpeed, derive()); evolution warps the second octave.
        const cp1 = cp.add(D.drift1).toVar();
        const cp2 = cp.add(D.drift2);
        // E1 (C): the four FBMs from the cache above U0 while its window holds
        // (D.cacheOn), else per pixel exactly as before. Without C the graph is
        // the pre-cache one, node for node.
        const cpv = C ? cp.toVar() : null;
        const useC = C ? D.cacheOn.greaterThan(0.5).and(up.greaterThanEqual(C.U0)).toVar() : null;
        const tap = C ? (off) => C.tex.sample(cpv.add(off).mul(0.5 / C.W).add(0.5)).level(float(0.0)) : null;
        const f = C ? float(0.0).toVar() : fbm(cp1).toVar();
        const billowN = C ? float(0.0).toVar() : null;
        const thickN = C ? float(0.0).toVar() : null;
        if (C) {
          If(useC, () => {
            const t1 = tap(D.cD1).toVar();
            f.assign(t1.x);
            billowN.assign(t1.y);
            thickN.assign(tap(D.cD3).z);
          }).Else(() => {
            f.assign(fbm(cp1));
          });
        }
        // Base coverage; fade in just above the horizon.
        const cov = smoothstep(D.covLo, 0.84, f)
          .mul(smoothstep(0.013, 0.05, up)).toVar();
        // Cloudscape enrichments — bright DAY *and* TWILIGHT; night untouched.
        const cirrus = W ? float(0).toVar() : null;
        const cloudRich = D.cloudRich;
        const rift = W ? float(0.0).toVar() : null;
        If(cloudRich.greaterThan(0.001), () => {
          // Billow: higher-frequency octave carves lumpy cumulus definition.
          if (C) If(useC.not(), () => { billowN.assign(fbm(cp1.mul(2.3).add(vec2(11.7, 4.3)))); });
          const billow = C ? billowN : fbm(cp1.mul(2.3).add(vec2(11.7, 4.3))).toVar();
          // Filaments high above the deck. Shear the two existing noise
          // samples around the circuit bearing, with no extra noise or LUT
          // reads. Drift and softening use the same clock as the low deck.
          if (W) If(W.layers.w.greaterThan(0.001).and(up.greaterThan(0.105)), () => {
            const shear = along.mul(0.13).add(up).add(f.sub(0.45).mul(0.17));
            const phase = shear.mul(5.3).add(D.drift2.x.mul(0.39)).add(billow.mul(0.38));
            const gap = abs(fract(phase).sub(0.5));
            const thread = smoothstep(0.02, 0.27, gap).oneMinus();
            const patch = smoothstep(0.30, 0.65, billow).mul(smoothstep(0.105, 0.29, up));
            cirrus.assign(thread.mul(patch).mul(W.layers.w));
            const ice = mix(D.topTint.mul(0.48), D.horizonO, sd.mul(0.35).oneMinus().mul(0.60));
            c.assign(mix(c, ice, cirrus));
          });
          const defined = smoothstep(0.42, 0.80, f.mul(0.6).add(billow.mul(0.45)))
            .mul(smoothstep(0.013, 0.05, up));
          // CLOUD DEFINITION knob (0.85 = as-shipped blend).
          cov.assign(mix(cov, max(cov, defined), D.defMix));
          // Broad breaks in flat sheets fragment into finer gaps in towering
          // clouds. The two scales share the deck wind clock and its cache
          // compensation, without a third noise sample or timer.
          if (W) If(sunBreak.x.greaterThan(0.001), () => {
            const density = mix(f, billow, W.bank.y.mul(0.42).add(0.11));
            const gap = smoothstep(0.29, 0.61, density).oneMinus();
            const lee = sector.mul(0.52).oneMinus().mul(smoothstep(0.05, 0.17, up));
            rift.assign(gap.mul(lee));
          });
          // Horizon cloud-bank on the compressed *0.16 plane, banded ~1-9°.
          // The upper fade reaches zero at 0.26. Skip the four-octave noise or
          // the explicit-LOD cache tap above it; coverage is already nonnegative.
          If(up.lessThan(0.26), () => {
            const bp = dir.xz.div(max(up, 0.02)).mul(0.16).add(D.bankDrift);
            const bankN = C ? float(0.0).toVar() : fbm(bp);
            if (C) If(useC, () => { bankN.assign(tap(D.cDb).w); }).Else(() => { bankN.assign(fbm(bp)); });
            const bankCov = smoothstep(D.bankThresh, 0.80, bankN)
              .mul(smoothstep(0.013, 0.030, up))
              .mul(smoothstep(0.10, 0.26, up).oneMinus());
            cov.assign(max(cov, bankCov.mul(D.bankK)));
          });
          // Firmer edges so cumulus look solid, not gauzy.
          cov.assign(mix(cov, smoothstep(0.18, 0.82, cov), cloudRich.mul(0.5)));
        });
        // APEX cloudsVol: the column, floored by today's coverage (the bank lives there). The
        // per-step colour replaces the flat grade in proportion to that column. Off, neither node is built.
        const volCol = CLOUDS_VOL ? vec3(0.0).toVar() : null;
        const volMean = CLOUDS_VOL ? float(0.0).toVar() : null;
        if (CLOUDS_VOL) {
          const march = () => {
            const vol = cloudVol(dir, up, sd).toVar();
            volMean.assign(vol.w); volCol.assign(vol.xyz);
            cov.assign(max(vol.w, cov));
          };
          // S2 lab flag: skipped, volMean stays 0, so cov and the flat grade are today's plane.
          if (VOL_SKIP) If(up.lessThan(VOL_SKIP_UP).or(cov.greaterThan(0.0)).or(f.greaterThanEqual(D.covLo.sub(VOL_SKIP_M))), march);
          else march();
        }
        // Open the column after the volumetric maximum and before the lower
        // cloud banks, so nearby towers can block a distant sunlit opening.
        if (W) If(sunBreak.x.greaterThan(0.001), () => {
          const rim = rift.mul(rift.oneMinus()).mul(4.0).mul(cov).toVar();
          cov.mulAssign(rift.mul(sunBreak.x).oneMinus());
          const beam = smoothstep(0.48, 0.99, sd).mul(rim).mul(sunBreak.y);
          c.addAssign(D.silverCol.mul(beam).mul(W.tint));
        });
        // Cut the shelf AFTER the volume maximum so the slab cannot refill its opening.
        // Only the low deck changes silhouette. This also drives star/disc occlusion.
        const shelf = W ? float(0.0).toVar() : null;
        // A distant bank has a roughly level base but a rising, ragged crown.
        // A broad angular envelope sets the scale. Bend it with height along
        // the front and fold in the existing deck FBM so individual noise
        // peaks cannot project as vertical columns from the horizon.
        const bank = W ? float(0).toVar() : null;
        const crown = W ? float(0).toVar() : null;
        if (W) {
          const low = smoothstep(0.25, 0.48, up).oneMinus().toVar();
          If(W.bank.x.greaterThan(0).and(up.lessThan(0.48)), () => {
            const bankUV = dir.xz.mul(W.bank.x).add(D.bankDrift).add(W.bearing.mul(up.mul(1.6)));
            const cell = vnoise(bankUV).mul(0.68).add(f.mul(0.32)).toVar();
            const plume = smoothstep(0.06, 0.94, cell).toVar();
            const lift = W.bank.y.mul(0.21).add(0.045).mul(plume.mul(0.72).add(0.28)).mul(sector.mul(0.38).add(0.72));
            const crest = lift.add(0.075).add(f.sub(0.48).mul(0.22)).sub(up).toVar();
            const base = smoothstep(0.025, 0.085, up.add(f.sub(0.5).mul(0.036)));
            const weight = smoothstep(0.0, 0.52, U.cloud).mul(base).mul(low)
              .mul(W.bank.w.mul(0.25).add(0.53)).mul(plume.mul(0.76).add(0.24));
            bank.assign(weight.mul(smoothstep(-0.065, 0.052, crest)));
            crown.assign(bank.mul(smoothstep(0.0, 0.09, crest).oneMinus()));
            cov.assign(cov.add(cov.oneMinus().mul(bank)));
          });
          // Two stationary lenticular caps in the lee of high terrain. The
          // deck streams through the wave, feathering its edges without
          // shifting the entire feature across the mountain bearing.
          If(optics.y.greaterThan(0.001).and(along.greaterThan(0.74)).and(up.lessThan(0.46)), () => {
            const x = dir.x.mul(W.bearing.y).sub(dir.z.mul(W.bearing.x)).toVar();
            const y = up.sub(W.bank.y.mul(0.075).add(0.185)).add(f.sub(0.5).mul(0.029)).toVar();
            const lower = x.mul(x).mul(5.4).add(abs(y).mul(26.0));
            const upper = x.sub(0.085).mul(x.sub(0.085)).mul(9.2).add(abs(y.sub(0.055)).mul(40.0));
            const cap = smoothstep(0.45, 1.04, min(lower, upper)).oneMinus().mul(optics.y);
            cov.addAssign(cov.oneMinus().mul(cap));
            crown.addAssign(crown.oneMinus().mul(cap).mul(0.67));
            bank.addAssign(bank.oneMinus().mul(cap).mul(0.67));
          });
          // Vary soft layers versus sharply defined banks even at night, independently
          // of the solar enrichment gate. Reuse the coverage sample on both paths.
          cov.assign(mix(cov, smoothstep(0.15, 0.86, cov), W.form.mul(low).mul(0.60)));
          If(W.front.greaterThan(0.001).and(up.lessThan(0.48)), () => {
            const across = dir.x.mul(W.bearing.y).sub(dir.z.mul(W.bearing.x));
            const lip = W.form.mul(0.115).add(0.085).add(across.mul(0.045)).add(f.sub(0.5).mul(0.08));
            const edge = up.sub(lip).toVar();
            shelf.assign(smoothstep(-0.024, 0.016, edge).mul(low).mul(sector).mul(W.front));
            const opening = smoothstep(0.0, 0.08, edge.negate()).mul(sector).mul(W.front);
            cov.assign(mix(cov.mul(opening.mul(0.56).oneMinus()), 1.0, shelf.mul(0.91)));
          });
        }
        // cov == 0 (clear sky between clouds): the thickness FBM and the whole
        // lighting stack feed only mix(c, lit, 0) = c and a cityThick every
        // consumer multiplies by cityCov = 0 — skip it, as GLX SKY_FS does (#5777 R11).
        If(cov.greaterThan(0.0), () => {
          if (C) If(useC.not(), () => { thickN.assign(fbm(cp2.mul(0.55).add(D.thickOff))); });
          // Second FBM gives per-cloud thickness (thin = backlit, thick = dark).
          const thick = clamp((C ? thickN : fbm(cp2.mul(0.55).add(D.thickOff)))
            .mul(2.0).sub(0.55), 0.0, 1.0).toVar();
          // Join thin tufts into a continuous stratus sheet. Reuse the
          // existing samples inside the coverage gate, so clear rays still
          // skip the thickness and self-shadow reads.
          If(D.deckShape.y.greaterThan(0.001), () => {
            const sheet = smoothstep(0.035, 0.21, up.add(f.sub(0.47).mul(0.11)));
            const veil = sheet.mul(smoothstep(0.0, 0.11, cov)).mul(D.deckShape.y);
            cov.addAssign(cov.oneMinus().mul(veil).mul(0.76));
          });
          // After a shower the thinner, diffuse parts open first. Cut the
          // volume as well as the flat deck so stars and the sun appear only
          // through the same holes. Keep the bank at the horizon intact.
          If(D.deckShape.x.greaterThan(0.001), () => {
            const breaks = smoothstep(0.36, 0.65, f.mul(0.72).add(thick.mul(0.28))).oneMinus();
            const opened = breaks.mul(smoothstep(0.03, 0.16, up)).mul(D.deckShape.x);
            const gap = W ? opened.mul(bank.oneMinus()) : opened;
            // A wet day can have full cover. The gradient underneath has
            // already gone grey, so restore the authored sky through breaks.
            // Retain the horizon, direct sun and the existing night sky.
            const blue = mix(U.horizon, U.zenith, smoothstep(0.03, 0.38, up));
            const clear = gap.mul(overcast).mul(daytime.add(twilight)).mul(sd.mul(sd).oneMinus());
            c.assign(mix(c, blue, clear.mul(0.84)));
            cov.mulAssign(gap.mul(0.90).oneMinus());
          });
          // SKY ATMO cloud self-shadow: the coverage one step toward the sun on the cloud plane (A.shOff),
          // Beer-attenuated, darkens the body of a cloud whose sunward side is deep. From the cache when
          // its window holds (the same texel channel as f), else one more per-pixel FBM.
          const selfSh = ATMO ? float(1.0).toVar() : null;
          if (ATMO) {
            If(A.shK.greaterThan(0.0), () => {
              const fS = float(0.0).toVar();
              if (C) {
                If(useC, () => { fS.assign(tap(D.cD1.add(A.shOff)).x); })
                  .Else(() => { fS.assign(fbm(cp1.add(A.shOff))); });
              } else fS.assign(fbm(cp1.add(A.shOff)));
              const dS = smoothstep(D.covLo, 0.84, fS);
              selfSh.assign(mix(float(1.0), exp(dS.mul(-2.2)).mul(0.6).add(0.4), A.shK));
            });
          }
          const sl = pow(sd, 2.0).toVar();
          // Under heavy overcast even a bright sun gives grey clouds (effSunBright,
          // goldenC == golden: derive()).
          // Sunlit tops: white in daylight, warm/red at golden hour.
          const cloudTop = mix(vec3(0.58, 0.62, 0.70), vec3(1.0, 0.97, 0.91), sl).toVar();
          cloudTop.mulAssign(D.topK);
          cloudTop.assign(mix(cloudTop, cloudTop.mul(D.topTint), sl.mul(D.topWarm)));
          cloudTop.assign(mix(cloudTop, vec3(0.62, 0.63, 0.65), overcast.mul(0.65)));
          // Dark undersides: cooler/dimmer, warm pink under-glow at sunset —
          // no per-pixel input at all, so the whole colour is derive()d.
          const cloudBot = D.cloudBot;
          const capf = clamp(thick.oneMinus().mul(0.75).add(0.18), 0.0, 1.0).toVar();
          const lit = mix(cloudBot, cloudTop, capf).toVar();
          // Day: widen the top-bottom contrast (gated; twilight keeps soft grading).
          lit.assign(mix(lit, mix(cloudBot.mul(0.80), cloudTop.mul(1.14), capf), daytime.mul(0.45)));
          if (ATMO) lit.mulAssign(selfSh);
          // Silver lining: thin sun-facing edges glow (backlit forward scatter).
          const silver = pow(sd, 6.0).mul(thick.oneMinus()).mul(D.silverK);
          lit.addAssign(D.silverCol.mul(silver));
          // SKY ATMO silver lining: a Henyey-Greenstein forward lobe (g 0.75, peak-normalised:
          // (1-g)^3 / (1+g^2-2g mu)^1.5 is 1 looking at the sun) on the cloud EDGES (cov (1-cov), peak at
          // half cover) of thin cloud, so the rim lights up around the sun, not the body.
          if (ATMO) {
            const hgN = pow(max(sd.mul(-1.5).add(1.5625), 1e-4), -1.5).mul(0.015625);
            lit.addAssign(D.silverCol.mul(hgN.mul(cov.mul(cov.oneMinus()).mul(4.0)).mul(thick.oneMinus()).mul(A.silK)));
          }
          // A stratus ceiling has broad soft shading, with the densest
          // underside above the horizon. Keep the dark moonlit deck dark.
          If(D.deckShape.y.greaterThan(0.001), () => {
            const under = smoothstep(0.04, 0.18, up).mul(smoothstep(0.18, 0.56, up).oneMinus());
            // The regional bank grades its own underside below: shade each ray once.
            const edge = W ? under.mul(bank.oneMinus()) : under;
            const ceiling = mix(cloudBot, cloudTop, thick.mul(-0.24).add(0.51));
            lit.assign(mix(lit, ceiling.mul(edge.mul(0.31).oneMinus()), D.deckShape.y.mul(0.78)));
          });
          // Twilight: broad warm wash. twilight is a uniform — 0 on default
          // day / night (GLX SKY_FS). Dawn/dusk still enter.
          If(twilight.greaterThan(0.001), () => {
          lit.addAssign(D.washCol.mul(pow(sd, 2.5)));
          });
          // The cloud body follows the same authored twilight radiance ratio as
          // the grey gradient. Day/night stay unchanged; moon and flash follow.
          lit.mulAssign(mix(daytime.mul(0.65).add(0.35), float(1.0), D.nightSky));
          // m8b: the bank keeps this flat grade. The column takes the per-step light and shadow.
          if (CLOUDS_VOL) lit.assign(mix(lit, volCol, clamp(volMean.div(max(cov, 0.001)), 0.0, 1.0)));
          if (W) {
            // Keep the base dark through overcast, where the standard deck
            // otherwise tends to a common grey. Warm caps only on sunlit edges.
            lit.mulAssign(mix(vec3(1.0), W.tint, overcast.mul(0.44).add(0.35)));
            // Even a fully opaque deck picks up regional light. Thin edges
            // receive skylight, thick undersides catch the low sun or city.
            // Keep moonlight and the flash independent of this colour split.
            lit.mulAssign(mix(W.deckSky, W.deckBase, thick.mul(0.82).add(0.10)));
            lit.mulAssign(shelf.mul(0.47).oneMinus().mul(bank.sub(crown).mul(0.43).oneMinus()));
            // Separate the rain core from the brighter trailing edge. The
            // same cloud field drives both so the break travels with the deck.
            If(W.downpour.greaterThan(0.001), () => {
              const core = smoothstep(0.24, 0.76, f.add(sector.sub(0.5).mul(0.26)));
              const depth = W.bank.y.mul(0.22).add(W.front.mul(0.21)).add(0.19);
              const edge = smoothstep(0.03, 0.26, up).oneMinus().mul(sector.oneMinus());
              const relief = edge.mul(0.48).add(0.19).sub(core.mul(depth.add(0.19)));
              lit.mulAssign(relief.mul(W.downpour).add(1.0));
            });
            const capLight = sd.mul(sd).mul(nightSky.oneMinus()).mul(overcast.mul(0.77).oneMinus());
            lit.addAssign(D.silverCol.mul(crown).mul(capLight).mul(0.46));
          }
          // Moon tints nearby clouds faintly blue-silver.
          If(U.moon.greaterThan(0.0), () => {
            const moonLit = U.moon.mul(cov).mul(thick.mul(0.6).oneMinus()).mul(0.18);
            lit.assign(mix(lit, lit.add(vec3(0.08, 0.10, 0.16)), moonLit));
          });
          // LIGHTNING: the deck flares — thick bellies brightest (bolt inside/
          // behind the deck), cool blue-white, HDR >1 so it blooms.
          If(U.lightning.greaterThan(0.001), () => {
            let ltFlash = vec3(0.82, 0.94, 1.30).mul(thick.mul(1.2).add(1.0));
            if (W) {
              // The existing strike lights individual billows inside the front.
              // Use the deck's own drifting noise, preserving the original peak
              // in dense cores and attenuating only added light on the fringes.
              const core = smoothstep(0.31, 0.67, f.mul(0.72).add(thick.mul(0.28)));
              const loss = core.oneMinus().mul(W.front).mul(0.72);
              ltFlash = ltFlash.sub(max(ltFlash.sub(lit), 0.0).mul(loss));
            }
            lit.assign(mix(lit, ltFlash, clamp(flash.mul(thick.mul(0.60).add(0.40)), 0.0, 1.0)));
          });
          c.assign(mix(c, lit, cov));
          cityThick.assign(thick);
        });
        cityCov.assign(W ? cov.add(cov.oneMinus().mul(cirrus)) : cov);
      });

      // LIGHTNING sky-gradient lift: the clear dome between the clouds picks
      // up a gentler cool bleach, weighted DOWN where the deck already flared.
      If(U.lightning.greaterThan(0.001).and(up.greaterThan(0.0)), () => {
        c.addAssign(vec3(0.10, 0.13, 0.20).mul(flash).mul(cityCov.mul(0.6).oneMinus()));
      });

      // --- Mie forward scatter: glow toward the sun, strongest near horizon ---
      const upPos = max(up, 0.0).toVar();
      c.assign(mix(c, U.sunColor, clamp(pow(sd, 5.0)
        .mul(max(upPos.mul(1.5).oneMinus(), 0.0)).mul(D.mieK), 0.0, 1.0)));

      // --- Horizon glow in the sun's compass direction ---
      // sunHLen, the unit compass direction and the glow colour: derive().
      If(D.sunHLen.greaterThan(0.05), () => {
        const dirH = vec2(dir.x, dir.z);
        const dirHLen = length(dirH).toVar();
        // select() compiles to a real ternary; the max() guards the unselected
        // divide (a 0-length dirH would put NaN in the dead branch on strict
        // drivers that evaluate both sides).
        const hdot = dirHLen.greaterThan(0.05)
          .select(max(dot(dirH.div(max(dirHLen, 1e-5)), D.sunHn), 0.0), float(0.0));
        const hband = max(abs(up).mul(5.0).oneMinus(), 0.0);
        c.addAssign(D.hGlowCol.mul(pow(hdot, 6.0)).mul(hband).mul(hband));
      });

      // --- Sun corona + disc (damped under overcast; nightSky gate folded in
      //     so a night session can never paint a sun disc among the stars) ---
      // All solar radiance here reaches zero at the midpoint. Skip the
      // whole block from then on, including every static night frame.
      If(nightSky.lessThan(0.5), () => {
        const coronaDamp = D.coronaDamp;   // golden, sunWarm and the aureole's colour too: derive()
        const sunWarm = D.sunWarm;
        // Wide aureole: broader (lower exponent) + stronger at golden hour.
        c.addAssign(D.aurCol.mul(pow(sd, D.aurExp)).mul(cityCov.mul(0.6).oneMinus()));
        // Tight inner ring.
        // Behind the cloud deck (GLX sunClear): cityCov hides disc + ring, most of the aureole.
        c.addAssign(sunWarm.mul(pow(sd, 300.0)).mul(0.95).mul(U.sunCorona).mul(coronaDamp).mul(cityCov.oneMinus()));
        // Disc, vertically squashed near the horizon (atmospheric refraction).
        const dd = dir.sub(U.sunDir.mul(sd)).toVar();
        const perp = length(vec2(length(dd.xz), dd.y.mul(D.squash))).toVar();
        const disc = smoothstepDown(D.discOut, D.discIn, perp).mul(coronaDamp).mul(cityCov.oneMinus()).toVar();
        // SKY ATMO limb darkening: I(r)/I(0) = 1 - u (1 - sqrt(1 - r^2)), u = 0.6 (the solar visible-band
        // coefficient), r = the disc radius fraction; by A.w so night and overcast keep today's disc.
        if (ATMO) {
          const rr = clamp(perp.div(max(D.discOut, 1e-5)), 0.0, 1.0);
          const limb = sqrt(max(rr.mul(rr).oneMinus(), 0.0)).oneMinus().mul(-0.6).add(1.0);
          disc.mulAssign(mix(float(1.0), limb, A.w));
        }
        // Bright HDR core (>1) so it blooms; warm-white high, deep amber low.
        const discCore = D.discCore;
        c.addAssign(discCore.mul(disc));
      });

      // --- Stars (night tracks): round anti-aliased point discs, brightness
      //     capped below the bloom threshold (no streak smear) ---
      If(U.stars.greaterThan(0.0).and(up.greaterThan(0.05)), () => {
        const SC = 180.0;
        const cell = floor(dir.mul(SC)).toVar();
        const h = hash3(cell).toVar();
        // STAR DENSITY scales the spawn window, capped below 1.
        If(h.greaterThan(D.starThresh), () => {
          const jit = vec3(hash3(cell.add(7.1)), hash3(cell.add(13.7)), hash3(cell.add(29.3))).sub(0.5);
          const sdir = normalize(cell.add(0.5).add(jit.mul(0.8)).div(SC));
          const d = length(dir.sub(sdir));
          const bright = hash3(cell.add(43.0)).mul(0.55).add(0.30);
          const phase = hash3(cell.add(31.0)).mul(6.2832);
          // STAR TWINKLE: ±0.20 oscillation around the 0.80 base.
          const twinkle = U.starTwinkle.mul(0.20).mul(sin(U.time.mul(1.4).add(phase))).add(0.80);
          const giant = step(0.9995, h);                       // rare brighter star
          const srad = mix(float(0.0016), float(0.0028), giant).mul(U.starSize);
          const star = smoothstepDown(srad, srad.mul(0.35), d)
            .mul(min(0.88, bright.mul(twinkle).mul(giant.mul(0.6).add(1.0))));
          // Cloud occlusion: stars sit BEHIND the deck (cityCov hoisted above).
          c.addAssign(vec3(star).mul(U.starBright).mul(U.stars).mul(cityCov.oneMinus()));
        });
      });

      // --- Moon disc + halo (night tracks). The disc hangs on sunDir, which at
      // night IS the moon key light (GLX parity: the shadows fall toward it) ---
      If(U.moon.greaterThan(0.0).and(U.stars.greaterThan(0.5)), () => {
        const moonDir = normalize(U.sunDir);
        const md = dot(dir, moonDir).toVar();
        const moonPerp = length(dir.sub(moonDir.mul(max(md, 0.0)))).toVar();
        const moonDisc = smoothstepDown(U.moonDiscSize.mul(0.025), U.moonDiscSize.mul(0.010), moonPerp)
          .mul(U.moon);
        const moonHalo = exp(moonPerp.mul(moonPerp)
          .mul(float(140.0).div(max(U.moonHalo, 0.001))).negate())
          .mul(0.28).mul(U.moonHalo).mul(U.moon);
        const moonCol = vec3(0.82, 0.88, 1.00);
        If(up.greaterThan(0.0).and(md.greaterThan(0.0)), () => {
          // Cloud occlusion: the moon sits BEHIND the deck exactly as the
          // stars do (SKY_FS in js/render/glx/shaders/glsl-sky.js). Without this a
          // stormy/foggy night painted a crisp moon ON TOP of the clouds
          // while the stars behind it were correctly hidden.
          c.addAssign(moonCol.mul(moonDisc.mul(1.10).add(moonHalo)).mul(D.moonFade).mul(cityCov.oneMinus()));
        });
      });

      // CITY SKYGLOW: light-pollution dome hugging the horizon + a hint of
      // cloud-belly pickup (clouds over a lit city glow from below).
      If(U.cityGlow.x.add(U.cityGlow.y).add(U.cityGlow.z).greaterThan(0.001), () => {
        // max(…, 1e-4) as GLX (glsl-sky.js): pow(0, y) is undefined in GLSL/WGSL, and the base is 0 at
        // and above dir.y = 1/2.4 (hunt #5777 R17b). 1e-4^(3·reach) is ~0, so no pixel moves.
        const horiz = pow(max(clamp(max(dir.y, 0.0).mul(2.4).oneMinus(), 0.0, 1.0), 1e-4),
          U.cityGlowReach.mul(3.0));
        const glow = W ? U.cityGlow.mul(mix(1.0, sector.mul(1.15).add(0.35), W.glow)).toVar() : U.cityGlow;
        // The light reflected off a moist cloud base also takes on the
        // spectral bias of the local lamps. Preserve black for unlit circuits.
        if (W) If(W.bank.x.greaterThan(0), () => { glow.mulAssign(W.tint.mul(W.bank.w.mul(0.36).add(0.84))); });
        c.addAssign(glow.mul(horiz));
        const pickup = cityCov.mul(cityThick.mul(0.65).add(0.35))
          .mul(clamp(dir.y.mul(1.6).oneMinus(), 0.0, 1.0));
        c.addAssign(glow.mul(pickup).mul(0.45));
        // Low clouds reflect a tighter pool of light than the clear-air dome.
        // Keep it fixed to the circuit bearing as the thick lobes drift through
        // it. Humid air spreads the pool, while the far side stays moonlit.
        if (W) If(nightSky.greaterThan(0.001).and(W.bank.x.greaterThan(0)), () => {
          const pool = smoothstep(mix(0.78, 0.43, W.bank.w), 0.99, along);
          const belly = smoothstep(0.18, 0.82, cityThick).mul(pickup);
          const bounce = pool.mul(nightSky).mul(W.glow).mul(belly).mul(smoothstep(0.01, 0.09, up));
          c.addAssign(glow.mul(W.tint).mul(bounce).mul(0.78));
        });
      });

      // Wind-driven dust stays on the far horizon, in front of clouds but
      // behind every track object. Use the sky drift so cloudSpeed=0 holds it.
      if (W) If(optics.x.greaterThan(0.001).and(up.greaterThan(0)).and(up.lessThan(0.24)).and(along.greaterThan(0.12)), () => {
        const roll = vnoise(dir.xz.mul(7.0).add(D.drift1.mul(4.0)).add(W.bearing.mul(up.mul(2.7))));
        const edge = roll.mul(0.105).add(sector.mul(0.058)).sub(up);
        const bank = smoothstep(-0.048, 0.032, edge).mul(smoothstep(0.0, 0.028, up));
        const sand = D.horizonO.mul(vec3(1.12, 0.71, 0.39));
        c.assign(mix(c, sand, bank.mul(smoothstep(0.12, 0.85, along)).mul(optics.x).mul(0.77)));
      });

      // A translucent sheet and darker slanted shafts share one noise
      // sample. Keep the angular envelope on the local cell, even when it
      // crosses the prevailing front. No samples below the horizon or at zero.
      const rainAlong = W ? dot(dir.xz, W.rainDir).toVar() : null;
      if (W) If(W.curtain.greaterThan(0.0).and(up.greaterThan(0.0)).and(up.lessThan(0.36)).and(rainAlong.greaterThan(0.12)), () => {
        const across = vec2(W.rainDir.y, W.rainDir.x.negate());
        // Flatten the projection at height to keep the shafts coherent.
        // Long, wind-stretched banks lean farther than compact tropical cells.
        const lean = W.form.mul(-0.27).add(0.44);
        const uv = normalize(dir.xz).add(across.mul(up.mul(lean)));
        const streak = vnoise(uv.mul(W.bank.x.mul(3.0).add(10.0)).add(D.drift1.mul(4.0))).toVar();
        const plume = smoothstep(0.21, 0.80, streak).toVar();
        const height = W.bank.y.mul(0.095).add(0.18).add(plume.mul(0.08)).toVar();
        const rise = smoothstep(0.0, 0.032, up);
        const sheet = smoothstep(0.12, 0.90, rainAlong).mul(smoothstep(0.055, height, up).oneMinus());
        const shaft = smoothstep(0.34, 0.94, rainAlong).mul(smoothstep(0.10, height, up).oneMinus());
        // Mean opacity near the cell centre stays about 0.56. Denser
        // convective rain gets deeper gaps without brightening the veil.
        const contrast = W.form.mul(0.21).add(0.41);
        const core = plume.sub(0.5).mul(contrast).add(0.35);
        const veil = W.curtain.mul(rise).mul(sheet.mul(0.21).add(shaft.mul(core)));
        c.assign(mix(c, D.horizonO.mul(0.53).add(vec3(0.12, 0.14, 0.18).mul(flash)), veil));
        // Red on the outside (~42 degrees), violet inside (~40 degrees).
        // Measure from the antisolar direction and reveal only wet segments.
        If(optics.z.greaterThan(0.001), () => {
          const angleCos = dot(dir, U.sunDir).negate();
          const spectrum = abs(vec3(0.743, 0.754, 0.766).sub(angleCos));
          const bow = smoothstep(vec3(0.0), vec3(0.019), spectrum).oneMinus();
          c.addAssign(bow.mul(optics.z).mul(veil).mul(0.68));
        });
      });

      // ~1/255 time-stepped IGN dither: the night gradient spans a handful of
      // 8-bit steps and the quantisation happens right here at scene write.
      const skyDth = ignoise(screenCoordinate.xy.add(D.dthOff));   // mod(floor(time*60), 64)*5.588238: derive()
      c.addAssign(skyDth.sub(0.5).mul(1.0 / 255.0));

      return vec4(c, 1.0);
    })();

    // Cheap miss-path for software GL (tlx.js drawSky). No invViewProj ray —
    // a SwiftShader HDR target collapses the full node to fog beige
    // or a flat zenith lid. Mix the same zenith/horizon uniforms the full
    // node reads, keyed on screen Y (top-left origin on both backends).
    const fallbackNode = Fn(() => {
      const t = smoothstep(0.08, 0.88, imageUV.y);
      return vec4(mix(U.zenith, U.horizon, t), 1.0);
    })();

    return { node, fallbackNode, uniforms: U, update, cacheStep, cacheWarm, cacheDrawWarm, cacheState, atmoState, dispose,
      atmo: ATMO, cloudsVol: CLOUDS_VOL, volSkip: VOL_SKIP, atmoLut: L };
  }

  window.TLXShaders = Object.assign(window.TLXShaders || {}, { sky, skyAtmo: SkyAtmo });
})();

/* Apex 26 — TLXShaders.post: the TSL post-chain shaders for the TLX backend
 * (M8). A 1:1 port of js/render/glx/shaders/glsl-post.js (the GLSL source of
 * truth): bright pass, bloom up-sample, SSAO, godray, composite (+ SSR),
 * FXAA, SGSR1 upscale, debug blit. */
"use strict";

(function () {
  const GR_MAX_LIGHTS = 6;   // the march and the CPU fill are both bounded at 6

  // LAB ?lab=fxaaSub50 / fxaaSub25 / fxaaSub0 (D-027: URL only, read once at graph build, default OFF): the FXAA
  // sub-pixel blend as a percentage. On a phone FXAA is the last pass at the scaled size and the browser magnifies
  // its blend ~2.7x, so a phone A/B is two page opens. No lab (or no location): the shipped 0.75, the same constant
  // in the graph, so nothing compiles differently.
  function labFxaaSubpix(search) {
    try {
      const v = new URLSearchParams(search === undefined ? location.search : search).get("lab");
      const m = v && v.split(",").map((s) => /^fxaaSub(\d{1,2})$/.exec(s.trim())).find(Boolean);
      if (m) return Math.min(75, +m[1]) / 100;
    } catch (_) { /* no location (node harness) or a bad query: no lab */ }
    return 0.75;
  }

  // LONG CONTACT SHADOWS (APEX `contactSS`, #7411): the sun contact march at STEPS taps out to REACH metres, in
  // place of the shipped 5 x 0.04 m. dist() spaces the taps quadratically (short steps at the contact, long ones at
  // the far end); weight() is full strength through the shipped 0.2 m reach and fades to 0 at REACH, so a far
  // occluder gives a soft edge. SLOPE widens the coplanar reject with distance: the shipped 0.05 m bias forgives a
  // depth-derived normal that is ~14 degrees off over 0.2 m but only ~3 over 1 m, and open tarmac then shadows itself
  // (measured on the first stills, PR #7458). The CPU twin of contactLongT below (tests/unit/apex-tier.test.mjs).
  const contactLong = Object.freeze({
    STEPS: 16, REACH: 1.0, LIN: 0.2, FULL: 0.2, SLOPE: 0.12,
    dist(i, jitter) { const u = (i + 0.25 + 0.75 * jitter) / this.STEPS; return this.REACH * u * (this.LIN + (1 - this.LIN) * u); },
    weight(d) { const t = Math.min(1, Math.max(0, (d - this.FULL) / (this.REACH - this.FULL))); return 1 - t * t * (3 - 2 * t); },
  });

  function post(THREE, TSL, ctx) {
    const {
      Fn, If, Loop, Break, Continue, uniform, uniformArray, texture,
      float, int, vec2, vec3, vec4,
      screenUV, screenCoordinate,
      fract, floor, dot, cross, mix, smoothstep, clamp, pow, exp, exp2,
      log2, sqrt, abs, max, min, normalize, length, reflect, select, sin, cos,
      dFdx, dFdy,
    } = TSL;
    const { vnoise, ignoise, luma601, luma709 } = ctx.chunks;
    const SHD = ctx.shadow || null;   // tlx-shadow.js subsystem (godray needs it)
    // Fixed-target viewport mapping (tsl-viewport.js, #2655). Without ctx.vp (or
    // with the flag off) every helper is the identity: the graph below is the
    // one that shipped. Each pass gets its OUTPUT view V (the logical size the
    // chain sets before the draw); every texture it reads is a VP.tex wrapper.
    const VP = ctx.vp || { enabled: false, view: () => null, uv: () => screenUV, tex: (n) => n };
    // DESKTOP TIERS (tsl-gi.js buildPlan): which extra variants to build. Absent = today's pass set, nothing else built.
    const HI = ctx.hi || null;
    const CSL = !!ctx.contactSS;   // APEX contactSS: tlx.js passes it only on a desktop-class adapter
    // APEX wetHi (#7919 m4, D6 A: TLX only): the hi composite reads the lit pass's puddle tag (1 - 0.04 x puddle) and
    // keeps puddle reflections sharp while the damp film keeps its blur. False builds today's hi composite and key.
    const WET_HI = !!(ctx.wetHi && HI && HI.ssrHi);
    const GIM = typeof window !== "undefined" && window.TLXShaders && window.TLXShaders.gi || null;
    // URL-only A/B (D-027), latched at graph build. Default keeps the shipped graph.
    let labs = [];
    try {
      labs = (new URLSearchParams(location.search).get("lab") || "").split(",").map((lab) => lab.trim());
    } catch (_) { /* no location in Node / VM */ }
    const ssrReceiverEarly = labs.includes("ssrReceiverEarly");
    const ssrReceiverKey = ssrReceiverEarly ? "+ssr-receiver-early" : "";
    const bloomUpPairs = ctx.webgpu === true && !VP.enabled && labs.includes("bloomUpPairs");

    // GL bottom-left uv -> the node system's top-left texture space.
    const TL = (u) => vec2(u.x, u.y.oneMinus());
    // Shadow-map UV flip — the tsl-lit.js flipUV convention for compare taps.
    const flipUV = TL;

    const sceneT = VP.tex(texture(ctx.sceneTex));
    const tagT = VP.tex(texture(ctx.sceneTagTex || ctx.sceneTex));
    const depthT = VP.tex(texture(ctx.sceneDepthTex));
    const dirtT = texture(ctx.dirtTex || ctx.blackTex);
    const depthAt = (uvGl) => float(depthT.sample(TL(uvGl)));
    const depthAt0 = (uvGl) => float(depthT.sample(TL(uvGl)).level(0));   // under a per-pixel If: no implicit LOD
    /** Fullscreen overwrite pass material (POST_VS role is three's QuadMesh). */
    const _pinKeys = Object.create(null);
    function passMaterial(fragNode, key) {
      const m = new THREE.NodeMaterial();
      if (typeof ctx.trackMaterial === "function") ctx.trackMaterial(m);
      m.fragmentNode = fragNode;
      m.depthTest = false;
      m.depthWrite = false;
      m.blending = THREE.NoBlending;
      m.fog = false;
      m.lights = false;
      const k = (key || "tlx-post") + (CSL ? "+cs" : "");   // the long march is a different program
      m.customProgramCacheKey = _pinKeys[k] || (_pinKeys[k] = () => k);
      return m;
    }

    // threshold is in EXPOSED units (glsl-post.js BRIGHT_FS): the test runs on
    // luminance x exposure; the output stays scene-referred.
    const brightU = { threshold: uniform(0.75), exposure: uniform(1.0) };
    const brightV = VP.view();
    const bright = {
      U: brightU, V: brightV,
      mat: passMaterial(Fn(() => {
        const suv = vec2(VP.uv(brightV)).toVar();
        const vUV = vec2(suv.x, suv.y.oneMinus()).toVar();
        // #7438: an Inf texel made Inf/Inf = NaN below, and the down/up chain spread it. Clamp to the largest finite
        // rg11b10 value; a NaN (and -Inf) fails the >= test and reads 0 — WGSL leaves max/min of a NaN to the
        // implementation, a comparison is false. Every finite texel <= 65024 passes unchanged.
        const raw = vec3(sceneT.sample(TL(vUV)).rgb).toVar();
        const fin = (x) => select(x.greaterThanEqual(-65024.0), min(x, 65024.0), float(0.0));
        const c = vec3(fin(raw.r), fin(raw.g), fin(raw.b)).toVar();
        const l = max(max(c.r, c.g), c.b).mul(brightU.exposure).toVar();
        const knee = brightU.threshold.mul(0.5).add(1e-4).toVar();
        const soft = clamp(l.sub(brightU.threshold).add(knee), 0.0, knee.mul(2.0)).toVar();
        soft.assign(soft.mul(soft).div(knee.mul(4.0)));
        const k = max(soft, l.sub(brightU.threshold)).div(max(l, 1e-4));
        return vec4(c.mul(k), 1.0);
      })(), "tlx-post-bright"),
    };

    // Two instances (SSAO r8 target family / godray HDR family) so a material
    // never renders into two different target formats (pipeline-per-format).
    // The same 5 taps also blur ALPHA when U.aoA is 1: the godray pair-1 pass
    // that carries the folded SSAO term (hunt D7) — the AO pair's own kernel,
    // weights and order, so AO keeps exactly one blur pair. aoA 0 passes the
    // centre alpha through (a dead 1.0 for the R8 AO targets and night godray).
    function makeBlur(key) {
      const tex = VP.tex(texture(ctx.blackTex));
      const V = VP.view();
      const U = { dir: uniform(new THREE.Vector2()), aoA: uniform(0) };
      const mat = passMaterial(Fn(() => {
        const suv = vec2(VP.uv(V)).toVar();
        const vUV = vec2(suv.x, suv.y.oneMinus()).toVar();
        const o1 = U.dir.mul(1.3846153846);
        const o2 = U.dir.mul(3.2307692308);
        const c0 = vec4(tex.sample(TL(vUV))).toVar();
        const s = vec4(c0.mul(0.2270270270)).toVar();
        s.addAssign(tex.sample(TL(vUV.add(o1))).mul(0.3162162162));
        s.addAssign(tex.sample(TL(vUV.sub(o1))).mul(0.3162162162));
        s.addAssign(tex.sample(TL(vUV.add(o2))).mul(0.0702702703));
        s.addAssign(tex.sample(TL(vUV.sub(o2))).mul(0.0702702703));
        return vec4(s.rgb, select(U.aoA.greaterThan(0.5), s.a, c0.a));
      })(), key);
      return { mat, tex, U, V };
    }
    const blurAO = makeBlur("tlx-post-blur-ao");
    const blurGR = makeBlur("tlx-post-blur-godray");
    // P2 (TLX-PERF-PLAN / audit #6): fixed H/V materials so present() never
    // swaps .tex.value (WebGL2 re-uploads the bind group's UBOs on each swap).
    // Own customProgramCacheKey per pair — a shared key clones the first
    // material's bindings and samples the wrong texture.
    const blurAOH = makeBlur("tlx-post-blur-ao-h");
    const blurAOV = makeBlur("tlx-post-blur-ao-v");
    const blurGRH = makeBlur("tlx-post-blur-gr-h");
    const blurGRV = makeBlur("tlx-post-blur-gr-v");

    function makeDown(key) {
      const downTex = VP.tex(texture(ctx.blackTex));
      const downU = { texel: uniform(new THREE.Vector2()), karis: uniform(0) };
      const V = VP.view();
      return {
        tex: downTex, U: downU, V,
        mat: passMaterial(Fn(() => {
          const suv = vec2(VP.uv(V)).toVar();
          const vUV = vec2(suv.x, suv.y.oneMinus()).toVar();
          const t = vec2(downU.texel).toVar();
          const tap = (x, y) => vec3(downTex.sample(TL(vUV.add(t.mul(vec2(x, y))))).rgb);
          const a = tap(-2, 2).toVar(), b = tap(0, 2).toVar(), c = tap(2, 2).toVar();
          const d = tap(-2, 0).toVar(), e = tap(0, 0).toVar(), f = tap(2, 0).toVar();
          const g = tap(-2, -2).toVar(), h = tap(0, -2).toVar(), i = tap(2, -2).toVar();
          const j = tap(-1, 1).toVar(), k = tap(1, 1).toVar();
          const l = tap(-1, -1).toVar(), m = tap(1, -1).toVar();
          const g0 = a.add(b).add(d).add(e).mul(0.25).toVar();
          const g1 = b.add(c).add(e).add(f).mul(0.25).toVar();
          const g2 = d.add(e).add(g).add(h).mul(0.25).toVar();
          const g3 = e.add(f).add(h).add(i).mul(0.25).toVar();
          const g4 = j.add(k).add(l).add(m).mul(0.25).toVar();
          const res = vec3(0.0).toVar();
          If(downU.karis.greaterThan(0.5), () => {
            // Karis partial luma weighting, FIRST mip only (firefly fix).
            const w0 = float(0.125).div(max(g0.r, max(g0.g, g0.b)).add(1.0)).toVar();
            const w1 = float(0.125).div(max(g1.r, max(g1.g, g1.b)).add(1.0)).toVar();
            const w2 = float(0.125).div(max(g2.r, max(g2.g, g2.b)).add(1.0)).toVar();
            const w3 = float(0.125).div(max(g3.r, max(g3.g, g3.b)).add(1.0)).toVar();
            const w4 = float(0.5).div(max(g4.r, max(g4.g, g4.b)).add(1.0)).toVar();
            res.assign(g0.mul(w0).add(g1.mul(w1)).add(g2.mul(w2)).add(g3.mul(w3)).add(g4.mul(w4))
              .div(w0.add(w1).add(w2).add(w3).add(w4)));
          }).Else(() => {
            res.assign(g0.add(g1).add(g2).add(g3).mul(0.125).add(g4.mul(0.5)));
          });
          return vec4(res, 1.0);
        })(), key),
      };
    }
    const down = makeDown("tlx-post-down");
    // Fixed per-mip downs (index i samples bloomLv[i] → writes bloomLv[i+1]).
    // Cap matches tlx-post.js BLOOM_LEVELS_MAX (5) → 4 down steps.
    const DOWN_FIXED_N = 4;
    const downFixed = [];
    for (let di = 0; di < DOWN_FIXED_N; di++) {
      downFixed.push(makeDown("tlx-post-down-" + (di + 1)));
    }

    /* UP (UP_FS in js/render/glx/shaders/glsl-post.js): 9-tap tent. Two materials: additive
     *    (ONE,ONE) for the intermediate octaves, overwrite for the final into
     *    level 0 (js/render/glx/shaders/glsl-post.js — adding onto the sharp bright-pass
     *    would re-inject it at full sharpness). Shared BLOOM SPREAD knob. */
    const spread = uniform(1.0);
    function makeUp(additive, key) {
      const tex = VP.tex(texture(ctx.blackTex));
      const V = VP.view();
      const U = { texel: uniform(new THREE.Vector2()) };
      const mat = passMaterial(Fn(() => {
        const suv = vec2(VP.uv(V)).toVar();
        const vUV = vec2(suv.x, suv.y.oneMinus()).toVar();
        const tent = () => {
          const t = vec2(U.texel.mul(spread)).toVar();
          const tp = (x, y) => vec3(tex.sample(TL(vUV.add(t.mul(vec2(x, y))))).rgb);
          return tp(-1, 1).add(tp(1, 1)).add(tp(-1, -1)).add(tp(1, -1))
            .add(tp(0, 1).add(tp(0, -1)).add(tp(-1, 0)).add(tp(1, 0)).mul(2.0))
            .add(tp(0, 0).mul(4.0)).div(16.0);
        };
        if (!bloomUpPairs) return vec4(tent(), 1.0);
        const s = vec3(0.0).toVar();
        If(spread.equal(1.0), () => {
          // #8112: at unit spread, three linear taps give four texels the per-axis
          // weights [1-f, 2-f, 1+f, f]. Pair adjacent texels by phase f to get
          // two linear taps per axis. Use native full-texture clamp-to-edge.
          const sourcePixel = vUV.div(U.texel).sub(0.5).toVar();
          const base = floor(sourcePixel).toVar(), phase = fract(sourcePixel).toVar();
          const lowWeight = vec2(3.0).sub(phase.mul(2.0)).toVar();
          const highWeight = vec2(1.0).add(phase.mul(2.0)).toVar();
          const lo = base.sub(0.5).add(vec2(2.0).sub(phase).div(lowWeight)).mul(U.texel).toVar();
          const hi = base.add(1.5).add(phase.div(highWeight)).mul(U.texel).toVar();
          const tap = (uv) => tex.sample(TL(uv)).level(0).rgb;
          s.assign(tap(lo).mul(lowWeight.x.mul(lowWeight.y))
            .add(tap(vec2(hi.x, lo.y)).mul(highWeight.x.mul(lowWeight.y)))
            .add(tap(vec2(lo.x, hi.y)).mul(lowWeight.x.mul(highWeight.y)))
            .add(tap(hi).mul(highWeight.x.mul(highWeight.y))).div(16.0));
        }).Else(() => { s.assign(tent()); });
        return vec4(s, 1.0);
      })(), (key || (additive ? "tlx-post-up-add" : "tlx-post-up")) + (bloomUpPairs ? "+bloom-up-pairs" : ""));
      if (additive) {
        m8Additive(mat);
      }
      return { mat, tex, U, V };
    }
    function m8Additive(mat) {
      mat.blending = THREE.CustomBlending;
      mat.blendEquation = THREE.AddEquation;
      mat.blendSrc = THREE.OneFactor;
      mat.blendDst = THREE.OneFactor;
      mat.blendEquationAlpha = THREE.AddEquation;
      mat.blendSrcAlpha = THREE.OneFactor;
      mat.blendDstAlpha = THREE.OneFactor;
    }
    const upAdd = makeUp(true);
    const upFinal = makeUp(false);
    // Fixed per-source ups: upAddFixed[i] samples bloomLv[i+2] → bloomLv[i+1];
    // upFinal stays the overwrite into level 0 (one source: bloomLv[1]).
    const upAddFixed = [];
    for (let ui = 0; ui < DOWN_FIXED_N - 1; ui++) {
      upAddFixed.push(makeUp(true, "tlx-post-up-add-" + (ui + 2)));
    }
    const upFinalFixed = makeUp(false, "tlx-post-up-final");

    /* SSAO (SSAO_FS in js/render/glx/shaders/glsl-post.js): view-space horizon AO + contact
     *    shadows, half-res. Depth reconstruction through the game's
     *    GL-convention invProj (window depth d -> NDC z = d*2-1, exactly the
     *    GLSL — the shadow family already treats every manual matrix as GL
     *    convention on both backends, see tsl-lit sampleShadow). */
    /* PERSPECTIVE SCALARS (hunt D11). game.js builds proj with M4.perspectiveTo
     * (+ the garage lens shift in [8]/[9]) and invProj with M4.invertTo; every
     * other entry of both is an exact 0, so the full mat4 x vec4 per tap reduces
     * to these terms (the dropped products are +-0: equal within float rounding).
     * Column-major: ipXY = invProj (0, 5, 12, 13), ipZW = invProj (14, 11, 15);
     * pXY = proj (0, 5, 8, 9), pW = proj[11]. tlx-post.js setPersp() fills them. */
    const perspU = () => ({
      ipXY: uniform(new THREE.Vector4(1, 1, 0, 0)), ipZW: uniform(new THREE.Vector3(-1, 0, 1)),
      pXY: uniform(new THREE.Vector4(1, 1, 0, 0)), pW: uniform(-1),
    });
    // View position from GL uv and NDC z: invProj * (ndc.xy, nz, 1), then / w.
    const viewPosNdc = (U, uvGl, nz) => vec3(uvGl.mul(2.0).sub(1.0).mul(U.ipXY.xy).add(U.ipXY.zw), U.ipZW.x)
      .div(nz.mul(U.ipZW.y).add(U.ipZW.z));
    // Clip (x, y, w) of a view-space point: proj * (q, 1) without its zero terms.
    const clipXYW = (U, q) => vec3(q.x.mul(U.pXY.x).add(q.z.mul(U.pXY.z)),
      q.y.mul(U.pXY.y).add(q.z.mul(U.pXY.w)), q.z.mul(U.pW));
    const ssaoU = Object.assign(perspU(), {
      sunVS: uniform(new THREE.Vector3(0, 0, -1)),
      strength: uniform(0),
      contact: uniform(0),
      radius: uniform(0.6),
    });
    const ssaoViewPosFromD = (uvGl, d) => viewPosNdc(ssaoU, uvGl, d.mul(2.0).sub(1.0));
    const ssaoViewPos = (uvGl) => ssaoViewPosFromD(uvGl, depthAt(uvGl));
    // 12-vector kernel, first 8 used (js/render/glx/shaders/glsl-post.js, 190).
    const SSAO_K = [
      [0.0, 1.0], [0.5, 0.866], [0.866, 0.5], [1.0, 0.0],
      [0.866, -0.5], [0.5, -0.866], [0.0, -1.0], [-0.5, -0.866],
    ];
    // The AO term at vUV with centre depth d: the SSAO pass body, which the
    // godray march also carries into its alpha (hunt D7). Build it in UNIFORM
    // control flow only (top level or a uniform If): it takes dFdx/dFdy.
    function ssaoTerm(vUV, d, K = SSAO_K) {
        const res = float(1.0).toVar();
        // Derivatives BEFORE the sky depth gate: dFdx/dFdy under a non-uniform If
        // is undefined in WGSL. r187 prepends `diagnostic(off, derivative_uniformity)`
        // to every fragment module except on Firefox/Deno (WGSLNodeBuilder), so it
        // is a hard compile error only there; elsewhere the values are garbage.
        const P0 = vec3(ssaoViewPosFromD(vUV, d)).toVar();
        const crN0 = cross(dFdx(P0), dFdy(P0)).toVar();
        If(d.lessThan(0.99999), () => {          // sky -> 1.0
          const P = P0;
          const crN = crN0;
          const crL = length(crN).toVar();
          const N = select(crL.greaterThan(1e-6), crN.div(crL), vec3(0.0, 0.0, 1.0)).toVar();
          // GLX SSAO does not flip N.z — a view-space coin toss darkens walls.
          const radius = float(ssaoU.radius).toVar();
          const occ = float(0.0).toVar();
          // GLX/WGX: skip the 8 dependent depth taps when AO strength is 0
          // (contact shadows still run). strength is a uniform.
          If(ssaoU.strength.greaterThan(0.0), () => {
            const scr = clamp(radius.div(max(P.z.negate(), 1.0)).mul(0.9), 0.004, 0.05).toVar();
            const ang = fract(sin(dot(screenCoordinate.xy, vec2(12.9898, 78.233))).mul(43758.5453)).mul(6.2832).toVar();
            const ca = cos(ang).toVar(), sa = sin(ang).toVar();
            for (let ki = 0; ki < K.length; ki++) {  // 12→8 taps (half-res + blurred); ssaoHi: 16
              const kx = K[ki][0], ky = K[ki][1];
              const k = vec2(ca.mul(kx).sub(sa.mul(ky)), sa.mul(kx).add(ca.mul(ky)));
              const S = ssaoViewPos(clamp(vUV.add(k.mul(scr)), vec2(0.001), vec2(0.999))).toVar();
              const V = S.sub(P).toVar();
              const len = length(V).toVar();
              const ndv = max(dot(N, V.div(max(len, 1e-4))).sub(0.10), 0.0);
              const range = smoothstep(radius, radius.mul(0.4), len);
              occ.addAssign(ndv.mul(range));
            }
          });
          const ao = clamp(occ.div(K.length).mul(2.4), 0.0, 1.0).mul(ssaoU.strength).oneMinus().toVar();
          contactShadowT(P, N, ao);
          res.assign(ao);
        });
        return res;
    }
    // Contact shadows: short view-space march toward the sun (SSAO_FS), folded into ao. Both marches gate on
    // sunVS.z < 0: their fade `front` is 0 for sunVS.z >= 0, so the old 0.05 band marched for nothing (#7939 m2). Shared by the SSAO term and
    // GTAO (tsl-gi.js); the SSAO term builds it in the same place and order it always did.
    function contactShadowT(P, N, ao) {
          if (CSL) { contactLongT(P, N, ao); return; }
          If(ssaoU.contact.greaterThan(0.0).and(ssaoU.sunVS.z.lessThan(0.0)), () => {
            const sh = float(1.0).toVar();
            Loop({ start: int(1), end: int(6), type: "int", condition: "<" }, ({ i }) => {
              const q = P.add(ssaoU.sunVS.mul(float(i).mul(0.04))).toVar();
              const cp = clipXYW(ssaoU, q).toVar();
              const quv = cp.xy.div(cp.z).mul(0.5).add(0.5).toVar();
              If(quv.x.lessThan(0.0).or(quv.x.greaterThan(1.0))
                .or(quv.y.lessThan(0.0)).or(quv.y.greaterThan(1.0)), () => { Break(); });
              const B = ssaoViewPos(quv).toVar();
              const dz = B.z.sub(q.z).toVar();
              // Coplanar-road false-occluder reject js/render/glx/shaders/glsl-post.js.
              const above = dot(N, B.sub(P));
              const aboveBias = float(0.05).add(max(P.z.negate().sub(6.0), 0.0).mul(0.01));
              If(dz.greaterThan(0.015).and(dz.lessThan(0.5)).and(above.greaterThan(aboveBias)), () => {
                sh.assign(ssaoU.contact.oneMinus());
                Break();
              });
            });
            const front = clamp(ssaoU.sunVS.z.negate().mul(6.0), 0.0, 1.0);
            ao.mulAssign(mix(float(1.0), sh, front));
          });
    }
    // contactSS: the same march, same occluder tests, at contactLong's taps. The start jitter (static per pixel) trades banding
    // for noise the AO blur averages. Bounded: STEPS depth taps per pixel, fixed here at graph build.
    function contactLongT(P, N, ao) {
          const C = contactLong;
          If(ssaoU.contact.greaterThan(0.0).and(ssaoU.sunVS.z.lessThan(0.0)), () => {
            const sh = float(1.0).toVar();
            const jit = ignoise(screenCoordinate.xy).mul(0.75).add(0.25).toVar();
            const aboveBias = float(0.05).add(max(P.z.negate().sub(6.0), 0.0).mul(0.01)).toVar();
            Loop({ start: int(0), end: int(C.STEPS), type: "int", condition: "<" }, ({ i }) => {
              const u = float(i).add(jit).div(C.STEPS).toVar();
              const dist = u.mul(u.mul(1 - C.LIN).add(C.LIN)).mul(C.REACH).toVar();
              const q = P.add(ssaoU.sunVS.mul(dist)).toVar();
              const cp = clipXYW(ssaoU, q).toVar();
              const quv = cp.xy.div(cp.z).mul(0.5).add(0.5).toVar();
              If(quv.x.lessThan(0.0).or(quv.x.greaterThan(1.0))
                .or(quv.y.lessThan(0.0)).or(quv.y.greaterThan(1.0)), () => { Break(); });
              const B = ssaoViewPos(quv).toVar();
              const dz = B.z.sub(q.z).toVar();
              If(dz.greaterThan(0.015).and(dz.lessThan(0.5)).and(dot(N, B.sub(P)).greaterThan(aboveBias.add(dist.mul(C.SLOPE)))), () => {
                sh.assign(max(smoothstep(C.FULL, C.REACH, dist).oneMinus().mul(ssaoU.contact).oneMinus(), 0.0));
                Break();
              });
            });
            const front = clamp(ssaoU.sunVS.z.negate().mul(6.0), 0.0, 1.0);
            ao.mulAssign(mix(float(1.0), sh, front));
          });
    }
    const ssaoV = VP.view();
    const ssao = {
      U: ssaoU, V: ssaoV,
      mat: passMaterial(Fn(() => {
        const suv = vec2(VP.uv(ssaoV)).toVar();
        const vUV = vec2(suv.x, suv.y.oneMinus()).toVar();
        const d = depthAt(vUV).toVar();
        const res = ssaoTerm(vUV, d);
        return vec4(res, res, res, 1.0);
      })(), "tlx-post-ssao"),
    };
    // ssaoHi (ULTRA+): the same term with the 16-tap kernel; tlx-post.js runs it at full resolution.
    const ssaoHi = HI && HI.ssaoHi && GIM ? {
      U: ssaoU, V: ssaoV,
      mat: passMaterial(Fn(() => {
        const suv = vec2(VP.uv(ssaoV)).toVar();
        const vUV = vec2(suv.x, suv.y.oneMinus()).toVar();
        const d = depthAt(vUV).toVar();
        const res = ssaoTerm(vUV, d, GIM.ssaoKernel(GIM.BUDGET.ssaoTaps[1]));
        return vec4(res, res, res, 1.0);
      })(), "tlx-post-ssao-hi"),
    } : null;

    /* GODRAY (GODRAY_FS in js/render/glx/shaders/glsl-post.js): world-space 16-step march of
     *    the SUN SHADOW MAP + nearest-6 (raysHi 12) lamp beam in-scatter with the mapped
     *    lamp's spot-shadow carve. Built only when the shadow subsystem is
     *    live — its depth textures are the samplers. */
    let godray = null, godrayHi = null;
    if (SHD && SHD.sunTex) {
      const grU = {
        invVP: uniform(new THREE.Matrix4()),
        lightVP: uniform(new THREE.Matrix4()),
        eye: uniform(new THREE.Vector3()),
        sunDir: uniform(new THREE.Vector3(0, 1, 0)),
        sunColor: uniform(new THREE.Vector3(1, 1, 1)),
        str: uniform(0),
        time: uniform(0),
        cloudCover: uniform(0),
        cloudSpeed: uniform(1),
        numLights: uniform(0),
        mist: uniform(0),
        lampStr: uniform(0),
        hgAniso: uniform(0.60),     // GOD-RAY FOCUS (TUNE_DEFS godrayAniso)
        hgFloor: uniform(0.020),    // GOD-RAY HAZE  (TUNE_DEFS godrayFloor)
        lampShadowVP: uniform(new THREE.Matrix4()),
        lampShadowIdx: uniform(-1.0),
        aoOn: uniform(0),           // D7: 1 = this pass also writes the SSAO term to alpha
      };

      const worldPos = (uvGl, d) => {
        const c = vec4(uvGl.mul(2.0).sub(1.0), d.mul(2.0).sub(1.0), 1.0);
        const w = grU.invVP.mul(c);
        return w.xyz.div(w.w);
      };
      // 3-octave surface-family FBM js/render/glx/shaders/glsl-post.js over the shared vnoise leaf.
      const gCloudFBM = (pIn) => {
        const s1 = vnoise(pIn).mul(0.5);
        const s2 = vnoise(pIn.mul(2.03).add(1.7)).mul(0.25);
        const s3 = vnoise(pIn.mul(2.03 * 2.03).add(1.7 * 2.03 + 1.7)).mul(0.125);
        return s1.add(s2).add(s3);
      };
      const gCloud = Fn(([wpIn]) => {
        const wp = vec3(wpIn).toVar();
        const res = float(0.0).toVar();
        If(grU.cloudCover.greaterThan(0.001).and(grU.sunDir.y.greaterThan(0.06)), () => {
          const t = float(360.0).sub(wp.y).div(max(grU.sunDir.y, 0.15));
          const cT = grU.time.mul(grU.cloudSpeed);
          const cp = wp.xz.add(grU.sunDir.xz.mul(t)).mul(0.0052)
            .add(vec2(cT.mul(0.012), cT.mul(0.005)));
          res.assign(smoothstep(float(0.54).sub(grU.cloudCover.mul(0.40)), 0.92, gCloudFBM(cp))
            .mul(grU.cloudCover));
        });
        return res;
      });

      // GN march steps, GL lamp slots: (16, GR_MAX_LIGHTS) is today's pass; raysHi (ULTRA+) builds a second one from
      // tsl-gi.js BUDGET with its own lamp arrays and the SAME scalar uniforms (tlx-post.js picks one per frame).
      function makeGodray(GN, GL, key, vol) {
      const grPos = Array.from({ length: GL }, () => new THREE.Vector3());
      const grCol = Array.from({ length: GL }, () => new THREE.Vector3());
      const grDir = Array.from({ length: GL }, () => new THREE.Vector3(0, -1, 0));
      const grGeo = Array.from({ length: GL }, () => new THREE.Vector4(1, 1, 0.8, 0));
      // fogVol (#7919 m7): scene-fog extinction, and the far cascades past the near sun map. Absent when vol is
      // false, so the off graph and its cache key are today's. Both marches share these uniforms.
      const csmTex = vol && SHD.x && SHD.x.csmTex;
      const c0 = csmTex && csmTex[0], c1 = csmTex && csmTex[1];
      if (vol && !grU.fogDensity) { grU.fogDensity = uniform(0); grU.fogHeight = uniform(0); }
      if (c0 && c1 && !grU.csmVP0) {
        grU.csmVP0 = uniform(new THREE.Matrix4());
        grU.csmVP1 = uniform(new THREE.Matrix4());
        grU.csmOn = uniform(new THREE.Vector2());
      }
      const lU = {
        lightPos: uniformArray(grPos), lightCol: uniformArray(grCol),
        lightDir: uniformArray(grDir), lightGeo: uniformArray(grGeo),
      };
      const grV = VP.view();
      return {
        U: grU, V: grV, maxLights: GL,
        lightPos: grPos, lightCol: grCol, lightDir: grDir, lightGeo: grGeo,
        mat: passMaterial(Fn(() => {
          const suv = vec2(VP.uv(grV)).toVar();
          const vUV = vec2(suv.x, suv.y.oneMinus()).toVar();
          const d = depthAt(vUV).toVar();
          // D7: SSAO folded in (same target size, so the same vUV / pixel and
          // the same AO math as the SSAO pass), FIRST and under a uniform If so
          // its derivatives stay in uniform control flow. Alpha was a dead 1.0.
          const aoA = float(1.0).toVar();
          If(grU.aoOn.greaterThan(0.5), () => { aoA.assign(ssaoTerm(vUV, d)); });
          const viewDir = normalize(worldPos(vUV, float(0.5)).sub(grU.eye)).toVar();
          const endP = select(d.greaterThanEqual(0.99999),
            grU.eye.add(viewDir.mul(400.0)), worldPos(vUV, d)).toVar();
          const ro = vec3(grU.eye).toVar();
          const rd = endP.sub(ro).toVar();
          const dist = length(rd).toVar();
          rd.assign(rd.div(max(dist, 1e-4)));
          const march = min(dist, 260.0).toVar();
          const stepLen = march.div(GN).toVar();       // N = 16 (raysHi 32)
          const ign = ignoise(screenCoordinate.xy);
          const t0 = stepLen.mul(ign).toVar();
          const accum = float(0.0).toVar();
          const lampAccum = vec3(0.0).toVar();
          const trans = float(1.0).toVar();            // Beer-Lambert extinction
          const groundY = grU.eye.y.sub(4.0).toVar();  // local ground datum
          const stepT = exp(stepLen.mul(-0.010)).toVar();   // loop-invariant (same value, same order)
          Loop({ start: int(0), end: int(GN), type: "int", condition: "<" }, ({ i }) => {
            const td = t0.add(stepLen.mul(float(i))).toVar();
            const p = ro.add(rd.mul(td)).toVar();
            trans.mulAssign(stepT);
            // Scene fog on top of the shipped 0.010 haze. Density 0 (or the key off) multiplies by 1.
            if (vol) {
              const hAtten = select(grU.fogHeight.greaterThan(0.0),
                exp(max(p.y.sub(grU.eye.y), float(0.0)).mul(grU.fogHeight).mul(-1.0)), float(1.0));
              trans.mulAssign(exp(stepLen.mul(grU.fogDensity).mul(hAtten).mul(-1.0)));
            }
            // SUN half: GLX/WGSL gate on uStr. Night haveGR is lampVol with
            // str=0 (moon-key sunDir.y ~0.97) — 16 shadow taps + gCloud FBM
            // were * 0. trans stays outside so lampAccum is bit-identical.
            If(grU.str.greaterThan(0.0), () => {
            const hSun = exp(max(p.y.sub(groundY), 0.0).mul(-0.03)).toVar();
            const lc = grU.lightVP.mul(vec4(p, 1.0)).toVar();
            const sc = lc.xyz.div(lc.w).mul(0.5).add(0.5).toVar();
            const lit = float(1.0).toVar();
            If(sc.x.greaterThan(0.0).and(sc.x.lessThan(1.0))
              .and(sc.y.greaterThan(0.0)).and(sc.y.lessThan(1.0))
              .and(sc.z.lessThan(1.0)), () => {
              lit.assign(texture(SHD.sunTex, flipUV(sc.xy)).compare(sc.z.sub(0.002)));
            });
            // Outside the near map, the far cascade then the nearer one (each compare is the near tap's bias).
            if (c0 && c1) {
              const outside = sc.x.lessThanEqual(0.0).or(sc.x.greaterThanEqual(1.0))
                .or(sc.y.lessThanEqual(0.0)).or(sc.y.greaterThanEqual(1.0)).or(sc.z.greaterThanEqual(1.0));
              If(outside, () => {
                If(grU.csmOn.y.greaterThan(0.5), () => {
                  const q = grU.csmVP1.mul(vec4(p, 1.0)).toVar();
                  const s2 = q.xyz.div(q.w).mul(0.5).add(0.5).toVar();
                  If(s2.x.greaterThan(0.0).and(s2.x.lessThan(1.0))
                    .and(s2.y.greaterThan(0.0)).and(s2.y.lessThan(1.0))
                    .and(s2.z.lessThan(1.0)), () => {
                    lit.assign(texture(SHD.x.csmTex[1], flipUV(s2.xy)).compare(s2.z.sub(0.002)));
                  });
                });
                If(grU.csmOn.x.greaterThan(0.5), () => {
                  const q = grU.csmVP0.mul(vec4(p, 1.0)).toVar();
                  const s2 = q.xyz.div(q.w).mul(0.5).add(0.5).toVar();
                  If(s2.x.greaterThan(0.0).and(s2.x.lessThan(1.0))
                    .and(s2.y.greaterThan(0.0)).and(s2.y.lessThan(1.0))
                    .and(s2.z.lessThan(1.0)), () => {
                    lit.assign(texture(SHD.x.csmTex[0], flipUV(s2.xy)).compare(s2.z.sub(0.002)));
                  });
                });
              });
            }
            // Shadowed step: 0 * cloud is 0 — skip the 3-octave FBM (bit-identical).
            If(lit.greaterThan(0.0), () => {
              lit.mulAssign(gCloud(p).mul(0.62).oneMinus());   // SOFT crepuscular bands
            });
            accum.addAssign(lit.mul(hSun).mul(trans));
            });
            // Lamp in-scatter: nearest-6 aimed beams js/render/glx/shaders/glsl-post.js.
            If(grU.lampStr.greaterThan(0.0).and(td.lessThan(200.0)), () => {
              // hLamp only has one consumer (lampAccum). GLX moved the exp
              // inside this gate — daytime sun-shafts force lampVol=0.
              const hLamp = exp(max(p.y.sub(groundY), 0.0).mul(-0.07)).toVar();
              Loop({ start: int(0), end: int(GL), type: "int", condition: "<" }, ({ i: li }) => {
                If(float(li).greaterThanEqual(grU.numLights), () => { Break(); });
                const geo = lU.lightGeo.element(li);
                const LP = lU.lightPos.element(li).sub(p).toVar();
                // Squared reject first, root only for lamps in range (as glsl-post.js: ld2 > rad*rad).
                const ld2 = dot(LP, LP).toVar();
                const rad = float(geo.x).toVar();
                If(ld2.lessThanEqual(rad.mul(rad)), () => {
                  const ld = sqrt(ld2).toVar();
                  const Ld = LP.div(max(ld, 1e-3)).toVar();
                  const s = ld.div(rad);
                  const win = clamp(s.mul(s).mul(s).mul(s).oneMinus(), 0.0, 1.0);
                  const att = win.mul(win).div(ld.mul(ld).add(1.0));
                  const cd = dot(Ld.negate(), lU.lightDir.element(li));
                  const spot = smoothstep(geo.z, geo.y, cd);
                  const cosL = max(dot(rd, Ld), 0.0);
                  const hgLd = float(1.36).sub(cosL.mul(1.2)).toVar();   // HG g=0.6; d >= 0.16
                  const hgL = float(1.0 - 0.36).div(hgLd.mul(sqrt(hgLd)));
                  // Mapped-lamp spot shadow carve js/render/glx/shaders/glsl-post.js.
                  const lampLit = float(1.0).toVar();
                  if (SHD.lampTex) {
                    If(float(li).equal(grU.lampShadowIdx), () => {
                      const lq = grU.lampShadowVP.mul(vec4(p, 1.0)).toVar();
                      If(lq.w.greaterThan(0.0), () => {
                        const lqs = lq.xyz.div(lq.w).mul(0.5).add(0.5).toVar();
                        If(lqs.x.greaterThan(0.002).and(lqs.x.lessThan(0.998))
                          .and(lqs.y.greaterThan(0.002)).and(lqs.y.lessThan(0.998))
                          .and(lqs.z.lessThan(1.0)), () => {
                          lampLit.assign(texture(SHD.lampTex, flipUV(lqs.xy)).compare(lqs.z.sub(0.004)));
                        });
                      });
                    });
                  }
                  lampAccum.addAssign(lU.lightCol.element(li)
                    .mul(att.mul(spot).mul(hgL.mul(0.14).add(0.12)).mul(lampLit))
                    .mul(float(geo.w)).mul(hLamp).mul(trans));
                });
              });
            });
          });
          accum.divAssign(GN);
          lampAccum.mulAssign(grU.mist.mul(grU.lampStr).mul(2.0 / GN));
          // HG phase * str — skip the sqrt when str is 0 (GLX/WGSL).
          const sunTerm = vec3(0.0).toVar();
          If(grU.str.greaterThan(0.0), () => {
          const cosT = max(dot(rd, grU.sunDir), 0.0);
          const g = clamp(grU.hgAniso, 0.0, 0.95).toVar();
          const hgD = g.mul(g).add(1.0).sub(g.mul(cosT).mul(2.0)).toVar();
          const hg = g.mul(g).oneMinus().div(hgD.mul(sqrt(hgD)));
          const phase = hg.mul(0.16).add(grU.hgFloor);
          sunTerm.assign(grU.sunColor.mul(accum).mul(phase).mul(grU.str));
          });
          return vec4(sunTerm.add(lampAccum), aoA);
        })(), key + (vol ? "+fog" : "")),
      };
      }
      const fogVol = !!ctx.fogVol;
      godray = makeGodray(16, GR_MAX_LIGHTS, "tlx-post-godray", fogVol);
      if (HI && HI.raysHi && GIM) godrayHi = makeGodray(GIM.BUDGET.raySteps[1], GIM.BUDGET.rayLamps[1], "tlx-post-godray-hi", fogVol);
    }

    const C = {
      aoTexel: uniform(new THREE.Vector2(0, 0)),
      aoAlpha: uniform(0),        // D7: 1 = the AO term is the godray target's alpha
      aoFull: uniform(0),         // 1 = the AO target is at the composite's own size: one tap, no upsample (#14444)
      tagA: uniform(0),           // #14265: 1 = the output alpha carries the raw car tag for CINEMA motion blur
      haveGodray: uniform(0),
      bloomAmt: uniform(0.55), bloomKnee: uniform(0.5),
      sunUV: uniform(new THREE.Vector2(-2, -2)),
      flareStr: uniform(0), exposure: uniform(1), sunShaft: uniform(0),
      gradeShadow: uniform(new THREE.Vector3(1, 1, 1)),
      gradeHi: uniform(new THREE.Vector3(1, 1, 1)),
      gradeStr: uniform(0),
      contrast: uniform(1.12), vibrance: uniform(0.20), saturation: uniform(1.0),
      tint: uniform(0), vignette: uniform(0.80), vigSoft: uniform(0.35),
      tone0: uniform(new THREE.Vector4(0, 0, 0, 0)),
      tone1: uniform(new THREE.Vector4(0, 0, 0, 0)),
      lift: uniform(new THREE.Vector3(0, 0, 0)),
      gamma: uniform(new THREE.Vector3(1, 1, 1)),
      gain: uniform(new THREE.Vector3(1, 1, 1)),
      hdrGradeOn: uniform(0),
      sceneHdr: uniform(1),   // 0 = RGBA8 scene (no ACES — mirror uHdr parity)
      carReflect: uniform(0.05), carGloss: uniform(1.0),
      ...perspU(),   // ipXY/ipZW/pXY/pW: the SSR reconstruct + march (D11)
      upVS: uniform(new THREE.Vector3(0, 1, 0)),
      reflTexel: uniform(new THREE.Vector2()),
      reflect: uniform(0), ssrOk: uniform(0), ssrQuality: uniform(0), // 0 full, 1 medium, 2 low road budget
      reflSkyHi: uniform(new THREE.Vector3(0.05, 0.06, 0.09)),
      reflSkyLo: uniform(new THREE.Vector3(0.02, 0.025, 0.05)),
      ssrTopUV: uniform(0.62), ssrNear: uniform(-2.5),
      ssrThick: uniform(0.20), chromAb: uniform(0), grain: uniform(0),
      grainTime: uniform(0),
      // CPU-derived per-frame constants (tlx-post.js writes them beside grainTime / reflTexel), so the composite
      // and the mirror inset do not rebuild them per pixel (#4556): the dither's time step
      // mod(floor(grainTime*60), 64)*5.588238 (tsl-sky.js D.dthOff, same float32 floor), the vignette's aspect
      // reflTexel.y/x (1 before the first frame) and its corner norm 0.70710678 / length(vec2(aspect*0.5, 0.5)).
      dthOff: uniform(0), vigAspect: uniform(1), vigNorm: uniform(1),
      sharpen: uniform(0), sharpenLimit: uniform(0), blackLift: uniform(0.005),
      whitePoint: uniform(1.0),
      acesA: uniform(2.51), acesB: uniform(0.03), acesC: uniform(2.43),
      acesD: uniform(0.59), acesE: uniform(0.14),
      speedBlur: uniform(0), lensDirt: uniform(0.15),
      hazeUV: uniform(new THREE.Vector2(-9, -9)), hazeStr: uniform(0),
      hazeTime: uniform(0),
      shaftDecay: uniform(0.82), shaftSpread: uniform(1.0),
      flareStreak: uniform(7.0), flareStreak2: uniform(0.5),
      // Desktop tiers, read only by the hi composite (tlx-post-comp-hi): ssrHi 1 = the EXTREME march + rough blur,
      // giOn / giStr / giTexel = the SSGI add and its half-res texel.
      ssrHi: uniform(0), giOn: uniform(0), giStr: uniform(0), giTexel: uniform(new THREE.Vector2(0, 0)),
    };
    // ONE TEXTURE PER NODE AT BUILD TIME: three keys a TextureNode's uniform by
    // its texture's uuid (TextureNode.getUniformHash, pretty:2645 -> the
    // getSharedNode merge, pretty:1371), so two nodes holding the SAME texture
    // when the composite program is built collapse into one sampler, and that
    // sampler follows the first node's value for the program's life (fixed
    // key). The godray slot therefore gets its own "off" texture (it shared
    // blackTex with bloom), and the folded AO is read through godrayTexN, never
    // by binding godrayRT to ssaoTexN as well.
    const bloomTexN = VP.tex(texture(ctx.blackTex));
    const ssaoTexN = VP.tex(texture(ctx.whiteTex));
    const grOffTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    grOffTex.colorSpace = THREE.NoColorSpace;
    grOffTex.needsUpdate = true;
    const godrayTexN = VP.tex(texture(grOffTex));

    // hdrOut (tsl-aa.js hdrPeak): the uniform and its branch exist ONLY when tlx-post confirmed an HDR canvas at
    // build; otherwise the composite program is byte-identical to the SDR one (tests/unit/tlx-aa.test.mjs).
    const HDR_OUT = +ctx.hdrPeak > 1;
    if (HDR_OUT) C.hdrPeak = uniform(+ctx.hdrPeak);
    const hdrPeakEarly = HDR_OUT && labs.includes("hdrPeakEarly");
    const hdrPeakKey = hdrPeakEarly ? "+hdr-peak-early" : "";
    const acesTonemap = (x0) => {
      const x = max(x0, vec3(0.0));
      return clamp(x.mul(C.acesA.mul(x).add(C.acesB))
        .div(x.mul(C.acesC.mul(x).add(C.acesD)).add(C.acesE)), 0.0, 1.0);
    };
    // AgX (ctx.agx: EXTREME, apex26.tlxAgx=1, read once by tlx-post.js): three's own agxToneMapping in place of the
    // ACES fit in the composite and the mirror inset. Off (or no such export): toneMap IS acesTonemap, so the
    // programs are today's. The ACES knobs then do nothing; exposure and white point still apply before the curve.
    const agxFn = ctx.agx && typeof TSL.agxToneMapping === "function" ? TSL.agxToneMapping : null;
    const toneMap = agxFn ? (x0) => agxFn(max(x0, vec3(0.0)), float(1.0)) : acesTonemap;

    // Reconstruct view-space position from depth (COMPOSITE ssrViewPos).
    const ssrViewPos = (uvGl) => viewPosNdc(C, uvGl, depthAt(uvGl).mul(2.0).sub(1.0));
    const caScene = (uvGl) => {
      const sampled = vec3(0.0).toVar();
      // A uniform exact-zero gate keeps tiny nonzero CA in its original domain.
      If(C.chromAb.equal(0.0), () => {
        sampled.assign(sceneT.sample(TL(uvGl)).rgb);
      }).Else(() => {
        const dd = uvGl.sub(0.5);
        const a = C.chromAb.mul(0.004).mul(dot(dd, dd));
        sampled.assign(vec3(
          sceneT.sample(TL(uvGl.add(dd.mul(a)))).r,
          sceneT.sample(TL(uvGl)).g,
          sceneT.sample(TL(uvGl.sub(dd.mul(a)))).b));
      });
      return sampled;
    };

    // The composite's scene-referred tail ahead of colourGradeT (#7673), shared by the composite and the mirror /
    // PiP inset so both take ONE grade. hdrGradeT: the HDR grade (lift/gamma/gain, the five tone zones, toe and
    // shoulder; glsl-post.js applyHdrGrade), run only on an HDR source with the grade on. toneOutT: the filmic curve
    // on an HDR source (an 8-bit target has already clamped its highlights, so running ACES again reads pale), the
    // white-point clamp on an 8-bit one. hdr is the uniform that says the source is half-float: C.sceneHdr for the
    // frame, mirrorU.hdr for the inset.
    function hdrGradeT(c) {
      const lift = vec3(C.lift).toVar();
      const gain = max(C.gain, vec3(1e-3)).toVar();
      If(C.gamma.x.equal(1.0).and(C.gamma.y.equal(1.0)).and(C.gamma.z.equal(1.0)), () => {
        c.assign(lift.add(gain.sub(lift).mul(max(c, vec3(0.0)))));
      }).Else(() => {
        const invGamma = vec3(1.0).div(max(C.gamma, vec3(1e-3))).toVar();
        c.assign(lift.add(gain.sub(lift).mul(pow(max(c, vec3(0.0)), invGamma))));
      });
      // five overlapping exposure masks in log2 stops around 18% grey
      const y = max(luma709(max(c, vec3(0.0))), 1e-6).toVar();
      const z = log2(y.div(0.18)).toVar();
      const w0x = smoothstep(-4.0, -0.75, z).oneMinus().toVar();
      const w0y = smoothstep(-4.0, -1.5, z).mul(smoothstep(-1.0, 0.75, z).oneMinus()).toVar();
      const w0z = smoothstep(-2.5, -0.5, z).mul(smoothstep(0.5, 2.5, z).oneMinus()).toVar();
      const w0w = smoothstep(0.0, 1.5, z).mul(smoothstep(3.0, 5.0, z).oneMinus()).toVar();
      const wWhite = smoothstep(2.5, 5.0, z).toVar();
      // per-zone exposure gain (blacks x3, shadows x2 in js/render/glx/shaders/glsl-post.js)
      const stops = w0x.mul(C.tone0.x.mul(3.0)).add(w0y.mul(C.tone0.y.mul(2.0)))
        .add(w0z.mul(C.tone0.z)).add(w0w.mul(C.tone0.w))
        .add(wWhite.mul(C.tone1.x));
      c.mulAssign(exp2(clamp(stops, -4.0, 4.0)));
      // additive low-end lift for BLACKS/SHADOWS js/render/glx/shaders/glsl-post.js
      c.addAssign(w0x.mul(C.tone0.x).mul(0.05).add(w0y.mul(C.tone0.y).mul(0.025)));
      c.assign(max(c, vec3(0.0)));
      // toe/shoulder: monotonic power pivoted at middle grey (applyToeShoulder)
      If(C.tone1.y.notEqual(0.0).or(C.tone1.z.notEqual(0.0)), () => {
        const oldY = max(luma709(c), 1e-6).toVar();
        const exponent = select(oldY.lessThan(0.18),
          exp2(clamp(C.tone1.y, -1.0, 1.0)),
          exp2(clamp(C.tone1.z.negate(), -1.0, 1.0)));
        const newY = pow(oldY.div(0.18), exponent).mul(0.18);
        c.assign(max(c.mul(newY.div(max(oldY, 1e-6))), vec3(0.0)));
      });
    }
    function toneOutT(c, hdr) {
      If(hdr.greaterThan(0.5), () => {
        if (!HDR_OUT) { c.assign(toneMap(c.div(C.whitePoint))); return; }
        const xw = vec3(c.div(C.whitePoint)).toVar();
        c.assign(toneMap(xw));
        // hdrOut: the curve stretched to the display's peak takes over only in the SDR curve's top (0.7..1 out):
        // shadows and mid-tones are today's pixels, highlights rise towards hdrPeak (tests/unit/tlx-aa.test.mjs).
        const liftHighlights = () => {
          const hi = toneMap(xw.div(C.hdrPeak)).mul(C.hdrPeak);
          c.addAssign(max(hi.sub(c), vec3(0.0)).mul(smoothstep(0.7, 1.0, c)));
        };
        if (hdrPeakEarly) {
          // The stretch contributes zero when all three SDR channels are at or
          // below the shoulder. Negate the full test so unordered values keep the old path.
          If(c.r.lessThanEqual(0.7).and(c.g.lessThanEqual(0.7)).and(c.b.lessThanEqual(0.7)).not(), liftHighlights);
        } else liftHighlights();
      });
      If(hdr.lessThanEqual(0.5), () => {
        c.assign(clamp(c.div(max(C.whitePoint, float(1e-3))), vec3(0.0), vec3(1.0)));
      });
    }

    // The post-ACES COLOUR GRADE and the output DITHER (glsl-post.js COLOUR_GRADE
    // / DITHER_LSB) as graph builders on a vec3 var: the composite and the
    // mirror / PiP inset call the same nodes on the same C uniforms.
    function colourGradeT(c) {
      c.mulAssign(vec3(1.015, 1.008, 0.992));
      c.assign(c.mul(c.mul(0.13).add(1.0)).div(c.mul(0.20).add(1.0)));
      // pow(0, n) NaNs on mobile GPUs and is -inf through WGSL exp2/log2;
      // the 1e-6 floor keeps black black (glsl-post.js).
      c.assign(pow(max(c, vec3(1e-6)), vec3(C.contrast)));
      const luma = luma601(c).toVar();
      const mx = max(max(c.r, c.g), c.b), mn = min(min(c.r, c.g), c.b);
      const sat = mx.sub(mn);
      c.assign(mix(vec3(luma), c,
        clamp(sat.mul(1.5), 0.0, 1.0).oneMinus().mul(C.vibrance).add(1.0)));
      c.assign(mix(vec3(luma601(c)), c, C.saturation));
      c.mulAssign(vec3(C.tint.mul(0.07).add(1.0), 1.0, C.tint.mul(-0.07).add(1.0)));
      const gl2 = luma601(c);
      const toneTint = mix(C.gradeShadow, C.gradeHi, smoothstep(0.0, 0.85, gl2));
      c.assign(mix(c, c.mul(toneTint), C.gradeStr));
      c.assign(max(c, vec3(C.blackLift, C.blackLift.mul(0.8), C.blackLift.mul(0.6))));
    }
    function ditherT(c, xy) {
      const dc = xy.add(C.dthOff).toVar();
      const d0n = ignoise(dc);
      const d1n = fract(fract(dot(dc.add(17.31), vec2(0.00583715, 0.06711056))).mul(52.9829189));
      c.addAssign(vec3(d0n.add(d1n).sub(1.0).div(255.0)));
    }

    const compV = VP.view();
    // hi = the desktop composite (ssrHi / ssgi built): today's body plus the blocks under `if (hi)`. hi false builds
    // exactly today's graph. The SSGI slot gets its own 1x1 black (one texture per node at build time, above).
    const giOffTex = HI && GIM && HI.ssgi ? new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1) : null;
    if (giOffTex) { giOffTex.colorSpace = THREE.NoColorSpace; giOffTex.needsUpdate = true; }
    const giTexN = giOffTex ? VP.tex(texture(giOffTex)) : null;
    // The full-size AO tap exists only where a full-size AO pass was built; every other chain keeps today's graph.
    const AO_FULL = !!(HI && GIM && (HI.ssaoHi || HI.gtao));
    const aoFullKey = AO_FULL ? "+ao-full" : "";
    function compositeFrag(hi) {
      return Fn(() => {
        // anchors
        const suv = vec2(VP.uv(compV)).toVar();
        const vUV = vec2(suv.x, suv.y.oneMinus()).toVar();
        const fragXY = vec2(screenCoordinate.xy).toVar();

        const hazeUV = vec2(vUV).toVar();
        If(C.hazeStr.greaterThan(0.002), () => {
          // SCREEN-SPACE TEST FIRST (GLX/WGSL). Gaussian is tight — ~8% of
          // the frame is on-plume; the tag fetch is a full-res dependent read.
          const hd = vUV.sub(C.hazeUV).sub(vec2(0.0, 0.08)).mul(vec2(3.2, 1.0)).toVar();
          const hm = exp(dot(hd, hd).mul(-70.0)).mul(C.hazeStr).toVar();
          If(hm.greaterThan(0.003), () => {
          const carHere = smoothstep(0.42, 0.55, tagT.sample(TL(vUV)).r).oneMinus();
          If(carHere.lessThan(0.25), () => {
            const hp = vUV.y.mul(90.0).sub(C.hazeTime.mul(11.0)).toVar();
            hazeUV.addAssign(vec2(sin(hp.add(vUV.x.mul(70.0))), cos(hp.mul(0.63)))
              .mul(hm.mul(0.0075)));
          });
          });
        });
        const scn = vec4(sceneT.sample(TL(hazeUV))).toVar();  // .rgb colour; tag is tagT
        const c = vec3(scn.rgb).toVar();
        const caDir = vec2(vUV.sub(0.5)).toVar();

        // CHROMATIC ABERRATION js/render/glx/shaders/glsl-post.js — stays in the hazeUV domain.
        If(C.chromAb.greaterThan(0.001), () => {
          const caAmt = C.chromAb.mul(0.004).mul(dot(caDir, caDir));
          c.r.assign(sceneT.sample(TL(hazeUV.add(caDir.mul(caAmt)))).r);
          c.b.assign(sceneT.sample(TL(hazeUV.sub(caDir.mul(caAmt)))).b);
        });

        If(C.speedBlur.greaterThan(0.001), () => {
          const acc = vec3(c).toVar();
          for (let i = 1; i <= 4; i++) {
            const t = C.speedBlur.mul((i / 4) * 0.05);
            acc.addAssign(caScene(vUV.sub(caDir.mul(t))));
          }
          c.assign(acc.div(5.0));
        });

        // SHARPEN js/render/glx/shaders/glsl-post.js: unsharp mask, caScene domain.
        If(C.sharpen.greaterThan(0.001), () => {
          const left = caScene(vUV.sub(vec2(C.reflTexel.x, 0.0)));
          const right = caScene(vUV.add(vec2(C.reflTexel.x, 0.0)));
          const down = caScene(vUV.sub(vec2(0.0, C.reflTexel.y)));
          const up = caScene(vUV.add(vec2(0.0, C.reflTexel.y)));
          const bl = right.add(left).add(up).add(down).mul(0.25);
          const candidate = c.add(c.sub(bl).mul(C.sharpen).mul(0.9));
          // Default-off experiment: do not create new local colour extrema.
          If(C.sharpenLimit.greaterThan(0.5), () => {
            const lo = min(c, min(min(left, right), min(down, up)));
            const hi = max(c, max(max(left, right), max(down, up)));
            c.assign(clamp(candidate, lo, hi));
          }).Else(() => { c.assign(candidate); });
        });

        const aoV = float(1.0).toVar();
        const aoLive = C.aoTexel.x.greaterThan(0.0);
        // The centre depth, read once for both depth-aware upsamples (AO here, SSGI below) when either runs.
        const upD = hi && giTexN ? float(1.0).toVar() : null;
        if (upD) If(C.giOn.greaterThan(0.5).or(AO_FULL ? aoLive.and(C.aoFull.lessThan(0.5)) : aoLive), () => { upD.assign(depthAt(vUV)); });
        const aoUpsample = () => {
          const aoDc = upD || depthAt(vUV).toVar();
          const aoG = vUV.div(C.aoTexel).sub(0.5).toVar();
          const aoF = fract(aoG).toVar();
          const aoB = floor(aoG).add(0.5).mul(C.aoTexel).toVar();
          const aoSum = float(0.0).toVar();
          const aoW = float(0.0).toVar();
          for (let ai = 0; ai < 4; ai++) {
            const auv = aoB.add(vec2(
              (ai === 1 || ai === 3) ? C.aoTexel.x : float(0.0),
              (ai >= 2) ? C.aoTexel.y : float(0.0))).toVar();
            const bw = (ai === 0 ? aoF.x.oneMinus().mul(aoF.y.oneMinus())
              : ai === 1 ? aoF.x.mul(aoF.y.oneMinus())
              : ai === 2 ? aoF.x.oneMinus().mul(aoF.y)
              : aoF.x.mul(aoF.y)).add(1e-4);
            const w = bw.div(abs(aoDc.sub(depthAt(auv))).mul(30.0).add(1e-4)).toVar();
            // Folded AO (D7) is godrayRT.a, read through godrayTexN (see the
            // one-texture-per-node note at the node declarations).
            const aoS = float(0.0).toVar();
            If(C.aoAlpha.greaterThan(0.5), () => { aoS.assign(godrayTexN.sample(TL(auv)).a); })
              .Else(() => { aoS.assign(ssaoTexN.sample(TL(auv)).r); });
            aoSum.addAssign(aoS.mul(w));
            aoW.addAssign(w);
          }
          aoV.assign(aoSum.div(aoW));
        };
        If(aoLive, () => {
          // Full size: the sample sits on the AO texel centre, where the upsample's own weight is ~1e4 to at most ~1.
          if (AO_FULL) If(C.aoFull.greaterThan(0.5), () => { aoV.assign(ssaoTexN.sample(TL(vUV)).r); }).Else(aoUpsample);
          else aoUpsample();
        });
        c.mulAssign(aoV);

        // Volumetric sun shafts: skip the fetch when the CPU shed the pass.
        If(C.haveGodray.greaterThan(0.5), () => {
          c.addAssign(godrayTexN.sample(TL(vUV)).rgb);
        });

        // SSGI (hi only): the half-res bounce, depth-aware upsampled with the AO weights, onto a receiver proxy
        // c / (c + 0.25) (no albedo target exists: an approximation, kept conservative by C.giStr).
        if (hi && giTexN) {
          // Sky has no surface to bounce light onto: skip its 4 taps. Per-pixel branch, so level 0 inside.
          If(C.giOn.greaterThan(0.5).and(upD.lessThan(GIM.GI_ACC.skyD)), () => {
            const gG = vUV.div(C.giTexel).sub(0.5).toVar();
            const gF = fract(gG).toVar();
            const gB = floor(gG).add(0.5).mul(C.giTexel).toVar();
            const gSum = vec3(0.0).toVar();
            const gW = float(0.0).toVar();
            for (let gi = 0; gi < 4; gi++) {
              const guv = gB.add(vec2((gi === 1 || gi === 3) ? C.giTexel.x : float(0.0),
                (gi >= 2) ? C.giTexel.y : float(0.0))).toVar();
              const bw = (gi === 0 ? gF.x.oneMinus().mul(gF.y.oneMinus()) : gi === 1 ? gF.x.mul(gF.y.oneMinus())
                : gi === 2 ? gF.x.oneMinus().mul(gF.y) : gF.x.mul(gF.y)).add(1e-4);
              const w = bw.div(abs(upD.sub(depthAt0(guv))).mul(30.0).add(1e-4)).toVar();
              gSum.addAssign(giTexN.sample(TL(guv)).level(0).rgb.mul(w));
              gW.addAssign(w);
            }
            c.addAssign(gSum.div(gW).mul(C.giStr).mul(c.div(c.add(0.25))));
          });
        }

        // Wet-road + car-paint screen-space reflection js/render/glx/shaders/glsl-post.js
        // SSR metadata: .35 car paint, .75 porous world, 1 sealed world.
        // Road SSR needs the tag even when car SSR is shed (phone MEDIUM).
        // The gap between categories bounds filtering/MSAA edge transitions.
        const carPx = float(0.0).toVar();
        const roadPx = float(0.0).toVar();
        const poolPx = hi && WET_HI ? float(0.0).toVar() : null;   // wetHi: 1 inside a puddle, 0 on the film
        If(C.ssrOk.greaterThan(0.5)
          .and(C.reflect.greaterThan(0.001).or(C.carReflect.greaterThan(0.001)))
          .and(vUV.y.lessThan(C.ssrTopUV)), () => {
          const receiverTag = tagT.sample(TL(hazeUV)).r;
          carPx.assign(smoothstep(0.42, 0.55, receiverTag).oneMinus());
          roadPx.assign(smoothstep(0.85, 0.95, receiverTag));
          if (poolPx) poolPx.assign(select(receiverTag.greaterThan(0.955), clamp(float(1.0).sub(receiverTag).div(0.04), 0.0, 1.0), float(0.0)));
        });
        // Gate ported exactly from COMPOSITE_FS (js/render/glx/shaders/glsl-post.js):
        // car-paint pixels only march when the CAR reflection knob is live,
        // and the free top-UV compare runs before the depth fetch (generated
        // GLSL short-circuits, so operand order is cost order). The receiver
        // depth is read once, only past the free gates, and reused for P
        // (#7939 m1: an eligible non-sky pixel read it twice).
        const ssrD = float(1.0).toVar();
        If(C.ssrOk.greaterThan(0.5)
          .and(roadPx.mul(C.reflect).greaterThan(0.001)
            .or(carPx.greaterThan(0.3).and(C.carReflect.greaterThan(0.001))))
          .and(vUV.y.lessThan(C.ssrTopUV)), () => {    // sky/horizon seam gate
          ssrD.assign(depthAt(vUV));
        });
        If(ssrD.lessThan(0.9999), () => {
          const P = vec3(viewPosNdc(C, vUV, ssrD.mul(2.0).sub(1.0))).toVar();
          // A shorter road range bounds low-tier work; paint keeps its own mask.
          const roadFar = select(C.ssrQuality.greaterThan(1.5), vec2(-12.0, -42.0),
            select(C.ssrQuality.greaterThan(0.5), vec2(-18.0, -60.0), vec2(-22.0, -78.0))).toVar();
          // Both masks below are zero outside these ranges: skip their normal depth taps.
          let roadReceiver = C.reflect.greaterThan(0.001).and(P.z.greaterThan(roadFar.y));
          let carReceiver = C.carReflect.greaterThan(0.001).and(P.z.greaterThan(-55.0));
          if (ssrReceiverEarly) {
            // An exact-zero tag or near fade kills that receiver regardless of
            // its normal. Keep the strict march gate after the full masks.
            roadReceiver = roadReceiver.and(roadPx.greaterThan(0.0))
              .and(smoothstep(C.ssrNear.mul(2.8), C.ssrNear, P.z).oneMinus().greaterThan(0.0));
            carReceiver = carReceiver.and(carPx.greaterThan(0.0))
              .and(smoothstep(-3.0, -1.0, P.z).oneMinus().greaterThan(0.0));
          }
          If(roadReceiver.or(carReceiver), () => {
          const nT = C.reflTexel.mul(3.0).toVar();
          const dpx = ssrViewPos(vUV.add(vec2(nT.x, 0.0))).sub(P).toVar();
          const dpy = ssrViewPos(vUV.add(vec2(0.0, nT.y))).sub(P).toVar();
          const crv = cross(dpx, dpy).toVar();
          const crvL = length(crv).toVar();
          const upVSn = normalize(C.upVS).toVar();
          // CONDITIONING, not absolute magnitude (COMPOSITE_FS in
          // js/render/glx/shaders/glsl-post.js). crvL scales with |dpx|·|dpy|, so at
          // grazing distance the cross stays large while its DIRECTION is
          // depth-quantization noise — a crvL>1e-6 guard almost never fires
          // where it is needed and the wet-road mask collapses past the first
          // few metres. sinT is the scale-free sine of the angle
          // between the derivatives.
          const sinT = crvL.div(max(length(dpx).mul(length(dpy)), 1e-12)).toVar();
          const Nv = select(crvL.greaterThan(1e-6).and(sinT.greaterThan(0.08)),
            crv.div(crvL), upVSn).toVar();
          If(Nv.z.lessThan(0.0), () => { Nv.assign(Nv.negate()); });
          If(dot(Nv, upVSn).lessThan(-0.25), () => { Nv.assign(Nv.negate()); });
          const upDot = dot(Nv, upVSn).toVar();
          const roadMask = smoothstep(0.25, 0.55, upDot)
            .mul(roadPx)
            .mul(smoothstep(C.ssrNear.mul(2.8), C.ssrNear, P.z).oneMinus())
            .mul(smoothstep(roadFar.y, roadFar.x, P.z)).toVar();
          const carMask = carPx.mul(smoothstep(0.30, 0.65, upDot))
            .mul(smoothstep(-3.0, -1.0, P.z).oneMinus())
            .mul(smoothstep(-55.0, -22.0, P.z)).toVar();
          // /3 keeps the per-texel meaning under the wider baseline.
          const edgeGrad = length(dpx).add(length(dpy)).div(3.0);
          carMask.mulAssign(smoothstep(0.35, 0.9, edgeGrad).oneMinus());
          const roadTerm = roadMask.mul(C.reflect).toVar();
          const carTerm = carMask.mul(C.carReflect).toVar();
          const ssrGate = max(roadTerm, carTerm).toVar();
          If(ssrGate.greaterThan(0.001), () => {
            const carDomEarly = carTerm.greaterThan(roadTerm);
            const V = normalize(P.negate()).toVar();
            const Nr = select(carDomEarly, Nv, normalize(mix(Nv, upVSn, 0.85))).toVar();
            const R = reflect(V.negate(), Nr).toVar();
            // Budget is a stable uniform; car-dominant pixels keep the full march.
            const quality = select(carDomEarly, float(0.0), C.ssrQuality).toVar();
            const marchSteps = select(quality.greaterThan(1.5), int(8), select(quality.greaterThan(0.5), int(16), int(24)));
            const refineSteps = select(quality.greaterThan(1.5), int(1), select(quality.greaterThan(0.5), int(2), int(4)));
            const stepGrowth = select(quality.greaterThan(1.5), float(1.5), select(quality.greaterThan(0.5), float(1.22), float(1.16)));
            // Jittered fine march js/render/glx/shaders/glsl-post.js.
            const ign = ignoise(fragXY).toVar();
            const pos = vec3(P).toVar();
            const prevPos = vec3(P).toVar();
            const stepLen = select(quality.greaterThan(1.5), float(1.4), select(quality.greaterThan(0.5), float(0.75), float(0.55))).toVar();
            // ssrHi (hi only, quality-0 pixels): the tsl-gi.js BUDGET march, finer and longer.
            const hq = hi ? C.ssrHi.greaterThan(0.5).and(quality.lessThan(0.5)) : null;
            const B = hi ? GIM.BUDGET : null;
            const marchN = hi ? select(hq, int(B.ssrMarch[1]), marchSteps) : marchSteps;
            const refineN = hi ? select(hq, int(B.ssrRefine[1]), refineSteps) : refineSteps;
            const growthN = hi ? select(hq, float(B.ssrGrowth[1]), stepGrowth) : stepGrowth;
            if (hi) stepLen.assign(select(hq, float(B.ssrStep[1]), stepLen));
            pos.addAssign(R.mul(stepLen.mul(ign)));
            const hit = float(0.0).toVar();
            const hitDist = float(0.0).toVar();
            const hitUV = vec2(0.0).toVar();
            const found = float(0.0).toVar();
            Loop({ start: int(0), end: int(hi ? B.ssrMarch[1] : 24), type: "int", condition: "<" }, ({ i }) => {
              If(i.greaterThanEqual(marchN), () => { Break(); });
              prevPos.assign(pos);
              pos.addAssign(R.mul(stepLen));
              stepLen.mulAssign(growthN);
              const cp = clipXYW(C, pos).toVar();
              If(cp.z.lessThanEqual(0.0), () => { Break(); });
              const muv = cp.xy.div(cp.z).mul(0.5).add(0.5).toVar();
              If(muv.x.lessThan(0.0).or(muv.x.greaterThan(1.0))
                .or(muv.y.lessThan(0.0)).or(muv.y.greaterThan(1.0)), () => { Break(); });
              const dz = ssrViewPos(muv).z.sub(pos.z).toVar();
              // SSR THICKNESS gate; far reject scales with the step.
              If(dz.greaterThan(C.ssrThick).and(dz.lessThan(max(float(5.0), stepLen.mul(1.5)))), () => {
                const aP = vec3(prevPos).toVar();
                const bP = vec3(pos).toVar();
                Loop({ start: int(0), end: int(hi ? B.ssrRefine[1] : 4), type: "int", condition: "<" }, ({ i }) => {
                  If(i.greaterThanEqual(refineN), () => { Break(); });
                  const mid = aP.add(bP).mul(0.5).toVar();
                  const mc = clipXYW(C, mid).toVar();
                  const midUV = mc.xy.div(mc.z).mul(0.5).add(0.5).toVar();
                  If(ssrViewPos(midUV).z.sub(mid.z).greaterThan(0.20), () => {
                    bP.assign(mid);
                  }).Else(() => {
                    aP.assign(mid);
                  });
                });
                const fc = clipXYW(C, bP).toVar();
                const huv = fc.xy.div(fc.z).mul(0.5).add(0.5).toVar();
                const hP = vec3(ssrViewPos(huv)).toVar();
                const hdx = ssrViewPos(huv.add(vec2(nT.x, 0.0))).sub(hP).toVar();
                const hdy = ssrViewPos(huv.add(vec2(0.0, nT.y))).sub(hP).toVar();
                const hcr = cross(hdx, hdy).toVar();
                const hcl = length(hcr).toVar();
                const hN = select(hcl.greaterThan(1e-6), hcr.div(hcl), upVSn).toVar();
                If(hN.z.lessThan(0.0), () => { hN.assign(hN.negate()); });
                const selfHit = carDomEarly.not().and(dot(hN, upVSn).greaterThan(0.55));
                If(selfHit, () => { Continue(); });
                hitUV.assign(huv);
                hitDist.assign(length(bP.sub(P)));
                const e = abs(hitUV.sub(0.5)).mul(2.0).toVar();
                hit.assign(pow(max(e.x, e.y), 4.0).oneMinus());   // screen-edge fade
                found.assign(1.0);
                Break();
              });
            });
            // Vertical light-smear streak taps + contact hardening (COMPOSITE_FS).
            const hitCol = vec3(0.0).toVar();
            const carDom = carTerm.greaterThan(roadTerm);
            If(found.greaterThan(0.5), () => {
              const carSoft = clamp(float(1.4).sub(C.carGloss).mul(0.5), 0.0, 1.0);
              const streak = select(carDom,
                C.carReflect.mul(carSoft.mul(0.030).add(0.006)),
                C.reflect.mul(clamp(C.ssrTopUV.sub(vUV.y).div(C.ssrTopUV), 0.0, 1.0).mul(0.022).add(0.010))).toVar();
              streak.mulAssign(mix(float(0.3), float(1.6), clamp(hitDist.div(25.0), 0.0, 1.0)));
              if (poolPx) streak.mulAssign(poolPx.mul(0.75).oneMinus());   // wetHi: still water barely smears
              const sTap = (k) => sceneT.sample(TL(hitUV.add(vec2(0.0, streak.mul(k))))).rgb;
              const w0 = 0.30, w1 = 0.24, w2 = 0.15, w3 = 0.08, w4 = 0.04;
              If(quality.greaterThan(1.5), () => { hitCol.assign(sTap(0.0)); })
                .ElseIf(quality.greaterThan(0.5), () => {
                  hitCol.assign(sTap(0.0).mul(w0).add(sTap(-0.5).add(sTap(0.5)).mul(w1)).div(w0 + 2 * w1));
                }).Else(() => {
                  hitCol.assign(sTap(0.0).mul(w0)
                    .add(sTap(-0.5).mul(w1)).add(sTap(-1.0).mul(w2))
                    .add(sTap(-1.6).mul(w3)).add(sTap(-2.3).mul(w4))
                    .add(sTap(0.5).mul(w1)).add(sTap(1.0).mul(w2)));
                  hitCol.divAssign(w0 + 2 * w1 + 2 * w2 + w3 + w4);
                });
              // ssrHi ROUGH BLUR (hi only): a horizontal cone that widens with the hit distance and the receiver's
              // roughness (car paint: CAR GLOSS; road: a fixed porous 0.55), each tap firefly-weighted 1/(1+luma).
              if (hi) {
                If(hq, () => {
                  const rough = select(carDom, carSoft, float(0.55)).mul(clamp(hitDist.div(30.0), 0.15, 1.0)).toVar();
                  if (poolPx) rough.mulAssign(poolPx.mul(0.85).oneMinus());   // wetHi: the puddle mirrors, the film blurs
                  const sx = rough.mul(C.reflTexel.x).mul(6.0).toVar();
                  const rAcc = vec3(hitCol).toVar();
                  const rW = float(1.0).toVar();
                  for (const [k, g] of [[-2, 0.35], [-1, 0.7], [1, 0.7], [2, 0.35]]) {
                    const tap = vec3(sceneT.sample(TL(hitUV.add(vec2(sx.mul(k), 0.0)))).rgb).toVar();
                    const w = float(g).div(luma601(tap).add(1.0)).toVar();
                    rAcc.addAssign(tap.mul(w));
                    rW.addAssign(w);
                  }
                  hitCol.assign(rAcc.div(rW));
                });
              }
            });
            // Miss fallback: horizon-vs-zenith by the reflection's up-ness,
            // measured against the ROAD PLANE — R.y is view-space y, which only
            // tracks up while the camera is level, and the cockpit pitches with
            // the road.
            const skyRefl = mix(C.reflSkyHi, C.reflSkyLo, clamp(dot(R, upVSn), 0.0, 1.0));
            const conf = select(found.greaterThan(0.5), clamp(hit, 0.0, 1.0), float(0.0)).toVar();
            const reflCol = mix(skyRefl, hitCol, conf).toVar();
            reflCol.mulAssign(aoV.mul(aoV));           // Lagarde specular occlusion
            reflCol.assign(reflCol.div(reflCol.mul(0.35).add(1.0)));   // soft-clip
            // SSR changes WHAT the road mirrors, never HOW MUCH: a hit/miss step
            // in the substitution turned reflected CONTENT into a change of
            // SURFACE (glossy vs matte patches). Car paint keeps its
            // confidence-scaled cover — its env cube covers every direction.
            const cover = select(carDom, conf, float(0.60)).toVar();
            // Fresnel off the SAME normal the ray used, not the bumpy Nv.
            const fres = pow(clamp(dot(Nr, V), 0.0, 1.0).oneMinus(), 3.0).toVar();   // #7438: a dot > 1 made pow's base < 0
            const strength = ssrGate.mul(select(carDom,
              fres.mul(0.45).add(0.50), fres.mul(0.42).add(0.55))).toVar();
            const gateSrc = select(carDom, C.carReflect, C.reflect);
            strength.mulAssign(min(gateSrc.div(0.20), 1.0));
            // Soft fade below the hard 0.62 gate — no seam js/render/glx/shaders/glsl-post.js.
            strength.mulAssign(smoothstep(C.ssrTopUV.sub(0.06), C.ssrTopUV, vUV.y).oneMinus());
            const mixAmt = clamp(strength.mul(cover), 0.0, select(carDom, float(0.85), float(0.80)));
            const mirrored = select(carDom,
              c.mul(0.22).add(reflCol.mul(0.88)),
              c.mul(0.10).add(reflCol.mul(0.92)));
            c.assign(mix(c, mirrored, mixAmt));
          });
          }); // receiver range
        });

        // Exposure before tone-mapping js/render/glx/shaders/glsl-post.js.
        c.mulAssign(C.exposure);

        // Bloom with the highlight-suppression knee, exposure-matched (COMPOSITE_FS).
        const bloomSample = vec3(0.0).toVar();
        If(C.bloomAmt.greaterThan(0.001), () => {
          bloomSample.assign(bloomTexN.sample(TL(vUV)).rgb);
          const bloomMask = clamp(max(c.r, max(c.g, c.b)).sub(0.7), 0.0, 0.3)
            .div(0.3).mul(C.bloomKnee).oneMinus();
          c.addAssign(bloomSample.mul(C.bloomAmt).mul(bloomMask).mul(C.exposure));
        });

        // LENS DIRT veil js/render/glx/shaders/glsl-post.js: grime scatters the bright-pass.
        // TLX-P5-3 exact gate (uniform): dirt feeds only bloomSample (0 with bloom off) and the on-screen flare.
        const dirt = float(0.0).toVar();
        If(C.lensDirt.greaterThan(0.001).and(C.bloomAmt.greaterThan(0.001).or(C.flareStr.greaterThan(0.0)
          .and(C.sunUV.x.greaterThanEqual(0.0)).and(C.sunUV.x.lessThanEqual(1.0))
          .and(C.sunUV.y.greaterThanEqual(0.0)).and(C.sunUV.y.lessThanEqual(1.0)))), () => {
          dirt.assign(dirtT.sample(TL(vUV)).r);
          c.addAssign(bloomSample.mul(C.exposure).mul(dirt).mul(C.lensDirt).mul(2.2));
        });

        // Screen-space sun shafts: 8 radial bright-pass taps js/render/glx/shaders/glsl-post.js.
        // Bloom-gated: the taps read the bright-pass; a shed chain is * 0.
        If(C.sunShaft.greaterThan(0.0).and(C.bloomAmt.greaterThan(0.001)), () => {
          const toSun = C.sunUV.sub(vUV).toVar();
          const dist = length(toSun).toVar();
          // Outer-reach early-out (glsl-post.js, wgsl-post.js carry the same):
          // the radial weight below hits an EXACT 0.0 at dist = shaftSpread/2.6,
          // so past it all eight dependent bloom taps were accumulated and then
          // added as +0.0 — over half of a day frame at the shipped spread. The
          // guard is the radial line's own expression, so it cannot drift from
          // the predicate "radial > 0".
          If(dist.greaterThan(0.005)
            .and(dist.mul(float(2.6).div(max(C.shaftSpread, float(1e-3)))).lessThan(1.0)), () => {
            const stp = toSun.div(dist).mul(min(dist, 0.40)).div(8.0).toVar();
            const shaft = vec3(0.0).toVar();
            const ign = ignoise(fragXY);
            const uvi = vUV.add(stp.mul(ign)).toVar();
            const decay = float(1.0).toVar();
            Loop({ start: int(0), end: int(8), type: "int", condition: "<" }, () => {
              uvi.addAssign(stp);
              const suv2 = clamp(uvi, vec2(0.0), vec2(1.0)).toVar();
              const reach = float(0.32).mul(C.shaftSpread);
              const sw = clamp(length(suv2.sub(C.sunUV)).div(reach), 0.0, 1.0).oneMinus().toVar();
              shaft.addAssign(bloomTexN.sample(TL(suv2)).rgb.mul(decay.mul(sw).mul(sw)));
              decay.mulAssign(C.shaftDecay);           // SUN-SHAFT REACH knob
            });
            shaft.divAssign(8.0);
            const radial = clamp(dist.mul(float(2.6).div(C.shaftSpread)), 0.0, 1.0).oneMinus();
            c.addAssign(shaft.mul(C.sunShaft).mul(radial).mul(radial).mul(0.60));
          });
        });

        If(C.hdrGradeOn.greaterThan(0.5).and(C.sceneHdr.greaterThan(0.5)), () => { hdrGradeT(c); });
        toneOutT(c, C.sceneHdr);

        colourGradeT(c);

        const sunVis = float(0.0).toVar();
        If(C.flareStr.greaterThan(0.0)
          .and(C.sunUV.x.greaterThanEqual(0.0)).and(C.sunUV.x.lessThanEqual(1.0))
          .and(C.sunUV.y.greaterThanEqual(0.0)).and(C.sunUV.y.lessThanEqual(1.0)), () => {
          sunVis.assign(smoothstep(0.9990, 0.9999, depthAt(C.sunUV)));
        });
        const flare = vec3(0.0).toVar();
        If(C.flareStr.greaterThan(0.0).and(sunVis.greaterThan(0.0))
          .and(C.sunUV.x.greaterThanEqual(0.0)).and(C.sunUV.x.lessThanEqual(1.0))
          .and(C.sunUV.y.greaterThanEqual(0.0)).and(C.sunUV.y.lessThanEqual(1.0)), () => {
          const streakY = exp(abs(vUV.y.sub(C.sunUV.y)).mul(-110.0));
          const streakX = exp(abs(vUV.x.sub(C.sunUV.x)).mul(C.flareStreak).negate());
          flare.addAssign(vec3(1.0, 0.80, 0.52).mul(streakY.mul(streakX).mul(0.75)));
          const streakX2 = exp(abs(vUV.x.sub(C.sunUV.x)).mul(-10.0));
          flare.addAssign(vec3(1.0, 0.92, 0.78)
            .mul(exp(abs(vUV.y.sub(C.sunUV.y)).mul(-320.0))).mul(streakX2).mul(C.flareStreak2));
          const toCenter = vec2(0.5).sub(C.sunUV).toVar();
          const d0 = length(vUV.sub(C.sunUV.add(toCenter.mul(0.5))));
          flare.addAssign(vec3(1.0, 0.88, 0.65).mul(float(1.0).sub(smoothstep(0.020, 0.055, d0))).mul(0.35));
          const d1 = length(vUV.sub(C.sunUV.add(toCenter.mul(1.3))));
          flare.addAssign(vec3(0.70, 0.60, 1.00).mul(float(1.0).sub(smoothstep(0.012, 0.038, d1))).mul(0.25));
          const d2 = length(vUV.sub(C.sunUV.add(toCenter.mul(1.8))));
          flare.addAssign(vec3(0.50, 1.00, 0.70).mul(float(1.0).sub(smoothstep(0.008, 0.028, d2))).mul(0.18));
          flare.mulAssign(C.flareStr.mul(sunVis));
          If(C.lensDirt.greaterThan(0.001), () => {   // dirt breaks the flare up
            flare.mulAssign(mix(float(1.0), dirt.mul(2.2).add(0.35),
              clamp(C.lensDirt.mul(2.0), 0.0, 0.85)));
          });
          flare.assign(flare.div(flare.mul(0.6).add(1.0)));   // soft-clip
        });
        c.addAssign(flare);

        // Vignette — aspect-corrected circular falloff js/render/glx/shaders/glsl-post.js.
        const q = vec2(vUV.sub(0.5)).toVar();
        q.x.mulAssign(C.vigAspect);
        const vr = length(q).mul(C.vigNorm);
        // Outer edge is the CORNER (vr is corner-normalised, so exactly
        // 0.70710678 at every aspect), not 0.95. The old form ran edge0 > edge1
        // and could never finish its ramp, so VIGNETTE could not reach black and
        // REACH swung corner darkening 28x. Mirrors js/render/glx/shaders/glsl-post.js.
        const vig = smoothstep(min(C.vigSoft, 0.69), 0.70710678, vr).oneMinus();
        c.mulAssign(mix(C.vignette, float(1.0), vig));

        // Triangular-PDF LDR dither, golden-ratio time-stepped js/render/glx/shaders/glsl-post.js.
        ditherT(c, fragXY);
        // FILM GRAIN: luminance-weighted animated noise js/render/glx/shaders/glsl-post.js.
        If(C.grain.greaterThan(0.001), () => {
          const gUV = vUV.add(vec2(fract(C.grainTime.mul(1.37)), fract(C.grainTime.mul(0.61))).mul(3.17));
          const gn = fract(sin(dot(gUV, vec2(93.9898, 47.233))).mul(61237.312)).sub(0.5);
          const gLuma = luma601(c);
          c.addAssign(vec3(gn.mul(C.grain).mul(abs(gLuma.sub(0.5)).mul(1.4).oneMinus())));
        });
        // #14265: on a motion-blur frame the alpha is the raw car tag, so tsl-gi.js's blur reads one texture a step.
        // Motion blur writes alpha 1 and is the only reader; TAA, FXAA and SGSR read rgb (tsl-gi.test.mjs #14265 pins it).
        const outA = float(1.0).toVar();
        If(C.tagA.greaterThan(0.5), () => { outA.assign(tagT.sample(TL(vUV)).r); });
        return vec4(c, outA);
      })();
    }
    const composite = {
      U: C, V: compV, tex: { bloom: bloomTexN, ssao: ssaoTexN, godray: godrayTexN }, grOffTex,
      mat: passMaterial(compositeFrag(false), "tlx-post-comp" + aoFullKey + ssrReceiverKey + hdrPeakKey),
    };
    // tlx-post.js swaps composite.mat between these two per frame (the shed / cinema can turn the extras off).
    if (HI && GIM && (HI.ssrHi || HI.ssgi)) {
      composite.matBase = composite.mat;
      composite.matHi = passMaterial(compositeFrag(true), "tlx-post-comp-hi" + (WET_HI ? "+wet" : "") + aoFullKey + ssrReceiverKey + hdrPeakKey);
      composite.tex.gi = giTexN; composite.giOffTex = giOffTex;
    }

    /* FXAA 3.11 QUALITY (FXAA_FS in js/render/glx/shaders/glsl-post.js): the
     *    edge-walk form. Orientation from the 3x3 luma neighbourhood, a walk
     *    along the edge both ways (8 steps, preset-13 spacing, unrolled: the
     *    step table is a JS array), a blend by position along the span plus a
     *    sub-pixel term. The flat-area early-out keeps its constants
     *    (lMax-lMin < max(0.04, lMax*0.125)) so flat regions stay pixel-exact. */
    const mirrorTex = texture(ctx.blackTex);
    const mirrorGradeTex = texture(ctx.blackTex);   // #7813: the grade pre-pass's own node on the mirror target
    const mirrorU = { rect: uniform(new THREE.Vector4(0, 0, 1, 1)), hdr: uniform(1), flip: uniform(1) };   // flip 0: the broadcast PiP
    const fxaaTex = VP.tex(texture(ctx.blackTex));
    const fxaaV = VP.view();
    // mir 1: the mirror inset is drawn INSIDE this pass (hunt D8; mirrorU's
    // rect / hdr / flip, its own texture node on the same mirror target).
    const fxaaMirTex = texture(ctx.blackTex);
    // Three shares sampler uniforms by texture UUID at first compile. Each lens
    // slot needs its own filterable placeholder when the race warms without a visor.
    function lensSampler() {
      const lensPlaceholder = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      lensPlaceholder.minFilter = lensPlaceholder.magFilter = THREE.LinearFilter;
      lensPlaceholder.needsUpdate = true;
      if (ctx.ownTexture) ctx.ownTexture(lensPlaceholder);
      return texture(lensPlaceholder);
    }
    const bendTex = lensSampler(), lightTex = lensSampler(), waterTex = lensSampler();
    const water = uniform(new THREE.Vector2());
    const waterSample = Fn(([input, surfaceUV]) => {
      const uv = vec2(input).toVar();
      If(water.x.greaterThan(0), () => {
        const sample = waterTex.sample(surfaceUV).level(0);
        // RG8 neutral is exactly 128/255; alpha keeps clean glass pixel-identical.
        const delta = sample.rg.sub(128 / 255).mul(water).mul(sample.a);
        uv.assign(clamp(uv.add(delta), vec2(0.0), vec2(1.0)));
      });
      return uv;
    });
    const waterUV = (input, surfaceUV = input) => waterSample(input, surfaceUV);
    const fxaaU = { lightBlend: uniform(0), bend: uniform(new THREE.Vector2()), texel: uniform(new THREE.Vector2()), mir: uniform(0) };
    const fxLuma = (cc) => luma601(cc);
    const FXAA_STEP = [1.0, 1.5, 2.0, 2.0, 2.0, 2.0, 4.0, 12.0];
    const FXAA_SUBPIX = labFxaaSubpix();
    const fxaa = {
      tex: fxaaTex, U: fxaaU, V: fxaaV, mirTex: fxaaMirTex, bendTex, lightTex, waterTex, water, waterUV,
      mat: passMaterial(Fn(() => {
        const suv = vec2(VP.uv(fxaaV)).toVar();
        const mf = vec2(screenCoordinate).toVar();
        If(fxaaU.bend.x.greaterThan(0), () => {
          const delta = bendTex.sample(suv).level(0).rg.sub(0.5).mul(fxaaU.bend).toVar();
          suv.addAssign(delta);
          mf.addAssign(delta.mul(TSL.screenSize));
        });
        const wetUV = waterUV(suv, VP.uv(fxaaV)).toVar();
        mf.addAssign(wetUV.sub(suv).mul(TSL.screenSize));
        suv.assign(wetUV);
        const vUV = vec2(suv.x, suv.y.oneMinus()).toVar();
        const t = vec2(fxaaU.texel).toVar();
        const fxL = (p) => fxLuma(fxaaTex.sample(TL(p)).rgb);
        // The mipmapped mirror RT has identity UV mapping. Analytic gradients
        // preserve its LOD inside a varying inset guard; dFdx/dFdy nodes can
        // be emitted lazily inside that guard and would be nonuniform.
        const mp = mf.sub(mirrorU.rect.xy).div(mirrorU.rect.zw).toVar();
        const mu = vec2(mix(mp.x, mp.x.oneMinus(), mirrorU.flip), mp.y).toVar();
        const mx = vec2(mix(float(1), float(-1), mirrorU.flip).div(mirrorU.rect.z), 0).toVar();
        const my = vec2(0, float(1).div(mirrorU.rect.w)).toVar();
        // Inside the rect the inset OVERWRITES (the mirror pass's NoBlending
        // quad covered exactly these pixel centres; the rect is integer px), so
        // those pixels take the mirror alone and skip FXAA: before, they ran the
        // full FXAA body (up to 23 taps) and kept the mirror colour live across
        // it, only to discard the result.
        const res = vec3(0.0).toVar();
        If(fxaaU.mir.greaterThan(0.5).and(mf.x.greaterThanEqual(mirrorU.rect.x))
          .and(mf.x.lessThan(mirrorU.rect.x.add(mirrorU.rect.z)))
          .and(mf.y.greaterThanEqual(mirrorU.rect.y))
          .and(mf.y.lessThan(mirrorU.rect.y.add(mirrorU.rect.w))), () => {
          // #7813: the inset arrives GRADED (mirror.grade, a mirror-sized pre-pass, tlx-post.js gradeMirror): no tone
          // math here, so this fullscreen program stays small (CI llvmpipe lost the device on the inlined grade).
          res.assign(fxaaMirTex.sample(mu).grad(mx, my).rgb);
        }).Else(() => {
          const cM = vec3(fxaaTex.sample(TL(vUV)).rgb).toVar();
          res.assign(cM);
          const lM = fxLuma(cM).toVar();
          const lN = fxL(vUV.add(vec2(0.0, t.y.negate()))).toVar();
          const lS = fxL(vUV.add(vec2(0.0, t.y))).toVar();
          const lW = fxL(vUV.add(vec2(t.x.negate(), 0.0))).toVar();
          const lE = fxL(vUV.add(vec2(t.x, 0.0))).toVar();
          const lMin = min(lM, min(min(lN, lS), min(lW, lE))).toVar();
          const lMax = max(lM, max(max(lN, lS), max(lW, lE))).toVar();
          const range = lMax.sub(lMin).toVar();
          // Flat areas stay pixel-exact (the early-out).
          If(range.greaterThanEqual(max(float(0.04), lMax.mul(0.125))), () => {
            const lNW = fxL(vUV.add(vec2(t.x.negate(), t.y.negate()))).toVar();
            const lNE = fxL(vUV.add(vec2(t.x, t.y.negate()))).toVar();
            const lSW = fxL(vUV.add(vec2(t.x.negate(), t.y))).toVar();
            const lSE = fxL(vUV.add(t)).toVar();
            const lNS = lN.add(lS).toVar(), lWE = lW.add(lE).toVar();
            const edgeH = abs(lW.mul(-2.0).add(lNW).add(lSW)).add(abs(lM.mul(-2.0).add(lNS)).mul(2.0)).add(abs(lE.mul(-2.0).add(lNE).add(lSE)));
            const edgeV = abs(lN.mul(-2.0).add(lNW).add(lNE)).add(abs(lM.mul(-2.0).add(lWE)).mul(2.0)).add(abs(lS.mul(-2.0).add(lSW).add(lSE)));
            const horz = edgeH.greaterThanEqual(edgeV).toVar();
            const subpix = clamp(abs(lNS.add(lWE).mul(2.0).add(lNW).add(lSW).add(lNE).add(lSE).div(12.0).sub(lM)).div(range), 0.0, 1.0).toVar();
            subpix.assign(subpix.mul(-2.0).add(3.0).mul(subpix).mul(subpix));
            subpix.assign(subpix.mul(subpix).mul(FXAA_SUBPIX));
            const l1 = select(horz, lN, lW).toVar(), l2 = select(horz, lS, lE).toVar();
            const g1 = l1.sub(lM).toVar(), g2 = l2.sub(lM).toVar();
            const pair1 = abs(g1).greaterThanEqual(abs(g2)).toVar();
            const gradScaled = max(abs(g1), abs(g2)).mul(0.25).toVar();
            const lenSign = select(pair1, select(horz, t.y, t.x).negate(), select(horz, t.y, t.x)).toVar();
            const lAvg = select(pair1, l1, l2).add(lM).mul(0.5).toVar();
            const posB = select(horz, vec2(vUV.x, vUV.y.add(lenSign.mul(0.5))), vec2(vUV.x.add(lenSign.mul(0.5)), vUV.y)).toVar();
            const off = select(horz, vec2(t.x, 0.0), vec2(0.0, t.y)).toVar();
            const posN = posB.sub(off.mul(FXAA_STEP[0])).toVar();
            const posP = posB.add(off.mul(FXAA_STEP[0])).toVar();
            const endN = fxL(posN).sub(lAvg).toVar();
            const endP = fxL(posP).sub(lAvg).toVar();
            const doneN = abs(endN).greaterThanEqual(gradScaled).toVar();
            const doneP = abs(endP).greaterThanEqual(gradScaled).toVar();
            for (let i = 1; i < FXAA_STEP.length; i++) {
              If(doneN.not(), () => {
                posN.subAssign(off.mul(FXAA_STEP[i]));
                endN.assign(fxL(posN).sub(lAvg));
                doneN.assign(abs(endN).greaterThanEqual(gradScaled));
              });
              If(doneP.not(), () => {
                posP.addAssign(off.mul(FXAA_STEP[i]));
                endP.assign(fxL(posP).sub(lAvg));
                doneP.assign(abs(endP).greaterThanEqual(gradScaled));
              });
            }
            const dstN = select(horz, vUV.x.sub(posN.x), vUV.y.sub(posN.y)).toVar();
            const dstP = select(horz, posP.x.sub(vUV.x), posP.y.sub(vUV.y)).toVar();
            const mLow = lM.sub(lAvg).lessThan(0.0).toVar();
            const goodN = endN.lessThan(0.0).notEqual(mLow);
            const goodP = endP.lessThan(0.0).notEqual(mLow);
            const nearN = dstN.lessThan(dstP);
            const dst = min(dstN, dstP);
            const good = select(nearN, goodN, goodP);
            const pixOff = select(good, dst.negate().div(dstN.add(dstP)).add(0.5), float(0.0));
            const o = max(pixOff, subpix).mul(lenSign).toVar();
            const pos = select(horz, vec2(vUV.x, vUV.y.add(o)), vec2(vUV.x.add(o), vUV.y));
            res.assign(fxaaTex.sample(TL(pos)).rgb);
          });
        });
        If(fxaaU.lightBlend.greaterThan(0), () => {
          const light = lightTex.sample(VP.uv(fxaaV)).level(0).toVar();
          // The canvas upload carries premultiplied light in display colour space.
          res.assign(res.mul(select(fxaaU.lightBlend.greaterThan(1), float(1), light.a.oneMinus())).add(light.rgb));
        });
        return vec4(res, 1.0);
      })(), "tlx-post-fxaa"),
    };

    /* SGSR1 spatial upscale (SGSR_FS in glsl-post.js) — present-size
     *    [Qualcomm SGSR1, BSD-3-Clause: conditions and disclaimer in vendor/sgsr/LICENSE]
     *    reconstruct from render-size LDR/FXAA. 4-tap gatherComp (no
     *    textureGather) for GLX/WGX parity. Flag-gated in tlx-post.js. */
    const sgsrTex = VP.tex(texture(ctx.blackTex));
    const sgsrU = { viewport: uniform(new THREE.Vector4(1, 1, 1, 1)) }; // (1/w,1/h,w,h)
    // Fixed targets (VP.enabled): plain 1 = the bilinear read only, the stand-in for the
    // browser's canvas upscale when SGSR itself is not the player's choice.
    if (VP.enabled) sgsrU.plain = uniform(1);
    const sgsrV = VP.view();
    const sgsr = {
      tex: sgsrTex, U: sgsrU, V: sgsrV,
      mat: passMaterial(Fn(() => {
        const EdgeThreshold = float(8.0 / 255.0);
        const EdgeSharpness = float(2.0);
        const suv = waterUV(VP.uv(sgsrV)).toVar();
        const vUV = vec2(suv.x, suv.y.oneMinus()).toVar();
        const vp = vec4(sgsrU.viewport).toVar();
        const t = vec2(vp.x, vp.y).toVar();
        const rgb = vec3(sgsrTex.sample(TL(vUV)).rgb).toVar();
        const color = vec4(rgb, rgb.g).toVar();
        const outC = vec3(rgb).toVar();
        const imgCoord = vUV.mul(vec2(vp.z, vp.w)).add(vec2(-0.5, 0.5)).toVar();
        const imgCoordPixel = floor(imgCoord).toVar();
        const coord0 = imgCoordPixel.mul(t).toVar();
        const pl = imgCoord.sub(imgCoordPixel).toVar();
        // gatherComp: ES 3.1 order (x0,y1),(x1,y1),(x1,y0),(x0,y0) on green
        const gatherG = (p) => {
          const a = sgsrTex.sample(TL(p.add(vec2(0.0, t.y)))).g;
          const b = sgsrTex.sample(TL(p.add(t))).g;
          const c = sgsrTex.sample(TL(p.add(vec2(t.x, 0.0)))).g;
          const d = sgsrTex.sample(TL(p)).g;
          return vec4(a, b, c, d);
        };
        const left0 = gatherG(coord0).toVar();
        const edgeVote = abs(left0.z.sub(left0.y))
          .add(abs(color.w.sub(left0.y)))
          .add(abs(color.w.sub(left0.z))).toVar();
        const sharpGate = VP.enabled ? edgeVote.greaterThan(EdgeThreshold).and(sgsrU.plain.lessThan(0.5))
          : edgeVote.greaterThan(EdgeThreshold);
        If(sharpGate, () => {
          const coord = vec2(coord0.x.add(t.x), coord0.y).toVar();
          const right0 = gatherG(coord.add(vec2(t.x, 0.0))).toVar();
          const ud0 = gatherG(coord.add(vec2(0.0, t.y.negate()))).toVar();
          const ud1 = gatherG(coord.add(vec2(0.0, t.y))).toVar();
          const upDown = vec4(ud0.w, ud0.z, ud1.y, ud1.x).toVar();
          const mean = left0.y.add(left0.z).add(right0.x).add(right0.w).mul(0.25).toVar();
          const left = left0.sub(vec4(mean)).toVar();
          const right = right0.sub(vec4(mean)).toVar();
          const ud = upDown.sub(vec4(mean)).toVar();
          const colorW = color.w.sub(mean).toVar();
          const sum = abs(left.x).add(abs(left.y)).add(abs(left.z)).add(abs(left.w))
            .add(abs(right.x)).add(abs(right.y)).add(abs(right.z)).add(abs(right.w))
            .add(abs(ud.x)).add(abs(ud.y)).add(abs(ud.z)).add(abs(ud.w)).toVar();
          const std = float(2.181818).div(max(sum, float(1e-4))).toVar();
          const fastLanczos2 = (x) => {
            const wA0 = x.sub(4.0).toVar();
            const wB = x.mul(wA0).sub(wA0).toVar();
            const wA = wA0.mul(wA0);
            return wB.mul(wA);
          };
          const weightY = (dx, dy, c) => {
            const x = dx.mul(dx).add(dy.mul(dy)).mul(0.55)
              .add(clamp(abs(c).mul(std), float(0.0), float(1.0)));
            const w = fastLanczos2(x);
            return vec2(w, w.mul(c));
          };
          let aWY = weightY(pl.x, pl.y.add(1.0), ud.x).toVar();
          aWY.assign(aWY.add(weightY(pl.x.sub(1.0), pl.y.add(1.0), ud.y)));
          aWY.assign(aWY.add(weightY(pl.x.sub(1.0), pl.y.sub(2.0), ud.z)));
          aWY.assign(aWY.add(weightY(pl.x, pl.y.sub(2.0), ud.w)));
          aWY.assign(aWY.add(weightY(pl.x.add(1.0), pl.y.sub(1.0), left.x)));
          aWY.assign(aWY.add(weightY(pl.x, pl.y.sub(1.0), left.y)));
          aWY.assign(aWY.add(weightY(pl.x, pl.y, left.z)));
          aWY.assign(aWY.add(weightY(pl.x.add(1.0), pl.y, left.w)));
          aWY.assign(aWY.add(weightY(pl.x.sub(1.0), pl.y.sub(1.0), right.x)));
          aWY.assign(aWY.add(weightY(pl.x.sub(2.0), pl.y.sub(1.0), right.y)));
          aWY.assign(aWY.add(weightY(pl.x.sub(2.0), pl.y, right.z)));
          aWY.assign(aWY.add(weightY(pl.x.sub(1.0), pl.y, right.w)));
          let finalY = aWY.y.div(max(aWY.x, float(1e-4))).toVar();
          const maxY = max(max(left.y, left.z), max(right.x, right.w));
          const minY = min(min(left.y, left.z), min(right.x, right.w));
          finalY.assign(clamp(EdgeSharpness.mul(finalY), minY, maxY));
          const deltaY = clamp(finalY.sub(colorW), float(-23.0 / 255.0), float(23.0 / 255.0));
          const peak = HDR_OUT ? C.hdrPeak : float(1.0);
          outC.assign(clamp(rgb.add(deltaY), vec3(0.0), vec3(peak)));
        });
        return vec4(outC, 1.0);
      })(), "tlx-post-sgsr"),
    };

    /* BLIT (debug ?viz= bisect): paint any chain texture to the canvas.
     *    mono=1 spreads .r to rgb (SSAO); gain rescales HDR sources. */
    const blitTex = VP.tex(texture(ctx.blackTex));
    const blitU = { mono: uniform(0), gain: uniform(1) };
    const blitV = VP.view();
    const blit = {
      tex: blitTex, U: blitU, V: blitV,
      mat: passMaterial(Fn(() => {
        const suv = vec2(VP.uv(blitV)).toVar();
        const vUV = vec2(suv.x, suv.y.oneMinus()).toVar();
        const s = vec4(blitTex.sample(TL(vUV))).toVar();
        const c = select(blitU.mono.greaterThan(0.5), vec3(s.r), s.rgb).mul(blitU.gain);
        return vec4(clamp(c, vec3(0.0), vec3(1.0)), 1.0);
      })(), "tlx-post-blit"),
    };

    /* MIRROR (the rear-view mirror, js/render/shared/mirror-pass.js): the
     *    mirror target drawn into the HUD rect by a viewport-limited pass
     *    (tlx-post.js; on the FXAA path inside the FXAA pass), FLIPPED left-right here — a negative-x projection would
     *    invert winding and FrontSide-cull the world. U.rect is that rect in
     *    top-left target pixels, the space screenCoordinate is in on both three
     *    backends. Exposure, the HDR grade, the tone curve, the colour grade
     *    and the dither are the composite's own uniforms and builders (C,
     *    hdrGradeT, toneOutT, colourGradeT, ditherT), so the inset sits in the
     *    frame's look. */
    const mirror = {
      tex: mirrorTex, U: mirrorU,
      mat: passMaterial(Fn(() => vec4(mirrorTone(mirrorSample(mirrorTex)), 1.0))(), "tlx-post-mirror" + hdrPeakKey),
      // #7813: the FXAA fold's inset, graded ahead of FXAA into a target the size of the mirror rect (tlx-post.js
      // gradeMirror): the same mirrorTone on the same mirror target. That target IS rect-sized, so screenCoordinate /
      // rect.zw is its own uv, top-left as in mirrorSample; the flip stays with the fold's tap. Implicit derivatives
      // pick the mirror's mip as the fold's explicit ones did.
      grade: { tex: mirrorGradeTex,
        mat: passMaterial(Fn(() => vec4(mirrorTone(vec3(mirrorGradeTex.sample(vec2(screenCoordinate).div(mirrorU.rect.zw)).rgb)
          .toVar()), 1.0))(), "tlx-post-mirror-grade" + hdrPeakKey) },
    };
    // The inset's two halves, shared by this pass (the SGSR path) and the FXAA
    // fold: the flipped tap at this fragment, then the composite's grade, tone
    // curve and dither (hoisted: FXAA is built above).
    function mirrorSample(texN) {
      const p = vec2(screenCoordinate).sub(mirrorU.rect.xy).div(mirrorU.rect.zw).toVar();
      return vec3(texN.sample(vec2(mix(p.x, p.x.oneMinus(), mirrorU.flip), p.y)).rgb).toVar();
    }
    // #7673: the composite's own sequence on BOTH source types — exposure, the HDR grade (HDR source, grade on), the
    // filmic curve or the 8-bit clamp, the colour grade, the dither. Before, an 8-bit mirror target took none of it
    // (raw colour beside a graded frame) and an HDR one skipped the HDR grade and the hdrOut stretch.
    function mirrorTone(c) {
      const t = vec3(c.mul(C.exposure)).toVar();
      // Also gated on the FRAME's target type: the grade's tone/lift/gain uniforms are uploaded only for an HDR scene
      // (tlx-post.js), and the mirror target is allocated once, so it may outlive a rebuilt chain (#7693 review).
      If(C.hdrGradeOn.greaterThan(0.5).and(mirrorU.hdr.greaterThan(0.5)).and(C.sceneHdr.greaterThan(0.5)), () => { hdrGradeT(t); });
      toneOutT(t, mirrorU.hdr);
      colourGradeT(t);
      ditherT(t, vec2(screenCoordinate.xy));
      return t;
    }

    // The desktop-tier passes that do not live in this closure (tsl-gi.js): GTAO, SSGI, focus, DoF, motion blur.
    const buildGi = (plan) => GIM.build(THREE, TSL, {
      // GL bottom-left uv of the pass's own fragment (phys targets never build these, so VP is the identity here).
      passUV: () => { const suv = vec2(VP.uv(VP.view())).toVar(); return vec2(suv.x, suv.y.oneMinus()).toVar(); },
      passMaterial, depthAt, depthAt0, TL, sceneT, tagT, viewPosNdc, clipXYW, perspU, ssaoU, contactShadowT, ignoise, luma601,
      ownTexture: ctx.ownTexture,
      // tlx-post.js: the scene's velocity attachment (null without it) and the SSGI temporal set (native WebGPU).
      velTex: ctx.velTex || null, giTemporal: !!ctx.giTemporal,
    }, plan);
    const gi = HI && GIM ? buildGi(HI) : null;
    const makePhotoFocus = GIM ? () => buildGi({ dof: true }) : null;

    return { bright, blurAO, blurGR, blurAOH, blurAOV, blurGRH, blurGRV,
             down, downFixed, upAdd, upFinal, upAddFixed, upFinalFixed, spread,
             ssao, godray, composite, fxaa, sgsr, blit, mirror, ssaoHi, godrayHi, gi, makePhotoFocus };
  }

  window.TLXShaders = Object.assign(window.TLXShaders || {}, { post, labFxaaSubpix, contactLong });
})();

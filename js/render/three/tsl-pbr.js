/* Apex 26 — BRDF and cloud-shadow leaves for the TLX lit factory.
 * Build these nodes at the same point as the former inline definitions. */
(function () {
  "use strict";

  function pbr({ TSL, U, PI, vnoise, lite: liteTier }) {
    const { Fn, max, sqrt, float, vec2, vec3, If, fract, dot, floor, mix, cameraPosition, smoothstep } = TSL;
    /* BRDF leaves (js/render/glx/shaders/glsl-lit.js) — plain node composition, inlined */
    // LAYOUT, not style. Each lobe (lamp, lamp clearcoat, sun, sun clearcoat)
    // and both env Fresnels inlined its own copy, and the fx program inlined
    // the set again. Pure arguments only — the same rule as apexMatBumpHeight.
    // GGX_A_MIN (#7604, #7437 row 3, D2 A): the 1e-6 floor below engages under a = 0.02375
    // (roughness 0.154) and there made smoother surfaces DIMMER (a puddle at 0.02 peaked at
    // 0.16, not 2e6). Floor a just above it: bit-identical for every a >= 0.024, and the
    // peak never falls as a surface gets smoother. Same constant in GLX and WGX.
    const D_GGX = Fn(([NoH, aIn]) => {
      const a = max(aIn, 0.024);
      const a2 = a.mul(a);
      const d = NoH.mul(NoH).mul(a2.sub(1.0)).add(1.0);
      return a2.div(max(d.mul(d).mul(PI), 1e-6));
    }).setLayout({ name: "apexGgx", type: "float", inputs: [
      { name: "NoH", type: "float" }, { name: "a", type: "float" }] });
    // Height-correlated Smith visibility (folds in 1/(4 NoL NoV)).
    // The view root stays a JS arrow: the lamp loop caches it in a sentinel
    // and passes it in, so a layout here would compile the sqrt twice.
    const smithViewRoot = (NoV, a) => {
      const a2 = a.mul(a);
      return sqrt(NoV.mul(NoV).mul(a2.oneMinus()).add(a2));
    };
    const V_SmithGGX = Fn(([NoV, NoL, a, viewRoot]) => {
      const a2 = a.mul(a);
      const gv = NoL.mul(viewRoot);
      const gl = NoV.mul(sqrt(NoL.mul(NoL).mul(a2.oneMinus()).add(a2)));
      return float(0.5).div(max(gv.add(gl), 1e-5));
    }).setLayout({ name: "apexSmithGGX", type: "float", inputs: [
      { name: "NoV", type: "float" }, { name: "NoL", type: "float" },
      { name: "a", type: "float" }, { name: "viewRoot", type: "float" }] });
    // Roughness-aware Schlick (f90 capped by the caller — Frostbite trick).
    const F_Schlick = Fn(([VoH, f0, f90]) => {
      const v = VoH.oneMinus();
      const v2 = v.mul(v);
      return f0.add(vec3(f90).sub(f0).mul(v2.mul(v2).mul(v)));
    }).setLayout({ name: "apexSchlick", type: "vec3", inputs: [
      { name: "VoH", type: "float" }, { name: "f0", type: "vec3" }, { name: "f90", type: "float" }] });

    /* cloud shadows (js/render/glx/shaders/glsl-lit.js) */
    // 2-octave FBM (per-pass tuning — matches LIT's cloudFBM, unrolled).
    // edge0 = the smoothstep's lower edge at the call site. Octave 2 adds at
    // most 0.25, so when s1 + 0.2501 <= edge0 the smoothstep is 0 whatever it
    // adds: return s1 (also <= edge0) and skip that vnoise. Exact — the same
    // 0 out, and the same s1 + s2 sum otherwise. Skips 50/24/9/0 % of samples
    // at cloud cover 0.1/0.3/0.5/>=0.7, 10 % of mist samples (no derivatives).
    const cloudFBM = (pIn, edge0) => {
      const c = vnoise(pIn).mul(0.5).toVar();
      If(c.add(0.2501).greaterThan(edge0), () => {
        c.addAssign(vnoise(pIn.mul(2.03).add(1.7)).mul(0.25));
      });
      return c;
    };
    // APEX cloudShadowHi (#7919 m3): sky-family fbm (127.1/311.7, tsl-sky.js). Off, this branch is not built.
    // The APEX gate GfxQuality.feature("cloudShadowHi") === true, read through TLXUtil.gfxFeature (#10700).
    const CLOUD_HI = TLXUtil.gfxFeature("cloudShadowHi", { strict: true });
    const skyHash2 = !CLOUD_HI ? null : Fn(([pIn]) => {
      const p = fract(vec2(pIn).mul(vec2(127.1, 311.7))).toVar(); p.addAssign(dot(p, p.add(34.5))); return fract(p.x.mul(p.y));
    }).setLayout({ name: "apexLitSkyHash2", type: "float", inputs: [{ name: "pIn", type: "vec2" }] });
    const skyVn = !CLOUD_HI ? null : Fn(([pIn]) => {
      const i = floor(pIn), f = fract(pIn).toVar(); f.assign(f.mul(f).mul(f.mul(-2.0).add(3.0)));
      const a = skyHash2(i), b = skyHash2(i.add(vec2(1, 0))), c = skyHash2(i.add(vec2(0, 1))), d = skyHash2(i.add(vec2(1, 1)));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }).setLayout({ name: "apexLitSkyVn", type: "float", inputs: [{ name: "pIn", type: "vec2" }] });
    const skyFbm = !CLOUD_HI ? null : Fn(([pIn]) => {
      const p = vec2(pIn).toVar(), s = skyVn(p).mul(0.5).toVar();
      p.mulAssign(2.02); s.addAssign(skyVn(p).mul(0.25)); p.mulAssign(2.02); s.addAssign(skyVn(p).mul(0.125)); p.mulAssign(2.02); s.addAssign(skyVn(p).mul(0.0625)); return s;
    }).setLayout({ name: "apexLitSkyFbm", type: "float", inputs: [{ name: "pIn", type: "vec2" }] });
    const cloudShadow = Fn(([wpIn]) => {
      const wp = vec3(wpIn).toVar();
      const res = float(0.0).toVar();
      If(U.cloudCover.greaterThan(0.001).and(U.sunDir.y.greaterThan(0.06)), () => {
        // divisor floored at 0.15 (grazing-sun stripe fix — see js/render/glx/shaders/glsl-lit.js)
        const t = float(360.0).sub(wp.y).div(max(U.sunDir.y, 0.15));
        if (CLOUD_HI) { // sun-ray hit on y=360, in the sky's cp: dir.xz/up*0.42 + drift1 (glsl-sky.js)
          const hit = wp.xz.add(U.sunDir.xz.mul(t)), cT = U.time.mul(U.cloudSpeed);
          const drift = U.deckDrift ? U.deckDrift.xy : vec2(cT.mul(0.0028), cT.mul(0.0011));
          const cp = hit.sub(vec2(cameraPosition.x, cameraPosition.z)).div(max(float(360.0).sub(cameraPosition.y), float(1.0))).mul(0.42).add(drift);
          res.assign(smoothstep(float(0.50).sub(U.cloudCover.mul(0.42)), 0.84, skyFbm(cp)));
        } else {
          const cT = U.time.mul(U.cloudSpeed);
          const cp = wp.xz.add(U.sunDir.xz.mul(t)).mul(0.0052)
            .add(U.deckDrift ? U.deckDrift.zw : vec2(cT.mul(0.012), cT.mul(0.005)));
          const lo = float(0.54).sub(U.cloudCover.mul(0.40)).toVar();
          const c = cloudFBM(cp, lo);
          res.assign(smoothstep(lo, 0.92, c).mul(U.cloudCover));
        }
        // Sunlit holes travel with the projected shadow, never with a separate
        // animation. Lift only the thin parts of the deck. Leave dense cores,
        // clear skies and the unstyled renderer alone.
        if (U.weatherAir) {
          const opening = smoothstep(0.06, 0.58, res).oneMinus().mul(U.weatherAir.y);
          // Cut a wider penumbra through broken overcast. Both decks
          // inherit their wind and phase from the visible sky above.
          const cut = smoothstep(0.25, 0.85, U.cloudCover).mul(U.sideLight.length());
          res.mulAssign(opening.mul(0.62).add(cut.mul(smoothstep(0.22, 0.78, res).oneMinus())).min(0.92).oneMinus());
        }
      });
      return res;
    });
    // The fine deck uses exactly the sky's first sample. The cheaper two-octave
    // deck projects in world metres at a higher frequency. Scale drift by the
    // ratio of frequencies to keep a similar ground speed at sea level.
    function updateWeather(style) {
      const t = U.time.value * U.cloudSpeed.value;
      const side = style?.side || 0;
      U.sideLight.value.set(side ? style.bearingX * side : 0, side ? style.bearingZ * side : 0);
      if (!style) {
        U.deckDrift.value.set(t * 0.0028, t * 0.0011, t * 0.012, t * 0.005);
        U.weatherAir.value.set(0, 0, 0, 0);
        U.aerosol.value.set(1, 1, 1, 0);
        U.hazeFlow.value.set(0, 0, 0, 0);
        U.nightSpill.value.set(0, 0);
        return;
      }
      // Compress the lamp halo inside rain without dimming direct light
      // on the road. The lite tier has no airLight, so its veil takes the
      // rain hue here. Other tiers tint distant haze once, in airLight.
      if (style.downpour > 0) {
        const rain = style.downpour;
        U.lampFog.value *= 1 - rain * (0.18 + 0.24 * style.front + 0.18 * style.glow);
        U.groundMist.value *= 1 - rain * (0.15 * style.mist + 0.27 * style.front);
        if (liteTier) {
          const veil = U.fogColor.value, k = rain * (0.48 + 0.23 * style.front);
          veil.set(veil.x * (1 + k * (style.tintR - 1)), veil.y * (1 + k * (style.tintG - 1)),
            veil.z * (1 + k * (style.tintB - 1)));
        }
      }
      const night = style.night || 0, front = style.front || 0, humidity = style.humidity || 0;
      U.nightSpill.value.set(night * (0.76 + 0.55 * front), night * (1 + humidity + 0.85 * front));
      const dx = t * style.windX, dz = t * style.windZ, scale = 360 * 0.0052 / 0.42;
      U.deckDrift.value.set(dx + style.offsetX, dz + style.offsetZ, dx * scale + style.offsetX, dz * scale + style.offsetZ);
      U.weatherAir.value.set(style.mist, style.shaft, style.mistBase, 1);
      // Rain scavenges dust locally. Only the curtain follows the distant
      // cell. Its direction fades to zero overhead or with local showers off.
      const dust = (style.dust || 0) * Math.max(0, 1 - U.rain.value);
      const veil = style.curtain || 0;
      U.hazeFlow.value.set((style.curtainX || 0) * veil + (style.bearingX || 0) * dust * 0.5,
        (style.curtainZ || 0) * veil + (style.bearingZ || 0) * dust * 0.5, style.humidity || 0, dust);
      // Carry the high sky into upward-facing surfaces, the ground return
      // into downward-facing ones and the skyline into the specular lookup.
      if (style.highR != null) {
        const hi = U.skyZenith.value, lo = U.skyHorizon.value;
        const up = U.ambSky.value, down = U.ambGround.value;
        hi.set(hi.x * style.highR, hi.y * style.highG, hi.z * style.highB);
        lo.set(lo.x * style.lowR, lo.y * style.lowG, lo.z * style.lowB);
        up.set(up.x * (0.35 + 0.65 * style.highR), up.y * (0.35 + 0.65 * style.highG), up.z * (0.35 + 0.65 * style.highB));
        down.set(down.x * style.earthR, down.y * style.earthG, down.z * style.earthB);
      }
      // Diffuse skylight and reflected horizon carry the cloud colour into
      // shaded objects. Rebuilt from the frame every upload, never accumulated
      // on the palette shared by photo mode and the tuner.
      if (style.tintR != null) {
        const sky = U.ambSky.value, horizon = U.skyHorizon.value;
        const r = style.tintR - 1, g = style.tintG - 1, b = style.tintB - 1;
        const k = 0.24 + 0.25 * U.cloudCover.value;
        sky.set(sky.x * (1 + k * r), sky.y * (1 + k * g), sky.z * (1 + k * b));
        horizon.set(horizon.x * (1 + 0.52 * r), horizon.y * (1 + 0.52 * g), horizon.z * (1 + 0.52 * b));
      }
      U.aerosol.value.set(style.tintR ?? 1, style.tintG ?? 1, style.tintB ?? 1, style.roadFill || 0);
    }

    // As the water film thins, break up its reflection first over the
    // aggregate. Sample in world space, independent of the moving rain and
    // the lap seam. Pools, dry ground and the actual wetness stay unchanged.
    function dryFilm(wp, trk, wetSheen, puddle, vd, surfaceId, filmRough) {
      const target = filmRough || float(0.30).toVar();
      If(trk.z.greaterThan(0.5).and(wetSheen.greaterThan(0.001)).and(vd.lessThan(115.0)), () => {
        const grain = smoothstep(0.25, 0.82, vnoise(wp.xz.mul(0.48))).toVar();
        const sheet = smoothstep(55.0, 115.0, vd).oneMinus().mul(U.weatherAir.w).mul(puddle.oneMinus()).toVar();
        const exposed = wetSheen.mul(0.35).sub(0.48).negate();
        wetSheen.mulAssign(grain.mul(exposed).mul(sheet).oneMinus());

        // Both rain and storms reach full rainfall. The regional curtain
        // strengthens in storms. Broaden glints over exposed aggregate only,
        // leaving painted kerbs and the Silverstone repair material alone.
        const road = surfaceId.equal(16).and(trk.y.abs().lessThan(trk.z));
        If(U.silverstoneSurface ? road.and(U.silverstoneSurface.lessThan(0.5)) : road, () => {
          const front = smoothstep(0.21, 0.64, dot(U.hazeFlow.xy, U.hazeFlow.xy));
          const shower = smoothstep(0.4, 1.0, U.rain).mul(front.mul(0.7).add(0.3));
          const scatter = shower.mul(U.hazeFlow.z).mul(sheet).mul(grain.mul(0.65).add(0.35)).toVar();
          wetSheen.mulAssign(scatter.mul(0.055).oneMinus());
          target.addAssign(scatter.mul(0.045));
        });
      });
      return target;
    }

    // Add diffuse sky return to the ribbon in low light,
    // after specular lighting so direct lamp pools and glints roll out of it.
    // Track coordinates exclude props. Keep paint lighter than the asphalt.
    function roadFill(color, trk, wetSheen, albedo) {
      If(U.aerosol.w.greaterThan(0.0).and(trk.z.greaterThan(0.5)).and(trk.y.abs().lessThan(trk.z)), () => {
        // A strong red dusk reflection can hide very dark asphalt from a
        // peak-channel test. For the extra fill, roll off by luma instead.
        const peak = max(color.r, max(color.g, color.b));
        const luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
        const dim = smoothstep(0.008, 0.095, mix(peak, luma, smoothstep(0.045, 0.065, U.aerosol.w))).oneMinus();
        const paint = smoothstep(0.08, 0.44, max(albedo.r, max(albedo.g, albedo.b)));
        color.addAssign(U.aerosol.xyz.mul(U.aerosol.w).mul(wetSheen.mul(0.16).add(0.84)).mul(dim).mul(paint.mul(0.6).add(0.8)));
      });
    }

    // Stop overlapping floodlight pools from bleaching distant walls and
    // foliage. Take one soft knee on scene-linear RGB after all lamp lobes,
    // before emission and fog. Scale all channels together to preserve hue.
    // Track coordinates protect kerbs and paint, even on tilted road meshes.
    function scenerySpill(color, id, carMesh, emissive, trk, normal, albedo) {
      const clip = float(U.lampFogClip).toVar();
      const enabled = U.nightSpill.x.greaterThan(0).and(carMesh.lessThan(0.5))
        .and(id.lessThan(15)).and(emissive.lessThan(0.001));
      If(trk ? enabled.and(dot(trk, trk).equal(0)) : enabled, () => {
        const leaf = id.equal(6);
        const face = TSL.select(leaf.or(id.equal(12)), float(1), smoothstep(0.55, 0.96, normal.y).oneMinus());
        const peak = max(color.r, max(color.g, color.b));
        const excess = max(peak.sub(0.16), 0);
        const knee = TSL.select(leaf, float(1.65), float(1));
        color.divAssign(excess.mul(U.nightSpill.x).mul(knee).mul(face).add(1));
        // Over-white, untextured vertical panels (windows and neon)
        // retain a warm/cool core through the lamp shoulder. In wet air
        // return a little more light before fog. Never relight a car.
        If(id.equal(0).and(normal.y.abs().lessThan(0.22)), () => {
          const hdr = smoothstep(1.01, 1.25, max(albedo.r, max(albedo.g, albedo.b)));
          const throughGlass = U.rain.mul(0.09).add(0.18).mul(U.nightSpill.x);
          color.addAssign(albedo.mul(hdr).mul(throughGlass));
        });
        // Keep the milky cone from washing out the recovered silhouette.
        // A zero FOG GLOW CLIP or LAMP FOG still turns the respective effect off.
        clip.mulAssign(face.mul(U.nightSpill.y).add(1));
      });
      return clip;
    }

    // Humid air pools low, dust hangs higher. Both layers clear on ridges.
    // The basin height is the low quartile of the current track's elevation.
    // Keep a shallow cold pool separate from the broader dust layer. At
    // saturation, hollows 8 m below the reference get the full extra mist.
    function coldPool(height) {
      return smoothstep(-8.0, 8.0, height).oneMinus().mul(U.hazeFlow.z).mul(U.hazeFlow.z);
    }

    function valleyLayer(y, vd) {
      const height = y.sub(U.weatherAir.z);
      const lift = U.hazeFlow.w.mul(25.0).add(26.0);
      const basin = U.hazeFlow.z.mul(0.12).add(0.18);
      const altitude = smoothstep(1.0, lift, height);
      const density = mix(basin, -0.28, altitude).add(coldPool(height).mul(0.16));
      return smoothstep(75.0, 195.0, vd).mul(U.weatherAir.x).mul(density);
    }

    // Shared by the mist patches and base fog. Strength peaks looking into
    // the same windblown veil as the sky. Soften the directional glow when
    // the camera itself is inside a humid hollow. No extra texture samples.
    function airLight(hue, rd, vd) {
      const toward = max(0.0, dot(rd.xz, U.hazeFlow.xy));
      const far = smoothstep(75.0, 195.0, vd);
      const tint = mix(vec3(1.0), U.aerosol.xyz, far.mul(0.85));
      const glow = coldPool(cameraPosition.y.sub(U.weatherAir.z)).mul(U.weatherAir.x).mul(-0.10).add(0.24);
      return hue.mul(tint).mul(toward.mul(toward).mul(far).mul(glow).add(1.0)).toVar();
    }

    // Approximate a forward-scattering lobe with the existing cosine terms.
    // Dust softens the broad halo. Humidity picks out breaks in the cloud
    // shadow at lit receivers without another shadow lookup or a ray march.
    function scatter(fogCol, fogSun, sunAmt2, litNoL, vd, lite) {
      const beam = smoothstep(0.10, 0.72, litNoL).mul(sunAmt2).mul(U.weatherAir.y);
      const far = smoothstep(35.0, 140.0, vd);
      if (lite) {
        fogCol.addAssign(fogSun.mul(beam).mul(far).mul(0.32));
        return;
      }
      const halo = sunAmt2.mul(U.hazeFlow.w).mul(0.24);
      const shafts = beam.mul(U.hazeFlow.z.mul(0.45).add(0.32));
      fogCol.addAssign(fogSun.mul(U.aerosol.xyz).mul(halo.add(shafts)).mul(far));
    }
    return { D_GGX, smithViewRoot, V_SmithGGX, F_Schlick, CLOUD_HI, cloudFBM, cloudShadow, updateWeather, dryFilm, valleyLayer, scatter, roadFill, airLight, scenerySpill };
  }

  window.TLXShaders = Object.assign(window.TLXShaders || {}, { pbr });
})();

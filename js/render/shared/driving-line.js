"use strict";
/* Apex 26 — DrivingLine: the suggested-line ribbon every racing game draws on
 * the road, as DATA. Backend-agnostic: this file samples the circuit, decides
 * where the line runs and how fast a car can be on each metre of it, and
 * emits one interleaved vertex strip; each backend's drawDrivingLine (GLX
 * LINE_VS/FS, WGX WGSLFx.LINE, TLX tsl-fx lineMat) uploads and shades it. Nothing here touches a car — the arc reaches the PICTURE only
 * (docs/PHYSICS.md §curvature reads: render-only).
 *
 * Survey of other games' racing lines: docs/notes/DRIVING-LINE-RESEARCH.md.
 * This is Forza's shape with F1's three-colour dynamic grammar and F1's mode
 * names (which the STEERING assist already uses: OFF / CORNERS / FULL).
 *
 * THE LINE. The circuit's baked racing line (js/track/core/line.js: turn-in
 * on the outside, apex on the inside, exit released wide — the line the AI
 * drives) when the track carries one; otherwise the steering assist's lateral
 * formula (game.js `lineX`) read against the CHANGE in curvature so a long
 * arc keeps its apex (see lateral()).
 *
 * THE SPEED. A cornering cap on the car's own speed-keyed grip (cornerCap below:
 * latMax at rest, more with v² as the wings load up) capped at vTop, swept
 * BACKWARDS under the brake budget (a car can only lose so much speed per
 * metre) and FORWARDS under the accel budget. The backward sweep is what turns
 * the cap into braking ZONES that begin before the corner — the part a player
 * actually wants shown.
 *
 * THE LOOK. Not a solid ribbon: a chevron every few metres pointing the way
 * the lap runs, the tip on the centre and the wings trailing at the edges —
 * the F1 games' form — each arrow bending with the road because it lives in
 * the strip's own space, so the arrows follow a properly curving line. The shaders pattern it from the per-vertex ALONG value
 * (metres of lap), so all three backends agree.
 *
 * VERTEX LAYOUT (interleaved Float32, STRIDE floats per vertex, two vertices
 * per sample, a triangle strip): pos3, across (-1 | +1), vLine (m/s), zone
 * (0 straight … 1 corner/braking, held past the exit and smoothed so CORNERS
 * mode fades in and out over tens of metres, never a cut), along (m). */
window.DrivingLine = (function () {
  const STRIDE = 7;
  const STEP = 2.5;          // m between samples (a 5 km lap ≈ 2000 samples)
  const LOOK = 60;           // m — the assist's look-ahead at ~70 m/s (25-90)
  const HALF_W = 0.75;       // m — half the ribbon width (one 1.5 m row of chevrons)
  // build()'s fallbacks when the api omits a budget (m/s², m/s); `brakeMul`
  // derates the brake budget for a display that reads as early, not late.
  // Exported so tests/unit/track-line-circuits.test.mjs models the same sweep.
  const DEFAULTS = Object.freeze({ latMax: 22, brake: 22, brakeMul: 0.85, accel: 7, vTop: 72, grip: 1, downforce: 0 });
  const LIFT = 0.03;         // m above the road (the road mesh sits at +0.02)
  const MODES = ["off", "corner", "full"];
  const KMIN = 1 / 400;      // |k| above this is "a corner" (radius under 400 m)
  const LEAD_OUT = 60;       // m the CORNERS line stays lit past a corner's exit
  const FADE = 35;           // m half-width of the zone smoothing (a ~70 m fade)

  let mode = "full";
  const cache = { id: null, verts: null, count: 0, dirty: false, v: null, zone: null, k: null, stale: false, n: 0, step: STEP };

  const clamp = M4.clamp;   // the shared scalar helper (js/core/mat4.js), never a private copy

  function setMode(m) { mode = MODES.includes(m) ? m : "off"; return mode; }
  function getMode() { return mode; }
  // PHOTO override: photo mode and the Photo Studio show or hide the ribbon for a shot without touching the saved
  // DRIVING LINE setting. null = follow the setting; false = hidden; true = shown (FULL when the setting is OFF).
  let photo = null;
  function setPhoto(v) { photo = v == null ? null : !!v; return photo; }
  function shown() { return photo === null ? mode !== "off" : photo; }
  function drawMode() { return photo === true && mode === "off" ? "full" : photo === false ? "off" : mode; }
  // LINE COLOUR. The palette is DATA: each entry is the three colours the
  // speed cue runs through — onPace (at or under the line's pace) → lift
  // (smoothstep 0.98..1.06 of over = playerSpeed / lineSpeed) → brake
  // (1.06..1.16) — in the 0..1 values every backend's shader takes as three
  // vec3 uniforms (GLX LINE_FS uOnPace/uLift/uBrake, WGX LineU
  // colOnPace/colLift/colBrake, TLX lineOnPace/lineLift/lineBrake). draw()
  // hands them over as `_drawOpts.cols` (Float32Array(9): onPace, lift, brake).
  // The main-colour variants change ONLY onPace and keep F1's amber and red, so
  // the warning half of the cue reads the same whichever colour a player picks.
  // COLOUR-BLIND is the one that swaps all three: F1's own green/amber/red puts
  // the two ends of the scale on the pair the common red-green deficiencies
  // (deuteranopia, protanopia) cannot separate, on a cue that only means
  // anything read at a glance. It is the IBM design library's colour-blind-safe
  // triple (blue #648FFF, orange #FE6100, magenta #DC267F): blue against orange
  // is the classic safe pair, and orange against magenta separates on the BLUE
  // channel, which both deficiencies keep. SETTINGS › LINE COLOUR lists them in
  // this order; F1 25 ships the same colour-blind choice. The stored id
  // (drivingLinePalette) is unchanged, so "f1" / "safe" saves keep working and
  // an unknown id falls back to "f1".
  const AMBER = [1.00, 0.72, 0.10], RED = [1.00, 0.12, 0.10];
  const PALETTES = Object.freeze([
    ["f1", "F1 GREEN", [0.10, 0.95, 0.35], AMBER, RED],
    ["cyan", "CYAN", [0.10, 0.85, 1.00], AMBER, RED],
    ["blue", "BLUE", [0.25, 0.45, 1.00], AMBER, RED],
    ["white", "WHITE", [0.92, 0.95, 1.00], AMBER, RED],
    ["purple", "PURPLE", [0.62, 0.35, 1.00], AMBER, RED],
    ["pink", "PINK", [1.00, 0.35, 0.80], AMBER, RED],
    ["safe", "COLOUR-BLIND", [0.392, 0.561, 1.000], [0.996, 0.380, 0.000], [0.863, 0.149, 0.498]],
  ].map(([id, label, onPace, lift, brake]) => Object.freeze({ id, label,
    onPace: Object.freeze(onPace.slice()), lift: Object.freeze(lift.slice()), brake: Object.freeze(brake.slice()) })));
  let palette = "f1";
  const _cols = new Float32Array(9);   // onPace rgb, lift rgb, brake rgb of `palette`, refilled by setPalette
  function setPalette(p) {
    const e = PALETTES.find((r) => r.id === p) || PALETTES[0];
    palette = e.id;
    _cols.set(e.onPace, 0); _cols.set(e.lift, 3); _cols.set(e.brake, 6);
    return palette;
  }
  setPalette("f1");
  function getPalette() { return palette; }
  // LINE OPACITY. F1 25 offers an "increased opacity" option; the complaint it
  // answers runs both ways, so this goes both ways — SUBTLE for the players who
  // find the ribbon intrusive in cockpit view (the same reason they step down
  // to CORNERS), SOLID for the ones who cannot pick it out against a bright
  // road. NORMAL is 1.0 and is exactly the line as shipped. The multiplier
  // scales the emissive feed and the alpha together, so a subtle line does not
  // keep its bloom.
  let opacity = "normal";
  const OPACITIES = [["subtle", 0.65], ["normal", 1], ["solid", 1.35]];
  let _opMul = 1;   // opacityMul(), resolved once per setOpacity — draw() reads it every frame
  function setOpacity(o) {
    opacity = OPACITIES.some((r) => r[0] === o) ? o : "normal";
    _opMul = (OPACITIES.find((r) => r[0] === opacity) || OPACITIES[1])[1];
    return opacity;
  }
  function getOpacity() { return opacity; }
  function opacityMul() { return _opMul; }

  /* The banked surface's lift at lateral o: the road mesh's own formula
     (js/track/core/mesh.js bankOffsetAt, index-keyed there) at nodes i and j,
     LERPED with Tracks.sample()'s fi maths — the road mesh is piecewise-linear
     between nodes ~4 m apart, so a nearest-node lift let the tarmac rise above
     the ribbon's LIFT where the banking changes fast (7.8 cm at Zandvoort). */
  function bankOffset(track, s, o) {
    const bp = track && track.bankP;
    if (!bp) return 0;
    const n = track.n, L = track.total;
    s %= L; if (s < 0) s += L;
    const fi = s / L * n;
    const i = Math.floor(fi) % n, j = (i + 1) % n, f = fi - Math.floor(fi);
    const a = TrackMesh.bankOffsetAt(track, i, o), b = TrackMesh.bankOffsetAt(track, j, o);
    return a + (b - a) * f;
  }

  /* Lateral offset of the line at s: the assist's formula (game.js lineX) with
     one change. The assist reads the raw curvature ahead and behind, and with
     a fixed look-ahead that CANCELS inside a long constant-radius arc — 60 m
     into a 180° turn the corner ahead IS this corner, so "go wide for the next
     one" undoes "hug this apex" and the line runs down the middle (unit test
     on a stadium). Reading the CHANGE in curvature instead keeps the
     entry and exit wide (a corner appearing ahead / disappearing behind) and
     the apex inside for however long the corner lasts. */
  function lateral(api, s, hw) {
    // The baked RACING LINE (js/track/core/line.js) when the
    // circuit has one: outside-inside-outside, the line the AI drives, so
    // the picture and the field are one truth. Drawn as `x` everywhere, not
    // `x·w`: `w` is how much the AI weighs the line against its own lane, and
    // multiplying by it pulled the ribbon to the centre wherever a corner
    // window eased out — up to 6.8 m off the line (Monza after the first
    // chicane, where the line holds the outside edge down the straight) and a
    // kink at both ends of each 45 m ease (docs/notes/RACING-LINE-RESEARCH.md §12).
    if (api.lineAt) {
      const ln = api.lineAt(s);
      return ln ? clamp(ln.x, -(hw - 0.6), hw - 0.6) : 0;
    }
    const k = api.curvature(s);
    const kA = api.curvature(s + LOOK) - k, kB = api.curvature(s - LOOK * 0.7) - k;
    return clamp(-k * 170 + (kA + kB) * 85, -0.72, 0.72) * Math.max(0, hw - 0.6);
  }

  /* The speed a corner of curvature k holds, on the envelope the force models share
     (js/physics/consts.js DOWNFORCE): k·v² = lat·(1 + D·(v/V)²), so v² = lat / (k − lat·D/V²).
     No root means the wings outgrow the corner before V: flat out. AiDrive.cornerSpeed solves the
     same equation, but loads with the race; the unit test holds the two equal. D = 0 is a flat cap. */
  function cornerCap(k, lat, D, V) {
    const den = k - lat * D / (V * V);
    return den > 0 ? Math.min(V, Math.sqrt(lat / den)) : V;
  }

  /* Steps 2-4 of build(), all that grip moves: fills `v` and `zone` from `k`, |curvature| per sample.
     build() and a regrip both run it, so the two give the same bits. */
  function speeds(api, v, zone, k, ds) {
    const n = v.length, D = DEFAULTS;
    const latMax = api.latMax || D.latMax, brake = (api.brake || D.brake) * D.brakeMul, accel = api.accel || D.accel;
    const vTop = api.vTop || D.vTop, grip = api.grip || D.grip, downforce = api.downforce || D.downforce;
    for (let i = 0; i < n; i++) v[i] = cornerCap(k[i], latMax * grip, downforce, vTop);
    // 2. backward sweep: entering sample i, a car can be at most as fast as it
    //    can brake down to v[i+1] over ds (the lap wraps).
    for (let pass = 0; pass < 2; pass++) {
      for (let j = n - 1; j >= 0; j--) {
        const i = (j + n) % n, nx = (i + 1) % n;
        v[i] = Math.min(v[i], Math.sqrt(v[nx] * v[nx] + 2 * brake * ds));
      }
      // 3. forward sweep: leaving sample i, it can only have gained accel·ds.
      for (let i = 0; i < n; i++) {
        const pv = (i - 1 + n) % n;
        v[i] = Math.min(v[i], Math.sqrt(v[pv] * v[pv] + 2 * accel * ds));
      }
    }
    // 4. zones: braking (speed still falling ahead) or a real corner. The
    //    braking sweep already gives every corner a long lead-IN, but a zone
    //    that ends the metre the curvature drops, with a 30 m blend, looks cut
    //    off at track-out. So: hold the zone LEAD_OUT metres past a corner, then a
    //    ±FADE box smooth so CORNERS mode fades over ~2·FADE m rather than pops.
    const raw = new Float32Array(n), held = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const nx = (i + 1) % n;
      raw[i] = (v[nx] < v[i] - 0.05 || k[i] > KMIN) ? 1 : 0;
    }
    const hold = Math.max(1, Math.round(LEAD_OUT / ds));
    for (let i = 0; i < n; i++) if (raw[i]) for (let d = 0; d <= hold; d++) held[(i + d) % n] = 1;
    const R = Math.max(1, Math.round(FADE / ds));
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let d = -R; d <= R; d++) acc += held[(i + d + n) % n];
      zone[i] = acc / (2 * R + 1);
    }
  }

  /* Build the strip for `api` — see game.js drivingLineApi() for the shape:
     { id, total, track, sample(s, out), curvature(s), lineAt?(s) → {x, w},
       latMax, downforce, brake, accel, vTop, grip }. Returns the cache; call once per circuit. */
  function build(api) {
    const L = api.total, n = Math.max(8, Math.round(L / STEP));
    const ds = L / n;
    const v = new Float32Array(n), zone = new Float32Array(n), x = new Float32Array(n);
    const k = new Float64Array(n);   // |curvature| at full precision, kept for regrip()
    const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 0 };
    // 1. the curvature and the line's lateral offset, per sample
    for (let i = 0; i < n; i++) {
      const s = i * ds;
      api.sample(s, smp);
      k[i] = Math.max(Math.abs(api.curvature(s)), 1e-5);
      x[i] = lateral(api, s, smp.hw);
    }
    speeds(api, v, zone, k, ds);
    // 5. the strip: two vertices per sample plus the two that close the loop.
    const verts = new Float32Array((n + 1) * 2 * STRIDE);
    const node = nodeLine(api);
    const c = [0, 0];
    let o = 0;
    for (let q = 0; q <= n; q++) {
      const i = q % n, s = i * ds;
      api.sample(s, smp);
      const p = smp.p, r = smp.r, t = smp.t;
      // up = r × t, the road mesh's frame (mesh.js buildRoad: p + r·o + u·bank)
      const ux = r[1] * t[2] - r[2] * t[1], uy = r[2] * t[0] - r[0] * t[2], uz = r[0] * t[1] - r[1] * t[0];
      // the line's ground point: a Catmull-Rom through the nodes' line points
      // when the track carries them, else the lerped frame (both are p + r·x
      // AT a node; between nodes only the curve is round)
      if (node) lineXZ(node, s, c); else { c[0] = p[0] + r[0] * x[i]; c[1] = p[2] + r[2] * x[i]; }
      for (let side = -1; side <= 1; side += 2) {
        const off = x[i] + side * HALF_W;
        const by = bankOffset(api.track, s, off) + LIFT;
        verts[o++] = c[0] + r[0] * side * HALF_W + ux * by;
        verts[o++] = p[1] + r[1] * off + uy * by;
        verts[o++] = c[1] + r[2] * side * HALF_W + uz * by;
        verts[o++] = side;
        verts[o++] = v[i];
        verts[o++] = zone[i];
        verts[o++] = q * ds;   // metres along the lap (q, not i: the closing pair reads L, not 0)
      }
    }
    cache.id = api.id; cache.verts = verts; cache.count = (n + 1) * 2; cache.dirty = true;
    cache.v = v; cache.zone = zone; cache.k = k; cache.stale = false; cache.n = n; cache.step = ds;
    return cache;
  }

  /* A new grip on the same circuit and car: the samples, positions and arrays stand, only `v` and `zone` move.
     regrip() marks them; the next reader (ensure, speedAt, zoneAt) recomputes them into the same strip, so a
     hidden line costs nothing, as with reset(). */
  function regrip(api) {
    if (cache.id !== api.id || !cache.k) return;   // nothing built for it: the next draw builds at this grip
    _api = api; cache.stale = true;
  }
  function refresh() {
    const { verts, v, zone, n } = cache;
    speeds(_api, v, zone, cache.k, cache.step);
    for (let q = 0, o = 4; q <= n; q++) {
      const i = q % n;
      for (let side = 0; side < 2; side++, o += STRIDE) { verts[o] = v[i]; verts[o + 1] = zone[i]; }
    }
    cache.stale = false; cache.dirty = true;
  }

  /* BETWEEN NODES. Tracks.sample() lerps position and frame between nodes
     ~4 m apart, so a line traced through it is a polyline whose whole turn
     happens AT each node — 14° a node in a 16 m hairpin — and a 2.5 m ribbon
     sampled across a 4 m grid shows those facets as an uneven, interpolated
     wobble. The line's ground point at each node (p + r·x, x from
     lateral()) is exact; a uniform Catmull-Rom through those points keeps
     every node and rounds the turn between them (TUMFTM interpolates its
     raceline with splines after the optimisation for the same reason). XZ
     only: heights stay the road mesh's own lerp, so the ribbon cannot sink
     into a crest. Null when the api has no node arrays (the unit stadium). */
  function nodeLine(api) {
    const tr = api.track;
    if (!tr || !tr.px || !tr.pz || !tr.rx || !tr.rz || !tr.hw || !(tr.n >= 4)) return null;
    const N = tr.n, L = api.total, qx = new Float32Array(N), qz = new Float32Array(N);
    for (let k = 0; k < N; k++) {
      const xk = lateral(api, k * L / N, tr.hw[k]);
      qx[k] = tr.px[k] + tr.rx[k] * xk; qz[k] = tr.pz[k] + tr.rz[k] * xk;
    }
    return { N, L, qx, qz };
  }
  function lineXZ(node, s, out) {
    const N = node.N, L = node.L, qx = node.qx, qz = node.qz;
    s %= L; if (s < 0) s += L;
    const fi = s / L * N, i = Math.floor(fi) % N, t = fi - Math.floor(fi);
    const a = (i - 1 + N) % N, b = (i + 1) % N, d = (i + 2) % N;
    const t2 = t * t, t3 = t2 * t;
    const w0 = -0.5 * t3 + t2 - 0.5 * t, w1 = 1.5 * t3 - 2.5 * t2 + 1, w2 = -1.5 * t3 + 2 * t2 + 0.5 * t, w3 = 0.5 * t3 - 0.5 * t2;
    out[0] = w0 * qx[a] + w1 * qx[i] + w2 * qx[b] + w3 * qx[d];
    out[1] = w0 * qz[a] + w1 * qz[i] + w2 * qz[b] + w3 * qz[d];
    return out;
  }

  /* The line's speed at arc position s (m/s), for a HUD or a test. */
  function speedAt(s) {
    if (!cache.v) return null;
    if (cache.stale) refresh();
    const n = cache.n, f = ((s / cache.step) % n + n) % n;
    const i = Math.floor(f), j = (i + 1) % n, t = f - i;
    return cache.v[i] * (1 - t) + cache.v[j] * t;
  }
  function zoneAt(s) {
    if (!cache.zone) return null;
    if (cache.stale) refresh();
    const n = cache.n, i = Math.floor(((s / cache.step) % n + n) % n);
    return cache.zone[i];
  }

  /* Draw through a backend: `gfx.drawDrivingLine(verts, count, dirty, opts)`.
     Builds lazily when the circuit changed. Returns false when the line is off
     or the backend's pass is not ready. */
  const _drawOpts = { speed: 0, cornersOnly: false, cols: _cols, opacity: 1 };
  // The circuit draw() was last handed, kept so cue() can build the profile with
  // the line hidden: game.js hands the api to draw() every frame and to nothing else.
  let _api = null;
  function ensure(api) {
    if (cache.id !== api.id || !cache.verts) build(api);
    else if (cache.stale) refresh();
  }
  function prepare(api) { _api = api; ensure(api); }
  function invalidateUpload() { cache.dirty = true; }
  function draw(gfx, api, playerSpeed) {
    if (api) _api = api;
    const dm = drawMode();
    if (dm === "off" || !gfx || !api || typeof gfx.drawDrivingLine !== "function") return false;
    ensure(api);
    // One scratch opts, refilled per frame: every backend reads it synchronously.
    _drawOpts.speed = playerSpeed || 0; _drawOpts.cornersOnly = dm === "corner";
    _drawOpts.opacity = _opMul;   // _drawOpts.cols IS _cols, kept current by setPalette
    const drew = gfx.drawDrivingLine(cache.verts, cache.count, cache.dirty, _drawOpts);
    if (drew) cache.dirty = false;
    return !!drew;
  }

  /* THE BRAKING CUE, as a number rather than a sound. F1 25 pairs the visual
     line with an audio braking assist; the reason to want one here is not
     parity, it is that the ribbon's speed cue is the one piece of this assist
     a player who cannot see the road cannot use. So the cue is derived from
     EXACTLY the quantity the shaders colour with — over = playerSpeed /
     lineSpeed, amber from 0.98, red by 1.16 (glsl-fx LINE_FS, wgsl-fx LINE,
     tsl-fx lineMat) — and not from a second opinion about braking. Ear and eye
     then say the same thing at the same moment, which is what makes it usable
     alongside the line rather than instead of it.

     It saturates WITH the red (1.16) but opens at 1.0, not at the shaders'
     0.98. That 0.02 is deliberate and it is the one place ear and eye are
     allowed to differ: 0.98 is fractionally UNDER the line's own speed, so the
     ribbon carries a faint tint while the player is exactly on the pace, which
     is unobjectionable in a colour and intolerable in a tone. A cue that beeps
     at a driver who is doing it right is a cue they switch off. Caught by the
     test below, which held the code to the sentence above rather than to what
     the code did.

     0 = on the line's pace or under it. 1 = the ribbon is fully red.
     Null when there is no baked profile to be over. */
  function cue(playerSpeed, s) {
    // The cue exists FOR the player who hides the ribbon (BRAKE CUE with the line
    // OFF), and draw() returns before building in that mode — so the profile it
    // reads is built here, lazily, from the circuit draw() last saw.
    if (_api && (cache.id !== _api.id || !cache.v)) ensure(_api);
    const v = speedAt(s);
    if (v == null) return null;
    const over = (playerSpeed || 0) / Math.max(v, 1);
    const t = clamp((over - 1) / (1.16 - 1), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function reset() { _api = null; cache.id = null; cache.verts = null; cache.count = 0; cache.v = null; cache.zone = null; cache.k = null; cache.stale = false; }

  // MODES / STEP / HALF_W stay module-local (setters + build/draw); nothing
  // outside reads them. PALETTES feeds SETTINGS › LINE COLOUR's values;
  // OPACITIES / STRIDE / opacityMul / bankOffset / DEFAULTS stay exported — unit
  // tests pin the palette and opacity tables, the bank lerp and the sweep budgets.
  return { PALETTES, OPACITIES, STRIDE, DEFAULTS, setMode, mode: getMode, setPhoto, shown,
           setPalette, palette: getPalette, setOpacity, opacity: getOpacity, opacityMul,
           build, draw, prepare, invalidateUpload, speedAt, zoneAt, cue, reset, regrip, bankOffset,
           _cache: () => cache };
})();

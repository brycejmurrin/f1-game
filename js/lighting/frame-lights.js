/* Apex 26 — per-frame light state: setFrameLights (the nearest-CAP cull with
   the twilight scale, flicker / warm-up and the per-chunk full-set twin the
   renderer samples every lit frame) and appendCarTailLights (the nearest cars'
   tail-lights as real point lights). Reads the live knob values through
   LightKnobs.LT (eval-time destructure — tools/manifest.cjs HARD_EDGES); the
   baked records it culls come from js/lighting/track-lights.js. Slot counts
   come from LightBudget (js/render/shared/light-budget.js), read at call time. */
const FrameLights = (function () {
  "use strict";
  const { LT } = LightKnobs;

// ── Per-frame light assembly (extracted from js/game.js) ─────────────────────
const _clampNum = (v, a, b) => (v < a ? a : v > b ? b : v);

// Car rain lights as REAL light sources after dark: the nearest few cars carry a
// small red point light at the tail, so traffic reads as moving light sources —
// a red glow trailing each car on the road surface.
const _tlSmp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
const _tlSel = [];
const _tlPool = [];
// TAIL-LIGHT EMIT 0 (the default): tail-lights are paint, not lights. Their
// records go to a GLOW-ONLY copy of the frame set (frame.glowLights) so the lens
// halo still draws, while frame.lights — the list the lit shaders loop — keeps
// every slot for track lamps. The red spill on the road is a decal
// (CarMesh.drawTailGlow). Reused buffer, refreshed write-if-different: an
// unchanged lit set writes nothing (#12531 H1).
const _tlGlowBuf = [];
// EXTREME lightsHi (GfxHi, lazy): the bound backend compiled past MAX. Only GfxHi lets it (LightBudget.setSlots),
// so while this is false every budget below is today's expression exactly.
function _hb() { return LightBudget.slots() > LightBudget.MAX; }
function _hiExtra() { return _hb() ? GfxHi.hiExtra(tierShed) : 0; }   // the slots above MAX this frame may use
function tailLightsEmit() { return +LT.tailLightEmit > 0; }
// Two short-range emitters at the front discs. Sample the interpolated wheel
// basis only on hot, dark frames that actually have space in the live budget.
const _brakeMat = new Float32Array(16);
const _brakeOnly = [];
function brakeSpillIntensity(frame, player) {
  // Axle thermals are optional. With them off, follow the same stored heat
  // and cooldown as the visible brake rings, including replay playback.
  const thermal = Number.isFinite(player.brakeTF) && typeof WheelState !== "undefined" &&
    WheelState.enabled() && WheelState.thermalEnabled();
  const hot = thermal ? (player.brakeTF - 600) / 400 : ((player.brakeHeat || 0) - 0.4) / 0.6;
  const heat = _clampNum(hot, 0, 1);
  return 4 * heat * heat * frame.brakeSpillEnabled;
}
function appendBrakeSpill(frame, player, groundPose, wheels, intensity) {
  const m = groundPose(player, _brakeMat);
  for (const wheel of wheels) {
    if (!wheel.front) continue;
    const { x, y, z } = wheel;
    frame.lights.push(m[12] + x*m[0] + y*m[4] + z*m[8], m[13] + x*m[1] + y*m[5] + z*m[9],
      m[14] + x*m[2] + y*m[6] + z*m[10], intensity, intensity * 0.19, intensity * 0.025,
      2.6, 0, -1, 0, -0.75, -1, 1, 0, 0); // wide spill, no volumetrics or lens flare
  }
  frame.brakeSpillCount = 2;
  frame.tailCount += 2; // per-chunk and mirror consumers carry the moving suffix; shadows skip it
}
function appendCarTailLights(frame, track, cars, player, mobileTier, groundPose, wheels) {
  frame.brakeSpillCount = 0;
  const spill = frame.brakeSpillEnabled && player && groundPose && wheels && !mobileTier ? brakeSpillIntensity(frame, player) : 0;
  if (!frame.lights && spill) { _brakeOnly.length = 0; frame.lights = _brakeOnly; }
  const L = frame.lights;
  frame.glowLights = L;
  const emit = tailLightsEmit();
  // PER-CHUNK LAMPS needs to know which records here are the DYNAMIC ones, and
  // it cannot be derived by measuring frame.lights before/after: when the set is
  // already at cap this function TRIMS the farthest static lamps before pushing,
  // so the length is unchanged and a before/after diff reports zero. Record the
  // range authoritatively instead, and zero it on every early return.
  frame.tailStart = L ? (L.length / 15) | 0 : 0;
  frame.tailCount = 0;
  // frame.lights is always the per-frame copy (flicker copies every frame), so
  // appending here never mutates the cached track set.
  if (!L || L === track._lights || !player) return;
  const tlRange = LT.tailRange != null ? LT.tailRange : 160;   // TAIL-LIGHT RANGE knob
  // Stable nearest five. Reuse the last entry when a closer car displaces
  // it. Strict comparisons keep grid order at ties, including the cutoff.
  let nT = 0;
  for (const c of cars) {
    const ds = Math.abs(c.s - player.s);
    const d = Math.min(ds, track.total - ds);
    if (!(d < tlRange) || (nT === 5 && d >= _tlSel[4].d)) continue;
    let j = nT;
    const e = j === 5 ? _tlSel[--j] : (_tlPool[nT++] ||= { c, d });
    while (j && d < _tlSel[j - 1].d) { _tlSel[j] = _tlSel[j - 1]; j--; }
    e.c = c; e.d = d;
    _tlSel[j] = e;
  }
  for (let i = nT; i < _tlPool.length; i++) _tlPool[i].c = null;
  if (nT) _held = true;
  _tlSel.length = nT;
  if (nT <= 0 && !spill) return;
  // Paint mode: no slot is taken, nothing is evicted — the records land in the
  // glow-only copy, after the lamps, exactly where the emit path puts them.
  let T = L;
  if (!emit) {
    T = _tlGlowBuf;
    for (let i = 0; i < L.length; i++) if (T[i] !== L[i]) T[i] = L[i];
    T.length = L.length;
    frame.glowLights = T;
  }
  // Reserve up to nT slots for the nearest cars' tail-lights. On a dense night
  // grid the floodlights alone can fill the frame's light budget, so appending
  // overflowed and the shader dropped the tail-lights. Evict that many of the
  // FARTHEST floods instead (setFrameLights sorts ascending by distance, so the
  // tail end is farthest). Measure against the SAME budget setFrameLights culled
  // to — against the literal 32 this whole reserve was a no-op on the mobile
  // tier, i.e. on exactly the devices it was written to protect.
  // Measure against the TOTAL slot budget, not the LAMP budget. lampCap conflates
  // the two: with traffic it returns lampCull (40) because — in its own words —
  // "~8 of the 48 shader slots stay free for tail-lights". setFrameLights culls
  // lamps to that 40, so room came out 40 - 40 = 0 and this evicted lamps into
  // eight slots that were sitting empty. The eviction is a hard delete with no
  // fade (the cull's distance ramp has already been applied and baked in), so on
  // a desktop night grid three lamps at FULL brightness vanished the moment a
  // third rival came inside tailRange, and which three depended on camera yaw
  // because the set is ordered by the yaw-biased metric.
  // Mobile still evicts, deliberately: there the cap IS 24 lights total, which is
  // the per-fragment budget the tier exists to protect. So does a desktop under
  // a GOVERNOR shed (tierShed below): at tier >= 1 the lamp cap and the slot
  // budget coincide by design, and the farthest lamps give way to tail-lights
  // — that is the total fill budget being honoured, not the empty-slot bug.
  // …and the shed follows the LIVE tier, not just the device. On mobile the two
  // agreed (24 either way) so this held; on a DESKTOP the governor could cut the
  // lamp cap to 24 while SLOTS stayed at the shader's 48, so `room` reported 24
  // free slots the shed had deliberately emptied and up to five tail-lights were
  // appended on top — 29 lights through the per-fragment loop on a machine
  // PerfGov had just judged too slow for 24. Same shape as the bug above, one
  // level up: a budget read from the device where its sibling reads the tier.
  // The slot count is the BOUND backend's (LightBudget.slots(), published by
  // GLX.init / WGX.create / TLX.create): TLX-lite compiles a 16-slot loop, and
  // measuring room against 48 there meant the tail-lights appended below never
  // reached the shader at all.
  const SLOTS = tierShed(Math.min(mobileTier ? LightBudget.MOBILE : LightBudget.MAX + _hiExtra(), LightBudget.slots()));
  // Paint mode evicts nothing: spill uses lampCap's reserve, else no slot (#7684).
  let spillOn = spill;
  if (spill && !emit && SLOTS - L.length / 15 < 2) spillOn = 0;
  const dynamic = emit ? nT + (spillOn ? 2 : 0) : 0;
  if (dynamic) L.length = Math.min(L.length, Math.max(0, SLOTS - dynamic) * 15);
  frame.tailStart = (L.length / 15) | 0;   // the one write (#12531 H2)
  // TAIL-LIGHT FADE: ease the glow out over the last `tailFade` m before the range
  // cutoff so a car doesn't pop in/out abruptly as it drifts past the limit. 0 =
  // hard cutoff (as-shipped), so the fade term is 1 for every selected car.
  const tlFade = LT.tailFade != null ? LT.tailFade : 0;
  for (let j = 0; j < nT; j++) {
    const sel = _tlSel[j], c = sel.c;
    Tracks.sample(track, c.s, _tlSmp);
    const tx = _tlSmp.t[0], tz = _tlSmp.t[2];
    // rear-facing, tilted down: the glow lands on the road behind the car
    let dx = -tx * 0.87, dy = -0.5, dz = -tz * 0.87;
    const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
    // BRAKE FLARE: the tail glow surges while the car is braking. brakeHeat is
    // the render-only 0..1 disc-heat ramp every car already tracks (rises under
    // braking, cools after) — read-only here, physics untouched.
    const bAmt = _clampNum(c.brakeHeat || 0, 0, 1) * LT.brakeGlowMul;
    const fadeF = tlFade > 0 ? _clampNum((tlRange - sel.d) / tlFade, 0, 1) : 1;
    const tlm = LT.tailLightMul * (1 + bAmt * 1.6) * fadeF;
    T.push(
      _tlSmp.p[0] + _tlSmp.r[0] * c.x - tx * 2.4,
      _tlSmp.p[1] + 0.55,
      _tlSmp.p[2] + _tlSmp.r[2] * c.x - tz * 2.4,
      4.5 * tlm, 0.14 * tlm, 0.10 * tlm,
      8 * (1 + bAmt * 0.45), dx, dy, dz, 0.5, -0.2, 0.12, 0.25, 0.4);
  }
  if (emit) frame.tailCount = nT;
  if (spillOn) appendBrakeSpill(frame, player, groundPose, wheels, spillOn);
}

// Cull the track light set to the nearest CAP lamps (shader max 48; traffic uses
// LT.lampCull, def 40, leaving room for car tail lights) and flatten into
// `frame.lights`. Called each frame only when floodlights are lit.
const _lightScaleBuf = [];
// FULL-SET twin of _lightScaleBuf, for the per-chunk lamp path. Per-chunk
// consumers read this, not the RAW baked list, so the LAMPS controls (LAMP
// LEVEL / TEMPERATURE / FLICKER / WARM-UP / the twilight ramp) reach a chunked
// mesh too (otherwise LAMP LEVEL 0 darkens the cars while the city stays lit).
// This carries the same per-lamp transform the culled set gets.
// REUSED AND MUTATED IN PLACE, never reallocated: LampChunks.resolve memoises
// its per-chunk tables on this array's IDENTITY, and positions/radii never
// change here, so a fresh array frame would re-bake every table every frame.
// _allLightsGen is the change signal for consumers that cache by identity
// (WGX's trackLightSBO upload) — it moves when the VALUES move.
const _allLightsBuf = [];
let _allLightsGen = 0, _allLightsStaticGen = 0;
// frame.lampSetGen: moves when the lamp SET or its SCALE moves (a new source
// array, a length change, a new time-of-day / LAMP LEVEL scale) and never for
// flicker or warm-up. game.js's env-probe hold latches on it: latched on
// allLightsGen, the hold broke on every flicker refresh and the GLX probe kept
// re-rendering a parked car's cube all night (perf hunt 2 F9).
let _lampSetGen = 0, _lsSrc = null, _lsLen = -1, _lsR = NaN, _lsG = NaN, _lsB = NaN;
const _gHeap = [];             // pooled max-heap of GEOMETRIC squared distances (see gCap)
const _byDistAsc = (a, b) => a.d - b.d;   // hoisted sort comparator (no per-frame closure)
// The CAP-th smallest value in `buf[i].g` — the radius an UNBIASED nearest-CAP cull
// would cut at. It depends only on where the camera IS, never on where it POINTS,
// which is the whole reason the fade below is anchored to it. Same partial-selection
// shape as the main heap (max-heap of size CAP, one pass), on plain numbers.
function capRadius2(buf, count, CAP) {
  const h = _gHeap;   // only indices below CAP are read
  for (let i = 0; i < count; i++) {
    const g = buf[i].g;
    if (i < CAP) {
      let ci = i; h[i] = g;
      while (ci > 0) { const pi = (ci - 1) >> 1; if (h[pi] < h[ci]) { const t = h[pi]; h[pi] = h[ci]; h[ci] = t; ci = pi; } else break; }
    } else if (g < h[0]) {
      h[0] = g;
      let pi = 0;
      for (;;) { const l = pi * 2 + 1, rr = l + 1; let lg = pi; if (l < CAP && h[l] > h[lg]) lg = l; if (rr < CAP && h[rr] > h[lg]) lg = rr; if (lg === pi) break; const t = h[pi]; h[pi] = h[lg]; h[lg] = t; pi = lg; }
    }
  }
  return h[0] || 1;
}
let _lampWarmT0 = -1e9;        // wall-clock (s) when the floods last switched ON (warmup ramp origin)
let _lampLastT = -1e9;         // last frame we copied lights — a gap means the floods were off
// A gap while the tab was HIDDEN (rAF stops) is not a switch-on: no re-warmup.
let _lampHid = false;
// A gap with no RENDER either is not a switch-on: a plain PAUSE (tickBody's
// paused branch renders nothing), a hidden tab, or a long hitch (render dt is
// clamped to 1/20 s a frame) all stop frame.time — the floods never went off.
// Lamps that were unlit while frames kept rendering moved it (R3-RENDER-5).
// WeakRef (not a strong track pin): day Monza never enters setFrameLights, so a
// strong `_lampTrack = monaco` after Monaco's always-on tunnel lights kept that
// world reachable across the picker switch (track-switch-memory aliveTracks).
let _lampLastRT = -1e9, _lampTrackRef = null;
if (typeof document !== "undefined" && document.addEventListener)
  document.addEventListener("visibilitychange", () => { if (document.hidden) _lampHid = true; });
// SWITCH-ON (#14698, #14720): always-on lamps already lit (in a flood hold, or a day session before a live
// time-of-day change) keep their level: only the masts warm up. _litSet = the subset the last frame lit (null
// = none), _burnSet = the one lit before the switch-on; _burnMap[lamp of _burnSrc] = 1 for its lamps.
let _litSet = null, _burnSet = null, _burnSrc = null, _burnMap = null;
const _lampKey = (L, i) => L[i] + "," + L[i+1] + "," + L[i+2];
function _mapBurning(src) {
  const at = new Set();
  for (let i = 0; i < _burnSet.length; i += 15) at.add(_lampKey(_burnSet, i));
  _burnSrc = src; _burnMap = new Uint8Array(src.length / 15);
  for (let i = 0; i < src.length; i += 15) _burnMap[i / 15] = +at.has(_lampKey(src, i));
}
// TABLE BEFORE THE SWITCH-ON (#14720): LampChunks bakes its lamp-to-chunk table the first time it sees a
// set, 9-29 ms on the frame the floods came on, mid-race. The first held frame after a settings apply
// (frame.lampPrime, Atmosphere) hands the renderer the FULL set instead, its masts black and the lamps of
// `lit` as they burn, so that bake lands at race start and the switch-on finds it cached.
const _DARK = [0, 0, 0, 0, 0, 0];
function _primeFull(frame, full, lit, sr, sg, sb, fl, tNow) {
  // fl is asked for the lamp's OWN record in `lit`, never its index in `full`: flicker and warm-up are keyed by
  // that index, so the wrong one stepped a tunnel lamp's level by 12% for this one frame (#14730).
  const at = new Map();
  for (let i = 0; i < lit.length; i += 15) at.set(_lampKey(lit, i), i);
  _fillAllLights(frame, full, sr, sg, sb, (o) => { const l = at.get(_lampKey(full, o)); return l === undefined ? _DARK : fl(l); }, tNow);
  frame.lampPrime = false; _held = true;
}
// Per-lamp hash cache, keyed by the stable source offset (the sin-hash was
// ~40 % of setFrameLights with flicker on). -1 = not yet computed.
let _hshC = new Float32Array(0);
function _hshOf(o) {
  // Each source record spans 15 numbers, but only one cached hash.
  const lamp = o / 15;
  if (lamp >= _hshC.length) {
    const next = new Float32Array(Math.max(lamp + 1, _hshC.length * 2, 1024));
    next.set(_hshC);
    next.fill(-1, _hshC.length);
    _hshC = next; _held = true;
  }
  let h = _hshC[lamp];
  if (h < 0) { const x = Math.sin((o + 13) * 91.17) * 43758.5453; h = _hshC[lamp] = x - Math.floor(x); }
  return h;
}
// Per-lamp rgb factor scratch: [0..2] flicker × breathe × warm-up tint (what the
// lamp emits), [3..5] the same WITHOUT the flicker/breathe term — the lamp's
// steady level, which frame.lampLum carries to the lamp-shadow pick (shadow-pass.js).
const _flScr = [1, 1, 1, 1, 1, 1];
const _flSteady = [1, 1, 1, 1, 1, 1];   // identity when flicker+warmup would leave intensity unchanged
// Flicker/warmup factors — closed over by hoisted `_flLive` so setFrameLights
// does not allocate a fresh closure every frame on night tracks.
let _flFlick = 0, _flWarmK = 1, _flTNow = 0;
let _flW = 1;   // settled warm-up dim factor; the tint terms are exactly 1 once warm (L1, #11696)
function _flSteadyFn() { return _flSteady; }
function _flicker(hsh) {
  const flick = _flFlick, tNow = _flTNow;
  if (!flick) return 1;
  const amp = flick * (hsh > 0.90 ? 1 : 0.2);
  return 1 + amp * Math.sin(tNow * (6 + hsh * 9) + hsh * 40)
            + flick * 0.15 * Math.sin(tNow * (0.35 + hsh * 0.5) + hsh * 20);
}
function _flSettled(o) {
  const f = _flicker(_hshOf(o));
  _flScr[0] = f; _flScr[1] = f; _flScr[2] = f;
  _flScr[3] = 1; _flScr[4] = 1; _flScr[5] = 1;
  return _flScr;
}
function _flSettledWarm(o) {
  // Rare non-neutral dim arithmetic ((1-dip)+dip need not round to 1, and a
  // non-finite tuner dip makes it NaN) keeps the original multiply order. The
  // warm-up tint is gone once warm (cold = 0), so lampWarmupWarm cannot reach here.
  const f = _flSettled(o)[0] * _flW;
  _flScr[0] = f; _flScr[1] = f; _flScr[2] = f;
  _flScr[3] = _flW; _flScr[4] = _flW; _flScr[5] = _flW;
  return _flScr;
}
function _flLive(o) {
  const tNow = _flTNow, warmK = _flWarmK;
  const hsh = _hshOf(o);
  let f = _flicker(hsh);
  const warmDur = (4 + hsh * 4) * warmK;
  const wu = _burnSet && _burnMap[o / 15] ? 1 : warmDur > 0 ? Math.min(1, Math.max(0, (tNow - _lampWarmT0) / warmDur)) : 1;
  const dip = LT.lampWarmupDim != null ? LT.lampWarmupDim : 0.30;
  const w = (1 - dip) + dip * wu;
  f *= w;
  // A warm lamp (wu = 1) has no tint: guard it so a non-finite knob is not 0 × Inf = NaN.
  const cold = wu < 1 ? (1 - wu) * (LT.lampWarmupWarm != null ? LT.lampWarmupWarm : 1) : 0;
  const t0 = 1 + cold * 0.22, t1 = 1 - cold * 0.10, t2 = 1 - cold * 0.38;
  _flScr[0] = f * t0; _flScr[1] = f * t1; _flScr[2] = f * t2;
  _flScr[3] = w * t0; _flScr[4] = w * t1; _flScr[5] = w * t2;
  return _flScr;
}
// Ranked-set cache: skip the O(count·log CAP) rebuild until the eye has moved
// past a distance budget OR a time budget (whichever comes first). At racing
// speed (≈1 m/frame) the old 0.5 m eps rebuilt every frame; the mirror then
// ranked the same baked set again from its own eye. Fade still uses geometric
// g (not yaw). At true standstill (eye delta ≈ 0) the age check is skipped so
// a parked car does not churn the heap.
const _RANK_EYE_EPS2 = 25;     // 5 m eye motion → rebuild (was 0.5 m)
// Yaw budget on the UNIT forward direction: |du|^2 = 2(1 - cos θ), θ = 1.5°.
// Was 1e-4 on the raw camTgt - camEye vector (several metres long): ~0.07° of
// yaw failed it, so every frame of every corner re-ranked the whole lamp set
// (Node bench, 5000 lamps: 110 vs 26 µs/frame). The age cap still bounds it.
const _RANK_FWD_EPS2 = 2 * (1 - Math.cos(1.5 * Math.PI / 180));
const _RANK_MAX_MS = 100;      // or ≥100 ms since last rank while moving
const _RANK_STILL2 = 1e-4;     // ≈0.01 m: treat as standstill for the age skip
// (the cache itself lives on each viewpoint's state: _rankState below)
// Rebuild counters — a test seam: only unit tests read rankStats() (rank-cache;
// all-lights-fill and frame-lights-release pin the export); no __apex hook does.
let _rankRebuilds = 0, _rankReuses = 0, _viewRebuilds = 0, _viewReuses = 0;
function rankStats() {
  return { mainRebuilds: _rankRebuilds, mainReuses: _rankReuses,
    viewRebuilds: _viewRebuilds, viewReuses: _viewReuses };
}
function resetRankStats() { _rankRebuilds = _rankReuses = _viewRebuilds = _viewReuses = 0; }
// How many lights this frame may end up carrying. Named because BOTH movers need
// the same answer — setFrameLights culls down to it, and appendCarTailLights has
// to evict against it to make room. Measuring against the shader's slot count
// instead sees free slots CAP does not have, evicts nothing, and runs the extra
// lamps through the per-fragment loop CAP was chosen to protect.
function lampCap(carCount, mobileTier, spill) {
  // With traffic, CAP defaults to lampCull (40) so ~8 of the 48 shader slots stay
  // free for tail-lights; solo runs use the full 48. Mobile tier clamps both
  // paths to 24: the per-fragment lamp loop (GGX + clearcoat per lamp) is the
  // dominant night fill cost on phones, and clamping HERE (not the knob's def)
  // means a per-track preset can't push a phone back up to 48.
  // ...and never above the bound backend's slot count (LightBudget.slots()):
  // appendCarTailLights evicts against SLOTS, so a cap above it would only
  // be trimmed again there.
  // EXTREME lightsHi: `hi` is the slots above MAX this frame (80 at full HI, sliding to 0 on a shed;
  // always 0 at detail 0). LAMP COUNT keeps its 8-slot tail-light reserve on top (40 + 80 = 120).
  const hi = _hiExtra();
  let cap = Math.min(
    // LAMP COUNT applies with traffic in BOTH tail-light modes: it is a player
    // slider (and a per-fragment cost), not only the tail-light reserve. Paint
    // mode's gain is that no lamp is EVICTED for a tail-light (appendCarTailLights).
    carCount > 1 ? Math.round(LT.lampCull != null ? LT.lampCull : 40) + hi : LightBudget.MAX + hi,
    mobileTier ? LightBudget.MOBILE : LightBudget.MAX + hi,
    LightBudget.slots());
  // Shed the nearest-lamp budget under PerfGov load before the fragment loop
  // pays for distant slots (tier 1 drops env probe; tier 2 drops lamp shadow).
  cap = tierShed(cap);
  // BRAKE SPILL reserve (#7684, Q2=A): while the feature is on, keep its two
  // slots free whether the discs are hot or not, so a brake never pops a lamp.
  if (spill && !mobileTier) cap = Math.min(cap, tierShed(Math.min(LightBudget.MAX + hi, LightBudget.slots())) - 2);
  return cap;
}
// The PerfGov half of the budget, alone. lampCap's OTHER term (lampCull with
// traffic) is a TAIL-LIGHT RESERVE and must never reach the slot budget below —
// measuring against it evicts lamps into slots that are sitting empty. The
// tier shed is not a reserve: it is a total per-fragment fill budget, so both the lamps AND the
// tail-lights appended on top have to fit inside it.
// GOVERNOR STEPS DO NOT POP THE LAMPS. Following PerfGov.tier() the frame it
// changes drops 48 -> 32 -> 24 slots at once, and a device on the edge (step
// down, verify, revert) flickers a dozen lamps off and on. Lighting follows a
// HELD tier (the tier must stand SHED_HOLD_MS before the lamps react;
// the governor itself is untouched) and the slot limit slides toward the held
// tier's budget at SHED_DOWN / SHED_UP slots a second, so lamps leave the set
// one at a time through the guard band and return through the entry ramp.
const SHED_HOLD_MS = 1500, SHED_DOWN = 16, SHED_UP = 32, GLOW_FADE_S = 0.4;
let _shTier = 0, _shTierT = -1e9, _shHeld = 0, _shLim = NaN, _shT = NaN, _glowF = 1;
// Tier 0 is MAX, or GfxHi.frameMax() (the lightsHi slots). A lightsHi shed drops it 128 -> 48 at once and the
// limit slides down at 160/s above MAX (about half a second), SHED_DOWN below.
function _shedLimit(tier) { return tier >= 2 ? LightBudget.MOBILE : tier >= 1 ? 32 : _hb() ? GfxHi.frameMax() : LightBudget.MAX; }
function _shedTick() {
  const now = typeof performance !== "undefined" ? performance.now() : Date.now();
  if (now === _shT) return;
  const tier = PerfGov.tier();
  if (tier !== _shTier) { _shTier = tier; _shTierT = now; }
  if (now - _shTierT >= SHED_HOLD_MS || _shLim !== _shLim) _shHeld = tier;
  const target = _shedLimit(_shHeld);
  const dt = _shT === _shT ? Math.min(0.25, Math.max(0, (now - _shT) * 0.001)) : 1e9;
  if (_shLim !== _shLim) _shLim = target;
  else if (_shLim > target) _shLim = Math.max(target, _shLim - (_shLim > LightBudget.MAX ? 160 : SHED_DOWN) * dt);
  else if (_shLim < target) _shLim = Math.min(target, _shLim + SHED_UP * dt);
  // Halos are dropped outright at tier >= 3 (game.js drawGlow); fade them instead.
  const gT = _shHeld >= 3 ? 0 : 1, gStep = dt / GLOW_FADE_S;
  _glowF = _glowF < gT ? Math.min(gT, _glowF + gStep) : Math.max(gT, _glowF - gStep);
  _shT = now;
}
function tierShed(cap) {
  if (typeof PerfGov === "undefined") return cap;
  _shedTick();
  return Math.min(cap, Math.ceil(_shLim));
}
function _lim() { _shedTick(); return _shLim; }   // GfxHi.chunkCap's view of the slide
// Halo strength multiplier under the held governor tier (1 = full, 0 = off).
function glowFade() {
  if (typeof PerfGov === "undefined") return 1;
  _shedTick();
  return _glowF;
}
// Scale the WHOLE baked set for the per-chunk path with the same transform the
// culled set receives. Only runs when per-chunk lamps are actually on.
// Which source array the static lanes in _allLightsBuf were copied from. The
// same invalidation LampChunks uses: a rebuild:true tuner knob nulls
// track._lights and the next build mints a NEW array, so identity is the whole
// key. Length is checked too, so a set that grows in place cannot slip through.
let _alSrc = null, _alLen = -1;
// TINT RATE (perf hunt 2 F4). When only the flicker / warm-up term moves — same
// source, same scale, same factor function — the whole-set re-tint runs at most
// every _AL_MIN_DT of wall clock instead of every frame. Every frame it bumped
// _allLightsGen, which made TLX repack and upload its lamp-grid colours each
// frame for a flicker whose fastest term is sin(t * (6 + 9 * hsh)) <= 15 rad/s
// = 2.4 Hz: a 20 Hz sample is ~8x its Nyquist rate. A source or scale change
// refreshes at once. frame.lights (the near, ranked set) keeps its per-frame
// flicker; this is the per-chunk / grid twin only. tNow absent = every call.
const _AL_MIN_DT = 0.05;
let _alR = NaN, _alG = NaN, _alB = NaN, _alFl = null, _alT = -1e9;
// Of the 15 lanes per lamp, TWELVE are baked-static — position, radius, cone
// dir/cos, bleed, volW, glareW. The comment on setFrameLights says so outright:
// positions are copied verbatim and flicker scales rgb only. This function
// nevertheless rewrote all fifteen every frame, for every baked lamp on the
// track, on BOTH backends, whenever per-chunk lamps are on — which after the
// round-6 work is every preset in every condition. Copy the statics once per
// source array; write the three that can actually move.
function _fillAllLights(frame, src, sr, sg, sb, fl, tNow) {
  const out = _allLightsBuf;
  const n = src.length;
  const fresh = _alSrc !== src || _alLen !== n;
  if (fresh) _allLightsStaticGen++;
  frame.allLightsStaticGen = _allLightsStaticGen;
  // DIRTY-ONLY (R2-2, #3104): the steady factor (flicker 0 and warm-up done; 52 preset
  // rows ship lampFlicker 0) is a constant, so the same source and scale
  // mean nothing moved: skip the whole-set re-tint outright, not every 50 ms.
  if (!fresh && fl === _alFl && sr === _alR && sg === _alG && sb === _alB && out.length === n
      && (fl === _flSteadyFn || (tNow != null && tNow - _alT >= 0 && tNow - _alT < _AL_MIN_DT))) {
    frame.allLights = out;
    frame.allLightsGen = _allLightsGen;
    return;
  }
  _alR = sr; _alG = sg; _alB = sb; _alFl = fl; _alT = tNow != null ? tNow : -1e9;
  let changed = out.length !== n;
  if (fresh) {
    if (out.length !== n) out.length = n;
    for (let i = 0; i < n; i += 15) {
      out[i] = src[i]; out[i+1] = src[i+1]; out[i+2] = src[i+2]; out[i+6] = src[i+6];
      out[i+7] = src[i+7]; out[i+8] = src[i+8]; out[i+9] = src[i+9]; out[i+10] = src[i+10];
      out[i+11] = src[i+11]; out[i+12] = src[i+12]; out[i+13] = src[i+13]; out[i+14] = src[i+14];
    }
    _alSrc = src; _alLen = n;
    changed = true;   // a new set is a change even if every colour matches
  }
  for (let i = 0; i < n; i += 15) {
    const f = fl(i);
    const r = src[i+3] * sr * f[0], g = src[i+4] * sg * f[1], b = src[i+5] * sb * f[2];
    if (!changed && (out[i+3] !== r || out[i+4] !== g || out[i+5] !== b)) changed = true;
    out[i+3] = r; out[i+4] = g; out[i+5] = b;
  }
  if (changed) _allLightsGen++;
  frame.allLights = out;
  frame.allLightsGen = _allLightsGen;
}

// THE PIT CANOPY FIRST, FROM INSIDE THE LANE (#16113). On a 24- or 16-slot budget a canopy lamp over the working
// lane lost its slot to a road light across the pit wall. An eye between the lane's inner edge and the garage line
// ranks the canopy lamps near it ahead of everything (in the tail-light eviction too, which cuts the far end).
// From the road, or from high above, the rank is untouched. Full to 36 m: the 28 m that must stay lit is measured
// from the car, and a chase camera sits behind it. Gone at 48 m, so a lamp leaves through the guard band.
const _CANOPY_FULL = 36, _CANOPY_END = 48;
let _canSrc = null, _canopy = [];   // this source's canopy lamps: record index, height, track node
function _findCanopy(track, src) {
  if (src === _canSrc) return;
  _canSrc = src; _canopy = [];
  if (!track.pit || !track.lampPosts) return;
  for (const p of track.lampPosts) {
    if (!p.pit || p.entry) continue;
    for (let o = 0; o < src.length; o += 15) {
      if (src[o] !== p.x || src[o + 1] !== p.y || src[o + 2] !== p.z) continue;
      _canopy.push({ i: o / 15, y: p.y, k: p.k });
      break;
    }
  }
}
function _rankCanopy(src, buf, eye) {
  if (src !== _canSrc || !_canopy.length) return;
  let near = _canopy[0];
  for (const c of _canopy) if (buf[c.i].g < buf[near.i].g) near = c;
  if (buf[near.i].g >= _CANOPY_END * _CANOPY_END || eye[1] > near.y + 3) return;
  // The road beside the EYE, not beside the lamp: past the row's end the road can bend across the lane's line.
  const t = _lampTrackRef && _lampTrackRef.deref();
  if (!t || !t.pit) return;
  const span = Math.ceil(_CANOPY_END * t.n / t.total);
  let k = near.k, best = Infinity;
  for (let j = near.k - span; j <= near.k + span; j++) {
    const q = ((j % t.n) + t.n) % t.n, d = (eye[0] - t.px[q]) ** 2 + (eye[2] - t.pz[q]) ** 2;
    if (d < best) { best = d; k = q; }
  }
  const lat = ((eye[0] - t.px[k]) * t.rx[k] + (eye[2] - t.pz[k]) * t.rz[k]) * t.pit.side - t.hw[k];
  if (lat < t.pit.off.fastIn || lat > t.pit.off.workOut) return;
  for (const c of _canopy) {
    const e = buf[c.i], w = _clampNum((_CANOPY_END - Math.sqrt(e.g)) / (_CANOPY_END - _CANOPY_FULL), 0, 1);
    e.d += (e.g / 16 - e.d) * w;   // squared: ranks as if 4x nearer, with no behind-camera penalty
  }
}

const _ENTRY_S = 0.35;   // seconds a lamp takes to ramp in after joining the set
// THE RANKED SET, for one viewpoint. Everything that persists between frames
// (the pooled heap, the membership cache, the entry ramp) lives on `S`, so the
// forward camera (_S_MAIN) and the rear-view mirror (_S_VIEW, viewLights)
// rank the same baked lamps from their own eye without trampling each other.
function _rankSet(S, src, count, CAP, eye, fwd, sr, sg, sb, fl, tNow, out, limit) {
  // Distance-rank: select the nearest CAP. Reuse a pooled object array + the
  // output buffer so a dense night grid doesn't allocate fresh garbage every
  // frame (was the main source of Minor-GC jitter on Vegas/Singapore).
  // Lights BEHIND the camera rank farther: a purely radial nearest-N wastes
  // half the budget on lamps you can't see, ending the lit road in a hard dark
  // boundary ahead. The forward bias (LT.lampBehindBias) pushes that boundary
  // further out — past the night fog wall.
  const fx = fwd ? fwd[0] : 0, fz = fwd ? fwd[2] : 0;
  const flen2 = fx * fx + fz * fz || 1;
  // LAMP REACH AHEAD knob: as-shipped this is 1 (no-op). Above 1, lamps roughly
  // ahead of the camera get their ranked distance shrunk (mirror of the
  // BEHIND-CAM BIAS penalty below, applied as a divisor instead of a
  // multiplier), so they win the nearest-CAP budget from farther out and the
  // lit zone reaches further down the road on a dense track.
  const reach = LT.lampReach != null ? LT.lampReach : 1;
  const bias = LT.lampBehindBias != null ? LT.lampBehindBias : 5.25;
  const fade = LT.lampCullFade != null ? LT.lampCullFade : 0.35;   // LAMP CULL FADE knob
  const heap = S.heap;
  const edx = eye[0] - S.rankEyeX, edy = eye[1] - S.rankEyeY, edz = eye[2] - S.rankEyeZ;
  const finv = 1 / Math.sqrt(flen2), ux = fx * finv, uz = fz * finv;
  const fdx = ux - S.rankFwdX, fdz = uz - S.rankFwdZ;
  const dist2 = edx * edx + edy * edy + edz * edz;
  const ageMs = (tNow - S.rankT) * 1000;
  // Distance OR time budget: reuse while inside both. Standstill skips age so a
  // parked viewpoint does not rebuild on the clock alone. LAMP CULL FADE is no
  // key: membership never reads it (only _cullBand below does, every call), and
  // a weather blend walks it every frame for 25 s (R2-4, #3104).
  const withinDist = dist2 < _RANK_EYE_EPS2;
  const withinAge = dist2 < _RANK_STILL2 || ageMs < _RANK_MAX_MS;
  const reuseRank = S.rankSrc === src && S.rankCap === CAP && S.rankCount === count
    && S.rankReach === reach && S.rankBias === bias
    && heap.length > 0
    && withinDist && withinAge
    && (fdx * fdx + fdz * fdz) < _RANK_FWD_EPS2;
  let gRef, dEdge, truncated;
  if (reuseRank) {
    // Membership + geometric fade terms unchanged — only re-tint with scale/flicker.
    gRef = S.rankGRef; dEdge = S.rankDEdge; truncated = S.rankTrunc;
    if (S === _S_MAIN) _rankReuses++; else if (S === _S_VIEW) _viewReuses++;
  } else {
    if (S === _S_MAIN) _rankRebuilds++; else if (S === _S_VIEW) _viewRebuilds++;
    const buf = S.buf;
    for (let i = 0; i < count; i++) {
      const o = i * 15, dx = src[o] - eye[0], dy = src[o + 1] - eye[1], dz = src[o + 2] - eye[2];
      const g = dx * dx + dy * dy + dz * dz;
      let d = g;
      // Behind-camera penalty RAMPED in over ~14° past the camera plane (was a hard
      // sign test ×6.25: the instant a lamp crossed the plane its rank leapt several
      // places in ONE frame, stepping its pool's brightness — and a fast chase-cam
      // yaw flipped the half-space for many lamps at once, a whole-field shudder).
      const b = dx * fx + dz * fz;
      if (b < 0) {
        const dl2 = dx * dx + dz * dz || 1;
        const ratio2 = (b * b) / (flen2 * dl2 * 0.0625);
        // BEHIND-CAM BIAS knob scales how hard rearward lamps are pushed down the
        // nearest-N rank (def 5.25 = as-shipped forward push).
        d *= 1 + bias * Math.min(1, ratio2);
      } else if (reach > 1) {
        const dl2 = dx * dx + dz * dz || 1;
        const ratio2 = (b * b) / (flen2 * dl2);
        // SQUARED divisor, because `d` here is a SQUARED distance: dividing it by
        // k shortens the ranked LINEAR distance only by sqrt(k), so the plain
        // `d /= 1 + (reach-1)*ratio2` this replaced delivered sqrt(reach) — a
        // slider reading 4 bought 2x reach, not 4x, and measured as a barely
        // visible +44% at Singapore 0.55. Squaring makes the knob mean what its
        // label says: a dead-ahead lamp (ratio2 = 1) ranks as if `reach` times
        // nearer, so REACH 4 really is 4x. Still an exact no-op at the shipped
        // default of 1, and untouched for lamps to the side (ratio2 -> 0).
        const k = 1 + (reach - 1) * ratio2;
        d /= k * k;
      }
      const e = buf[i];
      // g = the TRUE squared distance, kept alongside the biased rank distance d.
      // Ranking wants the bias (that is what buys forward reach); the brightness
      // fade must not have it — see the cullF block after the heap.
      if (e) { e.d = d; e.g = g; e.o = o; } else buf[i] = { d: d, g: g, o: o };
    }
    buf.length = count;
    if (S === _S_MAIN) _rankCanopy(src, buf, eye);   // the mirror draws 8 lamps: keep those behind the car
    // Partial selection: keep only the nearest CAP in a max-heap instead of sorting
    // all ~count entries every frame (O(count·log CAP) vs O(count·log count)).
    // Refill both heaps by index. Resetting length to zero discards V8's
    // backing store on every camera and mirror rebuild. Trim before sorting.
    for (let i = 0; i < count; i++) {
      const e = buf[i];
      if (i < CAP) {
        let ci = i; heap[i] = e;
        while (ci > 0) { const pi = (ci - 1) >> 1; if (heap[pi].d < heap[ci].d) { const t = heap[pi]; heap[pi] = heap[ci]; heap[ci] = t; ci = pi; } else break; }
      } else if (e.d < heap[0].d) {
        heap[0] = e;
        let pi = 0;
        for (;;) { const l = pi * 2 + 1, rr = l + 1; let lg = pi; if (l < CAP && heap[l].d > heap[lg].d) lg = l; if (rr < CAP && heap[rr].d > heap[lg].d) lg = rr; if (lg === pi) break; const t = heap[pi]; heap[pi] = heap[lg]; heap[lg] = t; pi = lg; }
      }
    }
    heap.length = Math.min(count, CAP);
    heap.sort(_byDistAsc);
    // DISTANCE-based tail fade (was rank-quantised in 1/6 steps: a lamp entered the
    // set at an instant 16.7% and its brightness stepped by 16.7% every rank churn —
    // visible stepping as the set shifted at speed). Fading by closeness to the set
    // boundary is continuous: 0 exactly at the boundary, full by ~35% inside it, so
    // membership changes are invisible.
    dEdge = heap[heap.length - 1].d || 1;
    // The boundary fade only makes sense when lamps were actually culled — if the
    // whole baked set fit inside CAP (count <= CAP < count + TAIL_RESERVE takes
    // this path for its sorting), there is no set boundary, and fading "the farthest
    // of the set" would black out a real lamp.
    truncated = count > CAP;
    // ── THE FADE MUST NOT KNOW WHICH WAY THE CAMERA POINTS ────────────────────
    // In `(dEdge - e.d) / (dEdge * 0.35)` BOTH terms carry camera yaw: e.d is
    // the behind-biased rank distance, and dEdge is the biased edge of a set
    // whose composition changes as the camera turns. So a lamp that never moves
    // changes brightness when the player merely looks somewhere else. Measured
    // on bahrain/night with the eye pinned and only the aim yawing ±60° (cap
    // forced to 12 so the cull engages): a lamp 81 m ahead swings 2.35× —
    // DIMMEST looking straight down the road, when the most lamps compete and
    // dEdge shrinks — and one at 208 m swings 23.5× ("road section in front of
    // me gets darker when I turn").
    //
    // Fade on the lamp's own GEOMETRIC distance g against gRef, a radius built from
    // the CAP-th nearest lamp by TRUE distance. capRadius2 has no camera direction
    // in it at all, so the steady-state brightness of every lamp is a function
    // of where the camera IS and nothing else. (Temporal smoothing was considered
    // and rejected: a yaw that is held converges to the same wrong value, so it
    // turns the step into a ramp without removing the artifact.)
    //
    // gRef is scaled by the MAXIMUM rank advantage the bias can grant, so the reach
    // the bias buys is still fully lit rather than being faded to black the moment
    // it exceeds the unbiased radius: a behind lamp's d is at most (1+behindBias)·g,
    // and an ahead lamp under REACH ABOVE 1 has d ≥ g/reach², so no member of the
    // set can sit beyond gRef.
    //
    // edgeGuard keeps the one property the 0.35 form did have — a lamp must be at
    // zero by the time it is dropped, or membership churn pops. It still measures
    // against the true boundary, but over a NARROWER shell than 35%, so the
    // residual yaw dependence is confined to lamps near the set boundary.
    //
    // THIS WIDTH IS THE YAW-COUPLING DIAL — DO NOT WIDEN IT. dEdge is the one term
    // left that moves with the camera, so every lamp inside the shell inherits that
    // movement. Measured on bahrain/night, eye pinned, aim swept ±60°, worst
    // stationary-lamp brightness swing (harness wrapping setFrameLights):
    //   0.35 form      5.01x / 2.99x / 2.86x / 2.77x / 2.55x
    //   0.20           5.01x / 2.67x / 2.52x / 2.39x / 2.13x   <- gives the fix back
    //   0.08           2.07x / 1.07x / 1.01x / 1.00x / 1.00x
    // 0.20 was tried specifically to give appendCarTailLights' eviction more cover
    // (it drops the last nT records by ARRAY POSITION, not by brightness, whenever a
    // rival comes inside tailRange) and it cost almost the whole decoupling. That
    // eviction is worth fixing at its source — the CAP reserve, lampCap() — not by
    // widening a band whose width IS the artifact.
    gRef = truncated
      ? capRadius2(buf, count, CAP) * (1 + bias) * (reach * reach)
      : 1;
    S.rankSrc = src; S.rankCap = CAP; S.rankCount = count;
    S.rankEyeX = eye[0]; S.rankEyeY = eye[1]; S.rankEyeZ = eye[2];
    S.rankFwdX = ux; S.rankFwdZ = uz;
    S.rankGRef = gRef; S.rankDEdge = dEdge; S.rankTrunc = truncated;
    S.rankReach = reach; S.rankBias = bias;
    S.rankT = tNow;
  }
  const _cullBand = gRef * fade;
  const _guardBand = dEdge * 0.08;
  // ENTRY RAMP. The guard band above is ~4% of the set radius (kept narrow on
  // purpose — see the yaw note), so at racing speed a lamp joining the set went
  // 0 -> full in ~4 frames: its specular, bounce, fog and halo snapped on ahead
  // of the car (the baked pools only cover ground diffuse). A lamp that was NOT
  // in last frame's set now ramps in over _ENTRY_S of wall time. Upward only:
  // the leaving side keeps the geometric fade, which already reaches 0 at the
  // boundary, and a steady lamp converges to exactly the geometric value, so no
  // camera-direction dependence is added.
  const _nSrc = (src.length / 15) | 0;
  // Same lamp count = a value-only rebuild (a LAMPS knob): keep the levels (#7684).
  if (S.entrySrc !== src || S.entryLvl.length < _nSrc) {
    if (S.entrySrc === null || S.entryN !== _nSrc || S.entryLvl.length < _nSrc) {
      S.entryLvl = new Float32Array(_nSrc); S.entryStamp = new Uint32Array(_nSrc); S.entryFrame = 1;
    }
    S.entrySrc = src; S.entryN = _nSrc;
  }
  const _eStep = Math.min(1, Math.max(0, tNow - S.entryT) / _ENTRY_S);
  S.entryT = tNow;
  const _eFrame = ++S.entryFrame;
  // After a dense frame every lamp was lit at full: no re-ramp from dark (#11649 D1).
  const _fromDense = S.entryDense === src;
  S.entryDense = null;
  const lum = S.lum;
  let j = 0;   // index writes + one trim, as in the dense path above
  for (let i = 0; i < heap.length; i++) {
    const e = heap[i], o = e.o;
    let cullF = truncated
      ? Math.min(Math.max(0, Math.min(1, (gRef - e.g) / _cullBand)),
                 Math.max(0, Math.min(1, (dEdge - e.d) / _guardBand)))
      : 1;
    const li = (o / 15) | 0;
    const prev = _fromDense ? 1 : S.entryStamp[li] === _eFrame - 1 ? S.entryLvl[li] : 0;
    if (truncated && cullF > prev + _eStep) cullF = prev + _eStep;
    S.entryLvl[li] = cullF; S.entryStamp[li] = _eFrame;
    // The mirror only draws a prefix. Advance every entry ramp above, and
    // prime the hash as before (first use is double, later reads are float).
    if (limit > 0 && i >= limit) {
      if (fl !== _flSteadyFn) _hshOf(o);
      continue;
    }
    const f = fl(o);
    lum[i] = Math.max(src[o+3] * sr * f[3] * cullF, src[o+4] * sg * f[4] * cullF, src[o+5] * sb * f[5] * cullF);
    out[j++] = src[o]; out[j++] = src[o+1]; out[j++] = src[o+2];
    out[j++] = src[o+3] * sr * f[0] * cullF; out[j++] = src[o+4] * sg * f[1] * cullF; out[j++] = src[o+5] * sb * f[2] * cullF;
    for (let k = 6; k < 14; k++) out[j++] = src[o+k];
    // glareW fades with the cull too: drawGlow normalises the lamp colour, so a
    // colour-only fade barely dims the halo — it blinked off at ~full brightness
    // when the lamp left the set.
    out[j++] = src[o+14] * cullF;
  }
  out.length = j;
  lum.length = heap.length;
}
function _rankState() {
  return { heap: [], buf: [], lum: [], rankSrc: null, rankCap: -1, rankCount: -1,
    rankEyeX: NaN, rankEyeY: NaN, rankEyeZ: NaN, rankFwdX: NaN, rankFwdZ: NaN,
    rankGRef: 1, rankDEdge: 1, rankTrunc: false, rankReach: NaN, rankBias: NaN,
    rankT: -1e9,
    entrySrc: null, entryN: 0, entryLvl: new Float32Array(0), entryStamp: new Uint32Array(0), entryFrame: 1, entryT: 0, entryDense: null };
}
const _S_MAIN = _rankState(), _S_VIEW = _rankState();
// The last forward cull's inputs, so a SECOND viewpoint can re-rank the same
// lamps with the same transform this frame. ranked = false when the whole set
// fit (no cull): then every viewpoint already sees every lamp.
const _last = { src: null, cap: 0, sr: 1, sg: 1, sb: 1, fl: null, tNow: 0, ranked: false };
const _viewBuf = [];
const _viewOut = { lights: null, tailStart: 0, tailCount: 0 };
// TRACK SWITCH (#2180): every strong hold on a lamp SOURCE array, and the
// per-lamp scratch sized to it, goes here — a day track never calls
// setFrameLights again, so anything left kept the old track._lights (thousands
// x 15 numbers) and its entry ramps reachable until the next lit world. The
// track itself is already only weakly held (_lampTrackRef).
// _held: anything to drop. The empty-set return calls release() per frame (#7350).
let _held = true, _spillRes = false;
function release() {
  if (!_held) return;
  _held = false; _spillRes = false;
  _last.src = null; _last.fl = null; _last.ranked = false;
  _lsSrc = null; _lsLen = -1;
  _alSrc = null; _alLen = -1; _alFl = null;
  _canSrc = null; _canopy = [];
  _litSet = _burnSet = _burnSrc = _burnMap = null;
  for (const S of [_S_MAIN, _S_VIEW]) {
    S.rankSrc = null; S.entrySrc = null; S.entryDense = null; S.heap.length = 0; S.buf.length = 0;
    S.entryLvl = new Float32Array(0); S.entryStamp = new Uint32Array(0);
  }
  // TRACK SWITCH (#3290): appendCarTailLights pools {c,d} entries so a night
  // grid does not allocate per car per frame. A day track never calls it again,
  // so those car refs would keep the previous grid reachable after loadTrack's
  // release(). Null every pool car and drop the selection list.
  for (let i = 0; i < _tlPool.length; i++) _tlPool[i].c = null;
  _tlSel.length = 0;
  // Flicker hash table grows with the largest lamp offset this session; drop it
  // on track switch so a dense night circuit does not keep ~N×4 bytes forever.
  _hshC = new Float32Array(0);
}
/** THE MIRROR'S LAMPS. frame.lights is ranked for the FORWARD camera, and that
 *  ranking pushes lamps behind it down the list (lampBehindBias) — exactly the
 *  lamps a rear-view mirror shows. On a phone's 24-slot budget or a dense street
 *  grid, those lamps join and leave the forward set as the car moves, and the
 *  light in the mirror stepped by >10% on 58-116 of 600 frames (60 m/s, 60 fps,
 *  tests/unit/mirror-lights.test.mjs). Re-rank the same baked lamps from the
 *  mirror's own eye and aim, on their own state (cache, entry ramp), with the
 *  same lamp transform, and carry the forward set's tail-light records over.
 *  Returns null when no cull happened (frame.lights already holds every lamp).
 *  Membership is shared with the forward path's budget: _rankSet reuses the
 *  view heap across frames while the rear eye stays inside the distance/time
 *  window, so the mirror does not rebuild every lamp every frame at speed. */
function viewLights(frame, eye, fwd) {
  const L = frame.lights;
  if (!_last.ranked || !_last.src || !L || !eye || !fwd) return null;
  const src = _last.src, count = (src.length / 15) | 0;
  const tc = frame.tailCount | 0, ts = tc > 0 ? frame.tailStart | 0 : (L.length / 15) | 0;
  const cap = Math.max(1, Math.min(_last.cap, ts));   // the forward set's lamp count: same fill budget
  _rankSet(_S_VIEW, src, count, cap, eye, fwd, _last.sr, _last.sg, _last.sb, _last.fl, _last.tNow, _viewBuf, frame.mirrorLampCap);
  for (let i = ts * 15, n = (ts + tc) * 15; i < n; i++) _viewBuf.push(L[i]);
  _viewOut.lights = _viewBuf;
  _viewOut.tailCount = tc;
  _viewOut.tailStart = ((_viewBuf.length / 15) | 0) - tc;
  return _viewOut;
}
function setFrameLights(frame, track, cars, eye, scale, fwd, mobileTier, srcSet) {
  // scale may be a scalar (uniform dim) or a [r,g,b] vector (time-of-day brightness
  // + warmth: dim & warm at twilight, full & neutral at deep night).
  let sr = scale?.[0] ?? scale ?? 1, sg = scale?.[1] ?? sr, sb = scale?.[2] ?? sr;
  // SUNSET → NIGHT (#13589, Atmosphere sets frame.floodHold): the floods are off before the
  // switch-on, the baked pools too (scale is their per-frame _floodRGB, zeroed here); the gap
  // arms the warm-up ramp when it lifts. Only the always-on fixtures stay lit (#14647).
  if (frame.floodHold) {
    scale?.fill?.(0);
    srcSet ||= track._alwaysLights ||= [];
    if (track.hasAlwaysLamps && !srcSet.length) srcSet = track._alwaysLights = TrackLights.buildTrackLights(track, true);
  }
  const prime = frame.floodHold && frame.lampPrime && frame.perChunkLights > 0 && track._lights?.length ? track._lights : null;
  // srcSet overrides the session light set (the always-on subset);
  // absent, the baked full set is used exactly as before.
  const src = srcSet || track._lights;
  // Empty set / not a lit session (caller usually gates, but count===0 is free).
  if (!src?.length) {
    frame.lights = frame.lampLum = null; release();
    if (prime) _primeFull(frame, prime, [], 0, 0, 0, _flSteadyFn, performance.now() * 0.001);
    return;
  }
  const prevTrack = _lampTrackRef && _lampTrackRef.deref();
  if (track !== prevTrack) release();   // a new world: no cache keyed on the old one's lamps (before the set key below)
  _held = true;
  // frame.lampLum[i]: record i's max-channel level WITHOUT flicker (time-of-day
  // scale, warm-up and the cull fade kept). The lamp-shadow pick scores on it:
  // scored on the flickered level, two floods near equal range swapped the
  // shadowed lamp (a full prop rebuild) at the flicker's rate.
  frame.lampLum = _S_MAIN.lum;
  // Reserve slots for car tail lights: appendCarTailLights fills AFTER this
  // cull, against the same budget (see lampCap).
  // Latched until release(): brakeSpillEnabled drops to 0 on a PerfGov autoTier
  // step, and moving the cap by 2 cut a lamp by 0.69 in one frame (#7729 review).
  if (frame.brakeSpillEnabled > 0) _spillRes = true;
  const CAP = lampCap(cars.length, mobileTier, _spillRes);
  frame.chunkLampCap = _hb() ? GfxHi.chunkCap(_lim) : 0;   // lightsHi cell cap; 0 = tsl-lit keeps its own
  // Always-on subset (Monaco tunnel): game.js passes srcSet with lampLevel
  // already applied; day stamps keep lampLevel at 0 so masts stay off while
  // these fixtures still need a floor (alwaysLampFloor from *|day|* stamps).
  if (srcSet) {
    const floor = LT.alwaysLampFloor > 0 ? LT.alwaysLampFloor : 0;
    if (floor > sr) sr = floor;
    if (floor > sg) sg = floor;
    if (floor > sb) sb = floor;
  }
  if (src !== _lsSrc || src.length !== _lsLen || sr !== _lsR || sg !== _lsG || sb !== _lsB) {
    _lampSetGen++; _lsSrc = src; _lsLen = src.length; _lsR = sr; _lsG = sg; _lsB = sb;
  }
  frame.lampSetGen = _lampSetGen;
  const count = src.length / 15;
  const out = _lightScaleBuf;
  // Per-lamp FLICKER, computed CPU-side each frame (zero shader cost): healthy
  // lamps barely breathe (±2%), the occasional aging tube visibly pulses (±10%).
  // Hash on the lamp's stable source offset so the same lamp always flickers the
  // same way — the night stops being a frozen still.
  const tNow = performance.now() * 0.001;
  // WARMUP: when the floods switch on (race start on a night track, a live
  // day→night flip) discharge lamps don't snap to full — they run slightly dim
  // and sodium-warm and settle to their true colour over a few seconds, each
  // lamp on its own stagger. A >1 s gap since the last copy means the floods
  // were off, so this frame is a fresh switch-on. Per-frame copy only — the
  // baked track records are never touched.
  // The daylight always-on subset (srcSet) is not the floods: it neither arms nor refreshes the gap, so a
  // day race with tunnel lamps still ramps at the day-to-night switch-on (#11164 m3).
  const rt = Number.isFinite(frame.time) ? frame.time : null;
  if (!srcSet) {
    if (tNow - _lampLastT > 1.0) {
      const lit = rt === null || track !== prevTrack || !(rt - _lampLastRT <= 1.0);   // a new world, or render ran dark
      if (!_lampHid && lit) {
        _lampWarmT0 = tNow; _burnSet = _litSet; _burnSrc = null;
        _S_MAIN.entryT = _S_VIEW.entryT = -1e9;   // the held set kept these fresh: no fade-in from dark on top of the warm-up
      }
      _S_MAIN.rankSrc = null;
    }
    _lampLastT = tNow; _lampLastRT = rt === null ? -1e9 : rt;
  }
  _litSet = srcSet ? src : null;
  _lampHid = false;
  if (track !== prevTrack) _lampTrackRef = track ? new WeakRef(track) : null;   // a new weak cell only when the track changed (hunt 2 F10)
  // Skip sin/hash work when intensity would be unchanged: flicker knob at 0 and
  // warmup fully settled (or warmup knob 0 = instant). Max warmDur is 8×knob.
  const flick = LT.lampFlicker || 0;
  const warmK = LT.lampWarmup != null ? LT.lampWarmup : 1;
  const warmDone = !(warmK > 0) || (tNow - _lampWarmT0) >= 8 * warmK;
  const skipFl = !(flick > 0) && warmDone;
  if (warmDone) _burnSet = _burnSrc = _burnMap = null;
  else if (_burnSet && _burnSrc !== src) _mapBurning(src);
  _flFlick = flick; _flWarmK = warmK; _flTNow = tNow;
  if (warmDone && !skipFl) {
    // Every lamp now has wu=1. Resolve the shared warm-up dim once per frame,
    // preserving the original operations even for unusual live knobs
    // ((1-dip)+dip need not round to exactly 1). Flicker remains per lamp.
    // The warm-up tint (lampWarmupWarm) scales cold = 1 - wu = 0, so it is
    // exactly 1 here: no tint terms (a non-finite knob once made them NaN).
    const dip = LT.lampWarmupDim != null ? LT.lampWarmupDim : 0.30;
    _flW = (1 - dip) + dip;
  }
  const settledFl = _flW === 1 ? _flSettled : _flSettledWarm;
  const fl = skipFl ? _flSteadyFn : warmDone ? settledFl : _flLive;
  // Cheap unsorted copy ONLY when every lamp fits with the full 5-slot tail-light
  // reserve to spare (count + TAIL_RESERVE <= CAP). A looser test breaks two
  // promises downstream: appendCarTailLights evicts overflow from the array TAIL
  // on the assumption the set is sorted farthest-last (unsorted, it can lose the
  // nearest floods), and the CAP reservation is ignored. Anything bigger takes
  // the sorted heap path below.
  if (count + LightBudget.TAIL_RESERVE <= CAP) {
    _S_MAIN.rankSrc = null;   // dense path doesn't use the ranked cache
    _S_MAIN.entryDense = _S_VIEW.entryDense = src;   // the next ranked frame starts lit (#11649 D1)
    _last.ranked = false;
    // Copy + scale rgb (time-of-day scale × flicker); geometry params pass through.
    // Written by INDEX and trimmed once: `out.length = 0` frees a V8 array's
    // backing store, so `= 0` + push() regrew this buffer every lit frame —
    // the pooling above never pooled (node: 360 minor GCs vs 2 per 20k frames).
    let j = 0;
    const lum = _S_MAIN.lum;
    for (let i = 0; i < src.length; i += 15) {
      const f = fl(i);
      lum[i / 15] = Math.max(src[i+3] * sr * f[3], src[i+4] * sg * f[4], src[i+5] * sb * f[5]);
      out[j++] = src[i]; out[j++] = src[i+1]; out[j++] = src[i+2];
      out[j++] = src[i+3] * sr * f[0]; out[j++] = src[i+4] * sg * f[1]; out[j++] = src[i+5] * sb * f[2]; out[j++] = src[i+6];
      for (let k = 7; k < 15; k++) out[j++] = src[i+k];
    }
    out.length = j;
    lum.length = j / 15;
    frame.lights = out;
    if (prime) _primeFull(frame, prime, src, sr, sg, sb, fl, tNow);
    else if (frame.perChunkLights > 0) _fillAllLights(frame, src, sr, sg, sb, fl, tNow);
    return;
  }
  _findCanopy(track, src);
  _rankSet(_S_MAIN, src, count, CAP, eye, fwd, sr, sg, sb, fl, tNow, out, 0);
  _last.src = src; _last.cap = CAP; _last.sr = sr; _last.sg = sg; _last.sb = sb; _last.fl = fl; _last.tNow = tNow; _last.ranked = true;
  frame.lights = out;
  if (prime) _primeFull(frame, prime, src, sr, sg, sb, fl, tNow);
  else if (frame.perChunkLights > 0) _fillAllLights(frame, src, sr, sg, sb, fl, tNow);
}

  return { setFrameLights, appendCarTailLights, glowFade, viewLights, rankStats, resetRankStats, release };
})();
Object.freeze(FrameLights);

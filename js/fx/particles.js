/* Apex 26 — shared transient-particle pool (tyre smoke, collision and plank sparks, gravel/grass kickup, rain spray) for js/game.js. A fixed CPU pool of camera-facing soft
 * billboards drawn in two batches a frame through gfx.drawParticles(), plus
 * one-frame FLARES (flare: a far car's brake glow, the start gantry's lamps,
 * the marshal panels) appended to the additive batch outside the pool, plus the
 * RAIN STREAK FIELD (rain*): falling drops in a box around the camera, each one a
 * pre-expanded world-space quad in the RAIN STREAM (drawParticles stream 2: alpha
 * blend, own latch, #13905) — the same shader on every backend draws it as a soft
 * streak (see rainFill). */
const Particles = (function () {
  "use strict";

  let _gfx = null;      // renderer handle, set once by init()
  let MAX = 0;          // pool capacity (tier-gated at init)

  // Struct-of-arrays particle pool (allocated once in init).
  let _px, _py, _pz;          // position (world, m)
  let _vx, _vy, _vz;          // velocity (m/s)
  let _age, _life;            // seconds
  let _sz, _grw;              // half-size (m) + growth rate (m/s)
  let _cr, _cg, _cb;          // tint (HDR allowed for additive)
  let _a0;                    // base alpha
  let _drg, _grv;             // drag rate (1/s) + downward gravity (m/s²)
  let _stoneFloor = null;      // allocated on first gravel event, NaN for airborne-only effects
  let _add;                   // Uint8: 1 = additive (spark) group
  let _spr, _spawnSpr = 0;    // Uint8: 1 = spray/mist (fades out at the lens)
  let _flut, _spawnFlut = 0;  // Uint8: 1 = confetti flake (slow lateral flutter)
  let _n = 0;                 // live count
  let _mobile = false;        // gfx.mobileTier at init — the spray plume shrinks with the pool
  let _rainHi = 0;            // 1 = APEX rainHi (#7919 A5a), a boot snapshot at init: never on the mobile tier

  // ONE-FRAME FLARES: additive discs drawn in THIS frame's additive batch and
  // dropped after it. Not pool particles — a pooled disc outlives its frame
  // (life > dt or it dies in update() before it is drawn), so one re-spawned
  // every frame stacks copies: on a MOVING car a trail behind it, on a fixed
  // lamp a brightness that scales with the display's refresh rate (the start
  // lights summed 1.1× at 30 Hz and 7× at 144 Hz until 2026-10-04, and the
  // marshal panels filled the whole mobile pool at 120 Hz).
  // LAMP_RESERVE is held back for the race's own lamps (start gantry 5 + marshal
  // panels 16, js/race/*): the cars' far brake flares are drawn first each frame
  // and stop at FLARE_MAX − LAMP_RESERVE, so they can never starve a lamp.
  const LAMP_RESERVE = 24;
  let FLARE_MAX = 0, _flN = 0;
  let _fl = null;             // [x, y, z, size, r, g, b, alpha] per flare

  const FLOATS_PER = 6 * 10;
  let _vertA = null;          // alpha-blended group (smoke / dust / spray)
  let _vertB = null;          // additive group (sparks)
  const _CORNERS = [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1];
  // Dirty latch (audit 2026-10-05 #4): skip CPU expand + GPU upload when the
  // pool/flares/rain-cell are unchanged. Rain dirties on eye-cell / knob change
  // (not every falling step) so a parked wet session stops re-uploading.
  let _flareDirty = false, _lastRainLive = false;
  let _dirty = true, _lastPa = 0, _lastPb = 0;
  // Rain stream (#13905 m1): the curtain + shower ride their own third stream with their own
  // latch, so a live pool (spray, sparks) re-uploads only the pool, not every streak.
  let _rainDirty = true, _lastPr = 0, _vertR = new Float32Array(0);
  let _rainAcc = 0;   // seconds since the last forced re-expand (parked-eye staleness cap)
  let _rainCellX = 0x7fffffff, _rainCellY = 0x7fffffff, _rainCellZ = 0x7fffffff;
  // Knob identity is scratch slots, not a string built every rainUpdate (the
  // same shape as Wind.sync). Sentinels never match a live sample, so the
  // first compare after a seed dirties exactly once.
  let _kTone = -1, _kShown = -1, _kSpdQ = -1, _kSpdS = NaN, _kLenS = NaN;
  let _kWind = NaN, _kRainSpd = NaN, _kOp = NaN, _kShW = NaN, _kShL = NaN, _kDir = NaN;
  const RAIN_CELL_M = 2;
  let _statUpload = 0, _statExpand = 0, _statSkip = 0, _statAlphaExpand = 0, _statAddExpand = 0, _statRx = 0;
  // #5387 primeRace: idle groups draw one empty particle so TLX wraps its buffer.
  let _prime = false;
  const CURTAIN_SAMPLES = 9;
  let _curtain = null, _curtainFloats = 0, _curtainPrev = null, _curtainPrevN = 0;
  const _curtainSample = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 0 };

  function init(gfx) {
    Log.info("game", "Particles.init");
    _gfx = gfx;
    // Tight pool on the mobile memory tier: fewer live quads, same behaviour.
    _mobile = !!(gfx && gfx.mobileTier);
    _rainHi = 0;
    // Only where the installed renderer says apexTier (TLX on a desktop-class adapter), the same gate as hdUrl.
    try { if (!_mobile && gfx.apexTier === true && globalThis.GfxQuality.feature("rainHi")) _rainHi = 1; } catch (_) { /* off */ }
    MAX = _mobile ? 96 : 256;
    FLARE_MAX = (_mobile ? 24 : 48) + LAMP_RESERVE;
    _fl = new Float32Array(FLARE_MAX * 8);
    _flN = 0;
    _px = new Float32Array(MAX); _py = new Float32Array(MAX); _pz = new Float32Array(MAX);
    _vx = new Float32Array(MAX); _vy = new Float32Array(MAX); _vz = new Float32Array(MAX);
    _age = new Float32Array(MAX); _life = new Float32Array(MAX);
    _sz = new Float32Array(MAX); _grw = new Float32Array(MAX);
    _cr = new Float32Array(MAX); _cg = new Float32Array(MAX); _cb = new Float32Array(MAX);
    _a0 = new Float32Array(MAX);
    _drg = new Float32Array(MAX); _grv = new Float32Array(MAX);
    _add = new Uint8Array(MAX); _spr = new Uint8Array(MAX); _flut = new Uint8Array(MAX);
    _stoneFloor = null;
    // Pool only at init — rainSeed sizes the rain stream _vertR once a shower arms.
    // A second init (tests, a future gfx-recreate path) must DROP any armed
    // shower: rainFill writes wetCap quads into _vertR, and keeping a stale count
    // under a smaller buffer silently overflowed the TypedArray
    // (OOB stores are no-ops — streaks vanished / corrupted). rainSeed re-arms.
    _rainN = 0; _rainOn = false; _rainLastShown = 0; _rainFed = false;
    _lastRainLive = false; _rainEyeOk = false; _rainAcc = 0;
    _rox = _roy = _roz = null; _rspd = _rlen = _ralpha = null;
    _rainCellX = _rainCellY = _rainCellZ = 0x7fffffff;
    _kTone = -1; _kShown = -1; _kSpdQ = -1;
    _kSpdS = _kLenS = _kWind = _kRainSpd = _kOp = _kShW = _kShL = _kDir = NaN;
    _vertA = new Float32Array(MAX * FLOATS_PER);
    _vertB = new Float32Array((MAX + FLARE_MAX) * FLOATS_PER);
    _n = 0;
    _dirty = _rainDirty = true; _flareDirty = false; _lastPa = _lastPb = _lastPr = 0;
    _prime = false;
    _curtainFloats = 0; _curtainPrevN = 0;
  }

  // Drop the live pool and one-frame flares. Does NOT hide or unseed rain
  // (rainShow / rainSeed own that): startRace clears smoke without killing a
  // wet field the weather path just armed. Also drops the dirty-latch caches
  // so a re-issue cannot resurrect the previous frame's geometry after quit.
  function clear() {
    _sprK = 0; _sprThr = Infinity; _sprStale = false; _n = 0; _flN = 0;
    _curtainFloats = 0; _curtainPrevN = 0;
    _dirty = _rainDirty = true; _flareDirty = false; _lastPa = _lastPb = _lastPr = 0;
    _rainFed = false; _lastRainLive = false; _rainAcc = 0;
    _rainEyeOk = false;
    _camVel[0] = _camVel[1] = _camVel[2] = 0;
    _prime = false;   // startRace clear must not leave a pending idle prime
  }
  function count() { return _n; }
  function capacity() { return MAX; }
  function stats() { return { uploadFloats: _statUpload, expands: _statExpand, alphaExpands: _statAlphaExpand, additiveExpands: _statAddExpand, rainExpands: _statRx, skips: _statSkip }; }
  function resetStats() { _statUpload = 0; _statExpand = 0; _statSkip = 0; _statAlphaExpand = _statAddExpand = _statRx = 0; }

  function mul() {
    if (typeof LightTune !== "undefined" && LightTune.LT && LightTune.LT.particleMul !== undefined)
      return LightTune.LT.particleMul;
    return 1;
  }

  // Governor evidence only (PerfGov.autoShed — crash floor + measured sheds,
  // never the GRAPHICS user floor). HIGH/ULTRA stay at full density until the
  // device is missing frames; spray/rain already use the same divisor.
  function shedDiv() {
    const shed = (typeof PerfGov !== "undefined" && PerfGov.autoShed) ? (PerfGov.autoShed() | 0) : 0;
    return 1 + shed;
  }

  function rnd(k) { return (Math.random() * 2 - 1) * k; }

  // A rate·dt request → a whole count, rounding the fraction stochastically. The
  // ceiling only stops a hitch flooding the pool: it sits above anything an
  // emitter asks within update()'s own 0.1 s step (plank sparks 110/s ×
  // particleMul 2 = 22), so emission is frame-rate independent down to 10 fps.
  // It was 4 until 2026-10-04, which cut plank embers below ~27.5 fps.
  const BURST_MAX = 24;
  function nOf(count) {
    if (!(count > 0)) return 0;
    if (count > BURST_MAX) count = BURST_MAX;
    let n = Math.floor(count);
    if (Math.random() < count - n) n++;
    return n;
  }

  // A full pool RECYCLES the particle nearest its end (largest age/life) rather
  // than dropping the new one: the newest emission is usually the nearest to the
  // camera, the oldest a fading far plume. A linear scan, paid only when full.
  function oldest() {
    let best = 0, bestK = -1;
    for (let i = 0; i < _n; i++) {
      const k = _age[i] / _life[i];
      if (k > bestK) { bestK = k; best = i; }
    }
    return best;
  }

  function spawn(x, y, z, vx, vy, vz, life, size, grow, r, g, b, alpha, drag, grav, additive, floor = NaN) {
    if (!MAX) return;                   // never allocate
    const i = _n < MAX ? _n++ : oldest();
    _px[i] = x; _py[i] = y; _pz[i] = z;
    _vx[i] = vx; _vy[i] = vy; _vz[i] = vz;
    _age[i] = 0; _life[i] = life;
    _sz[i] = size; _grw[i] = grow;
    _cr[i] = r; _cg[i] = g; _cb[i] = b;
    _a0[i] = alpha;
    _drg[i] = drag; _grv[i] = grav;
    _add[i] = additive ? 1 : 0; _spr[i] = _spawnSpr; _flut[i] = _spawnFlut;
    if (_stoneFloor) _stoneFloor[i] = floor;
    _dirty = true;
  }

  function tyreSmoke(x, y, z, bvx, bvz, inten, count) {
    const m = mul(); if (m <= 0) return;
    for (let n = nOf((count === undefined ? 1 : count) * Math.min(m, 2) / shedDiv()); n > 0; n--) {
      const s = 0.7 + Math.random() * 0.6;
      const w = 0.52 + 0.3 * inten;                  // whiteness with intensity
      spawn(x + rnd(0.18), y + 0.06, z + rnd(0.18),
        bvx + rnd(0.9), 1.0 + Math.random() * 1.1, bvz + rnd(0.9),
        0.55 + Math.random() * 0.45,                 // life
        0.34 * s, 1.9 * s,                           // size + growth (m/s)
        w, w, w + 0.02,
        0.15 + 0.25 * inten,
        1.7, -1.1,                                   // drag; negative grav = buoyant rise
        0);
    }
  }

  function sparks(x, y, z, dirx, dirz, speed, count) {
    const m = mul(); if (m <= 0) return;
    // nOf (not Math.round): same hitch ceiling as scrape/smoke — at particleMul 2 a
    // hard collision's count≈20 used to dump 40 embers in one call and starve the pool.
    const baseA = Math.atan2(dirx, dirz);
    for (let n = nOf(count * Math.min(m, 2) / shedDiv()); n > 0; n--) {
      const a = baseA + rnd(1.15);
      const v = speed * (0.25 + Math.random() * 0.6);
      spawn(x + rnd(0.3), y + rnd(0.12), z + rnd(0.3),
        Math.sin(a) * v + rnd(2.0), 1.4 + Math.random() * 3.4, Math.cos(a) * v + rnd(2.0),
        0.25 + Math.random() * 0.30,
        0.07 + Math.random() * 0.09, 0.12,           // tiny, barely grows
        2.5, 1.2, 0.3,                               // HDR ember tint → blooms
        0.95, 0.5, 9.8, 1);
    }
  }

  // PLANK SPARKS: titanium skid-block embers torn off where the floor bottoms
  // out (js/fx/car-fx.js reads body-attitude's c.baScrape). (vx, vz) is the
  // CAR's ground velocity: an ember keeps 45-80 % of it, so from a car-following
  // camera the shower streams out behind the floor rather than fanning sideways
  // like a collision's. Hotter and whiter than collision embers, tinier, short
  // lived. They give way to everything else: none spawn past 60 % of the pool,
  // so a field of bottoming cars never starves the collision sparks and smoke.
  function scrape(x, y, z, vx, vz, count) {
    const m = mul(); if (m <= 0) return;
    for (let n = nOf(count * Math.min(m, 2) / shedDiv()); n > 0 && _n < MAX * 0.6; n--) {
      const k = 0.45 + Math.random() * 0.35;
      spawn(x + rnd(0.3), y + rnd(0.02), z + rnd(0.3),
        vx * k + rnd(1.8), 0.5 + Math.random() * 2.4, vz * k + rnd(1.8),
        0.16 + Math.random() * 0.22,
        0.05 + Math.random() * 0.06, 0.06,           // tiny, barely grows
        2.9, 1.7, 0.55,                              // white-hot yellow → blooms
        0.95, 0.6, 9.8, 1);
    }
  }

  function kickup(x, y, z, bvx, bvz, r, g, b, count) {
    const m = mul(); if (m <= 0) return;
    for (let n = nOf((count === undefined ? 1 : count) * Math.min(m, 2) / shedDiv()); n > 0; n--) {
      spawn(x + rnd(0.2), y + 0.05, z + rnd(0.2),
        bvx * (0.5 + Math.random() * 0.4) + rnd(1.6),
        1.6 + Math.random() * 2.6,
        bvz * (0.5 + Math.random() * 0.4) + rnd(1.6),
        0.35 + Math.random() * 0.25,
        0.13 + Math.random() * 0.10, 0.55,
        r, g, b,
        0.55,
        0.8, 12.0, 0);
      // roughly every other chunk drags a soft dust cloud out with it
      if (Math.random() < 0.5) {
        spawn(x + rnd(0.25), y + 0.12, z + rnd(0.25),
          bvx * 0.30 + rnd(0.8), 1.1 + Math.random() * 0.9, bvz * 0.30 + rnd(0.8),
          0.55 + Math.random() * 0.3,
          0.35, 2.6,
          r * 1.25 + 0.10, g * 1.25 + 0.10, b * 1.25 + 0.10,
          0.38,
          1.6, 0.6, 0);
      }
    }
  }

  // Short-lived stones bounce on the local contact plane. Reserve most of the
  // shared pool for primary effects and stop emitting as soon as the governor sheds.
  function gravel(x, y, z, vx, vz, tint, count) {
    if (!MAX || _mobile || shedDiv() > 1 || _n >= MAX * 0.4) return;
    for (let n = nOf(count * Math.min(mul(), 2)); n > 0 && _n < MAX * 0.4; n--) {
      if (!_stoneFloor) { _stoneFloor = new Float32Array(MAX); _stoneFloor.fill(NaN); }
      const tone = 0.55 + Math.random() * 0.55;
      spawn(x, y + 0.08, z, vx * 0.12 + rnd(2), 1.1 + Math.random() * 1.5, vz * 0.12 + rnd(2),
        0.95 + Math.random() * 0.4, 0.045 + Math.random() * 0.035, 0,
        tint[0] * tone, tint[1] * tone, tint[2] * tone, 1, 0.8, 9.81, 0, y + 0.03);
    }
  }

  // One-frame additive disc (see FLARE_MAX): returns false when the frame's
  // flare budget is spent. A lamp, not an effect: it ignores particleMul.
  // `lamp` = a steady race lamp (start gantry, marshal panel) re-issued every
  // frame by its owner; only those may draw on LAMP_RESERVE.
  function flare(x, y, z, size, r, g, b, alpha, lamp) {
    if (_flN >= (lamp ? FLARE_MAX : FLARE_MAX - LAMP_RESERVE) || !(alpha > 0.004)) return false;
    const o = _flN++ * 8;
    _fl[o] = x; _fl[o + 1] = y; _fl[o + 2] = z; _fl[o + 3] = size;
    _fl[o + 4] = r; _fl[o + 5] = g; _fl[o + 6] = b; _fl[o + 7] = alpha;
    _flareDirty = true;
    return true;
  }
  function flareCount() { return _flN; }

  // RAIN SPRAY: a lingering plume, not a puff — and THE wet-race visibility
  // problem: most of an F1 car's spray comes off the floor and diffuser, not
  // the tyres. Three layers per call:
  //  · PLUME — drop-clouds living 1.1-1.9 s, buoyant, growing to ~3.5 m;
  //  · ROOSTER TAIL — a tight jet thrown UP and BACK off the diffuser, its
  //    height and life scaling with strength (speed × wetness × Storm.sprayK);
  //  · MIST — a few big, slow 3-4.5 s clouds left hanging where the car
  //    passed, so a FOLLOWING camera drives into a grey wall it must see through.
  // Pool discipline: spray never takes the pool's last quarter (sparks and
  // smoke keep room), sheds with the governor like the
  // rain streaks, and on the mobile tier everything is shorter-lived and
  // smaller — the one alpha effect big enough to cost real overdraw.
  function spray(x, y, z, bvx, bvz, strength, count) {
    const m = mul(); if (m <= 0 || rainSnow()) return;   // no water plume in snow
    const lifeK = _mobile ? 0.7 : 1, sizeK = _mobile ? 0.8 : 1, s1 = Math.min(strength, 1.35), s0 = Math.min(strength, 1);
    _spawnSpr = 1;
    for (let n = nOf((count === undefined ? 1 : count) * Math.min(m, 2) / shedDiv()); n > 0 && _n < MAX * 0.75; n--) {
      const roll = Math.random();
      if (roll < 0.35) {                                   // rooster tail: up to ~7 m/s up, a tall arc
        spawn(x + rnd(0.25), y + 0.1, z + rnd(0.25),
          bvx * 1.15 + rnd(0.8), 2.2 + s1 * 2.8 + Math.random() * 1.2, bvz * 1.15 + rnd(0.8),
          (0.8 + 0.6 * s1 + Math.random() * 0.4) * lifeK,
          0.32 * sizeK, 1.5 * sizeK, 0.80, 0.83, 0.88,
          0.12 + 0.20 * strength, 1.1, 0.6, 0);
      } else if (roll < 0.35 + 0.12 * s0) {                // hanging mist (long-lived: ~30 % of live spray)
        spawn(x + rnd(1.0), y + 0.4 + Math.random() * 0.6, z + rnd(1.0),
          bvx * 0.15 + rnd(0.4), 0.25 + Math.random() * 0.3, bvz * 0.15 + rnd(0.4),
          (3.0 + Math.random() * 1.5) * lifeK,
          1.2 * sizeK, 1.3 * sizeK, 0.72, 0.75, 0.80,
          0.05 + 0.08 * s0, 0.8, -0.05, 0);
      } else {                                             // plume
        spawn(x + rnd(0.4), y + rnd(0.12), z + rnd(0.4),
          bvx + rnd(1.4), 1.2 + Math.random() * 1.8, bvz + rnd(1.4),
          (1.1 + Math.random() * 0.8) * lifeK,
          (0.5 + Math.random() * 0.25) * sizeK, 1.9 * sizeK,   // ~3.5 m half-size by the end
          0.74, 0.77, 0.82,
          0.10 + 0.22 * strength,
          1.5, -0.9, 0);
      }
    }
    _spawnSpr = 0;
  }

  // Spray STRENGTH for one car: the speed term (vs = vStd(speed): starts at
  // ~21 % of the envelope, full at ~83 %) × the weather's sprayK (storm 1.35 /
  // rain 1 / wet 0.6) × road wetness (0.25 wet threshold → 0.55, ≥ 0.8 → 1).
  function sprayStr(vs, k, wetness) {
    const sp = Math.max(0, Math.min(1, (vs - 15) / 45));
    const wk = Math.max(0, Math.min(1, ((wetness || 0) - 0.25) / 0.55));
    return sp * k * (0.55 + 0.45 * wk);
  }
  // Emission rate (/s) for a strength: denser than the old 9 + 21·str.
  function sprayRate(str) { return 10 + 26 * str; }

  // NEAREST-N gate: only the N cars closest to the camera spray (phones 3,
  // desktop 6). Each call reports its squared camera distance; update() rolls
  // the frame and the N-th smallest becomes NEXT frame's threshold (one frame
  // late, invisible, and no per-car ids or sorting inside the car loop).
  // A paused update() (dt 0) keeps the frame's set for the next roll but marks it stale: the next frame's first
  // admit starts afresh, so paused frames never pile duplicate distances into the 32 slots (#10661 F2).
  const _sprD = new Float32Array(32);
  let _sprK = 0, _sprThr = Infinity, _sprStale = false;
  function sprayCars() { return _mobile ? 3 : 6; }
  function sprayAdmit(d2) {
    if (_sprStale) { _sprK = 0; _sprStale = false; }
    if (_sprK < _sprD.length) _sprD[_sprK++] = d2;
    return d2 <= _sprThr;
  }
  function _sprayRoll() {
    const N = sprayCars();
    if (_sprK <= N) { _sprThr = Infinity; _sprK = 0; return; }
    // Only the nearest N distances matter. Select them in the existing
    // Float32 prefix: no boxed copy/comparator per wet frame, no full sort.
    for (let i = 1; i < _sprK; i++) {
      const d = _sprD[i];
      let j = Math.min(i, N - 1);
      if (i >= N && !(d < _sprD[j])) continue;
      while (j > 0 && _sprD[j - 1] > d) { _sprD[j] = _sprD[j - 1]; j--; }
      _sprD[j] = d;
    }
    _sprThr = _sprD[N - 1] * 1.05;   // 5 % hysteresis: two cars at equal range do not flicker
    _sprK = 0;
  }

  function update(dt) {
    if (dt > 0) _sprayRoll(); else _sprStale = true;
    if (!_n || !(dt > 0)) return;
    if (dt > 0.1) dt = 0.1;      // tab-back / hitch: don't teleport particles
    _dirty = true;
    const driftX = Math.max(-0.65, Math.min(0.65, _windX)) * 8;
    const driftZ = Math.max(-0.65, Math.min(0.65, _windZ)) * 8;
    for (let i = 0; i < _n; ) {
      _age[i] += dt;
      if (_age[i] >= _life[i]) {
        // swap-remove with the last live particle (order doesn't matter)
        const l = --_n;
        if (i !== l) {
          _px[i] = _px[l]; _py[i] = _py[l]; _pz[i] = _pz[l];
          _vx[i] = _vx[l]; _vy[i] = _vy[l]; _vz[i] = _vz[l];
          _age[i] = _age[l]; _life[i] = _life[l];
          _sz[i] = _sz[l]; _grw[i] = _grw[l];
          _cr[i] = _cr[l]; _cg[i] = _cg[l]; _cb[i] = _cb[l];
          _a0[i] = _a0[l]; _drg[i] = _drg[l]; _grv[i] = _grv[l];
          _add[i] = _add[l]; _spr[i] = _spr[l]; _flut[i] = _flut[l];
          if (_stoneFloor) _stoneFloor[i] = _stoneFloor[l];
        }
        continue;
      }
      const d = Math.exp(-_drg[i] * dt);
      _vx[i] *= d; _vz[i] *= d;
      // Drag slowly entrains older spray in the streak field's wind. Limit drift at extreme tuner settings.
      if (_spr[i] && _rainFed && _rainAmount > 0) {
        _vx[i] += driftX * (1 - d);
        _vz[i] += driftZ * (1 - d);
      }
      _vy[i] = (_vy[i] - _grv[i] * dt) * d;
      if (_flut[i]) {
        const w = _age[i] * 7.2;
        _vx[i] += Math.sin(w) * 1.6 * dt;
        _vz[i] += Math.cos(w * 0.83) * 1.6 * dt;
      }
      _px[i] += _vx[i] * dt; _py[i] += _vy[i] * dt; _pz[i] += _vz[i] * dt;
      if (_stoneFloor && _py[i] < _stoneFloor[i]) {
        _py[i] = _stoneFloor[i];
        _vy[i] = -_vy[i] * 0.42;
        _vx[i] *= 0.65; _vz[i] *= 0.65;
      }
      i++;
    }
  }

  // One camera-facing billboard: 6 vertices x [corner xy, centre xyz, rgb, size, alpha].
  function quad(out, p, x, y, z, r, g, b, size, alpha) {
    for (let v = 0; v < 12; v += 2) {
      out[p++] = _CORNERS[v]; out[p++] = _CORNERS[v + 1];
      out[p++] = x; out[p++] = y; out[p++] = z;
      out[p++] = r; out[p++] = g; out[p++] = b;
      out[p++] = size; out[p++] = alpha;
    }
    return p;
  }

  // Sample the moving shower along the actual circuit, including elevation and lap wrap.
  // Soft world-space quads share the existing depth-tested alpha draw with local rain.
  function rainCurtain(track, weather, eye, fog) {
    const { cell, t } = weather.arc;
    if (!track || !cell || t >= cell.life || !eye || !fog || !MAX || rainSnow()) return;   // no distant RAIN while it snows
    const centre = cell.c0 * cell.total + cell.v * t;
    const span = 2 * cell.h * track.total / CURTAIN_SAMPLES;
    const halfWidth = Math.min(260, Math.max(75, span * 0.9));
    if (!_curtain) _curtain = new Float32Array(CURTAIN_SAMPLES * FLOATS_PER);
    let p = 0;
    for (let i = 0; i < CURTAIN_SAMPLES; i++) {
      const offset = i - (CURTAIN_SAMPLES - 1) / 2;
      const s = centre + offset * span;
      Tracks.sample(track, s, _curtainSample);
      const [x, y, z] = _curtainSample.p;
      const dx = x - eye[0], dz = z - eye[2], distance = Math.hypot(dx, dz);
      // Fade into the camera-local streaks as the camera enters the shower.
      const alpha = 0.23 * weather.rainfallAt(s) * _clamp01((distance - 100) / 240)
        * (1 - 0.6 * Math.abs(offset) / (CURTAIN_SAMPLES / 2));
      if (alpha < 0.004) continue;
      const rightX = dz / distance * halfWidth, rightZ = -dx / distance * halfWidth;
      const height = 230 + 35 * Math.cos(offset);
      for (let v = 0; v < 12; v += 2) {
        const u = _CORNERS[v], w = _CORNERS[v + 1];
        _curtain[p++] = u; _curtain[p++] = w;
        _curtain[p++] = x + u * rightX; _curtain[p++] = y + height * (w + 0.85); _curtain[p++] = z + u * rightZ;
        _curtain[p++] = fog[0] * 0.57; _curtain[p++] = fog[1] * 0.64; _curtain[p++] = fog[2] * 0.72;
        _curtain[p++] = 0; _curtain[p++] = alpha;
      }
    }
    _curtainFloats = p;
  }

  function armPrime() { _prime = true; }
  // A billboard's farthest corner is sqrt(2) times its half-size from its centre.
  // The normalized near plane comes from the actual view-projection matrix.
  function behindNear(plane, x, y, z, size) {
    return plane && plane[0] * x + plane[1] * y + plane[2] * z + plane[3] < -Math.SQRT2 * size;
  }
  // Spray/mist centred within ~1 m of the near plane fades to nothing (#7508,
  // Bryce's D1 = A): a camera inside a wet pack no longer stacks dozens of
  // lens-filling quads. Beyond LENS_FADE_FAR the alpha is untouched.
  const LENS_FADE_NEAR = 0.5, LENS_FADE_FAR = 1.5;
  function lensFade(plane, x, y, z) {
    if (!plane) return 1;
    const d = plane[0] * x + plane[1] * y + plane[2] * z + plane[3];
    return d >= LENS_FADE_FAR ? 1 : d <= LENS_FADE_NEAR ? 0 : (d - LENS_FADE_NEAR) / (LENS_FADE_FAR - LENS_FADE_NEAR);
  }
  const unclipped = [0, 0, 0, 0], lastPlane = new Float64Array(4);
  // Sample the nearest floodlights on expansion, once per water quad. Reuse
  // frame-lights' already scaled RGB, range and cone (15 floats per light).
  // The rain box is only 18 m wide; spray reaches farther down the road.
  // Keep the shader's hemisphere and fog, and never add opacity or a pass.
  const waterRGB = [0, 0, 0];
  // A sparse track can fit every lamp in the frame and bypass the renderer's
  // distance sort. Rank offsets once per expansion, leaving frame.lights intact.
  const waterOffsets = new Uint32Array(16), waterDist = new Float64Array(16);
  function rankWaterLights(lamps, eye) {
    let n = 0;
    for (let i = 0; i < lamps.length; i += 15) {
      const x = lamps[i] - eye[0], y = lamps[i + 1] - eye[1], z = lamps[i + 2] - eye[2];
      const d = x * x + y * y + z * z;
      if (n === waterOffsets.length && d >= waterDist[n - 1]) continue;
      let j = Math.min(n, waterOffsets.length - 1);
      while (j > 0 && d < waterDist[j - 1]) {
        waterDist[j] = waterDist[j - 1]; waterOffsets[j] = waterOffsets[j - 1]; j--;
      }
      waterDist[j] = d; waterOffsets[j] = i;
      if (n < waterOffsets.length) n++;
    }
  }
  function waterLight(lamps, x, y, z, streak) {
    let r = 0, g = 0, b = 0;
    const end = Math.min(lamps.length / 15, streak ? 6 : waterOffsets.length);
    for (let j = 0; j < end; j++) {
      const i = waterOffsets[j];
      const dx = x - lamps[i], dy = y - lamps[i + 1], dz = z - lamps[i + 2];
      const d2 = dx * dx + dy * dy + dz * dz, range = lamps[i + 6];
      if (d2 >= range * range || !(range > 0)) continue;
      const cos = (dx * lamps[i + 7] + dy * lamps[i + 8] + dz * lamps[i + 9]) / Math.sqrt(d2 + 0.01);
      const outer = lamps[i + 11];
      const beam = _clamp01((cos - outer) / Math.max(0.01, lamps[i + 10] - outer));
      const edge = 1 - d2 / (range * range);
      const k = beam * beam * (3 - 2 * beam) * edge * edge;
      r += lamps[i + 3] * k; g += lamps[i + 4] * k; b += lamps[i + 5] * k;
    }
    // Preserve fixture colour under a dense bank with a common soft cap.
    const gain = (streak ? 0.72 : 0.38) / (4 + Math.max(r, g, b));
    waterRGB[0] = r * gain; waterRGB[1] = g * gain; waterRGB[2] = b * gain;
    return waterRGB;
  }
  let lastWaterSet, rainPaused, dropSpread = null, waterR = 1, waterG = 1, waterB = 1;
  function draw(nearPlane, frame) {
    const styled = frame && frame.weatherStyle;
    const lamps = styled && frame.lights && frame.lights.length ? frame.lights : null;
    // A paused tuner edit can move a lamp's level without moving the eye.
    const set = lamps ? frame.lampSetGen ?? 0 : null;
    const r = styled?.waterR ?? 1, g = styled?.waterG ?? 1, b = styled?.waterB ?? 1;
    if (set !== lastWaterSet) { lastWaterSet = set; _dirty = _rainDirty = true; }
    // Moving spray already expands on its simulation tick. Let colour
    // drift ride the existing 30 Hz rain latch, except on a paused edit.
    if (r !== waterR || g !== waterG || b !== waterB) {
      waterR = r; waterG = g; waterB = b;
      if (_n && !_rainSnow) _dirty = true;
      if (_rainFed && rainPaused && !_rainSnow) _rainDirty = true;
    }
    // Drop size follows cloud growth and the front on the same latch.
    const spread = styled && !_rainSnow ? (styled.tower || 0) * 0.22 + (styled.front || 0) * 0.23 : null;
    if (spread !== dropSpread) {
      dropSpread = spread;
      if (_rainFed && rainPaused && !_rainSnow) _rainDirty = true;
    }
    _draw(nearPlane, lamps, styled, frame && frame.eye);
    if (!_prime || !_gfx || !_gfx.drawParticles || !MAX) return;
    _prime = false;
    if (!_lastPa) { _vertA.fill(0, 0, 60); _gfx.drawParticles(_vertA, 60, false, true); }
    if (!_lastPb) { _vertB.fill(0, 0, 60); _gfx.drawParticles(_vertB, 60, true, true); }
  }
  // True when this frame's curtain prefix differs from the one last uploaded.
  function curtainChanged(n) {
    if (n !== _curtainPrevN) return true;
    const prev = _curtainPrev;
    for (let i = 0; i < n; i++) if (_curtain[i] !== prev[i]) return true;
    return false;
  }
  function _draw(nearPlane, lamps, styled, eye) {
    // The shower draws only on a frame its owner advanced it (rainUpdate, which
    // game.js calls only while the road is wet): a field nobody updates is a
    // frozen box of streaks at a stale eye — what a drying weather arc left
    // hanging for the rest of the race until 2026-10-04.
    const rainLive = _rainFed; _rainFed = false;
    const hasRain = !!(rainLive && _rainN && _rainOn);
    if (hasRain !== _lastRainLive) _rainDirty = true;
    _lastRainLive = hasRain;
    if (!_gfx || !_gfx.drawParticles) { _flN = 0; return; }
    const cf = _curtainFloats;
    _curtainFloats = 0;
    // Dirty only when the curtain's floats change (#7885 m6). An unchanged
    // shower, including the frames between the rain field's 30 Hz latch,
    // keeps the clean-reuse path below.
    if (curtainChanged(cf)) {
      _rainDirty = true;
      if (cf > 0 && (!_curtainPrev || _curtainPrev.length < cf)) {
        _curtainPrev = new Float32Array(_curtain.length);
      }
      if (cf > 0) _curtainPrev.set(_curtain.subarray(0, cf));
      _curtainPrevN = cf;
    }
    if (!_n && !_flN && !hasRain && !cf) {
      _lastPa = _lastPb = _lastPr = 0;
      return;
    }
    // Live particles survive a camera cut or look-back. An unchanged pool may
    // reuse its upload only under the same plane (including the unclipped XR path).
    if (_n) {
      const plane = nearPlane || unclipped;
      for (let i = 0; i < 4; i++) {
        if (lastPlane[i] !== plane[i]) _dirty = true;
        lastPlane[i] = plane[i];
      }
    }
    // Clean pool: re-issue the last upload without expanding (idle pool; an empty
    // pool under a live shower has nothing to expand either).
    const clean = !_dirty && !_flareDirty && (_lastPa || _lastPb || (!_n && !_flN));
    const alphaDirty = !clean && _dirty;
    if (lamps && ((alphaDirty && _n) || (_rainDirty && hasRain && !_rainSnow)))
      rankWaterLights(lamps, eye || _rainEye);
    if (clean) _statSkip++;
    else {
      _statExpand++;
      if (alphaDirty) _statAlphaExpand++;
      _statAddExpand++;
      let pa = alphaDirty ? 0 : _lastPa, pb = 0;
      const hadFlare = _flN > 0;
      for (let i = 0; i < _n; i++) {
        if (!alphaDirty && !_add[i]) continue;
        const t = _age[i] / _life[i];
        // quick fade-in (kills the "pop"), long fade-out
        const fade = t < 0.12 ? t / 0.12 : 1 - (t - 0.12) / 0.88;
        let alpha = _a0[i] * fade;
        if (_spr[i]) { const k = lensFade(nearPlane, _px[i], _py[i], _pz[i]); if (k < 1) alpha *= k; }
        if (alpha <= 0.004) continue;
        const size = _sz[i] + _grw[i] * _age[i];
        if (behindNear(nearPlane, _px[i], _py[i], _pz[i], size)) continue;
        if (_add[i]) pb = quad(_vertB, pb, _px[i], _py[i], _pz[i], _cr[i], _cg[i], _cb[i], size, alpha);
        else if (_spr[i] && styled) {
          const l = lamps && waterLight(lamps, _px[i], _py[i], _pz[i], false);
          pa = quad(_vertA, pa, _px[i], _py[i], _pz[i], _cr[i] * waterR + (l ? l[0] : 0),
            _cg[i] * waterG + (l ? l[1] : 0), _cb[i] * waterB + (l ? l[2] : 0), size, alpha);
        } else pa = quad(_vertA, pa, _px[i], _py[i], _pz[i], _cr[i], _cg[i], _cb[i], size, alpha);
      }
      for (let f = 0; f < _flN; f++) {
        const o = f * 8;
        const x = _fl[o], y = _fl[o + 1], z = _fl[o + 2], size = _fl[o + 3];
        if (behindNear(nearPlane, x, y, z, size)) continue;
        pb = quad(_vertB, pb, x, y, z, _fl[o + 4], _fl[o + 5], _fl[o + 6], size, _fl[o + 7]);
      }
      _lastPa = pa; _lastPb = pb;
      _statUpload += (alphaDirty ? pa : 0) + pb;
      // Flares are one-frame: force a rebuild next draw so they do not stick.
      _dirty = false;
      _flareDirty = hadFlare;
    }
    _flN = 0;                    // one frame: drawn once, then gone
    if (_lastPa) _gfx.drawParticles(_vertA, _lastPa, false, alphaDirty);
    // The rain stream (#13905 m1): curtain prefix + shower streaks, alpha blend, stream 2 of
    // drawParticles. It re-expands only on its own latch (2 m cell / 30 Hz / knobs / show /
    // curtain), never because the pool is live; between latch ticks it re-issues its upload.
    const rd = _rainDirty;
    if (rd) {
      _rainDirty = false; _statRx++;
      if (_vertR.length < cf + _rainN * FLOATS_PER) _vertR = new Float32Array(cf + _rainN * FLOATS_PER);
      if (cf) _vertR.set(_curtain.subarray(0, cf));
      _lastPr = rainLive ? rainFill(_vertR, cf, lamps, styled) : cf;
      _statUpload += _lastPr;
    }
    if (_lastPr) _gfx.drawParticles(_vertR, _lastPr, false, rd, 2);
    if (_lastPb) _gfx.drawParticles(_vertB, _lastPb, true, !clean);
  }


  // ── RAIN: a falling-streak field around the camera ──────────────────────────
  // Until 2026-10-01 rain was a second full-screen Canvas2D stroked over #game:
  // no depth (streaks over the car and the walls alike), no fog, no bloom, not
  // in the rear-view mirror, invisible to every canvas screenshot, and a CPU
  // path + compositor layer that the governor had to shed. Now each drop is a
  // thin world-space quad in a box that travels with the eye, drawn from the
  // rain stream's own buffer with fxSize 0 — the particle shaders then add nothing
  // to the pre-expanded corners and their soft-disc falloff over the quad's
  // (±1, ±1) corner UV draws a soft ELLIPSE inscribed in the rectangle: a rain
  // streak, depth-tested, on all three backends with no new program.
  //
  // The look is physical where the overlay faked it: the streak direction is
  // the APPARENT velocity (drop velocity − camera velocity), so a fast car sees
  // the rain rake toward it and stretch — the RAIN SPEED SLANT / STRETCH knobs
  // now scale that camera term (their shipped values are the physical 1:1) —
  // and RAIN WIND slants the fall along the shared WIND DIRECTION knob the
  // trees sway to. Drops are stored as OFFSETS from the eye and wrap in the
  // box, so the field is stationary in the world yet always fills the view.
  // Box: ±R around the eye, RAIN_DOWN below .. RAIN_UP above (m). Only about a
  // quarter of it is in view, so the on-screen count is rainCount / 4: at
  // 18 x 18 x 8 m the shipped 360 drops read like the overlay's density did
  // (measured on the montreal rain probe: 28 x 28 x 11 m looked sparse).
  const RAIN_R = 9, RAIN_DOWN = 3, RAIN_UP = 5;
  const RAIN_H = RAIN_DOWN + RAIN_UP;
  const RAIN_EXPO = 0.022;                             // s — the "shutter" that turns apparent velocity into streak length
  // A STOPPED CAR (#16464 m2): with no camera speed to stretch them the streaks shrink to ~20 cm of soft grey and a
  // rain day reads as a cloudy one. So an eye at rest (a stopped car, a fixed trackside camera) gets longer, brighter and denser
  // streaks, x (1 + REST_GAIN), easing to x 1 at 15 m/s: a moving car's look and the drop count are untouched.
  const REST_GAIN = 2.2;
  let _rest = 1;                                       // the factor now; a pause (dt 0), a cut or a teleport holds it
  const RAIN_COL = [0.69, 0.78, 0.91];                 // the overlay's #afc8e8
  const SNOW_COL = [0.95, 0.97, 1];                    // flakes (js/fx/snow.js K.FLAKES arms _rainSnow)
  let _rainSnow = false;
  let _rainOn = false, _rainN = 0, _rainLastShown = 0;
  let _rainFed = false;                                // rainUpdate ran since the last draw()
  let _rox = null, _roy = null, _roz = null;          // offset from the eye (m)
  let _rspd = null, _rlen = null, _ralpha = null;     // fall speed (m/s), streak-length scale, opacity
  const _rainEye = [0, 0, 0];
  let _rainCamera;
  let _rainEyeOk = false;                              // false until the first update after a seed/show (no finite difference)
  const _camVel = [0, 0, 0];
  let _windX = 0, _windZ = 0;

  const _clamp01 = (v) => Math.max(0, Math.min(1, v));
  function _lt() {
    return (typeof LightTune !== "undefined" && LightTune.LT) || {};
  }

  // Show/hide without dropping the seed (menus, results sheet, quit).
  function rainShow(on) {
    const next = !!on;
    if (next !== _rainOn) _rainDirty = true;
    _rainOn = next;
    if (!on) _rainEyeOk = false;
  }
  function rainActive() { return _rainN > 0; }
  const rainSnow = () => _rainSnow && _rainOn;         // the field is showing flakes (js/fx/snow.js re-arms when not)
  // The storm scale the NEXT rainSeed uses ({count, speed, len, alpha}; null or
  // all-1 = RAIN). Set by the weather path before it reseeds.
  let _rainK = null;
  let _rainAmount = 1, _rainTone = 0, _rainBudget = 0;
  let _rainDrizzle = false, _rainSpeedScale = 1, _rainLenScale = 1;
  function rainIntensity(k) {
    _rainK = k && k.count > 0 && !(k.count === 1 && k.speed === 1 && k.len === 1 && k.alpha === 1) ? k : null;
    return _rainK ? _rainK.count : 1;
  }

  function _rainDirtyFromEye(eye) {
    const cx = Math.floor(eye[0] / RAIN_CELL_M);
    const cy = Math.floor(eye[1] / RAIN_CELL_M);
    const cz = Math.floor(eye[2] / RAIN_CELL_M);
    // Cam-speed buckets keep streak rake/stretch fresh when the eye stays in
    // cell but velocity changes (parked→pullaway); 4 m/s ≈ one gear of slant.
    const spdQ = (len3(_camVel[0], _camVel[1], _camVel[2]) / 4) | 0;
    const LT = _lt();
    const tone = Math.round(_rainTone * 100);
    const shown = _rainShown();
    const wind = LT.rainWind ?? 0;
    const rainSpeed = LT.rainSpeed ?? 1;
    const opacity = LT.rainOpacity ?? 1;
    const shearW = LT.rainShearWind ?? 0.9;
    const shearL = LT.rainShearLen ?? 2;
    const dir = LT.windDir ?? 35;
    // Same inequality the old concatenated key had for these finite numbers:
    // a parked eye with stable knobs does not dirty; any one slot change does.
    if (cx !== _rainCellX || cy !== _rainCellY || cz !== _rainCellZ
        || tone !== _kTone || shown !== _kShown || spdQ !== _kSpdQ
        || _rainSpeedScale !== _kSpdS || _rainLenScale !== _kLenS
        || wind !== _kWind || rainSpeed !== _kRainSpd || opacity !== _kOp
        || shearW !== _kShW || shearL !== _kShL || dir !== _kDir) {
      _rainCellX = cx; _rainCellY = cy; _rainCellZ = cz;
      _kTone = tone; _kShown = shown; _kSpdQ = spdQ;
      _kSpdS = _rainSpeedScale; _kLenS = _rainLenScale;
      _kWind = wind; _kRainSpd = rainSpeed; _kOp = opacity;
      _kShW = shearW; _kShL = shearL; _kDir = dir;
      _rainDirty = true;
    }
  }

  function _rainScatter(i) {
    _rox[i] = rnd(RAIN_R);
    _roy[i] = -RAIN_DOWN + Math.random() * RAIN_H;
    _roz[i] = rnd(RAIN_R);
  }

  function rainSeed(drizzle) {
    const LT = _lt();
    // TIERED, like the pool (MAX 96 vs 256): every shown drop is six CPU-written
    // vertices a frame. LT.rainCount is 450-650 across the wet presets. The
    // mobileTier cap is the seed-time half of the gate; the governor half is
    // per frame in rainUpdate (_rainShown), because the shed level moves long
    // after a shower is seeded.
    const wetCap = (_gfx && _gfx.mobileTier) ? 140 : 1000;
    const base = LT.rainCount ?? 360;
    // STORM (js/race/storm.js RAIN_K, set through rainIntensity): more, faster,
    // longer, denser streaks than RAIN. Never the drizzle tier.
    const hk = drizzle ? null : _rainK;
    _rainBudget = base * (hk ? hk.count : 1);
    const count = Math.max(0, Math.min(wetCap, Math.round(base * (drizzle ? LT.drizzleCount ?? 0.3 : 1) * (hk ? hk.count : 1))));
    // One scratch set at the tier cap. count only ever grows up to wetCap, so a
    // drizzle → rain → storm reseed rewrites slots in place and does not allocate.
    if (!_rox || _rox.length < wetCap) {
      _rox = new Float32Array(wetCap); _roy = new Float32Array(wetCap); _roz = new Float32Array(wetCap);
      _rspd = new Float32Array(wetCap); _rlen = new Float32Array(wetCap); _ralpha = new Float32Array(wetCap);
    }
    _rainN = count;
    _rainAmount = 1;
    _rainSnow = !!(hk && hk.snow);
    _rainDrizzle = !!drizzle; _rainSpeedScale = drizzle ? LT.drizzleSpeed ?? 0.6 : 1; _rainLenScale = drizzle ? LT.drizzleLen ?? 0.5 : 1;
    for (let i = 0; i < count; i++) {
      _rainScatter(i);
      // 6.5-9.5 m/s is terminal velocity for 1.5-4 mm drops; the knobs scale it.
      _rspd[i] = (6.5 + Math.random() * 3.0) * (LT.rainSpeed ?? 1) * (hk ? hk.speed : 1);
      _rlen[i] = (0.75 + Math.random() * 0.5) * (LT.rainStreak ?? 1) * (hk ? hk.len : 1);
      _ralpha[i] = (0.16 + Math.random() * 0.34) * (hk ? hk.alpha : 1);
    }
    _rainLastShown = count;
    _rainEyeOk = false;
    _rainDirty = true;
    _rainCellX = _rainCellY = _rainCellZ = 0x7fffffff;
    _rainAcc = 0;
    _kTone = -1; _kShown = -1; _kSpdQ = -1;
    _kSpdS = NaN; _kLenS = NaN; _kWind = NaN; _kRainSpd = NaN; _kOp = NaN;
    _kShW = NaN; _kShL = NaN; _kDir = NaN;
    // The rain stream holds the curtain AND the shower (see draw()). Size it for
    // the cap, not this seed's count, so the heavier tier reuses it.
    const need = (wetCap + CURTAIN_SAMPLES) * FLOATS_PER;
    if (_vertR.length < need) _vertR = new Float32Array(need);
  }

  // How many of the seeded drops this frame may draw: the shower sheds WITH the
  // rest of the ladder rather than outliving it — one in (1 + autoShed) drops
  // once the governor has shed on its own measurements. Read per frame, so
  // density returns when it recovers.
  function _rainShown() {
    return Math.ceil(_rainN * _rainAmount / shedDiv());
  }

  // (q % span + span) % span, bit for bit, without the remainders when q is inside the box. Keep `q + span`: it
  // rounds as the remainder form does, and at the upper edge it can round up to 2 * span, which must wrap to 0.
  function rainWrap(q, span) {
    const t = q + span;
    return q >= 0 && t < 2 * span ? t - span : (q % span + span) % span;
  }

  // Advance the field. `eye` = the camera position (world, m); the camera
  // velocity is its finite difference, and a cut (> 40 m in one frame) resets
  // it rather than painting one frame of 4 km/h streaks. Render-only: reads the
  // handed-in eye, never writes physics state.
  function rainUpdate(dt, eye, raining, camera, cut = false, style) {
    if (!_rainN || !_rainOn || !eye) return;
    dt = dt > 0 ? Math.min(dt, 0.1) : 0;      // tab-back / hitch: don't teleport the field
    const LT = _lt();
    // A numeric rate is continuous atmospheric rainfall; boolean callers keep
    // their seeded tier. Apply the hardware cap AFTER density, so mobile and
    // desktop stay continuous when an arc settles into static drizzle.
    const rate = typeof raining === "number" ? _clamp01(Number.isFinite(raining) ? raining : 0) : null;
    const dz = _clamp01(LT.drizzleCount ?? 0.3);
    const density = rate == null ? 1 : rate <= 0.5 ? 2 * rate * dz : dz + 2 * (rate - 0.5) * (1 - dz);
    _rainTone = rate == null ? (raining ? 1 : 0) : _clamp01(2 * rate - 1);
    _rainAmount = rate == null ? 1 : _clamp01(density * _rainBudget / _rainN);
    const shape = rate == null ? (_rainDrizzle ? 0 : 1) : _rainTone;
    const dzSpeed = LT.drizzleSpeed ?? 0.6, dzLen = LT.drizzleLen ?? 0.5;
    _rainSpeedScale = dzSpeed + (1 - dzSpeed) * shape; _rainLenScale = dzLen + (1 - dzLen) * shape;
    rainPaused = dt === 0;
    _rainFed = true;
    if (cut || camera !== _rainCamera) { _rainEyeOk = false; _rainDirty = true; }
    _rainCamera = camera;
    _camVel.fill(0);
    if (_rainEyeOk && dt > 0) {
      const dx = eye[0] - _rainEye[0], dy = eye[1] - _rainEye[1], dz = eye[2] - _rainEye[2];
      const d = len3(dx, dy, dz);
      if (d < 40) {
        _camVel[0] = dx / dt; _camVel[1] = dy / dt; _camVel[2] = dz / dt;
        _rest = 1 + REST_GAIN * _clamp01(1 - d / dt / 15);
      }
    }
    _rainEye[0] = eye[0]; _rainEye[1] = eye[1]; _rainEye[2] = eye[2];
    _rainEyeOk = true;
    // Drops fall every update, so a parked eye (red-flag stop, pit box, finished
    // car on the TV cam) must still re-expand: cap the staleness at ~30 Hz
    // instead of freezing the streaks until the eye leaves its 2 m cell.
    _rainAcc += dt;
    if (_rainAcc >= 1 / 30) { _rainAcc -= 1 / 30; if (_rainAcc > 1 / 30) _rainAcc = 0; _rainDirty = true; }
    // Horizontal drift along WIND DIRECTION, as a fraction of the fall speed
    // (RAIN WIND 0.18 = a ~10° slant); the trees lean the same way.
    const wd = (LT.windDir ?? 35) * (Math.PI / 180);
    const wk = LT.rainWind ?? 0.18;
    const prevX = _windX, prevZ = _windZ;
    _windX = Math.cos(wd) * wk; _windZ = Math.sin(wd) * wk;
    const wind = typeof Wind !== "undefined" && Wind.state ? Wind.state() : null;
    if (wind && wind.on) { _windX = wind.wx / 8 * wk / 0.18; _windZ = wind.wz / 8 * wk / 0.18; }
    // Surface wind and the tuner's explicit bearing take priority. Without
    // either, follow the sky (positive texture drift moves clouds backwards).
    else if (style && !_rainSnow && (LT.windDir ?? 35) === 35) {
      const speed = Math.hypot(style.windX, style.windZ);
      if (speed > 0) {
        // A passing front increases the slant under the faster cloud decks.
        const gust = 1 + (style.front || 0) * _clamp01(speed / 0.006) * 0.68;
        _windX = -wk * gust * style.windX / speed; _windZ = -wk * gust * style.windZ / speed;
      }
    }
    if (rainPaused && !wind?.on && (_windX !== prevX || _windZ !== prevZ)) _rainDirty = true;
    const shown = _rainShown();
    // Hidden drops do not advance while shedding; re-scatter only the returning
    // tail on a shed transition so stale offsets never pop into view.
    for (let i = _rainLastShown; i < shown; i++) _rainScatter(i);
    _rainLastShown = shown;
    // Offsets are eye-relative, so the camera's own motion moves every drop the
    // other way: the field stays put in the world and wraps back into the box.
    const mx = _camVel[0] * dt, my = _camVel[1] * dt, mz = _camVel[2] * dt;
    for (let i = 0; i < shown; i++) {
      const s = _rspd[i] * _rainSpeedScale * dt;
      let x = _rox[i] + s * _windX - mx, y = _roy[i] - s - my, z = _roz[i] + s * _windZ - mz;
      if (_rainSnow) { x += Math.sin(y * 1.7 + i) * 0.5 * dt; z += Math.cos(y * 1.3 + i * 1.7) * 0.5 * dt; }   // flakes swirl
      if (y < -RAIN_DOWN) { x = rnd(RAIN_R); z = rnd(RAIN_R); }
      y = rainWrap(y + RAIN_DOWN, RAIN_H) - RAIN_DOWN;
      x = rainWrap(x + RAIN_R, 2 * RAIN_R) - RAIN_R;
      z = rainWrap(z + RAIN_R, 2 * RAIN_R) - RAIN_R;
      _rox[i] = x; _roy[i] = y; _roz[i] = z;
    }
    _rainDirtyFromEye(eye);
  }

  // Write the shower's quads into the rain buffer at float cursor `p`; returns
  // the new cursor. One drop = 6 vertices of [cornerX, cornerY, x, y, z, r, g,
  // b, size 0, alpha]: the corners are expanded HERE, along the apparent
  // velocity (half-length) and across it (half-width, facing the eye).
  // No 3-argument Math.hypot in here: it allocates per call in V8 (#7478; source-pinned).
  const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
  function rainFill(out, p, lamps, styled) {
    if (!_rainN || !_rainOn || !_rainEyeOk) return p;
    const LT = _lt();
    // APEX rainHi: each streak 1.6x wider, 1.3x longer and denser; the drop count, wetCap and MAX are untouched. Off,
    // both factors are exactly 1, so the streaks are byte-identical to today's (tests/unit/apex-tier.test.mjs).
    const hiW = 1 + 0.6 * _rainHi, hiK = 1 + 0.3 * _rainHi;
    // The overlay's per-drop range was 0.16..0.50 (mean 0.33) under a batch
    // alpha of 0.25 (storm) / 0.16 (drizzle); the same mean brightness here.
    const alphaMul = (0.16 + 0.09 * _rainTone) / 0.33 * (LT.rainOpacity ?? 1) * hiK;
    // RAIN SPEED SLANT / STRETCH: how much of the camera's velocity reaches the
    // streak's direction and its length. Shipped 0.9 / 2.0 = the physical 1:1.
    const shearW = (LT.rainShearWind ?? 0.9) / 0.9;
    const shearL = (LT.rainShearLen ?? 2.0) / 2.0;
    const cvx = _camVel[0] * shearW, cvy = _camVel[1] * shearW, cvz = _camVel[2] * shearW;
    const camSpeed = len3(_camVel[0], _camVel[1], _camVel[2]) * shearL;
    const ex = _rainEye[0], ey = _rainEye[1], ez = _rainEye[2];
    const k = _rainSnow ? 1 : _rest;
    const cr = _rainSnow ? SNOW_COL[0] : RAIN_COL[0] * waterR * k;
    const cg = _rainSnow ? SNOW_COL[1] : RAIN_COL[1] * waterG * k;
    const cb = _rainSnow ? SNOW_COL[2] : RAIN_COL[2] * waterB * k;
    for (let i = 0; i < _rainLastShown; i++) {
      const s = _rspd[i] * _rainSpeedScale;
      const tx = _rox[i], ty = _roy[i], tz = _roz[i];           // eye → drop
      const dist = len3(tx, ty, tz);
      if (dist < 0.4) continue;                                 // inside the lens
      // apparent velocity = drop velocity − camera velocity
      const vx = s * _windX - cvx, vy = -s - cvy, vz = s * _windZ - cvz;
      const vm = len3(vx, vy, vz) || 1;
      const dx = vx / vm, dy = vy / vm, dz = vz / vm;
      // width axis: across the streak AND across the eye ray, so the quad faces the camera
      let rx = dy * tz - dz * ty, ry = dz * tx - dx * tz, rz = dx * ty - dy * tx;
      const rl = len3(rx, ry, rz);
      if (rl < 1e-6) continue;                                  // streak points at the eye
      rx /= rl; ry /= rl; rz /= rl;
      const halfLen = Math.min(3.0, 0.5 * RAIN_EXPO * hiK * _rlen[i] * _rainLenScale * (s * k + camSpeed));
      // A convective shower carries broader drops among fine needles. Reuse
      // the seeded drop opacity as the size sample, independent of frame rate.
      const width = dropSpread ? 1 + dropSpread * (_clamp01((_ralpha[i] - 0.16) * 2.94) * 1.5 - 0.85) : 1;
      const halfW = (0.014 + dist * 0.0022) * hiW;               // ~1 px floor at distance (62° fov, 1080p: 1 px ≈ 0.0011 m per m)
      let a = _ralpha[i] * alphaMul * _clamp01((dist - 0.4) / 1.6);   // fade the drops right at the lens
      a = Math.max(a, Math.min(0.9, a * k));   // never lifted past 1 (it would over-blend)
      const hw = _rainSnow ? halfW * 1.3 : halfW * width, hl = _rainSnow ? Math.max(halfLen, hw) : halfLen;   // a parked flake is round
      if (a <= 0.004) continue;
      // TypedArray OOB stores are silent no-ops — refuse rather than corrupt.
      if (p + FLOATS_PER > out.length) break;
      const cx = ex + tx, cy = ey + ty, cz = ez + tz;
      const water = styled && !_rainSnow;
      const l = water && lamps ? waterLight(lamps, cx, cy, cz, true) : null;
      // Use the projection of the apparent velocity across the eye ray.
      // A long transverse streak has less dwell time per pixel, so taper
      // the trailing end more than on a nearly head-on or drizzling drop.
      const taper = water ? rl / dist * (0.10 + 0.16 * _rainTone + 0.26 * dropSpread) : 0;
      for (let v = 0; v < 12; v += 2) {
        const kx = _CORNERS[v], ky = _CORNERS[v + 1];
        out[p++] = kx; out[p++] = ky;
        out[p++] = cx + dx * hl * ky + rx * hw * kx;
        out[p++] = cy + dy * hl * ky + ry * hw * kx;
        out[p++] = cz + dz * hl * ky + rz * hw * kx;
        out[p++] = cr + (l ? l[0] : 0); out[p++] = cg + (l ? l[1] : 0); out[p++] = cb + (l ? l[2] : 0);
        out[p++] = 0; out[p++] = ky < 0 ? a * (1 - taper) : a;  // size 0: pre-expanded corner
      }
    }
    return p;
  }

  // Podium celebration (#13590): confetti, champagne mist, night fireworks.
  function celebratePlan(opts) {
    const o = opts || {};
    const mobile = o.mobile != null ? !!o.mobile : _mobile;
    const reduce = !!o.reducedMotion;
    const night = !!o.night;
    if (reduce) return { confetti: 0, champagne: 0, fireworks: 0, burst: 0, mobile, reduce: true, night };
    return {
      confetti: mobile ? 10 : 22,
      champagne: mobile ? 8 : 16,
      fireworks: night ? (mobile ? 3 : 5) : 0,
      burst: mobile ? 8 : 14,
      mobile, reduce: false, night,
    };
  }
  function confetti(x, y, z, colours, count) {
    const m = mul(); if (m <= 0 || !MAX) return;
    const pal = colours && colours.length ? colours : [[0.95, 0.82, 0.18], [0.86, 0.16, 0.18], [0.18, 0.42, 0.88]];
    const nWant = count == null ? celebratePlan().confetti : count;
    _spawnFlut = 1;
    for (let n = nOf(nWant * Math.min(m, 2) / shedDiv()); n > 0; n--) {
      const c = pal[(Math.random() * pal.length) | 0] || pal[0];
      spawn(x + rnd(1.5), y + 2.1 + Math.random() * 1.8, z + rnd(1.5),
        rnd(0.65), 0.35 + Math.random() * 0.7, rnd(0.65),
        2.3 + Math.random() * 1.5,
        0.07 + Math.random() * 0.05, 0,
        c[0], c[1], c[2],
        0.9, 0.32, 1.55, 0);
    }
    _spawnFlut = 0;
  }
  function champagne(x, y, z, dirx, dirz, count) {
    const m = mul(); if (m <= 0 || !MAX) return;
    const nWant = count == null ? celebratePlan().champagne : count;
    const len = Math.hypot(dirx || 0, dirz || 0) || 1;
    const dx = (dirx || 0) / len, dz = ((dirx || dirz) ? (dirz || 0) : 1) / len;
    _spawnSpr = 1;
    for (let n = nOf(nWant * Math.min(m, 2) / shedDiv()); n > 0; n--) {
      spawn(x + rnd(0.18), y + 1.05 + Math.random() * 0.25, z + rnd(0.18),
        dx * (2.1 + Math.random() * 1.4) + rnd(0.55),
        2.8 + Math.random() * 1.6,
        dz * (2.1 + Math.random() * 1.4) + rnd(0.55),
        0.65 + Math.random() * 0.45,
        0.11 + Math.random() * 0.08, 1.35,
        0.92, 0.94, 0.98,
        0.2, 1.15, 2.2, 0);
    }
    _spawnSpr = 0;
  }
  function firework(x, y, z, count) {
    const m = mul(); if (m <= 0 || !MAX) return;
    const nWant = count == null ? celebratePlan().burst : count;
    for (let n = nOf(nWant * Math.min(m, 2) / shedDiv()); n > 0; n--) {
      const a = Math.random() * Math.PI * 2;
      const v = 3.2 + Math.random() * 4.4;
      spawn(x + rnd(0.4), y + rnd(0.3), z + rnd(0.4),
        Math.sin(a) * v, 4.5 + Math.random() * 3.5, Math.cos(a) * v,
        0.45 + Math.random() * 0.4,
        0.08 + Math.random() * 0.08, 0.1,
        2.4 + Math.random() * 0.6, 1.1 + Math.random() * 0.8, 0.25 + Math.random() * 0.5,
        0.95, 0.45, 8.4, 1);
    }
  }

  return { init, clear, count, capacity, update, draw, armPrime, tyreSmoke, sparks, scrape, kickup, gravel, spray, sprayStr, sprayRate, sprayAdmit, sprayCars,
           flare, flareCount, rainCurtain, rainShow, rainSeed, rainUpdate, rainActive, rainSnow, rainIntensity, stats, resetStats,
           confetti, champagne, firework, celebratePlan };
})();
Object.freeze(Particles);

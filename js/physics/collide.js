"use strict";
// Collide — car-to-car contact in the Frenet (prog, x) plane: the arc-bucket
// broadphase, the mass-weighted relaxation passes, the hard separation pass,
// the barrier clamp and the world-pose writeback. Extracted from game.js
// (Collide.create(G, collideFx, ownsPose)); game.js keeps collideFx (shake/hit-stop/
// rumble — game feel state) and hands it in as the second argument, the rest
// (track/player/netPlay/PACE/wrapS/worldFromTrack) through G. The takeover
// incident owner is IncidentSim's static owns()/notifyCar(); ownsPose excludes
// externally posed replay puppets from local collision state. Physics-visible: every
// number here is gated by tests/specs/physics-characterization.spec.js.

const Collide = (() => {
  const clamp = M4.clamp;   // js/core/mat4.js (eval-time: HARD_EDGES mat4 -> collide)
  const wrapDelta = M4.wrapDelta, TWO_PI = 2 * Math.PI;
  // The loop's fixed step: its one home is js/physics/consts.js (HARD_EDGES orders it first).
  const FIXED_DT = PhysicsConsts.FIXED_DT;
  const LCAR = 4.8, WCAR = 2.0;
  // Per-car half extents; LCAR/WCAR above are the COMBINED pair extents.
  const HL = LCAR / 2, WL = WCAR / 2;          // 2.4 long, 1.0 wide

  // YAW-AWARE EXTENTS — the spun-car hole.
  //
  // (prog, x) is a plane and every car was axis-aligned in it: heading relative
  // to the tangent never entered the contact test. A car crossways is 4.8 m
  // across the road and the collider gave the PAIR 2.0 m of lateral reach, so a
  // rival passing at |dX| between 2.0 and 3.4 m drove through bodywork the
  // renderer was drawing. Measured miss, against a normally-oriented rival:
  //
  //     psi   30°    45°    60°    75°    90°
  //     miss  1.07   1.40   1.58   1.58   1.40  metres
  //
  // The peak is 60-75°, the three-quarters-on car — NOT the fully sideways one,
  // whose LONGITUDINAL extent has shrunk to 3.4 m against the fixed 4.8 m, i.e.
  // there a fixed-box test over-detects. So this both adds and removes contacts.
  //
  // WHOSE yaw. Only a car with a REAL heading can be crossways here: AI cars
  // are driven by a kinematic controller that writes `head = atan2(tangent)`
  // (game.js — "AI cars still damp, they have no real heading") and their
  // `yawVis` is a cosmetic lean of up to ~36°, which is presentation, not a
  // pose. Widening a car because it LOOKS tilted would be the render quietly
  // entering the physics. A car in a genuine spin is owned by the incident sim,
  // and pairContact's callers skip Rapier-owned cars outright. So this reads
  // psi for the player only, every AI car keeps exactly 2.4 x 1.0, and the
  // reachable half of the hole — an AI driving through a spun PLAYER — closes.
  //
  // The 20°→60° blend keeps ordinary cornering out of it: below 20° nothing
  // changes at all, and the term is only at full strength past where the miss
  // peaks. A car at psi = 0 measures 2.4 x 1.0 exactly, so an unyawed field is
  // bit-identical to before this existed.
  const YAW_LO = 20 * Math.PI / 180, YAW_HI = 60 * Math.PI / 180;
  function yawMix(psi) {
    const a = psi < 0 ? -psi : psi;
    if (!(a > YAW_LO)) return 0;               // NaN-safe: falls to 0
    if (a >= YAW_HI) return 1;
    const t = (a - YAW_LO) / (YAW_HI - YAW_LO);
    return M4.smoothstep(t);                   // C1 Hermite ease (mat4.js); early returns bound a
  }
  // One car's yaw for contact: the blended heading that orients its body in the
  // narrowphase SAT and sizes its support half-widths along the tangent / across
  // it in pairContact's extents. yawMix==0 yields 0 → cos=1/sin=0 → the HL/WL
  // pair extents (bit-identical unyawed field). Only a human car is yawed (AI
  // yawVis is a cosmetic lean). The Number.isFinite gate matters: `yawVis || 0`
  // keeps Infinity (truthy), cos/sin(Infinity) is NaN, and pair extents /
  // corrections then write NaN into prog/s (hunt-physics, fixed dt + yawVis=Infinity).
  function bodyAngle(c) {
    const psi = c.human && Number.isFinite(c.yawVis) ? c.yawVis : 0;
    return psi * yawMix(psi);
  }
  function yawVisAngle(c) { return c.human && Number.isFinite(c.yawVis) ? c.yawVis : 0; }
  // Both cars can be human and rotated: each support is bounded by its
  // half-diagonal. Use the pair bound for rejection AND arc buckets.
  const LCAR_MAX = 2 * Math.hypot(HL, WL);

  // Wrap-aware arc buckets shared by resolveCollisions (width = LCAR_MAX) and
  // updateCar's traffic / slipstream / OT-ahead scans (wider reach, same fill).
  // floor(L/width), not ceil: a sliver last bucket put a seam pair two ids
  // apart so the neighbour walk missed them. Tail folds into bucket 0.
  // Arrays are reused: clear resets live counts, a slot is allocated once per id.
  const _arcBuckets = [];
  const _arcUsed = { ids: [], count: 0 };  // Reuse the ID array too. Only numbers remain past the live prefix.
  // Live length per bucket: truncating a bucket array frees V8's backing store, so every refill regrew it.
  // A cleared slot is nulled, never left stale: a slot a later race never refilled kept an earlier race's car,
  // and through car._lk.track that whole track — every circuit raced stayed in the heap (LIVE-MEMORY-H12-2026-10-20).
  const _arcN = [];
  let _arcNB = 0, _arcWidth = LCAR_MAX, _arcL = 1;
  function _arcProg(c) {
    if (c && c._snapProg != null && Number.isFinite(c._snapProg)) return c._snapProg;
    return c && c._nOk ? c._nProg : (c ? c.prog : 0);
  }
  function _arcClear() {
    for (let i = 0; i < _arcUsed.count; i++) {
      const id = _arcUsed.ids[i], arr = _arcBuckets[id];
      for (let j = 0, n = _arcN[id]; j < n; j++) arr[j] = null;
      _arcN[id] = 0;
    }
    _arcUsed.count = 0;
  }
  // Race teardown: drop every car reference the buckets hold (the next fill rebuilds them).
  function releaseArcBuckets() {
    _arcClear(); _ot.c = _ot.ahead = _ot.skip = null;
    _traf.c = _traf.blocker = _traf.towCar = _traf.chaser = _traf.alongO = null; _tow.c = _tow.tc = null;
  }
  function fillArcBuckets(ranked, L, width, progOf) {
    _arcClear();
    L = L || 1;
    width = width || LCAR_MAX;
    const nB = Math.max(1, Math.floor(L / width) | 0);
    _arcNB = nB; _arcWidth = width; _arcL = L;
    const of = progOf || _arcProg;
    const n = ranked.length;
    for (let i = 0; i < n; i++) {
      const c = ranked[i];
      const prog = of(c);
      let b = Math.floor((((prog % L) + L) % L) / width) % nB;
      if (b < 0) b += nB;
      let arr = _arcBuckets[b];
      if (!arr) { arr = _arcBuckets[b] = []; _arcN[b] = 0; }
      const len = _arcN[b];
      if (len === 0) _arcUsed.ids[_arcUsed.count++] = b;
      arr[len] = c; _arcN[b] = len + 1;
    }
    return nB;
  }
  // Visit other cars in buckets covering ±reach of c (wrap-aware). `fn` is a
  // caller-owned stable function — this must not allocate. Cheap-reject stays
  // at the call site. span = floor(reach/width)+1 so a car on a bucket edge
  // still sees someone `reach` metres away; if that covers the whole lap we
  // walk occupied ids once instead of duplicating.
  // `backSpan` (optional, from arcBackSpan): walk that many buckets behind, not `span`.
  function forArcNear(c, L, reach, fn, progOf, backSpan) {
    const nB = _arcNB;
    if (!nB || !fn) return;
    const of = progOf || _arcProg;
    const p = of(c);
    const W = _arcWidth;
    const LL = L || _arcL || 1;
    let b0 = Math.floor((((p % LL) + LL) % LL) / W) % nB;
    if (b0 < 0) b0 += nB;
    const span = Number.isFinite(reach) ? (Math.floor(reach / W) | 0) + 1 : nB;
    if (!Number.isFinite(reach) || nB <= 2 * span + 1) {
      const nSlots = _arcUsed.count;
      for (let k = 0; k < nSlots; k++) {
        const bid = _arcUsed.ids[k], arr = _arcBuckets[bid];
        if (!arr) continue;
        for (let i = 0, n = _arcN[bid]; i < n; i++) {
          const o = arr[i];
          if (o !== c) fn(o);
        }
      }
      return;
    }
    for (let d = backSpan > 0 && backSpan < span ? -backSpan : -span; d <= span; d++) {
      let id = b0 + d;
      id %= nB;
      if (id < 0) id += nB;
      const arr = _arcBuckets[id], n = arr ? _arcN[id] : 0;
      if (!n) continue;
      for (let i = 0; i < n; i++) {
        const o = arr[i];
        if (o !== c) fn(o);
      }
    }
  }
  function _liveProg(c) { return c.prog; }
  // Buckets forArcNear must walk BEHIND for a caller that ignores every car more
  // than `back` metres behind (wrapped), or 0 for the full span. floor(back/W)+2: a
  // car in a skipped bucket is more than back + W behind (the spare bucket absorbs
  // float error), and the ring guard L >= 2(span+2)W keeps it behind after the wrap
  // too, so the callback would only have returned on it (#3109). Kept out of
  // forArcNear so its walk stays small enough to inline at every caller.
  function arcBackSpan(L, reach, back) {
    const W = _arcWidth, LL = L || _arcL || 1;
    if (!_arcNB || !Number.isFinite(reach) || !Number.isFinite(back) || back < 0) return 0;
    const span = (Math.floor(reach / W) | 0) + 1;
    return LL >= 2 * (span + 2) * W ? (Math.floor(back / W) | 0) + 2 : 0;
  }
  const _towRange=PhysicsConsts.TOW_RANGE,_towHalfW=PhysicsConsts.TOW_HALF_W,_blockerHalfW=PhysicsConsts.BLOCKER_HALF_W;
  const _traf = {
    c: null, L: 0, BACK: 0, REJ: 0, MIN_GAP: 0, street: false,
    roomL: 0, roomR: 0, nearbyN: 0, sep: 0,
    blocker: null, blockerGap: Infinity, towCar: null, towGap: Infinity,
    chaser: null, chaserGap: Infinity,
    alongO: null, alongDx: 0, alongDprog: 0, alongAdx: Infinity,
  };
  // Born Double, values kept: a 0 literal is a Smi field, and the first fractional store split the map mid-race (PERF-HUNT-5).
  _traf.sep = _traf.alongDx = _traf.alongDprog = _traf.BACK = 0.5; _traf.sep = _traf.alongDx = _traf.alongDprog = _traf.BACK = 0;
  // Forward reach (m) at which a slower car ahead is reported as the BLOCKER: the
  // stop distance from the closing speed at HALF the physical braking (the AI does
  // not brake at the limit) plus a margin. Below ~23 m/s closing this is < 34 m.
  const _brakePlan=0.5*PhysicsConsts.BRAKE,_blockerMargin=10,_blockerReachMax=160;
  function blockerReach(closing) {
    return closing > 0 ? Math.min(_blockerReachMax, _blockerMargin + closing * closing / (2 * _brakePlan)) : 0;
  }
  // Nearby cars: x lies between a quarter and three quarters of a lap.
  // The first remainder is x and the second subtracts one lap. Keep both
  // roundings (+L then -L): returning d can flip the 0.5 m gap decision.
  function deltaS(d, L) {
    const h = L / 2, x = d + h;
    return (Math.abs(d) < L / 4 ? x + L - L : (x % L + L) % L) - h;
  }
  function _onTrafO(o) {
    const s = _traf, c = s.c;
    // A finisher coasting past the line is still a car on the road: it blocks,
    // takes room and sits alongside. It just gives no tow and chases nobody.
    const fin = !!o.finished;
    let dprog = o._snapProg - c.prog;
    if (!Number.isFinite(dprog)) return;
    const ad = dprog < 0 ? -dprog : dprog, L = s.L, REJ = s.REJ;
    if (ad > REJ && ad < L - REJ) return;
    dprog = deltaS(dprog, L);
    if (dprog < -s.BACK) return;
    if (dprog > 34) {
      // BLOCKER ONLY, and only for a car we close on faster than we can stop
      // inside the gap (#2565: a flat 34 m never reported a parked car to an AI
      // at 50+ m/s). Tow, chaser, along and room stay at 34. At pack closing
      // speeds blockerReach() < 34, so racing is unchanged.
      if (dprog < s.blockerGap && dprog < blockerReach(c.speed - (o._snapSpeed || 0)) && Math.abs(o._snapX - c.x) < _blockerHalfW) { s.blocker = o; s.blockerGap = dprog; }
      return;
    }
    const dx = o._snapX - c.x;
    if (!Number.isFinite(dx)) return;
    const adp = dprog < 0 ? -dprog : dprog;
    if (adp < 5.5) {
      if (dx >= 0) s.roomR = Math.min(s.roomR, Math.abs(dx) - 1.0);
      else s.roomL = Math.min(s.roomL, Math.abs(dx) - 1.0);
      const adx = dx < 0 ? -dx : dx;
      if (adx < s.alongAdx) { s.alongO = o; s.alongDx = dx; s.alongDprog = dprog; s.alongAdx = adx; }
    }
    if (adp < 6.5) {
      s.nearbyN++;
      const deficit = s.MIN_GAP - (dx < 0 ? -dx : dx);
      if (deficit > 0) s.sep += (dx <= 0 ? 1 : -1) * deficit * (1 - adp / 6.5);
    }
    if (dprog > 0.5 && dprog < s.blockerGap && Math.abs(dx) < (o === c.passFailOf && c.passFailT > 0 && !s.street ? 6 : _blockerHalfW)) { s.blocker = o; s.blockerGap = dprog; }
    if (fin) return;
    if (dprog > 0.5 && dprog < s.towGap && Math.abs(dx) < _towHalfW) { s.towCar = o; s.towGap = dprog; }
    if (dprog < -0.5 && -dprog < s.chaserGap && Math.abs(dx) < (!s.street && -dprog < 0.5 * Math.max(c.speed, 10) ? 5.5 : 3)) { s.chaser = o; s.chaserGap = -dprog; }
  }
  function scanTraffic(c, L, BACK, REJ, MIN_GAP, street, roomL, roomR) {
    const s = _traf;
    s.c = c; s.L = L; s.BACK = BACK; s.REJ = REJ; s.MIN_GAP = MIN_GAP; s.street = !!street;
    s.roomL = roomL; s.roomR = roomR; s.nearbyN = 0; s.sep = 0;
    s.blocker = null; s.blockerGap = Infinity; s.towCar = null; s.towGap = Infinity;
    s.chaser = null; s.chaserGap = Infinity;
    s.alongO = null; s.alongDx = 0; s.alongDprog = 0; s.alongAdx = Infinity;
    const reach = Math.max(REJ, blockerReach(c.speed));
    s.REJ = reach;
    forArcNear(c, L, reach, _onTrafO, _liveProg, arcBackSpan(L, reach, BACK));
    s.roomL = Math.max(0, s.roomL); s.roomR = Math.max(0, s.roomR);
    return s;
  }
  const _ot = { c: null, L: 0, W: 0, ahead: null, gapAhead: Infinity, skip: null };
  _ot.L = _ot.W = 0.5; _ot.L = _ot.W = 0;   // born Double, like _traf
  function _onOtO(o) {
    const s = _ot, c = s.c;
    if (o.finished || o.retired || (s.skip && s.skip(o))) return;
    const dp = o._snapProg - c.prog, adp = dp < 0 ? -dp : dp, L = s.L, otW = s.W;
    if (adp > otW && adp < L - otW) return;
    const d = deltaS(dp, L);
    if (d > 0.5 && d < s.gapAhead) { s.ahead = o; s.gapAhead = d; }
  }
  function scanOtAhead(c, L, otW, skip) {
    _ot.c = c; _ot.L = L; _ot.W = otW; _ot.ahead = null; _ot.gapAhead = Infinity; _ot.skip = skip || null;
    forArcNear(c, L, otW, _onOtO, _liveProg);
    return _ot;
  }
  const _tow = { c: null, L: 0, tc: null, tg: Infinity };
  function _onTowO(o) {
    const s = _tow, c = s.c;
    if (o.finished || o.retired) return;
    let dprog = o._snapProg - c.prog;
    if (!Number.isFinite(dprog)) return;
    const ad = dprog < 0 ? -dprog : dprog, L = s.L;
    if (ad > _towRange + 0.1 && ad < L - _towRange - 0.1) return;
    dprog = deltaS(dprog, L);
    if (dprog > 0.5 && dprog < s.tg && Math.abs(o._snapX - c.x) < _towHalfW) { s.tc = o; s.tg = dprog; }
  }
  function scanTow(c, L) {
    _tow.c = c; _tow.L = L; _tow.tc = null; _tow.tg = Infinity;
    forArcNear(c, L, _towRange + 0.1, _onTowO, _liveProg);
    return _tow;
  }

  // "This frame actually separated them" is a millimetre, never `corr > 0`: at
  // the slop distance the penetration is `LCAR - |dProg|` with LCAR's own
  // rounding still in it, so corr lands at ~3e-16 — positive, and therefore true
  // — while nothing moves. Measured at dProg = -4.75.
  const CORR_EPS = 1e-3;

  const _lim = { r: 0, l: 0, laneMin: 0, side: 0 }, _postLim = { r: 0, l: 0, minOut: 0, side: 0 };
  const _prevPos = { s: 0, x: 0 };
  const _faceLim = { r: 0, l: 0, laneMin: 0, side: 0 };
  _lim.laneMin = 0.5; _lim.laneMin = 0;   // born Double, like _traf

  function create(G, collideFx, ownsPose = () => false) {
    const CG = ContactGeometry;   // the player contact rules (#6503)
    // Contact SEVERITY reads closing speed on the pace-normalised scale (PhysicsConsts.paceSev,
    // shared with debris-pools.js): the same shunt at OVERALL SPEED min/max used to score
    // 0.36 / 1.0 (wall strikes: #4947).
    const paceSev = PhysicsConsts.paceSev;
    const sevV = (v) => paceSev(v, G.pace.k);
    Log.info("game", "Collide.create");
    const wrapS = G.wrapS;
    const incidentSim = IncidentSim;   // static owns()/notifyCar() — one instance per page
    let track = null, player = null, netPlay = null;   // bound at resolveCollisions entry
    let motion = new WeakMap(), motionTrack = null, motionTime = -1;
    let sweepGeneration = 0;
    const _fxPairs = new WeakMap();   // car → WeakMap(other car → last notified generation), retained weakly across steps
    const _hookPairs = new WeakMap();   // the same, spent only by an impulse pass (orientedResponse's debris/incident hooks)
    function firstPairFx(a, b, map = _fxPairs) {
      let peers = map.get(a);
      const reverse = map.get(b);
      if ((peers && peers.get(b) === sweepGeneration) || (reverse && reverse.get(a) === sweepGeneration)) return false;
      if (!peers) { peers = new WeakMap(); map.set(a, peers); }
      peers.set(b, sweepGeneration);
      return true;
    }
    const _swP = [];   // sweepContacts: motion.get(ranked[i]), read ONCE per car per step
    // sweepContacts arc broadphase (#7931 m8): ranked indices by the PREVIOUS pose's arc bucket (pb.prog, which
    // nothing changes mid-sweep) as linked lists, each ascending: head[b] -> _swNext[k] -> … -1. Allocation-free once
    // warm (perf-vm-alloc-budget): head grows once per longer lap, the index arrays only ever take indexed writes.
    const SWEEP_BUCKET_M = 8, _swBi = [], _swNext = [], _swUsed = [], _swAny = [], _swCand = [];
    const _sw = { nB: 0, lim: 0, nUsed: 0, nAny: 0, head: new Int32Array(0) };   // per-sweep scratch: not sim state
    const geom = {}, swept = {}, impulse = {}, bodyA = {}, bodyB = {};
    // Cache only within this sweep; contact responses invalidate both cars.
    // Ownership stays live at the pair checks, outside this numeric cache.
    function sweepMotion(c, p, dt) {
      if (p.sweepGeneration === sweepGeneration) return;
      p.sweepGeneration = sweepGeneration;
      p.sweepD = deltaS(c.prog - p.prog, track.total); p.sweepX = c.x - p.x;
      p.sweepEligible = false;
      // Squared compare: same reject as Math.hypot(...) > lim (D·DP7).
      const lim = Math.max(6, Math.abs(c.speed) * dt * 2 + 1);
      if (p.sweepD * p.sweepD + p.sweepX * p.sweepX > lim * lim) return;
      p.sweepAngle = bodyAngle(c);
      p.sweepEligible = true;
    }
    function fastTurn(pose) {
      // Only surviving pairs need this wrapped angle test.
      // A large heading change this step makes a fixed-orientation TOI wrong.
      // Skipping the sweep entirely let a fast car tunnel through at low fps
      // (yaw rate × dt > 0.15 rad). Keep the car eligible so
      // the pair falls back to an axis-aligned TOI instead.
      return Math.abs(wrapDelta(pose.sweepAngle - pose.angle, TWO_PI)) > 0.15;
    }
    // Body velocity in the contact plane (prog, x), +x RIGHT, angle + = nose
    // toward +x: forward (cs, sn), RIGHT (−sn, cs). c.vLat is +RIGHT (the
    // PlayerForces frame and game.js's world writeback); until 2026-10-04 both
    // maps below used the LEFT vector, so a sliding car's lateral motion and a
    // shove's lateral impulse entered the contact with the wrong sign.
    function body(c, speed, out) {
      const angle = yawVisAngle(c), cs = Math.cos(angle), sn = Math.sin(angle);
      out.angle = bodyAngle(c);
      const vLat = Number.isFinite(c.vLat) ? c.vLat : 0;
      out.vx = speed * cs - vLat * sn;
      out.vy = speed * sn + vLat * cs;
      out.omega = c.human && Number.isFinite(c.yawRateCur) ? c.yawRateCur : 0;
      out.invMass = netPlay.owns(c) || c.retired ? 0 : c.human ? AiDrive.humanInvMass(!!track.street) : 1;
      out.invInertia = c.human ? out.invMass / ContactGeometry.INERTIA : 0;
      return out;
    }
    // A HUMAN ALREADY REVERSING KEEPS ITS SIGN. Every contact response floored
    // c.speed at 0, so a player backing out of a side-by-side wedge lost the
    // whole -5 m/s on the first touch and rebuilt it at REVERSE_ACCEL. Forward
    // contacts, and every AI car (which never reverses on purpose), keep the floor.
    function floorFwd(c, v) { return c.human && c.speed < 0 ? v : Math.max(0, v); }
    function punt(c, dv, cap) { const g = c._puntGot || 0, d = Math.min(dv, Math.max(0, cap - g)); c._puntGot = g + d; return d; }
    // A scrub is a loss of MAGNITUDE, whichever way the car is rolling.
    function scrub(v, d) { return v > 0 ? Math.max(0, v - d) : Math.min(0, v + d); }
      function pushVelocity(c, state, dx, dy, dw) {
        if (netPlay.owns(c) || c.retired) return;
        const angle = yawVisAngle(c), cs = Math.cos(angle), sn = Math.sin(angle);
        const vx = state.vx + dx, vy = state.vy + dy;
        c.speed = floorFwd(c, vx * cs + vy * sn);
        if (c.human) {
          c.vLat = clamp(vy * cs - vx * sn, -40, 40);   // V · RIGHT, the inverse of body()
          c.yawRateCur = clamp(state.omega + dw, -4, 4);
        }
      }
    function orientedResponse(a, b, ct) {
      const correction = Math.max(0, ct.depth - COL_SLOP) * 0.7;
      shiftLong(a, ct.nx * correction * ct.sA); shiftLong(b, -ct.nx * correction * ct.sB);
      a.x += ct.ny * correction * ct.sA; b.x -= ct.ny * correction * ct.sB;
      const ba = body(a, ct.aSp, bodyA), bb = body(b, ct.bSp, bodyB);
      const j = ContactGeometry.impulse(ba, bb, ct.dProg, ct.dX, ct, impulse);
      if (j.magnitude > 0 && a.human !== b.human) capOrientedPunt(a.human ? a : b, a.human ? ba : bb, a.human ? bb : ba, j, a.human);
      pushVelocity(a, ba, j.ax, j.ay, j.aw); pushVelocity(b, bb, j.bx, j.by, j.bw);
      if (correction > CORR_EPS || j.magnitude > CORR_EPS) {
        if (!netPlay.owns(a)) a.contactT = 0.22;
        if (!netPlay.owns(b)) b.contactT = 0.22;
        // First pass per pair carries the severity (the last had none, or was skipped by the early break)
        if (firstPairFx(a, b)) collideFx(a, b, clamp(sevV(j.closing) * 0.03, 0.15, 1));
        // The first impulse carries severity; later relaxation passes have
        // already removed closing velocity. Both worlds retain their own gates.
        // Once per pair per step (#6546 P8), spent by the first IMPULSE pass only: a
        // depenetration-only pass 0 must not use up the slot a later shunt needs.
        if (j.magnitude > CORR_EPS && !netPlay.owns(a) && !netPlay.owns(b) && !a.retired && !b.retired && firstPairFx(a, b, _hookPairs)) {
          if (DebrisWorld.active()) DebrisWorld.carImpact(a, b, j.closing);
          incidentSim.notifyCar(a, b, j.closing);
        }
      }
    }
    // A yawed human gets the same punt budget (clean-room 34); only the gaining side scales.
    function capOrientedPunt(h, hb, ob, j, isA) {
      if (!(hb.invMass > 0)) return;
      const dx = isA ? j.ax : j.bx, dy = isA ? j.ay : j.by, dw = isA ? j.aw : j.bw;
      const v0 = Math.hypot(hb.vx, hb.vy), v1 = Math.hypot(hb.vx + dx, hb.vy + dy), gain = v1 - v0;
      if (!(gain > 0)) return;
      const w1 = hb.omega + dw, rot = hb.invInertia > 0 ? (w1 * w1 - hb.omega * hb.omega) / hb.invInertia : 0;
      if (!((v1 * v1 - v0 * v0) / hb.invMass + rot > 0)) return;
      const cap = hb.invMass * (1 + CG.bumpRestitution(j.closing)) * CG.humanPuntCap() * G.pace.k / (hb.invMass + ob.invMass);
      const give = punt(h, gain, cap);
      if (give >= gain) return;
      const f = give / gain;
      if (isA) { j.ax *= f; j.ay *= f; j.aw *= f; } else { j.bx *= f; j.by *= f; j.bw *= f; }
    }
    function sweepContacts(ranked, dt) {
      sweepGeneration++;
      // Previous resolved poses are local collision state, never render history.
      // A teleport or rapidly rotating body is not a linear driving sweep.
      // The rotation test is on the WRAPPED angle: yawVis lives in (-π, π], so
      // a car turning through ±π (spun, facing back up the road) read as a
      // ~2π "rotation" and its swept contact was skipped every such step.
      // ONE motion lookup per car, not one per pair (231 WeakMap gets a step
      // before the arc reject); nothing below sets or deletes an entry.
      // A retirement is a static body (sepShares): its sweep starts where it is
      // parked, so a stale pose neither rolls it back nor skews the TOI (#7635).
      _swP.length = ranked.length;
      for (let i = 0; i < ranked.length; i++) {
        const c = ranked[i], p = _swP[i] = motion.get(c);
        if (p && c.retired) { p.prog = c.prog; p.x = c.x; p.angle = bodyAngle(c); }
      }
      // BUCKETED WALK (#7931 m8): a row visits only the later indices in the buckets that can reach it, in ascending
      // index order, so the pairs it skips are exactly ones the far-apart reject below would `continue` on (that
      // reject runs before any side effect) and the field is bit-identical. Off for small fields and after the
      // first hit (a response moves live x/prog/speed, which the far reject reads): the full walk then finishes.
      const L = track.total;
      let bucketed = ranked.length > 12 && L > 0 && L < Infinity && sweepBuckets(ranked, L, dt);
      for (let i = 0; i < ranked.length; i++) {
        const a = ranked[i], pa = _swP[i];
        if (!pa || ownsPose(a) || incidentSim.owns(a) || netPlay.owns(a)) continue;
        sweepMotion(a, pa, dt);
        if (!pa.sweepEligible) continue;
        const da = pa.sweepD, xa = pa.sweepX, reachA = LCAR_MAX + Math.abs(da) + 1;
        const nCand = bucketed ? sweepCandidates(i, reachA) : -1;
        const kEnd = nCand >= 0 ? nCand : ranked.length;
        for (let ki = nCand >= 0 ? 0 : i + 1; ki < kEnd; ki++) {
          const k = nCand >= 0 ? _swCand[ki] : ki;
          const b = ranked[k], pb = _swP[k];
          if (!pb) continue;
          // FAR APART on the arc, decided before the ownership calls and
          // sweepMotion (each pair paid both, 231 pairs a step). A pair that
          // reaches the arc test below passes it only if |x0| - |da| - |db| <=
          // LCAR_MAX, and an eligible b has |db| <= its own sweep bound (the
          // hypot gate in sweepMotion), so past that sum (+1 m for rounding)
          // every path below ends in `continue` anyway. sweepMotion is a
          // per-generation cache of live state: computed later, it is the same.
          // A NaN sweep (non-finite prog or NaN x skips that hypot gate) never rejects here.
          const sx = b.x - pb.x, sd = b.prog - pb.prog;
          if (sx === sx && sd - sd === 0) {
            // Unwrapped first (hunt-2 P6): inside one lap, |d| clear of both reach
            // bands by 1 mm is far apart without computing deltaS; the 1 mm dwarfs
            // its rounding, and anything nearer takes the exact test below.
            const reach = reachA + Math.max(6, Math.abs(b.speed) * dt * 2 + 1), dp = pa.prog - pb.prog, ad = dp < 0 ? -dp : dp;
            if (ad > reach + 1e-3 && ad < L - reach - 1e-3) continue;
            if (Math.abs(deltaS(dp, L)) > reach) continue;
          }
          if (ownsPose(b) || incidentSim.owns(b) || netPlay.owns(b)) continue;
          if (a.finished && b.finished) continue;   // as _colResolvePair/_colSepPair: coasting home, never racing each other (#11365 R3)
          sweepMotion(b, pb, dt);
          if (!pb.sweepEligible) continue;
          const db = pb.sweepD, xb = pb.sweepX;
          // Relative travel under 1 m: same gate as Math.hypot < 1 (D·DP7).
          const rd = da - db, rx = xa - xb;
          if (rd * rd + rx * rx < 1) continue;
          const x0 = deltaS(pa.prog - pb.prog, L), y0 = pa.x - pb.x, x1 = x0 + da - db, y1 = y0 + xa - xb;
          if (Math.min(x0, x1) > LCAR_MAX || Math.max(x0, x1) < -LCAR_MAX) continue;
          // Twisted heading this step: axis-aligned TOI (angles 0) still catches a
          // longitudinal tunnel; oriented TOI with a stale fixed angle does not.
          const spin = fastTurn(pa) || fastTurn(pb);
          const a0 = spin ? 0 : pa.angle, b0 = spin ? 0 : pb.angle;
          const a1 = spin ? 0 : pa.sweepAngle, b1 = spin ? 0 : pb.sweepAngle;
          if (ContactGeometry.overlap(x1, y1, a1, b1, geom)) continue;
          const hit = ContactGeometry.sweep(x0, y0, x1, y1, a0, b0, swept);
          if (!hit) continue;
          const t = hit.time;
          shiftLong(a, da * (t - 1)); shiftLong(b, db * (t - 1));
          a.x = pa.x + xa * t; b.x = pb.x + xb * t;
          const shares = sepShares(a, b);
          hit.dProg = x0 + (da - db) * t; hit.dX = y0 + (xa - xb) * t;
          hit.aSp = a.speed; hit.bSp = b.speed; hit.sA = shares.sA; hit.sB = shares.sB;
          orientedResponse(a, b, hit);
          pa.sweepGeneration = pb.sweepGeneration = 0;
          bucketed = false;
          break; // let the ordinary solver settle a cluster before another sweep
        }
      }
    }
    // Fill the sweep buckets; false (walk every pair) on a lap too short to bucket. A car whose live x/prog or speed
    // is not finite goes in _swAny (the far reject never fires on it); one with no motion record is never a partner.
    function sweepBuckets(ranked, L, dt) {
      for (let j = 0; j < _sw.nUsed; j++) _sw.head[_swUsed[j]] = -1;
      _sw.nUsed = _sw.nAny = 0;
      const nB = _sw.nB = Math.floor(L / SWEEP_BUCKET_M); _sw.lim = 6;
      if (nB < 8) return false;
      if (_sw.head.length < nB) _sw.head = new Int32Array(nB).fill(-1);
      for (let k = ranked.length - 1; k >= 0; k--) {   // backwards: prepending leaves every list ascending
        const c = ranked[k], p = _swP[k], lim = Math.abs(c.speed) * dt * 2 + 1;
        _swBi[k] = -1;
        if (!p) continue;
        const q = ((p.prog % L) + L) % L, dx = c.x - p.x, dp = c.prog - p.prog;
        if (!(q < L && dx === dx && dp - dp === 0 && lim === lim)) { _swAny[_sw.nAny++] = k; continue; }
        if (lim > _sw.lim) _sw.lim = lim;
        const b = _swBi[k] = Math.floor(q / SWEEP_BUCKET_M) % nB;   // the tail past nB·W folds into 0, as fillArcBuckets
        if (_sw.head[b] < 0) _swUsed[_sw.nUsed++] = b;
        _swNext[k] = _sw.head[b]; _sw.head[b] = k;
      }
      return true;
    }
    // Row i's later partners that could pass the far reject, ascending, into _swCand; -1 = walk every index.
    // Bucket ids D apart (wrap-aware) are over (D-1)·W m apart on the arc, and the far reject drops a pair past
    // reachA + max(6, |b.speed|·dt·2 + 1) <= reachA + _sw.lim: ids past that + 1 m are skipped.
    function sweepCandidates(i, reachA) {
      const bi = _swBi[i], span = Math.floor((reachA + _sw.lim + 1) / SWEEP_BUCKET_M) + 1;
      if (bi < 0 || !(2 * span + 1 < _sw.nB)) return -1;   // a NaN reach walks every index too
      let n = 0;
      for (let d = -span; d <= span; d++)
        for (let k = _sw.head[(bi + d + _sw.nB) % _sw.nB]; k >= 0; k = _swNext[k]) if (k > i) _swCand[n++] = k;
      for (let j = 0; j < _sw.nAny; j++) if (_swAny[j] > i) _swCand[n++] = _swAny[j];
      for (let j = 1; j < n; j++) {   // insertion sort: a handful of indices back into the original visit order
        const k = _swCand[j]; let m = j - 1;
        for (; m >= 0 && _swCand[m] > k; m--) _swCand[m + 1] = _swCand[m];
        _swCand[m + 1] = k;
      }
      return n;
    }

    // Shift a car along the track. Both s and prog advance together so multi-pass
    // pairContact (which keys on prog) sees the push immediately — skipping human
    // prog left penLong stale across relaxation passes. _prevS is NOT moved: the
    // lap-line test compares c.s to _prevS, and moving both hid a shove across the
    // line (re-cross = a SECOND lap; forward shove = none). _pushD banks the push.
    function shiftLong(c, d) {
      if (d === 0) return;
      c.s = wrapS(c.s + d);
      c.prog += d; c._pushD = (c._pushD || 0) + d;
      _colShifted = true;
    }

    // Collision masses AND separation shares for one pair.
    //
    // The two are NOT the same, and that is the whole point. `iA`/`iB` are the
    // momentum masses: a human car is "heavier" (0.5) so the AI cannot shove it
    // around, and between two humans they are equal so neither out-muscles the
    // other. The SPEED exchange uses those, because both cars are real and both
    // genuinely slow down — except a net-owned car, whose momentum mass is 0 like
    // body()'s invMass: its speed is its owner's, so the car we own takes the whole
    // (1+e)·relV (#2164; a half share left the pair closing, a "welded" push).
    //
    // `sA`/`sB` are how much of the POSITIONAL correction each car absorbs, and a
    // car posed from the network takes none of it. Its owner integrates it on
    // their machine and we re-pose it from their next packet, so any push we apply
    // is discarded a frame later — splitting 50/50 with a car whose half is thrown
    // away leaves the pair still overlapping, frame after frame. The car we own
    // absorbs all of it. That is the ownership rule made concrete: contact moves
    // YOUR car, based on where you see the other one.
    //
    // Returns a shared scratch object; every call site destructures it immediately,
    // so nothing aliases across a pair and the relaxation loop stays allocation-free.
    const _sep = { iA: 1, iB: 1, iSum: 2, sA: 0.5, sB: 0.5 };
    const _ct = { dProg: 0, dX: 0, penLong: 0, penLat: 0, iA: 1, iB: 1, iSum: 2, sA: 0.5, sB: 0.5, aSp: 0, bSp: 0, sideContact: false, oriented: false, depth: 0, nx: 0, ny: 0 };  // shared like _sep: both pairContact call sites destructure at once, keeping the relaxation loop allocation-free as its own comment promises
    _ct.dProg = _ct.dX = _ct.penLong = _ct.penLat = _ct.aSp = _ct.bSp = _ct.depth = _ct.nx = _ct.ny = 0.5; _ct.dProg = _ct.dX = _ct.penLong = _ct.penLat = _ct.aSp = _ct.bSp = _ct.depth = _ct.nx = _ct.ny = 0;   // born Double, like _traf; oriented/depth/nx/ny declared up front so the first oriented contact keeps the shape (hunt 2026-12-12 H6)
    // Arc-bucket broadphase for resolveCollisions. Bucket width = LCAR so any
    // contacting pair shares a bucket or sits in adjacent ones (wrap-aware).
    const COL_BUCKET_M = LCAR_MAX;   // was LCAR — see LCAR_MAX: two yawed cars can span 5.2 m
    let _colShifted = false;  // shiftLong this step — skip idle re-buckets
    function _colProgOf(c) { return c._nOk ? c._nProg : c.prog; }
    function _colFillBuckets(ranked) {
      return fillArcBuckets(ranked, track.total || 1, COL_BUCKET_M, _colProgOf);
    }
    function sepShares(a, b) {
      const hum = AiDrive.humanInvMass(!!track.street);
      // Static bodies take no momentum or positional share, so the moving car
      // takes the whole correction and impulse: a net-owned rival (#2164) and a
      // PARKED RETIREMENT (#2162).
      const netA = netPlay.owns(a) || !!a.retired, netB = netPlay.owns(b) || !!b.retired;
      const iA = netA ? 0 : a.human ? hum : 1, iB = netB ? 0 : b.human ? hum : 1;
      _sep.iA = iA; _sep.iB = iB; _sep.iSum = iA + iB;
      _sep.sA = netA ? 0 : (netB ? 1 : iA / _sep.iSum);
      _sep.sB = netB ? 0 : (netA ? 1 : iB / _sep.iSum);
      return _sep;
    }

    // Bucket-pair callbacks + per-pass inputs in module state — no closure per pass.
    let _colCbLast = false, _colCbRub = 1;
    let _colTouched = false;   // a relaxation pass reached a contact (hunt-2 P6)
    const COL_SLOP = 0.05;   // separation slop — small, avoids a hard per-frame snap
    function _colResolveCB(a, b) { _colResolvePair(a, b, _colCbLast, _colCbRub); }
    function _colSepCB(a, b) { _colSepPair(a, b, COL_SLOP); }

    // Wrap-aware (prog, x) overlap + rear-vs-side decision. Hoisted out of
    // resolveCollisions so each phys step does not allocate a nested function.
    // Exact cheap-reject before wrap: |dProg| in (LCAR, L-LCAR) cannot contact.
    function pairContact(a, b) {
      // Trace-owned replay cars keep their recorded pose and speed, including
      // overlaps and pit-lane positions. They are never local contact bodies.
      if (ownsPose(a) || ownsPose(b)) return null;
      if ((a.retired || netPlay.owns(a)) && (b.retired || netPlay.owns(b))) return null;   // two static bodies (sepShares): nothing can move, and iSum would be 0
      // Net remotes draw from delayed sample() but contact must use predict()
      // (netplay tick writes _nOk/_nProg/_nX/_nSpd). Local cars keep prog/x/speed.
      const aProg = a._nOk ? a._nProg : a.prog;
      const bProg = b._nOk ? b._nProg : b.prog;
      const aX = a._nOk ? a._nX : a.x;
      const bX = b._nOk ? b._nX : b.x;
      const aSp = a._nOk ? a._nSpd : a.speed;
      const bSp = b._nOk ? b._nSpd : b.speed;
      if (!Number.isFinite(aSp) || !Number.isFinite(bSp)) return null;   // never spread to the other car (#10915)
      let dProg = aProg - bProg;
      if (!Number.isFinite(dProg)) return null;
      const L = track.total;
      const adProg = dProg < 0 ? -dProg : dProg;
      if (adProg > LCAR_MAX && adProg < L - LCAR_MAX) return null;
      dProg = deltaS(dProg, L);
      if (Math.abs(dProg) > LCAR_MAX) return null;
      const dX = aX - bX;
      if (!Number.isFinite(dX)) return null;
      // Pair extents, yaw-aware (see LCAR_MAX above). Identical to LCAR/WCAR
      // for any pair that is not yawed past the blend's floor. Unyawed (every
      // AI–AI pair, and a player under YAW_LO) is ea=eb=0 → cos0=1/sin0=0 in
      // IEEE754, so the closed form is bit-identical and skips four trig calls
      // on the common path (D·DP7 iPhone physics step).
      const ea = bodyAngle(a), eb = bodyAngle(b);   // also the narrowphase angles below
      let eLong, eLat;
      if (ea === 0 && eb === 0) { eLong = LCAR; eLat = WCAR; }
      else {
        const ca = Math.abs(Math.cos(ea)), sa = Math.abs(Math.sin(ea));
        const cb = Math.abs(Math.cos(eb)), sb = Math.abs(Math.sin(eb));
        eLong = (HL * ca + WL * sa) + (HL * cb + WL * sb);
        eLat = (HL * sa + WL * ca) + (HL * sb + WL * cb);
      }
      const penLong = eLong - Math.abs(dProg);
      const penLat = eLat - Math.abs(dX);
      if (!(penLong > 0) || !(penLat > 0)) return null;   // NaN-safe: nonfinite pens are not a contact
      const angleA = ea, angleB = eb;
      const oriented = angleA !== 0 || angleB !== 0;
      const exact = oriented ? ContactGeometry.overlap(dProg, dX, angleA, angleB, geom) : null;
      if (oriented && !exact) return null;
      const { iA, iB, iSum, sA, sB } = sepShares(a, b);
      // 0.5 m/s at PACE 1, pace-scaled (#11365 R1): the same approach is rear or side at any OVERALL SPEED.
      const closing = (dProg >= 0 ? bSp - aSp : aSp - bSp) > 0.5 * G.pace.k;
      const nestEdge = closing && penLong > 1.0 && penLat < 0.5;
      const forceRear = nestEdge && ((dProg >= 0 && b.human) || (dProg < 0 && a.human));
      _ct.dProg = dProg; _ct.dX = dX; _ct.penLong = penLong; _ct.penLat = penLat;
      _ct.iA = iA; _ct.iB = iB; _ct.iSum = iSum; _ct.sA = sA; _ct.sB = sB;
      _ct.aSp = aSp; _ct.bSp = bSp;
      _ct.oriented = oriented;
      if (exact) { _ct.depth = exact.depth; _ct.nx = exact.nx; _ct.ny = exact.ny; }
      // Least penetration is the MTV rule, and the MTV is not the contact FACE
      // on a box that is 2.4x longer than it is wide. Raw `penLat < penLong`
      // expands to |dProg| < 2.8 + |dX|, so a car 2.5 m DIRECTLY BEHIND another
      // under braking — |dX| = 0, no lateral overlap to speak of — classified as
      // a side rub and got squirted sideways by `sgn = dX >= 0 ? 1 : -1`, which
      // at dX = 0 is not a direction, just the sign of zero. Scale each
      // penetration by its own extent first (penLat/WCAR vs penLong/LCAR, here
      // cross-multiplied to dodge the divides): the test becomes
      // |dX| > (WCAR/LCAR)*|dProg|, i.e. the contact bearing against the car's
      // own aspect ratio. Nose-to-tail is now unreachable as a side contact, so
      // the sgn-of-zero case cannot be entered at all.
      _ct.sideContact = (penLat * eLong < penLong * eLat) && !forceRear;   // the pair's OWN aspect ratio, so a yawed car is judged on the box it presents
      return _ct;
    }

    // Frenet-frame collisions: (prog, x) is treated as a 2D plane. Each car is a
    // capsule ~4.8 m long and ~2.0 m wide (combined extents). We pick the contact
    // normal by EXTENT-SCALED penetration, not raw least penetration — see
    // pairContact — lateral penetration => a side rub
    // (separate on x, scrub speed); longitudinal => a rear-end (separate along the
    // track, transfer speed rear->front). Mass-weighted, several relaxation passes
    // to settle clusters, then a hard min-separation pass so cars can never render
    // merged. The player is "heavier" (AiDrive.humanInvMass) so the AI can't shove them off.
    function _colResolvePair(a, b, last, rubScrub) {
      if (incidentSim.owns(a) || incidentSim.owns(b)) return;
      if (a.finished && b.finished) return;   // coasting home: kinematic, and never racing each other
      const ct = pairContact(a, b);
      if (!ct) return;
      _colTouched = true;
      if (ct.oriented) { orientedResponse(a, b, ct); return; }
      const { dProg, dX, penLong, penLat, iA, iB, iSum, sA, sB, sideContact, aSp, bSp } = ct;
      if (sideContact) {
        // side-by-side contact: separate laterally, scrub a little speed. Mark
        // both cars "in contact" so the AI eases off steering this way and
        // stops fighting the push (the cause of the side-by-side vibration).
        const sgn = dX >= 0 ? 1 : -1;
        const corr = Math.max(penLat - 0.05, 0) * 0.35;   // gentler push -> rub, not bounce
        a.x += sgn * corr * sA;
        b.x -= sgn * corr * sB;
        // Skip scrub when corr≈0 (nest-edge / at-slop) — perpetual zero-corr side
        // contact was draining speed without separating the cars, and CORR_EPS is
        // what makes that guard actually hold. The FLAG takes the same gate:
        // contactT is not cosmetic (it gates the player's own stuck rescue), so it
        // must mean "we are colliding", not "we rounded".
        // AI vs AI: ONE car yields (AiDrive.sideYieldsA — behind on arc, or the
        // outer car when level) and only it is scrubbed AND flagged. Scrubbing and
        // softening BOTH gave neither priority, so both mirrored each other and
        // both sank to the throttle-vs-scrub balance (17.4 m/s at vmax 70) for as
        // long as the corner geometry kept them touching; flagging both while
        // scrubbing one was measured too (bench: prolonged-contact pairs 0 -> 3 on
        // monza) — the leader going compliant is what keeps the rub alive.
        // With a HUMAN in the pair there is no planner to mirror, so both flags keep
        // their original meaning: the human's gates their stuck rescue (a car
        // rubbing another is shuffling, not wedged), the AI's makes it compliant so
        // a player leaning on it can move it. The yielder still pays the scrub.
        // `rubScrub` is this STEP's speed loss (ContactGeometry.rubDecel x PACE x dt) and this runs
        // once per relaxation pass — four times a frame — so it is taken on the last
        // pass only. The old form was a 0.995 factor applied on every pass: 2 % a
        // frame, 48 m/s^2 at 40 m/s, and a player rubbing wheels lost 18 m/s in a
        // second (collision bench S5). The flag is idempotent and stays.
        if (corr > CORR_EPS) {
          if (a.human || b.human) a.contactT = b.contactT = 0.22;
          // The next corner (kTurn, AI-only) owns a level pair only between AI cars: a curvature read must not decide a PLAYER's scrub.
          // ONE k for the pair (the sharper of the two, as cornerK): taking a's k first let bucket order pick the yielder (audit4 F10).
          // A STATIC yielder (invMass 0: a parked retirement or a net-owned rival) cannot yield: the moving
          // car pays the scrub and takes the flag, as the rear branch's if (iA)/if (iB) (#6546 P5).
          let yA = AiDrive.sideYieldsA(dProg, a.x, b.x, a.human || b.human ? 0 : AiDrive.cornerK(a.kTurn, b.kTurn));
          if (yA ? !iA && iB : !iB && iA) yA = !yA;
          if (yA) { if (last) a.speed = scrub(a.speed, rubScrub); a.contactT = 0.22; }
          else { if (last) b.speed = scrub(b.speed, rubScrub); b.contactT = 0.22; }
          // INSIDE the guard, like everything else in this branch. It was the
          // one statement outside it, so a settled side-by-side rub — two cars
          // touching with no correction left to apply — re-fired audio, shake
          // and hit-stop every frame and banked a career `hits` count of ~14 in
          // five seconds of contact that the solver had already resolved.
          if (firstPairFx(a, b)) collideFx(a, b, sevV(Math.abs(aSp - bSp)) * 0.02 + 0.18);
        }
      } else {
        // rear-end: separate along the track and nudge speeds together (gentle,
        // so hitting a car ahead doesn't slam you to a stop — you bump and tuck in)
        const sgn = dProg >= 0 ? 1 : -1;
        const corr = Math.max(penLong - 0.05, 0) * 0.4;
        shiftLong(a, sgn * corr * sA);
        shiftLong(b, -sgn * corr * sB);
        const relV = sgn >= 0 ? bSp - aSp : aSp - bSp;   // >0 means the rear car is closing
        if (relV > 0) {
          // Soft momentum exchange. Skip only cars Rapier already owns — a
          // relV≥15 skip would drop jImp even when promoteCarDynamic fails
          // later, leaving the pair with no resolver. owns() cars are
          // also skipped in _colSepPair; this is the same rule at the impulse.
          // notifyCar still queues a shunt; below threshold it no-ops (C3).
          if (iSum > 0 && !(incidentSim.owns(a) || incidentSim.owns(b))) {
            // A real impulse j = (1 + e) * relV / (invA + invB): the old 0.5 (e = -0.5) left the pair
            // closing, welded over ~30 frames (bench S1). Near-inelastic (COR ~0.1), e = 0 under 1 m/s
            // (resting), from the pre-step reference so a pair bounces the same in any queue.
            const aSp0 = Number.isFinite(a._preColSpd) ? a._preColSpd : aSp;
            const bSp0 = Number.isFinite(b._preColSpd) ? b._preColSpd : bSp;
            const relV0 = sgn >= 0 ? bSp0 - aSp0 : aSp0 - bSp0;
            const e = CG.bumpRestitution(relV0 > 0 ? relV0 : relV);
            const jImp = (1 + e) * relV / iSum;
            // BY DESIGN (#2565): the car in front takes the punt in full, but a
            // HUMAN in front gains only a capped punt (a pace-scaled closing speed,
            // per STEP across the passes: punt(), #5894) while the AI behind pays
            // its whole share (54 -> ~0 m/s in one tick): momentum is not conserved
            // on purpose, the player is never launched. Hard hits go to Rapier.
            const capV = CG.humanPuntCap() * G.pace.k;
            if (sgn >= 0) {
              if (iB) b.speed = floorFwd(b, b.speed - iB * jImp);
              if (iA) a.speed += a.human ? punt(a, iA * jImp, iA * (1 + e) * capV / iSum) : iA * jImp;
            } else {
              if (iA) a.speed = floorFwd(a, a.speed - iA * jImp);
              if (iB) b.speed += b.human ? punt(b, iB * jImp, iB * (1 + e) * capV / iSum) : iB * jImp;
            }
          }
          if (corr > CORR_EPS) { if (!netPlay.owns(a)) a.contactT = 0.22; if (!netPlay.owns(b)) b.contactT = 0.22; }   // see the side branch: settled pairs must let it decay
          // The FIRST closing pass per pair per step carries the severity: the
          // restitution impulse above leaves the pair separating, so a `last`-pass
          // gate never saw relV > 0 and a 73 m/s shunt fired no FX, debris or
          // incident candidate (live debugger, 2026-10-16).
          const fx = firstPairFx(a, b);
          if (fx) collideFx(a, b, clamp(sevV(relV) * 0.03 + penLong * 0.05, 0.15, 1));
          // One gate for both hooks, as the oriented path: a rival is POSED, never
          // simulated here, and a retired car spawns no debris (#12615).
          const live = fx && !netPlay.owns(a) && !netPlay.owns(b) && !a.retired && !b.retired;
          // Debris hook (render-only side-world): closing speed = severity.
          if (live && DebrisWorld.active()) DebrisWorld.carImpact(a, b, relV);
          // Incident sim (R3/C3 + C1): a hard closing contact queues a
          // candidate. Only clears the R3 threshold for a real shunt (see
          // incidentsim); below it the cheap (prog,x) plane above stays the
          // resolver — THAT event-scoping is C3. Self-guarding no-op otherwise.
          if (live) incidentSim.notifyCar(a, b, relV);
        }
      }
    }

    function _colSepPair(a, b, SLOP) {
      if (incidentSim.owns(a) || incidentSim.owns(b)) return;
      if (a.finished && b.finished) return;   // coasting home: kinematic, and never racing each other
      const ct = pairContact(a, b);
      if (!ct) return;
      if (ct.oriented) {
        const corr = Math.max(0, ct.depth - SLOP);
        shiftLong(a, ct.nx * corr * ct.sA); shiftLong(b, -ct.nx * corr * ct.sB);
        a.x += ct.ny * corr * ct.sA; b.x -= ct.ny * corr * ct.sB;
        return;
      }
      const { dProg, dX, penLong, penLat, sA, sB, sideContact } = ct;
      if (sideContact) {
        const c = Math.max(penLat - SLOP, 0) * 0.6;
        if (c <= 0) return;
        const sgn = dX >= 0 ? 1 : -1;
        a.x += sgn * c * sA;
        b.x -= sgn * c * sB;
      } else {
        const c = Math.max(penLong - SLOP, 0) * 0.6;
        if (c <= 0) return;
        const sgn = dProg >= 0 ? 1 : -1;
        shiftLong(a, sgn * c * sA);
        shiftLong(b, -sgn * c * sB);
      }
    }

    // Walk each occupied bucket against itself and the next bucket (mod nB).
    // Bucket width = LCAR → any contacting pair is co-bucketed or adjacent.
    // Each unordered pair is visited once (within-bucket i<j; across only b→b+1).
    // `fwd` alternates the SWEEP DIRECTION, and its absence here was a real
    // asymmetry between the two paths. Relaxation is Gauss-Seidel: each pair is
    // resolved against positions already moved by the pairs before it, so the
    // result carries a bias in the direction of the sweep. The all-pairs branch
    // has always cancelled that by reversing on odd passes (`fwd = (pass & 1)
    // === 0`) — and the BUCKET branch, which is the one every race over twelve
    // cars actually takes, always walked the buckets forward. So the small
    // field got the symmetrised solver and the full grid did not.
    // Same pair SET either way (each undirected edge is still visited exactly
    // once, via the forward-neighbour rule below) — only the order changes,
    // which is the whole point. Omitted (the separation pass, which runs once)
    // it stays forward, exactly as before.
    function _colForBucketPairs(nB, fn, fwd) {
      const nLive = _arcUsed.count;
      for (let k = 0; k < nLive; k++) {
        const bi = fwd === false ? nLive - 1 - k : k;
        const id = _arcUsed.ids[bi];
        const A = _arcBuckets[id], nA = A ? _arcN[id] : 0;
        if (!nA) continue;
        for (let i = 0; i < nA; i++) {
          const a = A[i];
          for (let j = i + 1; j < nA; j++) fn(a, A[j]);
        }
        // Forward neighbour only — each undirected cross edge is visited once,
        // including the wrap edge (nB-1 → 0).
        if (nB < 2) continue;
        const id2 = (id + 1) % nB;
        const B = _arcBuckets[id2], nB2 = B ? _arcN[id2] : 0;
        if (!nB2) continue;
        for (let i = 0; i < nA; i++) {
          const a = A[i];
          for (let j = 0; j < nB2; j++) fn(a, B[j]);
        }
      }
    }

    function resolveCollisions(ranked, dt) {
      track = G.track; player = G.player; netPlay = G.netPlay;   // once per step, not per pair
      const PASSES = 4;
      // Snapshot the player's road coords so the writeback at the end can tell
      // whether this pass actually shoved it (see there for why that matters).
      const _preColS = player ? player.s : 0, _preColX = player ? player.x : 0;
      if (motionTrack !== track || G.raceT < motionTime) { motion = new WeakMap(); motionTrack = track; }
      motionTime = G.raceT;
      // AI cars mirrored their world pose BEFORE this pass (updateCar's tail), so a
      // shove rendered one step late; snapshot so the clamp loop can re-mirror.
      for (let i = 0; i < ranked.length; i++) { const c = ranked[i]; if (!ownsPose(c) && !c.human) { c._preColS = c.s; c._preColX = c.x; } }
      // PRE-STEP CLOSING SPEED, for the restitution ramp only: read live, a concertina's bounce
      // depended on solver order. The impulse keeps the live relV (momentum); a net car's is its prediction.
      // Both run BEFORE the sweep: a swept shunt read the last step's speed and punt budget (#7635).
      for (let i = 0; i < ranked.length; i++) { const c = ranked[i]; if (!ownsPose(c)) c._preColSpd = c._nOk ? c._nSpd : c.speed; }
      for (let i = 0; i < ranked.length; i++) { const c = ranked[i]; if (c.human && !ownsPose(c)) c._puntGot = 0; }
      sweepContacts(ranked, dt || FIXED_DT);
      // Side-rub speed loss for this step, in m/s: a deceleration (ContactGeometry.rubDecel, standard scale x PACE)
      // times the step, so the headless harness's arbitrary dt scrubs per second.
      const rubScrub = CG.rubDecel(!!track.street) * G.pace.k * (dt || FIXED_DT);   // standard-scale decel x PACE = ground m/s^2
      // Tiny fields: all-pairs is fine and avoids bucket rebuild cost. Larger
      // fields (MP / expanded AI) use arc buckets so pairContact stays O(n·k).
      const useBuckets = ranked.length > 12;
      let nB = 0;
      if (useBuckets) { nB = _colFillBuckets(ranked); _colShifted = false; }
      else if (Log.enabled("game", Log.DEBUG)) {
        Log.debug("game", "resolveCollisions all-pairs n=" + ranked.length);
      }
      for (let pass = 0; pass < PASSES; pass++) {
        // A pass that reached no contact moved nothing, so every later pass would
        // read the same poses and reach none either (hunt-2 P6): stop there.
        if (pass > 0 && !_colTouched) break;
        _colTouched = false;
        const last = pass === PASSES - 1;
        if (useBuckets) {
          // Re-bucket only when shiftLong moved someone — idle passes keep the grid.
          if (pass > 0 && _colShifted) { nB = _colFillBuckets(ranked); _colShifted = false; }
          _colCbLast = last; _colCbRub = rubScrub;
          _colForBucketPairs(nB, _colResolveCB, (pass & 1) === 0);
        } else {
          const fwd = (pass & 1) === 0;
          for (let ii = 0; ii < ranked.length; ii++) {
            const i = fwd ? ii : ranked.length - 1 - ii;
            const a = ranked[i];
            if (incidentSim.owns(a)) continue;
            for (let j = i + 1; j < ranked.length; j++) {
              _colResolvePair(a, ranked[j], last, rubScrub);
            }
          }
        }
      }
      // separation pass: enforce the car boundary firmly so they don't visibly
      // overlap. A small slop is kept to avoid a hard per-frame snap (the proactive
      // steering separation now keeps cars spaced, so collisions rarely fire and a
      // tighter boundary does not vibrate).
      // With no contacts in the last relaxation pass, the same pairs and poses cannot need separation.
      if (_colTouched) {
        if (useBuckets) {
          if (_colShifted) nB = _colFillBuckets(ranked);
          _colForBucketPairs(nB, _colSepCB);
        } else {
          for (let i = 0; i < ranked.length; i++) {
            const a = ranked[i];
            if (incidentSim.owns(a)) continue;   // Rapier owns this car's separation
            for (let j = i + 1; j < ranked.length; j++) {
              _colSepPair(a, ranked[j], COL_SLOP);
            }
          }
        }
      }
      // keep everyone inside the per-side barriers after being shoved around
      for (let i = 0; i < ranked.length; i++) {
        const c = ranked[i];
        if (ownsPose(c) || incidentSim.owns(c)) continue;   // the pose owner supplies its own boundary
        // WallClamp.apply's own boundary (barriers, pit and exit walls, gantry legs).
        // The pre-shove pose, or a push past the pit wall face snaps the car into the lane (clean-room 35).
        let prev = null;
        if (c === player) { _prevPos.s = _preColS; _prevPos.x = _preColX; prev = _prevPos; }
        else if (!c.human && Number.isFinite(c._preColS) && Number.isFinite(c._preColX)) { _prevPos.s = c._preColS; _prevPos.x = c._preColX; prev = _prevPos; }
        let lim = CG.wallLimits(track, c.s, c.x, _lim, _postLim, prev);
        // A shove past a wall END FACE (#7399 row 1, decision A; #8343 AI): the pin at the new s snapped a car held at
        // the face sideways; WallEndFace never sees it (shiftLong leaves _prevS). Hold the face: undo
        // the shove along s (prog and the banked _pushD with it) and keep x, legal at the pre-shove s.
        // prev.s is the player's _preColS, or the AI's own snapshot. AI only when _prevS is finite.
        if (prev && (c === player || Number.isFinite(c._prevS)) && c.s !== prev.s && (c.x > lim.r || c.x < -lim.l)) {
          const right = c.x > lim.r;
          CG.wallLimits(track, prev.s, c.x, _faceLim, _postLim, prev);
          const oldLim = right ? _faceLim.r : _faceLim.l;
          if (oldLim - (right ? lim.r : lim.l) > WallEndFace.FACE_DROP && Math.abs(c.x) <= oldLim) {
            const d = wrapDelta(prev.s - c.s, track.total);
            c.s = prev.s; c.prog += d; c._pushD = (c._pushD || 0) + d;
            lim = CG.wallLimits(track, c.s, c.x, _lim, _postLim, prev);
          }
        }
        if (c.x > lim.r) c.x = lim.r; else if (c.x < -lim.l) c.x = -lim.l;
        if (lim.laneMin > 0 && c.x * lim.side < lim.laneMin) c.x = lim.laneMin * lim.side;
        if (!c.human && (c.s !== c._preColS || c.x !== c._preColX)) {
          const w = G.worldFromTrack(c.s, c.x);
          c.px = w.x; c.pz = w.z;
        }
      }
      // The player runs world-space physics; if this pass actually MOVED its (s, x)
      // — a bump, a shove, a barrier clamp — feed that back into px/pz, or the next
      // frame's integration would overwrite the push and cars would slide through
      // each other. Heading is unchanged by a bump.
      //
      // ONLY when it moved. Run every frame, world → (s, x) → world is a
      // per-frame feedback loop; with a reconstruction that is not quite the
      // inverse of the read (see worldFromTrack) the loop has gain < 1 and drags
      // the car onto the centreline. Untouched frames must leave the car's own integration alone.
      if (player && player.px != null && !player.finished && !ownsPose(player) && !incidentSim.owns(player) &&
          (player.s !== _preColS || player.x !== _preColX)) {
        const w = G.worldFromTrack(player.s, player.x);
        player.px = w.x;
        player.pz = w.z;
      }
      for (let i = 0; i < ranked.length; i++) {
        const c = ranked[i];
        if (ownsPose(c)) { motion.delete(c); continue; }   // no sweep from a prior driving pose after handback
        let p = motion.get(c); if (!p) { p = {}; motion.set(c, p); }
        p.prog = c.prog; p.x = c.x; p.angle = bodyAngle(c);
      }
    }

    // shiftLong and sepShares were on this API with no reader anywhere;
    // both are still used INSIDE resolveCollisions, which is the contract.
    // Race teardown: the bindings above are refreshed at the next resolveCollisions entry; until then they held the last race.
    function releaseTrack() { track = motionTrack = player = netPlay = null; motion = new WeakMap(); motionTime = -1; }
    // A teleport (rescue, retirement park) is not motion: drop the car's last pose so the next sweep skips it (#7635).
    function forgetMotion(c) { motion.delete(c); }
    return { resolveCollisions, pairContact, releaseTrack, forgetMotion };
  }

  // The nearest PARKED retirement (#2162) ahead of (or still beside) `c` on
  // the road, within `reach` metres of arc, or null. `parked` is game.js's
  // short per-step list. Nearest is absolute arc distance inside the window:
  // a car a length behind is still beside you, but it must not hide a closer
  // car ahead, and two cars you are passing must not resolve to the one
  // furthest back (the old minimum signed d).
  function parkedAhead(c, parked, L, reach) {
    let best = null, bestAbs = Infinity;
    for (let i = 0; i < parked.length; i++) {
      const o = parked[i];
      if (o === c) continue;
      const d = deltaS(o.s - c.s, L);   // signed: still alongside until a car length past
      if (!(d > -LCAR && d < reach)) continue;
      const ad = d < 0 ? -d : d;
      if (ad < bestAbs) { best = o; bestAbs = ad; }
    }
    return best;
  }

  // WHERE A RESCUE PUTS THE CAR ACROSS THE ROAD (#5775 R5). The rescue keeps `s` and used to set
  // x = 0 blind: onto a car stopped on the line (Monza: shoved 1.76 m in the same step) or, at
  // Monaco, nose to tail with it four times in 21 s. Centre, else a car's width and a metre to
  // the side the car came off, else the other: the first clear of every car within a length and
  // a half of arc. All three taken (#6480 K3): the point across the usable road furthest from every
  // such car, swept in 0.25 m steps from the edge in (ties keep the side it came off) — clear
  // road where any gap is wide enough, else the least-crowded spot, never the centre blind (that
  // was R5's drop onto a car). `hw` is the half-width at s. No allocation.
  function gapAt(c, cars, L, x) {
    let g = Infinity;
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i], d = deltaS(o.s - c.s, L);
      if (o === c || o.finished || d * d >= 2.25 * LCAR * LCAR) continue;
      const a = Math.abs((o.x || 0) - x);
      if (a < g) g = a;
    }
    return g;
  }
  function rescueX(c, cars, L, hw) {
    const off = Math.min(WCAR + 1, hw - WCAR / 2 - 0.3), sd = c.x < 0 ? -1 : 1;
    for (let k = 0; k < 3; k++) {
      const x = k ? (k === 1 ? sd : -sd) * off : 0;
      if (gapAt(c, cars, L, x) >= WCAR + 0.4) return x;
      if (!(off > 0)) return 0;
    }
    const lim = hw - WCAR / 2 - 0.3, n = Math.floor(lim / 0.25);
    let best = 0, bestG = gapAt(c, cars, L, 0);
    for (let j = n; j >= 1; j--) {
      for (let side = 0; side < 2; side++) {
        const x = (side ? -sd : sd) * j * 0.25, g = gapAt(c, cars, L, x);
        if (g > bestG + 1e-9) { best = x; bestG = g; }
      }
    }
    return best;
  }

  // arcBackSpan: test seam (traffic-arc-buckets.test.mjs); its one caller is scanTraffic above (#11602). Not API.
  return { create, LCAR, WCAR, rescueX, fillArcBuckets, releaseArcBuckets, forArcNear, arcBackSpan, scanTraffic, scanOtAhead, scanTow, parkedAhead };
})();

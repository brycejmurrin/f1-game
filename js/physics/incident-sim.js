/* Apex 26 — Rapier bounded-takeover incident sim (adoption layer R2 + R3 + C1 + C3, see spike/ADOPTION-PLAN.md Part 2 R2/R3 and Part 3 C1/C3). THE HIGH-RISK LAYER… */
const IncidentSim = (function () {
  "use strict";

  // The loop's fixed step: its one home is js/physics/consts.js (HARD_EDGES orders it first).
  const FIXED_DT = PhysicsConsts.FIXED_DT;

  const _boundary = {}, _boundaryPost = {};

  let G = null;             // game.js ctx façade (live getters + the worldFromTrack helper)
  let /** @type {((car: CarState) => void) | null} */ onLapInvalidated = null;
  // create(ctx, lapInvalidated, deps): game.js's line-crossing presentation hook and its LOCAL
  // (s,x) read (#9281 m1, off G). Wiring, not sim state: one const slot, so no new census let.
  const hooks = {
    /** @type {((c: CarState, cross: LineTransition, newS: number) => void) | null} */ onLineCross: null,
    /** @type {((px: number, pz: number, sPredicted: number) => { s: number; x: number }) | null} */ trackFrom: null,
  };

  // R2/R3/C1 sub-flags default ON; takeover needs debris on (apex26.debris) + Rapier — active().
  let _r2 = true;           // apex26.r2Airborne — R2 airborne / rollover
  let _r3 = true;           // apex26.r3Contact — R3/C3 car-car contact resolution
  let _c1 = true;           // apex26.c1Pileup  — C1 multi-car pile-ups

  const _owned = new Set(); // cars[] indices currently under takeover (owns())
  let _incidents = [];      // [{ kind, cars:[idx], tick0, seq, snap:Map, good:Map, settle:Map, gen }]
  const _cand = [];         // candidate contacts queued this tick by notify*(): {a,b,sev,kind}
  let _seq = 0;             // deterministic incident sequence counter
  let _tick = 0;            // ticks this module has stepped (deterministic clock)
  let _promoted = 0, _handbacks = 0, _fallbacks = 0, _lastKind = "";
  // Notifications/clusters rejected, except car-count filters/caps/failures.
  // Fixed counters: only status() allocates a public copy.
  const _rejected = { inactive: 0, disabledKind: 0, belowThreshold: 0, incidentCap: 0,
    ownershipFilter: 0, eligibilityFilter: 0, takeoverCap: 0, failedPromotion: 0 };
  let _forced = 0;          // one-shot manual trigger requested via __apex

  // Closing speeds scale with OVERALL SPEED (PACE is a ground-speed scale), so
  // both promotion thresholds are applied ×G.pace.k (max(PACE, 0.05)) at their
  // comparison sites — un-scaled, pace 10 turned every midfield tap into a
  // launch and pace 0.5 never promoted a genuine shunt.
  const R3_CAR_V = 15;         // m/s closing (at PACE 1) → resolve via Rapier
  const R2_CAR_V = 24;         // m/s closing (at PACE 1) → a launch (airborne 6-DoF)
  // Wall hit severity (WallClamp, std-scale: no ×PACE) → a launch. Hard hits only.
  const R2_WALL_SEV = 34;
  const C1_MIN_CARS = 3;       // a cluster of this many tangled cars = a pile-up
  const MAX_TAKEOVER = 8;      // hard cap on cars promoted at once (budget guard)
  const MAX_INCIDENTS = 3;     // hard cap on concurrent incidents
  // Window bounds. The takeover ALWAYS ends: either the car settles, or the hard
  // time cap fires and forces a handback (faceRoad may hold it for two settle holds more).
  // It can never get stuck in Rapier.
  const WINDOW_MAX_S = 3.0;    // hard cap (s) — force handback past this
  const SETTLE_HOLD_S = 0.30;  // low-velocity / sleeping this long → settled
  // SETTLE_V/SETTLE_W are DELIBERATELY absolute: they measure the Rapier body's
  // own dynamics (has the wreck stopped tumbling), which do not pace-scale.
  const SETTLE_V = 3.0;        // m/s — linear speed below this counts as settling
  const SETTLE_W = 2.5;        // rad/s — angular speed below this counts as settling
  const TURN_W = Math.PI / SETTLE_HOLD_S;   // rad/s — a half turn fits the settle hold (faceRoad)
  // Launch seeding (clamped — "clamp imparted roll energy at hand-to", DEEP-DIVE).
  const LAUNCH_VY_MAX = 6.5;   // m/s max synthesised upward launch velocity
  const ROLL_CLAMP = 3.0;      // rad/s cap on imparted roll (about fwd / lateral axes)
  const YAW_CLAMP = 6.0;       // rad/s cap on imparted yaw
  // Handback speed retention: DEEP-DIVE measured 0.43–0.71× out/in. We take the
  // body's real horizontal speed but never let it EXCEED 0.71× the pre-incident
  // speed (Rapier's energy bleed naturally lands it in-band); a floor keeps an
  // upright landing from a dead stop that would instantly trip rescue.
  const RETAIN_MAX = 0.71;
  const RETAIN_FLOOR = 0.43;
  // The game's reverse crawl cap (js/physics/consts.js); the literal is the
  // bare-test-VM fallback.
  const REVERSE_MAX = (typeof PhysicsConsts !== "undefined" && PhysicsConsts.REVERSE_MAX) || -5;
  const INVERT_UP_Y = 0.40;

  // Deterministic PRNG (mulberry32), seeded purely from game state (js/core/mat4.js).
  const rng32 = M4.rng32;
  function fin(v) { return typeof v === "number" && Number.isFinite(v); }
  function wrapPi(d) { return d - 2 * Math.PI * Math.round(d / (2 * Math.PI)); }
  const clamp = M4.clamp;                     // shared scalar helper (js/core/mat4.js)
  // Own Tracks.sample scratch (#9202): never game.js's G.smp, which the frame has live elsewhere; reused, no allocation.
  const _smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };

  function create(ctx, lapInvalidated = null, deps = {}) {
    Log.info("game", "IncidentSim.create");
    G = ctx;
    onLapInvalidated = lapInvalidated;
    hooks.onLineCross = deps.onLineCross || null;
    hooks.trackFrom = deps.trackFrom || null;
    try { _r2 = (localStorage.getItem("apex26.r2Airborne") || "1") !== "0"; } catch { /* storage blocked — default ON */ }
    try { _r3 = (localStorage.getItem("apex26.r3Contact") || "1") !== "0"; } catch { /* storage blocked — default ON */ }
    try { _c1 = (localStorage.getItem("apex26.c1Pileup") || "1") !== "0"; } catch { /* storage blocked — default ON */ }
    return { owns, active, notifyWall, notifyCar, preStep, postStep, status,
             setFlags, reset, forceLaunch, release };
  }

  // Guarded G.pace.k (#10144 m3): no pace → un-scaled.
  function paceK() { return G && G.pace ? G.pace.k : 1; }

  function active() {
    return (_r2 || _r3 || _c1) && typeof DebrisWorld !== "undefined" &&
           DebrisWorld.active() && DebrisWorld.rapierReady();
  }
  // The one call game.js guards its per-car early-outs with. O(1) flag —
  // updateCar / collision loops hit this every tick per car; never indexOf.
  function owns(c) {
    return !!(c && c._incidentOwned);
  }

  function setFlags(o) {
    if (o && typeof o === "object") {
      if ("r2Airborne" in o) _r2 = !!o.r2Airborne;
      if ("r3Contact" in o) _r3 = !!o.r3Contact;
      if ("c1Pileup" in o) _c1 = !!o.c1Pileup;
      if (_incidents.length) {
        for (const inc of _incidents.slice()) {
          if ((inc.kind === "r2" && !_r2) || (inc.kind === "r3" && !_r3) || (inc.kind === "c1" && !_c1))
            for (const i of inc.cars.slice()) handbackCar(inc, i, true);
        }
      }
    }
    return { r2Airborne: _r2, r3Contact: _r3, c1Pileup: _c1 };
  }

  // Teleport authority: __apex.jump() and rescuePlayer() overwrite a car's pose,
  // and a live takeover would silently re-impose the Rapier body's old pose over
  // them every tick (measured: a wall-wedged car jumped a lap away kept reading
  // its old wall position at handback crawl speed). The teleporting caller hands
  // the car back FIRST; the anomaly path restores last-good state, which the
  // caller then overwrites — deterministic either way. Returns whether a
  // takeover was actually released.
  function release(c) {
    const i = G && G.cars ? G.cars.indexOf(c) : -1;
    if (i < 0 || !_owned.has(i)) return false;
    for (const inc of _incidents.slice())
      if (inc.cars.includes(i)) handbackCar(inc, i, true);
    return true;
  }

  function reset() {
    for (const inc of _incidents.slice())
      for (const i of inc.cars.slice()) handbackCar(inc, i, true);
    _incidents = []; _owned.clear(); _cand.length = 0;
    if (G && G.cars) for (const c of G.cars) if (c) c._incidentOwned = false;
    _seq = 0; _tick = 0; _promoted = 0; _handbacks = 0; _fallbacks = 0; _lastKind = ""; _forced = 0;
    for (const key in _rejected) _rejected[key] = 0;
    return status();
  }

  // Wall contact. sev: see R2_WALL_SEV.
  function notifyWall(c, side, sev) {
    if (!c) return;
    if (!active()) { _rejected.inactive++; return; }
    if (!_r2) { _rejected.disabledKind++; return; }
    if (!fin(sev) || sev < R2_WALL_SEV) { _rejected.belowThreshold++; return; }
    const i = G.cars ? G.cars.indexOf(c) : -1;
    if (i < 0) return;
    _cand.push({ a: i, b: -1, sev, kind: "wall" });
  }
  function notifyCar(a, b, relV) {
    if (!a || !b) return;
    if (!active()) { _rejected.inactive++; return; }
    if (!fin(relV) || relV < R3_CAR_V * paceK()) { _rejected.belowThreshold++; return; }
    const cars = G.cars; if (!cars) return;
    const ia = cars.indexOf(a), ib = cars.indexOf(b);
    if (ia < 0 || ib < 0) return;
    _cand.push({ a: ia, b: ib, sev: relV, kind: "car" });
  }

  function preStep(dt) {
    if (!active()) { _cand.length = 0; return; }
    // Manual test trigger: launch the player once.
    if (_forced > 0) {
      _forced = 0;
      const p = G.player, pi = G.cars ? G.cars.indexOf(p) : -1;
      if (pi >= 0 && !_owned.has(pi)) _cand.push({ a: pi, b: -1, sev: R2_WALL_SEV + 40, kind: "wall" });
    }
    if (!_cand.length) return;
    // Union-find over car-car candidates → clusters of tangled cars.
    const cars = G.cars;
    const parent = new Map();
    const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    const add = (x) => { if (!parent.has(x)) parent.set(x, x); };
    const wallCand = new Map();   // idx → max wall sev
    let maxRelV = new Map();      // cluster root → max relV seen
    for (const cd of _cand) {
      if (cd.kind === "wall") {
        wallCand.set(cd.a, Math.max(wallCand.get(cd.a) || 0, cd.sev));
      } else {
        add(cd.a); add(cd.b);
        const ra = find(cd.a), rb = find(cd.b);
        if (ra !== rb) parent.set(ra, rb);
      }
    }
    // Gather car-car clusters.
    const clusters = new Map();   // root → Set(idx)
    for (const cd of _cand) {
      if (cd.kind !== "car") continue;
      const r = find(cd.a);
      let s = clusters.get(r); if (!s) { s = new Set(); clusters.set(r, s); }
      s.add(cd.a); s.add(cd.b);
      maxRelV.set(r, Math.max(maxRelV.get(r) || 0, cd.sev));
    }
    _cand.length = 0;

    // Promote car-car clusters.
    for (const [root, set] of clusters) {
      if (_incidents.length >= MAX_INCIDENTS) { _rejected.incidentCap++; continue; }
      let idxs = [...set].filter((i) => {
        if (_owned.has(i)) { _rejected.ownershipFilter++; return false; }
        if (!cars[i] || RaceControl.isOut(cars[i])) { _rejected.eligibilityFilter++; return false; }
        return true;
      });
      if (!idxs.length) continue;
      const relV = maxRelV.get(root) || 0;
      let kind;
      if (idxs.length >= C1_MIN_CARS) { if (!_c1) { _rejected.disabledKind++; continue; } kind = "c1"; }
      else if (relV >= R2_CAR_V * paceK()) { if (!_r2) { _rejected.disabledKind++; continue; } kind = "r2"; }
      else { if (!_r3) { _rejected.disabledKind++; continue; } kind = "r3"; }
      startIncident(kind, idxs, relV);
    }
    for (const [i, sev] of wallCand) {
      if (!_r2) { _rejected.disabledKind++; continue; }
      if (_owned.has(i)) { _rejected.ownershipFilter++; continue; }
      if (!cars[i] || RaceControl.isOut(cars[i])) { _rejected.eligibilityFilter++; continue; }
      if (_incidents.length >= MAX_INCIDENTS) { _rejected.incidentCap++; continue; }
      startIncident("r2", [i], sev);
    }
  }

  // Snapshot a car's authoritative bespoke state (the last-good to revert to).
  function snapOf(c) {
    return { px: c.px, pz: c.pz, head: c.head, speed: c.speed, s: c.s, x: c.x,
             vLat: c.vLat, yawRateCur: c.yawRateCur, prog: c.prog };
  }
  // The per-tick last-good advance rewrites the entry in place: postStep must
  // not allocate a snapshot per owned car per tick (#12615).
  function snapInto(o, c) {
    o.px = c.px; o.pz = c.pz; o.head = c.head; o.speed = c.speed; o.s = c.s; o.x = c.x;
    o.vLat = c.vLat; o.yawRateCur = c.yawRateCur; o.prog = c.prog;
  }

  // Promote a set of cars to Rapier dynamic bodies for a bounded window.
  function startIncident(kind, idxs, sev) {
    const cars = G.cars, track = G.track;
    if (!cars || !track) return;
    let gen = 0; try { gen = DebrisWorld.worldGen(); } catch { return; }
    const snap = new Map(), good = new Map(), settle = new Map();
    const promoted = [];
    for (const i of idxs) {
      const c = cars[i];
      if (!c || _owned.has(i) || RaceControl.isOut(c)) continue;
      // One budget across clusters, walls and earlier windows. Count every denied
      // eligible attempt; failed promotions leave room for the next candidate.
      if (_owned.size >= MAX_TAKEOVER) { _rejected.takeoverCap++; continue; }
      // AI cars never write `head` (only the grid, coast and rescue do), so
      // it is the grid's 0 for the whole race and the launch velocity pointed
      // along world +Z whatever the road did — the mirror pose in debrisworld
      // already derives the AI yaw from the tangent; the launch must agree.
      let head = 0;
      if (c.human && fin(c.head)) head = c.head;
      else { try { Tracks.sample(track, c.s, _smp); head = Math.atan2(_smp.t[0], _smp.t[2]); } catch { head = fin(c.head) ? c.head : 0; } }
      const spd = fin(c.speed) ? c.speed : 0;
      const vLat = fin(c.vLat) ? c.vLat : 0;
      const fx = Math.sin(head), fz = Math.cos(head);
      // +vLat is RIGHT of the heading: (-fz, fx) in world (x, z) — the same
      // basis as game.js's writeback. (fz, -fx), used here until 2026-10-04,
      // is the LEFT vector and launched every sliding car mirrored.
      const vWx = spd * fx - vLat * fz;
      const vWz = spd * fz + vLat * fx;
      // Deterministic seed for the launch kick — pure game state.
      const seed = (Math.imul(i + 1, 0x9E3779B1) ^ Math.imul((c.s | 0) + 1, 0x85EBCA6B)
                  ^ Math.imul(_seq + 1, 0xC2B2AE35) ^ (_tick + 1)) | 0;
      const r = rng32(seed);
      let vy = 0, rollX = 0, rollZ = 0;
      if (kind === "r2") {
        vy = clamp(1.5 + (sev || 0) * 0.08, 0, LAUNCH_VY_MAX);
        rollX = clamp((r() - 0.5) * 2 * (1 + (sev || 0) * 0.03), -ROLL_CLAMP, ROLL_CLAMP);
        rollZ = clamp((r() - 0.5) * 2 * (1 + (sev || 0) * 0.03), -ROLL_CLAMP, ROLL_CLAMP);
      } else {
        vy = clamp((r() - 0.5) * 0.6, -0.5, 0.8);
      }
      const yaw = clamp(-(fin(c.yawRateCur) ? c.yawRateCur : 0) + (r() - 0.5) * 1.5, -YAW_CLAMP, YAW_CLAMP);
      const lin = { x: fin(vWx) ? vWx : 0, y: vy, z: fin(vWz) ? vWz : 0 };
      const ang = { x: rollX, y: yaw, z: rollZ };
      let ok = false;
      try { ok = DebrisWorld.promoteCarDynamic(i, lin, ang); } catch { ok = false; }
      if (!ok) { _rejected.failedPromotion++; continue; }
      snap.set(i, snapOf(c));
      good.set(i, snapOf(c));
      settle.set(i, 0);
      _owned.add(i);
      c._incidentOwned = true;
      c.incidentInvalidLap = true;
      // Qualifying keeps the deletion even when the driver quits before crossing the line.
      if (onLapInvalidated) onLapInvalidated(c);
      promoted.push(i);
    }
    if (!promoted.length) return;
    _incidents.push({ kind, cars: promoted, tick0: _tick, seq: _seq, snap, good, raw: new Map(), turn: new Map(), settle, gen, elapsed: 0 });
    _seq++; _promoted += promoted.length; _lastKind = kind;
    Log.info("game", "IncidentSim start " + kind + " cars=" + promoted.length);
  }

  function postStep(dt) {
    _tick++;
    if (!_incidents.length) return;
    let worldOk = false, gen = -1;
    try { worldOk = DebrisWorld.active() && DebrisWorld.rapierReady(); gen = DebrisWorld.worldGen(); }
    catch { worldOk = false; }
    const stepBound = 6 + 240 * (fin(dt) ? Math.abs(dt) : FIXED_DT);

    // No per-tick copies (#12615): finishCar REPLACES inc.cars (filter) and
    // reset() replaces _incidents, so iterating the arrays held at loop entry
    // is the snapshot the old .slice() calls made; the length bound skips any
    // incident pushed mid-loop, as the copy did.
    const list = _incidents;
    for (let k = 0, n = list.length; k < n; k++) {
      const inc = list[k];
      if (!worldOk || gen !== inc.gen) {
        for (const i of inc.cars) handbackCar(inc, i, true);
        continue;
      }
      for (const i of inc.cars) {
        const c = G.cars && G.cars[i];
        if (!c) {
          demoteMirror(i);   // missing car: demote like handbackCar (#7399 row 19)
          finishCar(inc, i);
          continue;
        }
        if (RaceControl.isOut(c)) { handbackCar(inc, i, true); continue; }
        let /** @type {ReturnType<typeof DebrisWorld.carBodyPose> | null} */ pose = null;
        try { pose = DebrisWorld.carBodyPose(i); } catch { pose = null; }
        if (!pose || !fin(pose.x) || !fin(pose.z) || !fin(pose.qw)) { handbackCar(inc, i, true); continue; }
        // Candidate world position + heading from the 6-DoF body.
        const px = pose.x, pz = pose.z;
        const head = yawOf(pose);
        // The teleport test compares RAW with RAW: `good` holds the WALL-CLAMPED
        // c.px/pz, and the Rapier world has no barrier colliders, so a car
        // launched outward past wallAt would drift from it ~v_out*dt per tick
        // and trip "teleport" (anomaly handback, no RETAIN band) at ~0.5 s.
        const lg = inc.raw.get(i) || inc.snap.get(i);
        // Teleport / non-finite guard against the last validated raw pose.
        if (!fin(px) || !fin(pz) || !fin(head) ||
            (lg && (Math.abs(px - lg.px) > stepBound || Math.abs(pz - lg.pz) > stepBound))) {
          handbackCar(inc, i, true); continue;
        }
        // Resync (s, x) LOCALLY off the last s (never a global search — see
        // trackFrom): trackFrom pins the perpendicular foot within a few m of
        // c.s, so it can't snap onto the wrong leg of a hairpin.
        let tf = null;
        try { tf = hooks.trackFrom(px, pz, c.s); } catch { tf = null; }
        if (!tf || !fin(tf.s) || !fin(tf.x)) { handbackCar(inc, i, true); continue; }
        if (G.track && typeof Tracks !== "undefined" && Tracks.wallAt) {
          const lim = ContactGeometry.wallLimits(G.track, tf.s, tf.x, _boundary, _boundaryPost, c);
          if (fin(lim.r) && tf.x > lim.r) tf.x = lim.r;
          if (fin(lim.l) && tf.x < -lim.l) tf.x = -lim.l;
          if (fin(lim.laneMin) && lim.laneMin > 0 && tf.x * lim.side < lim.laneMin) tf.x = lim.laneMin * lim.side;
        }
        // INVERT the promote, do not approximate it. startIncident maps
        // (speed, vLat) into the world with `vWx = spd*fx - vLat*fz;
        // vWz = spd*fz + vLat*fx` — the rotation [[fx,-fz],[fz,fx]] (columns:
        // forward, RIGHT), whose inverse is its transpose. So projecting back
        // onto forward and RIGHT, against the body's NEW heading, returns
        // exactly what went in. hypot() is not that: it is unsigned, so a car
        // that spun came back driving FORWARD at the speed it was travelling
        // backwards, and it folded the lateral component into forward motion
        // while `vLat = 0` threw that component away twice over.
        const vWx = pose.vx || 0, vWz = pose.vz || 0;
        const fxh = Math.sin(head), fzh = Math.cos(head);
        const vFwd = vWx * fxh + vWz * fzh;     // signed: negative IS facing-backwards
        const vSide = vWz * fxh - vWx * fzh;    // V · RIGHT (-fz, fx): + = sliding right, the c.vLat convention
        const vHoriz = Math.hypot(vWx, vWz);    // magnitude only — the settle band below wants it
        let speed = fin(vFwd) ? vFwd : (lg && fin(lg.speed) ? lg.speed : 0);   // #10915
        // AN AI CAR MOVES ALONG THE ROAD (c.s += c.speed*dt), not its nose, so
        // its signed speed is the velocity ON THE TANGENT. Against the body's
        // heading, a rival spun 180 deg while still sliding forwards came back
        // at -20 m/s and reversed down the track into the pack behind. A human
        // keeps the body-relative sign: its c.head is the real heading.
        let road = NaN;   // the tangent's heading
        if (G.track) {
          try {
            Tracks.sample(G.track, tf.s, _smp);
            road = Math.atan2(_smp.t[0], _smp.t[2]);
            const vT = vWx * _smp.t[0] + vWz * _smp.t[2];
            if (!c.human && fin(vT)) speed = vT;
          } catch { /* keep the body-relative speed */ }
        }
        let wx = px, wz = pz;
        if (G.worldFromTrack) {
          try {
            const w = G.worldFromTrack(tf.s, tf.x);
            if (w && fin(w.x) && fin(w.z)) { wx = w.x; wz = w.z; }
          } catch { /* wx/wz keep the (px, pz) fallback set above */ }
        }
        // Human and AI share one branch: the seven fields (px/pz/head/s/x/speed/
        // vLat) are independent writes, and ds/_lapCross only read c.s before it
        // is reassigned below, so write order cannot matter.
        const L = (G.track && G.track.total) || 1;
        let ds = tf.s - c.s; ds = ((ds + L / 2) % L + L) % L - L / 2;
        if (fin(ds)) { c.prog += ds; _lapCross(c, ds, tf.s, L); }
        c.s = tf.s; c.x = tf.x; c.speed = speed;
        // Settle detection: sleeping OR both velocities below the settle bands.
        const slow = pose.sleeping || vHoriz < SETTLE_V;
        const settling = pose.sleeping ||
          (slow && Math.hypot(pose.wx || 0, pose.wy || 0, pose.wz || 0) < SETTLE_W);
        const windowUp = (inc.elapsed || 0) >= WINDOW_MAX_S;
        // The cars handbackCar would flip: a wreck still spinning on the spot keeps its own angle until the window is up.
        const back = c.human && (settling || (windowUp && slow)) && Math.cos(road - head) < 0 && upYOf(pose) >= INVERT_UP_Y;
        c.head = fin(road) ? faceRoad(inc, i, head, road, back, dt) : head;
        // The body is DRAWN at the tangent turned by yawVis (+ = nose right), and updateCar, its
        // other writer, skips an owned car: unwritten, a spinning wreck kept its entry angle (#16251).
        if (fin(road)) c.yawVis = wrapPi(road - c.head);
        c.px = wx; c.pz = wz; c.vLat = fin(vSide) ? vSide : 0;   // Rapier's, inverted — not a stale one, and not discarded
        // Advance the last-good snapshot to this validated pose.
        const gd = inc.good.get(i);
        if (gd) snapInto(gd, c); else inc.good.set(i, snapOf(c));
        const rw = inc.raw.get(i);
        if (rw) { rw.px = px; rw.pz = pz; rw.speed = speed; }
        else inc.raw.set(i, { px, pz, speed });
        let st = (inc.settle.get(i) || 0);
        st = settling ? st + (fin(dt) ? dt : FIXED_DT) : 0;
        inc.settle.set(i, st);
        // A half-finished turn holds the handback, for two settle holds at the very most.
        const turning = back && Math.abs(wrapPi(road - c.head)) > 1e-3 && (inc.elapsed || 0) < WINDOW_MAX_S + 2 * SETTLE_HOLD_S;
        if ((st >= SETTLE_HOLD_S || windowUp) && !turning) handbackCar(inc, i, false, pose);
      }
      inc.elapsed = (inc.elapsed || 0) + (fin(dt) ? dt : FIXED_DT);
    }
    // Compact in place: a fresh filtered array every tick was the last alloc.
    let w = 0;
    for (let k = 0; k < _incidents.length; k++) if (_incidents[k].cars.length) _incidents[w++] = _incidents[k];
    _incidents.length = w;
  }

  // updateCar's line-crossing block is skipped while Rapier owns a car, and
  // handback seeds _prevS = c.s, so a takeover that carries the car across
  // s=0 would lose the lap for good — HUD one short forever, c.finished a
  // whole lap late for a final-corner shunt. Count it here. Timing and PB
  // stay invalidated (incidentInvalidLap is set at promote); classification
  // must not be. Uses the same wrapped-ds crossing test as updateCar's.
  // The player's sector clock mirrors updateCar's crossing too: left at S3,
  // the new lap's first split was timed from a stale sectorStartT. The flag
  // is NOT cleared here or at handback, on purpose — updateCar early-outs an
  // owned car before `lapTime += dt`, so a lap begun under Rapier has a short
  // clock and can never be a PB/ghost; updateCar's own crossing clears it
  // once the player has driven a whole lap.
  function _lapCross(c, ds, newS, L) {
    const cross = RaceControl.lineTransition(c, c.s, newS, ds, L,
      G.lapsTarget, G.cars, G.raceT);
    if (!cross) return;
    if (hooks.onLineCross) hooks.onLineCross(c, cross, newS);
    else if (cross.direction > 0 && c.isPlayer) { G.sectorIdx = 0; G.sectorStartT = 0; }
  }

  // Handback faces a settled, backwards HUMAN up the road. Now that the body is drawn at c.head (#16251)
  // that flip would show as a snap, so it is turned in over the settle hold instead: an offset on the
  // body's yaw, rate-limited both ways, so no change of mind can jump either. Returns the heading to show.
  function faceRoad(inc, i, head, road, want, dt) {
    const off = inc.turn.get(i) || 0;
    if (!want && !off) return head;
    const step = TURN_W * (fin(dt) ? Math.abs(dt) : FIXED_DT);
    const next = off + clamp(wrapPi((want ? road - head : 0) - off), -step, step);
    inc.turn.set(i, next);
    return wrapPi(head + next);
  }

  function yawOf(pose) {
    const x = pose.qx, y = pose.qy, z = pose.qz, w = pose.qw;
    return Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));   // +z forward: world-z of the rotated body-z axis
  }
  function upYOf(pose) {
    const x = pose.qx, z = pose.qz;
    return 1 - 2 * (x * x + z * z);
  }

  // A rejected setBodyType leaves the car in the dynamic index. One retry in this
  // same world clears it and re-poses the kinematic mirror; a second rejection
  // keeps the entry so mirror sync still skips the dynamic body.
  function demoteMirror(i) {
    let ok = false;
    try { ok = DebrisWorld.demoteCarKinematic(i); } catch { ok = false; }
    if (ok === false) try { DebrisWorld.demoteCarKinematic(i); } catch { /* handback must complete; the index stays stranded */ }
  }

  function handbackCar(inc, i, anomaly, pose) {
    const c = G.cars && G.cars[i];
    demoteMirror(i);
    if (c) {
      if (anomaly) {
        // Degrade to bespoke: restore the last validated (or promote) state so
        // the car is exactly where a valid tick left it — never NaN / stranded.
        const lg = inc.good.get(i) || inc.snap.get(i);
        if (lg) {
          if (fin(lg.px)) c.px = lg.px;
          if (fin(lg.pz)) c.pz = lg.pz;
          if (fin(lg.head)) c.head = lg.head;
          if (fin(lg.s)) c.s = lg.s;
          if (fin(lg.x)) c.x = lg.x;
          // lg.speed is Rapier's SIGNED roll: floor it as the settled handback
          // does, never raw (#2167) — an AI moves on s, so it never reverses.
          if (fin(lg.speed)) c.speed = Math.max(c.human ? REVERSE_MAX : 0, lg.speed);
          c.vLat = 0; c.yawRateCur = 0;
        }
        _fallbacks++;
      } else {
        const snap = inc.snap.get(i);
        const inV = snap && fin(snap.speed) ? Math.abs(snap.speed) : 0;
        const inverted = pose ? upYOf(pose) < INVERT_UP_Y : false;
        if (inverted) {
          // rescuePlayer begins with release(c): leave the takeover FIRST or it re-enters handbackCar (a 2nd demote, a spurious fallback).
          if (c.human && G.rescuePlayer) { finishCar(inc, i); try { G.rescuePlayer(c); } catch { /* handback must complete regardless */ } }
          else rescueAI(c);
        } else {
          try {
            if (G.worldFromTrack && fin(c.s) && fin(c.x)) {
              const w = G.worldFromTrack(c.s, c.x);
              if (w && fin(w.x) && fin(w.z)) { c.px = w.x; c.pz = w.z; }
            }
          } catch { /* c.px/pz keep their prior value */ }
          // NEVER HAND A CAR BACK RACING BACKWARDS. The RETAIN band is a
          // FORWARD relaunch: a floor of 0.43× entry speed exists so an upright
          // landing from a dead stop does not instantly trip rescue. It used to
          // keep the sign of the settled roll — a wreck at rest with a slight
          // backward drift (|v| < SETTLE_V, either sign) came back at −0.43×
          // inV (−30 m/s after a 70 m/s hit), and REVERSE_MAX only clamps the
          // brake branch in game.js, so it reversed into traffic for seconds.
          //   - Settled, or moving forward: relaunch FORWARD in the band. A
          //     settled HUMAN facing back up the road is turned to face it.
          //   - Still genuinely rolling backwards when the window closed: a HUMAN
          //     keeps the sign, at the reverse crawl at most. An AI floors at 0
          //     (it moves on s — the same floor as the anomaly handback).
          // An AI car's direction is the ROAD's (it integrates s += speed·dt;
          // its heading is not its direction of travel), so its signed speed
          // is the body velocity projected on the tangent, not on its yaw.
          let tX = NaN, tZ = NaN;
          try {
            Tracks.sample(G.track, c.s, _smp);
            const t = _smp.t;
            if (t) { const tl = Math.hypot(t[0], t[2]) || 1; tX = t[0] / tl; tZ = t[2] / tl; }
          } catch { /* no tangent: fall back to the body's own heading below */ }
          const haveT = fin(tX) && fin(tZ);
          const pvx = pose && fin(pose.vx) ? pose.vx : 0, pvz = pose && fin(pose.vz) ? pose.vz : 0;
          const settled = !pose || !!pose.sleeping || Math.hypot(pvx, pvz) < SETTLE_V;
          let v = fin(c.speed) ? c.speed : 0;
          if (!c.human && haveT && pose) v = pvx * tX + pvz * tZ;
          if (settled || v >= 0) {
            if (c.human && settled && haveT && fin(c.head) && Math.sin(c.head) * tX + Math.cos(c.head) * tZ < 0) c.head = Math.atan2(tX, tZ);
            let outV = v > 0 ? v : 0;
            if (inV > 0) outV = clamp(outV || inV * RETAIN_FLOOR, inV * RETAIN_FLOOR, inV * RETAIN_MAX);
            c.speed = fin(outV) ? outV : inV * RETAIN_FLOOR;
          } else {
            c.speed = Math.max(c.human ? REVERSE_MAX : 0, v);
          }
          c.vLat = 0; c.yawRateCur = 0;
          c.wasOnWall = false; c.rescueT = 0;
        }
        _handbacks++;
      }
      if (fin(c.s)) c._prevS = c.s;
    }
    Log.info("game", "IncidentSim end idx=" + i + (anomaly ? " anomaly" : ""));
    finishCar(inc, i);
  }

  function rescueAI(c) {
    const track = G.track; if (!track || !c) return;
    try {
      Tracks.sample(track, c.s, _smp);
      c.x = clamp(c.x || 0, -(_smp.hw - 1.5), _smp.hw - 1.5);
      // Pace-scaled restore floor, capped at vTop() — the exact sibling of the
      // rescue floors in game.js; a bare 14 was 39% of top speed at pace 0.5
      // and effectively top speed at pace 0.2.
      c.speed = Math.min(G.vTop(), Math.max(fin(c.speed) ? c.speed : 0, 14 * paceK()));
      c.head = Math.atan2(_smp.t[0], _smp.t[2]);
      if (G.worldFromTrack) {
        const w = G.worldFromTrack(c.s, c.x);
        if (w) { c.px = w.x; c.pz = w.z; }
      }
      c.vLat = 0; c.yawRateCur = 0; c.offT = 0; c.stuckT = 0; c.rescueT = 0;
    } catch { /* last-resort rescue must never throw back into handbackCar */ }
  }

  function finishCar(inc, i) {
    _owned.delete(i);
    const c = G.cars && G.cars[i];
    if (c) c._incidentOwned = false;
    inc.cars = inc.cars.filter((k) => k !== i);
    inc.snap.delete(i); inc.good.delete(i); inc.raw.delete(i); inc.turn.delete(i); inc.settle.delete(i);
  }

  function forceLaunch() { _forced = 1; return status(); }

  function status() {
    return {
      r2Airborne: _r2, r3Contact: _r3, c1Pileup: _c1,
      active: active(),
      owned: _owned.size,
      incidents: _incidents.map((inc) => ({ kind: inc.kind, cars: inc.cars.slice(),
                                            ticks: _tick - inc.tick0, seq: inc.seq })),
      count: _incidents.length,
      lastKind: _lastKind,
      promoted: _promoted, handbacks: _handbacks, fallbacks: _fallbacks,
      seq: _seq, stepped: _tick,
      rejected: { ..._rejected },
    };
  }

  return { create, owns, active, notifyWall, notifyCar, preStep, postStep, status,
           setFlags, reset, forceLaunch, release, yawOf };
})();
Object.freeze(IncidentSim);

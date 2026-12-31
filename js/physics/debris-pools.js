/* Apex 26 — DebrisPools: the Rapier debris side-world's pools (impact shards, A2 marbles, A3 cones, B2 barrier panels),
   their spawn / cull / wake helpers, the solved-force drain, the B1 hazard and B3 marble-grip queries and the draw.
   LAZY_DEBRIS (#8255): DebrisWorld._load ensures it beside the Rapier import, so a player with debris off never
   evaluates it, and a failed load leaves debris off exactly as a Rapier failure does. DebrisWorld
   (js/physics/debris-world.js) keeps the load, the world, the car mirrors and the incident takeover; create(W) gets a
   façade over its closure state (world, tick, floor, Group B flags, caps). Every body here is created in a fixed
   order and seeded from game state: never wall clock, never Math.random. */
const DebrisPools = (function () {
"use strict";

// ── tuning ──────────────────────────────────────────────────────────────────
const WALL_SEV_MIN = 3;      // severity gate for wall scrapes (see wallImpact)
const CAR_SEV_MIN = 3;       // closing speed (m/s, pace-normalised: paceSev) gate for car-car contacts
// Both gates read on the pace scale (PhysicsConsts.paceSev, shared with collide.js sevV): a
// default-pace hit scores what it always did, and the same shunt scores the same at any
// OVERALL SPEED (#6546 P7). A bare VM G with no pace reads the anchor (identity).
const REST_DESPAWN_S = 4;    // seconds asleep before a shard returns to the pool
const FAR_DESPAWN_M = 250;   // despawn beyond this distance from the player
// A1 real-force tuning
const FORCE_SEV_SCALE = 500; // N per +1 severity when a real hit overrides a hint
const SPALL_MIN = 600;       // N — a mirror ploughing a dynamic body this hard spalls
const SPALL_COOL_S = 0.4;    // min seconds between spall bursts per car
// A2 marble tuning
const MARBLE_REST_DESPAWN_S = 6;   // was 12 — shorter rest so idle step() fires more often
const MARBLE_MIN_SPEED = 8;        // m/s — no marbles when crawling
const MARBLE_LOCK_GATE = 0.90;     // axFrac ≥ this = braking lock-up
const MARBLE_SLIP_GATE = 0.09;     // rad — |slip| ≥ this = a real slide
const MARBLE_REF_SCALE = 0.025;    // marble mesh reference half-extent (draw scaling)
const MARBLE_FAR_DESPAWN_M = 180;  // tighter than FAR_DESPAWN_M — cosmetic grit only
// A3 furniture tuning
const FURN_WAKE_M = 14;      // wake radius (m): arc for cones, XZ for live debris/marbles/panels
const CONE_HX = 0.13, CONE_HY = 0.22, CONE_HZ = 0.13;  // cone body half-extents
// B1 hazard-query tuning (settled bodies ON the racing surface)
const HAZARD_Y_TOL = 1.6;      // m — ignore bodies this far above/below the road (airborne / sunk)
const FURN_DISTURB_M = 1.2;    // m — a cone counts as a hazard only once knocked this far from home
// B2 breakable-barrier tuning
const PANEL_CAP = 10;          // max concurrent promoted panels (bounded body budget)
const PANEL_LAT = 0.12, PANEL_HY = 0.5, PANEL_LEN = 0.75;
const PANEL_MASS = 12;         // kg-ish — heavy enough to look solid, light enough to scatter
const PANEL_BREAK = 1400;      // N — solved contact force on a panel that snaps its joint
const PANEL_REST_DESPAWN_S = 6;// broken panel asleep this long → freed back
// An UNBROKEN panel is untouched for this long → freed back. Without it a
// promoted panel that never breaks is freed by NOTHING (the broken path is the
// only other `live = false`), so every hard hit short of PANEL_BREAK leaks a
// body pair and ten of those retire breakable barriers for the session. Longer than the broken timer
// because this one is armed and waiting for a second hit, not litter — but it
// still has to expire, since `far` alone never fires for a car that stays put.
// Freeing one is invisible: it is joint-pinned at its home, geometrically the
// static barrier it replaced, and never a collision surface for the car.
const PANEL_IDLE_DESPAWN_S = 20;
const PANEL_SEV_MIN = 8;       // only genuinely hard wall hits promote panels (gentle scrapes don't)
// B3 marble-grip tuning (subtle — a few % over a settled marble cluster)
const MARBLE_GRIP_R = 2.6;     // m — radius around the player that counts settled marbles
const MARBLE_GRIP_PER = 0.010; // grip loss per settled marble in range (1%)
const MARBLE_GRIP_MIN = 0.93;  // floor: never more than a 7% cornering-grip cut

// Deterministic PRNG (mulberry32) — every stream is seeded from game state (js/core/mat4.js).
const rng32 = M4.rng32;

// W: DebrisWorld's state façade (live getters over its closure lets; see W in debris-world.js).
function create(W) {
const G = W.G;   // game.js ctx: set by DebrisWorld.create before anything asks for the pools
function paceSev(v) {
  const PC = PhysicsConsts;
  return PC.paceSev(v, G && G.pace ? G.pace.k : PC.SEV_PACE_REF);
}

let _slots = [];         // fixed debris pool: { body, live, scale, restT, spawnTick, sourceCars }
let _cap = 0;            // pool size for the CURRENT world (48 desktop / 16 mobile tier)
const _queue = [];       // impacts queued by the game-side hooks, consumed next step
// ── deterministic counters (reset() zeroes them for repeatable episodes) ────
let _seq = 0;            // debris spawn sequence number
let _spawnedTotal = 0;
let _lastImpact = null;  // { kind, carIdx, sev, tick, spawned } — for tests

let _furnHandles = null; // Set: A3 furniture collider handles
let _carForce = [];      // per-car real force accumulated this tick (mirror↔dynamic)
let _spallCool = [];     // per-car spall-burst cooldown (s), decremented each tick
const _forceBuf = [];    // scratch: drained contact-force events, sorted deterministically
const _forcePool = [];   // pooled {h1,h2,lo,hi,f} entries — drainForces never allocs per event
let _lastForce = 0;      // max real force magnitude seen last tick (status)

// ── A2: marbles (separate seeded sub-pool, cosmetic only — never touches grip) ─
let _marbles = [];       // fixed pool: { body, live, restT, spawnTick, scale }
let _marbleCap = 0;
let _marbleRoll = 0;     // hot tyreMarble calls (the roll seed)

// ── A3: clippable near-apex cones (dynamic, punted one-way by kinematic mirrors) ─
let _furn = [];          // dynamic cone bodies for the CURRENT world: { body, s, x, home }
let _furnBuilt = false;  // furniture built into the current world?

// ── B2: breakable / knocked-back barrier panels (the scheme: debris-world.js header of _breakBarriers) ─
let _panels = [];        // promoted panels: { body, anchor, joint, home, live, broken, force, restT, s, side }
let _panelHandles = null;// Map: panel collider handle → index into _panels (force attribution)
let _panelSeq = 0;       // deterministic promotion sequence
let _panelsBroken = 0;   // cumulative panels that broke free (status/tests)

const _smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };  // sample scratch
const _bankScratch = { dy: 0, roll: 0 };  // marble grip and bankDy (panels, the car mirrors)
const _v = { x: 0, y: 0, z: 0 };     // reused vector for pose writes
const _q = { x: 0, y: 0, z: 0, w: 1 };
const _hinted = new Set();           // mirror indices hinted this tick (A1 spall dedup)

// ── world lifecycle (DebrisWorld.buildWorld / destroyWorld / reset call these) ─
// The pool part of buildWorld: created AFTER the road and the car mirrors, in a
// fixed order (shards, marbles, cones) — that order is the determinism contract.
function build(track, cars) {
  const world = W.world, RAPIER = W.RAPIER;
  _furnHandles = new Set();
  _panelHandles = new Map();   // B2 — panel collider handle → _panels index
  _panels = [];                // promoted panels are per-world (rebuilt on track/field change)
  _carForce = new Array(cars.length).fill(0);
  _spallCool = new Array(cars.length).fill(0);
  _cap = W.capFor();
  _slots = [];
  for (let i = 0; i < _cap; i++) {
    const r = rng32(0x5EED + i * 7919);
    const hx = 0.03 + r() * 0.095, hy = 0.015 + r() * 0.045, hz = 0.03 + r() * 0.095;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic());
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setMass(0.4 + r() * 1.6).setFriction(0.7).setRestitution(0.3),
      body);
    body.setEnabled(false);
    // scale maps the shared ~0.2 m shard mesh onto this slot's collider size.
    // `s` is the arc the shard was thrown from, stamped on spawn — the hazard
    // query's projection hint (see projectHazard). Nothing else reads it, so it
    // is safe to be approximate; it is a search seed, never a position.
    _slots.push({ body, live: false, scale: (hx + hz) * 5.0, restT: 0, spawnTick: 0, s: 0, sourceCars: null, restPose: null });
  }
  // A2: marble sub-pool — created AFTER the debris pool (fixed insertion order →
  // determinism). Tiny high-friction, low-restitution cuboids: they settle and
  // linger off-line. One bounded read-back: settled marbles near the player
  // shave grip through marbleGrip() below (floored at MARBLE_GRIP_MIN, B3;
  // off with `apex26.marbleGrip` = "0"); nothing else in the sim reads them.
  // They are road state, never curvature (docs/PHYSICS.md §Curvature channels).
  _marbleCap = W.marbleCapFor();
  _marbles = [];
  for (let i = 0; i < _marbleCap; i++) {
    const r = rng32(0x3A7B + i * 104729);
    const h = 0.018 + r() * 0.028;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic());
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(h, h * 0.7, h)
        .setMass(0.05 + r() * 0.08).setFriction(1.1).setRestitution(0.05),
      body);
    body.setEnabled(false);
    _marbles.push({ body, live: false, restT: 0, spawnTick: 0, scale: h / MARBLE_REF_SCALE, restPose: null });
  }
  // A3: near-apex cones — created AFTER the marble pool (fixed order). Dynamic
  // bodies that settle on the road trimesh from t=0 (deterministic, no RNG) and
  // sleep; a kinematic mirror punts them one-way (never pushes the car back).
  _furn = [];
  _furnBuilt = false;
  const furnList = W.furnList;
  if (furnList && W.furnTrack === ((track && track.def && track.def.id) || null)) {
    for (let i = 0; i < furnList.length; i++) {
      const f = furnList[i];
      Tracks.sample(track, f.s, _smp);
      const rl = Math.hypot(_smp.r[0], _smp.r[2]) || 1;
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic());
      const col = world.createCollider(
        RAPIER.ColliderDesc.cuboid(CONE_HX, CONE_HY, CONE_HZ)
          .setMass(1.2).setFriction(0.9).setRestitution(0.1),
        body);
      col.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
      col.setContactForceEventThreshold(W.FORCE_MIN);
      _furnHandles.add(col.handle);
      _v.x = _smp.p[0] + _smp.r[0] / rl * f.x;
      _v.y = _smp.p[1] + bankDy(track, f.s, f.x) + CONE_HY + 0.02;
      _v.z = _smp.p[2] + _smp.r[2] / rl * f.x;
      body.setTranslation(_v, true);
      _furn.push({ body, s: f.s, x: f.x, home: { x: _v.x, y: _v.y, z: _v.z } });
    }
    _furnBuilt = _furn.length > 0;
  }
}
// Every pooled body dies with the world.
function drop() {
  _slots = []; _queue.length = 0; _furnHandles = null;
  _marbles = []; _marbleCap = 0; _furn = []; _furnBuilt = false;
  _furnSortedFor = null; _furnSortedN = -1; _furnS = new Float64Array(0);   // release the dropped world's cones (#12613 row 2)
  _carForce = []; _spallCool = []; _forceBuf.length = 0; _forcePool.length = 0; _lastForce = 0;
  _panels = []; _panelHandles = null;   // B2 — bodies die with the world
}
// The pools' half of DebrisWorld.reset(): the deterministic counters.
function reset() {
  _seq = 0; _spawnedTotal = 0; _lastImpact = null;
  _marbleRoll = 0; _furnBuilt = false; _lastForce = 0;
  _panelSeq = 0; _panelsBroken = 0;   // B2 counters (bodies torn down in drop)
}

// ── game-side hooks (called from game.js, both guarded by active()) ─────────

// vIn: lateral speed into the wall (m/s) = this step's overrun / dt (#8343 row 1). It was
// overrun*60, which matched only at 60 Hz; the 60 Hz number is unchanged.
function wallImpact(c, side, vIn) {
  const sev = paceSev(vIn + Math.abs(c.speed || 0) * 0.15);   // both terms grow with ground speed
  if (sev < WALL_SEV_MIN) return;
  const mi = G.cars ? G.cars.indexOf(c) : -1;
  _queue.push({ kind: "wall", s: c.s, x: c.x, side, sev,
                speed: Math.abs(c.speed || 0), carIdx: c.num | 0, mi,
                sourceCars: mi >= 0 ? [mi] : null });
}

function carImpact(a, b, closing) {
  const relV = paceSev(closing);
  if (!(relV >= CAR_SEV_MIN)) return;
  const ai = G.cars ? G.cars.indexOf(a) : -1;
  const bi = G.cars ? G.cars.indexOf(b) : -1;
  const sourceCars = [];
  if (ai >= 0) sourceCars.push(ai);
  if (bi >= 0 && bi !== ai) sourceCars.push(bi);
  _queue.push({ kind: "car", s: b.s, x: (a.x + b.x) * 0.5, side: a.x >= b.x ? 1 : -1,
                sev: relV, speed: Math.abs(b.speed || 0), carIdx: (a.num | 0) + (b.num | 0),
                sourceCars: sourceCars.length ? sourceCars : null });
}

// B2 game-side hook — called at the barrier clamp site (game.js wallImpact site)
// on the FIRST pinned frame of a HARD hit. Promotes a bounded set of BARRIER
// panels near the impact to Rapier DYNAMIC bodies, each pinned to a FIXED
// backbone anchor by a fixed ImpulseJoint. The kinematic car mirror punts them
// (one-way); the joint snaps in step() once the solved contact force clears
// PANEL_BREAK. READ-ONLY w.r.t. the car: this NEVER moves the player — the
// bespoke xPinned clamp at the ORIGINAL line is untouched, and broken panels are
// never a collision surface for the car. Deterministic (driven by the
// deterministic clamp site; kicks seeded from game state).
function promoteBarrier(c, side, sev) {
  const world = W.world, RAPIER = W.RAPIER;
  if (!W.breakBarriers || !world || !c) return 0;
  if ((sev || 0) < PANEL_SEV_MIN) return 0;   // only hard hits knock barriers loose
  const track = G.track;
  if (!track) return 0;
  if (_panels.length >= PANEL_CAP) return 0;
  const room = PANEL_CAP - _panels.length;
  const n = Math.max(1, Math.min(room, 2 + Math.floor((sev || 0) * 0.12)));
  const s0 = _wrapTrackS(track, c.s);
  let made = 0;
  for (let i = 0; i < n; i++) {
    const so = _wrapTrackS(track, s0 + (i - (n - 1) / 2) * (PANEL_LEN * 2.1));   // spaced along the wall line
    if (_panelNear(so, side)) continue;   // a second hit here reuses the live panel (#10144 m2)
    Tracks.sample(track, so, _smp);
    const rl = Math.hypot(_smp.r[0], _smp.r[2]) || 1;
    const rx = _smp.r[0] / rl, rz = _smp.r[2] / rl;
    const lat = Tracks.wallAt(track, so, side) * side;      // signed barrier-line offset
    const wx = _smp.p[0] + rx * lat;
    const wy = _smp.p[1] + bankDy(track, so, lat) + PANEL_HY;   // on the road at the wall line, bank included (#11946 B3)
    const wz = _smp.p[2] + rz * lat;
    const yaw = Math.atan2(_smp.t[0], _smp.t[2]);            // face along the track
    const rq = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
    // Fixed backbone anchor + dynamic panel body, co-located at the panel home.
    const anchor = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(wx, wy, wz).setRotation(rq));
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(wx, wy, wz).setRotation(rq));
    const col = world.createCollider(
      RAPIER.ColliderDesc.cuboid(PANEL_LAT, PANEL_HY, PANEL_LEN)
        .setMass(PANEL_MASS).setFriction(0.7).setRestitution(0.1), body);
    col.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
    col.setContactForceEventThreshold(W.FORCE_MIN);
    const jd = RAPIER.JointData.fixed(
      { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 },
      { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
    const joint = world.createImpulseJoint(jd, anchor, body, true);
    _panelHandles.set(col.handle, _panels.length);
    _panels.push({ body, anchor, joint, home: { x: wx, y: wy, z: wz },
                   live: true, broken: false, force: 0, restT: 0, s: so, side });
    made++;
  }
  if (made) _panelSeq++;
  return made;
}

// The bank lift (m) at lateral x: Tracks.sample's p[1] is the centreline, not the road under a body on banked road.
// 0 on flat road (banking() is null). Also DebrisWorld's mirror pose: this module is lazy, off the eager wall (#11946 B3).
function bankDy(track, s, x) {
  const b = Tracks.banking ? Tracks.banking(track, s, x, _bankScratch) : null;
  return b ? b.dy : 0;
}

// Arc metres s on a loop; L <= 0 leaves s unchanged (tests / missing total).
function _wrapTrackS(track, s) {
  const L = track && track.total;
  if (!(L > 0)) return s;
  let v = s % L;
  if (v < 0) v += L;
  return v < L ? v : 0;
}

// Shortest arc distance between two s values on a lap of length L.
function _arcDist(a, b, L) {
  if (!(L > 0)) return Math.abs(a - b);
  let d = Math.abs(a - b) % L;
  return Math.min(d, L - d);
}

// A live, still-jointed panel on this side already stands within PANEL_LEN*2 of so.
function _panelNear(so, side) {
  const track = G.track;
  const L = track && track.total;
  const sow = _wrapTrackS(track, so);
  for (let i = 0; i < _panels.length; i++) {
    const p = _panels[i];
    if (p.live && !p.broken && p.side === side && _arcDist(p.s, sow, L) < PANEL_LEN * 2) return true;
  }
  return false;
}

function burst(n, sev) {
  const p = G.player;
  if (!p) return 0;
  const k = Math.max(1, n | 0);
  for (let i = 0; i < k; i++) {
    _queue.push({ kind: "burst", s: p.s, x: p.x, side: (i & 1) ? 1 : -1,
                  sev: sev || 8, speed: Math.abs(p.speed || 0), carIdx: i });
  }
  return k;
}

// The first value rng32(seed) would return (mulberry32, js/core/mat4.js), without
// allocating its closure. Must stay bit-identical to rng32(seed)() — the
// determinism pin in debris-step-skip.test.mjs compares the two.
function _firstDraw(seed) {
  const a = ((seed | 0) + 0x6D2B79F5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
// A2 game-side hook (called near the combined-slip block for player + AI). m =
// { lock: axFrac 0..1, slip: max |slip angle| rad, speed: m/s }. Emits a marble
// only under real lock-up / slide, rate-limited by a seeded stream (NO
// Date.now/Math.random). COSMETIC ONLY — reads game state, spawns from the car's
// (s,x) READ-ONLY, never touches grip / px / pz / head / (s,x).
function tyreMarble(c, m) {
  if (!W.world || !_marbles.length || !c || !m) return;
  if ((m.speed || 0) < MARBLE_MIN_SPEED) return;
  const hot = (m.lock || 0) >= MARBLE_LOCK_GATE || (m.slip || 0) >= MARBLE_SLIP_GATE;
  if (!hot) return;
  const ci = G.cars ? G.cars.indexOf(c) : 0;
  // W.tick stalls between stepped ticks; _marbleRoll moves every call (#7088 F10).
  const seed = (Math.imul(W.tick + 1, 0x9E3779B1) ^ Math.imul(ci + 1, 0x85EBCA6B)
              ^ Math.imul(++_marbleRoll, 0xC2B2AE35)
              ^ (Math.floor((m.slip || 0) * 997) | 0)) | 0;
  if (_firstDraw(seed) > 0.25) return;    // rate-limit: 75 % of hot calls stop here, no closure (#13061 D3)
  const r = rng32(seed);
  r();                                    // replay the gate draw: spawnMarble sees the same stream as before
  spawnMarble(c, m, r);
}

// ── spawn ───────────────────────────────────────────────────────────────────
function acquirePoolSlot(pool) {
  let oldest = null;
  for (const s of pool) {
    if (!s.live) return s;
    if (!oldest || s.spawnTick < oldest.spawnTick) oldest = s;   // recycle oldest
  }
  return oldest;
}

function spawnMarble(c, m, r) {
  const track = G.track;
  if (!track) return;
  Tracks.sample(track, c.s, _smp);
  const rl = Math.hypot(_smp.r[0], _smp.r[2]) || 1;
  const rx = _smp.r[0] / rl, rz = _smp.r[2] / rl;               // track right (planar)
  const tl = Math.hypot(_smp.t[0], _smp.t[2]) || 1;
  const fx = _smp.t[0] / tl, fz = _smp.t[2] / tl;               // track forward (planar)
  const side = (r() < 0.5) ? 1 : -1;
  const lat = c.x + side * (0.5 + r() * 0.4);                   // just off the tyre
  const back = -(1.0 + r() * 2.0);                             // shed behind the car
  const slot = acquirePoolSlot(_marbles);
  if (!slot) return;
  const b = slot.body;
  b.setEnabled(true);
  _v.x = _smp.p[0] + rx * lat + fx * back;
  _v.y = _smp.p[1] + bankDy(track, c.s, lat) + 0.12;
  _v.z = _smp.p[2] + rz * lat + fz * back;
  b.setTranslation(_v, true);
  const vf = (m.speed || 0) * (0.02 + r() * 0.05);             // tiny forward carry
  const vs = side * (0.3 + r() * 0.6);                        // low outward flick
  _v.x = fx * vf + rx * vs; _v.y = 0.4 + r() * 0.6; _v.z = fz * vf + rz * vs;
  b.setLinvel(_v, true);
  _v.x = (r() - 0.5) * 12; _v.y = (r() - 0.5) * 12; _v.z = (r() - 0.5) * 12;
  b.setAngvel(_v, true);
  _q.x = 0; _q.y = 0; _q.z = 0; _q.w = 1;
  b.setRotation(_q, true);
  slot.live = true; slot.restT = 0; slot.spawnTick = W.tick; slot.restPose = null;
  W.posed();   // tyreMarble may re-seat a slot before the next world solve
}

function spawnImpact(imp, track) {
  const tick = W.tick;
  Tracks.sample(track, imp.s, _smp);
  const rl = Math.hypot(_smp.r[0], _smp.r[2]) || 1;
  const rx = _smp.r[0] / rl, rz = _smp.r[2] / rl;              // track right (planar)
  const tl = Math.hypot(_smp.t[0], _smp.t[2]) || 1;
  const fx = _smp.t[0] / tl, fz = _smp.t[2] / tl;              // track forward (planar)
  const cx = _smp.p[0] + rx * imp.x, cz = _smp.p[2] + rz * imp.x;
  const cy = _smp.p[1] + 0.35;
  if (imp.kind !== "burst" && imp.mi != null && imp.mi >= 0 &&
      imp.mi < _carForce.length && _carForce[imp.mi] > 0) {
    const fsev = _carForce[imp.mi] / FORCE_SEV_SCALE;
    if (fsev > imp.sev) imp.sev = fsev;
  }
  const n = Math.max(2, Math.min(8, 2 + Math.floor(imp.sev * 0.5)));
  // Seed the shard scatter from game state only: tick counter, spawn sequence,
  // car index — never wall clock, never Math.random.
  const r = rng32((Math.imul(tick, 0x9E3779B1) ^ Math.imul(_seq + 1, 0x85EBCA6B) ^ Math.imul(imp.carIdx + 1, 0xC2B2AE35)) | 0);
  let spawned = 0;   // the pool can run dry (cap 0): report the bodies placed, not the ask (#12613 row 3)
  for (let i = 0; i < n; i++) {
    const slot = acquirePoolSlot(_slots);
    if (!slot) break;
    const b = slot.body;
    b.setEnabled(true);
    const along = (r() - 0.5) * 3.0;                            // scatter along the car
    // Three draws in this order: the seeded stream is pinned. X and Z scatter apart, so the lateral is their projection.
    const outX = imp.side * (0.4 + r() * 0.5), up = r() * 0.5, outZ = imp.side * (0.4 + r() * 0.5);
    _v.x = cx + fx * along + rx * outX;
    _v.y = cy + bankDy(track, imp.s, imp.x + rx * rx * outX + rz * rz * outZ) + up;
    _v.z = cz + fz * along + rz * outZ;
    b.setTranslation(_v, true);
    const vf = imp.speed * (0.25 + r() * 0.3);
    const vs = -imp.side * (1.5 + r() * 2.5) * Math.min(1, imp.sev / 10);
    _v.x = fx * vf + rx * vs; _v.y = 1.5 + r() * 2.5; _v.z = fz * vf + rz * vs;
    b.setLinvel(_v, true);
    _v.x = (r() - 0.5) * 20; _v.y = (r() - 0.5) * 20; _v.z = (r() - 0.5) * 20;
    b.setAngvel(_v, true);
    _q.x = 0; _q.y = 0; _q.z = 0; _q.w = 1;
    b.setRotation(_q, true);
    slot.live = true; slot.restT = 0; slot.spawnTick = tick; slot.restPose = null;
    slot.s = imp.s;              // hazard-projection hint only (see projectHazard)
    // Race control distinguishes one car shedding many shards from a pile-up.
    // Copy this tiny list because the queued impact is discarded after spawn.
    slot.sourceCars = imp.sourceCars ? imp.sourceCars.slice() : null;
    _seq++; _spawnedTotal++; spawned++;
  }
  _lastImpact = { kind: imp.kind, carIdx: imp.carIdx, sev: +imp.sev.toFixed(2), tick, spawned };
}

function _anyLive(pool) {
  for (let i = 0; i < pool.length; i++) if (pool[i].live) return true;
  return false;
}
function _anyAwake(pool) {
  for (let i = 0; i < pool.length; i++) {
    const s = pool[i];
    if (s.live && s.body && !s.body.isSleeping()) return true;
  }
  return false;
}
// Cone arcs, sorted once per furniture list (#3109): the gate asks "is ANY car
// within FURN_WAKE_M of ANY cone", so per car only the two cones bracketing its
// arc (closest |d|) and the two extremes (closest L - d) can decide it — the
// same expressions as the cones × cars scan it replaces, so the same verdict.
let _furnSortedFor = null, _furnSortedN = -1, _furnS = new Float64Array(0);
function _furnArcs() {
  if (_furnSortedFor !== _furn || _furnSortedN !== _furn.length) {
    // A NaN arc compares false either way: it never woke the scan, so drop it.
    _furnS = Float64Array.from(_furn.map((f) => +f.s).filter((v) => v === v)).sort();
    _furnSortedFor = _furn; _furnSortedN = _furn.length;
  }
  return _furnS;
}
function _nearArc(cs, fs, L) {
  let d = Math.abs(cs - fs);
  if (L) d = Math.min(d, L - d);
  return d < FURN_WAKE_M;
}
function _carNearFurn(track, cars) {
  if (!_furn.length) return false;
  const L = (track && track.total) || 0;
  const arcs = _furnArcs(), n = arcs.length;
  if (!n) return false;
  for (let i = 0; i < cars.length; i++) {
    const cs = cars[i].s || 0;
    let lo = 0, hi = n;   // first arc >= cs
    while (lo < hi) { const mid = (lo + hi) >> 1; if (arcs[mid] < cs) lo = mid + 1; else hi = mid; }
    if ((lo < n && _nearArc(cs, arcs[lo], L)) || (lo > 0 && _nearArc(cs, arcs[lo - 1], L))) return true;
    if (L && (_nearArc(cs, arcs[0], L) || _nearArc(cs, arcs[n - 1], L))) return true;
  }
  return false;
}
const _psOut = { have: false, px: 0, pz: 0 };   // consumed synchronously each step
function _playerSample(track) {
  const p = G.player;
  if (!p) { _psOut.have = false; _psOut.px = 0; _psOut.pz = 0; return _psOut; }
  _psOut.have = true;
  if (p.px != null) { _psOut.px = p.px; _psOut.pz = p.pz; return _psOut; }
  Tracks.sample(track, p.s, _smp);
  _psOut.px = _smp.p[0]; _psOut.pz = _smp.p[2];
  return _psOut;
}
// A sleeping body does not move until a solve wakes it or a spawn re-seats its
// slot (both clear restPose), so its translation is read across WASM once per
// nap rather than twice per step (#3109).
function _restPose(s) {
  if (!s.restPose) { const t = s.body.translation(); s.restPose = { x: t.x, y: t.y, z: t.z }; }
  return s.restPose;
}
// Shared by the WASM path and the asleep-skip path so despawn stays bit-identical.
function _ageAndCullPool(pool, dt, px, pz, havePlayer, restLimit, farM) {
  const far2 = farM * farM, floorY = W.floorY;
  for (let i = 0; i < pool.length; i++) {
    const s = pool[i];
    if (!s.live) continue;
    const b = s.body;
    const asleep = b.isSleeping();
    if (asleep) { s.restT += dt; } else { s.restT = 0; }
    // The world is the road ribbon alone: a shard thrown off it free-falls, never
    // sleeps and is never "far" from a player standing above it, so it held a
    // pool slot and kept the asleep-skip off. Below the floor it is gone.
    const t = asleep ? _restPose(s) : b.translation();
    if (!asleep) s.restPose = null;
    let far = t.y < floorY;
    if (havePlayer) {
      const dx = t.x - px, dz = t.z - pz;
      far = far || dx * dx + dz * dz > far2;
    }
    if (s.restT > restLimit || far) { b.setEnabled(false); s.live = false; }
  }
}
let _cnx = new Float64Array(0), _cnz = new Float64Array(0);  // per-car XZ scratch
function _carNearLiveDebris(track, cars) {
  // XZ, same metres as FURN_WAKE_M. A settled marble under the line must still
  // solve when a car is close enough to punt it — marbleGrip() reads those
  // sleeping live bodies, so a sleep-only gate without this wake is a grip bug.
  const r2 = FURN_WAKE_M * FURN_WAKE_M;
  const n = cars.length;
  // Car positions once, not per (body × car) — headless fields without px/pz
  // otherwise pay a Tracks.sample per pair (~1600 samples/frame worst case).
  if (_cnx.length < n) { _cnx = new Float64Array(n); _cnz = new Float64Array(n); }
  for (let k = 0; k < n; k++) {
    const c = cars[k];
    if (c.px == null) { Tracks.sample(track, c.s, _smp); _cnx[k] = _smp.p[0]; _cnz[k] = _smp.p[2]; }
    else { _cnx[k] = c.px; _cnz[k] = c.pz; }
  }
  return _poolNearCars(_slots, n, r2) || _poolNearCars(_marbles, n, r2) ||
         _poolNearCars(_panels, n, r2);
}
function _poolNearCars(pool, n, r2) {
  for (let i = 0; i < pool.length; i++) {
    const s = pool[i];
    if (!s.live || !s.body) continue;
    const t = s.restPose || s.body.translation();
    for (let k = 0; k < n; k++) {
      const dx = t.x - _cnx[k], dz = t.z - _cnz[k];
      if (dx * dx + dz * dz < r2) return true;
    }
  }
  return false;
}
// live / furnNear are the pool-liveness and furniture-proximity verdicts idle()
// already computed for its skip-entirely gate — passed down so a debris window
// doesn't re-scan every pool and the furniture twice per frame. idle() is the only
// caller and has already returned for a queued impact.
function _needSolve(track, cars, live, furnNear) {
  if (_anyAwake(_slots) || _anyAwake(_marbles) || _anyAwake(_panels)) return true;
  if (live && _carNearLiveDebris(track, cars)) return true;
  return furnNear;
}
// DebrisWorld.step's idle gate, asked only with no queue and no dynamic car.
// Scans pools/furniture ONCE and shares the verdicts with _needSolve, rather
// than walking _anyLive×3 and _carNearFurn twice on every frame of a debris
// window. 0 = solve; 1 = nothing live or near, return; 2 = everything asleep and
// no car near: the JS despawn bookkeeping ran (and panel force was zeroed) so
// marbleGrip / PANEL_IDLE_DESPAWN_S stay honest — the caller counts a skip.
function idle(track, cars, dt) {
  if (_queue.length) return 0;
  const live = _anyLive(_panels) || _anyLive(_slots) || _anyLive(_marbles);
  const furnNear = _furn.length > 0 && _carNearFurn(track, cars);
  if (!live && !furnNear) { _clearForce(); return 1; }
  if (_needSolve(track, cars, live, furnNear)) return 0;
  _clearForce();   // no solve: last solved tick's force must not seed the next spawnImpact (#10144 m1)
  for (let i = 0; i < _spallCool.length; i++)
    if (_spallCool[i] > 0) _spallCool[i] = Math.max(0, _spallCool[i] - dt);
  const pos = _playerSample(track);
  _ageAndCullPool(_slots, dt, pos.px, pos.pz, pos.have, REST_DESPAWN_S, FAR_DESPAWN_M);
  _ageAndCullPool(_marbles, dt, pos.px, pos.pz, pos.have, MARBLE_REST_DESPAWN_S, MARBLE_FAR_DESPAWN_M);
  for (let i = 0; i < _panels.length; i++) _panels[i].force = 0;
  if (_panels.length) updatePanels(dt, pos.px, pos.pz, pos.have);
  return 2;
}
// A skipped tick solved nothing: zero the per-car force and the status reading.
function _clearForce() {
  for (let i = 0; i < _carForce.length; i++) _carForce[i] = 0;
  _lastForce = 0;
}
// Before the solve (after the mirrors are posed): A1 spall cooldowns, then the queued impacts.
function spawnQueued(track, dt) {
  for (let i = 0; i < _spallCool.length; i++)
    if (_spallCool[i] > 0) _spallCool[i] = Math.max(0, _spallCool[i] - dt);
  _hinted.clear();
  if (_queue.length) {
    for (const imp of _queue) {
      spawnImpact(imp, track);
      if (imp.mi != null && imp.mi >= 0) _hinted.add(imp.mi);
    }
    _queue.length = 0;
  }
}
// After the solve: rest + distance despawn back into the pool (same helper as the
// skip path), the solved forces, A1 spalls, and B2 panel snaps / frees.
function afterSolve(track, cars, dt) {
  const pos = _playerSample(track);
  const px = pos.px, pz = pos.pz;
  _ageAndCullPool(_slots, dt, px, pz, pos.have, REST_DESPAWN_S, FAR_DESPAWN_M);
  _ageAndCullPool(_marbles, dt, px, pz, pos.have, MARBLE_REST_DESPAWN_S, MARBLE_FAR_DESPAWN_M);

  drainForces(cars);

  for (let i = 0; i < _carForce.length; i++) {
    if (_carForce[i] > SPALL_MIN && _spallCool[i] <= 0 && !_hinted.has(i)) {
      const c = cars[i];
      if (!c) continue;
      _queue.push({ kind: "spall", s: c.s, x: c.x, side: (i & 1) ? 1 : -1,
                    sev: Math.min(4, _carForce[i] / 400), speed: Math.abs(c.speed || 0),
                    carIdx: i, mi: i });
      _spallCool[i] = SPALL_COOL_S;
    }
  }

  // B2: snap over-loaded panels off their joints and free settled/far ones.
  if (_panels.length) updatePanels(dt, px, pz, pos.have);
}

function updatePanels(dt, px, pz, have) {
  const world = W.world;
  let changed = false;
  for (const p of _panels) {
    if (!p.live) continue;
    if (!p.broken && p.joint && p.force > PANEL_BREAK) {
      try { world.removeImpulseJoint(p.joint, true); } catch { /* p.joint is nulled below regardless */ }
      p.joint = null; p.broken = true; p.restT = 0; _panelsBroken++;
      // Seeded scatter kick (game state only, no wall clock / Math.random).
      const r = rng32((Math.imul(W.tick + 1, 0x27D4EB2F) ^ Math.imul((p.s | 0) + 1, 0x9E3779B1)
                     ^ Math.imul(_panelSeq + 1, 0x85EBCA6B)) | 0);
      Tracks.sample(G.track, p.s, _smp);
      const rl = Math.hypot(_smp.r[0], _smp.r[2]) || 1;
      const rx = _smp.r[0] / rl, rz = _smp.r[2] / rl;
      _v.x = rx * p.side * (2 + r() * 3); _v.y = 1.5 + r() * 2; _v.z = rz * p.side * (2 + r() * 3);
      p.body.setLinvel(_v, true);
      _v.x = (r() - 0.5) * 8; _v.y = (r() - 0.5) * 8; _v.z = (r() - 0.5) * 8;
      p.body.setAngvel(_v, true);
    }
    // Both states age out, on their own clock. Broken panels are litter and go
    // when they have settled; unbroken ones are still pinned at their home, so
    // "idle" is measured by nothing having touched them (force is zeroed every
    // tick in drainForces, so a non-zero value means a contact THIS tick).
    if (p.broken) {
      if (p.body.isSleeping()) p.restT += dt; else p.restT = 0;
    } else {
      if (p.force > 0) p.restT = 0; else p.restT += dt;
    }
    const t = p.body.translation();
    // Same rule as _ageAndCullPool: with no player the origin is not a stand-in (#7399 row 18).
    // A panel that fell through the world goes like pool debris does (#11564 C2).
    const far = t.y < W.floorY || have && (t.x - px) ** 2 + (t.z - pz) ** 2 > FAR_DESPAWN_M * FAR_DESPAWN_M;
    if (far || p.restT > (p.broken ? PANEL_REST_DESPAWN_S : PANEL_IDLE_DESPAWN_S)) {
      if (p.joint) {
        try { world.removeImpulseJoint(p.joint, true); } catch { /* ignored:
          this throws only if Rapier already dropped the joint, which is the
          state the call is trying to reach. */ }
        p.joint = null;
      }
      try { world.removeRigidBody(p.body); } catch { /* p.body is nulled below regardless */ }
      try { world.removeRigidBody(p.anchor); } catch { /* p.anchor is nulled below regardless */ }
      p.live = false; p.body = null; p.anchor = null; changed = true;
    }
  }
  if (changed) {
    _panels = _panels.filter((p) => p.live);
    _panelHandles.clear();
    for (let i = 0; i < _panels.length; i++) {
      const b = _panels[i].body;
      if (b && b.numColliders && b.numColliders() > 0) {
        const col = b.collider(0);
        if (col) _panelHandles.set(col.handle, i);
      }
    }
  }
}

// Project ONE hazard candidate back to (s, lat), seeded by the arc the body was placed at, falling back to the full
// scan when the seed is not trustworthy. Leaves _smp holding the sample at the returned s (consider() reads hw and
// road height from it).
// HINT: unhinted Tracks.project scans every centreline segment (824 monaco .. 1737 spa); hinted is ±16 nodes = 33
// (spline.js), and this runs for every live shard (cap 48), cone and panel at the caution machine's 4 Hz.
// FALLBACK: the hint RESTRICTS the search to ±64 m, so a stale one mis-projects silently; a shard can outrun 64 m
// (spawnImpact throws it at up to 0.55x car speed for ~1 s airborne).
// TRUST TEST = consider()'s own pair, on the hinted answer: within road half-width AND at this road's height.
// Trusting less is always safe (fallback = full scan). `dist`, not `lat`: lat is only the component along the local
// right, so a far body can report near-zero lat (131-309 of ~45k placements flip verdict, up to 1931 m of arc off).
// Height test: Tracks.project is XZ-only and suzuka is a figure-of-eight (legs 1.43 m apart in XZ, 8.07 m in Y).
// COST over 40 circuits (1.75M placements): 39 change no verdict, accepted arcs within 13 m (spline CONT term);
// only hazards()' per-sector split reads it, not `total` (VSC_MIN). tests/unit/debris-hazard-hint.test.mjs pins it.
// SUZUKA differs on purpose: under the bridge the unhinted scan snaps an upper-deck body onto the road 8 m below and
// consider() drops it as airborne; the hint keeps it on its deck. Not replicated (race-control.js), so peers may differ.
function projectHazard(track, x, y, z, hint) {
  if (hint != null) {
    const pr = Tracks.project(track, x, z, hint);
    Tracks.sample(track, pr.s, _smp);
    if (pr.dist <= (_smp.hw || 6) && Math.abs(y - _smp.p[1] - bankDy(track, pr.s, pr.lat)) <= HAZARD_Y_TOL) return pr;
  }
  // The fallback now passes the body's HEIGHT. Without it this search is purely
  // XZ, so on the one circuit that crosses itself it was a coin toss between the
  // legs — exactly the case the hint above exists to avoid, reappearing on the
  // path taken when the hint is NOT trusted. Measured on suzuka: a body on the
  // upper deck, displaced toward the lower road, projected onto the wrong leg at
  // every offset tried (5/5), landing ~2368 m away in arc; with the height it is
  // right at all of them.
  const pr = Tracks.project(track, x, z, null, y);
  Tracks.sample(track, pr.s, _smp);
  return pr;
}

// ── B1: hazard query — settled bodies resting ON the racing surface ─────────
// Deterministic read of the side-world consumed by the caution state machine
// (js/race/race-control.js). A body counts when it is (a) asleep (isSleeping), (b) roughly at road
// height, and (c) inside the road half-width once projected back to (s, lat).
// A3 cones count ONLY after being knocked FURN_DISTURB_M off their placed home —
// an untouched apex cone is scene dressing, not a yellow-flag hazard. Returns
// per-sector counts + the worst sector with a representative track fraction.
// READ-ONLY: never writes a car / (s,x) / px / pz / head.
function redHazardTotal(sourceCount, sourcedTotal) {
  return sourceCount >= 2 ? sourcedTotal : 0;
}
function hazards() {
  const out = { sectors: [0, 0, 0], total: 0, redTotal: 0, worst: { sector: -1, count: 0, frac: 0 } };
  if (!W.world || !G.track) return out;
  const track = G.track, total = track.total || 1;
  const sec = track.def && track.def.sectors;
  const splits = (sec && sec.length === 2) ? [sec[0], sec[1]] : [1 / 3, 2 / 3];
  const secFrac = [0, 0, 0];
  const redSources = new Set();
  let sourcedTotal = 0;
  // `hint` is the record's OWN placed arc — a slot's spawn s, a cone's placed s,
  // a panel's promoted s. Never the player's, never a shared value: the window is
  // only ±64 m wide, so one record's arc is meaningless for another's.
  const consider = (body, hint, sourceCars) => {
    if (!body || !body.isSleeping()) return;
    const t = body.translation();
    const pr = projectHazard(track, t.x, t.y, t.z, hint);
    const hw = _smp.hw || 6;
    if (Math.abs(t.y - _smp.p[1] - bankDy(track, pr.s, pr.lat)) > HAZARD_Y_TOL) return;   // airborne / sunk
    if ((pr.dist != null ? pr.dist : Math.abs(pr.lat)) > hw) return;                      // off the racing surface
    const frac = (((pr.s / total) % 1) + 1) % 1;
    const si = frac < splits[0] ? 0 : frac < splits[1] ? 1 : 2;
    if (out.sectors[si] === 0) secFrac[si] = +frac.toFixed(4);
    out.sectors[si]++; out.total++;
    if (sourceCars && sourceCars.length) {
      sourcedTotal++;
      for (const i of sourceCars) redSources.add(i);
    }
  };
  for (const s of _slots) if (s.live) consider(s.body, s.s, s.sourceCars);
  for (const f of _furn) {
    const t = f.body.translation();
    const dx = t.x - f.home.x, dz = t.z - f.home.z;
    if (dx * dx + dz * dz < FURN_DISTURB_M * FURN_DISTURB_M) continue;   // undisturbed cone
    consider(f.body, f.s);
  }
  for (const p of _panels) if (p.live && p.broken) consider(p.body, p.s);
  for (let i = 0; i < 3; i++)
    if (out.sectors[i] > out.worst.count)
      out.worst = { sector: i, count: out.sectors[i], frac: secFrac[i] };
  // A red flag represents a blocked circuit from a multi-car incident, not
  // one scraping car repeatedly filling the shard pool. Lower cautions still
  // use every settled hazard; only RED_MIN requires attributed shards from at
  // least two source cars. Cones and broken panels remain in total for SC/VSC,
  // but can never pad a small two-car contact into a false red.
  out.redTotal = redHazardTotal(redSources.size, sourcedTotal);
  return out;
}

// ── B3: marble-grip query — is the player over a settled marble cluster? ─────
// Returns a grip SCALAR in [MARBLE_GRIP_MIN, 1] that game.js multiplies into the
// EXISTING gripMult()/muBase composition. It NEVER touches LONG_GRIP/slipFactor
// and NEVER moves the car — it is a pure function of the deterministic settled-
// marble positions: sleeping marbles within MARBLE_GRIP_R of the car's world
// position each shave MARBLE_GRIP_PER off grip, floored at MARBLE_GRIP_MIN. Any
// off-path (flag off, cold world, no marbles near) returns 1.0 — a true no-op.
function marbleGrip(c) {
  if (!W.marbleGripOn || !W.world || !c || !_anyLive(_marbles)) return 1;
  const track = G.track;
  if (!track) return 1;
  Tracks.sample(track, c.s, _smp);
  const rl = Math.hypot(_smp.r[0], _smp.r[2]) || 1;
  const cx = _smp.p[0] + _smp.r[0] / rl * (c.x || 0);
  const bank = Tracks.banking ? Tracks.banking(track, c.s, c.x || 0, _bankScratch) : null;
  const cy = _smp.p[1] + (bank ? bank.dy : 0);
  const cz = _smp.p[2] + _smp.r[2] / rl * (c.x || 0);
  const R2 = MARBLE_GRIP_R * MARBLE_GRIP_R;
  let n = 0;
  for (const s of _marbles) {
    if (!s.live || !s.body.isSleeping()) continue;
    const t = s.body.translation();
    if (Math.abs(t.y - cy) > HAZARD_Y_TOL) continue;   // other deck at a crossover
    const dx = t.x - cx, dz = t.z - cz;
    if (dx * dx + dz * dz <= R2) n++;
  }
  return n ? Math.max(MARBLE_GRIP_MIN, 1 - n * MARBLE_GRIP_PER) : 1;
}

// drainForces' event sink and sort key: the pair (lo, hi) is normalised once per event,
// not per compare; the order (lo, hi, rounded force; stable) is unchanged (#9052).
// _forceBuf's length is the drain count: pool slot n holds the n-th event this tick.
function drainForceEvent(e) {
  const n = _forceBuf.length;
  let ent = _forcePool[n];
  if (!ent) ent = _forcePool[n] = { h1: 0, h2: 0, lo: 0, hi: 0, f: 0 };
  const h1 = e.collider1(), h2 = e.collider2();
  ent.h1 = h1; ent.h2 = h2;
  ent.lo = Math.min(h1, h2); ent.hi = Math.max(h1, h2);
  ent.f = e.totalForceMagnitude();
  _forceBuf.push(ent);
}
function byForcePair(a, b) {
  if (a.lo !== b.lo) return a.lo - b.lo;
  if (a.hi !== b.hi) return a.hi - b.hi;
  return Math.round(a.f) - Math.round(b.f);
}

function drainForces(cars) {
  for (let i = 0; i < _carForce.length; i++) _carForce[i] = 0;
  if (_carForce.length !== cars.length) {
    _carForce = new Array(cars.length).fill(0);
    _spallCool = new Array(cars.length).fill(0);
  }
  // B2: zero every panel's per-tick solved force before re-accumulating.
  for (const p of _panels) p.force = 0;
  const events = W.events, colliderCar = W.colliderCar;
  if (!events) { _forceBuf.length = 0; _lastForce = 0; return; }
  // Pool the {h1,h2,f} entries: contact storms would otherwise alloc one object
  // per event every tick. Grow _forcePool to the high-water mark; never shrink it.
  _forceBuf.length = 0;
  events.drainContactForceEvents(drainForceEvent);   // module-scope callback: no closure per step (#9052)
  _forceBuf.sort(byForcePair);   // sorts the buffer; the pool keeps drain order
  let lf = 0;
  for (const ev of _forceBuf) {
    const ci = colliderCar.has(ev.h1) ? colliderCar.get(ev.h1)
             : (colliderCar.has(ev.h2) ? colliderCar.get(ev.h2) : -1);
    if (ci >= 0 && ci < _carForce.length) _carForce[ci] += ev.f;
    // B2: the same solved contact force on a promoted panel drives its joint break.
    if (_panelHandles) {
      const pi = _panelHandles.has(ev.h1) ? _panelHandles.get(ev.h1)
               : (_panelHandles.has(ev.h2) ? _panelHandles.get(ev.h2) : -1);
      if (pi >= 0 && pi < _panels.length && _panels[pi]) _panels[pi].force += ev.f;
    }
    if (ev.f > lf) lf = ev.f;
  }
  _lastForce = +lf.toFixed(2);
}

// ── render (ONE guarded call in game.js's render loop, after the cars) ──────

// GEOMETRY, factored out of the mesh builders so the instanced batches can be
// built from the same data — createInstancedBatch takes {pos,nrm,col,idx} and
// creates the mesh itself. The xMesh() wrappers stay for the per-body fallback
// on a backend without updateInstances.
function shardGeom() {
  const out = { pos: [], nrm: [], col: [], idx: [] };
  TrackGeom.addBox(out, [0, 0, 0], [0.20, 0.02, 0.13], [0.05, 0.05, 0.06]);        // carbon plate
  TrackGeom.addBox(out, [0.05, 0.02, -0.03], [0.07, 0.05, 0.08], [0.30, 0.31, 0.33]); // metal chunk
  TrackGeom.addBox(out, [-0.05, 0.01, 0.04], [0.13, 0.015, 0.03], [0.11, 0.11, 0.12]); // sliver
  return out;
}
function marbleGeom() {
  const out = { pos: [], nrm: [], col: [], idx: [] };
  TrackGeom.addBox(out, [0, 0, 0], [MARBLE_REF_SCALE, MARBLE_REF_SCALE * 0.7, MARBLE_REF_SCALE], [0.04, 0.04, 0.045]);
  return out;
}
function coneGeom() {
  const out = { pos: [], nrm: [], col: [], idx: [] };
  TrackGeom.addBox(out, [0, -CONE_HY + 0.02, 0], [0.13, 0.02, 0.13], [0.9, 0.35, 0.05]); // base
  TrackGeom.addCone(out, [0, -CONE_HY + 0.04, 0], 0.10, CONE_HY * 1.9, [0.95, 0.42, 0.08], 10); // body
  return out;
}
function panelGeom() {
  const out = { pos: [], nrm: [], col: [], idx: [] };
  TrackGeom.addBox(out, [0, 0, 0], [PANEL_LAT, PANEL_HY, PANEL_LEN], [0.90, 0.92, 0.94]);        // rail face
  TrackGeom.addBox(out, [0, -PANEL_HY * 0.35, 0], [PANEL_LAT * 1.1, PANEL_HY * 0.25, PANEL_LEN], [0.86, 0.16, 0.15]); // red stripe
  TrackGeom.addBox(out, [0, -PANEL_HY, 0], [PANEL_LAT * 1.3, PANEL_HY, PANEL_LEN * 0.12], [0.20, 0.20, 0.24]);        // post foot
  return out;
}

// drawPool descriptors (#7898 A). Shards and marbles: per-body scale. Cones: scale 1 and
// NO liveness test (a cone is in the world or not). B2 panels: armco slab at scale 1.
const _pools = { shard: { key: "shard", geom: shardGeom, opts: { roughness: 0.6, metalness: 0.2, specular: 0.35 } },
  marble: { key: "marble", geom: marbleGeom, opts: { roughness: 0.9, metalness: 0, specular: 0.1 } },
  cone: { key: "cone", geom: coneGeom, opts: { roughness: 0.55, metalness: 0, specular: 0.3, emissive: 0.08 }, all: true, unitScale: true },
  panel: { key: "panel", geom: panelGeom, opts: { roughness: 0.7, metalness: 0.1, specular: 0.25 }, unitScale: true } };
function draw() {
  if (!W.world) return;
  const P = DebrisDraw.drawPool, g = G.gfx, n = W.poseGen;
  if (_slots.length) P(g, _pools.shard, W.capFor(), _slots, n);
  if (_marbles.length) P(g, _pools.marble, W.marbleCapFor(), _marbles, n);
  if (_furn.length) P(g, _pools.cone, W.furnCapFor(), _furn, n);
  if (_panels.length) P(g, _pools.panel, PANEL_CAP, _panels, n);
}

// ── status (for __apex.debris and tests) ────────────────────────────────────
function liveCount() { let n = 0; for (const s of _slots) if (s.live) n++; return n; }
function marbleCount() { let n = 0; for (const s of _marbles) if (s.live) n++; return n; }
function _panelLive() { let n = 0; for (const p of _panels) if (p.live) n++; return n; }
function positions() {
  const out = [];
  for (const s of _slots) {
    if (!s.live) continue;
    const t = s.body.translation(), q = s.body.rotation();
    out.push(t.x, t.y, t.z, q.x, q.y, q.z, q.w);
  }
  for (const s of _marbles) {
    if (!s.live) continue;
    const t = s.body.translation(), q = s.body.rotation();
    out.push(t.x, t.y, t.z, q.x, q.y, q.z, q.w);
  }
  for (const f of _furn) {
    const t = f.body.translation(), q = f.body.rotation();
    out.push(t.x, t.y, t.z, q.x, q.y, q.z, q.w);
  }
  // B2 panels appended LAST — the debris/marble/furniture prefix above is
  // unchanged, so the debris determinism spec still matches element-for-element
  // (a seeded debris episode never promotes panels — that needs a hard wall hit).
  for (const p of _panels) {
    if (!p.live) continue;
    const t = p.body.translation(), q = p.body.rotation();
    out.push(t.x, t.y, t.z, q.x, q.y, q.z, q.w);
  }
  return out;
}
// The pool half of DebrisWorld.status(); its shape is DebrisWorld's POOLS_IDLE.
function stats() {
  return { live: liveCount(), queued: _queue.length, cap: _cap, spawned: _spawnedTotal, lastImpact: _lastImpact,
    marbles: marbleCount(), marbleCap: _marbleCap, furniture: _furn.length, lastForce: _lastForce,
    panels: _panelLive(), panelsBroken: _panelsBroken };
}

return { build, drop, reset, furnBuilt: () => _furnBuilt, clearQueue: () => { _queue.length = 0; },
  idle, spawnQueued, afterSolve, wallImpact, carImpact, promoteBarrier, burst, tyreMarble,
  hazards, marbleGrip, bankDy, draw, positions, stats,
  // VM-test hooks (tests/unit/debris-step-skip.test.mjs seats settled bodies without Rapier).
  _marbles: () => _marbles, _panels: () => _panels };
}

return { create };
})();
Object.freeze(DebrisPools);

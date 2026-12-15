/* Apex 26 — Rapier side-world for render-only debris (adoption phases R0+R1, see spike/ADOPTION-PLAN.md Part 2). A physics side-world that NEVER moves a car: the … */
const DebrisWorld = (function () {
  "use strict";

  // The loop's fixed step: its one home is js/physics/consts.js (HARD_EDGES orders it first).
  const FIXED_DT = PhysicsConsts.FIXED_DT;

const RAPIER_URL = (() => {
  const src = (document.currentScript && document.currentScript.src) || location.href;
  return new URL("../../vendor/rapier-0.19.3/rapier.mjs", src).href;
})();

let G = null;            // game.js ctx façade (live getters: track, cars, player, gfx)
let RAPIER = null;       // module namespace once loaded
let _enabled = false;    // user opt-in flag
let _active = false;     // _enabled && rapier ready — the ONE boolean game.js reads
let _loadState = 0;      // 0 idle | 1 loading | 2 ready | -1 failed
let _loadErr = null;
// The realm cannot import at all (the Node VM twin, #5712).
let _loadUnsupported = false;
let _loadPromise = null; // shared by the idle kick and race-entry prerequisite
let _loadTries = 0;      // imports started (a retry asks for a fresh URL: see _load)
// Race entry waits on the import at most this long (Assets.modelsReady's cap):
// debris is optional, and a stalled 2.2 MB fetch held the loading card unbounded.
const READY_CAP_MS = 4000;

// ── side-world state ────────────────────────────────────────────────────────
let world = null;        // RAPIER.World
let _worldTrack = null;  // track identity the trimesh was built for
let _floorY = -Infinity; // kill plane for pooled bodies: lowest road vertex - FLOOR_MARGIN_M
const FLOOR_MARGIN_M = 25;
let _mirrors = [];       // one kinematicPositionBased body per car (cars[] order)
let _worldGen = 0;       // bumped every buildWorld — the incident sim aborts a takeover if this changes under it
// Render-pose generation, monotonic across reset. Any solve/reseat invalidates
// sleeping draw poses too: a body can wake, move and sleep between two renders.
let _drawPoseGen = 0;
// Incident-sim takeover (R2/R3/C1, js/physics/incident-sim.js): indices whose mirror
// has been promoted kinematic→DYNAMIC and is owned by IncidentSim. step()'s
// mirror-sync loop SKIPS these (a dynamic body must not be pose-driven), so the
// bespoke->Rapier handover keeps a single authority for the duration.
let _dynCars = new Set();
// Cars whose demotion Rapier rejected. The index entry stays so mirror sync skips
// the still-dynamic body; promote accepts a marked car in this same world.
_dynCars.stuck = new Set();
let _P = null;           // DebrisPools.create(W) (js/physics/debris-pools.js, LAZY_DEBRIS), made by _load

// ── deterministic counters (reset() zeroes them for repeatable episodes) ────
let _tick = 0;           // side-world ticks stepped (WASM path only)
let _stepSkips = 0;      // JS-only ticks: live bodies asleep, no car in wake radius

let _events = null;      // reusable RAPIER.EventQueue(true)
let _colliderCar = null; // Map: mirror collider handle → car idx (cars[] order)

// ── A3: clippable near-apex cones (dynamic, punted one-way by kinematic mirrors) ─
let _furnList = null;    // per-track placement list [{s,x}] (survives reset())
let _furnTrack = null;   // track identity _furnList was derived for — a DEF ID
                        // string, never the track object. loadTrack drops the
                        // old track before building the new one precisely
                        // because the build's transient peak (plain-JS arrays
                        // for ~5 M verts) is when a near-limit phone is
                        // jetsam-killed; holding the previous track here kept
                        // old + new resident across exactly that window, which
                        // is the thing that comment promises does not happen.

// ── Group B gameplay-adjacent flags (all DEFAULT ON, each its own disable flag) ─
// These READ the deterministic side-world and influence race logic (flags/grip)
// but NEVER write px/pz/head/(s,x)/speed. The caution machine lives in
// js/race/race-control.js and reads
// hazards() from here; B2 promotes barrier panels here; B3 returns a grip scalar.
let _breakBarriers = true;   // B2 — apex26.breakBarriers ("0" disables)
let _marbleGripOn = true;    // B3 — apex26.marbleGrip ("0" disables)

// ── B2: breakable / knocked-back barrier panels ─────────────────────────────
// A hard wall impact promotes a few BARRIER panels near the hit to Rapier
// DYNAMIC bodies, each held to a FIXED backbone anchor by a fixed ImpulseJoint.
// The kinematic car mirror shoves them (one-way punt); when the SOLVED contact
// force on a panel exceeds a threshold the joint is removed (removeImpulseJoint)
// and the panel scatters. COSMETIC-PLUS: the player still gets the SAME bespoke
// xPinned clamp at the ORIGINAL barrier line — broken panels are never fed back
// as a collision surface (that would be R3). Determinism: promotion is driven by
// the deterministic wallImpact site; kicks are seeded from game state.

// ── tuning (the pools' own: js/physics/debris-pools.js) ─────────────────────
const CAP_DESKTOP = 48, CAP_MOBILE = 16;
const MIRROR_HX = 0.75, MIRROR_HY = 0.4, MIRROR_HZ = 2.0;  // car half-extents (spike shape)
const FORCE_MIN = 40;        // N — contact-force event threshold; gentle rubbing ignored
const MARBLE_CAP_DESKTOP = 16, MARBLE_CAP_MOBILE = 6;
const FURN_CAP_DESKTOP = 24, FURN_CAP_MOBILE = 12;

const _smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };  // sample scratch
const _v = { x: 0, y: 0, z: 0 };     // reused vector for pose writes
const _q = { x: 0, y: 0, z: 0, w: 1 };

// THE STATE FAÇADE DebrisPools.create(W) reads: live getters over the lets above
// (world, tick, floor, flags, furniture list) plus the cap readers and the pose-gen bump.
const W = {
  get G() { return G; }, get RAPIER() { return RAPIER; }, get world() { return world; }, get tick() { return _tick; },
  get floorY() { return _floorY; }, get events() { return _events; }, get colliderCar() { return _colliderCar; },
  get breakBarriers() { return _breakBarriers; }, get marbleGripOn() { return _marbleGripOn; },
  get furnList() { return _furnList; }, get furnTrack() { return _furnTrack; }, get poseGen() { return _drawPoseGen; },
  posed() { _drawPoseGen++; }, capFor, marbleCapFor, furnCapFor,
  FORCE_MIN,
};

// ── enable / load ───────────────────────────────────────────────────────────
// `retry`: a FAILED load (-1) starts again — race entry and the DEBRIS toggle
// pass it; the idle kick and prime() do not, so a failure costs one import per
// player action, never a loop. Engines before Chrome 156 cache a failed module
// fetch in the module map (https://chromestatus.com/feature/5214647044145152)
// and re-importing the same URL fails at once, so a retry asks for a fresh URL.
// The pools (LAZY_DEBRIS) load beside the import: a failed pools script fails
// the load the same way, so debris stays off (-1) and the next retry asks again.
// ensureBundle answers true at once when the script is already resident (landed, or a VM rig ran it eagerly).
// Inside the chain, so a realm with no loader rejects into the load's catch instead of throwing out of _load.
function _ensurePools() { return Promise.resolve().then(() => LazyBundles.live().ensureBundle("debrisPools")); }
function _load(retry) {
  if (_loadState === 1 || _loadState === 2 || (_loadState === -1 && !retry)) return _loadPromise;
  _loadState = 1;
  const url = _loadTries++ ? RAPIER_URL + "?retry=" + _loadTries : RAPIER_URL;
  _loadPromise = Promise.all([import(url).then((m) => m.default.init().then(() => m.default)), _ensurePools()])
    .then(([rapier, poolsOk]) => {
      if (!poolsOk) throw new Error("the debris pools (LAZY_DEBRIS) did not load");
      RAPIER = rapier;
      if (!_P) _P = DebrisPools.create(W);   // resident: ensureBundle's own probe said so
      _loadState = 2; _loadErr = null;   // a retry that lands clears the earlier failure
      _active = _enabled;
      return _active;
    })
    .catch((e) => {
      _loadState = -1; _loadErr = String(e); _active = false;
      _loadUnsupported = /^ERR_VM_DYNAMIC_IMPORT/.test(e && e.code);
      Log.warn("game", "DebrisWorld load failed: " + ((e && e.message) || e));
      return false; // optional debris must never reject race entry
    });
  return _loadPromise;
}

// The entry latch awaits this alongside scenery, before it validates the
// selected race and replaces its field. prime() then has WASM available at
// setup even when the idle import was late; no first-green BVH construction.
// CAPPED at READY_CAP_MS (false = this race starts without debris): an import
// that lands later still sets _active, and step() builds the world lazily.
function ready() {
  if (!_enabled) return Promise.resolve(false);
  const load = _load(true);
  if (_loadState !== 1) return load;
  let timer = null;
  const cap = new Promise((resolve) => { timer = setTimeout(() => resolve(false), READY_CAP_MS); });
  return Promise.race([load, cap]).then((ok) => { clearTimeout(timer); return ok; });
}

function setEnabled(on) {
  _enabled = !!on;
  if (_enabled) _load(true);
  _active = _enabled && _loadState === 2;
  if (!_enabled) destroyWorld();
  return status();
}

function create(ctx) {
  Log.info("game", "DebrisWorld.create");
  G = ctx;
  // SettingsDefaults owns the player-facing default; only an explicit raw
  // "1" starts this optional side-world.
  //
  // Until build 893 this module had never run on the deployed site at all: the
  // Pages workflow staged an allow-list of directories and vendor/ was not on
  // it, so rapier.mjs 404'd, _loadState stuck at -1, and active() was false for
  // every player. Staging vendor/ switched a Rapier WASM side-world on for
  // everybody in one build, the next report was "fast before, slow and
  // struggling after", and the timing made this the obvious culprit. It was
  // turned off on that reasoning.
  //
  // The reasoning was wrong. The slowness was Car3D.aeroFlaps() — a hinge
  // SEARCH costing 64 ms per wing, run once per car per frame, measured at
  // ~180 ms of solver time in a single real frame and fixed by memoising it in
  // build 900. Turning this off never moved that number; the two changes only
  // happened to land together.
  //
  // Both directions stay one call wide: apex26.debris = "1" (or
  // __apex.debris(true)) to opt IN, "0" / __apex.debris(false) to opt back out.
  // "0" is the SettingsDefaults value, so opt-IN is the interesting direction.
  const opt = GameStore.store.raw("debris");
  // Group B disable flags — default ON, read once at boot (any value but "0" is on).
  try { _breakBarriers = (localStorage.getItem("apex26.breakBarriers") || "1") !== "0"; } catch { /* storage blocked — default ON */ }
  try { _marbleGripOn = (localStorage.getItem("apex26.marbleGrip") || "1") !== "0"; } catch { /* storage blocked — default ON */ }
  // The 2.2 MB Rapier import + WASM compile stays out of the boot burst (shader
  // compiles, the asset pack, the first track build): nothing needs the
  // side-world before a race is primed. It waits for the first idle slice (Safari has no requestIdleCallback: a plain timer there);
  // prime() starts it at once if a race arrives first, and step() builds the
  // world lazily when the load lands after prime. Nothing below runs at all
  // unless the player has opted in — the shipped default is "0".
  if (opt === "1") {
    _enabled = true;
    const kick = () => { if (_enabled) _load(); };
    if (typeof requestIdleCallback === "function") requestIdleCallback(kick, { timeout: 5000 });
    else setTimeout(kick, 2500);
  }
  // No API return: the sole caller (game.js) discards it and everything goes
  // through the module global — a hand-maintained duplicate list here had
  // already diverged from the real export (it was missing prime).
}

// ── Incident-sim takeover interface (consumed by js/physics/incident-sim.js) ─────
// These promote/read/restore a car MIRROR as a Rapier 6-DoF dynamic body for a
// bounded, flagged, fallback-guarded incident window. They NEVER write a car —
// IncidentSim reads carBodyPose() back and does all the guarded writeback. When
// no takeover is active (_dynCars empty) these are never called and the debris
// side-world is bit-identical to before.
function rapierReady() { return _loadState === 2 && !!world; }
function worldGen() { return _worldGen; }

// Share the road pose between ordinary kinematic updates and incident takeover.
// Last next-kinematic target each mirror was given, keyed by every input
// mirrorPose reads (s, x, and head for the human). Re-sending an identical
// target leaves Rapier's state as it was, so a parked or retired car skips the
// Tracks.sample + two WASM calls (#3109). Cleared on build and body-type change.
let _mpS = new Float64Array(0), _mpX = new Float64Array(0), _mpH = new Float64Array(0);
let _mpOk = new Uint8Array(0), _mpHum = new Uint8Array(0);
function _mirrorPoseReset(n) {
  if (n != null && _mpOk.length !== n) {
    _mpS = new Float64Array(n); _mpX = new Float64Array(n); _mpH = new Float64Array(n);
    _mpOk = new Uint8Array(n); _mpHum = new Uint8Array(n);
  } else _mpOk.fill(0);
}
function _poseMirror(track, i, c, m) {
  // Object.is, not ===: a -0 lateral or heading reaches the quaternion's sign bit.
  const hum = (c.human && c.head != null) ? 1 : 0;
  if (_mpOk[i] && Object.is(_mpS[i], c.s) && Object.is(_mpX[i], c.x) && _mpHum[i] === hum
      && (!hum || Object.is(_mpH[i], +c.head))) return;
  mirrorPose(track, c);
  m.setNextKinematicTranslation(_v);
  m.setNextKinematicRotation(_q);
  _mpS[i] = c.s; _mpX[i] = c.x; _mpHum[i] = hum; _mpH[i] = hum ? +c.head : 0; _mpOk[i] = 1;
}
function mirrorPose(track, c) {
  Tracks.sample(track, c.s, _smp);
  const rl = Math.hypot(_smp.r[0], _smp.r[2]) || 1;
  _v.x = _smp.p[0] + _smp.r[0] / rl * c.x;
  _v.y = _smp.p[1] + _P.bankDy(track, c.s, c.x || 0) + 0.45;   // on banked road too (#11946 B3); _P is live with the world
  _v.z = _smp.p[2] + _smp.r[2] / rl * c.x;
  const yaw = (c.human && c.head != null) ? c.head : Math.atan2(_smp.t[0], _smp.t[2]);
  _q.x = 0; _q.y = Math.sin(yaw / 2); _q.z = 0; _q.w = Math.cos(yaw / 2);
}

function promoteCarDynamic(i, lin, ang) {
  if (!world || !RAPIER || i < 0 || i >= _mirrors.length) return false;
  const b = _mirrors[i], c = G.cars && G.cars[i];
  // A live dynamic mirror stays owned. A stranded entry (demotion rejected) must
  // not refuse the next promotion in this same world.
  const held = _dynCars.has(i);
  if (!b || !c || !G.track || (held && !_dynCars.stuck.has(i))) return false;
  try {
    // Idle skips leave mirrors at an old pose (or their initial origin). Seed
    // the CURRENT transform, not a next-kinematic target, before going dynamic.
    mirrorPose(G.track, c);
    if (c.human && Number.isFinite(c.px) && Number.isFinite(c.pz)) {
      _v.x = c.px; _v.z = c.pz;
    }
    b.setTranslation(_v, true);
    b.setRotation(_q, true);
    // Already dynamic when the entry is stranded: asking Rapier again can throw
    // and the catch would drop the index while the body stays dynamic.
    if (!held) b.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    if (i < _mpOk.length) _mpOk[i] = 0;
    if (lin) b.setLinvel({ x: lin.x || 0, y: lin.y || 0, z: lin.z || 0 }, true);
    if (ang) b.setAngvel({ x: ang.x || 0, y: ang.y || 0, z: ang.z || 0 }, true);
    _dynCars.stuck.delete(i);
    _dynCars.add(i);
    return true;
  } catch {
    let reverted = false;
    try { b.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true); reverted = true; }
    catch { /* best-effort revert; the caller already returns false */ }
    // A stranded body that stayed dynamic keeps its index, so mirror sync
    // still skips it. A revert that landed is a real demotion.
    if (!held || reverted) {
      _dynCars.delete(i);
      _dynCars.stuck.delete(i);
      if (reverted && i < _mpOk.length) _mpOk[i] = 0;
    }
    return false;
  }
}

function demoteCarKinematic(i) {
  const b = world && RAPIER && i >= 0 && i < _mirrors.length && _mirrors[i];
  if (b) {
    try { b.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true); }
    catch {
      if (_dynCars.has(i)) _dynCars.stuck.add(i);   // still dynamic: keep the index
      return false;
    }
    if (i < _mpOk.length) _mpOk[i] = 0;   // re-pose on the next solve
  }
  _dynCars.delete(i);   // a failed transition returned above and kept its entry
  _dynCars.stuck.delete(i);
  return !!b;
}

// Read mirror i's 6-DoF pose + velocities (only while it is dynamic/owned).
function carBodyPose(i) {
  if (!world || i < 0 || i >= _mirrors.length || !_dynCars.has(i)) return null;
  const b = _mirrors[i];
  if (!b) return null;
  try {
    const t = b.translation(), q = b.rotation(), lv = b.linvel(), av = b.angvel();
    return { x: t.x, y: t.y, z: t.z, qx: q.x, qy: q.y, qz: q.z, qw: q.w,
             vx: lv.x, vy: lv.y, vz: lv.z, wx: av.x, wy: av.y, wz: av.z,
             sleeping: b.isSleeping() };
  } catch { return null; }
}

function groupBFlags(o) {
  if (o && typeof o === "object") {
    if ("breakBarriers" in o) _breakBarriers = !!o.breakBarriers;
    if ("marbleGrip" in o) _marbleGripOn = !!o.marbleGrip;
  }
  return { breakBarriers: _breakBarriers, marbleGrip: _marbleGripOn };
}

function active() { return _active; }

// Build the side-world at race SETUP instead of on the lights-out frame.
// step() below builds lazily on its first call, and game.js's update() returns
// at `if (state !== "race") return;` all through the countdown — so that first
// call has always landed on the very first RACE step, i.e. the lights-out
// frame. Measured with tools/shot/profile-gameloop.mjs (vegas, physics), reading the
// profile's positionTicks so this is line-attributed rather than estimated:
// buildWorld is 467 of 2575 samples INCLUSIVE — ~216 ms on this box, of which
// createCollider is 410 —
// almost all of it ColliderDesc.trimesh copying the road mesh and building its
// BVH in wasm. That is ~13 dropped frames at 60 fps, at the one instant the
// player is reacting to. (docs/PERF-FINDINGS.md recorded buildWorld at 0.6%
// and called it "traced, not a defect" — that was its SELF time; the inclusive
// cost is 30x larger.)
// SIM-IDENTICAL, not merely equivalent-looking: construction order is the
// determinism contract and depends only on `track` and `cars.length`, both
// fixed before the countdown starts. step()'s own prologue re-checks both and
// rebuilds if either moved, so priming can only ever move WHEN the same world
// is built, never WHICH. If the wasm has not landed yet (_active false) this
// is a no-op and step() lazy-builds — a pure optimisation with the lazy path
// as its fallback.
function prime() {
  const track = G.track, cars = G.cars;
  if (_enabled && _loadState === 0) _load();   // a race beat the deferred boot kick
  if (!_active || !track || !cars || !cars.length) return false;
  if (world && (_worldTrack !== track || _mirrors.length !== cars.length)) destroyWorld();
  if (!world && !_buildWorldSafe(track, cars)) return false;
  return !!world;
}

// ── world lifecycle ─────────────────────────────────────────────────────────
function destroyWorld() {
  if (_events) { try { _events.free(); } catch { /* already freed / wasm torn down */ } }
  if (world) { try { world.free(); } catch { /* already freed / wasm torn down */ } }
  world = null; _worldTrack = null; _mirrors = [];
  _dynCars.clear();   // any in-flight takeover's bodies die with the world — IncidentSim aborts via worldGen()
  _dynCars.stuck.clear();
  _events = null; _colliderCar = null;
  if (_P) _P.drop();  // every pooled body (shards, marbles, cones, B2 panels) dies with the world
}

// MEMOISED ON THE STORE'S REVISION. draw() calls this every frame, so the
// override read was a localStorage hit per frame for a dev knob that changes
// approximately never — and a synchronous storage read is not free on a phone.
// GameStore bumps `rev` on every set(), so the cache self-invalidates the frame
// after somebody changes the knob; with no store reachable it reads once.
let _capOverride = null, _capRev = -1;
function capOverride() {
  const rev = (G.store && G.store.rev) != null ? G.store.rev : 0;
  if (_capRev === rev) return _capOverride;
  _capRev = rev;
  let o = 0;
  try { o = parseInt(localStorage.getItem("apex26.debrisCap") || "", 10); } catch { /* storage blocked — fall through to the tier default */ }
  _capOverride = (Number.isFinite(o) && o > 0) ? Math.min(o, 256) : null;
  return _capOverride;
}
function capFor() {
  const o = capOverride();
  if (o != null) return o;
  return tierCap(CAP_MOBILE, CAP_DESKTOP);
}
function tierCap(m, d) { return G.gfx && G.gfx.mobileTier ? m : d; }   // the one phone-tier read (#7898 A)
function marbleCapFor() { return tierCap(MARBLE_CAP_MOBILE, MARBLE_CAP_DESKTOP); }
function furnCapFor() { return tierCap(FURN_CAP_MOBILE, FURN_CAP_DESKTOP); }

// The one Rapier chain that had no catch (step()'s trap below and _load's
// both do): a throw from the trimesh/collider build would reject race entry
// through prime(), or throw out of update() every frame until LoopHealth goes
// fatal. Optional debris must never cost the player the race — degrade it off.
function _buildWorldSafe(track, cars) {
  try { buildWorld(track, cars); return true; }
  catch (e) {
    try { Log.warn("game", "[debris] world build failed — debris disabled", e); } catch { /* Log absent in isolated VM */ }
    _active = false;
    try { destroyWorld(); } catch { /* half-built world: nothing more to free */ }
    return false;
  }
}
function buildWorld(track, cars) {
  world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = FIXED_DT;
  _events = new RAPIER.EventQueue(true);
  _colliderCar = new Map();
  const geo = track.roadGeo;
  _floorY = -Infinity;
  if (geo && geo.pos && geo.idx) {
    let lo = Infinity;
    for (let i = 1; i < geo.pos.length; i += 3) if (geo.pos[i] < lo) lo = geo.pos[i];
    if (lo < Infinity) _floorY = lo - FLOOR_MARGIN_M;
    const roadBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(
        new Float32Array(geo.pos), new Uint32Array(geo.idx),
        RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(1.0),
      roadBody);
  }
  _mirrors = [];
  for (let i = 0; i < cars.length; i++) {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    const col = world.createCollider(
      RAPIER.ColliderDesc.cuboid(MIRROR_HX, MIRROR_HY, MIRROR_HZ).setFriction(0.8), body);
    col.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
    col.setContactForceEventThreshold(FORCE_MIN);
    _colliderCar.set(col.handle, i);   // handle → cars[] index (stable order)
    _mirrors.push(body);
  }
  _mirrorPoseReset(cars.length);
  _P.build(track, cars);   // shards, then marbles, then cones: AFTER the mirrors (fixed order → determinism)
  _worldTrack = track;
  _worldGen++;   // a rebuilt world invalidates any incident-sim takeover (checked via worldGen())
  _drawPoseGen++;
  Log.info("game", "DebrisWorld.buildWorld cars=" + cars.length);
}

function registerFurniture(track) {
  if (!track || !track.def || !track.def.turns || !track.def.turns.length) {
    _furnList = null; _furnTrack = null; return;
  }
  const turns = track.def.turns, total = track.total || 0;
  const cap = furnCapFor();
  const stride = Math.max(1, Math.ceil(turns.length / cap));
  const list = [];
  for (let i = 0; i < turns.length && list.length < cap; i += stride) {
    const frac = (((turns[i] % 1) + 1) % 1);
    const s = frac * total;
    Tracks.sample(track, s, _smp);
    const hw = _smp.hw || 6;
    // Inside of the corner (apex kerb): k>0 curves screen-left → inside is -x
    // (matches the race-line assist convention in game.js). Clamp inside the
    // road so the cone rests on the trimesh instead of falling through an edge.
    const inside = (Math.sign(Tracks.curvature(track, s)) > 0) ? -1 : 1;
    const x = Math.max(-(hw - 0.3), Math.min(hw - 0.3, inside * (hw - 0.9)));
    list.push({ s, x });
  }
  _furnList = list; _furnTrack = (track && track.def && track.def.id) || null;
  if (world && _worldTrack === track && !_P.furnBuilt()) destroyWorld();
}

function reset() {
  destroyWorld();
  // RE-ARM THE LATCH A TRAPPED STEP LOWERED. step()'s catch sets _active false
  // and tears the world down, which is right for THAT race. But nothing else
  // ever raised it again: setEnabled() is the only other writer and game.js
  // never calls it, so one transient rapier fault turned debris, marbles and
  // the caution it feeds off for the rest of the browser session — through
  // every restart, every new race, in silence. This is the same expression
  // setEnabled() computes, so a player who turned debris OFF stays off and a
  // load that genuinely failed (_loadState -1) stays down.
  _active = _enabled && _loadState === 2;
  _tick = 0; _stepSkips = 0;
  if (_P) _P.reset();   // the pools' counters (spawn / marble / panel sequences)
  return status();
}

// ── game-side hooks (called from game.js, both guarded by active()) ─────────
// The bodies are DebrisPools' (js/physics/debris-pools.js), made once by _load; active() implies they landed.
function wallImpact(c, side, vIn) { if (_P) _P.wallImpact(c, side, vIn); }
function carImpact(a, b, closing) { if (_P) _P.carImpact(a, b, closing); }
function promoteBarrier(c, side, sev) { return _P ? _P.promoteBarrier(c, side, sev) : 0; }
function burst(n, sev) { return _P ? _P.burst(n, sev) : 0; }
function tyreMarble(c, m) { if (_P) _P.tyreMarble(c, m); }
// B1 / B3 reads (race-control.js, game.js): with no pools there is no world, so the cold answers.
function hazards() { return _P ? _P.hazards() : { sectors: [0, 0, 0], total: 0, redTotal: 0, worst: { sector: -1, count: 0, frac: 0 } }; }
function marbleGrip(c) { return _P ? _P.marbleGrip(c) : 1; }

function step(dt) {
  const track = G.track, cars = G.cars;
  if (!track || !cars || !cars.length) { if (_P) _P.clearQueue(); return; }
  // Track or field change → rebuild the whole world (deterministic order).
  if (world && (_worldTrack !== track || _mirrors.length !== cars.length)) destroyWorld();
  if (!world && !_buildWorldSafe(track, cars)) return;
  if (world.timestep !== dt) world.timestep = dt;
  // Queue or dynamic cars → straight to the solve; otherwise the pools' idle gate
  // (DebrisPools.idle) skips it, keeping the JS despawn bookkeeping on a skip.
  if (_dynCars.size === 0) {
    const gate = _P.idle(track, cars, dt);
    if (gate === 2) _stepSkips++;
    if (gate) return;
  }
  _tick++;

  for (let i = 0; i < cars.length; i++) {
    // Incident sim owns this index as a DYNAMIC body — do NOT pose it (a dynamic
    // body has no setNextKinematic* semantics). IncidentSim reads it back instead.
    if (_dynCars.has(i)) continue;
    const c = cars[i], m = _mirrors[i];
    if (!Number.isFinite(c.s) || !Number.isFinite(c.x)) continue;   // a NaN pose must not reach wasm
    _poseMirror(track, i, c, m);
  }
  _P.spawnQueued(track, dt);   // A1 spall cooldowns, then the queued impacts (after the mirrors are posed)

  try {
    world.step(_events);
    _drawPoseGen++;
  } catch (e) {
    try { Log.warn("game", "[debris] rapier step trapped — debris disabled", e); } catch { /* Log absent in isolated VM */ }
    _active = false;
    try { destroyWorld(); } catch { /* already tearing down after the trapped step */ }
    return;
  }
  _P.afterSolve(track, cars, dt);   // despawn, solved forces, spalls, B2 panels
}

// ── render (ONE guarded call in game.js's render loop, after the cars) ──────
function draw() { if (world) _P.draw(); }

// ── status (for __apex.debris and tests) ────────────────────────────────────
// DebrisPools.stats() before the pools land (debris off, loading or failed).
const POOLS_IDLE = { live: 0, queued: 0, cap: 0, spawned: 0, lastImpact: null, marbles: 0, marbleCap: 0,
  furniture: 0, lastForce: 0, panels: 0, panelsBroken: 0 };
function positions() { return _P ? _P.positions() : []; }
function status() {
  const p = _P ? _P.stats() : POOLS_IDLE;
  return {
    enabled: _enabled,
    ready: _loadState === 2,
    loadState: _loadState,
    error: _loadErr,
    vmUnsupported: _loadUnsupported,
    active: _active,
    live: p.live,               // impact-debris ONLY (cap spec asserts live===16)
    queued: p.queued,           // impacts owned by this episode, awaiting step
    cap: p.cap || capFor(),
    stepped: _tick,
    spawned: p.spawned,
    stepSkips: _stepSkips,
    lastImpact: p.lastImpact,
    // ── Group A extras: SEPARATE fields (never folded into live/cap) ──
    marbles: p.marbles,         // live A2 marbles
    marbleCap: p.marbleCap || marbleCapFor(),
    furniture: p.furniture,     // A3 cone bodies in the current world
    furnCount: _furnList ? _furnList.length : 0,
    lastForce: p.lastForce,     // max real solved contact force last tick (A1)
    // ── Group B extras ──
    panels: p.panels,           // B2 promoted panels currently in the world
    panelsBroken: p.panelsBroken,// B2 cumulative panels that snapped free
    breakBarriers: _breakBarriers,
    marbleGrip: _marbleGripOn,
  };
}

return { create, active, ready, prime, step, draw, wallImpact, carImpact, status, setEnabled, reset, burst, positions,
         registerFurniture, tyreMarble, hazards, promoteBarrier, marbleGrip, groupBFlags,
         rapierReady, worldGen, promoteCarDynamic, demoteCarKinematic, carBodyPose };
})();

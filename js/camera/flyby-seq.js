"use strict";
/* Apex 26 — FLYBY SHOT SEQUENCER: the pre-race loading screen's camera.
 *
 * WHAT A SHOT IS. A list of shots, each a move from one camera pose to another
 * over a duration. Poses are TRACK-RELATIVE and anchored on landmarks, never on
 * world coordinates:
 *
 *   { at: "start"|"pole"|"grid"|"corner", n, off, x, y }   along the lap
 *   { at: "pitexit", off, x, y }                           the pit-exit line (track.pit.sOut)
 *   { at: "centre", bear, distR, yR }                      the whole circuit
 *   { at: "landmark", rank, bear, distK, yK }              this circuit's own
 *
 *   off     metres of arc from the anchor, signed along the racing direction
 *   x       lateral metres, + is right of the centreline — EXCEPT at a corner,
 *           where + is the OUTSIDE of that corner, whichever way it turns
 *   y       metres above the road surface at that point
 *   n       a corner by number, or by ROLE: "first" | "mid" | "late"
 *   bear    radians around the anchor, 0 = FACING THE TRACK: for `centre` the
 *           side the start line is on, for `landmark` the side its nearest
 *           stretch of track is on
 *   distR/yR   multiples of the LAP's radius — one establishing shot fits any circuit
 *   distK/yK   multiples of the LANDMARK's own size — one shot fits a tower or a stand
 *
 * That is what makes one shot list mean the same thing on every circuit: "rise
 * up the middle of the grid" is the same instruction at Monza and at Monaco.
 * It is also why bearings and corner sides are RELATIVE. A world bearing names
 * a different picture at every circuit — the same `bear: 0.55` looked down on
 * Monza's towers against bare grass, with no sky and no track in frame — and a
 * fixed lateral sign put corner shots on the INSIDE at some circuits, peering
 * through trunks and lamp posts (Monaco's hairpin from its apex). "From the
 * track side" and "from the outside of the turn" port; a number does not.
 *
 * CLEARANCE. Every built circuit carries a registry of its scenery as
 * world-space boxes (`track.props`), which is how a camera can finally be told
 * it is inside a building. `clearEye` lifts the eye over anything solid it
 * lands in. It is a floor under authoring mistakes, not a substitute for
 * framing a shot properly.
 */
const FlybySeq = (function () {

  // The grid, from js/track/core/mesh.js gridSlot(): pole sits POLE_BACK metres
  // before the line and the rows are GRID_SPACING apart. Duplicated as named
  // constants rather than imported because TrackMesh is not loaded in the node
  // tests that check these shots, and a wrong number here is a framing bug, not
  // a crash — the unit test pins them against mesh.js.
  const POLE_BACK = 14, GRID_SPACING = 8, GRID_ROWS = 20;
  /* THE PLAYER'S OWN SLOT. gridUp() (js/game.js) seats the local player at P12
     (slot 11) unless a qualifying order exists, and menuGridCars() seats the
     flyby's field the same way and tells us here — so `{ at: "slot", n:
     "player" }` is the car the race is about to start from, not a stranger. */
  const PLAYER_SLOT_DEFAULT = 11;
  let _playerSlot = PLAYER_SLOT_DEFAULT;
  let _slotKnown = true;
  /** `null` = the race's grid cannot be known before it forms (a random grid):
   *  slotKnown() goes false and vary() leaves the grid-mine shot out. */
  /** `n` = cars on the grid (a time trial seats one, a duel two): a shot aimed
   *  at a NUMBERED slot past it would film an empty box, so it is left out. */
  let _gridSize = 22;
  function setPlayerSlot(k, n) {
    _slotKnown = k !== null; _playerSlot = (k >= 0 && k === (k | 0)) ? k : PLAYER_SLOT_DEFAULT;
    _gridSize = n > 0 ? n | 0 : 22;
  }
  function slotKnown() { return _slotKnown; }
  const slotPoses = (shot) => [shot.eye[0], shot.eye[1], shot.look[0], shot.look[1]].filter((p) => p && p.at === "slot");
  const usesSlot = (shot) => slotPoses(shot).length > 0;
  const usesGrid = (shot) => [shot.eye[0], shot.eye[1], shot.look[0], shot.look[1]].some((p) => p && p.at === "grid");
  /** Can this grid play the shot? Your car needs a known slot; a numbered slot needs a car in it. */
  const fitsGrid = (shot) => slotPoses(shot).every((p) => (p.n === "player" || p.n === undefined) ? _slotKnown : (p.n | 0) < _gridSize);
  function slotIndex(pose) { return pose.n === "player" || pose.n === undefined ? _playerSlot : Math.max(0, pose.n | 0); }
  /** gridSlot()'s stagger (js/track/core/mesh.js): even slots left, odd right,
   *  min(0.4 hw, 3) m off the centreline — pinned against mesh.js by the test. */
  const _gs = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 10 };
  function slotX(track, k, s) {
    Tracks.sample(track, s, _gs);
    return (k % 2 === 0 ? -1 : 1) * Math.min((_gs.hw || 7) * 0.4, 3);
  }

  /* HOW THE FLYBY IS RENDERED (kept beside where it is pointed). The shots are
   * VISTAS: a crane 190 m up over a 5.8 km circuit is not a chase cam, so the
   * cinematic pushes the far plane out and thins the fog, as photo mode does.
   * BOTH ENDS READ THESE: the live screen (js/game.js's flyby branch) and the
   * EDITOR's preview (__apex.flybyCam, through dbgCam); separate far clip and
   * fog (6000 m / 15 % vs gameplay's 900 m / 100 %) would show a clear shot in
   * the editor and a wall of haze on the loading screen. */
  const FAR = 6000;               // metres of far clip — a whole circuit, not a corner
  const FOG = 0.15;               // × the session's fog density (photo mode's value)
  // Near plane. Pinned rather than inherited: gameplay picks 0.3 for cockpit and
  // hood (the wheel sits 0.46 m from the eye) and 0.9 for everything else, so a
  // flyby would have taken whichever camera MODE the player last raced in —
  // the same shot rendered with two different depth budgets. Nothing is within
  // a metre of a crane, and 0.9:6000 is the better ratio of the two.
  const NEAR = 0.9;

  /* A RE-PICKED CIRCUIT KEEPS ITS PLANS. The memo caches below live on the
     track object, and a re-pick (A -> B -> A) builds a NEW one, so every plan,
     binding and fallback missed and menuFinish re-planned in full (#6493 row 4:
     the second monaco pick cost at least the first). The caches whose keys are
     module-stable objects (shots, shot lists) are therefore filed per BUILD —
     circuit id + a fingerprint of the def, the centreline, the night flag and the props —
     and a new track of the same build adopts them on its first FlybySeq call. A
     geometry or scenery edit changes the fingerprint, so it misses: no stale
     plan. Not carried: caches keyed by (or closing over) prop RECORDS, which
     are new objects per build (_fbLandmarks, _fbLm*, _fbTrees, _fbSubj's
     `skip`), and the cheap value caches (_fbCorners, _fbBounds), recomputed.
     Bound: the last STORE_MAX builds (LRU), a few KB of plans each. */
  const CARRY = ["_fbPlan", "_fbBind", "_fbBoundShot", "_fbFallback"], STORE_MAX = 4;
  const _store = new Map(), _stamp = new WeakMap();
  const mix = (h, v) => Math.imul(h ^ v, 16777619);
  function mixArr(h, a) {
    if (!a) return h;
    const u = a.buffer && a.byteLength % 4 === 0 ? new Uint32Array(a.buffer, a.byteOffset, a.byteLength >> 2) : null;
    const n = u ? u.length : a.length;
    for (let i = 0; i < n; i++) h = mix(h, u ? u[i] : Math.round(a[i] * 1024) | 0);
    return h;
  }
  const mixStr = (h, s) => { for (let j = 0; j < s.length; j++) h = mix(h, s.charCodeAt(j)); return h; };
  // The def (street, pit, elevation, terrain and scenery inputs), the centreline, and EVERY numeric
  // field and kind of every prop: what the plans read. A def that cannot be serialised is not carried.
  function buildKey(track) {
    const def = track.def, id = def && def.id;
    if (!id || !track.px) return null;
    let h = 0x811c9dc5;
    try { h = mixStr(h, JSON.stringify(def)); } catch (_) { return null; }
    h = mixArr(mixArr(mixArr(mixArr(h, track.px), track.py), track.pz), track.hw);
    const list = (track.props && track.props.list) || [];
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      for (const k in r) {
        const v = r[k];
        if (typeof v === "number") h = mix(mixStr(h, k), Math.round(v * 1024) | 0);
        else if (typeof v === "string") h = mixStr(mixStr(h, k), v);
      }
    }
    return [id, track.n, (+track.total || 0).toFixed(3), track._night ? 1 : 0, list.length, (h >>> 0).toString(36)].join("|");
  }
  // Re-keyed when the props or the night flag change after the first call (a build still filling
  // in): the track moves to that build's bag, so nothing planned later is filed under the early key.
  function adopt(track) {
    if (!track || typeof track !== "object") return;
    const list = track.props && track.props.list, st = _stamp.get(track);
    if (st && st.list === list && st.n === (list ? list.length : 0) && st.night === !!track._night) return;
    _stamp.set(track, { list, n: list ? list.length : 0, night: !!track._night });
    const key = buildKey(track);
    if (!key) { if (st) for (const f of CARRY) track[f] = null; return; }
    let bag = _store.get(key);
    if (bag) _store.delete(key);
    else bag = { _fbPlan: new WeakMap(), _fbBind: new WeakMap(), _fbBoundShot: new WeakMap(), _fbFallback: new WeakMap() };
    _store.set(key, bag);   // most recent last
    while (_store.size > STORE_MAX) _store.delete(_store.keys().next().value);
    for (const f of CARRY) if (!track[f] || st) track[f] = bag[f];
  }
  // Export wrapper: every public entry that takes the track adopts it first.
  const viaStore = (fn) => function (track, a, b, c, d) { adopt(track); return fn(track, a, b, c, d); };

  /* SOLID PROPS, THE LIFT, AND THE GROUND FLOOR live in FlybyClear.
     Thin wrappers keep the planner's bare names and the exported FlybySeq
     surface that other modules and tests still call. boxGrid / nearBoxes /
     groundAt stay internal — only the clearance helpers need the public names. */
  function isSolid(r) { return FlybyClear.isSolid(r); }
  function blockers(track) { return FlybyClear.blockers(track); }
  function boxGrid(list) { return FlybyClear.boxGrid(list); }
  function nearBoxes(cells, x, z, m) { return FlybyClear.nearBoxes(cells, x, z, m); }
  function insideProp(track, p, margin) { return FlybyClear.insideProp(track, p, margin); }
  function onRoadPose(pose) { return FlybyClear.onRoadPose(pose); }
  function clearEye(track, eye, margin) { return FlybyClear.clearEye(track, eye, margin); }
  function groundAt(track, x, z, y) { return FlybyClear.groundAt(track, x, z, y); }
  function floorEye(track, eye) { return FlybyClear.floorEye(track, eye); }

  /* TERRAIN IS NOT A LANDMARK. Ranked by raw volume the answer is always the
     scenery nobody came to see: Spa's biggest props are 240 m mountains and
     Monza's are ridges. The shot that says "this is Bahrain" frames the tower,
     not the hill behind it. */
  const TERRAIN = ["mountain", "ridge", "hill", "tree", "pine", "stonePine",
                   "cypress", "palm", "acacia", "broadleafFall", "bush"];
  /* How much each kind is worth being a shot ABOUT. A tower is the thing a
     circuit is recognised by; a grandstand says "motor racing" but not which
     circuit; a `structure` is an assembled hull and only earns a shot when it is
     both tall and mostly solid (Monaco's whole skyline arrives this way). */
  // No `gantry`: a gantry spans the road, so "the track side of it" is the
  // road under it — Buenos Aires's start gantry was its landmark2, framed from
  // its own footprint. The start line has the grid shots.
  const LM_WEIGHT = { tower: 3, building: 1.6, grandstand: 1.3, motorhome: 1, structure: 0.9 };
  const LM_MIN_H = 8;             // shorter than this reads as trackside furniture
  // metres — two boxes of one grandstand are one landmark, and so is a CLUSTER:
  // at 80 m Monza's three towers (84 m apart) were ranks 0 and 1, so the second
  // landmark shot was the first one again from a little closer.
  const LM_APART = 300;
  const LM_KEEP = 6;
  const LM_SPAN = 0.45;           // how much of a landmark's footprint counts as its framing size
  const LM_MIN_SIZE = 40;         // metres — nothing is framed as if it were smaller
  const LM_NEAR = 220;            // metres from the centreline — beyond this it is scenery, not a landmark
  const LM_EDGE = 5;              // metres past the road edge — nearer than this it is ON the track, not beside it

  function landmarkScore(r) {
    const w = LM_WEIGHT[r.kind];
    if (!w || !(r.h >= LM_MIN_H)) return 0;
    if (r.kind === "structure" && ((r.fill || 0) < 0.35 || r.h < 12)) return 0;
    const vol = Math.max(1, r.w * r.h * r.d);
    // Cube root, so a landmark twice as big in every direction is twice as
    // interesting rather than eight times — raw volume lets one mass win outright.
    return w * Math.cbrt(vol) * (1 + r.h / 60);
  }

  /** This circuit's notable built scenery, best first. Cached on the track. */
  function landmarks(track) {
    if (track._fbLandmarks) return track._fbLandmarks;
    const list = (track.props && track.props.list) || [];
    const scored = [];
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (TERRAIN.indexOf(r.kind) !== -1 || !LM_WEIGHT[r.kind]) continue;
      // Scored on the part ABOVE GROUND (lmBase): Hockenheim's stands are 30 m
      // hulls sunk 16 m into a bank, and Red Bull Ring's tower stands in a
      // valley — ranked on their hull heights they framed a buried box.
      const hv = lmH(track, r);
      const sc = landmarkScore(hv === r.h ? r : Object.assign({}, r, { h: hv }));
      if (!(sc > 0)) continue;
      // ON the road is not beside it: a box whose centre is within LM_EDGE of
      // the road edge straddles the track (a bridge, an overhead sign), and its
      // "track side" is the tarmac under it.
      const pr = Tracks.project(track, r.x, r.z, null, null, _pr);
      if (pr && isFinite(pr.s)) {
        Tracks.sample(track, pr.s, _smp);
        if (Math.abs(pr.lat) - (_smp.hw || 10) < LM_EDGE) continue;
      }
      scored.push({ r: r, score: sc });
    }
    // NEAR THE TRACK, OR IT IS NOT A SHOT. Bahrain's tallest structure is a
    // 126 m tower out in the desert: framed on its own at dusk it is a lit pole
    // against black sand, with no circuit anywhere in shot. A landmark earns a
    // shot by being part of the place you are about to race, so distance to the
    // centreline both gates and scores it.
    const b = bounds(track);
    for (let i = 0; i < scored.length; i++) {
      const r = scored[i].r;
      let best = Infinity;
      for (let j = 0; j < b.pts.length; j++) {
        const d = Math.hypot(r.x - b.pts[j][0], r.z - b.pts[j][2]);
        if (d < best) best = d;
      }
      scored[i].near = best;
      scored[i].score *= best <= LM_NEAR ? (1 + (LM_NEAR - best) / LM_NEAR) : 0;
    }
    scored.sort((a, b2) => b2.score - a.score);
    const keep = [];
    for (let i = 0; i < scored.length && keep.length < LM_KEEP; i++) {
      if (!(scored[i].score > 0)) break;          // sorted, so the rest are all too far
      const c = scored[i].r;
      let near = false;
      for (let j = 0; j < keep.length; j++) {
        if (Math.hypot(c.x - keep[j].x, c.z - keep[j].z) < LM_APART) { near = true; break; }
      }
      if (!near) keep.push(c);
    }
    track._fbLandmarks = keep;
    return keep;
  }

  /** Where a landmark's VISIBLE part starts: its hull bottom, or the ground
   *  under its centre when the hull is sunk into a bank. Cached per record on
   *  the track, never written onto the shared record. */
  function lmBase(track, r) {
    const cache = track._fbLmBase || (track._fbLmBase = new Map());
    if (cache.has(r)) return cache.get(r);
    const bottom = r.y - r.h / 2, top = r.y + r.h / 2;
    const g = groundAt(track, r.x, r.z, top);
    const base = (isFinite(g) && g > bottom) ? Math.min(g, top) : bottom;
    cache.set(r, base);
    return base;
  }
  function lmH(track, r) { return r.y + r.h / 2 - lmBase(track, r); }
  function lmMid(track, r) { return lmBase(track, r) + lmH(track, r) / 2; }

  /** Centroid and radius of the whole lap, for the establishing shots. Sampled
   *  from the centreline rather than from props, so an outlying mountain cannot
   *  drag the frame off the circuit. */
  function bounds(track) {
    if (track._fbBounds) return track._fbBounds;
    const N = 96;
    let cx = 0, cz = 0, cy = 0;
    const pts = [];
    for (let i = 0; i < N; i++) {
      Tracks.sample(track, (i / N) * track.total, _smp);
      pts.push([_smp.p[0], _smp.p[1], _smp.p[2]]);
      cx += _smp.p[0]; cy += _smp.p[1]; cz += _smp.p[2];
    }
    cx /= N; cy /= N; cz /= N;
    let rad = 1;
    for (let i = 0; i < N; i++) rad = Math.max(rad, Math.hypot(pts[i][0] - cx, pts[i][2] - cz));
    // Keep the samples: landmark selection needs "how far is this from the
    // track", and 96 points is a good enough centreline for a proximity test.
    // FACE: the bearing from the centroid to the start line (pts[0] is s = 0),
    // which is what a `centre` bearing of 0 means — the establishing shot then
    // has the main straight, the grid and the pits in its foreground.
    const face = Math.atan2(pts[0][2] - cz, pts[0][0] - cx);
    track._fbBounds = { x: cx, y: cy, z: cz, rad: rad, pts: pts, face: face };
    return track._fbBounds;
  }

  function wrapS(track, s) {
    const total = track.total || 1;
    return ((s % total) + total) % total;
  }

  /** Corner apexes as arc metres, from the same measurement the picker's map and
   *  the loading card's turn count use. Cached with the blockers, for the same
   *  reason: it is a property of this built world. */
  function cornerS(track, n) {
    if (!track._fbCorners) {
      let cs = [];
      try {
        if (typeof TrackMaps !== "undefined" && track.def) cs = TrackMaps.corners(track.def) || [];
      } catch (_) { cs = []; }
      track._fbCorners = cs;
    }
    const cs = track._fbCorners;
    if (!cs.length) return 0;
    const c = cs[Math.min(cornerIndex(track, cs, n), cs.length - 1)];
    return (c && typeof c.f === "number") ? c.f * track.total : 0;
  }
  function cornerIndex(track, cs, n) {
    // A shot list is written once for every circuit, and circuits do not agree
    // on how many corners they have — Monza has 11, Suzuka 18. Naming a ROLE
    // ("the first corner", "something mid-lap") ports; naming corner 14 does not.
    let i;
    if (n === "first") i = roleCorner(track, cs, 0);
    else if (n === "mid") i = roleCorner(track, cs, Math.floor(cs.length * 0.45));
    else if (n === "late") i = roleCorner(track, cs, Math.floor(cs.length * 0.78));
    else if (n === "slowest" || n === "fastest") i = extremeCorner(track, cs, n === "slowest");
    else if (n === "lore") { const L = loreCorner(track, cs), slow = extremeCorner(track, cs, true); i = L >= 0 && track._fbFilmable[L] ? L : slow; }
    else i = Math.min(Math.max(1, n | 0), cs.length) - 1;
    return i;
  }

  /* ONE CORNER, ONE SHOT. Roles resolve independently, so two can name the
     same corner: Monza's "first" and "fastest" are both T1, and 14 of 52
     circuits filmed one corner twice in a single flyby (a third of varied
     loads). bindCorners() resolves a list's roles in order and moves a clash to
     that role's NEXT choice — the next-slowest, the next-fastest, else the
     nearest filmable corner — returning a copy whose corner poses carry plain
     corner numbers. Cached per list, so the per-shot caches downstream hold. */
  function roleRank(track, cs, n, home) {
    const ok = track._fbFilmable || (track._fbFilmable = cs.map((c) => filmable(track, c)));
    const idx = [];
    for (let k = 0; k < cs.length; k++) if (ok[k] && k !== home) idx.push(k);
    if (n === "slowest" || n === "fastest" || n === "lore") {   // lore's own fallback is the slowest
      const sg = n === "fastest" ? -1 : 1, r = (k) => (cs[k].r > 0 ? sg * cs[k].r : Infinity);
      return idx.sort((a, b) => r(a) - r(b));
    }
    return idx.sort((a, b) => Math.abs(a - home) - Math.abs(b - home) || b - a);
  }
  function shotCorner(shot) {
    const poses = [shot.eye[0], shot.eye[1], shot.look[0], shot.look[1]];
    for (let i = 0; i < 4; i++) if (poses[i] && poses[i].at === "corner") return poses[i].n === undefined ? 1 : poses[i].n;
    return null;
  }
  const SAME_M = 120;
  function bindCorners(track, list) {
    const cache = track._fbBind || (track._fbBind = new WeakMap());
    let out = cache.get(list);
    if (out) return out;
    cornerS(track, 1);
    const cs = track._fbCorners, used = [], total = track.total || 1;
    // By PLACE, not index: the measured list can hold one corner twice (Monza's
    // T1 and T2 are both s = 592, the two halves of the Rettifilo).
    const taken = (k) => used.some((j) => { const d = Math.abs(cs[j].f - cs[k].f) * total; return Math.min(d, total - d) < SAME_M; });
    // A corner the author NUMBERED is theirs: it is never moved (the editor's
    // CORNER field must film what it says), but it is claimed first, so the
    // roles steer around it.
    const numbered = (n) => typeof n !== "string";
    for (let i = 0; i < list.length; i++) {
      const role = shotCorner(list[i]);
      if (role !== null && cs.length && numbered(role)) used.push(Math.min(cornerIndex(track, cs, role), cs.length - 1));
    }
    out = list.map((shot) => {
      const role = shotCorner(shot);
      if (role === null || !cs.length || numbered(role)) return shot;
      let k = Math.min(cornerIndex(track, cs, role), cs.length - 1);
      if (taken(k)) {
        const alt = roleRank(track, cs, role, k).filter((j) => !taken(j));
        if (alt.length) k = alt[0];
      }
      used.push(k);
      // ONE bound copy per (shot, corner): a list re-filtered or re-bound reuses it,
      // so the plan cached on it (planShot) survives — the menu plans, the flyby plays.
      const memo = track._fbBoundShot || (track._fbBoundShot = new WeakMap());
      const byK = memo.get(shot) || (memo.set(shot, {}), memo.get(shot));
      if (byK[k]) return byK[k];
      const bind = (p) => (p && p.at === "corner" && (p.n === undefined ? 1 : p.n) === role ? Object.assign({}, p, { n: k + 1 }) : p);
      return (byK[k] = Object.assign({}, shot, { eye: shot.eye.map(bind), look: shot.look.map(bind) }));
    });
    cache.set(list, out);
    return out;
  }

  /* A ROLE NAMES A CORNER WORTH FILMING. The measured list counts kinks and
     chicane flicks as corners, and a role landing on one filmed a straight:
     Mont-Tremblant's "first" turns 0 degrees net over +-40 m, Sochi's 20,
     Jeddah's "late" 17, Buenos Aires's "mid" 21 — and a camera on "the outside"
     of a chicane is on the inside of its other half (Montreal's late, 42 net of
     75 swept). A role therefore takes the NEAREST corner (forward first) that
     turns at least TURN_MIN net over TURN_WIN either side, and a chicane — one
     that sweeps half as much again as it nets — only at TURN_CHICANE. Numbered
     corners are the author's own choice and are never moved. */
  const TURN_WIN = 40, TURN_MIN = 35 * Math.PI / 180, TURN_CHICANE = 45 * Math.PI / 180;
  const _tA = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 10 };
  function cornerTurn(track, s) {
    let net = 0, swept = 0, prev = null;
    for (let d = -TURN_WIN; d <= TURN_WIN; d += 4) {
      Tracks.sample(track, wrapS(track, s + d), _tA);
      const a = Math.atan2(_tA.t[2], _tA.t[0]);
      if (prev !== null) {
        const x = Math.atan2(Math.sin(a - prev), Math.cos(a - prev));
        net += x; swept += Math.abs(x);
      }
      prev = a;
    }
    return { net: Math.abs(net), swept: swept };
  }
  function filmable(track, c) {
    if (!c || typeof c.f !== "number") return false;
    const t = cornerTurn(track, c.f * track.total);
    return t.net >= TURN_MIN && (t.swept <= 1.5 * t.net || t.net >= TURN_CHICANE);
  }
  /* CORNERS BY CHARACTER. "first/mid/late" are positions; a circuit is known
     for its hairpin, its flat-out sweep, or the corner the announcer names
     (js/data/circuit-lore.js `corner`). `slowest`/`fastest` read the measured
     apex RADIUS (TrackMaps.corners `r`; its `v` is peak CURVATURE, not speed —
     reading `v` as a speed swapped the two) among FILMABLE corners; `lore` pulls
     "Turn N" out of the lore line and falls back to the slowest. All three
     cache like the others (cornerSide keys by n). */
  function extremeCorner(track, cs, slow) {
    const ok = track._fbFilmable || (track._fbFilmable = cs.map((c) => filmable(track, c)));
    let best = -1;
    for (let k = 0; k < cs.length; k++) {
      if (!ok[k] || !(cs[k].r > 0)) continue;
      if (best < 0 || (slow ? cs[k].r < cs[best].r : cs[k].r > cs[best].r)) best = k;
    }
    return best >= 0 ? best : 0;
  }
  const NUM_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
  function loreCorner(track, cs) {
    let line = "";
    try {
      const L = typeof CircuitLore !== "undefined" && track.def ? CircuitLore.forId(track.def.id) : null;
      line = (L && L.corner) || "";
    } catch (_) { line = ""; }
    const m = /\bturns? (\d+|[a-z]+)\b/i.exec(line);
    if (!m) return -1;
    const n = /^\d+$/.test(m[1]) ? +m[1] : NUM_WORDS.indexOf(m[1].toLowerCase());
    return n >= 1 && n <= cs.length ? n - 1 : -1;
  }
  function roleCorner(track, cs, i) {
    const ok = track._fbFilmable || (track._fbFilmable = cs.map((c) => filmable(track, c)));
    for (let d = 0; d < cs.length; d++) {
      if (i + d < cs.length && ok[i + d]) return i + d;
      if (d && i - d >= 0 && ok[i - d]) return i - d;
    }
    return i;
  }

  function anchorS(track, pose) {
    const total = track.total || 1;
    const off = pose.off || 0;
    switch (pose.at) {
      case "pole": return wrapS(track, total - POLE_BACK + off);
      // The BACK of the grid that is there: a time trial seats one car and a duel
      // two, and a fixed 20th row filmed 19 empty boxes 160 m from them.
      case "grid": return wrapS(track, total - POLE_BACK - (Math.min(GRID_ROWS, _gridSize) - 1) * GRID_SPACING + off);
      case "corner": return wrapS(track, cornerS(track, pose.n || 1) + off);
      case "slot": return wrapS(track, total - POLE_BACK - slotIndex(pose) * GRID_SPACING + off);
      case "pitexit": return wrapS(track, (track.pit && isFinite(track.pit.sOut) ? track.pit.sOut : 0) + off);
      default: return wrapS(track, off);          // "start" — the line is s = 0 by construction
    }
  }

  const _smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 10 };
  const _pr = { s: 0, lat: 0, k: 0, heading: 0, dist: 0 };

  /** The bearing from a landmark to its nearest stretch of track — what a
   *  landmark `bear` of 0 means. Shot from that side, the circuit sits between
   *  the camera and the landmark, so the frame says "this tower, at THIS
   *  track" instead of framing a tower against whatever is behind it. Cached
   *  on the track, keyed by the record, and never written onto the record: the
   *  props registry is shared with everything else that reads scenery. */
  function lmFace(track, r) {
    const cache = track._fbLmFace || (track._fbLmFace = new Map());
    if (cache.has(r)) return cache.get(r);
    const pts = bounds(track).pts;
    let best = Infinity, bx = r.x, bz = r.z;
    for (let j = 0; j < pts.length; j++) {
      const d = Math.hypot(r.x - pts[j][0], r.z - pts[j][2]);
      if (d < best) { best = d; bx = pts[j][0]; bz = pts[j][2]; }
    }
    const a = Math.atan2(bz - r.z, bx - r.x);
    cache.set(r, a);
    return a;
  }

  /* A LANDMARK SHOT STANDS ON THE TRACK SIDE, NOT A BLOCK BEYOND IT. The eye
     is `distK` landmark sizes out, and a size is the landmark's HEIGHT, so a
     170 m Las Vegas tower 60 m from the road put the eye 157-170 m past the
     track, inside the next tower along, and the planned lift then cleared
     that one by 40 m. Past LM_REACH beyond the landmark's own distance to the
     centreline the extra distance is taken at a quarter: the dolly between the
     two ends survives, the overshoot does not. */
  const LM_REACH = 40, LM_REACH_MIN = 60;
  function lmNear(track, r) {
    const cache = track._fbLmNear || (track._fbLmNear = new Map());
    if (cache.has(r)) return cache.get(r);
    const pr = Tracks.project(track, r.x, r.z, null, null, _pr);
    const d = pr && isFinite(pr.lat) ? Math.abs(pr.lat) : 0;
    cache.set(r, d);
    return d;
  }
  function lmDist(track, r, d) {
    const cap = Math.max(LM_REACH_MIN, lmNear(track, r) + LM_REACH);
    return d <= cap ? d : cap + (d - cap) * 0.25;
  }

  /** +1 when a corner turns LEFT (its outside is the road's +right), -1 when it
   *  turns right. The heading change is SUMMED in short steps across the apex:
   *  one comparison either side reads a hairpin backwards, because Monaco's
   *  Loews turns more than 180 degrees inside 60 m. A camera placement, the
   *  broadcast column — never a force on any car. */
  const _cA = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 10 };
  const _cB = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 10 };
  function cornerSide(track, n) {
    const cache = track._fbCornerSide || (track._fbCornerSide = {});
    const key = String(n === undefined ? 1 : n);
    if (cache[key] !== undefined) return cache[key];
    const s = cornerS(track, n === undefined ? 1 : n);
    // Each step: the next heading against this step's right vector, i.e. the
    // sine of the turn over 4 m. Swinging toward +right is a right-hander.
    let turnRight = 0;
    Tracks.sample(track, wrapS(track, s - 24), _cA);
    for (let i = -5; i <= 6; i++) {
      Tracks.sample(track, wrapS(track, s + i * 4), _cB);
      turnRight += _cB.t[0] * _cA.r[0] + _cB.t[2] * _cA.r[2];
      for (let j = 0; j < 3; j++) { _cA.t[j] = _cB.t[j]; _cA.r[j] = _cB.r[j]; }
    }
    cache[key] = turnRight > 0 ? -1 : 1;
    return cache[key];
  }

  /* A TRACKSIDE CAMERA STANDS AT THE FENCE. On a street circuit the outside of
     a corner is a building a few metres past the barrier, so a lateral offset
     that frames an open circuit well lands the eye inside a block — lifted
     30 m over Monaco's Ste Devote — or out over another stretch of road across
     a hairpin, staring down at tarmac. Capping |x| just beyond this side's
     barrier keeps the shot on the fence line. STREET circuits only: past an
     open circuit's barrier is run-off and trees, and Monza's chicane barriers
     sit 8 m out — capping there pulled good shots onto the kerbs. */
  const FENCE = 1.5;              // metres beyond the barrier line

  /** A track pose's lateral offset in the road's +right frame, capped at the
   *  fence at arc `s`. Capped per ENDPOINT, never along a move: barrier
   *  distances step between nodes, and a per-frame cap would print that step
   *  onto the camera path. */
  function poseX(track, pose, s) {
    let x = pose.x || 0;
    if (pose.at === "corner" && x) x *= cornerSide(track, pose.n);
    // A slot pose's x is relative to THAT car, so "x: 0" is right behind it.
    if (pose.at === "slot") { const k = slotIndex(pose); x += slotX(track, k, wrapS(track, (track.total || 1) - POLE_BACK - k * GRID_SPACING)); }
    if (x && track.def && track.def.street && Tracks.wallAt) {
      const w = Tracks.wallAt(track, s, x > 0 ? 1 : -1);
      if (w > 0 && Math.abs(x) > w + FENCE) x = (x > 0 ? 1 : -1) * (w + FENCE);
    }
    return x;
  }

  /** A pose to a world point: arc → centreline, then lateral along the road's
   *  right vector, then height above the surface. */
  function posePoint(track, pose, out) {
    // WHOLE-CIRCUIT anchor: polar around the lap's centroid, in multiples of its
    // radius, so one establishing shot frames Monaco and Spa alike.
    if (pose.at === "centre") {
      const b = bounds(track);
      // CLAMPED: a multiple of the radius alone is a satellite (Monza, 0.85 of
      // ~800 m = 680 m up, a map with no scenery). These bounds are a helicopter's.
      // ZERO MEANS THE CENTROID. The clamps are for a camera; the establishing
      // shots' LOOK pose is {distR: 0, yR: 0}, "at the middle of the lap", and
      // clamping it too aimed every one of them at a point 200 m out towards the
      // start line and 55 m up — off-centre and above the horizon of a low shot.
      const dR = pose.distR === undefined ? 1.4 : pose.distR;
      const yR = pose.yR === undefined ? 0.5 : pose.yR;
      const d = dR > 0 ? Math.max(C_DMIN, Math.min(C_DMAX, dR * b.rad)) : 0;
      const h = yR > 0 ? Math.max(C_HMIN, Math.min(C_HMAX, yR * b.rad)) : yR * b.rad;
      const a = b.face + (pose.bear || 0);
      out[0] = b.x + Math.cos(a) * d;
      out[1] = b.y + h + (pose.y || 0);
      out[2] = b.z + Math.sin(a) * d;
      return out;
    }
    // LANDMARK anchor: polar around this circuit's own notable scenery, in
    // multiples of the landmark's size, so a 126 m tower is framed from further
    // out than a grandstand without a per-circuit number.
    if (pose.at === "landmark") {
      const lm = landmarks(track);
      // NO LANDMARK: the whole circuit instead. A "start + 20 m" fallback puts
      // a LOOK pose 8 m above an eye the same fallback puts at start + 12 m —
      // the camera stares straight up. A whole-circuit pose
      // keeps an eye an eye and a look a look (solve() swaps the whole shot for
      // landmarkFallback(); this is for callers that solve one pose).
      if (!lm.length) {
        const eye = (pose.distK || 0) > 0;
        return posePoint(track, { at: "centre", bear: pose.bear || 0, distR: eye ? 0.8 : 0, yR: eye ? 0.25 : 0 }, out);
      }
      const r = lm[Math.min(pose.rank || 0, lm.length - 1)];
      // HEIGHT FIRST, footprint at a discount. The longest side made a 162 m x
      // 21 m grandstand "162 m big", so Monza's was framed from ~290 m as a
      // sliver behind the trees; a tower's height is still its size. And a
      // floor, because a shot's `y` is in metres: Bahrain's 15 m pavilion,
      // framed from 1.6 of its own size, put a 12 m-high eye 29 m away looking
      // down at the roof.
      // Heights are of the part ABOVE GROUND (lmBase), centred on its middle.
      const size = lmSize(track, r);
      const d = lmDist(track, r, (pose.distK === undefined ? 0 : pose.distK) * size);
      const a = lmFace(track, r) + (pose.bear || 0);
      out[0] = r.x + Math.cos(a) * d;
      out[1] = lmMid(track, r) + (pose.yK === undefined ? 0 : pose.yK) * lmH(track, r) + (pose.y || 0);
      out[2] = r.z + Math.sin(a) * d;
      return out;
    }
    const s = anchorS(track, pose);
    Tracks.sample(track, s, _smp);
    const x = poseX(track, pose, s);
    out[0] = _smp.p[0] + _smp.r[0] * x;
    out[1] = _smp.p[1] + (pose.y || 0);
    out[2] = _smp.p[2] + _smp.r[2] * x;
    return out;
  }

  //
  // THE FREE CAMERA'S "COPY AS FLYBY POSE". A camera flown to a good spot is a
  // world point, and a world point is exactly what a shot list must not hold
  // (see the header: it names a different picture on every circuit). This
  // re-expresses the point in the anchor it is nearest, so the result can be
  // pasted into the editor and still means "just outside turn 3" rather than
  // "x = 412". Every answer is re-solved through posePoint() and the miss is
  // reported as `err`, so a caller never has to trust the inversion.

  const _inv = [0, 0, 0];
  const r2 = (n) => Math.round(n * 100) / 100;
  const r5 = (n) => Math.round(n * 1e5) / 1e5;
  function wrapAng(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }

  /** Arc distance from `s` to the nearest corner apex, signed along the lap. */
  function nearestCorner(track, s) {
    cornerS(track, 1);                           // fills track._fbCorners
    const cs = track._fbCorners || [], total = track.total || 1;
    let best = null;
    for (let i = 0; i < cs.length; i++) {
      if (!cs[i] || typeof cs[i].f !== "number") continue;
      let off = s - cs[i].f * total;
      off -= Math.round(off / total) * total;    // wrap into (-total/2, total/2]
      if (!best || Math.abs(off) < Math.abs(best.off)) best = { n: i + 1, off };
    }
    return best;
  }

  function trackPose(track, p, opts) {
    const pr = Tracks.project(track, p[0], p[2], null, null, _pr);
    // project() measures `lat` along the interpolated right vector from the
    // nearest point on the node CHORD, but that vector is not square to the
    // chord inside a corner, and posePoint() walks it from sample(s). At 18 m
    // out on a Monza corner that is 0.8 m of miss. A few Newton steps in the
    // XZ plane solve posePoint's own equation, p = sample(s).p + r(s) * x.
    let s = pr.s, x = pr.lat;
    for (let it = 0; it < 4; it++) {
      Tracks.sample(track, s, _smp);
      const ex = p[0] - _smp.p[0] - _smp.r[0] * x, ez = p[2] - _smp.p[2] - _smp.r[2] * x;
      const tl = Math.hypot(_smp.t[0], _smp.t[2]) || 1, rl = Math.hypot(_smp.r[0], _smp.r[2]) || 1;
      s += (ex * _smp.t[0] + ez * _smp.t[2]) / tl;
      x += (ex * _smp.r[0] + ez * _smp.r[2]) / rl / rl;
    }
    s = wrapS(track, s); pr.s = s; pr.lat = x;
    Tracks.sample(track, s, _smp);
    const y = r2(p[1] - _smp.p[1]);
    const win = opts.cornerWindow == null ? 150 : opts.cornerWindow;
    const c = opts.at === "start" ? null : nearestCorner(track, pr.s);
    if (c && (opts.at === "corner" || Math.abs(c.off) <= win)) {
      // A corner's +x is its OUTSIDE (poseX multiplies by cornerSide), and the
      // side is ±1, so dividing it back out is multiplying by it.
      return { at: "corner", n: c.n, off: r2(c.off), x: r2(pr.lat * cornerSide(track, c.n)), y };
    }
    const total = track.total || 1;
    return { at: "start", off: r2(pr.s > total / 2 ? pr.s - total : pr.s), x: r2(pr.lat), y };
  }

  // posePoint's helicopter clamps, mirrored: a `centre` pose cannot say "closer
  // than 200 m" or "further than 850 m", so outside them it is not an answer.
  const C_DMIN = 200, C_DMAX = 850, C_HMIN = 55, C_HMAX = 190;
  function centrePose(track, p) {
    const b = bounds(track);
    const d = Math.hypot(p[0] - b.x, p[2] - b.z);
    if (d < C_DMIN || d > C_DMAX) return null;
    const dy = p[1] - b.y, h = Math.max(C_HMIN, Math.min(C_HMAX, dy));
    const pose = { at: "centre", bear: r5(wrapAng(Math.atan2(p[2] - b.z, p[0] - b.x) - b.face)),
      distR: r5(d / b.rad), yR: r5(h / b.rad) };
    if (Math.abs(dy - h) > 0.005) pose.y = r2(dy - h);   // the part the clamp cannot carry
    return pose;
  }

  function lmSize(track, r) { return Math.max(LM_MIN_SIZE, lmH(track, r), LM_SPAN * Math.max(r.w, r.d)); }

  /** The nearest landmark to `p` in XZ as {rank, r, d}, or null. */
  function nearestLandmark(track, p) {
    const lm = landmarks(track);
    let best = null;
    for (let i = 0; i < lm.length; i++) {
      const d = Math.hypot(p[0] - lm[i].x, p[2] - lm[i].z);
      if (!best || d < best.d) best = { rank: i, r: lm[i], d };
    }
    return best;
  }
  function landmarkPose(track, p, rank) {
    const lm = landmarks(track);
    if (!lm.length) return null;
    const i = Math.max(0, Math.min(rank | 0, lm.length - 1)), r = lm[i];
    const d = Math.hypot(p[0] - r.x, p[2] - r.z);
    const bear = d > 1e-6 ? wrapAng(Math.atan2(p[2] - r.z, p[0] - r.x) - lmFace(track, r)) : 0;
    // lmDist() inverted: past the reach cap a world metre is four authored ones.
    const cap = Math.max(LM_REACH_MIN, lmNear(track, r) + LM_REACH);
    const da = d <= cap ? d : cap + (d - cap) * 4;
    return { at: "landmark", rank: i, bear: r5(bear), distK: r5(da / lmSize(track, r)), yK: 0, y: r2(p[1] - lmMid(track, r)) };
  }

  /** A world point → the pose that names it, with its round-trip miss.
   *  opts.at: "auto" (default) | "track" | "corner" | "start" | "centre" | "landmark"
   *  opts.rank (landmark), opts.cornerWindow (m, default 150), opts.trackMax
   *  (m from the centreline beyond which "auto" stops anchoring on the road,
   *  default 80). "auto" picks the road when near it, then a landmark the point
   *  is within three sizes of, then the whole circuit — and the road whenever
   *  the others cannot represent the point, since a track pose always can. */
  function poseFromWorld(track, p, opts) {
    opts = opts || {};
    const at = opts.at || "auto";
    let pose = null;
    if (at === "centre") pose = centrePose(track, p);
    else if (at === "landmark") {
      const nl = opts.rank == null ? nearestLandmark(track, p) : null;
      pose = landmarkPose(track, p, opts.rank != null ? opts.rank : (nl ? nl.rank : 0));
    } else if (at === "auto") {
      const pr = Tracks.project(track, p[0], p[2], null, null, _pr);
      const trackMax = opts.trackMax == null ? 80 : opts.trackMax;
      if (pr.dist > trackMax) {
        const nl = nearestLandmark(track, p);
        if (nl && nl.d <= 3 * lmSize(track, nl.r)) pose = landmarkPose(track, p, nl.rank);
        else pose = centrePose(track, p);
      }
    }
    if (!pose) pose = trackPose(track, p, { at, cornerWindow: opts.cornerWindow });
    posePoint(track, pose, _inv);
    const err = Math.hypot(_inv[0] - p[0], _inv[1] - p[1], _inv[2] - p[2]);
    return { pose, err: Math.round(err * 1000) / 1000 };
  }

  /** The free camera's current view as a HELD one-shot list entry — eye and
   *  look both converted, same pose at both ends — ready for the editor. The
   *  look is anchored on the road unless the eye framed a landmark it is
   *  looking at, so a pan along the track later follows the track. */
  function shotFromView(track, eye, target, fov, opts) {
    opts = opts || {};
    const e = poseFromWorld(track, eye, opts);
    let lookOpts = { at: "track" };
    if (e.pose.at === "landmark") {
      const nl = nearestLandmark(track, target);
      if (nl && nl.rank === e.pose.rank && nl.d <= lmSize(track, nl.r)) lookOpts = { at: "landmark", rank: nl.rank };
    }
    const t = poseFromWorld(track, target, lookOpts);
    const f = Math.round((fov || 50) * 10) / 10;
    return {
      shot: { id: opts.id || "freecam", dur: opts.dur || 0.1, ease: "inOut",
        eye: [e.pose, Object.assign({}, e.pose)], look: [t.pose, Object.assign({}, t.pose)], fov: [f, f] },
      err: { eye: e.err, look: t.err },
    };
  }

  const EASE = {
    linear: (u) => u,
    in: (u) => u * u,
    out: (u) => 1 - (1 - u) * (1 - u),
    inOut: (u) => (u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u)),
  };

  function trackAnchored(p) {
    return p && p.at !== "centre" && p.at !== "landmark";
  }

  /** A MOVE ALONG THE TRACK FOLLOWS THE TRACK. A world-space lerp between two
   *  track-anchored poses cuts every corner (Bahrain's ~200 m closing grid shot
   *  left the road by up to 49 m), so such pairs interpolate in TRACK space (arc,
   *  lateral, height) and convert once; that also handles a move across the start
   *  line, where raw arc numbers jump by a lap. Pairs that are not track-anchored
   *  (whole-circuit and landmark orbits) still interpolate as world points. */
  function lerpPose(track, a, b, u, out) {
    if (trackAnchored(a) && trackAnchored(b)) {
      const total = track.total || 1;
      const sa = anchorS(track, a), sb = anchorS(track, b);
      let d = sb - sa;
      while (d > total / 2) d -= total;          // go the short way round the lap
      while (d < -total / 2) d += total;
      const xa = poseX(track, a, sa), xb = poseX(track, b, sb);
      Tracks.sample(track, wrapS(track, sa + d * u), _smp);
      const x = xa + (xb - xa) * u;
      out[0] = _smp.p[0] + _smp.r[0] * x;
      out[1] = _smp.p[1] + (a.y || 0) + ((b.y || 0) - (a.y || 0)) * u;
      out[2] = _smp.p[2] + _smp.r[2] * x;
      return out;
    }
    posePoint(track, a, _pa);
    posePoint(track, b, _pb);
    out[0] = _pa[0] + (_pb[0] - _pa[0]) * u;
    out[1] = _pa[1] + (_pb[1] - _pa[1]) * u;
    out[2] = _pa[2] + (_pb[2] - _pa[2]) * u;
    return out;
  }
  const _pa = [0, 0, 0], _pb = [0, 0, 0];

  /* NINE SHOTS OVER FLY_MS (24 s), ~2.4-3.1 s each. Durations stay fractions
     so retuning the budget rebalances all of them rather than truncating the
     last.

     PANS ARE SLOW AND SHORT. The first cut swung 0.45 rad in 1.2 s and read as a
     camera being yanked; the same 0.2 rad over 3 s reads as a crane.

     EVERY SHOT HAS A SUBJECT, and the bearings/sides are the relative ones the
     header describes, so the subject is the same thing on every circuit:
       wide        the start straight in the foreground, the lap behind it
       wide2       the far side of the lap, lower and closer
       landmark1/2 this circuit's own buildings, from the TRACK side, low,
                   looking UP so they stand against the sky with the circuit
                   in front of them (looking DOWN from above their centre
                   gives towers against grass, no horizon, no track)
       turn-*      from the OUTSIDE of the turn, raised like a trackside stand
       grid-crane  up behind the back row: the whole field, long lens
       grid        up the aisle between the columns, ending among the front
                   rows with the start gantry ahead */
  const DEFAULT = [
    // RACE START (#4745 C): the player's menu car rolls out of the pit lane (rollHero), broadcast-only.
    {
      id: "pit-exit", dur: 0.07, ease: "out", roll: "pitexit",
      eye: [{ at: "pitexit", off: -34, x: 0, y: 1.5 }, { at: "pitexit", off: -20, x: 0, y: 1.3 }],
      look: [{ at: "pitexit", off: 6, x: 0, y: 0.8 }, { at: "pitexit", off: 26, x: 0, y: 0.8 }],
      fov: [44, 38],
    },
    // ---- establish: where are we -------------------------------------------
    {
      id: "wide", dur: 0.07, ease: "inOut", sway: 0.35,
      eye: [{ at: "centre", bear: -0.30, distR: 1.10, yR: 0.36 },
            { at: "centre", bear: -0.12, distR: 1.00, yR: 0.32 }],
      look: [{ at: "centre", distR: 0, yR: 0 }, { at: "centre", distR: 0, yR: 0 }],
      fov: [36, 38],
    },
    {
      id: "wide2", dur: 0.06, ease: "inOut", sway: 0.25,
      eye: [{ at: "centre", bear: 2.35, distR: 0.80, yR: 0.30 },
            { at: "centre", bear: 2.55, distR: 0.70, yR: 0.25 }],
      look: [{ at: "centre", distR: 0, yR: 0 }, { at: "centre", distR: 0, yR: 0 }],
      fov: [36, 39],
    },
    // ---- this circuit in particular ----------------------------------------
    {
      id: "landmark1", dur: 0.08, ease: "inOut",
      eye: [{ at: "landmark", rank: 0, bear: -0.28, distK: 1.7, yK: -0.15, y: 12 },
            { at: "landmark", rank: 0, bear: -0.08, distK: 1.5, yK: -0.1, y: 12 }],
      look: [{ at: "landmark", rank: 0, distK: 0, yK: 0.2 }, { at: "landmark", rank: 0, distK: 0, yK: 0.25 }],
      fov: [38, 40],
    },
    {
      id: "landmark2", dur: 0.07, ease: "inOut",
      eye: [{ at: "landmark", rank: 1, bear: 0.30, distK: 1.8, yK: -0.1, y: 12 },
            { at: "landmark", rank: 1, bear: 0.10, distK: 1.6, yK: -0.05, y: 12 }],
      look: [{ at: "landmark", rank: 1, distK: 0, yK: 0.15 }, { at: "landmark", rank: 1, distK: 0, yK: 0.2 }],
      fov: [38, 41],
    },
    // ---- the corners you will actually drive --------------------------------
    {
      id: "turn-first", dur: 0.09, ease: "inOut",
      eye: [{ at: "corner", n: "first", off: -60, x: 16, y: 9 },
            { at: "corner", n: "first", off: 0, x: 18, y: 8 }],
      look: [{ at: "corner", n: "first", off: -12, x: 0, y: 0.6 },
             { at: "corner", n: "first", off: 30, x: 0, y: 0.6 }],
      fov: [38, 42],
    },
    {
      id: "turn-mid", dur: 0.09, ease: "inOut",
      eye: [{ at: "corner", n: "lore", off: -35, x: 16, y: 9 },
            { at: "corner", n: "lore", off: 0, x: 18, y: 8 }],
      // Held on the APEX and 20 m past it, not 15-55 m down the road: the lore
      // corner is often the slowest one, and past a 10 m hairpin that aim swung
      // behind the camera (frame-report, 16 circuits: 40 -> 52; renders agree).
      // An apex aim once filmed a kerb from above from a fence-line camera;
      // 16-18 m out and 8-9 m up, this one keeps the whole bend and its exit.
      look: [{ at: "corner", n: "lore", off: 0, x: 0, y: 0.6 },
             { at: "corner", n: "lore", off: 20, x: 0, y: 0.6 }],
      fov: [42, 44],
    },
    {
      id: "turn-late", dur: 0.09, ease: "inOut",
      eye: [{ at: "corner", n: "fastest", off: -35, x: 13, y: 6 },
            { at: "corner", n: "fastest", off: 20, x: 14, y: 5 }],
      look: [{ at: "corner", n: "fastest", off: 5, x: 0, y: 0.6 },
             { at: "corner", n: "fastest", off: 45, x: 0, y: 0.6 }],
      fov: [40, 43],
    },
    // ---- and then the grid you start from ------------------------------------
    // The road draws without slope-scaled depth bias (PR #248), so the grid can
    // be filmed from ahead of pole.
    {
      id: "grid-walk", dur: 0.07, ease: "inOut",
      // THE GRID WALK: head height, a slow dolly up the aisle (the pole anchor
      // is the centreline); a grid too small for the numbered slots (time trial,
      // duel) leaves it out. From the BACK half: from rows 5-6 only 20-26 % of
      // the grid stayed in frame (frame report, 2026-10-04); behind row 14,
      // 14-15 of 22 are ahead. The look stays on ONE column (slots 4 and 2):
      // 4 -> 3 crossed the aisle, a 6 m swing no squeeze can slow.
      eye: [{ at: "pole", off: -118, x: 0, y: 1.7 }, { at: "pole", off: -110, x: 0, y: 1.7 }],
      look: [{ at: "slot", n: 4, off: 0, x: 0, y: 0.6 }, { at: "slot", n: 2, off: 0, x: 0, y: 0.6 }],
      fov: [50, 46],
    },
    {
      id: "grid-crane", dur: 0.09, ease: "inOut",
      // A slow crane behind the back row, long lens, on the aisle's line and tight
      // behind the last row (from 6 m left, 38 m back Bahrain's crane filmed its
      // trackside hoarding across two thirds of the frame).
      eye: [{ at: "grid", off: -16, x: -1, y: 2.2 }, { at: "grid", off: -8, x: 0, y: 5.8 }],
      // Aimed at MID-GRID, not at pole: a grid that runs out of the final bend
      // (Bahrain's) puts pole round the corner, and the sightline to it crossed
      // the grandstand on the inside of the curve.
      look: [{ at: "grid", off: 45, x: 0, y: 0.8 }, { at: "grid", off: 85, x: 0, y: 0.8 }],
      fov: [30, 32],
    },
    {
      id: "grid-front", dur: 0.10, ease: "inOut",
      // THE FRONT ROW, FROM THE START LINE, looking back down the grid: pole big,
      // the field behind. Close and a little off the aisle: 40+ m out on a long
      // lens left the cars at 1-2 % of the frame and the eye inside Bahrain's and
      // Istanbul's grandstands (frame-report, eight circuits).
      eye: [{ at: "pole", off: 14, x: 3.5, y: 2.2 }, { at: "pole", off: 10, x: 2.5, y: 1.8 }],
      look: [{ at: "pole", off: -12, x: 0, y: 0.6 }, { at: "pole", off: -12, x: 0, y: 0.6 }],
      fov: [40, 40],
    },
    {
      id: "grid-mine", dur: 0.12, ease: "out",
      // YOUR CAR, in the slot the race starts you from (menuGridCars tells
      // FlybySeq which): a low push-in from two rows back, looking past it at the
      // lights — the frame the race's own camera takes over from.
      eye: [{ at: "slot", n: "player", off: -22, x: 0, y: 1.9 }, { at: "slot", n: "player", off: -9, x: 0, y: 1.5 }],
      look: [{ at: "slot", n: "player", off: 6, x: 0, y: 0.9 }, { at: "start", off: 30, x: 0, y: 1.2 }],
      fov: [36, 40],
    },
  ];
  const GRID_SHOTS = Object.freeze(DEFAULT.filter((shot) => /^grid/.test(shot.id || "")));
  function gridProgress(lightsLit) {
    const lit = Math.max(1, Math.min(3, lightsLit | 0));
    return (lit - 0.5) / 3;
  }
  /* Lights 1-3 film the flyby's own grid shots (G.flybyShots, withoutSlot'd) at
     its screen share, so its plans hold and YOUR CAR is a known slot (#7612). */
  const isGrid = (sh) => /^grid/.test(sh.id || "");
  let _cd = null, _cdKey;
  function countdownCue(lit, list) {
    if (!(list && list.some(isGrid) && list.every(fitsGrid))) {   // a skipped flyby leaves a list unfiltered for this grid
      if (_cdKey !== _slotKnown + "|" + _gridSize) { _cdKey = _slotKnown + "|" + _gridSize; _cd = withoutSlot(GRID_SHOTS); }
      list = _cd;
    }
    let tot = 0, g = 0, acc = 0;
    for (const sh of list) { tot += sh.dur || 0; if (isGrid(sh)) g += sh.dur || 0; }
    let w = gridProgress(lit) * g;
    for (const sh of list) {
      const d = sh.dur || 0;
      if (isGrid(sh)) { if (w <= d) return { u: (acc + w) / tot, shots: list }; w -= d; }
      acc += d;
    }
    return { u: gridProgress(lit), shots: list };
  }

  const _eye = [0, 0, 0], _tgt = [0, 0, 0];
  const _out = { eye: _eye, tgt: _tgt, fov: 50, index: 0, id: "", cut: false, lift: 0, corner: 0 };

  /* ONE CAR THROUGH EACH CORNER SHOT. The menu field is scenery: the player's
     menu model drives the baked racing line while a turn is on air, then goes
     back to its grid box. The apex is the midpoint; speedAt gives the travel
     window and displayed speed. Broadcast-only: never the player's physics, never
     after the countdown. The player's model, because the field renderer culls rivals more than
     550 m from the grid-seated player, while it always keeps that model. */
  let _heroCars = null, _hero = null, _heroHome = null;
  function restoreHero() {
    if (_hero && _heroHome) Object.assign(_hero, _heroHome);
  }
  function setHeroCars(cars) {
    if (cars === _heroCars) return;
    restoreHero();
    _heroCars = Array.isArray(cars) ? cars : null;
    _hero = _heroCars && (_heroCars.find((c) => c && c.isPlayer) || _heroCars[0]) || null;
    _heroHome = _hero ? {
      s: _hero.s, x: _hero.x, xVis: _hero.xVis, px: _hero.px, pz: _hero.pz, speed: _hero.speed,
      rPrevS: _hero.rPrevS, rPrevX: _hero.rPrevX, rPrevPx: _hero.rPrevPx, rPrevPz: _hero.rPrevPz,
    } : null;
  }
  const _heroSmp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 10 };
  function driveHero(track, apexS, t, seconds, cars) {
    if (cars !== undefined) setHeroCars(cars);
    if (!_hero || !track || typeof DrivingLine === "undefined" || !DrivingLine.speedAt ||
        typeof TrackLine === "undefined" || !TrackLine.at) return null;
    const apexV = DrivingLine.speedAt(apexS);
    if (!(apexV > 0)) return null;
    let s = apexS + (Math.max(0, Math.min(1, t)) - 0.5) * apexV * Math.max(0, seconds || 0);
    s %= track.total; if (s < 0) s += track.total;
    const line = TrackLine.at(track, s), v = DrivingLine.speedAt(s);
    return placeHero(track, s, line && isFinite(line.x) ? line.x : 0, v > 0 ? v : apexV);
  }
  function placeHero(track, s, x, speed) {
    Tracks.sample(track, s, _heroSmp);
    _hero.s = _hero.rPrevS = s; _hero.x = _hero.rPrevX = _hero.xVis = x;
    _hero.px = _hero.rPrevPx = _heroSmp.p[0] + _heroSmp.r[0] * x;
    _hero.pz = _hero.rPrevPz = _heroSmp.p[2] + _heroSmp.r[2] * x;
    _hero.speed = speed;
    return _hero;
  }

  /** Menu model along the pit-exit road, -30..+28 m of the line; restoreHero() undoes it. */
  function rollHero(track, t, cars) {
    if (cars !== undefined) setHeroCars(cars);
    if (!_hero || !track || !track.pit || !isFinite(track.pit.sOut) || typeof TrackLine === "undefined" || typeof Tracks === "undefined") return null;
    const s = wrapS(track, track.pit.sOut - 30 + 58 * Math.max(0, Math.min(1, t)));
    const lane = Tracks.pitLaneAt ? Tracks.pitLaneAt(track, s) : null;
    return placeHero(track, s, lane && isFinite(lane.centre) ? lane.centre : 0, 22);
  }

  /** The camera at `u` (0..1) through the whole sequence. Returns a POOLED
   *  object — read it, do not keep it. `cut` is true on the frame a new shot
   *  starts, so the caller can snap its damping instead of smearing the cut.
   *
   *  Beyond 1 the sequence holds on its last frame rather than looping: the
   *  screen is skippable, so a player who waits should not see it restart. */
  /** Plan `shots` before they play: a cold corner plan stalls at its cut (~0.2 s
   *  desktop, ~1 s phone). The opening WARM_NOW shots are planned at once, the rest
   *  one per timer slice. Plans go into planShot's cache, never through solve()
   *  (whose cut tracking a background call would disturb). A newer warm() retires
   *  an unfinished one. */
  const WARM_NOW = 2;
  let _warmGen = 0;
  function warm(track, shots) {
    const list = bindCorners(track, (shots && shots.length) ? shots : DEFAULT);
    let total = 0;
    for (let i = 0; i < list.length; i++) total += list[i].dur || 0;
    if (!(total > 0)) return;
    const gen = ++_warmGen;
    const plan = (i) => { const sh = landmarkFallback(track, list[i]); planShot(track, sh, (sh.dur || 1) / total); };
    for (let i = 0; i < Math.min(WARM_NOW, list.length); i++) plan(i);
    let i = WARM_NOW;
    const next = () => { if (gen !== _warmGen || i >= list.length) return; plan(i++); setTimeout(next, 0); };
    if (i < list.length) setTimeout(next, 0);
  }
  /** Retire an unfinished warm(): the race started (or the screen closed), and
   *  its remaining plans would only stall the countdown. */
  function cancelWarm() { _warmGen++; }
  // The SAME array when nothing is dropped: bindCorners and the plans cache by identity.
  /** The same plans as warm(), one SLICE of a shot per call (a judged frame
   *  or a planned eye, planShotG), for a caller that owns the pacing (the menu,
   *  between its idle slices). step() → true when all are planned. */
  function planSteps(track, shots) {
    const list = bindCorners(track, (shots && shots.length) ? shots : DEFAULT);
    let total = 0, i = 0, it = null;
    for (let j = 0; j < list.length; j++) total += list[j].dur || 0;
    return () => {
      if (!(total > 0)) return true;
      if (!it) {
        if (i >= list.length) return true;
        const sh = landmarkFallback(track, list[i++]);
        it = planShotG(track, sh, (sh.dur || 1) / total);
      }
      if (!it.next().done) return false;
      it = null;
      return i >= list.length;
    };
  }
  const withoutSlot = (list) => { const out = list.filter(fitsGrid); return out.length && out.length < list.length ? out : list; };
  /** Every shot that films the standing grid, gone: a real race joined mid-race
   *  (a rolling start) or watched back has no grid to show, and the field
   *  seated for these shots is the game's order, not the real one. Durations
   *  are fractions, so the rest share the budget (as withoutSlot's do). */
  const FILMS_GRID = { grid: 1, pole: 1, slot: 1 };   // the anchors that frame the standing field (grid-front stands at pole)
  const filmsGrid = (sh) => [sh.eye[0], sh.eye[1], sh.look[0], sh.look[1]].some((p) => p && FILMS_GRID[p.at]);
  const withoutGrid = (list) => { const out = list.filter((sh) => !filmsGrid(sh)); return out.length ? out : list; };
  /** WHICH SHOT IS ON AIR at flyby progress `u`, and how far through it (0..1)
   *  — the cut arithmetic solve() uses, with none of its planning, so a caller
   *  that only needs the shot's NAME (the loading card's grid graphic and its
   *  radio check, js/ui/loading-screen.js) pays nothing for it. Pure: binding
   *  corners and the landmark fallback never change an id or a duration. */
  function shotAt(u, shots) {
    const list = (shots && shots.length) ? shots : DEFAULT;
    let total = 0;
    for (let i = 0; i < list.length; i++) total += list[i].dur || 0;
    if (!(total > 0)) total = 1;
    let at = Math.max(0, Math.min(1, +u || 0)) * total, idx = 0, acc = 0;
    for (; idx < list.length - 1; idx++) {
      if (at < acc + (list[idx].dur || 0)) break;
      acc += list[idx].dur || 0;
    }
    const dur = list[idx].dur || 1;
    return { index: idx, id: list[idx].id || String(idx), t: Math.max(0, Math.min(1, (at - acc) / dur)), total };
  }
  /** Progress through `list` at the midpoint of `turn-first`. Hidden picker
   *  presents (game.js flybyProgress while `_menuGate.warm`) use this instead
   *  of 0: the opening `wide` shot is a whole-circuit look that level() aims
   *  at the horizon, so u=0 no longer draws the road/prop batches those frames
   *  exist to compile (track-switch-memory anti-vacuity: 39 ROs on llvmpipe).
   *  A list without that id (an edited sequence) keeps 0. */
  function warmProgress(list) {
    list = (list && list.length) ? list : DEFAULT;
    let tot = 0;
    for (let i = 0; i < list.length; i++) tot += list[i].dur || 0;
    if (!(tot > 0)) return 0;
    let acc = 0;
    for (let i = 0; i < list.length; i++) {
      const d = list[i].dur || 0;
      if (list[i].id === "turn-first") return (acc + 0.5 * d) / tot;
      acc += d;
    }
    return 0;
  }
  function solve(track, u, shots) {
    const list = bindCorners(track, (shots && shots.length) ? shots : DEFAULT);
    const on = shotAt(u, list), idx = on.index, t = on.t, total = on.total;
    const shot = landmarkFallback(track, list[idx]);
    const dur = shot.dur || 1;
    const e = (EASE[shot.ease] || EASE.inOut)(t);

    // The PLAN is the authored shot after every per-shot correction (grid
    // sightline, corner step-in, pan budget, lift profile) — see planShot().
    const plan = planShot(track, shot, dur / total);
    lerpPose(track, plan.eye[0], plan.eye[1], e, _eye);
    lerpPose(track, plan.look[0], plan.look[1], e, _tgt);
    const authoredY = _eye[1];
    // A shot that runs low along the track is trusted as authored (see onRoadPose).
    if (!plan.onRoad) {
      _eye[1] += liftAt(plan.prof, e);
      floorEye(track, clearEye(track, _eye));   // safety net only: the profile already cleared every sample
    }
    // How far the clearance had to lift this eye. A shot authored beside a
    // building lifts a metre or two; one authored INSIDE a grandstand lifts
    // twenty. Reported so the difference is measurable rather than a matter of
    // squinting at a height — the unit test and tools/shot/flyby.mjs both read it.
    _out.lift = _eye[1] - authoredY;
    _out.fov = (shot.fov ? shot.fov[0] + (shot.fov[1] - shot.fov[0]) * e : 50) * (plan.fovK || 1);
    _out.cut = idx !== _lastIdx;
    _lastIdx = idx;
    _out.index = idx;
    _out.id = shot.id || String(idx);
    // The corner this shot films, as the lap's turn number (bound: a role is a
    // number by now), or 0. The loading card marks it on its map (airCorner).
    const k = shotCorner(shot);
    _out.corner = _airCorner = typeof k === "number" && k > 0 ? k : 0;
    const reduced = reducedMotion();
    if (_out.corner) driveHero(track, cornerS(track, _out.corner), t, dur / total * _flyS);
    else if (shot.roll === "pitexit" && track.pit && !reduced) rollHero(track, t);   // reduced motion: the car waits on its box
    else restoreHero();
    const sway = swayAt(shot, t, reduced);
    if (sway) {
      let dx = _tgt[0] - _eye[0], dz = _tgt[2] - _eye[2], dl = Math.hypot(dx, dz) || 1;
      dx /= dl; dz /= dl; _eye[0] -= dz * sway; _eye[2] += dx * sway;
    }
    syncPresentation(presentation(u, list, reduced, on), _out.cut);
    return _out;
  }
  let _lastIdx = -1, _airCorner = 0;
  // Reduce-motion MediaQueryList cached once (perf P6); its .matches stays live.
  let _reduceMq = null;
  function reducedMotion() {
    if (!_reduceMq) {
      if (typeof matchMedia === "undefined") return false;
      _reduceMq = matchMedia("(prefers-reduced-motion: reduce)");
      if (!_reduceMq) return false;
    }
    return !!_reduceMq.matches;
  }
  /** The turn number the last solve() filmed, 0 for none (a grid, landmark or
   *  whole-circuit shot). Read by js/ui/loading-screen.js: shotAt() knows the
   *  shot's name but not its corner, which only exists once bindCorners() has
   *  resolved "first"/"slowest" against the built world. */
  function airCorner() { return _airCorner; }

  /* THE LIFT IS PLANNED PER SHOT, NOT DISCOVERED PER FRAME. clearEye() alone
     runs on the frame the eye enters a box, so the camera popped straight up
     mid-shot the instant it touched one: 17 m in a single frame on Monza's
     turn-late, 54 m on Shanghai's turn-mid, at 27 circuits. The shot's path is
     sampled once (LIFT_N points along the eased parameter), the lift each
     sample needs is recorded, and the lift at any point is the largest of
     those needs FADED linearly over LIFT_W of the shot either side — so the
     camera is already rising before it reaches the obstruction and settles
     after it.

     AND A CORNER SHOT IS MOVED IN BEFORE IT IS LIFTED. Only street circuits
     get the fence cap, so a corner eye 15-18 m out on an open circuit grazed
     Shanghai's, Mexico's and Sochi's trackside structures and was lifted 30-54
     m clear of them — a crane shot of a roof instead of a corner. When a
     corner shot needs more than LIFT_OK, both eyes step towards the road
     together, 1.5 m at a time (never inside IN_MIN of the centreline), and the
     least-lifted plan wins. Cached per shot object on the track; an edited
     list is new objects and recomputes. */
  const LIFT_N = 32, LIFT_W = 0.3, LIFT_OK = 4, IN_STEP = 1.5, IN_MIN = 9;

  /* TREES ARE OBSTACLES TO A PLAN, NOT TO A FRAME. Canopies are not in the
     solid set — a camera brushing a hedge is not a camera inside a wall, and
     lifting every frame over every pine would make forest circuits all crane
     — but a PLANNED eye should not sit in one: the frame report found Monza's
     turn-first eye inside a stone-pine canopy, a screen of leaves. So the
     plan's profile clears tall trees too (TREE_H up, their full box, TREE_M
     over the top), which is what the step-in then works to avoid, and the
     per-frame safety net (clearEye) still ignores them. */
  const TREES = ["pine", "stonePine", "cypress", "broadleafFall", "palm", "acacia", "tree"];
  const TREE_H = 8, TREE_M = 1;
  function treeBlockers(track) {
    if (track._fbTrees) return track._fbTrees;
    const out = [];
    const list = track.props && track.props.list;
    if (list) for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (r && r.h >= TREE_H && TREES.indexOf(r.kind) !== -1) out.push(r);
    }
    track._fbTrees = out;
    return out;
  }
  function clearTrees(track, eye) {
    const b = treeBlockers(track);
    const near = nearBoxes(track._fbTreeGrid || (track._fbTreeGrid = boxGrid(b)), eye[0], eye[2], 0);
    for (let n = 0; n < near.length; n++) {
      const r = b[near[n]];
      if (Math.abs(eye[0] - r.x) < r.w / 2 && Math.abs(eye[2] - r.z) < r.d / 2 &&
          eye[1] > r.y - r.h / 2 && eye[1] < r.y + r.h / 2 + TREE_M) eye[1] = r.y + r.h / 2 + TREE_M;
    }
    return eye;
  }

  const _lp = [0, 0, 0];
  /* The profile is SAMPLED, and the per-frame safety net is not: an eye that
     grazes a box's corner between two samples was lifted 27 m for one frame
     at Sochi's turn-late. So the plan clears solids with the safety net's
     margin PLUS half the widest gap between its samples — anything the net
     could catch between two samples, the plan has already cleared. */
  const _lq = [0, 0, 0];
  function profileOf(track, eye0, eye1) {
    const prof = new Float32Array(LIFT_N + 1);
    let max = 0, gap = 0;
    lerpPose(track, eye0, eye1, 0, _lq);
    for (let j = 1; j <= LIFT_N; j++) {
      lerpPose(track, eye0, eye1, j / LIFT_N, _lp);
      gap = Math.max(gap, Math.hypot(_lp[0] - _lq[0], _lp[1] - _lq[1], _lp[2] - _lq[2]));
      _lq[0] = _lp[0]; _lq[1] = _lp[1]; _lq[2] = _lp[2];
    }
    const m = FlybyClear.CLEAR_M + gap / 2 + 0.25;
    for (let j = 0; j <= LIFT_N; j++) {
      lerpPose(track, eye0, eye1, j / LIFT_N, _lp);
      const y0 = _lp[1];
      for (let k = 0; k < 3; k++) {
        const y = _lp[1];
        floorEye(track, clearTrees(track, clearEye(track, _lp, m)));
        if (_lp[1] === y) break;
      }
      prof[j] = _lp[1] - y0;
      if (prof[j] > max) max = prof[j];
    }
    return { prof: bridge(prof), max: max };
  }
  /* A LIFT HOLDS ACROSS A SHORT GAP. Two obstructions a little apart left the
     faded profile with a valley between them, and the camera dipped 8 m and
     rose again inside one shot (Mont-Tremblant's turn-late, through a pine
     wood with one clearing) — a bob, and at 20 m up a fast pitch. A valley
     narrower than BRIDGE of the shot is filled at the lower of its two sides. */
  const BRIDGE = 0.6;
  function bridge(prof) {
    const n = prof.length, w = Math.round(BRIDGE * (n - 1)), out = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      let l = 0, r = 0;
      for (let i = Math.max(0, j - w); i <= j; i++) if (prof[i] > l) l = prof[i];
      for (let i = j; i <= Math.min(n - 1, j + w); i++) if (prof[i] > r) r = prof[i];
      out[j] = Math.max(prof[j], Math.min(l, r));
    }
    return out;
  }
  /** A corner eye k steps towards the road; a landmark eye k steps towards its
   *  landmark (LM_STEP of the distance each, never under LM_IN_MIN of it). */
  const LM_STEP = 0.08, LM_IN_MIN = 0.6;
  function inset(pose, k) {
    if (pose.at === "landmark") {
      if (!((pose.distK || 0) > 0)) return pose;
      const o = Object.assign({}, pose);
      o.distK = pose.distK * Math.max(LM_IN_MIN, 1 - k * LM_STEP);
      return o;
    }
    const x = pose.x || 0, ax = Math.abs(x);
    if (pose.at !== "corner" || ax <= IN_MIN) return pose;
    const o = Object.assign({}, pose);
    o.x = (x > 0 ? 1 : -1) * Math.max(IN_MIN, ax - k * IN_STEP);
    return o;
  }

  /* NO LANDMARK TO FILM. A circuit with one landmark filmed it twice (the
     rank clamps), and one with none filmed the start line from 20 m up. A
     landmark shot whose rank this circuit does not have becomes a whole-circuit
     shot from a side the establishing shots do not use (FB_BEAR, by rank), so
     the sequence still has as many different pictures as it has shots. Cached
     per shot object, like the plan. */
  const FB_BEAR = [1.25, -1.75];
  function landmarkFallback(track, shot) {
    let rank = -1;
    const poses = [shot.eye[0], shot.eye[1], shot.look[0], shot.look[1]];
    for (let i = 0; i < 4; i++) if (poses[i] && poses[i].at === "landmark") rank = Math.max(rank, poses[i].rank || 0);
    if (rank < 0 || rank < landmarks(track).length) return shot;
    const cache = track._fbFallback || (track._fbFallback = new WeakMap());
    let fb = cache.get(shot);
    if (fb) return fb;
    const bear = FB_BEAR[Math.min(rank, FB_BEAR.length - 1)];
    fb = Object.assign({}, shot, {
      eye: [{ at: "centre", bear: bear - 0.1, distR: 0.75, yR: 0.24 },
            { at: "centre", bear: bear + 0.1, distR: 0.66, yR: 0.2 }],
      look: [{ at: "centre", distR: 0, yR: 0 }, { at: "centre", distR: 0, yR: 0 }],
    });
    cache.set(shot, fb);
    return fb;
  }

  /* A SIGHTLINE DOWN THE GRID STAYS OVER THE GRID. The grid shots look 60-110
     m up the road from an eye on the centreline; on a grid that runs out of a
     bend (Bahrain's, Jeddah's, Magny-Cours's) that chord crossed the infield —
     13.6 m past the road edge at Bahrain, a crane shot of the inside
     grandstand. A shot whose eye runs down the road (onRoadPose) and whose
     look is a road pose too has each look's LEAD over its eye shortened, in
     steps, until the chord stays within SIGHT_EDGE of the road edge at every
     sample, never below SIGHT_MIN of the authored lead. */
  const SIGHT_EDGE = 1, SIGHT_MIN = 0.3;
  const _sa = [0, 0, 0], _sb = [0, 0, 0], _sm = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 10 };
  // sightOff's own project bag — separate from module `_pr` so a nested
  // landmark score during planning cannot clobber a mid-segment projection.
  const _prSight = { s: 0, lat: 0, k: 0, heading: 0, dist: 0 };
  function arcDelta(track, a, b) {
    const total = track.total || 1;
    let d = anchorS(track, b) - anchorS(track, a);
    while (d > total / 2) d -= total;
    while (d < -total / 2) d += total;
    return d;
  }
  // The arc position lerpPose puts a track-anchored pose pair at for `u`.
  function lerpS(track, a, b, u) {
    const sa = anchorS(track, a);
    let d = anchorS(track, b) - sa;
    const total = track.total || 1;
    while (d > total / 2) d -= total;
    while (d < -total / 2) d += total;
    return sa + d * u;
  }
  // HINTED projection: both ends of every chord are road poses (planLook's
  // gate), so each sample's arc position is known to within the chord's own
  // sag, and the hint turns a full-lap scan (n nodes, 40 per call) into the
  // ±16-node window. Measured identical planShot looks across all 52 circuits.
  function sightOff(track, eye, look) {
    let worst = -Infinity;
    const total = track.total || 1;
    for (let j = 0; j <= 4; j++) {
      lerpPose(track, eye[0], eye[1], j / 4, _sa);
      lerpPose(track, look[0], look[1], j / 4, _sb);
      const se = lerpS(track, eye[0], eye[1], j / 4);
      let dl = lerpS(track, look[0], look[1], j / 4) - se;
      while (dl > total / 2) dl -= total;
      while (dl < -total / 2) dl += total;
      for (let k = 1; k <= 8; k++) {
        const f = k / 8;
        const pr = Tracks.project(track, _sa[0] + (_sb[0] - _sa[0]) * f, _sa[2] + (_sb[2] - _sa[2]) * f, se + dl * f, null, _prSight);
        if (!pr || !isFinite(pr.s)) continue;
        Tracks.sample(track, pr.s, _sm);
        const off = Math.abs(pr.lat) - (_sm.hw || 10);
        if (off > worst) worst = off;
      }
    }
    return worst;
  }
  function planLook(track, eye, look) {
    if (!(onRoadPose(eye[0]) && onRoadPose(eye[1]) && trackAnchored(look[0]) && trackAnchored(look[1]) &&
          look[0].at !== "corner" && look[1].at !== "corner")) return look;
    if (sightOff(track, eye, look) <= SIGHT_EDGE) return look;
    const lead = [arcDelta(track, eye[0], look[0]), arcDelta(track, eye[1], look[1])];
    let best = look;
    for (let f = 0.9; f >= SIGHT_MIN - 1e-9; f -= 0.1) {
      const cand = [0, 1].map((i) => Object.assign({}, look[i], { off: (look[i].off || 0) - (1 - f) * lead[i] }));
      best = cand;
      if (sightOff(track, eye, cand) <= SIGHT_EDGE) break;
    }
    return best;
  }

  /* PANS HAVE A SPEED LIMIT. Eye and look are interpolated separately, so a
     corner shot whose eye sweeps round the outside of a hairpin while its look
     slides through it turned the view 150-200 degrees a second at the ease's
     peak (Bahrain's turn-late 206, Monaco's turn-mid 152) — a whip pan, read
     as a glitch. The plan measures the peak rate over REF_S (the loading
     screen's FLY_MS; the unit test pins the two together) and, while it is
     over PAN_MAX, squeezes the shot's travel about its middle (both pairs, the
     same factor), down to PAN_MIN_K of it.

     PAN_MAX WAS 40 deg/s, and the frame report (tools/shot/frame-report.mjs,
     2026-10-04) flagged every corner shot on Monza, Spa and Monaco at 34-40
     deg/s with the eye sliding 50-93 deg/s past what it filmed: the limit was
     the whip, not the crane. Both are held to the report's own thresholds now
     (FAST_PAN 25, FAST_MOVE 30): the PAN is the view direction's turn rate, the
     PARALLAX the eye's speed over its distance to the target (100 m/s is a
     crawl 800 m out and a blur 10 m from a car). */
  const REF_S = 20, PAN_MAX = 25 * Math.PI / 180, PARA_MAX = 30 * Math.PI / 180, PAN_K = 0.85, PAN_MIN_K = 0.03, PAN_N = 48;
  const _pe = [0, 0, 0], _pt = [0, 0, 0];
  /** The shot's worst motion as a multiple of its budget: > 1 is too fast. */
  function panRate(track, shot, frac, eye, look, prof) {
    const ease = EASE[shot.ease] || EASE.inOut;
    let peak = 0, para = 0, px = 0, py = 0, pz = 0, ex = 0, ey = 0, ez = 0;
    for (let j = 0; j <= PAN_N; j++) {
      const e = ease(j / PAN_N);
      lerpPose(track, eye[0], eye[1], e, _pe);
      if (prof) _pe[1] += liftAt(prof, e);
      lerpPose(track, look[0], look[1], e, _pt);
      let dx = _pt[0] - _pe[0], dy = _pt[1] - _pe[1], dz = _pt[2] - _pe[2];
      const l = Math.hypot(dx, dy, dz) || 1;
      dx /= l; dy /= l; dz /= l;
      if (j) {
        const a = Math.acos(Math.max(-1, Math.min(1, dx * px + dy * py + dz * pz)));
        if (a > peak) peak = a;
        const m = Math.hypot(_pe[0] - ex, _pe[1] - ey, _pe[2] - ez) / l;
        if (m > para) para = m;
      }
      px = dx; py = dy; pz = dz; ex = _pe[0]; ey = _pe[1]; ez = _pe[2];
    }
    const per = PAN_N / (Math.max(1e-6, frac) * _flyS);
    return Math.max(peak * per / PAN_MAX, para * per / PARA_MAX);
  }
  /** The run's real length: a habitual skipper's flyby is 10 s, and every shot
   *  planned against REF_S's 20 panned at twice PAN_MAX. */
  const PAN_RUNGS = Math.floor(Math.log(PAN_MIN_K) / Math.log(PAN_K) + 1e-9);   // 0.85^21 = 0.033: the walk's last rung (0.103 left a lift ramp whipping at the bottom)
  let _flyS = REF_S;
  function setDuration(ms) { _flyS = ms > 0 ? ms / 1000 : REF_S; }
  // Memoised per frame (#7348); an in-place retime/reorder changes the key.
  let _bList = null, _bKey = NaN, _bTot = NaN, _bOut = [];
  function boundaries(shots) {
    const list = (shots && shots.length) ? shots : DEFAULT;
    let total = 0, key = list.length;
    for (let i = 0; i < list.length; i++) { const d = list[i].dur || 0; total += d; key += d * (i + 1); }
    if (list === _bList && key === _bKey && total === _bTot) return _bOut;
    const out = [];
    if (total > 0) { let acc = 0; for (let i = 0; i < list.length - 1; i++) { acc += list[i].dur || 0; out.push(acc / total); } }
    _bList = list; _bKey = key; _bTot = total; _bOut = out;
    return out;
  }
  const DIP_MS = 150, REDUCED_DIP_MS = 300;
  // `on` (optional): the caller's shotAt(u, shots).
  function presentation(u, shots, reduced, on) {
    if (!on) on = shotAt(u, shots);
    const cuts = boundaries(shots);
    let near = Infinity;
    for (const cut of cuts) near = Math.min(near, Math.abs((+u || 0) - cut) * _flyS * 1000);
    const dipMs = reduced ? REDUCED_DIP_MS : DIP_MS;
    const id = on.id || "";
    return {
      dip: near < dipMs ? 1 - near / dipMs : 0,
      dipMs,
      sectors: id === "wide" ? on.t : (/^wide/.test(id) ? 1 : 0),
    };
  }
  function swayAt(shot, t, reduced) {
    if (reduced || !(shot && shot.sway > 0)) return 0;
    return shot.sway * Math.sin(Math.max(0, Math.min(1, t)) * Math.PI * 2);
  }
  let _dipTimer = 0;
  let _loadingEl = null, _sectorsMilli = NaN;
  function syncPresentation(p, cut) {
    if (typeof document === "undefined" || !document.getElementById) return;
    if (!_loadingEl || _loadingEl.isConnected === false) { _loadingEl = document.getElementById("loading"); _sectorsMilli = NaN; }
    const el = _loadingEl;
    if (!el || !el.dataset || el.dataset.phase !== "run") { _sectorsMilli = NaN; return; }
    // A DOM write only when the shown value moves (#7678): this runs every flyby frame.
    const milli = p.sectors > 0 ? Math.round(p.sectors * 1000) : -1;
    if (milli !== _sectorsMilli) { _sectorsMilli = milli; el.dataset.sectors = milli >= 0 ? p.sectors.toFixed(3) : ""; }
    if (!cut) return;
    el.dataset.dip = "";
    if (el.animate) el.animate([{ opacity: 1 }, { opacity: 0.78 }, { opacity: 1 }], { duration: p.dipMs, easing: "ease-in-out" });
    clearTimeout(_dipTimer);
    _dipTimer = setTimeout(() => { if (el.dataset) delete el.dataset.dip; }, p.dipMs);
  }
  function squeeze(track, pair, k) {
    const a = pair[0], b = pair[1];
    if (k === 1) return pair;
    if (trackAnchored(a) && trackAnchored(b)) {
      const d = arcDelta(track, a, b) * (1 - k) / 2;
      if (!d) return pair;
      return [Object.assign({}, a, { off: (a.off || 0) + d }), Object.assign({}, b, { off: (b.off || 0) - d })];
    }
    if (a.at === b.at && (a.at === "centre" || a.at === "landmark") && (a.bear || 0) !== (b.bear || 0)) {
      const d = ((b.bear || 0) - (a.bear || 0)) * (1 - k) / 2;
      return [Object.assign({}, a, { bear: (a.bear || 0) + d }), Object.assign({}, b, { bear: (b.bear || 0) - d })];
    }
    return pair;
  }

  /** Eye poses with the least lift: authored, else stepped in (corners towards
   *  the road, landmarks towards the landmark), the least-lifted winning. */
  function planEye(track, eye) {
    const e0 = eye[0], e1 = eye[1];
    let best = profileOf(track, e0, e1), out = eye;
    if (best.max > LIFT_OK && (e0.at === "corner" || e1.at === "corner" || e0.at === "landmark" || e1.at === "landmark")) {
      for (let k = 1; k <= 8; k++) {
        const a = inset(e0, k), b = inset(e1, k);
        if (a === e0 && b === e1) break;
        const p = profileOf(track, a, b);
        if (p.max < best.max) { best = p; out = [a, b]; }
        if (p.max <= LIFT_OK) break;
      }
      // STEPPING IN CAN RUN OUT OF ROOM: a thin structure or a treeline standing
      // AT the fence (Sochi's turn-mid, 16 m of sparse hull at 9 m out) is in
      // the way at every inset. Stepping OUT past it, OUT_STEP at a time to
      // OUT_MAX, is the other side of the same obstacle; still the least lift wins.
      for (let k = 1; best.max > LIFT_OK && k <= OUT_N; k++) {
        const a = outset(e0, k), b = outset(e1, k);
        if (a === e0 && b === e1) break;
        const p = profileOf(track, a, b);
        if (p.max < best.max - 0.5) { best = p; out = [a, b]; }
      }
      // Last, SLIDE the move: a corner eye along the arc, a landmark eye round
      // its landmark. An obstruction at one END of a move (Istanbul's turn-mid
      // began inside a 24 m hull and craned down out of it) is often a few
      // metres from a clean start.
      const base = out;
      for (let i = 0; best.max > LIFT_OK && i < NUDGE.length; i++) {
        const a = nudge(base[0], NUDGE[i]), b = nudge(base[1], NUDGE[i]);
        if (a === base[0] && b === base[1]) continue;
        const p = profileOf(track, a, b);
        if (p.max < best.max - 0.5) { best = p; out = [a, b]; }
      }
      // A CORNER WALLED IN BY TREES has no clear eye at the fence at any
      // inset, outset or slide (Mont-Tremblant's turn-late craned 17-21 m up a
      // pine wood and still looked through canopy). Last resort: drop to the
      // road's OUTER EDGE, low — nothing grows on the tarmac, and a road-level
      // camera looks down the tree tunnel at the corner instead of over it.
      if (best.max > TREE_ROAD && e0.at === "corner" && e1.at === "corner") {
        const a = roadEdge(e0), b = roadEdge(e1);
        const p = profileOf(track, a, b);
        if (p.max < best.max) { best = p; out = [a, b]; }
      }
    }
    return { eye: out, prof: best.prof };
  }
  const TREE_ROAD = 8, EDGE_X = 5.5, EDGE_Y = 3.2;
  function roadEdge(pose) {
    const o = Object.assign({}, pose);
    o.x = (pose.x >= 0 ? 1 : -1) * EDGE_X;
    o.y = Math.min(pose.y || EDGE_Y, EDGE_Y);
    return o;
  }
  const NUDGE = [1, -1, 2, -2];
  function nudge(pose, k) {
    if (pose.at === "corner") return Object.assign({}, pose, { off: (pose.off || 0) + k * 8 });
    if (pose.at === "landmark" && (pose.distK || 0) > 0) return Object.assign({}, pose, { bear: (pose.bear || 0) + k * 0.2 });
    return pose;
  }
  const OUT_STEP = 2, OUT_N = 6, OUT_MAX = 30;
  function outset(pose, k) {
    const x = pose.x || 0, ax = Math.abs(x);
    if (pose.at !== "corner" || !x) return pose;
    const o = Object.assign({}, pose);
    o.x = (x > 0 ? 1 : -1) * Math.min(OUT_MAX, ax + k * OUT_STEP);
    return o;
  }

  /* AN EYE THAT STAYS OUT OF THE SCENERY CAN STILL BE BEHIND IT. Everything
     above keeps the eye from standing IN a box; nothing asked what stood
     between the eye and the shot's subject, and the frame report found it
     systematic (2026-10-04): Monza's turn-first framed a grandstand across the
     whole left third at 7 m (score 9), Spa's landmark2 a pine at 3 m, the
     wide shots saw 15-47 % of the lap through the forest. So every shot is
     JUDGED before it is kept: FlybySight.frame() casts the start, middle and
     end of the move against the same box model the report uses, and a shot
     whose subject is lost to a near occluder (> NEAR_SUBJ), whose nearest
     30 m fills a third (> NEAR_THIRD), or whose cost is over FRAME_OK, tries
     the alternatives in order — BACK OFF along the outside, RAISE, then
     MIRROR to the other side — and keeps the first that passes, else the
     cheapest. A whole-circuit shot evaluates every azimuth and three heights
     and keeps the one that sees the most lap. Eyes only — the subject is the
     author's, and so is the look, except a whole-circuit shot's TILT (level()
     below). Cached in the plan, like the lift. */
  // An eye ON the road (the grid shots, at head height) is held close to the
  // report's own NEAR_OBSTRUCTION (nearObsThirdPct 25): Monaco's grid walk
  // passed at 0.4 with the barrier across 31 % of its left third, when 12 m on
  // and 5 m across was clear. 0.28, not 0.25: this raster reads a few points
  // high, and at 0.25 Mexico's clean walk (19 % in the report) re-planned to
  // a worse one. Off the road the looser 0.4 stands (the fleet audit is tuned to it).
  const NEAR_ROAD = 0.28;
  const NEAR_SUBJ = 0.25, NEAR_THIRD = 0.4, FRAME_OK = 20, FRAME_TIE = 0.1, FRAME_MISS = 5, FRAME_FAST = 15, FRAME_PLANS = 3, FRAME_SCREEN = 8;
  const _fe = [0, 0, 0], _ft = [0, 0, 0];
  const _fs = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 10 };

  /** The points a shot is ABOUT, read off its look — the frame report's own
   *  subjects (tools/shot/frame-report.mjs subjectFor), thinner. */
  function subjectOf(track, shot) {
    const cache = track._fbSubj || (track._fbSubj = new WeakMap());
    const hit = cache.get(shot);
    if (hit && hit.n === _gridSize) return hit.subj;
    const a = shot.look[0] || {}, b = shot.look[1] || a, L = track.total || 1;
    const road = (s0, s1, step, lats) => {
      const pts = [];
      for (let s = s0; s <= s1; s += step) {
        Tracks.sample(track, wrapS(track, s), _fs);
        const rl = Math.hypot(_fs.r[0], _fs.r[2]) || 1;
        for (let i = 0; i < lats.length; i++) {
          const l = lats[i] * _fs.hw;
          pts.push([_fs.p[0] + _fs.r[0] / rl * l, _fs.p[1] + 0.3, _fs.p[2] + _fs.r[2] / rl * l]);
        }
      }
      return pts;
    };
    let subj = null;
    if (a.at === "landmark") {
      const lm = landmarks(track);
      if (lm.length) {
        const rec = lm[Math.min(a.rank || 0, lm.length - 1)], pts = [];
        for (const fx of [-0.45, 0, 0.45]) for (const fy of [-0.45, 0, 0.45]) for (const fz of [-0.45, 0, 0.45]) {
          pts.push([rec.x + fx * rec.w, rec.y + fy * rec.h, rec.z + fz * rec.d]);
        }
        subj = { pts, skip: (bx) => bx.rec === rec, box: rec };
      }
    } else if (a.at === "centre") {
      subj = { pts: road(0, L - 1, L / 32, [-0.85, 0, 0.85]), lap: true };
    } else if (a.at === "corner") {
      const sc = cornerS(track, a.n || 1);
      const rel = (s) => { let d = s - sc; while (d > L / 2) d -= L; while (d < -L / 2) d += L; return d; };
      const lo = Math.min(rel(anchorS(track, a)), rel(anchorS(track, b)), 0) - 30;
      const hi = Math.max(rel(anchorS(track, a)), rel(anchorS(track, b)), 0) + 30;
      subj = { pts: road(sc + lo, sc + hi, 8, [-0.85, 0, 0.85]), strip: 3 };
    } else {
      // The standing field: one point mid-car and one at each end, every slot.
      const pts = [];
      for (let k = 0; k < _gridSize; k++) {
        const s = wrapS(track, L - POLE_BACK - k * GRID_SPACING);
        const x = slotX(track, k, s);
        Tracks.sample(track, s, _fs);
        const tl = Math.hypot(_fs.t[0], _fs.t[2]) || 1, fx = _fs.t[0] / tl, fz = _fs.t[2] / tl;
        const cx = _fs.p[0] + _fs.r[0] * x, cz = _fs.p[2] + _fs.r[2] * x, cy = _fs.p[1] + 0.5;
        pts.push([cx, cy + 0.3, cz], [cx + fx * 2.2, cy + 0.2, cz + fz * 2.2], [cx - fx * 2.2, cy + 0.2, cz - fz * 2.2]);
      }
      subj = pts.length ? { pts, field: true } : null;
    }
    cache.set(shot, { n: _gridSize, subj });
    return subj;
  }

  /** A candidate move, judged at its first, middle and last frame: the worst. */
  const FRAME_AT = [0, 0.5, 1], SCREEN_AT = [0, 1], SKETCH_AT = [0.5];
  /** The camera of a move at `e` into _fe/_ft, as solve() will film it; its fov. */
  function frameAt(track, shot, eye, look, prof, onRoad, e, fovK) {
    lerpPose(track, eye[0], eye[1], e, _fe);
    lerpPose(track, look[0], look[1], e, _ft);
    if (!onRoad) { if (prof) _fe[1] += liftAt(prof, e); floorEye(track, clearEye(track, _fe)); }
    return (shot.fov ? shot.fov[0] + (shot.fov[1] - shot.fov[0]) * e : 50) * (fovK || 1);
  }
  /* A PLAN IN SLICES (#6489). planShot is a generator underneath: it yields
     after each judged frame and each planned eye, so planSteps' caller (the
     menu, on a 3 ms budget) can stop between them — one whole shot was a
     104-200 ms task. The work and its order are unchanged; nothing in the
     module's scratch (_fe/_ft/_te/_tl) is live across a yield. */
  const drain = (it) => { for (;;) { const r = it.next(); if (r.done) return r.value; } };
  function* judgeMoveG(track, shot, eye, look, prof, onRoad, subj, at, coarse, fovK, withMix, lapCover) {
    const w = { cost: 0, near: 0, nearSubj: 0, inside: false, ground: 0, mixCost: 0, inF: 1, vis: 1, cover: null }, es = at || FRAME_AT;
    // `withMix`: the rest of the frame too (FlybySight.mix, a lap shot's
    // ground and sky) at the move's two ENDS, the worst added once — the end
    // that swings over open lawn is the one the report flags (Monza's wide:
    // 71 % at its start, 67 % mid-shot). Only level() pays for it.
    const mixed = withMix && subj.lap;
    for (let j = 0; j < es.length; j++) {
      const fov = frameAt(track, shot, eye, look, prof, onRoad, es[j], fovK);
      const f = FlybySight.frame(track, _fe, _ft, fov, subj, coarse, mixed && (j === 0 || j === es.length - 1), lapCover);
      if (f.mix) { w.ground = Math.max(w.ground, f.mix.ground); w.mixCost = Math.max(w.mixCost, f.mixCost); }
      if (f.cost - f.mixCost > w.cost) w.cost = f.cost - f.mixCost;
      if (f.near > w.near) w.near = f.near;
      if (f.nearSubj > w.nearSubj) w.nearSubj = f.nearSubj;
      if (f.inF < w.inF) w.inF = f.inF;
      if (f.vis < w.vis) w.vis = f.vis;
      if (f.cover != null && (w.cover == null || f.cover < w.cover)) w.cover = f.cover;
      if (f.inside) w.inside = true;
      // A landmark's ground, on THIS camera, before the yield. _fe/_ft are
      // scratch: menuFinish solves turn-first in the gap and frameAt would
      // leave that camera here for frameGround to read (#7965).
      if (subj.box && !coarse && j === es.length - 1) {
        const gFov = shot.fov ? (shot.fov[0] + shot.fov[1]) / 2 : 50;
        w.sight = FlybySight.mix(track, FlybySight.camera(_fe, _ft, gFov));
      }
      yield;
    }
    w.cost += w.mixCost;
    w.ok = !w.inside && w.nearSubj <= NEAR_SUBJ && w.near <= (onRoad ? NEAR_ROAD : NEAR_THIRD) && w.cost <= FRAME_OK;
    return w;
  }
  /** The most ground either end of a move shows (FlybySight.mix alone). */
  function* groundOf(track, shot, eye, look, prof, onRoad, fovK) {
    let g = 0;
    for (const e of [0, 1]) {
      const fov = frameAt(track, shot, eye, look, prof, onRoad, e, fovK);
      g = Math.max(g, FlybySight.mix(track, FlybySight.camera(_fe, _ft, fov)).ground);
      yield;
    }
    return g;
  }

  /* A WIDE SHOT KEEPS ITS HORIZON IN FRAME. The establishing shots look at the
     lap's centroid from a helicopter, and on a flat park circuit that is a
     frame of lawn: Monza's wide shots looked down 16 degrees with the horizon
     at the top edge and the report flagged 72-80 % of every frame ground
     (EMPTY_GROUND). level() takes the PLANNED eye and raises its look (TILT)
     just far enough that both ends clear FlybySight.GROUND_OK: the tilt that
     moves the horizon down by the excess (the rows a tilt pushes out of the
     bottom are open ground, so the share falls about a row for a row),
     judged in full and stepped once more if short, and kept only when the
     judgement is cheaper than the level frame's. The eye is the solver's;
     only the aim moves, and only on a whole-circuit look. (A coarse 32-ray
     mix read a tilt that took 16 rows of ground away as adding 7.) */
  const TILT_MAX = 0.7, TILT_PAD = 0.05;
  const _te = [0, 0, 0], _tl = [0, 0, 0];
  /** A whole-circuit look raised by `k` of the eye's height over it, at each end. */
  function tilt(track, eye, look, k) {
    return [0, 1].map((i) => {
      if (look[i].at !== "centre") return look[i];
      posePoint(track, eye[i], _te); posePoint(track, look[i], _tl);
      return Object.assign({}, look[i], { y: (look[i].y || 0) + k * Math.max(0, _te[1] - _tl[1]) });
    });
  }
  function* level(track, shot, frac, fin, onRoad, subj, fovK, best, cand, ref) {
    if (fin.look[0].at !== "centre" || fin.look[1].at !== "centre") return null;
    const eye = fin.pe.eye, prof = fin.pe.prof, ok = FlybySight.GROUND_OK;
    const g0 = yield* groundOf(track, shot, eye, fin.look, prof, onRoad, fovK);
    if (g0 <= ok) return null;
    const fov = frameAt(track, shot, eye, fin.look, prof, onRoad, 0.5, fovK);
    const H = _fe[1] - _ft[1], D = Math.hypot(_fe[0] - _ft[0], _fe[2] - _ft[2]);
    if (!(H > 1 && D > 1)) return null;
    // Lowering the horizon by a fraction `dr` of the frame's height takes
    // tan(pitch) up by 2 tan(fov/2) dr; the look rises D times that.
    const perRow = 2 * Math.tan(fov * Math.PI / 360) * D / H;
    // The untilted plan pays the same ground term on the same estimate; a
    // tilt is kept when its full judgement (ground included) is cheaper, even
    // one still a point or two over: the estimate counts the road as ground.
    // lapLoss (below) refuses the step that buys the ground flag by thinning
    // the lap into a thread. A tilt that only clears the horizon still pays.
    let bestCost = best.cost + (best.ok ? 0 : FRAME_MISS) + FlybySight.mixCost({ ground: g0, sky: 0 }), out = null;
    let dr = 0, g = g0;
    for (let n = 0; n < 3 && g > ok; n++) {
      dr += g - ok + TILT_PAD;
      const k = Math.min(TILT_MAX, dr * perRow), lk = tilt(track, eye, fin.look, k);
      if (!fin.fast && panRate(track, shot, frac, eye, lk, prof) > 1) break;
      const j = yield* judgeMoveG(track, shot, eye, lk, prof, onRoad, subj, FRAME_AT, false, fovK, true, true);
      g = j.ground;
      const cost = j.cost + (j.ok ? 0 : FRAME_MISS) + lapLoss(ref || best, j, cand, LAP_TILT, true);
      if (cost < bestCost) { bestCost = cost; out = { j, f: Object.assign({}, fin, { look: lk }) }; }
      if (k >= TILT_MAX) break;
    }
    return out;
  }

  /** The alternatives to an authored eye pair, in the order they are tried. */
  const ROAD_X = 8, ROAD_Y = 6;
  const LONG_LENS = 0.65, C_SCALE = [1, 1.4, 1.8], C_UP = [0, 6, 12, 22], C_SLIDE = [0, -25, 25, -50, 50, -90, 90, -120, 120], R_SLIDE = [0, -12, 12, -28, 28];
  const L_DIST = [1, 1.3, 0.75], L_UP = [0, 12, 24], L_TURN = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2];
  // A whole-circuit eye at the CREST — as high as it can stand and still look
  // at the centroid shallower than W_CREST — sees down into a forest: Spa's lap
  // was 34-44 % visible from 250 m through the pines. A height in metres would
  // be steep at Monaco's 470 m and timid at Spa's 850; null in W_UP is the crest.
  // ±1.2 rad: Monaco's wide2 sees its lap past the mountain only from there.
  const W_TURN = [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2], W_UP = [0, 60, null], W_CREST = 23 * Math.PI / 180;
  // HIGHER STILL, AIMED THE SAME. The crest was still a grazing look into the
  // far half of a big forest lap: Spa (rad 1230 m, the eye clamped 850 m out)
  // saw 45-48 % of it through the pines from 360 m up, under the report's 50 %.
  // From the 30 and 36 deg crests its look is RAISED (aimed()) until it looks
  // down at W_AIM, shallower than the fov's half-angle so the horizon stays in
  // frame (at 23 deg Hockenheim's raised frame was 76 % lawn, EMPTY_GROUND):
  // the extra height buys sightline, not lawn. Tried only in a second round,
  // for a lap the plain framings still see under W_HIGH_VIS of (planShot).
  const W_HIGH = [30 * Math.PI / 180, 36 * Math.PI / 180], W_AIM = 15 * Math.PI / 180;
  function centreD(track, p) {
    const b = bounds(track), dR = p.distR === undefined ? 1.4 : p.distR;
    return dR > 0 ? Math.max(C_DMIN, Math.min(C_DMAX, dR * b.rad)) : 0;
  }
  function crestY(track, p, ang) {
    if (p.at !== "centre") return 0;
    const b = bounds(track), yR = p.yR === undefined ? 0.5 : p.yR;
    const h = yR > 0 ? Math.max(C_HMIN, Math.min(C_HMAX, yR * b.rad)) : yR * b.rad;
    return Math.max(0, centreD(track, p) * Math.tan(ang || W_CREST) - h - (p.y || 0));
  }
  /** What a raised (W_HIGH) framing pays for the lap it lets out of frame: the
   *  report does not score a lap's in-frame share, so without this the cheapest
   *  high eye on Spa framed a third of the lap where the authored one framed
   *  62 %. LAP_SLACK of the authored share is free. */
  // …and for the road it thins: a high eye sees a thinner ribbon (Jeddah's and
  // Vegas's raised framings kept a third of their lap cover; the report's
  // SUBJECT_SMALL is 0.5 %). The planner's cover is only roughly on the report's
  // scale, so it pays twice: as a RATIO to the plain framing it replaces (under
  // LAP_THIN of it, LAP_THIN_K a unit) and under LAP_COVER of the frame.
  const LAP_SLACK = 0.08, LAP_LOSS = 200, LAP_TILT = 60, W_HIGH_VIS = 0.6, LAP_THIN = 0.5, LAP_THIN_K = 100, LAP_COVER = 0.006;
  // Subject size and lap share on every candidate, not only an `aim` eye.
  // An aim eye keeps the ratio term (the planner's cover is only roughly the
  // report's). A tilt (`lap`) pays lap share at LAP_TILT, because frame() does
  // not score a lap's in-frame fraction, and a thread (planner cover under
  // 0.4%, Hockenheim wide2's 0.31%) costs more than mixCost's flag. A tilt
  // that still holds 0.4% (Albert Park wide2's clearing step, 0.46%) does not.
  // A landmark
  // pays subjectFlag instead.
  function lapLoss(j0, j, cand, rate, lap) {
    const aimed = !!(cand && cand.aim), pct = j.cover == null ? null : j.cover * 100;
    let thin = 0;
    if (pct != null) {
      if (aimed) thin = Math.max(0, LAP_COVER - j.cover) * LAP_THIN_K * 100 + (j0.cover > 0 ? Math.max(0, LAP_THIN - j.cover / j0.cover) * LAP_THIN_K : 0);
      else if (lap && pct < 0.4) thin = 20;
    }
    if (!lap && !aimed) return 0;
    return thin + Math.max(0, (j0.inF || 0) - LAP_SLACK - j.inF) * (aimed ? (rate || LAP_LOSS) : LAP_TILT);
  }
  // A landmark under the report's 2% SUBJECT_SMALL flag. frame() already ramps
  // from 8%; 4 a point under 2% is what breaks a tie the ramp left within 0.3
  // (korea landmark2: box cover 1.3% vs 2.1%, the report 1.5% vs 3.6%).
  function subjectFlag(j, box) {
    if (!box || j.cover == null) return 0;
    return Math.max(0, 2 - j.cover * 100) * 4;
  }
  // Ground and sky the way the report scores them (0.5 a point over 70 / 65),
  // for a landmark frame() did not mix. The mix is the one judgeMoveG stored
  // on the judgement (w.sight) before it yielded. Full mix: a coarse one
  // missed a lawn frame and the bigger stand won. Only the screened few pay
  // for it.
  function frameGround(j) {
    const m = j && j.sight;
    if (!m) return 0;
    return Math.max(0, m.ground * 100 - 70) * 0.5 + Math.max(0, m.sky * 100 - 65) * 0.5;
  }
  /** A whole-circuit look raised until `eye` looks down at it no steeper than
   *  `pitch` (a W_HIGH framing's aim); any other look, or no pitch, as given. */
  function aimed(track, eye, look, pitch) {
    if (!pitch) return look;
    return [0, 1].map((i) => {
      if (look[i].at !== "centre") return look[i];
      posePoint(track, eye[i], _te); posePoint(track, look[i], _tl);
      const up = _te[1] - _tl[1] - Math.hypot(_te[0] - _tl[0], _te[2] - _tl[2]) * Math.tan(pitch);
      return up > 0 ? Object.assign({}, look[i], { y: (look[i].y || 0) + up }) : look[i];
    });
  }
  /** Every alternative eye pair, the AUTHORED pair first (index 0), each
   *  tagged with its tier. */
  function framings(track, shot) {
    const e0 = shot.eye[0], e1 = shot.eye[1], at = e0 && e0.at;
    const out = [];
    let tier = 0;
    const add = (o, fovK) => { const c = [Object.assign({}, e0, o(e0)), Object.assign({}, e1, o(e1))]; c.tier = tier; c.fovK = fovK || 1; out.push(c); };
    if (onRoadPose(e0) && onRoadPose(e1)) {
      // Down the road: stay on it (|x| <= 8, y <= 6), so the closing shots are
      // never lifted — the other side of the aisle, a step across (2.5 m, or 5
      // off a barrier), a step up.
      // Then the same a little up or down the road: an angled stand's
      // axis-aligned box can reach across the tarmac for 30 m (Suzuka's).
      const cap = (x) => Math.max(-ROAD_X, Math.min(ROAD_X, x));
      for (const ds of R_SLIDE) {
        tier++;
        for (const dy of [0, 1.5]) for (const dx of [0, null, 2.5, -2.5, 5, -5]) {
          add((p) => ({ x: dx === null ? -(p.x || 0) : cap((p.x || 0) + dx), y: Math.min(ROAD_Y, (p.y || 0) + dy), off: (p.off || 0) + ds }));
        }
      }
    } else if (at === "corner" && e1.at === "corner") {
      // Back off along the outside, then up, then the inside; then the same a
      // little up or down the road.
      for (const ds of C_SLIDE) for (const side of [1, -1]) {
        tier++;
        for (const dy of C_UP) for (const k of C_SCALE) {
          const o = (p) => ({ x: (p.x || 0) * k * side, y: (p.y || 0) + dy, off: (p.off || 0) + ds });
          add(o);
          // A far or high eye can take the LONG LENS: the corner the same size
          // in frame from out past the stands that hide it from close in.
          if (dy >= 12 || Math.abs(ds) >= 50) add(o, LONG_LENS);
        }
      }
    } else if (at === "landmark" && e1.at === "landmark") {
      for (const db of L_TURN) {
        if (db <= 0) tier++;   // a turn and its mirror are one tier
        for (const dy of L_UP) for (const k of L_DIST) add((p) => ({ distK: (p.distK || 0) * k, y: (p.y || 0) + dy, bear: (p.bear || 0) + db }));
      }
    } else if (at === "centre" && e1.at === "centre") {
      for (const dy of W_UP) {
        // The crest only where it is above the last fixed step (else it is that step again).
        if (dy === null && !(Math.min(crestY(track, e0), crestY(track, e1)) > W_UP[1] + 20)) continue;
        for (const db of W_TURN) add((p) => ({ bear: (p.bear || 0) + db, y: (p.y || 0) + (dy === null ? crestY(track, p) : dy) }));
      }
      let below = Math.max(W_UP[1], Math.min(crestY(track, e0), crestY(track, e1)));
      for (const ang of W_HIGH) {
        const up = Math.min(crestY(track, e0, ang), crestY(track, e1, ang));
        if (!(up > below + 20)) continue;   // the same step again
        below = up;
        for (const db of W_TURN) { add((p) => ({ bear: (p.bear || 0) + db, y: (p.y || 0) + crestY(track, p, ang) })); out[out.length - 1].aim = W_AIM; }
      }
    }
    return out;
  }

  /** The plan of `shot` at screen share `frac`, whole (planShotG one slice at a time). */
  function planShot(track, shot, frac) { return drain(planShotG(track, shot, frac)); }
  function* planShotG(track, shot, frac) {
    const cache = track._fbPlan || (track._fbPlan = new WeakMap());
    let plan = cache.get(shot);
    // REUSE WHAT STILL HOLDS. The slot is part of the key only for a shot aimed at
    // a slot, the grid size only for one aimed at the grid's back; and a plan made
    // for LESS screen time is squeezed at least as hard as this one needs (a list
    // that dropped a shot gives every other shot more time). Keying every shot on
    // the slot and the exact fraction threw the menu's plans away on most races.
    const secs = frac * _flyS, slot = usesSlot(shot) ? _playerSlot : -1, rows = usesGrid(shot) ? Math.min(GRID_ROWS, _gridSize) : -1;
    // …but only a plan made for NEARLY this much time: a plan squeezed for a
    // habitual skipper's 12 s flyby, reused once the flyby is 24 s again, played
    // the whole long flyby near-static until the track was rebuilt.
    const holds = (p) => !!p && p.secs <= secs + 1e-6 && p.secs >= secs * 0.8 && p.slot === slot && p.rows === rows;
    if (holds(plan)) return plan;
    const env = _flyS + "|" + _playerSlot + "|" + _gridSize;   // what the plan reads from the module, checked at the end
    const onRoad = onRoadPose(shot.eye[0]) && onRoadPose(shot.eye[1]);
    const noLift = new Float32Array(LIFT_N + 1);
    const at = function* (src, k) {
      const ey = squeeze(track, src.eye, k), lk = squeeze(track, src.look, k);
      const pe = onRoad ? { eye: ey, prof: noLift } : planEye(track, ey);
      const rate = panRate(track, shot, frac, pe.eye, lk, pe.prof);
      yield;
      return { k, pe, look: lk, rate, fast: rate > 1 };
    };
    const canSqueeze = (src) => squeeze(track, src.eye, 0.5) !== src.eye || squeeze(track, src.look, 0.5) !== src.look;
    // The widest travel under PAN_MAX, on the SAME 0.85^n ladder the planner has
    // always used (the fleet audit is tuned to those squeezes) — but found in 2-3
    // plans, not up to 14: the rate falls roughly with the travel, so the first
    // measurement predicts the rung; walk down while too fast, then up while the
    // rung above still passes. One planEye is up to ~30 ms on a dense circuit,
    // and walking down from the top cost 657 ms for one shot (Mont-Tremblant).
    const ladder = function* (src) {
      let best = yield* at(src, 1);
      if (best.fast && canSqueeze(src)) {   // else nothing to squeeze
        const rung = (n) => at(src, Math.pow(PAN_K, n));   // a generator: yield* it
        const ahead = (c) => Math.max(1, Math.ceil(Math.log(1 / c.rate) / Math.log(PAN_K)));   // rungs the rate says are left
        let lo = 0, n = Math.min(PAN_RUNGS, ahead(best));
        best = yield* rung(n);
        while (best.fast && n < PAN_RUNGS) { lo = n; best = yield* rung(n = Math.min(PAN_RUNGS, n + ahead(best))); }
        // Too fast at rung `lo`, passing at `n`: the highest passing rung between them.
        while (!best.fast && n - lo > 1) { const m = (lo + n) >> 1, c = yield* rung(m); if (c.fast) lo = m; else { n = m; best = c; } }
      }
      return best;
    };
    // The squeezed look keeps the sightline rule: re-plan it against the eye.
    const finish = (c) => ({ pe: c.pe, k: c.k, fast: c.fast, look: c.look !== shot.look ? planLook(track, c.pe.eye, c.look) : c.look });
    let fin = finish(yield* ladder({ eye: shot.eye, look: planLook(track, shot.eye, shot.look) })), framing = 0, fovK = 1;
    // THE FRAMING (see NEAR_SUBJ above): the plan as it will play, judged; an
    // alternative eye is planned at the same squeeze (down the ladder while it
    // is still too fast) and judged the same way.
    const subj = typeof FlybySight !== "undefined" ? subjectOf(track, shot) : null;
    // The scene the judged frames read, built in slices on a cold track (a pure memo: when it is built changes nothing).
    if (subj && FlybySight.sceneSteps) yield* FlybySight.sceneSteps(track);
    const tried = [];
    let picked = null, lapRef = null;
    if (subj) {
      const j0 = yield* judgeMoveG(track, shot, fin.pe.eye, fin.look, fin.pe.prof, onRoad, subj);
      let best = j0;
      tried.push(j0);
      if (!j0.ok || fin.fast || subj.lap) {
        // SCREEN every alternative at the authored squeeze, unplanned (the
        // per-frame safety net only — an eye in a canopy screens as inside),
        // then PLAN the few best and judge them as they will play.
        const k = fin.k, n0 = Math.round(Math.log(k) / Math.log(PAN_K)), cands = framings(track, shot);
        const lk0 = squeeze(track, shot.look, k);
        // Tier by tier (a corner's outside, then its inside, then a slide along
        // the road): a tier with a passing framing ends the screen.
        // A SKETCH first (the middle frame, coarse), then both ends of the
        // best few at full resolution.
        // Two rounds: the plain framings, then — only for a lap the best of
        // them still sees under W_HIGH_VIS of — the raised ones (W_HIGH), each
        // paying for lap it lets out of frame against that best (lapLoss).
        let bestCost = j0.cost + (j0.ok ? 0 : FRAME_MISS) + (fin.fast ? FRAME_FAST : 0) + subjectFlag(j0, subj.box), ref = j0;
        for (let round = 0; round < 2; round++) {
          if (round === 1) {
            if (!(subj.lap && best.vis < W_HIGH_VIS)) break;
            // Height buys sightline AND lawn: this round is judged with the
            // frame's ground/sky (FlybySight.mix) and its lap's cover, so the
            // incumbent pays them too.
            const jr = yield* judgeMoveG(track, shot, fin.pe.eye, fin.look, fin.pe.prof, onRoad, subj, FRAME_AT, false, fovK, true, true);
            bestCost += jr.cost - best.cost;
            ref = lapRef = jr;
          }
          // A tier whose SKETCH passed ends the screen, but a coarse middle frame
          // can pass where the planned move fails: then the screen resumes at the
          // next tier (Baku's turn-mid, judged at 852x393, kept a failing authored
          // eye at cost 30 where tier 8 passes at 7; #7952).
          for (let i = 1; i < cands.length;) {
            const sketched = [], screened = [];
            for (let pass = false; i < cands.length; i++) {
              if (!cands[i].aim !== !round) continue;
              if (pass && cands[i].tier !== cands[i - 1].tier) break;
              const ey = squeeze(track, cands[i], k), lk = aimed(track, ey, planLook(track, ey, lk0), cands[i].aim);
              // On the road the sketch sees the whole move: a grid walk clears a
              // barrier mid-shot and meets it at the start (Monaco's, 31 %), and
              // a passing middle frame (on a coarse raster) ended the search a tier too soon.
              const j = yield* judgeMoveG(track, shot, ey, lk, null, onRoad, subj, onRoad ? FRAME_AT : SKETCH_AT, !onRoad, cands[i].fovK, false, round === 1);
              const loss = lapLoss(ref, j, cands[i], LAP_LOSS, false) + subjectFlag(j, subj.box);
              sketched.push({ i, ey, lk, cost: j.cost + i * FRAME_TIE * 0.2 + loss });
              if (j.ok && !subj.lap) pass = true;
            }
            sketched.sort((a, b) => a.cost - b.cost);
            for (let m = 0; m < Math.min(FRAME_SCREEN, sketched.length); m++) {
              const c = sketched[m], j = yield* judgeMoveG(track, shot, c.ey, c.lk, null, onRoad, subj, SCREEN_AT, false, cands[c.i].fovK, false, round === 1);
              const loss = lapLoss(ref, j, cands[c.i], LAP_LOSS, false) + subjectFlag(j, subj.box);
              const ground = subj.box ? frameGround(j) : 0;
              screened.push({ i: c.i, cost: Math.max(j.cost + loss, c.cost) + ground + c.i * FRAME_TIE * 0.2 + (j.ok ? 0 : FRAME_MISS) });
            }
            screened.sort((a, b) => a.cost - b.cost);
            // A move still too fast at the ladder's last rung is a whip pan however
            // well framed: it pays like a missed framing.
            for (let m = 0; m < Math.min(FRAME_PLANS, screened.length); m++) {
              const i = screened[m].i, src = { eye: cands[i], look: aimed(track, cands[i], planLook(track, cands[i], shot.look), cands[i].aim) };
              let n = n0, c = yield* at(src, k);
              while (c.fast && n < PAN_RUNGS && canSqueeze(src)) c = yield* at(src, Math.pow(PAN_K, ++n));
              const f = finish(c), j = yield* judgeMoveG(track, shot, f.pe.eye, f.look, f.pe.prof, onRoad, subj, FRAME_AT, false, cands[i].fovK, round === 1, round === 1);
              tried.push(j);
              const loss = lapLoss(ref, j, cands[i], LAP_LOSS, false) + subjectFlag(j, subj.box);
              const ground = subj.box ? frameGround(j) : 0;
              const cost = j.cost + i * FRAME_TIE * 0.2 + (j.ok ? 0 : FRAME_MISS) + (f.fast ? FRAME_FAST : 0) + loss + ground;
              if (cost < bestCost) { bestCost = cost; fin = f; framing = i; fovK = cands[i].fovK; best = j; picked = cands[i]; }
              if (j.ok && !subj.lap) break;
            }
            if (best.ok) break;
          }
        }
      }
      if (subj.lap) {
        const lv = yield* level(track, shot, frac, fin, onRoad, subj, fovK, best, picked, lapRef);
        if (lv) { fin = lv.f; tried.push(lv.j); }
      }
    }
    plan = { eye: fin.pe.eye, look: fin.look, prof: fin.pe.prof, onRoad: onRoad, frac: frac, secs: secs, squeeze: fin.k, slot: slot, rows: rows,
             framing: framing, fovK: fovK, fast: !!fin.fast, tried: tried };
    // SLICED, THE MODULE CAN MOVE UNDER A PLAN (planSteps yields between its
    // frames): a duration or grid set mid-plan re-plans it whole, and a plan
    // another caller (solve) finished meanwhile is kept, so its identity holds.
    // Drained in one go neither can happen, so planShot is as it was.
    if (env !== _flyS + "|" + _playerSlot + "|" + _gridSize) return drain(planShotG(track, shot, frac));
    const held = cache.get(shot);
    if (holds(held)) return held;
    cache.set(shot, plan);
    return plan;
  }
  function liftAt(prof, e) {
    let best = 0;
    for (let j = 0; j <= LIFT_N; j++) {
      if (!(prof[j] > 0)) continue;
      const f = 1 - Math.abs(e - j / LIFT_N) / LIFT_W;
      if (f > 0 && prof[j] * f > best) best = prof[j] * f;
    }
    return best;
  }

  /* SESSION VARIANTS. Shots may carry `when: { night?, wet? }`. select() keeps
     one shot per id: an unconditional DEFAULT entry, or the matching variant
     with the most when-keys when the session qualifies. Night variants sit
     closer and lower so trackside lamps near the camera light the frame
     (Phase 3.1). Only an authored list carries them now: the shipped
     night/wet catalog (FlybyOverrides) never reached a session and was
     removed (#5995; revive it from git history). */
  const WHEN_KEYS = ["night", "wet"];
  // The session predicates are M4.isNight / M4.isWet (one home, #6858 item 1).
  const isNight = (info) => M4.isNight(info && info.tod, info && (info.track || info.def));
  const isWet = (info) => M4.isWet(info && info.weather);
  function whenMatch(when, info) {
    if (when == null) return true;
    if (typeof when !== "object" || Array.isArray(when)) return false;
    if (when.night != null && !!when.night !== isNight(info)) return false;
    if (when.wet != null && !!when.wet !== isWet(info)) return false;
    return true;
  }
  function whenScore(when) {
    if (!when || typeof when !== "object") return 0;
    let n = 0;
    for (let i = 0; i < WHEN_KEYS.length; i++) if (when[WHEN_KEYS[i]] != null) n++;
    return n;
  }
  /** True when `shot` still matches the shipped DEFAULT framing for its id —
   *  an authored signature must not be displaced by a generic night/wet variant. */
  function isStockShot(shot) {
    if (!shot || !shot.id) return false;
    const stock = DEFAULT.find((s) => s && s.id === shot.id);
    if (!stock) return false;
    const key = (s) => JSON.stringify({ eye: s.eye, look: s.look, fov: s.fov, dur: s.dur, ease: s.ease });
    return key(shot) === key(stock);
  }
  /** Pick the playable list for this session. Pure: never mutates `list`,
   *  which may be a catalog (shots plus when: entries). */
  function select(list, info) {
    if (!Array.isArray(list) || !list.length) return list || [];
    const session = info || {};
    const order = [], best = new Map();
    for (let i = 0; i < list.length; i++) {
      const shot = list[i];
      if (!shot || typeof shot !== "object") continue;
      if (!whenMatch(shot.when, session)) continue;
      const id = shot.id || ("#" + i);
      if (!best.has(id)) order.push(id);
      const prev = best.get(id);
      if (!prev) { best.set(id, shot); continue; }
      // A circuit signature (non-stock, no when) keeps the frame; session
      // variants only replace the shipped DEFAULT language.
      if (!prev.when && !isStockShot(prev) && shot.when) continue;
      if (whenScore(shot.when) > whenScore(prev.when)) best.set(id, shot);
    }
    return order.map((id) => best.get(id));
  }
  /* A DIFFERENT FLYBY EACH LOAD. The same nine shots on the fifth load of a
     circuit is a loading screen; the same LANGUAGE redrawn is a broadcast.
     vary() jitters the establishing bearings, sometimes films the second
     landmark first, sometimes runs a pan the other way, and draws the three
     corner shots from roles without repeats. The grid finale is fixed — it is
     the handoff to the race. Pure and seeded (never the sim RNG): the same
     seed is the same flyby, which is what the test holds it to. */
  const VARY_ROLES = ["first", "lore", "slowest", "fastest", "mid", "late"];
  function vary(list, seed, fit) {
    // One shot per id; a when: variant needs a session, and vary() has none.
    list = select(list || DEFAULT, null);
    if (fit !== false) list = list.filter(fitsGrid);   // durations renormalise in solve(); the menu passes false (the race's grid is not known yet)
    let h = (seed >>> 0) || 1;
    const rnd = () => { h ^= h << 13; h >>>= 0; h ^= h >>> 17; h ^= h << 5; h >>>= 0; return h / 4294967296; };
    const used = {}, swapLm = rnd() < 0.35;   // decided ONCE: swapping one landmark shot alone films the same landmark twice
    return list.map((shot) => {
      if (/^grid/.test(shot.id || "")) return shot;
      const o = JSON.parse(JSON.stringify(shot));
      const at = o.eye[0] && o.eye[0].at;
      if (at === "centre") { const j = (rnd() - 0.5) * 0.5; o.eye.forEach((p) => { p.bear = (p.bear || 0) + j; }); }
      if (at === "landmark" && swapLm) [o.eye, o.look].forEach((a) => a.forEach((p) => { p.rank = (p.rank | 0) === 0 ? 1 : 0; }));
      if (at === "corner") {
        const free = VARY_ROLES.filter((r) => !used[r]);
        const n = free.length ? free[Math.floor(rnd() * free.length)] : o.eye[0].n;
        used[n] = true;
        [o.eye, o.look].forEach((a) => a.forEach((p) => { if (p.at === "corner") p.n = n; }));
      } else if (rnd() < 0.4) { o.eye.reverse(); o.look.reverse(); o.fov.reverse(); }
      return o;
    });
  }

  /** Called when a run begins, so the first frame of the first shot reads as a
   *  cut and the camera does not glide in from wherever it last was. */
  function reset() { _lastIdx = -1; _airCorner = 0; }

  return {
    solve: viaStore(solve), shotAt, warmProgress, airCorner, reset, clearEye, floorEye, insideProp, blockers, isSolid, onRoadPose,
    landmarks, bounds, lmBase, landmarkFallback: viaStore(landmarkFallback), planShot: viaStore(planShot),
    anchorS, posePoint, cornerS, cornerSide, cornerTurn,
    poseFromWorld, shotFromView, select, whenMatch, vary, setPlayerSlot, slotIndex, slotKnown, withoutSlot, withoutGrid, countdownCue,
    bindCorners: viaStore(bindCorners), warm: viaStore(warm), cancelWarm, setDuration, planSteps: viaStore(planSteps),
    boundaries, presentation, syncPresentation, swayAt, setHeroCars, driveHero: viaStore(driveHero), rollHero: viaStore(rollHero), gridProgress,
    DEFAULT, GRID_SHOTS,
    FAR, FOG, NEAR, FENCE, REF_S, PAN_MAX, PARA_MAX,
  };
})();
Object.freeze(FlybySeq);

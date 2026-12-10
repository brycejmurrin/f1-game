"use strict";
/* Apex 26 — FLYBY MARKS: what a flyby shot is ABOUT on this circuit — its
 * landmarks (the built scenery it is recognised by), the lap's bounds, and its
 * corners (apex arc, role, turn, side). Carved out of js/camera/flyby-seq.js
 * (#9278 m1) behind the same FlybySeq.* names: FlybySeq destructures these at
 * eval, so this file loads immediately before it in the same lazy bundle.
 * Every cache lives on the track (`_fbLandmarks`, `_fbLm*`, `_fbBounds`,
 * `_fbCorners`, `_fbFilmable`, `_fbCornerSide`, `_fbBind`, `_fbBoundShot`);
 * FlybySeq's viaStore() adopts a track into its per-build store before
 * bindCorners runs, as before. Pose vocabulary: the header of flyby-seq.js. */
const FlybyMarks = (function () {
  const clamp = M4.clamp;
  const wrapS = (track, s) => TrackSpace.wrapS(track, s);
  const _smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 10 };
  const _pr = { s: 0, lat: 0, k: 0, heading: 0, dist: 0 };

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
    const g = FlybyClear.groundAt(track, r.x, r.z, top);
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
    else i = clamp(n | 0, 1, cs.length) - 1;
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
  // Every distinct CORNER a shot's poses name, in pose order (eye0, eye1,
  // look0, look1): the editor lets each pose pick its own, so binding only the
  // first left the others unbound roles that skipped the dedupe (#10662 C1).
  const poseN = (p) => (p.n === undefined ? 1 : p.n);
  function shotCorners(shot) {
    const poses = [shot.eye[0], shot.eye[1], shot.look[0], shot.look[1]], out = [];
    for (let i = 0; i < 4; i++) if (poses[i] && poses[i].at === "corner" && !out.includes(poseN(poses[i]))) out.push(poseN(poses[i]));
    return out;
  }
  function shotCorner(shot) { const c = shotCorners(shot); return c.length ? c[0] : null; }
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
    // A digit string ("3", as FlybyPanel.CORNER_NS and a pasted list write it)
    // is a number too: it never moves, and binds to the number 3 (#10662 C3).
    const numbered = (n) => typeof n !== "string" || /^\d+$/.test(n);
    if (!cs.length) { out = list.slice(); cache.set(list, out); return out; }
    for (let i = 0; i < list.length; i++) {
      for (const n of shotCorners(list[i])) if (numbered(n)) used.push(Math.min(cornerIndex(track, cs, n), cs.length - 1));
    }
    out = list.map((shot) => {
      const to = new Map();
      for (const n of shotCorners(shot)) if (typeof n === "string" && numbered(n)) to.set(n, Math.min(cornerIndex(track, cs, n), cs.length - 1));
      const roles = shotCorners(shot).filter((n) => !numbered(n));
      if (!roles.length && !to.size) return shot;
      for (const role of roles) {
        let k = Math.min(cornerIndex(track, cs, role), cs.length - 1);
        if (taken(k)) {
          const alt = roleRank(track, cs, role, k).filter((j) => !taken(j));
          if (alt.length) k = alt[0];
        }
        used.push(k);
        to.set(role, k);
      }
      // ONE bound copy per (shot, corners): a list re-filtered or re-bound reuses it,
      // so the plan cached on it (planShot) survives — the menu plans, the flyby plays.
      const memo = track._fbBoundShot || (track._fbBoundShot = new WeakMap());
      const byK = memo.get(shot) || (memo.set(shot, {}), memo.get(shot));
      const key = [...to.values()].join(",");
      if (byK[key]) return byK[key];
      const bind = (p) => (p && p.at === "corner" && to.has(poseN(p)) ? Object.assign({}, p, { n: to.get(poseN(p)) + 1 }) : p);
      return (byK[key] = Object.assign({}, shot, { eye: shot.eye.map(bind), look: shot.look.map(bind) }));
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
        const x = M4.wrapAngle(a - prev);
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

  return {
    landmarks, lmBase, lmH, lmMid, bounds, lmFace, lmNear, lmDist,
    cornerS, cornerTurn, cornerSide, bindCorners, shotCorner,
    LM_MIN_SIZE, LM_SPAN, LM_REACH, LM_REACH_MIN,
  };
})();
Object.freeze(FlybyMarks);

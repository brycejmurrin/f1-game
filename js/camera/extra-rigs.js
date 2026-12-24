/* Apex 26 — EXTRA player camera rigs (RIVAL LOCK, PIT WALL, DRONE FOLLOW): append-only CAM_MODES solvers kept out of vantage.js for file-size headroom. Broadcast-only framing; never touches car state. */
const ExtraRigs = (function () {
  "use strict";

  const clamp = M4.clamp, lerp = M4.lerp;
  const BATTLE_S = 1.0;          // match Broadcast's battle window (seconds of gap)
  const FALLBACK_S = 2.5;        // nearest-rival search when no battle is live
  const DRONE_BACK = 11;         // m behind the car along heading
  const DRONE_UP = 7.2;          // m above the road
  const DRONE_LEAD = 18;         // m of look-ahead along the centreline
  const DRONE_SMOOTH = 0.14;     // per-frame blend toward ideal (snap resets)
  const DRONE_SMOOTH_COMFORT = 0.05;
  const PIT_EYE_OUT = 5.5;       // m past the half-width onto the pit wall
  const PIT_EYE_UP = 3.4;
  const PIT_BACK = 8;            // m of arc behind the car
  const PIT_EYE_IN = 1.0;        // m past the half-width: the innermost re-site (the wall's kerb face)
  const PIT_CLEAR = 0.5;         // m of facade the re-sited eye keeps
  const PIT_SCAN = 0.25;         // m per inward re-site step

  const _smpA = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  const _pitRib = {};             // Tracks.pitLaneAt scratch: pitWall() runs per frame
  const _smpB = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 7 };
  const _idealEye = [0, 0, 0], _idealTgt = [0, 0, 0];
  const _droneEye = [0, 0, 0], _droneTgt = [0, 0, 0];
  let _droneLive = false;
  const DRONE_FLIP_HOLD_S = 0.5;
  const byProgDesc = (a, b) => b.prog - a.prog;
  const byScoreAsc = (x, y) => x.score - y.score;
  let _droneSideSign = 0;
  let _droneFlipHold = 0;        // seconds of fast catch-up left after a bend-side flip
  const PIT_AUTO_OWNER = {};
  let _autoOn = false;           // we currently hold an ephemeral pitwall cut
  let _wasInPit = false;
  let _vScale = 1;               // vTop()/VMAX, latched by tickPitAuto(G) for pickRival's crawl floor

  const wrapS = (track, s) => TrackSpace.wrapS(track, s);

  const _rvRows = [], _rvOut = [], _fights = [];

  /** Metres `c` is ahead of `player` in replayed footage. `prog` still holds the paused race there, so the gap comes
   *  from the replayed `s`; the whole laps between the two (a backmarker) come from the live gap. */
  function replayLead(c, player, L) {
    const ds = c.s - player.s;
    return ds + Math.round(((c.prog || 0) - (player.prog || 0) - ds) / L) * L;
  }

  /** Closest battle partner for the player, reusing Broadcast.battles when present. The 20 m/s crawl
   *  floor rides _vScale (vTop()/VMAX, latched by tickPitAuto(G) each frame before game.js calls this)
   *  for the sim's PACE-scaled speeds; WATCH's puppets (c.replayRate set by RealReplay.pose) carry the
   *  trace's real m/s, so they keep the bare floor.
   *  `replayL`: the lap length while INSTANT REPLAY poses the field, else 0. */
  function pickRival(cars, player, replayL) {
    if (!cars || !player || cars.length < 2) return null;
    // Pooled rows + array (Broadcast.battles pools its fights the same way):
    // Use field indices so the rows and fights cannot keep a grid alive after a switch to solo.
    const running = _rvOut;
    let n = 0;
    let vScale = _vScale;
    const ref = replayL ? 0 : player.prog || 0;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c && c.replayRate != null) vScale = 1;
      if (!c) continue;
      const row = replayL ? ReplayBuf.audioPose(c) : null;
      if (row ? row.status & 3 : c.retired || c.finished) continue;   // status bits: retired 1, finished 2
      if (row ? row.box >= 0 : inPit(c)) continue;   // the ring records only the box; a live "entry" is the pause's, not the footage's (#14771)
      let r = _rvRows[n];
      if (!r) { r = { key: null, prog: 0, speed: 0, pos: 0 }; _rvRows[n] = r; }
      r.key = i; r.prog = replayL ? replayLead(c, player, replayL) : c.prog || 0; r.speed = c.speed || 0; r.pos = c.rank || 0;
      running[n++] = r;
    }
    running.length = n;
    running.sort(byProgDesc);
    const fights = (typeof Broadcast !== "undefined" && Broadcast.battles)
      ? Broadcast.battles(running, vScale)
      : localBattles(running, vScale);
    for (let i = 0; i < fights.length; i++) {
      const f = fights[i];
      if (cars[f.key] === player) return cars[f.ahead];
      if (cars[f.ahead] === player) return cars[f.key];
    }
    // No live battle — nearest car within FALLBACK_S by arc gap.
    let best = null, bestG = FALLBACK_S;
    for (let i = 0; i < running.length; i++) {
      const o = cars[running[i].key];
      if (o === player) continue;
      const v = Math.max(player.speed || 0, o.speed || 0, 20 * vScale);
      const g = Math.abs(running[i].prog - ref) / v;
      if (g < bestG) { bestG = g; best = o; }
    }
    return best;
  }

  // Same contract as Broadcast.battles: reuse fight bags; the list never escapes pickRival.
  function localBattles(cars, vScale) {
    let n = 0;
    const floor = 20 * (vScale > 0 ? vScale : 1);
    for (let i = 1; i < cars.length; i++) {
      const a = cars[i - 1], b = cars[i];
      const v = Math.max(b.speed || 0, floor);
      const g = (a.prog - b.prog) / v;
      if (g < 0 || g >= BATTLE_S) continue;
      let f = _fights[n];
      if (!f) { f = { key: null, ahead: null, gapS: 0, score: 0 }; _fights[n] = f; }
      f.key = b.key; f.ahead = a.key; f.gapS = g; f.score = g + i * 0.08;
      n++;
    }
    _fights.length = n;
    _fights.sort(byScoreAsc);
    return _fights;
  }

  // Pooled: rivalLock calls this every rendered RIVAL frame; the fields are
  // read synchronously into locals, so a shared bag is safe (same contract as
  // pickRival's running rows).
  const _carSamp = { s: 0, x: 0, p: null, t: null, r: null, hw: 0 };
  function carSample(track, car, out) {
    const s = wrapS(track, car.s || 0), x = car.x || 0;
    Tracks.sample(track, s, out);
    _carSamp.s = s; _carSamp.x = x; _carSamp.p = out.p; _carSamp.t = out.t; _carSamp.r = out.r; _carSamp.hw = out.hw;
    return _carSamp;
  }

  /** Frame the car ahead or behind in a battle — both cars stay in shot. */
  function rivalLock(track, s, x, spd, extra, eye, tgt) {
    const spN = clamp(spd / (72 * (_vScale > 0 ? _vScale : 1)), 0, 1);
    Tracks.sample(track, wrapS(track, s), _smpA);
    const p = _smpA.p, t = _smpA.t, r = _smpA.r;
    const bankDy = (extra && extra.bankDy) || 0;
    const rival = extra && extra.rival;
    if (!rival) {
      // Solo fallback: a pulled-back three-quarter chase so the mode still frames.
      eye[0] = p[0] - t[0] * 9 + r[0] * 3.5;
      eye[1] = p[1] + 4.2 + bankDy;
      eye[2] = p[2] - t[2] * 9 + r[2] * 3.5;
      tgt[0] = p[0] + t[0] * 6; tgt[1] = p[1] + 0.9; tgt[2] = p[2] + t[2] * 6;
      return lerp(48, 56, spN);
    }
    const rv = carSample(track, rival, _smpB);
    // Midpoint of the two cars' world positions (lateral applied).
    const px = p[0] + r[0] * x, pz = p[2] + r[2] * x;
    const rx = rv.p[0] + rv.r[0] * rv.x, rz = rv.p[2] + rv.r[2] * rv.x;
    const midX = (px + rx) * 0.5, midZ = (pz + rz) * 0.5;
    const midY = (p[1] + rv.p[1]) * 0.5 + bankDy + 0.7;
    // Along-track back from the trailing car, raised, slight outside offset.
    const rivalTrails = extra.replayL ? replayLead(rival, extra.att, extra.replayL) < 0
      : (rival.prog || 0) < (extra.playerProg || 0);
    const trailS = rivalTrails ? (rival.s || s) : s;
    Tracks.sample(track, wrapS(track, trailS - 10), _smpB);
    const side = 6.5;
    eye[0] = _smpB.p[0] + _smpB.r[0] * side;
    eye[1] = _smpB.p[1] + 5.5 + bankDy;
    eye[2] = _smpB.p[2] + _smpB.r[2] * side;
    tgt[0] = midX; tgt[1] = midY; tgt[2] = midZ;
    return lerp(42, 50, spN);
  }

  /** Pit-wall / pit-lane camera — sits on the pit side looking across the car. */
  /** Walk the eye (x, z on _smpA) in from `lat` toward `inner` until it is clear of every solid prop. */
  function resite(track, lat, inner, eye) {
    const n = (typeof FlybyClear !== "undefined") ? Math.ceil(Math.abs(lat - inner) / PIT_SCAN) : 0;
    for (let i = 0; ; i++) {
      const l = n ? lat + (inner - lat) * i / n : lat;
      eye[0] = _smpA.p[0] + _smpA.r[0] * l;
      eye[2] = _smpA.p[2] + _smpA.r[2] * l;
      if (i >= n || !FlybyClear.insideProp(track, eye, PIT_CLEAR)) break;
    }
  }
  function pitWall(track, s, x, spd, extra, eye, tgt) {
    if (_pe) return peFrame(track, s, x, extra, eye, tgt);
    const spN = clamp(spd / (72 * (_vScale > 0 ? _vScale : 1)), 0, 1);
    const side = (track.pit && track.pit.side) || (track.def && track.def.pitZone && track.def.pitZone.side) || 1;
    Tracks.sample(track, wrapS(track, s - PIT_BACK), _smpA);
    const hw = _smpA.hw || 7;
    let lat = side * (hw + PIT_EYE_OUT);
    // In the pit complex, stand on the garage side of the working lane.
    const rib = Tracks.pitLaneAt ? Tracks.pitLaneAt(track, s, _pitRib) : null;
    if (rib) {
      const outer = rib.outer != null ? rib.outer : rib.centre + side * 4;
      lat = outer + side * 2.5;
    }
    eye[1] = _smpA.p[1] + PIT_EYE_UP + (extra.bankDy || 0) + (rib ? 1.2 : 0);
    // RE-SITE, NEVER LIFT. The pit side is where the stands and pit buildings
    // are: at a fixed hw + 5.5 m the eye was inside one on 44 of 51 circuits
    // (15.6 % of Mexico's lap, track gallery 2026-10-15). Walk it in toward the
    // kerb until it is clear of every solid prop (FlybySeq's set); a lift, as
    // CamAvoid does for the crane modes, threw it 25–250 m up a street
    // circuit's towers. The clear edge moves with s, so the eye does too.
    resite(track, lat, side * (hw + PIT_EYE_IN), eye);
    Tracks.sample(track, wrapS(track, s), _smpB);
    const cx = _smpB.p[0] + _smpB.r[0] * x;
    const cz = _smpB.p[2] + _smpB.r[2] * x;
    tgt[0] = cx; tgt[1] = _smpB.p[1] + 0.85 + (extra.bankDy || 0); tgt[2] = cz;
    return lerp(44, 52, spN);
  }

  /** Smoothed tether drone — higher than chase, calmer than heli, corner look-ahead. */
  function droneFollow(track, s, x, spd, now, extra, eye, tgt) {
    const spN = clamp(spd / (72 * (_vScale > 0 ? _vScale : 1)), 0, 1);
    const comfort = !!(extra && extra.reduceMotion);
    Tracks.sample(track, wrapS(track, s), _smpA);
    const p = _smpA.p, t = _smpA.t, r = _smpA.r;
    const bankDy = (extra && extra.bankDy) || 0;
    // Ideal eye: tether behind the car (car heading when known, else road tangent).
    let hx = t[0], hz = t[2];
    if (extra && extra.carPos && extra.carHead != null) {
      hx = Math.sin(extra.carHead); hz = Math.cos(extra.carHead);
    }
    const cx = (extra && extra.carPos) ? extra.carPos[0] : (p[0] + r[0] * x);
    const cz = (extra && extra.carPos) ? extra.carPos[1] : (p[2] + r[2] * x);
    const cy = p[1] + bankDy;
    // Mild sway on the outside of the next bend — broadcast-only curvature read.
    let side = 1.8;
    if (!comfort && typeof Tracks.curvature === "function") {
      const kHere = Tracks.curvature(track, wrapS(track, s));
      const kAhead = Tracks.curvature(track, wrapS(track, s + lerp(20, 50, spN)));
      const kA = Math.abs(kHere) >= Math.abs(kAhead) ? kHere : kAhead;
      const mag = Math.abs(kA) > 0.001 ? 3.2 : 1.8;
      const sgn = Math.abs(kA) > 0.001 ? (kA > 0 ? 1 : -1) : 1;
      const flipping = _droneSideSign !== 0 && _droneSideSign !== sgn;
      _droneSideSign = sgn;
      const dtF = (extra && extra.dt) || 1 / 60;   // no dt: still decay
      if (flipping) _droneFlipHold = DRONE_FLIP_HOLD_S;
      else if (_droneFlipHold > 0) _droneFlipHold = Math.max(0, _droneFlipHold - dtF);
      const lam = _droneFlipHold > 0 ? 6.2 : 2.4;
      side = (typeof CamFeel !== "undefined")
        ? CamFeel.follow("droneSide", sgn * mag, lam, (extra && extra.dt) || 0)
        : sgn * mag;
    }
    if (typeof CamTune !== "undefined" && typeof CamTune.cornerHang === "function") {
      const hang = CamTune.cornerHang("drone");
      if (hang != null) side *= hang;
    }
    _idealEye[0] = cx - hx * DRONE_BACK + (-hz) * side;
    _idealEye[1] = cy + DRONE_UP;
    _idealEye[2] = cz - hz * DRONE_BACK + hx * side;
    // Aim: blend car nose with centreline look-ahead so the tether swings into corners.
    Tracks.sample(track, wrapS(track, s + DRONE_LEAD), _smpB);
    const leadAmt = comfort ? 0.25 : 0.54;
    const leadStored = (typeof CamTune !== "undefined" && CamTune.cornerLead)
      ? CamTune.cornerLead("drone") : null;
    const lead = clamp(leadStored != null ? leadStored : leadAmt, 0, 1);
    const aimCarX = cx + hx * 8, aimCarZ = cz + hz * 8;
    _idealTgt[0] = lerp(aimCarX, _smpB.p[0] + _smpB.r[0] * x * 0.3, lead);
    _idealTgt[1] = lerp(cy + 0.8, _smpB.p[1] + 0.9 + bankDy, lead);
    _idealTgt[2] = lerp(aimCarZ, _smpB.p[2] + _smpB.r[2] * x * 0.3, lead);
    const dt = (extra && extra.dt) || 0;
    // Backward-Euler blend lam*dt/(1+lam*dt), not 1-exp(-lam*dt): the filter runs on per-frame
    // samples of a moving ideal, and this form keeps its steady-state lag at v/lam at ANY frame
    // rate (the exp form lags v*dt*(1-a)/a, ~0.75 m shorter at 144 Hz than at 30 Hz at 60 m/s).
    const lamD = (comfort ? 3.2 : 9) * dt;
    const a = dt > 0
      ? lamD / (1 + lamD)
      : (comfort ? DRONE_SMOOTH_COMFORT : DRONE_SMOOTH);
    if (!_droneLive || (extra && extra.snap)) {
      _droneEye[0] = _idealEye[0]; _droneEye[1] = _idealEye[1]; _droneEye[2] = _idealEye[2];
      _droneTgt[0] = _idealTgt[0]; _droneTgt[1] = _idealTgt[1]; _droneTgt[2] = _idealTgt[2];
      _droneLive = true;
    } else {
      for (let i = 0; i < 3; i++) {
        _droneEye[i] = lerp(_droneEye[i], _idealEye[i], a);
        _droneTgt[i] = lerp(_droneTgt[i], _idealTgt[i], a);
      }
    }
    eye[0] = _droneEye[0]; eye[1] = _droneEye[1]; eye[2] = _droneEye[2];
    tgt[0] = _droneTgt[0]; tgt[1] = _droneTgt[1]; tgt[2] = _droneTgt[2];
    void now;
    return lerp(40, 48, spN);
  }

  function solve(mode, track, s, x, spd, now, extra, eye, tgt) {
    if (mode === "rival") return rivalLock(track, s, x, spd, extra, eye, tgt);
    if (mode === "pitwall") return pitWall(track, s, x, spd, extra, eye, tgt);
    if (mode === "drone") return droneFollow(track, s, x, spd, now, extra, eye, tgt);
    return null;
  }

  function reset(mode) {
    if (!mode || mode === "drone") { _droneLive = false; _droneSideSign = 0; _droneFlipHold = 0; }
  }

  function releasePitAuto(G) {
    if (!_autoOn) return null;
    _autoOn = false;
    const previous = G.camMode;
    G.setCamMode(_pitIdx, { owner: PIT_AUTO_OWNER, release: true, persist: false });
    return G.camMode !== previous ? CamModes.CAM_MODES[G.camMode]?.id || null : null;
  }

  function resetAuto(G) { releasePitAuto(G); _wasInPit = false; peEnd(_peG); _peDone = false; }

  function inPit(c) {
    return !!(c && c.pitState && c.pitState !== "none");
  }

  /** Optional auto-cut onto PIT WALL around pit entry/exit. Returns the mode
   *  id it switched to, or null. Reads apex26.pitCamAuto — OFF unless the
   *  player opts in: taking the camera away on every pit entry (and handing it
   *  back on exit) was reported as unwanted on 2026-10-02, so the player's own
   *  camera stays put; PIT WALL is still one press of the camera button away. */
  let _pcStore = null, _pcRev = -1, _pcRaw = -1, _pcEnabled = false, _pitModes = null, _pitIdx = -1;
  const _isPitwall = (m) => m.id === "pitwall";
  function tickPitAuto(G) {
    if (G && G.pace) _vScale = G.pace.vScale;
    if (!G || !G.player || typeof CamModes === "undefined") return null;
    const store = G.store || (typeof GameStore !== "undefined" ? GameStore.store : null);
    // Both read once per change, not per frame (perf hunt 2 F10): the opt-in on
    // the store's revisions (set(), a foreign write and a restore bump `rev`;
    // rawSet / rawDel, e.g. a settings import, bump `rawRev`), the PIT WALL
    // index on the mode list's identity. A store without revisions reads each call.
    if (!store || store !== _pcStore || typeof store.rev !== "number" || store.rev !== _pcRev || store.rawRev !== _pcRaw) {
      _pcEnabled = !!store && store.get("pitCamAuto", false) === true;
      _pcStore = store; _pcRev = store ? store.rev : -1; _pcRaw = store ? store.rawRev : -1;
    }
    const enabled = _pcEnabled;
    const nowIn = inPit(G.player);
    const modes = CamModes.CAM_MODES;
    if (modes !== _pitModes) { _pitModes = modes; _pitIdx = modes.findIndex(_isPitwall); }
    const entered = nowIn && !_wasInPit;
    _wasInPit = nowIn;
    if (!enabled) {
      if (_autoOn && nowIn) _peDone = true;   // disabling an active lane view must not start the shorter entry shot
      const restored = releasePitAuto(G);
      tickPitEntry(G, store);
      return restored;
    }
    peEnd(G);   // PIT WALL auto on mid-shot owns the lane (#7350)
    if (!nowIn) return releasePitAuto(G);
    if (!entered || _pitIdx < 0 || G.camMode === _pitIdx || typeof G.setCamMode !== "function") return null;
    // The temporary view yields to phone, WATCH and XR owners and ends on an explicit camera pick.
    _autoOn = true;
    const previous = G.camMode;
    G.setCamMode(_pitIdx, { owner: PIT_AUTO_OWNER, priority: -1, transient: true, consumeCycle: false, persist: false });
    return G.camMode !== previous ? "pitwall" : null;
  }

  /* PIT-ENTRY SHOT (#4745 D): on a called stop's entry road (sA→sIn), up to PE_S from a fixed eye at the entry line
   * that follows the car. The lane is driven, so it takes nothing; a tap, hard brake, steer or CAM ends it. Reads the
   * car, never writes it. Off: PIT ENTRY SHOT, reduced motion, automation, the PIT WALL opt-in. */
  const PE_S = 2.2, PE_BACK = 6, PE_OWNER = "pit-entry";
  const _peEye = [0, 0, 0];
  let _pe = null, _peG = null, _peDone = false, _peTap = false, _peHooked = false;
  function peQuiet(store) {
    const mv = store && store.get("motion", null);
    if (mv === "reduce" || (store && store.get("pitEntryShot", true) === false)) return true;
    if (mv !== "off" && typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return true;
    return typeof LoadingScreen !== "undefined" && !!LoadingScreen.isAutomation && !!LoadingScreen.isAutomation();
  }
  function peEnd(G) {
    if (!_pe || !G) return;
    _pe = null;
    if (typeof G.setCamMode === "function") G.setCamMode(G.camMode, { persist: false, owner: PE_OWNER, release: true });
  }
  function tickPitEntry(G, store) {
    const c = G.player, track = G.track, p = track && track.pit;
    // A pause ends the shot but is not a new entry, and a replay under it moves c.s: _peDone stands (#14771).
    if (G.paused) return peEnd(G);
    const onRoad = p && !p.painted && G.state === "race" && typeof PitGeom !== "undefined" &&
      PitGeom.inSpan(p.sA, p.sIn, c.s, track.total);
    if (!onRoad) _peDone = false;
    if (!onRoad || !c.pitArmed) return peEnd(G);
    if (_pe) {
      const now = performance.now();
      if (now - _pe.at > PE_S * 1000 || _peTap || G.camMode !== _pitIdx || (c.brakeDemand || 0) > 0.85 ||
        Math.abs((c.steerCommand || 0) - _pe.steer) > 0.5) peEnd(G);
      return;
    }
    if (_peDone || _pitIdx < 0 || typeof G.setCamMode !== "function" || peQuiet(store)) return;
    if (typeof UiExperience !== "undefined" && UiExperience.resumeHolding(0)) return;   // 3-2-1 after a pause; dt 0 only reads it
    _peDone = true;
    if (CamModes.CAM_MODES[G.camMode]?.id === "helmet") return;
    if (!_peHooked && typeof addEventListener === "function") {
      _peHooked = true;
      addEventListener("pointerdown", (e) => { if (_pe && e.target && e.target.tagName === "CANVAS") _peTap = true; }, true);
    }
    Tracks.sample(track, wrapS(track, p.sA - PE_BACK), _smpA);
    const side = p.side || 1, hw = _smpA.hw || 7;
    _peEye[1] = _smpA.p[1] + PIT_EYE_UP;   // before resite: its prop test reads this shot's height, not the last one's (G330)
    resite(track, side * (hw + PIT_EYE_OUT), side * (hw + PIT_EYE_IN), _peEye);
    _peTap = false;
    _pe = { at: performance.now(), steer: c.steerCommand || 0 }; _peG = G;
    G.setCamMode(_pitIdx, { persist: false, owner: PE_OWNER, priority: 5, transient: true });
  }
  function peFrame(track, s, x, extra, eye, tgt) {
    eye[0] = _peEye[0]; eye[1] = _peEye[1]; eye[2] = _peEye[2];
    const cp = extra && extra.carPos;
    Tracks.sample(track, wrapS(track, s), _smpB);
    tgt[0] = cp ? cp[0] : _smpB.p[0] + _smpB.r[0] * x;
    tgt[1] = _smpB.p[1] + 0.85 + ((extra && extra.bankDy) || 0);
    tgt[2] = cp ? cp[1] : _smpB.p[2] + _smpB.r[2] * x;
    const d = Math.hypot(tgt[0] - eye[0], tgt[1] - eye[1], tgt[2] - eye[2]) || 1;
    return clamp(2 * Math.atan(12 / d) * 180 / Math.PI, 18, 52);
  }
  const pitEntryShot = () => !!_pe;

  function pitCamAuto(store, v) {
    const st = store || (typeof GameStore !== "undefined" ? GameStore.store : null);
    if (!st) return false;
    if (v == null) return st.get("pitCamAuto", false) === true;
    st.set("pitCamAuto", !!v);
    return !!v;
  }

  return {
    solve, reset, resetAuto, pickRival, tickPitAuto, pitCamAuto, pitEntryShot, localBattles,
  };
})();
// A camera cut (mode switch or snapGameCam): the drone forgets its pose. First in the camera-mode order; ctx.mode is the NEW mode.
if (typeof Scopes !== "undefined") Scopes.register("camera-mode", { id: "extra-rigs", on: ["cut"], touches: ["rig"], exit: (c) => ExtraRigs.reset(c.mode) });
Object.freeze(ExtraRigs);

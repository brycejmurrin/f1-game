/* NetPlay — the game side of multiplayer. Created with an explicit deps bag (game.js netPlayDeps(), #9281), not the G ctx façade. THE AUTHORITY MODEL, because everything here follows fro… */
"use strict";

const NetPlay = (function () {
  const PUBLISH_HZ = 20;                  // snapshots per second
  const PUBLISH_MS = 1000 / PUBLISH_HZ;
  const INTERP_DELAY_MS = 100;            // how far in the past rivals are drawn
  // AI REPLICATION (docs/notes/MULTIPLAYER-AI-REPLICATION.md): the host's AI
  // poses ride every AI_EVERY-th publish (10 Hz) in each guest's aged packet.
  const AI_EVERY = 2;
  // RACE SILENCE GRACE: a rival silent this long is driven by the LOCAL AI
  // (never an immovable car parked on the line) until its packets return; the
  // race session itself tolerates RACE_GRACE_MS of silence before the car is
  // the AI's for good. A transport that CLOSES still ends the peer at once.
  const STALE_MS = 2000;
  // The host relays a human rival's pose only while its newest packet is this
  // fresh. Past it the pose is sample()'s 250 ms-capped extrapolation of a car
  // that has stopped talking, and stamping that "now" (presentedAt keeps
  // advancing) made every guest's predict() run a parked car at full speed.
  const RELAY_FRESH_MS = 500;
  const RACE_GRACE_MS = 25000;
  const SpectatePolicy = NetSpectate;

  // The event names and every row's size, decode, sender role and rate are
  // NetWire's (js/net/wire-schema.js, #6859): one table, loaded first.
  const EV = NetWire.EV;


  // WIRE CLAMPS AND THE QUALI SEAM — module-level, shared with the lobby.
  //
  // CLAMP BEFORE ANYTHING READS IT. Every field here is peer-supplied, and
  // `s`/`lap` feed c.prog — the one number the whole field order sorts on,
  // which the host then RELAYS onward. An out-of-range s (the wire carries up
  // to 42.9 M m) or a rolled-over uint8 lap ranks a rival first for everyone;
  // the same s also indexes Tracks.sample(). head/x/speed reach two unbounded
  // angle wraps (`while (psi > Math.PI)`) — head: Infinity hung the tab, and
  // head: 1e9 cost ~1.6e8 iterations PER FRAME. ONE helper for the posed
  // sample AND the predicted one: predict() hands its output to the contact
  // solver (c._nProg/_nX/_nSpd), and unclamped there the same packet refused
  // as a pose would be accepted as a collision partner.
  const X_LIMIT = 200, SPEED_LIMIT = 200;
  function clampWire(st, total, lapsTarget, out) {
    out = out || {};
    const _s = Number(st.s), _lap = Number(st.lap);
    const _head = +st.head, _x = +st.x, _sp = +st.speed;
    out.s = Number.isFinite(_s) ? Math.min(Math.max(_s, 0), total || _s) : 0;
    out.lap = Number.isFinite(_lap) ? Math.min(Math.max(Math.floor(_lap), 0), (lapsTarget || 0) + 1) : 0;
    // Wrapped, not clamped: a heading IS periodic, so folding it is lossless
    // for any finite value and the wraps downstream then terminate at once.
    out.head = Number.isFinite(_head) ? Math.atan2(Math.sin(_head), Math.cos(_head)) : 0;
    out.x = Number.isFinite(_x) ? Math.min(Math.max(_x, -X_LIMIT), X_LIMIT) : 0;
    out.speed = Number.isFinite(_sp) ? Math.min(Math.max(_sp, -SPEED_LIMIT), SPEED_LIMIT) : 0;
    // 4 bits on the wire (0-15) but the box has GEARS: gearHi(g) is undefined past
    // it, and a hostile or corrupt packet gave car-mesh a NaN rpm on a live car.
    out.gear = Math.min((typeof PhysicsConsts !== "undefined" && PhysicsConsts.GEARS) || 8, Math.max(1, st.gear | 0));
    out.deploying = !!st.deploying;
    out.offroad = !!st.offroad;
    out.onKerb = !!st.onKerb;
    out.braking = !!st.braking;
    out.extrapolated = !!st.extrapolated;
    return out;
  }

  // A GUEST MUST NOT BE ABLE TO DECLARE ITSELF THE WINNER. clampWire bounds lap
  // to lapsTarget+1, which is exactly "finished": one packet with that lap and
  // the host's poseRemote latched `finished`, and a LAP `fin` of the guest's
  // choosing then set its finishT. On the HOST a remote car's lap now only
  // rises by ONE per line crossing — s wrapping from the end of the lap to its
  // start — and only after the car was seen in the middle of the lap since the
  // last rise (so toggling s across the line does not count laps). The grid
  // (lap 0, s just short of the line) crosses once without the mid-lap sight.
  // A lower wire lap is taken as is: it only ranks the sender lower.
  // AND A LAP TAKES TIME: nothing bounded how far s moved between packets, so
  // a modified guest cycling s 0.5T -> 0.9T -> 0.05T met the crossing rule
  // three packets a lap (5 laps in 1.5 s of wire). A rise also needs a whole
  // lap at the wire's speed ceiling of race clock since the last one.
  const MID_LO = 0.25, MID_HI = 0.75;
  const GAP_WINDOW_S = 2;   // a resync allowance lives this long after goWire, then it is gone
  function gateLap(c, st, total, now) {
    const prev = Math.max(0, Math.floor(Number(c.lap) || 0));
    let lap = prev;
    if (!(total > 0)) lap = Math.min(st.lap, prev);
    else if (st.lap === prev) lap = prev;
    // After a silence the crossings it hid cannot be seen (no mid-lap packet), so
    // take the wire lap once, bounded by the laps the silence could hold at SPEED_LIMIT.
    else if (st.lap > prev && c._nGapLaps > 0 && now <= c._nGapUntil) {
      lap = Math.min(st.lap, prev + c._nGapLaps); c._nGapLaps = 0; c._nMid = false; c._nRiseT = now;
    }
    // A fall re-arms the next rise, so it nets zero: needed when an
    // extrapolated sample crossed early and the next real packet is short. The rise
    // stamp goes too: kept, it refused the REAL crossing that follows (total / SPEED_LIMIT).
    else if (st.lap < prev) { lap = st.lap; c._nMid = true; c._nRiseT = null; }
    else if (Number.isFinite(c.s) && c.s - st.s > total * 0.5 && (prev === 0 || c._nMid)
             && !(Number.isFinite(now) && Number.isFinite(c._nRiseT) && now - c._nRiseT < total / SPEED_LIMIT)) {
      lap = prev + 1;
      c._nMid = false;
      c._nRiseT = now;   // the grid crossing too: no real lap beats total / SPEED_LIMIT
    }
    if (total > 0 && st.s > total * MID_LO && st.s < total * MID_HI) c._nMid = true;
    return lap;
  }
  // `fin` (the owner's finishT) is accepted only near the receiver's own race
  // clock (raceT is shared through netStart; finAnchor says what a dropout allows) and only once the POSED lap is
  // past the target; one that arrives before the pose crosses waits in _nFin.
  const FIN_SLACK_S = 5;
  const POSE_AGE_MAX_MS = 100;   // tick(now, poseAt): a pose older than this is not "last frame's"
  // A reported lap time must be drivable: no faster than the whole lap at the
  // wire's own speed ceiling, no slower than the qualifying bound.
  // The lap an owner reports at its finishing crossing, bounded to the race:
  // lapsTarget + 1 for a full-distance finish, lower for a lapped car flagged
  // out. Absent or malformed, the full distance (what older builds assume).
  // `target` is the calling instance's deps.lapsTarget: a module-level binding
  // was re-pointed by every create(), so a second instance moved the first's (#10162 m3).
  function finishLap(lap, target) {
    const n = Number(lap), top = (target || 0) + 1;
    return Number.isFinite(n) && n >= 1 ? Math.min(top, Math.floor(n)) : top;
  }
  function lapTimeOk(t, total) {
    return Number.isFinite(t) && t > (total > 0 ? total / SPEED_LIMIT : 0) && t < QUALI_MAX_S;
  }

  // ONE VALIDATION SITE lives in QualiWire. create(EV) runs while this file
  // evaluates, so the manifest edge loads it first. The names stay here: the
  // lobby calls NetPlay.bindQuali / qualiReporters, and lapTimeOk reads QUALI_MAX_S.
  const {
    validQuali, bindQuali, qualiReporters, QUALI_MAX_S,
  } = QualiWire.create(EV);
  function validClassification(rows, cars) {
    if (!Array.isArray(rows) || !Array.isArray(cars) || rows.length !== cars.length) return false;
    const ids = new Set(cars.map((c) => c.driverId));
    if (ids.size !== cars.length) return false;
    const seen = new Set();
    for (const e of rows) {
      if (!e || !ids.has(e.d) || seen.has(e.d) ||
          (e.t != null && (!Number.isFinite(e.t) || e.t < 0)) ||
          (e.p != null && (!Number.isFinite(e.p) || e.p < 0)) ||
          (e.lap != null && (!Number.isInteger(e.lap) || e.lap < 0 || e.lap > 255)) ||
          (e.best != null && (!Number.isFinite(e.best) || e.best <= 0)) ||
          (e.classified != null && typeof e.classified !== "boolean")) return false;
      seen.add(e.d);
    }
    return true;
  }
  // The tyre/pit codec is StrategyWire. modelRevision is read at call time
  // (PhysicsConsts may load later). epochSerial stays here: it numbers this
  // peer's race epochs, not the payload.
  let epochSerial = 0;
  const { strategyState, applyStrategy, STRATEGY_VERSION, modelRevision } = StrategyWire.create();

  // `deps` is NetPlay's whole read set, built by game.js's netPlayDeps() (#9281 m2), never the G façade:
  // getters over live state (track, cars, player, lapsTarget, raceT, netRaceT, gridPreOrdered), get/set
  // netNow and netStart, the seams (wireId, setCarRole, swapGridSlots, retireCar, worldFromTrack,
  // announce, applyCaution, cautionLevel), COUNTDOWN_S, and qualiNet, the in-race QUALI/QLIVE receiver (#6496).
  function create(deps = {}) {
    const sessions = new Map(), peerEpochs = new Map();
    const sessionKinds = new Map();
    const peerKind = (peer) => SpectatePolicy.kind(peer);
    let epoch = null;
    // Connections whose epoch is new since the last tick: they alone get the full re-send (#11832 A1).
    const freshPeers = new Set();
    function broadcastStrategy(data, only) {
      // Serialised ONCE: each receiver's copy differs only by its epoch, spliced on the end.
      let head = null;
      for (const [id, s] of sessions) {
        if (only && !only.has(id)) continue;
        const to = peerEpochs.get(id);
        if (!to?.value) continue;
        if (head === null) head = JSON.stringify(data).slice(0, -1) + ',"epoch":';
        // `data` is never read once dataJson is given (session.sendEvent), so no per-receiver copy.
        try { s.sendEvent(EV.STRATEGY, data, head + to.json + "}"); } catch (e) { /* peer closed */ }
      }
    }
    // Scratch snapshots — tick already used _pumpBuf; broadcast/status used to
    // allocate a fresh array via spread on every call (hot while racing).
    const _pumpBuf = [];
    const _sessBuf = [];
    const _remoteBuf = [];
    const sessionList = () => {
      _sessBuf.length = 0;
      for (const s of sessions.values()) _sessBuf.push(s);
      return _sessBuf;
    };
    const remoteList = () => {
      _remoteBuf.length = 0;
      for (const r of remotes.values()) _remoteBuf.push(r);
      return _remoteBuf;
    };
    const PEER_ONE = "peer";
    let session = null;
    function broadcast(type, data) {
      let ok = false, dj;
      // Serialised ONCE for every session (sendEvent's dataJson path writes the same bytes); a payload
      // JSON.stringify cannot write (a cycle, undefined) takes each session's own path, as before.
      try { dj = data === undefined ? "null" : JSON.stringify(data); } catch (e) { dj = undefined; }
      for (const s of sessionList()) { try { ok = s.sendEvent(type, data, dj) || ok; } catch (e) { /* a dead session must not stop the rest */ } }
      return ok;
    }
    const peerCar = new Map();            // peerId -> wireId
    const remoteFor = (id) => (peerCar.has(id) ? peerCar.get(id) : null);
    let role = null;                      // "host" | "guest" | "spectator"
    const isFollower = () => role === "guest" || role === SpectatePolicy.SPECTATOR;
    let active = false;
    let localCar = null;
    const remotes = new Map();
    // GUEST ONLY: wireId -> remote for an AI car the HOST simulates. Kept apart
    // from `remotes` (the human rivals), which seats, arming and status read.
    const aiRemotes = new Map();
    let publishN = 0;
    let aiReplicated = false;
    // #10869 G034: samples stay in the pre-jump domain; presentedAt converts out.
    // `pending` is only the jumps since this buffer was cleared. onClockStep
    // drops the old-offset poses and the next packets are already on the new
    // peerToLocal, so the shift must not keep moving arrivals after that.
    function makeRemote(car, opts, extra) {
      const raw = NetSnapshot.createInterp({
        total: deps.track.total,
        delayMs: opts.interpDelayMs != null ? opts.interpDelayMs : INTERP_DELAY_MS,
        adaptive: opts.interpDelayMs == null,
      });
      let pending = 0;
      // Fixed delay already sets presentedAt from `now`. Only the adaptive
      // max() holds a pre-jump stamp, so only that buffer moves with the clock.
      const adaptive = opts.interpDelayMs == null;
      const shift = () => (adaptive ? pending : 0);
      const at = (t) => (Number.isFinite(t) ? t - shift() : t);
      const interp = {
        adopt: (t, st, arrival) => raw.adopt(t, st, at(arrival)),
        sample: (now, out) => raw.sample(now - shift(), out),
        predict: (now, out) => raw.predict(now - shift(), out),
        presentedAt: () => {
          const p = raw.presentedAt();
          return Number.isFinite(p) ? p + shift() : p;
        },
        size: () => raw.size(), newest: () => raw.newest(), oldest: () => raw.oldest(),
        timing: () => raw.timing(),
        rebase(gap) { pending += gap; },
        clear() { raw.clear(); pending = 0; },
      };
      return Object.assign({
        car, profile: null, heardAt: null, everHeard: false, stale: false, hostAi: false, interp,
      }, extra || null);
    }
    // ONE scrub for every car that returns to the local AI. While net-owned it
    // skipped updateCar, so its lapTime never ran and its first line crossing
    // would time the REMAINDER of a lap as a whole one (a ~19 s "fastest lap"
    // for a rival that left); dnfAt/dnfWhy were planned when it was an AI car and
    // would retire it on the very next frame ("RIVAL DISCONNECTED" + instant DNF).
    function scrubForHandBack(car) {
      car._nOk = false;
      // Already out: keep the classification (the leaf's retire leaves dnfWhy). Still racing: drop the plan.
      if (car.retired) CarFields.retire(car, car.dnf);
      else CarFields.unretire(car);
      car.incidentInvalidLap = true; car.lapTime = 0; car._secT0 = null;
    }
    const progOf = (c) => (c.lap - 1) * ((deps.track && deps.track.total) || 0) + c.s;
    // A FINISH TAKEN DURING A DROPOUT (#16043 N3) arrives as old as the silence, past FIN_SLACK_S, and was refused:
    // the car was stamped at the reconnect, 5-25 s late. Called with the first word after a silence, this keeps when and
    // where the car was last heard. The window outlives the gap by its own length: a reliable resend backs off that far.
    function noteSilence(r) {
      const now = raceTime(), gap = now - r._heardRaceT;   // NaN: never heard
      if (gap > STALE_MS / 1000) r.car._nSil = { from: r._heardRaceT, prog: r.stale ? r._silProg : progOf(r.car), until: now + gap + FIN_SLACK_S };
    }
    // Judged ONCE, as the LAP lands, so a silence that starts after an early claim cannot revive it. An owner's `fin`
    // is good near our race clock, or inside the silence just ended and no earlier than the car could have reached that
    // line from where it was last heard. Returns the race time its hold for the pose counts from (_nFinAt), or NaN.
    function finAnchor(c, fin, finLap) {
      const now = raceTime() || 0, sil = c._nSil, total = (deps.track && deps.track.total) || 0;
      if (Math.abs(fin - now) <= FIN_SLACK_S) return fin;
      return sil && now <= sil.until && fin <= now
        && fin >= sil.from + Math.max(0, (finLap - 1) * total - sil.prog) / SPEED_LIMIT ? now : NaN;
    }
    // A silent rival goes to the local AI; a newer pose brings it back.
    // Keep owner lap evidence apart from speculative motion: fallback crossings
    // cannot finish a connected human, validate a LAP event, or seed gateLap.
    function goLocal(r) {
      r.stale = true; r._gapRaceS = null; r._silProg = progOf(r.car);
      if (!r.hostAi) { r.car._nOwnerLap = r.car.lap; r.car._nOwnerS = r.car.s; r.car._nFallback = true; }
      if (!r.hostAi) deps.setCarRole(r.car, false, false);
      r.car.netInput = null;
      scrubForHandBack(r.car);
    }
    // The friend is not coming back: the line the AI crossed for them (RaceControl.settleLine) is their finish, or the
    // car races on a lap past every finisher and is classified first (#16385 m1). Their own time for it, heard before
    // the link died and still waiting for a pose, is the better one.
    function fileStandIn(c) {
      const f = c._nStandIn; c._nStandIn = null;
      if (f && !c.finished && !c.retired) Object.assign(c, f, c._nFin > 0 && c._nFinLap === f.lap && { finishT: c._nFin });
    }
    function goWire(r) {
      r.stale = false; r.car._nStandIn = null;   // back: only their own crossing counts
      const gap = r._gapRaceS, tot = (deps.track && deps.track.total) || 0;
      if (role === "host" && !r.hostAi && gap > 0 && tot > 0 && Number.isFinite(raceTime())) {
        r.car._nGapLaps = Math.floor(gap * SPEED_LIMIT / tot); r.car._nGapUntil = raceTime() + GAP_WINDOW_S;
      }
      r._gapRaceS = null;
      if (!r.hostAi) {
        // A car that retired meanwhile stays whole where it was parked: only lap and s would move (#16476).
        if (!r.car.retired) { r.car.lap = r.car._nOwnerLap; r.car.s = r.car._nOwnerS; }
        r.car._nFallback = false;
      }
      if (!r.hostAi) deps.setCarRole(r.car, true, false);
    }
    let lastPublish = -Infinity, lastStrategy = -Infinity, lastDigest = -Infinity, lastTickAt = 0;
    const aiStrategyPhases = new Map(); // wire -> last sent phase/time, host-owned cars only
    // Compare phase scalars before allocating any reliable history payload.
    let lastPhaseA = null, lastPhaseB = null, lastPhaseC = null, lastFitted = null, lastNext = null, lastCompound = null;
    let peerProfile = null;
    let lastReason = null;
    // start({onStop}): the lobby's "this race is over" hook (a guest's own race
    // rules come back). LOCAL stops only — quit, race again — never a mid-race
    // drop, which keeps racing; a drop's later local stop finds us inactive.
    let onStop = null;
    let friendRace = false;
    let onHostFailed = /** @type {((kept: any[]) => void) | null} */ (null);   // start({onHostFailed}): the lobby takes its connections back (handBackSessions)
    function runOnStop(reason) {
      if (reason != null && reason !== "local") return;
      const f = onStop; onStop = null;
      if (f) { try { f(); } catch (e) { Log.warn("net", "play onStop threw: " + (e && e.message)); } }
    }
    // A race that started with nobody left (the lobby's host-left-during-build
    // branch) never reaches start(): its local stop still owes the hook.
    function setOnStop(fn) { onStop = typeof fn === "function" ? fn : null; }
    let lastSlotFallback = null;
    // Lap/sector times rivals reported. A DEBUG CHANNEL, not gameplay: the only
    // reader is __apex.netPeerLaps(). Entries are the LAP row's decoded copies (NetWire.ROWS.lap.decode) of what reportLap's
    // caller passed — today `{lap, time, best, code, fin?}` from js/game.js, so `code` and
    // not `driverId` is what tells two reporters apart. Give this a driverId
    // before anything gameplay-facing starts reading it.
    // Cap: a long session must not retain every lap forever.
    const PEER_LAPS_CAP = 64;
    let peerLaps = [];
    let peerResult = null;                // the host's classification, if sent
    let filed = false;                    // this peer has settled its order: no later fact changes it
    let lateFn = /** @type {((rows: any, why?: string) => void) | null} */ (null);   // onLateResult's one callback
    let sentPen = 0;                      // the penalty total this peer last put on the wire
    let resultCars = null;                // the deps.cars it classifies (one array per race)
    let eventCount = 0;                   // inbound events this race, capped at 32, for status()
    // Guest-side race-state digest (#7509 Ph9, D4 A). The count is frames that
    // disagreed; the wires are the ids from the latest disagreeing frame.
    let digestMismatch = 0;
    let digestMismatchWires = [];
    const digestGates = new Map();       // connection id -> guest rate bucket

    const _smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0], hw: 8 };

    function pickRemoteSlot(profile) {
      const cars = deps.cars || [];
      const claimed = new Set(remoteList().map((r) => r.car));
      const free = (c) => c && !c.local && !claimed.has(c);
      lastSlotFallback = null;
      if (profile) {
        const exact = cars.find((c) => free(c) && c.team && c.team.id === profile.team && c.seat === profile.driver);
        if (exact) return exact;
        const sameTeam = cars.find((c) => free(c) && c.team && c.team.id === profile.team);
        if (sameTeam) { lastSlotFallback = "team"; return sameTeam; }
        // A named profile that matches nobody must not steal a wrong-team car.
        // pickRemoteSlot(null) keeps the any-free-car arm — load-bearing for
        // __apex.netLoopback / a session whose HELLO has not arrived.
        lastSlotFallback = "profile-miss";
        return null;
      }
      lastSlotFallback = "any";
      return cars.find(free) || null;
    }

    // gridUp() puts THE local player at P12, and it runs identically on every
    // peer — so out of the box each player's own car and every rival's car
    // occupy the same slot, and the rivals are posed directly inside you. Found
    // the moment two real browsers first raced: both peers reported their own
    // car at the same s, to the metre.
    //
    // The rule needs no extra message and no negotiation, which is the point.
    // Every peer sorts the humans by wireId — a number all of them compute the
    // same way — and lays that order into consecutive boxes from P12. Each peer
    // therefore arranges its own grid into the SAME arrangement without anyone
    // being told what it is, because a grid position maps to the same s on both
    // (gridUp's formula reads only the slot index and track.total, and the
    // track is the host's choice, so it is the same track).
    //
    // Sorting by wireId rather than "host first, then join order" is what makes
    // it negotiation-free: join order is knowledge the guests do not all share,
    // and wireId is derivable from the profiles everyone already has.
    function separateGrid() {
      const cars = deps.cars || [];
      const at = (pos) => cars.find((c) => c.gridPos === pos);
      const move = (car, pos) => {
        const held = at(pos);
        if (held && held !== car) deps.swapGridSlots(car, held);
      };
      const humans = [localCar, ...remoteList().map((r) => r.car)]
        .filter(Boolean)
        .sort((a, b) => deps.wireId(a) - deps.wireId(b));
      if (humans.length < 2) return;

      // A QUALIFYING GRID IS ALREADY RIGHT, AND RE-LAYING IT DESYNCS THE RACE.
      //
      // Everything above rests on `first` being the same number on every peer,
      // and it is — but only on the pace grid, where gridUp() splices THE LOCAL
      // player to P12, so localCar.gridPos is 12 on all of them. A grid built
      // from a pre-order takes no such step: every car holds its qualified slot
      // on every machine, localCar.gridPos is wherever THIS player qualified,
      // and each peer would lay the human block at a different place and swap a
      // different set of AI cars out of the way.
      //
      // Skipping is not a workaround, it is the correct answer: the collision
      // this function exists to fix — every peer's own car posed at the same s —
      // cannot occur when the slots came from qualifying, because qualifying
      // already gave each car a distinct one.
      if (deps.gridPreOrdered) return;

      let first = localCar.gridPos;
      const last = cars.length;                  // gridPos is 1-based
      if (first + humans.length - 1 > last) first = Math.max(1, last - humans.length + 1);
      humans.forEach((c, i) => move(c, first + i));
    }

    const lobbyTimeouts = new WeakMap();  // session -> the silence limit it came with
    const _clamped = {};                  // poseRemote's scratch; never escapes
    // A below-target finish is a lapped car taking an ALREADY raised flag,
    // never permission for a guest to raise it. The opening crossing cannot
    // finish anyone (RaceControl.lineTransition uses the same lap > 1 rule).
    function finishAllowed(lap) {
      return lap > 1 && (role !== "host" || lap > deps.lapsTarget ||
        deps.cars.some((c) => c.finished && !c.retired));
    }
    // The hidden pump advances netNow while rAF/physics is stopped. Validation
    // and fallback finishes use the shared green clock, not the last sim step.
    function raceTime() { return Number.isFinite(deps.netRaceT) ? deps.netRaceT : deps.raceT; }
    function poseRemote(c, st) {
      // clampWire (module scope) — the same clamp the predicted sample gets.
      st = clampWire(st, (deps.track && deps.track.total) || 0, deps.lapsTarget, _clamped);
      // HOST: a guest's lap is EARNED, not declared (gateLap, module scope).
      if (role === "host") st.lap = gateLap(c, st, (deps.track && deps.track.total) || 0, raceTime());
      c.s = st.s;
      c.x = st.x;
      c.xVis = st.x;
      c.head = st.head;
      c.speed = st.speed;
      c.gear = st.gear || 1;
      c.lap = st.lap || 0;
      c.deploying = !!st.deploying;
      c.offroad = !!st.offroad;
      c.onKerb = !!st.onKerb;
      c.braking = !!st.braking;

      // One spline sample: the world position fills _smp, and the yaw below reads its tangent (it sampled c.s twice).
      const w = deps.worldFromTrack(c.s, c.x, _smp);
      c.px = w.x;
      c.pz = w.z;

      const total = (deps.track && deps.track.total) || 0;
      // LOCAL convention (gridUp / the lap-line code): lap 0 on the grid with
      // prog ≈ -14, prog ≈ 0 at the first crossing, i.e. prog = (lap-1)*total
      // + s. `lap*total + s` ranked every remote human a whole lap ahead:
      // wrong HUD gaps all race, _leadHuman always the remote, so every AI
      // ran the full rubber-band boost against a phantom lap.
      c.prog = (c.lap - 1) * total + c.s;
      // Nothing local ever marks a remote car finished (the lap-line code
      // early-outs for net-owned cars); without this humansDone (race-control) stays false
      // on both peers and results wait for the 360 s/lap hard cap. The wire
      // lap is clamped to lapsTarget+1, so "past the target" is representable.
      // NEVER from an EXTRAPOLATED sample: after a lost packet advance() wraps
      // s and bumps lap on its own, which would latch `finished` on a car whose
      // next real packet says it is still short of the line. This stamp is
      // the FALLBACK (~100 ms of interp delay late); the owner's own finishT
      // arrives in its LAP event (`fin`, bindSession) and overrides it.
      // The crossing that finishes THIS car: the owner's reported lap when a
      // `fin` is waiting (a lapped car is flagged out short of the target), the
      // target otherwise.
      // A short finish may arrive before the winner's delayed pose. Hold it
      // briefly, but never let an early claim survive until a later real flag.
      if (c._nFinLap <= deps.lapsTarget && Number.isFinite(c._nFin) && Math.abs(c._nFinAt - raceTime()) > FIN_SLACK_S) {
        c._nFin = null; c._nFinLap = null;
        if (!c.finished) c._nOwnFin = false;
      }
      const finLap = Number.isFinite(c._nFin) && c._nFinLap != null ? c._nFinLap : deps.lapsTarget + 1;
      if (!c.finished && !c.retired && deps.lapsTarget > 0 && c.lap >= finLap && !st.extrapolated && finishAllowed(finLap)) {
        // A `fin` that arrived before this pose crossed (LAP handler) is used now.
        const pf = c._nFin;
        c.finished = true;
        c.finishT = Number.isFinite(pf) && Math.abs(c._nFinAt - raceTime()) <= FIN_SLACK_S ? pf : raceTime();
        c._nFin = null; c._nFinLap = null;
        // A held short finish was not relayed before the authoritative flag.
        if (role === "host" && finLap <= deps.lapsTarget && Number.isFinite(pf)) {
          broadcast(EV.LAP, { lap: finLap, code: c.code, driverId: c.driverId, fin: c.finishT, invalid: true });
        }
      }

      if (deps.track) {
        let psi = Math.atan2(_smp.t[0], _smp.t[2]) - c.head;
        while (psi > Math.PI) psi -= Math.PI * 2;
        while (psi < -Math.PI) psi += Math.PI * 2;
        c.yawVis = psi;
      }

      c.rPrevPx = c.px; c.rPrevPz = c.pz;
      c.rPrevS = c.s; c.rPrevX = c.x;
      c.rPrevHead = c.head; c.rPrevYawVis = c.yawVis;
      c._prevS = c.s;
    }

    function onState(pkt, from, fromId, arrivedAt) {
      if (!active || (!remotes.size && !aiRemotes.size)) return;
      if (!pkt || !pkt.cars.length) return;
      const clock = from || session;
      if (!clock) return;
      const t = clock.peerToLocal(pkt.tick);
      // EVERY entry, routed by the id on the wire: deps.wireId(), the same number
      // on every screen (a sender's own cars[] index is not — the two grids
      // disagree), so a packet carrying several cars (which is what a relaying
      // host sends) lands each one on the right rival.
      //
      // An id we have no slot for is dropped, not guessed at: that is a car
      // this peer does not know about, and posing it over somebody else would
      // be worse than not drawing it.
      //
      // That drop is LOAD-BEARING now the host relays. A relayed packet carries
      // every car the host holds, which from a guest's point of view includes
      // ITS OWN — and a peer's own car must never be posed from the wire, or it
      // would be driving against a round-tripped copy of itself. It is dropped
      // here for free, because localCar is by construction not in `remotes`.
      // Do not "helpfully" fall back to cars[] lookup on a miss.
      //
      // AUTHORITY: a peer owns its OWN car and nothing else, so the host checks
      // the id on the wire against the id it filed for the connection the
      // packet arrived on. Routing on entry.id alone would let a guest pose any
      // car on the grid — including another player's — simply by naming its
      // wireId, and the host would RELAY that onto every screen under its own
      // name, which every other guest trusts by construction.
      // A peer we hold no car for speaks for nobody and is dropped outright.
      //
      // Guest side there is nothing to narrow to: packets come from the host,
      // which legitimately speaks for the whole field. Trusting the host is
      // not new trust — it already owns the AI and race control.
      let ownOnly = null;
      if (role === "host" && fromId != null) {
        if (sessionKinds.get(fromId) === SpectatePolicy.SPECTATOR) return;
        ownOnly = remoteFor(fromId);
        if (ownOnly == null) return;
      }
      // ARRIVAL, not frame time: the transport stamps each message as it lands
      // (session.js passes it through); deps.netNow is the rAF tick that DRAINED
      // the inbox, up to a frame later, which read as a frame of extra lag and
      // jitter in the adaptive delay. A transport with no stamp falls back.
      const arrival = Number.isFinite(arrivedAt) ? arrivedAt : deps.netNow;
      for (const entry of pkt.cars) {
        if (ownOnly != null && entry.id !== ownOnly) continue;
        // A guest also takes the host's AI (aiRemotes); a host never has any.
        const r = remotes.get(entry.id) || aiRemotes.get(entry.id);
        // adopt, not push: decodeSnapshot built `entry` for this packet alone
        // and nothing reads it after this loop, so the buffer keeps it uncopied.
        // Reordering may fill an interpolation gap, but only a newer pose
        // renews ownership. Old backlog must not keep an exhausted pose frozen
        // on the wire, or reclaim a car already handed to the local AI.
        if (r && r.interp.adopt(t - (entry.age || 0), entry, arrival) && r.interp.newest() === entry) {
          // race clock across a silence: goWire's bound on the laps it may have hidden
          if (!r.stale) r._gapRaceS = 0; else if (r._gapRaceS == null) r._gapRaceS = raceTime() - r._heardRaceT;   // first packet's gap wins
          noteSilence(r); r._heardRaceT = raceTime();
          r.heardAt = Number.isFinite(arrival) ? arrival : (deps.netNow != null ? deps.netNow : r.heardAt);
          r.everHeard = true;
        }
      }
    }

    function bindSession(id, s) {
      // A host session applies every row's host RATES bucket at ingress, QUALI
      // included (session.js admit()): no second gate here (#12890). A guest's
      // one link has none there, so its QUALI bucket is this one.
      const guestGate = role === "host" ? null : NetWire.gate("quali", "guest");
      s.clearHandlers();
      digestGates.set(id, NetWire.gate("digest", role === "host" ? "host" : "guest"));
      // The session already validated and decoded this frame once.
      s.onSnapshot((pkt, at) => onState(pkt, s, id, at));
      // A clock step re-times every packet: buffered poses carry the OLD offset.
      // A host keeps one session per guest, each with its own clock: only the
      // stepping guest's car is stale (#7711 row 2). A guest's one session
      // carries every rival, so it clears them all.
      if (typeof s.onClockStep === "function") s.onClockStep(() => {
        if (role === "host") {
          const wid = remoteFor(id), r = wid != null ? remotes.get(wid) : null;
          if (r) r.interp.clear();
          return;
        }
        for (const r of remotes.values()) r.interp.clear();
        for (const r of aiRemotes.values()) r.interp.clear();
      });
      s.onClose((why) => {
        // We close a BYE/incompatible peer ourselves, so close() reports "local"; the
        // LEFT other guests are told and the hand-back must keep the real reason.
        if (closeWhy.has(id)) { why = closeWhy.get(id); closeWhy.delete(id); }
        sessions.delete(id);
        digestGates.delete(id);
        const carFor = remoteFor(id);
        startSync.armedPeers.delete(id);
        peerCar.delete(id);
        peerEpochs.delete(id); freshPeers.delete(id);
        sessionKinds.delete(id);
        // stop() closes remaining sockets after active=false. Real NetSession
        // close() fires onClose("local") synchronously; without this guard that
        // re-enters stop("local") while inactive, clears lastReason, and fires
        // onStop — so a mid-race BYE restored lobby rules and erased the drop
        // reason. Transport-only drops delete the session before stop() and
        // never hit this path; BYE and local stop() do.
        if (!active) {
          session = sessionList()[0] || null;
          return;
        }
        lastReason = why;
        /* A PEER WITH NO GRID SLOT MUST NOT END THE RACE FOR EVERYONE. With a
           `carFor != null` gate on this whole branch, a session that dropped
           before it was seated — a spectator, a joiner still negotiating, a
           peer that left the lobby — would fall through to the `stop()` below
           and tear the session down for every remaining player.
           Whether we keep running is a question about the HOST still having
           peers; what we do about a car is a separate question inside it. */
        if (role === "host") {
          if (carFor != null) handBackToAI(why, carFor);
          // Star, not mesh: the other guests only ever learned this rival
          // existed through the host's relay, and the relay simply stops
          // naming a dropped wire id. Nothing told them it was gone, so their
          // slot stayed net-owned — updateCar never simulated it and the car
          // sat frozen on the track for the rest of the race. Say so.
          if (carFor != null) { startSync.leftWires.set(carFor, why || "peer_closed"); broadcast(EV.LEFT, { wire: carFor, why: why || "peer_closed" }); }
          // Nobody left to share a moment with: the lights go solo, as stop() leaves them (a pause would jump the
          // shared clock past the green, #16043 N4).
          if (!sessions.size) { startSync.deadline = 0; deps.netStart = null; }
          // Still worth asking: a slotless peer leaving can be the one the
          // arm deadline was waiting on.
          if (startSync.deadline && startSync.allArmed()) nameTheMoment();
        }
        // "peer_closed", never a bare stop(): stop() defaults an absent reason
        // to "local", and the transport does not always give one — so a
        // CONNECTION THAT DROPPED was being reported as a deliberate local
        // stop. That is not cosmetic; it sent this session hunting for a local
        // caller that does not exist while a real drop went unexamined.
        else stop(why || "peer_closed");
        session = sessionList()[0] || null;
      });
      for (const type of Object.keys(EV)) {
        const name = EV[type];
        // d is NetWire-decoded (its row's normalised value), never the raw payload.
        NetWire.on(s, name, (d) => {
          if (eventCount < 32) eventCount++;   // a count only: status() reads nothing else (#11875)
          // A spectator may negotiate protocol compatibility, but never owns a
          // car, race control or a result. Ignore every gameplay declaration.
          if (role === "host" && sessionKinds.get(id) === SpectatePolicy.SPECTATOR && name !== EV.MODEL) return;
          const handle = PEER_HANDLERS[name];
          if (handle) handle(d, id, s);
        });
      }
      // A guest trusts the host to speak for the field, but only for a driver
      // in it: an unknown id would grow qualiLive / qualiPeers forever (#5012).
      const seated = (d) => role === "host"
        || remoteList().some((r) => r.car && r.car.driverId === d.driverId);
      // The host's race failed to start, and its room is still up: go back to ours (#16372). Nobody to take the
      // connections back: the bounded wait begins.
      if (role === "guest") NetWire.on(s, NetWire.LOBBY_EV.QABORT, () => { if (!handBackSessions()) startSync.waitHost = false; });
      bindQuali(s, (d) => (!guestGate || guestGate.take()) && sendersOwnDriver(id, d) && seated(d), deps.qualiNet);
    }

    // Does connection `id` speak for the driver `d` names? A host binds each
    // guest to the car it seated for that connection; a guest hears only the host.
    function sendersOwnDriver(id, d, legacyLap = false) {
      if (sessionKinds.get(id) === SpectatePolicy.SPECTATOR) return false;
      if (role !== "host") return true;
      const wid = remoteFor(id);
      const r = wid != null ? remotes.get(wid) : null;
      return !!(r && r.car && (
        (d.driverId != null && d.driverId === r.car.driverId) ||
        (legacyLap && d.driverId == null && d.code != null && d.code === r.car.code)
      ));
    }

    // ONE NAMED HANDLER PER EVENT, keyed by EV (#7929). bindSession owns the
    // gates every event passes first (event log, spectator); a
    // handler owns what its one event does. `d` is NetWire-decoded, `id` the
    // connection it came on, `s` that session. An EV with no row (HELLO,
    // SETTINGS, READY, GO, QUALI, QLIVE) is still bound, logged and gated, and
    // does nothing here. QUALI / QLIVE: bindQuali — the one validation site,
    // shared with the lobby phase. (QLIVE never reaches the classification, but
    // it is keyed by the same driverId — unbound, the same spoof paints a
    // lap-in-progress over another driver's name on the host's screen.)
    function onPeerModel(d, id, s) {   // EV.MODEL
      startSync.waitHost = false;      // the host's race is up: from here its own ARM_WAIT_MS bounds the start
      if (d.physics !== modelRevision() || d.strategy !== STRATEGY_VERSION) {
        // ONE INCOMPATIBLE PEER IS ONE RIVAL, NOT THE SESSION — the rule
        // onClose and BYE below already follow. A bare stop() here ended
        // the whole race for everybody because ONE joiner arrived on an
        // older build, while the host and the other guests agreed on a
        // model and were mid-race on it. Close that peer's session and
        // let onClose hand its car back to the AI, exactly as a drop does.
        if (role === "host" && sessions.size > 1) {
          if (deps.announce) deps.announce("A RIVAL IS ON A DIFFERENT GAME VERSION — DROPPED", 4, "info");
          closeWhy.set(id, "incompatible_physics");
          try { s.close(); } catch (e) { /* already gone; onClose still runs */ }
          closeWhy.delete(id);
        } else {
          if (deps.announce) deps.announce("GAME VERSIONS DIFFER — RELOAD BOTH GAMES", 4, "info");
          stop("incompatible_physics");
        }
        return;
      }
      if (d.epoch !== undefined) {   // the row keeps only a string of <= 64
        // Only a NEW epoch re-sends every strategy; a repeat must not (#6623). The re-send goes to
        // THIS connection only: an epoch-flapping guest cannot fan full-field bursts out to the others (#11832 A1).
        if (peerEpochs.get(id)?.value !== d.epoch) { peerEpochs.set(id, { value: d.epoch, json: JSON.stringify(d.epoch) }); freshPeers.add(id); }
        if (!d.ack) s.sendEvent(EV.MODEL, { physics: modelRevision(), strategy: STRATEGY_VERSION, epoch, ack: true });
      }
    }
    function onPeerStrategy(d, id, s) {   // EV.STRATEGY
      // Each receiver names a fresh race epoch. A queued pit event from a
      // previous race on the same circuit cannot change this race's tyres.
      if (d.epoch === epoch && deps.track && deps.track.def && d.track === deps.track.def.id) {
        // Only the connected host may speak for AI (or relay humans).
        // Guests sending to a host remain restricted to their seated car.
        const fromHost = (role === "guest" || role === SpectatePolicy.SPECTATOR) && s === session;
        const r = remotes.get(d.wire) || (fromHost ? aiRemotes.get(d.wire) : null);
        const authorized = fromHost || (role === "host" && remoteFor(id) === d.wire);
        if (r && authorized && applyStrategy(r.car, d) && role === "host") {
          r.stratHeard = true;   // the host now holds this human's full state for a late receiver (tick's arrival re-send)
          broadcastStrategy(strategyState(r.car, d.wire, d.track, d.tyreLog === undefined));
        }
      }
    }
    function onPeerBye(d, id, s) {   // EV.BYE
      lastReason = "bye";
      // A clean leave is one rival, not the session — same as onClose. The
      // host's LAST friend too: it races on alone, as after a lost link.
      // Close the leaver's session NOW rather than waiting for the
      // ICE-level close to land: that wait left the departed rival's
      // car a frozen human slot for seconds. onClose owns the
      // hand-back + cleanup, so this stays a single path.
      if (role === "host") {
        closeWhy.set(id, "bye");
        try { s.close(); } catch (e) { /* already gone */ }
        closeWhy.delete(id);
        // close() fires onClose("local"); keep the clean-leave reason.
        lastReason = "bye";
      } else stop("bye");
    }
    function onPeerStart(d, id, s) {   // EV.START
      // THE WIRE VALUE IS CLAMPED by START's row: `hold` reaches countT as
      // `(COUNTDOWN_S + hold) - …`, and a missing, non-numeric or 1e9 hold
      // sat the guest on the grid forever (the __apex twin, apex.js
      // netStartArm, defaults it the same way). ONE START per race: once the countdown has consumed it (startSync.seen,
      // netStart null) a duplicate — the host answers every late ARMED with
      // the named moment — must not re-arm a past instant.
      if (!ownsRaceControl() && !(startSync.seen && !deps.netStart)) startSync.onStart(d.at, d.hold);
    }
    function onPeerArmed(d, id, s) {   // EV.ARMED
      if (role === "host") startSync.onArmed(id, s);
    }
    function onPeerLap(d, id, s) {   // EV.LAP
      if (!sendersOwnDriver(id, d, true)) return;
      peerLaps.push(d);   // the row's frozen scalar record (#6624)
      if (peerLaps.length > PEER_LAPS_CAP) peerLaps.splice(0, peerLaps.length - PEER_LAPS_CAP);
      // The finishing crossing carries the OWNER's finishT (`fin`, stamped
      // at its physics crossing, raceT being shared through netStart).
      // Adopt it: the pose-time stamp in poseRemote is a fallback, one
      // interp delay late, and a close finish is decided by less. Sender-
      // bound above like QUALI; on a guest the sender is the host, whose
      // own car is found by `code`, and its AI's laps by driverId alone.
      const fin = Number(d.fin);
      let fr = role === "host" ? remotes.get(remoteFor(id))
        : remoteList().find((x) => x.car.code === d.code);
      if (!fr && role !== "host" && typeof d.driverId === "string") {
        const ai = [...aiRemotes.values()].find((x) => x.car.driverId === d.driverId);
        const retired = typeof d.retired === "string" && d.retired;
        const epochOk = retired ? (d.epoch != null && d.epoch === epoch)
          : (d.epoch == null || d.epoch === epoch);
        if (ai && epochOk) fr = ai;
      }
      // The lap time and best too: poseRemote only carries position, so
      // the rival's car kept lastLap 0 and best Infinity all race — the
      // radio handed YOU the fastest lap and never timed their laps.
      // Bounded (lapTimeOk): a 0.001 s "best" took fastest lap for good.
      const total = (deps.track && deps.track.total) || 0;
      const lt = Number(d.time), best = Number(d.best);
      const ltOk = !d.invalid && lapTimeOk(lt, total), bestOk = lapTimeOk(best, total);
      const finLap = finishLap(d.lap, deps.lapsTarget);
      if (fr) noteSilence(fr);   // the LAP can beat the first pose back
      const finAt = fr && finLap > 1 && Number.isFinite(fin) && fin > 0 ? finAnchor(fr.car, fin, finLap) : NaN, finOk = Number.isFinite(finAt);
      if (fr && ltOk) fr.car.lastLap = lt;
      if (fr && bestOk && !(fr.car.best <= best)) fr.car.best = best;
      // The first OWNER fin sticks, held or latched. The same fin may arrive
      // again once the pose has crossed and latch it. A different fin inside
      // the slack must not replace it. A pose-fallback finishT (no owner fin
      // yet) still yields to that first LAP (#10869 G037).
      const ownFin = fr && fr.car._nOwnFin;
      const stuckFin = ownFin && (fr.car.finished ? fr.car.finishT : fr.car._nFin);
      const finStuck = !!(ownFin && stuckFin !== fin);
      if (fr && finOk && !fr.car.retired && !finStuck) {
        fr.car._nOwnFin = true;
        // Only a car whose POSE is past its finishing crossing may
        // finish; earlier (the pose trails the crossing by the interp
        // delay) it waits. The crossing is the LAP the owner reports,
        // NOT lapsTarget + 1: a LAPPED car is flagged out at a lower lap
        // (RaceControl.lineTransition), and gating on the target parks
        // its `fin` in _nFin for good — the other peer then waits out
        // the 360 s/lap hard cap for a rival that has already finished.
        if ((fr.car._nFallback ? fr.car._nOwnerLap : fr.car.lap) >= finLap && finishAllowed(finLap)) { fr.car.finished = true; fr.car.finishT = fin; fr.car._nFin = null; fr.car._nFinLap = null; }
        else { fr.car._nFin = fin; fr.car._nFinLap = finLap; fr.car._nFinAt = finAt; }
      }
      // A RETIREMENT is the owner's word too. The 13 B snapshot has no
      // flag for it, so without this the retired rival stands parked as
      // "still running" and finishDelay holds the other screen to the
      // hard cap (reliability on). Relayed by the host like the rest; the
      // host's own AI retirements arrive here as well (game.js retireCar).
      const ret = typeof d.retired === "string" && d.retired ? d.retired.slice(0, 32) : null;
      if (fr && ret && !fr.car.finished && !fr.car.retired) {
        // Parked and announced here too (retireCar), the host's AI and a friend's car alike (#16476). Retired,
        // it stays parked after a hand-back: updateCar never drives it again. tick() no longer predicts it, so
        // contact must read the parked place and not the last predicted one (_nOk).
        fr.car._nOk = false;
        theirs = true;
        // The stall banner ("CAR STATIONARY FOR 60 s") names nobody, so it reads as YOUR car: theirs gets the one with the
        // driver code. The true reason is filed on the next line.
        try { deps.retireCar?.(fr.car, ret === "stationary" ? "mechanical" : ret); } finally { theirs = false; }
        CarFields.retire(fr.car, ret);
        fr.car._nFin = null; fr.car._nFinLap = null; fr.car._nOwnFin = false;
      }
      // A TIME PENALTY is the owner's ledger too (#10267): the host never charges a remote car
      // (updateCar returns before track limits; the SC and blue-flag watches tick the player only),
      // so the owner reports its total (`pen`, bounded by the LAP row's decode). Counted on every peer AS IT ARRIVES:
      // RaceControl.finishDelay holds the race open for it, and a guest keeps it when the host leaves (#16372 n2).
      // A penalty only grows, and never after this peer filed its order.
      if (fr && !filed && Number.isFinite(d.pen) && !(d.pen <= (fr.car._nPen || 0))) {
        fr.car._nPen = d.pen; fr.car._nPenWhy = d.pw || null;
        adoptPenalty(fr.car);
      }
      // STAR RELAY: guests only hear the host, so without this guest B
      // never saw guest A's lap times (3+ players). Mirrors
      // broadcastStrategy: the host's checked copy, to everyone but the
      // sender, named by the car the host seated for that connection.
      // The OWNER's lap, not the host's posed one: fr.car.lap trails the
      // crossing by the interp delay, so relaying it with `fin` made
      // guest B finishLap() on a stale number and mark the rival done
      // a lap early (or park fin under the wrong _nFinLap).
      if (role === "host" && fr) {
        const ownerLap = Number(d.lap);
        const lapOut = Number.isFinite(ownerLap) ? Math.min(Math.max(Math.floor(ownerLap), 0), (deps.lapsTarget || 0) + 1) : fr.car.lap;
        const out = { lap: lapOut, time: ltOk ? lt : null, best: bestOk ? best : null,
          code: fr.car.code, driverId: fr.car.driverId, fin: finOk && finishAllowed(finLap) && !finStuck ? fin : undefined, invalid: !!d.invalid,
          retired: ret || undefined, pen: fr.car._nPen || undefined, pw: fr.car._nPenWhy || undefined };
        for (const [sid, os] of sessions) {
          if (sid !== id) { try { os.sendEvent(EV.LAP, out); } catch (e) { /* peer closed */ } }
        }
      }
    }
    function onPeerResult(d, id, s) {   // EV.RESULT
      // The host files once: a second sheet never replaces the first.
      if (ownsClassification() || peerResult || !validClassification(d, deps.cars)) return;
      peerResult = d;
      settleLate(d);
    }
    // A GUEST WHOSE SHEET OPENED FIRST (awaitingResult ran out) leaves one callback here: fn(rows) when the host's result
    // arrives, or fn(null, reason) when the link ends without one ("local": this player left). Called once (#16372 n2).
    function onLateResult(fn) {
      if (!active || !isFollower() || peerResult) return false;
      lateFn = fn;
      return true;
    }
    function settleLate(rows, why) {
      const fn = lateFn; lateFn = null;
      if (fn) { try { fn(rows, why); } catch (e) { Log.warn("net", "late result threw: " + (e && e.message)); } }
    }
    function onPeerLeft(d, id, s) {   // EV.LEFT
      // Only the host speaks for the roster; a guest naming a wire id
      // could otherwise park any rival it liked.
      if (role !== "guest" || d.wire === undefined || !remotes.has(d.wire)) return;
      if (aiReplicated) {
        // The HOST's AI drives that car now and publishes it with the
        // rest of the field: pose it from the wire, never re-simulate it.
        const r = remotes.get(d.wire);
        fileStandIn(r.car);
        deps.setCarRole(r.car, false, false);
        r.car._nHuman = false; r.car._nFallback = false;
        remotes.delete(d.wire);
        r.hostAi = true; r.stale = false;
        aiRemotes.set(d.wire, r);
        if (deps.announce) deps.announce(goneText(d.why), 2);
      } else handBackToAI(d.why || "peer_closed", d.wire);
    }
    function onPeerCaution(d, id, s) {   // EV.CAUTION
      if (!ownsRaceControl() && deps.applyCaution) deps.applyCaution(d);
    }
    // Merge two sorted digests. A wire id only one side has, or a row whose
    // lap / finished / retired differs, is a mismatch. Caution is compared by
    // the caller: it is one race-level field, not a wire id.
    function digestDiff(local, remote) {
      const bad = [];
      const a = local.rows, b = remote.rows;
      let i = 0, j = 0;
      while (i < a.length || j < b.length) {
        const ai = i < a.length ? a[i].id : Infinity;
        const bi = j < b.length ? b[j].id : Infinity;
        if (ai === bi) {
          const x = a[i], y = b[j];
          if (x.lap !== y.lap || x.fin !== y.fin || x.ret !== y.ret) bad.push(ai);
          i++; j++;
        } else if (ai < bi) { bad.push(ai); i++; }
        else { bad.push(bi); j++; }
      }
      return bad;
    }
    function cautionNow() {
      if (typeof deps.cautionLevel !== "function") return 0;
      const n = deps.cautionLevel();
      return typeof n === "number" ? n : 0;
    }
    function digestRows() {
      const cars = deps.cars || [];
      const idOf = deps.wireId;
      const rows = [];
      if (typeof idOf !== "function") return rows;
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if (!c) continue;
        const id = idOf(c);
        if (!Number.isInteger(id) || id < 0) continue;
        rows.push({ id, lap: c.lap, finished: c.finished, retired: c.retired });
      }
      return rows;
    }
    function onPeerDigest(d, id) {   // EV.DIGEST
      if (role === "host") return;    // the host publishes; it does not grade itself
      const gate = digestGates.get(id);
      if (gate && !gate.take()) return;
      const local = NetSnapshot.stateDigest(digestRows(), cautionNow());
      const wires = digestDiff(local, d);
      const cautionOff = local.caution !== d.caution;
      if (!wires.length && !cautionOff) return;
      digestMismatch++;
      digestMismatchWires = wires;
      Log.warn("net", "state digest mismatch" + (wires.length ? " wire " + wires.join(",") : "") + (cautionOff ? " caution" : ""));
    }
    const PEER_HANDLERS = Object.freeze({
      [EV.MODEL]: onPeerModel, [EV.STRATEGY]: onPeerStrategy, [EV.BYE]: onPeerBye,
      [EV.START]: onPeerStart, [EV.ARMED]: onPeerArmed, [EV.LAP]: onPeerLap,
      [EV.RESULT]: onPeerResult, [EV.LEFT]: onPeerLeft, [EV.CAUTION]: onPeerCaution,
      [EV.DIGEST]: onPeerDigest,
    });


    // A friend who quit is not a fault: say which it was.
    const goneText = (why) => (why === "bye" ? "RIVAL LEFT THE RACE" : "RIVAL DISCONNECTED");
    function handBackToAI(reason, id) {
      if (id == null) {
        // Whole session over: the host's AI poses stop coming, the local AI
        // resumes every car from where it was last posed.
        for (const r of aiRemotes.values()) scrubForHandBack(r.car);
        aiRemotes.clear();
      }
      const gone = id == null ? remoteList() : [remotes.get(id)].filter(Boolean);
      for (const r of gone) {
        fileStandIn(r.car);
        r.car._nHuman = false; r.car._nFallback = false;
        deps.setCarRole(r.car, false, false);
        r.car.netInput = null;
        scrubForHandBack(r.car);   // a returned rival races on: no instant DNF, no bogus lap
        remotes.delete(deps.wireId(r.car));
      }
      if (reason && gone.length && deps.announce) {
        deps.announce(role === "guest" && id == null
          ? "HOST LEFT — RIVALS NOW AI"
          : goneText(reason), 2);
      }
    }

    function start(opts) {
      opts = opts || {};
      // start() ADOPTS the supplied sessions. Calling it again while a race is
      // live cannot silently replace that ownership: a sessions.clear() would
      // orphan the first race's sockets and remotes without closing them or
      // handing their cars back to AI. The caller still owns the new sessions
      // when adoption is refused, exactly as for no_transport / no_track.
      if (active) {
        Log.warn("net", "play start fail already_active");
        return NetBytes.ERR(NetBytes.CODE.ALREADY_ACTIVE, "A network race is already active.");
      }
      peerLaps = [];
      peerResult = null; resultCars = deps.cars; filed = false; sentPen = 0;
      for (const c of deps.cars || []) { c._nPen = null; c._nPenWhy = null; }
      resultWaitFrom = null;
      if (!opts.transport && !opts.session) {
        Log.warn("net", "play start fail no_transport");
        return NetBytes.ERR(NetBytes.CODE.NO_TRANSPORT, "No connection to race over.");
      }
      if (!deps.track) {
        Log.warn("net", "play start fail no_track");
        return NetBytes.ERR(NetBytes.CODE.NO_TRACK, "Load a track before starting a session.");
      }

      role = opts.role === "host" ? "host"
        : opts.role === SpectatePolicy.SPECTATOR ? SpectatePolicy.SPECTATOR : "guest";
      onStop = typeof opts.onStop === "function" ? opts.onStop : null;
      onHostFailed = typeof opts.onHostFailed === "function" ? opts.onHostFailed : null;
      peerProfile = opts.peerProfile || null;
      sessions.clear(); peerEpochs.clear(); freshPeers.clear(); sessionKinds.clear(); digestGates.clear();
      epoch = Date.now().toString(36) + "-" + (++epochSerial);
      const incoming = opts.sessions
        || (opts.session ? [{ id: PEER_ONE, session: opts.session }] : null)
        || [{ id: PEER_ONE, session: NetSession.create({ transport: opts.transport, role }) }];
      localCar = role === SpectatePolicy.SPECTATOR ? null
        : (deps.cars || []).find((c) => c.local) || deps.player || null;
      remotes.clear();
      // Reserve named seats first, including guests whose HELLO was relayed by
      // the host. A connected driver whose HELLO is late gets a remaining seat.
      // First row per id: a repeat overwrote peerCar and orphaned a human car (#11948 D3).
      const joining = (opts.peers || []).filter((p, i, a) => a.findIndex((q) => (q.id ?? PEER_ONE) === (p.id ?? PEER_ONE)) === i);
      for (const entry of opts.sessions || []) {
        const id = entry.id != null ? entry.id : PEER_ONE;
        if (!joining.some((peer) => (peer.id ?? PEER_ONE) === id)) {
          joining.push({ id, kind: peerKind(entry) });
        }
      }
      if (!joining.length) joining.push({ id: PEER_ONE, profile: peerProfile, mods: opts.peerMods });
      const hasSpectator = incoming.some((entry) => {
        const id = entry.id != null ? entry.id : PEER_ONE;
        return SpectatePolicy.isSpectator((opts.peers || []).find((peer) => peer.id === id) || entry);
      });
      peerCar.clear();
      for (const j of role === SpectatePolicy.SPECTATOR ? [] : joining) {
        if (SpectatePolicy.isSpectator(j)) continue;
        const car = pickRemoteSlot(j.profile);
        if (!car) continue;
        peerCar.set(j.id != null ? j.id : PEER_ONE, deps.wireId(car));
        deps.setCarRole(car, true, false);
        car._nHuman = true; car._nFallback = false;   // connected membership survives temporary AI motion
        car._nFin = null; car._nFinLap = null; car._nMid = false; car._nRiseT = null; car._nStandIn = null;   // gateLap / pending-fin / stand-in state, per race
        car._nSil = null; car._nGapLaps = 0; car._nGapUntil = null;   // goWire's resync allowance: a reused car must not carry it in (#10162 m2)
        car.mods = j.mods || car.mods || null;
        remotes.set(deps.wireId(car), makeRemote(car, opts, { profile: j.profile || null }));
      }
      // Each friend's paint for this race (#5037), stamped on its car as car.netPaint
      // for the car draw (CarDraw.paintTeam): what they sent, never this phone's store.
      if (remotes.size && typeof LobbyRoster !== "undefined") LobbyRoster.paintField(deps.cars || [], remoteList());
      if ((role !== SpectatePolicy.SPECTATOR && (!localCar || (!remotes.size && !(role === "host" && hasSpectator))))
          || (role === SpectatePolicy.SPECTATOR && !(deps.cars || []).length)) {
        // start() adopts the lobby's sessions, but a failed adoption must not
        // leave their handlers/socket alive behind a race that never started.
        // Slot selection has already marked any partial rival as human, so
        // hand it back before discarding the wire.
        handBackToAI(null);
        peerCar.clear();
        const closed = new Set();
        for (const entry of incoming) {
          const s = entry.session || entry;
          if (!s || closed.has(s)) continue;
          closed.add(s);
          try { s.clearHandlers(); } catch (e) { /* a failed adoption must still be discarded */ }
          try { s.close(); } catch (e) { /* already gone */ }
        }
        localCar = null;
        session = null;
        Log.warn("net", "play start fail no_slot");
        return NetBytes.ERR(NetBytes.CODE.NO_SLOT, "Could not find a grid slot for both drivers.");
      }

      for (const entry of incoming) {
        const id = entry.id != null ? entry.id : PEER_ONE;
        const s = entry.session || entry;
        sessions.set(id, s);
        const info = (opts.peers || []).find((p) => p.id === id) || entry;
        sessionKinds.set(id, peerKind(info));
        bindSession(id, s);
        // The race's silence grace (STALE_MS hands a silent car to the local
        // AI meanwhile); the lobby's 6 s stays the lobby's.
        if (typeof s.setTimeoutMs === "function") { lobbyTimeouts.set(s, s.setTimeoutMs()); s.setTimeoutMs(RACE_GRACE_MS); }
      }
      session = sessionList()[0] || null;
      if (role !== SpectatePolicy.SPECTATOR) separateGrid();

      // AI REPLICATION, guest side: every car that is neither ours nor a human
      // rival's is the HOST's to simulate. Seat it as a host-owned remote —
      // owns() is then true, updateCar skips it and poseRemote poses it from
      // the host's packets, exactly as a human rival. Its role stays AI.
      aiRemotes.clear();
      aiReplicated = (role === "guest" || role === SpectatePolicy.SPECTATOR) && opts.hostAi !== false;
      if (aiReplicated) {
        for (const c of deps.cars || []) {
          const wid = deps.wireId(c);
          if (c === localCar || wid < 0 || remotes.has(wid) || (role !== SpectatePolicy.SPECTATOR && c.human)) continue;
          aiRemotes.set(wid, makeRemote(c, opts, { hostAi: true }));
        }
      }
      publishN = 0;
      eventCount = 0;   // status().events is per race, not per page (#7312 row 3)
      digestMismatch = 0;
      digestMismatchWires = [];

      lastPublish = -Infinity; lastStrategy = -Infinity; lastDigest = -Infinity; lastTickAt = 0;
      aiStrategyPhases.clear();
      lastPhaseA = lastPhaseB = lastPhaseC = lastFitted = lastNext = lastCompound = null;
      lastReason = null;
      startSync.reset();
      startSync.waitHost = role === "guest";   // every guest, qualifying or not (#16385 m2): the host's MODEL, or its dead link, ends it
      deps.netNow = null;
      active = true;
      broadcast(EV.MODEL, { physics: modelRevision(), strategy: STRATEGY_VERSION, epoch });
      if (isFollower()) { try { broadcast(EV.ARMED, {}); } catch (e) { /* a dead session must not stop start() */ } }
      Log.info("net", "play start " + role + " n=" + remotes.size);
      const ids = remoteList().map((r) => deps.cars.indexOf(r.car));
      return { ok: true, role, localId: deps.cars.indexOf(localCar), remoteId: ids[0], remoteIds: ids };
    }

    const SETTLE_MS = 600;
    // ONE clock for the whole countdown. deps.netNow is the rAF timestamp tick()
    // publishes, so this is identical to performance.now() in production — but
    // naming the moment off one clock while game.js counts down against another
    // puts the deadline on wall time, where no test can reach it. That is why
    // the ARM_WAIT backstop has never had one.
    const nowMs = () => (deps.netNow != null ? deps.netNow : performance.now());
    // 45 s, not 20: a guest in ANOTHER APP when START is pressed cannot arm —
    // its build waits on requestAnimationFrame, which a hidden tab never gets
    // (developer.chrome.com/blog/timer-throttling-in-chrome-88) — and at 20 s
    // the host raced a frozen car while the guest, back a minute later, counted
    // down alone: a split start. The host now holds the grid longer and SAYS
    // who it is waiting for; HOLD_MAX_MS (the guest's own backstop) follows.
    const ARM_WAIT_MS = 45000;
    const ARM_SAY_AFTER_MS = 4000, ARM_SAY_EVERY_MS = 6000;
    // NOBODY WAITS ON THE GRID FOR EVER. Holding the gantry unlit until the
    // moment is named is right, but it is a wait on somebody else, and a peer
    // that has gone silent without its session formally closing would otherwise
    // freeze the countdown outright — a worse failure than starting alone.
    // Comfortably past the host's own ARM_WAIT_MS ceiling, so this only ever
    // fires when that ceiling itself failed to produce a START.
    const HOLD_MAX_MS = ARM_WAIT_MS + 10000;
    const LATE_MAX_MS = 600000;   // how long past a START may be: a race already running, not an absurd number
    const ARMED_RESEND_MS = 1000;
    const closeWhy = new Map();   // peer id -> why, for a close WE start on its behalf (close() itself reports "local")

    // START SYNC: arm -> START -> late-ARMED re-send -> heldStart, one object
    // (#7929). Its state is per race: start() and stop() both reset() it.
    const startSync = {
      since: 0, saidAt: 0,          // host: when the ARMED wait began / last said who it waits for
      holdUntil: 0,                 // both roles: when we count down alone
      waitHost: false,              // guest: the host is still qualifying or loading, so holdUntil has not begun (#16043 N2, #16385 m2)
      deadline: 0,                  // host: when to stop waiting for ARMED
      armedSentAt: -Infinity,       // guest: when ARMED last went out (re-sent until START lands)
      // Guest: a START has been ACCEPTED this race. Keying the re-send below on
      // `!deps.netStart` alone is not enough: the countdown CONSUMES netStart at
      // lights-out (game.js: "consumed; never carry it into the next race"), so
      // from green onward the guest would say ARMED every second for the whole
      // race, the host would answer each with the named moment (the late-ARMED
      // rule), and the guest would hold a past-dated netStart all race. A
      // red-flag restart then reads that stale instant: countT already past the
      // lamps, the guest's restart begins at once and its raceT re-bases to the
      // ORIGINAL green.
      seen: false,
      named: null,                  // host: the START already sent ({at, hold}), for late ARMEDs
      held: null,                   // guest: a START heard before the clock synced ({at: peer ms, hold}) (#3516)
      armedPeers: new Set(),        // host: session ids that said ARMED
      startToldAt: new Map(),       // host: session id -> when a late ARMED was last answered (#12492 N3)
      leftWires: new Map(),         // host: wire id -> reason, for every rival that left this race
      reset() {
        startSync.armedPeers.clear(); startSync.leftWires.clear(); startSync.startToldAt.clear();
        startSync.since = startSync.saidAt = startSync.deadline = startSync.holdUntil = 0;
        startSync.armedSentAt = -Infinity;
        startSync.seen = startSync.waitHost = false;
        startSync.named = startSync.held = null;
      },
      allArmed: () => startSync.armedPeers.size >= remotes.size,
      arm: hostStart, onStart: armStart, onArmed: armedFrom, name: nameTheMoment, tick: startTick,
      // The game holds its lights while this is true.
      awaiting: () => active && !deps.netStart && (isFollower() || startSync.deadline > 0) &&
        (!startSync.holdUntil || nowMs() < startSync.holdUntil),
    };

    // CLAMP THE WIRE MOMENT TOO. `atPeerMs` is peer-supplied and reaches
    // game.js as `netStart.at` in `(COUNTDOWN_S + hold) - (at - now())/1000`:
    // a non-numeric `at` makes countT NaN and an absurd one makes it hugely
    // negative, so no lamp ever lights and the end-of-sequence test never
    // passes — the same permanent grid hang the clamped `hold` guards against,
    // and awaitingStart's HOLD_MAX_MS backstop cannot reach it once netStart
    // is set. A moment we cannot count down to is no moment at all: ignore it
    // and let that backstop start us alone.
    function armStart(atPeerMs, hold) {
      const peerAt = Number(atPeerMs);
      if (!Number.isFinite(peerAt)) return;
      // Pre-sync, offset() is 0 and peerToLocal the identity: converting now
      // reads the host's instant on our clock, off by the page-epoch skew, and
      // the accept is terminal. Hold the raw instant; tick() arms it once the
      // clock syncs. Sync never landing leaves netStart null, so the
      // HOLD_MAX_MS backstop still starts us alone (#3516).
      if (session && !session.synced()) { startSync.held = { at: peerAt, hold }; return; }
      startSync.held = null;
      const at = session ? session.peerToLocal(peerAt) : peerAt;
      // Ahead, the host's own lead is a countdown plus SETTLE_MS. Behind, a guest very late to the grid is told
      // the moment the host's race began, and must take it or its race clock is its own (#16385 m2).
      const lead = at - nowMs();
      if (!(lead <= HOLD_MAX_MS && lead >= -LATE_MAX_MS)) return;
      deps.netStart = { at, hold, now: nowMs };
      startSync.seen = true;
    }

    // The moment cannot be named until BOTH sides can act on it.
    //
    // Firing hostStart() the instant the host's own race is up, two and a half
    // seconds ahead, is too early: the guest only arms when it PUMPS the event,
    // and pump() runs on the game loop — which on the guest is blocked solid
    // building the circuit. On a phone that build outlasts the lead, so the
    // named instant is already past when it arrives: countT begins past the
    // end of the sequence, the guest skips the whole countdown, and only the
    // host sees the lights (reported from a real desktop-hosts-iPhone-joins race).
    //
    // So the guest reports when its circuit is built (start() is called after
    // startRace(), which is exactly that moment) and the host names the
    // instant only then. The lead is measured from a point both sides have
    // reached, instead of from one side's optimism.
    function hostStart() {
      if (role !== "host" || !session) return false;
      if (!startSync.allArmed()) {
        startSync.since = nowMs(); startSync.saidAt = 0; startSync.deadline = startSync.since + ARM_WAIT_MS;
        return true;
      }
      return nameTheMoment();
    }

    // Host: an ARMED from connection `id` (session `s`).
    function armedFrom(id, s) {
      // Only a peer that actually HOLDS a car may arm the start:
      // armedPeers counts session ids while allArmed() compares against
      // remotes (wireId-keyed), and a joiner that got no grid slot
      // (start()'s `if (!car) continue`) still has a bound session — its
      // ARMED alone would satisfy allArmed() while the seated peer is
      // still building its circuit: the skipped-countdown bug the
      // comment below nameTheMoment() records.
      if (!peerCar.has(id)) return;
      // A guest still building when a rival left never bound a LEFT handler (the lobby's reads
      // `from`, this one `wire`): it seats the leaver as a human nobody will move. ARMED means
      // its handler is bound now, so tell it again.
      if (!startSync.armedPeers.has(id)) for (const [wire, why] of startSync.leftWires) { try { s.sendEvent(EV.LEFT, { wire, why }); } catch (e) { /* a dead session is its own close */ } }
      startSync.armedPeers.add(id);
      if (startSync.deadline && startSync.allArmed()) nameTheMoment();
      // LATE ARMED: a guest still inside `await G.startRace()` when the
      // ARM_WAIT backstop named the moment had its START pumped into the
      // LOBBY session, which has no handler for it — so it sat on the
      // grid until HOLD_MAX_MS and counted down alone. The moment is kept
      // and told again to whoever arms after it was named.
      // At most twice per ARMED_RESEND_MS per peer (half the guest's re-send cadence, so a
      // jittered honest re-send is never refused): an ARMED loop must not get a START per frame (#12492 N3).
      else if (startSync.named && !(nowMs() - (startSync.startToldAt.get(id) ?? -Infinity) < ARMED_RESEND_MS / 2)) {
        startSync.startToldAt.set(id, nowMs());
        const { at, hold } = startSync.named;   // host clock; the guest converts (nameTheMoment)
        try { s.sendEvent(EV.START, { at, hold }); } catch (e) { /* a dead session must not stop naming it for the rest */ }
      }
    }

    function nameTheMoment() {
      if (role !== "host" || !session) return false;
      startSync.deadline = 0;
      const hold = 0.2 + Math.random() * 1.8;
      const at = nowMs() + (deps.COUNTDOWN_S + hold) * 1000 + SETTLE_MS;
      // `at` goes out in THE HOST'S OWN CLOCK, as every snapshot tick does, and
      // the guest converts ONCE (armStart -> peerToLocal). Converting on BOTH
      // sides (localToPeer out, peerToLocal in) puts the guest's instant off by
      // the whole page-age difference — measured 3.3 s early with a page
      // opened 3.3 s later (rtc-sync-probe, 2026-09-28) — and past HOLD_MAX_MS
      // (a friend opening the link a minute after the host) armStart refuses
      // it and the guest counts down alone. Loopback peers share a clock, so
      // no spec can see it.
      for (const s of sessionList()) {
        try { s.sendEvent(EV.START, { at, hold }); } catch (e) { /* a dead session must not stop naming it for the rest */ }
      }
      startSync.named = { at, hold };
      deps.netStart = { at, hold, now: nowMs };
      return true;
    }

    // tick()'s share, once the sessions are pumped and `session` is current.
    function startTick(now) {
      if (startSync.held && !startSync.seen && session.synced()) armStart(startSync.held.at, startSync.held.hold);

      if (startSync.deadline && now >= startSync.deadline) nameTheMoment();
      else if (startSync.deadline && now - startSync.since >= ARM_SAY_AFTER_MS && now - startSync.saidAt >= ARM_SAY_EVERY_MS && deps.announce) {
        startSync.saidAt = now;
        deps.announce("WAITING FOR RIVAL — " + Math.ceil((startSync.deadline - now) / 1000) + " s", 2, "info");
      }
      // A guest whose circuit builds FIRST sends its ARMED while the host is
      // still inside `await G.startRace()`: the host's LOBBY session pumps it,
      // has no ARMED handler, and drops it — a 20 s ARM_WAIT stall, and a
      // split start once the guest's HOLD_MAX_MS runs out. Say it again each
      // second until the moment is named;
      // armedPeers.add is idempotent and a late one just re-sends START.
      if (isFollower() && !deps.netStart && !startSync.seen && now - startSync.armedSentAt >= ARMED_RESEND_MS) {
        startSync.armedSentAt = now;
        try { broadcast(EV.ARMED, {}); } catch (e) { /* a dead session must not stop the tick */ }
      }
    }

    // Publish OUR driven qualifying lap / the lap so far — qualiReporters
    // (module scope), the same senders the lobby phase uses.
    const { reportQuali, reportQualiLive } = qualiReporters(broadcast,
      () => sessions.size > 0 && SpectatePolicy.canPublish(role));

    // True while retireCar parks a car on its OWNER's word: that is never reported back as ours, even when
    // the host's AI stands in for a silent friend and the car reads as the host's own (#16476).
    let theirs = false;
    function reportLap(data, only) {
      if (theirs || !SpectatePolicy.canPublish(role)) return false;
      // The host stamps each receiver's race epoch on every LAP so a guest's
      // aiRemotes fallback (driverId + epoch) can match host-owned AI cars.
      if (role === "host" && data) {
        let sent = false;
        for (const [id, s] of sessions) {
          if (only && !only.has(id)) continue;
          const to = peerEpochs.get(id);
          try { sent = s.sendEvent(EV.LAP, { ...data, epoch: to?.value }) || sent; } catch (e) { /* peer closed */ }
        }
        return sent;
      }
      return sessions.size ? broadcast(EV.LAP, data) : false;
    }
    // The owner's reported penalty for a remote car (#10267), or null.
    function ownerPenalty(c) {
      return role && c && !c.local && Number.isFinite(c._nPen) ? { pen: c._nPen, why: c._nPenWhy || null } : null;
    }
    function adoptPenalty(c) {
      const o = ownerPenalty(c);
      if (o && o.pen > (c.penalty || 0)) Object.assign(c, { penalty: o.pen, penaltyWhy: o.why || c.penaltyWhy });
    }
    // endRace, before classify: adopt each remote owner's ledger; a penalty only grows (#10267).
    // A race that ends while a friend is silent files the stand-in's crossing too: nobody can come back now.
    function adoptOwnerPenalties(cars) {
      if (!active) return;
      for (const c of cars) {
        fileStandIn(c);
        adoptPenalty(c);
      }
    }
    // The owner's penalty ledger rides its LAP: the host never charges a remote car (#10267).
    function penWire(c) { return { pen: c.penalty || 0, pw: c.penaltyWhy || undefined }; }
    // A penalty goes out on the next tick, not with the next line crossing: one given after the last counted lap had no
    // crossing left to ride, and a friend who lost the link first never heard it (#16372 n2).
    function sendPenalty() {
      const pen = (localCar && localCar.penalty) || 0;
      if (filed || !(pen > sentPen)) return;
      if (reportLap({ lap: localCar.lap, time: null, best: null, code: localCar.code, invalid: true, ...penWire(localCar) })) sentPen = pen;
    }
    function reportCaution(data) {
      return (sessions.size && role === "host") ? broadcast(EV.CAUTION, data) : false;
    }

    function reportResult(data) {
      return (sessions.size && SpectatePolicy.canPublish(role)) ? broadcast(EV.RESULT, data) : false;
    }

    // A HOST THAT QUITS once every friend is home files the race while the link still stands: true tells game.js to settle
    // it, and the quit's stop() comes after (#16372). Its own car, if still out there, is a retirement: nobody finishes it.
    function hostLeaves() {
      const friends = active && localCar && ownsClassification() ? deps.cars.filter((c) => c._nHuman) : [];
      if (!friends.length || !friends.every(RaceControl.isOut)) return false;
      if (!RaceControl.isOut(localCar)) CarFields.retire(localCar, "left the race");
      return true;
    }

    // The GUEST holds the chequered flag briefly, waiting for the host's
    // classification. The host owns the order because it is the only peer that
    // sees every car's finish first-hand — it owns the AI — and a close finish
    // is exactly where two independently-computed orders disagree. Bounded, so
    // a host that never sends one cannot hang the results screen forever: past
    // the deadline the guest publishes its own view rather than nothing.
    const RESULT_WAIT_MS = 3000;
    let resultWaitFrom = null;
    function awaitingResult(now) {
      if (!active || !isFollower() || peerResult) return false;
      const t = now != null ? now : (deps.netNow || 0);
      if (resultWaitFrom == null) resultWaitFrom = t;
      return (t - resultWaitFrom) < RESULT_WAIT_MS;
    }

    function stop(reason) {
      // Inactive: nothing to stop, but a reason left by a mid-race drop must
      // not follow the player into the next SOLO race (the pause menu read
      // "Disconnected — return to the lobby" for every race after).
      if (!active) { lastReason = null; runOnStop(reason); return false; }
      active = false;
      lastReason = reason || "local";
      Log.info("net", "play stop " + lastReason);
      // The BYE handler below has existed since the frozen-slot fix, but
      // nothing ever SENT it: a clean quit relied on the SCTP close reaching
      // the peers, which is the seconds-long freeze the handler was written
      // to remove. A local stop announces itself before the sockets go.
      if (reason == null || reason === "local") broadcast(EV.BYE, {});
      handBackToAI(reason && reason !== "local" ? reason : null);
      // Every connection, not just the first — a host leaving must not strand
      // two guests holding open sockets to a race that has ended.
      // Closing a session synchronously runs onClose, which refills sessionList().
      // A private snapshot keeps that callback from skipping the next transport.
      for (const s of Array.from(sessions.values())) { try { s.close(); } catch (e) { /* already gone */ } }
      forgetRace();
      settleLate(null, lastReason);
      runOnStop(reason);
      return true;
    }
    // What stop() and handBackSessions() both drop once the sessions are dealt with.
    function forgetRace() {
      onHostFailed = null;
      _pumpBuf.length = 0; _sessBuf.length = 0; _remoteBuf.length = 0;   // no finished-race car stays reachable
      sessions.clear(); peerEpochs.clear(); freshPeers.clear(); sessionKinds.clear(); digestGates.clear();
      aiStrategyPhases.clear();
      peerCar.clear();
      session = null;
      startSync.reset();
      deps.netNow = null;              // a session's clock, not the page's
      // Same argument for the armed start: game.js clears netStart only when
      // a countdown runs to COMPLETION, so a friend race quit mid-lights left
      // a past-dated netStart behind and the NEXT solo race lit all five
      // lamps in one frame and skipped its countdown entirely.
      deps.netStart = null;
    }
    // THE HOST'S START FAILED before its race was up (waitHost: no MODEL from it yet, so no START either). The room
    // is still there on its side: give the connections back OPEN, with nothing of ours left on them, where stop()
    // would say BYE and close. onStop does not run: the room's rules still hold. False once the host's race is up.
    function handBackSessions() {
      const take = onHostFailed;
      if (!active || role !== "guest" || !startSync.waitHost || !take) return false;
      active = false; lastReason = null; onStop = null;
      Log.info("net", "play handed back: the host's start failed");
      handBackToAI(null);
      const back = [...sessions].map(([id, session]) => ({ id, session }));
      for (const { session: s } of back) { s.clearHandlers(); if (lobbyTimeouts.has(s)) s.setTimeoutMs(lobbyTimeouts.get(s)); }
      forgetRace();
      take(back);
      return true;
    }

    const _pubOwn = { id: -1, car: null }, _pubOne = [_pubOwn];   // publish scratch: one entry per packet
    const _relay = [], _relayPool = [], _forGuest = [];            // host relay scratch: pooled {id, car, at, head, posed}
    const _hostEnt = { id: -1, car: null, at: 0 };                 // the host's own car, folded into each aged packet
    function relayPush(id, car, at, head, posed) {
      const e = _relayPool[_relay.length] || (_relayPool[_relay.length] = { id: -1, car: null, at: 0, head: null, posed: false });
      e.id = id; e.car = car; e.at = at; e.head = head; e.posed = posed; _relay.push(e);
    }
    // An AI car never advances c.head (0 from gridUp): it is drawn at the road tangent less yawVis. Send THAT, the
    // inverse of poseRemote's psi, or a guest draws the field side-on. A crash-owned car's c.head is real.
    function aiHead(c) {
      if (c.human || c._incidentOwned) return null;
      deps.worldFromTrack(c.s, c.x, _smp);
      return Math.atan2(_smp.t[0], _smp.t[2]) - (c.yawVis || 0);
    }
    const _poseMaps = [remotes, aiRemotes];
    // `poseAt` (optional): when the local car's pose is, on the same clock as
    // `now` — the game loop publishes last frame's physics, which is older
    // than the frame. Absent (a test pumping by hand), the pose is `now`.
    // EVERY stamp on the tick clock rebases here, in one place (#10162 m1): a
    // field this skipped sat in the future, so `now - stamp` stayed negative
    // (a rival never went stale, ARMED never re-sent, a hold never ran out).
    // Race-clock stamps (_nRiseT, _nGapUntil) are raceT and do not move.
    function rebaseTickClock(gap) {
      lastPublish = lastDigest = -Infinity;
      // lastStrategy SLIDES (#11625 m1): -Infinity is the peer-arrival flag (start()/MODEL); a reset
      // here re-sent every AI car, every relayed human and every retired AI's LAP in one frame.
      lastStrategy += gap;
      startSync.saidAt = startSync.armedSentAt = -Infinity;
      if (startSync.since) startSync.since += gap;
      if (startSync.deadline) startSync.deadline += gap;
      if (startSync.holdUntil) startSync.holdUntil += gap;
      // Moments on this clock too: the named start (game.js counts `at - now()` down),
      // the host's copy for late ARMEDs, and the guest's results wait.
      if (deps.netStart && Number.isFinite(deps.netStart.at)) deps.netStart.at += gap;
      if (startSync.named) startSync.named.at += gap;
      if (resultWaitFrom != null) resultWaitFrom += gap;
      for (const m of _poseMaps) for (const r of m.values()) {
        if (r.heardAt != null) r.heardAt += gap;
        if (r.interp.rebase) r.interp.rebase(gap);   // this buffer only, until onClockStep (#10869 G034)
      }
      // The 1 Hz AI strategy refresh slides rather than resets: a reset sent all
      // ~21 cars in one frame and lost the per-wire stagger.
      for (const last of aiStrategyPhases.values()) last.at += gap;
    }
    function tick(now, poseAt) {
      if (!active || !sessions.size) return;
      // NetSession.pump rebases its stamps when the pump clock steps backwards.
      // A last-sent time resets so the next send is not deferred across the
      // lost time (lastStrategy slides instead: -Infinity is the peer-arrival
      // flag, #11625); a deadline slides with the clock, the way lastHeardAt does.
      const tickGap = lastTickAt ? now - lastTickAt : 0;
      if (tickGap < 0) rebaseTickClock(tickGap);
      lastTickAt = now;
      deps.netNow = now;
      // A guest on the grid first waits for as long as the host's link lives: the backstop would start it alone
      // while the host was still driving its qualifying lap (#16043 N2) or loading the circuit (#16385 m2).
      if (!startSync.holdUntil && !startSync.waitHost) startSync.holdUntil = now + HOLD_MAX_MS;
      // pump() can deliver the close that ends a session — onClose removes it
      // from the map and may call stop() — so iterate a SNAPSHOT and re-check
      // afterwards rather than dereferencing again. Found by the first real
      // two-peer connection: a loopback session never closes mid-pump, so
      // nothing here could have caught it. The snapshot refills a module
      // scratch instead of spreading a fresh array (this ran at 60 Hz for the
      // whole race — the last per-frame copy of the pass that removed the
      // other two, see the comment below).
      _pumpBuf.length = 0;
      for (const s of sessions.values()) _pumpBuf.push(s);
      for (let i = 0; i < _pumpBuf.length; i++) _pumpBuf[i].pump(now);
      if (!active || !sessions.size) return;      // onClose already handled it
      // Only pump() needs the snapshot above — the reads below don't deliver
      // events, so they iterate the live map (this ran 3 copies per frame).
      session = sessions.values().next().value;
      startSync.tick(now);
      sendPenalty();

      let anyAlive = false;
      for (const s of sessions.values()) if (s.alive()) { anyAlive = true; break; }
      if (!anyAlive) return;

      // Publish our own car — and, as host, forward everyone else's.
      //
      // AUTHORITY IS UNCHANGED by this. The host is not asserting where anybody
      // is; it FORWARDS what each guest asserted about itself, unaltered and
      // under that guest's own id. Two guests have no connection to each other
      // (star, not mesh: one RTCPeerConnection per guest, all of them to the
      // host), so without the relay guest B never learns guest C exists at all.
      // Each guest still owns its own car outright and is never corrected.
      //
      // What is relayed is the last POSED state, not a re-simulation — we pass
      // on what arrived. That pose is interp.sample(now), i.e. delayMs OLD, so
      // it is stamped with the time it was posed at (presentedAt), one packet
      // per relayed car: stamped `now` in the host's own packet, a guest's
      // predict() would extrapolate from a pose ~100-180 ms older than its
      // label and put the other guest 8-14 m behind where it is at 80 m/s —
      // exactly the contact error predict() exists to remove.
      // That is the price of star over mesh, and it buys not opening N²
      // connections through N NATs.
      // Pose remotes FIRST. Host relay encodes r.car; if that write runs after
      // the snapshot, guests receive last tick's parked pose (or the grid
      // spawn) while this tick's interp sample sits unused.
      let lost = false;   // a human rival heard before went quiet on this tick (goWire re-arms it: one word per silence)
      for (const map of _poseMaps) for (const r of map.values()) {
        // SILENCE: past STALE_MS the local AI drives the car (owns() is false
        // for it) instead of it standing on the line; a newer pose brings it back.
        // A human rival that has never spoken stays posed where it is (it is
        // still building its circuit); a host AI car the host never names (a
        // grid the two screens disagree on) is the local AI's after STALE_MS.
        if (r.heardAt == null || (startSync.waitHost && !r.everHeard)) r.heardAt = now;
        // …but not for ever: a human that is gone (its LEFT reached nobody, this guest still building)
        // would hold finishDelay to the 360 s/lap cap. Past the same bound as the start's own backstop
        // it is the local AI's, and a packet still brings it back.
        const quiet = now - r.heardAt > (r.hostAi || r.everHeard ? STALE_MS : HOLD_MAX_MS);
        if (quiet !== r.stale) { if (quiet) { goLocal(r); if (!r.hostAi && r.everHeard) lost = true; } else goWire(r); }
        if (r.stale) continue;
        // A retired car stays where retireCar / the LAP event parked it. Posing
        // from a leftover aged packet (or a host that still relays — #4270) would
        // only move a DNF the game already excludes from ranked/contact.
        if (r.car.retired) continue;
        // Per-remote scratch (the ._smp precedent): poseRemote copies fields
        // out and pred is consumed below, so neither object escapes the tick.
        const st = r.interp.sample(now, r._smpSt || (r._smpSt = {}));
        if (st) poseRemote(r.car, st);
        const raw = r.interp.predict(now, r._smpPred || (r._smpPred = {}));
        const c = r.car;
        if (raw) {
          const total = (deps.track && deps.track.total) || 0;
          const pred = clampWire(raw, total, deps.lapsTarget, r._smpClamp || (r._smpClamp = {}));
          if (role === "host" && pred.lap > (c.lap || 0) + 1) pred.lap = (c.lap || 0) + 1;   // gateLap's bound
          c._nOk = true;
          c._nProg = (pred.lap - 1) * total + pred.s;   // same convention as poseRemote
          c._nX = pred.x;
          c._nSpd = pred.speed;
        } else {
          c._nOk = false;
        }
      }
      // After the loop: a guest whose host goes quiet loses every rival on one tick, and hears it once.
      if (lost && deps.announce) deps.announce("RIVAL SIGNAL LOST", 2);

      // Compare scalars before the cadence gate; history is copied only when
      // sending. A fitted set, pending choice or flag verdict is a phase too.
      const phaseA = localCar && localCar.tyreStints, phaseB = localCar && localCar.pitState,
            phaseC = localCar && localCar.pitArmed, fitted = localCar && localCar.pitFitted,
            next = localCar && localCar.pitNext && localCar.pitNext.id, compound = localCar && localCar.compoundShortAtFinish;
      const phaseChanged = phaseA !== lastPhaseA || phaseB !== lastPhaseB || phaseC !== lastPhaseC
        || fitted !== lastFitted || next !== lastNext || compound !== lastCompound;
      // start() resets lastStrategy to -Infinity (every receiver is new); a MODEL with a new epoch
      // adds ONE connection to freshPeers, and only that connection gets the full re-send (#11832 A1).
      const allArrived = lastStrategy === -Infinity;
      const fresh = !allArrived && freshPeers.size ? freshPeers : null;
      if (localCar && deps.track && deps.track.def) {
        const due = now - lastStrategy >= 1000 || phaseChanged;
        if (due) {
          // Only on arrival does a terminal state need resending. On the 1 s cadence it cost one reliable
          // event per retired car per guest for the rest of the race, filling a frozen guest's EVENT_INBOX_CAP.
          lastStrategy = now; lastPhaseA = phaseA; lastPhaseB = phaseB; lastPhaseC = phaseC;
          lastFitted = fitted; lastNext = next; lastCompound = compound;
          broadcastStrategy(strategyState(localCar, deps.wireId(localCar), deps.track.def.id, !phaseChanged && !allArrived));
        }
        if (fresh && !(due && phaseChanged)) broadcastStrategy(strategyState(localCar, deps.wireId(localCar), deps.track.def.id), fresh);
      }
      if (role === "host" && deps.track && deps.track.def && (fresh || (allArrived && localCar))) {
        // Resend the host's terminal AI state with the existing reliable sync.
        // A guest may bind its race handlers after the original retirement.
        // The relay echo forwards a guest's scalar refresh as scalars, so a receiver whose epoch
        // arrived after that guest's last phase would never see its tyre or stint log: resend each
        // relayed human's full state with the new epoch.
        for (const [wire, r] of remotes) {
          if (r.stratHeard) broadcastStrategy(strategyState(r.car, wire, deps.track.def.id), fresh);
        }
        for (const c of deps.cars || []) {
          if (!c.local && !c.human && c.retired) reportLap({ lap: c.lap, code: c.code,
            driverId: c.driverId, retired: c.dnf || "mechanical", invalid: true }, fresh);
        }
      }
      // Net-owned AI never run the guest's pit/tyre simulation. Publish their
      // strategy independently of the local driver's phase: each at 1 Hz,
      // immediately on a pit/tyre phase change, and for each arriving epoch.
      if (role === "host" && deps.track && deps.track.def) for (const c of deps.cars || []) {
        const wire = deps.wireId(c);
        // Retired AI: the LAP retirement event is the last word (and an arrival
        // re-sends it above). A 1 Hz strategy refresh of a parked car is noise.
        if (c === localCar || c.retired || wire < 0 || remotes.has(wire)) continue;
        let last = aiStrategyPhases.get(wire);
        const phase = !last || allArrived || c.tyreStints !== last.stints
            || c.pitState !== last.pit || c.pitArmed !== last.armed || c.pitFitted !== last.fitted
            || (c.pitNext && c.pitNext.id) !== last.next || c.compoundShortAtFinish !== last.compound;
        // A phase change already sends the full state to everyone below; a fresh peer needs no second copy (#11972).
        if (fresh && last && !phase) broadcastStrategy(strategyState(c, wire, deps.track.def.id), fresh);
        if (phase || now - last.at >= 1000) {
          broadcastStrategy(strategyState(c, wire, deps.track.def.id, !phase));
          // Stagger the 1 Hz refresh: each AI car's phase is pushed LATER by its wire id, so the field's
          // ~21 payloads spread over the second instead of bursting in one frame, and no interval is
          // ever shorter than 1 s (perf hunt 4).
          if (!last) { last = {}; aiStrategyPhases.set(wire, last); last.at = now + (wire % 24) * (1000 / 24); }
          else last.at = now; last.stints = c.tyreStints; last.pit = c.pitState; last.armed = c.pitArmed;
          last.fitted = c.pitFitted; last.next = c.pitNext && c.pitNext.id; last.compound = c.compoundShortAtFinish;
        }
      }
      if (freshPeers.size && deps.track && deps.track.def && (localCar || role === "host")) freshPeers.clear();   // only once a send ran
      // Race-state digest (#7509 Ph9, D4 A): once a second, not per frame. The
      // guest logs a mismatch and status().digestMismatch counts it. Nothing
      // on screen, and nothing here corrects a car.
      if (role === "host" && now - lastDigest >= 1000) {
        lastDigest = now;
        broadcast(EV.DIGEST, NetSnapshot.stateDigest(digestRows(), cautionNow()));
      }
      // A HIDDEN TAB PUBLISHES NOTHING. platform-session keeps pumping tick() at
      // 500 ms so pings hold the session open, but physics runs from rAF only:
      // the pose is frozen while its speed is still 70+ m/s, so peers solved
      // contact against a ghost and never saw the silence that hands the car to
      // their local AI. Silent, they do; goWire resumes it when this tab returns.
      const hidden = typeof document !== "undefined" && !!document && document.hidden === true;
      if (localCar && SpectatePolicy.canPublish(role) && !hidden && now - lastPublish >= PUBLISH_MS) {
        // A FIXED 20 Hz, whatever the frame rate. `lastPublish = now` dropped
        // the phase remainder every time: 50 ms is three 60 Hz frames and a
        // bit, so the rate alternated 15-20 Hz, sat at 15 Hz at 30 fps and
        // ~19 Hz at 144. Advance by the period instead; after a stall longer
        // than two periods, restart the phase rather than burst to catch up.
        lastPublish = now - lastPublish > 2 * PUBLISH_MS ? now : lastPublish + PUBLISH_MS;
        _pubOne[0] = _pubOwn; _pubOwn.id = deps.wireId(localCar); _pubOwn.car = localCar;
        // Bounded: a pose from the future, or one older than a stall's worth,
        // is a clock we cannot trust — stamp the frame instead.
        const at = Number.isFinite(poseAt) && poseAt <= now && now - poseAt <= POSE_AGE_MAX_MS ? poseAt : now;
        // THE RELAY: ONE DATAGRAM PER GUEST, every other player's car in it.
        // It was one per car per guest — 3 own + 3 × 2 relays = 9 sends a tick
        // in a four-player room, ~75 % of each SCTP/DTLS/UDP datagram overhead.
        // An aged packet (NetSnapshot.encodeAged) keeps each car's own
        // presentedAt stamp, which is why it was split in the first place.
        // …and, every AI_EVERY-th publish, the host's AI field. A connected
        // human's fallback pose is speculative: relaying it as fresh owner
        // evidence could finish that human on another guest.
        const withAi = role === "host" && (++publishN % AI_EVERY) === 0;
        _relay.length = 0;
        if (role === "host" && (sessions.size > 1 || withAi)) {
          if (sessions.size > 1) for (const r of remotes.values()) {
            const id = deps.wireId(r.car), rat = r.interp.presentedAt ? r.interp.presentedAt() : now;
            // Nothing posed, or never heard: its grid pose is this host's own guess (#16477).
            if (r.stale || !r.everHeard || id < 0 || !Number.isFinite(rat)) continue;
            if (r.heardAt != null && now - r.heardAt > RELAY_FRESH_MS) continue;   // silent: not a frozen pose with a fresh stamp
            relayPush(id, r.car, rat, null, true);
          }
          if (withAi) for (const c of deps.cars || []) {
            if (c === localCar) continue;
            // A retired/DNF AI is already parked on every peer via the LAP event
            // (retireCar → reportLap). Relaying its frozen pose at 10 Hz wastes
            // the aged datagram and kept posing a car updateCar will never drive
            // again (#4270). Live AI and human remotes are unchanged.
            if (c.retired) continue;
            const id = deps.wireId(c), r = id >= 0 ? remotes.get(id) : null;
            if (id < 0 || r) continue;   // human owner poses are relayed above; never fallback motion
            relayPush(id, c, at, aiHead(c), false);
          }
        }
        // The host's own car rides INSIDE that aged packet at its own stamp (age 0: it is the newest), so a
        // guest gets one datagram per publish, not the own snapshot plus the relay (perf hunt 9: 30 → 20/s
        // per guest with the AI field, 40 → 20 in a four-player room). A session with nothing relayed to it
        // gets the plain own-car snapshot, encoded once for all of them.
        let bytes = null;
        // Live map is safe here: sendState delivers nothing (Map iterators
        // tolerate a removal, and only pump() can run onClose).
        for (const [sid, s] of sessions) {
          let pkt = null;
          if (_relay.length) {
            const own = remoteFor(sid);
            _forGuest.length = 0;
            for (let i = 0; i < _relay.length; i++) if (_relay[i].id !== own) _forGuest.push(_relay[i]);   // never back to the car's own driver
            if (_forGuest.length && _pubOwn.id >= 0) {
              _hostEnt.id = _pubOwn.id; _hostEnt.car = localCar; _hostEnt.at = at; _forGuest.push(_hostEnt);
              pkt = NetSnapshot.encodeAged(_forGuest);
            }
          }
          if (!pkt) pkt = bytes || (bytes = NetSnapshot.encodeSnapshot(Math.round(at), _pubOne));
          try { s.sendState(pkt); } catch (e) { /* a dead session must not stop the others' publish */ }
        }
      }
    }

    // The authority model as PREDICATES rather than role comparisons spelled
    // out at each call site. Both are true when racing solo, which is the
    // property that matters: a game with no session must behave exactly as it
    // always did, and that should be stated rather than falling out of the
    // boolean algebra at three separate sites. A third role later (spectator,
    // dedicated host) changes these two functions instead of every caller.
    function ownsRaceControl() { return !active || role === "host"; }
    function ownsClassification() { return !active || role === "host"; }
    // The host's RESULT after the race's session ended (BYE, transport
    // close): a host that quits as it publishes must not hand the guest its
    // own, differing order (#2199). Only for the field it classifies — the
    // next race builds a new deps.cars — and never after this side quit.
    function lastResult() { return (!active && isFollower() && lastReason !== "local" && deps.cars === resultCars) ? peerResult : null; }

    // The link of THIS race ended with no result from the host, before the guest's sheet opened (#16372 n2).
    function unshared() { return !active && isFollower() && lastReason !== "local" && deps.cars === resultCars && !peerResult; }

    // THE CLASSIFICATION IS THE HOST'S (endRace's race order, #9690). Both peers can see both human cars, but
    // only the host sees every AI finish first-hand, and two independently-sorted orders disagree exactly when
    // it matters — a close finish. Every "keep our own order" reason returns the caller's array unchanged.
    function netOrder(order) {
      filed = true;
      const kept = active ? null : lastResult(); if (!active && !kept) return order;   // kept: the host quit just after its RESULT (#2199)
      if (!kept && ownsClassification()) {
        // Keyed by driverId, NOT cars.indexOf: makeCars() drops the custom team unless the local player picked
        // it, so the peers' grids differ in length and order; a guest would misread the host's indices.
        reportResult(order.map((c) => ({
          // `r`: the DNF reason (0 = not retired) — each peer draws its reliability
          // plan off its own seed, so the host's verdict rules. c.dsq here: only a WATCH's scripted DSQ (unguarded in a room).
          d: c.driverId, t: c.finishT, p: c.penalty, w: c.penaltyWhy || null, lap: c.lap, classified: c.classified, r: c.retired ? (c.dnf || "dnf") : c.dsq ? "DSQ — " + c.dsq : 0,
          // Only the host times its AI: without this a guest's sheet and badge gave it an AI's fastest lap (#14496 C).
          best: c.best > 0 && Number.isFinite(c.best) ? c.best : undefined,
        })));
        return order;
      }
      const verdict = kept || peerResult;
      // Array.isArray and each ELEMENT, not a truthy .length: `{length:1}`, `[null]` and `[{}]` would throw
      // into index.html's error overlay, eating the classification the guest is waiting on. The receipt check
      // (validClassification) ran against the field at arrival; this one is against the field classified now.
      if (!Array.isArray(verdict) || !verdict.length) return order;   // never arrived
      const cars = deps.cars || [];
      return applyVerdict(verdict, cars) || order;
    }
    // The host's rows put on `cars` (the live field, or a late sheet's copies) in the host's order; null when they do not fit.
    function applyVerdict(verdict, cars) {
      // The complete bijection and timing fields BEFORE changing any car: a malformed late row could mutate half.
      if (!validClassification(verdict, cars)) return null;
      const byId = new Map(cars.map((c) => [c.driverId, c]));
      const sorted = verdict.map((e) => byId.get(e.d));
      verdict.forEach((e) => {
        const c = byId.get(e.d);
        if (!c) return;
        if (e.t != null) c.finishT = e.t;
        if (e.p != null) { c.penalty = e.p; c.penaltyWhy = typeof e.w === "string" && e.w ? e.w : null; }
        if (e.lap != null) c.lap = e.lap;
        if (typeof e.classified === "boolean") c.classified = e.classified;
        // This player's own best is its own clock's; every other car's is the host's.
        if (!c.isPlayer && lapTimeOk(e.best, (deps.track && deps.track.total) || 0)) c.best = e.best;
      });
      return sorted;
    }

    return {
      start, stop, tick, setOnStop,
      // Is this race a room's? game.js sets it for the build and once at lights-out, so a friend who leaves later cannot
      // bring the two-compound rule back (#16372 n3). active() answers "is a friend still connected".
      friendRace: (set) => (set === undefined ? friendRace : (friendRace = !!set)),
      ownsRaceControl, ownsClassification,
      hostStart: startSync.arm, reportLap, ownerPenalty, adoptOwnerPenalties, penWire, reportResult, reportCaution, awaitingResult, hostLeaves, reportQuali, reportQualiLive,
      awaitingStart: startSync.awaiting,
      peerLaps: () => peerLaps.slice(),
      peerResult: () => peerResult, lastResult, unshared, netOrder, onLateResult, applyVerdict,
      // updateCar() consults this: a car posed from the network must not also
      // be simulated locally, or the two fight every frame. A membership test
      // now rather than an identity one, the same shape incidentSim.owns has.
      owns: (c) => {
        if (!active || c == null) return false;
        const id = deps.wireId(c), r = remotes.get(id) || aiRemotes.get(id);
        return !!r && r.car === c && !r.stale;   // a silent rival is the local AI's until it speaks
      },
      // Test-only: the scratch snapshots' total length (0 after stop(): nothing retained).
      _scratchSize: () => _pumpBuf.length + _sessBuf.length + _remoteBuf.length,
      rivalDriverIds: () => remoteList().map((r) => r.car.driverId).filter((x) => x != null),
      // "Is this race shared?": every pause, restart and garage gate asks. A host whose last friend dropped races on alone,
      // so false (#16043 N4); status().active still says NetPlay holds the race until a local stop.
      active: () => active && sessions.size > 0,
      role: () => role,
      predict: (c, now) => {
        if (!active) return null;
        const r = c == null ? remoteList()[0] : remotes.get(deps.wireId(c));
        const raw = r ? r.interp.predict(now == null ? nowMs() : now) : null;
        return raw ? clampWire(raw, (deps.track && deps.track.total) || 0, deps.lapsTarget) : null;
      },
      sendEvent: (type, data) =>
        (sessions.size && SpectatePolicy.canPublish(role) ? broadcast(type, data) : false),
      onEvent: (type, fn) => (session ? session.onEvent(type, fn) : false),
      status: () => ({
        active, role, reason: lastReason,
        localId: localCar ? deps.cars.indexOf(localCar) : -1,
        remoteId: remoteList().length ? deps.cars.indexOf(remoteList()[0].car) : -1,
        remotes: remoteList().map((r) => ({
          id: deps.cars.indexOf(r.car), wire: deps.wireId(r.car),
          driverId: r.car.driverId, buffered: r.interp.size(), timing: r.interp.timing ? r.interp.timing() : null,
        })),
        slotFallback: lastSlotFallback,
        hostAi: aiRemotes.size,                    // guest: AI cars posed from the host
        spectators: [...sessionKinds.values()].filter((kind) => kind === SpectatePolicy.SPECTATOR).length,
        stale: [...remotes.values(), ...aiRemotes.values()].filter((r) => r.stale).map((r) => deps.wireId(r.car)),
        net: session ? session.stats() : null,
        buffered: remoteList().length ? remoteList()[0].interp.size() : 0,
        events: eventCount,
        digestMismatch,
        digestMismatchWires: digestMismatchWires.slice(),
        peerLaps: peerLaps.length,
        peerResult: !!peerResult,
        startPending: !!deps.netStart,
      }),
      EV,
    };
  }

  // THE PACE GRID OF A ROOM (#16372 n1): game.js splices its OWN player to P12, a different car on each phone. Here every
  // player comes out of `order` and they go back in together from P12 by wire id. Null when a friend's car is not in the field.
  function roomGrid(order, player, seats, wireId) {
    const friends = seats.map((p) => order.find((c) => c !== player && c.team.id === p.team && c.seat === p.driver));
    if (!friends.length || !friends.every(Boolean)) return null;
    const humans = friends.concat(player).sort((a, b) => wireId(a) - wireId(b)), ai = order.filter((c) => !humans.includes(c));
    ai.splice(Math.min(11, ai.length), 0, ...humans);
    return ai;
  }

  // PUBLISH_HZ / INTERP_DELAY_MS / STRATEGY_VERSION / QUALI_MAX_S stay module-local, and the
  // ingress caps are NetWire.RATES (NetWire / QualiWire / StrategyWire own them). `_test` holds
  // module-internal helpers only the unit tests call.
  return { create, EV, validQuali, bindQuali, qualiReporters, roomGrid,
    _test: Object.freeze({ strategyState, applyStrategy, clampWire }) };
})();
Object.freeze(NetPlay);

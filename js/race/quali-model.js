/* Apex 26 — QUALIFYING: one flying lap, and the simulated times it is measured against. THE SHAPE OF THE SESSION. Qualifying is not a new game `state` — it is a n… */
const Quali = (function () {
  "use strict";

  const STEP = 4;

  // CALIBRATION: two constants, fitted at the PACE the game SHIPS (#5783 Q1).
  //
  // A quasi-steady model drives the theoretical friction limit and the AI does not:
  // it carries margin, brakes early and does not take the optimal line. A ratio near
  // 0.97 (model lap / the same car's driven lap) is the target: the simulated pole
  // sits just inside the best lap the AI actually manages and pole has to be earned.
  // That target now places only referencePole. The simulated FIELD is calibrated to the
  // driven lap itself (CALIB, below), so its pole sits about on the fastest AI's own lap;
  // its median spread is ~3.7 % of the lap (driven ~4.2 %; tests/data/quali-calibration.json,
  // 156 track × level cells). Above 1.0 would hand out free poles — and that is what this
  // file shipped until the refit (docs/notes/QUALI-REFIT-2026-11-18.md; #5786).
  //
  // HISTORY. A straight-line trim (0.75 of the car's cap) was fitted at PACE 1 and
  // carried to other paces by a shape ratio (R3-RACE-INTEGRITY-1). At the shipped
  // PACE 0.84 it ran 0.9 % (Monaco) to 15 % (one-third of the calendar over 1.08)
  // SLOWER than the AI drives: Monza hard, sheet pole 132.2 s against the same cars'
  // best laps of 118.6-122.6 s, and time-trial gold a lap the AI beat by 6 %. Two
  // causes: the trim was fitted at another pace and on an older driving model, and
  // the corner caps ignored what the driven AI is charged in a corner — skill times
  // the level's `corner` (AiDrive ctx.diffCorner), so normal and easy read 1-3 %
  // off hard.
  //
  // NOW the lap is integrated at the CURRENT PACE on the car's own drag curve
  // (updateCar pulls ACCEL·PACE·(1 - v/vmax), so the distance a car needs to near
  // its top speed grows with PACE), to the car's own free pace, with corner caps
  // sqrt(latMax/k) · PACE_CORNER · skill · dd.corner; QUALI_TRIM scales the result.
  // PACE_CORNER scales the flat corner cap for what it leaves out (the AI's
  // downforce and kerb use); an explicit aero term, and brake or accel scales,
  // fitted no better.
  //
  // FITTED (VM; tables in docs/notes/QUALI-REFIT-2026-11-18.md): every circuit of the
  // calendar at easy / normal / hard, PACE 0.8396, each AI car's BEST of three laps
  // in clear air (thinned field), QUALI_TRIM solved so the median circuit sits on
  // 0.97. Per-circuit median model/driven, 52 circuits x 3 levels:
  //
  //                         min     median   max      level medians e/n/h
  //     shipped trim       0.993   1.080    1.230    1.093 / 1.083 / 1.062
  //     corner 1.15, no dd 0.924   0.974    1.015    0.965 / 0.972 / 0.986
  //     corner 1.15 · dd   0.930   0.970    1.005    0.972 / 0.970 / 0.969   <- here
  //
  // dd.corner is what puts the three levels on one line. CORNER 1.15 with skill
  // (~0.97 for most of the grid) is the PACE-1 shape fit's 1.1 for a median driver.
  // tests/unit/quali-absolute-parity-vm.test.mjs holds the band at the shipped PACE;
  // tests/unit/quali-pace-parity-vm.test.mjs holds 0.44 / 1.34 against PACE 1.
  //
  // Re-measure whenever the driving model changes: the absolute parity test's
  // diagnostics, or the calendar script in docs/notes/QUALI-REFIT-2026-11-18.md.
  //
  // QUALI_TRIM and this fit now place only referencePole (neutral wing, no circuit
  // factor; pit loss and the replay scale). Medals: referencePole("medal"). The FIELD's lap is carLap, below.
  // The driven field splits by the team's wing level as much as by tierV·skill
  // (Gasly and Ocon, same car tier and skill, 3.8 s apart alone at Monza; swapping
  // aeroLoad swaps their laps), so carLap reads the wing as well.
  const QUALI_TRIM = 0.92;
  const PACE_CORNER = 1.15;          // the reference lap
  const RIVAL_CORNER = 1.06;         // the field's: its curvature is already the driven line's

  // THE FIELD'S LAP (carLap; referencePole keeps QUALI_TRIM and a neutral wing) is
  // the circuit's measured factor x the integrated lap, and the corner
  // cap also takes the car's wing as the driven AI is charged it (AiDrive.aeroGrip).
  // CALIB[id] is driven / integrated: the median, over AI works cars driving solo
  // qualifying flying laps at easy, normal and hard, of each timed lap over this model's
  // uncalibrated lap for the same car. GENERATED from tests/data/quali-calibration.json
  // by tools/gen/gen-quali-calib.mjs (`npm run gen`); the measurement itself is a tool
  // run, `node tools/check/quali-calibrate.mjs --update` (never in CI,
  // and not in tools/lib/generated-paths.mjs GENERATED_PATHS, which a merge regenerates).
  // RE-MEASURE when the AI's driving changes: tests/unit/quali-absolute-parity-vm.test.mjs
  // fails, the tool is re-run and the block regenerated. A circuit with no row (a
  // TRACK DESIGNER layout) takes CALIB_DEFAULT, the calendar median.
  // @gen-quali-calib start
  const CALIB = {
    abudhabi: 1.0023, albert_park: 1.0017, anderstorp: 1.0201, bahrain: 1.0071, baku: 1.0189, brands_hatch: 1.0100,
    buddh: 1.0280, buenos_aires: 1.0181, catalunya: 0.9860, cota: 1.0079, dijon: 1.0014, donington: 1.0130,
    estoril: 1.0032, fuji: 1.0027, hockenheim: 1.0088, hungaroring: 0.9942, imola: 1.0345, indianapolis: 0.9973,
    interlagos: 0.9949, istanbul: 0.9977, jacarepagua: 0.9990, jeddah: 1.0163, jerez: 1.0076, korea: 0.9923,
    kyalami: 1.0005, madrid: 0.9970, magny_cours: 1.0147, mexico: 1.0116, miami: 0.9978, monaco: 1.0035,
    mont_tremblant: 1.0190, montreal: 1.0238, monza: 1.0161, mosport: 1.0195, mugello: 1.0308, nurburgring: 0.9981,
    okayama: 1.0188, paul_ricard: 0.9965, portimao: 1.0242, qatar: 1.0224, redbull: 1.0121, sepang: 1.0166,
    shanghai: 1.0009, silverstone: 0.9981, singapore: 1.0130, sochi: 1.0093, spa: 1.0193, suzuka: 1.0148,
    vegas: 1.0068, watkins_glen: 1.0245, zandvoort: 1.0132, zolder: 0.9983,
  };
  const CALIB_DEFAULT = 1.0091;
  // @gen-quali-calib end
  // THE REFERENCE LAP'S OWN FACTORS (#16439): CALIB as it stood before the rivals took the wider line. Medals grade
  // the PLAYER's car, which did not change, so they keep this table and the road curve (TrackLine refK) and never follow a rival refit.
  const REF_CALIB = {
    abudhabi: 1.0023, albert_park: 1.0017, anderstorp: 1.0201, bahrain: 1.0071, baku: 1.0189, brands_hatch: 1.0100,
    buddh: 1.0280, buenos_aires: 1.0181, catalunya: 0.9860, cota: 1.0079, dijon: 1.0014, donington: 1.0130,
    estoril: 1.0032, fuji: 1.0027, hockenheim: 1.0088, hungaroring: 0.9942, imola: 1.0345, indianapolis: 0.9973,
    interlagos: 0.9949, istanbul: 0.9977, jacarepagua: 0.9990, jeddah: 1.0163, jerez: 1.0076, korea: 0.9923,
    kyalami: 1.0005, madrid: 0.9970, magny_cours: 1.0147, mexico: 1.0116, miami: 0.9978, monaco: 1.0035,
    mont_tremblant: 1.0190, montreal: 1.0238, monza: 1.0161, mosport: 1.0195, mugello: 1.0308, nurburgring: 0.9981,
    okayama: 1.0188, paul_ricard: 0.9965, portimao: 1.0242, qatar: 1.0224, redbull: 1.0121, sepang: 1.0166,
    shanghai: 1.0009, silverstone: 0.9981, singapore: 1.0130, sochi: 1.0093, spa: 1.0193, suzuka: 1.0148,
    vegas: 1.0068, watkins_glen: 1.0245, zandvoort: 1.0132, zolder: 0.9983,
  };
  const REF_CALIB_DEFAULT = 1.0091;
  const ERS_LOOK_M = 60;        // m ahead: where game.js samples the curvature AiDrive.wantBoost gates on
  const OVERSPEED = 14;         // m/s at PACE 1 past vmax: game.js accelCeil
  const LOOK_MAX_M = 160;       // m: the AI's braking look-ahead cap in game.js
  const NO_ERS = { drain: 0, regen: 0, wants: null };   // a racing class: the same rolling lap, no battery
  const RUN_UP_S = 5.5;         // s at vTop(): FlyingStart's HANDOVER_S + MARGIN_S
  const RUN_UP_HELD_S = 3;      // s: FlyingStart's HANDOVER_S, whose BOOST is refunded at the hand-over (the run-up spends none of the lap's charge, #14967)
  const OT_FIRE_V = 0.9;        // of vTop(): an AI qualifying lap fires its Overtake pot on the first pull below this (game.js fire branch)
  const EXEC_SPREAD = 0.012;
  const QUALI_BIAS = 0.003;
  const TEAM_FORM = 0.007;      // ± of the lap: how far a TEAM's car suits this weekend, one draw per round

  // Time-trial MEDALS as multiples of the medal pole (referencePole("medal") below):
  // platinum beats it by 1 % (#10582), gold beats it, silver is within 3 %, bronze within 7 %.
  // Platinum is the TIME TRIAL's fourth tier only: it needs opts.platinum (SessionRecords.finish passes it), so the
  // daily challenge and its share card keep three tiers.
  const MEDALS = [["platinum", 0.99], ["gold", 1.0], ["silver", 1.03], ["bronze", 1.07]];
  const MEDAL_RANK = { bronze: 1, silver: 2, gold: 3, platinum: 4 };
  function medalFor(t, pole, opts) {
    if (!(t > 0) || !(pole > 0)) return null;
    for (const [m, k] of MEDALS) if (t <= pole * k && (m !== "platinum" || (opts && opts.platinum))) return m;
    return null;
  }

  // deps.seasonRound(): game.js's bare championship round, else its session race counter (#9281 m1, off G).
  function create(G, deps = {}) {
    Log.info("game", "Quali.create");
    const { seasonRound, aeroZoneAllowed } = deps;

    let classification = null;
    // The circuit `classification` belongs to. The PERSIST carries the same stamp
    // (s.qualiTrack) and restoreFromSeason() refuses a mismatch — but the in-memory
    // copy short-circuits that check, so without this stamp a classification
    // outlived its weekend: award() drops the persist when a round scores and the
    // memory survived, so from round 2 on qualiResults() stayed truthy, the sheet
    // was never offered, and every grid came off round 1's times.
    let classTrack = null;
    // The MODE `classification` belongs to — the same stamp as s.qualiMode. A
    // one-off GP and a standalone championship share ONE season object, so a
    // one-off GP's driven order at Monza passed the circuit check and gridded
    // season round 1 at Monza (bug hunt 2026-09-27).
    let classMode = null, classGrid = "";
    function gridKey() { return deps.classKey?.() || ""; }
    let _kCache = new Float64Array(0), _kCacheTrack = null;   // |curvature| per sample; _kCacheTrack is a def ID, never the track (see below)
    let _kCacheLk = null, _kCacheTotal = NaN;   // the rest of _kCache's key (#10721 R5)
    const _kAnon = new WeakMap();   // id-less tracks: keyed on the object, weakly, so it pins nothing (#4343)
    const _gSmp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0] };   // Tracks.sample scratch for the grade column of _kCache

    // The circuit now loaded, in the same form persistOrder() stamps.
    function hereId() { return (G.track && G.track.def && G.track.def.id) || null; }
    // The session mode, in the same form persistOrder() stamps: "gp" (one-off),
    // "season" (standalone championship) or "career:<flavour>:<slot>".
    function modeId() {
      if (typeof Career !== "undefined" && Career.inCareer && Career.inCareer()) {
        const sl = Career.slot ? Career.slot() : null;
        return "career:" + (sl ? sl.flavour + ":" + sl.i : "?");
      }
      return G.seasonMode ? "season" : "gp";
    }

    // A pending deletion belongs to this tab's weekend, not to a disposable
    // car or a completed grid. Keep one per mode/slot across reloads.
    const deletedLaps = new Map();
    const DELETED_KEY = "apex26.qualiDeleted.";
    function deletedLapScope(c) {
      const mode = modeId(), s = G.season;
      const day = mode !== "gp" && s ? SeasonCal.drawRound(s) : 0;
      const seed = mode === "season" ? s && s.seed : mode === "gp" ? 0 : Career.seasonSeed();
      return [DELETED_KEY + mode, JSON.stringify([hereId(), day, seed, seatKey(c.driverId, c.team)])];
    }

    function pendingDeletion(key) {
      if (deletedLaps.has(key)) return deletedLaps.get(key);
      let value = null;
      try { value = sessionStorage.getItem(key); } catch (_) { /* tab storage unavailable */ }
      deletedLaps.set(key, value);
      return value;
    }

    function markDeletedLap(c, friend) {
      if (c.lap < 1) return;   // the run-up lap is untimed: a latch here deleted the NEXT lap (#10303)
      c.qualiCut = true;
      if (friend) return;
      const [key, stamp] = deletedLapScope(c);
      if (pendingDeletion(key) === stamp) return;
      deletedLaps.set(key, stamp);
      try { sessionStorage.setItem(key, stamp); } catch (_) { /* memory still covers a quit */ }
    }

    function hasDeletedLap(c, friend) {
      if (!c) return false;
      if (c.qualiCut) return true;
      if (friend) return false;
      const [key, stamp] = deletedLapScope(c);
      return pendingDeletion(key) === stamp;
    }

    // A one-off GP's weekend ends at the menu (game.js quitToMenu, as forgetGp):
    // its pending deletion goes with it. The gp scope carries no round or seed,
    // so a cut lap in an abandoned GP quali sent a LATER GP at the same circuit
    // and seat to the back of the grid on SIMULATE (#10269 m3).
    function endGpWeekend() {
      const key = DELETED_KEY + "gp";
      deletedLaps.set(key, null);
      try { sessionStorage.removeItem(key); } catch (_) { /* memory is cleared above */ }
    }

    function clearDeletedLap(c, friend) {
      if (!c || friend) return;
      const [key, stamp] = deletedLapScope(c);
      if (pendingDeletion(key) !== stamp) return;
      deletedLaps.set(key, null);
      try { sessionStorage.removeItem(key); } catch (_) { /* memory still covers a quit */ }
    }

    // `shape` (carLap): { pace, free, corner } — integrate at that PACE
    // with the car's drag curve to `free` and corner caps scaled by `corner`.
    function lapTime(track, vCap, grip, shape) {
      const n = track.n, total = track.total;
      const m = Math.max(8, Math.floor(n / STEP));
      const ds = total / m;
      // Use the same class ratings as the AI's planner, leaving geometry and
      // weather shared. The planner uses mean stopping power over a brake zone.
      const drive = shape?.drive;
      const latMax = G.LAT_MAX * grip * (drive?.cornering ?? 1);
      // aTop(), not the bare ACCEL: the straight-line ceiling below is G.vTop(),
      // which IS pace-scaled, so a bare ACCEL had the modelled field reaching a
      // halved cap at undiminished pace-5 acceleration — simulated times that
      // drifted away from driven ones the moment the pace slider left 5.
      // Wet: thrust is lost only at low speed, as in the driven car. Dry: the flat scale.
      const wet = G.trackWetness ? G.trackWetness() : 0;
      const accel = (shape ? G.aTop() / paceNow() * shape.pace : G.aTop()) * (wet > 0 ? 1 : grip) * (drive?.accel ?? 1);
      const thrust = (u) => wet > 0 ? TyreModel.tractionMul(grip, wet, u / paceNow()) : 1;
      const brake = G.BRAKE * grip * (drive?.braking ?? 1);
      const vFree = shape ? shape.free : 0, cornerK = shape ? shape.corner : 1;
      // X-MODE'S TOP SPEED, where the driven car opens it: inside the circuit's activation zones
      // (game.js inAeroZone; vmax *= 1 + xVmaxGain·aeroX), never through the corners between them. At PACE 1
      // few zones are long enough to reach it; at PACE 0.44 most are (the run to top speed scales with
      // PACE), so a zone-blind model ran Monza's straights 4-10 % slow at the bottom notch (#8151).
      const xMul = new Float64Array(m).fill(1);
      if (shape && shape.xGain > 0 && track === G.track) {
        for (const z of G.aeroZones) {
          if (aeroZoneAllowed && !aeroZoneAllowed(z)) continue;
          for (let i = Math.ceil(z.start / ds); i * ds < z.end; i++) xMul[i % m] = 1 + shape.xGain;
        }
      }

      // 1. cornering limit at each sample. The |curvature| samples are pure
      // track geometry — cached across the ~22 per-car calls of one sheet
      // compute; only the grip/vCap-dependent v derivation stays per-car.
      // KEY ON IDENTITY, NOT THE OBJECT. Holding `track` here pinned the whole
      // thing — roadGeo (_keepPositions), terrainGeo, _lights, map, the
      // px/py/pz/rx/rz/hw centreline arrays, lampPosts, def — until the NEXT
      // quali sheet on a DIFFERENT circuit. Qualify at Monza, quit, then race Spa
      // and Silverstone and Monaco: Monza is still strongly reachable from module
      // scope the whole time. quitToMenu() clears five other caches and never
      // knew about this one. A def id is all the invalidation needs; track-lights.js's
      // _postNodeMemo (a WeakMap keyed on track) is the same lesson.
      // A track with no def id has nothing to key on, and two of them with the
      // same sample count shared one cache (#4343): those key on the object
      // through a WeakMap instead, which pins nothing.
      const _kId = (track && track.def && track.def.id) || null;
      const anon = _kId == null && track && typeof track === "object";
      // kc[m + i]: THE GRADE, as the driven car feels it (game.js: clamp(-GRAVITY_SLOPE·slope, ±ACCEL/2), NOT
      // pace-scaled). At PACE 0.44 the car pulls 3.1 m/s² and Monaco's climb takes up to 3.5 of it back, so a
      // grade-blind model ran its opening sector ~20 % quick and drifted off the driven field as the slider fell (#8151).
      // The id alone is not the geometry: lineK (baked into kc below) and the centreline can change under one id
      // (a line bake, a designer edit), so the key also carries lineK's identity and total (#10721 R5). lineK is a
      // bare per-sample array, so holding it pins none of the track.
      const lk = track.lineK || null;
      const ent = anon ? _kAnon.get(track) : null;
      let kc = anon ? (ent && ent.lk === lk && ent.total === total ? ent.kc : null)
        : (_kCacheTrack === _kId && _kCacheLk === lk && _kCacheTotal === total ? _kCache : null);
      if (!kc || kc.length !== 4 * m) {
        kc = new Float64Array(4 * m);
        const gMax = PhysicsConsts.ACCEL * 0.5;
        for (let i = 0; i < m; i++) {
          // THE FIELD reads the line it drives (pathK). THE REFERENCE LAP (kc[3m + i]; medals, pit loss, replay scale):
          // the road, opened where its curve opens PAST the 0.85 floor: the
          // linked fast esses (TrackLine.bakePathK, #8470). Everywhere else min() keeps the road, so the trims hold.
          // HALF the opening (the geometric mean): the driven car trails the line through an esses and realises
          // part of it. Measured on quali-pace-parity (model/driven at PACE 1): full credit monza 0.937 against
          // 0.967 driven-only, no credit monaco 0.993 against base 0.984 — each 3 % off its slider ends.
          const sK = (i / m) * total, kR = Math.abs(Tracks.curvature(track, sK));
          kc[i] = lk ? Math.min(kR, Math.abs(TrackLine.pathK(track, sK))) : kR;
          kc[3 * m + i] = lk ? Math.sqrt(kR * Math.min(kR, Math.abs(TrackLine.pathK(track, sK, track.refK)) / TrackLine.REF_FLOOR)) : kR;
          kc[2 * m + i] = Math.abs(Tracks.curvature(track, (sK + ERS_LOOK_M) % total));   // what the driven AI's ERS gate reads there
          Tracks.sample(track, sK, _gSmp);
          kc[m + i] = Math.max(-gMax, Math.min(gMax, -PhysicsConsts.GRAVITY_SLOPE * _gSmp.t[1]));
        }
        if (anon) _kAnon.set(track, { kc, lk, total });
        else { _kCacheTrack = _kId; _kCacheLk = lk; _kCacheTotal = total; _kCache = kc; }
      }
      const v = new Float64Array(m), ers = shape && shape.ers;
      // The driven AI's speed-keyed envelope (AiDrive.cornerSpeed: LAT_MAX·(1 + DOWNFORCE·(v/vTop)²), #7922):
      // a flat sqrt(latMax/k) left the model ~12 % slow once the wings grew, past the CALIB sanity band.
      const ref = !shape || shape.ref, aero = typeof AiDrive !== "undefined" && (ref ? AiDrive.cornerSpeed : AiDrive.rivalCornerSpeed), pace = paceNow(), VMAX = PhysicsConsts.VMAX;
      const over = ers ? OVERSPEED * pace : 0;   // no hard cap at vmax: a push, or X-mode closing, leaves any car above it
      for (let i = 0; i < m; i++) {
        const k = kc[ref ? 3 * m + i : i];
        const cap = vCap * xMul[i] + over;
        v[i] = k > 1e-5 ? Math.min(cap, (aero ? aero(k, latMax, pace, VMAX) : Math.sqrt(latMax / k)) * cornerK) : cap;
      }
      if (ers) return rollingLap(v, { kc, xMul, ds, accel, thrust, brake, vFree, ers, pace });

      for (let pass = 0; pass < 2; pass++)
        for (let i = 0; i < m; i++) {
          const j = (i + 1) % m;
          const a = (vFree ? accel * Math.max(0.02, 1 - v[i] / (vFree * xMul[i])) : accel) * thrust(v[i]) + kc[m + i];
          const reach = Math.sqrt(Math.max(1, v[i] * v[i] + 2 * a * ds));
          if (v[j] > reach) v[j] = reach;
        }

      // 3. backward pass — you cannot still be going that fast if you must brake.
      for (let pass = 0; pass < 2; pass++)
        for (let i = m - 1; i >= 0; i--) {
          const j = (i + 1) % m;
          const reach = Math.sqrt(v[j] * v[j] + 2 * Math.max(0.1 * brake, brake - kc[m + i]) * ds);
          if (v[i] > reach) v[i] = reach;
        }

      // 4. integrate. Trapezoid on speed is the right average over a segment.
      let t = 0;
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m;
        t += (2 * ds) / Math.max(v[i] + v[j], 1);
      }
      return t;
    }

    // The FLYING lap, marched in time order from FlyingStart's drop-in, because the charge is a
    // budget: a straight spends what the lap has harvested so far (#14433). `caps` is the speed limit per sample.
    // Three things here a lap-periodic model missed, and each grows with PACE:
    //   the push itself (DEPLOY_A scales with PACE, drain and harvest run in real seconds);
    //   the start: the car crosses the line off a run-up at vTop() on a full charge (Monza at PACE 1.34: 1.06 of
    //     top speed, where the lap ends at 0.92); BOOST is free for the RUN_UP_HELD_S the flying start owns the car (FlyingStart refunds it);
    //   the Overtake pot (ers.otS seconds of push, 0 = none): fired once on the first pull under OT_FIRE_V·vTop, it
    //     bypasses the taper and drains nothing, as OvertakeMode's pot does for a driven car (#14967);
    //   the AI's look-ahead: it plans braking LOOK_MAX_M out, so a very fast car arrives late and overshoots.
    function rollingLap(caps, { kc, xMul, ds, accel, thrust, brake, vFree, ers, pace }) {
      const PC = PhysicsConsts, m = caps.length, plan = new Float64Array(m), seen = Math.floor(LOOK_MAX_M / ds);
      const scrub = (i) => 2 * Math.max(0.1 * brake, brake - kc[m + i]) * ds;   // v² shed by full braking over one sample
      for (let i = 0; i < m; i++) {
        let sq = Infinity;
        for (let d = seen; d >= 0; d--) { const j = (i + d) % m; sq = Math.min(caps[j] * caps[j], sq + scrub(j)); }
        plan[i] = Math.sqrt(sq);
      }
      const run = Math.round(Math.min(m * 0.3, Math.max(150, RUN_UP_S * G.vTop()) / ds));
      let u = Math.min(plan[m - run], G.vTop()), charge = 1, t = 0, held = RUN_UP_HELD_S, ot = ers.otS || 0, otOn = false, rising = false;
      for (let n = -run; n < m; n++) {
        const i = (n + m) % m, j = (i + 1) % m, vMax = vFree * xMul[i], vs = u / pace;
        const engine = u < vMax ? accel * Math.max(0.02, 1 - u / vMax) : 0;
        const live = n >= 0 && ot > 0 && vs > PC.OT_MIN_SPEED;
        if (live && rising && u < OT_FIRE_V * G.vTop()) otOn = true;
        const free = live && otOn;
        const push = free || (ers.wants && ers.wants(charge, kc[2 * m + i], u)) ? PC.DEPLOY_A * pace * PaceMath.taperAt(vs, free) : 0;
        const slope = kc[m + i] > 0 && u >= vMax * 1.06 ? 0 : kc[m + i];   // a descent feeds a car to 6 % past vmax, no further
        const reach = Math.sqrt(Math.max(1, u * u + 2 * ((engine + push) * thrust(u) + slope) * ds));
        const slowest = Math.sqrt(Math.max(0, u * u - scrub(i)));
        const next = Math.min(Math.max(plan[j], slowest), reach), dt = (2 * ds) / Math.max(u + next, 1);
        const harvest = ers.regen * PaceMath.regenSpeedAt(vs) * dt;
        if (plan[j] < reach && plan[j] < u) charge += harvest * PC.REGEN_BRAKE_MUL;
        else if (free) ot -= dt;
        else if (push) charge -= held > 0 ? 0 : ers.drain * dt;
        else if (u < vMax * 0.5) charge += harvest;
        charge = Math.max(0, Math.min(1, charge));
        rising = next > u; held -= dt;
        u = next;
        if (n >= 0) t += dt;
      }
      return t;
    }

    // max(PACE, 0.05) as vTop()/VMAX, through G.pace (#7129) like every pace read.
    // A stub without G.pace (unit VMs) reads as PACE 1: today's model.
    function paceNow() { return G.pace ? G.pace.vScale : 1; }

    // Its corner authority as the driven AI is charged it: skill × the level's `corner` (ctx.diffCorner; a stub row, 1).
    function cornerFor(skill) { const dc = PhysicsConsts.diffRow(G.difficulty).corner; return skill * (dc > 0 ? dc : 1); }
    // ...capped as the driven AI is (AiDrive.diffCorner).
    function cornerCeil() { const dc = PhysicsConsts.diffRow(G.difficulty).corner; return dc > 1 ? dc : 1; }
    // ...and its wing: AiDrive scales lateral grip by aeroGrip(aeroLoad), so corner speed goes with its root. A HUMAN
    // reads the SEAT's wing (the AI's there; a human pays for wing in top speed, #5791): no setup slider buys grid
    // places and the sheet ignores which seat is the player (career.spec); not the neutral wing (#5786).
    function seatWing(t) { const s = seatSetup(t); return s ? Parts.aeroLoad(s, t) : 0.5; }
    // `drag`: that wing's cost in top speed instead (#15215).
    function wingFor(c, drag) {
      if (typeof AiDrive === "undefined" || !AiDrive.aeroGrip) return 1;
      const load = c.human ? seatWing(c.team) : c.aeroLoad;
      return drag ? AiDrive.wingDrag(load) : Math.sqrt(AiDrive.aeroGrip(load));
    }
    function calibFor(track, ref) {
      const id = track && track.def && track.def.id, by = ref ? REF_CALIB : CALIB;
      return id != null && Object.prototype.hasOwnProperty.call(by, id) ? by[id] : ref ? REF_CALIB_DEFAULT : CALIB_DEFAULT;
    }

    // THE BATTERY as the driven AI spends it alone on the road: AiDrive.wantBoost decides, drain and harvest are the
    // seat's. A human seat reads the AI's own build (as seatWing). A racing class has none: NO_ERS.
    function seatSetup(t) { return t && typeof Parts !== "undefined" ? Career.inCareer() && Career.aiSetup && Career.aiSetup(t) || Parts.getFactorySetup(t) : null; }
    function ersFor(c, drive, pot) {
      if (!G.drainFor) return null;
      if (drive) return NO_ERS;
      const s = c.human ? seatSetup(c.team) : null, own = s ? Parts.ersProfile(s, c.team) : null;
      const seat = own ? { ersDeploy: AiDrive.aiErs(own.deploy), ersRegen: AiDrive.aiErs(own.regen) } : { ersDeploy: c.ersDeploy, ersRegen: c.ersRegen };
      const ctx = { ...seat, traits: { ...AiDrive.traits(c) }, team: c.team, seat: c.seat, stats: c.houseStats, energy: 0, kAhead60: 0, speed: 0, vTop: G.vTop() };
      const wants = (energy, k, speed) => { ctx.energy = energy; ctx.kAhead60 = k; ctx.speed = speed; return AiDrive.wantBoost(ctx); };
      return { drain: G.drainFor(seat), regen: G.regenFor(seat), wants, otS: pot && G.otTimeFor ? G.otTimeFor(seat) : 0 };
    }

    // `raw`: the integrated lap alone (what tools/check/quali-calibrate.mjs measures the factor against).
    // AiDrive.paceTrim (vmax, corners) as game.js drives the AI (#5330); a human reads its seat's; tier-less (referencePole's synthetic car), 1.
    // Its raw lap also has no battery and no run-up: pit loss and the replay scale are fitted on that number, so it stays.
    // `pot`: the qualifying Overtake allowance. Unset: every FIELD car (it has a tier) gets one when Overtake is open;
    // the tier-less reference car never does (Time Trial medals: Overtake is shut there).
    function potOpen() { return !(typeof TyreModel !== "undefined" && G.raceWeather != null && G.trackWetness && TyreModel.treadFor(G.raceWeather, G.trackWetness()) > 0); }   // RaceControl.lowGrip
    function carLap(c, track, grip, raw, pot = c.tier != null && potOpen()) {
      const k = c.tier != null && typeof AiDrive != "undefined" && AiDrive.paceTrim ? AiDrive.paceTrim(Teams.TIER_V[c.tier] * c.skill) : 1;
      // The synthetic reference car inherits the player's class, even in a mixed grid.
      const drive = deps.classDrive?.(c.tier == null && G.player ? G.player : c);
      // A human seat reads the neutral AI wing here, not its live setup (aeroLoad follows the player's slider and
      // the career on the device): the sheet is the same whichever seat is human (#5786), as wingFor() does for the grip.
      const wing = typeof G.xVmaxGain === "function" ? G.xVmaxGain(c.human ? { human: false } : c) : 0;
      const ref = c.tier == null;   // the reference car: no tier
      const corner = (ref ? PACE_CORNER : RIVAL_CORNER) * Math.min(cornerCeil(), cornerFor(c.skill) * k) * wingFor(c);
      const ceil = PhysicsConsts.BAND_CEIL || 1, top = G.vTop() * (drive?.speed ?? 1);
      const free = Math.min(top * ceil, top * Math.min(ceil, c.tierV * c.skill * PhysicsConsts.diffRow(G.difficulty).ai * k) * wingFor(c, true));
      const t = lapTime(track, free, grip, { ref, drive, pace: paceNow(), free, xGain: drive?.fixedWing ? 0 : wing, ers: raw && c.tier == null ? null : ersFor(c, drive, pot), corner });
      return raw ? t : calibFor(track, ref) * t;
    }

    // The reference POLE a time-trial medal is measured against: a top-rated
    // driver (skill 1) in the tier-0 car on a flying lap — the same model
    // capFor()/lapTime() grid a field with (both flying laps) — at the
    // current pace, difficulty and weather grip. 0 with no track loaded.
    // The grip is the WEATHER'S TYRE on today's road, which every car in the session runs unless its garage set
    // is treaded (compute). A bare G.gripMult() is the slick column — in the wet
    // a lap no car drives, 0.4 % (wet) to 3.4 % (rain) slower than the field's own pole at Monza (#5585).
    // Dry is the same number either way.
    function referenceGrip() {
      const w = G.trackWetness ? G.trackWetness() : NaN;
      if (typeof TyreModel === "undefined" || !Number.isFinite(w)) return G.gripMult();
      return TyreModel.weatherGrip(TyreModel.treadFor(G.raceWeather, w), w, G.raceWeather);
    }
    function topLap(raw) { const t = G.track; return t && t.n ? carLap({ tierV: Teams.TIER_V[0], skill: 1 }, t, referenceGrip(), raw) : 0; }
    // Neutral wing. "medal" (TT, daily, records) is calibrated: gold 1.4-1.8 % under the AI pole everywhere (the pole less its qualifying Overtake pot, #14967: a Time Trial has none), not
    // 3-7 % (decision C, audit 73); x0.9915 keeps that gap now the AI takes paceTrim (#5686, Bryce 2026-11-20 (b)).
    // Pit loss and the replay scale keep QUALI_TRIM.
    function referencePole(kind) { return kind === "medal" ? 0.9915 * topLap(false) : QUALI_TRIM * topLap(true); }

    // One car's qualifying lap. Deterministic for a given (seed, round, car).
    //
    // The seed is passed in, not Career.rnd() (career.seed, no inCareer() gate): a career save is LOADED AT
    // BOOT, so a one-off Grand Prix drew its grid off whichever career sat on the device, and two players on
    // the same seed never agreed. Career.hash is exported for this substitution (as js/race/reliability.js).
    function simLap(c, track, grip, round, seed) {
      // A FLYING lap, like the player's (js/race/flying-start.js): no standing start to charge.
      const base = carLap(c, track, grip);
      const r = (c.team?.legends && Legends.ratings(c.code)) || DriverRatings.get(c.code, c.tier, Career.devFor(c.team?.id, c.seat));
      const spread = EXEC_SPREAD * (1 - r.consistency / 100);
      const draw = Career.hash(seed, round, "quali", c.driverId || c.code) - 0.5;
      // Team form: keyed by team, not driver, so both cars of a team share it (decision 15210-form B).
      const form = (Career.hash(seed, round, "quali-form", c.team?.id) - 0.5) * 2 * TEAM_FORM;
      // Quali bias (#1566, style axis): ±QUALI_BIAS of a SIMULATED lap, keyed by driver code like the
      // spread above (not by which car is the player, or the grid would depend on the seat); a driven lap never gets here.
      return base * (1 + draw * 2 * spread) * (1 + form) * (r.qualiBias ? 1 - QUALI_BIAS * DriverRatings.style01(r.qualiBias) : 1);
    }

    function drivenMap(driven) {
      if (!driven) return null;
      if (typeof driven === "number") {
        const me = driven > 0 && G.cars.find((c) => c.isPlayer);
        return me ? new Map([[me.driverId, driven]]) : null;
      }
      if (driven instanceof Map) return driven.size ? driven : null;
      const m = new Map();
      for (const k of Object.keys(driven)) if (driven[k] > 0) m.set(k, driven[k]);
      return m.size ? m : null;
    }

    function compute(driven) {
      const track = G.track;
      if (!track || !G.cars.length) return null;
      const inCareer = Career.inCareer();
      // Round selection, narrowest fix: a non-career SEASON championship advances
      // season.round, so use it there (else the execution draw was frozen identical
      // every round). A one-off Grand Prix has no round dimension and must stay at a
      // constant 0 plus its circuit's id (one grid per circuit, not per session, #16437)
      // — routing it through raceIndex made the grid depend on how many races the
      // session had already run, which the career-isolation grid test (correctly)
      // forbids. Career keeps its own round.
      // drawRound(), not season.round: a sprint weekend runs TWO qualifying sessions
      // on one round, and the bare round gave both the identical field and grid
      // (reliability, launch, AI mistakes and weather already draw this way).
      const round = inCareer ? Career.round()
        : (G.seasonMode ? (typeof SeasonCal !== "undefined" && G.season ? SeasonCal.drawRound(G.season) : seasonRound?.()) : "0:" + track.def?.id);
      // The year too — see Career.seasonSeed; a standalone Season's own stamped
      // seed (SeasonCal.luckSeed), so a reload cannot re-roll qualifying luck.
      const seed = inCareer ? Career.seasonSeed()
        : G.flow === "season" && G.season && typeof SeasonCal !== "undefined" && SeasonCal.luckSeed
          ? SeasonCal.luckSeed(G.season, G.simSeed()) : G.simSeed();
      const real = drivenMap(driven);

      // The tread a car is graded on is the one it races. A garage slick (the player, a MY TEAM mate) gets the weather's
      // tread, which the race fits at the lights (TyreModel's startRecord, #5251, #14499). With TYRE WEAR on every AI
      // car, the mate included, gets a pit plan at the grid and startRecord() drops its garage set, so a treaded one is
      // not graded either (#14512). There is no plan yet here: read the setting gridUp arms. isPlayer, not `human`,
      // which is false through the flying-start handover; a remote rival's tread is null, so it grades the same.
      const rows = G.cars.map((c) => ({
        driverId: c.driverId, code: c.code, name: c.name,
        team: c.team && c.team.id, isPlayer: !!c.isPlayer,
        human: !!real?.has(c.driverId),
        t: real?.get(c.driverId) > 0 ? real.get(c.driverId) : simLap(c, track, G.gripMult(c.tread === 0 || !(c.isPlayer || G.raceTyreWear === "off") ? { ...c, tread: null } : c), round, seed),
        car: c,
      }));
      // NO TIME (driven = Infinity: every lap deleted for track limits) sits
      // behind the whole field, a second per row apart, and says so.
      let slow = 0;
      for (const r of rows) if (Number.isFinite(r.t) && r.t > slow) slow = r.t;
      for (const r of rows) if (!Number.isFinite(r.t)) { slow += 1; r.t = slow; r.noTime = true; }
      // Round, then sort; a tie goes to the car number (#10309).
      for (const r of rows) r.t = +r.t.toFixed(3);
      const num = (r) => (r.car && r.car.num) || 0;
      rows.sort((a, b) => a.t - b.t || num(a) - num(b) || (a.driverId < b.driverId ? -1 : a.driverId > b.driverId ? 1 : 0));
      const pole = rows[0].t;
      rows.forEach((r, i) => { r.pos = i + 1; r.gap = +(r.t - pole).toFixed(3); });
      return rows;
    }

    // Career owns its own save when one is active; otherwise the season object
    // persists through the plain store. Best-effort: a write failure here must
    // not stop qualifying from proceeding.
    function persistSeason(s) {
      try {
        if (typeof Career !== "undefined" && Career.inCareer && Career.inCareer()) Career.save();
        else if (typeof SeasonCal !== "undefined") SeasonCal.save(s);
      } catch { /* persist is best-effort */ }
    }

    // Preserve the legacy F1 stamp. Changing class or field invalidates both
    // provisional laps in memory and any driven order restored from storage.
    function seatKey(driverId, team) {
      const grid = gridKey();
      return driverId + "|" + (team && team.id || team || "") + (grid ? "|" + grid : "");
    }

    function persistOrder() {
      const s = G.season;
      if (!s || !classification) return;
      // A provisional all-AI sheet is not a weekend result — writing it here is
      // what made every openQuali() throw away a driven grid. Friend races must
      // not stamp Career/season either: the lobby can sit on an active career
      // save. The lobby owns qualifying BEFORE NetPlay adopts its sessions;
      // the active race flag alone cannot identify this phase.
      if (!classification.some((r) => r.human)) return;
      if (G.netLobby?.qualifying?.()) return;
      if (G.netPlay?.active?.()) return;
      if (typeof Career !== "undefined" && Career.conflicted && Career.conflicted()) return;
      if (typeof SeasonCal !== "undefined" && SeasonCal.conflicted && SeasonCal.conflicted()) return;
      // A one-off GP runs on the standalone season's object: it must never
      // overwrite the grid a season (or career) round is keeping for CONTINUE.
      if (modeId() === "gp" && s.qualiOrder && s.qualiMode !== "gp") return;
      // noTime rides along: its t is the synthetic slowest+1, which a restore
      // would otherwise paint as a real "+1.000" lap (and DRIVEN) on the sheet.
      s.qualiOrder = classification.map((r) => r.noTime
        ? { id: r.driverId, t: r.t, human: !!r.human, noTime: true }
        : { id: r.driverId, t: r.t, human: !!r.human });
      // And whose weekend it was: a team or driver change makes the order a
      // stranger's lap times under the new seat (see seatKey).
      const me = classification.find((r) => r.isPlayer);
      if (me) s.qualiSeat = seatKey(me.driverId, me.team);
      else delete s.qualiSeat;
      // Stamp the circuit: an order restored onto a different track is a
      // grid drawn from the wrong lap times.
      s.qualiTrack = hereId();
      s.qualiMode = modeId();   // and the mode — see classMode
      persistSeason(s);
    }

    function restoreFromSeason() {
      // A classification stamped for ANOTHER circuit is this weekend's grid drawn
      // from the wrong lap times — the same rule qualiTrack applies to the persist
      // three lines up. Drop it before the short-circuit below, so results(),
      // order() and begin() all inherit the check.
      const mode = modeId();
      if (classification && (classGrid !== gridKey() || (classTrack && hereId() && classTrack !== hereId()) ||
                             (classMode && classMode !== mode))) {
        classification = null; classTrack = null; classMode = null;
      }
      let raw = G.season && G.season.qualiOrder;
      if (classification || !Array.isArray(raw) || !raw.length) return !!classification;
      const here = hereId();
      if (G.season.qualiTrack && here && G.season.qualiTrack !== here) return false;
      // An unstamped (pre-2026-09-27) order is accepted as before.
      if (G.season.qualiMode && G.season.qualiMode !== mode) return false;
      const byId = new Map();
      if (G.cars) for (const c of G.cars) byId.set(c.driverId, c);
      // An imported/older save may name a driver twice or one no longer in
      // the field. Length alone lets duplicate rows through to order(), which
      // then grids the same car twice and omits another live car.
      let ids = raw.map((e) => e && typeof e === "object" ? e.id : e);
      // A duel trims the field after qualifying: read the saved (full) order for the live pair.
      const duel = byId.size === 2 && G.cars.some((c) => c && c.duelRival);
      if (duel && new Set(ids).size === ids.length && [...byId.keys()].every((id) => ids.includes(id))) {
        raw = raw.filter((e, i) => byId.has(ids[i]));
        ids = ids.filter((id) => byId.has(id));
      }
      if (ids.length !== byId.size || new Set(ids).size !== byId.size ||
          ids.some((id) => !byId.has(id))) return false;
      // The order is the PLAYER's weekend: a different seat (team or driver
      // swapped since) refuses it, as another circuit does. An unstamped
      // (older) order is accepted as before.
      const seat = G.season.qualiSeat;
      if (!seat && gridKey()) return false;
      if (seat) {
        const me = G.cars && G.cars.find((c) => c.isPlayer);
        if (me && seatKey(me.driverId, me.team) !== seat) return false;
      }
      classification = raw.map((entry, i) => {
        const obj = entry && typeof entry === "object";
        const driverId = obj ? entry.id : entry;
        const car = byId.get(driverId);
        return {
          driverId,
          pos: i + 1,
          t: obj && entry.t > 0 ? entry.t : 0,
          gap: 0,
          code: car ? car.code : "",
          name: car ? car.name : "",
          team: car && car.team ? (car.team.id || car.team) : null,
          isPlayer: !!(car && car.isPlayer),
          human: !!(obj && entry.human),
          ...(obj && entry.noTime ? { noTime: true } : null),
        };
      });
      classTrack = G.season.qualiTrack || here;
      classMode = G.season.qualiMode || mode; classGrid = gridKey();
      const pole = classification[0] && classification[0].t > 0 ? classification[0].t : 0;
      for (const r of classification) r.gap = pole && r.t > 0 ? +(r.t - pole).toFixed(3) : 0;
      return true;
    }

    function simulate(driven) {
      const rows = compute(driven);
      if (rows) { classification = rows; classTrack = hereId(); classMode = modeId(); classGrid = gridKey(); persistOrder(); }
      Log.info("game", "Quali.simulate n=" + (rows ? rows.length : 0));
      return rows;
    }

    // Read-only: the model's times for the current track, classification untouched.
    function preview(driven) {
      const rows = compute(driven);
      return rows ? rows.map(({ car, ...row }) => row) : null;
    }

    // The grid order gridUp() consumes, mapped onto the LIVE cars by driverId.
    //
    // It must not return the car objects the classification captured: startRace()
    // calls makeCars() again, so by the time the grid is built those references are
    // orphans. Handing them over placed twenty-two cars nobody was driving and left
    // the real field at prog 0 — where fieldState() then reported Teams.LIST order
    // and looked plausible enough to pass a careless check.
    //
    // Returns null unless every live car is accounted for, so a partial map falls
    // back to the normal grid instead of placing half a field.
    function order(live) {
      restoreFromSeason();
      if (!classification || !live || !live.length) return null;
      const byId = new Map(live.map((c) => [c.driverId, c]));
      const out = [];
      for (const r of classification) {
        const c = byId.get(r.driverId);
        if (c) out.push(c);
      }
      return out.length === live.length ? out : null;
    }
    function results() {
      restoreFromSeason();
      if (!classification || !classification.some((r) => r.t > 0)) return null;
      return classification.map(({ car, ...row }) => row);   // drop the live car ref
    }
    // In-memory only — openQuali() must not call this, or reopening the sheet
    // wipes a driven grid. Pass true (quit-to-menu, post-GP award
    // already deletes) when THIS weekend's order must not come back.
    function forgetOrder() {
      const s = G.season;
      if (!s || !s.qualiOrder) return;
      delete s.qualiOrder;
      delete s.qualiTrack;
      delete s.qualiMode;
      delete s.qualiSeat;
      persistSeason(s);
    }
    function clear(forget) {
      classification = null;
      classTrack = null; classMode = null;
      if (forget) forgetOrder();
    }

    // Restore a driven persist, or draw a fresh provisional. Does not wipe
    // qualiOrder — that was the sheet-reopen bug.
    function begin() {
      restoreFromSeason();
      if (classification) return classification;
      return simulate(0);
    }

    // The classification as the SHEET draws it (js/ui/quali-sheet.js): the
    // current rows, live car refs dropped, no restore — build() always read the
    // in-memory classification as-is, and this keeps that contract. null when
    // nothing has been simulated or restored.
    function rows() {
      return classification && classGrid === gridKey() ? classification.map(({ car, ...row }) => row) : null;
    }

    // forgetOrder / lapTime stay create()-local — begin() and the
    // pace helpers call them; no quali.forgetOrder / .lapTime / .capFor reader.
    return { simulate, preview, order, results, rows, clear, begin, carLap, referencePole,
      markDeletedLap, hasDeletedLap, clearDeletedLap, endGpWeekend };
  }

  // STEP / QUALI_TRIM / EXEC_SPREAD stay module-local — only create() and the
  // medal helpers are read outside this file.
  return { create, MEDALS, MEDAL_RANK, medalFor, OT_FIRE_V };
})();
Object.freeze(Quali);

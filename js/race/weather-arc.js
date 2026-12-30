/* Apex 26 — LIVE WEATHER + the DYNAMIC WEATHER ARC (WeatherArc.create(G, deps)): the one path a session's weather changes through, and the optional per-race progression that walks it. The CHANGEABLE (MIXED) chip's plan lives here too; the lighting it re-applies is js/lighting/atmosphere.js. */
const WeatherArc = (function () {
  "use strict";

  // The ladder an arc walks STAGE BY STAGE. Lateral conditions (overcast, fog)
  // are not on it, so an arc into or out of one jumps direct. STORM (js/race/
  // storm.js) sits above rain: as wet a road, but heavier rain and no visibility.
  const LADDER = ["dry", "wet", "rain", "storm"];
  // Every weather id, in RACE SETTINGS order (#7883 R5).
  // SNOW (#15113) is opt-in and STABLE: no ladder, TARGETS or INTENSITY row; no MIXED arc from it.
  const IDS = Object.freeze(["dry", "wet", "rain", "storm", "overcast", "fog", "snow"]);
  // What a CHANGEABLE race may be walked TO — the ladder plus the lateral pair.
  // The seed draws from the first five (the pre-storm list, so every existing
  // seed keeps its target); a drawn RAIN then escalates to STORM 1 in 4.
  const TARGETS = ["dry", "overcast", "wet", "rain", "fog", "storm"];
  const DRAWN = TARGETS.slice(0, 5);
  const STORM_ODDS = 0.25;
  const asRain = (w) => (w === "storm" ? "rain" : w);   // grip/tread: a storm is full rain (Storm.asRain)
  // ATMOSPHERIC INTENSITY, apart from road wetness: rain and storm are both a
  // wetness of 1, so the stage between them is read off this linear ramp
  // instead — STORM while the arc's intensity is past STORM_AT (and the road
  // is full-wet). Not lagged: a cloudburst arrives with the cloud.
  const INTENSITY = { wet: 0.5, rain: 1, storm: 1.5 };
  const intOf = (w) => INTENSITY[w] || 0;
  const STORM_AT = 1.25;

  const TAU_WET = 8, TAU_DRY = 36;   // seconds to wet and dry the road (drying: at DRY_REF_LAPS)
  // A road dries slower in a longer race: ×sqrt(laps / 5), held between ×1 and ×3 (full at 45 laps). GAME BALANCE,
  // not a measurement: at one fixed lag slicks were back 1-4 laps after the rain at any distance (#15545 W10).
  // The arc carries its own value (`tauD`); tauDOf is the one read of it.
  const DRY_REF_LAPS = 5, DRY_K_MAX = 3;
  const tauDFor = (laps) => TAU_DRY * Math.min(DRY_K_MAX, Math.max(1, Math.sqrt((laps > 0 ? laps : 0) / DRY_REF_LAPS)));
  const tauDOf = (a) => a && a.tauD > 0 ? a.tauD : TAU_DRY;
  // A LONG race's change need not start at the green (#15545 W9). It ends by START_END of a race driven at START_MPS,
  // the fastest circuit's race average, so it always beats the flag; the window opens above START_LAPS laps.
  const START_LAPS = 5, START_END = 0.9, START_MPS = 70;
  /** Seconds from the green to a MIXED change: a hash of what both peers of a friend race already hold. */
  function startFor(from, p, laps, len) {
    if (!(laps > 0) || !(len > 0) || !hasRC()) return 0;
    const lapS = len / START_MPS * START_END, room = Math.min((laps - START_LAPS) * lapS, laps * lapS - p.dur);
    return room > 0 ? Math.floor(room * RainCells.h01([from, p.to, p.dur | 0, laps, Math.round(len), "start"].join("|"))) : 0;
  }
  // frame.wetnessSegs length: the RainCells grid (24), fixed so a renderer can size a uniform array to it.
  const WET_SEGS = 24;
  const hasTM = () => typeof TyreModel !== "undefined" && !!TyreModel && !!TyreModel.treadFor;
  // TyreModel.treadFor's ladder for a VM with no tyre model; rule-numbers-traits.test.mjs pins it equal (#7506 phase 11).
  const treadFallback = (w) => w >= 0.72 ? 2 : w >= 0.25 ? 1 : 0;
  const wetOf = (w) => hasTM() ? TyreModel.wetness(asRain(w), null)
    : asRain(w) === "rain" || w === "snow" ? 1 : w === "wet" ? 0.5 : 0;
  // `to`'s wetness, memoised on the arc (#11574 H7)
  const w1Of = (a) => a._w1to === a.to ? a._w1 : (a._w1 = wetOf(a._w1to = a.to));

  /** Road wetness `e` s into arc `a`: the exact solution of dw/dt = (target-w)/τ
   *  for the linear ramp (w(0) = w0), then for the constant target past `dur`.
   *  The one ramp. Forecast.wetAt fills a missing w0 or dur, then calls this. */
  function wetAt(a, e) {
    if (!(e > 0)) return a.w0;
    const w1 = w1Of(a), dur = a.dur, s = (w1 - a.w0) / dur, tauD = tauDOf(a), tau = s >= 0 ? TAU_WET : tauD;
    const ramp = (u) => a.w0 + s * u - s * tau * (1 - Math.exp(-u / tau));
    if (e <= dur) return ramp(e);
    const wE = ramp(dur);
    return w1 + (wE - w1) * Math.exp(-(e - dur) / (w1 >= wE ? TAU_WET : tauD));
  }

  const P = { tauW: TAU_WET, tauD: TAU_DRY };   // one pooled param object, not one per call (#7640)
  function segP(a, i) {
    P.rs = a.w0s ? a.w0s[i] : a.w0; P.w1 = w1Of(a); P.dur = a.dur; P.wOut = a.w0; P.cell = a.cell || null; P.tauD = tauDOf(a);
    return P;
  }
  function segAt(a, i, n, t) { return RainCells.segWet(segP(a, i), RainCells.segFrac(i, n), t); }

  // Price a move off slicks using the wetness of each segment. Grip-limited
  // speed scales with sqrt(grip), so the time difference is proportional to
  // the inverse square roots. Integrate once per shower and tyre so every car
  // can read its own pit-entry-to-finish window in constant time.
  const TYRE_FORECAST_STEP = 5;
  const showerTyreForecast = new WeakMap();
  // Milliseconds of work: startChangeable builds both wet treads before the lights, not in a race step (#14480).
  function showerForecast(arc, tread) {
    let forecast = showerTyreForecast.get(arc);
    if (!forecast) { forecast = []; showerTyreForecast.set(arc, forecast); }
    let gain = forecast[tread];
    if (!gain) {
      const n = arc.w0s ? arc.w0s.length : RainCells.SEGS;
      gain = new Float64Array(Math.ceil((arc.cell.life + 3 * tauDOf(arc)) / TYRE_FORECAST_STEP) + 1);
      for (let bin = 1; bin < gain.length; bin++) {
        const t = (bin - 0.5) * TYRE_FORECAST_STEP;
        let delta = 0;
        for (let i = 0; i < n; i++) {
          const wet = segAt(arc, i, n, t);
          delta += 1 / Math.sqrt(TyreModel.weatherGrip(0, wet)) - 1 / Math.sqrt(TyreModel.weatherGrip(tread, wet));
        }
        gain[bin] = gain[bin - 1] + delta * TYRE_FORECAST_STEP / n;
      }
      forecast[tread] = gain;
    }
    return gain;
  }
  function showerStopPays(arc, tread, entry, finish, loss, entryPaid) {
    const dryAgain = arc.cell.life + 3 * tauDOf(arc);
    entry = Math.max(0, entry);   // before the shower starts the table has no row
    const end = Math.min(finish, dryAgain);
    if (entry >= end) return false;
    const gain = showerForecast(arc, tread);
    // Once the road recovers, getting back onto slicks costs another stop.
    const cost = (entryPaid ? 0 : loss) + (finish > dryAgain ? loss : 0);
    return gain[Math.floor(end / TYRE_FORECAST_STEP)] - gain[Math.floor(entry / TYRE_FORECAST_STEP)] > cost;
  }

  function arcSeq(from, to) {
    const a = LADDER.indexOf(from), b = LADDER.indexOf(to);
    if (a >= 0 && b >= 0 && a !== b) {
      const seq = [];
      for (let i = a; (a < b) ? i <= b : i >= b; i += (a < b) ? 1 : -1) seq.push(LADDER[i]);
      return seq;   // e.g. dry→rain = [dry, wet, rain]; rain→dry = [rain, wet, dry]
    }
    return [from, to];
  }

  // ── Drying line (#1627) — a lateral field on top of the along-lap wetness ──
  // SURFACE channel (docs/PHYSICS.md): the groove is where traffic has worn the rubber in, a fixed smooth
  // wander about the centreline hashed from the lap fraction alone — no curvature, no racing-line read —
  // so every car at the same (s, x) and every peer sees the same water. Only a live arc has a line: a static
  // weather (the characterization pins) is one even wetness. It dries first (up to DRYLINE_K of
  // the wetness) when the road is part-dry; a soaked (1) or bone-dry (0) road has no line. Traffic wears it only
  // while the road is drying or steady, so rain that is ARRIVING takes it away (grooveOf, #15545 W11).
  const DRYLINE_K = 0.6, DRYLINE_W = 2.2, DRYLINE_AMP = 2.5;   // max share dried; groove half-width m; wander m
  // The 12 knots are a pure string hash: built once instead of 4 string builds + FNV passes
  // per car per step during an arc (perf hunt 7; same values, tests/unit/weather-arc grooveX).
  let _grooveH = null;
  function grooveX(frac) {
    const n = 12, f = (frac - Math.floor(frac)) * n, i = Math.floor(f), u = f - i, k = M4.smoothstep(u);
    if (!_grooveH) { _grooveH = new Float64Array(n); for (let j = 0; j < n; j++) _grooveH[j] = RainCells.h01("groove|" + j) * 2 - 1; }
    const a = _grooveH[((i % n) + n) % n], b = _grooveH[(((i + 1) % n) + n) % n];
    return DRYLINE_AMP * (a + (b - a) * k);
  }
  /** 0..1 — how much of the groove lies under lateral offset `x` (m, + right) at lap fraction `frac`. Exported
   *  statically (read-only) for LEARN's Wet Weather Lines drill (js/learn-drills/rain-groove.js), which points at it. */
  const hasRC = () => typeof RainCells !== "undefined" && !!RainCells;
  function dryLine(frac, x) {
    if (!hasRC()) return 0;
    const d = (x - grooveX(frac)) / DRYLINE_W;
    return Math.exp(-d * d);
  }
  /** @param {*} G the js/game.js ctx façade.
   *  @param {*} deps the two SESSION-FORMAT predicates that stay in game.js —
   *  taken here rather than added to G, which already carries 265 members. */
  function create(G, deps) {
    Log.info("game", "WeatherArc.create");
    const { isTimeTrial, isQuali } = deps;

    // The live arc: { from, to, t, dur, seq }, or null when none is armed.
    // `t` runs from the start of the CHANGE: a MIXED arc that starts late counts up from -start,
    // so below 0 the weather is still `from` and every "seconds until" (wetIn - t) holds the wait.
    // OFF by default — nothing starts one unless __apex.weatherArc(from, to,
    // secs) or the MIXED chip (startChangeable, below) asks for it.
    let arc = null;
    // CHANGEABLE conditions (the MIXED chip). The target and the transition
    // length come from the sim seed and the race counter — the reliability idiom
    // — so a solo race is reproducible and the makeCars stream is untouched. In a
    // friend race the HOST's plan rides in SETTINGS (lobby wxArc): seeds are not
    // shared between peers, so a guest must never derive its own.
    let changeable = false;
    let plan = null;     // { to, dur } from the host, else derived at start
    let base = null;     // the chip's weather, restored when the arc's race ends

    /** Drops and loop for the view's rain `v` (viewRain). A VS FRIEND race runs on under the pause card: silent
     *  there, and RESUME starts the loop (game.js setPaused, #14757). */
    function showRain(v) {
      if (v.wet) reseedRain(v.w);   // rain = storm, wet = drizzle tier (see applyRaceSettings)
      Particles.rainShow(v.wet);
      if (!G.soundOn) return;
      GameAudio.setRainLevel(v.w);   // before a start, so the loop opens at it; syncWetness tells it every frame (#14765)
      GameAudio[v.wet && !G.paused ? "startRain" : "stopRain"]();
    }

    // ── Live weather switch (shared path) ───────────────────────────────────
    // The single way weather changes mid-session: sets raceWeather, re-seeds the
    // rain overlay, flips the rain audio and re-applies the frame lighting. Used
    // by __apex.weather() and the arc progression below, so every consumer (rain
    // layer, audio, lighting, AI grip, wetness ramp target) follows no matter who
    // initiated the change.
    function setWeatherLive(w, blend) {   // blend: true = cross-fade the lighting (the arc); omitted = cut
      G.raceWeather = IDS.includes(w) ? w : "dry";
      // Storm rain is heavier: set the streak scale BEFORE the reseed below.
      if (typeof Particles !== "undefined" && Particles.rainIntensity && typeof Storm !== "undefined") Particles.rainIntensity(Storm.rainK(G.raceWeather));
      // The VIEW's road (viewWetness): under a local shower the rain falls where the camera is, not lap-wide.
      showRain(viewRain());
      // Re-apply the frame lighting NOW: without this a live weather change only
      // moved the wetness ramp / rain overlay — the cloud cover, muted sun,
      // ambient lift, fog density and exposure branches in applyRaceSettings
      // silently kept the previous weather (fog looked like a clear day).
      if (G.track) G.applyRaceSettings(blend);   // true: Atmosphere cross-fades over WX_BLEND_S; a chip or __apex cuts
      return G.raceWeather;
    }

    // Live time-of-day + weather for player UI (lighting tuner) and __apex. The
    // agent surface is absent on GitHub Pages, so anything player-facing must go
    // through G — not window.__apex.
    // opt.defer (the lighting tuner's TIME chips, #6896): a day<->dark world rebuild goes to
    // game.js rebuildWorldDeferred (one stepped build, never on this frame) instead of a sync build.
    function setTimeOfDay(tod, opt) {
      if (tod === undefined) return G.raceTimeOfDay;
      const next = ["dawn", "day", "dusk", "night"].includes(tod) ? tod : "default";
      if (next === G.raceTimeOfDay) return next;
      G.raceTimeOfDay = next;
      G.loadTrack(G.trackIdx, !!opt?.defer);
      G.applyRaceSettings();
      return G.raceTimeOfDay;
    }
    function weather(w) {
      if (w === undefined) return G.raceWeather;
      arc = null; grooveEnd = null;
      return setWeatherLive(w);
    }

    /** The distance a MIXED plan is capped for. G.lapsTarget is only the CURRENT
     *  session's once a race is counting down or running; before that it still
     *  holds the LAST session's (1 after qualifying, 4 after a time trial), so the
     *  host's lobby shipped a plan capped for the wrong distance and the guest
     *  adopted it unchanged. Outside a live race the sheet's choice, a sprint divided (#7640). */
    function capLaps() {
      const live = G.state === "race" || G.state === "count";
      const n = G.raceLaps | 0;
      return live ? (G.lapsTarget | 0) || n : G.season ? SeasonCal.lapsFor(n, G.season) : n;
    }
    /** Cap a derived MIXED walk so a 3–5 lap race still reaches `to` before the
     *  flag. The seed still draws 2–7 minutes; a host-supplied wxArc.dur is
     *  never recapped (the lobby already agreed those seconds). ~48 m/s is a
     *  conservative race-average so a street circuit is not over-cut. */
    function capPlanDur(dur, laps = capLaps(), len = G.track && G.track.total) {
      dur = Math.max(1, dur | 0);
      if (!(laps > 0) || !(len > 0)) return dur;
      return Math.min(dur, Math.max(90, Math.floor(laps * (len / 48) * 0.72)));
    }
    // The seed the plan draws from: the same selector as reliability, launch and
    // qualifying (game.js luckSeed, quali-model.js) — a career's season seed, a
    // standalone Season's stamped one (SeasonCal.luckSeed, so a reload cannot
    // re-roll the rain), else the session's.
    function planSeed() {
      if (typeof Career !== "undefined" && Career.inCareer && Career.inCareer() && Career.seasonSeed) return Career.seasonSeed();
      if (G.flow === "season" && G.season && typeof SeasonCal !== "undefined" && SeasonCal.luckSeed) {
        return SeasonCal.luckSeed(G.season, G.simSeed());
      }
      return G.simSeed();
    }
    // planFor() is read twice for one race: by the host's lobby when it ships
    // SETTINGS, and by startChangeable() at the green. It is a pure function of
    // the inputs in `memoKey`, so it is remembered until one of them changes and
    // the two reads cannot disagree.
    let memo = null;     // { key, plan }
    /** The CHANGEABLE plan derived from (sim seed, race counter): 2–7 minutes
     *  to a target that is never the weather we start on, then capPlanDur. */
    function planInputs() {
      const round = (G.seasonMode && typeof SeasonCal !== "undefined" && SeasonCal.drawRound && G.season)
        ? SeasonCal.drawRound(G.season) : G.raceRound;
      // `base` is the weather the armed race STARTED on: raceWeather itself walks
      // away from it during the arc.
      return { seed: planSeed(), round, from: base ?? G.raceWeather };
    }
    function drawPlan(seed, round, from, laps, len) {
      const r = (k) => Career.hash(seed, round, "wx", k);
      const opts = DRAWN.filter((w) => w !== from);
      let to = opts[Math.floor(r("to") * opts.length)] || "wet";
      if (to === "rain" && from !== "storm" && r("storm") < STORM_ODDS) to = "storm";
      return { to, dur: capPlanDur(120 + Math.floor(r("dur") * 300), laps, len) };
    }
    function planFor() {
      const { seed, round, from } = planInputs();
      const key = [seed, round, from, capLaps(), G.track && G.track.total].join("|");
      if (memo && memo.key === key) return { to: memo.plan.to, dur: memo.plan.dur };
      const plan = drawPlan(seed, round, from, capLaps(), G.track && G.track.total);
      memo = { key, plan };
      return { to: plan.to, dur: plan.dur };
    }
    /** The plan planFor() WOULD draw, with no memo write and no G.wxArcPlan cache (the getter freezes what it
     *  reads until laps/weather/circuit change). o = { laps, len, from } override the live inputs, so a sheet can
     *  show the forecast for the settings it is staging; the race sheet reads it for its FORECAST line. */
    function previewPlan(o) {
      o = o || {};
      const i = planInputs();
      return drawPlan(i.seed, i.round, o.from ?? i.from, o.laps ?? capLaps(), o.len ?? (G.track && G.track.total));
    }
    function plannedArc(from, p, laps, len) {
      const start = startFor(from, p, laps, len);
      const a = { from, to: p.to, dur: Math.max(1, p.dur || 60), t: -start, start, tauD: tauDFor(laps), w0: wetOf(from) };
      if (hasRC() && len > 0) a.cell = RainCells.forPlan(from, a.to, a.dur, len, wetOf);
      a.wetIn = wetInOf(a); a.dryIn = dryInLocal(a);
      return a;
    }
    function previewArc(o) {
      o = o || {};
      return plannedArc(o.from ?? planInputs().from, previewPlan(o), o.laps ?? capLaps(), o.len ?? (G.track && G.track.total));
    }
    function startChangeable(origin) {
      syncWetness(0, 1);   // snap, at every race start (changeable or not): the grid shows the road grip already has
      if (!changeable || G.raceWeather === "snow" || isTimeTrial() || isQuali()) return null;
      const p = plan || planFor();
      base = G.raceWeather;
      const a = startArc(G.raceWeather, p.to, p.dur);
      // A LOCAL SHOWER (js/race/rain-cells.js): drawn from the start weather, the plan and the track length —
      // what both peers of a friend race already hold — so host and guest derive the same cell.
      if (a) {
        // RESTART seeds static drizzle before the arc exists. If the first tick sees rain already on,
        // reserve the full field now so an increasing rainfall can grow without restarting the audio.
        if (a.wet && a.from === "wet" && wetOf(a.to) > a.w0) reseedRain(a.i0);
        const preview = plannedArc(a.from, p, capLaps(), G.track && G.track.total);
        a.cell = preview.cell; a.wetIn = preview.wetIn; a.dryIn = preview.dryIn; a.start = preview.start;
        a.k0 = a.w0 > 0 ? 1 : 0;   // a damp grid is steady: it has its line
        a.t0 = (Number.isFinite(origin) ? origin : a.t0) + a.start;
        a.t = a._tt = 0 - a.start;   // never off now(): on a RESTART raceT still reads the old race
        if (a.cell && a.w0 < 0.25 && hasTM()) { showerForecast(a, 1); showerForecast(a, 2); }   // the only arcs recommendedTread prices
        Log.info("game", "changeable " + G.raceWeather + " -> " + p.to + " over " + p.dur + " s from " + a.start + " s" + (a.cell ? " (local shower, " + Math.round(a.cell.h * 200) + "% of the lap)" : ""));
      }
      return a;
    }
    /** Back to the chip's pick, not where the arc ended. */
    function dropBase() {
      if (base != null && G.raceWeather !== base) swapLive({ arc, grooveEnd, w: base });
      base = null;
    }
    function endChangeable(keepPlan) {
      dropBase();
      // The plan is the HOST's for the duration of one networked race. Keeping it
      // afterwards made a guest's later SOLO changeable races replay that host's
      // {to, dur} instead of deriving their own from the seed. `keepPlan` is the
      // agent's race()/tt(): a start follows at once, and a plan set for THAT
      // race (a host's, a test's) must reach startChangeable like restoreBase().
      if (!keepPlan && !G.netPlay.active()) plan = null;
    }
    /** startRace's re-arm, from INSIDE a running race (pm-restart): restore the
     *  chip's pick and drop the half-walked arc, but KEEP the plan — a host's
     *  plan for THIS race is set before startRace runs, and endChangeable()
     *  would throw it away. startChangeable() re-arms after. */
    function restoreBase() {
      dropBase();
      if (G._ltFlash > 0) G._ltFlash = 0;   // a strike from the old race must not light the new grid
      arc = null; grooveEnd = null;
    }
    /** The flag, or a quit to the menu: an arc that outlived the race would
     *  become the next race's starting weather. Restoring the chip's pick also
     *  re-lights for it (a CUT apply, which drops an in-flight fade) and hides
     *  the rain: the fade is ticked only in a race, so otherwise the results and
     *  the menu kept the arc's last sky until the next flyby. */
    function endSession(keepPlan) {
      arc = null; grooveEnd = null;
      const restored = base != null && G.raceWeather !== base;
      endChangeable(keepPlan);
      if (restored && G.track) { Particles.rainShow(false); G.applyRaceSettings(); }
    }

    /** Swap the live weather out (no argument: the chip's pick, no arc) or back in (what an earlier swap returned).
     *  Paints nothing: RaceCeremony holds the flag's weather with it while endRace classifies (#14474). */
    function swapLive(h) {
      const was = { arc, grooveEnd, w: G.raceWeather };
      arc = h ? h.arc : null; grooveEnd = h ? h.grooveEnd : null;
      G.raceWeather = h ? h.w : base ?? was.w;
      return was;
    }

    // ── Dynamic weather progression ─────────────────────────────────────────
    // The arc walks the dry↔wet↔rain ladder stage by stage over its duration,
    // flipping each stage through setWeatherLive() so the rain overlay / audio /
    // lighting / AI grip all follow, and frame.wetness ramps via the existing
    // per-frame ramp. Ticked from game.js update() on the fixed physics clock,
    // so it also runs under __apex.headless.
    //
    // WETNESS IS A LAGGED STATE, not the arc's linear ramp. The ramp is the
    // TARGET (from w0 — the road's wetness when the arc was armed — to the
    // destination's over `dur`); the road chases it as a first-order lag that
    // wets quickly and dries ~4.5x slower, because standing water takes laps to
    // clear once rain stops (the slick crossover comes laps after a shower:
    // https://www.pirelli.com/global/en-ww/race/when-it-s-time-to-change-from-slick-to-wet-tyres-in-formula-1 ).
    // The lag is solved in CLOSED FORM on the arc's elapsed time (wetAt), so it
    // is a pure function of the clock — frame-rate independent, and identical
    // on every peer sharing it. The stage (raceWeather: sky, announce, rain
    // loop) is read OFF that wetness with the tyre model's own thresholds, so
    // the road can no longer be inter-wet under a sky that still reads dry. An
    // arc stays armed past `dur` until the road has settled on its target.
    const SETTLE = 0.005;              // |wetness - target| that ends an arc
    const RAINING = 0.72;   // the full-rain particle tier
    const reseedRain = (vw) => { if (typeof Particles !== "undefined" && Particles.rainSeed) Particles.rainSeed(!arc && vw < RAINING); };
    // Road wet gates: treadOf's ladder (1 inters at WET_ROAD, 2 wets at RAIN; #9198 row 5).
    // isWetRoad is isWetAt with no car: the lap mean.
    const isWetAt = (c) => treadOf(c ? wetnessAt(c.s, c.x) : wetness()) > 0;
    // DRIZZLE tier on a (re)start (inter road, no arc); distinct from reseedRain.
    const seedDrizzle = () => Particles.rainSeed(!arc && treadOf(wetness()) === 1);
    // Precipitation is independent of grip: rain can arrive on a dry road or
    // stop above standing water. Never infer falling drops from the road.
    const _vr = { w: 0, wet: false, raining: false };
    function viewRain() {
      const w = viewRainfall(); _vr.w = w; _vr.wet = w > 0.01; _vr.raining = w >= RAINING;
      return _vr;
    }

    /** Atmospheric intensity, 0..1.5 (storm), at a car's position in metres.
     *  Read only the shared arc clock, including soft local shower fringes. */
    function rainfallAt(s) {
      const a = arc;
      if (!a) return intOf(G.raceWeather);
      const f = progress(a), peak = intAt(a, f);
      if (a.r0s && hasRC()) {
        const len = G.track && G.track.total;
        const start = Number.isFinite(s) && len > 0 ? RainCells.sample(a.r0s, s / len) : a.i0;
        return start + (intOf(a.to) - start) * f;
      }
      if (!a.cell || !hasRC()) return peak;
      const len = G.track && G.track.total;
      const baseRain = typeof a.i0 === "number" ? a.i0 : intOf(a.from);
      const frac = Number.isFinite(s) && len > 0 ? s / len : a.cell.c0 + a.cell.v * a.t / a.cell.total;
      return baseRain + (peak - baseRain) * RainCells.strength(a.cell, frac, a.t);
    }
    const coverProjection = {}, coverRoad = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0] };
    function sheltered(eye) {
      const track = G.track, bore = track && track.def && track.def.rainShelter;
      if (!bore) return false;
      Tracks.project(track, eye[0], eye[2], null, eye[1], coverProjection);
      const frac = coverProjection.s / track.total;
      if (frac < bore.start || frac > bore.end) return false;
      Tracks.sample(track, coverProjection.s, coverRoad);
      const height = eye[1] - coverRoad.p[1] - coverProjection.lat * coverRoad.r[1];
      return coverProjection.dist <= coverRoad.hw + bore.shoulderWidth && height >= 0 && height < bore.clearance;
    }
    function viewRainfall() { return rainfallAt(G.player && G.player.s); }
    /** The largest |segment − target| of a local arc (the scalar's own gap otherwise). */
    function maxDev(a, target) {
      if (!(local(a) && hasRC())) return Math.abs(wetness() - target);
      const g = segs(a);
      let m = 0;
      for (let i = 0; i < g.length; i++) m = Math.max(m, Math.abs(g[i] - target));
      return m;
    }
    // What a weather means as wetness, and the tread ladder that splits it:
    // TyreModel's own (wetValue via wetness(w, null); treadFor — WET_ROAD inter,
    // RAIN full wet), with treadFallback for a VM with no tyre model.
    const treadOf = (w) => hasTM() ? TyreModel.treadFor(null, w) : treadFallback(w);
    // THE SHARED RACE CLOCK. game.js snaps raceT to the host's wall clock in a
    // friend race; summed sim dt drops time to the 5-step cap and background
    // tabs, so two peers summing dt walked different wetness → different grip.
    // A stub G without raceT (unit VMs) runs on summed dt instead.
    let ownT = 0;
    const now = () => Number.isFinite(G.raceT) ? G.raceT : ownT;
    /** Progress of the change, 0 while a late start is still to come. */
    const progress = (a) => Math.min(1, Math.max(0, a.t / a.dur));

    /** Seconds into `a` at which the road turns inter-wet (0.25): 0 if it
     *  already is, null if this arc never gets there — what the engineer's
     *  "rain in N laps" counts to. Monotone within one arc, so bisection. */
    function wetInOf(a) {
      if (local(a)) return wetInLocal(a);
      if (treadOf(a.w0) >= 1) return 0;
      if (treadOf(w1Of(a)) < 1) return null;
      let lo = 0, hi = a.dur + 20 * TAU_WET;
      for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (treadOf(wetAt(a, m)) >= 1) hi = m; else lo = m; }
      return hi;
    }
    /** game.js trackWetness(): the live road wetness — the LAP MEAN under a
     *  local shower (what tread advice and pit calls read, so a half-wet lap is
     *  a dilemma, not a verdict). No arc → the weather's own value. Cached per
     *  arc.t (gripMult reads it per car, per step), else per weather (#5055). */
    let _sw = null, _sv = 0;
    function wetness() {
      const a = arc;
      if (!a) {
        const w = G.raceWeather;
        if (w !== _sw) { _sv = wetOf(w); _sw = w; }
        return _sv;
      }
      if (typeof a.w0 !== "number") adopt(a);
      if (a._wt !== a.t) {
        a._wt = a.t;
        if (local(a)) { const g = segs(a); let m = 0; for (let i = 0; i < g.length; i++) m += g[i]; a._w = m / g.length; }
        else a._w = wetAt(a, a.t);
      }
      return a._w;
    }

    // ── Localized rain (js/race/rain-cells.js) ──────────────────────────────
    // An arc is LOCAL when it carries a rain cell (a MIXED shower) or a per-
    // segment start (`w0s`: a re-target of a local arc, so a half-wet lap is
    // not flattened to its mean). Then the road is a grid of RainCells.SEGS
    // segments, each with WeatherArc's exact closed-form lag; otherwise every
    // position reads the one scalar above, exactly as before.
    const local = (a) => !!a && (!!a.cell || !!a.w0s);
    /** The segment grid at the arc's own clock, cached per arc.t.
     *  Without the memo, wetnessAt rebuilt SEGS per car; netplay shares raceT +
     *  plan only, never `_sg` (#4270). */
    function segs(a) {
      if (a._st !== a.t || !a._sg) {
        const n = a.w0s ? a.w0s.length : RainCells.SEGS;
        const g = a._sg && a._sg.length === n ? a._sg : new Float64Array(n);
        for (let i = 0; i < n; i++) g[i] = segAt(a, i, n, a.t);
        a._sg = g; a._st = a.t;
      }
      return a._sg;
    }
    /** Road wetness at arc position `s` (metres) — the SURFACE under that car.
     *  Global weather (no local arc) is the scalar wetness(). */
    function wetnessAt(s, x) {
      const a = arc, len = G.track && G.track.total;
      let w = wetness();
      if (local(a) && hasRC() && len > 0 && Number.isFinite(s)) {
        if (typeof a.w0 !== "number") adopt(a);
        w = RainCells.sample(segs(a), s / len);
      }
      const k = grooveK(s);
      return k > 0 && Number.isFinite(x) && len > 0 && Number.isFinite(s) ? w * (1 - k * DRYLINE_K * dryLine(s / len, x) * Math.sqrt(Math.max(0, 1 - w))) : w;
    }
    // A settling arc fades the groove over DRYLINE_FADE_S (race clock), not one tick (-8.7 % grip); other ends cut.
    const DRYLINE_FADE_S = 5;
    let grooveEnd = null;   // { at, a }: when the last arc let go, and the arc, whose line fades from what it had
    function settle() { grooveEnd = { at: now(), a: arc }; arc = null; }
    function grooveFade() {
      if (grooveEnd == null) return 0;
      const e = now() - grooveEnd.at;
      if (!(e >= 0) || e >= DRYLINE_FADE_S) { grooveEnd = null; return 0; }
      return 1 - e / DRYLINE_FADE_S;
    }
    /** How much of the line (0..1) arc `a` has at `s` metres: the share of the last DRYLINE_FADE_S its road was NOT
     *  getting wetter, so the line fades in and out linearly and grip never steps. The actual rate decides
     *  (RainCells.wettingS), never the target's direction: LEARN's held road (rain-groove.js) is steady under a
     *  wetter target. Per segment under a local shower. `k0` is the line the road had when the arc was armed. */
    function grooveOf(a, s) {
      const len = G.track && G.track.total;
      if (!hasRC()) return 0;
      const n = a.w0s ? a.w0s.length : local(a) ? RainCells.SEGS : 1;
      if (a._kt !== a.t || !a._kg || a._kg.length !== n) {
        if (typeof a.w0 !== "number") adopt(a);
        const g = a._kg && a._kg.length === n ? a._kg : new Float64Array(n), t = Math.max(0, a.t), run = Math.min(t, DRYLINE_FADE_S);
        for (let i = 0; i < n; i++) {
          const k0 = a.k0s ? a.k0s[i % a.k0s.length] : a.k0 ?? 1;
          g[i] = Math.min(1, Math.max(0, (k0 * (DRYLINE_FADE_S - run) + run - RainCells.wettingS(segP(a, i), RainCells.segFrac(i, n), t, DRYLINE_FADE_S)) / DRYLINE_FADE_S));
        }
        a._kg = g; a._kt = a.t;
      }
      return n === 1 || !(len > 0) || !Number.isFinite(s) ? a._kg[0] : RainCells.sample(a._kg, s / len);
    }
    /** The line at `s` now: the live arc's, else what the last one left, fading; 0 in fixed weather. */
    function grooveK(s) {
      if (arc) return grooveOf(arc, s);
      const f = grooveFade();
      return f > 0 ? f * grooveOf(grooveEnd.a, s) : 0;
    }
    // The drying line (grooveX, dryLine, DRYLINE_K) is module-level and pure: see above create().
    /** What the VIEW stands on: the followed car's (camera's) position, so the
     *  rain starts and stops as you drive into and out of a shower. */
    function viewWetness() {
      const p = G.player;
      return p && Number.isFinite(p.s) ? wetnessAt(p.s, p.x) : wetness();
    }
    /** The wettest segment: what the SKY shows (a shower anywhere darkens the
     *  circuit's one sky) and what ends a local arc once it has dried. */
    function wetMax(a) {
      const g = segs(a);
      let m = 0;
      for (let i = 0; i < g.length; i++) if (g[i] > m) m = g[i];
      return m;
    }
    /** Per-sector picture for the engineer / forecast: [{sector, wet, raining}],
     *  1-based on the circuit's own splits. null when the rain is lap-wide. */
    function rainSectors() {
      const a = arc;
      if (!local(a) || !hasRC()) return null;
      if (typeof a.w0 !== "number") adopt(a);
      const def = G.track && G.track.def;
      return RainCells.sectors(segs(a), a.cell, a.t, def && def.sectors);
    }
    /** The LAP MEAN of a local arc's segments, `t` s in. */
    function meanAt(a, t) {
      const n = a.w0s ? a.w0s.length : RainCells.SEGS;
      let m = 0;
      for (let i = 0; i < n; i++) m += segAt(a, i, n, t);
      return m / n;
    }
    /** wetInOf for a local arc: the first second the LAP MEAN turns inter-wet
     *  (treadFor's crossing — when the tread advice flips), null if a narrow
     *  shower never wets enough of the lap. The mean rises then falls (the
     *  shower passes), so a 2 s scan finds the bracket and bisection the edge. */
    function wetInLocal(a) {
      const mean = (t) => meanAt(a, t);
      if (treadOf(mean(0)) >= 1) return 0;
      const end = (a.cell ? a.cell.life : a.dur) + 10 * TAU_WET;
      for (let t = 2; t <= end; t += 2) {
        if (treadOf(mean(t)) >= 1) {
          let lo = t - 2, hi = t;
          for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (treadOf(mean(m)) >= 1) hi = m; else lo = m; }
          return hi;
        }
      }
      return null;
    }
    /** When a shower's road is back to slicks: the second the LAP MEAN falls below inter-wet for good. Null with no
     *  cell, on a wet start, or when the mean never turned. Read after a.wetIn. The mean can dip and rise again under
     *  the cloud; past cell.life every segment only dries, so an inter-wet road there has one crossing. */
    function dryInLocal(a) {
      if (!a.cell || !hasRC() || !(a.wetIn > 0) || treadOf(a.w0) >= 1) return null;
      const wet = (t) => treadOf(meanAt(a, t)) >= 1;
      let lo = a.cell.life, hi = lo + 10 * tauDOf(a);
      if (!wet(lo)) { do { hi = lo; lo = Math.max(a.wetIn, lo - 2); } while (lo > a.wetIn && !wet(lo)); }
      for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (wet(m)) lo = m; else hi = m; }
      return hi;
    }
    // An arc assigned from outside (G.weatherArc = a restored tuner snapshot).
    function adopt(a) {
      a.w0 = wetOf(a.from); a.seq = a.seq || arcSeq(a.from, a.to); a.wetIn = wetInOf(a); a.dryIn = dryInLocal(a);
      if (typeof a.i0 !== "number") a.i0 = intOf(a.from);
    }
    /** The arc's atmospheric intensity at progress f (0..1). */
    const intAt = (a, f) => {
      const i0 = typeof a.i0 === "number" ? a.i0 : intOf(a.from);
      if (a.cell && a.t >= a.cell.life) return i0;   // the shower has passed: no cloudburst over a drying road
      return i0 + (intOf(a.to) - i0) * f;
    };
    /** The stage the sky shows at road wetness `w`. Between two dry-side
     *  conditions (overcast ↔ fog) wetness never moves, so that walk keeps
     *  flipping its stage list by time. */
    function stageFor(a, w, f) {
      const w0 = wetOf(a.from), w1 = w1Of(a);
      if (w0 === 0 && w1 === 0 && !(a.w0 > 0)) return a.seq[Math.min(a.seq.length - 1, Math.floor(f * a.seq.length))];
      const tread = treadOf(w);
      // A local storm that has passed leaves a soaked road, not rain: never announce RAIN as the drops stop (#14764).
      if (tread >= 2 && !(a.cell && a.to === "storm" && a.t >= a.cell.life)) return intAt(a, f) >= STORM_AT ? "storm" : "rain";
      if (tread >= 1) return "wet";
      return w1 === 0 ? a.to : w0 === 0 ? a.from : "dry";
    }

    /** Arm an arc. A call while one is live RE-TARGETS it: the new ramp starts
     *  from the road's wetness NOW, not `from`'s nominal value, so grip does
     *  not jump; and `from === to` is then allowed — a dry→rain arc still
     *  reading "dry" can be sent back to dry. An arc armed outside a race
     *  starts at the green (raceT 0, the instant every peer zeroes). */
    function startArc(from, to, dur) {
      if (!IDS.includes(from) || !IDS.includes(to)) return null;
      const live = !!arc;
      const w0 = live ? wetness() : wetOf(from);
      const i0 = live ? intAt(arc, progress(arc)) : intOf(from);
      if (from === to && (!live || (Math.abs(w0 - wetOf(to)) < SETTLE && Math.abs(i0 - intOf(to)) < SETTLE))) {
        if (live) { settle(); if (G.raceWeather !== to) setWeatherLive(to, true); }
        return null;
      }
      const t0 = (typeof G.raceT === "number" && G.state !== "race") ? 0 : now();
      const w0s = live && local(arc) && hasRC() ? Float64Array.from(segs(arc)) : null;
      // Keep a bounded snapshot of the cloud as well as the surface on a local
      // re-target, so rain does not suddenly appear over the dry sectors.
      const r0s = w0s && G.track ? Float64Array.from({ length: 128 }, (_, i) => rainfallAt(RainCells.segFrac(i, 128) * G.track.total)) : null;
      const len = G.track ? G.track.total : 0, k0 = grooveK();
      const k0s = w0s ? w0s.map((_, i) => grooveK(RainCells.segFrac(i, w0s.length) * len)) : null;
      const temps = live && hasTM() ? TyreModel.arcTemps(arc) : null;   // air and asphalt too (#9140 H3)
      arc = { from, to, t: 0, dur: Math.max(1, dur || 60), seq: arcSeq(from, to), w0, i0, k0, t0, _tt: 0, tauD: tauDFor(capLaps()), wet: live && arc.wet, ...temps };   // the rain on show: tick 1 never restarts it (#11574 H6)
      if (w0s) { arc.w0s = w0s; arc.k0s = k0s; }
      if (r0s) arc.r0s = r0s;
      arc.wetIn = wetInOf(arc); arc.dryIn = dryInLocal(arc);
      // A bare arc IN A RACE (the agent's weatherArc, real-race's rain call) has
      // no chip pick recorded: keep the weather it replaced, so endSession() puts
      // it back instead of leaving the next race at a mid-arc stage (#6881 R11).
      // Not in the menu: a chip pick made after it would lose to restoreBase().
      if (!live) {
        const set = G.raceWeather !== from, race = G.state === "race";
        if (race) base ??= G.raceWeather;
        if (set) setWeatherLive(from);
        if (set || race) arc.wet = viewRain().wet;   // effects on show: setWeatherLive's, else the race start's
      }
      return arc;
    }
    function tick(dt) {
      // render() is the ONE producer of frame.wetness (it feeds the shaders at
      // the frame rate); the physics tick only stands in for it when no render
      // runs (headless look=drive), else the lag integrated twice per frame and
      // ramped at ~2x the 0.8/s that frame.rain uses.
      if (dt > 0) ownT += dt;
      if (G.headlessMode) syncWetness(dt, !dt);   // headless step(0) is the agent's explicit settle
      if (!arc) return;
      if (typeof arc.w0 !== "number") adopt(arc);
      // Progress is READ off the shared clock, never summed. A written arc.t
      // (a test, the tuner, a seek) re-bases t0 so the poke sticks.
      if (arc.t0 == null || arc.t !== arc._tt) arc.t0 = now() - (arc.t || 0);
      arc.t = arc._tt = Math.max(-(arc.start || 0), now() - arc.t0);
      const f = progress(arc);
      const loc = local(arc) && hasRC();
      const w = loc ? wetMax(arc) : wetness();   // a local shower: the sky shows its wettest segment
      const want = stageFor(arc, w, f);
      if (G.raceWeather !== want) { setWeatherLive(want, true); G.announce("WEATHER: " + want.toUpperCase(), 2, "info"); }
      // Drops and audio follow the cloud; the wet road and spray persist.
      const vr = viewRain();
      // A local shower's sector picture, published ON THE ARC (G.weatherArc.sectors / .where) for the engineer
      // and the forecast — refreshed every 0.5 s of arc time, not per step.
      if (loc && !(Math.abs(arc.t - (arc._secT ?? -1)) < 0.5)) {
        arc._secT = arc.t; arc.sectors = rainSectors();
        arc.where = arc.sectors ? arc.sectors.filter((o) => o.raining).map((o) => o.sector) : null;
      }
      if (vr.wet !== arc.wet) showRain(vr);
      arc.wet = vr.wet; arc.raining = vr.raining;
      if (arc.cell) {
        // A shower ENDS: past its life every segment dries back to the start
        // weather, and once the wettest is there the arc lets go of the road.
        if (arc.t >= arc.cell.life && maxDev(arc, arc.w0) < SETTLE) {
          if (G.raceWeather !== arc.from) setWeatherLive(arc.from, true);
          settle();
        }
      } else if (f >= 1 && maxDev(arc, w1Of(arc)) < SETTLE) {
        if (G.raceWeather !== arc.to) setWeatherLive(arc.to, true);
        settle();   // weather stays at `to`
      }
    }

    // Continuous track wetness → frame.wetness for every renderer. LightKnobs.LT
    // wetness ≥ 0 is the LIVE tuner / localStorage diagnostic pin only — shipped
    // LightPresets must leave the knob at AUTO (−0.05) so dry cannot look wet.
    function syncWetness(dt, snap) {
      const frame = G.frame;
      if (!frame) return;
      GameAudio.setRainLevel(viewRainfall());
      const pin = syncSegs(frame, dt, snap);   // the tuner pin, read once (syncSegs)
      if (pin != null) {
        frame.wetness = pin;
        return;
      }
      // The VIEW's road: the lap mean (trackWetness) unless a local shower makes it position-dependent.
      const wetTarget = (local(arc) || (G.player && Number.isFinite(G.player.x))) && hasRC() ? viewWetness() : (G.trackWetness ? G.trackWetness() : 0);
      const cur = frame.wetness || 0;
      // dt 0 (the photo studio's render(0) pump) HOLDS: a paused frame must not
      // jump the puddles (#6881 R6). Only `snap` (the race start, an agent's
      // headless step(0)) jumps, so a rain race's first frame is wet instead of
      // fading in over ~3-4 s under full-wet grip (#6881 R2).
      frame.wetness = cur + (wetTarget - cur) * (snap ? 1 : dt > 0 ? Math.min(1, dt * 0.8) : 0);
    }

    // ── Per-segment road wetness (#6909 phase 1: data only) ─────────────────
    // frame.wetness is ONE value, the view car's road, so a soaked sector ahead
    // reads dry until the camera drives in. frame.wetnessSegs carries the road
    // along the whole lap beside it: WET_SEGS equal arc segments, segment i
    // centred on lap fraction (i + 0.5) / WET_SEGS (RainCells.segFrac), each the
    // along-lap wetness there — no drying line (that is lateral, per car). Fixed
    // length, so a renderer can bind it as a uniform array; lap-wide weather
    // fills every slot with the lap value. TLX's road samples it (phase 2).
    const _segT = new Float64Array(WET_SEGS);
    /** frame.wetnessSegs, from syncWetness: the tuner pin fills every slot; else
     *  the same ramp as frame.wetness — 0.8/s, `snap` jumps, dt <= 0 HOLDS (a
     *  paused render(0) frame, #6881 R6) — so a settle or a chip cut eases per
     *  segment exactly as the global value does. A fresh array seeds snapped.
     *  frame.wetnessLap is the lap length the segments span (s / it = lap
     *  fraction; the TLX road reads both, #6909 phase 2), 0 with no track.
     *  @returns the tuner pin's wetness, else null. */
    function syncSegs(frame, dt, snap) {
      let out = frame.wetnessSegs;
      if (!(out instanceof Float32Array) || out.length !== WET_SEGS) { out = frame.wetnessSegs = new Float32Array(WET_SEGS); snap = true; }
      frame.wetnessLap = G.track && G.track.total > 0 ? G.track.total : 0;
      const lt = typeof LightKnobs !== "undefined" && LightKnobs ? LightKnobs.LT : null;
      const pin = lt && typeof lt.wetness === "number" && lt.wetness >= 0 ? lt.wetness : null;
      // THE DRYING LINE for the road (#7743): wetnessAt's k at the view (one value for the lap: under a local shower
      // the far sectors borrow it); 0 under the tuner pin (one even wetness). The renderer draws the lateral term per road fragment from grooveX and
      // DRYLINE_K / DRYLINE_W (js/render/three/tsl-lit.js). Weather state only; the slots stay along-lap.
      frame.wetnessGroove = pin != null ? 0 : grooveK(G.player && G.player.s);
      if (pin != null) { out.fill(pin); return pin; }
      const step = snap ? 1 : dt > 0 ? Math.min(1, dt * 0.8) : 0;
      if (step === 0) return null;
      const tgt = sectorWetness(_segT);
      for (let i = 0; i < WET_SEGS; i++) out[i] += (tgt[i] - out[i]) * step;
      return null;
    }
    /** Target wetness per arc segment into `out` (length WET_SEGS), unlagged.
     *  A local shower resamples the rain-cell grid; otherwise the lap value. */
    function sectorWetness(out) {
      out = out || new Float64Array(WET_SEGS);
      const a = arc;
      if (local(a) && hasRC()) {
        if (typeof a.w0 !== "number") adopt(a);
        const g = segs(a);
        for (let i = 0; i < WET_SEGS; i++) out[i] = g.length === WET_SEGS ? g[i] : RainCells.sample(g, (i + 0.5) / WET_SEGS);
      } else {
        const w = G.trackWetness ? G.trackWetness() : wetness();
        for (let i = 0; i < WET_SEGS; i++) out[i] = w;
      }
      return out;
    }

    return {
      setWeatherLive, setTimeOfDay, weather,
      startArc, tick, syncWetness, wetness, wetnessAt, isWetRoad: isWetAt, isWetAt, seedDrizzle, sectorWetness, dryLine, viewWetness, rainfallAt, viewRainfall, sheltered, rainSectors, planFor, previewPlan, previewArc, startChangeable, endChangeable, restoreBase, endSession, swapLive,
      get arc() { return arc; }, set arc(v) { arc = v; grooveEnd = null; if (!arc) setWeatherLive(G.raceWeather); },
      get changeable() { return changeable; }, set changeable(v) { changeable = v; },
      get plan() { return plan; }, set plan(v) { plan = v; },
    };
  }
  return { create, arcSeq, showerStopPays, grooveX, dryLine, LADDER, IDS, TARGETS, WET_SEGS, treadFallback, wetAt, startFor, tauDFor, TAU_WET, TAU_DRY };
})();
Object.freeze(WeatherArc);

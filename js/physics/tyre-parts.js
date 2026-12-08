/* Apex 26 — TYRE PARTS: tyre temperature and the wet ladder, the two halves
 * TyreModel re-exports. js/physics/tyre-model.js binds every name here under
 * the same name: TYRE TEMPERATURE (the two-state surface/bulk thermal model,
 * graining and blistering, the arc's air and track temperatures) and THE WET
 * LADDER (road wetness, weather grip by tread, which tread the road asks for,
 * aquaplaning). Carved out of tyre-model.js with behaviour unchanged (#7151; #6608 row 11,
 * #6483 row 7; Bryce's D-B a): tests/unit/tyre-model.test.mjs §CARVE PIN holds
 * every number bit-for-bit. Pure functions and constants, no state but the
 * aquaInto scratch. Callers read TyreModel, not this file: TyreModel binds
 * these at eval, so this loads first (manifest HARD_EDGES).
 *
 * THE ARC MUST NOT REACH THE DRIVER (AGENTS.md §Physics): nothing here reads
 * the track's curvature or the racing line.
 */
const TyreParts = (function () {
  "use strict";

  const clamp = M4.clamp;
  // A non-finite input (a corrupt rating, a hook handing back NaN) must cost one
  // neutral tick, not poison the wear integral: clamp() passes NaN through, and
  // 0 * Infinity is NaN. Finite values are returned untouched.
  const fin = (v, d) => (typeof v === "number" && isFinite(v) ? v : d);
  // The life curve's pivot (TyreModel lifeOf / deriveLife): a medium set. The
  // thermal window below is keyed on it, so it lives here and TyreModel binds it.
  const LIFE_MID = 0.88;

  // ── TEMPERATURE ───────────────────────────────────────────────────────────
  // TWO STATES, and the second one is not decoration. Real tyres fail in two
  // opposite ways that a single temperature cannot tell apart
  // (docs/research/TYRE-STRATEGY-DESIGN.md §2.2): GRAINING is SURFACE damage
  // from cold or sliding rubber, costs 0.1-0.3 s/lap, and drives itself clean
  // again; BLISTERING is BULK damage from a core that got too hot, costs
  // 1 s/lap or more, and never recovers. One state gives you one failure and
  // therefore no decision — with two, backing off is a real move.
  //
  // What this buys, in the order it matters:
  //   1. THE OUT-LAP. A fresh set leaves the pits at blanket temperature and is
  //      worth ~0.4-0.6 s less than a warm one for a lap or so. That is the
  //      counterweight the undercut needs: without it a stop is free and always
  //      correct, which is a worse game than the one with the trade in it.
  //   2. PUSH VS MANAGE. Overheat a set and it goes off NOW and comes back if
  //      you ease — the one tyre decision a 5-lap race can contain.
  //   3. COMPOUND CHARACTER. Softs switch on in about a lap, hards take two or
  //      three, so the compound choice reaches the out-lap too.
  //
  // Degrees Celsius, because that is the unit the research is in and the unit a
  // HUD can show. Everything is 0/no-op while the setting is off.
  const T_AMBIENT = { dry: 30, overcast: 22, fog: 18, wet: 16, rain: 13 };
  const T_BLANKET = 70;      // FIA max blanket temperature; where a fresh set starts
  // Optimum window, per compound. Real slicks want 90-140 C by compound and the
  // usable band between "too cold to grip" and "too hot to survive" is only
  // 15-20 C wide. Softer compounds work cooler, so the optimum is derived from
  // `life` — the same number the whole model is keyed on — rather than authored
  // twice. Soft (0.48) lands ~91 C, medium (0.88) 105 C, hard (1.05) ~111 C.
  // Treaded tyres work cold: own optimum by `tread` (1 inter, 2 wet), not the slick line (#7741).
  const T_OPT_MID = 105, T_OPT_SPAN = 35, T_WINDOW = 18;
  function optTemp(life, tread) { return [, 75, 60][tread] || T_OPT_MID + T_OPT_SPAN * ((life == null ? LIFE_MID : life) - LIFE_MID); }

  // Heating is slip power: how hard the tyre is working times how fast the car
  // is going. Cooling is airflow toward ambient AND conduction toward the
  // track surface — asphalt runs warmer than air in the dry and near air when
  // wet (oxiphysics: Q_gen = slip_force·slip_speed, Q_cool = k·(T − T_sink);
  // docs.rs/oxiphysics-vehicle tire.rs TireTemperatureModel). Calibrated so a
  // clean racing lap settles inside the window from a 30 C ambient, and a
  // blanket-warm set reaches it in about a lap.
  //
  // HEAT_ROLL is the free-rolling / load·speed term that kept clean-lap
  // equilibria; HEAT_SLIP adds the oxiphysics slip_force·slip_speed term on top
  // (slide × load × vFrac). Both are starters to tune. COOL_V is deliberately
  // small: cooling rises with airflow, but heating rises with speed too, and a
  // large COOL_V makes them cancel until temperature stops depending on pace
  // at all. At 1.5 a flat-out lap equilibrated at 144 C against a 100 C
  // optimum — measured, and the reason both this and HEAT_K came down.
  const HEAT_K = 7.8, HEAT_ROLL = 1.0, HEAT_SLIP = 0.55;
  const COOL_V = 0.8;
  // Fraction of the thermal sink that is the asphalt (rest is air). oxiphysics
  // cools toward one ambient; we blend air + track so a hot dry surface holds
  // heat and a wet/cold one pulls it down, without a second coefficient that
  // would break the coolFor equilibrium solve.
  const SINK_TRACK = 0.45;
  // Track surface above air temperature by weather. Dry asphalt under sun is
  // the biggest delta; rain closes the gap.
  const T_TRACK_DELTA = { dry: 18, overcast: 10, fog: 5, wet: 3, rain: 1 };
  /** Track/air temperature for the current conditions. While a weather arc
   *  runs it moves WITH the arc, as the road's wetness does (TyreModel
   *  wetness): read off raceWeather alone it jumped 30 -> 13 C on the tick
   *  the weather flipped, minutes before the road was wet. */
  const tAmb = (w) => T_AMBIENT[asRain(w)] ?? T_AMBIENT.dry;
  const tTrackDelta = (w) => T_TRACK_DELTA[asRain(w)] ?? T_TRACK_DELTA.dry;
  // Progress of the temperature blend. A local shower (arc.cell) outlives its ramp and then dries back to the
  // start weather with weather-arc.js's TAU_DRY lag; holding f = 1 until the arc let go stepped the air 13 -> 30 C
  // and the asphalt 14 -> 48 C in one tick (R1, LIVE-DEBUGGER-RACE-2026-10-16).
  const TAU_DRY = 36;
  function arcFrac(arc) {
    if (arc.cell && arc.t >= arc.cell.life) return Math.exp(-(arc.t - arc.cell.life) / TAU_DRY);
    return clamp(arc.t / arc.dur, 0, 1);
  }
  // A re-targeted arc starts at amb0/trk0, the temperatures when armed (arcTemps of the arc it replaced, #9140 H3).
  function ambientAt(arc, weather) {
    if (!(arc && arc.dur > 0 && arc.from && arc.to)) return tAmb(weather);
    const a0 = arc.amb0 ?? tAmb(arc.from);
    return a0 + (tAmb(arc.to) - a0) * arcFrac(arc);
  }
  function trackTempAt(arc, weather, a) {
    if (!(arc && arc.dur > 0 && arc.from && arc.to)) return a + tTrackDelta(weather);
    const d0 = arc.trk0 != null ? arc.trk0 - arc.amb0 : tTrackDelta(arc.from);
    return a + d0 + (tTrackDelta(arc.to) - d0) * arcFrac(arc);
  }
  const arcTemps = (arc, amb0 = ambientAt(arc)) => ({ amb0, trk0: trackTempAt(arc, 0, amb0) });
  // The carcass follows the surface slowly and sheds heat slowly: a ~35 s time
  // constant against the surface's ~9 s. That gap IS the graining/blistering
  // distinction — the surface can be cold while the core is fine, and the core
  // can be cooking while the surface reads normal.
  const EXCH = 0.020, COOL_B = 0.008;
  // Softer compounds switch on faster (about a lap against two or three).
  function warmRate(life) { return clamp(1.35 - 0.4 * ((life == null ? LIFE_MID : life) / LIFE_MID), 0.7, 1.5); }

  // EACH COMPOUND EQUILIBRATES NEAR ITS OWN WINDOW at racing load, and that has
  // to be built in rather than hoped for. Scaling only the HEAT by warmRate made
  // a soft both heat faster AND want less heat, so it settled 19 C ABOVE its
  // window and was permanently overheating — measured at 128 C against a 91 C
  // optimum. Cooling is therefore solved for: given the reference lap below,
  // pick the cooling coefficient that puts equilibrium on the optimum. What
  // still differs between compounds is the TIME CONSTANT (both terms scale
  // together), which is exactly the "softs switch on in a lap, hards in three"
  // the research describes.
  //
  // "Near": the solve omits tempInto's EXCH drain, so a dry slick settles 2-5 C UNDER it, inside T_WINDOW (unit-pinned).
  //
  // The reference SINK is fixed at dry air+track on purpose: solving against
  // the live weather would put every compound on its optimum in every weather,
  // and a cold track is supposed to give you a cold tyre. Reference assumes a
  // clean lap (slide ≈ 0) so HEAT_ROLL alone sets the equilibrium; HEAT_SLIP
  // only fires when the car is actually sliding. Inter/wet solve against wet/rain, so they run hot in the dry.
  const T_REF_LOAD = 1.10, T_REF_V = 0.95;
  function sinkOf(amb, track) {
    const tr = track != null && isFinite(track) ? track : amb;
    return (1 - SINK_TRACK) * amb + SINK_TRACK * tr;
  }
  function coolFor(life, tread) {
    const wx = [, "wet", "rain"][tread] || "dry", refAmb = T_AMBIENT[wx];
    const refSink = sinkOf(refAmb, refAmb + T_TRACK_DELTA[wx]);
    const rise = Math.max(20, optTemp(life, tread) - refSink);
    return HEAT_K * warmRate(life) * HEAT_ROLL * T_REF_LOAD * T_REF_V / ((1 + COOL_V * T_REF_V) * rise);
  }

  /** One tick of the two-state thermal model. Returns [surface, bulk] in C.
   *  `slide` is body-slip intensity 0..1 (human only); `track` is asphalt °C; `tread` 1 inter, 2 wet. */
  function stepTemp(ts, tb, { load, vFrac, amb, track, life, slide, dt, tread }) {
    return tempInto([0, 0], ts, tb, load, vFrac, amb, track, life, slide, dt, tread);
  }
  // stepTemp's body, writing [surface, bulk] into `out` (update() passes one
  // scratch pair per instance: 22 cars x 60 Hz of fresh arrays otherwise).
  // Both are computed from the OLD ts/tb before either is written, so passing
  // the car's own state in and assigning out[] after cannot alias.
  function tempInto(out, ts, tb, load, vFrac, amb, track, life, slide, dt, tread) {
    const w = warmRate(life);
    const v = clamp(vFrac, 0, 1);
    const ld = Math.max(0, load);
    const sl = clamp(slide || 0, 0, 1);
    // Q_gen ≈ rolling (load·v) + slip_force·slip_speed (slide·load·v).
    const heat = HEAT_K * w * (HEAT_ROLL * ld * v + HEAT_SLIP * sl * ld * v);
    const sink = sinkOf(amb, track);
    const cool = coolFor(life, tread) * (1 + COOL_V * v) * (ts - sink);
    const ns = ts + (heat - cool - EXCH * (ts - tb)) * dt;
    const nb = tb + (EXCH * (ts - tb) - COOL_B * (tb - amb)) * dt;
    // Finite guard: M4.clamp passes NaN through (comparisons are false), so a
    // pathological dt (or NaN heat term) would poison tyreTs/tyreTb forever
    // and take grip with it. Fall closed to the previous finite state / 0.
    out[0] = Number.isFinite(ns) ? clamp(ns, -40, 400) : (Number.isFinite(ts) ? ts : 0);
    out[1] = Number.isFinite(nb) ? clamp(nb, -40, 400) : (Number.isFinite(tb) ? tb : 0);
    return out;
  }

  // Grip against the window. Quadratic either side so the edges are forgiving
  // and the extremes are not; TEMP_FLOOR stops a stone-cold set from being
  // undriveable rather than merely slow.
  const COLD_PEN = 0.12, HOT_PEN = 0.12, TEMP_SPAN = 40, TEMP_FLOOR = 0.80;
  function tempGrip(ts, life, tread) {
    if (ts == null) return 1;
    const opt = optTemp(life, tread);
    const cold = Math.max(0, (opt - T_WINDOW) - ts) / TEMP_SPAN;
    const hot = Math.max(0, ts - (opt + T_WINDOW)) / TEMP_SPAN;
    return clamp(1 - COLD_PEN * cold * cold - HOT_PEN * hot * hot, TEMP_FLOOR, 1);
  }

  // GRAINING accumulates when the SURFACE is below its window and the tyre is
  // sliding — cold rubber tears rather than keys into the road — and heals once
  // the surface is back in the window. Recoverable by construction.
  // BLISTERING accumulates when the BULK is over its limit and never heals.
  const GRAIN_RATE = 0.055, GRAIN_HEAL = 0.02, GRAIN_GRIP = 0.05;
  const BLIST_OVER = 35, BLIST_RATE = 0.0012, BLIST_GRIP = 0.14;
  // Destructuring fronts over positional bodies: update() calls the bodies, no literal per car per step.
  function stepGrain(grain, { ts, life, slide, dt, tread }) { return grainStep(grain, ts, life, slide, dt, tread); }
  function stepBlister(blister, { tb, life, dt, tread }) { return blisterStep(blister, tb, life, dt, tread); }
  function grainStep(grain, ts, life, slide, dt, tread) {
    const opt = optTemp(life, tread);
    const cold = clamp(((opt - T_WINDOW) - ts) / TEMP_SPAN, 0, 1);
    const g = (grain || 0) + (cold > 0 ? GRAIN_RATE * cold * clamp(slide, 0, 1) : -GRAIN_HEAL) * dt;
    return clamp(g, 0, 1);
  }
  function blisterStep(blister, tb, life, dt, tread) {
    const over = tb - (optTemp(life, tread) + T_WINDOW + BLIST_OVER);
    return clamp((blister || 0) + (over > 0 ? BLIST_RATE * over * dt : 0), 0, 1);
  }
  /** The two surface defects, as one grip multiplier. */
  function defectGrip(grain, blister) {
    return clamp(1 - GRAIN_GRIP * clamp(grain || 0, 0, 1) - BLIST_GRIP * clamp(blister || 0, 0, 1), 0.6, 1);
  }

  // Which tread the conditions ask for: slick / intermediate / full wet. The
  // same ladder js/physics/consts.js WET_GRIP is indexed by, so "the right tyre"
  // means the one that actually wins there.
  // Module scope, not an arrow built inside wetness(): gripMult() reads wetness for every car, several
  // times a step, and the closure was a fresh allocation each time (PERF-HUNT-2 S10).
  // STORM IS RAIN ON THE ROAD (js/race/storm.js asRain): standing water is
  // standing water, so every weather-keyed table here reads a storm as rain —
  // wetness, tread, ambient and track temperature. The tables had no "storm"
  // row, so a fixed STORM race read as DRY: wetness 0, slicks, 30 °C air.
  function asRain(w) { return w === "storm" ? "rain" : w; }
  function wetValue(w) { return w === "rain" || w === "storm" ? 1 : w === "wet" ? 0.5 : 0; }
  function wetness(weather, arc) {
    if (!arc) return wetValue(weather);
    const f = clamp(arc.t / Math.max(1, arc.dur), 0, 1);
    return wetValue(arc.from) + (wetValue(arc.to) - wetValue(arc.from)) * f;
  }
  function weatherGrip(tread, w) {
    const table = PhysicsConsts.WET_GRIP, t = Number.isInteger(tread) && tread >= 0 && tread <= 2 ? tread : 0;
    w = clamp(w, 0, 1);
    return w <= 0.5 ? table.dry[t] + (table.wet[t] - table.dry[t]) * w * 2 : table.wet[t] + (table.rain[t] - table.wet[t]) * (w - 0.5) * 2;
  }
  // THE WET LADDER (one home, #7434): wetness >= WET_ROAD is a wet road (inter
  // tread), >= RAIN is rain / standing water (full wet). game.js reads both.
  const WET_ROAD = 0.25, RAIN = 0.72;
  function treadFor(weather, wetness) {
    if (Number.isFinite(wetness)) return wetness >= RAIN ? 2 : wetness >= WET_ROAD ? 1 : 0;
    return weather === "rain" || weather === "storm" ? 2 : weather === "wet" ? 1 : 0;
  }
  function classForTread(tread) { return tread === 2 ? "wet" : tread === 1 ? "inter" : null; }
  function bestTread(w) {
    const g0 = weatherGrip(0, w), g1 = weatherGrip(1, w), g2 = weatherGrip(2, w);
    return g2 > g1 && g2 > g0 ? 2 : g1 > g0 ? 1 : 0;
  }
  // A car's grip tread: null = treadFor (the field); c.wxFollow = its one set (#5253).
  function treadOf(c, weather, wetness) {
    if (!c) return 0;
    if (c.wxFollow && c.tyre) return c.tyre.tread || 0;
    return c.tread == null ? treadFor(weather, wetness) : c.tread;
  }
  /** game.js gripMult(c): `mean` lap-mean wetness, `surface` the road under the car. */
  function carGrip(c, weather, mean, surface) {
    const g = weatherGrip(treadOf(c, weather, mean), surface);
    if (!c || !c.wxFollow || !(c.wxMix < 1) || c.wxPrev == null) return g;
    const g0 = weatherGrip(c.wxPrev, surface), k = clamp(c.wxMix, 0, 1);
    return g0 + (g - g0) * k;
  }

  // ── AQUAPLANING ───────────────────────────────────────────────────────────
  // Above a speed, a tyre in STANDING water rides up on a water wedge and the
  // contact patch goes — grip that WET_GRIP (a wet-road table, speed-blind)
  // never takes. NASA's Horne puts total dynamic hydroplaning of a smooth
  // tyre at Vc ≈ 9·√p knots (p in psi): ≈ 83–99 km/h at 25–35 psi
  // (https://ntrs.nasa.gov/api/citations/19690011094/downloads/19690011094.pdf);
  // tread delays it by draining the wedge, more so the more it can move —
  // Pirelli: an intermediate clears ~35–40 L/s at speed, a full wet about twice
  // that (https://www.pirelli.com/global/en-ww/race/when-it-s-time-to-change-from-slick-to-wet-tyres-in-formula-1).
  // So the ONSET is per tread: a slick goes early, an inter much later, a full
  // wet only near top speed. Horne's figure is for fully flooded pavement; a
  // race track's film is thinner and an F1 slick is wide and fast-rotating, so
  // the slick onset sits above it (an F1 slick in heavy rain is undriveable at
  // straight-line speed, not at 90 km/h). Numbers: docs/notes/WEATHER-ROADMAP-2026-10-14.md.
  //
  // ONLY IN STANDING WATER: below AQUA_WET (treadFor's full-wet threshold,
  // where the road is "rain") the multiplier is exactly 1, so a dry or damp
  // race — and the characterization baseline — is untouched to the bit. Depth
  // ramps from AQUA_WET to 1. Speeds are on the STANDARD scale (vStd), so the
  // onset rides OVERALL SPEED like every other speed threshold.
  //
  // NOT A CLIFF: loss = AQUA_LOSS · depth · r², r the fraction of AQUA_RAMP
  // past onset — zero slope at onset, the full loss AQUA_RAMP above it.
  const AQUA_WET = RAIN;                           // wetness where standing water starts (treadFor's full-wet line)
  const AQUA_ONSET = Object.freeze([140 / 3.6, 215 / 3.6, 290 / 3.6]);   // m/s std: slick / inter / full wet
  const AQUA_RAMP = 70 / 3.6;                      // m/s std from onset to the full loss
  const AQUA_LOSS = 0.5;                           // grip fraction lost at full depth, full ramp: floor 0.5
  const AQUA_AI = 0.1;                             // the loss an AI driver will accept before it lifts (aquaplaneSafeV)
  function aquaDepth(wetness) { return clamp((fin(wetness, 0) - AQUA_WET) / (1 - AQUA_WET), 0, 1); }
  function aquaTread(tread) { return Number.isInteger(tread) && tread >= 0 && tread <= 2 ? tread : 0; }
  /** Grip multiplier in (0, 1] for a tyre at `speedStd` (m/s, vStd scale) on a road at `wetness`. */
  function aquaplane(speedStd, wetness, tread) {
    const d = aquaDepth(wetness);
    if (!(d > 0)) return 1;
    const r = clamp((Math.abs(fin(speedStd, 0)) - AQUA_ONSET[aquaTread(tread)]) / AQUA_RAMP, 0, 1);
    return 1 - AQUA_LOSS * d * r * r;
  }
  /** The std speed above which aquaplaning costs more than AQUA_AI — where an
   *  AI driver lifts. Infinity when the water is never that deep. */
  function aquaplaneSafeV(wetness, tread) {
    const full = AQUA_LOSS * aquaDepth(wetness);
    if (!(full > AQUA_AI)) return Infinity;
    return AQUA_ONSET[aquaTread(tread)] + AQUA_RAMP * Math.sqrt(AQUA_AI / full);
  }
  // game.js's per-car read, pooled (it runs for every car every step): the
  // tread resolves exactly as its gripMult(c) does (carGrip) — a fitted set's
  // own, else the tread the LAP MEAN `mean` calls for; `wetness` (the surface
  // under the car) sets only the water depth (#6611 RW6). No `mean`: wetness.
  const _aq = { mul: 1, safeV: Infinity };
  function aquaInto(c, speedStd, weather, wetness, mean) {
    const tread = treadOf(c, weather, mean ?? wetness);
    _aq.mul = aquaplane(speedStd, wetness, tread);
    _aq.safeV = aquaplaneSafeV(wetness, tread);
    return _aq;
  }

  return {
    fin, LIFE_MID,
    T_AMBIENT, T_BLANKET, T_OPT_MID, T_WINDOW, optTemp, HEAT_K, HEAT_ROLL, HEAT_SLIP, SINK_TRACK, T_TRACK_DELTA,
    ambientAt, trackTempAt, arcTemps, warmRate, stepTemp, tempInto, tempGrip, GRAIN_GRIP, BLIST_OVER, BLIST_GRIP,
    stepGrain, stepBlister, grainStep, blisterStep, defectGrip, asRain, wetness, weatherGrip, WET_ROAD, RAIN,
    treadFor, classForTread, bestTread, treadOf, carGrip, AQUA_WET, AQUA_ONSET, AQUA_RAMP, aquaplane, aquaplaneSafeV,
    aquaInto,
  };
})();
Object.freeze(TyreParts);

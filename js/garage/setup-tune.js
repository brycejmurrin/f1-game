/* Apex 26 — the SETUP SHEET: the car's mechanical set-up — anti-roll bars, ride height / rake, brake bias — per team, persisted, folded into the parts contract (Parts.getMods / aeroLoad take an optional tune) and the friction ellipse (brake bias). A pure global like Parts: no create(G). */
"use strict";

const SetupTune = (function () {
  const { store } = GameStore;
  const KEY = "setup.";   // + teamId; store adds the apex26. prefix
  // CAREER SCOPE (#5036). Parts already split by flow (game.js careerFitted):
  // the career car's build lives in the save, the free-play build in
  // parts.<team>. The sheet follows the same rule. While a career is OPEN
  // (Career.inCareer()) and teamId is the career's team, the sheet is
  // careerSetup.<flavour>.<slot>.<team>, stamped with the career's seed, so a
  // NEW career in the same slot starts from the works sheet instead of the old
  // one. Everything else (free play, a rival team, a save merely on disk) is
  // setup.<team>, which is where every existing sheet already lives, so no
  // migration moves a free-play sheet into a career. The careerSetup. prefix
  // also rides the career IndexedDB mirror (save-schema-registry).
  const CAREER_KEY = "careerSetup.";
  function careerScope(teamId) {
    if (typeof Career === "undefined" || !Career.inCareer || !Career.inCareer()) return null;
    const c = Career.data(), s = Career.slot ? Career.slot() : null;
    if (!c || !s || c.team !== teamId) return null;
    return { key: CAREER_KEY + s.flavour + "." + (s.i | 0) + "." + teamId, seed: c.seed };
  }
  // The key the ACTIVE sheet for teamId lives under; presets, trials and share
  // codes read revisions and write through it, never through "setup." + team.
  function keyFor(teamId) { const s = careerScope(teamId); return s ? s.key : KEY + teamId; }
  // The value to store under keyFor(teamId): a career sheet carries the seed.
  function stamp(teamId, tune) {
    const s = careerScope(teamId);
    return s && tune && typeof tune === "object" ? Object.assign({}, tune, { seed: s.seed }) : tune;
  }
  function stored(teamId) {
    const s = careerScope(teamId);
    if (!s) return store.get(KEY + teamId, null);
    const raw = store.get(s.key, null);
    return raw && typeof raw === "object" && raw.seed === s.seed ? raw : null;
  }

  // RANGES. Anti-roll bars are 1–11 steps (the racing-game convention — real
  // teams run discrete bar sets in N·m/deg that are confidential). Ride
  // heights are static millimetres for the 2022+ ground-effect cars: front
  // ~15–35 mm, rear ~40–80 mm, rake (rear − front) ~25–45 mm — approximate;
  // the plank is 10 mm with 1 mm of wear allowed (FIA TR). Brake bias is the
  // wheel's BB readout in % front: 50.0–62.0, real cars run ~52–60 and trim
  // it ~0.5–1 % per corner.
  const RANGE = {
    arbF: { min: 1, max: 11, step: 1, label: "FRONT ANTI-ROLL BAR", unit: "" },
    arbR: { min: 1, max: 11, step: 1, label: "REAR ANTI-ROLL BAR", unit: "" },
    rideF: { min: 15, max: 35, step: 1, label: "FRONT RIDE HEIGHT", unit: " mm" },
    rideR: { min: 40, max: 80, step: 1, label: "REAR RIDE HEIGHT", unit: " mm" },
    brakeBias: { min: 50, max: 62, step: 0.5, label: "BRAKE BIAS", unit: " % F" },
  };
  const FIELDS = Object.keys(RANGE);
  // Works baselines. The untouched car is EXACTLY the car it always was: every
  // multiplier below is 1 at the team's own default, whatever that default is.
  const BASE = { arbF: 6, arbR: 6, rideF: 25, rideR: 60, brakeBias: 56 };
  const DEFAULTS = {
    redbull: { arbF: 8, arbR: 6, rideF: 22, rideR: 62 },
    mclaren: { arbF: 6, arbR: 7, rideF: 24, rideR: 58 },
    ferrari: { arbF: 7, arbR: 6, rideF: 23, rideR: 60 },
    mercedes: { arbF: 7, arbR: 7, rideF: 24, rideR: 60 },
    williams: { arbF: 5, arbR: 5, rideF: 26, rideR: 62 },
    haas: { arbF: 6, arbR: 5, rideF: 27, rideR: 64 },
  };
  const BB_REF = PhysicsConsts.BB_REF;   // 0.56 — where the ellipse split is exactly 1/1

  // The works sheet a fresh install gets: the SHIPPED setup.<team> block in
  // GarageDefaults when one exists (#4922 — get/reset land there, so isDefault,
  // mods, balance and rake must measure from it too), else the code baseline.
  function shipped(teamId) {
    if (typeof GarageDefaults === "undefined" || !GarageDefaults.has(KEY + teamId)) return null;
    const raw = GarageDefaults.get(KEY + teamId);
    if (!raw || typeof raw !== "object") return null;
    const o = {};
    for (const k of FIELDS) { const v = clampField(k, raw[k]); if (v != null) o[k] = v; }
    return o;
  }
  function defaults(teamId) { return Object.assign({}, BASE, DEFAULTS[teamId] || {}, shipped(teamId) || {}); }
  function clampField(k, v) {
    const r = RANGE[k];
    // typeof, not Number(): a damaged field must fall back to the WORKS value,
    // and Number(null) / Number("") / Number(false) are all 0 — which would
    // silently clamp to the bottom of the range instead. A numeric STRING is
    // accepted because that is what an <input type=range> hands back.
    const n = typeof v === "number" ? v : (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
    if (!Number.isFinite(n)) return null;
    const q = Math.round((n - r.min) / r.step) * r.step + r.min;
    return Math.min(r.max, Math.max(r.min, +q.toFixed(3)));
  }
  // The stored sheet, normalised on read (a damaged field falls to the default).
  function get(teamId) {
    const d = defaults(teamId);
    const raw = stored(teamId);
    const out = Object.assign({}, d);
    if (raw && typeof raw === "object") for (const k of FIELDS) {
      const v = clampField(k, raw[k]);
      if (v != null) out[k] = v;
    }
    return out;
  }
  function set(teamId, patch) {
    const cur = get(teamId);
    for (const k of FIELDS) if (patch && patch[k] !== undefined) { const v = clampField(k, patch[k]); if (v != null) cur[k] = v; }
    // write(), not set(): set() answers only `durable`, so a refused write
    // (career ownership, an unserialisable value) read the same as a queued
    // retry. A refused write changed nothing: null, so the caller records no
    // `after`. ok:true with durable:false is still the session's value.
    const r = store.write ? store.write(keyFor(teamId), stamp(teamId, cur)) : (store.set(keyFor(teamId), stamp(teamId, cur)), null);
    return r && r.ok === false ? null : cur;
  }
  // undefined REMOVES the key, so the store falls back to the shipped sheet
  // (setup.<team> in garage-defaults) exactly as a fresh install does; null
  // was a stored value that bypassed it.
  function reset(teamId) {
    if (store.write) {
      if (!store.write(keyFor(teamId), undefined).ok) return null;
    } else if (store.set(keyFor(teamId), undefined) === false && !isDefault(teamId)) {
      return null;
    }
    return get(teamId);
  }
  function isDefault(teamId) {
    const d = defaults(teamId);
    const t = get(teamId);
    return FIELDS.every((k) => t[k] === d[k]);
  }

  // ANTI-ROLL BARS → the four-channel contract. Deltas are counted from the
  // team's own default so an untouched car is exactly 1.0. Stiffer overall
  // (total): sharper turn-in (cornering up) at the cost of traction (accel
  // down); stiffer FRONT than rear (split): more stable under braking, less
  // traction. The additional axleGrip channel below expresses
  // front/rear balance through lateral load transfer.
  function mods(teamId) {
    const t = get(teamId), d = defaults(teamId);
    const total = ((t.arbF - d.arbF) + (t.arbR - d.arbR)) / 2;
    const split = (t.arbF - t.arbR) - (d.arbF - d.arbR);
    const cl = (v) => Math.min(1.05, Math.max(0.95, v));
    return {
      speed: 1,
      accel: cl((1 - 0.003 * total) * (1 - 0.004 * split)),
      cornering: cl(1 + 0.006 * total),
      braking: cl(1 + 0.004 * split),
    };
  }
  // Front/rear roll-stiffness changes redistribute lateral load transfer.
  // Four contact-patch loads with sublinear tyre load sensitivity; normalise
  // against the same turn on the works setup so defaults remain identity.
  function balance(teamId) {
    const t = get(teamId), d = defaults(teamId);
    return Math.max(-0.3, Math.min(0.3, ((t.arbF - t.arbR) - (d.arbF - d.arbR)) * 0.025));
  }
  const axleOut = { f: 1, r: 1 };
  function axleGrip(bias, lateralAccel, frontLoad = 0.47) {
    axleOut.f = 1; axleOut.r = 1;
    if (!Number.isFinite(bias) || !bias || !Number.isFinite(lateralAccel)) return axleOut;
    const demand = Math.min(1, Math.abs(lateralAccel) / PhysicsConsts.LAT_MAX);
    const share = Math.max(0.2, Math.min(0.8, frontLoad + bias));
    const transfer = demand * 0.28;
    function capacity(load, shift) {
      const half = load * 0.5, d = Math.min(half * 0.95, shift);
      return Math.pow(half + d, 0.85) + Math.pow(half - d, 0.85);
    }
    axleOut.f = capacity(frontLoad, transfer * share) / capacity(frontLoad, transfer * frontLoad);
    axleOut.r = capacity(1 - frontLoad, transfer * (1 - share)) / capacity(1 - frontLoad, transfer * (1 - frontLoad));
    return axleOut;
  }
  // RIDE HEIGHT / RAKE → the aero-load channel: rake in [-1, 1] from the
  // team's default over the half-range. Parts.aeroLoad adds RH_GAIN·rake to
  // the normalised load and clamps — the untouched car and every AI car are
  // unchanged (their tune is absent), which keeps docs/PHYSICS.md's measured
  // aero table true. The cost: a max-wing car gains nothing from more rake
  // (already at 1), stated on the sheet.
  function rake(teamId) {
    const t = get(teamId), d = defaults(teamId);
    const half = (RANGE.rideR.max - RANGE.rideR.min + RANGE.rideF.max - RANGE.rideF.min) / 2;
    return Math.max(-1, Math.min(1, ((t.rideR - t.rideF) - (d.rideR - d.rideF)) / half));
  }
  function aero(teamId) { return { rake: rake(teamId) }; }
  // One bounded experiment. Paired softening preserves the axle balance;
  // a rear-only reduction would reduce the aggregate acceleration channel.
  function changed(a, b) {
    return FIELDS.filter((f) => a[f] !== b[f]).map((field) => ({
      field, label: RANGE[field].label, before: a[field], after: b[field], unit: RANGE[field].unit,
    }));
  }

  function experiment(symptom, tune) {
    const changes = symptom === "wide" ? { arbF: -1 }
      : symptom === "traction" ? { arbF: -1, arbR: -1 }
      : symptom === "entry" ? { brakeBias: 0.5 } : null;
    if (!changes) return null;
    const patch = {};
    for (const k of Object.keys(changes)) {
      const value = tune[k] + changes[k];
      if (!Number.isFinite(value) || value < RANGE[k].min || value > RANGE[k].max) return null;
      patch[k] = clampField(k, value);
    }
    return patch;
  }

  // BRAKE BIAS → the friction ellipse's per-axle split (game.js muF/muR).
  function brakeBias(teamId) { return get(teamId).brakeBias / 100; }
  // One reused {f, r}, refilled per call like axleGrip's axleOut: the player
  // step reads .f/.r at once and keeps nothing (hunt 2026-12-12 H4). A caller
  // that holds two results copies the first.
  const bbOut = { f: 1, r: 1 };
  function bbClamp(v) { return Math.min(1.5, Math.max(0.6, v)); }
  function bbScales(bb) {
    const b = Number.isFinite(bb) ? bb : BB_REF;
    bbOut.f = bbClamp(b / BB_REF); bbOut.r = bbClamp((1 - b) / (1 - BB_REF));
    return bbOut;
  }

  // BASE / DEFAULTS stay module-local — defaults() is the public works-sheet seam.
  return { RANGE, FIELDS, BB_REF, keyFor, stamp, defaults, get, set, reset, isDefault, mods, rake, aero, brakeBias, bbScales, clampField, balance, axleGrip, changed, experiment };
})();
Object.freeze(SetupTune);

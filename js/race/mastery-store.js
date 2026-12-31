/* MASTERY STORE (#7883 R7): the drill catalogue and the circuitMastery save — its keys, the legacy-key migration,
   the read and the banked best. Pure over a { get, set } store; RaceInsights runs the drills and calls in here. */
"use strict";
const MasteryStore = (function () {
  const DRILLS = Object.freeze({ free: "Free practice", sector: "Finish this sector cleanly", corner: "Drive through the next corner",
    lap: "One full lap from the line",
    apex: "Drive the next turn and on down the straight",   // js/learn-drills/lines.js
    cooling: "Measure a cooling lap on this tyre set", braking: "Brake to a controlled stop", trail: "Release the brake into a turn",
    taper: "Flat out down the straight to the gate",   // LEARN's Taper Hunt (js/learn-drills/taper.js) scores it
    harvest: "Brake to a stop on the marker",   // LEARN's Harvest Stop (js/learn-drills/harvest.js) scores it
    torque: "Flat out until the taper begins",   // LEARN's Torque Fill Exit (js/learn-drills/torque.js) scores it
    thermal: "Drive to the line with the tyres in their window",   // LEARN's Tyre Thermal Lab (js/learn-drills/tyre-heat.js) scores it
    charge: "One fast, clean lap from the start to the gate",   // LEARN's Charge-Sustaining Lap (js/learn-drills/charge.js)
    grip: "Brake into the next turn and drive 150 m past it",   // LEARN's friction-circle drill (js/learn-drills/grip.js) scores it
    slalom: "Six clean direction changes", launch: "Standing start to racing speed",
    start: "Gain a place off the line",
    // LEARN's Wet Weather Lines (js/learn-drills/rain-groove.js): timed as `sector`, its own mastery key so a run on a
    // held wet road never sets a dry sector best.
    groove: "Wet sector in the groove",
    // THE RIVAL DRILLS. Every drill above judges the car against the road; these
    // three judge it against another car, which is a different and harder thing
    // to measure honestly — see PARITY and the notes on each branch in js/race/race-insights.js.
    slipstream: "Close on the car ahead in its wake", overtake: "Pass the car ahead",
    defend: "Hold your place under attack",
    // BACKMARKERS IS NOT AN OVERTAKING DRILL, and the goal text says so. A car
    // you are 6% quicker than is BY DEFINITION inside letPassCase's margin, so
    // it will concede on its own timer — which is a read of its awareness
    // rating, not of your racecraft. Scoring "did you out-drive him" would
    // therefore score the AI's stat sheet. What it scores instead is the thing
    // lapping traffic actually costs you in a race: TIME, with any contact
    // failing the attempt. That needs no per-pair identity (the engine has
    // none — c.contactT is a 0.22 s scalar with no idea whose fault it was),
    // because "I touched somebody while threading traffic" is the failure
    // whoever it was.
    backmarkers: "Clear three slower cars without contact" });
  const needsRivals = mode => ["start", "slipstream", "overtake", "defend", "backmarkers"].includes(mode);
  const KEEP = 63;   // entries kept on disk by native mastery and Progress Backup
  const classOf = (circuit, team) => "c2|" + circuit + "|" + team;
  // #5888: circuit + team in EVERY session (G.records.key() is the TT class: null or stale in a race).
  // Braking scores are speed-scaled (`:v2`); a raw-metre legacy best stays stored, never compared.
  // A moved timing line is a different comparison; unversioned sector scores never match.
  function keyOf(circuit, team, mode, sectorIdx, splits) {
    const key = classOf(circuit, team) + ":" + mode + ":" + (mode === "sector" ? sectorIdx : "all") + (mode === "braking" ? ":v2" : "");
    return mode === "sector" ? key + ":splits:" + JSON.stringify(splits) : key;
  }
  // A pre-#5888 key began with its TT class JSON: it moves to that class's circuit + team (min best, runs summed).
  function migrate(e) {
    const m = /^(\{.*\})(:[a-z]+:.*)$/.exec(e.key); let c = null;
    try { c = m && JSON.parse(m[1]); } catch (_) { /* not a class key */ }
    return c && typeof c.circuit === "string" && Array.isArray(c.car) ? { ...e, key: classOf(c.circuit, c.car[0]) + m[2] } : e;
  }
  function normalizeMasteryEntries(entries) {
    const out = new Map();
    for (const e of entries) {
      if (!e || typeof e.key !== "string") continue;
      const n = migrate(e), o = out.get(n.key), bests = o && [o.best, n.best].filter(Number.isFinite);
      // Reinsert a merged class at its latest run so trimming drops the oldest class.
      if (o) out.delete(n.key);
      out.set(n.key, o ? { key: n.key, best: bests.length ? Math.min(...bests) : null,
        completed: Math.min(9999, (Math.floor(o.completed) || 0) + (Math.floor(n.completed) || 0)) } : n);
    }
    return [...out.values()];
  }
  function entries(store) {
    const raw = store.get("circuitMastery", null);
    return raw?.version === 1 && Array.isArray(raw.entries) ? normalizeMasteryEntries(raw.entries).slice(-KEEP) : [];
  }
  function read(store, key) {
    const found = entries(store).find(e => e.key === key);
    return found && Number.isFinite(found.best) ? { best: found.best, completed: Math.max(0, Math.floor(found.completed) || 0) } : null;
  }
  // Mastery keeps the MINIMUM and counts the clean runs; it is separate from lap records and never awards career
  // currency. Returns whether `score` beat a stored best; a non-finite one banks nothing (#12891).
  function bank(store, key, score) {
    if (!Number.isFinite(score)) return false;
    if (Number(store.get("circuitMastery", null)?.version) > 1) return false;   // a newer build's record: entries() reads it as empty (#16165)
    const all = entries(store), found = all.find(e => e.key === key), had = Number.isFinite(found?.best);
    store.set("circuitMastery", { version: 1, entries: all.filter(e => e.key !== key).concat({ key, best: had ? Math.min(found.best, score) : score, completed: Math.min(9999, (Number.isFinite(found?.completed) ? Math.max(0, Math.floor(found.completed)) : 0) + 1) }).slice(-KEEP) });
    return had && score < found.best;
  }
  return Object.freeze({ DRILLS, needsRivals, keyOf, normalizeMasteryEntries, entries, read, bank, KEEP });
})();

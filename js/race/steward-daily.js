/* Apex 26 — BEAT THE STEWARD (#13581): one LEARN scenario drill per local calendar date, picked from the date alone
   (the Daily's Hash32 recipe under its own "steward:" prefix, so the Daily plan never moves). A run is scored in stars
   against the drill's OWN fixed medal tiers (DrillRegistry descriptor `medals`: bronze ★, silver ★★, gold ★★★), the
   first MAX_ATTEMPTS scored runs of the day count (Racing Lines: launches, #14556), the best is kept, and the date rolls
   the record over. Pure over a { get, set } store; create(host) adds the launcher the Time Trial picker's chip calls
   (js/ui/select-daily.js); the drill's end returns to that picker.
   No physics, no protected config. LAZY_UI_PRESETS, loaded by select-daily.js beside its chip. */
"use strict";
const StewardDaily = (function () {
  const KEY = "steward.v1";   // store adds the apex26. prefix
  const MAX_ATTEMPTS = 3;
  const EPOCH = "2026-12-20";   // APEX STEWARD #1
  // The pool: short, scored, single-run on-track drills (no multi-lap sim drills). Ids are DrillRegistry ids; the
  // pool is fixed here by id so the pick needs no LEARN bundle loaded. Append only: reordering moves every past day.
  const SCENARIOS = Object.freeze([
    { id: "grip", label: "BRAKING AT MONZA", goal: "Brake into the turn and drive 150 m past it" },
    { id: "lines", label: "RACING LINE AT MONZA", goal: "Drive the next turn and on down the straight" },
    { id: "taper", label: "TAPER HUNT AT MONZA", goal: "Flat out down the straight to the gate" },
    { id: "harvest", label: "HARVEST STOP AT MONZA", goal: "Brake to a stop on the marker" },
    { id: "torque", label: "TORQUE EXIT AT MONZA", goal: "Flat out until the taper begins" },
    { id: "rain", label: "WET LINES AT MONZA", goal: "A wet sector in the groove" },
    { id: "wake", label: "WAKE AT MONZA", goal: "Read the car ahead's wake" },
    { id: "dive", label: "DIVE TEST AT MONZA", goal: "Brake hard and keep the car's pitch in check" },
  ]);
  // Its medal grades the whole launch (bronze needs three runs, gold a later one), so one LAUNCH is one attempt (#14556).
  const PER_LAUNCH = "lines";
  const STARS = Object.freeze({ bronze: 1, silver: 2, gold: 3 });

  const dayKey = d => DailyChallenge.dayKey(d);
  /** The day's scenario: a pure function of the YYYY-MM-DD string. */
  function plan(day = dayKey()) {
    const s = SCENARIOS[Hash32.mix(Hash32.fnv1a("steward:" + day)) % SCENARIOS.length];
    return { day, n: number(day), id: s.id, label: s.label, goal: s.goal };
  }
  /** APEX STEWARD #n: days since EPOCH, 1-based (a date before it clamps to 1). */
  function number(day) {
    const t = Date.parse(day + "T00:00:00Z"), e = Date.parse(EPOCH + "T00:00:00Z");
    return Number.isFinite(t) ? Math.max(1, Math.round((t - e) / 86400000) + 1) : 1;
  }
  /** Stars for a DrillCard medal (the drill's fixed tiers), 0 for none. */
  const starsOf = medal => STARS[medal] || 0;
  const starLine = n => "★".repeat(n) + "☆".repeat(3 - n);

  /** Today's record, reset when the stored date is another day: { day, id, attempts, best, runs }. */
  function today(store, day = dayKey()) {
    const raw = store.get(KEY, null), p = plan(day);
    if (!raw || raw.day !== day || raw.id !== p.id) return { day, id: p.id, attempts: 0, best: 0, runs: [] };
    const runs = Array.isArray(raw.runs) ? raw.runs.filter(Number.isInteger).map(s => Math.max(0, Math.min(3, s))).slice(0, MAX_ATTEMPTS) : [];
    return { day, id: p.id, attempts: runs.length, best: runs.length ? Math.max(...runs) : 0, runs };
  }
  const left = (store, day) => MAX_ATTEMPTS - today(store, day).attempts;
  const canAttempt = (store, day) => left(store, day) > 0;
  /** Bank one scored run (stars 0-3) for the day. Refused (null) once MAX_ATTEMPTS runs are banked. */
  function bank(store, stars, day = dayKey()) {
    const t = today(store, day);
    if (t.attempts >= MAX_ATTEMPTS) return null;
    const s = Math.max(0, Math.min(3, Math.floor(stars) || 0)), runs = t.runs.concat(s);
    store.set(KEY, { day, id: t.id, runs });
    return { ...t, runs, attempts: runs.length, best: Math.max(t.best, s), stars: s };
  }
  /** Raise banked attempt `slot` of the day to `stars`; it never drops and no attempt is spent. Null when nothing rose. */
  function raise(store, slot, stars, day) {
    const t = today(store, day);
    if (!(stars > t.runs[slot])) return null;   // also a slot another tab's day has replaced
    const runs = t.runs.map((s, i) => (i === slot ? stars : s));
    store.set(KEY, { day, id: t.id, runs });
    return { ...t, runs, best: Math.max(...runs), stars };
  }
  /** "APEX STEWARD #NN · BRAKING AT MONZA · ★★☆" — spoiler-free: no times, the best stars of the day. */
  function shareText(store, day = dayKey()) {
    const p = plan(day), t = today(store, day);
    return "APEX STEWARD #" + p.n + " · " + p.label + " · " + starLine(t.best) + "\nPlay Apex 26: " + Native.shareBase();
  }

  /** The launcher: host is the G façade (DailyChallenge game(): store, drills(), daily, announce(), openTimeTrialPicker()).
   *  launch() loads LAZY_LEARN, starts the day's drill, and watches the host's lastResult(): every scored run of
   *  that drill banks its stars, on the day it was launched (#14492 R11), until that day's attempts run out.
   *  Racing Lines banks one attempt on the launch's first scored run, then raises it as the launch earns more. */
  function create(host) {
    let watch = null;
    /** @type {null | ((r: any) => string)} */
    let take = null;   // what observe() makes of the live launch's result: banks or raises it, gives the line to say
    function stopWatch() { if (watch) clearInterval(watch); watch = null; }
    function observe({ id, day }, seen) {
      stopWatch();
      const when = () => (day === dayKey() ? "TODAY" : "FOR " + day);   // a run can finish past midnight
      let last = seen, slot = -1;   // slot: the attempt this Racing Lines launch banked
      const line = b => (b ? "STEWARD · " + starLine(b.stars) + " · " + (MAX_ATTEMPTS - b.attempts) + " LEFT " + when() : "STEWARD · NO ATTEMPTS LEFT " + when() + " — PRACTICE ONLY");
      take = r => {
        if (!r || r.id !== id) return "";
        if (slot >= 0) {
          // `value` is the launch's own stage, 0-3. The medal is the last run's: none when that run did not count, even
          // as the right answer earns silver. The answer writes the same object, so every read takes it, not a new one.
          const b = raise(host.store, slot, Math.min(3, r.value), day);
          return b ? line(b) : "";
        }
        if (r === last) return "";
        last = r;
        const b = bank(host.store, starsOf(r.medal), day);   // a RETRY on the card is a new attempt: only 3 runs a day count
        if (b && id === PER_LAUNCH) slot = b.attempts - 1;
        return line(b);
      };
      watch = setInterval(() => {
        const d = host.drills(), live = d.active(), said = take(d.lastResult());
        if (said) host.announce(said, 3);
        if (!live || live.id !== id) stopWatch();
      }, 200);   // end() drops lastResult: a result settled since the last tick is taken in backToPicker (#14654)
    }
    /** The drill's end (DrillRegistry opts.reopen, #14056): back to the Time Trial picker with the Daily staged, where
     *  the Steward chip repaints today's stars, not to a LEARN lesson the player never opened. Waits for the title. */
    function backToPicker(lesson, result, notice) {
      const said = take && result ? take(result.result) : "";   // before the chip repaints
      stopWatch();
      take = null;
      if (!host.openTimeTrialPicker) return false;
      let tries = 0;
      const go = () => {   // notice: why the drill could not start (#12914), said on the picker
        if (UiLayers.top()?.id === "overlay") { host.openTimeTrialPicker({ kind: "daily" }); if (notice) host.announce(notice, 4, "warning"); else if (said) host.announce(said, 3); return; }
        if (++tries < 30) setTimeout(go, 100);
      };
      setTimeout(go, 0);
      return true;
    }
    const pickerOpen = () => UiLayers.top()?.id === "select";
    async function launch() {
      const p = plan();
      if (!canAttempt(host.store, p.day)) { host.announce("STEWARD · NO ATTEMPTS LEFT TODAY", 3); return false; }
      if (typeof DrillRegistry === "undefined") {
        const ok = await ScriptLoader.create().load(ApexRoster.LAZY_LEARN, [], { strict: true }).catch(() => false);
        if (!ok) { host.announce("COULD NOT LOAD THE STEWARD DRILL — TRY AGAIN", 3, "warning"); return false; }
      }
      if (!pickerOpen()) return false;   // BACK or another menu during the load: do not stop the Daily or start the drill (#14883)
      DrillRegistry.ensureDefined?.();
      if (host.daily?.isActive()) host.daily.stop();   // a selected Daily must not ride into the drill race (its record, banner, build)
      const d = host.drills(), seen = d.lastResult();
      const ok = d.launch(p.id, undefined, { reopen: backToPicker }) !== false;
      if (!ok) { host.announce("COULD NOT START THE STEWARD DRILL — " + (d.failure() || "TRY AGAIN"), 4, "warning"); return false; }
      observe(p, seen);
      return true;
    }
    return { launch, plan, today: () => today(host.store), left: () => left(host.store), shareText: () => shareText(host.store) };
  }

  return Object.freeze({ KEY, MAX_ATTEMPTS, SCENARIOS, plan, number, starsOf, starLine, today, left, canAttempt, bank, shareText, create });
})();

/* Apex 26 — FIRST LAP (#13579): the cold-start path. A first-time visitor gets ONE choice over the title —
   QUICK LAP (a flying-start time trial on a forgiving dry circuit, straight from the tap) or SHOW ME EVERYTHING —
   and, after that first lap, its time and a medal at the line while the run drives on (#16327). The card with the one
   next step comes when the player leaves, or at the flag (an untimed lap: why, and a retry).
   LAZY (LAZY_UI_PRESETS): js/ui/title-flow.js loads this file alone, and only while the `onboarded` mask lacks
   FIRST_LAP, so a returning player never fetches it. Nothing here runs at load: the DOM is touched in create().
   The settled bit rides the exported `onboarded` mask (ProgressBackup merges it by OR), so no new save key.
   It reads the player's REPORTS (lap, lastLap, throttleDemand) and never touches the car. */
const FirstLap = (function () {
"use strict";
const KEY = "onboarded";                 // the coach marks' mask (js/ui/onboard.js); the store adds apex26.
const FIRST_LAP = 16;                    // Onboard.FIRST_LAP
// Forgiving dry circuits, best first: long straights and few walls (Monza, then the Red Bull Ring).
const QUICK_TRACKS = ["monza", "spielberg", "red_bull_ring", "austria"];
// Rows that only a player who has played before can have: any one makes this a returning visit.
// The registry's progress and career rows (js/core/save-schema-registry.js EXACT_SECTIONS) plus the last session.
// Legacy apex26.career is still a row; live saves are career.<flavour>.<0-2> (save-schema-registry.js).
const RETURNING_KEYS = ["onboarded", "onboardRaces", "pitTaught", "circuitMastery", "learnMedals.v1", "ttMedals.v1", "seasonCfg",
  "customTracks", "career", "season", "badges", "daily.v1", "records", "lastSession"];
const CAREER_SLOT_FLAVOURS = ["driver", "myteam"];
const CAREER_SLOTS = 3;
const MEDAL_LABEL = { platinum: "PLATINUM", gold: "GOLD", silver: "SILVER", bronze: "BRONZE", finisher: "FINISHER" };
const TICK_MS = 200;
const BAIL_TICKS = 50;                   // ~10 s on the title after the start settled, no race seen: it bailed or was quit
const THROTTLE_ON = 0.1;
const FLAG_TICKS = 8;                    // ~1.6 s after the flag, inside its 2.2 s: the last lap reads before the card
const SWAP_MS = 16, SWAP_TRIES = 60;     // ~1 s for the select swap (select-screen.js vt applies it within 60 ms)

function maskOf(store) {
  let v = 0;
  try { v = store && store.get ? store.get(KEY, 0) : 0; } catch (_) { v = 0; }
  return Number.isInteger(v) && v > 0 ? v : 0;
}
/** True once START DRIVING was answered, bypassed or played: the bit FirstLap writes. */
function settled(store) { return (maskOf(store) & FIRST_LAP) !== 0; }
function settle(store) {
  try { if (store && store.set) store.set(KEY, maskOf(store) | FIRST_LAP); } catch (_) { /* storage refused: offered again next visit */ }
}
/** A challenge or share link (#ghost= / #share=) or an installed-icon shortcut (?go=) opens its own screen. */
function isChallengeLink(loc) {
  const hash = (loc && loc.hash) || "", search = (loc && loc.search) || "";
  return /(?:^#|&)(?:ghost|share)=/.test(hash) || /[?&]go=/.test(search);
}
function rowPresent(v) {
  return v != null && v !== 0 && v !== "" && !(typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length);
}
function isReturning(store) {
  for (const k of RETURNING_KEYS) {
    let v = null;
    try { v = store && store.get ? store.get(k, null) : null; } catch (_) { v = null; }
    if (rowPresent(v)) return true;
  }
  if (store && store.get) {
    try {
      for (const f of CAREER_SLOT_FLAVOURS) {
        for (let i = 0; i < CAREER_SLOTS; i++) {
          if (rowPresent(store.get(`career.${f}.${i}`, null))) return true;
        }
      }
    } catch (_) { /* storage refused */ }
  }
  return false;
}
/** What this visit gets: "offer" (START DRIVING), "challenge" (the link's own screen), "returning" or "settled"
 *  (the normal title). Only "offer" shows anything; the rest settle for good. */
function decide(store, loc) {
  if (settled(store)) return "settled";
  if (isChallengeLink(loc)) return "challenge";
  if (isReturning(store)) return "returning";
  return "offer";
}
/** The quick-lap preset: a time trial (flying start) on the first forgiving circuit this build has. */
function quickLapPreset(list) {
  const ids = Array.isArray(list) ? list.map((t) => t && t.id) : [];
  for (const id of QUICK_TRACKS) {
    const idx = ids.indexOf(id);
    if (idx >= 0) return { mode: "tt", trackId: id, trackIdx: idx };
  }
  return ids.length ? { mode: "tt", trackId: ids[0], trackIdx: 0 } : null;
}
/** The first lap's medal: the time-trial ladder against the medal pole, else FINISHER for any timed lap. */
function medalOf(lapS, poleS) {
  if (!(lapS > 0)) return null;
  return Quali.medalFor(lapS, poleS, { platinum: true }) || "finisher";   // as the line's own card (session-records.js)
}
/** ONE next step after the first lap: today's Daily when the build has one, else share this lap. */
function nextStep(opts) {
  if (opts && opts.dailyAvailable) return { id: "daily", label: "PLAY TODAY'S DAILY" };
  return { id: "share", label: "SHARE THIS LAP" };
}
/** What the Daily button leads to: its circuit, its weather, and HELP OFF when this player has steering help the
 *  Daily's fixed rules switch off (SessionRecords prepareDaily). `spoken` follows the label in the button's name. */
function dailyFacts(G) {
  const p = G.daily.plan ? G.daily.plan() : null;
  if (!p) return null;
  const where = p.trackName.toUpperCase();
  const wx = LoadingCard.wxWord(p.weather);
  const helped = G.ROAD_FOLLOW > 0 || G.raceLineAssist > 0 || GripSteer.level() > 1;
  return {
    // No-break spaces inside a part: a long line wraps between parts only.
    sub: [where, wx].concat(helped ? "HELP OFF" : []).map((t) => t.replace(/ /g, "\u00a0")).join(" · "),
    spoken: ", " + where + ", " + wx.toLowerCase() + (helped ? ", steering help off" : ""),
  };
}
function fmtLap(s) {
  return Dom.fmtLap(s, "—", 3, true);
}

function create(G, deps) {
  const d = deps || {};
  const doc = d.doc || (typeof document !== "undefined" ? document : null);
  const loc = d.loc || (typeof location !== "undefined" ? location : null);
  const store = G && G.store;
  const now = d.now || (() => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now()));
  const every = d.setInterval || ((fn, ms) => setInterval(fn, ms));
  const later = d.setTimeout || ((fn, ms) => setTimeout(fn, ms));
  const unevery = d.clearInterval || ((id) => clearInterval(id));
  const verdict = decide(store, loc);
  const api = { verdict, quickLap, showAll, state: () => phase, result: () => result };
  let phase = verdict === "offer" ? "offered" : "off", panel = null, timer = 0, result = null;
  let lap0 = null, last0 = null, seenRace = false, throttleS = null, menuTicks = 0, starting = null, committed = false;
  let trackId = null, saved = Infinity, ran = false, why = null, flagTicks = 0;
  Log.info("ui", "FirstLap " + verdict);
  if (verdict === "challenge" || verdict === "returning") settle(store);
  if (verdict !== "offer") return api;
  mount();
  return api;

  // The title's button list comes from its owner (title-flow.js owns #overlay: tests/unit/dom-ownership.test.mjs).
  function menuEl() { return typeof d.menu === "function" ? d.menu() : null; }
  function unmount(showMenu) {
    if (panel && panel.remove) panel.remove();
    panel = null;
    const menu = menuEl();
    if (menu && showMenu) {
      menu.hidden = false;
      // Focus returns to the menu, not <body>: the button it was on is gone.
      const first = menu.querySelector ? menu.querySelector("button:not([hidden])") : null;
      try { if (first && first.focus) first.focus(); } catch (_) { /* focus is best effort */ }
    }
  }
  function button(id, label, sub, onClick, primary) {
    const b = doc.createElement("button");
    b.id = id; b.type = "button"; b.className = primary ? "bigbtn" : "bigbtn alt";
    b.textContent = label;
    if (sub) { const s = doc.createElement("span"); s.className = "mb-sub"; s.textContent = sub; b.appendChild(s); }
    b.onclick = onClick;
    return b;
  }
  /** One section beside the title menu, in its place: the title stays the top layer (no new dialog). */
  function card(title, lines, buttons) {
    unmount(false);
    const menu = menuEl();
    const host = menu && menu.parentNode;
    if (!host) return null;
    const el = doc.createElement("section");
    el.id = "first-lap";
    el.setAttribute("role", "group"); el.setAttribute("aria-labelledby", "first-lap-title");
    const h = doc.createElement("h2"); h.id = "first-lap-title"; h.textContent = title; el.appendChild(h);
    for (const t of lines) { const p = doc.createElement("p"); p.textContent = t; el.appendChild(p); }
    const row = doc.createElement("div");
    for (const b of buttons) row.appendChild(b);
    el.appendChild(row);
    if (menu) { menu.hidden = true; host.insertBefore(el, menu); } else host.appendChild(el);
    panel = el;
    try { if (buttons[0] && buttons[0].focus) buttons[0].focus(); } catch (_) { /* focus is best effort */ }
    return el;
  }
  function mount() {
    const preset = quickLapPreset(Tracks.LIST);
    const where = preset ? preset.trackId.replace(/_/g, " ").toUpperCase() : "";
    card("START DRIVING", ["One flying lap, straight away. Everything else waits on the menu."], [
      button("fl-quick", "QUICK LAP", "FLYING START" + (where ? " · " + where : ""), quickLap, true),
      button("fl-all", "SHOW ME EVERYTHING", "THE FULL MENU", showAll, false),
    ]);
  }
  function showAll() {
    settle(store);
    phase = "off";
    unmount(true);
    if (G.soundOn) GameAudio.uiSelect();
  }
  function quickLap() {
    const preset = quickLapPreset(Tracks.LIST);
    if (!preset || !G.openTimeTrialPicker) { showAll(); return; }
    unmount(true);   // the title under the race is the normal one again; the result card hides it later
    settle(store);   // one offer: a reload mid-lap lands on the normal title
    phase = "driving";
    // RETRY QUICK LAP comes back through here: each run is judged on its own lap.
    lap0 = last0 = throttleS = result = null; seenRace = false; menuTicks = 0; starting = null; committed = false;
    trackId = preset.trackId; saved = Infinity; ran = false; why = null; flagTicks = 0;
    // The real TIME TRIAL entry (title-flow openTimeTrial: mode, free-play selection, circuit, four dry laps), then GO at once.
    G.openTimeTrialPicker({ kind: "session", track: preset.trackId });
    startAfterSwap(SWAP_TRIES);
    timer = every(tick, TICK_MS);
    Log.info("ui", "FirstLap quick lap " + preset.trackId);
  }
  /** On desktop a view transition shows the select screen a few frames late. On a loaded circuit the race's menu sweep
   *  ran before it, and the screen then opened over the race (#14360). Phones swap at once, so the start stays in the tap. */
  function startAfterSwap(tries) {
    const menu = menuEl();   // the swap hides the title around it
    if (menu && menu.closest && !menu.closest("[hidden]") && tries > 0) { later(() => startAfterSwap(tries - 1), SWAP_MS); return; }
    // The state stays "menu" for the whole load, so a slow one must not use up the bail window (#14500).
    const load = starting = G.startRace();   // startRace reports its own failure
    if (!load || !load.then) { starting = null; return; }
    // `outcome` (js/race/session-entry.js) says whether THIS start committed. One that was cancelled or failed has no lap
    // to watch: stop at once, or the bail window would take the next race for it (#14548).
    const onSettled = (r) => {
      if (starting !== load) return;
      starting = null;
      committed = !!r && r.kind === "committed";
      if (r && r.kind && !committed) giveUp();
    };
    (load.outcome || load).then(onSettled, () => onSettled({ kind: "failed" }));
  }
  function giveUp() { stop(); phase = "off"; }
  function stop() { if (timer) unevery(timer); timer = 0; }
  function tick() {
    const p = G.player, st = G.state;
    // Our start has not settled, so a race that is running may be a later one, after a quit (#14548): wait for the outcome.
    if (starting && st === "race") return;
    // The WELCOME waits: a first visit is here to drive, so the pre-race read is cut (one tap skips it anyway).
    if (!seenRace && G.announcer && G.announcer.speaking && G.announcer.speaking() && G.announcer.stop) G.announcer.stop();
    if (st === "race" && p) {
      if (!seenRace) { seenRace = true; lap0 = p.lap; last0 = p.lastLap; }
      if (throttleS == null && (p.throttleDemand || 0) > THROTTLE_ON) {
        throttleS = Math.round(now()) / 1000;   // performance.now(): seconds since the page's navigation
        try { if (typeof performance !== "undefined" && performance.mark) performance.mark("firstLap:throttle"); } catch (_) { /* marks are optional */ }
        Log.info("ui", "FirstLap first throttle " + throttleS.toFixed(1) + " s after load");
      }
      why = G.flyingStart?.retry?.cause() || null;   // js/race/lap-retry.js
      if (p.lap >= lap0 + 2) ran = true;
      if (p.lastLap > 0 && p.lastLap !== last0) { ran = true; if (!result) keep(p.lastLap); if (p.lastLap < saved) save(p.lastLap); }
      if (p.finished && ++flagTicks > FLAG_TICKS) finish();
      return;
    }
    // The flag's own sheet came first (a hidden tab ticks late). END SESSION at the box is not the flag: its sheet stays.
    if (st === "results" && p && p.finished) { finish(); return; }
    // The player left with a lap to talk about: the card. (The title is already up.)
    if (st === "menu" && seenRace && (result || ran || why)) { settleRun(); showResult(); return; }
    // Quit before the lap (in the race or, once the start committed, in its countdown), or no race ever came: stop watching.
    if (st === "menu" && (seenRace || committed || (!starting && ++menuTicks > BAIL_TICKS))) giveUp();
  }
  /** The first timed lap: its time and medal at the line. The car drives on, against its ghost. */
  function keep(lapS) {
    let pole = 0;
    try { pole = G.referencePole ? G.referencePole("medal") : 0; } catch (_) { pole = 0; }
    const medal = medalOf(lapS, pole);
    result = { lap: lapS, medal, throttleS };
    Log.info("ui", "FirstLap lap " + fmtLap(lapS) + " " + medal);
    // ONE CARD FOR ONE LAP (js/race/session-records.js): a record's own card already says the time and its medal.
    if (G.announce && !(G.ttNewRecord && medal !== "finisher")) G.announce("LAP " + fmtLap(lapS) + " · " + MEDAL_LABEL[medal] + " MEDAL", 3, "race");
  }
  /** CONTINUE offers this lap next time (js/ui/share-code.js); a better one in the same run replaces it. */
  function save(lapS) {
    saved = lapS;
    const def = Tracks.LIST.find((t) => t.id === trackId);
    ShareCode.recordSession(store, { trackId, trackName: def && def.name, session: "tt", time: lapS });
  }
  function settleRun() {
    stop();
    phase = "result";
    if (!result) result = { lap: null, medal: null, throttleS };
  }
  function finish() {
    settleRun();
    if (G.quitToMenu) G.quitToMenu(showResult); else showResult();
  }
  function showResult() {
    const toMenu = button("fl-menu", "MAIN MENU", null, () => { phase = "off"; unmount(true); }, false);
    if (!(result && result.lap > 0)) {   // no time earns no Daily or share offer
      card("FIRST LAP", ["LAP NOT TIMED"].concat(why || []), [button("fl-retry", "RETRY QUICK LAP", null, quickLap, true), toMenu]);
      return;
    }
    const daily = !!(G.daily && G.daily.select);
    const step = nextStep({ dailyAvailable: daily });
    const lines = ["LAP " + fmtLap(result.lap)];
    if (result.medal) lines.push(MEDAL_LABEL[result.medal] + " MEDAL");
    const facts = step.id === "daily" ? dailyFacts(G) : null;
    const next = button("fl-next", step.label, facts && facts.sub, () => { phase = "off"; unmount(true); runStep(step); }, true);
    if (facts) next.setAttribute("aria-label", step.label + facts.spoken);
    card("FIRST LAP", lines, [next, toMenu]);
  }
  function runStep(step) {
    if (step.id === "daily" && d.openTimeTrial) { d.openTimeTrial(true); return; }
    const text = "My first Apex 26 lap: " + fmtLap(result && result.lap) + (result && result.medal ? " (" + MEDAL_LABEL[result.medal] + ")" : "") + "\nPlay Apex 26: " + Native.shareBase();
    try {
      if (typeof navigator !== "undefined" && navigator.share) navigator.share({ text }).catch(() => {});
      else if (typeof navigator !== "undefined" && navigator.clipboard) navigator.clipboard.writeText(text).then(() => G.announce && G.announce("LAP COPIED", 2, "info"), () => {});
    } catch (e) { Log.info("ui", "FirstLap share failed", e); }
  }
}

return Object.freeze({ create, decide, settled, isChallengeLink, isReturning, quickLapPreset, medalOf, nextStep, fmtLap, FIRST_LAP, QUICK_TRACKS });
})();

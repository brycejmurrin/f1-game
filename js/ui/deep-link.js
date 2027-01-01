/* Apex 26 — DeepLink: the installed-icon shortcuts (manifest.json `shortcuts`) land on `./?go=<door>`. Each door is a title button the
   player could have tapped; this clicks it once the title is live, then drops the param so a reload does not replay it.
   `?bench=<id>` starts one BENCHMARK test (js/perf/bench-run.js) the same way, for a phone or the device farm (#16442). */
const DeepLink = (function () {
"use strict";
const DOORS = Object.freeze({ race: "mb-race", daily: "mb-daily", nextgp: "mb-data", garage: "mb-garage", thumbs: "mb-learn" });
const RETRY_MS = 250, MAX_TRIES = 40;   // boot / loading plate / first-run layers can sit over the title for a few seconds
function parse(search) {
  let go = null;
  try { go = new URLSearchParams(search || "").get("go"); } catch (_) { return null; }
  return go && Object.hasOwn(DOORS, go) ? go : null;
}
/** Take `names` (and the #link unless `hash`) out of the address; false where the page may not rewrite it. */
function strip(names, hash) {
  try {
    const q = new URLSearchParams(location.search);
    for (const n of names) q.delete(n);
    const rest = q.toString();
    history.replaceState(history.state, "", location.pathname + (rest ? "?" + rest : "") + (hash || ""));
    return true;
  } catch (_) { return false; }   // file:/opaque origin
}
/* BACK IS ESCAPE. The Android back button / iOS edge swipe left the game from
   any screen, mid-race too (UI hunt 2026-10-29 #2). One sentinel entry, same
   URL, sits on top of the page's own: a back that pops it closes the top layer
   exactly as Escape would, else pauses a race, then re-pushes. On the bare
   title nothing takes it, so the sentinel stays spent and the next back leaves;
   the next tap or key re-arms it (Chromium's history intervention skips an
   entry pushed with no user activation until the page gets one anyway). */
const MARK = "apexBack", BASE = "apexBase";
// A HOW TO PLAY #htp-* section link is a fragment navigation: it fires
// popstate onto a fresh entry with no state, and treating that as BACK closed
// the sheet. So the entry each sentinel sits on is stamped BASE first; only a
// pop that lands on a stamped entry is a back off the sentinel.
function stateHas(key) {
  try { return !!(history.state && history.state[key]); } catch (_) { return false; }
}
function onSentinel() { return stateHas(MARK); }
function pushSentinel() {
  if (onSentinel()) return;
  try {
    if (!stateHas(BASE)) history.replaceState(Object.assign({}, history.state, { [BASE]: 1 }), "");
    history.pushState(Object.assign({}, history.state, { [MARK]: 1 }), "");
  } catch (_) { /* sandboxed page */ }
}
function onBack($) {
  if (onSentinel()) return;                     // forward onto our own entry: nothing to undo
  if (!stateHas(BASE)) return;                  // a fragment navigation, not a back off the sentinel
  const top = (TopModal.escapeFirst && TopModal.escapeFirst()) || (TopModal.escapeTop && TopModal.escapeTop());
  let took = !!top;
  if (!took && UiLayers.inRace()) { const p = $("pausebtn"); if (p) { p.click(); took = true; } }
  if (took) pushSentinel();
}
// SECTION LINKS ADD NO HISTORY (each cost a silent BACK): scroll, replace the hash, repaint aria-current.
const SECTION_NAVS = "#htp-contents, #cg-contents, #ch-contents";
function onSectionLink(e) {
  const a = e.target && e.target.closest ? e.target.closest("a[href^='#']") : null;
  if (!a || !a.closest(SECTION_NAVS) || e.defaultPrevented || e.button > 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const href = a.getAttribute("href"), sheet = a.closest("dialog, .sheet");
  const target = sheet && Array.from(sheet.querySelectorAll("[id]")).find((n) => "#" + n.id === href);
  if (!target) return;
  e.preventDefault();
  target.scrollIntoView({ block: "start" });
  if (typeof target.focus === "function") {
    if (target.tabIndex < 0 && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
  }
  try { history.replaceState(history.state, "", href); } catch (_) { /* sandboxed page */ }
  if (typeof AriaState !== "undefined" && AriaState.sync) AriaState.sync();
}
function guardBack($) {
  if (typeof history === "undefined" || typeof history.pushState !== "function") return;
  pushSentinel();
  window.addEventListener("popstate", () => onBack($));
  window.addEventListener("pointerdown", pushSentinel, true);
  window.addEventListener("keydown", (e) => { if (!e || !e.synthEsc) pushSentinel(); }, true);   // a synthetic Escape is no re-arm
  window.addEventListener("click", onSectionLink);
}
/* TT CHALLENGE LINK (#6884 A3): a #ghost= link from any Time Trial lap stages its circuit, in its conditions, as a
   time trial against its ghost (lap time = target). Stage only, never startRace. The guest is installed first
   (GhostShare.consumeHash in title-flow, or openChallenge). hooks: today, restoreFreePlay(), open(). */
function stageChallenge(G, d, h) {
  const idx = d && d.ok ? Tracks.LIST.findIndex((e) => e && e.id === d.track) : -1;
  if (idx < 0) return null;
  const prev = { flow: G.flow, session: G.session, trackIdx: G.trackIdx };   // restored if the door throws
  GameModes.enter(G, "tt");
  const daily = !!d.day && d.day === h.today;
  if (daily) {   // today's Daily keeps its own plan, in the class the lap was set in; the link's conditions are spent here (#14888)
    G.daily.select(d.day, d.class);
    GhostShare.takeCond(d.track);
  }
  else {
    G.daily.stop(); h.restoreFreePlay();
    G.trackIdx = idx;
    // RACE SETTINGS re-stages the TT draft from the guest's cond (race-settings.js stageDraft).
    if (d.cond) { G.raceWeather = d.cond.weather; G.raceTimeOfDay = d.cond.tod; }
    if (G.resetRaceDraft) G.resetRaceDraft();
  }
  try { h.open(); } catch (err) { Object.assign(G, prev); throw err; }
  if (!h.pasted) showCard(G, d);
  return { ok: true, track: d.track, daily, cond: daily ? null : d.cond, target: d.ghost.time };
}
// BEAT THIS GHOST (#13569): an opened link's start card rides the results-sheet bundle; a pasted code stays stage-only.
const showCard = (G, d) => Promise.resolve().then(() => { try { return GhostChallengeCard; } catch (_) { return GameResults.ensureLoaded(); } })
  .then(() => UiLayers.inRace() ? null : GhostChallengeCard.show(G, d)).catch(() => null);
// One tap on a pasted or opened link: decode, install the guest rival, stage. GhostShare.decode never throws.
async function openChallenge(value, G, h) {
  const d = await GhostShare.decode(value);
  if (!d.ok) return d;
  try { if (GhostShare.installGuest(d)) { try { GhostChallengeCard.disarm(); } catch (_) { /* card bundle absent */ } const staged = stageChallenge(G, d, Object.assign({}, h, { pasted: true })); if (staged) return staged; } } catch (_) { /* a broken hook: refuse, below */ }
  GhostShare.clearGuest();
  return { ok: false, reason: Tracks.LIST.some((e) => e && e.id === d.track) ? "corrupt" : "unknown-track" };
}
function create(G) {
  const { $, els } = G;
  try { GhostShare.setSender(() => G.player?.name); } catch (_) { /* a harness without GhostShare */ }   // every ghost link this player builds is signed (#13569)
  // ?bench=: untrusted, so BenchRun.fromLink matches it against its own list of tests, and nothing else starts. Out of the
  // address first: a test reloads the page between its parts, and a link still there would start it over each time.
  let bench = null;
  try { bench = new URLSearchParams(location.search).get("bench"); } catch (_) { /* no address to read */ }
  if (bench !== null) {
    guardBack($);
    if (strip(["bench", "go"])) setTimeout(() => LazyBundles.live().ensurePerfRig().then(() => BenchRun.fromLink(bench, titleLive))
      .catch(() => Log.info("game", "deep link dropped: benchmark did not load")), 0);
    return { go: null };
  }
  const go = parse(location.search);
  if (!go) { guardBack($); return { go: null }; }
  // THUMBS keeps its param: the page URL is what an iPhone's Add to Home Screen saves, so the icon reopens the drill.
  if (go !== "thumbs") strip(["go"], location.hash);
  guardBack($);
  // Only the bare title takes a shortcut: a layer over it (consent, career hub, a picker) or a race keeps the player where they are.
  function titleLive() {
    if (UiLayers.inRace() || els.overlay.hidden) return false;
    const top = UiLayers.top();
    return !top || top.id === "overlay";
  }
  function fire(tries) {
    if (!titleLive()) {
      if (tries < MAX_TRIES) setTimeout(() => fire(tries + 1), RETRY_MS);
      else Log.info("game", "deep link dropped: title never became live (" + go + ")");
      return;
    }
    const btn = go === "race" ? $("mb-race") : go === "daily" ? $("mb-daily") : go === "nextgp" ? $("mb-data") : go === "thumbs" ? $("mb-learn") : go === "garage" ? $("mb-garage") : null;   // literal ids: the dynamic-id ratchet is shrink-only
    if (!btn || btn.hidden || btn.disabled) { Log.info("game", "deep link dropped: door unavailable (" + go + ")"); return; }
    // NEXT GP means the schedule: the door opens the hub ON it (a 10 s tab poll missed slow loads).
    if (go === "nextgp") btn.dataset.openTab = "schedule";
    if (go === "thumbs") btn.dataset.openLesson = "thumbs";   // LearnDoor.open presses the lesson door
    btn.click();
  }
  // TitleFlow installs this consumer before TitleMenu/game.js bind DAILY,
  // DATA and GARAGE. Let that synchronous wiring finish before clicking a door.
  setTimeout(() => fire(0), 0);
  return { go };
}
return { create, parse, DOORS, onSectionLink, MARK, BASE, stageChallenge, openChallenge, showCard };
})();
Object.freeze(DeepLink);

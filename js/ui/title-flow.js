/* Apex 26 — TitleFlow: title-menu session entry and shared ghost links.
   Existing G flow/session slots stay authoritative; selectCareer preserves entry selection semantics. */
const TitleFlow = (function () {
"use strict";
/** @type {null | (() => { today: string, restoreFreePlay: () => void, open: () => void })} */
let h = null;
function create(G, deps) {
const { $, els } = G;
const { restoreFreePlaySelection, careerUi, refreshTitle, ensureNet } = deps;
let titleTransition = 0, titleTransitionSerial = 0;
let lobbyRequest = 0;
// FIRST LAP (#13579) reads the link this page opened with: consumeGhostHash() below clears it before FirstLap lands.
const bootLink = typeof location !== "undefined" ? { hash: location.hash || "", search: location.search || "" } : null;
// Settings/Help and other title doors live outside this module and may leave
// the title visible. Capture their activation before their handlers run: BACK
// must not revive a pending lobby request. The downloaded bundle stays cached.
els.overlay.addEventListener?.("click", (e) => {
  const door = e.target.closest?.("button, a");
  if (door && (door.id.startsWith("mb-") || door.tagName === "A")) lobbyRequest++;
}, true);
function vt(fn) {
  // Normal-motion snapshots defer the DOM swap. Claim the title now, before
  // an older async link/lobby load can mistake the still-visible title for idle.
  const mine = ++titleTransitionSerial;
  titleTransition = mine;
  try {
    deps.vt(() => {
      if (titleTransition !== mine) return;   // a newer navigation owns the swap
      try { fn(); }
      finally { if (titleTransition === mine) titleTransition = 0; }
    });
  } catch (err) {
    if (titleTransition === mine) titleTransition = 0;
    throw err;
  }
}
const showSelect = () => vt(() => { Screens.go("select", { hide: ["overlay"] }); });
const uiSelect = () => { if (G.soundOn) GameAudio.uiSelect(); };
const warmPick = () => G.scheduleFlybyTrack(true);
function titleIsLive(top = UiLayers.top()) {
  return !titleTransition && !UiLayers.inRace() && !els.overlay.hidden && (!top || top.id === "overlay");
}
$("mb-race").onclick = () => {
  GameModes.enter(G, "race");
  restoreFreePlaySelection();
  G.buildSelect();
  // Root VT: old title snapshot fades out before the select sheet fades in
  // (css/tokens.css ::view-transition-old/new(root)); do not overlap them.
  showSelect();
  uiSelect();
  warmPick();   // pre-build the saved pick while the picker is read
};
// Optional markup must not turn one missing screen into a whole-app boot failure.
if ($("mb-vs")) $("mb-vs").onclick = () => {
  // The peer-to-peer lobby starts the race once both sides agree. The bundle
  // lands before the screen does; ensureNet() wires the real lobby. Flow and
  // selection are written only once it has: a refused/offline load must leave
  // the title untouched and say so.
  const navigation = titleTransitionSerial;
  const request = ++lobbyRequest;
  Promise.resolve(ensureNet()).catch(() => false).then((ok) => {
    if (request !== lobbyRequest || navigation !== titleTransitionSerial || !titleIsLive()) return;
    if (!ok) { G.announce(LoadingScreen.failText("COULD NOT LOAD — CHECK YOUR CONNECTION OR RELOAD"), 4, "warning"); return; }
    GameModes.enter(G, "race");
    restoreFreePlaySelection();
    G.netLobby.open();
  });
  uiSelect();
};
function openTimeTrial(selectDaily, staged) {
  if (selectDaily || staged) UiExperience.leavePracticePick();   // PRACTICE passes neither
  GameModes.enter(G, "tt");
  let stagedTrackId = null;
  if (selectDaily) {
    const plan = G.daily.select(staged?.day, staged?.mode, staged?.variant);
    if (staged?.day) stagedTrackId = plan?.trackId ?? null;
  } else {
    if (staged?.track) G.daily.stop();
    restoreFreePlaySelection();
    if (staged?.track) {
      const idx = Tracks.LIST.findIndex(entry => entry.id === staged.track);
      if (idx >= 0) {
        G.trackIdx = idx;
        stagedTrackId = staged.track;
      }
    }
  }
  G.buildSelect({ stagedTrackId });
  showSelect();
  uiSelect();
  // Warm the selected circuit under the picker. Daily already pinned
  // track/weather/tod via select(); skipping the warm left START on a cold
  // Shanghai FOG compile that can burn the sheet's 30 s shader-prep wait on CI
  // (garage-out-before-card DAILY, tip 7ba546, 2026-10-11).
  warmPick();
}
$("mb-tt").onclick = () => openTimeTrial(false);
// EVENING RUN (#8619): the day's Daily plan at dusk or night, shorter, with its own best.
if ($("mb-evening")) $("mb-evening").onclick = () => openTimeTrial(true, { variant: "evening" });
// WEEKLY CUP (#8619): this ISO week's seeded time trial, its own best, beside Daily and Evening Run.
if ($("mb-weekly")) $("mb-weekly").onclick = () => openTimeTrial(true, { variant: "weekly" });
async function consumeGhostHash() {
  const challengeHooks = () => ({ today: DailyChallenge.dayKey(), restoreFreePlay: restoreFreePlaySelection,
    open: () => {
      UiExperience.leavePracticePick();
      G.buildSelect({ stagedTrackId: Tracks.LIST[G.trackIdx]?.id ?? null });
      vt(() => { Screens.go("select", { hide: ["overlay"] }); });
      G.scheduleFlybyTrack(true);
    } });
  consumeGhostHash.challengeHooks = challengeHooks;
  // Re-check the complete title state after decoding too: Settings leaves the
  // title visible underneath it. A rejected async completion must also re-arm
  // BACK's retry, otherwise its preserved fragment waits forever for a reload.
  const titleLive = () => {
    // MID-RACE links wait for quitToMenu, which re-reads the intact fragment.
    if (UiLayers.inRace()) { Log.info("game", "ghost deferred: race"); return false; }
    const top = els.overlay.hidden ? null : UiLayers.top();
    if (titleIsLive(top)) return true;
    Log.info("game", "ghost deferred: title");
    // One-shot; a re-defer re-arms it on whatever layer is then on top.
    if (typeof MutationObserver === "function" && /(?:^#|&)(?:ghost|share|paddock)=/.test(location.hash) && !els.overlay._apexLinkWatch) {
      const watch = els.overlay._apexLinkWatch = new MutationObserver(() => {
        watch.disconnect(); els.overlay._apexLinkWatch = null; setTimeout(consumeGhostHash, 0);
      });
      for (const el of [els.overlay, top]) if (el) watch.observe(el, { attributes: true, attributeFilter: ["hidden", "open"] });
    }
    return false;
  };
  if (!titleLive()) return null;
  const shared = await GhostShare.consumeHash({ valid: titleLive,
    notify: (message, result) => G.announce(message, result?.ok ? 3 : 4, result?.ok ? "info" : "warning"),
  });
  // TT challenge: circuit + conditions + ghost + target, staged by DeepLink (#6884 A3).
  if (shared?.ok) DeepLink.stageChallenge(G, shared, challengeHooks());
  // Setup / livery / daily envelopes on #share= — stage only, never startRace.
  if (typeof ShareCode !== "undefined" && titleLive()) {
    const started = { n: 0 };
    await ShareCode.consumeHash({
      valid: titleLive,
      apply: (decoded) => ShareCode.apply(decoded, {
        store: G.store,
        startRace: () => { started.n++; },
        selectTeam: (teamId) => {
          const ti = Teams.LIST.findIndex((t) => t.id === teamId);
          if (ti >= 0) G.teamIdx = ti;
        },
        openGarage: (from) => {
          // Free play: a Time Trial or season backed out of still holds classOn() on F1 (#14618). Written only when
          // stale, since a flow write frees the prebuilt car.
          if (G.flow === "season" || G.session === "tt") GameModes.enter(G, "race");
          G.openGarage(from);
        },
        openDaily: (_decoded, staged) => {
          UiExperience.leavePracticePick();
          GameModes.enter(G, "tt");
          const plan = G.daily.select(staged.day, staged.mode);
          G.buildSelect({ stagedTrackId: plan?.trackId ?? null });
          vt(() => { Screens.go("select", { hide: ["overlay"] }); });
          G.scheduleFlybyTrack(true);
        },
        // A card's lap link (#share=APXC1): today's Daily goes through openDaily;
        // any other day stages the circuit in free-play time trial.
        today: DailyChallenge.dayKey(),
        openTrack: (decoded) => openTimeTrial(false, decoded),
      }),
      notify: (message, result) => {
        if (started.n) Log.warn("game", "share apply tried startRace — ignored");
        G.announce(message, result?.ok ? 3 : 4, result?.ok ? "info" : "warning");
      },
    });
  }
  // Paddock rides LAZY_RESULTS_SHEET (off the boot wall): an invite or result link loads it first.
  // ensureLoaded() is true once the sheet is in, so a lone paddock.js 404 is checked apart. A failed load keeps the link.
  if (/(?:^#|&)paddock=/.test(globalThis.location?.hash || "") && titleLive()) {
    const ok = await GameResults.ensureLoaded();
    if (!titleLive()) return shared;
    if (!ok || typeof Paddock === "undefined") G.announce(I18n.t("title.paddock.failJoin", null, "PADDOCK FAILED TO LOAD — RELOAD TO JOIN"), 4, "warning");
    else await Paddock.Ui.consumeLink(G, titleLive);
  }
  return shared;
}
consumeGhostHash();
const door = $("mb-paddock");
if (door) door.onclick = () => {
  uiSelect();
  GameResults.ensureLoaded().then((ok) => {
    if (ok && typeof Paddock !== "undefined") Paddock.Ui.open(G);
    else G.announce(I18n.t("title.paddock.failTap", null, "PADDOCK FAILED TO LOAD — TAP AGAIN"), 3, "warning");
  });
};
const paintDoor = () => {   // the text node after the icon, and the label
  if (!door?.lastChild) return;
  door.lastChild.textContent = I18n.t("title.paddock", null, "PADDOCK");
  door.setAttribute("aria-label", I18n.t("title.paddock.label", null, "Paddock — Mini-league via links"));
};
paintDoor(); I18n.onChange(paintDoor);
DeepLink.create(G);   // installed-icon shortcuts: ?go=race|daily|nextgp|garage
window.addEventListener("hashchange", consumeGhostHash);
// HTP section links write #htp-*; CLOSE (and Esc via data-esc-close) must drop
// a stale hash so reopen does not jump mid-pane. Keep this off game.js: that
// file's pick-tests blast radius is circuits/physics and overflows the selected gate.
const htpClose = $("htp-close");
if (htpClose) {
  htpClose.addEventListener("click", () => {
    if (/^#htp-/.test(location.hash || "")) {
      try { history.replaceState(history.state, "", location.pathname + location.search); } catch (_) { /* file:/opaque */ }
    }
  });
}
$("mb-season").onclick = () => {
  GameModes.enter(G, "season");
  // Replace any career alias with the repaired standalone save; finished stays readable.
  G.season = SeasonCal.load();
  // Finished championship: trackIndex(rounds()) is -1 — park the flyby on the
  // last raced circuit instead of crashing loadTrack.
  let ti = SeasonCal.trackIndex(G.season.round);
  if (ti < 0) {
    const last = SeasonCal.rounds(G.season) - 1;
    ti = last >= 0 ? SeasonCal.trackIndex(last) : 0;
  }
  G.trackIdx = ti;
  G.buildSelect();
  showSelect();
  uiSelect();
  warmPick();   // pre-build the saved pick while the picker is read
};
// Career's calendar is fixed, so its hub replaces the circuit picker.
function openCareer() {
  GameModes.enter(G, "career");
  deps.selectCareer();
  // vt: the same staggered root fade RACE / SEASON / GARAGE take off the title.
  vt(() => { careerUi.openHub(); Screens.go("overlay", true); });
  uiSelect();
  warmPick();   // the hub's next round, pre-built behind it
}
// The same entry, stopping at the slot picker. Deliberately does NOT engage the
// career flow: nothing has been chosen yet, so a save's rules must not be live —
// the picker's own handler calls openCareer() once a slot is taken.
// Pass "title" so Esc/BACK returns here, never to the CAREER hub (U01).
function openCareerSlots() {
  vt(() => { careerUi.openSlots("title"); Screens.go("overlay", true); });
  uiSelect();
}
function refreshCareerButton() {
  refreshTitle();
}
// FIRST LAP (#13579): a first visit's START DRIVING choice. Lazy and fetched only while the exported `onboarded`
// mask lacks its bit (Onboard.FIRST_LAP), so a returning player never loads it; FirstLap.create decides the rest.
// A harness or dev page (wantAgentSurface: the spec fixture's __TEST_MODE, webdriver, localhost, ?apex) keeps the
// normal title: browser specs boot a fresh store, some fake webdriver=false, and drive #menu-buttons
// (FirstLap's own logic is VM-tested: onboard.test.mjs; this gate: title-flow.test.mjs).
const firstLapBit = 16;   // Onboard.FIRST_LAP (= FirstLap.FIRST_LAP, pinned in tests/unit/onboard.test.mjs); a literal: no eval-time read
if (typeof ScriptLoader !== "undefined" && !LazyBundles.live()?.wantAgentSurface() && G.store && G.store.get && !((G.store.get("onboarded", 0) | 0) & firstLapBit)) {
  ScriptLoader.create().load(["js/ui/first-lap.js"], [], { strict: true, ready: () => typeof FirstLap !== "undefined" })
    .then((ok) => { if (ok && titleIsLive()) FirstLap.create(G, { openTimeTrial, loc: bootLink, menu: () => $("menu-buttons") }); else if (ok) Log.info("ui", "first-lap: title not live"); })
    .catch((e) => Log.warn("ui", "first-lap did not load", e));
}

h = consumeGhostHash.challengeHooks;
return { openTimeTrial, consumeGhostHash, openCareer, openCareerSlots, refreshCareerButton, challengeHooks: h };
}
  return { create, challengeHooks: () => h && h() };
})();
Object.freeze(TitleFlow);

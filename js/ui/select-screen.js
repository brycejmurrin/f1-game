/* Apex 26 — the select-screen UI for js/game.js: the circuit picker as a flag
   strip over a hero (the in-game still of the chosen circuit with its lap
   outline drawn on top and its numbers beside it), plus the fullscreen
   circuit-detail modal. The screen answers WHERE you race and nothing else —
   who you are and what you drive belong to the garage (js/garage/setup-sheet.js),
   opened from YOUR CAR. NEXT goes to race settings.
   Also owns the shared team-picker sheet (#teampicker) that the garage opens.
   Pure DOM; live selection state comes through the ctx façade G handed to
   Menus.create(G). Consumes globals Teams, Tracks, TrackMaps, Flags, SeasonCal
   (the season's calendar is the PLAYER's now — length, circuits and order).
   Must load BEFORE js/game.js (see index.html). */
const Menus = (function () {
  "use strict";

function create(G, preparePickerTrack = () => G.scheduleFlybyTrack(true), hourFor = (_t) => G.raceTimeOfDay) {
Log.info("ui", "Menus.create");
const dep = Object.freeze({ get GameAudio() { return typeof GameAudio !== "undefined" ? GameAudio : null; } });
if (typeof GfxEscalation !== "undefined" && GfxEscalation.noteCleanMenuBoot) GfxEscalation.noteCleanMenuBoot();
// Stable helpers from the game.js closure.
// No tickUi: every handler here already plays uiSelect, and a tickUi after it
// was a second blip on one click (the track and team tiles).
const { $, els, store, cssCol, fmtTime, ttBoard } = G;
// The best-time star counts only laps of the circuit's CURRENT layout: a lap
// saved before a layout revision (Kyalami's direction flip, revision 2) stays
// stored but is a lap of a different circuit, so it is not shown as the record.
const liveBoard = (t) => typeof Ghost === "undefined" ? ttBoard(t.id) : ttBoard(t.id).filter((e) => Ghost.layoutRevision(e.context) === (t.revision || 1));

// localStorage can be unavailable even while the game remains fully playable.
// Surface that distinction globally: the in-memory cache preserves this
// session, but the player must know a reload will discard it and must have a
// recovery path that never exports credentials or unrelated preferences.
// The banner is static shell DOM (index.html #save-warning). It answers ONE
// question — did a WRITE fail? — through store.writeFailed(): a corrupt key
// that fails to parse also sets store.broken, and that used to raise a
// session-long SESSION ONLY banner over a save that was writing fine.
const saveWarning = $("save-warning");
const saveWarningDetail = $("save-warning-detail");
const saveDismiss = $("save-dismiss");
// store.writeFailed() (js/core/store.js, lane L3): the latest failed write whose
// key has not since been written durably, or null. Before it exists, the old
// `broken` flag is the only signal there is.
const writeFailed = () => (store.writeFailed ? store.writeFailed() : store.broken);
// Spoken ONCE per failure through #announce-live, the always-present polite
// region — via LiveRegion (js/ui/live-region.js), its ONE writer, at SAVE
// priority: a radio call or a flag in the same tick queues behind or ahead of
// it instead of overwriting it. A bare write only where that module is absent.
let saveSpoken = false;
const sayOnce = (text) => {
  const live = $("announce-live");
  if (saveSpoken || !live) return;
  saveSpoken = true;
  if (typeof LiveRegion !== "undefined") LiveRegion.say(text, "save");
  else live.textContent = text;
};
const setSaveCollapsed = (on) => {
  if (!saveWarning) return;
  if (on) saveWarning.dataset.collapsed = ""; else delete saveWarning.dataset.collapsed;
  if (saveDismiss) {
    saveDismiss.setAttribute("aria-expanded", on ? "false" : "true");
    saveDismiss.textContent = on ? "NOT SAVING" : "DISMISS";
  }
};
let healthLoading = false;
const mountWarningHealth = () => {
  if (typeof SaveHealth !== "undefined") { SaveHealth.mount(saveWarning, { store }); return; }
  if (healthLoading || typeof SettingsExport === "undefined" || !SettingsExport.ready) return;
  healthLoading = true;
  SettingsExport.ready().then(ok => {
    healthLoading = false;
    if (ok && !saveWarning.hidden && typeof SaveHealth !== "undefined") SaveHealth.mount(saveWarning, { store });
  });
};
// #10317 M3: a refused write the mirror committed; #10468 M3: a restore can skip it, so promise only the copy.
const saveWarningText = (reason, mirrored) => (mirrored
  ? "Storage is full, but your latest progress was copied to this device's backup; the game tries to restore it the next time it opens"
  : "Progress will be lost when this page closes or reloads") + (reason ? " (" + reason + ")." : ".");
let warnReason = null;
const showSaveWarning = (reason) => {
  if (!saveWarning) return;
  saveWarning.hidden = false; warnReason = reason;
  const mirrored = !!(store.refusedMirrored && store.refusedMirrored());
  saveWarningDetail.textContent = saveWarningText(reason, mirrored);
  sayOnce(mirrored ? "Storage full. Your latest progress was copied to this device's backup." : "Saving unavailable. Progress will be lost when this page closes or reloads.");
  mountWarningHealth();
};
// The mirror commits after the warning shows: reword it then.
if (store.onMirrorCommit) store.onMirrorCommit(() => { if (saveWarning && !saveWarning.hidden) showSaveWarning(warnReason); });
const hideSaveWarning = () => {
  if (!saveWarning) return;
  saveWarning.hidden = true;
  setSaveCollapsed(false);   // a LATER failure is new news: it opens in full
  saveSpoken = false;
};
if (saveDismiss) saveDismiss.onclick = () => setSaveCollapsed(saveDismiss.getAttribute("aria-expanded") === "true");
if (writeFailed()) showSaveWarning(writeFailed());
store.subscribe((change) => {
  if (change && change.local && change.durable === false) showSaveWarning(change.reason);
});

const retrySave = () => {
  const readOnlySave = (r) => r && (r.reason === "ended" || r.reason === "newer-version" || r.reason === "calendar-unavailable" || r.reason === "unknown circuit");
  const saves = [];
  const career = typeof Career === "undefined" ? null : Career;
  if (career?.data?.() &&
      (!store.careerWriteStatus || store.careerWriteStatus().ok)) {
    career.save();
    const st = career.saveStatus();
    if (!readOnlySave(st)) saves.push(st);
  }
  if (G.season && !career?.inCareer?.()) {
    const st = SeasonCal.save(G.season);
    if (!readOnlySave(st)) saves.push(st);
  }
  // A refused ghost holds a whole snapshot. Rebase pending laps against disk
  // before generic retry can overwrite a second tab's still-unannounced PBs.
  const pending = store.writeFailed?.();
  if (typeof Ghost !== "undefined") Ghost.flush();
  if (typeof InputGhost !== "undefined") InputGhost.flush();
  // Retry the remaining failures after career, season and ghosts have saved their current state.
  const rest = store.retryFailed();
  if (pending || rest.retried) saves.push(rest);
  // Without a pending save, probe whether storage is writable again.
  if (!saves.length) saves.push(store.write("saveProbe", { at: Date.now() }));
  if (saves.every(r => r?.durable)) {
    // Successful writes clear their own failure records. Only the session warning remains.
    store.broken = null;
    hideSaveWarning();
    G.announce?.("SAVE RESTORED");
  } else showSaveWarning(saves.find(r => r?.reason)?.reason || store.broken);
};
let recoveryExporting = false;
const exportRecovery = async () => {
  if (recoveryExporting) return;
  recoveryExporting = true;
  const button = $("save-export");
  if (button) button.disabled = true;
  try {
    // SaveFile writes and saves it (#8404). It lives in LAZY_SAVES_DATA, fetched like any script, so a broken store still loads it.
    if (typeof SaveFile === "undefined" && typeof SettingsExport !== "undefined" && SettingsExport.ready) await SettingsExport.ready();
    if (typeof SaveFile === "undefined") throw new Error("save file bundle did not load");
    const note = await SaveFile.exportRecovery(G.season, writeFailed() || store.broken || "unknown");
    if (G.announce) G.announce(note);
  } catch (e) {
    if (G.announce) G.announce(typeof NativeDownload !== "undefined" && NativeDownload.isCancelled(e) ? "RECOVERY EXPORT CANCELLED" : "RECOVERY EXPORT FAILED");
  } finally {
    recoveryExporting = false;
    if (button) button.disabled = false;
  }
};
if ($("save-retry")) $("save-retry").onclick = retrySave;
if ($("save-export")) $("save-export").onclick = exportRecovery;

// At boot, only a persisted reset explains a reload. In-page recovery
// calls showCtxLostNotice directly even if session storage is unavailable.
const CTX_LOST_NOTICE_KEY = "apex26.ctxLostNotice";
const CTX_LOST_NEED_RELOAD_KEY = "apex26.ctxLostNeedReload";
const CTX_LOST_EXHAUSTED_KEY = "apex26.ctxLostExhausted";
const CTX_LOST_NOTICE_MSG = "Graphics reset — retrying with lighter settings";
const CTX_LOST_EXHAUSTED_MSG = "Graphics keep resetting — reload or pick another RENDERER";
let ctxLostNotice = $("ctx-lost-notice");
if (!ctxLostNotice) {
  ctxLostNotice = document.createElement("aside");
  ctxLostNotice.id = "ctx-lost-notice";
  ctxLostNotice.hidden = true;
  ctxLostNotice.setAttribute("role", "status");
  ctxLostNotice.setAttribute("aria-labelledby", "ctx-lost-notice-title");
  const title = document.createElement("strong");
  title.id = "ctx-lost-notice-title";
  title.textContent = "GRAPHICS RESET";
  const detail = document.createElement("span");
  detail.id = "ctx-lost-notice-detail";
  detail.textContent = CTX_LOST_NOTICE_MSG;
  const retry = document.createElement("button");
  retry.id = "ctx-lost-retry";
  retry.type = "button";
  retry.textContent = "RETRY";
  const dismiss = document.createElement("button");
  dismiss.id = "ctx-lost-dismiss";
  dismiss.type = "button";
  dismiss.textContent = "DISMISS";
  dismiss.setAttribute("aria-expanded", "true");
  ctxLostNotice.append(title, detail, retry, dismiss);
  els.overlay.appendChild(ctxLostNotice);
  Object.assign(ctxLostNotice.style, {
    position: "fixed", top: "max(8px, env(safe-area-inset-top, 0px))", left: "50%",
    transform: "translateX(-50%)", width: "min(48rem, calc(100vw - 16px))", display: "grid", gap: "8px", padding: "8px",
    border: "1px solid rgba(255, 209, 128, 0.72)", borderRadius: "8px",
    background: "rgba(25, 18, 8, 0.96)", color: "#fff3d6", fontSize: "12px",
  });
  for (const btn of ctxLostNotice.querySelectorAll("button")) {
    Object.assign(btn.style, {
      minHeight: "44px", padding: "0 8px", border: "1px solid rgba(255,255,255,.2)",
      borderRadius: "999px", background: "rgba(255,255,255,.08)", color: "#fff", fontWeight: "800",
    });
  }
}
let ctxLostSpoken = false;
const hideCtxLostNotice = () => {
  if (!ctxLostNotice) return;
  ctxLostNotice.hidden = true;
  delete ctxLostNotice.dataset.collapsed;
  if ($("ctx-lost-dismiss")) {
    $("ctx-lost-dismiss").setAttribute("aria-expanded", "true");
    $("ctx-lost-dismiss").textContent = "DISMISS";
  }
  ctxLostSpoken = false;
};
const showCtxLostNotice = (onlyIfStashed = false) => {
  if (!ctxLostNotice || G.state !== "menu") return;
  let pending = false;
  try {
    pending = sessionStorage.getItem(CTX_LOST_NOTICE_KEY) === "1";
    if (pending) sessionStorage.removeItem(CTX_LOST_NOTICE_KEY);
  } catch (_) { /* no persisted notice */ }
  if (onlyIfStashed && !pending) return;
  ctxLostNotice.hidden = false;
  let exhausted = false;
  try { exhausted = sessionStorage.getItem(CTX_LOST_EXHAUSTED_KEY) === "1"; } catch (_) { /* blocked storage */ }
  if (exhausted) try { sessionStorage.removeItem(CTX_LOST_EXHAUSTED_KEY); } catch (_) { /* one-shot copy */ }
  const msg = exhausted ? CTX_LOST_EXHAUSTED_MSG : CTX_LOST_NOTICE_MSG;
  const detail = $("ctx-lost-notice-detail");
  if (detail) detail.textContent = msg;
  if (!ctxLostSpoken) {
    ctxLostSpoken = true;
    const said = msg + ". Press Retry to start again.";
    if (typeof LiveRegion !== "undefined") LiveRegion.say(said, "save");
    else if ($("announce-live")) $("announce-live").textContent = said;
  }
  if (G.announce) G.announce(msg, 5, "info");
};
if ($("ctx-lost-dismiss")) $("ctx-lost-dismiss").onclick = () => hideCtxLostNotice();
if ($("ctx-lost-retry")) $("ctx-lost-retry").onclick = () => {
  let needReload = false;
  try { needReload = sessionStorage.getItem(CTX_LOST_NEED_RELOAD_KEY) === "1"; } catch (_) { /* blocked storage */ }
  if (needReload) {
    try { sessionStorage.setItem(CTX_LOST_NOTICE_KEY, "1"); } catch (_) { /* explain the reload */ }
    try { sessionStorage.removeItem(CTX_LOST_NEED_RELOAD_KEY); } catch (_) { /* one reload per click */ }
    hideCtxLostNotice();
    try { location.reload(); } catch (_) { /* harness */ }
    return;
  }
  hideCtxLostNotice();
  if (G.startRace) G.startRace();
};
// Title/menu only: any race entry or state hop off "menu" must drop the card —
// RETRY/DISMISS are not the only ways out (RACE!, Data Hub daily, quali sheet…).
const bindCtxLostNoticeOnMenuExit = () => {
  if (G.startRace) {
    const raceStart = G.startRace;
    Object.defineProperty(G, "startRace", {
      configurable: true,
      enumerable: true,
      value(...args) {
        hideCtxLostNotice();
        return raceStart.apply(G, args);
      },
    });
  }
  if (G.cmd && G.cmd.setState) {   // every state write outside game.js goes through cmd.setState (#6920 U2.4)
    const setState = G.cmd.setState;
    G.cmd.setState = (next, why) => {
      const wasMenu = G.state === "menu";
      setState(next, why);
      if (wasMenu && next !== "menu") hideCtxLostNotice();
    };
  }
};
bindCtxLostNoticeOnMenuExit();
showCtxLostNotice(true);

/** Title menu after quitToMenuAfterCtxLost: screens, inert, doors, home preview latch. */
const restoreMenuAfterGraphicsReset = () => {
  const closeDialog = (el) => {
    if (!el) return;
    el.hidden = true;
    try { if (el.open && typeof el.close === "function") el.close(); } catch (_) { /* already closed */ }
  };
  closeDialog($("race-settings"));
  closeDialog($("loading"));
  Screens.go("overlay", { hide: ["select"] });   // one screen writer (#7924 m8a)
  if (els.overlay) {
    if ("inert" in els.overlay) els.overlay.inert = false;
    els.overlay.removeAttribute("aria-hidden");
    delete els.overlay.dataset.homeReady;
  }
  if (typeof TopModal !== "undefined" && TopModal.syncMenuIsolation) TopModal.syncMenuIsolation();
  if (typeof TitleMenu !== "undefined" && TitleMenu.repairDestinations) TitleMenu.repairDestinations(document);
  if (typeof document !== "undefined" && document.documentElement) {
    delete document.documentElement.dataset.homeLive;
    document.documentElement.dataset.homeScene = "static";
  }
  if (els.overlay) els.overlay.dataset.homeScene = "static";
  try { if (G.gfx && G.gfx.invalidateSoftPresent) G.gfx.invalidateSoftPresent(); } catch (_) { /* pre-boot harness */ }
  if (G.scheduleFlybyTrack) G.scheduleFlybyTrack(true);
};

// Progressive-enhancement screen swap: run a DOM change inside a native
// same-document View Transition when the browser supports it (Baseline 2025)
// for a free crossfade, else run it plainly. Zero dependency, purely visual —
// the swap always happens; only the animation is enhanced. Reduced-motion is
// honoured by the ::view-transition CSS in css/tokens.css.
//
// The `applied` guard + timeout are not decoration: a fire-and-forget
// startViewTransition can DROP its update callback when the page is not actively
// compositing (reproduced opening the track-detail modal from the static select
// screen, where no game-loop frames are running — the modal simply never
// appeared). The safety net applies the DOM change directly if the transition
// has not run it within a couple of frames; the guard makes a double-fire a
// no-op if the transition callback later runs after all.
//
// Reduced motion skips the whole mechanism, not just the animation:
// startViewTransition SNAPSHOTS the page either way, and on a software
// rasteriser that blocks the main thread for seconds (3.2 s per swap on
// SwiftShader). The test suite pins reducedMotion:"reduce" and rides this.
// REDUCE MOTION (TitleFx.mode()) decides, so its OFF wins over the device
// (#16212): by fadeIn, since css/tokens.css cancels the crossfade there.
const vtReduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
// Touch / coarse pointer: startViewTransition snapshots the title WebGL layer
// and blocks the main thread on return (D·IP2 BrowserStack iPhone: 1.2 s worst
// frame title←select). Same direct-apply path as reduced motion — the crossfade
// is not worth a hitch on the phone Bryce plays on (fadeIn below replaces it).
const vtPhone = window.matchMedia
  ? (window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(hover: none)").matches)
  : false;
// The phone still gets a transition, just not a snapshot: whatever screen the
// swap reveals fades in over 120 ms (design pass #3, lane 2c's proposal). An
// opacity animation runs on the compositor, so the WebGL title is never read
// back, and the swap itself stays synchronous.
const SHOWN = "#overlay:not([hidden]), .screen:not([hidden])";
const fadeIn = (fn) => {
  const before = new Set(document.querySelectorAll(SHOWN));
  fn();
  for (const s of document.querySelectorAll(SHOWN)) {
    if (!before.has(s) && s.animate) s.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: "cubic-bezier(0, 0, 0.2, 1)" });
  }
};
const vt = (fn) => {
  if (!document.startViewTransition || (typeof TitleFx !== "undefined" ? TitleFx.mode() === "reduce" : vtReduce.matches)
    || document.documentElement.dataset.motion === "reduce") { fn(); return; }
  if (vtPhone || vtReduce.matches) { fadeIn(fn); return; }
  let applied = false;
  const run = () => { if (applied) return; applied = true; fn(); };
  try {
    const t = document.startViewTransition(run);
    // Skipped or timed-out snapshots reject ready/finished independently.
    // Animation failure must not raise the app's full-screen crash overlay.
    if (t) for (const p of [t.ready, t.finished, t.updateCallbackDone]) if (p) p.catch(() => {});
  } catch (_) { run(); return; }
  setTimeout(run, 60);
};

// Full-screen team picker: the twelve-way team choice. Its ONE host is the
// garage's TEAM & DRIVER tab — the garage is the one place a team is chosen.
const teamPicker = () => $("teampicker");
// After TopModal's mirror (a MutationObserver microtask queued by the `hidden`
// write) has run showModal()/close(): FIFO, so a later microtask sees its result.
const afterMirror = (fn) => (typeof queueMicrotask === "function" ? queueMicrotask(fn) : Promise.resolve().then(fn));
let previewOpenRaf = 0;

function fittedLivery(t) {
  // These adapters also own the active My Team career slot. Reading the store
  // directly here made its garage TEAM swatch show the unrelated GP paint.
  const id = G.getLiveryId(t.id);
  const list = G.getLiveries(t);
  return list.find((l) => l.id === id) || list[0] || null;
}

// "#12 Senna", or just "Senna" where the number is not a fact.
//
// ONLY for legends. Ten of the twelve have no SOURCED racing number — only
// Senna's 12 and Mansell's 5 are — and js/data/legends.js parks the rest at 1
// as a neutral placeholder rather than inventing one, so the tile printed "#1"
// ten times as if it meant something. A real driver's number IS a fact and is
// always shown: #1 Norris is the reigning champion, not a missing value, and an
// `n > 1` rule applied to everyone would have quietly hidden it.
function driverLabel(d, placeholderNum) {
  const last = d.name === "Your Name" ? d.name : d.name.split(" ").pop();
  return (placeholderNum && !(d.num > 1)) ? last : "#" + d.num + " " + last;
}

/** Team-tile crest bitmap edge for a device pixel ratio: 32 CSS px x dpr x 1.5, never under 48 or over 128. */
function swatchPx(dpr) {
  const d = +dpr > 0 ? +dpr : 1;
  return Math.max(48, Math.min(128, Math.round(32 * 1.5 * d)));
}
function teamSwatch(t) {
  const sw = document.createElement("span");
  sw.className = "tm-colour";
  const liv = fittedLivery(t);
  // A team may wear a crest that is not its own id: a LEGENDS car carries the
  // marque badge of the car it is (Ferrari for Schumacher, McLaren for Senna),
  // and legends whose marque has no crest in js/car/crest-paths.js carry none
  // rather than a borrowed one. `crest` is absent on every other team, so they
  // keep resolving by id exactly as before.
  const crestId = t.crest || t.id;
  const c1 = (liv && liv.c1) || t.color;
  const c2 = (liv && liv.c2) || t.color2 || t.color;
  // Fitted scheme, not the factory pair: a player who painted the car should
  // see that paint on the TEAM tile. The lockup is the same crest the garage
  // wall and the car share.
  if (typeof LiveryTex !== "undefined" && LiveryTex.paintSwatch) {
    const c = document.createElement("canvas");
    // Backing store follows the panel: .tm-colour is a 32 CSS px box (css/select.css), so the fixed 48 px
    // this used to be put 48 texels on 99 device px on a DPR-3 phone (measured 0.49 px per device px,
    // docs/notes/PIXEL-TRUTH-HUNT-2026-11-09.md F4). x1.5 covers a zoomed sheet; 128 bounds 22 tiles.
    c.width = c.height = swatchPx(typeof window !== "undefined" ? window.devicePixelRatio : 1);
    c.setAttribute("aria-hidden", "true");
    LiveryTex.paintSwatch(c.getContext("2d"), crestId, liv || { c1, c2 }, c.width, c.height);
    sw.appendChild(c);
  } else {
    sw.style.background = "linear-gradient(135deg," + cssCol(c1) + " 62%," + cssCol(c2) + " 62%)";
  }
  sw.setAttribute("aria-hidden", "true");
  return sw;
}

/* Open/close the team picker (the garage's TEAM tab is its one caller). */
function setTeamPicker(open, hasDirtyDraft) {
  // Build on open, not in buildSelect(): opened from the garage straight off
  // the title screen, buildSelect has never run and the sheet would be empty.
  Log.info("ui", "Menus.setTeamPicker " + (open ? "open" : "close"));
  if (open) buildTeamPicker(hasDirtyDraft);
  teamPicker().hidden = !open;
  if (open) {
    ScrollFadeRefresh();
    // FOCUS THE CURRENT TEAM, not CLOSE (#tp-close carries the sheet's
    // autofocus): the keyboard and pad start where the player already is, as
    // the duel picker does. A microtask, so it runs after TopModal's mirror
    // has called showModal() (which applies autofocus).
    afterMirror(() => {
      const target = els.selTeams.querySelector(".team-tile.active");
      if (target && !teamPicker().hidden) target.focus();
    });
  }
}

function buildTeamPicker(hasDirtyDraft) {
  const discard = hasDirtyDraft && Dom.armSlot();
  els.selTeams.textContent = "";
  Teams.LIST.forEach((t, i) => {
    const b = document.createElement("button");
    b.className = "team-tile" + (i === G.teamIdx ? " active" : "");
    // A visual outline is not a state a screen reader can see; role=option +
    // aria-selected is what makes the current team announce as current.
    b.setAttribute("role", "option");
    b.setAttribute("aria-selected", i === G.teamIdx ? "true" : "false");
    const body = document.createElement("span");
    body.className = "tm-body";
    const name = document.createElement("span");
    name.className = "tm-name"; name.textContent = t.name;
    const sub = document.createElement("span");
    sub.className = "tm-sub";
    // Whose seats are already spoken for, so it reads BEFORE you tap rather
    // than only on the driver chips one screen later. Empty off-line, which is
    // what keeps every solo mode exactly as it was.
    const taken = G.peerSeats ? G.peerSeats() : [];
    const isTaken = (si, seats = taken) => seats.some((s) => s.team === t.id && s.driver === si);
    // ONE LINE, and a team with a long roster must not be allowed to write a
    // paragraph into it. LEGENDS carries all twelve drivers so the driver picker
    // can offer them, and joining all twelve here overflowed the tile and pushed
    // the card over its neighbour (seen on a real screen, 2026-09-17): the grid
    // is built for the two names every other team has.
    //
    // So the Legends tile says WHO YOU ARE and WHAT YOU ARE IN, which is the
    // useful thing anyway — the roster lives one tap away in the driver picker.
    const seatName = (d, si) => driverLabel(d, !!t.legends) + (isTaken(si) ? " (TAKEN)" : "");
    if (t.legends) {
      const seat = Math.min(Math.max(G.teamIdx === i ? (G.driverIdx | 0) : 0, 0), t.drivers.length - 1);
      const d = t.drivers[seat];
      sub.textContent = d ? seatName(d, seat) + "  ·  " + (t.engine || "") : "";
    } else {
      sub.textContent = t.drivers.map(seatName).join("  ·  ");
    }
    body.append(name, sub);
    b.append(teamSwatch(t), body);
    b.onclick = () => {
      // Same as the circuit row: the decision this sheet exists for clicked
      // silently while the card that OPENED it did not.
      if (G.soundOn) dep.GameAudio?.uiSelect();
      // The team you already have: a dismiss, not a pick. Falling through reset
      // the seat to the first free one (seat 1 -> 0) and, on LEGENDS, switched
      // to Schumacher and reseeded the tuned build. The garage driver chips
      // guard the same way (`i === G.driverIdx`).
      if (i === G.teamIdx) { setTeamPicker(false); return; }
      // The old team's driver index means nothing here, and a flat seat 0 may
      // be the other player's seat in a friend race. Take the first seat nobody holds; the
      // seat-clash rule in js/net/lobby.js catches the simultaneous case.
      if (hasDirtyDraft?.() && !discard.is(sub)) {
        discard.arm(sub, "DISCARD EDITS?");
        G.announce?.("Discard livery edits? Choose " + t.name + " again to confirm.");
        return;
      }
      const seats = G.peerSeats ? G.peerSeats() : [];
      const seat = t.drivers.findIndex((_, si) => !isTaken(si, seats));
      if (seat < 0) {
        discard?.disarm();
        G.announce?.("No free seat on " + t.name);
        return;
      }
      G.teamIdx = i; G.driverIdx = seat; store.set("team", i);
      // The team-accent skin (--accent) was only ever written by the HUD's
      // first race tick, so the garage kept the LAST race's colours.
      try { document.documentElement.dataset.team = t.id; } catch (_) { /* no DOM */ }
      // TEAM menu accents are concrete on :root (rather than a CSS var) so
      // they also work before the HUD exists. Repaint that cached value when
      // the player changes team in the garage picker; otherwise MENU ACCENT =
      // TEAM stays on the previously selected team's colour until another
      // appearance setting is touched.
      try { if (typeof AppearanceOpts !== "undefined" && AppearanceOpts.applyAll) AppearanceOpts.applyAll(); } catch (_) { /* appearance is optional */ }
      store.set("driver", seat);
      setTeamPicker(false);
      // The garage (the one host) repaints its own 3D car for free —
      // getSetupPreviewMesh() is keyed on the team id.
      G.buildSetup();
      // buildSetup() replaced #cs-team-card, the control that opened this
      // sheet, so the dialog's close() focus restore aims at a dead node and
      // lands on <body>. Put focus on the NEW card once the close has run
      // (TopModal's mirror closes in a microtask queued before this one).
      afterMirror(() => {
        const card = $("cs-team-card");
        if (card && card.isConnected && !card.disabled && teamPicker().hidden) card.focus();
      });
    };
    els.selTeams.appendChild(b);
  });
}

// Panes only measure themselves when something tells them to; opening a sheet
// is exactly such a moment (see js/ui/scroll-fade.js).
const ScrollFadeRefresh = () => { if (window.ScrollFade) window.ScrollFade.refresh(); };

// Circuit list filter: all / championship calendar / retired classics.
// Persisted so a player who only races classics does not re-tap every open.
// FAVOURITE CIRCUITS (apex26.favTracks, an array of track ids) are HIDDEN UNTIL
// USED: no chip, no badge and nothing written until a circuit is starred in
// CIRCUIT DETAIL (or with F on a tile), so the shipped #select pixels hold.
// Ids, not indices — Tracks.LIST reorders; an id no longer in it is ignored.
const favStored = () => {
  const v = store.get("favTracks", null);
  return Array.isArray(v) ? v : [];
};
const favList = () => favStored().filter((id) => Tracks.LIST.some((t) => t.id === id));
// MY CIRCUITS: the player's own designs (js/editor/custom-tracks.js, `custom: true`,
// appended after the 52). Like FAVOURITES the chip exists only once there is one.
const trackFilters = [["daily-open", "DAILY OPEN · YOUR CAR"], ["all", "ALL"], ["season", "SEASON"], ["classic", "CLASSICS"], ["custom", "MY CIRCUITS"], ["fav", "♥ FAVOURITES"]];
let trackFilter = store.get("trackFilter", "all");
if (!trackFilters.some(([id]) => id === trackFilter)) trackFilter = "all";
let trackQuery = "", filterExplicit = false;
const hasCustom = () => Tracks.LIST.some((t) => t.custom);
const practicePick = () => typeof UiExperience !== "undefined" && UiExperience.isPracticePick && UiExperience.isPracticePick();
const leavePracticePick = () => {
  if (typeof UiExperience !== "undefined" && UiExperience.leavePracticePick) UiExperience.leavePracticePick();
};
const ttChrome = () => G.timeTrial && !practicePick();
const dailyCur = () => G.daily?.current();
/** The challenge staged on this very circuit (Daily, Evening Run or Weekly Cup), else null. */
const stagedOn = (t) => { const p = ttChrome() ? dailyCur() : null; return p && p.trackId === t.id ? p : null; };
/** The hour this circuit will race at ("dawn" | "day" | "dusk" | "night"), for the card, CIRCUIT DETAIL and the list
 *  (#16460): a staged challenge's own (#16042), else the player's TIME OF DAY; "default" keeps the circuit's. */
const hourOf = (t) => {
  const h = (stagedOn(t) || { tod: hourFor(t) }).tod;
  return h && h !== "default" ? h : t.night ? "night" : "day";
};
/** A tile's hour badge (none by day). The tiles are cached, so a changed hour repaints it in place. */
function paintHourBadge(nm, t) {
  const hour = hourOf(t);
  let b = nm.querySelector(".trb-night");
  if (hour === "day") { if (b) b.remove(); return; }
  if (!b) { b = document.createElement("span"); b.className = "trb trb-night"; nm.insertBefore(b, nm.children[0] || null); }
  b.textContent = hour.toUpperCase();
}
function paintHourBadges() {
  for (const row of els.selTracks.querySelectorAll(".track-row")) {
    const t = Tracks.LIST[+row.dataset.trackIdx], nm = row.querySelector(".track-row-name");
    if (t && nm) paintHourBadge(nm, t);
  }
}
// The circuit whose ♥ the player just cleared while it was the selected one. It
// stays on the strip, and selected, until another is picked or the chip changes:
// snapping off it moved the selection under the CIRCUIT DETAIL sheet still
// describing the old one, and NEXT then raced the new one.
let keepActiveId = null;
// A shared session may stage a circuit outside the saved free-play filter.
let stagedTrackId = null;
const pinnedActive = (t) => !!t && Tracks.LIST[G.trackIdx] === t && (t.id === keepActiveId || t.id === stagedTrackId);
// null while a fixed-car challenge is staged: its chip is active, not ALL (#14000).
const visibleTrackFilter = () => {
  const dailyClass = ttChrome() ? dailyCur()?.class : null;
  if (dailyClass === "standard") return null;
  if ((trackFilter === "daily-open" && dailyClass !== "open") || (trackFilter === "fav" && !favList().length) || (trackFilter === "custom" && !hasCustom())) return "all";
  if (!filterExplicit && Tracks.LIST[G.trackIdx]?.custom && trackFilter !== "custom") return "all";
  return trackFilter;
};

/** Star or unstar a circuit; the strip and its filter bar are rebuilt so the
 *  badge and the FAVOURITES chip follow. The last one out deletes the key (and
 *  drops a FAVOURITES filter back to ALL): an empty list is the shipped state. */
function toggleFav(id) {
  const list = favStored();
  const on = !list.includes(id);
  const next = on ? list.concat(id) : list.filter((x) => x !== id);
  const cur = Tracks.LIST[G.trackIdx];
  if (!on && cur && cur.id === id) keepActiveId = id;
  if (next.length) store.set("favTracks", next);
  else {
    // undefined removes the key through write() (rev + notify). rawDel skipped
    // both, so subscribers / rev-memoized UI never heard "favourites emptied".
    store.set("favTracks", undefined);
    if (trackFilter === "fav") { trackFilter = "all"; store.set("trackFilter", "all"); }
  }
  if (G.soundOn) dep.GameAudio?.uiSelect();
  if (els.select && !els.select.hidden) buildSelect();
  return on;
}

// F on a focused circuit tile stars it — the keyboard's way to the CIRCUIT
// DETAIL toggle. Keydown on the strip, so the search field (on the shelf, not
// in the strip) never sees it; the season calendar's tiles are not buttons.
els.selTracks.addEventListener("keydown", (e) => {
  if ((e.key !== "f" && e.key !== "F") || e.ctrlKey || e.metaKey || e.altKey) return;
  const row = e.target?.closest?.(".track-row");
  if (!row || row.tagName !== "BUTTON" || els.selTracks.dataset.mode === "season") return;
  const t = Tracks.LIST[+row.dataset.trackIdx];
  if (!t) return;
  e.preventDefault();
  // A HELD F is one star: its auto-repeat flipped the favourite back and forth
  // and re-announced on every repeat.
  if (e.repeat) return;
  const on = toggleFav(t.id);
  if (G.announce) G.announce(on ? t.name.toUpperCase() + " ♥ FAVOURITE" : t.name.toUpperCase() + " REMOVED FROM FAVOURITES");
  // Removing a favourite can drop its tile while search hides the start of the strip.
  const rows = [...els.selTracks.querySelectorAll(".track-row")].filter(r => !r.hidden);
  (rows.find(r => r.dataset.trackIdx === row.dataset.trackIdx) || rows[0])?.focus();
});

// ESCAPE IN THE SEARCH FIELD CLEARS THE SEARCH FIRST. TopModal's Escape
// (js/ui/modal.js, document/capture) presses #select's BACK door, so with text
// typed it threw away the whole picker instead of the query. A claim on
// TopModal's window-capture Escape registry (#7924 m8), not a listener on the
// input: document-capture runs before anything at the target. An empty field
// (or an IME composition, where Escape cancels the candidate) lets the key through.
window.TopModal?.claimEscape((e) => {
  if (e.isComposing || e.defaultPrevented) return false;
  const t = e.target;
  if (!t || t.id !== "sel-track-search" || !t.value) return false;
  t.value = "";
  applyTrackSearch("", true);
  return true;
});

const normalTrackQuery = () => trackQuery.trim().toLocaleLowerCase();
function trackSearchText(t, group) {
  return [t.name, t.country, group === "custom" ? "custom mine" : group, t.street ? "street" : "", t.night ? "night" : ""]
    .filter(Boolean).join(" ").toLocaleLowerCase();
}

function applyTrackSearch(value, pick) {
  trackQuery = value;
  const query = normalTrackQuery();
  const rows = Array.from(els.selTracks.querySelectorAll(".track-row"));
  for (const r of rows) r.hidden = !r.dataset.search.includes(query);
  const visible = rows.filter((r) => !r.hidden);
  const first = visible[0], count = $("sel-track-count");
  if (count) count.textContent = visible.length + (visible.length === 1 ? " CIRCUIT" : " CIRCUITS") + " · MORE →";
  const empty = document.getElementById("sel-track-empty");
  if (empty) empty.hidden = !!first;
  const preview = $("sel-track-preview");
  if (preview) preview.hidden = !first;
  els.selGo.disabled = !first;
  if (pick && first && !visible.some((r) => r.classList.contains("active"))) first.click();
  ScrollFadeRefresh();
}

// SEASON / CLASSICS follow SeasonCal.list(), not the `classic` flag (W34; select-season-tab.test.mjs).
const seasonIds = () => calendarIdSet(typeof SeasonCal !== "undefined" ? SeasonCal : null);
// The CLASSIC badge: a flagged circuit that this season's calendar does not race.
const classicBadge = (t, ids) => !!t.classic && calendarGroup(t, ids) === "classic";

// plan() rehashes per call: a roster pass reads the daily id once (#11676 T4).
const dailyTrackId = () => G.daily?.plan().trackId ?? null;
function trackInFilter(t, filter, favs, ids, dailyId) {
  if (!t) return false;
  if (filter === "season" || filter === "classic") return calendarGroup(t, ids === undefined ? seasonIds() : ids) === filter;
  if (filter === "custom") return !!t.custom;
  if (filter === "fav") return (favs || favList()).includes(t.id);
  if (filter === "daily-open") return !!(G.daily && t.id === (dailyId === undefined ? dailyTrackId() : dailyId));
  return true;
}

// Apply the chip and search together. Keep the current selection when the
// intersection is empty, so clearing the search can recover the player's pick.
function snapTrackToFilter(filter, favs, ids, dailyId) {
  if (stagedTrackId) return;        // passive rebuilds must not change or persist the linked pick
  const query = normalTrackQuery();
  const matches = (t) => (trackInFilter(t, filter, favs, ids, dailyId) || pinnedActive(t))
    && (!query || trackSearchText(t, calendarGroup(t, ids)).includes(query));
  if (matches(Tracks.LIST[G.trackIdx])) return;
  const i = Tracks.LIST.findIndex(matches);
  if (i < 0) return;
  G.trackIdx = i;
  store.set("trackId", Tracks.LIST[i].id);
  store.set("track", i);
}

function setTrackFilter(id, focus, keepDaily = false) {
  if (id === "daily-open") {
    trackQuery = "";
    G.daily.select(undefined, "open");
    leavePracticePick();
    keepDaily = true;
  }
  trackFilter = id;
  filterExplicit = true;
  keepActiveId = null;
  stagedTrackId = null;
  if (id !== "daily-open") store.set("trackFilter", id);
  if (!keepDaily && G.daily?.isActive()) G.daily.stop();
  if (G.soundOn) dep.GameAudio?.uiSelect();
  buildSelect({ inPlace: true });
  if (focus) mountedToolbar()?.querySelector('[data-filter="' + id + '"]')?.focus();
}

// Practice reuses the TT picker without its Daily chip. The first TT visit loads the chip; the picker never waits.
const dailyPicker = () => typeof SelectDaily === "undefined" ? null : SelectDaily;
const paintStaged = (t = Tracks.LIST[G.trackIdx]) => dailyPicker()?.paintCard(document.getElementById("sel-hero-cap"), stagedOn(t));
let dailyLoad;
function mountDaily(bar) {
  const mount = () => dailyPicker()?.mount(bar, G.daily, fmtTime, (variant) => {
    trackQuery = "";
    G.daily.select(undefined, "standard", variant);
    leavePracticePick();
    setTrackFilter("all", false, true);   // NEXT → settings → go
  }, paintStaged);
  if (dailyPicker()) { mount(); return; }
  dailyLoad ??= ScriptLoader.create().load(["js/ui/select-daily.js"], [], {
    strict: true, ready: () => !!dailyPicker(),
  }).catch(() => false).finally(() => { dailyLoad = null; });
  dailyLoad.then(ok => { if (ok && ttChrome() && mountedToolbar() === bar) mount(); });
}

function trackFilterBar() {
  const bar = document.createElement("div");
  bar.id = "sel-track-filter";
  bar.className = "sel-chip-row";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Circuit list controls");
  const hasFav = favList().length > 0;
  const filters = trackFilters.filter(([id]) => (id !== "daily-open" || ttChrome()) && (id !== "fav" || hasFav) && (id !== "custom" || hasCustom()));
  filters.forEach(([id, label], index) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sel-chip" + (visibleTrackFilter() === id ? " active" : "");
    b.dataset.filter = id;
    // Mirror onto the attribute: setTrackFilter restores focus via
    // querySelector('[data-filter=…]'), and a plain dataset write is enough in
    // browsers but not in the mini-dom unit harness (no dataset↔attr sync).
    b.setAttribute("data-filter", id);
    Dom.paintPressed(b, visibleTrackFilter() === id);
    b.tabIndex = (visibleTrackFilter() ?? "all") === id ? 0 : -1;
    b.textContent = label;
    b.onclick = (e) => {
      e.stopPropagation();
      setTrackFilter(id, true);
    };
    b.onkeydown = (e) => {
      const next = Dom.rovingStep(e, index, filters.length);
      if (next == null) return;
      e.preventDefault(); e.stopPropagation();
      setTrackFilter(filters[next][0], true);
    };
    bar.appendChild(b);
  });
  if (ttChrome() && G.daily) mountDaily(bar);
  const search = document.createElement("input");
  search.id = "sel-track-search";
  search.type = "search";
  search.value = trackQuery;
  search.placeholder = "Search circuit";
  search.setAttribute("aria-label", "Search circuits");
  search.autocomplete = "off";
  search.oninput = () => applyTrackSearch(search.value, true);
  bar.appendChild(search);
  return bar;
}

// One tile per circuit: a flag over a name. `.track-row` is the picker's
// row contract (aria-label = the circuit name, aria-pressed = chosen, hidden
// when a search excludes it), so the keyboard walker, the gamepad and every
// spec that names it work on it. data-kind carries night/street/classic for the
// stylesheet; the .trb badges stay in the DOM (hidden in the strip) because the
// SEASON filter's "no classics shown" contract is asserted on them.
/** Pick-mode tile cache — see buildSelect (#4671). */
const tileCache = { sig: "", rows: null };

function trackTile(t, i, opts) {
  const classic = classicBadge(t, opts && opts.calIds !== undefined ? opts.calIds : seasonIds());
  const row = document.createElement(opts && opts.readOnly ? "div" : "button");
  if (!(opts && opts.readOnly)) row.type = "button";
  row.className = "track-row" + (opts && opts.active ? " active" : "");
  row.dataset.trackIdx = String(i);
  row.dataset.kind = t.custom ? "custom" : classic ? "classic" : t.night ? "night" : t.street ? "street" : "season";
  row.setAttribute("aria-label", t.name);
  // Calendar tooltips use data-tip so they do not cover the adjacent tile; the read-only div takes Tab (#10977).
  const tip = t.name + (t.country ? " · " + t.country : "");
  if (opts && opts.readOnly) { row.dataset.tip = tip; row.tabIndex = 0; }
  else row.title = tip;
  const fl = document.createElement("span");
  fl.className = "track-row-meta";
  fl.innerHTML = Flags.svg(t.country);
  row.dataset.flag = fl.innerHTML.match(/data-flag="([^"]+)"/)?.[1] || t.country || "xx";
  if (typeof A11yOpts !== "undefined" && A11yOpts.cuesOn && A11yOpts.cuesOn()
      && typeof Flags !== "undefined" && Flags.code) {
    const cc = Flags.code(t.country);
    if (cc) {
      const lab = document.createElement("span");
      lab.className = "track-row-cc";
      lab.textContent = String(cc).toUpperCase();
      fl.appendChild(lab);
    }
  }
  row.appendChild(fl);
  const nm = document.createElement("span");
  nm.className = "track-row-name";
  nm.textContent = t.name;
  paintHourBadge(nm, t);
  if (t.street) { const b = document.createElement("span"); b.className = "trb trb-street"; b.textContent = "STREET"; nm.appendChild(b); }
  if (classic) { const b = document.createElement("span"); b.className = "trb trb-classic"; b.textContent = "CLASSIC"; nm.appendChild(b); }
  if (t.custom) { const b = document.createElement("span"); b.className = "trb trb-custom"; b.textContent = "CUSTOM"; nm.appendChild(b); }
  row.appendChild(nm);
  return row;
}

function markSharedFlags() {
  const rows = Array.from(els.selTracks.querySelectorAll(".track-row"));
  const counts = new Map();
  for (const row of rows) counts.set(row.dataset.flag, (counts.get(row.dataset.flag) || 0) + 1);
  for (const row of rows) row.classList.toggle("shares-flag", counts.get(row.dataset.flag) > 1);
}

// The toolbar lives on the SHELF, before the strip — a sibling of #sel-tracks,
// not a child, because the strip scrolls sideways and the filter must not.
/** The live toolbar, wherever mountToolbar put it — see setTrackFilter. */
function mountedToolbar() {
  return els.selTracks.parentNode.querySelector("#sel-track-filter");
}

function mountToolbar(bar) {
  const shelf = els.selTracks.parentNode;
  const old = shelf.querySelector("#sel-track-filter");
  if (old) old.remove();
  if (bar) shelf.insertBefore(bar, els.selTracks);
}

// Bring the chosen tile into the strip's viewport — on open (the strip has no
// box yet, hence the caller's rAF), on a filter change, on a season advance.
function revealActiveTile() {
  const on = els.selTracks.querySelector(".track-row.active");
  if (on && on.scrollIntoView) on.scrollIntoView({ inline: "center", block: "nearest" });
}

function paintPickerCar(hidden = false) {
  const selCar = $("sel-car");
  if (!selCar) return;
  const fixed = G.daily?.current()?.class === "standard";
  const team = Teams.LIST[fixed ? SessionPhys.standardTeamIndex() : G.teamIdx];
  selCar.hidden = hidden;
  selCar.disabled = fixed;
  if (selCar.firstElementChild) selCar.firstElementChild.textContent = fixed ? "FIXED CAR" : "CHANGE CAR";
  const current = $("sel-car-current"), name = team ? team.name : "Current car";
  const model = !fixed && $("cs-model")?.value;
  if (current) current.textContent = (model ? model + " · " : "") + name.toUpperCase();
  selCar.setAttribute("aria-label", fixed ? "Fixed car, " + name + " works build" : "Change car, " + (model ? model + ", " : "") + name);
}

function buildSelect(opts) {
  const inPlace = !!(opts && opts.inPlace);
  // A season this build could not read whole stays unsaved; say so on entry.
  if (!inPlace && G.seasonMode && SeasonCal.lastLoadLossy?.()) G.announce?.("UPDATE REQUIRED", 4, "info");
  // A menu door (the title is still up) opens a fresh picker: last visit's
  // search must not reopen it pre-filtered. Returns and in-place rebuilds keep it.
  if (opts?.stagedTrackId !== undefined || (!inPlace && els.overlay && !els.overlay.hidden)) {
    trackQuery = "";
    filterExplicit = false;
    stagedTrackId = opts?.stagedTrackId ?? null;
  }
  const activeId = Tracks.LIST[G.trackIdx]?.id;
  if (activeId !== keepActiveId) keepActiveId = null;
  if (activeId !== stagedTrackId) stagedTrackId = null;
  // ONE QUESTION: WHERE. WHO and WHAT are chosen in the garage via YOUR CAR.
  // NEXT opens race settings. The only thing that differs between modes here
  // is what the screen is called and what the foot button promises next.
  const room = !!G.netRoom;
  const seasonComplete = !room && G.seasonMode && G.season && !SeasonCal.canRace(G.season);
  const practice = practicePick();
  // NEXT opens race settings. YOUR CAR is the garage door beside it.
  els.selGo.textContent = seasonComplete ? "VIEW FINAL STANDINGS"
    : practice ? "PRACTICE SETUP"
    : G.timeTrial ? "SESSION SETUP"
    : "RACE SETUP";
  els.selGo.dataset.seasonComplete = seasonComplete ? "1" : "";
  paintPickerCar(seasonComplete || room);
  els.selTitle.textContent = room ? "THE RACE"
    : seasonComplete ? "SEASON COMPLETE"
    : G.seasonMode ? "SEASON — ROUND " + ((G.season && G.season.round || 0) + 1)
    : practice ? "PRACTICE"
    : G.timeTrial ? (dailyCur()?.weekly ? "WEEKLY CUP" : dailyCur()?.evening ? "EVENING RUN" : "TIME TRIAL") : "GRAND PRIX";
  els.selTrackSection.hidden = false;
  if (els.selCircuitLabel) els.selCircuitLabel.textContent = G.seasonMode ? "NEXT RACE" : "CIRCUIT";
  els.selTracks.textContent = "";
  els.selTracks.dataset.mode = G.seasonMode ? "season" : "pick";
  if (G.seasonMode) {
    const count = $("sel-track-count");
    if (count) count.textContent = Dom.isDesktop() ? "SCROLL ROUNDS →" : "SWIPE ROUNDS →";
    els.selGo.disabled = false;
    if ($("sel-track-preview")) $("sel-track-preview").hidden = false;
    // The read-only calendar determines the next circuit.
    const bar = document.createElement("div");
    bar.id = "sel-track-filter";
    bar.className = "sel-chip-row";
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Season controls");
    if (seasonComplete) {
      const done = document.createElement("div");
      done.className = "season-upcoming-head";
      done.textContent = "ALL " + SeasonCal.rounds(G.season) + " ROUNDS COMPLETE";
      bar.appendChild(done);
    }
    const custom = document.createElement("button");
    custom.id = "sel-customise";
    custom.className = "sel-chip";
    custom.type = "button";
    custom.textContent = seasonComplete ? "START NEW SEASON" : "SEASON SETUP";
    custom.onclick = (e) => { e.stopPropagation(); G.openSeasonSetup(); };
    bar.appendChild(custom);
    mountToolbar(bar);
    const rnd = (G.season && G.season.round || 0);
    for (let r = 0; r < SeasonCal.rounds(G.season); r++) {
      const t = SeasonCal.track(r);
      if (!t) continue;
      const i = Tracks.LIST.indexOf(t);
      const row = trackTile(t, i, { readOnly: true, active: !seasonComplete && r === rnd });
      if (r < rnd || seasonComplete) row.dataset.done = "1";
      if (!seasonComplete && r === rnd) row.setAttribute("aria-current", "step");
      const rn = document.createElement("span");
      rn.className = "sur-rnd";
      rn.textContent = "R" + (r + 1);
      row.insertBefore(rn, row.firstChild);
      els.selTracks.appendChild(row);
    }
    updateTrackPreview();       // …which also writes the "Round n of N" caption
  } else {
    if (inPlace && !opts.refreshToolbar && mountedToolbar() && !mountedToolbar().querySelector("#sel-daily")) {   // the daily chip carries state the loop below does not
      const vis = visibleTrackFilter();
      mountedToolbar().querySelectorAll("[data-filter]").forEach((b) => {
        const on = b.dataset.filter === vis;
        b.classList.toggle("active", on);
        Dom.paintPressed(b, on);
        b.tabIndex = on || (vis == null && b.dataset.filter === "all") ? 0 : -1;
      });
    } else mountToolbar(trackFilterBar());
    const favs = favList(), filter = visibleTrackFilter(), calIds = seasonIds();
    const dailyId = filter === "daily-open" ? dailyTrackId() : null;
    snapTrackToFilter(filter, favs, calIds, dailyId);
    const ttc = ttChrome(), cues = !!(typeof A11yOpts !== "undefined" && A11yOpts.cuesOn && A11yOpts.cuesOn());
    const shown = [];
    Tracks.LIST.forEach((t, i) => { if (trackInFilter(t, filter, favs, calIds, dailyId) || (i === G.trackIdx && pinnedActive(t))) shown.push(i); });
    // Tiles are cached per roster signature (#4671, re-landed): a re-open re-attaches the same
    // nodes and flips .active/aria-pressed only, no flag SVG re-parse per tile.
    const sig = [+ttc, +cues, calIds ? Array.from(calIds).join(",") : "-", shown.map((i) => {
      const t = Tracks.LIST[i], bd = ttc ? liveBoard(t) : [];
      return [i, t.id, t.name, t.country, +!!t.night, +!!t.street, +!!t.custom, +favs.includes(t.id), bd.length ? bd[0].t : "-"].join(":");
    }).join("|")].join("#");
    if (tileCache.sig === sig && tileCache.rows) {
      for (const row of tileCache.rows) {
        const on = row.dataset.trackIdx === String(G.trackIdx);
        row.classList.toggle("active", on);
        Dom.paintPressed(row, on);
        row.hidden = false;
        els.selTracks.appendChild(row);
      }
    } else tileCache.rows = shown.map((i) => {
      const t = Tracks.LIST[i];
      const grp = calendarGroup(t, calIds);
      const g = grp === "custom" ? "MY CIRCUITS" : grp === "classic" ? "CLASSIC CIRCUITS" : "CURRENT SEASON";
      const row = trackTile(t, i, { active: i === G.trackIdx, calIds });
      row.dataset.trackGroup = g;
      row.dataset.search = trackSearchText(t, grp);
      Dom.paintPressed(row, i === G.trackIdx);
      if (favs.includes(t.id)) row.dataset.fav = "1";   // the ♥ badge (css/menus.css) — no DOM of its own
      if (ttc) {
        const board = liveBoard(t);
        const rec = board.length ? board[0].t : Infinity;
        const recEl = document.createElement("span");
        recEl.className = "track-row-rec"; recEl.title = "Best across setups and conditions";
        recEl.textContent = isFinite(rec) ? "★ " + fmtTime(rec) : "—";
        row.appendChild(recEl);
      }
      row.onclick = () => {
        if (row.hidden || Tracks.LIST[i]?.id !== t.id) return;
        // The headline choice of this screen was the one silent control on it
        // (the filter chips beside it click) — a soundless tap reads as a miss.
        if (G.soundOn) dep.GameAudio?.uiSelect();
        const armedDaily = G.daily && G.daily.current();
        if (armedDaily && armedDaily.trackId !== t.id) {
          G.daily.stop();
          if (armedDaily.weekly || armedDaily.evening) els.selTitle.textContent = "TIME TRIAL";
          paintPickerCar();
          dailyPicker()?.clearSelection(mountedToolbar(), G.daily);
        }
        G.trackIdx = i;
        // Reselecting the staged circuit keeps it pinned and leaves free-play preferences alone.
        if (t.id !== stagedTrackId) {
          stagedTrackId = null;
          store.set("trackId", t.id);
          store.set("track", i);   // legacy index for older cached builds
        }
        // In-place highlight — full buildSelect() was O(all tracks) + ScrollFade
        // + View Transition on every click.
        els.selTracks.querySelectorAll(".track-row").forEach((r) => {
          const on = r.dataset.trackIdx === String(i);
          r.classList.toggle("active", on);
          Dom.paintPressed(r, on);
        });
        paintHourBadges();
        updateTrackPreview();
        // The still IS the preview — nothing is shown behind the sheet. But once
        // the player settles on a tile the circuit is PRE-BUILT hidden, so NEXT
        // opens race settings onto a ready world (js/game.js scheduleFlybyTrack).
        preparePickerTrack();
      };
      els.selTracks.appendChild(row);
      return row;
    });
    tileCache.sig = sig;
    const empty = document.createElement("p");
    empty.id = "sel-track-empty";
    empty.className = "season-upcoming-head";
    empty.textContent = "NO CIRCUITS MATCH";
    empty.hidden = true;
    empty.setAttribute("role", "status");
    els.selTracks.appendChild(empty);
    applyTrackSearch(trackQuery);
    updateTrackPreview();
  }
  markSharedFlags();
  paintHourBadges();
  if (!seasonComplete && !inPlace && !els.selGo.disabled) preparePickerTrack();
  // buildSelect runs while #select is still hidden at every entry point, so
  // the synchronous preview pass can only draw against placeholder geometry.
  // Refit after two frames: the first exposes and classifies the sheet, the
  // second sees the settled box. ResizeObserver remains the ongoing resize
  // path, but first paint no longer depends on when a busy browser happens to
  // deliver its callback (the audit caught intermittent 1x1 maps when three
  // SwiftShader contexts competed). The strip has a box by then too, so the
  // chosen tile can be scrolled into view.
  // FIRST, A ZERO-DELAY TIMER. Anything heavy queued right after this screen
  // opens (a flyby build can hold the main thread for seconds on a slow
  // device) pushes the rAF pair and the hero's
  // ResizeObserver behind it, leaving the outline at its 520x300 attribute
  // size until then (measured 5 s on SwiftShader). A timer queued now runs
  // first, so a synchronous reveal (reduced motion, or a browser without view
  // transitions) fits on the first frame; the crossfade case still waits a
  // frame and is caught by the pair below.
  setTimeout(() => { if (els.select && !els.select.hidden) { updateTrackPreview(); revealActiveTile(); } }, 0);
  if (previewOpenRaf) cancelAnimationFrame(previewOpenRaf);
  previewOpenRaf = requestAnimationFrame(() => {
    previewOpenRaf = requestAnimationFrame(() => {
      previewOpenRaf = 0;
      if (els.select && !els.select.hidden) { updateTrackPreview(); revealActiveTile(); }
    });
  });
}

// THE HERO: the in-game still of the chosen circuit with the lap outline over
// it, the flag + name + GP on the image, the type badges under them, and the
// numbers (location, turns, length, direction, elevation, DRS, record) beside.
/* THE HERO'S BOX IS NOT KNOWN WHEN THE SCREEN OPENS. A hidden element measures
 * 0x0, so the first useful measurement is the ResizeObserver callback after the
 * screen is shown, not the call that showed it. updateTrackPreview() runs on
 * that first (unmeasurable) pass and deliberately does not pin the canvas; the
 * observer refits once the hero has a box, and again whenever it changes — a UI
 * SIZE change, an orientation flip, js/ui/sheet-shape.js flipping data-shape — all of
 * which move the slot without changing the selected circuit.
 * TERMINATION: refit only when the box actually differs from the one last
 * fitted against (the refit pins the canvas, which cannot resize the hero — the
 * canvas is absolutely positioned — but the key guard costs nothing and keeps
 * the pattern identical to the track-detail modal's observer). */
let previewRo = null, previewHeroBox = "";
function watchHero(hero) {
  if (!hero || typeof ResizeObserver !== "function" || previewRo) return;
  previewRo = new ResizeObserver(() => {
    if (!els.select || els.select.hidden) return;
    const w = hero.clientWidth, h = hero.clientHeight;
    if (w <= 0 || h <= 0) return;
    const key = w + "x" + h;
    if (key === previewHeroBox) return;
    previewHeroBox = key;
    updateTrackPreview();
  });
  previewRo.observe(hero);
}
// OBSERVED FROM THE START, NOT AFTER A LUCKY FIRST MEASUREMENT. The old card
// attached its observer only from inside a pass that had already measured a
// box — so when the double-rAF pass below landed on a frame where the hero
// had none (measured 2026-09-05 on a compact 852x393 open: buffer still at
// its 520x300 attribute, no inline pin, until a UI SIZE change happened to
// refit it), nothing ever refitted. A ResizeObserver delivers its first
// notification when the element first has a box, which is exactly the event
// "the screen is now laid out" that a rAF only guesses at.
watchHero(document.getElementById("sel-hero"));

// The still: assets/stills/<id>.webp, one per circuit (tools/gen/track-stills.mjs).
// Hidden until decoded so a swap never flashes the previous circuit or a broken
// glyph; a circuit with no still keeps the hero's own gradient. The token
// guards a slow decode landing after the player has already moved on.
let stillToken = 0;
// Hero ~ full width: a DPR-3 phone takes the 1600 px file (#5223). STILL_1X_ONLY have no 2x file.
const STILL_1X_ONLY = [];
/** "" = the 800 px file only (no 2x file, Save-Data, 2G). */
function stillSrcset(id, conn) {
  if (STILL_1X_ONLY.includes(id) || (conn && (conn.saveData || /2g$/.test(conn.effectiveType || "")))) return "";
  const base = "assets/stills/" + id;
  return base + ".webp 800w, " + base + "-1600.webp 1600w";
}
function showStill(t, fallback = false) {
  const img = document.getElementById("sel-still");
  if (!img) return;
  let photo;
  try { if (!fallback) photo = localStorage.getItem(PhotoStudio.TRACK_PHOTO + t.id); } catch (_) { /* blocked */ }
  if (!photo?.startsWith("data:image/jpeg;base64,") || photo.length > 84000) photo = "";
  const src = photo || "assets/stills/" + t.id + ".webp";
  if (!img.hidden && img.dataset.id === t.id && img.src.endsWith(src)) return;
  const token = ++stillToken;
  img.hidden = true; img.dataset.id = t.id;
  if (t.custom && !photo) return;   // a custom circuit has no shipped still
  img.onload = () => { if (token === stillToken) img.hidden = false; };
  // A failed 2x load retries the 800 px file once; only a second failure hides the still.
  img.onerror = () => {
    if (token !== stillToken) return;
    if (photo) return showStill(t, true);
    if (img.getAttribute("srcset")) { img.removeAttribute("srcset"); img.removeAttribute("sizes"); img.src = src; return; }
    img.hidden = true;
  };
  const set = !photo && stillSrcset(t.id, typeof navigator !== "undefined" ? navigator.connection : null);
  if (set) { img.sizes = "100vw"; img.srcset = set; }
  else { img.removeAttribute("srcset"); img.removeAttribute("sizes"); }
  img.src = src;
}

// Paint captions immediately and defer cold map computation to idle or the worker (D·DP5).
let previewMapsTok = 0, previewMapsIdle = 0, previewTrack;
function previewMapsCached(t) {
  if (!t || !t.id || typeof TrackMaps === "undefined" || !TrackMaps.cachedIds) return false;
  try { return TrackMaps.cachedIds().indexOf(t.id) >= 0; } catch (_) { return false; }
}
function previewPathReady(t) {
  return !!(t && !t._metaOnly && t.path && t.path.pts && t.path.pts.length);
}
// Hydrate a meta stub, then rerun fn on the same pick: one load per pick shared by every
// refit; a failure waits for a new pick or a CIRCUIT DETAIL open (#11676 T2).
let circuitWait = null;   // { t, idx, failed, fns }
function whenCircuit(t, fn) {
  if (previewPathReady(t) || !G.ensureCircuit) return;
  const idx = G.trackIdx;
  if (!circuitWait || circuitWait.t !== t || circuitWait.idx !== idx) {
    const w = circuitWait = { t, idx, failed: false, fns: new Set() };
    G.ensureCircuit(idx).then(() => {
      if (circuitWait === w) circuitWait = null;   // a stub that stays unhydrated may ask again
      if (G.trackIdx !== idx || Tracks.LIST[idx] !== t || !previewPathReady(t)) return;
      w.fns.forEach((f) => { try { f(); } catch (e) { Log.warn("ui", "circuit preview refresh failed: " + ((e && e.message) || e)); } });
    }, (e) => { w.failed = true; Log.warn("track", "could not load circuit " + idx + ": " + ((e && e.message) || e)); });
  }
  if (!circuitWait.failed) circuitWait.fns.add(fn);
}
function fillPreviewMeta(t, crns, dir, elev, dz) {
  const turns = crns && crns.length;
  const km = t.lengthKm || 0;
  const selInner = document.getElementById("sel-inner") || {};
  const narrowLen = ((selInner.dataset || {}).density === "compact") || ((selInner.clientWidth || 0) > 0 && selInner.clientWidth <= 520);
  const rows = [
    ["LOCATION", t.country || "—"],
    ["TURNS", turns ? String(turns) : "—"],
    ["CIRCUIT LENGTH", !km ? "—"
      : narrowLen
        ? km.toFixed(3) + " km"
        : km.toFixed(3) + " km / " + (km * 0.621371).toFixed(3) + " mi"],
    ["DIRECTION", dir ? (dir === "CW" ? "Clockwise" : "Anti-clockwise") : "—"],
    ["ELEVATION", elev > 2 ? "+" + elev + " m" : (elev == null ? "—" : "Flat")],
    ["AERO ZONES", dz ? (dz.length ? String(dz.length) : "None") : "—"],
  ];
  if (crns && crns.length) {
    const slowest = crns.reduce(function (a, b) { return b.v > a.v ? b : a; });
    rows.push(["SLOWEST CORNER", "T" + slowest.n]);
  }
  els.selPreviewMeta.textContent = "";
  for (const [k, v] of rows) {
    const pair = document.createElement("div");
    const dt = document.createElement("dt"); dt.textContent = k;
    const dd = document.createElement("dd"); dd.textContent = v;
    pair.append(dt, dd);
    els.selPreviewMeta.appendChild(pair);
  }
}
// Size #sel-preview-map to the hero slot WITHOUT TrackMaps.compute. Cold open
// used to leave the canvas at its HTML attrs / zero CSS box until idle paint —
// ui-redesign then saw buffer/CSS skew === 1 ("outline canvas is not
// CSS-squashed"). Default 520/300 matches the designer attribute aspect; a
/** The outline's slot in the hero: 62 % wide, ~60 % high, capped at the map
    free band between the caption and stats (#5656). */
function previewMapSlot(hero, sheet, map) {
  const compact = !!(sheet && sheet.dataset.density === "compact");
  let slotH = hero.clientHeight * (compact ? 0.6 : 0.64);
  if (map && hero.clientHeight > 0) slotH = Math.min(slotH, fitPreviewMapBand(map, hero));
  return { slotW: hero.clientWidth * 0.62, slotH };
}
// cache hit may use TrackMaps.aspect (cheap — compute already memoised).
function sizePreviewMapBox(t) {
  if (!els.selPreviewMap || !t) return;
  const hero = document.getElementById("sel-hero");
  const sheet = hero && hero.closest(".sheet");
  if (!hero || hero.clientWidth <= 0 || hero.clientHeight <= 0) return;
  const map = els.selPreviewMap;
  const { slotW, slotH } = previewMapSlot(hero, sheet, map);
  let a = 520 / 300;
  if (previewMapsCached(t) && typeof TrackMaps !== "undefined" && TrackMaps.aspect) {
    try { a = TrackMaps.aspect(t) || a; } catch (_) { /* keep default */ }
  }
  a = Math.max(0.5, Math.min(2.5, a));
  let boxW = Math.max(40, Math.floor(slotW || 1));
  let boxH = Math.max(40, Math.floor(slotH || 1));
  let w = boxW, h = Math.round(w / a);
  if (h > boxH) { h = boxH; w = Math.round(h * a); }
  w = Math.max(1, w); h = Math.max(1, h);
  map.width = w;
  map.height = h;
  map.style.aspectRatio = String(a);
  map.style.width = w + "px";
  map.style.height = h + "px";
  map.style.maxWidth = "";
  map.style.maxHeight = "";
}
function paintTrackPreviewMaps(t) {
  if (!els.selPreviewMap || Tracks.LIST[G.trackIdx] !== t) return;
  const crns = TrackMaps.corners(t);
  const dir = TrackMaps.direction(t);
  const elev = TrackMaps.elevRange(t);
  const dz = TrackMaps.drsZones(t);
  fillPreviewMeta(t, crns, dir, elev, dz);
  const hero = document.getElementById("sel-hero");
  const sheet = hero && hero.closest(".sheet");
  if (!hero || hero.clientWidth <= 0 || hero.clientHeight <= 0) return;
  TrackMaps.drawElevProfile(document.getElementById("sel-preview-elev"), t);
  const map = els.selPreviewMap;
  const { slotW, slotH } = previewMapSlot(hero, sheet, map);
  const fit = TrackMaps.fitCanvas(map, slotW, slotH, t, true);
  const ratio = Math.min(3, Math.max(1, (map.currentCSSZoom || 1) * (window.devicePixelRatio || 1)));
  if (ratio > 1.01) {
    map.width = Math.round(fit.w * ratio);
    map.height = Math.round(fit.h * ratio);
  }
  const br = fit.w ? (map.width / fit.w) : 1;
  const lw = Math.max(2, Math.round(Math.min(fit.w, fit.h) / 42));
  if (TrackMaps.draw(map, t, {
    color: "#ffffff", casing: "rgba(0,0,0,0.55)", startColor: "#e10600",
    width: lw * br, pad: Math.round(lw * 1.5) * br,
    corners: false, sectors: false, drs: false
  })) map.dataset.drawn = "";
}
function scheduleTrackPreviewMaps(t) {
  const tok = ++previewMapsTok;
  // Stale idle/timer callbacks no-op via previewMapsTok; no cancelIdleCallback
  // (undeclared global — global-registry). clearTimeout is harmless on an idle id.
  if (previewMapsIdle) {
    try { clearTimeout(previewMapsIdle); } catch (_) { /* ignore */ }
    previewMapsIdle = 0;
  }
  const run = () => {
    if (tok !== previewMapsTok || Tracks.LIST[G.trackIdx] !== t) return;
    previewMapsIdle = 0;
    const finish = () => {
      if (tok !== previewMapsTok || Tracks.LIST[G.trackIdx] !== t) return;
      paintTrackPreviewMaps(t);
    };
    const client = typeof TrackBuildClient !== "undefined" ? TrackBuildClient : null;
    if (client && typeof client.previewMap === "function" && client.enabled && client.enabled() && !t.custom) {
      Promise.resolve(client.previewMap(t)).then(finish, finish);
    } else {
      finish();
    }
  };
  if (typeof requestIdleCallback === "function") {
    previewMapsIdle = requestIdleCallback(run, { timeout: 180 });
  } else {
    previewMapsIdle = setTimeout(run, 0);
  }
}

async function editCustomCircuit(button, id) {
  if (G.soundOn) dep.GameAudio?.uiSelect();
  const layers = typeof UiLayers !== "undefined" ? UiLayers : null;
  const owner = layers?.top();
  let cancelled = false;
  const cancel = (event) => { if (event.type === "click" || event.key === "Escape") cancelled = true; };
  document.addEventListener("click", cancel, true);
  document.addEventListener("keydown", cancel, true);
  try {
    const ok = await CustomTracks.ensureEditor();
    if (cancelled || els.select.hidden || els.selGo.disabled || layers?.top() !== owner || layers?.inRace()
        || Tracks.LIST[G.trackIdx]?.id !== id) return;
    const design = CustomTracks.get(id);
    if (!ok || !design || typeof TrackDesigner === "undefined") {
      G.announce?.("COULD NOT OPEN TRACK DESIGNER");
      return;
    }
    const before = Tracks.LIST[G.trackIdx];
    TrackDesigner.open({ design, originId: id, onClose(starting) {
      if (els.select.hidden) return;
      if (starting) { trackQuery = ""; filterExplicit = false; return; }
      if (before !== Tracks.LIST[G.trackIdx]) buildSelect({ inPlace: true, refreshToolbar: true });
      if (els.selGo.disabled) return $("sel-track-search");
      return button.isConnected ? button : els.selTracks.querySelector(".track-row.active") || $("sel-track-search");
    } });
  } catch (_) {
    if (!cancelled && !els.select.hidden && layers?.top() === owner) G.announce?.("COULD NOT OPEN TRACK DESIGNER");
  } finally {
    document.removeEventListener("click", cancel, true);
    document.removeEventListener("keydown", cancel, true);
  }
}

function updateTrackPreview() {
  if (!els.selPreviewMap) return;
  const t = Tracks.LIST[G.trackIdx];
  if (t !== previewTrack) {
    previewTrack = t;
    previewMapsTok++;
    if (circuitWait && circuitWait.t !== t) circuitWait = null;   // a new pick may retry a failed load
    delete els.selPreviewMap.dataset.drawn;
    const profile = $("sel-preview-elev");
    if (profile) { profile.hidden = true; profile.width = profile.width; }   // Reset the backing bitmap.
  }
  if (!t) return;
  // Meta stubs have no path — hydrate LAZY_CIRCUIT then redraw (caption paints now).
  whenCircuit(t, updateTrackPreview);
  // Caption ON the still: flag, name, grand prix. No TrackMaps — never hitch.
  const flagEl = document.getElementById("sel-preview-flag");
  if (flagEl) {
    flagEl.innerHTML = Flags.svg(t.country);
    if (typeof A11yOpts !== "undefined" && A11yOpts.cuesOn && A11yOpts.cuesOn()
        && typeof Flags !== "undefined" && Flags.code) {
      const cc = Flags.code(t.country);
      if (cc) {
        const lab = document.createElement("span");
        lab.className = "track-row-cc";
        lab.textContent = String(cc).toUpperCase();
        flagEl.appendChild(lab);
      }
    }
  }
  const hour = hourOf(t);
  els.selPreviewName.textContent = t.name + (hour === "night" ? " ☾" : "");
  els.selPreviewGp.textContent = G.flow === "season" ? SeasonCal.gpName(t) : t.gp || "";
  paintStaged(t);
  const factsEl = document.getElementById("sel-preview-facts");
  if (factsEl) {
    const kinds = [];
    if (hour !== "day") kinds.push(["trb trb-night", hour === "night" ? "NIGHT RACE" : hour.toUpperCase()]);
    if (t.street) kinds.push(["trb trb-street", "STREET CIRCUIT"]);
    if (classicBadge(t, seasonIds())) kinds.push(["trb trb-classic", "CLASSIC"]);
    if (t.custom) kinds.push(["trb trb-custom", "CUSTOM CIRCUIT"]);
    const why = t.custom && typeof CustomTracks !== "undefined" && CustomTracks.badge(t.id, () => { if (Tracks.LIST[G.trackIdx] === t) updateTrackPreview(); });
    if (why) kinds.push(["trb", "BREAKS TODAY'S RULES", why]);
    if (t.banked) kinds.push(["trb", "BANKED"]);
    factsEl.textContent = "";
    for (const [cls, label, why] of kinds) {
      const b = document.createElement("span"); b.className = cls; b.textContent = label; if (why) b.dataset.stale = b.title = why; if (cls === "trb trb-night") b.dataset.hour = hour; factsEl.appendChild(b);
    }
  }
  const detail = document.getElementById("sel-detail-chip");
  let edit = document.getElementById("sel-edit-chip");
  if (detail && t.custom) {
    if (!edit) {
      edit = document.createElement("button"); edit.id = "sel-edit-chip"; edit.type = "button"; edit.className = "sel-chip"; edit.textContent = "EDIT";
      detail.after(edit);
    }
    edit.setAttribute("aria-label", "Edit " + t.name + " in the track designer");
    edit.onclick = () => editCustomCircuit(edit, t.id);
  } else if (edit) edit.remove();
  if (G.seasonMode) {
    els.selPreviewRec.textContent = G.season && !SeasonCal.canRace(G.season)
      ? "Final standings · " + SeasonCal.rounds(G.season) + " rounds"
      : "Round " + ((G.season && G.season.round || 0) + 1) + " of " + SeasonCal.rounds(G.season);
  } else {
    const board = liveBoard(t);
    const rec = board.length ? board[0].t : Infinity;
    els.selPreviewRec.textContent = isFinite(rec) ? "Best across setups  ★ " + fmtTime(rec)
      : ttChrome() ? "No time set" : "";
  }
  showStill(t);
  if (!previewPathReady(t)) {
    fillPreviewMeta(t, null, null, null, null);
    return;
  }
  if (previewMapsCached(t)) {
    paintTrackPreviewMaps(t);
    return;
  }
  // Fit the box before the deferred map draw.
  fillPreviewMeta(t, null, null, null, null);
  sizePreviewMapBox(t);
  scheduleTrackPreviewMaps(t);
}

let trackDetail, trackDetailLoad, requestedDetailIndex;
function openTrackDetail() {
  if (typeof CircuitDetailsPanel !== "undefined") {
    trackDetail ??= CircuitDetailsPanel.create({ G, whenCircuit, favList, toggleFav, vt, hourOf });
    if (circuitWait && circuitWait.failed) circuitWait = null;   // an explicit open retries a failed load
    return trackDetail.openTrackDetail();
  }
  requestedDetailIndex = G.trackIdx;
  if (!trackDetailLoad) {
    trackDetailLoad = ScriptLoader.create().load(["js/ui/circuit-details-panel.js"], [], {
      strict: true, ready: () => typeof CircuitDetailsPanel !== "undefined",
    }).then(ok => {
      if (ok && G.trackIdx === requestedDetailIndex && !$("select")?.hidden) openTrackDetail();
    }).finally(() => { trackDetailLoad = null; });
  }
  return trackDetailLoad;
}
function closeTrackDetail() {
  trackDetail?.closeTrackDetail();
}
return {
  buildSelect, updateTrackPreview, openTrackDetail, closeTrackDetail, setTeamPicker, teamSwatch, vt,
  showCtxLostNotice, restoreMenuAfterGraphicsReset,
};
}

/** The season calendar's ids, or null (then the `classic` flag decides). */
function calendarIdSet(cal) {
  if (!cal || typeof cal.list !== "function") return null;
  let l;
  try { l = cal.list(); } catch (_) { return null; }
  if (!Array.isArray(l) || !l.length) return null;
  const ids = new Set();
  for (const t of l) if (t && typeof t.id === "string") ids.add(t.id);
  return ids.size ? ids : null;
}
/** Position only the outline in the free band; the entire still remains tappable. A band under
    48 own px on its short side stamps data-map="off" (#14213; css/select.css hides the canvas). */
function fitPreviewMapBand(map, hero) {
  const rect = hero.getBoundingClientRect();
  if (!(rect.height > 0) || !(hero.offsetHeight > 0)) return 0;
  const k = rect.height / hero.offsetHeight;
  const top = rect.top + hero.clientTop * k;
  const box = { top, bottom: top + hero.clientHeight * k, left: rect.left, right: rect.right };
  const over = [];
  for (const e of [document.getElementById("sel-hero-cap"), document.getElementById("sel-preview-facts"), document.getElementById("sel-preview-info"), document.getElementById("sel-detail-chip")]) {
    if (e) over.push(e.getBoundingClientRect());
  }
  const band = previewMapBand(box, over, Math.round(hero.clientHeight * k * 0.025));
  map.style.setProperty("--map-band-top", band.top / k + "px");
  map.style.setProperty("--map-band-bottom", band.bottom / k + "px");
  const bandH = Math.max(0, hero.clientHeight - (band.top + band.bottom) / k);
  if (Math.min(bandH, hero.clientWidth * 0.62) < 48) map.dataset.map = "off"; else delete map.dataset.map;
  return bandH;
}
/** Preview free band (#5656), pure: overlays in `box`'s upper half push the
    top down, lower half pull the bottom up; empty/outside ones are ignored.
    Returns top/bottom insets plus `margin`. */
function previewMapBand(box, over, margin) {
  const mid = (box.top + box.bottom) / 2;
  let top = box.top, bot = box.bottom;
  for (const r of over || []) {
    if (!r || !(r.bottom > r.top) || !(r.right > r.left)) continue;
    if (r.bottom <= box.top || r.top >= box.bottom || r.right <= box.left || r.left >= box.right) continue;
    if ((r.top + r.bottom) / 2 < mid) top = Math.max(top, r.bottom);
    else bot = Math.min(bot, r.top);
  }
  const m = Math.max(0, +margin || 0);
  const height = box.bottom - box.top;
  const insetTop = Math.min(height, top - box.top + m);
  return { top: insetTop, bottom: Math.min(height - insetTop, box.bottom - bot + m) };
}
/** "custom", "season" (in `ids`) or "classic"; exactly one per circuit. */
function calendarGroup(t, ids) {
  if (!t) return null;
  if (t.custom) return "custom";
  if (ids) return ids.has(t.id) ? "season" : "classic";
  return t.classic ? "classic" : "season";
}

return { create, calendarIdSet, calendarGroup, previewMapBand, fitPreviewMapBand };
})();
Object.freeze(Menus);

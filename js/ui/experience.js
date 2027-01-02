/* Apex 26 — connected menu doors, race context and bounded live garage home. */
const UiExperience = (function () {
  "use strict";

  // Practice from the title door is a Time Trial under the hood. This flag is
  // the only way the picker and race-settings sheets can say PRACTICE instead
  // of TIME TRIAL. Cleared in capture on the other session doors so their
  // open handlers paint the right title.
  let practicePick = false;
  // practiceFn: the PRACTICE button's handler, set by create(); the results sheet opens it too (#15541).
  let hidePracticeBrief = () => {}, practiceFn;
  function isPracticePick() { return practicePick; }
  function leavePracticePick() {
    practicePick = false;
    hidePracticeBrief();
  }

  const eventName = (daily) => daily.weekly ? "WEEKLY CUP" : daily.evening ? "EVENING RUN" : "";
  function raceBrief(G) {
    const p = G.player, t = G.track && G.track.def;
    // Not "SESSION PAUSED": the sheet's own PAUSED heading sits right above it,
    // and on a short landscape phone this line IS the card's visible header.
    if (!p || !t) return { title: "NO RACE", detail: "Your session is held here." };
    const real = typeof RealRace !== "undefined" ? RealRace.status() : null;
    if (real && real.watch) {
      const replay = real.replay;
      return { title: real.name || t.name || t.id,
        detail: (real.reel ? "HIGHLIGHTS" : "WATCH") + (replay && replay.follow ? " · FOLLOWING " + replay.follow : "") };
    }
    const daily = G.daily?.current();
    const activePractice = G.timeTrial ? G.coach?.practiceActive() : G.practice;
    const mode = daily ? eventName(daily) || (daily.class === "standard" ? "DAILY STANDARD" : "DAILY OPEN")
      : G.timeTrial ? (isPracticePick() ? "PRACTICE" : "TIME TRIAL")
      : G.session === "quali" ? "QUALIFYING" : "RACE";
    const rank = (G.ranked || []).indexOf(p);
    const parts = [mode];
    if (rank >= 0 && !G.timeTrial) parts.push("P" + (rank + 1));
    if (p.finished || p.retired) parts.push(p.finished ? "FINISHED" : "RETIRED");
    else if (G.state === "count") parts.push("ON THE GRID");
    else if (daily || !G.timeTrial) parts.push("LAP " + Math.max(1, Math.min(p.lap || 1, G.lapsTarget)) + " / " + G.lapsTarget);
    else parts.push("LAP " + Math.max(1, p.lap || 1));
    if (!daily && activePractice) parts.push("PRACTICE ACTIVE · UNSCORED");
    else if (G.timeTrial) parts.push("VALID LAPS SAVED");
    if (G.netPlay && G.netPlay.active()) parts.push("ONLINE · RACE CONTINUES");
    // A career round's brief stays on the pause card with whether it is on
    // target (js/career/experience.js): before 2026-10-10 the player saw it on
    // the hub and next on the results sheet, and nothing in between.
    const objective = typeof CareerExperience !== "undefined" ? CareerExperience.objectiveStatus(G) : "";
    return { title: t.name || t.id, detail: parts.join(" · "), objective };
  }

  /* RESUME COUNTDOWN. RESUME used to restart physics on the frame it was
     tapped, so a phone player came back mid-corner at race speed with the
     thumb still lifting off the button — or, after an app switch, with TILT
     off its calibrated angle. A solo race now holds RESUME_S on the start
     plate (3, 2, 1 — G.handoverCount, the jump-in's count, no node of its own)
     before the sim runs again. js/game.js arms it from setPaused (solo, racing,
     not WATCH, not RESTART; a pause disarms it) and asks resumeHolding(dt) at
     its paused gate, which also renders through the hold. QUIT or RESTART
     during it leaves "race", and their own resets own the plate. Never under
     automation (navigator.webdriver), the blur pause's exemption, so browser
     specs keep their resume timing. */
  const RESUME_S = 1.2, BEATS = 3;
  let resumeG = null, resumeT = 0, resumeShown = null;
  function resumePlate(v) {
    if (v === resumeShown) return;
    resumeShown = v;
    if (resumeG && resumeG.handoverCount) resumeG.handoverCount(v);
  }
  function resumeArm(G, on) {
    const was = resumeT > 0;
    resumeG = G;
    resumeT = on && !(typeof navigator !== "undefined" && navigator.webdriver) ? RESUME_S : 0;
    if (resumeT > 0) resumePlate(BEATS);
    else if (was) resumePlate(null);
  }
  function resumeHolding(dt) {
    if (!(resumeT > 0)) return false;
    if (!resumeG || resumeG.state !== "race") { resumeT = 0; resumeShown = null; return false; }
    resumeT -= dt;
    if (resumeT <= 0) {
      resumeT = 0;
      resumePlate(null);
      Input.clearReleasedSteering();
      return false;
    }
    resumePlate(Math.ceil(resumeT / (RESUME_S / BEATS)));
    return true;
  }

  /* textContent on #mb-photo used to wipe the .mb-sub ("CAPTURE & BACKGROUNDS")
     and leave PHOTO STUDIO as a one-line leftover tile next to Garage. */
  function setDoorLabel(el, text) {
    const sub = el && el.querySelector(".mb-sub");
    const host = sub && sub.parentNode;
    // game-vm stubs querySelector() as a detached div (parentNode null). Keep
    // the subtitle in a real tree; fall back to textContent anywhere else.
    if (!host || !host.firstChild) { if (el) el.textContent = text; return; }
    while (host.firstChild && host.firstChild !== sub) host.removeChild(host.firstChild);
    if (host.firstChild !== sub) { el.textContent = text; return; }
    host.insertBefore(document.createTextNode(text + " "), sub);
  }

  function homeVariation(store) {
    const shots = ["hero", "front", "side", "rear"], environments = ["garage", "track", "night", "pitlane", "studio"];
    let visiting = false, index = 0;
    // Reused — enter/peek run every title Home frame; callers read fields sync.
    const _values = { mode: "garage", shot: "hero" };
    function values(mode, camera) {
      _values.mode = mode === "auto" ? environments[index % environments.length] : mode;
      _values.shot = shots.includes(camera) ? camera : shots[index % shots.length];
      return _values;
    }
    return {
      enter(mode, camera, retainScene = false) {
        if (!visiting && !retainScene) {
          const saved = store.get("homeVisit", 0);
          index = Number.isSafeInteger(saved) && saved >= 0 ? saved % 20 : 0;
          store.set("homeVisit", (index + 1) % 20); visiting = true;
        }
        return values(mode, camera);
      },
      peek: values,
      leave() { visiting = false; },
    };
  }

  // Keep the boolean photoSubject API; cancellation belongs to its request,
  // so a stale completion cannot be mistaken for an owned preparation failure.
  const cancelledPhotoSwaps = new WeakSet();
  let photoRequest = 0;
  function openPhoto(G, deps) {
    const request = ++photoRequest;
    const ps = deps.photoStudio;
    const trigger = deps.trigger || (typeof document === "undefined" ? null : document.activeElement);
    if (ps && typeof ps.state === "function" && ps.state().open) return true;
    if (!ps?.loaded || ps.loaded()) return openReadyPhoto(G, deps, trigger);
    // Leave the caller interactive while the capture UI loads. Back, another
    // menu, or starting a race must win against a late script response.
    const state = G.state, paused = G.paused;
    const currentPage = () => typeof SettingsNav !== "undefined" ? SettingsNav.current() : null;
    const currentLayer = () => typeof UiLayers !== "undefined" ? UiLayers.top() : null;
    const page = currentPage(), layer = currentLayer();
    return ps.ensureLoaded().then(ok => {
      if (request !== photoRequest || G.state !== state || G.paused !== paused ||
          currentPage() !== page || currentLayer() !== layer) return false;
      if (ok) return openReadyPhoto(G, deps, trigger);
      if (typeof LiveRegion !== "undefined") LiveRegion.say("Photo Studio could not load. Try opening it again.", "hud");
      return false;
    });
  }

  // A live garage Home (garage, night, studio) is the only title scene that
  // sets homeReady. The shipped title is static, and a photo background never
  // paints, so those open at once. Same 20 s and cancel rules as photoSubject
  // (leave the menu, cover Home, change layer or page, or a newer door).
  // A timeout shows the track door's waiting note.
  const PHOTO_HOLD_MS = 20000;
  function awaitHomeGarage(G, deps, overlay) {
    const request = photoRequest;
    const page = typeof SettingsNav !== "undefined" ? SettingsNav.current() : null;
    const t0 = Date.now();
    return new Promise((resolve) => {
      let top = null, ticks = 0;
      const tick = () => {
        if (request !== photoRequest || G.state !== "menu" || overlay.hidden
            || (typeof UiLayers !== "undefined" && UiLayers.top() !== top)
            || (typeof SettingsNav !== "undefined" && SettingsNav.current() !== page)) { resolve(false); return; }
        if (overlay.dataset.homeReady === "1") { resolve(true); return; }
        // 200 samples is the 20 s budget when the clock is frozen (a unit Date).
        if (Date.now() - t0 > PHOTO_HOLD_MS || ++ticks > 200 || typeof setTimeout !== "function") {
          if (deps.onWaiting) deps.onWaiting();
          resolve(false); return;
        }
        setTimeout(tick, 100);
      };
      Promise.resolve().then(() => { top = typeof UiLayers !== "undefined" ? UiLayers.top() : null; tick(); });
    });
  }

  function openReadyPhoto(G, deps, trigger) {
    let source = deps.source;
    if (source === "home" && deps.trackHome) {
      if (deps.trackReady === false) { if (deps.onWaiting) deps.onWaiting(); return false; }
      source = "home-track";
    } else if (source === "home") {
      const overlay = typeof G.$ === "function" ? G.$("overlay") : null;
      const liveGarage = overlay && overlay.dataset && ["garage", "night", "studio"].includes(overlay.dataset.homeScene);
      if (liveGarage && overlay.dataset.homeReady !== "1") {
        return awaitHomeGarage(G, deps, overlay).then((ok) => ok ? openReadyPhoto(G, deps, trigger) : false);
      }
    }
    const wasPaused = G.paused;
    const pauseMenu = G.$("pausemenu"), wasPauseHidden = pauseMenu?.hidden;
    const garage = G.$("carsetup");
    const callers = [G.$("pmsettings"), garage].filter((e) => e && !e.hidden);
    const coveredGarage = callers.includes(garage) ? garage : null;
    const setCover = (on) => {
      if (!coveredGarage) return;
      coveredGarage.toggleAttribute("data-photo-cover", on);
      MenuSheetGate.coverGarage(on);
    };
    const uncoverGarage = () => setCover(false);
    const unhide = () => {
      for (const e of callers) e.hidden = false;
      if (callers.length) Screens.go("pausemenu", true);
    };
    const restore = () => {
      if (source === "race" || source === "watch") deps.setPaused(wasPaused, "photo-done");
      unhide();
      if (deps.onDone) deps.onDone();
    };
    setCover(true);
    for (const e of callers) e.hidden = true;
    if (["race", "watch"].includes(source)) { deps.setPaused(true, "photo-studio"); Screens.go("pausemenu", true); }
    const team = Teams.LIST[G.teamIdx];
    const title = source === "home" || source === "garage" ? team.name : G.track && G.track.def.name;
    const subtitle = source === "home" || source === "garage" ? "GARAGE · " + team.name : "LAP " + Math.max(1, ((G.player && G.player.lap) || 1));
    // The Home door's SUBJECT row (js/ui/photo-studio.js): close, swap the Home
    // world for this visit (photoSubject), reopen through the door so trackHome
    // and trackReady are read again. The callers come back first so the
    // reopened studio hides and restores them itself on DONE.
    const fromHome = source === "home" || source === "home-track";
    const subject = fromHome && deps.photoSubject && deps.reopen ? async (mode) => {
      const resume = typeof window !== "undefined" && window.ScreenArranger?.suspendPreparation?.("photo-studio");
      let swapped = false;
      try {
        deps.photoStudio.close(false); unhide();
        const request = deps.photoSubject(mode);
        const ok = await request;
        if (cancelledPhotoSwaps.has(request) || (G.state && G.state !== "menu")) return false;
        if (!ok) deps.photoSubject(null);
        const opened = await deps.reopen(trigger);
        swapped = ok && opened;
        return opened;
      } finally { if (resume) resume(swapped); }
    } : null;
    const failed = () => {
      try { restore(); } finally { uncoverGarage(); }
      if (pauseMenu) pauseMenu.hidden = wasPauseHidden;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      return false;
    };
    try {
      const opened = deps.photoStudio.open({ source, returnFocus: trigger, metadata: { title, subtitle }, back: restore, onClose: uncoverGarage, subject,
        view: source === "home-track" && deps.photoView ? deps.photoView() : null });
      if (opened && typeof opened.then === "function") return opened.then(ok => ok || failed(), failed);
      return opened || failed();
    } catch (error) {
      if (typeof Log !== "undefined") Log.warn("ui", "Photo Studio unavailable: " + error);
      return failed();
    }
  }

  function create(G, deps) {
    const { $ } = G;
    const overlay = $("overlay"), panel = $("menu-buttons");
    let home = false, signature = "", elapsed = 0, painted = false, failure = false, photoHomeCamera = null;
    // Photo Studio's SUBJECT for this visit: "track" or "garage" laid over the
    // stored Home scene while the studio is open (never written to the store).
    let photoScene = null, photoSwitching = false, photoSwitch = 0;
    // Scratch for photo-subject overlay + variation merge — renderHome used to
    // mint { ...selected, ...enter() } and a freePane host rect every title frame.
    const _sceneScratch = { mode: "", shot: "", motion: "" };
    const _hostRect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    let _paneKey = "";
    const _worldView = { motion: "still", shot: "hero", viewKey: "0", pane: null };
    const selectedScene = () => {
      const s = AppearanceStudio.scene();
      if (!photoScene) return s;
      _sceneScratch.mode = photoScene;
      _sceneScratch.motion = s.motion;
      return _sceneScratch;
    };
    const variation = homeVariation(GameStore.store);
    const world = HomeWorld.create(G, { prepareTrack: deps.prepareTrack, worldReady: deps.trackReady,
      capture: deps.captureTrackCamera, restore: deps.restoreTrackCamera, contextKey: deps.trackKey,
      eligible: () => G.state === "menu" && !overlay.hidden && !document.hidden && !G.setupPreviewOn
        && (!overlay.inert || !$("photo-studio").hidden) });
    let wantedPractice = false;
    practicePick = false;
    const node = (tag, text, attrs) => {
      const el = document.createElement(tag);
      if (text) el.textContent = text;
      for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
      return el;
    };
    const SOLO_GOAL = Object.freeze({
      free: "FREE PRACTICE", sector: "SECTOR", corner: "CORNER", lap: "FULL LAP",
      braking: "BRAKING", trail: "TRAIL BRAKING", slalom: "SLALOM", launch: "LAUNCH",
    });
    function goalValues() {
      return Object.entries(MasteryStore.DRILLS).filter(([id]) => !MasteryStore.needsRivals(id) && id !== "groove")
        .map(([id, label]) => [id, SOLO_GOAL[id] || String(label).toUpperCase()]);
    }
    function wire(id, fn) { const b = $(id); if (b) b.onclick = fn; }
    wire("mb-watch", deps.openWatch);
    wire("mb-practice", practiceFn = () => {
      wantedPractice = practicePick = true;
      deps.openPractice();
      showPractice();
    });
    wire("mb-photo", (e) => deps.openPhoto("home", e.currentTarget));
    wire("pm-photo", (e) => deps.openPhoto("race", e.currentTarget));
    // The garage camera bar gains PHOTO here, not in the shell: one more
    // index.html tag would raise the shell-node ceiling for a single chip.
    const cam = $("cs-cam");
    if (cam && !$("cs-photo")) {
      const photo = document.createElement("button");
      photo.type = "button";
      photo.id = "cs-photo";
      photo.title = "Photo Studio — frame this car and save a background";
      photo.textContent = "PHOTO";
      cam.insertAdjacentElement("afterend", photo);
    }
    wire("cs-photo", (e) => deps.openPhoto("garage", e.currentTarget));
    wire("pm-strategy", () => deps.openSettingsPage("strategy", "pm-pit-panel"));
    wire("pm-practice", () => deps.openSettingsPage("practice", "pm-practice-panel"));
    wire("pm-review", () => deps.openSettingsPage("review", "pm-session-review"));
    // DRIVING LINE in-race: the RACE SETTINGS row's three values (js/race/race-settings.js
    // RS_LINE) as one RACE TOOLS tile that cycles, saved to the same store key as that row.
    // Built here like RECOVER CAR, so the shell's node count does not grow.
    const LINE = [["off", "OFF"], ["corner", "CORNERS"], ["full", "FULL"]];
    const tray = $("pm-quick-doors");
    const lineTile = tray && typeof DrivingLine !== "undefined" ? node("button", "", { id: "pm-drivingline", type: "button" }) : null;
    function paintLine() {
      if (!lineTile) return;
      const row = LINE.find((r) => r[0] === DrivingLine.mode()) || LINE[0];
      lineTile.textContent = "LINE: " + row[1];
      lineTile.setAttribute("aria-label", "Driving line " + row[1] + ". Activate to change");
    }
    if (lineTile) {
      lineTile.onclick = () => {
        const i = LINE.findIndex((r) => r[0] === DrivingLine.mode());
        GameStore.store.set("drivingLine", DrivingLine.setMode(LINE[(i + 1) % LINE.length][0]));
        paintLine();
      };
      tray.insertBefore(lineTile, $("pm-checkpoint"));
      paintLine();
    }
    const intro = $("practice-brief");
    let goal = $("practice-goal");
    function paintGoal() {
      if (!goal) return;
      const row = goal.closest && goal.closest(".set-row");
      if (row && typeof SettingRow !== "undefined") SettingRow.paint(row, deps.coach.practiceGoal());
      else goal.value = deps.coach.practiceGoal();
    }
    function showPractice() {
      if (!intro) return;
      intro.hidden = !wantedPractice;
      if (wantedPractice) {
        if (MasteryStore.needsRivals(deps.coach.practiceGoal())) deps.coach.setPracticeGoal("free");
        paintGoal();
        if (goal) goal.focus({ preventScroll: true });
      }
    }
    hidePracticeBrief = () => { wantedPractice = false; showPractice(); };
    if (goal) {
      const values = goalValues();
      // Built at runtime so the shell keeps its two Goal nodes (label + select)
      // and shellNodes does not grow. Same ‹ VALUE › contract as race settings.
      if (typeof SettingRow !== "undefined" && goal.closest && !goal.closest(".set-row")) {
        const built = SettingRow.build("practice-goal-row", "GOAL");
        built.sel.id = "practice-goal";
        const host = goal.parentNode;
        const oldLabel = intro && intro.querySelector('label[for="practice-goal"]');
        if (oldLabel) oldLabel.remove();
        host.replaceChild(built.row, goal);
        goal = built.sel;
      }
      const row = goal.closest && goal.closest(".set-row");
      if (row && typeof SettingRow !== "undefined") {
        SettingRow.wire(row, {
          values,
          read: () => deps.coach.practiceGoal(),
          write: (v) => { deps.coach.setPracticeGoal(v); },
        });
      } else {
        for (const [id, label] of values) {
          const o = node("option", label); o.value = id; goal.appendChild(o);
        }
        goal.onchange = () => { deps.coach.setPracticeGoal(goal.value); };
      }
    }
    // Capture: hide the brief BEFORE the other doors' open handlers paint
    // the picker, or Time Trial would inherit PRACTICE from the last visit.
    for (const id of ["mb-tt", "mb-race", "mb-vs", "mb-daily", "mb-weekly", "mb-evening", "mb-season", "mb-career", "mb-continue", "sel-back"]) {
      const b = $(id); if (b) b.addEventListener("click", leavePracticePick, true);
    }
    const context = $("pm-race-context");
    function refreshPause() {
      paintLine();   // RACE SETTINGS may have changed it since the tile last painted
      if (!context) return;
      deps.coach.paint();
      const info = raceBrief(G);
      context.replaceChildren(node("strong", info.title), node("span", info.detail));
      if (info.objective) context.appendChild(node("small", info.objective));
      const watching = typeof RealRace !== "undefined" && !!RealRace.status().watch;
      // A replay owns every car: no strategy to call, and RECOVER CAR (built in js/game.js) would only resume.
      for (const tile of [$("pm-strategy"), $("pm-recover")]) if (tile) tile.hidden = tile.disabled = watching;
      const checkpoints = $("pm-checkpoint");
      for (const tile of [$("pm-practice"), checkpoints]) if (tile) tile.hidden = watching || !!G.daily?.current();
      if (checkpoints) {
        const summary = checkpoints.querySelector("summary");
        if (summary) summary.textContent = "PRACTICE CHECKPOINTS";
      }
      const restart = $("pm-restart"), quit = $("pm-quit");
      const daily = G.daily?.current();
      const sessionName = watching ? "REPLAY" : daily ? eventName(daily) || "DAILY"
        : G.timeTrial ? (isPracticePick() ? "PRACTICE" : "TIME TRIAL") : G.session === "quali" ? "QUALIFYING" : "RACE";
      if (restart && !restart.classList.contains("armed")) restart.textContent = "RESTART " + sessionName;
      if (quit && !quit.classList.contains("armed")) quit.textContent = watching ? "LEAVE REPLAY" : "QUIT TO MENU";
      const strategy = $("pm-pit-estimate");
      const next = $("pm-pit-help");
      if (!watching && next && G.tyres.on()) context.appendChild(node("small", next.textContent));
      if (!watching && strategy && G.tyres.on()) context.appendChild(node("small", strategy.textContent));
      const retry = $("pm-checkpoint-retry"), save = $("pm-checkpoint-save");
      if (retry) { retry.disabled = !!$("pm-practice-retry").disabled; retry.textContent = "RESTORE STARTING POINT"; }
      if (save) { save.disabled = !!$("pm-practice-set").disabled; save.textContent = "SAVE STARTING POINT"; }
      const rewind = $("pm-checkpoint-rewind");
      if (rewind) { rewind.disabled = !!$("pm-practice-rewind").disabled; rewind.textContent = "REWIND ~10s"; }
      const practice = $("pm-practice-state");
      const hint = $("pm-checkpoint-state");
      const arm = $("pm-practice-arm");   // coach.paint() shows it only while practice can be switched on
      if (hint) hint.textContent = arm && !arm.hidden ? "To use these, open PRACTICE and press ARM PRACTICE. The rest of this session is then unscored."
        : practice ? practice.textContent : "Open Practice to choose a goal.";
    }
    for (const [id, target] of [["pm-checkpoint-save", "pm-practice-set"], ["pm-checkpoint-retry", "pm-practice-retry"], ["pm-checkpoint-rewind", "pm-practice-rewind"]]) {
      wire(id, () => { const b = $(target); if (b && !b.disabled) b.click(); refreshPause(); });
    }
    const pm = $("pausemenu");
    if (pm) new MutationObserver(() => { if (!pm.hidden) refreshPause(); }).observe(pm, { attributes: true, attributeFilter: ["hidden"] });
    const toggle = $("home-motion");
    function scene() {
      const selected = typeof AppearanceStudio !== "undefined" ? selectedScene() : { mode: "static", motion: "still" };
      return { ...selected, ...variation.peek(selected.mode, AppearanceStudio.homeCamera()) };
    }
    function stamp() {
      const s = scene();
      document.documentElement.dataset.homeScene = s.mode;
      if (s.mode === "static") delete document.documentElement.dataset.homeLive;
      else document.documentElement.dataset.homeLive = "1";
      overlay.dataset.homeScene = s.mode;
      overlay.dataset.homeShot = s.shot;
      const photoButton = $("mb-photo"), waiting = ["track", "pitlane"].includes(s.mode) && !deps.trackReady();
      if (photoButton) { photoButton.disabled = waiting; setDoorLabel(photoButton, waiting ? "SCENE LOADING…" : "PHOTO STUDIO"); }
      const photo = typeof PhotoStudio !== "undefined" && PhotoStudio.background ? PhotoStudio.background() : null;
      overlay.style.setProperty("--home-scene-image", s.mode === "photo" && photo ? 'url("' + photo + '")' : "none");
      paintFrame(s.mode === "photo" ? photo : "");
      if (toggle) {
        toggle.hidden = !["garage", "night", "studio", "track", "pitlane"].includes(s.mode);
        const reduce = TitleFx.mode() === "reduce";
        toggle.textContent = reduce ? "BACKGROUND STILL · REDUCED MOTION" : s.motion === "ambient" ? "PAUSE BACKGROUND" : "ANIMATE BACKGROUND";
        Dom.paintPressed(toggle, s.motion === "ambient" && !reduce);
        toggle.disabled = reduce;
      }
    }
    wire("home-motion", () => {
      const s = AppearanceStudio.scene(); AppearanceStudio.setScene(s.mode, s.motion === "ambient" ? "still" : "ambient"); stamp();
    });
    if (typeof AppearanceStudio !== "undefined") AppearanceStudio.onSceneChange(() => {
      failure = false; signature = ""; overlay.removeAttribute("data-home-ready"); stamp();
    });
    window.addEventListener("apex26:photo-background", stamp);
    // The layout viewport (UI contract 2026-11-06 rule 1): innerWidth/Height is the
    // visual viewport on iOS and can hold the portrait pair at a landscape launch.
    const icb = () => {
      const r = document.documentElement;
      return (r && r.clientWidth > 0 && r.clientHeight > 0) ? [r.clientWidth, r.clientHeight] : [window.innerWidth | 0, window.innerHeight | 0];
    };
    const isTall = () => { const [w, h] = icb(); return h > w; };
    let photoTall = isTall();
    // #10272: the shown slot's saved frame, through --home-scene-size / --home-scene-pos (default: cover / center).
    let framed = "";
    function paintFrame(photo) {
      framed = photo;
      const P = photo ? PhotoStudio : null, slot = P ? P.shownSlot() : "";   // a photo implies PhotoStudio (stamp read it there)
      const css = slot ? P.frameCss(P.frame(slot), ...icb(), P.imageAspect(photo, () => { if (framed === photo) paintFrame(photo); })) : { size: "cover", pos: "center" };
      overlay.style.setProperty("--home-scene-size", css.size);
      overlay.style.setProperty("--home-scene-pos", css.pos);
    }
    function photoViewport() {   // rotate swaps the slot, no rebuild; any resize re-fits a zoomed frame
      const tall = isTall();
      if (tall !== photoTall) { photoTall = tall; stamp(); } else if (framed) paintFrame(framed);
    }
    window.addEventListener("resize", photoViewport);
    window.UiShape?.orientationMedia?.addEventListener?.("change", photoViewport);   // iOS can send no resize once the sizes land
    stamp();
    // Resize used to sit inside the Home signature (innerWidth/Height + pane),
    // so every narrow rotate tore down beginHome and blacks the canvas for
    // seconds while the garage rebuilds. Signature is scene-only; viewport
    // changes debounce to setSize/aspect (gfx.resize) + one forced present.
    const HOME_RESIZE_MS = 120;
    const PREVIEW_MAX_EDGE = 512;
    let homeViewGen = 0, resizeTimer = 0;
    function stopHome(preservePhoto = false) {
      // Clear FX/post `_last` ONLY when tearing down a live Home present.
      // renderHome() calls stopHome() every race frame once the overlay is
      // hidden; clearing then zeroes bloom/fxaa between presents and races any
      // probe that waitForFunction's then re-evaluates postState (Pages
      // 36966538881: M8 day wait saw fxaa, evaluate saw bloom false, diag later
      // saw bloom true). Track/pitlane Home uses world.active(), not `home`.
      const leaving = home || !!(world.active && world.active());
      if (!preservePhoto) photoHomeCamera = null;
      else if (home) photoHomeCamera = deps.setupCam.captureCamera();
      if (home) deps.setupCam.endHome();
      world.end();
      home = false; signature = ""; elapsed = 0; painted = false;
      overlay.removeAttribute("data-home-ready");
      // A resize armed while Home was up must not settle after START RACE: the
      // debounce would bump homeViewGen, clear painted, and call gfx.resize()
      // mid-race. Cancel the pending timer on leave.
      if (resizeTimer) { clearTimeout(resizeTimer); resizeTimer = 0; }
      // Home garage presents drawGlow with no blob shadows / car decals. While
      // TLX is still warming, render() can bail and leave that present's FX
      // counters in __tlx.fxState() — M6 on Metal then waited on glow alone and
      // passed on the stale garage frame (run 36951948980 / 36954047730). Clear
      // so a race probe cannot see Home leftovers — once, on leave, not every
      // idle stopHome during a race.
      if (leaving) {
        try {
          const t = G.gfx && G.gfx.__tlx;
          if (t && typeof t.clearFxState === "function") t.clearFxState();
        } catch (_) { /* probe hygiene — never block leaving Home */ }
      }
    }
    let [lastViewportW, lastViewportH] = icb();
    function settleHomeViewport() {
      resizeTimer = 0;
      // Belt after stopHome's clearTimeout: never resize/paint Home while racing.
      if (!home && !(world.active && world.active())) return;
      homeViewGen++;
      painted = false;
      elapsed = 0;
      try { if (G.gfx && typeof G.gfx.resize === "function") G.gfx.resize(); } catch (_) { /* harness / pre-boot */ }
    }
    function onHomeViewportChange() {
      const [w, h] = icb();
      if (w === lastViewportW && h === lastViewportH) return;
      lastViewportW = w; lastViewportH = h;
      if (!home && !(world.active && world.active())) return;
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(settleHomeViewport, HOME_RESIZE_MS);
    }
    window.addEventListener("resize", onHomeViewportChange);
    window.addEventListener("orientationchange", onHomeViewportChange);
    function previewSoftGfx(gfx) {
      if (!gfx) return false;
      try { if (gfx.softPresent && gfx.softPresent()) return true; } catch (_) { /* no soft path */ }
      try {
        const bs = gfx.backendState && gfx.backendState();
        return !!(bs && (bs.softwareGL || bs.softAdapter));
      } catch (_) { return false; }
    }
    function downscalePreview(sourceW, sourceH, paintFull) {
      const scale = Math.min(1, PREVIEW_MAX_EDGE / Math.max(1, sourceW, sourceH));
      const dw = Math.max(1, Math.round(sourceW * scale));
      const dh = Math.max(1, Math.round(sourceH * scale));
      if (scale >= 1) {
        const image = document.createElement("canvas");
        image.width = dw; image.height = dh;
        paintFull(image.getContext("2d"));
        return image;
      }
      const full = document.createElement("canvas");
      full.width = sourceW; full.height = sourceH;
      paintFull(full.getContext("2d"));
      const image = document.createElement("canvas");
      image.width = dw; image.height = dh;
      image.getContext("2d").drawImage(full, 0, 0, dw, dh);
      return image;
    }
    function renderHome(dt) {
      if (previewBusy) return false;
      const photoEl = $("photo-studio"), photoOpen = photoEl && !photoEl.hidden;
      if (!photoOpen) { photoHomeCamera = null; if (photoScene && !photoSwitching) photoScene = null; }
      // Racing with Home already torn down: this runs every race frame, and
      // stopHome() below would only repeat work that is done (scene() alloc,
      // removeAttribute). A live Home, a pending track world or a photo dock
      // still fall through.
      if (G.state !== "menu" && !home && !photoOpen && !painted && !signature && !(world.active && world.active())
          && !(world.wantsTrack && world.wantsTrack())) { variation.leave(); return false; }
      let s = scene();
      const visible = G.state === "menu" && overlay && !overlay.hidden && !document.hidden
        && !G.setupPreviewOn && (["garage", "night", "studio", "track", "pitlane"].includes(s.mode) || photoOpen);
      // Only the title scene and its own photo dock can own this camera.
      const covered = overlay.inert && !photoOpen;
      if (!visible || covered || failure) { variation.leave(); stopHome(photoOpen && G.state === "menu" && !G.setupPreviewOn); return false; }
      const selected = selectedScene();
      const varied = variation.enter(selected.mode, AppearanceStudio.homeCamera(), photoOpen);
      s = _sceneScratch;
      s.mode = varied.mode;
      s.shot = varied.shot; // varied: never null
      // Motion is AppearanceStudio's alone — homeVariation._values is mode/shot
      // only. Never read varied.motion (a stale own-property would freeze ambient).
      s.motion = selected.motion;
      const motion = s.motion === "ambient" && TitleFx.mode() !== "reduce" && !photoOpen ? "ambient" : "still";
      // Scene ownership only — never viewport size or menu pane (those settle
      // via onHomeViewportChange → gfx.resize / homeViewGen).
      const sig = s.mode + ":" + s.shot + ":" + motion + ":" + photoOpen;
      const trackHome = s.mode === "track" || s.mode === "pitlane";
      // Pane + host rect only when the circuit Home actually needs them (not
      // every garage/night/studio title frame).
      let trackView = null;
      if (trackHome) {
        _worldView.motion = motion; _worldView.shot = s.shot;
        _worldView.viewKey = String(homeViewGen);
        // HomeWorld.begin only reads the pane when the scene or viewKey changes, so
        // measure the panel (a forced layout) once per that key, not every frame.
        const paneKey = sig + ":" + homeViewGen;
        if (paneKey !== _paneKey) {
          _paneKey = paneKey;
          const rect = !photoOpen && ((window.CssZoom && CssZoom.viewportRect(panel)) || panel.getBoundingClientRect());
          const [hw, hh] = icb();
          _hostRect.right = hw; _hostRect.bottom = hh;
          _hostRect.width = hw; _hostRect.height = hh;
          _worldView.pane = rect ? GarageExperience.freePane(rect, _hostRect) : null;
        }
        trackView = _worldView;
      }
      if (signature !== sig) {
        stopHome(photoOpen); stamp();
        if (trackHome) {
          world.begin(s.mode, trackView); signature = sig;
        } else deps.setupCam.beginHome(["garage", "night", "studio"].includes(s.mode) ? s.mode : "garage", { motion, shot: s.shot, panel: photoOpen ? null : panel });
        home = !!deps.setupCam.homeState(); if (!home && !world.wantsTrack()) return false; signature = sig;
        // Layout refreshes borrow a new Home session, but a photo's shot belongs
        // to the player until DONE, including across a temporary hidden tab.
        if (home && photoOpen && photoHomeCamera) deps.setupCam.restoreCamera(photoHomeCamera);
        photoHomeCamera = null;
      }
      if (trackHome) {
        world.begin(s.mode, trackView);
        if (photoOpen && deps.photoState.mode) deps.updateTrackPhoto(Math.min(dt || 0, 1 / 20));
        return !world.needsFrame(dt, { interactive: photoOpen, force: photoOpen && dt === 0 });
      }
      elapsed += Math.max(0, dt || 0);
      // setupCam session ended out-of-band (openGarage → resetSetupCam during
      // vt). Check before the painted/still throttle — under reduce-motion that
      // path returns true without calling renderHome, which used to freeze the bay.
      if (home && !deps.setupCam.homeState()) { home = false; signature = ""; return false; }
      if (painted && ((!photoOpen && motion === "still") || (dt !== 0 && elapsed < 1 / 24))) return true;
      try {
        const drew = deps.setupCam.renderHome(elapsed);
        if (drew) {
          painted = true; overlay.dataset.homeReady = "1";
          deps.curtain?.shown("home", "garage");
          elapsed = 0;
          return true;
        }
        elapsed = 0;
        if (home && !deps.setupCam.homeState()) { home = false; signature = ""; }
        return false;
      } catch (e) {
        failure = true; stopHome(); Log.warn("ui", "Home garage unavailable; static menu retained", e);
        document.documentElement.dataset.homeScene = "static";
        delete document.documentElement.dataset.homeLive;
        overlay.dataset.homeScene = "static";
        return false;
      }
    }
    let previewGeneration = 0, previewBusy = false, previewMode = "", previewQueued = null;
    async function previewScene(preview) {
      preview = { ...preview, ...variation.peek(preview.mode, AppearanceStudio.homeCamera()) };
      if (["static", "photo"].includes(preview.mode)) { previewMode = ""; previewGeneration++; return; }
      if (previewBusy) { previewQueued = preview; previewGeneration++; return; }
      // Viewport size is not part of the key — a rotate must not re-capture.
      const previewKey = [preview.mode, preview.shot, G.teamIdx, GameStore.store.rev].join(":");
      if (!["garage", "night", "studio"].includes(preview.mode)) {
        previewMode = ""; const image = document.querySelector('[data-as="preview"]');
        if (image) image.style.removeProperty("--studio-scene-image"); return;
      }
      if (previewMode === previewKey || $("pmsettings").hidden || $("pm-panel-appearance").hidden) return;
      const generation = ++previewGeneration;
      if (G.state !== "menu" || G.setupPreviewOn || !["garage", "night", "studio"].includes(preview.mode)) return;
      // Yield two frames so Settings › Appearance can paint (and drop aria-busy)
      // before stopHome/beginHome take the main thread for a garage capture.
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      await frame(); await frame();
      if (generation !== previewGeneration || G.state !== "menu" || $("pmsettings").hidden || $("pm-panel-appearance").hidden) return;
      const gfx = G.gfx;
      // Software GL (llvmpipe / SwiftShader) + soft-blit: a full garage capture
      // stalls the menu for seconds; keep the CSS scene fallback instead.
      if (previewSoftGfx(gfx)) { previewMode = previewKey; return; }
      // One real rendered garage frame inside the native settings preview. The
      // borrowed camera is restored even when capture fails or a race starts.
      previewBusy = true;
      try {
        stopHome();
        if (!deps.setupCam.beginHome(preview.mode, { motion: "still", shot: preview.shot, panel: null })) return;
        const readyUntil = performance.now() + 15000;
        while (performance.now() < readyUntil) {
          if (generation !== previewGeneration || G.state !== "menu" || $("pmsettings").hidden || $("pm-panel-appearance").hidden) return;
          if (!(gfx.warming && gfx.warming()) && deps.setupCam.renderHome(0)) break;
          await frame();
        }
        if (performance.now() >= readyUntil) return;
        if (gfx.invalidateSoftPresent && gfx.softPresent && gfx.softPresent()) gfx.invalidateSoftPresent();
        const pending = gfx.softPresent && gfx.softPresent() && gfx.awaitSoftPresent ? gfx.awaitSoftPresent(10000) : null;
        if (!deps.setupCam.renderHome(0)) { if (pending) pending.catch(() => {}); return; }
        const pixelsPromise = gfx.capturePixels ? gfx.capturePixels() : Promise.resolve(null);
        const pixels = pending ? (await Promise.all([pixelsPromise, pending]))[0] : await pixelsPromise;
        if (generation !== previewGeneration || G.state !== "menu" || $("pmsettings").hidden || $("pm-panel-appearance").hidden || scene().mode !== preview.mode || scene().shot !== preview.shot) return;
        let image;
        if (pixels && pixels.data) {
          image = downscalePreview(pixels.width, pixels.height, (ctx) => {
            ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
          });
        } else {
          const source = $("game-soft") || $("game");
          image = downscalePreview(source.width, source.height, (ctx) => ctx.drawImage(source, 0, 0));
        }
        AppearanceStudio.setPreviewFrame(image.toDataURL("image/jpeg", .75)); previewMode = previewKey;
      } catch (e) { Log.debug("ui", "Garage appearance preview unavailable: " + e.message); }
      finally { deps.setupCam.endHome(); previewBusy = false; if (previewQueued) { const latest = previewQueued; previewQueued = null; queueMicrotask(() => previewScene(latest)); } }
    }
    /** Photo Studio's SUBJECT: "circuit" / "garage" lays that scene over the
     *  stored one for this visit, null restores it. Resolves true once the
     *  swapped scene has rendered (and, for the circuit, its world is ready),
     *  false after 20 s, a race start or a newer pick. */
    function photoSubject(mode) {
      const want = mode === "circuit" ? "track" : mode === "garage" ? "garage" : null;
      const gen = ++photoSwitch;
      photoScene = want; photoSwitching = !!want; signature = "";
      delete overlay.dataset.homeReady; stamp();
      if (!want) return Promise.resolve(true);
      const page = typeof SettingsNav !== "undefined" ? SettingsNav.current() : null;
      const request = new Promise((resolve) => {
        let top = null;
        const t0 = Date.now();
        const done = (ok, cancelled = false) => {
          if (cancelled) cancelledPhotoSwaps.add(request);
          if (gen === photoSwitch) {
            photoSwitching = false;
            if (!ok) { photoScene = null; signature = ""; stamp(); }
          }
          resolve(ok);
        };
        const tick = () => {
          if (gen !== photoSwitch || photoScene !== want || G.state !== "menu" || overlay.hidden
              || (typeof UiLayers !== "undefined" && UiLayers.top() !== top)
              || (typeof SettingsNav !== "undefined" && SettingsNav.current() !== page)) { done(false, true); return; }
          if (overlay.dataset.homeReady === "1" && (want !== "track" || deps.trackReady())) { done(true); return; }
          if (Date.now() - t0 > 20000) { done(false); return; }
          setTimeout(tick, 100);
        };
        // PhotoStudio just hid its dialog. Let TopModal's mutation mirror
        // close the native modal before recording the caller's visible layer.
        Promise.resolve().then(() => {
          top = typeof UiLayers !== "undefined" ? UiLayers.top() : null;
          tick();
        });
      });
      return request;
    }
    function photoView() {
      const s = scene();
      if (G.state !== "menu" || !deps.trackReady() || !["track", "pitlane"].includes(s.mode)) return null;
      // Sample the prepared scene without borrowing the covered menu camera or
      // scheduling a world build. This controller owns no renderer resources.
      const view = HomeWorld.create(G, { eligible: () => true, worldReady: deps.trackReady, capture: () => null, restore: () => {} });
      view.begin(s.mode, { shot: s.shot, motion: "still" });
      const pose = view.camera(); view.end(); return pose;
    }
    return { renderHome, stopHome, refreshPause, previewScene, photoView, photoSubject, wantsTrack: world.wantsTrack, trackActive: world.active,
      trackCamera: world.camera, didRenderTrack: () => { if (!world.didRender()) return; overlay.dataset.homeReady = "1";
        const photoButton = $("mb-photo"); if (photoButton) { photoButton.disabled = false; setDoorLabel(photoButton, "PHOTO STUDIO"); }
        deps.curtain?.shown("home", "track"); },
      state: () => ({ home, painted, failure, scene: scene(), world: world.state() }) };
  }
  return { create, raceBrief, openPhoto, homeVariation, isPracticePick, leavePracticePick, openPractice: () => practiceFn(), resumeArm, resumeHolding };
})();
Object.freeze(UiExperience);

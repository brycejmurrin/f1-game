"use strict";
/* Apex 26 — PRE-RACE LOADING SCREEN.
 *
 * The flyby plays here, in the gap the player already pays for between
 * pressing RACE! and the grid appearing — not behind the race-settings sheet,
 * where it competes with the rows and makes the menu look like a paused race.
 *
 * THE CARD AND THE FLYBY RUN TOGETHER. The world is BUILT UNDER RACE SETTINGS
 * (scheduleFlybyTrack, and loadTrack memoises on builtTrackId, so the call at
 * race start is nearly free), so there is nothing to stall behind: the card
 * fades in at the start and shares the screen with the flyby throughout.
 *
 * With no pre-built world to fly over — a circuit picked a moment ago, scenery
 * still downloading — there is no cinematic to play: the card goes up alone and
 * the build runs immediately behind it.
 *
 * Any pointer or key ends the screen early: it is a flourish, and a flourish
 * that cannot be skipped is a wait.
 *
 * THE SCREEN OUTLIVES THE FLYBY BY ONE MORE WAIT it did not use to cover: the
 * backend compiles the race's programs on the first countdown frame and paints
 * nothing until it is done. startRace raises the card again for exactly that
 * window (handoff(), below) and lowers it with the first presented race frame.
 */
const LoadingScreen = (function () {
  // Pure helpers (fly budget, card geometry, grid graphic) live in LoadingCard.
  // Re-exported below so LoadingScreen.* stays the public surface (SLOW_TEXT is
  // local to slowNotice — nothing reads LoadingScreen.SLOW_TEXT).
  const {
    FLY_MS, isAutomation, CARD_MS, SHORT_FLY_MS, SKIP_GRACE_MS, SKIP_STREAK, FLY_MAX_MS,
    flyMsFor, packSettled, warmPresentReady, metaRows, nextSkips,
    CARD, CARD_KEYS, clampCard, cardPristine, cardVars,
    isGridShot, gridField, gridLayout, gridColour, gridInk, GRID_ROW_MIN,
  } = LoadingCard;

  /** FIT, NEVER CLIP (UI scaling contract gap 22). css/loading.css caps the
   *  card's layout box to what the window leaves at the player's CARD SIZE and
   *  CARD Y; when the painted content is taller than that box the card is
   *  scaled down by `--ld-fit` until it fits, about the bottom edge it is
   *  anchored to. Measured 2026-11-07 at the owner's export (TEXT large, a radio
   *  caption up): the text column alone is 251 px, so on a 283 px window the
   *  body could never give enough and the caption was cut.
   *  One forced layout, after paint and whenever the geometry, the window or
   *  the content changes while the screen is up (an instance's applyCard and
   *  setPhase, its resize listener; js/ui/captions.js when the radio caption
   *  shows or hides, which is why this is module-level): the cap is read at
   *  fit 1, the natural height with the cap lifted, and their ratio is the fit.
   *  Nothing to measure (a hidden screen, the mini-DOM tests) leaves the fit
   *  alone. `byId` is the caller's own id lookup (the instance's `$`,
   *  captions.js's byId): no document read of its own. */
  function fitCard(byId) {
    if (typeof byId !== "function") return;
    const c = byId("ld-card"), r = byId("loading");
    if (!c || !c.style || typeof c.style.setProperty !== "function" || !r || r.hidden) return;
    if (typeof getComputedStyle !== "function" || typeof c.offsetHeight !== "number") return;
    c.style.setProperty("--ld-fit", "1");
    const cap = parseFloat(getComputedStyle(c).maxHeight);
    c.style.maxHeight = "none";
    const natural = c.offsetHeight;
    c.style.maxHeight = "";
    if (!(cap > 0) || !(natural > cap + 0.5)) return;
    c.style.setProperty("--ld-fit", (cap / natural).toFixed(3));
  }

  function create(hooks) {
    const { $, Tracks, TrackMaps, Flags, store, ensureCircuit } = hooks;
    /* The announcer may arrive as a THUNK rather than an instance, and js/game.js
     * passes one. `announcer` there is a `let` that starts at Announcer.inert()
     * and is reassigned at the module wires; today those wires run before this
     * screen is created, but that ordering is not a contract anyone maintains,
     * and a captured inert() would fail SILENTLY — play() returning false is
     * indistinguishable from the player having turned the announcer off. */
    const ann = () => {
      const a = typeof hooks.announcer === "function" ? hooks.announcer() : hooks.announcer;
      return a && typeof a.play === "function" ? a : null;
    };

    // TEAM RADIO (js/audio/radio-voice.js): a thunk for the same reason.
    const radio = () => {
      const r = typeof hooks.radio === "function" ? hooks.radio() : hooks.radio;
      return r && typeof r.sayPreRace === "function" ? r : null;
    };

    let timer = 0, phase = "", build = null, el = null, flyT0 = 0, flyMs = FLY_MS, skipCb = null;
    let fromGarage = false, wipeTimer = 0;   // the garage -> flyby hand-off sweep (setPhase)
    const WIPE_MS = 900;
    let garageRadioT = 0;   // the pit-exit radio line (garage())
    /* SKIP WHEN READY (Bryce 2026-11-25: "keep what's needed but provide skips when ready"). The drive-out and
     * the flyby are the cover for the race's build; `skipOk` is true once that build, its warm and introPrepare
     * are done (game.js studioReady → ready()), and only then does the garage take a skip, with #ld-skip shown.
     * NO SKIP BEFORE READY: a press then is ignored rather than latched, so every visible SKIP works on the
     * frame it is pressed. The flyby ("run") is always after ready. #7696 (Bryce 2026-11-30): a garage skip ends the
     * drive-out ONLY, so the flyby plays next; a second skip, in the flyby, starts the race. */
    let skipOk = false, skipBtn = null;
    // This run's flyby: `cur` is its info (shot list, field), `view` what the
    // map slot shows ("map" | "grid"), `mapBox` the map's CSS box, `markN`
    // the turn marked on the map (0 none), and `radioState` the radio check
    // ("" not yet, "done" tried, "live" on air; stop() cuts a live one).
    let cur = null, view = "map", radioState = "", mapBox = null, markN = 0;
    let mapTrack = null, paintedGrid = null;
    let mapMode = "", mapEnd = 1, mapModes = [], cornerSpeeds = [];

    function readSkips() {
      try { return store && store.get ? store.get("flySkips", 0) : 0; } catch (_) { return 0; }
    }
    /** Record how the flyby ended. Only a FLYBY counts — the no-world card is
     *  700 ms and nobody is choosing anything by letting it run, and a garage
     *  skip ends the drive-out only (the flyby still plays), so it is no verdict
     *  on the flyby and must not shorten the next one (#7696). */
    function noteFlyby(skipped) {
      if (phase !== "run") return;
      try { if (store && store.set) store.set("flySkips", nextSkips(readSkips(), skipped)); }
      catch (_) { /* storage refused: the streak just does not build */ }
    }

    // WHERE THE LOAD IS (#16354): one more fact on the card, named from the phase the screen is already in. A load
    // takes its phases in this order, so it never goes back. Hidden from screen readers: #loading is role=status, and
    // each change would read the whole card out again.
    const STAGE = { build: "BUILDING", card: "BUILDING", run: "READY", handoff: "STARTING" };
    let stageRow = null, stageVal = null;
    function addFact(k, v) {
      const pair = document.createElement("div");
      const dt = document.createElement("dt"); dt.textContent = k;
      const dd = document.createElement("dd"); dd.textContent = v;
      pair.append(dt, dd);
      $("ld-meta").appendChild(pair);
      return { pair, dd };
    }
    function paintStage() {
      const text = phase === "card" && cur?.hasWorld ? STAGE.run : STAGE[phase];
      if (!text) { stageRow?.remove(); stageRow = null; return; }
      if (stageRow) stageVal.textContent = text;
      else if (phase !== "handoff") {   // the handoff paints no card of its own: after a busy plate there are no facts to join
        ({ pair: stageRow, dd: stageVal } = addFact("STATUS", text));
        stageRow.setAttribute("aria-hidden", "true");
      }
    }

    // The map's slot in the card, in CSS px. fitCanvas keeps the circuit's own
    // aspect inside it, so a wide circuit gets the width and a tall one the height.
    const MAP_W = 280, MAP_H = 188;
    // Match the compact landscape card in loading.css. Giving the grid a wide,
    // shallow slot keeps two grid blocks legible even with the whole field.
    const body = typeof document !== "undefined" ? document.body : null;
    const compactWide = () => body?.dataset.width === "wide" && body.dataset.density === "compact";
    const wideMapBox = { w: 156, h: 116 };

    // The live geometry, read from the store on first use and kept after.
    let geom = null;
    function cardGeom() {
      if (geom) return geom;
      let saved = null;
      try { saved = store && store.get ? store.get("ldCard", null) : null; } catch (_) { saved = null; }
      geom = clampCard(saved);
      return geom;
    }
    /** Patch the geometry, save it and push it at the card. Returns the clamped
     *  result so the editor's sliders show what actually took effect rather than
     *  what they asked for. */
    function setCardGeom(patch) {
      geom = clampCard(Object.assign({}, cardGeom(), patch));
      try { if (store && store.set) store.set("ldCard", cardPristine(geom) ? null : geom); }
      catch (e) { Log.warn("game", "loading card geometry did not save", e); }
      applyCard();
      return Object.assign({}, geom);
    }
    /** Write the three custom properties. Inline on the element, not a class:
     *  the values are continuous and the stylesheet cannot enumerate them. */
    function applyCard() {
      const c = $("ld-card");
      if (!c || !c.style || typeof c.style.setProperty !== "function") return;
      const vars = cardVars(cardGeom());
      for (const k in vars) c.style.setProperty(k, vars[k]);
      fitCard($);
    }

    function root() { return el || (el = $("loading")); }
    /** #ld-skip, built here (the shell's node count is ratcheted): in the garage (once ready) it skips to the
     *  flyby and reads SKIP; in the flyby it starts the session and names it. */
    function showSkip() {
      const r = root(), on = phase === "run" || (phase === "garage" && skipOk && !!skipCb);
      if (!skipBtn && on && r && typeof document !== "undefined" && document.createElement) {
        skipBtn = Dom.skipButton({ id: "ld-skip" });
        skipBtn.onclick = () => onSkip();   // a screen reader's activation; a tap or key already skipped on pointerdown/keydown
        r.appendChild(skipBtn);
      }
      if (!skipBtn) return;
      const ses = cur && cur.session;   // as the garage's own SKIP TO TIME TRIAL (#6390)
      const label = phase === "garage" ? "SKIP" : ses === "tt" ? "SKIP TO TIME TRIAL" : ses === "quali" ? "SKIP TO QUALIFYING" : cur && cur.practice ? "SKIP TO PRACTICE" : "SKIP TO RACE";
      if (skipBtn.textContent !== label) skipBtn.textContent = label;   // inside role=status: no re-announce per phase
      skipBtn.hidden = !on;
    }
    // The window changed under a card that is up (Safari's toolbar, a rotation): re-fit.
    if (typeof addEventListener === "function") addEventListener("resize", () => { if (phase) fitCard($); });
    // Redraw the graphic if the shared layout changes its map slot.
    if (body && typeof MutationObserver === "function") {
      new MutationObserver(() => {
        const cv = $("ld-map");
        if (!phase || !mapTrack || !cv || (mapBox === wideMapBox) === compactWide()) return;
        // busy: mapTrack is the last flyby's circuit; re-fit the card only (#11466)
        if (phase === "busy") return void fitCard($);
        if (paintedGrid) fitMap(cv, mapTrack);
        else drawMap(mapTrack, markN, mapMode);
        fitCard($);
        if (paintedGrid) drawGrid(paintedGrid);
      }).observe(body, { attributes: true, attributeFilter: ["data-width", "data-density"] });
    }

    function paint(info) {
      const t = info.track;
      if (!t) return;
      $("ld-flag").innerHTML = Flags.svg(t.country);
      const tod = info.tod || "default";   // lit as the SESSION is, not as the circuit defaults (a day race at Baku)
      $("ld-name").textContent = t.name + (M4.isNight(tod, t) ? " ☾" : "");
      $("ld-gp").textContent = info.gp || t.gp || t.country || "";
      // The same numbers the select card shows, minus the ones that need the
      // built world — this paints before any build has necessarily happened.
      // A real race shows where it stands instead (metaRows).
      const corners = TrackMaps.corners(t);
      const rows = metaRows(info, corners.length);
      cornerSpeeds = corners.map((corner) => TrackMaps.cornerSpeed?.(corner));
      mapModes = [];
      if (TrackMaps.drsZones?.(t).length) mapModes.push("aero");
      if (t.sectors?.length === 2) mapModes.push("sectors");
      if (cornerSpeeds.some(Number.isFinite)) mapModes.push("corners");
      drawMap(t, 0, mapModes[0] || "layout");
      if (t._metaOnly && ensureCircuit) ensureCircuit(Tracks.LIST.indexOf(t)).then(() => cur?.track === t && paint(cur), () => {});   // cold pick: repaint once hydrated (as whenCircuit)
      const meta = $("ld-meta");
      if (typeof meta.replaceChildren === "function") meta.replaceChildren(); else meta.textContent = "";
      for (const [k, v] of rows) addFact(k, v);
      stageRow = null;
      paintStage();   // a repaint mid-phase (a cold circuit hydrated) keeps the stage
    }

    function fitMap(cv, track) {
      if (compactWide()) {
        mapBox = wideMapBox;
        cv.width = mapBox.w;
        cv.height = mapBox.h;
        cv.style.width = mapBox.w + "px";
        cv.style.height = mapBox.h + "px";
        cv.style.aspectRatio = mapBox.w + " / " + mapBox.h;
      } else {
        mapBox = TrackMaps.fitCanvas(cv, MAP_W, MAP_H, track, true);
      }
      // Draw at the CSS slot's density after the player's CARD SIZE is applied.
      const ratio = Math.min(3, Math.max(1, (window.devicePixelRatio || 1) * cardGeom().scale));
      if (ratio > 1.01) {
        cv.width = Math.round(mapBox.w * ratio);
        cv.height = Math.round(mapBox.h * ratio);
      }
    }

    /** Draw one overlay at a time, with the corner currently on camera. */
    function drawMap(t, mark, mode) {
      const cv = $("ld-map");
      // TrackMaps comes from `hooks`, not window: every module here is a bare
      // lexical `const` at script scope, so window.TrackMaps is undefined and a
      // window-based guard would silently skip the map on every boot.
      if (!cv || !TrackMaps || typeof TrackMaps.draw !== "function") return;
      try {
        fitMap(cv, t);
        mapTrack = t;
        paintedGrid = null;
        markN = mark > 0 ? mark | 0 : 0;
        if (cv.dataset) cv.dataset.turn = markN ? String(markN) : "";
        mapMode = mode;
        if (cv.dataset) cv.dataset.mode = mode;
        let title = "Circuit layout", key = "";
        if (mode === "aero") {
          const zones = TrackMaps.drsZones(t).length;
          title = "Active Aero · " + zones + (zones === 1 ? " zone" : " zones");
          key = `linear-gradient(0deg, ${TrackMaps.aeroColor()} 0 100%)`;
        } else if (mode === "sectors" || mode === "corners") {
          const [c1, c2, c3] = mode === "sectors" ? TrackMaps.sectorColors() : TrackMaps.cornerSpeedColors();
          key = `linear-gradient(90deg, ${c1} 0 33%, ${c2} 33% 67%, ${c3} 67%)`;
          title = "Sectors · S1 / S2 / S3";
          if (mode === "corners") {
            const speed = cornerSpeeds[markN - 1];
            const mph = typeof AppearanceOpts !== "undefined" && AppearanceOpts.units() === "mph";
            title = Number.isFinite(speed)
              ? "Corner Speed · T" + markN + " ≈ " + Math.round(mph ? speed * 0.621371 : speed) + (mph ? " mph" : " km/h")
              : "Corner Speed · Slow / Medium / Fast";
          }
        }
        setView(cv, "map", title, key, mode === "corners" ? 0 : markN);
        const br = cv.width / mapBox.w;
        const lw = Math.max(3, Math.round(Math.min(mapBox.w, mapBox.h) / 35));
        TrackMaps.draw(cv, t, {
          color: mode === "corners" ? "#b8c2d1" : "#fff", checkeredStart: true,
          width: lw * br, pad: Math.max(8, lw * 2) * br,
          sectors: mode === "sectors", drs: mode === "aero",
          cornerSpeeds: mode === "corners" ? cornerSpeeds : null,
          mark: markN, markFont: Math.round(11 * br),
        });
      } catch (_) { /* no outline is a smaller loss than no race */ }
    }

    /** How far through the flyby, 0..1 (see progress() below). */
    function flyU() {
      if (phase !== "run" || !flyT0) return 0;
      return Math.max(0, Math.min(1, (Date.now() - flyT0) / flyMs));
    }

    function setView(cv, v, label, key = "", turn = 0) {
      view = v;
      if (cv.dataset) cv.dataset.view = v;
      const text = $("ld-text");
      text.dataset.mapLabel = label;
      text.style.setProperty("--ld-map-key", key);
      if (typeof cv.setAttribute === "function") {
        cv.setAttribute("aria-label", label + (turn ? ", turn " + turn + " on camera" : ""));
      }
    }

    /** Reserve the final grid shots, if there is a grid to draw. */
    function mapEndFor(info) {
      if (!gridField(info.grid) || typeof FlybySeq === "undefined") return 1;
      const shots = info.shots?.length ? info.shots : FlybySeq.DEFAULT;
      let total = 0, beforeGrid;
      for (const shot of shots) {
        if (beforeGrid === undefined && isGridShot(shot.id)) beforeGrid = total;
        total += shot.dur || 0;
      }
      return total > 0 ? (beforeGrid ?? total) / total : 1;
    }

    /** The grid graphic, drawn in the box the map left (see gridLayout). False
     *  when it cannot draw, and the caller keeps the map. */
    function drawGrid(field) {
      const cv = $("ld-map");
      if (!cv || !mapBox || typeof cv.getContext !== "function") return false;
      try {
        const ctx = cv.getContext("2d");
        if (!ctx) return false;
        // CSS may cap either dimension. Keep the grid aligned to the
        // contained canvas image when laying out chips in displayed pixels.
        const shown = Math.min(
          cv.clientWidth > 0 ? cv.clientWidth / mapBox.w : 1,
          cv.clientHeight > 0 ? cv.clientHeight / mapBox.h : 1,
        );
        const w = mapBox.w * shown, h = mapBox.h * shown;
        const me = field.findIndex((c) => c.isPlayer);
        const L = gridLayout(field, w, h, me);
        const k = cv.width / w;
        ctx.setTransform(k, 0, 0, k, 0, 0);
        ctx.clearRect(0, 0, w, h);
        if (L.cells.length) {   // the front of the grid: the start line above P1's block
          const c0 = L.cells[0], c1 = L.cells[Math.min(1, L.cells.length - 1)];
          ctx.fillStyle = "#e10600";
          ctx.fillRect(c0.x, 1, c1.x + c1.w - c0.x, 2);
        }
        ctx.textBaseline = "middle";
        for (const c of L.cells) {
          const team = gridColour(c.colour);
          ctx.fillStyle = c.isPlayer ? team : "rgba(0,0,0,0.55)";
          ctx.fillRect(c.x, c.y, c.w, c.h);
          ctx.fillStyle = team;
          ctx.fillRect(c.x, c.y, 3, c.h);
          if (c.isPlayer) {
            ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1.5;
            ctx.strokeRect(c.x + 0.75, c.y + 0.75, c.w - 1.5, c.h - 1.5);
          }
          const mid = c.y + c.h / 2;
          if (L.showPos) {
            ctx.font = "600 " + Math.round(L.font * 0.8) + "px system-ui, sans-serif";
            ctx.fillStyle = c.isPlayer ? gridInk(c.colour) : "rgba(255,255,255,0.7)";
            ctx.fillText(String(c.pos), c.x + 6, mid);
          }
          if (c.code) {
            ctx.font = "700 " + L.font + "px system-ui, sans-serif";
            ctx.fillStyle = c.isPlayer ? gridInk(c.colour) : "#ffffff";
            ctx.fillText(c.code, c.x + 6 + (L.showPos ? L.font * 1.35 : 0), mid);
          }
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        paintedGrid = field;
        setView(cv, "grid", "Starting grid, you start P" + (me + 1));
        return true;
      } catch (_) { return false; }
    }

    /** Ten times a second while the flyby runs: the shot on air decides what
     *  the map slot shows, and grid-mine is the radio check's cue. After a skip
     *  (`build` gone) nothing changes: the race is already on its way. */
    function watchShot() {
      if (phase !== "run" || !build || !cur || typeof FlybySeq === "undefined" || !FlybySeq.shotAt) return;
      const u = flyU();
      let id = "";
      try { id = FlybySeq.shotAt(u, cur.shots).id; } catch (_) { return; }
      const field = gridField(cur.grid);
      const want = field && isGridShot(id) ? "grid" : "map";
      const modeIdx = Math.floor(u * mapModes.length / (mapEnd || 1));
      const mode = mapModes[Math.min(mapModes.length - 1, modeIdx)] || "layout";
      // The corner on air (FlybySeq.airCorner: what the last rendered frame filmed).
      let turn = 0;
      if (want === "map" && typeof FlybySeq.airCorner === "function") { try { turn = FlybySeq.airCorner() | 0; } catch (_) { turn = 0; } }
      if (want !== view || (want === "map" && (mode !== mapMode || turn !== markN))) {
        if (want === "map") drawMap(cur.track, turn, mode);
        else if (!drawGrid(field)) cur.grid = null;   // could not draw: the map, for the rest of the run
      }
      if (id === "grid-mine" && !radioState) radioCheck(field);
    }

    /* THE RADIO CHECK. The camera has settled behind the player's own car, and
     * the engineer says one line: the grid slot and a word of calm. It goes
     * through RadioVoice.sayPreRace, so TEAM RADIO off, master sound off, and a
     * line that will not fit what is left of the flyby are all refused exactly
     * as a race line is; and it reads the radio CHATTER setting as the race
     * radio does, so "off" and "key" (key messages only) get no flavour line.
     *
     * NEVER OVER THE ANNOUNCER. The two share one speechSynthesis and say()
     * cancels whatever is on it. While a read is in progress the check WAITS
     * (this runs every 100 ms) and gives up once the flyby has too little left
     * for a line. At most once per run: only run() puts radioState back to "". */
    const RADIO_MIN_S = 2.2;   // the longest eng.grid line, with its courtesy figure, at the radio's top rate
    /** A skip or a stop() ends the check with the flyby it belonged to. */
    function cutRadio() {
      if (radioState !== "live") return;
      radioState = "done";
      const r = radio();
      if (r) { try { r.stop(); } catch (_) { /* a synth mid-teardown */ } }
    }
    /* The announcer's share of the flyby. When the radio check will run, the
     * read must be OVER by the grid-mine shot — it lands its last line at the
     * end of whatever budget it is given, and radioCheck() waits on speaking(),
     * so handed the whole flyby it held the channel until the check had no time
     * left, and the check never played with the announcer on (its default). */
    function annLife(info, life) {
      const r = radio();
      let chat = "normal";
      try { chat = store && store.get ? store.get("radioChat", "normal") : "normal"; } catch (_) { chat = "normal"; }
      let on = false;
      // Heard, not just switched on: with SOUND off or the radio at volume 0 the check says nothing (#16424 m3).
      try {
        on = !!(r && r.debug && r.debug().enabled) && store.get("sound", false) && r.volume("radio") > 0;
      } catch (_) { on = false; }
      if (!on || (chat !== "normal" && chat !== "chatty")) return life;
      if (!gridField(info && info.grid)) return life;   // no field (time trial): radioCheck has nothing to say
      const list = info && info.shots && info.shots.length ? info.shots : null;
      if (!list) return life;
      let total = 0, before = -1;
      for (const sh of list) { if (sh.id === "grid-mine" && before < 0) before = total; total += sh.dur || 0; }
      if (before < 0 || !(total > 0)) return life;
      // A grid-mine window too short for any line (the 12 s cut: 1.4 s) means
      // radioCheck will refuse it, so the read keeps the whole flyby.
      if (life * (total - before) / total < RADIO_MIN_S * 1000) return life;
      // No room at all (grid-mine opens the flyby) is -1, "say nothing": 0
      // is the announcer's "no budget", which read the whole 26 s script.
      const share = life * before / total - 150;
      return share > 0 ? Math.min(life, share) : -1;
    }
    function radioCheck(field) {
      const r = radio();
      const left = (flyMs - (Date.now() - flyT0)) / 1000;
      let chat = "normal";
      try { chat = store && store.get ? store.get("radioChat", "normal") : "normal"; } catch (_) { chat = "normal"; }
      const me = field ? field.findIndex((c) => c.isPlayer) : -1;
      if (!r || me < 0 || (chat !== "normal" && chat !== "chatty") || !(left >= RADIO_MIN_S)
        || typeof RadioLines === "undefined") { radioState = "done"; return; }
      const a = ann();
      if (a && typeof a.speaking === "function" && a.speaking()) return;   // wait for the read to end
      radioState = "done";
      const text = RadioLines.create((flyT0 >>> 0) || 1).pick("eng.grid", { pos: me + 1 });
      if (!text) return;
      const lead = typeof GameAudio !== "undefined" && GameAudio.radioLeadS ? GameAudio.radioLeadS("radio") : 0;
      try {
        const secs = r.sayPreRace(text, left, lead);
        if (!secs) return;
        radioState = "live";
        // The click-hiss-squelch around it, as showAnnounce plays for a race
        // line — held for the LINE (plus a beat for a slow voice), not the rest
        // of the flyby: seconds of open-mic hiss after "P5, RADIO CHECK" ended.
        const hold = typeof secs === "number" ? Math.min(left, secs + 0.6) : left;
        if (typeof GameAudio !== "undefined" && GameAudio.radioSting) GameAudio.radioSting("radio", hold);
      } catch (e) { Log.warn("audio", "radio check failed", e); }
    }

    function setPhase(p) {
      phase = p;
      const r = root();
      if (r) r.dataset.phase = p;
      showSkip(); paintStage();
      fitCard($);   // the screen is unhidden by now: the card's one layout read (gap 22)
      // THE HAND-OFF: the first phase after the garage shot (stop() set the flag)
      // opens on a sweep in the player's team colour, so the garage and the
      // flyby read as one sequence rather than a hard cut (css/loading.css).
      if (fromGarage && p !== "garage" && p !== "prep") wipe(r);
      fromGarage = false;
    }
    function teamWipe() {
      try {
        const c = Teams.ink(Teams.LIST[store?.get ? store.get("team", 2) : 2]);
        return c && gridColour(c);
      } catch (_) { return null; }
    }
    function wipe(r) {
      const c = r?.style && teamWipe();
      if (!c) return;
      r.style.setProperty("--ld-wipe", c);
      delete r.dataset.wipe;
      void r.offsetWidth;   // restart the animation if one was mid-sweep
      r.dataset.wipe = "";
      clearTimeout(wipeTimer);
      wipeTimer = setTimeout(() => { delete r.dataset.wipe; }, WIPE_MS);
    }

    function fire() {
      clearTimeout(timer);
      timer = 0;
      const go = build;
      build = null;
      if (go) go();
    }

    /** A skip in the flyby goes straight to the race (the build behind it is
     *  already warm); a skip in the garage goes on to the flyby (#7696). */
    // A keydown AUTO-REPEAT is not a new press: holding Enter a beat long on
    // RACE! must not skip the flyby on the first repeat.
    // Once per run: the listeners stay up until startRace lowers the screen, and a
    // triple tap counted three skips (the short flyby arrived a run early).
    // SKIP_GRACE_MS: the second click of a double-click on RACE! (or a second
    // Enter) is not a verdict on the flyby. A skip that DOES fire stops the event:
    // the race starts inside this listener, so an Escape/P/Space let through
    // bubbled on into the race and paused it (or latched a boost) on frame one.
    function onSkip(e) {
      if (e && e.type === "keydown" && e.repeat) return;
      // THE GARAGE PHASE skips too — to the card and the flyby, not past them: the
      // flyby always runs (it is skippable itself, below), so this skip ends only the
      // drive-out and the streak does not count it. "prep" is cold compilation before
      // the garage leave — same skip contract as build.
      if (phase === "garage" || ((phase === "build" || phase === "prep") && skipCb)) {
        if (!skipCb || (phase === "garage" && !skipOk) || Date.now() - flyT0 < SKIP_GRACE_MS) return;
        if (e) { if (e.cancelable && e.preventDefault) e.preventDefault(); if (e.stopPropagation) e.stopPropagation(); }
        const cb = skipCb; skipCb = null;
        showSkip();
        cb();
        return;
      }
      if (!(phase && build) || Date.now() - flyT0 < SKIP_GRACE_MS) return;
      if (e) { if (e.cancelable && e.preventDefault) e.preventDefault(); if (e.stopPropagation) e.stopPropagation(); }
      noteFlyby(true); cutRadio();
      // The voice ends with the flyby it was fitted to, not when startRace
      // reaches clearMenuScreens() after its setup work.
      const a = ann();
      if (a) { try { a.stop(); } catch (_) { /* a synth mid-teardown */ } }
      fire();
    }
    /* THE PAD SKIPS TOO. No UI layer is open during the flyby, so the gamepad
     * walker sends no synthetic keydown and a controller-only player (TV, a
     * handheld) waited the full FLY_MS before every race. Poll the pads while
     * the screen is up: a button counts only as a fresh press, so one still
     * held from the menu has to come up first. */
    let padTimer = 0;
    const padHeld = new Set();
    function padButtons(fn) {
      let pads = [];
      try { pads = (typeof navigator !== "undefined" && navigator.getGamepads && navigator.getGamepads()) || []; } catch (_) { pads = []; }
      for (const p of pads) {
        if (!p || !p.buttons) continue;
        for (let i = 0; i < p.buttons.length; i++) fn(p.index + ":" + i, !!(p.buttons[i] && p.buttons[i].pressed));
      }
    }
    function pollPad() {
      let fresh = false;
      padButtons((k, down) => {
        if (!down) padHeld.delete(k);
        else if (!padHeld.has(k)) { padHeld.add(k); fresh = true; }
      });
      if (fresh) onSkip();
    }

    /** Show the screen and run `go` once the card is up. `info.hasWorld` false
     *  (no pre-built track to fly over) skips the flyby: an empty black hold
     *  is not a cinematic, it is a stall with extra steps. */
    function run(info, go) {
      stop();
      build = typeof go === "function" ? go : null;
      cur = info; view = "map"; radioState = "";
      mapEnd = mapEndFor(info);
      const r = root();
      if (!r) { fire(); return; }          // no markup: degrade to "just race"
      paint(info);
      applyCard();
      r.hidden = false;
      // REDUCED MOTION (the OS flag or SETTINGS › MOTION) no longer drops the flyby for a
      // 700 ms card: after the garage leave the card, the flyby and the announcer always
      // run, at their normal length — a tap skips them (2026-10-09; the letterbox bars and
      // the title's CSS motion still honour the flag in css/).
      // AUTOMATION (navigator.webdriver: Playwright, the Chrome MCP) keeps the 700 ms
      // card, as game.js bootSeed keeps its fixed seed: a launch driven by a harness
      // hands off to the grid promptly instead of sitting through a 20-60 s flyby and
      // read on software GL (#1290 dropped the reduce-motion card the e2e suite's
      // pinned reducedMotion relied on, and the quali/real-race specs timed out). The
      // garage drive-out before it is skipped through the same gate (isAutomation).
      // A HIDDEN TAB gets the card, not the flyby: after the drive-out's safety cap the intro reaches run()
      // in the background, where the flyby timer, the announcer and the radio check would start unseen
      // (speechSynthesis speaks in a hidden tab, and iOS synthesis then breaks until reload).
      const fly = !!info.hasWorld && !isAutomation() && !(typeof document !== "undefined" && document.hidden);
      addEventListener("pointerdown", onSkip, true);
      addEventListener("keydown", onSkip, true);
      padHeld.clear();
      padButtons((k, down) => { if (down) padHeld.add(k); });   // held from the menu: not a skip
      if (typeof setInterval === "function") padTimer = setInterval(() => { pollPad(); watchShot(); }, 100);   // the pad, and the shot on air (the grid graphic, the radio check)
      flyT0 = Date.now();
      // "run" is the flyby WITH the card up; "card" is the no-world fallback.
      // Both show the card, so the stylesheet reveals it for either.
      setPhase(fly ? "run" : "card");
      // readMs: a real race's read, which may need longer.
      const life = fly ? flyMsFor(readSkips(), info.readMs, info.warmReady) : CARD_MS;
      flyMs = fly ? life : FLY_MS;
      // The letterbox (css/overlays.css) opens on the flyby's last beat, so it
      // needs the budget this run actually has, not the 24 s it usually is.
      if (r.style && typeof r.style.setProperty === "function") r.style.setProperty("--ld-fly", life + "ms");
      timer = setTimeout(() => { noteFlyby(false); fire(); }, life);
      /* THE ANNOUNCER (js/audio/announcer.js) reads the card aloud, and it is
       * given THIS SCREEN'S budget so the skip that ends the flyby ends the
       * voice too. Without that a skipped 24 s welcome keeps talking over the
       * formation lap — speechSynthesis is not in the WebAudio graph, so
       * nothing else would have stopped it.
       *
       * ONLY OVER THE FLYBY. The no-world path is a 700 ms fade, and 700 ms of
       * "Welcome to—" cut off mid-word is worse than silence. */
      if (fly) {
        const a = ann();
        if (a) { try { a.play(info, annLife(info, life)); } catch (e) { Log.warn("audio", "announcer failed", e); } }
      }
    }

    /** Close and disarm. Called by clearMenuScreens() once the race owns the
     *  screen, and by anything that cancels the run before the build fires. */
    function stop() {
      clearTimeout(timer);
      timer = 0;
      build = null; skipCb = null; skipOk = false;
      fromGarage = phase === "garage";
      if (garageRadioT) { clearTimeout(garageRadioT); garageRadioT = 0; }
      phase = "";
      // The voice outlives the screen unless something cancels it: the screen's
      // own budget timer is cleared above, and speechSynthesis has no owner.
      const a = ann();
      if (a) { try { a.stop(); } catch (_) { /* a synth mid-teardown */ } }
      cutRadio();
      cur = null;
      removeEventListener("pointerdown", onSkip, true);
      removeEventListener("keydown", onSkip, true);
      if (padTimer) { clearInterval(padTimer); padTimer = 0; }
      for (const f of [...failOpen]) settleFail(f, "back");
      const r = root();
      if (r) { r.hidden = true; r.dataset.phase = ""; }
      showSkip();
    }

    /* THE EDITOR'S HOLD. The card's size and position cannot be authored blind,
     * and the screen they belong to only exists for the 24 s between RACE! and
     * the grid — so the flyby editor puts the real card up, over the real
     * scene, and leaves it there while the sliders move.
     *
     * A THIRD PHASE, not `run` with the timer suppressed. "card" and "run" both
     * arm a skip handler and own the screen; this one is a preview under a
     * panel, so it must not swallow the clicks the panel is there to receive
     * (css/overlays.css turns pointer events off for it) and must not report
     * itself active(), which is what keeps game.js drawing the world for a
     * loading screen that is genuinely loading. */
    function hold(info) {
      stop();
      const r = root();
      if (!r || !info || !info.track) return false;
      paint(info);
      applyCard();
      r.hidden = false;
      setPhase("hold");
      return true;
    }

    /* THE BUILD. The canvas stays hidden until preparation settles. An optional
     * skip callback skips the cinematic afterward, without interrupting the build. */
    function building(info, onSkipCb) {
      stop();
      const r = root();
      if (!r || !info || !info.track) return false;
      cur = info; paint(info);
      applyCard();
      r.hidden = false;
      setPhase("build");
      armSkip(onSkipCb);
      return true;
    }

    /* PREP before the garage leave: scrim over a cold compile, #ld-card hidden
     * (css/loading.css). The race/session card must not appear until studioDone
     * hands off — introCover uses this instead of building(). Skip = studioSkip. */
    function prep(info, onSkipCb) {
      stop();
      const r = root();
      if (!r || !info || !info.track) return false;
      cur = info; paint(info);
      applyCard();
      r.hidden = false;
      setPhase("prep");
      armSkip(onSkipCb);
      return true;
    }

    /* THE GARAGE. RACE! opens on the car driving out of the setup screen's
     * garage (js/garage/setup-camera.js startDriveOut), after cold preparation,
     * and that shot is the
     * car's alone: no card, no scrim, no letterbox — the card arrives with the
     * flyby and the announcer. Up only to own the screen while game.js draws
     * the garage; no timer, and not active().
     * Once ready, a tap, key or pad press calls `onSkip`: it ends the drive-out only (the card and the flyby are next).
     * Painted now, so building() or run() only has to fade it in. */
    function garage(info, onSkipCb, ready) {
      stop();
      const r = root();
      if (!r || !info || !info.track) return false;
      cur = info; paint(info);
      applyCard();
      r.hidden = false;
      skipOk = !!ready; armSkip(onSkipCb);
      setPhase("garage");
      garageRadioT = setTimeout(garageRadio, GARAGE_RADIO_MS);
      return true;
    }
    /* THE TEAM ON THE RADIO as the car rolls out of the garage (GARAGE_RADIO_MS
     * in: the shutter is up and the car moving): one short line, through the
     * flyby radio check's own gates — TEAM RADIO normal/chatty, a voice that
     * will speak (sound on, sayPreRace's own refusals), a free channel (never
     * over the announcer) — with the same click-hiss sting around it. */
    const PIT_CLEAR = ["Box clear. Go, go, go.", "Lane's clear. Off you go.", "You're clear. Limiter on."];
    const GARAGE_RADIO_MS = 2600, GARAGE_RADIO_LIFE_S = 4;
    function garageRadio() {
      garageRadioT = 0;
      if (phase !== "garage") return;
      const r = radio();
      let chat = "normal";
      try { chat = store && store.get ? store.get("radioChat", "normal") : "normal"; } catch (_) { chat = "normal"; }
      if (!r || typeof r.sayPreRace !== "function" || (chat !== "normal" && chat !== "chatty")) return;
      const a = ann();
      if (a && typeof a.speaking === "function" && a.speaking()) return;
      const lead = typeof GameAudio !== "undefined" && GameAudio.radioLeadS ? GameAudio.radioLeadS("radio") : 0;
      try {
        const secs = r.sayPreRace(PIT_CLEAR[(Date.now() >>> 10) % PIT_CLEAR.length], GARAGE_RADIO_LIFE_S, lead);
        if (secs && typeof GameAudio !== "undefined" && GameAudio.radioSting)
          GameAudio.radioSting("radio", Math.min(GARAGE_RADIO_LIFE_S, (typeof secs === "number" ? secs : 2) + 0.6));
      } catch (e) { Log.warn("audio", "garage radio failed", e); }
    }
    function armSkip(onSkipCb) {
      skipCb = typeof onSkipCb === "function" ? onSkipCb : null;
      if (skipCb) {
        flyT0 = Date.now();   // SKIP_GRACE_MS: the second click of a double-click on START is not a skip
        addEventListener("pointerdown", onSkip, true);
        addEventListener("keydown", onSkip, true);
        padHeld.clear();
        padButtons((k, down) => { if (down) padHeld.add(k); });   // held from the menu: not a skip
        if (typeof setInterval === "function") padTimer = setInterval(pollPad, 100);
      }
    }

    /* THE HANDOFF. run() fires `go` (startRace) and the race owns the screen
     * from then on — but not yet the CANVAS. The backend compiles the race's
     * programs on the first countdown frame (gfx.warm(), spent inside present())
     * and paints nothing until it is done, and the countdown waits with it: one
     * to four seconds on a real GPU. Lowering the screen at once therefore put
     * the HUD and an unlit gantry over whatever the canvas held — the flyby's
     * last frame, or after the no-world card nothing at all — until the grid
     * appeared. So startRace raises the screen again in this phase, DISARMED:
     * the timer, the skip, the announcer and the radio went with the flyby they
     * belonged to (clearMenuScreens' stop() ran), only the card and the vignette
     * stay, and game.js lowers it from render() on the frame the backend
     * actually presents the race — so the card gives way to the grid, never to
     * a wait. Not active(): the race, not this screen, now decides what the
     * canvas shows; and a `.screen` that is up keeps the HUD clusters hidden
     * (css/hud.css) for exactly as long as there is nothing behind them. */
    function handoff() {
      stop();
      const r = root();
      if (!r) return false;
      r.hidden = false;
      setPhase("handoff");
      return true;
    }

    /* A WAIT WITH NO RACE YET. Garage teardown and a Start Race that has not
     * painted a circuit card still owe the player a plate: otherwise the
     * canvas goes black (setupPreviewOn dropped, Home still compiling) and
     * nothing says the tap landed. Reuses #loading / #ld-card — no new layer.
     * Already covering? Keep that phase; do not reset a flyby or build. */
    /* GREEN FLAG. startRace() now raises busy/build for every path, including
     * __apex.race(), so the wait plate would outlive lights-out whenever
     * present() never runs (software warming, jump()/go() before the first
     * frame). #loading is a .screen: css/hud.css then keeps the docks at
     * visibility:hidden. Call this when state is already "race". */
    function lowerWaitPlate() {
      if (phase === "handoff" || phase === "busy" || phase === "build" || phase === "garage" || phase === "prep") stop();
    }

    function busy(label) {
      if (phase === "run" || phase === "card" || phase === "build" || phase === "handoff"
        || phase === "garage" || phase === "busy" || phase === "prep") return true;
      const r = root();
      if (!r) return false;
      const title = (typeof label === "string" && label.trim()) ? label.trim() : "Loading";
      applyCard();
      // Unhide synchronously so a Start Race tap can paint this plate in the
      // same turn (after the race-settings <dialog> is sync-closed). Callers
      // must still yield (RaceEntryProfile.afterPaint) before heavy work, or
      // the browser never paints and the player sees a frozen dialog.
      r.hidden = false;
      if (typeof r.setAttribute === "function") r.setAttribute("aria-label", title);
      const name = $("ld-name"); if (name) name.textContent = title.toUpperCase();
      const gp = $("ld-gp"); if (gp) gp.textContent = "Please wait";
      const meta = $("ld-meta");
      if (meta) { if (typeof meta.replaceChildren === "function") meta.replaceChildren(); else meta.textContent = ""; }
      const flag = $("ld-flag"); if (flag) flag.innerHTML = "";
      setPhase("busy");
      return true;
    }

    return {
      run, stop, hold, building, prep, garage, handoff, busy, lowerWaitPlate,
      /** The race is ready (game.js studioReady): the garage takes a skip from now, and shows SKIP. */
      ready() { skipOk = true; showSkip(); },
      skipReady: () => skipOk,
      /** Material-pack settle gate for race-entry warm presents (garage #1477). */
      packSettled, warmPresentReady,
      /** The next flyby's length (the short cut for a habitual skipper), so its
       *  shots are planned for the seconds they will actually have. Pass
       *  warmReady=false to keep FLY_MS while the backend is still compiling. */
      nextFlyMs: (wantMs, warmReady) => flyMsFor(readSkips(), wantMs, warmReady),
      /** The flyby editor's three sliders. setCard() PATCHES — it merges onto
       *  what is there, so a size slider does not reset the position. RESET is
       *  resetCard(), which drops the geometry first: clampCard(null) is every
       *  shipped default, and storing it then clears the key, because pristine
       *  is stored as null. */
      card: () => Object.assign({}, cardGeom()),
      setCard: (patch) => setCardGeom(patch),
      resetCard() { geom = clampCard(null); return setCardGeom({}); },
      /** How far through the FLYBY the screen is, 0..1. The shot sequencer is
       *  driven by this rather than by the wall clock, so the sequence keeps its
       *  shape when FLY_MS is retuned (or shortened for a habitual skipper),
       *  and a phase skipped by a keypress does not
       *  leave the camera mid-move. 1 once the flyby has run its length; 0 when
       *  no flyby runs (the card, build, handoff and hold phases). */
      progress: () => flyU(),
      /** True while the screen owns the canvas — game.js keeps the world
       *  drawn for exactly this window and blanks every other menu. */
      active() { return phase === "run" || phase === "card"; },
      phase() { return phase; },
    };
  }

  /** ScriptLoader's onSlow (#2625): a lazy file has not landed after 10 s. Reuses the card's
   *  subtitle line (#ld-gp) rather than adding DOM; a no-op while the card is down. The
   *  failure at 25 s keeps the existing error path. Static, so a bundle loader needs no instance. */
  const SLOW_TEXT = "SLOW CONNECTION — still loading…";
  function slowNotice() {
    if (typeof document === "undefined" || !document.getElementById) return false;
    const r = document.getElementById("loading"), gp = document.getElementById("ld-gp");
    if (!r || r.hidden || !gp) return false;
    gp.textContent = SLOW_TEXT;
    return true;
  }

  /** The race-session bundle failed (#2625): offer RETRY or BACK TO MENU on the card, resolving
   *  "retry" | "back" (the card stays up for the caller to stop() or reuse). Uses the menu's
   *  .opt-btn and resolves "back" at once when there is no card to put them on. */
  const FAIL_TEXT = "COULD NOT LOAD — check your connection";
  /** What to say for a load that failed: `text`, unless a newer build is out. Then every retry fails and only the
   *  update helps (#16130). ScriptLoader has usually asked version.json by the time its promise settles false; if not, `text` stands. */
  function failText(text, update) {
    const newer = typeof UpdateCheck !== "undefined" && UpdateCheck.blocksLazyLoad({ quiet: true });
    return newer ? update || "UPDATE READY — RELOAD TO CONTINUE" : text;
  }
  // Open prompts (#11166): stop() removes their rows and settles them "back".
  const failOpen = new Set();
  function settleFail(f, choice) {
    if (!failOpen.delete(f)) return;
    f.row.remove(); f.resolve(choice);
  }
  function failed() {
    const r = typeof document !== "undefined" && document.getElementById ? document.getElementById("loading") : null;
    const gp = r && document.getElementById("ld-gp"), host = r && document.getElementById("ld-text");
    if (!r || r.hidden || !gp || !host) return Promise.resolve("back");
    gp.textContent = failText(FAIL_TEXT, "UPDATE READY — go back to the menu to reload");
    return new Promise((resolve) => {
      const row = document.createElement("div"), f = { row, resolve };
      row.id = "ld-fail";
      const add = (label, choice) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "opt-btn"; b.textContent = label;
        b.addEventListener("click", () => { if (choice === "retry") gp.textContent = "Please wait"; settleFail(f, choice); });
        row.appendChild(b);
      };
      add("Retry", "retry"); add("Back to menu", "back");
      failOpen.add(f);
      host.appendChild(row);
    });
  }

  /* THE CURTAIN (#7706 phase 1, #7908). The ONE writer of #game / #game-soft
   * `style.visibility` (tests/unit/curtain-vm.test.mjs guards the source). Every
   * entry path used to hide and reveal the canvas itself (12 writes across
   * game.js and experience.js), and each one that forgot left a black window
   * (#6390, #7700). A path now asks: hold(owner, why) veils the canvas,
   * shown(owner, key) reveals it once that owner's scene has DRAWN, set() is the
   * per-frame form for render()'s computed gate. state() (__apex.curtain())
   * reports who holds it, why, for how long, and which DOM cover is up.
   * bind() swaps the element lookups (the unit harnesses bind their fakes).
   * The garage holds it until a visit's first drawn frame, with the refusal as
   * `why` (pack / bay-cap / present / drive-out). DOM only: no GPU work. */
  const curtain = (function () {
    const byId = (id) => globalThis.document?.getElementById?.(id), clock = () => performance.now();
    let els = { canvas: () => byId("game"), soft: () => byId("game-soft") }, hidden = false, owner = "", why = "", since = 0;
    function set(visible, o, reason) {
      if (!visible && (!hidden || owner !== o)) since = clock();
      hidden = !visible; owner = o; why = reason;
      const v = visible ? "" : "hidden";
      for (const e of [els.canvas(), els.soft()]) if (e?.style && e.style.visibility !== v) e.style.visibility = v;
    }
    return {
      set, hold: (o, why) => set(false, o, why), shown: (o, key) => set(true, o, key),
      bind(next) { els = { ...els, ...next }; },
      /** cover: the DOM cover over a held canvas (the loading card, the garage's cold plate) or null. */
      state() {
        const ld = byId("loading"), cold = byId("cs-cold");
        const cover = !hidden ? null : ld && !ld.hidden ? "loading:" + (ld.dataset?.phase || "") : cold && !cold.hidden ? "garage-cold" : null;
        return { visible: !hidden, owner, why, heldMs: hidden ? Math.round(clock() - since) : 0, cover };
      },
    };
  })();
  return { create, slowNotice, failed, FAIL_TEXT, failText, curtain, isAutomation, FLY_MS, SHORT_FLY_MS, FLY_MAX_MS, SKIP_GRACE_MS, SKIP_STREAK, flyMsFor, metaRows, nextSkips, CARD_MS, CARD, CARD_KEYS, clampCard, cardPristine, cardVars, fitCard,
    packSettled, warmPresentReady,
    gridLayout, gridField, gridColour, gridInk, isGridShot, GRID_ROW_MIN };
})();
Object.freeze(LoadingScreen);

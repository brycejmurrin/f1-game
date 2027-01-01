/* Apex 26 — RACE SETTINGS sheet: lap ladder, weather, grid rule, GO/cancel.
 * RaceSettings.create(G, deps) — live session state comes from the checked G
 * façade; stable modules and callbacks come through deps. netRoom changes what
 * GO means in a VS FRIEND room. */
const RaceSettings = (function () {
  "use strict";

  // Ids: WeatherArc.IDS (#7883 R5); labels only here.
  const WX_LABEL = { dry: "☀ DRY", wet: "💧 WET", rain: "🌧 RAIN", storm: "⛈ STORM", overcast: "☁ CLOUDY", fog: "🌫 FOG", snow: "❄ SNOW" };
  let RS_WEATHER = null;
  // STORM is offered everywhere: js/net/lobby.js lists it in WEATHER, so a room accepts it for SETTINGS
  // and for a MIXED plan's wxArc.to.
  const weatherOpts = () => RS_WEATHER || (RS_WEATHER = WeatherArc.IDS.map((id) => [id, WX_LABEL[id]]));
  const RS_CONDITIONS = [["stable", "STABLE"], ["mixed", "MIXED"]];
  const RS_TIME = [["default", "DEFAULT"], ["dawn", "DAWN"], ["day", "DAY"], ["dusk", "DUSK"], ["night", "NIGHT"]];
  // SUNSET → NIGHT (#13589): solo GP only, an extra option, never an RS_TIME row (a room and the draft carry the
  // fixed ids). It stages "dusk" plus the stored opt-in apex26.sunsetArc that Atmosphere reads; sunset-progress.test pins
  // "sunset" / "sunsetArc" to SunsetProgress.TIME_ID / STORE_KEY (a lazy global).
  const RS_TIME_SOLO = RS_TIME.concat([["sunset", "SUNSET → NIGHT"]]);
  // DEFAULT names the time it resolves to on this circuit (#16156); the stored id stays "default".
  function timeOpts(def, solo) {
    const label = def?.night ? I18n.t("raceSettings.time.defaultNight", null, "DEFAULT (NIGHT)") : I18n.t("raceSettings.time.defaultDay", null, "DEFAULT (DAY)");
    return (solo ? RS_TIME_SOLO : RS_TIME).map((o) => (o[0] === "default" ? ["default", label] : o));
  }
  const RS_DIFF = [["easy", "EASY"], ["normal", "NORMAL"], ["hard", "HARD"]];
  // AI PACE (js/physics/ai-band.js): SCRIPTED = fixed car/driver pace (default);
  // CATCH-UP = legacy gap-to-player rubber band. Opt-in so fair racing ships.
  const RS_AIPACE = [["scripted", "SCRIPTED"], ["catchup", "CATCH-UP"]];
  const RS_ONOFF = [["off", "OFF"], ["on", "ON"]];
  /* FORMAT (#9563 m2, D-048): STANDARD or LAST OUT, the elimination race (js/race/last-out.js). It writes the
   * sticky G.lastOut only; the field is trimmed at the start (LastOut.start), never in the roster, so turning it
   * off races the full grid again. LastOut is a lazy race-session global, so its two numbers are spelled here and
   * tests/unit/last-out-format-row.test.mjs pins them to LastOut.FIELD / ELIM_S. */
  const RS_FORMAT = [["standard", "STANDARD"], ["lastout", "LAST OUT"]];
  const LAST_OUT_FIELD = 10, LAST_OUT_S = 40;

  // ERS PLAN (#1580, js/race/energy-plan.js): one policy per timing sector, injected
  // after TYRE WEAR like AI PACE. MANUAL ×3 is today's game.
  const RS_ERS = [["manual", "MANUAL"], ["deploy", "DEPLOY"], ["save", "SAVE"]];
  // The three rows once built, read by element and never looked up by id. Each create() owns its own array
  // (#11383 P3): a module-level one made a second sheet's ensureErsRows return early and paint the first
  // sheet's detached rows.
  function ensureErsRows($, rows) {
    if (rows.length || typeof EnergyPlan === "undefined") return;
    let after = $("rs-tyres");
    if (!after?.parentNode) return;
    for (let i = 1; i <= 3; i++) {
      const id = "rs-ers" + i, row = document.createElement("div");
      row.id = id;
      row.className = "set-row";
      row.setAttribute("role", "group");
      row.setAttribute("aria-labelledby", id + "-label");
      // A constant skeleton; ids and labels go in through attributes below, never markup.
      row.innerHTML = '<span class="tune-label"></span><div><button type="button" data-step="-1">&lsaquo;</button>' +
        '<select></select><button type="button" data-step="1">&rsaquo;</button></div>';
      const label = row.querySelector("span"), [prev, next] = row.querySelectorAll("button"), sel = row.querySelector("select");
      label.id = id + "-label"; label.textContent = "ERS SECTOR " + i;
      prev.id = id + "-prev"; prev.setAttribute("aria-label", "Previous sector " + i + " ERS policy");
      next.id = id + "-next"; next.setAttribute("aria-label", "Next sector " + i + " ERS policy");
      sel.id = id + "-sel"; sel.setAttribute("aria-labelledby", id + "-label");
      if (i === 3) {
        const help = document.createElement("p");
        help.id = "rs-ers-help"; help.className = "adv-help";
        help.textContent = "At each sector start, DEPLOY switches BOOST on and SAVE switches it off so the battery harvests. MANUAL leaves BOOST to you. You can still press BOOST to override.";
        sel.setAttribute("aria-describedby", help.id);
        row.append(help);
      }
      after.parentNode.insertBefore(row, after.nextSibling);
      after = row;
      rows.push(row);
    }
  }
  const RS_WIND = [["off", "OFF"], ["real", "REAL"]];
  const hasWind = () => typeof Wind !== "undefined";
  const DUEL_BASE = [["off", "OFF"], ["on", "FASTEST RIVAL"]];
  /* DUEL is OFF / ON / a named legend — one control rather than a second row.
   * ON keeps the original meaning (the fastest car on the grid, bumped); a
   * legend replaces that rival's driver with his own five axes
   * (js/race/duel.js asLegend). Built lazily because js/data/legends.js is a
   * roster file this module must not hard-require: with it absent the row
   * degrades to the OFF/ON it always was. */
  function duelOpts() {
    if (typeof Legends === "undefined" || !Legends.LIST) return DUEL_BASE.slice();
    return DUEL_BASE.concat(Legends.LIST.map((l) => [l.id, l.name.toUpperCase()]));
  }
  const duelValue = (getDuel, getDuelLegend) =>
    !getDuel() ? "off" : ((getDuelLegend && getDuelLegend()) || "on");
  const RS_RELIAB = [["off", "OFF"], ["low", "LOW"], ["real", "REAL"]];
  // DAMAGE (#1578, js/race/damage-handling.js): DISPLAY = the HUD readout only (shipped);
  // HANDLING = a broken wing/floor or a knocked suspension also costs the player's car grip.
  const RS_DAMAGE = [["off", "DISPLAY"], ["on", "HANDLING"]];
  // TYRE WEAR (js/physics/tyre-model.js). Same three-rung shape as RELIABILITY
  // and for the same reason — OFF is the shipped default, and the middle rung
  // exists so a player can have the mechanic without it deciding the race.
  const RS_TYRES = [["off", "OFF"], ["light", "LIGHT"], ["real", "REAL"]];
  const RS_DIRTY = [["off", "OFF"], ["classic", "CLASSIC"], ["cfd", "CFD"]];
  const RS_LINE = [["off", "OFF"], ["corner", "CORNERS"], ["full", "FULL"]];
  // STRATEGY (js/race/pit-lane.js planFor): the player's reference plan for
  // this circuit — the planner's own choice, or a pinned stop count. The pin
  // is persisted per circuit (apex26.pitPlan.<id>) by PitLane.setPinnedStops.
  const RS_PLAN = [["auto", "AUTO"], ["0", "NO STOP"], ["1", "1 STOP"], ["2", "2 STOPS"]];

  function presetValues(id, full) {
    if (id === "quick") return {
      laps: Math.min(5, full), weather: "dry", mixed: false, time: "day",
      difficulty: "normal", grid: "tier", reliability: "off", tyres: "off",
    };
    if (id === "weekend") return {
      laps: full, weather: "dry", mixed: false, time: "default",
      difficulty: "normal", grid: "quali", reliability: "real", tyres: "real",
    };
    if (id === "endurance") return {
      laps: Math.min(25, full), weather: "overcast", mixed: true, time: "dusk",
      difficulty: "hard", grid: "tier", reliability: "real", tyres: "real",
    };
    return null;
  }


  /** POCKET WEEKEND (#6884 D4): the existing quali + sprint toggles, nothing new. A one-lap qualifying shootout
   *  (every qualifying session here is ONE flying lap), a sprint on every round at a third of the distance
   *  (SeasonCal.lapsFor), and a Grand Prix at the default distance. `pocketApply` returns the next rules config and
   *  the four fields it overwrote; `pocketRestore` puts exactly those back (round trip, no other field touched). */
  const POCKET_FIELDS = ["quali", "sprint", "sprintIds", "laps"];
  function isPocket(cfg, defLaps) {
    return !!cfg && cfg.quali === true && cfg.sprint === true && cfg.laps === defLaps;
  }
  function pocketApply(cfg, defLaps) {
    const undo = {};
    for (const k of POCKET_FIELDS) undo[k] = Array.isArray(cfg[k]) ? cfg[k].slice() : cfg[k];
    return { next: Object.assign({}, cfg, { quali: true, sprint: true, sprintIds: [], laps: defLaps }), undo };
  }
  function pocketRestore(cfg, undo) {
    const next = Object.assign({}, cfg);
    for (const k of POCKET_FIELDS) if (undo && k in undo) next[k] = Array.isArray(undo[k]) ? undo[k].slice() : undo[k];
    return next;
  }
  /** Which named preset (if any) matches the live sheet values — null is CUSTOM. */
  function matchPreset(now, full) {
    if (!now || full == null) return null;
    for (const id of ["quick", "weekend", "endurance"]) {
      const p = presetValues(id, full);
      if (p && Object.keys(p).every((k) => now[k] === p[k])) return id;
    }
    return null;
  }

  /** Sheet H2 chrome for the race-settings dialog. FULL WEEKEND keeps
   *  START QUALIFYING on the CTA; the header must say the weekend is first. */
  function sheetTitle(opts) {
    const o = opts || {};
    if (o.netRoom) return "RACE SETTINGS";
    if (o.practice) return "PRACTICE SETTINGS";
    if (o.timeTrial) return "TIME TRIAL SETTINGS";
    if (o.matched === "weekend" && o.qualifies) return "WEEKEND · QUALIFYING FIRST";
    return "RACE SETTINGS";
  }

  /* REMEMBER LAST RACE SETUP (apex26.raceDraft). A solo one-off Grand Prix
   * remembers what it last STARTED with — laps as a ladder rung or "FULL",
   * weather, time of day and MIXED — across circuits. The
   * laps are stored as a rung, not a number: FULL is 44 at Spa and 79 at Monaco,
   * so "the full race" is what carries between circuits, not its count. */
  const DEFAULT_DRAFT = Object.freeze({ weather: "storm", tod: "dusk", mixed: true, laps: "3" });
  const DRAFT_LAPS = ["3", "5", "10", "25"];
  // `prev` is the stored draft: a count off the ladder (TT's 4/8, an agent's 7) keeps the rung the player
  // last chose instead of erasing it, since GO replaces the whole stored draft (#11846 R3).
  function draftOf(laps, full, weather, tod, mixed, prev) {
    const n = +laps;
    const out = { weather: String(weather), tod: String(tod), mixed: !!mixed };
    if (n >= full) out.laps = "FULL";
    else if (DRAFT_LAPS.includes(String(n))) out.laps = String(n);
    else if (prev && (prev.laps === "FULL" || DRAFT_LAPS.includes(prev.laps))) out.laps = prev.laps;
    return out;
  }
  /** A stored draft read back for a circuit whose FULL is `full`: null when
   *  there is nothing usable; a field the sheet does not offer is left out. */
  function draftFor(d, full) {
    if (!d || typeof d !== "object" || Array.isArray(d)) return null;
    const out = {};
    if (d.laps === "FULL") out.laps = full;
    else if (DRAFT_LAPS.includes(d.laps)) out.laps = +d.laps < full ? +d.laps : full;
    if (WeatherArc.IDS.includes(d.weather)) out.weather = d.weather;
    if (RS_TIME.some(([id]) => id === d.tod)) out.tod = d.tod;
    if (typeof d.mixed === "boolean") out.mixed = d.mixed;
    return Object.keys(out).length ? out : null;
  }

  function create(G, deps) {
    const {
      $, store, GAME_LAPS, TT_LAPS, scheduleFlybyTrack: flybyTrack, setCautionEnabled,
      buildSelect, els, openGarage,
    } = G;
    // Call-time lookup: Menus wraps G.startRace (hides the ctx-lost card) in either build order (#10320).
    const startRace = (...a) => G.startRace(...a);
    // Every move of the circuit, weather or hour also keys the RACE! drive-out's garage exterior (#5660):
    // it was built for the menu's dry/default and rebuilt under the drive-out, which then showed none.
    const scheduleFlybyTrack = (settle) => {
      flybyTrack(settle);
      const pre = typeof GaragePrebuild !== "undefined" && GaragePrebuild.instance ? GaragePrebuild.instance() : null;
      if (pre && pre.prewarmExterior) pre.prewarmExterior();
    };
    const {
      GameAudio, Tracks, SettingRow, DrivingLine, SeasonCal,
      qualiResults, openQuali, enableTilt, getSteerMode, buildStandings, raceIntro, previewWxPlan,
      gridFromQuali, raceModel,
    } = deps;
    if (typeof EnergyPlan !== "undefined") EnergyPlan.fromStore(store);   // #1580: the stored sector plan, default MANUAL ×3
    if (typeof DamageHandling !== "undefined") DamageHandling.fromStore(store);   // #1578: the stored DAMAGE choice, default DISPLAY
    const isTimeTrial = () => G.session === "tt";
    const isChampionship = () => G.flow === "season" || G.flow === "career";
    // The driven order a reload left on the championship's save, by quali-model.js restoreFromSeason()'s stamps.
    // qualiResults() cannot read it from a fresh boot: it matches the order to G.cars, empty until a session builds
    // them (#14640). startRace() builds them, grids from that order, and opens qualifying itself if it is refused.
    const storedQuali = () => {
      const s = G.season, order = s && s.qualiOrder;
      if (!isChampionship() || !Array.isArray(order) || !order.some((r) => r && r.t > 0)) return false;
      const team = Teams.LIST[G.teamIdx], track = Tracks.LIST[G.trackIdx];
      if (!team || !track) return false;
      const slot = G.flow === "career" ? Career.slot() : null;
      const mode = slot ? "career:" + slot.flavour + ":" + slot.i : "season";
      const seat = GameStore.seasonDriverId(team.id, team.legends ? 0 : G.driverIdx) + "|" + team.id;
      return (!s.qualiTrack || s.qualiTrack === track.id) && (!s.qualiMode || s.qualiMode === mode) &&
        (!s.qualiSeat || s.qualiSeat === seat);
    };
    // Whether GO opens qualifying: its label and its press read this one answer.
    const goQualifies = () => !isTimeTrial() && (isChampionship() ? SeasonCal.quali(G.season) : gridFromQuali()) &&
      !qualiResults() && !storedQuali();
    const sessionLaps = (n) => (SeasonCal.lapsFor ? SeasonCal.lapsFor(n, G.season) : n);   // what the green runs: a sprint divides (#6341)
    // gridFromQuali is game.js's own predicate (deps), the one startRace() reads: a copy here dropped the
    // real-race check, so GO on a Data Hub JUMP IN opened #quali when startRace() would not (#6545 D1).
    // The one flow whose setup is remembered: a solo one-off GP. Time trial
    // (and the Daily inside it), championship rounds and a VS FRIEND room all
    // stage laps/weather/time of their own, and a REAL RACE never reaches here.
    const soloGp = () => G.flow === "gp" && !isTimeTrial() && !isChampionship() && !netRoom;
    const rsTime = () => (soloGp() && G.raceTimeOfDay === "dusk" && store.get("sunsetArc", false) === true ? "sunset" : G.raceTimeOfDay);
    // The grid rule this session starts under: the GRID row and the preset match read it (#16426 m3).
    const gridRule = () => (!isChampionship() ? G.raceGrid : SeasonCal.quali() ? "quali" : G.champGrid);
    const fullLaps = () => (Tracks.LIST[G.trackIdx] && Tracks.LIST[G.trackIdx].gpLaps) || 57;

    let rsReturn = "select";
    let searchReturn = null;
    let draftKey = "";
    let netRoom = false;

    function setDrivingLine(v) { store.set("drivingLine", DrivingLine.setMode(v)); }

    function ensureStepperRow(id, anchorId, label, helpText, stepLabel) {
      if ($(id)) return;
      const anchor = $(anchorId);
      if (!anchor || !anchor.parentNode) return;
      const { row, sel, prev, next } = SettingRow.build(id, label);
      if (stepLabel) {
        prev.setAttribute("aria-label", "Previous " + stepLabel);
        next.setAttribute("aria-label", "Next " + stepLabel);
      }
      const help = document.createElement("p");
      help.id = id + "-help";
      help.className = "adv-help";
      help.textContent = helpText;
      sel.setAttribute("aria-describedby", help.id);
      row.appendChild(help);
      anchor.parentNode.insertBefore(row, anchor.nextSibling);
    }

    const ersRows = [];   // this sheet's ERS SECTOR rows (ensureErsRows)

    function buildRaceSettings() {
      ensureStepperRow("rs-aipace", "rs-diff", "AI PACE",
        "SCRIPTED keeps each rival on a fixed target pace from car and driver ratings. CATCH-UP is the old rubber band: cars behind you speed up toward your gap.",
        "AI pace mode");
      ensureStepperRow("rs-wind", "rs-dirty", "WIND",
        "Head and tail wind move top speed by a few km/h and gusts nudge the car sideways. OFF is still air.");
      ensureErsRows($, ersRows);
      ensureStepperRow("rs-format", "rs-duel", "FORMAT",
        "LAST OUT races a fixed " + LAST_OUT_FIELD + " cars: every " + LAST_OUT_S + " s of green running the last car is out, and the clock waits under VSC, SC and a red flag. The last car left wins. STANDARD races the full grid.",
        "race format");
      ensureLastOutTile();
      if (typeof DamageHandling !== "undefined") {
        ensureStepperRow("rs-damage", "rs-reliab", "DAMAGE",
          "DISPLAY shows damage on the HUD only. HANDLING: a broken wing or floor costs your car grip in fast corners, until a pit stop repairs it.",
          "damage mode");
      }
      const qualifies = goQualifies();
      const qName = isChampionship() && SeasonCal.qualiLabel ? SeasonCal.qualiLabel(G.season) : "QUALIFYING";
      const practice = typeof UiExperience !== "undefined" && UiExperience.isPracticePick && UiExperience.isPracticePick();
      wireRaceSettings();
      const tt = isTimeTrial();
      const daily = tt && G.daily ? G.daily.current() : null;
      const eventName = daily?.weekly ? "WEEKLY CUP" : daily?.evening ? "EVENING RUN" : "";
      const dailyLabel = eventName || (daily && (daily.class === "open" ? "DAILY OPEN" : "DAILY STANDARD"));
      const trackIdx = G.trackIdx;
      let raceLaps = G.raceLaps;
      const full = (Tracks.LIST[trackIdx] && Tracks.LIST[trackIdx].gpLaps) || 57;
      const presets = $("rs-presets");
      if (presets) presets.hidden = tt || isChampionship() || netRoom;
      $("rs-go").textContent = netRoom ? "CONFIRM FOR LOBBY"
        : qualifies ? "START " + qName
        : practice ? "START PRACTICE"
        : daily ? "START " + dailyLabel
        : tt ? "START TIME TRIAL"
        : "START RACE";
      const lapOpts = tt ? [3, 4, 5, 8] : [3, 5, 10, 25].filter((n) => n < full).concat(full);
      // Off the ladder snaps to FULL (a room host's FULL stays FULL on the next
      // circuit) — EXCEPT a championship's format distance, which is clamped,
      // never raised: SEASON SETUP's 57 LAPS became FULL (79 at Monaco) on
      // every circuit shorter than ~5.35 km. That value keeps its own chip.
      if (!tt && !lapOpts.includes(raceLaps)) {
        if (searchReturn || (isChampionship() && raceLaps > 0 && raceLaps < full)) { lapOpts.push(raceLaps); lapOpts.sort((a, b) => a - b); }
        else { raceLaps = full; G.raceLaps = full; }
      }
      SettingRow.paint("rs-laps", raceLaps, lapOpts.map((n) => [n, !tt && n === full ? full + " (FULL)" : String(n)]));
      SettingRow.paint("rs-weather", G.raceWeather, weatherOpts());
      SettingRow.disable("rs-laps", !!daily);
      SettingRow.disable("rs-weather", !!daily);
      $("rs-mixed").hidden = tt;
      SettingRow.paint("rs-mixed", G.raceChangeable ? "mixed" : "stable", RS_CONDITIONS);
      paintForecast(tt);
      SettingRow.paint("rs-time", rsTime(), timeOpts(Tracks.LIST[trackIdx], soloGp()));
      SettingRow.disable("rs-time", !!daily);
      $("rs-diff").hidden = tt;
      SettingRow.paint("rs-diff", G.difficulty, RS_DIFF);
      if ($("rs-aipace")) {
        $("rs-aipace").hidden = tt;
        SettingRow.paint("rs-aipace", G.aiPace || "scripted", RS_AIPACE);
      }
      const champ = isChampionship();
      // DUEL is a one-off practice format: a 2-car race against the field's
      // quickest driver with his stats lifted. Hidden in a Time Trial (which
      // has no field at all) and in a championship, where the classification
      // feeds points and standings — a 2-car GP would score a season.
      $("rs-duel").hidden = tt || champ || netRoom;
      $("rs-duel-help").hidden = tt || champ || netRoom;
      paintDuel();
      paintFormat(tt || champ || netRoom || practice);
      $("rs-quali").hidden = tt;
      const qForced = champ ? SeasonCal.quali() : null;
      const rules = qForced ? [["quali", "QUALIFYING"]]
        : champ ? [["champ", "STANDINGS"], ["tier", "PACE ORDER"], ["revchamp", "REVERSED"], ["random", "RANDOM"]]
        : [["tier", "PACE ORDER"], ["quali", "QUALIFYING"], ["rev10", "REVERSE 10"], ["random", "RANDOM"]];
      // A championship keeps its own rule (G.champGrid, default STANDINGS: FIA 2026
      // SR B2.5.4(a)); the one-off's choice is left alone.
      const raceGrid = gridRule();
      const cur = qForced ? "quali" : rules.some(([r]) => r === raceGrid) ? raceGrid : rules[0][0];
      SettingRow.paint("rs-quali", cur, rules);
      SettingRow.disable("rs-quali", !!qForced);
      $("rs-caution").hidden = tt;
      SettingRow.paint("rs-caution", G.cautionInfo().enabled ? "on" : "off", RS_ONOFF);
      $("rs-reliab").hidden = tt;
      SettingRow.paint("rs-reliab", G.raceReliability, RS_RELIAB);
      if (typeof DamageHandling !== "undefined" && $("rs-damage")) { $("rs-damage").hidden = tt; SettingRow.paint("rs-damage", DamageHandling.isEnabled() ? "on" : "off", RS_DAMAGE); }
      // Hidden in a time trial for the same reason the model forces it off
      // there: a lap against the clock is not a set anybody is asked to manage.
      $("rs-tyres").hidden = tt;
      SettingRow.paint("rs-tyres", G.raceTyreWear, RS_TYRES);
      ersRows.forEach((row, i) => { row.hidden = tt; SettingRow.paint(row.id, EnergyPlan.plan()[i], RS_ERS); });
      $("rs-dirty").hidden = tt;
      SettingRow.paint("rs-dirty", G.raceDirtyAir, RS_DIRTY);
      if ($("rs-wind")) { $("rs-wind").hidden = !hasWind(); if (hasWind()) SettingRow.paint("rs-wind", Wind.level(), RS_WIND); }
      SettingRow.paint("rs-line", DrivingLine.mode(), RS_LINE);
      paintPlan(tt, raceLaps);
      const matched = paintPresetState(full);
      paintPocket();
      // Title after preset match: FULL WEEKEND + START QUALIFYING → header
      // names the weekend (CTA already says START QUALIFYING above).
      const rsTitle = $("dlg-racesettings");
      if (rsTitle) {
        rsTitle.dataset.eventName = eventName;
        rsTitle.dataset.flow = G.flow;   // SettingDeps names what locked GRID
        rsTitle.textContent = dailyLabel || sheetTitle({
          netRoom, practice, timeTrial: tt, matched, qualifies,
        });
      }
      paintFolds();
      paintHelpDisclosures();
      paintSummary();
    }

    /** The line by START: what this press races. The team is last, so a narrow phone cuts its name first (#16460). */
    function paintSummary() {
      const summary = $("rs-summary");
      if (!summary) return;
      const daily = isTimeTrial() && G.daily ? G.daily.current() : null;
      const track = Tracks.LIST[G.trackIdx];
      const fixed = daily && daily.class === "standard";
      const team = typeof Teams !== "undefined" && Teams.LIST[fixed ? SessionPhys.standardTeamIndex() : G.teamIdx];
      const car = team && (fixed ? team.name + " works car" : team.name);
      const tod = daily ? daily.tod : rsTime();
      const hour = !tod || tod === "default" ? (track && track.night ? "NIGHT" : "DAY") : RS_TIME_SOLO.find(([id]) => id === tod)?.[1] || tod.toUpperCase();
      // raceModel is the start's own answer: null (F1) in every mode that locks the class, whatever CAR MODEL shows.
      const text = [daily && daily.day, track && track.name, raceModel?.()?.id || "F1", hour,
        sessionLaps(G.raceLaps) + " LAPS", String(G.raceWeather).toUpperCase(), car].filter(Boolean).join(" · ");
      if (summary.textContent !== text) summary.textContent = text;   // aria-live: the same line is not read twice
    }

    /** ONE ROW'S LIVE VALUE, read off the control rather than recomputed.
     *  Every row above already paints its own select; asking the select what it
     *  says cannot drift from what the player sees, whereas a second lookup
     *  table for the summaries would be a copy to keep in step. DUEL is the one
     *  row whose control is a button, and it keeps its value in a span. */
    function foldValue(row) {
      const sel = row.querySelector("select");
      if (sel) return sel.selectedOptions[0] ? sel.selectedOptions[0].textContent.trim() : "";
      const v = row.querySelector("#rs-duel-value");
      return v ? v.textContent.trim() : "";
    }

    /** A fold's summary carries the live choice — "FIELD · HARD · RANDOM" — the
     *  shape docs/research/PAUSE-SETTINGS-IA.md locked for the settings folds,
     *  so a closed fold still says what is inside it.
     *  AND A FOLD WITH NOTHING VISIBLE HIDES ITSELF. This is not defensive: in a
     *  time trial every row of FIELD is hidden (difficulty, grid, duel, cautions
     *  and reliability are all race-only), so without this the player gets a
     *  summary that opens onto nothing. */
    function paintFold(fold, sum, name) {
      if (!fold || !sum) return;
      const rows = Array.prototype.filter.call(fold.querySelectorAll(".set-row"), (r) => !r.hidden);
      fold.hidden = rows.length === 0;
      // TWO VALUES after the name, not all of them. FIELD holds five rows and four of them
      // read OFF on the shipped defaults, so the whole state was "HARD · RANDOM
      // · OFF · OFF · OFF" — a summary that is mostly padding stops being read.
      // The locked examples are the same length: "FEEL · NORMAL · TILT 6",
      // "MUSIC · ON · ALL". Opening the fold is what shows the rest.
      const priority = name === "FIELD" ? (G.lastOut ? ["rs-format"] : []).concat(["rs-quali", "rs-diff", "rs-aipace", "rs-duel"])
        : ["rs-tyres", "rs-line", "rs-plan"];
      const vals = priority.map((id) => rows.find((r) => r.id === id))
        .filter(Boolean).map((r) => {
          const label = r.querySelector(".tune-label");
          const dep = label?.querySelector?.("[data-dep-reason]");
          let labelText = label ? label.textContent.trim() : "";
          if (dep && dep.textContent && labelText.endsWith(dep.textContent.trim())) {
            labelText = labelText.slice(0, -dep.textContent.trim().length).trim();
          }
          return (labelText ? labelText + ": " : "") + foldValue(r);
        }).filter(Boolean).slice(0, 2);
      // ONE STRING, like every other summary in the shell ("HUD · ON · STANDARD",
      // "FEEL · NORMAL"). Not a name span plus a value span: the component is
      // .adv-more-btn and it already reads and announces as one line.
      sum.textContent = name + (vals.length ? " · " + vals.join(" · ") : "");
    }

    /** Literal ids only — getElementById never takes a computed argument here
     *  (the dynamicIdReads ratchet). */
    function paintFolds() {
      paintFold($("rs-fold-field"), $("rs-fold-field-sum"), "FIELD");
      paintFold($("rs-fold-assists"), $("rs-fold-assists-sum"), "ASSISTS & WEAR");
    }

    /** The circuit the sheet is setting up (the picker's), not the built world. */
    function planTrackId() { const t = Tracks.LIST[G.trackIdx]; return t ? t.id : null; }
    /** The STRATEGY row and its stint bar. Hidden with TYRE WEAR (a plan is a
     *  consequence of wear existing) and in a time trial; degrades to the row
     *  alone where no complex is built yet (no zone: no plan to draw). */
    function paintPlan(tt, laps) {
      const pits = G.pits;
      // Store AND live model must agree wear is on. The store alone used to
      // show STRATEGY while TyreModel still sat at create()'s initial "off"
      // (planLaps → whole-race life → "NO STOP").
      const on = !tt && G.raceTyreWear !== "off" && !!(G.tyres && G.tyres.on()) && !!pits;
      $("rs-plan").hidden = !on;
      const bar = $("rs-plan-bar");
      if (!on) { bar.hidden = true; return; }
      // THE SHEET SETS UP THE SELECTED CIRCUIT; the pit model knows the BUILT
      // one, and right after a pick (or while the flyby builds) that is still
      // the last race's world: the pin is keyed by the selected id, and the
      // stint bar waits until the selected world is the built one.
      const id = planTrackId(), pin = pits.pinnedStops(id);
      SettingRow.paint("rs-plan", pin == null ? "auto" : String(pin), RS_PLAN);
      const built = !!(G.track && G.track.def && G.track.def.id === id);
      const plan = built && pits.zoneOf() ? pits.planFor(0.5, true, sessionLaps(laps)) : null;
      bar.hidden = !plan;
      if (!plan) return;
      const stints = $("rs-plan-stints");
      stints.replaceChildren();
      const total = plan.stints.reduce((a, v) => a + v, 0) || 1;
      for (let i = 0; i < plan.stints.length; i++) {
        const cls = plan.seq[i], rec = TyreModel.AI_CLASS[cls] || TyreModel.AI_CLASS.medium;
        const seg = document.createElement("span");
        seg.style.flexBasis = (plan.stints[i] / total * 100).toFixed(1) + "%";
        seg.style.background = "rgb(" + rec.colour.map((v) => Math.round(Math.min(1, v) * 255)).join(",") + ")";
        seg.textContent = rec.code + " " + plan.stints[i];
        seg.title = cls + ", " + plan.stints[i] + " laps";
        stints.appendChild(seg);
      }
      const stops = plan.stops || 0;
      $("rs-plan-loss").textContent = (stops ? stops + (stops === 1 ? " STOP · BOX L" : " STOPS · BOX L") + plan.lapsAt.join(", L") : "NO STOP")
        + (pin === 0 && stops ? " · 2 DRY COMPOUNDS" : "")   // NO STOP pinned, the rule raised it (AiStrategy.stintPlan)
        + " · PIT LOSS ≈ " + Math.round(pits.lossS()) + " s";
    }

    // FORECAST line under CONDITIONS (MIXED only): the plan the green will arm, read through
    // previewWxPlan (deps) so staging laps/weather never caches it. Built at runtime (no shell node).
    // Only once the selected circuit is the BUILT one: the plan's duration is capped by the built
    // track's length, so a preview from another circuit's length could differ from the armed arc.
    function paintForecast(tt) {
      let el = $("rs-forecast");
      if (!el) {
        const host = $("rs-mixed");
        if (!host || !host.parentNode) return;
        el = document.createElement("p");
        el.id = "rs-forecast"; el.className = "adv-help"; el.hidden = true; el.setAttribute("aria-live", "polite");
        host.parentNode.insertBefore(el, host.nextSibling);
      }
      let text = "";
      const def = Tracks.LIST[G.trackIdx];
      if (!tt && G.raceChangeable && G.raceWeather !== "snow" && typeof Forecast !== "undefined" && previewWxPlan && G.track && def && G.track.def && G.track.def.id === def.id) {
        const plan = previewWxPlan({ laps: sessionLaps(G.raceLaps), from: G.raceWeather });
        const f = plan && Forecast.compute({ arc: plan, from: G.raceWeather, lapS: G.track.total / 45, seed: netRoom || !G.simSeed ? 0 : G.simSeed() });
        if (f) text = "FORECAST: " + f.text;
      }
      el.textContent = text;
      el.hidden = !text;
    }

    function wireRaceSettings() {
      const body = $("rs-body");
      if (body.dataset.wired) return;
      body.dataset.wired = "1";
      // CAR MODEL is the garage's own row (car-studio/garage.mjs): a pick moves aria-checked, and the line by START follows.
      if (typeof MutationObserver !== "undefined") new MutationObserver(() => { if (!$("race-settings").hidden) paintSummary(); })
        .observe(body, { subtree: true, attributeFilter: ["aria-checked"] });
      const after = () => { buildRaceSettings(); if (G.soundOn) GameAudio.uiTick(); };
      const wire = (id, read, write, extra) => SettingRow.wire(id, Object.assign({ read, write: (v) => { write(v); after(); } }, extra));
      wire("rs-laps", () => G.raceLaps, (v) => { G.raceLaps = +v; }, { wrap: false });
      wire("rs-weather", () => G.raceWeather, (v) => { G.raceWeather = v; scheduleFlybyTrack(); });
      wire("rs-mixed", () => (G.raceChangeable ? "mixed" : "stable"), (v) => {
        G.raceChangeable = v === "mixed";
        G.wxArcPlan = null;
      });
      wire("rs-time", rsTime, (v) => { G.raceTimeOfDay = v === "sunset" ? "dusk" : v; store.set("sunsetArc", v === "sunset"); scheduleFlybyTrack(); });
      wire("rs-diff", () => G.difficulty, (v) => { G.difficulty = v; store.set("difficulty", v); });
      if ($("rs-aipace")) {
        wire("rs-aipace", () => G.aiPace || "scripted", (v) => { G.aiPace = v; });
      }
      wire("rs-quali", () => (isChampionship() ? G.champGrid : G.raceGrid), (v) => {
        if (isChampionship()) { G.champGrid = v; store.set("champGrid", v); } else { G.raceGrid = v; store.set("raceGrid", v); }
      });
      if ($("rs-format")) wire("rs-format", () => (G.lastOut ? "lastout" : "standard"), (v) => setFormat(v === "lastout"));
      if ($("rs-lastout")) $("rs-lastout").onclick = () => { setFormat(!G.lastOut); after(); };
      wire("rs-caution", () => (G.cautionInfo().enabled ? "on" : "off"), (v) => setCautionEnabled(v === "on"));
      wire("rs-reliab", () => G.raceReliability, (v) => { G.raceReliability = v; store.set("reliability", v); });
      if (typeof DamageHandling !== "undefined" && $("rs-damage")) wire("rs-damage", () => (DamageHandling.isEnabled() ? "on" : "off"), (v) => { DamageHandling.setEnabled(v === "on"); store.set("damageHandling", v === "on"); });
      wire("rs-tyres", () => G.raceTyreWear, (v) => { G.raceTyreWear = v; });
      ersRows.forEach((row, i) => wire(row.id, () => EnergyPlan.plan()[i], (v) => {
        const p = EnergyPlan.plan(); p[i] = v;
        if (EnergyPlan.setPlan(p)) store.set("ersPlan", p);
      }));
      wire("rs-dirty", () => G.raceDirtyAir, (v) => { G.raceDirtyAir = v; });
      if ($("rs-wind") && hasWind()) wire("rs-wind", () => Wind.level(), (v) => { store.set("wind", Wind.setLevel(v)); });
      wire("rs-line", () => DrivingLine.mode(), setDrivingLine);
      wire("rs-plan", () => { const p = G.pits; const v = p ? p.pinnedStops(planTrackId()) : null; return v == null ? "auto" : String(v); },
           (v) => { const p = G.pits; if (p) p.setPinnedStops(v === "auto" ? null : +v, planTrackId()); });
      for (const b of body.querySelectorAll ? body.querySelectorAll("[data-rs-preset]") : []) {
        b.onclick = () => {
          applyPreset(b.getAttribute("data-rs-preset"));
          after();
        };
      }
      if ($("rs-pocket")) $("rs-pocket").onclick = () => { togglePocket(); after(); };
      $("rs-duel-open").onclick = openDuelPicker;
      $("duel-close").onclick = closeDuelPicker;
    }

    /** LAST OUT and DUEL are two formats of one race: choosing one turns the other off (LastOut.on refuses a
     *  DUEL anyway; the sheet says so rather than showing both lit). */
    // The one writer of the race FORMAT flags: DUEL and LAST OUT are never both on.
    function setModes(duel, legend, lastOut) { G.duel = duel; G.duelLegend = legend; G.lastOut = lastOut; }
    function setFormat(on) {
      if (on) { setModes(false, "", true); paintDuel(); } else setModes(G.duel, G.duelLegend, false);
    }
    // ITS OWN TILE (D-048): a toggle on the preset row, like POCKET WEEKEND. No data-rs-preset: it changes the
    // format, not the QUICK / WEEKEND / ENDURANCE values, so it never lights or clears a named preset.
    function ensureLastOutTile() {
      if ($("rs-lastout")) return;
      const row = $("rs-presets");
      if (!row) return;
      const b = document.createElement("button");
      b.id = "rs-lastout"; b.type = "button"; b.className = "preset-btn";
      b.setAttribute("aria-pressed", "false");
      b.setAttribute("aria-label", "Last Out format");
      b.textContent = "LAST OUT ";
      const cap = document.createElement("small");
      cap.textContent = LAST_OUT_FIELD + " cars, one out every " + LAST_OUT_S + " s";
      b.appendChild(cap);
      row.appendChild(b);
    }
    function paintFormat(hidden) {
      const row = $("rs-format"), tile = $("rs-lastout");
      if (row) { row.hidden = hidden; SettingRow.paint("rs-format", G.lastOut ? "lastout" : "standard", RS_FORMAT); }
      if (tile) {
        tile.hidden = hidden;
        tile.classList.toggle("active", !!G.lastOut);
        tile.setAttribute("aria-pressed", G.lastOut ? "true" : "false");
      }
    }

    function paintDuel() {
      const value = duelValue(() => G.duel, () => G.duelLegend);
      const opt = duelOpts().find(([id]) => id === value);
      const label = opt ? opt[1] : "FASTEST RIVAL";
      $("rs-duel-value").textContent = label;
      $("rs-duel-open").setAttribute("aria-label", "Duel rival: " + label);
    }

    function chooseDuel(value) {
      setModes(value !== "off", value === "off" || value === "on" ? "" : value, value === "off" ? G.lastOut : false);
      buildRaceSettings();
      closeDuelPicker();
      if (G.soundOn) GameAudio.uiSelect();
    }

    function buildDuelPicker() {
      const list = $("duel-list");
      list.replaceChildren();
      const current = duelValue(() => G.duel, () => G.duelLegend);
      for (const [id, label] of duelOpts()) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "duel-option" + (id === current ? " active" : "");
        b.setAttribute("role", "option");
        b.setAttribute("aria-selected", id === current ? "true" : "false");
        const name = document.createElement("span");
        name.className = "duel-option-name";
        name.textContent = label;
        const meta = document.createElement("span");
        meta.className = "duel-option-meta";
        if (id === "off") meta.textContent = "FULL GRID";
        else if (id === "on") meta.textContent = "CURRENT FIELD · FASTEST CAR";
        else {
          const l = typeof Legends !== "undefined" && Legends.byId ? Legends.byId(id) : null;
          const titles = l && l.record ? l.record.titles : 0;
          meta.textContent = l ? [l.code, l.years, titles ? titles + "× CHAMPION" : "NO TITLES"].filter(Boolean).join(" · ") : "";
        }
        b.setAttribute("aria-label", meta.textContent ? label + " — " + meta.textContent : label);
        b.append(name, meta);
        b.onclick = () => chooseDuel(id);
        list.appendChild(b);
      }
    }

    function openDuelPicker() {
      buildDuelPicker();
      Screens.go("duel-picker");
      // FOCUS THE CURRENT PICK, not a search field. Fourteen options is a list you read, not one you filter, and landing on
      // the active row means the keyboard starts where the player already is.
      queueMicrotask(() => {
        const list = $("duel-list");
        const target = list.querySelector(".duel-option.active") || list.firstElementChild;
        if (target) target.focus();
      });
      if (G.soundOn) GameAudio.uiSelect();
    }

    function closeDuelPicker() {
      Screens.go("duel-picker", true);
      const open = $("rs-duel-open");
      if (open) open.focus();
    }

    function currentPresetValues() {
      return {
        laps: G.raceLaps, weather: G.raceWeather, mixed: G.raceChangeable,
        time: rsTime(), difficulty: G.difficulty, grid: gridRule(),
        reliability: G.raceReliability, tyres: G.raceTyreWear,
      };
    }

    /** Display-only CUSTOM chip on the preset row — lights when no named
     *  preset matches (e.g. the default 3-lap draft). No data-rs-preset, so
     *  the applyPreset click loop never treats it as a writable preset. */
    function ensureCustomPreset(row) {
      let b = row.querySelector ? row.querySelector("#rs-preset-custom") : null;
      if (b) return b;
      b = document.createElement("button");
      b.id = "rs-preset-custom";
      b.type = "button";
      b.className = "preset-btn";
      b.setAttribute("aria-disabled", "true");
      b.tabIndex = -1;
      b.textContent = "CUSTOM";
      // The hint says how to get here: the chip is display-only, so "your own
      // mix" on a button-shaped tile read as a preset to tap that did nothing
      // (Pages recheck 2026-10-08). It lights by itself once any row below
      // stops matching QUICK / WEEKEND / ENDURANCE.
      b.title = "Lights on its own when your settings match no preset";
      const cap = document.createElement("small");
      cap.textContent = "change any setting";
      b.appendChild(cap);
      row.appendChild(b);
      return b;
    }

    // Keep the original preset nodes and bindings; disclosure state belongs to
    // the player and survives draft paints and orientation changes.
    function presetDisclosure(row, matched) {
      let fold = row.parentElement;
      if (!fold) return;
      if (fold.id !== "rs-preset-options") {
        const parent = fold;
        fold = document.createElement("details");
        fold.id = "rs-preset-options";
        const summary = document.createElement("summary");
        summary.className = "adv-more-btn";
        fold.appendChild(summary);
        parent.insertBefore(fold, row);
        parent.removeChild(row);
        fold.appendChild(row);
      }
      fold.hidden = row.hidden;
      const label = { quick: "QUICK RACE", weekend: "FULL WEEKEND", endurance: "ENDURANCE" };
      fold.querySelector("summary").textContent = "PRESET · " + (label[matched] || "CUSTOM");
    }

    // Long explanations are available beside their setting without consuming
    // the initial editable view. Keep each original description/id intact.
    // #rs-duel-help stays a visible direct child of #rs-duel: browser-ui-hunt
    // pins that containment (help belongs to the Duel control at every width).
    function paintHelpDisclosures() {
      for (const row of $("rs-body").querySelectorAll(".set-row")) {
        const help = Array.from(row.children).find(el => el.classList.contains("adv-help"));
        if (!help || help.hasAttribute("role") || help.hasAttribute("aria-live")) continue;
        if (help.id === "rs-duel-help") continue;
        const label = row.querySelector(".tune-label");
        if (!label) continue;
        const fold = document.createElement("details");
        fold.setAttribute("data-rs-help", "");
        const summary = document.createElement("summary");
        summary.textContent = "About " + label.textContent.trim().toLowerCase();
        fold.appendChild(summary);
        row.insertBefore(fold, help);
        row.removeChild(help);
        fold.appendChild(help);
      }
    }

    function paintPresetState(full) {
      const now = currentPresetValues();
      const row = $("rs-presets");
      if (!row) return null;
      const matched = matchPreset(now, full);
      for (const b of row.querySelectorAll ? row.querySelectorAll("[data-rs-preset]") : []) {
        const id = b.getAttribute("data-rs-preset");
        const on = matched === id;
        b.classList.toggle("active", !!on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      }
      // CUSTOM fills the empty highlight: 3 laps / mixed weather / any draft
      // that is not exactly quick, weekend or endurance.
      if (!row.hidden) {
        const custom = ensureCustomPreset(row);
        const on = !matched;
        custom.classList.toggle("active", on);
        custom.setAttribute("aria-pressed", on ? "true" : "false");
        row.setAttribute("data-rs-match", matched || "custom");
      }
      presetDisclosure(row, matched);
      return matched;
    }

    // POCKET WEEKEND: a season-setup preset on the sheet (a standalone race has no sprint). Only before a ball is
    // turned: applyConfig on a blank season loses nothing. A saved championship grid is work too (#16433; the same test as
    // season-ui.js restartsProgress), a one-off GP's is not. The overwritten fields are kept to switch it off exactly.
    const savedGrid = (s) => !!s && Array.isArray(s.qualiOrder) && s.qualiOrder.length > 0 && s.qualiMode !== "gp";
    const pocketOffered = () => G.flow == "season" && !isTimeTrial() && !netRoom && !!SeasonCal.hasProgress && !SeasonCal.hasProgress(G.season) && !savedGrid(G.season);
    let pocketUndo = null;   // this session's overwritten fields; after a reload OFF falls back to the defaults
    function togglePocket() {
      if (!pocketOffered()) return false;
      const cfg = SeasonCal.config(), def = SeasonCal.DEFAULT_LAPS;
      let next;
      if (isPocket(cfg, def)) next = pocketRestore(cfg, pocketUndo || SeasonCal.fresh());
      else { const r = pocketApply(cfg, def); pocketUndo = r.undo; next = r.next; }
      const res = SeasonCal.applyConfig(next);
      if (res && res.season) G.season = res.season;
      return true;
    }
    function paintPocket() {
      const b = $("rs-pocket");
      if (!b) return;
      b.hidden = !pocketOffered();
      if (b.hidden) return;
      const on = isPocket(SeasonCal.config(), SeasonCal.DEFAULT_LAPS);
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    }

    function applyPreset(id) {
      const track = Tracks.LIST[G.trackIdx];
      const p = presetValues(id, (track && track.gpLaps) || 57);
      if (!p || isTimeTrial() || isChampionship() || netRoom) return false;
      G.raceLaps = p.laps;
      G.raceWeather = p.weather;
      G.raceChangeable = p.mixed;
      G.wxArcPlan = null;
      G.raceTimeOfDay = p.time; store.set("sunsetArc", false);   // a preset names a fixed time
      G.difficulty = p.difficulty; store.set("difficulty", p.difficulty);
      G.raceGrid = p.grid; store.set("raceGrid", p.grid);
      G.raceReliability = p.reliability; store.set("reliability", p.reliability);
      G.raceTyreWear = p.tyres;
      scheduleFlybyTrack();
      return true;
    }

    // Another writer staged laps/weather/time of day (a room's host, the Daily):
    // the next open re-stages rather than keep them as this track's draft.
    // TEST HERE (#14741) skips the picker, so `restoreSeat` also seats and stages it here; the next sheet still re-stages.
    function resetDraft(restoreSeat) {
      draftKey = "";
      if (restoreSeat) { restoreSeat(); stageDraft(); draftKey = ""; }
    }
    function setNetRoom(on) {
      if (netRoom !== !!on) resetDraft();
      netRoom = !!on;
    }

    function openRaceSetup() {
      Screens.go("vsfriend", true);
      buildSelect();
      Screens.go("select");
      if (G.soundOn) GameAudio.uiSelect();
    }

    const stageKey = (daily) => [G.flow, G.session, G.trackIdx, daily && daily.day + (daily.weekly ? "w" : daily.evening ? "e" : ""), G.season?.round].join(":");
    /** The TIME OF DAY a start on circuit `t` would use, for the picker (#16460). A read: it stages nothing. G's own value
     *  counts only for the circuit it was staged for (a room never re-stages); any other gets what stageDraft() would set. */
    function hourFor(t) {
      const daily = isTimeTrial() && G.daily ? G.daily.current() : null;
      if (netRoom || (Tracks.LIST[G.trackIdx] === t && stageKey(daily) === draftKey)) return G.raceTimeOfDay;
      if (soloGp()) return draftFor(store.get("raceDraft", DEFAULT_DRAFT), 1)?.tod || "default";
      const link = isTimeTrial() && typeof GhostShare !== "undefined" && GhostShare.guest();   // its conditions, until stageDraft() takes them
      return (link && link.track === t.id && link.cond && link.cond.tod) || "default";
    }

    // The one per-round reset: opening this sheet, and results -> NEXT ROUND (js/game.js resultsNav.season), which
    // skips the sheet. Same round = same key = the picks stay, so a sprint weekend's Grand Prix keeps the sprint's.
    function stageDraft() {
      giveBack(); lent = null;   // what the title borrowed is never the session's own (#16646)
      if (netRoom) return;
      const tt = isTimeTrial(), daily = tt && G.daily ? G.daily.current() : null;
      const key = stageKey(daily);
      if (key === draftKey) return;
      draftKey = key;
      // A TT challenge link's guest carries its lap's conditions (#6884 A3, js/ui/deep-link.js).
      const t = tt && typeof GhostShare !== "undefined" && Tracks.LIST[G.trackIdx];
      const link = t && GhostShare.takeCond(t.id), c = daily || link;   // taken under a Daily too, or it waits for the next draft (#14888)
      // One write each: the solo-GP draft's pick wins, then the Daily's or the link's, then the default.
      const d = soloGp() ? draftFor(store.get("raceDraft", DEFAULT_DRAFT), fullLaps()) : null;
      G.raceLaps = d?.laps ?? (tt ? daily?.laps || TT_LAPS : SeasonCal.formatLaps(GAME_LAPS));   // an Evening Run is shorter (#8619)
      setSky(d?.weather || (c ? c.weather : "dry"), d?.tod || (c ? c.tod : "default"));
      if (store.get("sunsetArc", false) === true) store.set("sunsetArc", false);   // draft/challenge: drop a stale arc opt-in without minting the key
      // MIXED resets with the weather (#7319 R4, Bryce: "reset per round"): a one-off GP's
      // changeable pick never carries into a season round; only the solo-GP draft restores it.
      G.raceChangeable = !!d?.mixed; G.wxArcPlan = null;
    }

    // THE IDLE TITLE BORROWS the weather and hour RACE! will stage (#16646): its prep needs them on G, but a Time Trial, a
    // championship round or a friend room opened from the title must not inherit them. Laps, MIXED and the draft stay put.
    let lent = null;   // [the title's weather, hour, those under them]
    const setSky = (w, tod) => { G.raceWeather = w; G.raceTimeOfDay = tod; };
    function borrowDraft() {
      if (!soloGp() || stageKey(null) === draftKey) return;   // staged already: G has the player's own picks
      const d = draftFor(store.get("raceDraft", DEFAULT_DRAFT), 1), w = G.raceWeather, tod = G.raceTimeOfDay;
      setSky(d?.weather || "dry", d?.tod || "default");
      lent = [G.raceWeather, G.raceTimeOfDay, w, tod];
    }
    function giveBack() {
      if (!lent || G.raceWeather !== lent[0] || G.raceTimeOfDay !== lent[1]) return;   // another writer's values stand
      setSky(lent[2], lent[3]);
      lent = null;
    }

    /** The picker's prep. `title`: the idle title's (js/perf/title-warm.js), which calls the returned giveBack when it is done. */
    function preparePickerTrack(title = false) {
      giveBack();
      if (title) borrowDraft(); else if (soloGp()) stageDraft();
      flybyTrack(true);
      return giveBack;
    }

    function openRaceSettings(from) {
      searchReturn = null;
      rsReturn = from || "select";
      stageDraft();
      buildRaceSettings();
      Screens.go("race-settings", { hide: [rsReturn] });
      scheduleFlybyTrack();
      // #14170 f6 (career opened it ~350 px down): a closed dialog.screen is display:none, so a scrollTop
      // write before TopModal's showModal microtask is dropped. Reset the box and its .sheet-body after it.
      Promise.resolve().then(() => { const rs = $("race-settings"); for (const b of [rs, ...rs.querySelectorAll(".sheet-body")]) b.scrollTop = 0; });
    }

    // Stages like the ordinary entry: after a cold start the sheet showed boot values, and GO saved them over
    // the player's draft (#16069). Already staged for this circuit = same key = nothing moves.
    function openSettingSearch(back, arrived) {
      if (G.state !== "menu" || netRoom || isTimeTrial() || isChampionship()) return false;
      searchReturn = back;
      rsReturn = "pmsettings";
      stageDraft();
      buildRaceSettings();
      Screens.go("race-settings", { hide: ["pmsettings"] });
      const sheet = $("race-settings");
      // #6267: open now, not in TopModal's later microtask, so the result keeps focus.
      if (typeof sheet.showModal === "function" && !sheet.open) { try { sheet.showModal(); } catch (_) { /* not connected */ } }
      if (arrived) arrived();
      return true;
    }

    function wireButtons() {
      els.selGo.onclick = () => {
        if (G.soundOn) GameAudio.uiSelect();
        if (els.selGo.dataset.seasonComplete === "1") {
          buildStandings();
          Screens.go("standings");
          return;
        }
        openRaceSettings("select");
      };
      $("sel-car").onclick = () => { if (G.daily?.current()?.class !== "standard") openGarage("select"); };
      $("rs-cancel").onclick = () => {
        Screens.go("race-settings", true);
        if (searchReturn) { const back = searchReturn; searchReturn = null; Screens.go("pmsettings"); back(); return; }
        // Rebuilt, not just revealed: reached from results -> NEXT ROUND ->
        // qualifying -> BACK, the picker still titled the previous round.
        if (rsReturn === "select") buildSelect();
        Screens.go(rsReturn);
      };
      $("rs-go").onclick = () => {
        if (G.soundOn) GameAudio.uiSelect();
        // Every route closes the sheet now except the race intro's, which is handed
        // it: the sheet stays up while the renderer finishes a shader warm.
        const sheet = $("race-settings");
        // Sync-dismiss :modal. TopModal's MutationObserver close is a later task;
        // without this, #loading stays under the dialog for the whole long task.
        const dismissSheet = () => {
          if (!sheet) return;
          Screens.go("race-settings", true);
          try { if (sheet.open && typeof sheet.close === "function") sheet.close(); } catch (_) { /* already closed */ }
        };
        if (netRoom) {
          dismissSheet();
          Screens.go("vsfriend");
          G.netLobby.roomChanged("race");
          return;
        }
        if (soloGp()) store.set("raceDraft", draftOf(G.raceLaps, fullLaps(), G.raceWeather, G.raceTimeOfDay, G.raceChangeable, store.get("raceDraft", DEFAULT_DRAFT)));
        if (getSteerMode() === "tilt") enableTilt();
        // Same gesture, same reason: Chromium needs user activation before
        // navigator.vibrate will fire and no longer accepts touchstart as one,
        // so arm it from this click or the first in-race brake cue is dropped.
        if ((typeof Input !== "undefined") && Input.primeHaptics) Input.primeHaptics();
        // QUALIFYING goes straight through: that path opens another SHEET, and a
        // cinematic between two menus is a wait, not an arrival. Only the route
        // that ends on a grid earns the loading screen — and it is the route that
        // pays ~1.1 s of synchronous track build, which the screen covers.
        if (goQualifies()) { dismissSheet(); openQuali(); }
        else if (raceIntro) {
          // As every other raceIntro caller does: it hides the title first, so a throw here left no screen at all.
          try { raceIntro(startRace, sheet, $("rs-go")); } catch (e) { Log.warn("game", "pre-race screen failed — starting straight away", e); dismissSheet(); startRace(); }
        }
        else { dismissSheet(); startRace(); }
      };
    }

    return {
      buildRaceSettings,
      wireRaceSettings,
      preparePickerTrack,
      openRaceSettings,
      openSettingSearch,
      openRaceSetup,
      hourFor,
      rsTime,
      setNetRoom,
      resetDraft,
      stageDraft,
      wireButtons,
      applyPreset,
      togglePocket,
      repaintPlan: () => paintPlan(isTimeTrial(), G.raceLaps),   // game.js, once the selected circuit's world is built
      get netRoom() { return netRoom; },
      get rsReturn() { return rsReturn; },
    };
  }

  /* duelOpts/duelValue are EXPORTED, not private, so the DUEL row's rules can be
   * tested without a DOM: the inert VM DOM does not build SettingRow children,
   * so painting the row asserts nothing (tests/unit/duel-row.test.mjs). */
  // GhostChallengeCard's START (#13569), after its RACE SETUP tap: START RACE, as the player's second tap. Its id stays here.
  function startStaged() { const b = document.getElementById("rs-go"); if (b && !b.disabled) b.click(); }
  return { create, startStaged, DEFAULT_DRAFT, RS_FORMAT, LAST_OUT_FIELD, LAST_OUT_S, duelOpts, duelValue, presetValues, matchPreset, isPocket, pocketApply, pocketRestore, sheetTitle, draftOf, draftFor, weatherOpts, RS_TIME, RS_TIME_SOLO };
})();
Object.freeze(RaceSettings);

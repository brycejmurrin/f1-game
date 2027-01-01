/* The pre-race announcer: "Welcome to Apex 26…", read over the loading flyby. */
"use strict";
// WHY THIS IS NOT PART OF RadioVoice, when it borrows its whole voice stack.
// The radio is a REACTION — something happened at 300 km/h and a line lands on
// a card that is already on screen, budgeted against that card's remaining life
// (radio-voice.js plan(), which refuses outright unless G.state is "race" or
// "count"). The announcer is the opposite: one scripted paragraph, composed
// before anything has happened, spoken over a menu screen while the world is
// still loading. It cannot go through plan() without loosening the very gate
// that keeps "SAVE CONFLICT — reload career" from being read aloud at somebody
// browsing menus. So it owns its own gate and its own utterance, and borrows
// only the parts that are genuinely shared: the voice list, the per-channel
// tune, and speakable().
var Announcer = (function () {
  // The channel name is the one RadioVoice.TONE carries for us, so the voice
  // picker in js/audio/panel.js needs no special case — an announcer row is a
  // VOICE_CHANNELS entry like any other.
  const CHANNEL = "announcer";
  // Plan targets the script reads as "Rain is on the way" (and a storm): their ETA is the road's wetIn.
  const RAIN_TO = { rain: 1, wet: 1, storm: 1 };

  // DANIEL, by name, and the chain behind him: the ladder is
  // RadioVoice.VOICE_LADDER.announcer, the fourth channel of the one voice
  // table (#7934 m3). A player's explicit pick in settings always outranks it.

  /** The device voice this channel should use when the player has not picked
   *  one. Pure over the list, so the test can hand it any platform's voices. */
  function pickVoice(list, chosenName) {
    const all = Array.isArray(list) ? list.filter(Boolean) : [];
    if (chosenName) {
      const exact = all.find((v) => v.name === chosenName);
      if (exact) return exact;          // the player's pick, honoured even if odd
    }
    // null: nothing English, let the platform choose.
    return RadioVoice.ladderVoice(CHANNEL, all);
  }

  // THE SCRIPT (rows, the story, the wrap-up) is js/audio/announcer-script.js:
  // pure text, an object in and lines out. This file speaks it.
  const { rows, storyRows, wrapRows, surnameOf, lapTime } = AnnouncerScript;

  function seconds(text, rate) {
    return RadioVoice.estimate(text, Math.max(0.1, rate || 1));
  }

  /** Drop the least important lines until the read fits `budgetMs`.
   *
   *  THE BUDGET IS THE FLYBY (24 s), and the script now has more to say than
   *  that. Measured at this channel's rate before the fit existed: Silverstone
   *  15.4 s, Monaco 18.1 s, Spa at night 22.2 s, a classic circuit in the rain
   *  26.3 s — already over, and every authored line adds to it. The loading
   *  screen cuts the read where it stands, so without this the last thing a
   *  player hears is a sentence stopping mid-word, and the "Let's go racing"
   *  cue is the line most likely to be lost. Priority 0 is never dropped: the
   *  welcome, the venue and the session survive any budget. */
  // The read is not just its words: the engine pauses between chained lines,
  // and the last one is held to land LAND_MS before the budget ends. readMs()
  // counts both; a fit that did not ran a "fitting" read into the cut.
  const GAP_S = 0.25, LAND_S = 0.6;
  function fit(list, budgetMs, rate) {
    const kept = list.slice();
    const budget = budgetMs > 0 ? budgetMs / 1000 - LAND_S : Infinity;
    const total = () => kept.reduce((n, r) => n + seconds(r.text, rate) + GAP_S, 0);
    while (total() > budget) {
      let worst = -1, worstAt = -1;
      for (let i = 0; i < kept.length; i++) if (kept[i].prio > worst) { worst = kept[i].prio; worstAt = i; }
      if (worst <= 0) break;            // only the must-keeps are left; speak them and let the screen cut
      kept.splice(worstAt, 1);
    }
    return kept;
  }

  /** The finished lines. Pure: hand it a plain object, get an array of strings.
   *  With a budget in ms, the tail is dropped by priority until the read fits;
   *  without one, every line is returned (the flyby editor prints them all). */
  function script(info, budgetMs, rate) {
    let r = rate;
    if (r == null) {
      // The channel's own rate, which is what the read will actually be spoken
      // at. Guarded like every other RadioVoice read in this file: a node suite
      // may load announcer.js on its own.
      try { r = (typeof RadioVoice !== "undefined" && RadioVoice.TONE && RadioVoice.TONE[CHANNEL].rate) || 1; }
      catch (_) { r = 1; }
    }
    return fit(rows(info), budgetMs, r).map((x) => x.text);
  }

  /** A live instance's shape with every method a no-op — the same inert()
   *  contract RadioVoice uses, so a caller never branches on availability. */
  function inert() {
    return Object.freeze({
      play: () => false, stop: () => {}, preview: () => false, sample: () => false, wrapUp: () => false,
      scriptFor: () => [], enabled: () => false, setEnabled: () => {}, available: () => false, speaking: () => false,
    });
  }

  function create(G) {
    // The audible gate is RadioVoice.audioOn(G) (#7934 member 7): stored setting AND mixer.
    const synth = typeof window !== "undefined" && window.speechSynthesis;
    const Utter = typeof window !== "undefined" && window.SpeechSynthesisUtterance;
    // Music and effects dip while either voice reads: the announcer's own hold, beside the radio's (#14757).
    let ducked = false;
    const duck = (on) => { if (ducked !== on) GameAudio.setRadioDuck(ducked = on, CHANNEL); };
    const recorded = typeof RecordedAnnouncer !== "undefined" ? RecordedAnnouncer.create(G, duck) : null;
    const recordedOn = () => G.radio && (G.radio.recordedOn ? G.radio.recordedOn("announcer")
      : G.radio.announcerPackOn ? G.radio.announcerPackOn() : G.radio.packOn && G.radio.packOn());
    const canSynth = !!synth && typeof Utter === "function";
    const hasVoice = canSynth || !!(recorded && G.radio && G.radio.pack);
    const canCaption = () => typeof Captions !== "undefined" && !!Captions.onAnnouncerLine;
    if (!hasVoice) {
      Log.info("audio", "Announcer: no speechSynthesis — the loading card stays written");
      if (!canCaption()) return inert();   // with captions the read still runs, as text
    }
    let speaking = null;
    // The one writer of `speaking`, so the duck cannot outlive the read (#14757).
    function setSpeaking(u) { speaking = u; duck(!!u); }
    /* THE CHAIN'S IDENTITY. The script is spoken one LINE per utterance (see
     * speak), so a cancelled read has a queued onend that would otherwise wake
     * up and carry on talking over whatever replaced it. Bumped by stop(), and
     * captured by each chain, so exactly one chain is ever live. */
    let generation = 0;
    // ON by default: this is the feature's whole point, and the player has a
    // row to turn it off. The radio defaults OFF because it interrupts a race;
    // this one talks over a screen whose entire job is to be waited through.
    let on = true;
    try { on = G.store.get("announcer", true) !== false; } catch (_) { on = true; }

    // System reads use the same voice master and presenter trim as recordings.
    function volume() {
      const trim = G.radio && G.radio.tuneFor && G.radio.tuneFor(CHANNEL);
      const level = trim && Number.isFinite(trim.level) ? trim.level : 1;
      try { return level * Math.max(0, Math.min(1, +G.store.get("volRadio", 0.8))); } catch (_) { return level * 0.8; }
    }

    function captionDone() { if (typeof Captions !== "undefined" && Captions.announcerDone) Captions.announcerDone(); }
    // #10159 V2: speak()'s budget timer. A read that ended on its own must not leave it to stop() a later one.
    let budget = null;
    let captionTimer = null;   // the next line of a captions-only read; null when none is running
    function stop() {
      clearTimeout(captionTimer); captionTimer = null;
      clearTimeout(budget); budget = null;
      if (recorded) recorded.stop();
      wrapGen++;               // a wrap-up still waiting for the radio is retired too
      generation++;            // before cancel(): a queued onend must already see itself as stale
      const owned = !!speaking; setSpeaking(null);
      if (owned) try { synth.cancel(); } catch (e) { /* already ended */ }
      captionDone();
    }
    // Pause paths cut the read the same way RadioVoice.halt does for the radio
    // (#988 / #1029 / #1064). speechSynthesis / recorded pack clips sit outside
    // the WebAudio graph, so GameAudio.stopEngine() never reaches them.
    // LITERAL ids — shell-ids.test.mjs ratchets dynamic getElementById counts.
    if (typeof document !== "undefined") {
      const pause = document.getElementById("pausemenu");
      const garage = document.getElementById("carsetup");
      const observe = (el, on) => {
        if (el && typeof MutationObserver === "function") new MutationObserver(on).observe(el, { attributes: true, attributeFilter: ["hidden"] });
      };
      // G.paused survives rotate-block / photo-studio re-hiding the card in the
      // same task (MutationObserver runs after the task with hidden===true).
      observe(pause, () => { if (G.paused || !pause.hidden) stop(); });
      // openPitWork freezes behind #carsetup without showing #pausemenu.
      observe(garage, () => { if (!garage.hidden) stop(); });
      // Hidden tab: speaking into a background tab bricks iOS synthesis until reload.
      if (document.addEventListener) {
        document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
      }
    }

    /** The facts a script needs that only the BUILT track knows. Guarded hard:
     *  an announcer that throws must not stop a race from starting. */
    function factsFor(info) {
      const t = (info && info.track) || {};
      let turns = 0, relief = 0;
      // TrackMaps is a GLOBAL (js/ui/track-maps.js, its own script tag), not a
      // member of G — the loading card counts its turns the same way. `typeof`
      // first: the node suites load this file with no such global at all.
      try {
        if (typeof TrackMaps !== "undefined" && TrackMaps && typeof TrackMaps.corners === "function") {
          turns = TrackMaps.corners(t).length;
        }
      } catch (_) { turns = 0; }
      try {
        const tr = G.track;
        if (tr && tr.py && tr.py.length && tr.def && tr.def.id === t.id) {
          let lo = Infinity, hi = -Infinity;
          for (let k = 0; k < tr.py.length; k++) { if (tr.py[k] < lo) lo = tr.py[k]; if (tr.py[k] > hi) hi = tr.py[k]; }
          if (Number.isFinite(lo) && Number.isFinite(hi)) relief = hi - lo;
        }
      } catch (_) { relief = 0; }
      // A `classic` def can be a round of the current calendar (Zandvoort, #14755): the picker's rule.
      let onCalendar = false;
      try { onCalendar = typeof SeasonCal !== "undefined" && SeasonCal.list().some((c) => c.id === t.id); } catch (_) { /* the flag decides */ }
      const out = Object.assign({}, info, { turns, relief, onCalendar, recorded: packReads() });
      try { Object.assign(out, storyFor(out)); } catch (e) { Log.info("audio", "Announcer story skipped"); }
      return out;
    }

    /** Everything the story rows read, gathered from G — every read guarded,
     *  because an announcer that throws must not stop a race from starting. */
    function storyFor(info) {
      const extra = { variant: +G.raceRound || 0 };
      const p = G.player, cars = G.cars || [];
      // A real race says whose car you took (the script's driver) rather than the
      // game roster's name for the seat, and none of a season's or a contract's.
      const race = !info.duel && info.session !== "tt" && info.session !== "quali" && !info.practice && !info.real;
      const st = {};
      if (info.real) st.real = info.real;
      if (p && p.team && race) {
        st.driver = p.name || "";
        st.team = p.team.name || "";
        const mate = cars.find((c) => c !== p && c.team === p.team);
        if (mate) st.mate = mate.name || "";
      }
      // A real Sprint: the staged script names it (SessionKind is lazy and may not be loaded at the flyby).
      const script = info.real && G.realRace && G.realRace.current ? G.realRace.current() : null;
      if (script && /^sprint$/i.test(script.session || "")) extra.sprint = true;
      const season = G.seasonMode && G.season;
      if (season && race && typeof SeasonCal !== "undefined") {
        // THE SPRINT. info.laps is already its distance (js/game.js loadingInfo): never divide it here.
        if (SeasonCal.stage && SeasonCal.stage(season) === "sprint") extra.sprint = true;
        const ids = new Set(Object.keys(season.pts || {}));
        for (const c of cars) if (c.driverId) ids.add(c.driverId);
        const order = Array.from(ids).sort((a, b) => SeasonCal.rank(season, a, b));
        const nameOf = (id) => { const c = cars.find((x) => x.driverId === id); return (c && c.name) || (season.driverCodes && season.driverCodes[id]) || ""; };
        const pts = (id) => (SeasonCal.netPts ? SeasonCal.netPts(season, id) : (season.pts[id] || 0));
        const youAt = p && p.driverId ? order.indexOf(p.driverId) : -1;
        const rounds = (typeof Career !== "undefined" && G.flow === "career" && Career.roundsTotal) ? Career.roundsTotal() : SeasonCal.rounds();
        if (order.length) {
          // The gap is to the leader, or — when you ARE the leader — your lead.
          const gap = youAt < 0 ? 0 : youAt === 0 ? (order[1] ? pts(order[0]) - pts(order[1]) : 0)
            : pts(order[0]) - pts(p.driverId);
          st.champ = { round: season.round || 0, rounds, leader: nameOf(order[0]), youPos: youAt >= 0 ? youAt + 1 : 0, gap };
        }
      }
      const car = G.career;
      if (car && car.deal && car.deal.goal && race && typeof Career !== "undefined" && Career.goalLabel) {
        const g = car.deal.goal;
        const rival = g.type === "beatRival" ? cars.find((c) => c.driverId === g.value) : null;
        st.goal = Career.goalLabel(g, rival ? surnameOf(rival.name) : undefined);
      }
      const plan = G.raceChangeable && G.wxArcPlan;
      if (plan && plan.to && race) {
        // RAIN counts to the second the road turns inter-wet — the arc's own
        // `wetIn`, what the engineer and the HUD forecast count to — not the
        // arc's whole length (#10269 m2: 5 minutes said, wet at 83 s). The
        // preview is the same draw as the cached plan unless a host set it; a
        // mismatch, or a shower that never wets the road (null), says nothing.
        // Both count from the green, so a change that starts late adds its `start` (#15545).
        const wx = G.wxArc, a = wx && wx.previewArc ? wx.previewArc() : null;
        const same = a && a.to === plan.to && a.dur === plan.dur, start = same && a.start || 0;
        const inS = RAIN_TO[plan.to] ? (same && Number.isFinite(a.wetIn) ? start + a.wetIn : null)
          : a && !same ? null : start + plan.dur;
        if (inS != null) st.forecast = { to: plan.to, inS };
      }
      if (info.session === "tt" && typeof GameStore !== "undefined" && GameStore.ttBoard && info.track) {
        // This session's class only (car, weather, pace…), as the HUD's target
        // is: another class's best can be unbeatable here. No class, no line.
        const cls = G.records && G.records.current ? G.records.current() : undefined;
        const b = cls ? GameStore.ttBoard(info.track.id, cls) : null;
        if (b && b[0] && b[0].t > 0) st.best = lapTime(b[0].t);
      }
      extra.story = st;
      return extra;
    }

    /** The results screen's read: winner, margin, your race, fastest lap. */
    let wrapGen = 0;   // a newer wrap-up (or a stop) retires a waiting one
    function wrapUp(order, info) {
      if (!on || !Array.isArray(order) || !order.length) return false;
      const t = (info && info.track) || {};
      const w = order[0], s2 = order[1];
      const heldSur = (c) => { try { return RealRacePace.carSurname(c) || c.surname; } catch (_) { return c.surname; } };
      const you = order.find((c) => c.isPlayer);
      // LAST OUT: an eliminated car holds the place it earned, as the results sheet says (#14562).
      const youOut = !!you && !!you.retired && !you.dsq && !ResultsStory.placeLabel(you, you.dnf, 0);
      let fast = null;
      // Among the cars still in the race — finished OR running at the flag —
      // as endRace and the badges award it: a retired car's quick lap is not
      // the race's fastest lap.
      for (const c of order) if (!c.retired && !c.dsq && c.best > 0 && Number.isFinite(c.best) && (!fast || c.best < fast.best)) fast = c;
      const sum = {
        event: info && info.sprint ? "the sprint" : ((info && info.gp) || t.gp) ? "the " + ((info && info.gp) || t.gp) : "", n: order.length,
        winner: { name: w.name || w.code || "", surname: heldSur(w) },
        second: s2 && !s2.retired && !s2.dsq ? { name: s2.name, surname: heldSur(s2) } : null,
        // On the corrected clock, as the results sheet classifies: a +5 s penalty
        // is part of the margin, not seven seconds of daylight.
        margin: s2 && !s2.retired && !s2.dsq && s2.finishT > 0 && w.finishT > 0 && (s2.lap | 0) >= (w.lap | 0)
          ? RaceControl.classifiedT(s2) - RaceControl.classifiedT(w) : 0,
        you: you ? { pos: youOut || you.dsq ? 0 : (you.finPos || order.indexOf(you) + 1), grid: you.gridPos || 0, dnf: youOut, dsq: !!you.dsq } : null,
        fastest: fast ? { name: fast.name || "", surname: heldSur(fast), time: fast.best, you: !!fast.isPlayer } : null,
      };
      const read = (ms) => speak(wrapRows(sum, packReads()), ms, false, null, read);
      if (!wrapRows(sum, packReads()).length) return false;
      // AFTER THE ENGINEER, NOT OVER HIM. endRace runs 2.2 s after the flag and
      // the engineer's result line ("P3, GREAT JOB") is often still on air:
      // speaking now cut a synthesised line mid-word, or ran over a recorded
      // one (the voice pack is WebAudio, which cancel() never touches). Wait
      // for the radio to be quiet — at most 6 s, then read anyway.
      const radio = G.radio;
      const gen = ++wrapGen;
      let waited = 0;
      const go = () => {
        if (gen !== wrapGen) return;
        let busy = false;
        try { busy = !!(radio && radio.busy && radio.busy()); } catch (_) { busy = false; }
        if (busy && waited < 6000 && typeof setTimeout === "function") { waited += 250; setTimeout(go, 250); return; }
        read(16000);
      };
      go();
      return true;
    }

    /** The budget is the loading screen's own window, so the read is CUT TO FIT
     *  rather than cut off: see fit(). */
    // At the PLAYER'S rate (SETTINGS > ANNOUNCER RATE), as speak() and readMs()
    // are: fitted at the default, a slow voice was cut mid-read before the cue.
    function scriptFor(info, budgetMs) {
      const tune = (G.radio && G.radio.tuneFor && G.radio.tuneFor(CHANNEL)) || null;
      return script(factsFor(info), budgetMs, (tune && tune.rate) || undefined);
    }

    /** Speak `lines` now. `budgetMs` is the loading screen's own window, so the
     *  announcer is cut off by the same skip that ends the flyby rather than
     *  talking over the grid. */
    /* ONE UTTERANCE PER LINE, chained — not one blob for the whole script.
     *
     * TWO REASONS, AND THE FIRST IS A BUG. Chrome Desktop silently fails an
     * utterance past roughly fourteen seconds; it is the long-standing defect
     * every "speech synthesis stops on long text" workaround exists for. MEASURED
     * against the real scripts at this channel's own rate: Silverstone 15.4 s,
     * Monaco 18.1 s, Spa at night 22.2 s, a classic circuit in the rain 26.3 s.
     * Not one of them fits, so as one blob Chrome cuts the welcome off mid-read.
     *
     * The second is that it simply sounds better. Phrasing — where the pauses
     * fall — is the main thing separating a read from a recital, and script()
     * already returns one SENTENCE per entry (its own comment says the array is
     * so a caller can drop the tail). A join(" ") throws that structure away
     * and asks the engine to re-derive it from punctuation.
     */
    /* THE CUE LANDS ON THE CUT. "…Let's go racing" is the line the player is
     * waiting for, and read straight through it arrived eight seconds into a
     * 24 s flyby, followed by sixteen seconds of silent cinematic. play() asks
     * for the LAST line to be HELD until it will finish ~LAND_MS before the
     * budget ends, so the cue and the flyby's final shot share the beat. Never
     * earlier than the chain would reach it anyway: the hold only ever inserts
     * a pause, so a script that already fills the budget is read unchanged.
     * preview() (the editor's PLAY) and sample() do not land: an author
     * pressing PLAY wants to hear the read, not sit through the gap. */
    const LAND_MS = 600;
    let packFailed = false;   // true only while a read whose pack would not load is started again (withoutPack)
    const packChosen = () => !!(recorded && !packFailed && recordedOn());
    const level = () => (packChosen() && G.radio.volume ? G.radio.volume(CHANNEL) : volume());
    /* CAPTIONS ON AND THE VOICE CANNOT SPEAK (SOUND off, the announcer at volume 0, no
     * voice on this device): the read as text, on the clock the voice would have
     * kept (#16214 m1, #16424 m2). CAPTIONS OFF and SPOKEN ONLY run no read. No synth,
     * no duck: nothing is on air. */
    const voiced = () => RadioVoice.canSpeak({ soundOn: RadioVoice.audioOn(G), volume: level() }) && (canSynth || packChosen());
    const captionOnly = () => !voiced() && canCaption() && G.store.get("captions", "on") === "on";
    // The recorded pack reads this one: its short clip lines and its clock. A captions-only read plays no clip.
    const packReads = () => packChosen() && !captionOnly();
    // The pack would not load and nothing has been said: the whole read again on the device voice, else as text.
    const withoutPack = (again) => (left) => {
      Log.info("audio", "Announcer: voice pack did not load, reading without it");
      packFailed = true;
      try { again(left); } finally { packFailed = false; }
    };
    function captionRead(parts, budgetMs, landLast) {
      stop();
      const gen = generation, tune = G.radio && G.radio.tuneFor && G.radio.tuneFor(CHANNEL);
      const ms = (line) => seconds(line, (tune && tune.rate) || 1) * 1000;
      const last = parts.length - 1;
      const landAt = landLast && budgetMs > 0 && last > 0 ? Date.now() + budgetMs - ms(parts[last]) - LAND_MS : 0;
      let i = 0;
      const next = () => {
        if (gen !== generation) return;
        if (i > last) { stop(); return; }   // a finished read clears its caption
        const wait = i === last && landAt ? landAt - Date.now() : 0;
        if (wait > 0) { captionTimer = setTimeout(next, wait); return; }
        const line = parts[i++];
        Captions.onAnnouncerLine(line, false, G.els && G.els.results);
        captionTimer = setTimeout(next, ms(line) + GAP_S * 1000);
      };
      next();
      if (budgetMs > 0) budget = setTimeout(stop, budgetMs);
      return true;
    }
    /** `again(left)` restarts this read, composed afresh, when its pack does not load. */
    function speak(lines, budgetMs, landLast, options, again) {
      // MASTER SOUND gates this like everything else. speechSynthesis is not in
      // the WebAudio graph, so nothing else silences it — a player who turned
      // sound off and then heard a voice would have found a bug, not a feature.
      // A hidden tab too: speechSynthesis would speak unseen (and iOS synthesis then breaks until reload).
      // With CAPTIONS ON, a muted read still runs as text; an audition (PLAY, TEST) is for the ear and stays refused.
      const muted = captionOnly() && !(options && options.allowPaused);
      if (!RadioVoice.canSpeak({ soundOn: muted || RadioVoice.audioOn(G), hidden: typeof document !== "undefined" && document.hidden })) return false;
      const parts = (Array.isArray(lines) ? lines : [lines])
        .map((l) => { const t = String(l == null ? "" : l); return RadioVoice.speakable ? RadioVoice.speakable(t) : t; })
        .filter(Boolean);
      if (!parts.length) return false;
      if (muted) return captionRead(parts, budgetMs, landLast);
      if (packChosen()) {
        if (G.radio.stop) G.radio.stop();
        stop();
        return recorded.play(parts, budgetMs, landLast, options, again && withoutPack(again));
      }
      if (!canSynth) return false;
      // Starting a read takes the channel deliberately; merely turning this
      // speaker off must never cancel somebody else's radio transmission.
      if (G.radio && G.radio.stop) G.radio.stop();
      const owned = !!speaking; stop();
      if (!owned) try { synth.cancel(); } catch (e) { /* already idle */ }
      const tune = (G.radio && G.radio.tuneFor && G.radio.tuneFor(CHANNEL)) || { pitch: 1, rate: 1, name: "" };
      // The ANNOUNCER's list, which includes network voices — this channel has no
      // card to miss, and the good voices are all remote (RadioVoice.REMOTE_OK).
      const list = (G.radio && G.radio.voiceList && G.radio.voiceList(CHANNEL)) || [];
      const want = pickVoice(list, tune.name);
      // voiceList() reports {name, lang}; the live SpeechSynthesisVoice has to
      // come from the synth itself, matched by name. Resolved ONCE for the whole
      // script rather than per line.
      let voice = null;
      if (want) {
        try { voice = (synth.getVoices() || []).find((v) => v.name === want.name) || null; } catch (_) { /* mid-teardown */ }
      }
      const gen = ++generation;
      const t0 = Date.now();
      // When the last line must START to finish LAND_MS before the budget ends.
      // Estimated at the rate it will actually be spoken at (seconds() is the
      // same slow words-per-second fit() budgets with, so it errs early).
      const landAt = landLast && budgetMs > 0 && parts.length > 1
        ? t0 + budgetMs - seconds(parts[parts.length - 1], tune.rate) * 1000 - LAND_MS : 0;
      let i = 0, held = false;
      const next = () => {
        if (gen !== generation || held) return false;      // a newer read, or stop(), owns the synth now
        if (i >= parts.length) { setSpeaking(null); clearTimeout(budget); budget = null; captionDone(); return false; }   // #10912 G189: a finished read clears its caption
        const wait = i === parts.length - 1 && landAt ? landAt - Date.now() : 0;
        // `held` also swallows a second onend/onerror for the line before —
        // one hold, one cue, however noisy the engine's events are.
        if (wait > 0) { held = true; setTimeout(() => { held = false; if (gen === generation) say(); }, wait); return true; }
        return say();
      };
      const say = () => {
        const vol = volume();
        if (!(vol > 0)) { stop(); return false; }
        const u = new Utter(parts[i++]);
        u.voice = voice; u.pitch = tune.pitch; u.rate = tune.rate; u.volume = vol;
        // A terminal callback belongs to this line, even after next() hands
        // the synth another one. Late/duplicate events must not advance or
        // cancel its successor in the same read.
        let settled = false, captioned = false;
        // A synchronous end can advance to another line before speak() returns.
        const caption = (heard) => {
          if (captioned || typeof Captions === "undefined" || !Captions.onAnnouncerLine) return;
          captioned = true;
          Captions.onAnnouncerLine(u.text, heard, G.els && G.els.results);
        };
        u.onend = () => { if (gen === generation && !settled) { settled = true; caption(true); next(); } };
        // A cancel from OUTSIDE (RadioVoice's hide handler shares the one
        // speechSynthesis) arrives as an interrupted/canceled error and does
        // not bump `generation` — advancing on it read the NEXT line into a
        // hidden tab. That ends the chain; any other error skips the line.
        u.onerror = (e) => {
          if (gen !== generation || settled) return;
          settled = true;
          const why = e && e.error;
          if (why === "interrupted" || why === "canceled") {
            setSpeaking(null); generation++;
            captionDone();   // as stop() does
            return;
          }
          // Keep immediate failures in On. A late error already has a caption.
          caption(false);
          next();
        };
        setSpeaking(u);
        try { synth.speak(u); } catch (e) {
          Log.info("audio", "Announcer speak failed");
          if (!settled && gen === generation) { settled = true; setSpeaking(null); captionDone(); caption(false); }
          return false;
        }
        if (!settled && gen === generation) caption(true);
        // Bugzilla 1522074, the same one radio-voice.js documents: a speak()
        // straight after a cancel() is silently dropped, and resume() is the fix.
        try { synth.resume(); } catch (e) { /* nothing was paused */ }
        return true;
      };
      if (!next()) return false;
      // The loading screen's window still cuts the WHOLE read, not just the line
      // in progress — the flyby ending is what ends the announcer.
      if (budgetMs > 0) budget = setTimeout(() => { budget = null; if (gen === generation) stop(); }, budgetMs);
      return true;
    }

    return {
      /** Called by the loading screen. Returns false when it said nothing, so
       *  the caller can tell "off" from "spoke" without reading storage. */
      play(info, budgetMs) {
        if (!on || (budgetMs != null && budgetMs < 0)) return false;   // a flyby with no room for it
        const read = (ms) => speak(scriptFor(info, packReads() ? 0 : ms), ms, true, null, read);
        return read(budgetMs);
      },
      /** The editor's PLAY button: speaks regardless of the player's toggle,
       *  because pressing play in an authoring panel IS the consent. Master
       *  sound still gates it — that switch means silence. */
      preview(info) {
        const read = () => speak(scriptFor(info), 0, false, { allowPaused: true }, read);
        return read();
      },
      /** The settings panel's TEST button, where there is no circuit to
       *  describe: one real line at the tune you just set, through the same
       *  speech path as the welcome, including its voice-selection ladder. */
      sample() { return speak([(RadioVoice.SAMPLE && RadioVoice.SAMPLE[CHANNEL]) || "Welcome to Apex 26."], 0, false, { allowPaused: true }); },
      scriptFor,
      /** How long the WHOLE read of `info` takes, in ms, at this channel's
       *  tune — 0 when nothing will be said or captioned. The
       *  loading screen stretches a real race's flyby to it (flyMsFor), so the
       *  race-so-far read is said in full rather than fitted down to 24 s. */
      readMs(info) {
        if (!on || !(voiced() || captionOnly())) return 0;   // read as text, the flyby still needs its length
        try {
          const tune = (G.radio && G.radio.tuneFor && G.radio.tuneFor(CHANNEL)) || { rate: 1 };
          const lines = script(factsFor(info), 0, tune.rate || 1);
          if (packReads()) {
            return recorded.readMs(lines.map((l) => RadioVoice.speakable(l)));
          }
          return 1 + Math.ceil(lines.reduce((n, l) => n + (seconds(l, tune.rate || 1) + GAP_S) * 1000, 0) + LAND_MS);   // GAP_S: the pause between chained lines. Rounded up: fit() drops a line for a budget a fraction short
        } catch (e) { Log.info("audio", "Announcer: no read length", e); return 0; }
      },
      wrapUp,
      stop,
      enabled: () => on,
      /** Is a read in progress — a line on air, or the hold before the last
       *  one? The loading screen's radio check waits on this: the two share
       *  one speechSynthesis, and RadioVoice's say() cancels it. */
      speaking: () => !!speaking || captionTimer != null || !!(recorded && recorded.speaking()),
      setEnabled(b) { on = !!b; try { G.store.set("announcer", on); } catch (_) { /* storage refused */ } if (!on) stop(); },
      available: () => hasVoice,
    };
  }

  // fit stays module-local: script() uses it; no outside caller reaches for
  // Announcer.fit. The voice ladder lives in RadioVoice.VOICE_LADDER.
  return { create, inert, script, rows, seconds, pickVoice, storyRows, wrapRows, CHANNEL };
})();
Object.freeze(Announcer);

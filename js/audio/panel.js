"use strict";
/* MUSIC & SOUND panel — the mixer plus the master-sound plumbing.
   The mixer is a SettingsNav page (same sheet as DISPLAY), not its own dialog.
   Levels persist.

   Owns: the SOUND master button, MUSIC/SFX switches, both volume sliders, the
   music-source row (ALL / DEFAULT / MY TRACKS / SPOTIFY) and the transport.
   game.js keeps the race start/end soundbtn writes and the first-gesture
   audio unlock — those belong to race flow, not to this panel.

   create(G) wires the DOM immediately (netLobby.wire() pattern) and returns
   { init } — game.js calls init() at the boot-restore position, AFTER
   the saved settings are loaded but before the first frame. setSound at
   create time would run ~2800 lines early, ahead of CamModes/DataHub. */
var AudioPanel = (() => {
  function create(G) {
    Log.info("audio", "AudioPanel.create");
    const { $, els, store } = G;

    // Preserve text nodes and avoid waking menu observers for unchanged state.
    function setText(el, value) {
      if (!el) return;
      const v = String(value);
      if (el.textContent === v) return;
      const t = el.firstChild;
      if (t && t.nodeType === 3 && !t.nextSibling && v !== "") t.data = v;
      else el.textContent = v;
    }
    function setAttr(el, name, value) {
      if (el && (!el.getAttribute || el.getAttribute(name) !== value)) el.setAttribute(name, value);
    }
    function setDisabled(el, off) { if (el && el.disabled !== !!off) el.disabled = !!off; }
    function setValue(el, value) { if (el && el.value !== value) el.value = value; }

    function setSound(b, fromGesture) {
      G.soundOn = b; store.set("sound", b);
      GameAudio.setEnabled(b);
      if (!b) {
        stopBattlePreview();
        if (G.announcer && G.announcer.stop) G.announcer.stop();
        if (G.radio && G.radio.stop) G.radio.stop();
        if (G.radio && G.radio.pack) G.radio.pack.stop();
      }
      // AudioContext creation/resume must stay in the trusted click that turns
      // sound back on (not in a promise or the boot restore below), otherwise
      // iOS/Safari may leave it suspended. Setting the master first also makes
      // createCtx() build the gain graph at the right level immediately.
      if (b && fromGesture) {
        GameAudio.init();
        if (G.musicEnabled) spotify()?.restoreSource?.();
      }
      if (b && G.radio && G.radio.soundOn) G.radio.soundOn();   // the voice packs a muted race entry did not fetch
      // "♪ ON" read as ambiguous — the state of what? The word makes it a
      // labelled state (this is the MASTER gate: engine and SFX too, so
      // SOUND, not MUSIC). index.html's static markup is the other writer
      // and must carry the same strings.
      // The note before SOUND is a CSS mask on #soundbtn::before (css/menus.css),
      // not a text glyph: U+266A is in no bundled font.
      els.soundbtn.textContent = b ? "SOUND ON" : "SOUND OFF";
      Dom.paintPressed(els.soundbtn, b);
      if (!b) { GameAudio.stopMusic(); GameAudio.stopEngine(); GameAudio.stopRain(); }
      else if (G.state === "menu") GameAudio.startMusic(-1);
      // Mid-race SOUND ON (countdown is the race's first seconds). A race that
      // began with SOUND OFF skipped game.js's setVoice/setVenue (BUGS M31).
      // Apply them even under the pause card — resume starts the engine without
      // setVenue (game.js setPaused), so venue/voice must land here.
      else if (G.state === "race" || G.state === "count") {
        if (G.player && G.player.team && GameAudio.setVoice) GameAudio.setVoice(G.player.team.engine);
        if (G.track && G.track.def && GameAudio.setVenue) GameAudio.setVenue(G.track.def);
        // Not under the pause menu: resume starts the engine, and in a friend
        // race the loop keeps driving an engine started here, audibly.
        if (!G.paused) {
          GameAudio.startMusic(G.trackIdx);
          GameAudio.startEngine();
          // The cloud can clear while the road remains wet.
          if (G.viewRainfall() > 0.01) GameAudio.startRain();
        }
      }
      // SOUND is the master, so the panel's music controls follow it.
      syncAudioPanel();
    }
    els.soundbtn.onclick = () => {
      // A context that has not yet run (or only started in this very press) has made no sound:
      // SOUND ON was not true yet, so this press unlocks audio instead of muting it (clean-room
      // fix 46: the first press muted and saved the mute). An engine without context() toggles.
      const c = GameAudio.context ? GameAudio.context() : undefined;
      const silent = c === null || (!!c && !(c.state === "running" && c.currentTime > 0.3));
      if (G.soundOn && silent) { setSound(true, true); return; }
      setSound(!G.soundOn, true);
    };

    // TEAM RADIO — the banner spoken aloud (js/audio/radio-voice.js). Same shape
    // as SOUND EFFECTS above, including the ordering: the master gates it, so
    // asking for it mid-race lifts SOUND rather than leaving a switch that reads
    // ON over silence. OFF by default — the reasons are in radio-voice.js, and
    // the short one is that #announce is already role="status", so a screen
    // reader user hears every card twice if we default this on.
    const mixGain = (key, fallback) => typeof SettingsDefaults !== "undefined" && SettingsDefaults.has(key)
      ? SettingsDefaults.get(key) : fallback;
    const MUSIC_MIX = mixGain("volMusic", 0.7), SFX_MIX = mixGain("volSfx", 0.4), RADIO_MIX = mixGain("volRadio", 0.8);
    function paintMixVolume(el, readout, gain, mix) {
      const percent = Math.round(100 * gain / mix) + "%";
      setValue(el, String(gain * 10));
      setText(readout, percent);
      setAttr(el, "aria-valuetext", percent + " of default mix");
    }
    let radioOn = store.get("radioVoice", false);
    let radioVol = store.get("volRadio");   // the default is the SettingsDefaults row
    // GameAudioMix is lazy: the panel keeps this copy, as the stub does.
    const focusDb = (v) => [0, 4, 8, 12].includes(v) ? v : 0;
    const FOCUS_VALUES = [[0, "STANDARD"], [4, "4 dB"], [8, "8 dB"], [12, "12 dB"]];
    const focusNow = () => {
      const value = !GameAudio._stub && GameAudio.getRadioFocusDb ? GameAudio.getRadioFocusDb() : store.get("radioFocusDb", 0);
      return focusDb(value);
    };
    function restoreFocus() {
      if (GameAudio.setRadioFocusDb) GameAudio.setRadioFocusDb(store.get("radioFocusDb", 0));
    }
    /* The announcer's switch is READ FROM THE MODULE, never mirrored here. It
     * is the one spoken setting a second surface also flips — the flyby editor
     * previews it — and a `let annOn` in this closure would have gone stale the
     * moment it did, which is the exact shape of bug the lighting tuner's
     * "read the live profile back" rule exists to prevent. */
    const annOn = () => !!(G.announcer && G.announcer.enabled && G.announcer.enabled());
    /* THE RACE RADIO (js/race/race-radio.js) — engineer chatter and in-race
     * commentary. Read from the module, like the announcer; the store is the
     * fallback only because this panel is wired at eval, before game.js has
     * created the module (G.raceRadio is still in its TDZ then). */
    const CHAT_VALUES = [["off", "OFF"], ["key", "KEY CALLS"], ["normal", "NORMAL"], ["chatty", "CHATTY"]];
    const COMM_VALUES = [["off", "OFF"], ["tv", "TV CAMERAS"], ["on", "ALWAYS"]];
    // …and the STUB (session-stub.js, until LAZY_RACE_SESSION lands) counts as
    // absent: its setChat/setComm/setSpotter persist nothing, so a row changed
    // before the real module existed was lost, and read back as the defaults.
    const rr = () => { try { const r = G.raceRadio; return r && !r._stub ? r : null; } catch (e) { return null; } };
    const chatNow = () => (rr() ? rr().chat() : store.get("radioChat", "normal"));
    const commNow = () => (rr() ? rr().comm() : store.get("commentary", "tv"));
    const PACK_VALUES = [["rec", "RECORDED"], ["sys", "SYSTEM"]];
    // The language the system voice speaks (RadioVoice.spokenLang); captions follow the UI language, not this.
    // AUTO/ENGLISH only until radio.* lines are translated (#5946, #1607); another stored pick migrates to AUTO.
    const SLANG_VALUES = [["auto", "AUTO"], ["en", "ENGLISH"]];
    const slangNow = () => { const v = String(store.get("spokenLang", "auto")); return SLANG_VALUES.some((x) => x[0] === v) ? v : "auto"; };
    if (store.get("spokenLang", "auto") !== slangNow()) store.set("spokenLang", "auto", { migration: true });
    const packNow = () => (G.radio?.packOn?.() ? "rec" : "sys");
    const recordedFor = (ch) => (G.radio?.recordedOn ? !!G.radio.recordedOn(ch)
      : ch === "announcer" ? !!G.radio?.announcerPackOn?.() : packNow() === "rec");
    const spotNow = () => (store.get("spotter", false) !== false ? "on" : "off");

    const battlePreview = typeof BattleEarcon !== "undefined" ? BattleEarcon.create(GameAudio) : null;
    const battleButtons = [
      [$("as-battle-ahead-closing"), "ahead:closing"], [$("as-battle-ahead-opening"), "ahead:opening"],
      [$("as-battle-behind-closing"), "behind:closing"], [$("as-battle-behind-opening"), "behind:opening"],
    ];
    const battleNow = () => (rr() && rr().battleEarcon ? rr().battleEarcon() : !!store.get("battleEarcon", false));
    function stopBattlePreview() {
      if (battlePreview) battlePreview.stop();
      if (rr() && rr().stopBattleEarcon) rr().stopBattleEarcon();
    }
    function battleNote(text) { const n = $("as-battle-status"); if (n) n.textContent = text; }
    let voicePreview = null;
    let annSample = false;   // #13104 m1: the system-voice announcer TEST is the panel's to stop too
    function stopPanelPreviews() {
      stopBattlePreview();
      // Only while it is still talking: a finished sample owns nothing, and stop() also retires a waiting wrap-up.
      if (annSample) { annSample = false; if (G.announcer?.speaking?.() !== false) G.announcer?.stop?.(); }
      if (voicePreview) {
        const owned = voicePreview; voicePreview = null;
        owned.radio.stopPreviewIfGeneration(owned.generation);
      }
    }
    // BACK changes a page; closing the dialog hides its ancestor. Cover both
    // independently, including browsers without a speech-synthesis instance.
    if (typeof SettingsNav !== "undefined" && SettingsNav.onLeave) SettingsNav.onLeave((id) => {
      if (id === "audio") stopPanelPreviews();
    });
    const battlePanel = $("audioset"), battleSettings = $("pmsettings");
    if (typeof MutationObserver === "function") {
      for (const el of [battlePanel, battleSettings]) if (el) {
        new MutationObserver(() => { if (el.hidden) stopPanelPreviews(); })
          .observe(el, { attributes: true, attributeFilter: ["hidden"] });
      }
    }
    if (battleSettings && battleSettings.addEventListener) {
      battleSettings.addEventListener("close", stopPanelPreviews);
      battleSettings.addEventListener("cancel", stopPanelPreviews);
    }
    function setRadio(b) {
      if (b && !G.soundOn) setSound(true, true);
      radioOn = b; store.set("radioVoice", b);
      if (G.radio) { G.radio.setEnabled(b); if (b) G.radio.unlock(); }   // this click IS the gesture iOS wants
      syncAudioPanel();
    }

    function setMusic(b, fromGesture = true) {
      // The master gates both buses and its only button lives on the title
      // screen, so asking for music mid-race has to lift it — otherwise the
      // switch reads ON and nothing plays.
      // During boot, MUSIC ON is only the saved state of that bus; it must not
      // override a separately saved master SOUND OFF. A real user click still
      // lifts the master and unlocks WebAudio synchronously.
      if (b && !G.soundOn && fromGesture) { setSound(true, true); }
      G.musicEnabled = b; store.set("music", b);
      GameAudio.setMusicEnabled(b);
      if (b && fromGesture) spotify()?.restoreSource?.();
      syncAudioPanel();
    }

    let musicVol = GameAudio.setMusicVolume(store.get("volMusic"));
    let sfxVol = GameAudio.setSfxVolume(store.get("volSfx"));
    let sfxOn = store.get("sfx", true);
    GameAudio.setSfxEnabled(sfxOn);
    // MENU SOUNDS: the button blips only (uiTick/uiSelect/uiReject). Under the
    // SFX switch, not beside it — SFX OFF silences menus too.
    let menuSfxOn = store.get("menuSfx", true) !== false;
    GameAudio.setUiEnabled(menuSfxOn);
    let mixOtherOn = store.get("mixOtherApps", false) === true;
    if (typeof AudioSessionPolicy !== "undefined" && AudioSessionPolicy.setMixWithOtherApps) {
      AudioSessionPolicy.setMixWithOtherApps(mixOtherOn);
    }
    function pushAudioSession() {
      const sp = spotify();
      if (sp && sp.syncAudioSession) sp.syncAudioSession();
      else if (typeof AudioSessionPolicy !== "undefined" && AudioSessionPolicy.syncTo) {
        AudioSessionPolicy.syncTo(GameAudio, false);
      }
    }
    // Restored here with the other levels rather than inside the engine: the
    // engine owns the chain, the panel owns the persistence, and radioSting is
    // reachable from showAnnounce before this panel is ever opened.
    GameAudio.setRadioFx(store.get("radioFx", 1));
    if (GameAudio.setRadioPreset) GameAudio.setRadioPreset(store.get("radioPreset", "modern"));

    function setSfx(b) {
      if (b && !G.soundOn) { setSound(true, true); }
      sfxOn = b; store.set("sfx", b);
      GameAudio.setSfxEnabled(b);
      syncAudioPanel();
    }

    /* MUSIC SOURCE — ALL / DEFAULT / MY TRACKS pick which part of the local
       library plays; SPOTIFY hands the music role to js/audio/spotify.js. It is
       a four-way choice rather than a Spotify on/off switch because "my
       uploads only" and "the shipped songs only" are both things people
       actually want. */
    let musicSrc = store.get("musicSource", "all");

    const spotify = () => typeof SpotifyMusic !== "undefined" ? SpotifyMusic : null;

    function setMusicSrc(v) {
      const sp = spotify();
      if (v === "spotify") {
        if (!sp?.connected()) { syncAudioPanel(); return; }   // not connected: ignore, the note says why
        musicSrc = "spotify";
        store.set("musicSource", musicSrc);
        sp.useAsMusic(true);
        syncAudioPanel();
        return;
      }
      sp?.useAsMusic?.(false);
      const applied = GameAudio.setMusicSource(v);
      musicSrc = applied;                        // refused (nothing in that set) -> keep the old one
      store.set("musicSource", musicSrc);
      syncAudioPanel();
    }

    function paintAudioFolds() {
      const SRC_FOLD = { all: "ALL", builtin: "DEFAULT", user: "MY TRACKS", spotify: "SPOTIFY" };
      // A bus that is ON under a shut master is MUTED, not ON (#5584): the closed fold is all a phone shows.
      const bus = (on) => (!on ? ["off", "OFF"] : G.soundOn ? ["on", "ON"] : ["off", "MUTED"]);
      Dom.paintFold($("as-music-sum"), [
        ["k", "MUSIC"],
        bus(G.musicEnabled),
        ["val", SRC_FOLD[srcOn()] || "ALL"],
      ]);
      Dom.paintFold($("as-sound-sum"), [
        ["k", "SOUND"],
        bus(sfxOn),
      ]);
      const label = (list, v) => (list.find((r) => r[0] === v) || [, ""])[1];
      Dom.paintFold($("as-radio-sum"), [
        ["k", "TEAM RADIO"],
        bus(radioOn),
        ["val", label(CHAT_VALUES, chatNow())],
        [spotNow() === "on" ? "on" : "off", "SPOTTER " + (spotNow() === "on" ? "ON" : "OFF")],   // it speaks with the radio OFF: never hide its state
      ]);
      Dom.paintFold($("as-ann-sum"), [
        ["k", "ANNOUNCER"],
        bus(annOn()),
        ["val", label(COMM_VALUES, commNow())],
      ]);
      const gaProf = typeof GameAudioSignal !== "undefined" && GameAudioSignal.audio ? GameAudioSignal.audio() : null;
      const prof = (gaProf && gaProf.profile) ? gaProf.profile() : "team";
      Dom.paintFold($("as-engine-sum"), [
        ["k", "ENGINE TONE"],
        ["val", (prof || "team").toUpperCase()],
      ]);
      const gaCounts = typeof GameAudioSignal !== "undefined" && GameAudioSignal.audio ? GameAudioSignal.audio() : null;
      const counts = (gaCounts && gaCounts.sourceCounts)
        ? gaCounts.sourceCounts() : { user: 0 };
      const n = counts.user || 0;
      Dom.paintFold($("as-tracks-sum"), n
        ? [["k", "YOUR TRACKS"], ["val", String(n)]]
        : [["k", "YOUR TRACKS"]]);
      let spKind = "off", spWord = "OFF";
      const st = spotify()?.status().state;
      if (st === "connected") { spKind = "on"; spWord = "ON"; }
      else if (st === "configured" || st === "connecting") { spKind = "val"; spWord = st === "connecting" ? "CONNECTING" : "SAVED"; }
      else if (st === "error") { spKind = "off"; spWord = "ERR"; }
      Dom.paintFold($("as-sp-sum"), [["k", "SPOTIFY"], [spKind, spWord]]);
    }

    // SOURCE is a setting row (js/ui/setting-row.js): MY TRACKS and SPOTIFY
    // are shown but unpickable until there is something behind them.
    const SRC_VALUES = [["all", "ALL"], ["builtin", "DEFAULT"], ["user", "MY TRACKS"], ["spotify", "SPOTIFY"]];
    const ONOFF = [["on", "ON"], ["off", "OFF"]];
    const MASTER_HINT = "Master sound is off — MASTER SOUND ON, at the top of this page, turns it on.";
    function srcOn() {
      if (spotify()?.sourceActive()) return "spotify";
      const gaSrc = typeof GameAudioSignal !== "undefined" && GameAudioSignal.audio ? GameAudioSignal.audio() : null;
      return gaSrc && gaSrc.musicSource ? gaSrc.musicSource() : musicSrc;
    }
    function syncMusicSrcRow(paint = true) {
      const counts = GameAudio.sourceCounts ? GameAudio.sourceCounts() : { builtin: 0, user: 0 };
      const spot = spotify()?.connected();
      const on = srcOn();
      SettingRow.paint($("as-src"), on, SRC_VALUES);
      SettingRow.optionDisabled($("as-src"), "user", counts.user === 0);
      SettingRow.optionDisabled($("as-src"), "spotify", !spot);
      const note = $("as-src-note");
      if (note) {
        // The SELECTED source first: with DEFAULT lit and nothing uploaded the
        // note must describe DEFAULT, not the disabled MY TRACKS button.
        setText(note, on === "spotify"
            ? "Spotify is driving the music. The controls above drive it too."
          : on === "user" && !counts.user ? "Add a track or choose another music source."
          : on === "user" ? "Playing your " + counts.user + " uploaded track" + (counts.user === 1 ? "" : "s") + " only."
          : on === "builtin" ? "Playing the " + counts.builtin + " shipped tracks only."
          : counts.user === 0
            ? "Playing the " + counts.builtin + " shipped tracks. Add your own under YOUR TRACKS to use MY TRACKS."
          : "Playing everything: " + counts.builtin + " shipped + " + counts.user + " of yours.");
      }
      if (paint) paintAudioFolds();
    }

    // Every track failed to load (an installed app offline streams nothing: sw.js leaves music Range requests to
    // the network): no track is playing, so the card must not name one (#5584). One reading for the card and PLAY.
    function musicStalledFlag() { return !!(G.musicEnabled && G.soundOn && GameAudio.musicStalled && GameAudio.musicStalled()); }
    // A whole playlist dead vs the phone paused the stream: both set musicStalled on the engine,
    // but only the former drops the track id (#14649).
    function musicListStalled() {
      return musicStalledFlag() && !(GameAudio.currentTrackId && GameAudio.currentTrackId());
    }
    function musicStreamPaused() {
      return musicStalledFlag() && !!(GameAudio.currentTrackId && GameAudio.currentTrackId());
    }

    // Keep the pause menu in charge of its own shortcuts and focus order.
    let pauseShortcut = null;
    const pauseDefaultFocus = () => window.Screens?.row?.("pausemenu")?.focus;
    function openPausePlayer(sp, origin) {
      if (!sp?.connected?.() || $("pausemenu")?.hidden !== false) return;
      sp.openPanel?.(true, origin, () => {
        if ($("pausemenu")?.hidden !== false) return;
        const defaultFocus = pauseDefaultFocus();
        const fallback = pauseShortcut && !pauseShortcut.hidden ? pauseShortcut
          : $("pausemenu").querySelector(defaultFocus ? "#" + defaultFocus : "button");
        (origin.getAttribute("role") === "button" && origin.getClientRects?.().length ? origin : fallback)?.focus?.();
      });
    }
    function syncPauseShortcut() {
      const connected = !!spotify()?.connected?.();
      if (connected && !pauseShortcut) {
        const tray = $("pm-quick-doors"), help = $("pm-howto");
        if (!tray || help?.parentNode !== tray) return;
        pauseShortcut = document.createElement("button");
        pauseShortcut.id = "pm-spotify";
        pauseShortcut.type = "button";
        pauseShortcut.textContent = "SPOTIFY";
        pauseShortcut.setAttribute("aria-haspopup", "dialog");
        pauseShortcut.setAttribute("aria-controls", "spotifypanel");
        pauseShortcut.onclick = () => openPausePlayer(spotify(), pauseShortcut);
        tray.insertBefore(pauseShortcut, help);
      }
      if (!pauseShortcut) return;
      // #13104 m2: hiding the focused shortcut would drop focus to <body>; hand it to the menu first.
      if (!connected && document.activeElement === pauseShortcut) {
        // Resolve the row's id inside #pausemenu (a literal-id root), the same lookup openPausePlayer uses.
        const defaultFocus = pauseDefaultFocus();
        ((defaultFocus && $("pausemenu")?.querySelector("#" + defaultFocus)) || $("pm-howto"))?.focus?.();
      }
      pauseShortcut.hidden = !connected;
    }
    function pausePlayer() {
      const sp = spotify();
      return G.musicEnabled && G.soundOn && sp?.sourceActive() && sp.connected?.() && sp.openPanel ? sp : null;
    }
    function syncNowPlaying(pauseOnly = false) {
      const source = srcOn();
      const stalled = source !== "spotify" && musicListStalled();
      const empty = G.musicEnabled && G.soundOn && source === "user" && GameAudio.sourceCounts?.()?.user === 0;
      const musicLive = G.musicEnabled && G.soundOn && !stalled && !empty;
      // Spotify can pause on the phone while the game's music switch stays on.
      const playerState = source === "spotify" ? spotify()?.status?.() : null;
      const playing = musicLive && !playerState?.paused && !musicStreamPaused();
      const blocked = playerState?.restrictions || {};
      // The master gate is what silences music when SOUND is off, and the MUSIC
      // switch still reads ON then — so the readout names the gate that is
      // actually shut instead of contradicting the switch beside it. The title
      // line ellipsises (css/tuner.css .as-now-title), so the way out goes on
      // the caption under it, which wraps.
      const nowText = musicLive ? (GameAudio.trackName() || "—")
        : empty ? "No uploaded tracks"
        : stalled ? (typeof navigator !== "undefined" && navigator.onLine === false ? "Music needs a connection" : "Music could not load")
        : G.soundOn ? "Music off" : "Sound off";
      // Same words as the SOURCE row (ALL / DEFAULT / MY TRACKS / SPOTIFY):
      // the caption said "Built-in" for the value labelled DEFAULT.
      const SRC_LABEL = { all: "All music", builtin: "Default", user: "My tracks", spotify: "Spotify" };
      // srcOn(), not the panel's own `musicSrc`: when Spotify drives the
      // soundtrack the live source is spotify while this closure's copy still
      // reads whatever local set was picked before, so NOW PLAYING said "All
      // music" over a Spotify track. The SOURCE row beside it already paints
      // from the live value — this line was the one that did not.
      const srcText = musicLive ? (SRC_LABEL[source] || "") : G.soundOn ? "" : "Master sound is off — \u25b6 turns it on";
      // Two copies of the NOW PLAYING card: the MUSIC page's (as-*) and the
      // pause menu's (pm-*), shown while MUSIC is on (#5543). With the master off
      // it reads "Sound off" and its play button lifts the master: the phone
      // card has no other audio control. Paused from the card, it stays up
      // until the menu closes, so the same button brings the music back.
      for (const p of (pauseOnly ? ["pm"] : ["as", "pm"])) {
        const now = $(p + "-now"), src = $(p + "-now-src"), play = $(p + "-play");
        if (!now || !play) continue;
        setText(now, nowText);
        if (now.title !== nowText) now.title = nowText;
        if (p === "pm") {
          if (pausePlayer()) {
            setAttr(now, "role", "button");
            setAttr(now, "tabindex", "0");
            setAttr(now, "aria-haspopup", "dialog");
            setAttr(now, "aria-controls", "spotifypanel");
            setAttr(now, "aria-label", nowText + " — Open Spotify player");
          } else if (now.getAttribute?.("role") === "button") {
            for (const name of ["role", "tabindex", "aria-haspopup", "aria-controls", "aria-label"]) now.removeAttribute(name);
          }
        }
        setText(src, musicLive && playerState?.deviceName ? srcText + " · " + playerState.deviceName : srcText);
        setText(play, playing ? "\u275a\u275a" : "\u25b6");
        setAttr(play, "aria-label", playing ? "Pause music" : G.soundOn ? "Play music" : "Turn sound on and play music");
        setDisabled(p === "pm" ? $("pm-prev") : $("as-prev"), !musicLive || !!blocked.skipping_prev);
        setDisabled(p === "pm" ? $("pm-skip") : $("as-skip"), !musicLive || !!blocked.skipping_next);
        setDisabled(play, empty || (musicLive && !!(playing ? blocked.pausing : blocked.resuming)));
      }
      const pmCard = $("pm-now-card"), pm = $("pausemenu");
      const show = G.musicEnabled || !!(pmCard && pm && !pmCard.hidden && !pm.hidden);
      if (pmCard && pmCard.hidden === show) pmCard.hidden = !show;
    }

    /* A greyed group says why (#15783): MASTER SOUND off, or the group's own
       switch. Reads only; the shortcut moves focus and never unmutes. */
    const gates = new Map();
    function paintGate(row, on, offText, keptText, ...controls) {
      const rowId = row?.id, host = row && row.parentNode;
      if (!host?.insertBefore || !document.createElement) return;
      let gate = gates.get(rowId);
      if (!gate) {
        const box = document.createElement("div"); box.id = rowId + "-why";
        const p = document.createElement("p"); p.id = rowId + "-why-text"; p.className = "as-note";
        const go = document.createElement("button"); go.id = rowId + "-why-go"; go.type = "button"; go.className = "sel-chip";
        go.textContent = "GO TO MASTER SOUND";
        go.style.width = "fit-content"; go.style.marginBottom = "8px";
        go.onclick = () => $("as-master")?.querySelector?.("[data-setting-cycle],select")?.focus();
        box.append(p, go);
        host.insertBefore(box, row.nextSibling);
        gates.set(rowId, gate = { box, p, go });
      }
      const why = !G.soundOn ? "Muted: MASTER SOUND is OFF. " + keptText : on ? "" : offText;
      gate.box.hidden = !why;
      setText(gate.p, why);
      gate.go.hidden = !!G.soundOn;
      for (const c of controls) {
        if (why) setAttr(c, "aria-describedby", rowId + "-why-text");
        else c?.removeAttribute?.("aria-describedby");
      }
    }

    function syncAudioPanel() {
      const musicLive = G.musicEnabled && G.soundOn;
      const sfxLive = sfxOn && G.soundOn;
      SettingRow.paint($("as-music"), G.musicEnabled ? "on" : "off", ONOFF);
      SettingRow.paint($("as-sound"), sfxOn ? "on" : "off", ONOFF);
      SettingRow.paint($("as-ui"), menuSfxOn ? "on" : "off", ONOFF);
      SettingRow.disable($("as-ui"), !sfxLive);
      paintGate($("as-music"), G.musicEnabled, "MUSIC is OFF, so MUSIC VOLUME cannot change.",
        "MUSIC stays " + (G.musicEnabled ? "ON" : "OFF") + " and its volume is kept.", $("as-mvol"));
      paintGate($("as-sound"), sfxOn, "SOUND EFFECTS is OFF, so EFFECTS VOLUME and MENU SOUNDS cannot change.",
        "SOUND EFFECTS stays " + (sfxOn ? "ON" : "OFF") + " and its volume is kept.", $("as-svol"), $("as-ui-sel"));
      SettingRow.paint($("as-mix"), mixOtherOn ? "on" : "off", ONOFF);
      const mixHint = $("as-mix-hint");
      if (mixHint) mixHint.hidden = !mixOtherOn;
      setDisabled($("as-mvol"), !musicLive);
      setDisabled($("as-svol"), !sfxLive);
      $("as-mvol").closest(".tune-row").classList.toggle("tune-off", !musicLive);
      $("as-svol").closest(".tune-row").classList.toggle("tune-off", !sfxLive);
      paintMixVolume($("as-mvol"), $("as-mvol-v"), musicVol, MUSIC_MIX);
      paintMixVolume($("as-svol"), $("as-svol-v"), sfxVol, SFX_MIX);
      // The radio row explains WHICH of the three reasons it is unusable for,
      // because "greyed out" with no sentence is the worst version of this.
      const radioReady = !!(G.radio && G.radio.available());
      const radioLive = radioOn && G.soundOn && radioReady;
      SettingRow.paint($("as-radio"), radioOn ? "on" : "off", ONOFF);
      SettingRow.disable($("as-radio"), !radioReady);
      setDisabled($("as-rvol"), !G.soundOn);
      $("as-rvol").closest(".tune-row").classList.toggle("tune-off", !G.soundOn);
      paintMixVolume($("as-rvol"), $("as-rvol-v"), radioVol, RADIO_MIX);
      // SFX, not voice: it rides the sfx bus, so it follows the SFX switch and
      // has nothing to do with whether a voice is installed.
      const fx = GameAudio.radioFxLevel();
      setDisabled($("as-rfx"), !(sfxOn && G.soundOn));
      $("as-rfx").closest(".tune-row").classList.toggle("tune-off", !(sfxOn && G.soundOn));
      $("as-rfx").value = String(Math.round(fx * 10));
      setText($("as-rfx-v"), String(Math.round(fx * 10)));
      // Auditioning is independent of automatic speech: TEST and voice volume
      // remain usable when TEAM RADIO is off, for the announcer and spotter too. Built here rather than
      // at wire time because getVoices() is empty on Chrome's first read and
      // fills in later — opening the panel is when we know what is installed.
      buildVoiceRows();
      // CAPABILITY, not existence. $() here answers from a DOM that is a STUB in
      // the node suites — tests/unit/async-lifecycle.test.mjs hands back a
      // truthy element with only the handful of members the audio path needed
      // before this row existed. `if (vh)` passed and vh.querySelectorAll threw,
      // taking three unrelated audio-boot tests down with it and failing the
      // deploy. Ask for what is about to be called.
      const vh = $("as-voices");
      if (vh && vh.classList) vh.classList.toggle("tune-off", !(G.soundOn && radioReady));
      if (vh && typeof vh.querySelectorAll === "function") {
        for (const el of vh.querySelectorAll("select,input,button")) setDisabled(el, !(G.soundOn && radioReady) || (packNow() === "rec" && el.tagName === "INPUT" && !el.id.endsWith("-level")));
      }
      // WHY IT IS SILENT, IN A SENTENCE THE PLAYER CAN READ.
      //
      // The three lines below cover the reasons that are knowable before a
      // single line is attempted. They were the whole note, and they are not
      // enough: a device can pass all three and still never voice anything,
      // because a speech engine that refuses a speak() does so SILENTLY — no
      // error, no event, nothing logged. That is what an iOS engine that was
      // never primed by a user gesture looks like, and three attempts to fix it
      // from the outside all landed blind for want of this sentence.
      //
      // debug().asked vs .started is the whole diagnosis. asked 0 means WE
      // refused and `last.reason` says why; asked without started means the
      // PLATFORM swallowed them, and the way back is the toggle, because
      // tapping it is a user gesture and unlock() rides on it.
      const rnote = $("as-radio-note");
      const dbg = (G.radio && G.radio.debug && G.radio.debug()) || null;
      const REASON = {
        off: "TEAM RADIO is off.",
        "master-off": "Master sound is off.",
        "no-api": "This browser has no speech synthesiser.",
        "not-racing": "Nothing is read aloud outside a race — that is on purpose.",
        empty: "That card had nothing speakable on it.",
        "too-long": "The last line was too long for the time its card was up.",
        "not-recorded": "That line has words no recorded voice has yet, so it stayed written.",
        "pack-loading": "The recorded voice was still downloading.",
      };
      if (rnote) {
        let note = !radioReady ? "This browser has no speech voices, so the radio stays written."
          : !G.soundOn ? MASTER_HINT
          : "Race control, your engineer and the coach read their messages aloud. The cards are unchanged.";
        if (radioLive && dbg) {
          if (dbg.asked > 0 && dbg.started === 0) {
            note = "This device accepted " + dbg.asked + " radio line" + (dbg.asked === 1 ? "" : "s") +
              " and played none. Tap TEAM RADIO off and on — that tap is what lets the voice start.";
          } else if (dbg.started > 0) {
            note = "Spoken " + dbg.started + " line" + (dbg.started === 1 ? "" : "s") + " so far. " + note;
          } else if (dbg.last && dbg.last.reason && dbg.last.reason !== "spoke" && REASON[dbg.last.reason]) {
            note = "Last card was not read aloud: " + REASON[dbg.last.reason];
          }
        }
        // A platform whose speech engine stalls the page (measured per call in
        // js/audio/radio-voice.js): say so, and name the setting that avoids it.
        if (radioLive && dbg && dbg.synth && dbg.synth.slow > 0) {
          note += " This browser's speech engine held the game up (worst " + Math.round(dbg.synth.maxMs) +
            " ms). The RECORDED race voice source uses local recordings.";
        }
        setText(rnote, note);
      }
      // THE ANNOUNCER, on the same three-part gate and for the same reason: a
      // greyed row with no sentence is the worst version of this.
      const annReady = !!(G.announcer && G.announcer.available());
      const annLive = G.soundOn && annReady;
      SettingRow.paint($("as-ann"), annOn() ? "on" : "off", ONOFF);
      SettingRow.disable($("as-ann"), !annReady);
      const ah = $("as-ann-voice");
      if (ah && ah.classList) ah.classList.toggle("tune-off", !annLive);
      if (ah && typeof ah.querySelectorAll === "function") {
        for (const el of ah.querySelectorAll("select,input,button")) setDisabled(el, !annLive || (recordedFor("announcer") && el.tagName === "INPUT" && !el.id.endsWith("-level")));
      }
      SettingRow.paint($("as-chat"), chatNow(), CHAT_VALUES);
      SettingRow.paint($("as-comm"), commNow(), COMM_VALUES);
      SettingRow.paint($("as-rpack"), packNow(), PACK_VALUES);
      SettingRow.paint($("as-slang"), slangNow(), SLANG_VALUES);
      if (GameAudio.radioPresets) SettingRow.paint($("as-rpreset"), GameAudio.radioPreset(), GameAudio.radioPresets());
      SettingRow.paint($("as-spot"), spotNow(), ONOFF);
      SettingRow.paint($("as-focus"), focusNow(), FOCUS_VALUES);
      SettingRow.paint($("as-battle"), battleNow() ? "on" : "off", ONOFF);
      const battleStatus = $("as-battle-status");
      if (battleStatus && battleNow() && battleStatus.textContent === "Battle tones are off. RADIO CHECK gives the usual status.") {
        battleStatus.textContent = "Battle tones are on. Learn the four samples below; RADIO CHECK requests one on a quiet straight.";
      }
      for (const [button] of battleButtons) setDisabled(button, !battleNow() || !G.soundOn);
      const cnote = $("as-chat-note");
      if (cnote) {
        const c = chatNow();
        setText(cnote, c === "off" ? "The engineer only talks tyres and pit stops."
          : c === "key" ? "Flags, places won and lost, the last lap and the result — nothing else."
          : c === "chatty" ? "Everything: gaps every lap, pace, battery, who is closing and how fast."
          : "Places, gaps when a fight is on, laps to go, flags and the result. RADIO CHECK (see Controls) asks for the gaps.");
      }
      const anote = $("as-ann-note");
      setText(anote, !annReady ? "This browser has no speech voices, so the loading card stays written."
        : !G.soundOn ? MASTER_HINT
        : recordedFor("announcer") ? "The introduction and race commentary use your recorded announcer. Unrecorded story details stay on the loading card."
        : "The introduction and race commentary use your system voice; network-only voices are used during the introduction. VOICE VOLUME sets the level.");
      SettingRow.paint($("as-master"), G.soundOn ? "on" : "off", ONOFF);
      syncNowPlaying();
      if (typeof MusicLib !== "undefined" && MusicLib.refresh) MusicLib.refresh();
      syncMusicSrcRow(false);   // #13104 m3: one fold paint per sync, below
      syncTonePanel(false);
      paintAudioFolds();
    }

    $("pm-audio").addEventListener("click", () => { syncAudioPanel(); });
    /* Short viewports hide the audio scroller's scrollbar (css/settings.css) and
     * settings-tabs.js resets scrollTop when MUSIC opens, so a <details> fold
     * can expand with its body still below the visible pane — it looks like
     * nothing happened. Bring opened folds back into view; refresh ScrollFade
     * when the fade chrome wraps this pane. */
    function audioMotionReduced() {
      try {
        if (typeof window !== "undefined" && window.matchMedia &&
            window.matchMedia("(prefers-reduced-motion: reduce)").matches) return true;
        const d = typeof document !== "undefined" && document.documentElement &&
          document.documentElement.dataset;
        return !!(d && d.motion === "reduce");
      } catch (e) { return false; }
    }
    function scrollOpenedAudioFold(det) {
      if (!det || !det.open) return;
      const behavior = audioMotionReduced() ? "auto" : "smooth";
      const opts = { block: "nearest", inline: "nearest", behavior };
      let target = null;
      for (let i = 0; i < det.children.length; i++) {
        const ch = det.children[i];
        if (ch && ch.tagName !== "SUMMARY") { target = ch; break; }
      }
      if (!target) {
        if (det.querySelector) target = det.querySelector("summary");
        if (!target) target = det;
      }
      if (target && target.scrollIntoView) target.scrollIntoView(opts);
      if (typeof ScrollFade !== "undefined" && ScrollFade.refresh) ScrollFade.refresh();
    }
    const audioInner = $("audioset-inner");
    if (audioInner && audioInner.addEventListener) {
      // toggle does not bubble, so a listener on the parent only runs during
      // capture. Without it an opened fold stays below the pane.
      audioInner.addEventListener("toggle", (ev) => {
        const det = ev.target;
        if (!det || det.tagName !== "DETAILS" || !det.open) return;
        if (audioInner.contains && !audioInner.contains(det)) return;
        scrollOpenedAudioFold(det);
      }, true);
    }
    syncPauseShortcut();
    // Spotify state and the local soundtrack (apex:music-change) both repaint
    // NOW PLAYING and the pause shortcut.
    function musicChanged() {
      syncPauseShortcut();
      syncNowPlaying();
      if (!$("audioset").hidden) syncMusicSrcRow();
    }
    spotify()?.onChange?.(musicChanged);
    if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("apex:music-change", musicChanged);
    SettingRow.wire("as-src", { values: SRC_VALUES, read: srcOn,
      write: (v) => { setMusicSrc(v); if (G.soundOn) GameAudio.uiTick(); } });
    $("as-sp-open").onclick = () => spotify()?.openPanel?.();
    /* MASTER SOUND (#5584). The master's only control was #soundbtn on the title
       screen, and a row already reading ON cannot lift it (a stepper never
       writes an unchanged value): with SOUND off and MUSIC on, this page had no
       way to make a sound. Built here, not in index.html: the row is this
       panel's, and it sits above the folds so it is on screen when MUSIC opens. */
    const masterHost = $("audioset-inner");
    if (masterHost && masterHost.insertBefore && SettingRow.build && typeof document !== "undefined" && document.createElement) {
      masterHost.insertBefore(SettingRow.build("as-master", "MASTER SOUND").row, masterHost.firstChild || null);
    }
    SettingRow.wire("as-master", { values: ONOFF, read: () => (G.soundOn ? "on" : "off"),
      write: (v) => { if (v === "on") { setSound(true, true); GameAudio.uiTick(); } else { GameAudio.uiTick(); setSound(false, true); } } });
    SettingRow.wire("as-music", { values: ONOFF, read: () => (G.musicEnabled ? "on" : "off"),
      write: (v) => { setMusic(v === "on"); if (G.soundOn) GameAudio.uiTick(); } });
    // ON enables before the tick so the tick has a context to play in; OFF
    // ticks first, while the bus is still open.
    SettingRow.wire("as-radio", { values: ONOFF, read: () => (radioOn ? "on" : "off"),
      write: (v) => { if (v === "on") { setRadio(true); GameAudio.uiTick(); } else { GameAudio.uiTick(); setRadio(false); } } });
    SettingRow.wire("as-chat", { values: CHAT_VALUES, read: chatNow,
      write: (v) => { if (rr()) rr().setChat(v); else store.set("radioChat", v); GameAudio.uiTick(); syncAudioPanel(); } });
    // Built here, not in index.html: the shell's node count is a shrink-only ratchet.
    const rpreset = $("as-rpreset");
    if (rpreset && rpreset.parentNode && !$("as-slang")) {
      // English source text and default, so dom-apply never snapshots a translation as the default (#12436 M3).
      const built = SettingRow.build("as-slang", "SPOKEN LANGUAGE", SLANG_VALUES);
      built.label.setAttribute("data-i18n", "settings.spokenLang");
      built.label.setAttribute("data-i18n-default", "SPOKEN LANGUAGE");
      if (typeof I18n !== "undefined") built.label.textContent = I18n.t("settings.spokenLang", null, "SPOKEN LANGUAGE");
      rpreset.parentNode.insertBefore(built.row, rpreset.nextSibling);
    }
    SettingRow.wire("as-slang", { values: SLANG_VALUES, read: slangNow,
      write: (v) => { store.set("spokenLang", v); GameAudio.uiTick(); syncAudioPanel(); } });
    SettingRow.wire("as-rpack", { values: PACK_VALUES, read: packNow,
      write: (v) => { if (G.radio && G.radio.setPackOn) G.radio.setPackOn(v === "rec"); store.set("radioPack", v === "rec"); GameAudio.uiTick(); syncAudioPanel(); } });
    if (GameAudio.radioPresets) SettingRow.wire("as-rpreset", { values: GameAudio.radioPresets(), read: () => GameAudio.radioPreset(),
      write: (v) => { store.set("radioPreset", GameAudio.setRadioPreset(v)); syncAudioPanel(); preview("radio"); } });
    SettingRow.wire("as-spot", { values: ONOFF, read: spotNow,
      write: (v) => { if (rr()) rr().setSpotter(v === "on"); else store.set("spotter", v === "on"); GameAudio.uiTick(); syncAudioPanel(); } });
    SettingRow.wire("as-battle", { values: ONOFF, read: () => (battleNow() ? "on" : "off"),
      write: (v) => {
        const on = v === "on";
        stopBattlePreview();
        if (on && !G.soundOn) setSound(true, true);
        else if (on) GameAudio.init();
        if (rr() && rr().setBattleEarcon) rr().setBattleEarcon(on);
        else store.set("battleEarcon", on);
        if (on && battlePreview) battlePreview.prepare();
        battleNote(on ? "Use the four samples to learn the tones. RADIO CHECK requests one during a quiet straight." : "Battle tones are off. RADIO CHECK gives the usual status.");
        syncAudioPanel();
      } });
    for (const [button, key] of battleButtons) {
      if (button) button.onclick = () => {
        // Audition never lifts a mute or turns the setting on, and never queues
        // a sound after decoding. A cold first click prepares; the next plays.
        const watching = typeof RealRace !== "undefined" && RealRace.status && RealRace.status().watch;
        const p = G.player;
        const raceUnsafe = G.state === "race" && ((G.cautionLevel && G.cautionLevel() !== 0)
          || (p && ((p.brakeDemand || 0) > 0.15 || Math.abs(p.lateralAccel || 0) > PhysicsConsts.LAT_REF * 0.5)));
        if (!battleNow() || !G.soundOn || !battlePreview || watching || raceUnsafe
            || (G.state !== "menu" && !G.paused)
            || (rr() && rr().trafficBusy && rr().trafficBusy())
            || (G.radio && G.radio.busy && G.radio.busy())
            || (G.announcer && G.announcer.speaking && G.announcer.speaking())
            || (GameAudio.radioVoicesLive && GameAudio.radioVoicesLive() > 0)) {
          battleNote("Samples wait until sound is on and the radio is quiet, in a menu or pause."); return;
        }
        GameAudio.init();
        if (!battlePreview.ready()) {
          battlePreview.prepare(); battleNote("Preparing the tones. Press the sample again in a moment."); return;
        }
        const volume = 0.3 * Math.max(0, Math.min(1, +store.get("volRadio") || 0));
        if (battlePreview.play(key, volume)) battleNote(key.replace(":", " ") + ".");
        else battleNote("The sample could not play. Check sound and voice volume.");
      };
    }
    SettingRow.wire("as-focus", { values: FOCUS_VALUES, read: focusNow,
      write: (v) => {
        const value = focusDb(+v);
        store.set("radioFocusDb", value);   // store first: a lazy stub must not lose this choice
        if (GameAudio.setRadioFocusDb) GameAudio.setRadioFocusDb(value);
        syncAudioPanel();
      } });
    SettingRow.wire("as-comm", { values: COMM_VALUES, read: commNow,
      write: (v) => { if (rr()) rr().setComm(v); else store.set("commentary", v); GameAudio.uiTick(); syncAudioPanel(); } });
    // THE PRE-RACE ANNOUNCER (js/audio/announcer.js). Same shape, same master
    // lift — but its own switch, because it speaks on the loading screen and
    // the radio speaks in the race, and a player who wants one rarely wants
    // both. The module owns the stored value; this row only asks it.
    SettingRow.wire("as-ann", { values: ONOFF, read: () => (annOn() ? "on" : "off"),
      write: (v) => {
        const want = v === "on";
        if (want && !G.soundOn) setSound(true, true);
        if (G.announcer && G.announcer.setEnabled) G.announcer.setEnabled(want);
        GameAudio.uiTick();
        syncAudioPanel();
      } });
    /* THE PER-CHANNEL VOICE ROWS, built rather than written into the shell: the
     * voice list is the machine's installed voices, so the <option>s cannot be
     * static markup. Three groups, one per speaker in RadioVoice.SPEAKERS.
     *
     * Built ONCE and then only re-synced. getVoices() is famously empty on the
     * first read in Chrome and fills in later, so the rebuild is driven by the
     * voice list actually changing — not by a timer, and not by a re-open that
     * would throw away a half-made selection. */
    const VOICE_CHANNELS = [
      ["control", "RACE CONTROL", "Penalties, warnings and flags. Any of the six recorded voices."],
      ["coach", "COACH", "Practice drills and driving advice, through a clean headset. Any of the six recorded voices."],
      ["radio", "TEAM RADIO", "Your engineer and spotter share this voice — any of the six recorded voices. TEST plays a race call."],
    ];
    /* THE ANNOUNCER'S ROW IS THE SAME ROW, IN A DIFFERENT SECTION. It is a
     * RadioVoice channel (js/audio/radio-voice.js TONE) so it gets a voice, a
     * pitch and a rate for free — but it is NOT gated on the TEAM RADIO switch,
     * so it cannot live under that switch's heading where every other control
     * greys out with it. Its own <details>, its own host, one shared builder. */
    const ANN_CHANNEL = ["announcer", "ANNOUNCER",
      "A recorded voice — any of the six — introduces the circuit and commentates during the race. A system voice changes the pre-race welcome; race commentary follows RACE VOICE SOURCE. TEST plays the welcome."];
    let voiceRowsFor = null;   // the voice-list length the rows were built against

    function voiceRow(ch, label, blurb) {
      const wrap = document.createElement("div");
      wrap.className = "as-voice";
      // PER CHANNEL: the announcer's list includes network voices, the three
      // race channels' does not (RadioVoice.REMOTE_OK). Passing the channel is
      // what stops this <select> offering the radio a voice it must not use —
      // and what stops it hiding the good ones from the announcer.
      const list = (G.radio && G.radio.voiceList && G.radio.voiceList(ch)) || [];
      const tune = (G.radio && G.radio.tuneFor && G.radio.tuneFor(ch)) || { pitch: 1, rate: 1, name: "" };

      const head = document.createElement("div");
      head.className = "set-row";
      const name = document.createElement("span");
      name.className = "tune-label"; name.id = "as-v-" + ch + "-label"; name.textContent = label;
      const sel = document.createElement("select");
      sel.id = "as-v-" + ch;
      sel.setAttribute("aria-labelledby", name.id);
      // SYSTEM DEFAULT is a real choice, not a placeholder: where getVoices()
      // returns nothing the platform picks for itself, so this is the only entry
      // and the pitch/rate below carry the channel. iOS returns a partial list
      // (its preinstalled voices), and DEFAULT there is the channel's own pick
      // from radio-voice.js VOICE_LADDER.
      const auto = document.createElement("option");
      auto.value = ""; auto.textContent = list.length ? "DEFAULT" : "SYSTEM DEFAULT";
      const recorded = (G.radio && G.radio.recordedVoices) ? G.radio.recordedVoices(ch) : [];
      const recGroup = document.createElement("optgroup"); recGroup.label = "RECORDED";
      for (const v of recorded) {
        const o = document.createElement("option"); o.value = "recorded:" + v.id; o.textContent = v.name;
        recGroup.appendChild(o);
      }
      if (recorded.length && (ch === "announcer" || recordedFor(ch))) sel.appendChild(recGroup);
      const sysGroup = document.createElement("optgroup"); sysGroup.label = "SYSTEM";
      sysGroup.appendChild(auto);
      if (ch === "announcer" || !recordedFor(ch)) sel.appendChild(sysGroup);
      for (const v of list) {
        const o = document.createElement("option");
        o.value = v.name; o.textContent = v.name;
        sysGroup.appendChild(o);
      }
      sel.value = recordedFor(ch) && recorded.length ? "recorded:" + G.radio.recordedVoice(ch)
        : list.some((v) => v.name === tune.name) ? tune.name : "";
      sel.onchange = () => {
        if (sel.value.startsWith("recorded:")) { G.radio.setRecordedVoice(ch, sel.value.slice(9)); syncAudioPanel(); }
        else setTune(ch, { name: sel.value });
        preview(ch);
      };
      const test = document.createElement("button");
      test.type = "button"; test.className = "cz-liv-none"; test.id = "as-v-" + ch + "-test";
      test.textContent = "TEST";
      test.setAttribute("aria-label", "Hear " + label);
      test.onclick = () => preview(ch);
      const box = document.createElement("div");
      box.append(sel);
      head.append(name, box);
      // TEST gets its OWN ROW, after PITCH and RATE (tune, then hear it). Beside
      // the <select> it could not be reached by keyboard or pad: a select owns
      // Left/Right (MenuNav ownsArrows) and Up/Down land on the select, the
      // nearest control in the row (menu-traversal, MUSIC & SOUND).
      const testRow = document.createElement("div");
      testRow.className = "set-row";
      testRow.appendChild(test);

      wrap.append(head, slider(ch, "level", "LEVEL", tune.level ?? 1, 0, 1),
                  slider(ch, "pitch", "PITCH", tune.pitch, RadioVoice.PITCH_MIN, RadioVoice.PITCH_MAX),
                  slider(ch, "rate", "RATE", tune.rate, RadioVoice.RATE_MIN, RadioVoice.RATE_MAX), testRow);
      const note = document.createElement("p");
      note.className = "as-note"; note.textContent = blurb;
      wrap.appendChild(note);
      return wrap;
    }

    // Sliders speak in HUNDREDTHS. The range is 0.5..1.6 for pitch and 0.6..1.35
    // for rate — a step of 0.05 in float steps is where <input type=range> starts
    // handing back 1.0500000000000003, and the store then carries that forever.
    function slider(ch, key, label, value, lo, hi) {
      const row = document.createElement("label");
      row.className = "tune-row";
      const cap = document.createElement("span");
      cap.className = "tune-label";
      const b = document.createElement("b");
      b.id = "as-v-" + ch + "-" + key + "-v";
      b.textContent = value.toFixed(2);
      cap.append(document.createTextNode(label + " "), b);
      const inp = document.createElement("input");
      inp.type = "range"; inp.id = "as-v-" + ch + "-" + key;
      inp.min = String(Math.round(lo * 100)); inp.max = String(Math.round(hi * 100));
      inp.step = "5"; inp.value = String(Math.round(value * 100));
      inp.setAttribute("aria-label", label + " for " + ch);
      inp.oninput = () => {
        const v = (+inp.value || 0) / 100;
        b.textContent = v.toFixed(2);
        // #13104 m3: a drag frame changes only this readout; the full panel repaints on change.
        if (G.radio && G.radio.setTune) G.radio.setTune(ch, { [key]: v });
      };
      // The change, not every drag frame: speaking on `input` would queue a
      // sample per pixel of thumb travel and the synth would stutter through
      // them long after the drag stopped.
      inp.onchange = () => { syncAudioPanel(); preview(ch); };
      row.append(cap, inp);
      return row;
    }

    const setTune = (ch, patch) => {
      if (G.radio && G.radio.setTune) G.radio.setTune(ch, patch);
      syncAudioPanel();
    };
    // TEST is an explicit audition, independent of the automatic speech switch.
    const preview = (ch) => {
      if (ch === "announcer" && !recordedFor(ch)) { if (G.announcer && G.announcer.sample) annSample = !!G.announcer.sample() || annSample; return; }
      const radio = G.radio, ok = !!(radio && radio.preview && radio.preview(ch));
      if (ok && radio.previewGeneration && radio.stopPreviewIfGeneration) voicePreview = { radio, generation: radio.previewGeneration() };
      // #12400: a refused TEST says so on its own button (until the next press) instead of doing nothing.
      const b = $("as-v-" + ch + "-test");
      if (b) b.textContent = ok ? "TEST" : "NO VOICE";
    };

    function rememberVoiceFocus(host) {
      const index = host.querySelectorAll ? Array.from(host.querySelectorAll("select,input,button")).indexOf(document.activeElement) : -1;
      return () => {
        const control = index >= 0 && host.querySelectorAll("select,input,button")[index];
        if (control && control.focus) control.focus({ preventScroll: true });
      };
    }

    function buildVoiceRows() {
      buildAnnVoiceRow();
      const host = $("as-voices");
      // The same capability guard as the sync block below, and for the same
      // reason: $() answers from a STUB element in the node suites, with only
      // the members the audio path happened to need. This one escaped by luck —
      // its harness never defines RadioVoice, so the check below returned first
      // — and would have thrown on host.children the moment a suite loaded both.
      if (!host || typeof host.appendChild !== "function" || !host.children) return;
      if (typeof RadioVoice === "undefined" || typeof document === "undefined"
          || typeof document.createElement !== "function") return;
      const n = (G.radio && G.radio.voiceList && G.radio.voiceList().length) || 0;
      const key = JSON.stringify([G.radio && G.radio.voiceList ? G.radio.voiceList() : [], packNow(),
        VOICE_CHANNELS.map(([ch]) => G.radio && G.radio.recordedVoice ? G.radio.recordedVoice(ch) : "")]);
      if (voiceRowsFor === key && host.children.length > 1) return;   // already right for this list
      const restoreVoiceFocus = rememberVoiceFocus(host);
      voiceRowsFor = key;
      while (host.children.length > 1) host.removeChild(host.lastChild);
      for (const [ch, label, blurb] of VOICE_CHANNELS) host.appendChild(voiceRow(ch, label, blurb));
      restoreVoiceFocus();
      const note = $("as-voices-note");
      if (note) {
        note.textContent = packNow() === "rec" ? "Recorded voices are generated speech. Common calls play as complete recordings. Choose SYSTEM under Race voice source to adjust pitch and rate."
          : n + " system voices available. Pitch and rate apply to each race channel separately. The pre-race announcer has its own voice choice.";
      }
    }

    /** The announcer's single voice row, into its own host. Same guards and the
     *  same rebuild rule as the three above — the voice list is the machine's,
     *  and Chrome's first getVoices() is empty. Tracked separately because the
     *  two hosts can be built on different opens. */
    let annRowFor = null;
    function buildAnnVoiceRow() {
      const host = $("as-ann-voice");
      if (!host || typeof host.appendChild !== "function" || !host.children) return;
      if (typeof RadioVoice === "undefined" || typeof document === "undefined"
          || typeof document.createElement !== "function") return;
      // ITS OWN list, and therefore its own length: the announcer's includes
      // network voices, so keying this off the radio's local-only count would
      // leave the row stale exactly where the two differ most (Chrome and Edge,
      // where the local count is often 0 and the real one is dozens).
      const key = JSON.stringify([G.radio && G.radio.voiceList ? G.radio.voiceList(ANN_CHANNEL[0]) : [], recordedFor("announcer"),
        G.radio && G.radio.recordedVoice ? G.radio.recordedVoice("announcer") : ""]);
      if (annRowFor === key && host.children.length > 1) return;
      const restoreVoiceFocus = rememberVoiceFocus(host);
      annRowFor = key;
      while (host.children.length > 1) host.removeChild(host.lastChild);
      host.appendChild(voiceRow.apply(null, ANN_CHANNEL));
      restoreVoiceFocus();
    }

    // Sliders speak in TENTHS here, so 10 is the shipped 1.0 and the top of
    // the range is 1.5 — an exact integer lands on the default, the one value
    // the panel must always be able to return to.
    $("as-rfx").oninput = (e) => {
      const lvl = GameAudio.setRadioFx((+e.target.value || 0) / 10);
      store.set("radioFx", lvl);
      $("as-rfx-v").textContent = String(Math.round(lvl * 10));
    };
    $("as-rvol").oninput = (e) => {
      radioVol = G.radio ? G.radio.setVolume((+e.target.value || 0) / 10) : (+e.target.value || 0) / 10;
      store.set("volRadio", radioVol);
      paintMixVolume($("as-rvol"), $("as-rvol-v"), radioVol, RADIO_MIX);
    };
    SettingRow.wire("as-sound", { values: ONOFF, read: () => (sfxOn ? "on" : "off"),
      write: (v) => { if (v === "on") { setSfx(true); GameAudio.uiTick(); } else { GameAudio.uiTick(); setSfx(false); } } });
    SettingRow.wire("as-ui", { values: ONOFF, read: () => (menuSfxOn ? "on" : "off"),
      write: (v) => {
        menuSfxOn = v === "on"; store.set("menuSfx", menuSfxOn);
        GameAudio.setUiEnabled(menuSfxOn);
        if (menuSfxOn) GameAudio.uiTick();   // ON answers with the sound it turned on; OFF stays silent
        syncAudioPanel();
      } });
    SettingRow.wire("as-mix", { values: ONOFF, read: () => (mixOtherOn ? "on" : "off"),
      write: (v) => {
        mixOtherOn = v === "on";
        store.set("mixOtherApps", mixOtherOn);
        if (typeof AudioSessionPolicy !== "undefined" && AudioSessionPolicy.setMixWithOtherApps) {
          AudioSessionPolicy.setMixWithOtherApps(mixOtherOn);
        }
        pushAudioSession();
        syncAudioPanel();
      } });
    // `input` not `change`: the level should follow the thumb while dragged.
    $("as-mvol").oninput = (e) => {
      musicVol = GameAudio.setMusicVolume((+e.target.value || 0) / 10, true);
      store.set("volMusic", musicVol);
      paintMixVolume($("as-mvol"), $("as-mvol-v"), musicVol, MUSIC_MIX);
    };
    $("as-svol").oninput = (e) => {
      sfxVol = GameAudio.setSfxVolume((+e.target.value || 0) / 10);
      store.set("volSfx", sfxVol);
      paintMixVolume($("as-svol"), $("as-svol-v"), sfxVol, SFX_MIX);
    };
    // ENGINE TONE: profiles, tuner sliders and layer switches (js/audio/panel-tone.js). The
    // section's ids stay here, in the #pmsettings owner (tests/unit/dom-ownership.test.mjs).
    const { applyStoredTone, syncTonePanel } = AudioPanelTone.create({ G, store, $, setText, setValue, setAttr, paintAudioFolds,
      els: { profile: () => $("as-p"), note: () => $("as-p-note"), reset: () => $("as-t-reset") },
      ids: {
        profile: "as-p",
        tone: {
          idle: "as-t-idle", pitch: "as-t-pitch", revRange: "as-t-range", curve: "as-t-curve",
          gravel: "as-t-gravel", detune: "as-t-detune", brightness: "as-t-bright", sub: "as-t-sub",
          limiter: "as-t-lim", limRate: "as-t-limrate", limPitch: "as-t-limsag", boost: "as-t-boost",
          boostPitch: "as-t-boostlift", whine: "as-t-whine", harvest: "as-t-harvest", wind: "as-t-wind",
          screech: "as-t-tyres", brakes: "as-t-brakes", shift: "as-t-shift", rivals: "as-t-rivals",
          reverb: "as-t-rev", overrun: "as-t-ovr",
          engine: "as-t-engine", kerb: "as-t-kerb", kerbPitch: "as-t-kerb-pitch", crowd: "as-t-crowd", weather: "as-t-weather", impact: "as-t-impact", alerts: "as-t-alerts", alertPitch: "as-t-alert-pitch", menu: "as-t-menu", menuPitch: "as-t-menu-pitch",
        },
        layer: {
          whine: "as-l-whine", harvest: "as-l-harvest", ers: "as-l-ers", wind: "as-l-wind",
          limiter: "as-l-limiter", screech: "as-l-screech", sub: "as-l-sub", gravel: "as-l-gravel",
          brakes: "as-l-brakes", rivals: "as-l-rivals", reverb: "as-l-reverb", overrun: "as-l-overrun",
          kerb: "as-l-kerb", crowd: "as-l-crowd", weather: "as-l-weather",
        },
      } });

    function audioTransport(fn) {
      fn();
      if (typeof MusicLib !== "undefined" && MusicLib.refresh) MusicLib.refresh();
      syncAudioPanel();   // repaints both NOW PLAYING cards
      if (G.soundOn) GameAudio.uiTick();
    }
    for (const p of ["as", "pm"]) {
      const skip = $(p + "-skip"), prev = $(p + "-prev"), play = $(p + "-play");
      if (skip) skip.onclick = () => audioTransport(() => GameAudio.skipTrack());
      if (prev) prev.onclick = () => audioTransport(() => GameAudio.prevTrack());
      // A stalled or stream-paused card reads "not playing", so PLAY retries instead of switching music OFF
      // (#11550 X1-2, #14649). The label is read at click time: engine-ctx's pointerdown may already have
      // replayed the stream before this handler runs, so live playback state would wrongly toggle music off.
      if (play) play.onclick = () => {
        const sp = spotify();
        const enabled = G.musicEnabled && G.soundOn;
        const playIntent = play.getAttribute("aria-label") !== "Pause music";
        if (enabled && sp?.sourceActive?.() && sp.togglePlayback) sp.togglePlayback();
        else setMusic(playIntent || !enabled);
        if (G.soundOn) GameAudio.uiTick();
      };
    }
    // The pause card must read the track that is playing WHEN THE MENU OPENS,
    // and a track that ends while the menu is up advances underneath it — so
    // repaint on open and tick while it is visible. Attribute observer, not a
    // hook in game.js's setPaused: the panel owns its own cards.
    const pauseMenu = $("pausemenu"), pauseTitle = $("pm-now");
    if (pauseMenu && pauseTitle) {
      // Recheck the live source and gates between the card's one-second paints.
      pauseTitle.onclick = () => {
        if (!pauseMenu.hidden) openPausePlayer(pausePlayer(), pauseTitle);
      };
      pauseTitle.onkeydown = (ev) => {
        if (pauseTitle.getAttribute("role") !== "button" || (ev.key !== "Enter" && ev.key !== " ")) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (!ev.repeat) pauseTitle.onclick();
      };
    }
    if (pauseMenu && typeof MutationObserver !== "undefined" && typeof setInterval === "function") {
      let tick = 0;
      const follow = () => {
        if (pauseMenu.hidden) { if (tick) { clearInterval(tick); tick = 0; } syncNowPlaying(true); return; }
        syncNowPlaying(true);
        if (!tick) tick = setInterval(() => syncNowPlaying(true), 1000);
      };
      new MutationObserver(follow).observe(pauseMenu, { attributes: true, attributeFilter: ["hidden"] });
    }

    function init() {
      Log.info("audio", "AudioPanel.init sound=" + !!G.soundOn);
      pushAudioSession();
      // Before setSound: it can start the engine, and the engine reads the tune
      // on its first frame. Restoring after would run one race's worth of
      // frames on the default voice and only correct on the next setEngine.
      applyStoredTone();
      restoreFocus();
      // setMusic BEFORE setSound: setSound starts the menu track, and the
      // soundtrack's own switch defaults ON — a MUSIC OFF player would fetch and
      // decode menu.mp3 at boot before the switch was ever set.
      // Keep the gesture unlock synchronous, but wait for IndexedDB before starting a saved uploads-only playlist.
      const waitForUploads = musicSrc === "user" && G.musicEnabled && typeof MusicLib !== "undefined" && MusicLib.init;
      if (waitForUploads) GameAudio.setMusicEnabled(false);
      else setMusic(G.musicEnabled, false);
      setSound(G.soundOn, false);
      // While Spotify reconnects, show the actual fallback without overwriting the preference.
      if (musicSrc === "spotify" && !spotify()?.connected()) musicSrc = GameAudio.musicSource();
      // Always rehydrate IndexedDB → playlist once LAZY_AUDIO is resident. The
      // title wall boots without MusicLib; openSettings/ensureAudio is the first
      // chance to restore user:<n> entries (music-library reload poll).
      const applySrc = () => {
        if (musicSrc && musicSrc !== "spotify") musicSrc = GameAudio.setMusicSource(musicSrc);
        if (waitForUploads && G.musicEnabled) GameAudio.setMusicEnabled(true, G.soundOn && !G.paused);
        syncMusicSrcRow();
        syncNowPlaying();
      };
      if (typeof MusicLib !== "undefined" && MusicLib.init) MusicLib.init().then(applySrc, applySrc);
      else applySrc();
      pushAudioSession();
    }

    return { init };
  }
  return { create };
})();

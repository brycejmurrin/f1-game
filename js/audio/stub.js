/* Apex 26 — audio stub for the title script wall.
   Real modules are LAZY_AUDIO (tools/manifest.cjs); ensureAudio() loads them
   and reassigns these bindings via top-level `var`. Menus must not throw.
   RadioVoice, Announcer, RivalAudio, CarSfx and AudioPanel instances are the
   handles game.js keeps (adoptAudio, js/core/lazy-bundles.js; #6952). Their keys,
   and GameAudio's and ErsLayer's (#10299), equal the real ones minus EXEMPT
   (tests/unit/audio-stub-parity.test.mjs).
   One file, many globals on purpose — MULTI_GLOBAL + SHARED_GLOBALS (cap 2)
   in tests/unit/global-registry.test.mjs document the reinjection pair. */
"use strict";

var GameAudio = (function () {
  // platform-session.js registers its "the platform took the audio" pause at
  // wireLifecycle — on THIS stub. Held here so ensureAudio can hand it to the
  // real engine (js/core/lazy-bundles.js restoreOnEngine).
  let interrupted = null;
  // Primer resumed inside the activation gesture (#6448). engine.js adopts it
  // while this stub is still the GameAudio binding; no extra global.
  let primer = null;
  function applyStoredMixSession() {
    try {
      if (typeof navigator === "undefined" || !navigator.audioSession) return;
      const store = typeof GameStore !== "undefined" && GameStore.store ? GameStore.store : null;
      if (!store || store.get("mixOtherApps", false) !== true) return;
      navigator.audioSession.type = "ambient";
    } catch (e) { /* store or audioSession absent on older builds */ }
  }
  function prime(c) { try { const p = c.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* a rejected resume still keeps the context */ } return c; }
  function gestureCtx() {
    try {
      applyStoredMixSession();
      if (primer && primer.state !== "closed") return prime(primer);
      const AC = window.AudioContext || window["webkitAudioContext"];
      if (!AC) return null;
      return prime(primer = new AC());
    } catch (e) { primer = primer && primer.state !== "closed" ? primer : null; return primer; }
  }
  function noop() {}
  function noop0() { return 0; }
  function noopStr() { return ""; }
  function noopObj() { return {}; }
  return {
    _stub: true,
    onInterrupted: (fn) => { interrupted = typeof fn === "function" ? fn : null; },
    _interruptHook: () => interrupted,
    context: () => primer, sfxBus: () => null,
    init: gestureCtx, setEnabled: noop, setSfxEnabled: noop, setUiEnabled: noop,
    setMusicEnabled: noop, setMusicVolume: noop0, setSfxVolume: noop0,
    setMusicSource: noopStr, musicSource: noopStr, setMusicBackend: noop,
    musicBackend: noop, setSessionType: noop, profile: () => "team",
    sourceCounts: () => ({ builtin: 0, user: 0 }),
    setRadioFx: noop, radioFxLevel: noop0, setRadioPreset: noop,
    setRadioFocusDb: (v) => [0, 4, 8, 12].indexOf(v) >= 0 ? v : 0, getRadioFocusDb: noop0, setVoiceFocusHold: noop,
    setRadioDuck: noop, radioLeadS: noop0, radioSting: noop, radioStingStop: noop,
    startMusic: noop, stopMusic: noop, startEngine: noop, stopEngine: noop,
    musicPlaybackGeneration: noop0, stopMusicIfGeneration: () => false,
    enginePlaybackGeneration: noop0, stopEngineIfGeneration: () => false,
    startRain: noop, stopRain: noop, setEngine: noop, setSkid: noop,
    setRivals: noop, setGridIdle: noop, feedReplayScrub: noop, syncReplayRpms: noop, resetReplayScrub: noop, setVoice: noop, setVenue: noop,
    setCameraMix: noop, setCarSfx: noop, brakeCue: noop, shift: noop,
    fieldContact: () => false, fieldContactState: () => ({ armed: false, voices: 0, live: 0, fired: 0, deniedCd: 0, deniedCap: 0, deniedGate: 0, cooldown: 0.25 }),
    collision: noop, penalty: noop, finish: noop, lap: noop, offtrack: noop,
    rumble: noop, lightOn: noop, lightsOut: noop, deployBoost: noop,
    overtakeReady: noop, xMode: noop, thunder: noop, uiTick: noop,
    uiSelect: noop, uiReject: noop, driveBrakeTone: noop, cornerCall: noop,
    volumes: noopObj, tuneDefaults: noopObj, layerDefaults: noopObj,
    setTune: noop, skipTrack: noop, prevTrack: noop,
    // Playlist API — real engine replaces these; stub must not throw if a
    // menu row or test races ahead of ensureAudio().
    playTrackId: () => false, currentTrackId: () => null, trackName: noopStr,
    tracks: () => [], addTracks: noop, removeTrack: noop,
  };
})();

var GameAudioSignal = { create: () => ({}), resetContext: function () {} };
var GameAudioSoundtrack = { create: () => ({}) };
var GameAudioRadioFx = { create: () => ({}), resetContext: function () {} };
var GameAudioToneModel = { patchTune: function () {}, nameForTune: function () { return ""; } };
var CarSfx = { create: () => ({ update: function () {}, levels: () => ({}) }) };
var ErsLayer = {
  attach: function () {}, detach: function () {}, silence: function () {},
  update: function () {}, cueBoost: function () {}, inspect: function () { return {}; },
  attached: function () { return false; }, deployLevel: function () { return 0; },
  harvestLevel: function () { return 0; }, sustainLevel: function () { return 0; },
  cueCount: function () { return 0; },
};
var KerbRumble = {
  attach: function () { return null; }, detach: function () {}, silence: function () {},
  update: function () {}, inspect: function () { return {}; },
  thumpRateHz: function () { return 0; }, thumpRateFromSpeed01: function () { return 0; },
  layerGain: function () { return 0; }, outputLevel: function () { return 0; },
  KERB_STRIPE_PITCH_M: 1,
};
var RivalAudio = {
  create: () => ({
    collect: () => [], emitFieldSfx() {},
    attach() {}, detach() {}, silence() {},
  }),
  silence() {}, detach() {}, idle() {},
  sprayAhead: () => 0,
  _test: {},  // key parity only (audio-stub-parity); the seams are rivals.js's
  // Key only. ensureAudio replaces this before startEngine; 0 has no .bind so
  // GameAudio's pool forwarder stays a no-op if the bundle has not loaded.
  engineVoices: 0,
};
var VoicePack = { create: () => null };
var RecordedAnnouncer = { create: () => ({ play: () => false, stop: function () {} }) };
var DrivingCues = {
  create: function () {}, tick: function () {}, setLevel: function () {}, setConditionAware: function () {},
  labelOf: (v) => (v <= 1 ? "OFF" : "CUES " + v),
};
var RadioVoice = (function () {
  function inert() {
    const no=()=>!1, nil=()=>null, none=()=>[];
    return {
      say: no, stop: nil, halt: nil, flushDecoded: nil, unlock: nil, preview: no,
      previewGeneration: ()=>0, stopPreviewIfGeneration: no, sayPreRace: no,
      voiceList: none, recordedVoice: nil, recordedPack: nil, recordedVoices: none,
      announcerPackOn: no, setRecordedVoice: no, tuneFor: nil, setTune: no, recordedOn: no,
      setEnabled: nil, pack: null, volume: ()=>0, setPackOn: nil, prepare: nil, soundOn: nil,
      releaseRaceLoadGate: nil, packOn: no, busy: no, yieldToSpotter: no,
      setVolume: v => v, available: no, debug: () => ({ available: !1, enabled: !1 }),
    };
  }
  return {
    SPEAKERS: { radio: "radio", control: "control", coach: "coach", announcer: "announcer" },
    inert, create: () => inert(),
    plan: () => ({}), speakable: () => true, estimate: () => 0,
  };
})();
var Announcer = (function () {
  function inert() {
    return {
      play: () => false, preview: () => false, sample: () => false, scriptFor: () => [],
      readMs: () => 0, wrapUp: () => false, stop: function () {}, enabled: () => false,
      speaking: () => false, setEnabled: function () {}, available: () => false,
    };
  }
  return {
    inert, create: () => inert(),
    script: () => "", rows: () => [],
  };
})();
var AudioPanel = {
  create: function (G) {
    const { els, store } = G;
    function setSound(b) {
      G.soundOn = b; store.set("sound", b);
      if (els.soundbtn) {
        els.soundbtn.textContent = b ? "SOUND ON" : "SOUND OFF";
        els.soundbtn.setAttribute("aria-pressed", b ? "true" : "false");
      }
      if (typeof GameAudio !== "undefined" && GameAudio.setEnabled) GameAudio.setEnabled(b);
    }
    if (els && els.soundbtn) {
      const stubClick = () => {
        // Nothing has been audible yet, so this press asks to hear the game: keep (or turn) sound on.
        const next = true;
        // Resume inside this click. ensure().then runs after the gesture, and WebKit
        // leaves a context created there suspended (#6448).
        try { GameAudio.init(); } catch (e) { /* no AudioContext: the click still loads the bundle */ }
        // game.js sets AudioPanel._ensure = ensureAudio while the stub is resident.
        const ensure = AudioPanel._ensure;
        if (typeof ensure === "function") {
          ensure().then(() => {
            // The real panel bound over this button while the bundle loaded: hand the
            // click to ITS setSound (title music, MUSIC/SFX sync) — ours only flipped
            // the flag and left SOUND ON over a silent title.
            const cur = els.soundbtn.onclick;
            if (cur && cur !== stubClick && G.soundOn !== next) { cur(); return; }
            setSound(next); if (next && GameAudio.init) GameAudio.init();
          });
        } else setSound(next);
      };
      els.soundbtn.onclick = stubClick;
      // Reflect the restored master before the first gesture loads the real panel.
      els.soundbtn.textContent = G.soundOn ? "SOUND ON" : "SOUND OFF";
      els.soundbtn.setAttribute("aria-pressed", G.soundOn ? "true" : "false");
    }
    return { init: function () {}, _stub: true };
  },
};

"use strict";
/* AudioPanelTone — the ENGINE TONE section of the MUSIC & SOUND panel
   (js/audio/panel.js), carved out whole (#9274 m2): the PROFILE row, the tuner
   sliders, the layer switches and RESET, plus the restore of the stored tone.

   create(deps) wires the DOM immediately, at the same point of the panel's
   construction the inline block ran, and returns the two names the panel
   calls later: applyStoredTone (init, before setSound) and syncTonePanel
   (every syncAudioPanel). deps are the panel's own helpers, passed in so both
   files paint through one setText/setValue/setAttr. */
var AudioPanelTone = (() => {
  function create({ G, store, $, setText, setValue, setAttr, paintAudioFolds }) {
    /* ENGINE TONE — profiles, tuner sliders and layer switches over the
       manufacturer voice. The engine owns the clamping and the timbre contract
       (js/audio/engine.js); this is the surface and the persistence.

       Each slider is an integer 0..max in the DOM mapped through {lo, step},
       chosen per field so each named preset, neutral trim and range endpoint
       lands on an integer position. */
    // Same order as the shell: PITCH CURVE (idle end, whole-curve transpose,
    // span, bend), CHARACTER, the three LIMITER knobs, the two BOOST knobs,
    // then the LAYER levels.
    const TONE = [
      { k: "idle",       id: "as-t-idle",   lo: 0.50, step: 0.05 },
      { k: "pitch",      id: "as-t-pitch",  lo: 0.60, step: 0.01 },
      { k: "revRange",   id: "as-t-range",  lo: 0.20, step: 0.01 },
      { k: "curve",      id: "as-t-curve",  lo: 0.40, step: 0.05 },
      { k: "gravel",     id: "as-t-gravel", lo: 0,    step: 0.05 },
      { k: "detune",     id: "as-t-detune", lo: 0,    step: 0.05 },
      { k: "brightness", id: "as-t-bright", lo: 0.30, step: 0.01 },
      { k: "sub",        id: "as-t-sub",    lo: 0,    step: 0.05 },
      { k: "limiter",    id: "as-t-lim",    lo: 0,    step: 0.05 },
      { k: "limRate",    id: "as-t-limrate", lo: 0.40, step: 0.10 },
      { k: "limPitch",   id: "as-t-limsag", lo: 0,    step: 0.05 },
      { k: "boost",      id: "as-t-boost",  lo: 0,    step: 0.01 },
      { k: "boostPitch", id: "as-t-boostlift", lo: 0, step: 0.25 },
      { k: "whine",      id: "as-t-whine",  lo: 0,    step: 0.01 },
      { k: "harvest",    id: "as-t-harvest", lo: 0,   step: 0.05 },
      { k: "wind",       id: "as-t-wind",   lo: 0,    step: 0.05 },
      { k: "screech",    id: "as-t-tyres",  lo: 0,    step: 0.05 },
      { k: "brakes",     id: "as-t-brakes", lo: 0,    step: 0.05 },
      { k: "shift",      id: "as-t-shift",  lo: 0,    step: 0.05 },
      { k: "rivals",     id: "as-t-rivals", lo: 0,    step: 0.05 },
      { k: "reverb",     id: "as-t-rev",    lo: 0,    step: 0.25 },
      { k: "overrun",    id: "as-t-ovr",    lo: 0,    step: 0.25 },
    ];
    const TONE_LAYERS = [
      { k: "whine",   id: "as-l-whine" },   { k: "harvest", id: "as-l-harvest" },
      { k: "ers",     id: "as-l-ers" },     { k: "wind",    id: "as-l-wind" },
      { k: "limiter", id: "as-l-limiter" }, { k: "screech", id: "as-l-screech" },
      { k: "sub",     id: "as-l-sub" },     { k: "gravel",  id: "as-l-gravel" },
      { k: "brakes",  id: "as-l-brakes" },  { k: "rivals",  id: "as-l-rivals" },
      { k: "reverb",  id: "as-l-reverb" },  { k: "overrun", id: "as-l-overrun" },
    ];
    // PROFILE setting row; CUSTOM is shown, not pickable — it is the state the
    // trim sliders leave behind.
    const PROFILE_VALUES = [["team", "TEAM"], ["broadcast", "BROADCAST"], ["trackside", "TRACKSIDE"],
      ["cockpit", "COCKPIT"], ["v10", "V10"], ["custom", "CUSTOM", true]];
    const PROFILE_NOTE = {
      team: "Follows your team's engine — the default sound.",
      broadcast: "Bright and forward, with the turbo up and the idle clean. The TV mix.",
      trackside: "Darker, further away, lumpier at idle, more air, tyre and brake.",
      cockpit: "Heavy and muffled, with the rev limiter, brakes and gearbox loud. From inside the car.",
      v10: "Low lazy idle, then a late climb to a scream. Hard fast limiter, no turbo, no hybrid.",
    };
    // The engine owns which profile is live — it flips itself to "custom" the
    // moment a trim stops matching the named preset (setTune, js/audio/engine.js).
    // The panel deliberately keeps no second copy: two records of the same fact
    // is how the row ends up lighting a preset the tune has been edited away
    // from. "custom" is not in profiles(), so the row simply lights nothing.
    const toneProfile = () => GameAudio.profile();

    function toneSlider(t) { return $(t.id); }

    function applyStoredTone() {
      // No need to validate the stored name first: setProfile already falls back
      // to "team" for anything it does not recognise, so a hand-edited or
      // stale-schema value lands on the shipped sound either way.
      GameAudio.setProfile(store.get("sndProfile", "team"));
      const savedTune = store.get("sndTune", null);
      if (savedTune && typeof savedTune === "object") GameAudio.setTune(savedTune);
      const savedLayers = store.get("sndLayers", null);
      if (savedLayers && typeof savedLayers === "object") {
        for (const l of TONE_LAYERS) if (typeof savedLayers[l.k] === "boolean") GameAudio.setLayer(l.k, savedLayers[l.k]);
      }
    }

    function syncTonePanel() {
      const tune = GameAudio.tune();
      for (const t of TONE) {
        const el = toneSlider(t);
        if (!el) continue;
        setValue(el, String(Math.round((tune[t.k] - t.lo) / t.step)));
        setText($(t.id + "-v"), String(Math.round(tune[t.k] * 100)));
      }
      const layers = GameAudio.layers();
      for (const l of TONE_LAYERS) {
        const b = $(l.id);
        if (!b) continue;
        b.classList.toggle("active", !!layers[l.k]);
        setAttr(b, "aria-pressed", layers[l.k] ? "true" : "false");
      }
      SettingRow.paint($("as-p"), toneProfile(), PROFILE_VALUES);
      // Guarded like every other lookup in this section, and for the reason
      // js/game.js already records: optional markup must not turn one missing
      // element into a whole-panel failure. Measured, not assumed — with the
      // ENGINE TONE block absent these two were the only unguarded reads left,
      // and create() threw here and took the music transport and both volume
      // sliders down with it.
      const note = $("as-p-note");
      setText(note, toneProfile() === "custom"
        ? "Your own tune. RESET returns to your team's engine sound."
        : (PROFILE_NOTE[toneProfile()] || ""));
      paintAudioFolds();
    }

    function setToneProfile(name) {
      GameAudio.setProfile(name);
      persistTone();
      syncTonePanel();
    }
    function persistTone() {
      store.set("sndProfile", toneProfile());
      store.set("sndTune", GameAudio.tune());
    }

    SettingRow.wire("as-p", { values: PROFILE_VALUES, read: toneProfile,
      write: (name) => { setToneProfile(name); if (G.soundOn) GameAudio.uiTick(); } });
    for (const t of TONE) {
      const el = toneSlider(t);
      if (!el) continue;
      // `input` so the engine follows the thumb — the whole point is hearing the
      // change while dragging. The WRITE is on `change`: oninput fires per pixel
      // of drag and every one of those would be a localStorage round-trip.
      el.oninput = () => {
        GameAudio.setTune({ [t.k]: t.lo + (+el.value || 0) * t.step });
        setText($(t.id + "-v"), String(Math.round(GameAudio.tune()[t.k] * 100)));
        syncTonePanel();   // the engine may have just flipped itself to "custom"
      };
      el.onchange = persistTone;
    }
    for (const l of TONE_LAYERS) {
      const b = $(l.id);
      if (!b) continue;
      b.onclick = () => {
        const on = !GameAudio.layers()[l.k];
        GameAudio.setLayer(l.k, on);
        store.set("sndLayers", GameAudio.layers());
        syncTonePanel();
        if (G.soundOn) GameAudio.uiTick();
      };
    }
    const resetBtn = $("as-t-reset");
    if (resetBtn) resetBtn.onclick = () => {
      for (const l of TONE_LAYERS) GameAudio.setLayer(l.k, true);
      store.set("sndLayers", GameAudio.layers());
      setToneProfile("team");
      if (G.soundOn) GameAudio.uiTick();
    };
    return { applyStoredTone, syncTonePanel };
  }
  return { create };
})();

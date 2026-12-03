/* Global factory preferences. GameStore uses these on a storage miss and
   SettingsExport compares against them when creating a changes-only backup.
   Device-dependent defaults and the driving model live with their subsystems.
   The November 20 owner export supplies the audio, garage and cockpit choices.
   Generate this table with node tools/gen/settings-defaults.mjs <export.json>.
   Review subsystem changes explicitly with --include. */
const SettingsDefaults = (function () {
  "use strict";

  // @gen-settings-defaults start
  const DEF = {
    // DRIVING (js/game.js, js/race/*)
    "difficulty": "hard",
    "tyreWear": "real",
    "raceGrid": "quali",
    "drivingCoach": false,
    "caution": false,
    "unlimitedBudget": true,
    // AUDIO (js/audio/panel.js)
    "volMusic": 0.7,
    "volSfx": 0.4,
    "spotter": false,
    "sound": false,
    "music": false,
    "volRadio": 0.8,
    // DISPLAY / METRICS (raw lane — bare strings, not JSON)
    "debris": "0",
    "gfxGodrays": "1",
    "metricsPos": "left",
    // CAMERA
    "camMode": 19,
    "cockpitHalo": "fairing",
    "cockpitBody": "sculpted",
    "cockpitInterior": "team",
    "helmetVisorColor": "amber",
    "helmetVisorIntensity": "medium",
    "cockpitSeat": "fwd",
    // APPEARANCE
    "menuAccent": "ember",
    "textSize": "normal",
    "uiContrast": "off",
    "homeScene": "static",
    "backgroundMotion": "ambient",
    "homeCamera": "side",
    "garageLook": "flood",
    "crewLook": "pitstop",
  };
  // @gen-settings-defaults end

  // Settings schema tags (#7924 m5; #7401 P7 = #6545 phase 2), hand-kept: the gen block above holds defaults only.
  // perShape: the key belongs to one screen shape and is parked per orientation (LayoutPresets.SHAPE_KEYS).
  // hud: {env, css}: a size knob on <html>; HudEnv (UiScale.env) reads `css` into snapshot field `env`.
  // Lives in this boot script so every reader (scale.js at eval, the lazy layout-presets.js) finds it loaded.
  const P = { perShape: true };
  const TAGS = {
    uiScale: { perShape: true, hud: { env: "ui", css: "--ui-scale" } },
    hudScale: { perShape: true, hud: { env: "hud", css: "--hud-scale" } },
    hudBtnScale: { perShape: true, hud: { env: "btn", css: "--hud-btn-scale" } },
    hudBtnOpacity: P, hudPanelOpacity: P, hudMetricsLayout: P, hudMapVis: P, hudGapsVis: P, hudLayout: P,
    pauseLayout: P, pauseSide: P, pauseDim: P,
    lookPause: P, lookDatahub: P, lookSelect: P, lookRace: P, lookCareer: P, lookGarage: P, lookPopups: P, lookDesigner: P,
  };
  /** The keys carrying tag `name`, in table order (frozen). */
  const tagged = (name) => Object.freeze(Object.keys(TAGS).filter((k) => TAGS[k][name] !== undefined));
  /** One key's tag value (undefined when untagged). */
  const tag = (k, name) => (Object.prototype.hasOwnProperty.call(TAGS, k) ? TAGS[k][name] : undefined);

  return Object.freeze({
    has: (k) => Object.prototype.hasOwnProperty.call(DEF, k),
    get: (k) => DEF[k],
    keys: () => Object.keys(DEF),
    tagged,
    tag,
  });
})();

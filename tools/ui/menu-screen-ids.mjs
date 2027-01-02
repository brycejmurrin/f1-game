// menu-screen-ids.mjs — the menu-screens.mjs screen-id enum, with no playwright import.
// @doc `SCREEN_IDS` + `listScreenIds` (library): the catalog ids for MCP schemas (#13910).
// @skill survey-ui-matrix
// menu-screens.mjs builds VIEWPORTS from playwright device descriptors (~290 ms to load);
// a schema that only needs the id enum imports this file instead. menu-screens.mjs
// throws at import when its SCREENS ids drift from this list, so a screen added
// there without a row here fails every reader at once.
export const SCREEN_IDS = Object.freeze([
  "photostudio", "photostudiocircuit", "title", "select", "garage", "season-setup", "career", "datahub",
  "trackdesigner", "howtoplay", "settings", "settingscontrols", "settingsdriving", "settingsdisplay",
  "settingsgraphics", "settingsvisual", "settingsprogress", "settingscredits", "settingsfiles",
  "settingspractice", "settingsstrategy", "settingsreview", "settingsappearance", "settingsa11y", "vsfriend",
  "teampicker", "racesettings", "duelpicker",
  "racehud-yellow", "racehud-vsc", "racehud-sc", "racehud-redflag", "racehud-lights", "racehud-pit-near",
  "racehud-pit-armed", "racehud-wet", "racehud-night", "racehud-pit-box", "race-in-portrait",
  "racehud-retired", "ceremony-cooldown", "ceremony-parc", "ceremony-podium", "watch-broadcast",
  "results", "pause", "pause-replay", "pause-tt", "hud", "hudpause", "trackdetail", "quali",
  "standings", "customize", "advanced", "audioset", "spotify", "loading", "careerguide", "bench",
  "careerhub", "careerhistory", "careeroffers", "garagelivery", "garageteam", "datatelemetry",
  "dataschedule", "lightingtuner", "cameratuner", "flybyeditor", "lightingtunerfly", "photocontrols",
  "datastandings", "dataresults", "datalive", "dataexport", "resultsseason", "hudtouch", "hudbuttons",
  "garagewheels", "hudmanual",
  "audioset-music", "audioset-sound", "audioset-radio", "audioset-announcer", "audioset-engine",
  "audioset-tracks", "settingsdriving-aids", "settingsdriving-braking", "settingsdisplay-hud",
  "settingsdisplay-metrics", "settingsdisplay-camfeel", "settingsdisplay-cockpit", "advanced-more",
  "settingsappearance-general", "settingsappearance-pausemenu", "settingsappearance-titlescreen",
  "settingscredits-software", "settingscredits-fonts", "settingscredits-assets",
  "settings-search", "garagelivery-quick", "garagelivery-body", "garagelivery-cover", "garagelivery-wings",
  "garagelivery-fin", "garagelivery-marks", "garagelivery-cockpit", "garagelivery-wheels",
  "garagelivery-running", "garagelivery-helmet", "racehud-campicker",
  "metrics-gov", "metrics-car", "metrics-phys", "metrics-log",
  "lightingtuner-ambient-bounce", "lightingtuner-shadows", "lightingtuner-lamps", "lightingtuner-night-glow-bloom",
  "lightingtuner-atmosphere", "lightingtuner-road-reflections", "lightingtuner-car", "lightingtuner-sky-weather",
  "lightingtuner-image-colour", "lightingtuner-fx",
  "cameratuner-chase", "cameratuner-cockpit", "cameratuner-tcam",
  "cameratuner-presets", "cameratuner-comfort",
  "garagetune-presets", "garage-camera", "customize-paint", "trackdesigner-library", "trackdesigner-howto",
  "trackdesigner-scenery", "trackdesigner-delete", "trackdesigner-label", "settingsappearance-arrange",
  "photostudio-review", "photostudio-frame",
  "paddock", "vsfriend-room", "telemetry-lap", "telemetry-replay", "standings-title", "save-warning",
  "settingsfiles-load", "careerhub-hire", "career-slots-filled", "career-import", "career-ended", "careerhistory-filled", "careeroffers-preview",
]);

export function listScreenIds() {
  return [...SCREEN_IDS];
}

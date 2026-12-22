// @doc Shared iPhone 15 screen and viewport sizes, native resolution, DPR, safe-area insets and saved settings.
// bryce-phone.mjs — the owner's iPhone as an emulation recipe, in one place (2026-11-10, docs/archive/notes/TOOLING-HUNT-2026-11-09.md).
//
// The shared device record keeps viewport units, capture density and safe areas consistent across UI tools.
//
// Standalone viewport and env() insets come from the owner's Home Screen bridge reading (#6049).
// Safari has two measured heights: 368 (#5218, assumed insets) and 283 (#6049, measured insets).
// w844 is an iPhone 12–14 comparison cell. CDP emulates the safe area; display-mode stays browser.
//
// THE PROFILE. `live` is the NEWEST dated settings export in tests/data (settings-live-export-<YYYY-MM-DD>.json) by the date in its name
// (`newestLiveExport`, Bryce's #6602 decision D5(a): a new export he drops in is `live` with no code edit). Every
// test that wants his CURRENT profile reads it through `readProfile("live")` / `newestLiveExport()`, never a dated
// path (#7607 retired the 11-25 snapshot; 2026-12-17 is the settings of his SAVE FILE backup). His exports since 11-25 (#6590) are landscape at the top level
// (appearanceShapes.live "wide") with the portrait shape parked (appearanceShapes.park): UI SIZE unset = shipped, BUTTON SIZE 130 %, uiContrast high. Older dated exports beside it
// are history (2026-11-10: UI SIZE 70, BUTTON 143.25; 2026-11-09: UI SIZE 61). `legacy` is the 2026-10-05 export
// (tests/data/settings-defaults-export.json: HUD SIZE 155, BUTTON SIZE 245) that ~59 tests pin to; it no longer
// describes his phone. `uiScale` (a percent, as the store keeps it) overrides the profile's UI SIZE.
//
//   import { brycePhone, openBrycePhone } from "../lib/bryce-phone.mjs";
//   const { context, page, preset } = await openBrycePhone(browser, { window: "standalone" });   // then page.goto(...)
//   node tools/ui/bryce-phone.mjs            # the preset as JSON; --measure boots a page and reads it back
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const LIVE_EXPORT_DIR = "tests/data";
export const LIVE_EXPORT_RE = /^settings-live-export-(\d{4})-(\d{2})-(\d{2})\.json$/;
/** The newest dated export among `names` (bare file names), by the date in the name; null when none matches. Pure. */
export function pickNewestLiveExport(names) {
  const dated = names.filter((n) => LIVE_EXPORT_RE.test(n)).sort();   // YYYY-MM-DD sorts as text
  return dated.length ? dated[dated.length - 1] : null;
}
/** The repo path of the newest dated settings export in tests/data (readdir, no network). */
export function newestLiveExport(root = ROOT) {
  const name = pickNewestLiveExport(fs.readdirSync(root + LIVE_EXPORT_DIR));
  if (!name) throw new Error(`bryce-phone: no ${LIVE_EXPORT_DIR}/settings-live-export-YYYY-MM-DD.json`);
  return `${LIVE_EXPORT_DIR}/${name}`;
}
/** His settings exports by name. `live` is the newest dated export (what his phone runs today); `legacy` is the
 *  October file older tests pin to. */
export const OWNER_PROFILES = Object.freeze({
  live: newestLiveExport(),
  // The export bryce-phone-paint's ceilings were measured on; pinned until #6681 fixes the paint rises on `live` (#6646 A).
  nov10: "tests/data/settings-live-export-2026-11-10.json",
  // His 2026-11-26 export (build 29936): the specs and units that measured numbers off it (its `defaults` block,
  // carsetup offsets, the VM apply) pin it by path; `live` moved to the 2026-12-17 SAVE FILE backup's settings.
  nov26: "tests/data/settings-live-export-2026-11-26.json",
  legacy: "tests/data/settings-defaults-export.json",
});
export const OWNER_EXPORT = OWNER_PROFILES.live;
export const LEGACY_EXPORT = OWNER_PROFILES.legacy;
/** A profile's whole export file, parsed: the one reader for every spec and tool that seeds a profile through
 *  SettingsExport.applySettings, so no spec spells an export path of its own (#5218). */
export function readProfile(name = "live", root = ROOT) {
  const file = OWNER_PROFILES[name];
  if (!file) throw new Error(`bryce-phone: unknown profile "${name}" (${Object.keys(OWNER_PROFILES).join(" | ")})`);
  return JSON.parse(fs.readFileSync(root + file, "utf8"));
}
/**
 * The UI SIZE axis of the owner acceptance layer: 50, the phone floor (js/ui/scale.js UI_PHONE_MIN, #5452: Bryce
 * "Down to 50 %"; it was 70 under #5235 / #5384), 70 (his stored value, the floor until #5452), then the touch default.
 * A value under 50 cannot be reached on a phone: it is raised to 50 on load.
 */
export const UI_SIZE_AXIS = Object.freeze([50, 70, 109]);
export const STORE_PREFIX = "apex26.";

/** The windows the acceptance layer runs, from THE record tests/data/phone-windows.json (#5218): `owner` = one of his
 *  phone's own windows; `verified` names what confirmed the numbers. */
export const PHONE_WINDOWS_FILE = "tests/data/phone-windows.json";
const PHONE_WINDOWS = JSON.parse(fs.readFileSync(ROOT + PHONE_WINDOWS_FILE, "utf8"));
export const BRYCE_WINDOWS = Object.freeze(Object.fromEntries(Object.entries(PHONE_WINDOWS.windows).map(([name, w]) =>
  [name, Object.freeze({ width: w.width, height: w.height, insets: Object.freeze({ ...w.insets }), owner: w.owner, verified: w.verified })])));
export const BRYCE_DPR = PHONE_WINDOWS.dpr;
/** A screenshot of the standalone window is 2556x1179 device px; the app he sends them through downscales to 2000x923. */
export const SHOT_ASPECT_TOLERANCE = 0.012;

/** The game's own SaveFile (js/career/save-file.js) in a VM, with M4 and SaveMigrate as the page loads them: the seed
 *  emulation reads a file the way LOAD FILE does (#6602 phase 9, #7933 m6), so no tool parses an export by hand. */
let saveFileVm = null;
export function saveFileModule(root = ROOT) {
  if (saveFileVm && saveFileVm.root === root) return saveFileVm.SaveFile;
  const ctx = vm.createContext({ Math, Object, Array, Number, JSON, Map, Set, Date, String, RegExp, Error, Blob,
    Log: { info() {}, warn() {}, debug() {}, error() {} } });
  for (const f of ["js/core/mat4.js", "js/career/save-migrate.js", "js/career/save-file.js"]) {
    vm.runInContext(fs.readFileSync(root + f, "utf8").replace(/^const\b/gm, "var"), ctx, { filename: root + f });
  }
  saveFileVm = { root, SaveFile: vm.runInContext("SaveFile", ctx) };
  return saveFileVm.SaveFile;
}

/** His export as the store keys a boot writes: `json` through store.set (JSON), `raw` verbatim; null = unset. Pure.
 *  SaveFile.read + SaveFile.toStorage do the work; the raw lane comes from the settings SPEC rows. */
export function ownerStore({ root = ROOT, exportJson = null, specSource = null, file = OWNER_EXPORT } = {}) {
  const exp = exportJson || JSON.parse(fs.readFileSync(root + file, "utf8"));
  const spec = specSource ?? fs.readFileSync(root + "js/ui/settings-export.js", "utf8");
  const rawKeys = [...spec.matchAll(/k: "([^"]+)", lane: "raw"/g)].map((m) => m[1]);
  const SaveFile = saveFileModule(root);
  // A raw appearance snapshot (phone-appearance-*.json) carries no `format`: it is a settings file's body.
  const rd = SaveFile.read(exp && exp.format == null && exp.settings ? { format: "apex26-settings-v1", ...exp } : exp);
  const st = SaveFile.toStorage(rd, rawKeys);
  if (!st.ok) throw new Error(`bryce-phone: ${file || "exportJson"} is not a loadable save file (${st.reason})`);
  return { store: { json: { ...st.json }, raw: { ...st.raw } }, userAgent: rd.device?.userAgent || null, exportedAt: rd.exportedAt || null,
    device: rd.device && typeof rd.device === "object" ? { ...rd.device } : null };
}

/** The import flags of every settings SPEC row (js/ui/settings-export.js), read from the source text: a row runs from
 *  its `{ k: "…"` to the next one. Pure. */
export function specFlags(specSource) {
  const out = {};
  const parts = specSource.split(/\{ k: "/).slice(1);
  for (const p of parts) {
    const k = p.slice(0, p.indexOf('"'));
    out[k] = { perDevice: /\bperDevice: true/.test(p), deviceBound: /\bdeviceBound: true/.test(p),
      noImport: /\bnoImport: true/.test(p), info: /\binfo: true/.test(p) };
  }
  return out;
}

const BUTTON_PROFILE_ROWS = new Set(["touchButtonProfiles", "phoneButtonProfiles"]);
/**
 * A settings export as the localStorage entries LOAD SETTINGS (SettingsExport.applySettings) leaves on a page of the
 * given device class, for an init script to write before the first boot (#13907: one boot, not boot + import + boot).
 * Mirrors applySettings' row filter (js/ui/settings-export-body.js): a noImport row never lands; on a file from the
 * other device class (or one that does not say) perDevice and deviceBound rows stay this device's; the touch-button
 * profile rows land only when the button-profile class matches. `info` rows (migration versions) are kept: the boot
 * reads them to migrate the values they stamp, as applySettings' own SaveFile.migrate does. Pure.
 * @param {{ exportJson?: object|null, file?: string, desktop?: boolean, buttonProfileDesktop?: boolean, uiScale?: number|null, root?: string, specSource?: string|null }} [o]
 */
export function importSeed({ exportJson = null, file = OWNER_EXPORT, desktop = false, buttonProfileDesktop = desktop, uiScale = null, root = ROOT, specSource = null } = {}) {
  const spec = specSource ?? fs.readFileSync(root + "js/ui/settings-export.js", "utf8");
  const owner = ownerStore({ root, exportJson, specSource: spec, file: exportJson ? null : file });
  const flags = specFlags(spec), device = owner.device, there = device?.desktop;
  const crossDevice = typeof there !== "boolean" || there !== desktop;
  const profileMatches = device && Object.hasOwn(device, "buttonProfileDesktop")
    ? typeof there === "boolean" && device.buttonProfileDesktop === buttonProfileDesktop
    : (buttonProfileDesktop === false ? there === false : !crossDevice);
  const keep = (k) => {
    const f = flags[k] || {};
    if (f.noImport) return false;
    if (BUTTON_PROFILE_ROWS.has(k)) return profileMatches;
    return !(crossDevice && (f.perDevice || f.deviceBound));
  };
  const store = { json: {}, raw: {} };
  for (const lane of ["json", "raw"]) for (const [k, v] of Object.entries(owner.store[lane])) if (keep(k)) store[lane][k] = v;
  const count = (s) => Object.keys(s.json).length + Object.keys(s.raw).length;
  const dropped = count(owner.store) - count(store);
  if (uiScale !== null) store.json.uiScale = uiScale;
  return { store, entries: storeEntries(store), crossDevice, dropped, exportedAt: owner.exportedAt };
}

/** The localStorage entries (key → string) `store` boots with. Pure. */
export function storeEntries(store) {
  const out = {};
  for (const [k, v] of Object.entries(store.json || {})) out[STORE_PREFIX + k] = JSON.stringify(v);
  for (const [k, v] of Object.entries(store.raw || {})) out[STORE_PREFIX + k] = String(v);
  return out;
}

/** Which edge his iPhone 15's Dynamic Island sits on in landscape, as the CDP screen orientation that puts it there:
 *  js/ui/dock-layout.js islandSide maps landscape-secondary/270 to "right" (measured on his phone, #8058) and
 *  landscape-primary/90 to "left". He holds it island-RIGHT. Insets stay symmetric (iOS reports L59 R59 either way). */
export const ISLAND_ORIENTATION = Object.freeze({
  right: Object.freeze({ type: "landscapeSecondary", angle: 270 }),
  left: Object.freeze({ type: "landscapePrimary", angle: 90 }),
});
export const OWNER_ISLAND = "right";

/**
 * The preset. Pure apart from reading the export.
 * @param {{ window?: "portrait"|"standalone"|"safari"|"safari-short"|"w844", dpr?: number, profile?: boolean|"live"|"legacy", uiScale?: number|null, island?: "right"|"left", root?: string }} [o]
 *   `dpr` below 3 is for a software-GL box (at DPR 3 the 10 Hz HUD tick starves here: measure HUD fit at 1 or under
 *   `__apex.headless(true)`); CSS geometry does not depend on it. `profile` true = `live`; false = a fresh boot.
 *   `uiScale` (percent, the unit the store keeps) overrides the profile's UI SIZE.
 */
export function brycePhone({ window = "standalone", dpr = BRYCE_DPR, profile = true, uiScale = null, island = OWNER_ISLAND, root = ROOT } = {}) {
  const win = BRYCE_WINDOWS[window];
  if (!ISLAND_ORIENTATION[island]) throw new Error(`bryce-phone: island is ${Object.keys(ISLAND_ORIENTATION).join(" | ")}`);
  if (!win) throw new Error(`bryce-phone: unknown window "${window}" (${Object.keys(BRYCE_WINDOWS).join(" | ")})`);
  if (!Number.isFinite(dpr) || dpr <= 0 || dpr > 4) throw new Error("bryce-phone: dpr must be in (0, 4]");
  if (uiScale !== null && (!Number.isFinite(uiScale) || uiScale < 30 || uiScale > 300)) throw new Error("bryce-phone: uiScale is a percent in [30, 300]");
  const profileName = profile === true ? "live" : profile;
  if (profileName && !OWNER_PROFILES[profileName]) throw new Error(`bryce-phone: unknown profile "${profileName}" (${Object.keys(OWNER_PROFILES).join(" | ")})`);
  const file = profileName ? OWNER_PROFILES[profileName] : null;
  const owner = file ? ownerStore({ root, file }) : { store: { json: {}, raw: {} }, userAgent: null, exportedAt: null };
  const store = { json: { ...owner.store.json }, raw: { ...owner.store.raw } };
  if (uiScale !== null) store.json.uiScale = uiScale;
  const userAgent = owner.userAgent || "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6.2 Mobile/15E148 Safari/604.1";
  const viewport = { width: win.width, height: win.height };
  const portrait = win.height > win.width;
  const oriented = (dimensions) => portrait ? { ...dimensions } : { width: dimensions.height, height: dimensions.width };
  const screen = win.owner ? oriented(PHONE_WINDOWS.device.logicalPortrait) : { ...viewport };
  const nativeScreen = win.owner ? oriented(PHONE_WINDOWS.device.nativePortrait) : null;
  return {
    model: win.owner ? PHONE_WINDOWS.device.model : null, nativeScreen,
    name: `bryce-${window}`, window, owner: win.owner, verified: win.verified,
    viewport, deviceScaleFactor: dpr, insets: { ...win.insets },
    island: portrait ? null : island, screenOrientation: portrait ? { type: "portraitPrimary", angle: 0 } : { ...ISLAND_ORIENTATION[island] },
    contextOptions: { viewport: { ...viewport }, screen,
      deviceScaleFactor: dpr, isMobile: true, hasTouch: true, userAgent },
    store, localStorage: storeEntries(store), profile: file ? { name: profileName, file, exportedAt: owner.exportedAt, uiScale: uiScale === null ? "export" : uiScale } : null,
    uiScale: uiScale ?? (typeof store.json.uiScale === "number" ? store.json.uiScale : null),
    limits: "Chromium emulation: not WebKit, display-mode stays `browser`, no dynamic toolbar. Real-device numbers: phone-bridge `geom` (#5218).",
  };
}

/** In-page (addInitScript): write the profile before the first script reads it; once per origin, so a reload keeps edits. */
export function seedStoreInPage(entries) {
  try {
    if (localStorage.getItem("__bryce-phone-seeded")) return;
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
    localStorage.setItem("__bryce-phone-seeded", "1");
  } catch (_) { /* storage refused: the page boots fresh and readBack says so */ }
}

/** CDP's `landscapeSecondary` as the page spells it (`landscape-secondary`). Pure. */
export function cssOrientation(o) {
  return { type: o.type.replace(/([A-Z])/g, "-$1").toLowerCase(), angle: o.angle };
}

/** In-page (addInitScript): screen.orientation reads `o` while the window is landscape, whatever the emulator last
 *  sent; the prototype getters still read the emulator (`readBackInPage` reports both). */
export function pinOrientationInPage(o) {
  try {
    const so = window.screen && window.screen.orientation;
    if (!so) return;
    const proto = Object.getPrototypeOf(so);
    const native = (k) => Object.getOwnPropertyDescriptor(proto, k).get.call(so);
    const land = () => window.innerWidth > window.innerHeight;
    Object.defineProperty(so, "type", { configurable: true, get: () => (land() ? o.type : native("type")) });
    Object.defineProperty(so, "angle", { configurable: true, get: () => (land() ? o.angle : native("angle")) });
  } catch (_) { /* no ScreenOrientation: the emulator's value stands */ }
}

/**
 * A context + page on his phone: descriptor, seeded profile, and REAL env() insets through CDP
 * (Emulation.setSafeAreaInsetsOverride — what `env(safe-area-inset-*)` reads; injected tokens are not the same thing).
 * The caller navigates. Chromium only.
 */
export async function openBrycePhone(browser, opts = {}) {
  const preset = brycePhone(opts);
  const context = await browser.newContext(preset.contextOptions);
  await context.addInitScript(seedStoreInPage, preset.localStorage);
  // Every Playwright screenshot re-sends ITS metrics (landscape = landscape-primary/90, island LEFT) before the capture,
  // so the CDP override below alone loses the island on the first shot: pin what the page reads as well.
  if (preset.island) await context.addInitScript(pinOrientationInPage, cssOrientation(preset.screenOrientation));
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: preset.insets });
  // Playwright cannot set screen.orientation; this session's metrics override (same size, DPR and screen) adds it.
  const { screen } = preset.contextOptions;
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: preset.viewport.width, height: preset.viewport.height,
    deviceScaleFactor: preset.deviceScaleFactor, mobile: true, screenWidth: screen.width, screenHeight: screen.height,
    screenOrientation: preset.screenOrientation });
  return { context, page, cdp, preset };
}

/** In-page: what the page itself reports, to prove the emulation took (compare with `mismatches`). */
export function readBackInPage() {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;top:env(safe-area-inset-top,0px);left:env(safe-area-inset-left,0px);right:env(safe-area-inset-right,0px);bottom:env(safe-area-inset-bottom,0px)";
  document.documentElement.appendChild(probe);
  const r = probe.getBoundingClientRect();
  probe.remove();
  const css = getComputedStyle(document.documentElement);
  const stored = (k) => { try { return localStorage.getItem("apex26." + k); } catch (_) { return null; } };
  return {
    screen: { width: window.screen.width, height: window.screen.height },
    viewport: { width: innerWidth, height: innerHeight }, deviceScaleFactor: devicePixelRatio,
    insets: { top: Math.round(r.top), left: Math.round(r.left), bottom: Math.round(innerHeight - r.bottom), right: Math.round(innerWidth - r.right) },
    coarse: matchMedia("(pointer:coarse)").matches, hover: matchMedia("(hover:hover)").matches,
    standalone: matchMedia("(display-mode: standalone)").matches, userAgent: navigator.userAgent,
    orientation: screen.orientation ? { type: screen.orientation.type, angle: screen.orientation.angle } : null,
    orientationEmulated: screen.orientation ? (() => { const d = (k) => Object.getOwnPropertyDescriptor(Object.getPrototypeOf(screen.orientation), k).get.call(screen.orientation);
      return { type: d("type"), angle: d("angle") }; })() : null,
    uiScaleVar: css.getPropertyValue("--ui-scale").trim() || null, hudScaleVar: css.getPropertyValue("--hud-scale").trim() || null,
    stored: { uiScale: stored("uiScale"), hudScale: stored("hudScale"), hudBtnScale: stored("hudBtnScale"), textSize: stored("textSize"), steerMode: stored("steerMode"), camMode: stored("camMode") },
  };
}

/** What the page reported that the preset did not ask for. Pure; [] = the emulation took. */
export function mismatches(preset, got) {
  const out = [];
  if (got.viewport.width !== preset.viewport.width || got.viewport.height !== preset.viewport.height) out.push(`viewport ${got.viewport.width}x${got.viewport.height}, wanted ${preset.viewport.width}x${preset.viewport.height}`);
  const screen = preset.contextOptions.screen;
  if (got.screen.width !== screen.width || got.screen.height !== screen.height) out.push(`screen ${got.screen.width}x${got.screen.height}, wanted ${screen.width}x${screen.height}`);
  if (Math.abs(got.deviceScaleFactor - preset.deviceScaleFactor) > 0.01) out.push(`devicePixelRatio ${got.deviceScaleFactor}, wanted ${preset.deviceScaleFactor}`);
  for (const side of ["top", "left", "bottom", "right"]) if (got.insets[side] !== preset.insets[side]) out.push(`env(safe-area-inset-${side}) ${got.insets[side]}, wanted ${preset.insets[side]}`);
  if (!got.coarse) out.push("(pointer: coarse) is false");
  const want = preset.screenOrientation, cssType = want && cssOrientation(want).type;
  if (want && got.orientation && (got.orientation.type !== cssType || got.orientation.angle !== want.angle)) out.push(`screen.orientation ${got.orientation.type}/${got.orientation.angle}, wanted ${cssType}/${want.angle}`);
  for (const [k, v] of Object.entries(preset.localStorage)) {
    const short = k.slice(STORE_PREFIX.length);
    if (short in got.stored && got.stored[short] !== v) out.push(`stored ${short} = ${got.stored[short]}, seeded ${v}`);
  }
  return out;
}

/**
 * Which of his windows a screenshot shows, from its pixel size alone, and its px per CSS px. Pure.
 * 2000x923 → standalone at 2.347; a 2556x1104 image → the Safari tab. `null` window = neither aspect (cropped, or another device).
 */
export function classifyShot(width, height) {
  if (!(width > 0 && height > 0)) throw new Error("classifyShot: width and height must be positive");
  const landscape = width >= height;
  let best = null;
  for (const [name, win] of Object.entries(BRYCE_WINDOWS)) {
    if (!win.owner || (win.width >= win.height) !== landscape) continue;
    const err = Math.abs(width / height - win.width / win.height) / (win.width / win.height);
    if (!best || err < best.err) best = { name, err, win };
  }
  const hit = best.err <= SHOT_ASPECT_TOLERANCE;
  return { window: hit ? best.name : null, orientation: landscape ? "landscape" : "portrait", pxPerCss: hit ? +(width / best.win.width).toFixed(4) : null,
    nearest: best.name, aspectError: +best.err.toFixed(4) };
}

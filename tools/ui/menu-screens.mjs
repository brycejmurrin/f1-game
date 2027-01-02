#!/usr/bin/env node
// menu-screens.mjs — canonical screen routes for layout-audit.mjs.
// @doc Canonical `SCREENS` + `VIEWPORTS` + `OVERLAY_IDS` (library) for the layout tools.
// @skill survey-ui-matrix
import { snapGridRoad, verifyRoadWetness } from "../shot/lib/wx-grid.mjs";
import { CliArgError } from "../lib/cli-args.mjs";
import { createRequire } from "node:module";
import { pickCircuit } from "./circuit-axis.mjs";
import { menuDoor } from "./menu-readiness.mjs";
import { brycePhone, seedStoreInPage } from "../lib/bryce-phone.mjs";
import { SCREEN_IDS, listScreenIds } from "./menu-screen-ids.mjs";
const comparisonPhone = brycePhone({ window: "w844", profile: false });
const ins = (w) => ({ t: w.insets.top, r: w.insets.right, b: w.insets.bottom, l: w.insets.left });

const require = createRequire(import.meta.url);
const { devices } = require("playwright");

// Lighting and camera tuning is reachable from VISUAL STUDIO's disclosed
// ADVANCED VISUALS group. Keep the catalog on the player route: its point is
// to audit a screen in the state a player can actually reach.
async function openVisualTuner(p, tunerId, timeout = 15000) {
  await p.evaluate(() => document.getElementById("pm-open-visual")?.click());
  await p.waitForFunction(() => !document.getElementById("pm-panel-visual").hidden,
    null, { polling: 100, timeout });
  await p.evaluate(() => { if (!document.getElementById("pm-visual-tuners")?.open) document.querySelector("#pm-visual-tuners > summary")?.click(); });
  await p.waitForFunction(() => document.getElementById("pm-visual-tuners")?.open,
    null, { polling: 100, timeout });
  await p.evaluate((id) => document.getElementById(id)?.click(), tunerId);
}

// Two animation frames: a change made in-page (hidden=false, a panel's rows) has
// laid out and painted. Replaces the fixed sleeps that only guessed at it (#13769).
export const settle = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** In-page: a Monza race is live (not finished) and its layers can be reused. */
export function monzaLive() {
  const inf = window.__apex && window.__apex.info && window.__apex.info();
  const res = document.getElementById("results");
  return !!inf && inf.track === "monza" && (inf.state === "race" || inf.state === "count")
    && document.body.classList.contains("in-race") && (!res || res.hidden);
}

function clearSoftCanvas() {
  const c = document.getElementById("game-soft");
  if (c) c.getContext("2d")?.clearRect(0, 0, c.width, c.height);
}

// ONE Monza build per sweep (#13769): a cell after another in-race cell finds the
// race still live (menu-capture closes only the in-race layers between them) and
// reuses it; a cold page or a finished race builds it. Every `liveRace` screen
// enters through here and nowhere else.
export async function enterMonza(p, timeout = 40000, laps = null) {
  const live = await p.evaluate(monzaLive);
  // The sweep is headless: a picture an earlier cell rendered (racehud-night) would stay behind every later one.
  if (!live) await p.evaluate(clearSoftCanvas);
  if (!live) await p.evaluate(async (n) => { await window.__apex.race("monza", null, null, { grid: window.__mmGrid || "tier", laps: n }); }, laps);
  await p.waitForFunction(() => window.__apex.info().track === "monza", null, { polling: 100, timeout });
  await p.evaluate(restoreCamera);
  await p.evaluate(restoreMetrics);
  return !live;
}

// A portrait phone shows "Rotate to landscape to race" and the race stays paused behind it, so a HUD moment or a tuner
// never arrives. Say so at once instead of after a 15-30 s wait per cell (#14311).
const rotateGateUp = () => document.getElementById("rotate-device")?.getAttribute("aria-hidden") === "false";
async function enterRunningMonza(p, laps = null) {
  await enterMonza(p, 40000, laps);
  if (await p.evaluate(rotateGateUp)) throw new Error("the rotate-to-landscape gate holds the race paused in this viewport");
}

// TIME TRIAL at Monza, its own build every time: the player alone, dropped in on a flying lap. The drop-in snapshot
// (#pm-retry-lap reads it) is taken as the clock starts, so `state === "race"` is the wait.
async function enterTimeTrial(p, timeout = 40000) {
  await p.evaluate(async () => { await window.__apex.tt("monza", "day"); });
  if (await p.evaluate(rotateGateUp)) throw new Error("the rotate-to-landscape gate holds the time trial paused in this viewport");
  await p.waitForFunction(() => { const i = window.__apex.info(); return i.track === "monza" && i.state === "race"; },
    null, { polling: 100, timeout });
  await p.evaluate(restoreCamera);
  await p.evaluate(restoreMetrics);
}

// A CAMERA TUNER tab is a real camera pick, saved and kept across races. keepCamera() notes the camera before the first
// tab cell changes it; enterMonza puts it back for every later race cell. sessionStorage: a reset may reload the page.
function keepCamera() {
  if (!sessionStorage.getItem("mmCamera")) sessionStorage.setItem("mmCamera", window.__apex.camera().mode);
}
function restoreCamera() {
  const was = sessionStorage.getItem("mmCamera");
  if (was && window.__apex.camera().mode !== was) window.__apex.camera(was);
}

// The metrics overlay's ON and PAGE are saved picks too (#14743 M2): keepMetrics() notes them before the first cell
// changes them, restoreMetrics() puts them back for every later race cell and at every prepareCell.
export function keepMetrics() {
  if (!sessionStorage.getItem("mmMetrics")) sessionStorage.setItem("mmMetrics", JSON.stringify([GameMetrics.on(), GameMetrics.page()]));
}
export function restoreMetrics() {
  const was = sessionStorage.getItem("mmMetrics");
  if (!was) return;
  const [on, page] = JSON.parse(was);
  GameMetrics.set(on); GameMetrics.setPage(page);
  sessionStorage.removeItem("mmMetrics");
}

// RACE IN PORTRAIT is a saved pick as well: put back at every prepareCell, or the rotate gate would stay down for every
// later portrait cell, which then shoots what its own run alone refuses (#16354).
function keepPortrait() {
  if (!sessionStorage.getItem("mmPortrait")) sessionStorage.setItem("mmPortrait", JSON.stringify(localStorage.getItem("apex26.portraitOk")));
}
export function restorePortrait() {
  const was = sessionStorage.getItem("mmPortrait");
  if (!was) return;
  const value = JSON.parse(was);
  if (value === null) localStorage.removeItem("apex26.portraitOk"); else localStorage.setItem("apex26.portraitOk", value);
  document.body.classList.toggle("rotate-ok", value === "1");
  sessionStorage.removeItem("mmPortrait");
}

/** In-page: an earlier cell left a mode, a session or a car field behind. A quit keeps the field, and the pause card names it. */
export function sessionLeft() {
  const i = window.__apex.info();
  return i.state !== "menu" || i.flow !== "gp" || i.session !== "race" || !!window.__apex.carAt(0);
}

// The survey HUD cells fake a race over "NO RACE" (#15842). Only a boot drops the car field, so load the page again when
// one is left, then put back what the harness set in-page: 3D off, the hidden canvases, the insets, the grid rule, no install tip.
export async function dropSession(p) {
  if (!(await p.evaluate(sessionLeft))) return false;
  const kept = await p.evaluate(() => ({ css: document.documentElement.style.cssText, grid: window.__mmGrid,
    hidden: ["game", "game-soft"].filter((id) => { const c = document.getElementById(id); return !!c && getComputedStyle(c).visibility === "hidden"; }) }));
  await p.reload({ waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => !!(window.__apex && window.__apex.race) && typeof SurveyHud !== "undefined", null, { polling: 100, timeout: 60000 });
  await p.evaluate((k) => {
    window.__apex.headless(true);
    document.documentElement.style.cssText = k.css;
    if (k.grid) window.__mmGrid = k.grid;
    for (const id of k.hidden) { const c = document.getElementById(id); if (c) c.style.visibility = "hidden"; }
    for (const id of ["ios-install", "install-chip"]) { const tip = document.getElementById(id); if (tip) tip.hidden = true; }
  }, kept);
  return true;
}

// A CAREER'S OWN ROUND 1, finished: the hub's GO RACING, the sheet, a simulated qualifying, the grid. The slot is named, as a
// sweep has used all three by now and a start with none free is refused. __apex.race() cannot do this: it leaves the career.
const ROUND_SLOT = 2;
async function finishCareerRound(p, id) {
  await p.evaluate(clearSoftCanvas);
  const up = await p.evaluate((slot) => {
    window.__apex.career({ teamId: "haas", seat: 1, seed: 42, slot });
    const s = window.__apex.careerState();
    return !!s && s.team === "haas" && s.round === 0;
  }, ROUND_SLOT);
  if (!up) throw new Error(id + ": the career did not start at round 1");
  await p.waitForSelector("#career:not([hidden]) #cr-go:not([hidden])", { timeout: 15000 });
  await p.click("#cr-go");
  await p.waitForSelector("#race-settings:not([hidden])", { timeout: 15000 });
  await p.click("#rs-go");
  await p.waitForSelector("#quali:not([hidden])", { timeout: 60000 });
  await p.click("#q-sim");
  await p.click("#q-go");
  await p.waitForFunction(() => ["race", "count"].includes(window.__apex.info().state) && !!window.__apex.carAt(0), null, { polling: 100, timeout: 40000 });
  await p.evaluate(restoreCamera);
  await p.evaluate(restoreMetrics);
  await p.evaluate(() => { const a = window.__apex; a.go(); a.setLap(a.info().lapsTarget); a.finishRace(); });
  await p.waitForSelector("#results:not([hidden])", { timeout: 20000 });
  if (await p.evaluate(() => window.__apex.careerState().round) !== 1) throw new Error(id + ": round 1 was not scored");
}

// THE PLAYER'S PAUSE DOOR (#13925 m1): the HUD's own pause button (#pausebtn,
// shown at race start) runs setPaused(true), which shows #pausemenu through
// Screens. Un-hiding the sheet by hand drew the archive's pause → HUD edge
// backwards. Clicked in-page: the game loop is running, and Playwright's
// actionability checks on a rendering page outlast the cell budget.
//
// A reused live race (enterMonza) can still show SETTINGS from the previous
// step: closing a tuner (#ct-close) returns to the settings sheet, which covers
// the pause card, so a #pausebtn tap paused nothing new and #pausemenu stayed
// hidden (ui-scale "UI inspector maps camera and lighting tuner inputs", train
// #13949). Leave the sheet by its own BACK door first, as a player would, and
// tap #pausebtn only when the pause card is not already up.
export async function openPause(p, timeout = 15000) {
  await p.evaluate(async () => {
    const sheet = document.getElementById("pmsettings");
    for (let i = 0; i < 8 && sheet && !sheet.hidden; i++) {
      document.getElementById("pm-settings-close").click();
      await new Promise((r) => requestAnimationFrame(r));
    }
    if (document.getElementById("pausemenu").hidden) document.getElementById("pausebtn").click();
  });
  await p.waitForFunction(() => !document.getElementById("pausemenu").hidden, null, { polling: 100, timeout });
}

export const VIEWPORTS = [
  // Native-density iPhone 15 captures. The measured Safari viewport is shorter than its screen.
  ...[["ios-iphone-portrait", "portrait"], ["ios-iphone-landscape", "standalone"], ["ios-iphone-landscape-safari", "safari"]].map(([name, window]) => {
    const p = brycePhone({ window, profile: false });
    return [name, p.contextOptions, p.verified, ins(p), { nativeDensity: true }];
  }),
  // iPhone 12-14 and most Android phones in landscape: 844x390 full screen. The
  // 852x368 / 852x393 cells above straddle it but never land ON it, and a
  // title-screen overlap (INSTALL APP over ANIMATE BACKGROUND) showed only here
  // (found by hand in Chrome DevTools emulation, 2026-10-05).
  ["ios-iphone-landscape-844", { ...devices["iPhone 13 landscape"], viewport: comparisonPhone.viewport, screen: comparisonPhone.contextOptions.screen },
    "iPhone 13 full-screen geometry, 844x390 CSS; browser toolbar excluded",
    ins(comparisonPhone)],
  // THE OWNER'S PHONE (tools/lib/bryce-phone.mjs, issue #5262). Named `bryce-*` so an `ios-*` glob never picks them
  // up. The 5th element marks the cell: seedOwnerProfile() then boots it on his live settings export (UI SIZE 70 %),
  // and layout-audit sets real env() insets and prints the PAINTED sizes (tools/lib/paint-floor.mjs).
  ...["standalone", "portrait", "safari", "safari-short"].map((w) => {
    const p = brycePhone({ window: w, profile: false });
    return [p.name, { ...p.contextOptions }, `Bryce's iPhone, ${w.startsWith("safari") ? "Safari tab" : "Home Screen app"} ${p.viewport.width}x${p.viewport.height}, his live settings export — ${p.verified}`,
      ins(p), { nativeDensity: true, bryce: w }];
  }),
  ["ios-ipad-portrait",     { ...devices["iPad Pro 11"], deviceScaleFactor: 1 },
    "wide sheet, tall window: the case that wants bands, not columns"],
  ["ios-ipad-landscape",    { ...devices["iPad Pro 11 landscape"], deviceScaleFactor: 1 },
    "wide and short: the two-column case at its smallest"],
  ["desktop-1280x800",      { viewport: { width: 1280, height: 800 } },
    "a small laptop"],
  ["desktop-1440x900",      { viewport: { width: 1440, height: 900 } },
    "the common desktop"],
  ["desktop-macbook-pro-16-m4", {
    viewport: { width: 1728, height: 1117 }, screen: { width: 1728, height: 1117 }, deviceScaleFactor: 2,
  }, "16-inch MacBook Pro (2024, M4 Pro/Max), full display at default Retina scale", undefined, { nativeDensity: true }],
  ["desktop-1920x1080",     { viewport: { width: 1920, height: 1080 } },
    "full screen on a 1080p monitor"],
  ["desktop-windowed-1920x937", { viewport: { width: 1920, height: 937 } },
    "the same monitor with browser chrome — 143px less"],
  ["desktop-narrow-860x560", { viewport: { width: 860, height: 560 } },
    "a small window, or a maximised one at 125% zoom"],
  ["desktop-portrait-1080x1920", { viewport: { width: 1080, height: 1920 } },
    "a rotated monitor: portrait window, and the select sheet is tall"],
];

/* The DUEL and GRID rows live inside RACE SETTINGS' collapsed FIELD fold
   (<details id="rs-fold-field">), so a click or selectOption on them timed out
   on a hidden control — duelpicker and quali were SKIPPED in every sweep
   (2026-09-30). Open the fold the way a player does before reaching in. */
async function openFieldFold(p) {
  const shut = await p.evaluate(() => { const d = document.getElementById("rs-fold-field"); return !!d && !d.open; });
  if (shut) { await p.click("#rs-fold-field-sum"); await p.waitForFunction(() => document.getElementById("rs-fold-field").open, null, { timeout: 5000, polling: 100 }); }
}

/** Garage shell visibility precedes its deferred tab build; wait for the requested view. */
export async function openGarageTab(p, tab) {
  await p.click("#mb-garage");
  await p.waitForSelector('#carsetup:not([hidden]):not([aria-busy="true"])', { timeout: 60000 });
  // aria-busy covers the tab build, not the arrival fade. Wait for the
  // Garage panel itself before opening another layer on top of it.
  await p.waitForFunction(() => {
    const panel = document.getElementById("cs-inner");
    return panel?.offsetHeight > 0 && getComputedStyle(panel).opacity === "1" &&
      document.getElementById("cs-arrival").hidden;
  }, null, { polling: 100, timeout: 60000 });
  await p.waitForSelector(`#cs-tab-${tab}`, { state: "attached", timeout: 15000 });
  // Catalog routes activate an exact native control, as the existing garage
  // recipes did. Pointer actionability is measured separately by the inspector.
  // A short landscape or narrow portrait sheet hides #cs-tabs behind the #cs-category
  // chooser (css/carsetup.css), so pick through whichever control the layout shows.
  const chooser = p.locator("#cs-category");
  if (await chooser.count() && await chooser.isVisible()) await chooser.selectOption(tab);
  else await p.evaluate(id => document.getElementById(id).click(), `cs-tab-${tab}`);
  await p.waitForSelector(`#cs-tab-${tab}[aria-selected="true"]`, { state: "attached", timeout: 15000 });
  await p.waitForSelector(`#cs-options[aria-labelledby="cs-tab-${tab}"] > *`, { state: "attached", timeout: 15000 });
}

// SETTINGS on one page, by the player's doors: the title button, then the page's rows in order.
async function openSettingsPage(p, doors, panel, timeout = 15000) {
  await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout });
  for (const door of doors) await p.click(door);
  await p.waitForSelector(`${panel}:not([hidden])`, { timeout });
}

/** In-page: click `<summary>`s until `foldId` is the only open <details> in `panelSel` (its ancestors stay open). */
export function isolateFold([panelSel, foldId]) {
  const panel = document.querySelector(panelSel), want = document.getElementById(foldId);
  if (!panel || !want || !panel.contains(want)) return false;
  const press = (d) => [...d.children].find((c) => c.tagName === "SUMMARY")?.click();
  for (const d of panel.querySelectorAll("details")) if (d.open !== d.contains(want)) press(d);
  return true;
}

/** In-page: scroll the fold's summary to the top of its pane, then say whether the fold is shot-ready:
 *  no other fold open, the summary on screen, and the first row under it inside the window. */
export function foldFramed([panelSel, foldId]) {
  const panel = document.querySelector(panelSel), want = document.getElementById(foldId);
  if (!panel || !want || !want.open) return false;
  if ([...panel.querySelectorAll("details")].some((d) => d.open && !d.contains(want) && !want.contains(d))) return false;
  const summary = [...want.children].find((c) => c.tagName === "SUMMARY");
  summary.scrollIntoView({ block: "start", behavior: "instant" });
  const inside = (r) => r.height > 0 && r.top >= -1 && r.top + Math.min(r.height, 24) <= innerHeight;
  const body = summary.nextElementSibling;
  // The first painted row: the body itself for a flat fold, its first laid-out child for a wrapped one.
  const kids = body ? [...body.children].filter((c) => c.getBoundingClientRect().height > 0) : [];
  const row = body?.getAttribute("role") === "group" || body?.id === "adv-extra" ? kids[0] : body;
  return !!row && inside(summary.getBoundingClientRect()) && inside(row.getBoundingClientRect());
}

/** One settings fold open and framed. Throws when it never gets there, so a closed fold is never filed as its shot. */
export async function openFold(p, panelSel, foldId, timeout = 15000) {
  // The METRICS, CAMERA FEEL and COCKPIT folds mount when their owners load, after the panel shows.
  await p.waitForSelector(`${panelSel} #${foldId}`, { state: "attached", timeout });
  if (!(await p.evaluate(isolateFold, [panelSel, foldId]))) throw new Error(`fold #${foldId} is not in ${panelSel}`);
  await p.waitForFunction(foldFramed, [panelSel, foldId], { polling: 100, timeout });
}

// Every settings fold with its own archive shot: [id, name, page doors, panel, <details> id] (#13736 S3).
const AUDIO = [["#pm-audio"], "#audioset"], DRIVING = [["#pm-open-driving"], "#pm-panel-driving"];
const DISPLAY = [["#pm-open-display"], "#pm-panel-display"];
const APPEARANCE = [["#pm-open-appearance"], "#pm-panel-appearance"], CREDITS = [["#pm-open-credits"], "#pm-panel-credits"];
const SETTINGS_FOLDS = [
  ["audioset-music", "Music & sound — music", ...AUDIO, "as-music-details"],
  ["audioset-sound", "Music & sound — sound", ...AUDIO, "as-sound-details"],
  ["audioset-radio", "Music & sound — team radio", ...AUDIO, "as-radio-details"],
  ["audioset-announcer", "Music & sound — announcer", ...AUDIO, "as-ann-details"],
  ["audioset-engine", "Music & sound — engine tone", ...AUDIO, "as-engine-details"],
  ["audioset-tracks", "Music & sound — your tracks", ...AUDIO, "as-tracks-details"],
  ["settingsdriving-aids", "Settings — driving aids fold", ...DRIVING, "adv-aids-details"],
  ["settingsdriving-braking", "Settings — braking cues", ...DRIVING, "pm-braking-cues"],
  ["settingsdisplay-hud", "Settings — HUD layout", ...DISPLAY, "pm-hud-details"],
  ["settingsdisplay-metrics", "Settings — metrics", ...DISPLAY, "pm-metrics-details"],
  ["settingsdisplay-camfeel", "Settings — camera feel", ...DISPLAY, "pm-camfeel"],
  ["settingsdisplay-cockpit", "Settings — cockpit", ...DISPLAY, "pm-cockpit"],
  ["advanced-more", "Advanced — input tuning & car handling", ["#pm-open-controls", "#pm-advanced"], "#advanced", "adv-details"],
  ["settingsappearance-general", "Settings — appearance, general", ...APPEARANCE, "pm-general"],
  ["settingsappearance-pausemenu", "Settings — appearance, pause menu", ...APPEARANCE, "pm-pausemenu"],
  ["settingsappearance-titlescreen", "Settings — appearance, title screen", ...APPEARANCE, "pm-titlescreen"],
  ["settingscredits-software", "About & credits — software", ...CREDITS, "credits-software"],
  ["settingscredits-fonts", "About & credits — fonts", ...CREDITS, "credits-fonts"],
  ["settingscredits-assets", "About & credits — assets", ...CREDITS, "credits-assets"],
];

// The screen arranger over the Pause card, by the player's door: Appearance → Arrange a screen → Pause menu (#13736 S7).
// Its own CANCEL (the Escape door ui-reset presses) hides the card again and returns to Appearance.
async function openArranger(p) {
  await openSettingsPage(p, ["#pm-open-appearance"], "#pm-panel-appearance");
  await p.waitForSelector("#appearance-arrange-screen", { state: "attached", timeout: 15000 });
  await p.click("#appearance-show-screen-layouts");
  await p.selectOption("#appearance-arrange-screen", "pausemenu");
  await p.click("#pm-panel-appearance .arrange-route");
  await p.waitForSelector("#screen-arranger[open]", { timeout: 15000 });
  await settle(p);
}

// The livery editor's area tabs (js/garage/livery-design-editor.js AREAS), minus their labels (#13736 G6).
const LIVERY_AREAS = ["quick", "body", "cover", "wings", "fin", "marks", "cockpit", "wheels", "running", "helmet"];

/** In-page: bring the area's tab to the top of the sheet, then say whether one of its controls is really on screen.
 *  At rest a landscape phone shows only the pane's heading above the pinned CANCEL / SAVE row. */
export function liveryAreaFramed(area) {
  const tab = document.getElementById("cs-liv-tab-" + area), pane = document.getElementById("cs-liv-pane-" + area);
  if (!tab || !pane || pane.hidden) return false;
  const strip = tab.parentElement, controls = [...pane.querySelectorAll("button, input, select")];
  // Only the strip moves sideways: scrollIntoView on the tab also shifted the whole sheet a few px.
  const top = (el, block) => {
    el.scrollIntoView({ block, inline: "nearest", behavior: "instant" });
    for (let e = strip.parentElement; e; e = e.parentElement) if (e.scrollLeft) e.scrollLeft = 0;
  };
  const painted = () => controls.some((el) => {
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = r.width > 0 && r.height > 0 ? document.elementFromPoint(x, y) : null;
    return !!hit && (hit === el || el.contains(hit) || !!el.closest("label")?.contains(hit));
  });
  const t = tab.getBoundingClientRect(), s = strip.getBoundingClientRect();
  strip.scrollTo({ left: strip.scrollLeft + t.left + t.width / 2 - (s.left + s.width / 2), behavior: "instant" });
  top(strip, "start");
  if (painted()) return true;
  // A long blurb (HELMET) fills a short sheet: move on to the first control.
  const first = controls.find((el) => el.getBoundingClientRect().height > 0);
  if (first) top(first, "center");
  return painted();
}

/** GARAGE → LIVERY → CREATE → one area tab. The editor remembers its last tab, so the tab is always pressed. */
export async function openLiveryArea(p, area, timeout = 15000) {
  await openGarageTab(p, "livery");
  await p.waitForSelector(".cs-liv-create", { state: "attached", timeout });
  await p.evaluate(() => document.querySelector(".cs-liv-create").click());
  await p.waitForSelector(`#cs-liv-tab-${area}`, { state: "attached", timeout });
  await p.evaluate((id) => document.getElementById(id).click(), `cs-liv-tab-${area}`);
  await p.waitForSelector(`#cs-liv-tab-${area}[aria-selected="true"]`, { state: "attached", timeout });
  await p.waitForSelector(`#cs-liv-pane-${area}:not([hidden])`, { timeout });
  await p.waitForFunction(liveryAreaFramed, area, { polling: 100, timeout });
}

// DATA HUB on one tab, settled (#13909 m1): the hub's own done signal, not a
// sleep. #dh-panel names the tab it shows (aria-labelledby) and holds
// aria-busy="true" while that tab's load is in flight (#13930); a settled
// panel has content (rows, an error block or the export form). EXPORT is a
// region, not a tab, so it carries no aria-selected. `tab` null = the tab the
// door opens on (SCHEDULE).
export async function openDataTab(p, tab, timeout = 15000) {
  await p.click(menuDoor("datahub").firstClick); await p.waitForSelector("#datahub:not([hidden])", { timeout });
  if (tab) await p.evaluate((t) => document.getElementById("dh-tab-" + t)?.click(), tab);
  await p.waitForFunction((t) => {
    const panel = document.getElementById("dh-panel"), id = panel?.getAttribute("aria-labelledby") || "";
    if (!panel || panel.getAttribute("aria-busy") === "true" || !panel.firstElementChild) return false;
    if (!t) return id.startsWith("dh-tab-");
    return id === "dh-tab-" + t && (t === "export" || document.getElementById(id)?.getAttribute("aria-selected") === "true");
  }, tab || null, { polling: 100, timeout });
}

// Contract offers exist only after a finished season rolls over. Career.rollover
// refuses a season still in progress (#9049), and a fresh __apex.career() is
// round 0, so careerRollover() returns null and #cr-go takes GO RACING. Close
// the calendar on the live save first (the same door tests/specs/ui-audit.spec.js
// uses), then open the sheet through CareerUI. #cr-go stays the boot stub until
// CareerScreen.create rebinds it, and a click in that window never reaches offers.
// `slot`: overwrite that DRIVER slot instead of the first free one (null when all three are used).
export function prepareCareerOffers(slot) {
  const apex = window.__apex;
  if (!apex || typeof apex.career !== "function" || typeof apex.careerRollover !== "function") {
    return { ok: false, reason: "__apex career hooks are not available" };
  }
  apex.career({ teamId: "haas", seat: 1, seed: 42, ...(slot == null ? null : { slot }) });
  const live = apex.career();
  if (!live || !live.season || typeof live.season !== "object") return { ok: false, reason: "career did not start" };
  const state = typeof apex.careerState === "function" ? apex.careerState() : null;
  if (!state) return { ok: false, reason: "career state is not available" };
  const rounds = state.rounds;
  if (!(typeof rounds === "number" && rounds > 0)) return { ok: false, reason: "calendar is empty" };
  live.season.round = rounds;
  const rolled = apex.careerRollover();
  const offers = rolled && Array.isArray(rolled.offers) ? rolled.offers.length : 0;
  if (!rolled) return { ok: false, reason: "rollover refused the season" };
  if (!offers) return { ok: false, reason: "rollover produced no offers" };
  return { ok: true, offers };
}

// The offers door lives on the object CareerUI.create returns, inside game.js,
// so a page script cannot call it. #cr-go is that door: the boot stub re-fires
// the real handler after CareerScreen.create rebinds it, and pending offers
// outrank GO RACING.
export function clickCareerOffersGo() {
  const go = document.getElementById("cr-go");
  if (!go || typeof go.click !== "function") return false;
  go.click();
  return true;
}

// THE FILLED CAREER STATES AND THE RESTORE PREVIEW (#14312). Each cell writes a save, so they sort after every other menu
// cell, and each names its slot: a sweep's careerhub, careerhistory and careeroffers cells have used all three DRIVER
// slots by then, and a start with no slot is refused. The last one leaves the save careeroffers leaves today.
const OFFERS_SLOT = 2;

async function closedSeason(p, id) {
  const prep = await p.evaluate(prepareCareerOffers, OFFERS_SLOT);
  if (!prep || prep.ok !== true) throw new Error(`${id}: ${(prep && prep.reason) || "could not close a season"}`);
}

async function openCareerHire(p) {
  const up = await p.evaluate(() => {
    const c = window.__apex.career({ flavour: "myteam", hire: "NKM", seed: 4242, slot: 0 });
    const hire = c && c.flavour === "myteam" && c.roster && c.roster[0];
    if (!hire) return false;
    hire.left = 0;
    hire.pending = { kind: "renew", ask: hire.salary + Career.HIRE_MIN };
    Career.save();
    window.__apex.career(true);
    return !!window.__apex.careerHire();
  });
  if (!up) throw new Error("careerhub-hire: the hire is not out of contract");
  await p.click("#cr-go");   // REVIEW DRIVERS: brings the heading up and focuses it
  await p.waitForFunction(() => document.activeElement?.id === "cr-hire-heading"
    && !!document.getElementById("cr-rehire") && document.querySelectorAll("#career .cr-seats .cr-seat").length > 0,
  null, { polling: 100, timeout: 15000 });
}

// A career retired after one full season: its read-only SUMMARY (#13736 C5). It sorts after the two slot-list cells, which
// would show the ended save, and the next cell starts over it.
async function openEndedCareer(p) {
  await closedSeason(p, "career-ended");
  if (await p.evaluate(() => Career.retire()) !== true) throw new Error("career-ended: the career was not retired");
  await p.evaluate(() => { window.__apex.career(true); });
  await p.waitForSelector("#cr-ended", { state: "attached", timeout: 15000 });
  await p.click("#cr-go");   // CAREER SUMMARY
  await p.waitForSelector("#career-history:not([hidden]) #ch-ended", { timeout: 15000 });
}

async function openSlotsWithCareer(p, id) {
  const up = await p.evaluate(() => window.__apex.career({ teamId: "haas", seat: 1, seed: 42, slot: 0 })?.flavour === "driver");
  if (!up) throw new Error(id + ": the career did not start");
  await p.click("#cr-slots");
}

/** In-page: RESTORE is armed, and its IMPORT? button with the review under it is on screen. */
export function importFramed(sel) {
  const b = document.querySelector(sel);
  if (!b || !b.classList.contains("armed") || b.textContent !== "IMPORT?") return false;
  b.scrollIntoView({ block: "start", behavior: "instant" });
  const r = b.getBoundingClientRect();
  return r.height > 0 && r.top >= -1 && r.bottom <= innerHeight && /Review restore/.test(b.parentElement.textContent);
}

// RESTORE DRIVER CAREER SAVES with a backup of these very saves picked: armed, never pressed again (that applies it).
async function openCareerImport(p) {
  await openSlotsWithCareer(p, "career-import");
  const text = await p.evaluate(() => CareerBackup.serialize(CareerBackup.build([])));
  const sel = '#cr-left [data-cr-act="import"]';
  const [chooser] = await Promise.all([p.waitForEvent("filechooser", { timeout: 15000 }), p.click(sel)]);
  await chooser.setFiles({ name: "apex26-career-backup.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await p.waitForFunction(importFramed, sel, { polling: 100, timeout: 15000 });
}

async function openFilledSlots(p) {
  await openSlotsWithCareer(p, "career-slots-filled");
  await p.click("#career .cr-slot.used.active .cr-slot-del");   // once: the second press deletes the save
  await p.waitForFunction(() => {
    const del = document.querySelector("#career .cr-slot.used.active .cr-slot-del.armed");
    return !!del && del.textContent === "DELETE?" && window.__apex.careerSlots("driver")[0].used;
  }, null, { polling: 100, timeout: 15000 });
}

async function openOfferPreview(p) {
  await closedSeason(p, "careeroffers-preview");
  if (await p.evaluate(clickCareerOffersGo) !== true) throw new Error("careeroffers-preview: #cr-go is not available");
  await p.click("#career-offers:not([hidden]) .co-offer:not(.staying)");
  await p.waitForFunction(() => {
    const body = document.getElementById("co-body");
    return /COMPARE YOUR MOVE/.test(body.textContent) && [...document.querySelectorAll("#career-offers button")].some((b) => b.textContent === "SIGN CONTRACT");
  }, null, { polling: 100, timeout: 15000 });
}

async function openFilledHistory(p) {
  await closedSeason(p, "careerhistory-filled");
  await p.click("#cr-history");
  await p.waitForSelector("#career-history:not([hidden])", { timeout: 15000 });
  // The archived season sits under the totals: bring its row above the sheet's fade.
  const row = await p.evaluate(() => {
    const first = document.getElementById("ch-seasons")?.nextElementSibling;
    if (!window.__apex.career().history.length || !first) return false;
    first.scrollIntoView({ block: "center", behavior: "instant" });
    return true;
  });
  if (!row) throw new Error("careerhistory-filled: no archived season");
}

/** In-page: a small apex26-save v1 file with all four sections, as JSON text. SaveFile.write builds the envelope. */
export function backupFileText() {
  const w = SaveFile.write({
    settings: { format: "apex26-settings-v1", settings: { appearance: { uiTheme: "dark" }, driving: { lineBrakeCue: "on" } },
      progress: { howtoSeen: true } },
    garage: { format: "apex26-garage-v1", garage: { "cset.haas": {} } },
    career: { format: "apex26-career-v1", careers: { "career.driver.0": { v: 2, flavour: "driver", team: "haas" } } },
  });
  if (!w.ok || Object.keys(w.file.sections).length !== 4) throw new Error("settingsfiles-load: the backup file was not built");
  return JSON.stringify(w.file);
}

// The picker is an <input type=file> made on the click. The review never applies: APPLY FILE is not pressed.
async function openRestorePreview(p) {
  await openSettingsPage(p, ["#pm-open-files"], "#pm-panel-files");
  await p.click("#pm-files-show-restore");
  await p.waitForSelector("#pm-file-load", { timeout: 15000 });
  const text = await p.evaluate(backupFileText);
  const [chooser] = await Promise.all([p.waitForEvent("filechooser", { timeout: 15000 }), p.click("#pm-file-load")]);
  await chooser.setFiles({ name: "apex26-save.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await p.waitForFunction(() => document.querySelectorAll("#pm-file-preview:not([hidden]) input[type=checkbox]:checked").length === 4
    && document.getElementById("pm-file-load").textContent === "APPLY FILE", null, { polling: 100, timeout: 15000 });
  // A landscape phone fits the ticks and APPLY FILE only with the review at the foot of the pane.
  await p.evaluate(() => document.getElementById("pm-file-load").scrollIntoView({ block: "end", behavior: "instant" }));
}

// A cold live Garage needs rendered frames to open Studio. Keep rendering
// through the subject switch and the first composited frame, even in surveys.
async function openPhotoStudio(p, source, whileRendering = null) {
  const was = await p.evaluate(() => window.__apex.headless());
  try {
    await p.evaluate(() => { window.__apex.headless(false); document.getElementById("mb-photo").click(); });
    if (source === "home-track") {
      await p.selectOption("#photo-studio:not([hidden]) #ps-subject", "circuit", { timeout: 90000 });
    }
    await p.waitForFunction((wanted) => {
      const state = PhotoStudio.state();
      return state.open && state.source === wanted && document.getElementById("overlay").dataset.homeReady === "1";
    }, source, { polling: 250, timeout: 90000 });
    await p.evaluate(() => window.__apex.awaitPresent(30000));
    if (whileRendering) await whileRendering();
  } finally {
    await p.evaluate((h) => window.__apex.headless(h), was);
  }
}

// A tap made in-page: on a large window the scene behind keeps drawing, and Playwright's actionability checks
// outlast the cell budget (a 1440x900 studio timed out on #ps-capture). A missing or disabled control throws.
function pressControl(id) {
  const b = document.getElementById(id);
  if (!b || b.disabled) return false;
  b.click();
  return true;
}
async function tapInPage(p, id) {
  if (await p.evaluate(pressControl, id) !== true) throw new Error(`#${id} could not be pressed`);
}

// CAPTURE in the Home studio, still rendering: the shot is read from a drawn frame. A finished capture opens YOUR PHOTO
// by itself (REVIEW PHOTO is the way back to it), so no second tap. The Home scene moves its own camera, so a second
// visit opened on a blurred close-up: the first shot preset sets the framing. A refused capture throws with the studio's own words.
async function openPhotoReview(p) {
  await openPhotoStudio(p, "home", async () => {
    await p.evaluate(() => document.querySelector("#ps-shots button").click());
    await p.evaluate(() => window.__apex.awaitPresent(60000));
    await tapInPage(p, "ps-capture");
    await p.waitForFunction(() => !PhotoStudio.state().busy, null, { polling: 250, timeout: 120000 });
  });
  const said = await p.evaluate(() => (PhotoStudio.state().captured ? "" : document.getElementById("ps-message").textContent || "no photo"));
  if (said) throw new Error("photo review: " + said);
  await p.waitForFunction(() => {
    const img = document.getElementById("ps-preview");
    return !document.getElementById("ps-group-photo").hidden && !img.hidden && img.complete && img.naturalWidth > 0;
  }, null, { polling: 100, timeout: 15000 });
}

/** In-page: note the menu photo, its framing and the Home scene. The frame editor needs a stored photo, and storing one
 *  changes the title behind every later cell. */
export function keepMenuPhoto() {
  window.__mmPhoto = { scene: AppearanceStudio.scene(),
    slots: ["landscape", "portrait"].map((slot) => [slot, PhotoStudio.background(slot), PhotoStudio.frame(slot)]) };
}
/** In-page: put them back when the frame dialog closes, which is the first thing every tool's title reset does. */
export function restoreMenuPhotoOnClose() {
  document.getElementById("photo-frame-editor").addEventListener("close", () => {
    const was = window.__mmPhoto;
    for (const [slot, image, frame] of was.slots) {
      if (PhotoStudio.background(slot) === image) continue;
      PhotoStudio.setBackground(image, slot);
      if (image) PhotoStudio.setFrame(frame, slot);
    }
    AppearanceStudio.setScene(was.scene.mode, was.scene.motion);
  }, { once: true });
}

async function openPhotoFrame(p) {
  await openPhotoReview(p);
  await p.evaluate(keepMenuPhoto);
  await tapInPage(p, "ps-background");   // USE AS MENU BACKGROUND, which also unfolds MENU BACKGROUNDS
  await p.waitForFunction(() => PhotoStudio.state().background && document.getElementById("ps-background-slots").open,
    null, { polling: 100, timeout: 15000 });
  await tapInPage(p, "ps-adjust-background");
  await p.waitForSelector("#photo-frame-editor[open]", { timeout: 15000 });
  await p.evaluate(restoreMenuPhotoOnClose);
  // The stage paints the photo once its size is known.
  await p.waitForFunction(() => {
    const dlg = document.getElementById("photo-frame-editor"), src = PhotoStudio.background();
    return dlg.offsetHeight > 0 && dlg.style.getPropertyValue("--pfe-image").includes("data:image/") && PhotoStudio.imageAspect(src) > 0;
  }, null, { polling: 100, timeout: 15000 });
}

// GARAGE → TUNE → SAVED SETUPS with one setup saved and its apply previewed (#14313).
const PRESETS = '#carsetup [aria-label="Named mechanical setups"]';

/** In-page: the picker holds the saved setup, and its CONFIRM APPLY is on screen. */
export function presetFramed([panelSel, name]) {
  const panel = document.querySelector(panelSel), pick = panel?.querySelector("select");
  const apply = [...(panel?.querySelectorAll("button") || [])].find((b) => b.textContent === "CONFIRM APPLY");
  if (!pick || !apply || !pick.value || !pick.selectedOptions[0].textContent.startsWith(name)) return false;
  // A landscape phone's pane is shorter than picker to button: the button wins, over the "Saved <date>" line.
  apply.scrollIntoView({ block: "end", behavior: "instant" });
  const r = apply.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return r.height > 0 && !!hit && (hit === apply || apply.contains(hit));
}

/** In-page: drop the saved setup from the store and leave the panel as drawn, so a later garage cell has none. */
export function dropPreset(panelSel) {
  const id = document.querySelector(panelSel).querySelector("select").value, store = GameStore.store;
  const team = Teams.LIST.find((t) => SetupPresets.list(store, t.id).some((r) => r.id === id));
  return !!team && SetupPresets.remove(store, team.id, id).ok;
}

async function openSetupPresets(p, name = "Monza low drag") {
  await openGarageTab(p, "tune");
  await p.fill(`${PRESETS} input[aria-label="Setup name"]`, name);
  await p.click(`${PRESETS} button:text-is("SAVE CURRENT SETUP")`);
  await p.click(`${PRESETS} button:text-is("PREVIEW APPLY")`);
  await p.waitForFunction(presetFramed, [PRESETS, name], { polling: 100, timeout: 15000 });
  if (await p.evaluate(dropPreset, PRESETS) !== true) throw new Error("garagetune-presets: the saved setup was not removed");
}

async function openGarageCamera(p) {
  await openGarageTab(p, "engine");
  await tapInPage(p, "cs-cam");
  await p.waitForSelector('#cs-cam[aria-expanded="true"]', { timeout: 15000 });
  await p.waitForSelector("#cs-cam-panel:not([hidden])", { timeout: 15000 });
}

async function openCustomize(p) {
  await openGarageTab(p, "team");
  // EDIT MY TEAM is rendered by the TEAM tab (js/garage/setup-sheet.js), not the
  // LIVERY one — an easy thing to assume wrong, and it costs a whole cell.
  await p.waitForSelector("#cs-customize", { state: "attached", timeout: 15000 });   // same race as teampicker
  await p.evaluate(() => document.getElementById("cs-customize")?.click());
  await p.waitForFunction(() => {
    const dialog = document.querySelector("#customize[open]:not([hidden])");
    return dialog?.offsetHeight > 0 && getComputedStyle(dialog).opacity === "1";
  }, null, { polling: 100, timeout: 60000 });
}

// TRACK DESIGNER, on its last pane or on `pane`: its tab, or the Workspace chooser a small screen shows instead.
async function openDesigner(p, pane = null) {
  await p.click("#mb-designer"); await p.waitForSelector("#trackdesigner:not([hidden])", { timeout: 15000 });
  await p.waitForFunction(() => typeof TrackDesigner !== "undefined" && TrackDesigner.isOpen() && !TrackDesigner.state().pending, null, { polling: 100, timeout: 15000 });
  if (!pane) return;
  const chooser = p.locator("#trackdesigner .td-workspace-picker > select");
  if (await chooser.count() && await chooser.isVisible()) await chooser.selectOption(pane);
  else await p.click("#td-tab-" + pane);
  await p.waitForSelector(`#td-tab-${pane}[aria-selected="true"]`, { state: "attached", timeout: 15000 });
  await p.waitForSelector(`#td-pane-${pane}:not([hidden])`, { timeout: 15000 });
}

// DESIGN on its SCENERY mode: themes, atmosphere and objects.
async function openDesignerScenery(p) {
  await openDesigner(p, "design");
  await p.click('#trackdesigner button[data-mode="scenery"]');
  await p.waitForSelector("#td-scenery-panel-themes", { timeout: 15000 });
  // A phone shows the map and the actions first: bring the panel's tabs to the top of the rail.
  await p.evaluate(() => document.getElementById("td-scenery-tab-themes").scrollIntoView({ block: "start", behavior: "instant" }));
  await settle(p);
}

/** In-page: press DELETE on the saved circuit's card once; true when it then asks DELETE? on screen. The list is redrawn. */
export function armCircuitDelete(id) {
  const del = () => [...document.querySelectorAll("#td-pane-library .td-card")].find((c) => c.dataset.trackId === id)
    ?.querySelector(".td-chips button:last-child");
  if (!del()) return false;
  if (del().textContent === "DELETE") del().click();
  const b = del();
  if (!b || b.textContent !== "DELETE?") return false;
  b.scrollIntoView({ block: "center", behavior: "instant" });
  const r = b.getBoundingClientRect();
  return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight;
}

// MY CIRCUITS with the open design saved and its delete armed. The circuit then leaves the store, not the drawn list, so
// a later circuit picker has none.
async function openCircuitDelete(p) {
  await openDesigner(p, "design");
  const saved = await p.evaluate(() => TrackDesigner.save(false));
  if (!saved || !saved.ok) throw new Error("trackdesigner-delete: the design was not saved: " + ((saved && saved.reason) || "no answer"));
  try {
    await p.evaluate(() => TrackDesigner.showPane("library"));
    await p.waitForFunction(armCircuitDelete, saved.id, { polling: 100, timeout: 15000 });
  } finally { await p.evaluate((id) => { CustomTracks.remove(id); }, saved.id); }
}

/** In-page: save the open design, reopen it as a friend's copy under another name and save that: SAME CIRCUIT asks.
 *  Both answers and Escape save again when the reset closes the prompt, so each is followed by its own removal. */
export function askSameCircuit() {
  const D = TrackDesigner, mine = D.save(false);
  if (!mine || !mine.ok) return { ok: false, reason: "the design was not saved: " + ((mine && mine.reason) || "no answer") };
  const out = { id: mine.id, ok: false, reason: "" };
  D.open({ design: Object.assign(CustomTracks.sanitize(D.state().design), { name: "HARBOUR RING", country: "Italy" }), shared: true });
  D.preview();
  const again = D.save(false), dlg = document.getElementById("td-label-ask");
  if (!dlg || again.reason !== "ask") return { ...out, reason: "the shared copy was not asked about: " + (again.reason || "saved") };
  const drop = () => { CustomTracks.remove(mine.id); };
  for (const id of ["td-label-keep", "td-label-theirs"]) document.getElementById(id).addEventListener("click", drop);
  dlg.addEventListener("cancel", drop);
  return { ...out, ok: true };
}

async function openSameCircuit(p) {
  await openDesigner(p, "design");
  const asked = await p.evaluate(askSameCircuit);
  try {
    if (!asked.ok) throw new Error("trackdesigner-label: " + asked.reason);
    await p.waitForSelector("#td-label-ask[open]", { timeout: 15000 });
    await settle(p);
  } finally { if (asked.id) await p.evaluate((id) => { CustomTracks.remove(id); }, asked.id); }
}

// SCREENS THE ARCHIVE NEVER SHOWED (#13736 V2 H2 H3 T1 T5, #15708 A7). Each reaches its state by the player's own controls
// or an existing hook, and puts back what it changed when its layer closes.
async function openPaddock(p) {
  await p.click("#mb-paddock");   // the sheet's scripts load on the first tap
  await p.waitForSelector("#paddock-sheet[open]", { timeout: 15000 });
}

/** In-page: the next lobby is built on a loopback peer, until #vsfriend closes. The room itself dies with its own CLOSE. */
export function fakeRival() {
  const a = window.__apex, lobby = document.getElementById("vsfriend");
  if (!a.lobbyFake(true)) return false;
  const seen = new MutationObserver(() => {
    if (!lobby.hidden) return;
    seen.disconnect();
    a.lobbyFake(false);
  });
  seen.observe(lobby, { attributes: true, attributeFilter: ["hidden"] });
  return true;
}

// The host's waiting room with a friend in it, READY: what both players see once they have paired.
async function openFriendRoom(p) {
  await p.click("#mb-vs");
  await p.waitForSelector("#vsfriend:not([hidden])", { timeout: 15000 });
  if (await p.evaluate(fakeRival) !== true) throw new Error("vsfriend-room: the lobby has no loopback peer");
  await p.click("#vs-host");
  await p.evaluate(() => window.__apex.lobbyWatch());
  await p.waitForSelector("#vs-room:not([hidden])", { timeout: 15000 });
  await p.evaluate(() => {
    window.__apex.lobbyPeerEvent("hello", { team: "ferrari", driver: 0 });
    window.__apex.lobbyPeerEvent("ready", { ready: true });
  });
  await p.waitForFunction(() => window.__apex.lobbyRoom()?.peer?.team === "ferrari"
    && /FER/.test(document.getElementById("vs-roster").textContent), null, { polling: 100, timeout: 15000 });
}

/** In-page: F1API answers with one session and two made-up laps, so the telemetry pictures never wait on the live feed.
 *  The hub keeps its last session for two minutes by Date.now(), so the clock runs ahead until it asks for the latest one,
 *  then behind: the made-up session is stale as soon as the clock is put back, and the next data screen asks again. */
export function fakeLaps() {
  if (window.__mmF1 || typeof F1API === "undefined") return;
  const T0 = Date.UTC(2026, 6, 5, 14), LAPS = { 1: 95.1, 16: 95.6 }, none = async () => [];
  const now = Date.now;
  let skew = 600000;
  const session = { sessionKey: 9999, meetingKey: 1234, year: 2026, name: "Race", type: "Race", circuit: "Singapore", country: "Singapore" };
  const at = (dur, step, row) => Array.from({ length: Math.floor(dur / step) + 1 }, (_, i) => row(i * step, (i * step / dur) * 2 * Math.PI));
  const context = {
    weather: [{ date: new Date(T0 - 30000).toISOString(), air_temperature: 29, track_temperature: 41, humidity: 60, rainfall: 0, wind_speed: 2 }],
    stints: Object.keys(LAPS).map((n) => ({ driver_number: Number(n), stint_number: 1, lap_start: 1, lap_end: 30, compound: "MEDIUM", tyre_age_at_start: 0 })),
  };
  const fake = {
    schedule: none, driverStandings: none, constructorStandings: none, sessionResult: none, stints: none, pits: none,
    latestSession: async () => { skew = -600000; return session; },
    meetings: async () => [{ meetingKey: 1234, name: "Singapore GP", year: 2026 }],
    sessionsForMeeting: async () => [session],
    sessionDrivers: async () => [{ num: 1, code: "VER", name: "Max Verstappen", color: "3671C6", team: "Red Bull" },
      { num: 16, code: "LEC", name: "Charles Leclerc", color: "E80020", team: "Ferrari" }],
    fastestLap: async (key, n) => ({ lapNumber: 20, lapDuration: LAPS[n], s1: 28.8, s2: 41.1, s3: LAPS[n] - 69.9, dateStart: new Date(T0).toISOString() }),
    carData: async (key, n) => at(LAPS[n], 0.1, (t, a) => ({ t, date: T0 + t * 1000, speed: 200 + 90 * Math.sin(a * 3 + n / 40),
      throttle: Math.sin(a * 3 + n / 40) > -0.3 ? 100 : 0, brake: Math.sin(a * 3 + n / 40) > -0.3 ? 0 : 100, gear: 5 + Math.round(2 * Math.sin(a * 3)), rpm: 11000, drs: 8 })),
    locationData: async (key, n) => at(LAPS[n], 0.27, (t, a) => ({ date: T0 + t * 1000,
      x: 3000 + 1600 * Math.cos(a) + 350 * Math.cos(3 * a), y: 4000 + 1100 * Math.sin(a) + 300 * Math.sin(2 * a) })),
    request: async (url) => context[String(url).split("?")[0].split("/").pop()] || [],
  };
  window.__mmF1 = { now, api: Object.fromEntries(Object.keys(fake).map((k) => [k, F1API[k]])) };
  Object.assign(F1API, fake);
  Date.now = () => now() + skew;
}
/** In-page: put the real feed and clock back. Each function is sent to the page alone, so the close listener repeats it. */
export function realLaps() {
  const was = window.__mmF1;
  if (!was) return;
  Date.now = was.now;
  Object.assign(F1API, was.api);
  delete window.__mmF1;
}
export function realLapsOnClose(sel) {
  document.querySelector(sel).addEventListener("close", () => {
    if (window.__mmF1) Object.assign(F1API, window.__mmF1.api);
    delete window.__mmF1;
  }, { once: true });
}

// TELEMETRY → two drivers → COMPARE 2 LAPS: the enlarged lap view. The hub drops its telemetry tab when it closes, so the
// made-up laps go with it.
const TELEM = ".dh-tpopup:not([data-replay-expanded])[open]", REPLAY = ".dh-tpopup[data-replay-expanded][open]";
async function openTelemetryLap(p) {
  try {
    await p.evaluate(fakeLaps);   // before the hub too: it can reopen on TELEMETRY and load the live feed there
    await openDataTab(p, null);   // F1API comes in with the first open
    await p.evaluate(fakeLaps);
    await p.evaluate(() => document.getElementById("dh-tab-telemetry").click());
    await p.waitForFunction(() => document.querySelectorAll("#datahub .dh-dchip").length === 2, null, { polling: 100, timeout: 15000 });
    await p.evaluate(() => {
      Date.now = window.__mmF1.now;
      // the hub remembers the drivers picked last time
      for (const chip of document.querySelectorAll("#datahub .dh-dchip:not(.active)")) chip.click();
    });
    await p.waitForFunction(() => {
      const load = [...document.querySelectorAll("#datahub .dh-livebtn")].find((b) => /COMPARE 2 LAPS/.test(b.textContent));
      if (!load || load.disabled) return false;
      load.click();
      return true;
    }, null, { polling: 100, timeout: 15000 });
    await p.waitForSelector(TELEM + " canvas.dh-map", { timeout: 15000 });
    const session = await p.textContent(TELEM + " .dh-tpopup-sub");
    if (!/Singapore/.test(session)) throw new Error("telemetry-lap: the hub kept another session: " + session);
    await p.evaluate(realLapsOnClose, TELEM);
  } catch (e) { await p.evaluate(realLaps); throw e; }
}
async function openTelemetryReplay(p) {
  await openTelemetryLap(p);
  for (const label of ["Track Replay", "EXPAND"]) {   // EXPAND is on the replay page: from Charts it opens an empty sheet
    const pressed = await p.evaluate(pressPainted, [TELEM, label]);
    if (pressed !== true) throw new Error("telemetry-replay: the lap view has no " + label);
  }
  await p.waitForSelector(REPLAY + " [data-replay-map] canvas", { timeout: 15000 });
}
/** In-page: press the button with this text under `sel`, if the player can see it. */
export function pressPainted([sel, label]) {
  const b = [...document.querySelectorAll(sel + " button")].find((x) => x.textContent === label);
  if (!b || !b.checkVisibility()) return false;
  b.click();
  return true;
}

/** In-page: SEASON, with two rounds scored. The live season object is caught as the door loads it, and undoSeason() puts
 *  the object, the save and Home's two season doors back the way they were. */
export function scoreSeason() {
  const load = SeasonCal.load, door = document.getElementById("mb-season"), table = document.getElementById("mb-standings");
  const home = { text: door.querySelector("span").firstChild, label: door.getAttribute("aria-label"), noTable: table.hidden };
  home.was = home.text.nodeValue;
  let season = null;
  SeasonCal.load = () => (season = load());
  try { door.click(); } finally { SeasonCal.load = load; }
  if (!season) return false;
  window.__mmSeason = { season, home, was: JSON.stringify(season), saved: GameStore.store.get("season", null) !== null };
  if (SeasonCal.hasProgress(season)) return true;   // his own season is under way
  const seats = [0, 1].flatMap((seat) => Teams.LIST.filter((team) => team.drivers[seat]).map((team) => ({ team, code: team.drivers[seat].code, driverId: GameStore.seasonDriverId(team.id, seat) })));
  for (const from of [0, 3]) SeasonCal.award(season, [...seats.slice(from), ...seats.slice(0, from)], null, null);
  return season.round === 2 && SeasonCal.save(season).ok === true;
}
export function undoSeason() {
  const was = window.__mmSeason;
  if (!was) return;
  delete window.__mmSeason;
  for (const k of Object.keys(was.season)) delete was.season[k];
  Object.assign(was.season, JSON.parse(was.was));
  if (was.saved) SeasonCal.save(was.season); else SeasonCal.clear();
  was.home.text.nodeValue = was.home.was;   // "SEASON · R3 OF 23": Home repaints it only on its own way back
  document.getElementById("mb-season").setAttribute("aria-label", was.home.label);
  document.getElementById("mb-standings").hidden = was.home.noTable;
}

// STANDINGS off the title: the door shows only while a standalone season is under way (#13736 T1).
async function openTitleStandings(p) {
  const scored = await p.evaluate(scoreSeason);
  try {
    if (scored !== true) throw new Error("standings-title: the season was not scored");
    await p.waitForSelector("#select:not([hidden])", { timeout: 15000 });
    await p.click("#sel-back");
    await p.waitForSelector("#mb-standings:not([hidden])", { state: "attached", timeout: 15000 });
    await p.click("#mb-standings");
    await p.waitForSelector("#standings:not([hidden]) .res-row", { timeout: 15000 });
  } finally { await p.evaluate(undoSeason); }   // the table is painted once, at open
}

/** In-page: one save the browser refuses, on the game's own probe key. ui-reset presses the banner's RETRY. */
export function refuseSave() {
  const proto = Storage.prototype, { setItem, removeItem } = proto;
  const refuse = () => { throw new DOMException("refused", "QuotaExceededError"); };
  proto.setItem = refuse;
  proto.removeItem = refuse;   // or the store clears its caches to make room
  try { GameStore.store.write("saveProbe", { at: 0 }); } finally { Object.assign(proto, { setItem, removeItem }); }
  return !document.getElementById("save-warning").hidden;
}
async function openSaveWarning(p) {
  if (await p.evaluate(refuseSave) !== true) throw new Error("save-warning: the banner did not show");
  await p.waitForSelector("#save-warning details.save-health", { timeout: 15000 });   // mounted a moment later
}

// PLACE YOUR CAR's rows, on screen: #14390 folds the group into a closed <details>; before that it is a plain section.
async function openStudioCarGroup(p) {
  const shut = await p.evaluate(() => { const d = document.getElementById("ps-group-car"); return !!d && d.tagName === "DETAILS" && !d.open; });
  if (!shut) return;
  if (await p.evaluate(unfoldStudioCarGroup) !== true) throw new Error("photostudiocircuit: PLACE YOUR CAR did not unfold (no summary on screen)");
}
// The summary's own click, made in-page like tapInPage: Playwright's tap first waits for the row to hold still over
// animation frames, and on a CPU renderer those outlast the 12 s click budget. A hidden group still fails, and the row
// is scrolled into view as that tap did.
function unfoldStudioCarGroup() {
  const d = document.getElementById("ps-group-car"), row = d.querySelector("summary");
  if (!row || !row.getClientRects().length) return false;
  row.scrollIntoViewIfNeeded();
  row.click();
  return d.open;
}

// THE RACE HUD'S OWN MOMENTS (#14310): a flag, the gantry, the pit cue, the weather. Each row is
// [id, name, setup, shown, extra]. `setup` drives the race with __apex; `shown` is polled until the PLAYER can see the
// moment (never: it times out and throws) and asked again just before the shot (menu-capture captureOpenScreen).
//   then   — a second step, run once the HUD fit has settled on the setup.
//   hold   — freeze the race once shown: a countdown goes green in seconds. A frozen race ticks no HUD, so only after the fit.
//   scene  — render the 3D picture too (the sweep runs headless), for this many live frames. Each one costs seconds on a
//            CPU renderer: settle the state first (`road`), never by drawing more frames.
//   road   — the weather whose settled road wetness is snapped in, headless, before anything is drawn.
//   canvas — the shot changes where the #hud DOM hash cannot see: the 3D picture, or #lights and #announce, outside #hud.
// Parked on the straight after the Lesmos, ahead of the field: nobody steers, so a rolling car leaves the road and
// puts a TRACK LIMITS card and a gravel picture in the shot.
const parkOut = () => { window.__apex.go(); window.__apex.jump(0.5, 0, 0); window.__apex.snapCam(); };
const flagRow = (id, name, level, cls) => ["racehud-" + id, name, parkOut,
  (want) => { const f = document.getElementById("hud-flag"); return !f.hidden && f.classList.contains(want); },
  { want: cls, then: (n) => { window.__apex.caution({ force: n }); }, arg: level }];
// Late in a 25-lap race on one compound, parked 300 m short of the pit entry: the second compound is due, so the cue
// shows. The entry is where pit().atM counts from, and pit() has a lane centre only inside the window.
const pitRow = (phase, name, arm) => ["racehud-pit-" + phase, name,
  () => {
    const A = window.__apex, L = A.info().total;
    A.go(); A.tyres({ level: "real" }); A.setLap(22);
    let f = 0.9;
    for (; f < 0.999; f += 0.005) { A.jump(f, 0); if (A.pit().inWindow) break; }
    A.jump(f - (A.pit().atM + 300) / L, 0); A.aim(0); A.snapCam();
  },
  (want) => { const c = document.getElementById("hud-pit"); return !c.hidden && c.dataset.phase === want; },
  { want: phase, then: (on) => { window.__apex.pit({ arm: on }); }, arg: arm, laps: 25 }];
// The drawn road wetness eases towards the weather by at most 4% of the gap a frame (WeatherArc.syncWetness), so 60 slow
// frames left it about 91% there. `road` snaps it before a frame is drawn; asked again before the shot, it must still be there.
const roadIs = (wetness) => window.__apex.weather() === "wet" && window.__apex.lightState().wetness === wetness;
const RACE_HUD = [
  flagRow("yellow", "yellow flag", 1, "flag-yellow"),
  flagRow("vsc", "virtual safety car", 2, "flag-vsc"),
  flagRow("sc", "safety car", 3, "flag-sc"),
  ["racehud-redflag", "red flag, standing restart", parkOut,
    () => { const a = document.getElementById("announce");
      return window.__apex.info().state === "count" && !document.getElementById("lights").hidden && !a.hidden && a.dataset.kind === "warning"; },
    { then: () => { window.__apex.redFlag(); }, hold: true, canvas: true }],
  ["racehud-lights", "start lights", () => {},
    () => !document.getElementById("lights").hidden && document.querySelectorAll("#lights .on").length > 0, { hold: true, canvas: true }],
  pitRow("near", "pit entry ahead", false),
  pitRow("armed", "pit stop called", true),
  ["racehud-wet", "wet", parkOut, roadIs,
    { want: 0.5, then: () => { window.__apex.weather("wet"); }, road: "wet", scene: 5, canvas: true }],
  ["racehud-night", "night", parkOut, () => window.__apex.setTimeOfDay() === "night",
    { then: () => { window.__apex.setTimeOfDay("night"); }, scene: 5, canvas: true }],
];

// Stopped in the player's own box in Time Trial, where WORK ON CAR and END SESSION both show (#14742 M1). Dropped at the
// box's approach and steered in, as tests/specs/garage-close-one-click.spec.js drives it.
const inPitBox = () => ["hud-work", "hud-end-session"].every((id) => {
  const b = document.getElementById(id);
  return !b.hidden && b.getClientRects().length > 0;
}) && window.__apex.pit().state === "box";
function driveIntoBox() {
  const A = window.__apex, total = A.info().total;
  A.go(); A.tyres({ level: "real" });
  const pit = A.pit();
  const f = ((A.physState().s + pit.boxM - pit.atM - 18) / total + 1) % 1;
  A.jump(f, 2.5, 0);
  const lane = A.pit().laneX;
  A.jump(f, 2.5, lane); A.pit({ arm: true });
  for (let i = 0; i < 60 * 12 && A.pit().state !== "box"; i++) {
    const at = A.pit(), car = A.physState(), near = at.atM >= at.boxM - 3;
    A.aim(0);
    A.setInput({ steer: Math.max(-1, Math.min(1, (lane - car.x) * 0.5)), throttle: !near && car.speed < 5, brake: near && car.speed > 0.2 });
    A.step(1 / 60, 1);
  }
  A.clearInput(); A.snapCam();
  return A.pit().state;
}
async function openPitBox(p) {
  await enterTimeTrial(p);
  await p.evaluate(restoreControls);
  await hudFitted(p);
  const state = await p.evaluate(driveIntoBox);
  if (state !== "box") throw new Error(`the car never stopped in its box (pit state ${state})`);
  await p.waitForFunction(inPitBox, null, { polling: 50, timeout: 15000 });
  // The stop runs about 2 s of race time, less than the HUD fit takes for the two new buttons: hold the race at once. A
  // held race ticks no HUD, but picking a camera refreshes it, so picking the current one again and again runs the fit.
  await p.evaluate(() => { window.__apex.freeze(true); });
  await p.waitForFunction(() => {
    const A = window.__apex, s = A.hudFitSettled();
    if (s.ok === false || s.settled) return true;
    if (!s.settleTimer) A.camera(A.camera().mode);
    return false;
  }, null, { polling: 100, timeout: 30000 });
  await settle(p);
}

// The rotate screen's other way on (#16354): a portrait phone taps RACE IN PORTRAIT and races upright. Only a gate that is
// up can be tapped: any other window throws, so no landscape race is ever filed under this name.
const portraitRaceUp = () => document.body.classList.contains("rotate-ok")
  && document.getElementById("rotate-device")?.getAttribute("aria-hidden") === "true"
  && window.matchMedia("(orientation: portrait)").matches && window.__apex.info().state === "race";
async function openPortraitRace(p) {
  await enterMonza(p);
  if (!await p.evaluate(rotateGateUp)) throw new Error("no rotate-to-landscape gate in this viewport: RACE IN PORTRAIT needs a portrait phone");
  await p.evaluate(keepPortrait);
  await p.click("#rotate-race");
  await p.evaluate(restoreControls);
  await p.evaluate(parkOut);
  await p.waitForFunction(portraitRaceUp, null, { polling: 50, timeout: 30000 });
  await hudFitted(p);
  await settle(p);
}

// INSTANT REPLAY is offered after 3 s of recorded frames. The recorder samples the live loop at 30 Hz, one row a frame at
// most, and __apex.step does not feed it: wait for enough drawn frames AND enough race time, whichever is slower.
async function openPauseReplay(p) {
  await enterRunningMonza(p);
  await p.evaluate(() => {
    const A = window.__apex;
    A.go(); A.jump(0.5, 0, 0); A.snapCam();
    const i = A.info();
    window.__mmReplay = { ticks: i.liveTicks + 100, t: A.timing().raceT + 3.5 };
  });
  await p.waitForFunction(() => { const i = window.__apex.info(), w = window.__mmReplay; return i.liveTicks >= w.ticks && window.__apex.timing().raceT >= w.t; },
    null, { polling: 100, timeout: 60000 });
  await openPause(p);
  await p.waitForFunction(() => !document.getElementById("pm-replay").hidden, null, { polling: 100, timeout: 5000 });
  await tapInPage(p, "pm-replay");
  await p.waitForFunction(() => { const d = document.getElementById("pm-replay-dock"); return !!d && !d.hidden && d.getClientRects().length > 0; },
    null, { polling: 100, timeout: 15000 });
  await tapInPage(p, "pm-replay-play");   // hold the clip: a playing one moves its slider and clock under the shot
  await settle(p);
}

// The player's retirement and the three post-flag beats (#14311): each is its own root over a finished or running race.
// A beat advances on wall time (parc 8 s, podium 6.5 s): `shown` is asked again before the shot, so a late one throws.
const rootUp = (sel) => {
  const el = document.querySelector(sel), results = document.getElementById("results");
  return !!el && !el.hidden && el.getClientRects().length > 0 && results.hidden;
};
const beatRow = (id, name, beat) => ["ceremony-" + id, name, () => { window.__apex.go(); window.__apex.setLap(3); }, rootUp,
  // {ceremony: true}: a plain finishRace() goes straight to #results and the seek returns false.
  { want: "#ceremony-" + id, then: (b) => { window.__apex.finishRace({ ceremony: true }); window.__apex.ceremony(b); }, arg: beat }];
const FINISH = [
  ["racehud-retired", "retired", parkOut, rootUp, { want: "#retired-card", then: () => { window.__apex.retire(); } }],
  beatRow("cooldown", "cooldown lap", "cooldown"),
  beatRow("parc", "parc fermé", "parcFerme"),
  beatRow("podium", "podium", "podium"),
];

// WATCH (#14743 M1): the TV tower, the viewer card and the fastest-lap card exist only in a replay. A four-car race written
// here, as tests/specs/real-race.spec.js does, so nothing is fetched. Every car has a trace and runs at 50 m/s.
const WATCH_CARS = [[63, "RUS", "George RUSSELL", "Mercedes", "mercedes", "MEDIUM"], [16, "LEC", "Charles LECLERC", "Ferrari", "ferrari", "SOFT"],
  [3, "VER", "Max VERSTAPPEN", "Red Bull Racing", "redbull", "HARD"], [18, "STR", "Lance STROLL", "Aston Martin", "astonmartin", "SOFT"]];
const WATCH_SCRIPT = {
  v: 1, source: "archive", sessionKey: 1, meetingKey: 1, year: 2026, name: "Azerbaijan Grand Prix", session: "Race",
  circuit: "Baku", country: "Azerbaijan", trackId: "baku", dateStart: "2026-09-26T11:00:00+00:00", tod: "day", weather: "dry", laps: 6,
  drivers: WATCH_CARS.map(([num, code, name, team, teamId, c], i) => ({ num, code, name, team, teamId, grid: i + 1, pos: i + 1, lapsDone: 6,
    dnf: false, laps: [112, 109, 108.9, 108.8, 108.7, 108.6].map((t) => t + i / 2), stints: [{ c, from: 1, to: 6 }], pits: [] })),
  cautions: [], fastest: { num: 16, t: -5 },
};
const watchUp = () => ["bc-tower", "bc-viewer", "tvg-fastest"].every((id) => {
  const el = document.getElementById(id);
  return !!el && !el.hidden && el.getClientRects().length > 0 && el.textContent.trim() !== "";
});
async function openWatch(p) {
  await p.evaluate(restoreMetrics);
  await p.evaluate((script) => {
    const t = Array.from({ length: 1211 }, (_, i) => i / 2 - 5);
    const cars = Object.fromEntries(script.drivers.map((d, i) => [d.num,
      { t, prog: t.map((s) => -14 - 8 * i + 50 * Math.max(0, s)), x: t.map(() => i % 2) }]));
    RealRace.launch(script, { seat: "LEC", watch: true, camera: "heli", traces: { frame: "track", cars } });
  }, WATCH_SCRIPT);
  await p.waitForFunction(() => { const i = window.__apex.info(); return i.track === "baku" && i.state !== "menu"; }, null, { polling: 100, timeout: 60000 });
  await p.evaluate(() => { window.__apex.go(); });
  await p.waitForFunction(watchUp, null, { polling: 50, timeout: 30000 });
  await settle(p);
}

// One page of the live metrics overlay: [page, label, a row only that page prints].
const METRICS_PAGES = [["gov", "performance", "work"], ["car", "timing", "ERS"], ["phys", "grip and forces", "slip"], ["log", "event log", "level"]];
/** In-page: the overlay is on screen, with this page's tab pressed and this page's rows under it. */
export function metricsShown([page, word]) {
  const el = document.getElementById("game-metrics");
  return !!el && !el.hidden && el.getClientRects().length > 0
    && el.querySelector(`button[data-page="${page}"]`)?.getAttribute("aria-pressed") === "true"
    && document.getElementById("game-metrics-body").textContent.includes(word);
}
async function openMetrics(p, page, word) {
  await enterRunningMonza(p);
  await p.evaluate(keepMetrics);
  await p.evaluate((name) => {
    window.__apex.go(); window.__apex.jump(0.2, 45); window.__apex.snapCam();
    GameMetrics.setPage(name); GameMetrics.set(true);
  }, page);
  await p.waitForFunction(metricsShown, [page, word], { polling: 100, timeout: 30000 });
  await settle(p);
}

// The live cells hudtouch, hudbuttons and hudmanual pick steering and gears in SETTINGS, and the choice outlives their race.
// keepControls() notes the page's own picks before the first change; restoreControls() puts them back for a race HUD cell.
function keepControls() {
  window.__mmControls ??= ["pm-steer-sel", "pm-gears-sel"].map((id) => [id, document.getElementById(id)?.value]);
}
function restoreControls() {
  for (const [id, value] of window.__mmControls || []) {
    const sel = document.getElementById(id);
    if (sel && value && sel.value !== value) { sel.value = value; sel.dispatchEvent(new Event("change", { bubbles: true })); }
  }
}

const hudFitted = (p) => p.waitForFunction(() => { const s = window.__apex.hudFitSettled(); return s.ok === false || s.settled; },
  null, { polling: 50, timeout: 30000 });

async function openRaceHud(p, setup, shown, { want = null, then = null, arg = null, laps = null, hold = false, scene = 0, road = null }) {
  await enterRunningMonza(p, laps);
  await p.evaluate(restoreControls);
  await p.evaluate(setup);
  if (then) { await hudFitted(p); await p.evaluate(then, arg); }
  if (road) verifyRoadWetness(road, await p.evaluate(snapGridRoad));
  await p.waitForFunction(shown, want, { polling: 50, timeout: 30000 });
  if (hold) { await hudFitted(p); await p.evaluate(() => { window.__apex.freeze(true); }); }
  if (scene) {
    const was = await p.evaluate((n) => {
      const h = window.__apex.headless();
      window.__mmTicks = window.__apex.info().liveTicks + n;
      window.__apex.headless(false);
      return h;
    }, scene);
    try {
      await p.waitForFunction(() => window.__apex.info().liveTicks >= window.__mmTicks, null, { polling: 100, timeout: 120000 });
      await p.evaluate(() => window.__apex.awaitPresent(60000));
    } finally { await p.evaluate((h) => window.__apex.headless(h), was); }
  }
  await settle(p);
}

// A visual tuner over a live race: pause → SETTINGS → DISPLAY → ADVANCED VISUALS → its button.
async function openTuner(p, button, root) {
  await enterRunningMonza(p);
  await p.evaluate(() => { window.__apex.go(); window.__apex.jump(0.2, 40); });
  // Open SETTINGS through the app's own door (pause -> SETTINGS), not by
  // forcing `hidden = false`. The screen keeps internal state, and a cell
  // that had already opened it left that state saying "open" while the
  // between-cell reset hid the element — so the next click on a panel button
  // did nothing at all. Every tuner cell in the sweep skipped from that, and
  // in isolation they all passed, which is what made it look like a route bug.
  await openPause(p);
  await p.evaluate(() => document.getElementById("pm-settings")?.click());
  await p.waitForFunction(() => !document.getElementById("pmsettings").hidden, null, { polling: 100, timeout: 15000 });
  await openVisualTuner(p, button);
  // waitForSelector requires VISIBILITY, and the panel is un-hidden a frame
  // before its rows are built, so it has a zero box at that instant. Wait on
  // the attribute instead, then let the layout settle.
  await p.waitForFunction((sel) => !document.querySelector(sel).hidden, root, { polling: 100, timeout: 15000 });
  await settle(p);
}

// One tab of an open tuner, pressed and selected with a visible row in the panel it controls.
async function pickTunerTab(p, tab) {
  await p.evaluate((id) => { const t = document.getElementById(id); if (t && t.getAttribute("aria-selected") !== "true") t.click(); }, tab);
  await p.waitForFunction((id) => {
    const t = document.getElementById(id), panel = t && document.getElementById(t.getAttribute("aria-controls"));
    return !!panel && t.getAttribute("aria-selected") === "true"
      && [...panel.querySelectorAll(".adv-item")].some((r) => r.getClientRects().length > 0);
  }, tab, { polling: 100, timeout: 15000 });
  await settle(p);
}

// The LIGHTING tuner's groups after the first, as the panel's tab slugs (js/lighting/tuner-panel.js ltSlug). The panel
// keeps its last tab for the rest of the boot, so every cell picks its own: the base cells always show the first group.
const LIGHTING_GROUPS = ["ambient-bounce", "shadows", "lamps", "night-glow-bloom", "atmosphere", "road-reflections", "car",
  "sky-weather", "image-colour", "fx"];
async function openLightingTuner(p, slug = "sun-moon") {
  await openTuner(p, "pm-lighting", "#lighting");
  await pickTunerTab(p, "lt-tab-" + slug);
}
const CAMERA_TABS = ["chase", "cockpit", "tcam"];

/** In-page: scroll the tuner row to the top of its pane; true when its first line is really painted there.
 *  The tools fold is opened for a row inside it (upright and short sheets move Presets there) and shut for any other:
 *  open, it leaves a landscape phone one line of rows. A wide window hides the label and keeps the fold open (#16288):
 *  no player can shut it there, so neither does this. A row in a shut fold still has a box, so a box proves nothing. */
export function tunerRowFramed(sel) {
  const el = document.querySelector(sel);
  if (!el) return false;
  const fold = document.querySelector("#camtune details.ew-tools");
  const label = fold && fold.querySelector("summary");
  if (fold && fold.open !== fold.contains(el) && label.getClientRects().length) { label.click(); return false; }
  el.scrollIntoView({ block: "start", behavior: "instant" });
  const r = el.getBoundingClientRect(), line = Math.min(r.height, 24);
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + line / 2);
  return r.height > 0 && r.top >= -1 && r.top + line <= innerHeight && !!hit && el.contains(hit);
}

/** In-page: put a camera tab's strip AND the first row that camera owns on screen; true when both really are.
 *  A phone keeps the strip in the closed tools fold, above rows every camera shares: at rest each tab is one picture. */
export function cameraTabFramed(mode) {
  const tab = document.getElementById("ct-tab-" + mode);
  const row = [...document.querySelectorAll('#ct-rows [id^="ct-row-"]')].find((r) => r.getClientRects().length > 0);
  if (!tab || !row) return false;
  const fold = document.querySelector("#camtune details.ew-tools:not([open])");
  if (fold && fold.contains(tab)) { fold.querySelector("summary").click(); return false; }
  row.scrollIntoView({ block: "start", behavior: "instant" });
  tab.scrollIntoView({ block: "nearest", inline: "center", behavior: "instant" });
  const painted = (el) => {
    const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height, 24) / 2);
    return r.height > 0 && !!hit && el.contains(hit);
  };
  return painted(tab) && painted(row);
}

// `race` marks a screen that leaves the title for an in-race layer. menu-capture's
// `orderScreens` sweeps those last, so no menu cell starts from a race (#11493):
//   true   — the survey HUD fakes a race (no build);
//   "live" — a real Monza race through `enterMonza`; consecutive live cells share ONE
//            build, menu-capture closing only the in-race layers between them (#13769);
//   "tail" — changes a fresh race (a flag, weather, time of day) or finishes it: swept after every live cell, never reused.
export const SCREENS = [
  { id: "photostudio", name: "Photo Studio", root: "#photo-studio", open: (p) => openPhotoStudio(p, "home") },
  // The circuit subject: PLACE YOUR CAR (◀ circuit position ▶, #6397) shows only with a car on the track.
  { id: "photostudiocircuit", view: "#ps-group-car", name: "Photo Studio — circuit", root: "#photo-studio",
    open: async (p) => { await openPhotoStudio(p, "home-track"); await openStudioCarGroup(p); } },
  { id: "title", name: "Title / main menu", root: "#overlay", open: async () => {} },
  { id: "select", name: "Circuit select", root: menuDoor("select").root, mapAxis: true, open: async (p, circuit) => {
      await p.click(menuDoor("select").firstClick); await p.waitForSelector("#select:not([hidden])", { timeout: 15000 });
      await pickCircuit(p, circuit); } },
  { id: "garage", view: "#cs-tab-engine", name: "Garage", root: "#carsetup", open: async (p) => {
      await openGarageTab(p, "engine"); } },
  // SEASON SETUP is reached through the season select screen, not the title: the
  // CUSTOMISE button only exists in #select's season branch (js/ui/select-screen.js),
  // which is what keeps it out of the Grand Prix pixel golden.
  { id: "season-setup", name: "Season setup", root: "#season-setup", open: async (p) => {
      await p.click("#mb-season"); await p.waitForSelector("#select:not([hidden])", { timeout: 15000 });
      await p.click("#sel-customise");
      await p.waitForSelector("#season-setup:not([hidden])", { timeout: 15000 }); } },
  { id: "career", name: "Career hub", root: menuDoor("career").root, open: async (p) => {
      await p.click(menuDoor("career").firstClick); await p.waitForSelector("#career:not([hidden])", { timeout: 15000 }); } },
  { id: "datahub", view: "#dh-tab-schedule", name: "F1 data hub", root: menuDoor("datahub").root, open: async (p) => {
      await openDataTab(p, null); } },
  { id: "trackdesigner", name: "Track designer", root: "#trackdesigner", open: (p) => openDesigner(p) },
  { id: "howtoplay", name: "How to play", root: "#howtoplay", open: async (p) => {
      await p.click("#mb-help"); await p.waitForSelector("#howtoplay:not([hidden])", { timeout: 15000 }); } },
  { id: "settings", view: "#pm-settings-index", name: "Settings", root: menuDoor("settings").root, open: async (p) => {
      await p.click(menuDoor("settings").firstClick); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 }); } },
  { id: "settingscontrols", view: "#pm-panel-controls", name: "Settings — controls", root: "#pmsettings", open: async (p) => {
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-open-controls");
      await p.waitForFunction(() => !document.getElementById("pm-panel-controls").hidden, null, { polling: 100, timeout: 15000 }); } },
  { id: "settingsdriving", view: "#pm-panel-driving", name: "Settings — driving aids", root: "#pmsettings", open: async (p) => {
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-open-driving");
      await p.waitForFunction(() => !document.getElementById("pm-panel-driving").hidden, null, { polling: 100, timeout: 15000 }); } },
  { id: "settingsdisplay", view: "#pm-panel-display", name: "Settings — HUD & camera", root: "#pmsettings", open: async (p) => {
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-open-display");
      await p.waitForFunction(() => !document.getElementById("pm-panel-display").hidden, null, { polling: 100, timeout: 15000 }); } },
  { id: "settingsgraphics", view: "#pm-panel-graphics", name: "Graphics", root: "#pmsettings", open: async (p) => {
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-open-graphics");
      await p.waitForSelector("#pm-panel-graphics:not([hidden])", { timeout: 15000 }); } },
  { id: "settingsvisual", view: "#pm-panel-visual", name: "Visual Studio", root: "#pmsettings", open: async (p) => {
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-open-visual");
      await p.waitForSelector("#pm-panel-visual:not([hidden])", { timeout: 15000 }); } },
  { id: "settingsprogress", view: "#pm-panel-progress", name: "Progress", root: "#pmsettings", open: async (p) => {
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-open-progress");
      await p.waitForSelector("#pm-panel-progress:not([hidden])", { timeout: 15000 }); } },
  { id: "settingscredits", view: "#pm-panel-credits", name: "About & credits", root: "#pmsettings", open: async (p) => {
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-open-credits");
      await p.waitForSelector("#pm-panel-credits:not([hidden])", { timeout: 15000 }); } },
  { id: "settingsfiles", view: "#pm-panel-files", name: "Saves & Data", root: "#pmsettings", open: async (p) => {
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-open-files");
      await p.waitForSelector("#pm-panel-files:not([hidden])", { timeout: 15000 }); } },
  { id: "settingspractice", race: "live", view: "#pm-panel-practice", name: "Practice", root: "#pmsettings", open: async (p) => {
      // A session page has no title door (scope "session", door null): the player
      // reaches it from the pause card's #pm-practice in a live race (#13925 m2).
      await enterMonza(p);
      await p.evaluate(() => { window.__apex.go(); window.__apex.jump(0.2, 40); });
      await openPause(p);
      await p.evaluate(() => document.getElementById("pm-practice").click());
      await p.waitForSelector("#pm-panel-practice:not([hidden])", { timeout: 15000 }); } },
  { id: "settingsstrategy", race: "live", view: "#pm-panel-strategy", name: "Pit strategy", root: "#pmsettings", open: async (p) => {
      // A session page has no title door (scope "session", door null): the player
      // reaches it from the pause card's #pm-strategy in a live race (#13925 m2).
      await enterMonza(p);
      await p.evaluate(() => { window.__apex.go(); window.__apex.jump(0.2, 40); });
      await openPause(p);
      await p.evaluate(() => document.getElementById("pm-strategy").click());
      await p.waitForSelector("#pm-panel-strategy:not([hidden])", { timeout: 15000 }); } },
  { id: "settingsreview", race: "live", view: "#pm-panel-review", name: "Session review", root: "#pmsettings", open: async (p) => {
      // A session page has no title door (scope "session", door null): the player
      // reaches it from the pause card's #pm-review in a live race (#13925 m2).
      await enterMonza(p);
      await p.evaluate(() => { window.__apex.go(); window.__apex.jump(0.2, 40); });
      await openPause(p);
      await p.evaluate(() => document.getElementById("pm-review").click());
      await p.waitForSelector("#pm-panel-review:not([hidden])", { timeout: 15000 }); } },
  { id: "settingsappearance", view: "#pm-panel-appearance", name: "Settings — appearance", root: "#pmsettings", open: async (p) => {
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-open-appearance");
      await p.waitForFunction(() => !document.getElementById("pm-panel-appearance").hidden, null, { polling: 100, timeout: 15000 }); } },
  { id: "settingsa11y", view: "#pm-panel-a11y", name: "Settings — accessibility", root: "#pmsettings", open: async (p) => {
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-open-a11y");
      await p.waitForFunction(() => !document.getElementById("pm-panel-a11y").hidden, null, { polling: 100, timeout: 15000 }); } },
  // The VS FRIEND lobby is the densest sheet in the game — two multi-hundred-
  // character code boxes, a QR, copy buttons and a room code — and it was the
  // one screen the grid did not cover. It is also all of css/overlays.css's
  // trailing block, the part that spent this long outside its cascade layer.
  // No peer is dialled: the lobby opens on its own and the layout is the same
  // whether or not anyone answers.
  { id: "vsfriend", name: "VS friend lobby", root: "#vsfriend", open: async (p) => {
      await p.click("#mb-vs"); await p.waitForSelector("#vsfriend:not([hidden])", { timeout: 15000 });
      await p.waitForTimeout(600); /* wait: the lobby paints its room code and QR after open */ } },
  // The garage owns the team card now (#cs-team-card, TEAM tab) — the select
  // screen's #sel-team-card is gone. Reaching a screen by the route a player
  // takes is the point; when the route moves, the audit's own path has to move.
  { id: "teampicker", name: "Team picker", root: "#teampicker", open: async (p) => {
      await openGarageTab(p, "team");
      // iPad landscape: Playwright actionability times out on #cs-team-card while
      // the element is present (menu-mock *, 2026-10-10). Same door as the player.
      // The TEAM tab renders the card after the tab click; a fixed 400 ms lost
      // that race on a touch boot at 932x430 and clicked nothing (2026-10-17).
      await p.waitForSelector("#cs-team-card", { state: "attached", timeout: 15000 });
      await p.evaluate(() => document.getElementById("cs-team-card")?.click());
      // The hidden flag changes before the modal opens and the Garage
      // transition finishes. Wait for a painted picker instead of the car.
      await p.waitForFunction(() => {
        const dialog = document.querySelector("#teampicker[open]:not([hidden])");
        const close = dialog?.querySelector("#tp-close");
        if (!close || getComputedStyle(dialog).opacity !== "1") return false;
        const r = close.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && close.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }, null, { polling: 100, timeout: 30000 }); } },
  { id: "racesettings", name: "Race settings", root: "#race-settings", open: async (p) => {
      await p.click("#mb-race"); await p.waitForSelector("#select:not([hidden])", { timeout: 15000 });
      await p.click("#sel-go");
      await p.waitForSelector("#race-settings:not([hidden])", { timeout: 15000 }); } },
  { id: "duelpicker", name: "Duel rival picker", root: "#duel-picker", open: async (p) => {
      await p.click("#mb-race"); await p.waitForSelector("#select:not([hidden])", { timeout: 15000 });
      await p.click("#sel-go"); await p.waitForSelector("#race-settings:not([hidden])", { timeout: 15000 });
      await openFieldFold(p);
      await p.click("#rs-duel-open");
      await p.waitForSelector("#duel-picker:not([hidden])", { timeout: 15000 }); } },
  // Before the results cells, so a flag, a wet track or a night sky that outlived its race would show there.
  ...RACE_HUD.map(([id, name, setup, shown, extra]) => ({ id, race: "tail", canvas: !!extra.canvas, name: "In-race HUD — " + name,
    root: "#hud", shown, shownArg: extra.want ?? null, open: async (p) => { await openRaceHud(p, setup, shown, extra); } })),
  { id: "racehud-pit-box", race: "tail", name: "In-race HUD — stopped in the pit box", root: "#hud", shown: inPitBox, open: openPitBox },
  { id: "race-in-portrait", race: "tail", name: "Rotate screen — race in portrait", root: "#hud", shown: portraitRaceUp, open: openPortraitRace },
  ...FINISH.map(([id, name, setup, shown, extra]) => ({ id, race: "tail", name: "End of the race — " + name,
    root: extra.want, shown, shownArg: extra.want, open: async (p) => { await openRaceHud(p, setup, shown, extra); } })),
  { id: "watch-broadcast", race: "tail", name: "Watch — race broadcast", root: "#hud", shown: watchUp, open: openWatch },
  { id: "results", race: "tail", name: "Results", root: "#results", open: async (p) => {
      await enterMonza(p);
      await p.evaluate(() => { window.__apex.go(); window.__apex.setLap(3); window.__apex.finishRace(); });
      await p.waitForSelector("#results:not([hidden])", { timeout: 20000 }); } },
  { id: "pause", race: "live", name: "Pause menu", root: "#pausemenu", open: async (p) => {
      await enterMonza(p);
      await p.evaluate(() => { window.__apex.go(); window.__apex.jump(0.2, 40); });
      await openPause(p);
      await settle(p); } },
  { id: "pause-replay", race: "live", name: "Pause — instant replay dock", root: "#pm-replay-dock", open: openPauseReplay },
  { id: "pause-tt", race: "tail", name: "Pause menu — Time Trial", root: "#pausemenu", open: async (p) => {
      await enterTimeTrial(p);
      await openPause(p);
      await p.waitForFunction(() => { const b = document.getElementById("pm-retry-lap"); return !!b && !b.hidden && !b.disabled && b.getClientRects().length > 0; },
        null, { polling: 100, timeout: 15000 });
      await settle(p); } },
  // APEX_SURVEY_HUD fixture — no race / scenery warm (Wave 3 UI Survey).
  { id: "hud", race: true, name: "Survey HUD (no race)", root: "#hud", open: async (p) => {
      await dropSession(p);
      await p.evaluate(() => {
        const $ = (id) => document.getElementById(id);
        if (typeof SurveyHud === "undefined") throw new Error("SurveyHud missing");
        SurveyHud.apply({ $, document, els: {
          overlay: $("overlay"), hud: $("hud"), pausebtn: $("pausebtn"),
          btnCam: $("btn-cam"), pausemenu: $("pausemenu"),
        } });
      });
      await p.waitForSelector("#hud:not([hidden])", { timeout: 15000 }); } },
  { id: "hudpause", race: true, name: "Survey pause (no race)", root: "#pausemenu", open: async (p) => {
      await dropSession(p);
      await p.evaluate(() => {
        const $ = (id) => document.getElementById(id);
        if (typeof SurveyHud === "undefined") throw new Error("SurveyHud missing");
        const hooks = { $, document, els: {
          overlay: $("overlay"), hud: $("hud"), pausebtn: $("pausebtn"),
          btnCam: $("btn-cam"), pausemenu: $("pausemenu"),
        } };
        SurveyHud.apply(hooks);
        SurveyHud.openPause(hooks);
      });
      await p.waitForSelector("#pausemenu:not([hidden])", { timeout: 15000 }); } },

  // ---------------------------------------------------------- the second half
  // Everything above was the grid's first draft, and it measured twelve screens
  // in ONE STATE EACH while the app has twenty-one screen roots and several of
  // them change shape entirely between states. "130 cells, 0 red" read as full
  // coverage and was not: qualifying, the livery editor, the standings table,
  // the tuner panels and every career sub-screen had never been measured once.
  // A screen nobody measures is exactly where the last four bugs were found.

  // THE CIRCUIT DETAIL DIALOG, absent from this list until 2026-08-08 — 38 screens
  // were being surveyed and this was not one of them, which is how a landscape
  // dead-band in it survived a 380-cell run and had to be found by hand. It opens
  // from the preview MAP in #select, not from a button with its own id.
  { id: "trackdetail", name: "Circuit detail", root: "#track-detail", mapAxis: true, open: async (p, circuit) => {
      await p.click("#mb-race"); await p.waitForSelector("#select:not([hidden])", { timeout: 15000 });
      await pickCircuit(p, circuit);
      // Canvas hit-testing flakes under Playwright actionability on phone landscape
      // (menu-mock * sweep: 3× Timeout on #sel-preview-map, 2026-10-10). Dispatch the
      // same click the player fires.
      await p.evaluate(() => document.getElementById("sel-preview-map")?.click());
      await p.waitForSelector("#track-detail:not([hidden])", { timeout: 15000 });
      // The modal fits its map on a ResizeObserver after the open transition
      // (js/ui/select-screen.js), so the first frame is not the final size.
      await p.waitForTimeout(500); /* wait: the open transition, then the ResizeObserver fit */ } },
  { id: "quali", name: "Qualifying", root: "#quali", open: async (p) => {
      await p.click("#mb-race"); await p.waitForSelector("#select:not([hidden])", { timeout: 15000 });
      await p.click("#sel-go"); await p.waitForSelector("#race-settings:not([hidden])", { timeout: 15000 });
      // GRID ships on QUALIFYING, but a saved pick may differ: set the row before GO.
      await openFieldFold(p);
      await p.selectOption("#rs-quali-sel", "quali");
      await p.click("#rs-go");
      await p.waitForSelector("#quali:not([hidden])", { timeout: 60000 }); } },

  { id: "standings", race: "tail", name: "Championship standings", root: "#standings", open: async (p) => {
      // The table is empty until a round is scored (#15842). #mb-standings needs a standalone season; the pause
      // menu's button opens the same screen, over the results sheet here.
      await finishCareerRound(p, "standings");
      await p.evaluate(() => document.getElementById("pm-standings")?.click());
      await p.waitForSelector("#standings:not([hidden])", { timeout: 15000 }); } },

  { id: "customize", name: "Livery editor", root: "#customize", open: openCustomize },

  { id: "advanced", view: "#advanced", name: "Advanced input & handling", root: "#pmsettings", open: async (p) => {
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-open-controls");
      await p.waitForSelector("#pm-panel-controls:not([hidden])", { timeout: 15000 });
      await p.click("#pm-advanced");
      await p.waitForSelector("#advanced:not([hidden])", { timeout: 15000 }); } },

  { id: "audioset", view: "#audioset", name: "Music & sound", root: "#pmsettings", open: async (p) => {
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-audio");
      await p.waitForSelector("#audioset:not([hidden])", { timeout: 15000 }); } },

  { id: "spotify", name: "Spotify player", root: "#spotifypanel", open: async (p) => {
      // The mid-session player, opened through the game's own door, SpotifyMusic.openPanel(): it renders the
      // disconnected placeholders into the selects, which hidden=false alone left blank (#15802). No account,
      // so no network call. MUSIC & SOUND first: that page pulls the lazy audio bundle.
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-audio");
      await p.waitForSelector("#audioset:not([hidden])", { timeout: 15000 });
      await p.waitForFunction(() => !!window.SpotifyMusic, null, { polling: 100, timeout: 15000 });
      await p.evaluate(() => window.SpotifyMusic.openPanel());
      await p.waitForSelector("#spotifypanel:not([hidden])", { timeout: 15000 });
      await settle(p); } },

  // THE PRE-RACE LOADING SCREEN, which the real flow holds for about two
  // seconds and then destroys by starting a race — nothing a layout survey can
  // measure. It is opened here through its OWN module with no build callback,
  // so the paint is the real one (flag, name, the five facts) and the card
  // simply never advances into a race. hasWorld: false skips the cinematic
  // phase, which has no DOM to measure anyway.
  { id: "loading", name: "Pre-race loading", root: "#loading", open: async (p) => {
      await p.evaluate(() => {
        const ls = LoadingScreen.create({ $: (id) => document.getElementById(id), Tracks, TrackMaps, Flags });
        // This standalone controller has no race to stop it after the capture.
        document.getElementById("loading").addEventListener("apex-survey-reset", ls.stop, { once: true });
        ls.run({ track: Tracks.LIST[0], laps: 5, weather: "dry", tod: "day", hasWorld: false }, null);
      });
      await p.waitForTimeout(600); /* wait: LoadingScreen paints its facts on its own timers */ } },

  { id: "careerguide", name: "Career guide", root: "#career-guide", open: async (p) => {
      await p.click("#mb-career"); await p.waitForSelector("#career:not([hidden])", { timeout: 15000 });
      await p.waitForFunction(() => [...document.querySelectorAll("#career button")].some((e) => /HOW (CAREER|MY TEAM) WORKS/i.test(e.textContent) || (e.id && e.id.startsWith("cr-guide"))),
        null, { polling: 100, timeout: 15000 }).catch(() => {});
      await p.evaluate(() => { const b = [...document.querySelectorAll("#career button")];
        (b.find((e) => /HOW (CAREER|MY TEAM) WORKS/i.test(e.textContent))
          || b.find((e) => e.id && e.id.startsWith("cr-guide")))?.click(); });
      await p.waitForSelector("#career-guide:not([hidden])", { timeout: 15000 }); } },

  { id: "bench", name: "Benchmark", root: "#bench", open: async (p) => {
      // SETTINGS > GRAPHICS > BENCHMARK... (js/perf/bench-run.js mounts the button at the top of the GRAPHICS page).
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.click("#pm-open-graphics"); await p.waitForSelector("#pm-bench-open", { state: "visible", timeout: 15000 });
      await p.click("#pm-bench-open"); await p.waitForSelector("#bench:not([hidden])", { timeout: 15000 }); } },

  { id: "careerhub", name: "Career hub (season)", root: "#career", open: async (p) => {
      // #career shows the NEW-CAREER SETUP on a fresh profile and the SEASON HUB
      // once one exists — two different layouts behind one root. The default
      // `career` cell measures the first; this measures the second.
      // The player's route (#13925 m3): CAREER → an empty DRIVER slot → START
      // CAREER. The NEW CAREER form needs no pick: its draft starts valid (the
      // first starter team, the junior seat), so no hook and no fallback.
      await p.click(menuDoor("career").firstClick); await p.waitForSelector("#career:not([hidden])", { timeout: 15000 });
      await p.click("#cr-left .cr-slot.empty .cr-slot-main", { timeout: 15000 });
      await p.waitForSelector("#cr-go:not([hidden])", { timeout: 15000 });
      await p.click("#cr-go");
      // #cr-history (SEASON BY SEASON) is built only by the season hub's panes.
      await p.waitForSelector("#cr-history", { state: "attached", timeout: 15000 });
      await p.waitForTimeout(600); /* wait: the season hub's open transition */ } },

  { id: "careerhistory", name: "Career history", root: "#career-history", open: async (p) => {
      await p.evaluate(() => window.__apex.career({ teamId: "haas", seat: 1, seed: 42 }));
      await p.waitForFunction(() => !document.getElementById("career").hidden, null, { timeout: 15000 });
      await p.waitForFunction(() => [...document.querySelectorAll("#career button")].some((e) => /SEASON BY SEASON/i.test(e.textContent)),
        null, { polling: 100, timeout: 15000 }).catch(() => {});
      await p.evaluate(() => { [...document.querySelectorAll("#career button")]
        .find((e) => /SEASON BY SEASON/i.test(e.textContent))?.click(); });
      await p.waitForSelector("#career-history:not([hidden])", { timeout: 15000 }); } },

  { id: "careeroffers", name: "Career contract offers", root: "#career-offers", open: async (p) => {
      const prep = await p.evaluate(prepareCareerOffers);
      if (!prep || prep.ok !== true) {
        throw new Error(`careeroffers: ${(prep && prep.reason) || "could not prepare contract offers"}`);
      }
      const clicked = await p.evaluate(clickCareerOffersGo);
      if (clicked !== true) throw new Error("careeroffers: #cr-go is not available");
      await p.waitForSelector("#career-offers:not([hidden])", { timeout: 15000 }); } },

  // ---- sub-views: same root, materially different layout ----

  { id: "garagelivery", view: "#cs-tab-livery", name: "Garage — livery tab", root: "#carsetup", open: async (p) => {
      await openGarageTab(p, "livery"); } },

  { id: "garageteam", view: "#cs-tab-team", name: "Garage — team tab", root: "#carsetup", open: async (p) => {
      await openGarageTab(p, "team"); } },

  { id: "datatelemetry", view: "#dh-tab-telemetry", name: "Data hub — telemetry", root: "#datahub", open: async (p) => {
      await openDataTab(p, "telemetry"); } },

  { id: "dataschedule", view: "#dh-tab-schedule", name: "Data hub — schedule", root: "#datahub", open: async (p) => {
      await openDataTab(p, "schedule"); } },

  { id: "lightingtuner", race: "live", name: "Lighting tuner", root: "#lighting", open: (p) => openLightingTuner(p) },

  { id: "cameratuner", race: "live", name: "Camera tuner", root: "#camtune", open: (p) => openTuner(p, "pm-camtune", "#camtune") },

  // The FLYBY SHOT EDITOR, reached the same way and for the same reason: it is
  // the third panel in DISPLAY -> ADVANCED VISUALS and shares the docked-sheet
  // layout, so it inherits every shape the other two have ever broken in. Its
  // rows are the tallest of the three (four poses x nine sliders behind one
  // anchor picker each), which makes it the worst case for the short-viewport
  // scroll rung rather than a duplicate of the camera tuner's cell.
  { id: "flybyeditor", race: "live", name: "Flyby shot editor", root: "#flyby", open: (p) => openTuner(p, "pm-flyby", "#flyby") },

  // ---- THE LIGHTING TUNER WHILE FLYING, a DIFFERENT LAYOUT, not a mood ----
  //
  // The panel changes shape in FREE CAMERA and nothing here ever opened it. In
  // that state `--dock-w` drops from 560 to 300 so two thumbsticks and a
  // climb/dive column have somewhere to live, TIME and WEATHER stand down, and
  // the panel abandons its two-column rail for a single column. That is three
  // layout branches the docked cells cannot reach.
  //
  // THE LIGHTING TUNER ONLY, and that is a fact about the app rather than a gap
  // here. `#pc-toggle` is the sole way into photo mode and it lives in this
  // panel; `closeLightTuner` (js/lighting/tuner-panel.js) calls `exitPhotoMode()` on the
  // way out; and the camera tuner is opened from pause SETTINGS, which the
  // lighting tuner hides while it is open. So `#camtune-inner` under
  // `body.photo-mode` is unreachable, and a cell for it measures nothing — which
  // is precisely what it did when this was written for both: it skipped, every
  // time, because the class never arrived.
  //
  // What it cost: SEVEN rules implementing exactly that were written with `body`
  // as a DESCENDANT of the panel (`#lighting-inner … body.photo-mode …`), which
  // can never match. All seven were inert for months. The panel kept its
  // 210-unit furniture column inside a 300-unit dock, leaving the sliders 76,
  // and "KEY LIGHT (SUN)" set one word per line with its explanation sliced by
  // the panel edge. 140 tuner cells scored 0 findings the whole time, because
  // every one of them measured the panel docked.
  //
  // Toggled in-page rather than with p.click: the game loop is running here (the
  // free camera is the point), and Playwright's actionability checks against a
  // rendering SwiftShader page routinely outlast the 12s cell budget — the same
  // trap the skip counting documents.
  { id: "lightingtunerfly", race: "live", name: "Lighting tuner — free camera", root: "#lighting",
    open: async (p) => {
      await openLightingTuner(p);
      // The panel's own FREE CAMERA button, which is what a player presses.
      await p.evaluate(() => document.getElementById("pc-toggle")?.click());
      await p.waitForFunction(() => document.body.classList.contains("photo-mode"),
        null, { polling: 100, timeout: 15000 });
      await p.waitForTimeout(500); // wait: body.photo-mode's dock-width transition (560 → 300)
    } },

  // The fly-cam's OWN controls (sticks, climb/dive column, FOV bar, EXIT /
  // PANEL / HUD). They live under #photo-controls, which was in OVERLAY_IDS
  // for the reset but never a root — so none of them had ever been measured,
  // which is how three of them missed the --tap-min floor pass. Same route as
  // the cell above; only the measured root differs.
  { id: "photocontrols", race: "live", name: "Free camera — photo controls", root: "#photo-controls",
    open: async (p) => {
      await enterMonza(p);
      await p.evaluate(() => { window.__apex.go(); window.__apex.jump(0.2, 40); });
      await openPause(p);
      await p.evaluate(() => document.getElementById("pm-settings")?.click());
      // 30s, not the fly cell's 15s: this cell always runs as the SECOND
      // consecutive full race build in a sweep, and under that load the 15s
      // waits timed out on every scale-axis viewport (6 skips, first run).
      await p.waitForFunction(() => !document.getElementById("pmsettings").hidden, null, { timeout: 30000 });
      await openVisualTuner(p, "pm-lighting", 30000);
      await p.waitForFunction(() => !document.querySelector("#lighting").hidden, null, { polling: 100, timeout: 30000 });
      await settle(p);
      await p.evaluate(() => document.getElementById("pc-toggle")?.click());
      await p.waitForFunction(() => document.body.classList.contains("photo-mode"),
        null, { polling: 100, timeout: 30000 });
      await p.waitForTimeout(500); // wait: body.photo-mode's dock-width transition (560 → 300)
    } },

  // ---- the sub-views the first pass documented as gaps and did not measure ----

  // The data hub's other four tabs. SCHEDULE and TELEMETRY were already covered;
  // these three are tables and one is a form, and a table is where a narrow
  // sheet runs out of width.
  ...["standings", "results", "live", "export"].map((tab) => ({
    id: "data" + tab, view: tab === "export" ? '#dh-panel[aria-labelledby="dh-tab-export"]' : "#dh-tab-" + tab, name: "Data hub — " + tab, root: "#datahub", open: async (p) => {
      await openDataTab(p, tab); } })),

  // RESULTS has two layouts behind one root: a Grand Prix classification, and
  // the same screen carrying a championship table after a season round. The
  // second is taller by ten rows and was never measured.
  { id: "resultsseason", race: "tail", name: "Results — season round", root: "#results", open: async (p) => {
      await finishCareerRound(p, "resultsseason");
      await p.waitForTimeout(400); /* wait: the championship table builds after #results opens */ } },

  // The other two STEERING MODES. Each changes which touch controls exist —
  // "touch" hides the gas pedal entirely (autoThrottle), "buttons" adds an
  // explicit GAS — so the control stack is a different shape, not a restyle.
  //
  // Reached by PICKING in the #pm-steer row, which is the player's own route and takes
  // effect immediately. The first version set localStorage and reloaded, which
  // worked for these two cells and wrecked the sweep: `page.reload()` destroys
  // the execution context, so every screen AFTER them failed with "Execution
  // context was destroyed" or a null deref in the reset, and two whole viewports
  // ran out of budget and failed to boot — 98 skipped cells, none of them a
  // layout finding. A screen that has to reload the page is a screen that
  // corrupts its neighbours.
  ...[["touch", "touch steering"], ["buttons", "button steering"]].map(([mode, label]) => ({
    id: "hud" + mode, race: "live", name: "In-race HUD — " + label, root: "#hud", open: async (p) => {
      await enterMonza(p);
      await p.evaluate(() => { window.__apex.go(); window.__apex.jump(0.2, 45); });
      await p.evaluate(keepControls);
      // #pm-steer is a setting row (‹ TILT | BUTTONS | TOUCH ›): pick in its select.
      await p.evaluate((want) => {
        const sel = document.getElementById("pm-steer-sel");
        if (sel && sel.value !== want) { sel.value = want; sel.dispatchEvent(new Event("change", { bubbles: true })); }
      }, mode);
      await p.evaluate(() => window.__apex.snapCam());
      await p.waitForTimeout(600); /* wait: the touch docks rebuild for the new steering mode */ } })),

  // ONE more parts tab, to MEASURE the claim that the garage's ten remaining
  // categories share one layout rather than assert it. WHEELS is the last tab,
  // so it also exercises the rail scrolled to its end.
  { id: "garagewheels", view: "#cs-tab-wheels", name: "Garage — wheels tab (last)", root: "#carsetup", open: async (p) => {
      await openGarageTab(p, "wheels"); } },

  { id: "hudmanual", race: "live", name: "In-race HUD — manual gears", root: "#hud", open: async (p) => {
      // MANUAL moves the gearbox into the right thumb column and pushes BOOST/OT
      // /AERO elsewhere — a different control stack, not a restyle of the same
      // one, and it is the arrangement most likely to collide on a short screen.
      await enterMonza(p);
      await p.evaluate(keepControls);
      // Button steering forces automatic gears. Drive the settings rows
      // so the game exposes the shift buttons as well as moving the docks.
      await p.evaluate(() => {
        window.__apex.go(); window.__apex.jump(0.2, 45); window.__apex.snapCam();
        for (const [id, value] of [["pm-steer-sel", "tilt"], ["pm-gears-sel", "manual"]]) {
          const sel = document.getElementById(id);
          sel.value = value;
          sel.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });
      if (await p.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
        await p.waitForSelector("#shift-up:not([hidden])", { timeout: 15000 });
      }
      await p.waitForTimeout(600); /* wait: the touch docks rebuild for manual gears */ } },

  // ---- states behind a fold, a search or an editor tab (#13734, #13736) ----
  // After their base cells: a fold stays open for the rest of the boot, and `audioset` shoots them closed.
  ...SETTINGS_FOLDS.map(([id, name, doors, panel, fold]) => ({ id, view: panel, name, root: "#pmsettings", open: async (p) => {
      await openSettingsPage(p, doors, panel);
      await openFold(p, panel, fold); } })),

  { id: "settings-search", view: "#pm-settings-index", name: "Settings — search results", root: "#pmsettings", open: async (p) => {
      await p.click("#mb-settings"); await p.waitForSelector("#pmsettings:not([hidden])", { timeout: 15000 });
      await p.fill("[data-settings-search] input", "brake");
      await p.waitForSelector("[data-settings-search] [data-setting-result]", { timeout: 15000 }); } },

  ...LIVERY_AREAS.map((area) => ({ id: "garagelivery-" + area, view: "#cs-liv-pane-" + area, name: "Livery editor — " + area,
    root: "#carsetup", open: async (p) => { await openLiveryArea(p, area); } })),

  // ---- the CAM picker and the tuners' other tabs (#14311) ----
  { id: "racehud-campicker", race: "live", name: "In-race HUD — camera picker", root: "#campicker", open: async (p) => {
      await enterRunningMonza(p);
      await p.evaluate(() => {
        window.__apex.go(); window.__apex.jump(0.2, 45); window.__apex.snapCam();
        // The desktop door; on touch it is a long press on the same button.
        document.getElementById("btn-cam").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      });
      await p.waitForFunction(() => [...document.querySelectorAll("#campicker:not([hidden]) [role=menuitemradio]")]
        .some((b) => b.getClientRects().length > 0), null, { polling: 100, timeout: 15000 });
      await settle(p); } },

  ...METRICS_PAGES.map(([page, label, word]) => ({ id: "metrics-" + page, race: "live", name: "Metrics overlay — " + label,
    root: "#game-metrics", shown: metricsShown, shownArg: [page, word], open: (p) => openMetrics(p, page, word) })),

  ...LIGHTING_GROUPS.map((slug) => ({ id: "lightingtuner-" + slug, race: "live", view: "#lt-tab-" + slug,
    name: "Lighting tuner — " + slug.replace(/-/g, " "), root: "#lighting", open: (p) => openLightingTuner(p, slug) })),

  ...CAMERA_TABS.map((mode) => ({ id: "cameratuner-" + mode, race: "live", view: "#ct-tab-" + mode,
    name: "Camera tuner — " + mode, root: "#camtune", open: async (p) => {
      await openTuner(p, "pm-camtune", "#camtune");
      await p.evaluate(keepCamera);
      await pickTunerTab(p, "ct-tab-" + mode);
      await p.waitForFunction(cameraTabFramed, mode, { polling: 100, timeout: 15000 });
      await settle(p); } })),

  ...[["presets", "presets", "#ct-presets"], ["comfort", "comfort", "#ct-comfort-head"]].map(([id, label, row]) => ({
    id: "cameratuner-" + id, race: "live", view: row, name: "Camera tuner — " + label, root: "#camtune",
    shown: tunerRowFramed, shownArg: row, open: async (p) => {
      await openTuner(p, "pm-camtune", "#camtune");
      await p.waitForFunction(tunerRowFramed, row, { polling: 100, timeout: 15000 }); } })),

  // ---- garage, designer and photo states (#14313) ----
  { id: "garagetune-presets", view: "#cs-tab-tune", name: "Garage — saved setups", root: "#carsetup", open: (p) => openSetupPresets(p) },
  { id: "garage-camera", view: "#cs-cam-panel", name: "Garage — camera panel", root: "#carsetup", open: openGarageCamera },
  { id: "customize-paint", view: "#cz-paint", name: "Livery editor — extra paint", root: "#customize", open: async (p) => {
      await openCustomize(p);
      await openFold(p, "#customize", "cz-paint"); } },
  ...[["library", "my circuits"], ["howto", "how to"]].map(([pane, label]) => ({ id: "trackdesigner-" + pane, view: "#td-pane-" + pane,
    name: "Track designer — " + label, root: "#trackdesigner", open: (p) => openDesigner(p, pane) })),
  { id: "trackdesigner-scenery", view: "#td-scenery-panel-themes", name: "Track designer — scenery", root: "#trackdesigner", open: openDesignerScenery },
  { id: "trackdesigner-delete", view: "#td-pane-library", name: "Track designer — delete a circuit", root: "#trackdesigner", open: openCircuitDelete },
  { id: "trackdesigner-label", name: "Track designer — same circuit", root: "#td-label-ask", open: openSameCircuit },
  { id: "settingsappearance-arrange", name: "Screen arranger — pause menu", root: "#screen-arranger", open: openArranger },
  // canvas: the photo is a picture the DOM hash cannot see.
  { id: "photostudio-review", canvas: true, view: "#ps-group-photo", name: "Photo Studio — your photo", root: "#photo-studio", open: openPhotoReview },
  { id: "photostudio-frame", canvas: true, name: "Photo Studio — adjust background", root: "#photo-frame-editor", open: openPhotoFrame },

  // ---- never in the archive before (#13736, #15708 A7) ----
  { id: "paddock", name: "Paddock mini-league", root: "#paddock-sheet", open: openPaddock },
  { id: "vsfriend-room", name: "VS friend — waiting room", root: "#vsfriend", open: openFriendRoom },
  // canvas: the traces and the track map are pictures the DOM hash cannot see.
  { id: "telemetry-lap", canvas: true, name: "Telemetry — enlarged lap", root: TELEM, open: openTelemetryLap },
  { id: "telemetry-replay", canvas: true, name: "Telemetry — expanded track replay", root: REPLAY, open: openTelemetryReplay },
  { id: "standings-title", name: "Championship standings from the title", root: "#standings", open: openTitleStandings },
  { id: "save-warning", name: "Title — saving unavailable", root: "#save-warning", open: openSaveWarning },

  // ---- filled saves (#14312): the last menu cells, see OFFERS_SLOT ----
  { id: "settingsfiles-load", view: "#pm-panel-files", name: "Saves & Data — restore preview", root: "#pmsettings", open: openRestorePreview },
  { id: "careerhub-hire", name: "Career hub — My Team hire", root: "#career", open: openCareerHire },
  { id: "career-slots-filled", name: "Career modes — filled slots", root: "#career", open: openFilledSlots },
  { id: "career-import", name: "Career modes — restore armed", root: "#career", open: openCareerImport },
  { id: "career-ended", name: "Career history — ended career", root: "#career-history", open: openEndedCareer },
  { id: "careerhistory-filled", name: "Career history — archived season", root: "#career-history", open: openFilledHistory },
  { id: "careeroffers-preview", name: "Career contract offers — compare", root: "#career-offers", open: openOfferPreview },
];

export const OVERLAY_IDS = [
  "select", "carsetup", "career", "career-offers", "career-history",
  "career-guide", "teampicker", "race-settings", "quali", "standings", "results", "customize",
  "season-setup", "howtoplay", "advanced", "pmsettings", "bench", "pausemenu", "datahub", "learn", "trackdesigner", "track-detail", "vsfriend",
  "audioset", "spotifypanel", "lighting", "camtune", "flyby", "photo-controls",
  // Photo Studio is its own full-screen layer (not under photo-controls). Leaving it
  // open after a photostudio cell made every later menu-mock click time out on a
  // full-sized #mb-race (elementFromPoint hit #photo-studio instead), 2026-10-10.
  "photo-studio",
  // Pre-race loading cover also sits above the title and is not a sheet.
  "loading",
  // A modal <dialog> left open keeps the whole page inert: the next cell's
  // click on #mb-race times out on a button that measures perfectly visible
  // (quali SKIPPED behind duelpicker in every sweep, 2026-09-30).
  "duel-picker",
  // UiLayers layers (js/ui/layers.js DEFS) the list had drifted from: the free
  // camera, the garage arrival tuner, the TITLE LAYOUT editor bar and the HUD
  // arrange bar. ui-reset.mjs closes them through their doors; this list is
  // only its hidden=true FALLBACK. Deliberately absent: #overlay (the title
  // itself), #rotate-device (CSS-gated on body.in-race + a portrait media
  // query, never `hidden` — the reset strips in-race instead), and the
  // #ios-install / #install-chip tips (not layers; ui-reset TIP_IDS).
  // tests/unit/ui-reset-tap-floor.test.mjs pins this against DEFS.
  "freecam", "garrival", "ceremony-cooldown", "ceremony-parc", "ceremony-podium",
  "tl-editor", "hud-arrange-bar", "dock-edit-bar", "screen-arranger",
  "thumb-trainer",
  "trophy-cabinet",
];

// The id enum lives in menu-screen-ids.mjs so an MCP schema reads it without
// loading playwright (#13910). A screen added above needs its id there too.
{
  const ids = SCREENS.map((s) => s.id);
  if (ids.join() !== SCREEN_IDS.join()) {
    const add = ids.filter((id) => !SCREEN_IDS.includes(id)), drop = SCREEN_IDS.filter((id) => !ids.includes(id));
    throw new Error(`menu-screens: SCREENS ids drifted from tools/ui/menu-screen-ids.mjs (add ${add.join(",") || "-"}; drop ${drop.join(",") || "-"}; else order)`);
  }
}
export { listScreenIds };

export function getScreen(id) {
  return SCREENS.find((s) => s.id === id) || null;
}

// Strict: a pattern that selects nothing is a typo, not an empty sweep (#3305).
function pickByName(all, patternArg, nameOf, flag) {
  if (!patternArg) return all;
  const pats = patternArg.split(",");
  const hit = (p, n) => (p.endsWith("*") ? n.startsWith(p.slice(0, -1)) : n === p);
  const bad = pats.filter((p) => !all.some((x) => hit(p, nameOf(x))));
  if (bad.length) {
    throw new CliArgError(`${flag}: no match for ${bad.map((b) => JSON.stringify(b)).join(", ")}`
      + `\n  valid ids: ${all.map(nameOf).join(" ")}`);
  }
  return all.filter((x) => pats.some((p) => hit(p, nameOf(x))));
}

export function pickScreens(all, patternArg) {
  return pickByName(all, patternArg, (x) => x.id, "--screens");
}

export function pickViewports(all, patternArg) {
  return pickByName(all, patternArg, ([n]) => n, "--viewports");
}

/**
 * Owner cells (`bryce-*`): seed his live settings export before the first script runs, so the cell boots the way his
 * phone does. A no-op for every other viewport. Call it on the context right after newContext. Returns the preset or null.
 */
export async function seedOwnerProfile(ctx, vpEntry) {
  const mark = vpEntry && vpEntry[4];
  if (!mark || !mark.bryce) return null;
  const preset = brycePhone({ window: mark.bryce });
  await ctx.addInitScript(seedStoreInPage, preset.localStorage);
  return preset;
}

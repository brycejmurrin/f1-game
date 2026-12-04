/* ui-fit round 6 — Settings APPEARANCE studio fit (survey rank 7).
   Pins css/appearance-studio.css tall/wide reflow + pad above BACK, and
   the layout-audit SCREENS cell so PREVIEW PRESET tiles stay reachable. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cssRules, decl } from "../helpers/css-rules.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const css = fs.readFileSync(path.join(ROOT, "css/appearance-studio.css"), "utf8");
const screens = fs.readFileSync(path.join(ROOT, "tools/ui/menu-screens.mjs"), "utf8");
const rules = cssRules(css);
const PAD = "calc(var(--tap) + var(--pad))";
const PANEL = "#pm-panel-appearance[data-appearance-studio]";
const BODY = "#pmsettings:has(#pm-panel-appearance:not([hidden])[data-appearance-studio]) #pm-settings-body";
const FOOT = "#pmsettings:has(#pm-panel-appearance:not([hidden])[data-appearance-studio]) #pmsettings-inner > .sheet-foot";
const TALL = "#pmsettings-inner[data-shape=\"tall\"] #appearance-themes";
const TALL_CTRL = "#pmsettings-inner[data-shape=\"tall\"] #appearance-studio [data-as=\"controls\"]";
const TALL_PREV = "#pmsettings-inner[data-shape=\"tall\"] #appearance-studio [data-as=\"preview-side\"]";
const TALL_LIST = "#pmsettings-inner[data-shape=\"tall\"] #appearance-studio [data-as=\"preset-list\"]";
const TALL_TILE = "#pmsettings-inner[data-shape=\"tall\"] #appearance-studio [data-as=\"preset-list\"] button";
const WIDE = { context: /@container sheet \(min-width: 52rem\)/ };   // UI contract 2026-11-06 gap 4: width in own px, never aspect

test("APPEARANCE panel pads so the last studio tile can scroll above BACK", () => {
  assert.equal(decl(rules, PANEL, "padding-bottom"), PAD,
    "#pm-panel-appearance must pad by --tap + --pad so presets clear .sheet-foot");
  assert.equal(decl(rules, PANEL, "scroll-padding-bottom"), PAD);
  assert.equal(decl(rules, PANEL, "overflow"), null,
    "do not give the region its own scroller — #pm-settings-body already scrolls");
});

test("open APPEARANCE page keeps body scroll-pad and foot tap floor", () => {
  assert.equal(decl(rules, BODY, "scroll-padding-bottom"), PAD);
  assert.equal(decl(rules, FOOT, "min-height"), "var(--tap)",
    "BACK foot stays at the --tap floor while the appearance page is open");
});

test("tall studio puts presets first and uses a 2-col tile track", () => {
  assert.equal(decl(rules, TALL, "grid-template-columns"), "minmax(0, 1fr)");
  assert.equal(decl(rules, TALL_CTRL, "order"), "-1",
    "controls (PREVIEW PRESET) sit above the preview so tiles are not under BACK");
  assert.equal(decl(rules, TALL_PREV, "order"), "0");
  assert.equal(decl(rules, TALL_PREV, "position"), "static");
  assert.equal(decl(rules, TALL_LIST, "grid-template-columns"), "repeat(2, minmax(0, 1fr))",
    "two equal columns — not auto-fit leftovers that crush at scale 200");
  assert.equal(decl(rules, TALL_TILE, "min-height"), "max(var(--tap-paint), calc(var(--tap) * 2.1))");
  assert.equal(decl(rules, TALL_TILE, "min-width"), "var(--tap-paint)");
});

test("the studio is one column with the preview on top; two columns only from 52rem of sheet (gap 4)", () => {
  assert.equal(decl(rules, "#appearance-themes", "grid-template-columns"), "minmax(0, 1fr)");
  assert.equal(decl(rules, "#appearance-studio [data-as=\"preview-side\"]", "order"), "-1", "preview first in the stack");
  assert.equal(decl(rules, "#appearance-studio [data-as=\"preview-side\"]", "position"), "static");
  assert.equal(decl(rules, "#appearance-themes", "grid-template-columns", WIDE), "minmax(0, 1.15fr) minmax(0, 0.95fr)");
  assert.equal(decl(rules, "#appearance-studio [data-as=\"preview-side\"]", "position", WIDE), "sticky");
  assert.equal(decl(rules, "#appearance-studio [data-as=\"preset-list\"]", "grid-template-columns", WIDE), "repeat(4, minmax(0, 1fr))",
    "a laptop sheet: four across, so ENDURANCE fits its tile (#7726)");
  assert.equal(decl(rules, "#appearance-studio [data-as=\"preset-list\"] button", "min-height", WIDE), "var(--tap-paint)");
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");   // comments name the old switches on purpose
  assert.doesNotMatch(src, /@media \(max-width: 9[06]0px\)|min-width: 641px|data-shape="wide"/,
    "no media-query or aspect switch may give a phone the tablet split again");
});

test("phone preset tiles are at least three taps wide and name at --fs-micro (gap 4)", () => {
  assert.equal(decl(rules, "#appearance-studio [data-as=\"preset-list\"]", "grid-template-columns"),
    "repeat(auto-fit, minmax(min(100%, calc(var(--tap) * 3)), 1fr))");
  assert.equal(decl(rules, "#appearance-studio [data-as=\"preset-list\"] strong", "font-size"), "var(--fs-micro)",
    "measured 852x393 large text: 16 own / 17.4 painted px, was 10.9 / 11.9");
});

test("studio buttons keep the --tap / --tap-paint floors", () => {
  assert.equal(decl(rules, "#appearance-studio button", "min-height"), "var(--tap)");
  assert.equal(decl(rules, "#appearance-studio [data-as=\"preset-list\"] button", "min-height"),
    "max(var(--tap-paint), calc(var(--tap) * 2.35))",
    "preset tiles keep the taller art box and never drop below --tap-paint");
  assert.equal(decl(rules, "#appearance-studio input, #appearance-studio select", "min-height"), "var(--tap-paint)");
  assert.equal(decl(rules, "#appearance-studio [data-as=\"segment\"] > button", "min-width"), "var(--tap-paint)",
    "HOME / HUD / device chips never shrink below --tap-paint");
});

test("layout-audit SCREENS opens #pm-panel-appearance", () => {
  assert.match(screens, /id:\s*"settingsappearance"/, "settingsappearance catalog id");
  assert.match(
    screens,
    /id:\s*"settingsappearance"[\s\S]*?#pm-open-appearance[\s\S]*?pm-panel-appearance/,
    "settingsappearance must click the APPEARANCE door and wait for #pm-panel-appearance",
  );
  assert.match(
    screens,
    /id:\s*"settingsappearance"[\s\S]*?root:\s*"#pmsettings"/,
    "measure the whole sheet (BACK lives in .sheet-foot, not the region)",
  );
});

test("menu accent chips keep preset names readable at UI 200%", () => {
  const settings = fs.readFileSync(path.join(ROOT, "css/settings.css"), "utf8");
  const rules = cssRules(settings);
  const CHIP = "#pmsettings-inner #pm-panel-appearance .pm-accent-chip";
  assert.equal(decl(rules, CHIP, "white-space"), "normal");
  assert.equal(decl(rules, CHIP, "text-overflow"), "clip");
  assert.equal(decl(rules, CHIP, "overflow"), "visible");
  assert.equal(decl(rules, CHIP, "height"), "auto");
});

test("settings sheet head wraps at high UI scale", () => {
  const settings = fs.readFileSync(path.join(ROOT, "css/settings.css"), "utf8");
  const rules = cssRules(settings);
  assert.equal(decl(rules, "#pmsettings-inner > .sheet-head h2", "min-width"), "0");
  assert.equal(decl(rules, "#pmsettings-inner > .sheet-head h2", "max-width"), "100%");
});

test("r6 carve stays Settings APPEARANCE (no foreign selectors)", () => {
  const m = css.match(/UI Fit r6: Settings APPEARANCE[\s\S]*?#appearance-studio \[data-as="preview-content"\]\s*\{[^}]*\}/);
  assert.ok(m, "r6 appearance block present with studio / pad / shape selectors");
  assert.doesNotMatch(m[0], /#hud|#lighting|#camtune|#ps-|title|#cs-|touch-controls|#pm-panel-a11y/,
    "must not retarget HUD / tuner / Photo Studio / garage / title / a11y selectors");
  assert.match(m[0], /#pm-panel-appearance/);
  assert.match(m[0], /#appearance-studio/);
  assert.match(m[0], /data-shape="tall"/);
  assert.match(m[0], /preset-list/);
});

test("mobile-ui: Settings sheet-w is 1020; wide compact-at is 620", () => {
  const settings = fs.readFileSync(path.join(ROOT, "css/settings.css"), "utf8");
  const sRules = cssRules(settings);
  assert.equal(decl(sRules, "#pmsettings", "--sheet-w"), "1020px");
  assert.equal(decl(sRules, 'body:not(.desktop) #pmsettings-inner:not([data-shape="tall"])', "--compact-at"), "620px");
  assert.equal(decl(sRules, '#pmsettings-inner:not([data-shape="tall"])', "--compact-at"), null, "desktop keeps the 480 compact-at");
});

test("mobile-ui: the Settings fold plate keeps its border on :hover/:active (no hover layout loop)", () => {
  const rules = cssRules(fs.readFileSync(path.join(ROOT, "css/settings-controls.css"), "utf8"));
  const HOVER_MQ = "@media (hover: hover) and (pointer: fine)";
  const PLATE = "1px solid var(--plate-line)";
  const at = (sel, mq) => rules.findIndex((r) => r.selector === sel && r.context.filter((c) => c.startsWith("@media")).join(" ") === mq);
  // In order: the plain-fold hover (border: none), the plate covering :active, then a gated :hover plate that
  // follows the plain-fold hover (same specificity) so it wins.
  const plainHover = at(":is(#pmsettings-inner .pm-group) details > summary:hover, #rs-body details > summary:hover", HOVER_MQ);
  const plate = at("#pmsettings-inner .pm-group details > summary, #pmsettings-inner .pm-group details > summary:active", "");
  const plateHover = at("#pmsettings-inner .pm-group details > summary:hover", HOVER_MQ);
  assert.notEqual(plainHover, -1, "the plain-fold hover rule exists");
  assert.equal(rules[plainHover].decls.get("border"), "none");
  assert.notEqual(plate, -1, "the plate rule covers summary and :active");
  assert.equal(rules[plate].decls.get("border"), PLATE);
  assert.notEqual(plateHover, -1, "a gated :hover plate exists");
  assert.equal(rules[plateHover].decls.get("border"), PLATE);
  assert.equal(plainHover < plate && plate < plateHover, true, "gated :hover keeps the plate, after the plain-fold hover");
});

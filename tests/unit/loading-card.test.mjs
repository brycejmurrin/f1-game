/* THE LOADING CARD'S GEOMETRY — the three numbers the flyby editor authors.
 *
 * js/ui/loading-screen.js is a DOM screen and nothing here boots one. What is
 * checkable without a browser is the part that decides what reaches the
 * stylesheet, and that part is where this feature can actually break a player's
 * game rather than just look wrong:
 *
 *  1. A PARTIAL OR HOSTILE GEOMETRY MUST NOT REACH CSS. The value comes out of
 *     localStorage, so it can be a save from a future build, a hand-edited
 *     blob, or half an object. `NaNvw` in a custom property is not an error CSS
 *     reports — the declaration is dropped and the card silently keeps whatever
 *     it had, which is the one failure mode nobody would think to look for.
 *  2. NULL IS WHAT "UNCHANGED" IS STORED AS. The flyby shot list learned this
 *     the expensive way (see persist() in js/camera/flyby-panel.js): storing a
 *     copy of the defaults pins the player to today's numbers and silently
 *     ignores every later change to them.
 *
 * Run: node --test tests/unit/loading-card.test.mjs   (npm run test:tooling-fast)
 */
import { readCssSource } from "../helpers/css-source.mjs";
import { cssRules } from "../helpers/css-rules.mjs";
import { GAME_REL, gameSource, symbolSource } from "../helpers/game-source.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ROOT } from "../helpers/root.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
/** Declarations of every rule whose selector LIST holds `sel` exactly (reformat- and reorder-proof). */
const ruleDecls = (css, sel) => {
  const out = new Map();
  for (const r of cssRules(css)) if (r.selector.split(",").map((x) => x.trim()).includes(sel)) for (const [k, v] of r.decls) out.set(k, v);
  return out;
};
const phaseCard = (phase) => ruleDecls(readCssSource("css/overlays.css"), `#loading[data-phase="${phase}"] #ld-card`);

/** LoadingCard + LoadingScreen, evaluated alone — the same `const` → `var`
 *  rewrite tests/unit/flyby-panel.test.mjs uses for the other UI modules. */
function load() {
  const sb = { Math, JSON, Object, Array, Number, String, isFinite, Date, console };
  sb.window = sb;
  vm.runInNewContext(read("js/ui/cvd-palette.js").replace(/^const\b/gm, "var"), sb,
    { filename: absSrc("js/ui/cvd-palette.js") });
  vm.runInNewContext(read("js/ui/loading-card.js").replace(/^const\b/gm, "var"), sb,
    { filename: absSrc("js/ui/loading-card.js") });
  withM4(sb); loadDom(sb);
  vm.runInNewContext(read("js/ui/loading-screen.js").replace(/^const\b/gm, "var"), sb,
    { filename: absSrc("js/ui/loading-screen.js") });
  assert.ok(sb.LoadingCard, "js/ui/loading-card.js assigns the LoadingCard global");
  assert.ok(sb.LoadingScreen, "js/ui/loading-screen.js assigns the LoadingScreen global");
  return sb;
}

const { LoadingCard: LC, LoadingScreen: LS } = load();
const { CARD, CARD_KEYS, clampCard, cardPristine, cardVars } = LS;

/** Pure keys LoadingScreen must keep as the same references LoadingCard exports. */
const PURE_KEYS = [
  "FLY_MS", "isAutomation", "CARD_MS", "SHORT_FLY_MS", "SKIP_GRACE_MS", "SKIP_STREAK", "FLY_MAX_MS",
  "flyMsFor", "packSettled", "warmPresentReady", "metaRows", "nextSkips",
  "CARD", "CARD_KEYS", "clampCard", "cardPristine", "cardVars",
  "isGridShot", "gridField", "gridLayout", "gridColour", "gridInk", "GRID_ROW_MIN",
];

test("LoadingScreen re-exports LoadingCard's pure helpers by reference", () => {
  for (const k of PURE_KEYS) {
    assert.ok(Object.prototype.hasOwnProperty.call(LC, k), `LoadingCard missing ${k}`);
    assert.ok(Object.prototype.hasOwnProperty.call(LS, k), `LoadingScreen missing re-export ${k}`);
    assert.equal(LS[k], LC[k], `${k} must be the same reference on LoadingScreen`);
  }
  assert.equal(Object.prototype.hasOwnProperty.call(LS, "SLOW_TEXT"), false, "SLOW_TEXT is local to slowNotice");
});

test("the registry is complete: every key has a range, a step, a label and a default inside it", () => {
  assert.ok(CARD_KEYS.length >= 3, "size and both axes, at least");
  for (const k of CARD_KEYS) {
    const d = CARD[k];
    assert.ok(d, `${k} has no definition`);
    assert.ok(d.label && d.label.length > 2, `${k} has no label for its slider`);
    assert.ok(Number.isFinite(d.min) && Number.isFinite(d.max) && d.min < d.max, `${k} has no usable range`);
    assert.ok(d.step > 0, `${k} has no step`);
    assert.ok(d.def >= d.min && d.def <= d.max, `${k}'s shipped default is outside its own slider`);
  }
});

test("clampCard fills EVERY field from anything at all — the store can hand back a fragment", () => {
  for (const hostile of [null, undefined, {}, [], "1.2", 7, { scale: "big" }, { scale: NaN }, { x: Infinity }]) {
    const g = clampCard(hostile);
    for (const k of CARD_KEYS) {
      assert.ok(Number.isFinite(g[k]), `${k} came back ${g[k]} from ${JSON.stringify(hostile)}`);
      assert.ok(g[k] >= CARD[k].min && g[k] <= CARD[k].max, `${k} came back out of range`);
    }
  }
});

test("a partial save keeps what it has and defaults the rest — it is not thrown away whole", () => {
  const g = clampCard({ x: 12 });
  assert.equal(g.x, 12);
  assert.equal(g.scale, CARD.scale.def);
  assert.equal(g.y, CARD.y.def);
});

test("null, \"\" and false are not a stored 0 — scale falls back to its default (#12509)", () => {
  for (const scale of [null, "", false, [], "  "]) {
    const g = clampCard({ scale, x: 5 });
    assert.equal(g.scale, 1, `scale ${JSON.stringify(scale)}`);
    assert.equal(g.x, 5);
  }
  assert.equal(clampCard({ scale: "1.2" }).scale, 1.2, "a numeric string still counts");
});

test("an out-of-range value is CLAMPED, never dropped — a card three times the screen is a card nobody can move back", () => {
  const big = clampCard({ scale: 99, x: 5000, y: -5000 });
  assert.equal(big.scale, CARD.scale.max);
  assert.equal(big.x, CARD.x.max);
  assert.equal(big.y, CARD.y.min);
  const small = clampCard({ scale: -3 });
  assert.equal(small.scale, CARD.scale.min);
});

test("the shipped geometry is pristine, and one moved field is not", () => {
  assert.equal(cardPristine(null), true, "no save at all is the shipped card");
  assert.equal(cardPristine({}), true);
  const def = {};
  for (const k of CARD_KEYS) def[k] = CARD[k].def;
  assert.equal(cardPristine(def), true, "a geometry equal to the defaults must still store as null");
  assert.equal(cardPristine(Object.assign({}, def, { x: 3 })), false);
  // …and a value that CLAMPS back onto the default is pristine, because what
  // the card ends up at is what "unchanged" means.
  assert.equal(cardPristine(Object.assign({}, def, { scale: "nonsense" })), true);
});

test("cardVars emits parseable CSS for every input, hostile ones included", () => {
  for (const hostile of [null, { scale: NaN, x: "left", y: {} }, { x: 1e9 }]) {
    const v = cardVars(hostile);
    // A bare number for the scale: the stylesheet divides the width cap by it,
    // and a unit there makes the whole calc() invalid.
    assert.match(v["--ld-card-scale"], /^[0-9]+(\.[0-9]+)?$/, JSON.stringify(v));
    // The offsets carry the SCREEN's units, not the card's. A percentage would
    // be a percentage of the card, so the same saved number would move a scaled
    // card further than an unscaled one.
    assert.match(v["--ld-card-x"], /^-?[0-9]+(\.[0-9]+)?vw$/, JSON.stringify(v));
    // svh, not vh (UI scaling contract gap 22): 100vh is the TALL viewport under a
    // phone's dynamic toolbar, so a vh offset moved the card further in Safari.
    assert.match(v["--ld-card-y"], /^-?[0-9]+(\.[0-9]+)?svh$/, JSON.stringify(v));
    for (const s of Object.values(v)) assert.ok(!/NaN|undefined|Infinity/.test(s), s);
  }
});

test("the stylesheet reads exactly the custom properties this module writes, and gives each one a fallback", () => {
  // The two halves of this feature live in different files and neither imports
  // the other. A renamed property fails SILENTLY — CSS drops an unknown var()
  // and the card renders at its fallback, which looks exactly like "the player
  // never moved it".
  const css = readCssSource("css/overlays.css");
  for (const name of Object.keys(cardVars(null))) {
    assert.ok(css.includes(name), `css/overlays.css never reads ${name}`);
    assert.match(css, new RegExp(`var\\(${name},\\s*[^)]+\\)`),
      `${name} is read with no fallback — a browser with no saved geometry gets an invalid declaration`);
  }
});

test("the shipped default is the card that ships TODAY: no offset, no rescale", () => {
  // If this ever needs changing, the change belongs in the stylesheet, not
  // here: a non-identity default means every player's stored "unchanged" is a
  // different card from the one the CSS draws without JS.
  const v = cardVars(null);
  assert.equal(v["--ld-card-scale"], "1");
  assert.equal(v["--ld-card-x"], "0vw");
  assert.equal(v["--ld-card-y"], "0svh");
});

/* ── THE LETTERBOX ─────────────────────────────────────────────────────────
 * CSS only (css/overlays.css), so what is checkable here is the SOURCE: the
 * bars exist, are keyed on the flyby's run phase alone, are gated on landscape
 * and on motion being welcome, and the card paints above them. */

/** The body of the first `@media` block whose prelude matches `re`. */
function mediaBody(css, re) {
  const at = css.search(re);
  if (at < 0) return "";
  let i = css.indexOf("{", at), depth = 0;
  const start = i + 1;
  for (; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(start, i);
  }
  return "";
}

test("letterbox bars run over the flyby only, in landscape, and never under reduced motion", () => {
  const css = readCssSource("css/overlays.css");
  const bars = ruleDecls(css, "#loading::before");
  assert.equal(bars.get("content"), "none", "the bars must be OFF by default — only the run phase turns them on");
  assert.match(bars.get("height"), /2\.35/, "a 2.35:1 frame");
  assert.equal(ruleDecls(css, "#loading::after").get("content"), "none");
  const gated = mediaBody(css, /@media[^{]*orientation:\s*landscape[^{]*prefers-reduced-motion:\s*no-preference/);
  assert.ok(gated, "the bars are gated on landscape AND prefers-reduced-motion: no-preference");
  assert.match(gated, /#loading\[data-phase="run"\]::before/);
  assert.match(gated, /#loading\[data-phase="run"\]::after/);
  assert.match(gated, /content:\s*""/, "…and that is where they get their content");
  assert.match(gated, /var\(--ld-fly,\s*24s\)/, "timed to the run's budget, falling back to the shipped 24 s");
  // Nowhere else turns them on: not the no-world card, not the editor's hold.
  const outside = css.replace(gated, "");
  assert.ok(!/#loading\[data-phase="[a-z]+"\]::(before|after)/.test(outside),
    "a letterbox rule outside the landscape/motion gate");
  assert.ok(!/data-phase="(card|hold)"\]::(before|after)/.test(css), "the card and hold phases never letterbox");
  // They OPEN at the end: the last keyframe puts each bar back off-screen.
  for (const [name, dir] of [["ld-bar-top", "-100%"], ["ld-bar-bottom", "100%"]]) {
    const kf = css.match(new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?)\\n\\}`));
    assert.ok(kf, `@keyframes ${name} is missing`);
    assert.ok(new RegExp(`0%,\\s*100%\\s*\\{\\s*transform:\\s*translateY\\(${dir.replace(/[-%]/g, "\\$&")}\\)`).test(kf[1]),
      `${name} must start AND end off-screen — the bars open on the last beat`);
  }
});

test("the card paints ABOVE the letterbox, so the bottom bar never covers it", () => {
  const css = readCssSource("css/overlays.css");
  const card = ruleDecls(css, "#ld-card");
  assert.equal(card.get("position"), "relative");
  const cz = Number(card.get("z-index"));
  const bz = Number(ruleDecls(css, "#loading::before").get("z-index") ?? ruleDecls(css, "#loading::after").get("z-index"));
  assert.ok(Number.isFinite(cz) && Number.isFinite(bz) && cz > bz, `card z ${cz} must exceed bar z ${bz}`);
  // The shipped placement is bottom-centre with no offset: the lower third
  // overlaps the bottom bar, which is why the stacking order matters at all.
  assert.equal(CARD.y.def, 0);
});

/* ── THE HABITUAL SKIPPER ──────────────────────────────────────────────────
 * Three flybys skipped in a row and the next one is SHORT_FLY_MS. Checked on
 * the pure pair first, then through a real create() with stub DOM, a stub
 * store and fake timers — which is where "the announcer gets the shorter
 * budget" and "the shots follow" (progress() over the run's own length) live. */

test("the streak: a skip extends it, a watched flyby clears it, hostile input is no streak", () => {
  const { flyMsFor, nextSkips, FLY_MS, SHORT_FLY_MS, SKIP_STREAK } = LS;
  assert.equal(FLY_MS, 20000);
  assert.equal(SHORT_FLY_MS, 10000);
  assert.equal(SKIP_STREAK, 3);
  for (const n of [0, 1, 2, null, undefined, "x", NaN, -5, {}]) assert.equal(flyMsFor(n), FLY_MS, String(n));
  for (const n of [3, 4, 99, "3"]) assert.equal(flyMsFor(n), SHORT_FLY_MS, String(n));
  assert.equal(nextSkips(0, true), 1);
  assert.equal(nextSkips(2, true), 3);
  assert.equal(nextSkips(7, false), 0, "one flyby watched to the end resets the streak");
  for (const n of [null, undefined, "junk", NaN, -2, {}]) assert.equal(nextSkips(n, true), 1, String(n));
  assert.equal(nextSkips(99, true), 99, "capped");
  assert.equal(nextSkips(2.7, true), 3);
});

/** A LoadingScreen instance over stubs: every $() id is a do-nothing element,
 *  timers and Date are fake, the store is a Map, and the announcer records the
 *  budget it was handed. */
function harness(stored = {}, storeOverride = null, docEl = null, nav = undefined) {
  let now = 5000, seq = 0;
  const q = [], listeners = {}, saved = new Map(Object.entries(stored));
  const plays = [];
  const elem = () => ({
    dataset: {}, style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
    hidden: true, innerHTML: "", textContent: "",
    replaceChildren() {}, appendChild() {}, append() {},
  });
  const els = {};
  const sb = {
    Math, JSON, Object, Array, Number, String, Set, isFinite, console,
    Date: { now: () => now },
    setTimeout(fn, ms) { const id = ++seq; q.push({ id, at: now + (ms || 0), fn }); return id; },
    clearTimeout(id) { const k = q.findIndex((t) => t.id === id); if (k >= 0) q.splice(k, 1); },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || new Set()).add(fn); },
    removeEventListener(type, fn) { if (listeners[type]) listeners[type].delete(fn); },
    document: { createElement: () => elem(), documentElement: docEl },
    Log: { warn() {}, info() {} },
  };
  if (nav !== undefined) sb.navigator = nav;
  sb.window = sb;
  vm.runInNewContext(read("js/ui/cvd-palette.js").replace(/^const\b/gm, "var"), sb,
    { filename: absSrc("js/ui/cvd-palette.js") });
  vm.runInNewContext(read("js/ui/loading-card.js").replace(/^const\b/gm, "var"), sb,
    { filename: absSrc("js/ui/loading-card.js") });
  withM4(sb); loadDom(sb);
  vm.runInNewContext(read("js/ui/loading-screen.js").replace(/^const\b/gm, "var"), sb,
    { filename: absSrc("js/ui/loading-screen.js") });
  const races = [];
  const screen = sb.LoadingScreen.create({
    $: (id) => (els[id] = els[id] || elem()),
    Tracks: {}, TrackMaps: { corners: () => [] }, Flags: { svg: () => "" },
    store: storeOverride || { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) },
    announcer: () => ({ play: (info, budget) => { plays.push(budget); return true; }, stop() {} }),
  });
  const info = { track: { id: "monza", name: "MONZA", country: "Italy" }, laps: 5, hasWorld: true };
  return {
    screen, saved, plays, races, els, sb,
    run: (over = {}) => screen.run(Object.assign({}, info, over), () => races.push(now)),
    skip: (ev = {}) => { for (const fn of listeners.keydown || []) fn(Object.assign({ type: "keydown", repeat: false }, ev)); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        q.sort((a, b) => a.at - b.at || a.id - b.id);
        if (!q.length || q[0].at > end) break;
        const t = q.shift(); now = t.at; t.fn();
      }
      now = end;
    },
  };
}

test("SETTINGS › MOTION: REDUCED still runs the card, the flyby and the announcer after the garage leave — a tap skips them", () => {
  const h = harness({}, null, { dataset: { motion: "reduce" } });
  h.run();
  assert.equal(h.els.loading.dataset.phase, "run", "the flyby runs under the in-game REDUCED setting (2026-10-09: the 700 ms card read as a broken start)");
  assert.equal(h.plays.at(-1), LS.FLY_MS, "the announcer reads over it, fitted to the full cut");
  h.tick(LS.CARD_MS);
  assert.equal(h.races.length, 0, "the race does not start after a 700 ms card");
  h.tick(LS.FLY_MS - LS.CARD_MS);
  assert.equal(h.races.length, 1, "the race starts when the flyby has run its length");
  const skip = harness({}, null, { dataset: { motion: "reduce" } });
  skip.run(); skip.tick(2000); skip.skip();
  assert.equal(skip.races.length, 1, "still skippable: a tap after the grace window goes to the race");
  const on = harness({}, null, { dataset: {} });
  on.run();
  assert.equal(on.els.loading.dataset.phase, "run", "motion ON keeps the flyby");
});

test("software GL, a PLAYER (no automation): raceIntro's hasWorld:false still shows the race card, then starts the race", () => {
  const player = harness({}, null, null, { webdriver: false });
  player.run({ hasWorld: false });
  assert.equal(player.els.loading.dataset.phase, "card", "the card naming the event, not a skipped screen");
  assert.equal(player.els.loading.hidden, false, "the screen is up");
  assert.equal(player.plays.length, 0, "no announcer read over the short card");
  assert.equal(player.races.length, 0, "the race waits for the card");
  player.tick(LS.CARD_MS);
  assert.equal(player.races.length, 1, "the race starts after the card");
});

test("a harness-driven launch (navigator.webdriver) keeps the 700 ms card and hands off to the grid promptly; a player's reduced motion still flies", () => {
  const bot = harness({}, null, { dataset: { motion: "reduce" } }, { webdriver: true });
  bot.run();
  assert.equal(bot.els.loading.dataset.phase, "card", "automation: the card, not a 20-60 s flyby on software GL");
  assert.equal(bot.plays.length, 0, "no announcer read over a 700 ms card");
  bot.tick(LS.CARD_MS);
  assert.equal(bot.races.length, 1, "the race starts after the card");
  const player = harness({}, null, { dataset: { motion: "reduce" } }, { webdriver: false });
  player.run();
  assert.equal(player.els.loading.dataset.phase, "run", "a player under REDUCED still gets the flyby (#1290)");
});

test("a skip of the GARAGE leave (offered once ready) ends the drive-out only, so it is no flyby skip (#7696)", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/ui/loading-screen.js"), "utf8");
  const note = src.slice(src.indexOf("function noteFlyby("), src.indexOf("const MAP_W"));
  assert.match(note, /if \(phase !== "run"\) return;/, "only a flyby counts: a garage skip leaves the flyby to play");
  const run = src.slice(src.indexOf("function run(info, go)"), src.indexOf("function stop()"));
  assert.ok(!/prefers-reduced-motion/.test(run) && !/dataset\.motion/.test(run), "run() reads no motion flag: the flyby and the announcer always follow the garage leave");
});

test("three skips in a row shorten the next flyby — and its announcer budget — to SHORT_FLY_MS", () => {
  const h = harness();
  for (let k = 0; k < 3; k++) {
    h.run();
    assert.equal(h.plays.at(-1), LS.FLY_MS, `flyby ${k + 1} is still the full cut`);
    h.tick(2000);
    h.skip();
    assert.equal(h.saved.get("flySkips"), k + 1);
    h.screen.stop();
  }
  h.run();
  assert.equal(h.plays.at(-1), LS.SHORT_FLY_MS, "the announcer is fitted to the SHORT budget");
  assert.equal(h.els.loading.style.props["--ld-fly"], LS.SHORT_FLY_MS + "ms", "the letterbox is timed to it too");
  // The shots follow: progress() is a fraction of THIS run's length.
  h.tick(LS.SHORT_FLY_MS / 2);
  assert.ok(Math.abs(h.screen.progress() - 0.5) < 1e-9, `progress ${h.screen.progress()} halfway through the short cut`);
  // …and the race starts when the short flyby ends, not at FLY_MS.
  h.tick(LS.SHORT_FLY_MS / 2);
  assert.equal(h.races.length, 4, "every run handed over to the race");
});

test("busy(): the card over the scrim without a circuit, no timer, no skip, not active", () => {
  const h = harness();
  assert.equal(h.screen.busy("Returning"), true);
  assert.equal(h.els.loading.dataset.phase, "busy");
  assert.equal(h.els.loading.hidden, false, "the plate is up while garage teardown / a start waits");
  assert.equal(h.els["ld-name"].textContent, "RETURNING");
  assert.equal(h.els["ld-gp"].textContent, "Please wait");
  assert.equal(h.screen.active(), false, "not the flyby: game.js still owns the canvas");
  assert.equal(h.screen.busy("Starting race"), true, "already covering: keep the first phase");
  assert.equal(h.els.loading.dataset.phase, "busy");
  assert.equal(h.els["ld-name"].textContent, "RETURNING", "a second busy() does not reset the plate");
  h.skip();
  h.tick(LS.FLY_MS * 2);
  assert.equal(h.races.length, 0, "nothing to skip to and no timer");
  h.screen.stop();
  assert.equal(h.els.loading.hidden, true);
  assert.equal(h.screen.busy("Starting race"), true);
  h.screen.lowerWaitPlate();
  assert.equal(h.els.loading.hidden, true, "lowerWaitPlate drops busy once the race owns the screen");
  assert.equal(h.screen.phase(), "");
  h.run();
  h.screen.lowerWaitPlate();
  assert.equal(h.screen.phase(), "run", "a live flyby is not a wait plate");
  h.screen.stop();
  assert.equal(phaseCard("busy").get("opacity"), "1", "the busy phase shows the card");
  const game = gameSource();
  assert.match(game, /if \(!loadingScreen\.phase\(\)\) \{ loadingScreen\.building\(loadingInfo\(\)\) \|\| loadingScreen\.busy\("Starting race"\); \}/,
    "startRace raises the card before ensureScenery / stopHome");
  // startRace's sync hide + close of #race-settings is driven in the game VM (#13162 m2):
  // race-flow-fixes-vm.test.mjs "startRace() hides and closes the RACE SETTINGS dialog before it yields".
  assert.match(game, /if \(garageReturn !== "pit" && !loadingScreen\.phase\(\)\) loadingScreen\.busy\("Returning"\)/,
    "CLOSE GARAGE / BACK raise the plate before hiding #carsetup");
  assert.match(game, /if \(!_introSheet \|\| sheetPrep\) loadingScreen\.prep\(info\);/,
    "race settings covers prep with the sheet on hardware; software GL still gets the prep scrim (sheetPrep) so progress is visible");
  assert.match(game, /body:yield/,
    "startRaceBody yields after the plate is up and before ensureAudio");
  assert.match(game, /Screens\.go\("overlay"\); loadingScreen\.stop\(\); \}   \/\/ no vt: snapshot after hiding #carsetup is a black hold/,
    "title return skips the view-transition snapshot and drops the Returning plate");
  // openGarage clearing a stale busy plate (it would sit above #carsetup) is pinned in garage-prebuild.test.mjs,
  // beside markOpen: one line, one pin (#13680).
});

test("building(): the card over the scrim, no timer, no skip, not active — then run() takes over", () => {
  const h = harness();
  assert.equal(h.screen.building({ track: { id: "monza", name: "MONZA", country: "Italy" }, laps: 5 }), true);
  assert.equal(h.els.loading.dataset.phase, "build");
  assert.equal(h.els.loading.hidden, false, "the card is up while the world builds");
  assert.equal(h.screen.active(), false, "not active: game.js keeps the canvas hidden, so the old circuit never shows");
  h.skip();
  h.tick(LS.FLY_MS * 2);
  assert.equal(h.races.length, 0, "nothing to skip to and no timer: only run() starts the race");
  h.run();
  assert.equal(h.els.loading.dataset.phase, "run");
  h.tick(LS.FLY_MS);
  assert.equal(h.races.length, 1);
  assert.equal(phaseCard("build").get("opacity"), "1", "the build phase shows the card");
});

test("prep(): scrim up, race card hidden, skip arms studioSkip — garage-out owns the leave", () => {
  const h = harness();
  let skips = 0;
  assert.equal(h.screen.prep({ track: { id: "monza", name: "MONZA", country: "Italy" }, laps: 5 }, () => { skips++; }), true);
  assert.equal(h.els.loading.dataset.phase, "prep");
  assert.equal(h.els.loading.hidden, false, "prep owns the screen over a cold compile");
  assert.equal(h.screen.active(), false);
  assert.equal(phaseCard("prep").get("visibility"), "hidden", "prep keeps #ld-card out of sight until garage-out ends");
  assert.equal(phaseCard("prep").get("opacity"), undefined, "…and prep is not one of the phases that fades the card IN");
  h.tick(LS.SKIP_GRACE_MS + 1);
  h.skip();
  assert.equal(skips, 1, "prep skip reaches studioSkip like build");
  assert.equal(h.screen.garage({ track: { id: "monza", name: "MONZA", country: "Italy" }, laps: 5 }), true);
  assert.equal(h.els.loading.dataset.phase, "garage");
});

test("handoff(): the card stays up, disarmed, until render() lowers it with the race's first PRESENTED frame", () => {
  const h = harness();
  h.run();
  h.tick(LS.FLY_MS);   // the flyby played out: the race is on its way
  assert.equal(h.races.length, 1);
  assert.equal(h.screen.active(), true, "until the race lowers it, the flyby's last frame is the picture");
  h.screen.stop();     // clearMenuScreens' sweep
  assert.equal(h.screen.handoff(), true);
  assert.equal(h.els.loading.hidden, false, "the card is up again over the frame the backend has yet to paint");
  assert.equal(h.els.loading.dataset.phase, "handoff");
  assert.equal(h.screen.active(), false, "not active: the race, not the screen, decides what the canvas shows");
  h.skip();
  h.tick(LS.FLY_MS * 2);
  assert.equal(h.races.length, 1, "no timer and no skip listener: nothing is left to start");
  h.screen.stop();
  assert.equal(h.els.loading.hidden, true);
  // The two ends in game.js. startRaceBody reads active() BEFORE the sweep (a
  // race started with no screen up — netplay, __apex.race(), pm-restart — raises
  // no stale card) and render() lowers it only after a present that painted: the
  // first countdown present on TLX starts the program warm and paints nothing.
  const game = gameSource();
  const body = game.slice(game.indexOf("async function startRaceBody()"), game.indexOf("const sessionEntry ="));
  assert.match(body, /const handoff = \(loadingScreen\.active\(\) \|\| loadingScreen\.phase\(\) === "build" \|\| loadingScreen\.phase\(\) === "busy"\) && !!player;/,
    "startRaceBody still decides handoff from the screen that was up before the sweep");
  assert.match(body, /clearMenuScreens\(\); garagePre\.release\(\);[^\n]*\n\s*if \(handoff\) RaceEntryProfile\.raiseHandoff\(loadingScreen\);/,
    "startRaceBody raises the handoff card right after the sweep (and garage GPU release), only when the screen was up");
  const render = game.slice(game.indexOf("function render(dt) {"));
  assert.match(render, /if \(headlessMode\) \{ mirrorPass\.cancelPreparation\(\); loadingScreen\.lowerWaitPlate\(\); return; \}/,
    "headless lowers busy/build/handoff — present never runs");
  assert.match(render, /if \(state === "race" && !raceRestarting\) loadingScreen\.lowerWaitPlate\(\);/,
    "lights-out drops the wait plate before gfx.warming() can stall it over the HUD");
  assert.match(read("js/agent/apex.js"), /G\.cmd\.setState\("race", "agent-go"\); G\.raceT = Math\.max\(G\.raceT, 0\.5\);\s*if \(G\.loadingScreen && G\.loadingScreen\.lowerWaitPlate\) G\.loadingScreen\.lowerWaitPlate\(\);/,
    "__apex.go() drops the plate before jump() refreshHud");
  assert.match(read("js/agent/apex.js"), /G\.agentCtl\.park\(1\);[^\n]*\n\s*if \(G\.loadingScreen && G\.loadingScreen\.lowerWaitPlate\) G\.loadingScreen\.lowerWaitPlate\(\);/,
    "__apex.park() drops the plate for hud-audit");
  assert.match(render, /gfx\.present\(po\);[\s\S]{0,200}?RaceEntryProfile\.afterPresent\(loadingScreen, gfx, mirrorPass\.preparing\(\)\);/,
    "render() lowers it via afterPresent after a present that painted");
  // The two RaceEntryProfile halves, RUN against a recording screen: raiseHandoff
  // calls handoff(); afterPresent stops the card only on a painted present.
  const rep = { Math, Object, Array, Number, String, JSON, Map, Set, console, performance: { now: () => 0 } };
  rep.window = rep;
  vm.runInNewContext(read("js/perf/race-entry-profile.js").replace(/^const\b/gm, "var"), rep, { filename: absSrc("js/perf/race-entry-profile.js") });
  const REP = rep.RaceEntryProfile;
  const recScreen = (phase) => { const log = []; return { log, phase: () => phase, handoff: () => log.push("handoff"), stop: () => { log.push("stop"); phase = ""; } }; };
  let sc = recScreen("run");
  REP.raiseHandoff(sc);
  assert.deepEqual(sc.log, ["handoff"], "raiseHandoff raises the card");
  sc = recScreen("handoff");
  REP.afterPresent(sc, { warming: () => true });
  assert.deepEqual(sc.log, [], "a present while the backend is still warming paints nothing: the card stays");
  REP.afterPresent(sc, { warming: () => false }, true);
  assert.deepEqual(sc.log, [], "a pending mirror-pass preparation holds the card too");
  REP.afterPresent(sc, { warming: () => false });
  assert.deepEqual(sc.log, ["stop"], "the first painted present lowers it");
  sc = recScreen("handoff");
  REP.afterPresent(sc, { warming: () => true, backendState: () => ({ ctxLost: true }) });
  assert.deepEqual(sc.log, ["stop"], "a lost context never presents: fail fast, drop the card");
  sc = recScreen("run");
  REP.afterPresent(sc, { warming: () => false });
  assert.deepEqual(sc.log, [], "only a handoff card is lowered");
  assert.equal(phaseCard("handoff").get("opacity"), "1", "the handoff phase shows the card");
});

test("a skip inside SKIP_GRACE_MS is ignored (a double-click on RACE!), and a real skip stops the event", () => {
  const h = harness();
  h.run();
  h.skip();
  assert.equal(h.races.length, 0, "the second click of a double-click does not skip the flyby");
  assert.equal(h.saved.get("flySkips"), undefined, "…nor count toward the short cut");
  h.tick(LS.SKIP_GRACE_MS);
  let stopped = 0, prevented = 0;
  h.skip({ stopPropagation() { stopped++; }, preventDefault() { prevented++; }, cancelable: true });
  assert.equal(h.races.length, 1, "after the grace a skip starts the race");
  assert.equal(stopped + prevented, 2, "…and swallows the key, or Escape/P reach the race's pause handler on frame one");
});

test("a flyby that plays out resets the streak, and the full cut comes back", () => {
  const h = harness({ flySkips: 5 });
  h.run();
  assert.equal(h.plays.at(-1), LS.SHORT_FLY_MS);
  h.tick(LS.SHORT_FLY_MS);
  assert.equal(h.saved.get("flySkips"), 0, "watched to the end: the streak is over");
  h.screen.stop();
  h.run();
  assert.equal(h.plays.at(-1), LS.FLY_MS);
  assert.equal(h.els.loading.style.props["--ld-fly"], LS.FLY_MS + "ms");
});

test("only a FLYBY counts: the no-world card and a stop() before the end leave the streak alone", () => {
  const h = harness({ flySkips: 2 });
  h.run({ hasWorld: false });
  h.skip();
  assert.equal(h.saved.get("flySkips"), 2, "skipping the 700 ms card is not a vote on the flyby");
  h.run({ hasWorld: false });
  h.tick(LS.CARD_MS);
  assert.equal(h.saved.get("flySkips"), 2, "…and neither is letting it run");
  h.run();
  h.screen.stop();
  h.tick(LS.FLY_MS);
  assert.equal(h.saved.get("flySkips"), 2, "a run cancelled from outside is neither a skip nor a watch");
});

test("a store that throws never stops the flyby", () => {
  const boom = () => { throw new Error("storage refused"); };
  const h = harness({}, { get: boom, set: boom });
  h.run();
  assert.equal(h.plays.at(-1), LS.FLY_MS, "an unreadable streak is no streak");
  h.tick(LS.SKIP_GRACE_MS);
  h.skip();
  assert.equal(h.races.length, 1, "the skip still reaches the race when the write throws");
  h.screen.stop();
  h.run();
  h.tick(LS.FLY_MS);
  assert.equal(h.races.length, 2, "…and so does a flyby that plays out");
});

test("the flyby's one skip affordance is the top-right #ld-skip — no TAP TO RACE hint beside it (#10458)", () => {
  const css = readCssSource("css/overlays.css");
  assert.ok(!/#ld-card::after/.test(css), "no hint pseudo-element on the card (TAP TO RACE / PRESS ANY KEY TO RACE)");
  assert.ok(!/\bld-hint\b/.test(css), "the hint's fade-in keyframes are gone with it");
  assert.ok(!/TO RACE"/.test(css), "no skip label lives in CSS");
  const skip = ruleDecls(css, "#ld-skip");
  assert.equal(skip.get("position"), "absolute", "#ld-skip is pinned over the flyby");
  assert.match(skip.get("top") || "", /safe-area-inset-top/, "top edge, clear of the notch");
  assert.match(skip.get("right") || "", /safe-area-inset-right/, "right edge, as the garage's SKIP TO RACE");
  const src = read("js/ui/loading-screen.js");
  assert.match(src, /function showSkip\(\) \{\s*const r = root\(\), on = phase === "run" \|\|/, "#ld-skip shows in the run phase");
  assert.match(src, /: "SKIP TO RACE";/, "…labelled with the session it skips to");
  assert.ok(!/id="ld-(skip|hint)"/.test(read("index.html")), "#ld-skip is built by js/, not a shell node — shellNodes is at its ceiling");
});

/* ── THE STARTING GRID GRAPHIC AND THE RADIO CHECK ─────────────────────────
 * Over the flyby's grid shots the map slot shows the field as two staggered
 * columns with the player's box highlighted; as grid-mine starts, the engineer
 * says one line through TEAM RADIO. The geometry is pure; the switch and the
 * radio run through a real create() over the REAL FlybySeq.shotAt and
 * RadioLines, with the radio and the announcer as recording stubs. */

const { gridLayout, gridField, gridColour, gridInk, isGridShot, GRID_ROW_MIN } = LS;
const field = (n, me) => Array.from({ length: n }, (_, i) => ({ code: "D" + String(i).padStart(2, "0"), colour: [0.2, 0.4, 0.8], isPlayer: i === me }));
/** A bare sandbox with `files` evaluated in it (the const -> var rewrite). */
function modules(files) {
  const sb = { Math, Object, Array, Number, String, JSON, Map, Set, WeakMap, RegExp, isFinite, console, Log: { info() {}, warn() {} } };
  sb.window = sb;
  withM4(sb); loadDom(sb);
  for (const f of files) vm.runInNewContext(read(f).replace(/^const\b/gm, "var"), sb, { filename: absSrc(f) });
  return sb;
}

const inBox = (L, w, h) => L.cells.every((c) => c.x >= 0 && c.y >= 0 && c.x + c.w <= w + 1e-9 && c.y + c.h <= h + 1e-9);
/** The chip's text fits it (drawGrid's layout: the code 6 px + 1.35 fonts in after a slot number, 6 px alone; a wide code is 2.3 fonts). */
const textFits = (L) => L.cells[0].w >= 6 + (L.showPos ? L.font * 1.35 : 0) + L.font * 2.3;

test("grid geometry: the WHOLE field, in blocks of two staggered columns, P1 left and half a row ahead of P2", () => {
  const L = gridLayout(field(22, 11), 210, 150, 11);
  assert.equal(L.cells.length, 22, "every car is on the wall, not a window around the player");
  assert.deepEqual(Array.from(L.cells, (c) => c.pos), Array.from({ length: 22 }, (_, i) => i + 1));
  assert.equal(L.blocks, 2, "22 cars in the card's map box: P1-P12 | P13-P22");
  assert.ok(L.rowH >= GRID_ROW_MIN, `row ${L.rowH} px is under the legibility floor`);
  assert.ok(L.font >= 10 && L.showPos, `a ${L.font} px chip with its position on a desktop card`);
  assert.ok(inBox(L, 210, 150), "every chip inside the card's map box");
  assert.ok(textFits(L), "'12 D11' fits its chip");
  for (const c of L.cells) assert.equal(c.col, (c.pos - 1) % 2, "odd positions left, even right");
  for (let k = 0; k + 1 < L.cells.length; k += 2) {
    const a = L.cells[k], b = L.cells[k + 1];
    assert.equal(a.block, b.block, "a grid row never splits across blocks");
    assert.ok(a.x + a.w < b.x, "the odd slot is on the left, clear of the even one");
    assert.ok(Math.abs(b.y - a.y - L.rowH / 2) < 1e-9, "the even slot is half a row behind");
  }
  const p13 = L.cells[12], p12 = L.cells[11];
  assert.equal(p13.block, 1, "the second block starts at P13");
  assert.equal(p13.y, L.cells[0].y, "and at the top, beside P1");
  assert.ok(p13.x > p12.x + p12.w, "the blocks do not overlap");
  const mine = L.cells.filter((c) => c.isPlayer);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].pos, 12);
  assert.equal(mine[0].code, "D11");
});

test("grid geometry: a phone keeps every car and drops the position before the code", () => {
  // The canvas shown at 70 %: rows too short and chips too narrow for "P12 D11".
  const phone = gridLayout(field(22, 11), 147, 105, 11);
  assert.equal(phone.cells.length, 22);
  assert.ok(inBox(phone, 147, 105));
  assert.equal(phone.showPos, false, "a 31 px chip carries the code alone");
  assert.ok(phone.font >= 10, `a ${phone.font} px code is not readable on a phone`);
  assert.ok(textFits(phone), "the code fits its chip");
  assert.ok(phone.cells.some((c) => c.isPlayer && c.pos === 12));
  // A wide circuit leaves a short box: every car still drawn, still inside it.
  const flat = gridLayout(field(22, 5), 210, 40, 5);
  assert.equal(flat.cells.length, 22);
  assert.ok(inBox(flat, 210, 40) && flat.cells.some((c) => c.isPlayer));
  // A tall, narrow circuit (Monza's box is ~85 x 150): one pair of columns, the
  // code alone, and still inside its chip ("P14 LAW" overran it before).
  const tall = gridLayout(field(22, 13), 85, 150, 13);
  assert.equal(tall.cells.length, 22);
  assert.ok(inBox(tall, 85, 150) && textFits(tall) && tall.font >= 8, `font ${tall.font}, pos ${tall.showPos}`);
  // The fewest blocks that are legible: a small field and a duel stay one pair of columns.
  assert.equal(gridLayout(field(10, 3), 210, 150, 3).blocks, 1);
  const duel = gridLayout(field(2, 1), 210, 150, 1);
  assert.equal(duel.rows, 1);
  assert.equal(duel.blocks, 1);
});

test("grid geometry: an unknown slot highlights nobody, and the card keeps its map", () => {
  const L = gridLayout(field(22, -1), 210, 150, -1);
  assert.equal(L.first, 0, "no player: from the front");
  assert.ok(L.cells.every((c) => !c.isPlayer));
  assert.equal(gridField(field(22, -1)), null, "a random grid (no player in it) is not drawn");
  assert.equal(gridField([{ isPlayer: true }]), null, "a field of one is not a grid");
  assert.equal(gridField([{ isPlayer: true }, { isPlayer: true }]), null, "two players is broken data");
  for (const junk of [null, undefined, "grid", 7, {}, [null, { isPlayer: true }]]) assert.equal(gridField(junk), null, JSON.stringify(junk));
  assert.ok(gridField(field(22, 3)));
});

test("grid colours: a black car is lifted to be visible, junk falls back to the accent", () => {
  assert.equal(gridColour([1, 0.502, 0]), "rgb(255,128,0)");
  // The player's chip is filled with that colour: its text goes dark on a light livery.
  assert.equal(gridInk([1, 0.95, 0.2]), "#0a0a10", "yellow chip, dark code");
  assert.equal(gridInk([0.9, 0, 0.1]), "#ffffff", "red chip, white code");
  assert.equal(gridInk("#fff"), "#0a0a10", "a white CSS chip takes dark text");
  for (const junk of [null, "rebeccapurple", [NaN, 0, 0]]) assert.equal(gridInk(junk), "#ffffff");
  const m = gridColour([0.045, 0.055, 0.065]).match(/\d+/g).map(Number);
  assert.ok(m.every((v) => v > 100), `Mercedes black must be lifted, got ${m}`);
  for (const junk of [null, undefined, [], [NaN, 0, 0], {}]) assert.equal(gridColour(junk), "#e10600");
  assert.ok(isGridShot("grid-mine") && isGridShot("grid-crane") && !isGridShot("wide") && !isGridShot(undefined));
});

/** WCAG contrast of the player's ink on the fill as the canvas paints it. */
const inkRatio = (col) => {
  const lum = (css) => {
    const rgb = css[0] === "#"
      ? css.slice(1).match(css.length > 4 ? /../g : /./g).map((h) => parseInt(h.length > 1 ? h : h + h, 16))
      : css.match(/\d+/g).map(Number);
    const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [lo, hi] = [lum(gridInk(col)), lum(gridColour(col))].sort((a, b) => a - b);
  return (hi + 0.05) / (lo + 0.05);
};

test("#15955: the player's code and slot read at 4.5:1 on every team colour as painted", () => {
  const sb = { Math };
  withM4(sb);
  vm.runInNewContext(read("js/data/teams.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/data/teams.js") });
  const colours = sb.Teams.LIST.map((t) => sb.Teams.ink(t));
  // The card's own lift never touches an on-screen team colour, so the grid matches every other screen (#16335).
  for (const c of colours) assert.equal(gridColour(c), `rgb(${Array.from(c, (v) => Math.round(v * 255)).join(",")})`);
  assert.ok(colours.length >= 10, "every team");
  for (const col of [...colours, [0.5, 0.5, 0.5], "#fff", "#FF8000"]) assert.ok(inkRatio(col) >= 4.5, `${col}: ${inkRatio(col).toFixed(2)}`);
  let min = Infinity;
  for (let r = 0; r <= 255; r += 5) for (let g = 0; g <= 255; g += 5) for (let b = 0; b <= 255; b += 5) min = Math.min(min, inkRatio([r / 255, g / 255, b / 255]));
  assert.ok(min >= 4.5, `worst fill reads ${min.toFixed(3)}`);
});

/** A LoadingScreen over the REAL FlybySeq and RadioLines, with fake timers
 *  (setInterval included: the shot watcher rides the pad poll), a canvas that
 *  records its draws, and radio/announcer stubs. */
function gridHarness({ grid = field(22, 11), speaking = () => false, radioOn = true, volume = 0.8, stored = {} } = {}) {
  let now = 5000, seq = 0;
  const q = [], listeners = {}, saved = new Map(Object.entries({ sound: true, ...stored }));   // SOUND ships off: this player turned it on
  const said = [], stops = [], stings = [], ops = [], plays = [], annStops = [], draws = [];
  const elem = () => ({
    dataset: {}, style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
    hidden: true, innerHTML: "", textContent: "", width: 420, height: 300, clientWidth: 0, attrs: {},
    replaceChildren() {}, appendChild() {}, append() {},
    setAttribute(k, v) { this.attrs[k] = v; },
    getContext: () => new Proxy({}, { get: (_, k) => (typeof k === "string" ? () => ops.push(k) : undefined), set: () => true }),
  });
  const els = {};
  const sb = {
    Math, JSON, Object, Array, Number, String, Set, Map, WeakMap, RegExp, isFinite, console,
    Date: { now: () => now },
    setTimeout(fn, ms) { const id = ++seq; q.push({ id, at: now + (ms || 0), fn }); return id; },
    clearTimeout(id) { const k = q.findIndex((t) => t.id === id); if (k >= 0) q.splice(k, 1); },
    setInterval(fn, ms) { const id = ++seq; const rep = () => q.push({ id, at: now + ms, fn: () => { rep(); fn(); } }); rep(); return id; },
    clearInterval(id) { for (let k = q.length - 1; k >= 0; k--) if (q[k].id === id) q.splice(k, 1); },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || new Set()).add(fn); },
    removeEventListener(type, fn) { if (listeners[type]) listeners[type].delete(fn); },
    document: { createElement: () => elem() },
    Log: { warn() {}, info() {} },
    GameAudio: { radioLeadS: () => 0.43, radioSting: (ch, life) => stings.push(life) },
    RadioVoice: modules(["js/audio/radio-voice.js"]).RadioVoice,
  };
  sb.window = sb;
  withM4(sb); loadDom(sb);
  for (const f of ["js/track/core/space.js", "js/camera/flyby-clear.js", "js/camera/flyby-shots-data.js", "js/camera/flyby-marks.js", "js/camera/flyby-seq.js", "js/race/radio-lines.js", "js/ui/cvd-palette.js", "js/ui/loading-card.js", "js/ui/loading-screen.js"]) {
    vm.runInNewContext(read(f).replace(/^const\b/gm, "var"), sb, { filename: absSrc(f) });
  }
  const screen = sb.LoadingScreen.create({
    $: (id) => (els[id] = els[id] || elem()),
    Tracks: {}, Flags: { svg: () => "" },
    TrackMaps: {
      corners: (track) => track.corners || [], drsZones: (track) => track.aero || [],
      cornerSpeed: (corner) => corner.speed, cornerSpeedColors: () => ["red", "amber", "cyan"],
      sectorColors: () => ["gold", "silver", "bronze"], aeroColor: () => "blue",
      fitCanvas: () => ({ w: 280, h: 188 }), draw: (cv, t, o) => { ops.push("map"); draws.push(o); },
    },
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) },
    announcer: () => ({ play: (inf, life) => { plays.push(life); return true; }, stop() { annStops.push(now); }, speaking }),
    radio: () => ({ sayPreRace: (text, life, lead) => { said.push({ text, life, lead }); return radioOn; }, stop: () => stops.push(now), volume: () => volume,
      debug: () => ({ enabled: radioOn }) }),
  });
  const info = { track: { id: "monza", name: "MONZA", country: "Italy" }, laps: 5, hasWorld: true, shots: sb.FlybySeq.DEFAULT, grid };
  const h = {
    screen, said, stops, stings, ops, els, plays, annStops, saved, listeners, draws, sb,
    run: (over = {}) => { h.t0 = now; screen.run(Object.assign({}, info, over), () => {}); },
    skip: (ev = {}) => { for (const fn of listeners.keydown || []) fn(Object.assign({ type: "keydown", repeat: false }, ev)); },
    view: () => els["ld-map"].dataset.view,
    tickTo(u) { h.tick(h.t0 + u * LS.FLY_MS - now); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        q.sort((a, b) => a.at - b.at || a.id - b.id);
        if (!q.length || q[0].at > end) break;
        const t = q.shift(); now = t.at; t.fn();
      }
      now = end;
    },
  };
  return h;
}

// The shipped sequence: grid-crane starts at 0.68 of the flyby, grid-mine at 0.88.
test("the map slot switches to the grid for the grid shots, and back to the map otherwise", () => {
  const h = gridHarness();
  h.run();
  assert.equal(h.view(), "map");
  h.tickTo(0.5);
  assert.equal(h.view(), "map", "turn shots: the circuit map");
  h.tickTo(0.72);
  assert.equal(h.view(), "grid", "grid-crane: the grid graphic");
  assert.match(h.els["ld-map"].attrs["aria-label"], /grid.*P12/i, "the swap is announced to a screen reader too");
  assert.ok(h.ops.includes("fillText") && h.ops.includes("strokeRect"), "codes drawn, the player's box outlined");
  h.tickTo(0.95);
  assert.equal(h.view(), "grid", "still the grid over grid-mine");
  // A new run starts on the map again, and a list with no grid shot stays there.
  h.screen.stop();
  h.run({ shots: [{ id: "wide", dur: 1, eye: [], look: [] }] });
  assert.equal(h.view(), "map");
  h.tickTo(0.9);
  assert.equal(h.view(), "map", "a list with no grid shot never shows the graphic");
});

test("the turn on camera is tagged on the map, and only redrawn when it changes", () => {
  const h = gridHarness();
  let onAir = 0;
  h.sb.FlybySeq = Object.assign({}, h.sb.FlybySeq, { airCorner: () => onAir });
  h.run({ track: { id: "monza", name: "MONZA", country: "Italy", sectors: [0.3, 0.6], aero: [{}] } });
  assert.equal(h.draws.at(-1).mark, 0, "the card goes up with the plain outline");
  const { sectors, drs, checkeredStart } = h.draws.at(-1);
  assert.deepEqual([sectors, drs, checkeredStart], [false, true, true]);
  assert.match(h.els["ld-text"].dataset.mapLabel, /^Active Aero/);
  assert.match(h.els["ld-text"].style.props["--ld-map-key"], /blue/);
  h.tickTo(0.2);
  const before = h.draws.length;
  onAir = 4;
  h.tickTo(0.25);
  assert.equal(h.draws.length, before + 1, "one redraw for the new corner");
  assert.equal(h.draws.at(-1).mark, 4);
  assert.equal(h.els["ld-map"].dataset.turn, "4");
  assert.match(h.els["ld-map"].attrs["aria-label"], /turn 4/i);
  h.tickTo(0.3);
  assert.equal(h.draws.length, before + 1, "the same corner is not redrawn ten times a second");
  h.tickTo(0.4);
  assert.equal(h.draws.length, before + 2, "the mode change redraws once even when the corner stays the same");
  assert.deepEqual([h.draws.at(-1).sectors, h.draws.at(-1).drs, h.draws.at(-1).mark], [true, false, 4]);
  assert.match(h.els["ld-text"].dataset.mapLabel, /^Sectors/);
  assert.match(h.els["ld-text"].style.props["--ld-map-key"], /gold.*silver.*bronze/);
  onAir = 0;
  h.tickTo(0.45);
  assert.equal(h.draws.at(-1).mark, 0, "a shot of no corner clears the tag");
  assert.equal(h.els["ld-map"].dataset.turn, "");
  // The grid shots own the slot whatever the last corner was.
  onAir = 9;
  h.tickTo(0.72);
  assert.equal(h.view(), "grid");
});

test("flyby uses its available overlays when there are no aero zones, splits, or grid", () => {
  const h = gridHarness({ grid: null });
  const track = { id: "monza", name: "MONZA", country: "Italy" };
  h.run({ track: { ...track, sectors: [0.3, 0.6] } });
  assert.equal(h.els["ld-map"].dataset.mode, "sectors");
  h.run({ track: { ...track, aero: [{}] } });
  h.tickTo(0.75);
  assert.equal(h.els["ld-map"].dataset.mode, "aero");
  h.run({ track: { ...track, aero: [{}], sectors: [0.3, 0.6] } });
  h.tickTo(0.45);
  assert.equal(h.els["ld-map"].dataset.mode, "aero");
  h.tickTo(0.55);
  assert.equal(h.els["ld-map"].dataset.mode, "sectors");
});

test("corner speed gets a separate map interval before the grid", () => {
  const h = gridHarness();
  h.sb.FlybySeq = Object.assign({}, h.sb.FlybySeq, { airCorner: () => 1 });
  h.run({ track: {
    id: "monza", name: "MONZA", country: "Italy",
    aero: [{}], sectors: [0.3, 0.6], corners: [{ speed: 126 }, { speed: 206 }, { speed: 248 }],
  } });
  const mode = () => h.els["ld-map"].dataset.mode;
  h.tickTo(0.12);
  assert.equal(mode(), "aero");
  h.tickTo(0.35);
  assert.equal(mode(), "sectors");
  h.tickTo(0.58);
  assert.equal(mode(), "corners");
  assert.deepEqual([...h.draws.at(-1).cornerSpeeds], [126, 206, 248]);
  assert.equal(h.draws.at(-1).drs || h.draws.at(-1).sectors, false);
  assert.equal(h.els["ld-text"].dataset.mapLabel, "Corner Speed · T1 ≈ 126 km/h");
  h.tickTo(0.72);
  assert.equal(h.view(), "grid");
});

test("FlybySeq.airCorner: 0 until a corner shot is solved, and reset() clears it", () => {
  const sb = modules(["js/camera/flyby-clear.js", "js/camera/flyby-shots-data.js", "js/camera/flyby-marks.js", "js/camera/flyby-seq.js"]);
  assert.equal(sb.FlybySeq.airCorner(), 0);
  sb.FlybySeq.reset();
  assert.equal(sb.FlybySeq.airCorner(), 0);
});

test("an unknown slot (random grid) or a missing field keeps the map through the grid shots", () => {
  for (const grid of [field(22, -1), null, [], [{ code: "YOU", isPlayer: true }]]) {
    const h = gridHarness({ grid });
    h.run();
    h.tickTo(0.95);
    assert.equal(h.view(), "map", JSON.stringify(grid && grid.length));
    assert.equal(h.said.length, 0, "no slot, no radio check naming one");
  }
});

test("the radio check fires ONCE, as grid-mine starts, with the player's slot and what is left of the flyby", () => {
  const h = gridHarness();
  h.run();
  h.tickTo(0.87);
  assert.equal(h.said.length, 0, "not before grid-mine");
  h.tickTo(0.885);
  assert.equal(h.said.length, 1);
  assert.match(h.said[0].text, /^P12\. /);
  assert.ok(Math.abs(h.said[0].life - LS.FLY_MS * 0.12 / 1000) < 0.2, `budget ${h.said[0].life}`);
  assert.equal(h.said[0].lead, 0.43, "the words wait out the courtesy figure, as in a race");
  assert.equal(h.stings.length, 1, "the radio's click and hiss go with it");
  h.tickTo(0.99);
  assert.equal(h.said.length, 1, "at most once per loading screen");
  // Every eng.grid line fits the budget the check guarantees (RadioVoice.plan).
  const sb = modules(["js/audio/radio-voice.js", "js/race/radio-lines.js"]);
  for (const tpl of sb.RadioLines.POOLS["eng.grid"]) {
    const msg = sb.RadioLines.fill(tpl, { pos: 22 });
    const p = sb.RadioVoice.plan({ msg, life: 2.2, kind: "race", lead: 0.43, enabled: true, soundOn: true, api: true, state: "menu", preRace: true });
    assert.ok(p.speak, `"${msg}" does not fit 2.2 s (${p.reason})`);
  }
});

test("the radio check never talks over the announcer: it waits, and gives up when the flyby runs out", () => {
  let talking = true;
  const h = gridHarness({ speaking: () => talking });
  h.run();
  h.tickTo(0.882);
  assert.equal(h.said.length, 0, "the announcer is still reading");
  talking = false;
  h.tickTo(0.886);
  assert.equal(h.said.length, 1, "…and the line goes the moment it stops");

  const g = gridHarness({ speaking: () => true });
  g.run();
  g.tickTo(0.999);
  assert.equal(g.said.length, 0, "a read that runs to the end leaves no room for the radio");
});

test("TEAM RADIO off, or the chatter setting at off/key, says nothing; the refusal is final for the run", () => {
  const off = gridHarness({ radioOn: false });
  off.run();
  off.tickTo(0.99);
  assert.equal(off.said.length, 1, "offered once, refused by the radio's own settings (sayPreRace -> false)");
  assert.equal(off.stings.length, 0, "a refused line plays no radio sting");
  for (const chat of ["off", "key"]) {
    const h = gridHarness({ stored: { radioChat: chat } });
    h.run();
    h.tickTo(0.99);
    assert.equal(h.said.length, 0, `radioChat ${chat}`);
  }
  // sayPreRace's gate IS RadioVoice.plan: the same refusals as a race line,
  // with only the session gate lifted, and only when asked for by name.
  const RV = modules(["js/audio/radio-voice.js"]).RadioVoice;
  const base = { msg: "P12. STAY CALM", life: 2.8, kind: "race", lead: 0.43, enabled: true, soundOn: true, api: true, state: "menu" };
  const P = (o) => RV.plan(Object.assign({}, base, o));
  assert.equal(P({}).reason, "not-racing", "a menu line is still refused without preRace");
  assert.equal(P({ preRace: true }).speak, true);
  assert.equal(P({ preRace: true, enabled: false }).reason, "off");
  assert.equal(P({ preRace: true, soundOn: false }).reason, "master-off");
  assert.equal(RV.inert().sayPreRace("P1. STAY CALM", 3), false, "the inert radio has the method too");
});

test("stop() and a skip cut a radio check that is on air", () => {
  const h = gridHarness();
  h.run();
  h.tickTo(0.9);
  assert.equal(h.said.length, 1);
  h.screen.stop();
  assert.equal(h.stops.length, 1, "stop() ends the line with the screen");
  h.screen.stop();
  assert.equal(h.stops.length, 1, "…once: a later stop() never cuts somebody else's race line");

  const s = gridHarness();
  s.run();
  s.tickTo(0.9);
  s.skip();
  assert.equal(s.stops.length, 1, "a skip cuts it too");
  s.tickTo(0.99);
  assert.equal(s.said.length, 1, "and nothing fires after the skip");

  const early = gridHarness();
  early.run();
  early.tickTo(0.5);
  early.skip();
  early.tickTo(0.95);
  assert.equal(early.said.length, 0, "skipped before grid-mine: no radio check at all");
  assert.equal(early.stops.length, 0);
});

test("FlybySeq.shotAt names the shot solve() cuts to, without planning it", () => {
  const F = modules(["js/camera/flyby-clear.js", "js/camera/flyby-shots-data.js", "js/camera/flyby-marks.js", "js/camera/flyby-seq.js"]).FlybySeq;
  assert.equal(F.shotAt(0).id, F.DEFAULT[0].id);
  assert.equal(F.shotAt(1).id, "grid-mine");
  assert.equal(F.shotAt(0.87).id, "grid-front");
  assert.equal(F.shotAt(0.885).id, "grid-mine");
  assert.equal(F.shotAt(NaN).id, F.DEFAULT[0].id, "hostile progress is the start");
  F.setPlayerSlot(null, 22);   // a random grid: your slot is not known yet
  assert.equal(F.shotAt(0.99, F.withoutSlot(F.DEFAULT)).id, "grid-front", "a random grid's list ends on grid-front");
  F.setPlayerSlot(11, 22);
  // solve() and shotAt() share one cut writer (shotInto; solve's copy is pooled, #11830), so the two cannot drift.
  const src = read("js/camera/flyby-seq.js");
  assert.match(src, /function shotAt\(u, shots\) \{ return shotInto\(u, shots, \{\}\); \}/);
  assert.match(src, /const on = shotInto\(u, list, _on\)/);
});

test("game.js hands the card its field in grid order, the flyby's shots, and the radio", () => {
  const game = gameSource();
  assert.match(game, /LoadingScreen\.create\(\{[^}]*radio: \(\) => radioVoice/);
  const at = game.indexOf("function loadingInfo(q)");
  const li = game.slice(at, at + 2500);
  assert.match(li, /shots: flybyShots, grid:/, "the list the screen plays is the flyby as it is: the garage drive-out is its own phase, before it");
  assert.match(li, /isPlayer: c === player && FlybySeq\.slotKnown\(\)/, "an unknown slot (random grid) must flag no player");
});

test("with the radio check coming, the announcer's read is budgeted to end before the grid-mine shot", () => {
  const on = gridHarness({ radioOn: true });
  on.run();
  const off = gridHarness({ radioOn: false });
  off.run();
  const full = off.plays[0];
  assert.ok(full > 0, "the announcer gets the whole flyby when no check will run");
  // grid-mine starts at 0.88 of the shipped sequence: the read must be done by then,
  // or its landing hold keeps speaking() true until the check has no time left.
  assert.ok(on.plays[0] <= full * 0.88, `announcer budget ${on.plays[0]} of ${full}`);
  assert.ok(on.plays[0] >= full * 0.8, "and it still gets nearly all of it");
});

// #16424 m3: with SOUND off the read is captions, and the check it used to make room for is never heard.
test("a radio check nobody can hear does not shorten the announcer's read", () => {
  const plays = (o) => { const h = gridHarness(o); h.run(); return h.plays[0]; };
  const full = plays({ radioOn: false });
  assert.equal(plays({ stored: { sound: false } }), full, "SOUND off");
  assert.equal(plays({ volume: 0 }), full, "the radio at volume 0");
  assert.ok(plays({}) < full, "SOUND on: the check still gets its room");
});

test("the radio check's hiss is held for the line, not for the rest of the flyby", () => {
  const h = gridHarness({ radioOn: 1.6 });   // sayPreRace -> the line's length, cue included
  h.run();
  h.tickTo(0.885);
  assert.equal(h.said.length, 1);
  assert.equal(h.stings.length, 1);
  assert.ok(Math.abs(h.stings[0] - 2.2) < 1e-9, `bed ${h.stings[0]} s: the words plus a beat`);
  assert.ok(h.stings[0] < h.said[0].life, "shorter than the shot it plays over");
  // …and the real RadioVoice reports that length: plan() carries the words' own seconds.
  const sb = modules(["js/audio/radio-voice.js"]);
  const p = sb.RadioVoice.plan({ msg: "P12. RADIO CHECK", life: 6, kind: "race", lead: 0.43, enabled: true, soundOn: true, api: true, state: "menu", preRace: true });
  assert.ok(p.speak && p.secs > 0 && p.secs < 3, `secs ${p.secs}`);
});

// ── A REAL RACE: the flyby stretches to the race-so-far read; the card shows where it stands ──
test("flyMsFor(skips, wantMs): a real race's read stretches the flyby up to FLY_MAX_MS; a habitual skipper keeps the short cut", () => {
  const { flyMsFor, FLY_MS, SHORT_FLY_MS, FLY_MAX_MS } = LS;
  assert.equal(FLY_MAX_MS, 60000);
  assert.equal(flyMsFor(0, 0), FLY_MS, "nothing to read: the usual cut");
  assert.equal(flyMsFor(0, 10000), FLY_MS, "a short read never SHORTENS the flyby");
  assert.equal(flyMsFor(0, 41500), 41500, "the read's own length");
  assert.equal(flyMsFor(0, 91354), FLY_MAX_MS, "capped — the announcer fits the rest down");
  for (const bad of [NaN, "x", null, undefined, -5]) assert.equal(flyMsFor(0, bad), FLY_MS, String(bad));
  assert.equal(flyMsFor(3, 50000), SHORT_FLY_MS, "three skips in a row: they have told us what they think of waiting");
  // game.js asks with the read, before the shots are planned, and the screen runs the same budget.
  const game = gameSource();
  const intro = game.slice(game.indexOf("function raceIntro(go)"), game.indexOf("function loadingInfo(q)"));
  assert.match(intro, /const flyMs = loadingScreen\.nextFlyMs\(info\.readMs, info\.warmReady = !\(gfx && gfx\.warming && gfx\.warming\(\)\)\);[\s\S]{0,300}FlybySeq\.setDuration\(flyMs\);/);
  assert.match(intro, /loadingScreen\.run\(info,[\s\S]{0,120}go\(\)/, "flyby run still hands off to the same go() after profiling wrap");
  const li = game.slice(game.indexOf("function loadingInfo(q)"), game.indexOf("function loadingInfo(q)") + 2000);
  assert.match(li, /if \(real && announcer\.readMs\) out\.readMs = announcer\.readMs\(out\);/, "only a real race stretches it");
  assert.match(read("js/ui/loading-screen.js"), /flyMsFor\(readSkips\(\), info\.readMs, info\.warmReady\)/);
});

test("flyMsFor: habitual short cut waits for warmReady (would fail before the warm gate)", () => {
  const { flyMsFor, FLY_MS, SHORT_FLY_MS } = LS;
  assert.equal(flyMsFor(3, 0, true), SHORT_FLY_MS, "warm done: short applies");
  assert.equal(flyMsFor(3, 0, false), FLY_MS, "still warming: keep the full cut");
  assert.equal(flyMsFor(3, 50000, false), 50000, "still warming: may stretch for a real-race read, but never SHORTEN");
  assert.equal(flyMsFor(3, 0, { warmReady: false }), FLY_MS, "opts form");
  assert.equal(flyMsFor(3, 0, undefined), SHORT_FLY_MS, "absent warmReady keeps today's short");
  assert.equal(flyMsFor(0, 0, false), FLY_MS, "no streak: full cut either way");
});

test("#14165: the loading card and Circuit Details print a length through the one LoadingCard.lengthText", () => {
  assert.equal(LC.lengthText(6.003), "6.0 km");
  assert.equal(LC.lengthText(5.412), "5.4 km");
  assert.equal(LC.lengthText(0), "");
  assert.equal(LC.lengthText(undefined), "");
  const rows = LC.metaRows({ track: { id: "x", lengthKm: 5.412 }, laps: 3, weather: "dry", tod: "default" }, 10);
  assert.equal(rows.find((r) => r[0] === "LENGTH")[1], LC.lengthText(5.412), "the card's LENGTH row is the helper's text");
  // Circuit Details' side is behaviour-tested in select-screen-fixes.test.mjs (DRS zone labels).
});

test("metaRows: a circuit gets its facts; a real race joined mid-race gets the lap, your place, tyres, stops, leader and flag", () => {
  const metaRows = (...a) => JSON.parse(JSON.stringify(LS.metaRows(...a)));   // the module's arrays are another realm's
  // Baku races in daylight (night: false since 2026-11-10); "default" reads DAY, an explicit night pick reads NIGHT.
  const track = { id: "baku", name: "BAKU", lengthKm: 6.003, night: false };
  assert.deepEqual(metaRows({ track, laps: 12, weather: "dry", tod: "default" }, 20),
    [["LAPS", "12"], ["LENGTH", "6.0 km"], ["TURNS", "20"], ["WEATHER", "DRY"], ["TIME", "DAY"]]);
  assert.deepEqual(metaRows({ track, laps: 12, weather: "dry", tod: "night" }, 20).at(-1), ["TIME", "NIGHT"]);
  const story = {
    lap: 40, realLaps: 51, grid: false, leader: { code: "RUS" }, out: [{}, {}, {}, {}, {}, {}], cautions: [],
    you: { running: true, pos: 5, gap: { s: 3.3, lapsDown: 0 }, tyre: { compound: "medium", age: 8 }, stops: [31, 36] },
  };
  const real = { startLap: 40, watch: false, story };
  assert.deepEqual(metaRows({ track, laps: 51, weather: "dry", tod: "day", real }, 20), [
    ["LAP", "40 / 51"], ["RUNNING", "P5 · +3.3s"], ["TYRE", "MEDIUM · 8 LAPS"], ["STOPS", "2 (L31, L36)"], ["LEADER", "RUS"], ["OUT", "6"],
    ["WEATHER", "DRY"], ["TIME", "DAY"]]);
  // No gap to show (0 / null): "P5", never a dangling "P5 · ".
  for (const gap of [{ s: 0, lapsDown: 0 }, null, undefined]) {
    const r = metaRows({ track, laps: 51, weather: "dry", tod: "day", real: { ...real, story: { ...story, you: { ...story.you, gap } } } }, 20);
    assert.deepEqual(r[1], ["RUNNING", "P5"], "empty gap: " + JSON.stringify(gap));
  }
  assert.deepEqual(metaRows({ track, laps: 51, weather: "dry", tod: "day", real: { ...real, story: { ...story, you: { ...story.you, gap: { s: 0, lapsDown: 2 } } } } }, 20)[1], ["RUNNING", "P5 · +2 LAPS"]);
  const sc = { ...story, cautions: [{ kind: "safety car", from: 31, to: 32, now: true }], you: { ...story.you, pos: 1, stops: [] } };
  const rows = metaRows({ track, weather: "dry", tod: "day", real: { ...real, story: sc, watch: true } });
  assert.deepEqual(rows.slice(1, 4), [["FOLLOWING", "P1"], ["TYRE", "MEDIUM · 8 LAPS"], ["STOPS", "NONE"]]);
  assert.deepEqual(rows[5], ["FLAG", "SAFETY CAR"], "a flag that is out outranks the retirements count");
  const grid = { lap: 1, realLaps: 51, grid: true, pole: { code: "RUS" }, you: { pos: 2, tyre: { compound: "medium", age: 2 } } };
  assert.deepEqual(metaRows({ track, laps: 51, weather: "rain", tod: "day", real: { startLap: 1, story: grid } }).slice(0, 4),
    [["GRID", "P2"], ["POLE", "RUS"], ["TYRE", "MEDIUM · USED"], ["LAPS", "51"]]);
});

// ── THE LOADING-SCREEN HUNT (2026-09-29) ─────────────────────────────────────
test("a habitual skipper's short cut leaves no room for the radio check, so the announcer keeps the whole flyby", () => {
  const h = gridHarness({ radioOn: true, stored: { flySkips: LS.SKIP_STREAK } });
  h.run();
  assert.equal(h.plays[0], LS.SHORT_FLY_MS, "grid-mine gets ~1.4 s of 12 — under the check's 2.2 s floor, so nothing waits on it");
  h.tickTo(0.99);
  assert.equal(h.said.length, 0, "and the check itself still refuses, as before");
});

test("a skip ends the announcer with the flyby, not when startRace reaches clearMenuScreens()", () => {
  const h = gridHarness({ radioOn: false });
  h.run();
  h.tick(3000);
  const before = h.annStops.length;
  h.skip();
  assert.ok(h.annStops.length > before, "the skip itself stops the voice");
});

test("RACE! over a pending warm holds the card until it ends; the sheets that skip the flyby still get the card and the handoff", () => {
  const game = gameSource();
  const intro = game.slice(game.indexOf("function introWarm(go)"), game.indexOf("function loadingInfo(q)"));
  assert.match(intro, /if \(!gfx\.warm \|\| \(_warmKey === key && !\(gfx\.warming && gfx\.warming\(\)\)\)\) return false;/, "warmed and no warm pending: fly at once");
  assert.match(intro, /loadingScreen\.building\(loadingInfo\(\)\);/, "the card holds over the warm");
  assert.match(intro, /await introPrepare\(live, key, info, n, true\)/, "a built but unwarmed world joins planning and warm under the card before motion");
  assert.match(intro, /const prepP = introPrepare\(live, key, info, n, false\); prepP\.then\(\(r\) => \{ if \(r && live\(\)\) studioReady\(n\); \}, \(\) => \{\}\);[^\n]*\n\s*await RaceEntryProfile\.spanAsync\("studioDone", \(\) => studioDone\(live, n\)\);/, "warm world: garage-out is not blocked behind prepare (its rejection handled meanwhile)");
  const prepare = game.slice(game.indexOf("async function introPrepare("), game.indexOf("// A ready, warm world"));
  assert.match(prepare, /await awaitIntroWarm\(current\)/, "shared compile bound — never fly over pending warm");
  assert.match(intro, /announce\("PREPARATION FAILED/, "a warm timeout recovers to the menu with a visible message");
  assert.match(intro, /if \(!built && menuWorld\(\) && introWarm\(go\)\) return;/, "raceIntro routes a built world with a pending warm through it");
  assert.match(intro, /function startRaceCovered\(\) \{\s*if \(!loadingScreen\.phase\(\)\) loadingScreen\.building\(loadingInfo\(\)\);\s*return startRace\(\);/);
  // These three sheet routes play the garage drive-out before the card (bug-hunt 3.14): startRaceFromSheet,
  // which falls back to startRaceCovered for a headless/hidden/net page. One-offs stay quick restarts.
  for (const [name, re] of [["qualifying's GRID", /session = "race";\s*startRaceFromSheet\(\);/],
    ["qualifying's DRIVE", /session = "quali";\s*startRaceFromSheet\(\);/],
    ["a season's NEXT RACE", /openQuali\(\);\s*else if \(isChampionship\(\)\) startRaceFromSheet\(\);\s*\/\/[^\n]*\n\s*else startRaceCovered\(\);/]]) assert.match(game, re, `${name} starts under the card`);
  assert.match(game, /function startRaceFromSheet\(\) \{\s*if \(headlessMode \|\| document\.hidden \|\| netPlay\.active\(\) \|\| qualiNet\.hasArmed\(\)\) return startRaceCovered\(\);/, "the covered start stays the fallback");
  // The build path plans the flyby for the length it will run (a real race's read).
  const build = game.slice(game.indexOf("function introBuild(go)"), game.indexOf("function introWarm(go)"));
  assert.match(build, /const info0 = loadingInfo\(\);/);
  assert.match(build, /await introPrepare\(live, key, info0, n, true\)/);
  assert.match(game, /FlybySeq\.setDuration\(loadingScreen\.nextFlyMs\(info\.readMs\)\);/);
  assert.match(build, /await awaitIntroWarm\(live\)/, "introBuild waits via awaitIntroWarm, not the race-start introWarm(go)");
});

test("launch unification: every session the player starts reaches raceIntro; the quick restarts and automation stay quick", () => {
  const game = gameSource(), rs = read("js/race/race-settings.js"), real = read("js/race/real-race.js");
  // Menu starts (one-off race, TIME TRIAL, DAILY, season / career round 1, practice) all end at RACE SETTINGS' GO, which hands raceIntro the sheet.
  assert.match(rs, /else if \(raceIntro\) \{[\s\S]{0,200}?try \{ raceIntro\(startRace, sheet, \$\("rs-go"\)\);/, "GO plays the pre-race screen");
  assert.match(rs, /const goQualifies = \(\) => !isTimeTrial\(\) && \(isChampionship\(\) \? SeasonCal\.quali\(G\.season\) : gridFromQuali\(\)\) &&\s*!qualiResults\(\) && !storedQuali\(\);[\s\S]*if \(goQualifies\(\)\) \{ dismissSheet\(\); openQuali\(\); \}\s*else if \(raceIntro\)/, "…except a qualifying grid, whose sheet leads to startRaceFromSheet");
  assert.match(game, /const gridFromQuali = \(\) => \(isChampionship\(\) \? SeasonCal\.quali\(\) : \(qualiGrid\(\) && !isTimeTrial\(\)/, "a time trial never detours through the qualifying sheet");
  // The DAILY button only SELECTS today's plan and opens the circuit picker (so its GO is the same sheet); it starts nothing itself.
  assert.doesNotMatch(read("js/ui/title-flow.js").match(/function openTimeTrial[\s\S]*?\n\}/)[0], /startRace|raceIntro/, "the title's TT / DAILY open the picker, they never start");
  // The Data Hub's JUMP IN opts in to the pre-race screen, and RealRace.launch runs the raw raceIntro (not the sheet variant: no sheet to hold).
  const tab = read("js/data/real-race-tab.js");
  assert.match(tab.match(/function jumpIn[\s\S]*?\n    \}/)[0], /launchRace\(script, \{[^}]*intro: true \}\)/, "JUMP IN passes intro through launch recovery");
  assert.match(tab, /RealRace\.launch\(script, options\)/, "launch recovery forwards the options");
  assert.match(real, /if \(opts && opts\.intro && G\.raceIntro\) \{\s*try \{ G\.raceIntro\(G\.startRace\); \}/, "launch runs the pre-race screen when asked");
  assert.match(game, /\n  raceIntro,   \/\/ the pre-race screen, for a launch that is not RACE!/, "the façade hands launch the raw raceIntro");
  // The drive-out is dropped only where the player's car is not leaving the garage, or nothing could show it.
  assert.match(game, /const off = \(real && \(real\.watch \|\| real\.startLap > 1\)\) \|\| headlessMode \|\| document\.hidden;/);
  // QUICK on purpose: RACE AGAIN / TRY AGAIN, pause RESTART. (Net / headless / hidden fall back inside startRaceFromSheet.)
  assert.match(game, /else if \(isChampionship\(\)\) startRaceFromSheet\(\);[^\n]*\n\s*else startRaceCovered\(\);/, "RACE AGAIN / TRY AGAIN stay card-only restarts");
  assert.match(game, /\$\("pm-restart"\)\.onclick = \(\) => \{[^\n]*[;=] startRace\(\)(?:;[^\n]*)?\.then\(/, "pause RESTART calls startRace() directly");   // through a try (#6544 item 2)
  assert.doesNotMatch(game.match(/\$\("pm-restart"\)\.onclick[^\n]*/)[0], /raceIntro|startRaceFromSheet|startRaceCovered/);
  // Agent / dev starts (__apex.race()/tt(), Daily.open) keep the synchronous start the specs are written against.
  assert.match(read("js/race/daily-challenge.js"), /function open\(day, mode = "standard", variant\) \{[\s\S]*?G\.startRace\(\);/);
});

test("the card over the scene: black bars in every theme, an undistorted map, a real fade, no bars under MENU ANIMATIONS: REDUCED", () => {
  const css = readCssSource("css/overlays.css");
  const bars = css.match(/#loading::before,\s*#loading::after\s*\{([^}]*)\}/)[1];
  assert.match(bars, /background:\s*var\(--ink-black\)/, "cinema bars — the LIGHT theme's --bg made them white");
  assert.equal(ruleDecls(css, "#ld-map").get("object-fit"), "contain", "fitCanvas pins px width AND height; the 45% cap squashed the outline");
  assert.match(css, /@starting-style\s*\{\s*#loading\[data-phase\] #ld-card\s*\{[^}]*opacity:\s*0/, "a transition cannot start from display: none");
  for (const part of ["before", "after"]) assert.equal(ruleDecls(css, `:root[data-motion="reduce"] #loading::${part}`).get("content"), "none", `MENU ANIMATION: REDUCE drops the ${part} bar`);
  assert.match(ruleDecls(css, "#ld-wordmark").get("font-size"), /^clamp\(.*\b2\.8vw\b/, "#loading is not zoomed: --vwz shrank the wordmark as UI SIZE grew");
});

test("the garage phase (the drive-out before the flyby): no card, no timer, and once ready a tap ends the drive-out, not counted as a flyby skip", () => {
  const h = gridHarness({ radioOn: false });
  const info = { track: { id: "monza", name: "MONZA", country: "Italy" }, laps: 5, hasWorld: true };
  let skips = 0;
  assert.equal(h.screen.garage(info, () => skips++, true), true);
  assert.equal(h.screen.phase(), "garage");
  assert.equal(h.els.loading.dataset.phase, "garage", "the stylesheet hides the card and the scrim on this phase");
  assert.equal(h.screen.active(), false, "not the flyby: game.js draws the garage");
  assert.equal(h.plays.length, 0, "no announcer: the voice comes with the card");
  h.skip();
  assert.equal(skips, 0, "the second click of a double-click on START is not a skip");
  h.tick(LS.SKIP_GRACE_MS + 10);
  h.skip({ repeat: true });
  assert.equal(skips, 0, "a key auto-repeat is not a press");
  h.skip(); h.skip();
  assert.equal(skips, 1, "one skip, once");
  assert.equal(h.saved.get("flySkips") || 0, 0, "the flyby still plays after it (#7696): the streak does not count it");
  h.tick(60000);
  assert.equal(h.screen.phase(), "garage", "no timer: game.js ends the phase");
  // The card then comes up for the rest of a build (building) or with the flyby (run); both disarm the garage's skip.
  let late = 0;
  h.screen.garage(info, () => late++);
  h.screen.building(info);
  h.tick(LS.SKIP_GRACE_MS + 10); h.skip();
  assert.equal(late, 0, "the build card has no skip of its own");
  assert.equal((h.listeners.keydown || new Set()).size, 0, "stop() took the garage's listeners down");
  h.screen.building(info, () => late++);
  h.skip(); assert.equal(late, 0, "the preparation skip retains the double-click grace");
  h.tick(LS.SKIP_GRACE_MS + 10); h.skip(); h.skip();
  assert.equal(late, 1, "a preparation skip marks the cinematic once, without lowering its card");
  assert.equal(h.saved.get("flySkips") || 0, 0, "a preparation skip adds nothing to the streak");
  assert.equal(h.screen.phase(), "build", "preparation continues safely after the skip");
  h.screen.stop();
  assert.equal((h.listeners.keydown || new Set()).size, 0, "cancellation removes preparation skip listeners");
  const css = readCssSource("css/overlays.css");
  assert.equal(ruleDecls(css, '#loading[data-phase="garage"]').get("background"), "none", "no scrim over the car");
  assert.equal(phaseCard("garage").get("visibility"), "hidden", "the card is out of the accessibility tree, not just transparent");
  const loadingCss = readCssSource("css/loading.css");
  assert.equal(ruleDecls(loadingCss, '#loading[data-phase="busy"]').get("pointer-events"), "none",
    "a Returning / Starting plate must not steal the first garage dismiss click");
  assert.equal(ruleDecls(loadingCss, '#loading[data-phase="prep"]').get("pointer-events"), "none",
    "a shader-warm plate must not sit above race settings or the garage sheet");
});

test("a HIDDEN tab at run() gets the card, not the flyby: no announcer read starts unseen (bug-hunt 3, 2026-10-10)", () => {
  // The drive-out's safety cap can carry the intro into run() with the tab in the background (START,
  // then switch apps). The flyby timer, the announcer and the radio check would start there unseen —
  // speechSynthesis speaks in a hidden tab, and iOS synthesis then breaks until reload.
  const h = harness({}, null, { dataset: {} });
  h.sb.document.hidden = true;
  h.run();
  assert.equal(h.els.loading.dataset.phase, "card", "hidden: the 700 ms card");
  assert.equal(h.plays.length, 0, "no announcer read in a hidden tab");
  h.tick(LS.CARD_MS);
  assert.equal(h.races.length, 1, "the race starts after the card (game.js then pauses it under the hidden-tab rule)");
  const vis = harness({}, null, { dataset: {} });
  vis.sb.document.hidden = false;
  vis.run();
  assert.equal(vis.els.loading.dataset.phase, "run", "visible: the flyby as before");
});

test("the intro's safety caps run on introNow(), which freezes while the tab is hidden (bug-hunt 3, 2026-10-10)", () => {
  // Shader warm and the drive-out advance only on rendered frames — stopped in a hidden tab — while
  // the 30 s caps ran on the wall clock: START, 30 s in another app during a cold build, and the
  // intro threw "Shader preparation timed out" (PREPARATION FAILED) on return, or cut the drive-out.
  const game = read("js/game.js");
  assert.match(game, /const _hidden = \{ ms: 0, at: 0 \};[^\n]*\nfunction introNow\(\) \{\s*const now = performance\.now\(\), hid = typeof document !== "undefined" && !!document\.hidden;\s*if \(hid && !_hidden\.at\) _hidden\.at = now;\s*else if \(!hid && _hidden\.at\) \{ _hidden\.ms \+= now - _hidden\.at; _hidden\.at = 0; \}\s*return now - _hidden\.ms - \(_hidden\.at \? now - _hidden\.at : 0\);/,
    "introNow() keeps the hidden-time ledger by polling (no eval-time listener: the intro is sliced into node sandboxes)");
  assert.doesNotMatch(game.slice(game.indexOf("function cancelIntro()"), game.indexOf("\nfunction introWarm(go)")), /addEventListener\("visibilitychange"/,
    "no visibilitychange listener in the intro slice");
  const warm = game.slice(game.indexOf("async function awaitIntroWarm("), game.indexOf("function studioOpen("));
  assert.doesNotMatch(warm, /performance\.now\(\)|Date\.now\(\)/, "awaitIntroWarm reads the frozen clock only");
  assert.match(warm, /prepStall\(p\) >= PREP_STALL_MS \|\| introNow\(\) - at >= PREP_CEIL_MS/, "…for its stall cap and ceiling (#7706 F3)");
  assert.match(warm, /function prepStall\(p\) \{\n[^\n]*t = introNow\(\);/, "…and prepStall's stall clock");
  const d0 = game.indexOf("async function studioDone(");
  const d1 = Math.min(...["\nfunction ", "\nasync function "].map((k) => game.indexOf(k, d0 + 1)).filter((i) => i > 0));
  const done = game.slice(d0, d1);
  assert.doesNotMatch(done, /performance\.now\(\)|Date\.now\(\)/, "studioDone's drive-out and hang caps read the frozen clock only");
  const shown = game.slice(game.indexOf("function studioShown()"), game.indexOf("async function studioDone("));
  assert.match(shown, /_studio\.at = introNow\(\)/, "the drive-out's own clock starts on introNow()");
  const prep = game.slice(game.indexOf("async function introPrepare("), game.indexOf("async function introPrepare(") + 4000);
  assert.match(prep, /const lampAt = introNow\(\);[\s\S]*introNow\(\) - lampAt >= 30000/, "the lamp bake's cap too");
});


test("loading weather distinguishes storm from dry in normal, grid and mid-race cards", () => {
  for (const real of [undefined, { story: { grid: true } }, { watch: true, story: { lap: 3, realLaps: 12 } }]) {
    const rows = JSON.parse(JSON.stringify(LS.metaRows({ track: { lengthKm: 5 }, laps: 12, weather: "storm", tod: "day", real }, 10)));
    assert.deepEqual(rows.find(([label]) => label === "WEATHER"), ["WEATHER", "STORM"]);
  }
});

/* ── THE CARD FITS THE WINDOW (UI scaling contract gap 22, PR #5156) ──────
 * Measured 2026-11-06 at the owner's export with a radio caption up: the card
 * stood 374-400 px tall in 283-393 px windows and ran 68-87 px past the top
 * edge. The cap is written against the SAFE box in svh; the body is the child
 * that gives; the card itself never scrolls or clips. */
test("the loading card is capped to the safe box in svh and its body is the giving child", () => {
  const css = readCssSource("css/loading.css");
  const rules = cssRules(css);
  const card = rules.find((r) => r.selector === "#ld-card");
  assert.ok(card, "#ld-card rule");
  const cap = card.decls.get("max-height") || "";
  assert.match(cap, /100svh/, "the cap is in svh, so the Safari toolbar shortens the card instead of sliding it: " + cap);
  assert.match(cap, /var\(--safe-t\)/, "the cap subtracts the top safe inset: " + cap);
  assert.match(cap, /var\(--safe-b\)/, "the cap subtracts the bottom safe inset: " + cap);
  assert.doesNotMatch(cap, /(^|[^s])vh\b/, "no raw vh in the cap: " + cap);
  // The cap is in the card's OWN layout px: `scale` paints the layout box times
  // the player's CARD SIZE times the window's fit, so both divide the cap, and a
  // CARD Y that lifts the card costs the same room above the top edge (measured
  // 2026-11-07 at the owner's export, CARD SIZE 1.14 / CARD Y -14: the capped
  // layout box painted 373.7 px into a 332.4 px cap and the top sat at -83).
  assert.match(cap, /\/ \(var\(--ld-card-scale, 1\) \* var\(--ld-fit, 1\)\)/, "the cap divides by CARD SIZE x fit: " + cap);
  assert.match(cap, /\+ min\(var\(--ld-card-y, 0px\), 0px\)/, "a lift (negative CARD Y) comes off the cap, a drop buys nothing: " + cap);
  assert.equal(card.decls.get("scale"), "calc(var(--ld-card-scale, 1) * var(--ld-fit, 1))", "one paint scale: CARD SIZE x fit");
  assert.match(card.decls.get("width") || "", /100% \/ \(var\(--ld-card-scale, 1\) \* var\(--ld-fit, 1\)\)/, "the width cap divides by the same product");
  const screen = rules.find((r) => r.selector === "#loading");
  assert.equal(screen.decls.get("grid-template-rows"), "minmax(0, 1fr)", "the row is the safe box, not the card: an auto row grew to a tall layout box and started at the top");
  assert.equal(screen.decls.get("align-items"), "unsafe end", "an overflowing layout box stays anchored at the bottom instead of the start fallback");
  assert.equal(card.decls.get("display"), "flex");
  assert.equal(card.decls.get("flex-direction"), "column");
  assert.doesNotMatch(card.decls.get("margin-bottom") || "", /(^|[^s])vh\b/, "the margin below is svh too");
  assert.notEqual(card.decls.get("overflow"), "hidden", "the card does not clip: #ld-body is the one that gives");
  const body = rules.find((r) => r.selector === "#ld-body");
  assert.ok(body, "#ld-body rule");
  assert.equal(body.decls.get("min-height"), "0", "the body may shrink under the wordmark");
  assert.equal(body.decls.get("overflow"), "hidden", "the body keeps the facts inside the plate");
  const map = rules.find((r) => r.selector === "#ld-map");
  assert.equal(map.decls.get("max-height"), "100%", "the map shrinks first: fitCanvas's inline height is a maximum");
});

/* ── fitCard: the ratio that brings the painted card inside the window ─────
 * The stylesheet's cap is read at fit 1 (computed max-height, px), the natural
 * height with the cap lifted, and their ratio is written as --ld-fit. Measured
 * 2026-11-07 at the owner's export: C 852x283 cap 184.6 / natural 328 -> 0.563
 * (the card paints 210 px tall, top at 13); A 393 -> 0.742; D 390 -> 0.735. */
function fitHarness({ cap, natural, hidden = false }) {
  const writes = [];
  const card = {
    style: { props: {}, maxHeight: "", setProperty(k, v) { this.props[k] = v; writes.push([k, v, card.style.maxHeight]); } },
    get offsetHeight() { return card.style.maxHeight === "none" ? natural : Math.min(natural, cap); },
  };
  const els = { "ld-card": card, loading: { hidden } };
  const sb = { Math, Object, Array, Number, String, JSON, isFinite, parseFloat, console, Log: { warn() {} },
    getComputedStyle: (el) => ({ maxHeight: el === card ? cap + "px" : "" }), document: { createElement: () => ({}) } };
  sb.window = sb;
  vm.runInNewContext(read("js/ui/cvd-palette.js").replace(/^const\b/gm, "var"), sb,
    { filename: absSrc("js/ui/cvd-palette.js") });
  vm.runInNewContext(read("js/ui/loading-card.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/ui/loading-card.js") });
  withM4(sb); loadDom(sb);
  vm.runInNewContext(read("js/ui/loading-screen.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/ui/loading-screen.js") });
  sb.LoadingScreen.fitCard((id) => els[id]);
  return { card, writes };
}

test("fitCard writes the cap/natural ratio when the content is taller than the window leaves, and 1 when it fits (gap 22)", () => {
  const tall = fitHarness({ cap: 184.6, natural: 328 });
  assert.equal(tall.card.style.props["--ld-fit"], "0.563", "C at the owner's export: 184.6 / 328");
  assert.equal(tall.card.style.maxHeight, "", "the inline max-height override is lifted only for the measurement");
  assert.deepEqual(tall.writes.map(([k, v]) => [k, v]), [["--ld-fit", "1"], ["--ld-fit", "0.563"]], "fit 1 first, so the cap is read at the player's own size");
  const fits = fitHarness({ cap: 356, natural: 328 });
  assert.equal(fits.card.style.props["--ld-fit"], "1", "nothing to shrink: the player's CARD SIZE paints as authored");
  const edge = fitHarness({ cap: 328, natural: 328.4 });
  assert.equal(edge.card.style.props["--ld-fit"], "1", "half a pixel is not a clip");
  const hid = fitHarness({ cap: 184.6, natural: 328, hidden: true });
  assert.equal(hid.card.style.props["--ld-fit"], undefined, "a hidden screen has no box to measure: left alone");
});

test("fitCard runs after every reveal and whenever the card's geometry or the window changes; the mini-DOM harness has no layout and is left alone", () => {
  const src = read("js/ui/loading-screen.js");
  assert.match(src.slice(src.indexOf("function applyCard()"), src.indexOf("function root()")), /fitCard\(\$\);/, "applyCard: the editor's sliders re-fit");
  assert.match(src.slice(src.indexOf("function setPhase(p)"), src.indexOf("function teamWipe()")), /fitCard\(\$\);/, "setPhase: after the screen is unhidden");
  assert.match(src, /addEventListener\("resize", \(\) => \{ if \(phase\) fitCard\(\$\); \}\)/, "the window changed under a card that is up (Safari's toolbar)");
  assert.match(src, /typeof getComputedStyle !== "function" \|\| typeof c\.offsetHeight !== "number"\) return;/, "no layout engine, no fit");
  const h = harness();
  h.run();
  assert.equal(h.els["ld-card"].style.props["--ld-fit"], undefined, "the stub card is never scaled by a guessed fit");
  const cap = read("js/ui/captions.js");
  assert.match(cap.slice(cap.indexOf("function paintLoading("), cap.indexOf("function applyDom()")), /el\.hidden = false;\n\s*refitCard\(\);[\s\S]*if \(el\) el\.hidden = true;\n\s*refitCard\(\);/, "the radio caption is the card's tallest late arrival: captions.js re-fits on show and hide");
});

// #5897 row 3 (Bryce, via the orchestrator 2026-11-20 07:21Z: CLOUDY wins): one weather word for
// overcast. The Daily sub-line and the track-select Daily chip printed p.weather.toUpperCase(), "OVERCAST".
// Its two callers (title-menu.js refresh, select-screen.js trackFilterBar) were checked with apex-lsp lsp_callers.
test("wxWord names overcast CLOUDY", () => {
  assert.deepEqual(["overcast", "rain", "dry", "hail", ""].map(LC.wxWord), ["CLOUDY", "RAIN", "DRY", "HAIL", ""]);
});

/* #11166 m1: stop() closes the card under a COULD NOT LOAD prompt. The prompt's row has to go
 * with it and its promise has to settle ("back"), or the caller awaits a click that never comes. */
test("failed() then stop(): the promise resolves \"back\" and #ld-fail is gone", async () => {
  const h = harness();
  const byId = {};
  const node = (id) => {
    const n = { id, hidden: false, textContent: "", children: [], parentNode: null, _l: {} };
    n.appendChild = (c) => { n.children.push(c); c.parentNode = n; if (c.id) byId[c.id] = c; return c; };
    n.remove = () => { const p = n.parentNode; if (p) { p.children.splice(p.children.indexOf(n), 1); n.parentNode = null; } if (byId[n.id] === n) delete byId[n.id]; };
    n.addEventListener = (t, fn) => { n._l[t] = fn; };
    return n;
  };
  for (const id of ["loading", "ld-gp", "ld-text"]) byId[id] = node(id);
  h.sb.document.getElementById = (id) => byId[id] || null;
  h.sb.document.createElement = () => node("");
  const p = h.sb.LoadingScreen.failed();
  assert.ok(byId["ld-fail"], "the failure row is up");
  let settled = null;
  p.then((v) => { settled = v; });
  h.screen.stop();
  await Promise.resolve();
  assert.equal(settled, "back", "stop() settles the pending prompt as BACK");
  assert.equal(byId["ld-fail"], undefined, "#ld-fail left the card");
  assert.equal(byId["ld-text"].children.length, 0);
  h.screen.stop();   // a second stop is a no-op
  // A click still settles a prompt nobody stopped.
  const q = h.sb.LoadingScreen.failed();
  byId["ld-fail"].children[0]._l.click();
  assert.equal(await q, "retry");
  assert.equal(byId["ld-fail"], undefined);
});

/* #11166 m2: pause-menu RESTART calls setPaused(false, "restart") and THEN starts the race
 * asynchronously; resuming the engine, music and rain here played them over the old race's
 * frozen frame until startRaceBody took over. setPaused runs here against a scope where every
 * name is an inert stub except the ones the audio branch reads. */
function runSetPaused(why, raceRestarting = false) {
  const calls = [];
  const inert = new Proxy(function () {}, {
    get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : inert), apply: () => inert,
  });
  const audio = new Proxy({}, { get: (_, k) => (...a) => { calls.push(String(k)); return undefined; } });
  const vals = { state: "race", paused: true, soundOn: true, GameAudio: audio, performance: { now: () => 0 },
    wxArc: { viewRainfall: () => 1 }, raceRestarting, undefined: undefined };
  const scope = new Proxy(vals, {
    has: () => true,
    get: (t, k) => (k === Symbol.unscopables ? undefined : (k in t ? t[k] : inert)),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const src = symbolSource("function setPaused(");
  const setPaused = vm.runInNewContext(`(function () { with (scope) { return (${src.replace(/^function setPaused/, "function")}); } })()`, { scope }, { filename: "vm-test:setPaused" });
  setPaused(false, why);
  return calls.filter((c) => /^start/.test(c));
}

test("pause-menu RESTART: setPaused(false, \"restart\") starts no engine, music or rain; RESUME and RETRY LAP do", () => {
  assert.deepEqual(runSetPaused("restart", true), [], "RESTART (raceRestarting) leaves the audio to startRaceBody");
  const all = ["startEngine", "startMusic", "startRain"];
  assert.deepEqual(runSetPaused(undefined), all, "RESUME brings the audio back");
  // js/race/lap-retry.js and quitToMenu's settle-finish also resume with "restart" and start no new race.
  assert.deepEqual(runSetPaused("restart", false), all, "RETRY CURRENT LAP keeps its audio");
  const click = symbolSource('$("pm-restart").onclick =');
  assert.ok(click.indexOf("raceRestarting = true") >= 0 && click.indexOf("raceRestarting = true") < click.indexOf('setPaused(false, "restart")'),
    "pm-restart raises raceRestarting BEFORE it resumes, so setPaused sees it");
});

// #11564 J6: leaveGarage raised "Returning" and then re-tested !loadingScreen.phase(), which busy() had just
// set, so software GL (MenuTeardown.garageBusyPlate() false) never lowered the plate it does not want.
test("garage return: software GL lowers the Returning plate it raised; a GPU keeps it; the pit raises none", () => {
  const src = symbolSource("function leaveGarage(");
  const run = ({ gpu, from = "menu", phase = "" }) => {
    const calls = [];
    let ph = phase;
    const ctx = vm.createContext({
      globalThis: {}, garageReturn: from, setupPreviewOn: true, _menuGate: {},
      setupCam: { cancelArrival() {} }, recomputePlayerMods() {},
      $: () => ({ hidden: false }),
      MenuTeardown: { garageBusyPlate: () => gpu },
      loadingScreen: {
        phase: () => ph,
        busy: (l) => { calls.push("busy:" + l); ph = "busy"; return true; },
        lowerWaitPlate: () => { calls.push("lower"); ph = ""; },
      },
    });
    vm.runInContext(src + "\nleaveGarage();", ctx, { filename: absSrc(GAME_REL) });
    return calls;
  };
  assert.deepEqual(run({ gpu: false }), ["busy:Returning", "lower"], "software GL: the plate goes straight back down");
  assert.deepEqual(run({ gpu: true }), ["busy:Returning"], "a GPU keeps the Returning plate up");
  assert.deepEqual(run({ gpu: false, from: "pit" }), [], "the pit garage raises no plate");
  assert.deepEqual(run({ gpu: false, phase: "run" }), [], "a plate already up is left to its owner");
});

/** game.js's own loadingInfo() over a VM context's stand-ins; ctx.onQuali is isQuali(). */
function loadInfo(ctx) {
  vm.runInContext("function isQuali() { return onQuali; } function duelOn() { return false; }\n"
    + symbolSource("function loadingInfo(q)"), ctx, { filename: absSrc(GAME_REL) });
}

test("#16098 D1: the card's LAPS is the distance the session runs, on a sprint leg and everywhere else", () => {
  const defs = [{ id: "shanghai", name: "Shanghai", gp: "Chinese GP", lengthKm: 5.451 }];
  const ctx = vm.createContext({
    GameStore: { store: { get: (k, d) => (k === "seasonCfg" ? { sprint: true } : d), set: () => true, subscribe: () => () => {} } },
    Tracks: { LIST: defs, SEASON: defs }, Teams: { ink: (t) => t && t.color, POINTS: [25] }, Log: { info() {}, warn() {}, debug() {}, error() {} }, console,
    realRace: { intro: () => null }, announcer: {}, FlybySeq: { slotKnown: () => false }, menuWorld: () => true, isPractice: () => false,
    trackIdx: 0, raceLaps: 56, raceWeather: "dry", raceTimeOfDay: "default", session: "race", duelLegend: null, flow: "season",
    flybyShots: [], cars: [], player: null, drills: null, season: null, onQuali: false, grid: [],
    quali: { results: () => ctx.grid }, gridFromQuali: () => ctx.flow === "season",
  });
  seedSaveMigrate(ctx);
  vm.runInContext(read("js/career/season-cal.js"), ctx, { filename: absSrc("js/career/season-cal.js") });
  loadInfo(ctx);
  const card = (over) => {
    Object.assign(ctx, { season: null, onQuali: false, grid: [], drills: null }, over);
    const laps = vm.runInContext("loadingInfo()", ctx).laps;
    assert.equal(LC.metaRows({ track: defs[0], laps, weather: "dry", tod: "default" }, 16).find((r) => r[0] === "LAPS")[1], String(laps));
    return laps;
  };
  vm.runInContext('SeasonCal.engage("season")', ctx);
  assert.equal(card(), 19, "the sprint leg");
  // The field's own distance: makeCars' last branch is the same call.
  assert.equal(vm.runInContext("SeasonCal.lapsFor(raceLaps, season)", ctx), 19);
  assert.equal(card({ season: { round: 0, stage: "race" } }), 56, "the Grand Prix leg");
  assert.equal(card({ onQuali: true }), 56, "the qualifying DRIVE card is as it was");
  // openQuali() and startRace() build the card while `session` still reads "race".
  assert.equal(card({ grid: null }), 56, "on the way to qualifying: no classification yet");
  assert.equal(card({ drills: { laps: () => 4 } }), 4, "a LEARN drill sets its own");
  // #16150 Q1: RACE AGAIN on an unscored sprint keeps its classification until openQualiBody clears it, so
  // openQuali() asks for the qualifying card itself.
  const shown = [];
  Object.assign(ctx, { season: null, onQuali: false, grid: [], drills: null, garageBuild: {}, netPlay: { friendRace: () => false }, state: "menu", qualiPacedBuild: false,
    entrySettings: () => "k", sessionEntry: { begin: async () => true }, loadingScreen: { phase: () => "", building: (i) => shown.push(i) } });
  vm.runInContext(symbolSource("function openQuali(fresh, netDone)") + "\nopenQuali();", ctx, { filename: absSrc(GAME_REL) });
  assert.deepEqual(shown.map((i) => i.laps), [56], "openQuali's card with the sprint's classification still held");
  vm.runInContext('SeasonCal.engage("gp")', ctx);
  assert.equal(card(), 56, "a one-off race, a duel, a time trial: no sprint leg to divide by");
});

test("#16426 m1: the card says SUNSET → NIGHT only when the race runs the arc; the light it is lit by stays dusk", () => {
  const live = { now: null, on: false }, saved = { sunsetArc: true };
  const ctx = vm.createContext({
    Tracks: { LIST: [{ id: "spa", name: "Spa" }] }, SeasonCal: { lapsFor: (n) => n, gpName: () => "Belgian GP" },
    realRace: { intro: () => live.now, isActive: () => live.on }, announcer: {}, FlybySeq: { slotKnown: () => false }, menuWorld: () => true, isPractice: () => false,
    trackIdx: 0, raceLaps: 5, raceWeather: "dry", raceTimeOfDay: "dusk", session: "race", duelLegend: null, season: null, flybyShots: [], cars: [], player: null,
    drills: null, garageBuild: { friend: false }, room: false, netPlay: { active: () => ctx.room }, graded: true, toQuali: false, onQuali: false,
    quali: { results: () => (ctx.graded ? [] : null) }, gridFromQuali: () => ctx.toQuali,
  });
  // The TIME row's own answer (rsTime, pinned on the real sheet in race-setup-sheets.test.mjs).
  ctx.raceSettings = { rsTime: () => (ctx.flow === "gp" && ctx.session !== "tt" && ctx.raceTimeOfDay === "dusk" && saved.sunsetArc ? "sunset" : ctx.raceTimeOfDay) };
  loadInfo(ctx);
  const time = (over = {}, q) => {
    Object.assign(ctx, { flow: "gp", session: "race", raceTimeOfDay: "dusk", room: false, toQuali: false, onQuali: false, graded: true }, over);
    const info = ctx.loadingInfo(q);
    assert.equal(info.tod, ctx.raceTimeOfDay, "the card is lit by the staged hour, never by the word");
    return LC.metaRows(info, 19).find((r) => r[0] === "TIME")[1];
  };
  assert.equal(time(), "SUNSET → NIGHT");
  assert.equal(time({ raceTimeOfDay: "night" }), "NIGHT");
  assert.equal(time({ flow: "season" }), "DUSK", "a championship never runs the arc, whatever was left in the save");
  assert.equal(time({ session: "tt" }), "DUSK");
  assert.equal(time({ onQuali: true }), "DUSK", "qualifying is run at plain dusk");
  assert.equal(time({}, true), "DUSK", "openQuali()'s card, before it sets the session");
  assert.equal(time({ toQuali: true, graded: false }), "DUSK", "the start that opens qualifying");
  assert.equal(time({ toQuali: true }), "SUNSET → NIGHT", "the race after it");
  assert.equal(time({ room: true }), "DUSK", "a room has one light");
  ctx.garageBuild.friend = true; assert.equal(time(), "DUSK", "a VS FRIEND start, before the net race is active"); ctx.garageBuild.friend = false;
  live.on = true; assert.equal(time(), "DUSK", "a real race has its own hour, a restart of one too (its intro() is null by then)"); live.on = false;
  saved.sunsetArc = false; assert.equal(time(), "DUSK", "plain dusk");
});

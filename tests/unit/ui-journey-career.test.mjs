/* ui-journey-career.test.mjs — source canaries for leftover Career overlays.
 *
 * Step 4 of docs/research/UI-REDESIGN-2026-08-18.md: #career-offers,
 * #career-history, #career-guide and #quali wrap an anonymous .sheet, so
 * --fit-at is declared on the dialog and inherited. Compact packs rows and
 * wraps names; guide/history contents is a rail only on data-shape=wide.
 *
 * Run: node --test tests/unit/ui-journey-career.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadJs } from "../../tools/lib/game-vm.cjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";
import { i18nStub } from "../helpers/i18n-stub.mjs";

const OVERLAYS = ["#career-offers", "#career-history", "#career-guide", "#quali"];

test("career overlay dialogs declare --fit-at for the anonymous .sheet", () => {
  const css = read("css/career.css");
  for (const id of OVERLAYS) {
    assert.match(css, new RegExp(id + "[^{]*\\{[^}]*--fit-at:\\s*300px"),
      `${id} must declare --fit-at: 300px so classifyFit can read it on .sheet`);
    assert.match(css, new RegExp(id + "[^{]*\\{[^}]*--fit-at:\\s*220px"),
      `${id} must drop to 220px in landscape, matching Settings`);
  }
  assert.match(css, /#cr-inner[^{]*\{[^}]*--fit-at:\s*220px/,
    "hub landscape --fit-at uses data-shape (not @media orientation)");
  assert.match(css, /#cr-inner \{[^}]*--fit-at:\s*300px/,
    "hub --fit-at must stay on #cr-inner");
});

test("career.css does not reintroduce short-viewport height layout queries", () => {
  const css = read("css/career.css");
  assert.doesNotMatch(css, /max-height:\s*55svh/);
  assert.doesNotMatch(css, /orientation:\s*landscape\)\s*and\s*\(max-height/);
  assert.doesNotMatch(css, /orientation:\s*portrait\)\s*and\s*\(max-height/);
});

test("guide and history contents rail keys on wide sheet shape, strip when compact", () => {
  const css = read("css/career.css");
  const js = read("js/career/career-ui.js");
  const html = read("index.html");
  assert.match(js, /mountContentsNav\("cg-body", "cg-contents", "Career guide sections"\)/);
  assert.match(js, /mountContentsNav\("ch-body", "ch-contents", "Career history sections"\)/);
  assert.match(js, /setAttribute\("aria-label", label\)/);
  assert.match(js, /"cg-" \+ slug\(title\)/);
  assert.match(js, /head\("CAREER TOTALS", "ch-totals"\)/);
  assert.match(js, /head\("SEASON BY SEASON", "ch-seasons"\)/);
  // Live survey: blurb still said SETTINGS › FILES after the door was renamed.
  assert.match(js, /SAVES & DATA and GARAGE › TEAM/);
  assert.doesNotMatch(js, /SETTINGS › FILES/);
  assert.match(css, /#career-guide \.sheet\[data-shape="wide"\]:not\(\[data-density="compact"\]\):has\(> #cg-contents\)/);
  assert.match(css, /#career-history \.sheet\[data-shape="wide"\]:not\(\[data-density="compact"\]\):has\(> #ch-contents\)/);
  assert.match(css, /#career-guide \.sheet\[data-shape="wide"\] > #cg-contents/);
  assert.match(css, /#career-history \.sheet\[data-shape="wide"\] > #ch-contents/);
  assert.match(css, /#career-guide \.sheet\[data-shape="wide"\] > #cg-contents,[\s\S]*?min-height:\s*0/);
  assert.match(css, /#career-guide \.sheet\[data-shape="wide"\] > \.sheet-body,[\s\S]*?min-height:\s*0/);
  assert.match(css, /#career-guide \.sheet\[data-density="compact"\] > #cg-contents/);
  assert.match(css, /#career-history \.sheet\[data-density="compact"\] > #ch-contents/);
  assert.match(html, /class="sheet-body pane" id="cg-body"/);
  assert.match(html, /class="sheet-body pane" id="ch-body"/);
  assert.match(html, /class="sheet-body pane" id="co-body"/);
  assert.match(html, /class="sheet-body pane" id="q-body"/);
});

test("compact overlay rows wrap names instead of ellipsizing titles and points", () => {
  const css = read("css/career.css");
  assert.match(css,
    /#career-offers \.sheet\[data-density="compact"\] \.co-offer\s*\{[^}]*min-height:\s*var\(--tap-paint\)/s,
    "career offer choices must keep the painted touch floor in compact mode");
  assert.match(css,
    /#career-offers \.sheet\[data-density="compact"\] \.co-offer-team\s*\{[\s\S]*?white-space:\s*normal/);
  assert.match(css,
    /#career-history \.sheet\[data-density="compact"\] \.res-name\s*,[\s\S]*?white-space:\s*normal/);
  assert.match(css,
    /#quali \.sheet\[data-density="compact"\] \.res-name\s*,[\s\S]*?white-space:\s*normal/);
  assert.match(css,
    /#career-history \.sheet\[data-density="compact"\] \.res-pts[\s\S]*?white-space:\s*normal/);
  assert.match(css,
    /#quali \.sheet\[data-density="compact"\] \.res-pts[\s\S]*?white-space:\s*normal/);
});

test("compact qualifying foot keeps BACK except the existing .q-done rules", () => {
  const css = read("css/career.css");
  assert.match(css, /#quali\.q-done #q-drive, #quali\.q-done #q-sim, #quali\.q-done #q-back \{ display: none; \}/);
  assert.match(css, /#quali:not\(\.q-done\) #q-go \{ display: none; \}/);
  assert.match(css, /#quali \.sheet\[data-density="compact"\] #q-foot #q-drive/);
  assert.match(css, /#quali \.sheet\[data-density="compact"\] #q-foot #q-go/);
  const compactFoot = css.split("#quali .sheet[data-density=\"compact\"]")
    .slice(1).join("#quali .sheet[data-density=\"compact\"]");
  assert.doesNotMatch(compactFoot, /#q-back[^{]{0,80}\{\s*display:\s*none/,
    "compact CSS must not hide BACK; only .q-done does");
});

/* Soft-tap polish (UI Fit): hub objective briefs painted 32px on phone
 * landscape (layout-audit 2026-10-05). Floor them on --tap-paint. */
test("career hub objective picks floor at --tap-paint", () => {
  const css = read("css/career.css");
  assert.match(css,
    /\.cr-obj-pick\s*\{[^}]*min-height:\s*var\(--tap-paint\)/s,
    "objective brief buttons must hit the painted tap floor on touch");
});

test("#13407: season round results fade the in-career hub and use an opaque sheet", () => {
  const css = read("css/career.css");
  assert.match(css,
    /body:has\(> #results:is\(:not\(\[hidden\]\), \[open\]\)\) #career\s*\{\s*opacity:\s*0;\s*pointer-events:\s*none;/,
    "#career must not ghost through #results while the results dialog is open");
  assert.match(css, /#results > \.sheet\s*\{\s*background:\s*var\(--surf-1\)/,
    "results card over the hub needs an opaque plate like standings");
});

/* U01 / U03 — title-origin Esc and NEW CAREER field gate (PR #1030). */
test("CAREER MODES records slotsOrigin; title Esc never climbs to the hub", () => {
  const js = read("js/career/career-ui.js");
  const title = read("js/ui/title-flow.js");
  assert.match(js, /openSlots\("hub"\)/, "the hub's CAREER MODES door opens the picker as hub-origin");
  assert.match(title, /careerUi\.openSlots\("title"\)/, "the title opens the picker as title-origin");
  // THE BEHAVIOUR, executed: the module's own slotsOrigin declaration,
  // openSlots(), close() and the #cr-back handler (Esc reaches the same door
  // through data-esc-close), over a live career — the case the bug bit.
  const cut = (from, to) => {
    const a = js.indexOf(from), b = js.indexOf(to, a);
    assert.ok(a >= 0 && b > a, `career-ui.js slice ${JSON.stringify(from)}`);
    return js.slice(a, b);
  };
  const origin = cut("  let slotsOrigin = ", "\n");
  const open = cut("  function openSlots(origin) {", "  // Clear the draft");
  const close = cut("  function close() {", '  $("cr-back").onclick');
  const back = cut('  $("cr-back").onclick = () => {', '  $("cr-garage").onclick');
  const els = { career: { hidden: true }, "cr-back": {}, overlay: { hidden: true } };
  const ctx = {
    calls: [], Log: { info() {} }, GameAudio: { uiSelect() {} }, Screens: screensStub((id) => els[id] || null),
    $: (id) => els[id] || null, els: { overlay: els.overlay },
    Career: { active: () => true, slot: () => ({ flavour: "driver" }), useSlot() {} },
    SeasonCal: { load: () => null, hasProgress: () => false, rounds: () => 24 },
    G: { soundOn: false, openCareer() { ctx.calls.push("hub"); }, qualiClear() {}, refreshCareerButton() {} },
  };
  ensureGameModes(ctx);
  vm.runInNewContext(
    "var picking = false, pickerMode = 'driver', armedDelete = '', armedImport = '', pendingImport = null, draft = null, backupReadGeneration = 0;\n" +
    origin + "\nfunction build() {}\n" + open + close + back +
    "\nglobalThis.ui = { openSlots, close, back: () => $('cr-back').onclick(), origin: () => slotsOrigin };", ctx,
    { filename: absSrc("js/career/career-ui.js") });
  const leave = (opener) => {
    ctx.calls.length = 0; els.overlay.hidden = true;
    ctx.ui.openSlots(opener);
    ctx.ui.back();
    return ctx.calls.includes("hub") ? "hub" : (els.overlay.hidden === false && els.career.hidden ? "title" : "?");
  };
  assert.equal(ctx.ui.origin(), "title", "the default origin is the title");
  assert.equal(leave("title"), "title", "title → CAREER MODES → Esc lands on the title, never CAREER 2026");
  assert.equal(leave(undefined), "title", "an unspecified opener is the title");
  assert.equal(leave("hub"), "hub", "hub → CAREER MODES → BACK climbs to the hub");
  // A hub-opened picker that closed does not leave the next title-opened one hub-bound.
  ctx.ui.openSlots("hub"); ctx.ui.close();
  assert.equal(ctx.ui.origin(), "title", "close() resets the origin");
  assert.equal(leave("title"), "title", "after a hub visit, the title's picker still leaves to the title");
});

test("reselecting the current driver-career team keeps its tile and form mounted", () => {
  const { body, document } = makeDom();
  const left = document.createElement("div"), right = document.createElement("div");
  body.append(left, right);
  const draft = { flavour: "driver", teamId: "haas" };
  const stats = { speed: 50, accel: 50, cornering: 50, braking: 50 };
  const teams = [
    { id: "haas", name: "Haas", stats, drivers: [{ name: "Driver A" }] },
    { id: "alpine", name: "Alpine", stats, drivers: [{ name: "Driver B" }] },
  ];
  const vmSrc = (p) => read(p).replace(/^const\b/gm, "var");
  const ctx = vm.createContext({
    document,
    Career: { AMBITION: [], salaryFor: () => 30 },
    Teams: { ink: (t) => t && t.color, LIST: teams, isReal: (t) => !!t && !t.custom },
    Tracks: { SEASON: [] },
    Reliability: { REASONS: ["engine"], TIER_RISK: [0.02] },
    PhysicsConsts: { DIFF: { EASY: 1 } },
    DriverRatings: { AXES: ["pace"] },
    I18n: i18nStub(),   // the tile salary is formatted (#12467 D3)
  });
  ctx.globalThis = ctx;
  for (const file of ["js/ui/dom.js", "js/career/career-guide.js", "js/career/career-setup-ui.js"]) {
    vm.runInContext(vmSrc(file), ctx, { filename: absSrc(file) });
  }
  const ui = vm.runInContext("CareerSetupUI", ctx);
  const setup = {
    G: { cssCol: () => "red", soundOn: false }, left, right, draft,
    head: () => document.createElement("h2"), starterTeams: () => teams,
    teamById: id => teams.find(team => team.id === id), fieldErr: () => null, rebuild,
  };
  function rebuild() {
    for (const pane of [left, right]) {
      while (pane.firstChild) pane.removeChild(pane.firstChild);
    }
    ui.build(setup);
  }
  rebuild();

  const tile = left.querySelector('.cr-teamtile[aria-pressed="true"]');
  const field = right.querySelector("input");
  tile.focus();
  tile.click();
  assert.equal(document.activeElement, tile);
  assert.ok(left.querySelector('.cr-teamtile[aria-pressed="true"]') === tile, "the pressed tile was kept");
  assert.ok(right.querySelector("input") === field, "the form was kept");

  left.querySelector('.cr-teamtile[aria-pressed="false"]').click();
  assert.equal(draft.teamId, "alpine");
  assert.equal(left.querySelector('.cr-teamtile[aria-pressed="true"]').querySelector(".cr-teamtile-name").textContent,
    "Alpine");
  assert.equal(right.querySelector(".cr-seat-who").textContent, "replaces Driver B");
});

test("NEW CAREER START is gated on name / 3-letter code / number 1–99", () => {
  const js = read("js/career/career-ui.js");
  const setup = read("js/career/career-setup-ui.js");
  const start = js.indexOf('  $("cr-go").onclick');
  const handler = js.slice(start, js.indexOf("\n  };", start) + "\n  };".length);
  const calls = [], button = {};
  const invalid = {
    focus(opts) { calls.push(["focus", opts.preventScroll]); },
    parentElement: { parentElement: {
      scrollIntoView(opts) { calls.push(["scroll", opts.block, opts.inline, opts.behavior]); },
    } },
  };
  const pane = {
    querySelector(selector) {
      calls.push(["field", selector]);
      return invalid;
    },
  };
  const ctx = {
    $: id => id === "cr-go" ? button : pane,
    picking: false,
    draft: { name: " ", code: "a1", num: 100 }, draftFieldErr: null,
    writerRefused: () => false,
    Career: { active: () => true, hirePending: () => false, start: () => calls.push(["save"]) },
    G: { soundOn: false },
    buildSetupPanes() { calls.push(["rebuild", ...Object.entries(ctx.draftFieldErr)]); },
  };
  vm.createContext(ctx);
  loadJs(ctx, "js/career/custom-team.js");   // CustomTeam.driverErrors: the code and number rules (#16433)
  vm.runInContext(setup, ctx, { filename: absSrc("js/career/career-setup-ui.js") });
  vm.runInContext(handler, ctx, { filename: absSrc("js/career/career-ui.js") });
  button.onclick();
  assert.deepEqual(calls, [
    ["rebuild", ["name", "Enter a name"], ["code", "Code must be 3 letters"], ["num", "Number must be 1–99"]],
    ["field", "input[aria-invalid='true']"],
    ["focus", true],
    ["scroll", "center", "nearest", "instant"],
  ]);
});

test("NEW CAREER NUMBER validates the complete input value before starting", () => {
  const setup = read("js/career/career-setup-ui.js");
  // Execute the form's actual number input callback and its START gate together.
  const field = setup.slice(setup.indexOf('    const numIn = addField("NUMBER"'), setup.indexOf('    numIn.min ='));
  const ctx = { draft: { name: "Test Driver", code: "TST", num: 99 }, onInput: null,
    addField(_label, _value, _max, onInput) { ctx.onInput = onInput; return {}; } };
  vm.createContext(ctx);
  loadJs(ctx, "js/career/custom-team.js");
  vm.runInContext(setup + "\n" + field + "\nglobalThis.errors = CareerSetupUI.draftErrors;", ctx,
    { filename: absSrc("js/career/career-setup-ui.js") });
  for (const value of ["1e2", "1.5", "100", "0", "-1", "", " ", "1e309", "not a number"]) {
    ctx.onInput(value);
    assert.equal(ctx.errors(ctx.draft).num, "Number must be 1–99", `reject ${JSON.stringify(value)}`);
  }
  for (const [value, expected] of [["1", 1], ["42", 42], ["99", 99], ["1e1", 10]]) {
    ctx.onInput(value);
    assert.equal(ctx.draft.num, expected, `preserve complete numeric value ${value}`);
    assert.deepEqual(Object.keys(ctx.errors(ctx.draft)), [], `accept ${value}`);
  }
});

test("NEW CAREER NUMBER refuses a number held by a grid driver or a free agent", () => {
  const ctx = vm.createContext({ console, Log: { info() {}, warn() {}, debug() {} },
    GameStore: { CAREER_V: 1, store: { get: (k, d) => d, set() {} }, seasonDriverId: (t, i) => t + ":" + i, migrateCareer: (c) => c },
    Tracks: { LIST: [], SEASON: [] }, Parts: { getFactorySetup: () => ({}) } });
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/core/hash32.js", "js/data/teams.js", "js/data/driver-ratings.js", "js/career/career-market.js", "js/career/career.js", "js/career/custom-team.js"]) loadJs(ctx, f);
  const errors = loadJs(ctx, "js/career/career-setup-ui.js", { tail: `
    Teams.LIST.push(Teams.sanitizeCustom({ ...Teams.DEFAULT_CUSTOM, drivers: [{ name: "Own", code: "OWN", num: 42 }] }));
    CareerSetupUI.draftErrors` });
  const d = (num) => ({ name: "Test Driver", code: "TST", num });
  for (const n of [44, 1, 3, 21]) assert.equal(errors(d(n)).num, "Number already on the grid", String(n));
  for (const n of [42, 99]) assert.equal(errors(d(n)).num, undefined, `${n} is free (a custom team does not hold it)`);
  assert.equal(errors(d(100)).num, "Number must be 1–99", "the range check comes first");
});

test("NEW CAREER CODE refuses a grid or hire code (ratings are keyed by code)", () => {
  const make = (globals) => {
    const ctx = vm.createContext(globals);
    loadJs(ctx, "js/career/custom-team.js");
    return loadJs(ctx, "js/career/career-setup-ui.js", { tail: "\nCareerSetupUI.draftErrors" });
  };
  const errors = make({ DriverRatings: { BASE: { VER: [] }, HIRES: { OKO: [] } }, Teams: { LIST: [] }, Career: { freeAgents: () => [] } });
  const d = (code) => ({ name: "Test Driver", code, num: 7 });
  for (const code of ["ver", "OKO"]) assert.equal(errors(d(code)).code, "Code already on the grid", code);
  assert.equal(errors(d("TST")).code, undefined, "a free code is accepted");
  assert.equal(make({})(d("VER")).code, undefined, "without DriverRatings the gate stays format-only");
});

test("save retry explicitly persists the career before reading its status", () => {
  const source = read("js/ui/select-screen.js");
  const retry = source.slice(source.indexOf("const retrySave ="), source.indexOf("const exportRecovery ="));
  for (const durable of [true, false]) {
    const calls = [];
    const ctx = {
      Career: { data: () => ({}), save: () => calls.push("save"), saveStatus: () => { calls.push("status"); return { durable, reason: "quota" }; } },
      G: {}, store: { retryFailed: () => ({ retried: 0 }), broken: "quota" },
      hideSaveWarning: () => calls.push("restored"), showSaveWarning: () => calls.push("failed"),
    };
    vm.runInNewContext(retry + "retrySave();", ctx);
    assert.deepEqual(calls, ["save", "status", durable ? "restored" : "failed"]);
  }
});

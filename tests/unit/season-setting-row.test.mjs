/* season-setting-row.test.mjs — SEASON SETUP's six weekend-rule choices are
 * SettingRows (LABEL ‹ VALUE ›), with today's labels, option text and order.
 *
 * The presets, the calendar's move/remove controls and the CALENDAR / WEEKEND
 * RULES switch stay chips: seeing those options side by side is the task.
 * This file builds the screen in a VM and reads the rows. It does not paint.
 *
 * Run: node --test tests/unit/season-setting-row.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { DOM_SOURCE } from "../helpers/seed-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";

const read = (name) => fs.readFileSync(`${ROOT}/${name}`, "utf8");
const src = (p) => read(p).replace(/^const\b/gm, "var");

const ROWS = [
  ["ss-quali", "QUALIFYING", "true", "ON", [["true", "ON"], ["false", "OFF"]]],
  ["ss-sprint", "SPRINT RACE", "true", "ON", [["false", "OFF"], ["true", "ON"], ["rounds", "SPRINT ROUNDS"]]],
  ["ss-laps", "RACE DISTANCE", "57", "57 LAPS", [
    ["3", "3 LAPS"], ["5", "5 LAPS"], ["10", "10 LAPS"], ["25", "25 LAPS"], ["57", "57 LAPS"],
  ]],
  ["ss-points", "POINTS", "modern", "25-18-15… (2010–)", [
    ["modern", "25-18-15… (2010–)"], ["classic", "10-6-4… (1991–2002)"],
  ]],
  ["ss-fl", "FASTEST LAP POINT", "false", "OFF", [["false", "OFF"], ["true", "+1 (2019–2024 RULE)"]]],
  ["ss-drop", "DROPPED SCORES", "0", "ALL COUNT", [
    ["0", "ALL COUNT"], ["2", "DROP WORST 2"], ["3", "DROP WORST 3"],
  ]],
];

function load(over = {}) {
  const dom = makeDom({ tagFor: (id) => (/^(ss-back|ss-apply|mb-season)$/.test(id) ? "button" : "div") });
  const G = {
    $: (id) => dom.byId(id), els: {}, soundOn: false, season: null,
    store: { get: (k, d) => d, set() {} }, buildSelect() {}, refreshCareerButton() {},
    armConfirm: (btn, txt, act) => { act(); return true; },
  };
  const sb = {
    I18n: i18nStub(),
    Math, console, Object, Array, Number, String, JSON, Map, Set, Date, parseFloat, parseInt, isFinite,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    document: dom.document,
    addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {},
    GameAudio: { uiTick() {}, uiSelect() {} },
    ScrollFade: { refresh() {} },
    SeasonCal: {
      config: () => ({
        trackIds: over.trackIds || ["a", "b"], quali: true, sprint: true, laps: 57,
        points: "modern", flPoint: false, drop: 0, sprintIds: [],
      }),
      PRESETS: [{ id: "full", label: "FULL" }], presetIds: () => ["a"],
      // A fixed rotation, so SHUFFLE's result is known; season-cal's own tests cover the random one.
      shuffled: (ids) => [...ids.slice(1), ids[0]],
      LAP_OPTS: [3, 5, 10, 25, 57], SPRINT_POINTS: [8, 7, 6, 5, 4, 3, 2, 1], DROP_OPTS: [0, 2, 3],
      canRace: () => true, matchesConfig: () => false, hasProgress: () => false,
      rounds: () => 2, trackIndex: () => 0,
      applyConfig: (draft) => ({ ok: true, durable: true, season: { config: draft } }),
    },
    Tracks: { LIST: over.list || [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C", country: "X" }] },
  };
  sb.window = sb;
  sb.Screens ??= screensStub((id) => sb.document?.getElementById?.(id) ?? null);   // #7924 m8a
  vm.runInNewContext(DOM_SOURCE, sb, { filename: absSrc("js/ui/dom.js") });
  vm.runInNewContext(src("js/ui/setting-row.js"), sb, { filename: absSrc("js/ui/setting-row.js") });
  vm.runInNewContext(src("js/career/season-ui.js"), sb, { filename: absSrc("js/career/season-ui.js") });
  return { ui: sb.SeasonUI.create(G), $: G.$, G };
}

function rulesOf($) {
  return $("ss-pool").children.find((n) => n.dataset.seasonSection === "rules");
}

function optionsOf(sel) {
  return sel.querySelectorAll("option").map((o) => [o.value, o.textContent]);
}

test("season setup: the six weekend rules are SettingRows, in today's order", () => {
  const { ui, $ } = load();
  ui.open();
  const rules = rulesOf($);
  const rows = rules.children.filter((n) => n.classList.contains("set-row"));
  assert.deepEqual(rows.map((r) => r.id), ROWS.map((r) => r[0]));
  assert.equal(rules.querySelectorAll(".sel-chip").length, 0, "the rule pane has no chips");
  assert.equal(rules.querySelectorAll(".chip-row").length, 0, "the rule pane has no hand-built chip row");
  assert.ok($("ss-presets").classList.contains("chip-row"), "presets stay chips");
  assert.ok($("ss-presets").querySelector(".sel-chip"), "a preset is still a chip");

  for (const [id, label, value, selected, options] of ROWS) {
    const row = $(id);
    assert.equal(row.className, "set-row", id);
    assert.equal(row.getAttribute("role"), "group", id);
    assert.equal(row.getAttribute("aria-labelledby"), id + "-label", id);
    assert.equal(row.querySelector(".tune-label").textContent, label, id);
    assert.equal(row.querySelector(".tune-label").id, id + "-label", id);
    const sel = $(id + "-sel");
    assert.equal(sel.tagName, "SELECT", id);
    assert.ok(row.contains(sel), id);
    assert.equal($(id + "-prev").getAttribute("data-step"), "-1", id);
    assert.equal($(id + "-next").getAttribute("data-step"), "1", id);
    assert.equal(sel.value, value, id);
    assert.deepEqual(optionsOf(sel), options, id);
    assert.equal(optionsOf(sel).find((o) => o[0] === sel.value)[1], selected, id);
  }
});

test("season setup: a calendar chip handler after close does not read draft.trackIds", () => {
  const { ui, $ } = load();
  ui.open();
  const shuffle = $("ss-presets").querySelectorAll(".sel-chip")[1];
  assert.equal(shuffle.textContent, "SHUFFLE");
  const stale = shuffle.onclick;
  ui.close();
  assert.doesNotThrow(() => stale());
});

test("season setup: stepping a row writes the typed value, not the select's string", () => {
  const { ui, $, G } = load();
  ui.open();
  $("ss-quali-sel").click();
  assert.match($("ss-summary").textContent, /Qualifying off/);
  $("ss-sprint-sel").click();
  assert.match($("ss-note").textContent, /sprint weekends/);
  assert.ok($("ss-cal").querySelector("button[aria-pressed]"), "SPRINT ROUNDS adds a per-round chip");
  $("ss-laps-sel").click();
  $("ss-apply").onclick();
  assert.equal(G.season.config.quali, false);
  assert.equal(G.season.config.sprint, "rounds");
  assert.equal(G.season.config.laps, 3);
  assert.equal(typeof G.season.config.laps, "number");
});

// The config APPLY stores after `act`, as plain data (the screen builds it in another realm).
function applied(act = () => {}, over) {
  const { ui, $, G } = load(over);
  ui.open();
  act($);
  $("ss-apply").onclick();
  return JSON.parse(JSON.stringify(G.season.config));
}

test("season setup: POINTS, FASTEST LAP POINT and DROPPED SCORES each write only their own setting", () => {
  const base = applied();
  for (const [row, key, want] of [
    ["ss-points", "points", "classic"], ["ss-fl", "flPoint", true], ["ss-drop", "drop", 2],
  ]) {
    assert.notEqual(base[key], want, `${row} starts elsewhere`);
    assert.deepEqual(applied(($) => $(row + "-sel").click()), { ...base, [key]: want }, row);
  }
});

test("season setup: SHUFFLE and REVERSE re-order the calendar, on screen and in the applied season", () => {
  const ids = ["a", "b", "c", "d"];
  const over = () => ({ trackIds: ids.slice(), list: ids.map((id) => ({ id, name: id.toUpperCase() })) });
  const press = (label) => {
    let shown;
    const config = applied(($) => {
      const chip = $("ss-presets").querySelectorAll(".sel-chip").find((b) => b.textContent === label);
      assert.ok(chip, label);
      chip.onclick();
      shown = $("ss-cal").querySelectorAll(".sur-name").map((n) => n.textContent.toLowerCase());
    }, over());
    assert.deepEqual(shown, config.trackIds, `${label}: the list shows the applied order`);
    return config.trackIds;
  };
  assert.deepEqual(press("REVERSE"), ["d", "c", "b", "a"]);
  const mixed = press("SHUFFLE");
  assert.notDeepEqual(mixed, ids, "SHUFFLE changes the order");
  assert.deepEqual(mixed.slice().sort(), ids, "SHUFFLE keeps the same circuits");
});

test("season calendar: a move press keeps the other rows' nodes and re-orders in place", () => {
  const ids = Array.from({ length: 24 }, (_, i) => `t${i}`);
  const list = ids.map((id) => ({ id, name: id.toUpperCase() }));
  const { ui, $ } = load({ trackIds: ids.slice(), list });
  ui.open();
  const pane = $("ss-cal");
  const rowsOf = () => pane.children.filter((n) => n.classList.contains("season-upcoming-row"));
  const before = rowsOf();
  assert.equal(before.length, 24);
  // R5 (index 4): press its "Move down" -> swaps with index 5.
  before[4].querySelectorAll("button")[1].onclick();
  const after = rowsOf();
  assert.equal(after.length, 24);
  const swapped = new Set([4, 5]);
  after.forEach((row, i) => {
    const was = i === 4 ? before[5] : i === 5 ? before[4] : before[i];
    assert.equal(row, was, `row ${i} node ${swapped.has(i) ? "moved" : "kept"}`);
  });
  const names = after.map((r) => r.querySelector(".sur-name").textContent);
  const want = [...ids]; [want[4], want[5]] = [want[5], want[4]];
  assert.deepEqual(names, want.map((x) => x.toUpperCase()), "order matches draft.trackIds");
  assert.equal(after[4].querySelector(".sur-rnd").textContent, "R5");
  assert.equal(after[5].querySelector(".sur-rnd").textContent, "R6");
  assert.equal(after[4].querySelector(".sur-name").textContent, "T5");
  assert.equal(after[5].querySelector(".sur-name").textContent, "T4");
});

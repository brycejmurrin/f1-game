// #7687 (#7403 rows 19, 21, 17): fewer recomputes, no visible change.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
const read = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");

test("settings search: a target with no select is queried once until a session restarts or a register lands", () => {
  let queries = 0, mounted = null;
  const document = { querySelector: (sel) => { if (sel === "#late-sel") { queries++; return mounted; } return null; } };
  const ctx = vm.createContext({ document, window: {}, Log: { info() {}, warn() {} } });
  vm.runInContext(read("js/ui/settings-search.js") + ";this.S=SettingsSearch;", ctx, { filename: absSrc("js/ui/settings-search.js") });
  const S = ctx.S;
  const make = (id) => ({ id, label: "Zzz " + id, page: "p", target: "late-sel", aliases: "", navigate() {} });
  S.register("t", [make("late")]);
  S.find("nomatch"); S.find("nomatch two"); S.find("nomatch three");
  assert.equal(queries, 1, "three keystrokes, one DOM query for the missing target");
  mounted = { tagName: "SELECT", children: [{ textContent: "Quokka" }], isConnected: true };
  assert.equal(S.find("quokka").length, 0, "within a session the miss stands");
  S.find("");   // the box is cleared: a new session
  assert.equal(S.find("quokka").length, 1, "a select that mounted late is found in the next session");
});

test("thumb trainer: the sketch geometry and outline are built once per corner, not per draw", () => {
  const src = read("js/ui/thumb-trainer.js");
  assert.match(src, /function sketchShape\(\)/);
  const draw = src.slice(src.indexOf("function drawSketch("), src.indexOf("function drawSketch(") + 400);
  assert.doesNotMatch(draw, /geometry\(C\)/, "drawSketch reads the memo, never integrates");
  assert.equal((src.match(/\bgeometry\(/g) || []).length, 2, "one definition, one call (inside the memo)");
});

test("bumpDock: --sar is read once per phoneFitStampSync call, not once per clash pass", () => {
  const source = read("js/ui/hud.js");
  const start = source.indexOf("function phoneFitStampSync("), end = source.indexOf("\nfunction fitHud()", start);
  let computed = 0, bumps = 0;
  const root = { style: { getPropertyValue: () => "" }, dataset: {} };
  const boost = { getBoundingClientRect: () => ({ left: 700, width: 40, height: 40 }) };
  const ctx = vm.createContext({
    Math, parseFloat, document: { documentElement: root }, Dom: { isDesktop: () => false },
    getComputedStyle: () => { computed++; return { getPropertyValue: () => "47px" }; },
    _hudTop: {}, _hudBottom: {}, _fitStamped: false, _fitClearSeq: 0, _fitPending: false, _fitKey: "k",
    _stampKey: "", _stampWait: 0, _stampClashKey: "", _stampClashRun: 0, FIT_CLASH_TRIES: 3,
    pickDocks() {}, els: {}, radioPaintedKey: () => "a", _boostOnRightHalf: () => boost, vpW: () => 844,
    gapPaintedDrop: () => false, gapMirrorDrop: () => false, nudgeAero() {}, _dockR: null,
    setDockRW() { bumps++; }, phonePaintedClash: () => true, hStyle() {},
  });
  vm.runInContext(source.slice(start, end), ctx, { filename: absSrc("js/ui/hud.js") });
  vm.runInContext("phoneFitStampSync(1, true)", ctx);
  assert.ok(bumps >= 2, "the clash loop ran several passes (" + bumps + ")");
  assert.equal(computed, 1, "one getComputedStyle for all passes");
});

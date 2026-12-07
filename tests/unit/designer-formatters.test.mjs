/* designer-formatters.test.mjs — #8338 row 10.
 *
 * Pins 0, NaN, 45.1, 59.9996 and 90.4 through the designer lap formatter as it
 * stood at f43a1452, the helper that replaced it, and Dom.fmtLap. The share
 * card stays on the designer text: tenths, a minute even when it is zero.
 * Pointing that card at Dom.fmtLap would change 59.9996 and any zero-minute lap.
 *
 * Run: node --test tests/unit/designer-formatters.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import vm from "node:vm";
import { ROOT, read } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
import { bootEditor, read as readEditor } from "../helpers/editor-vm.mjs";

const src = (rel) => read(path.join(ROOT, rel));
const evalFn = (body, ctx) => vm.runInContext("(" + body + "\n)", ctx || vm.createContext({ Math, isFinite }), { filename: "designer-formatters:snippet" });
const arrow = (rel, name) => {
  const line = src(rel).match(new RegExp("^ *const " + name + " = (.*);.*$", "m"));
  assert.ok(line, rel + " declares " + name);
  return line[1];
};

// The designer one-liner at f43a1452, before the helper took an empty token and a decimal count.
const OLD_LAP = '(s) => { if (!(s > 0)) return "—"; const ds = Math.round(s * 10), m = Math.floor(ds / 600), r = (ds - m * 600) / 10; return m + ":" + (r < 10 ? "0" : "") + r.toFixed(1); }';

const PIN = [
  { input: 0, old: "—", dom: null },
  { input: NaN, old: "—", dom: null },
  { input: 45.1, old: "0:45.1", dom: "45.100" },
  { input: 59.9996, old: "1:00.0", dom: "1:00.000" },
  { input: 90.4, old: "1:30.4", dom: "1:30.400" },
];

test("five inputs through the old designer formatter, the helper and Dom.fmtLap", () => {
  const domCtx = seedDom(vm.createContext({ Math, isFinite }));
  const { Dom } = domCtx;
  const old = evalFn(OLD_LAP);
  const helper = evalFn(arrow("js/editor/designer.js", "fmtLap"), domCtx);
  const domDesigner = (t) => Dom.fmtLap(t, "—", 1, true);
  for (const row of PIN) {
    const label = Object.is(row.input, NaN) ? "NaN" : String(row.input);
    assert.equal(old(row.input), row.old, "old " + label);
    assert.equal(helper(row.input, "—", 1), row.old, "helper " + label);
    assert.equal(helper(row.input, "—", 1), old(row.input), "helper matches old " + label);
    assert.equal(domDesigner(row.input), row.old, "Dom.fmtLap designer opts " + label);
    assert.equal(Dom.fmtLap(row.input), row.dom, "Dom.fmtLap default " + label);
  }
  assert.notEqual(Dom.fmtLap(59.9996), old(59.9996));
  assert.notEqual(Dom.fmtLap(45.1), old(45.1));
  assert.equal(domDesigner(59.9996), old(59.9996));
  assert.equal(domDesigner(45.1), old(45.1));
});

test("the lap helper takes the empty token and the decimal count at its call sites", () => {
  const domCtx = seedDom(vm.createContext({ Math, isFinite }));
  const { Dom } = domCtx;
  const helper = evalFn(arrow("js/editor/designer.js", "fmtLap"), domCtx);
  assert.equal(helper(45.1, "n/a", 3), "0:45.100");
  assert.equal(Dom.fmtLap(45.1, "n/a", 3, true), "0:45.100");
  assert.equal(helper(0, "n/a", 3), "n/a");
  assert.equal(Dom.fmtLap(0, "n/a", 3, true), "n/a");
  assert.equal(helper(59.9996), "1:00.0");
  assert.equal(Dom.fmtLap(59.9996, "—", 1, true), "1:00.0");
  const callsOf = (rel) => src(rel).split("\n").map((l) => l.trim()).filter((l) => l.indexOf("fmtLap(") >= 0 && !/^const fmtLap\s*=/.test(l));
  assert.deepEqual(callsOf("js/editor/designer.js"), [
    'fmtKm(tr.total), "est lap " + fmtLap(st && st.estLapS, "—", 1), "min R " + (st && st.minR != null ? st.minR + " m" : "—"),',
  ]);
  // The card raster moved to DesignerShareCard; it still calls the designer helper at tenths.
  assert.deepEqual(callsOf("js/editor/designer-share-card.js"), [
    'g.fillText(deps.fmtKm(tr.total) + " · " + (st.turns != null ? st.turns : (preview.turns || []).length) + " corners · est lap " + deps.fmtLap(st.estLapS, "—", 1), X, 80, W);',
  ]);
});

test("designer.js and profile.js share one fmtKm", () => {
  const ctx = vm.createContext({ Math, isFinite, TrackShape: {} });
  vm.runInContext(src("js/editor/profile.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/editor/profile.js") });
  const fmtKm = evalFn(arrow("js/editor/designer.js", "fmtKm"), ctx);
  for (const metres of [0, 2500, 10000]) {
    const want = (metres / 1000).toFixed(2) + " km";
    assert.equal(ctx.DesignerProfile.fmtKm(metres), want);
    assert.equal(fmtKm(metres), want);
  }
});

test("fixes.js and profile.js share one fmtKm", () => {
  const B = bootEditor();
  vm.runInContext(readEditor("js/editor/profile.js").replace(/^const\b/gm, "var"), B.ctx, { filename: absSrc("js/editor/profile.js") });
  vm.runInContext(readEditor("js/editor/fixes.js").replace(/^const\b/gm, "var"), B.ctx, { filename: absSrc("js/editor/fixes.js") });
  const km = evalFn(arrow("js/editor/fixes.js", "km"), B.ctx);
  for (const metres of [0, 2500, 10000, 4123.456]) {
    const want = B.ctx.DesignerProfile.fmtKm(metres);
    assert.equal(km(metres), want, "TrackFixes km " + metres);
  }
});

/* safe-helper-policy.test.mjs — the three module-scope safe() policies stay distinct.
 *
 * PerfSpans.safe (js/perf/spans.js) substitutes its fallback for a throw AND for an
 * undefined result. playerDiag's copy returns {error} and keeps an undefined result.
 * __apex.diag's copy returns a passed fallback, otherwise {error}, and also keeps an
 * undefined result. Unifying those onto PerfSpans.safe would change diag JSON.
 *
 * The table below executes whichever form is on the tree: the private arrow, or the
 * shared PerfSpans.safeError / PerfSpans.safeOr the call site names. Same expectations
 * either way, so a silent shape change fails here.
 *
 * Run: node --test tests/unit/safe-helper-policy.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (rel) => fs.readFileSync(new URL("../../" + rel, import.meta.url), "utf8");

function loadSpans() {
  return vm.runInNewContext(read("js/perf/spans.js") + ";PerfSpans", { performance: { now: () => 0 } }, { filename: absSrc("js/perf/spans.js") });
}

const PICKER_INLINE = /const safe = (\(fn\) => \{ try \{ return fn\(\); \} catch \(e\) \{ return \{ error: String\(\(e && e\.message\) \|\| e\) \}; \} \});/;
const APEX_INLINE = /const safe = (\(fn, fallback\) => \{ try \{ return fn\(\); \} catch \(e\) \{ return fallback !== undefined \? fallback : \{ error: String\(\(e && e\.message\) \|\| e\) \}; \} \});/;
const PICKER_SHARED = /const safe = \(fn\) => PerfSpans\.safeError\(fn\);/;
const APEX_SHARED = /const safe = \(fn, fallback\) => PerfSpans\.safeOr\(fn, fallback\);/;

function windowAround(src, re) {
  const m = re.exec(src);
  if (!m) return null;
  return src.slice(Math.max(0, m.index - 280), m.index + m[0].length);
}

function resolvePicker(src, spans) {
  const shared = windowAround(src, PICKER_SHARED);
  if (shared) {
    assert.equal(/error-object:/.test(shared), true, "playerDiag names the error-object policy next to PerfSpans.safeError");
    assert.equal(typeof spans.safeError, "function");
    return spans.safeError;
  }
  const inline = src.match(PICKER_INLINE);
  assert.ok(inline, "playerDiag safe is the {error} arrow or PerfSpans.safeError");
  assert.equal(src.match(/const safe = \(fn\)/g).length, 1, "one playerDiag safe");
  return vm.runInNewContext("(" + inline[1] + ")", {}, { filename: absSrc("js/perf/renderer-picker.js") });
}

function resolveApex(src, spans) {
  const shared = windowAround(src, APEX_SHARED);
  if (shared) {
    assert.equal(/fallback-or-error:/.test(shared), true, "diag names the fallback-or-error policy next to PerfSpans.safeOr");
    assert.equal(typeof spans.safeOr, "function");
    return spans.safeOr;
  }
  const inline = src.match(APEX_INLINE);
  assert.ok(inline, "diag safe is the fallback-or-{error} arrow or PerfSpans.safeOr");
  assert.equal(src.match(/const safe = \(fn, fallback\)/g).length, 1, "one diag safe");
  return vm.runInNewContext("(" + inline[1] + ")", {}, { filename: absSrc("js/agent/apex.js") });
}

function policies() {
  const spans = loadSpans();
  return {
    spans: spans.safe,
    picker: resolvePicker(read("js/perf/renderer-picker.js"), spans),
    apex: resolveApex(read("js/agent/apex.js"), spans),
  };
}

test("safe() error shapes: {error} vs fallback vs undefined-substituting fallback", () => {
  const { spans, picker, apex } = policies();
  const boom = () => { throw new Error("boom"); };
  const rows = [
    ["spans value", () => spans(() => 42, 7), 42],
    ["spans undefined result substitutes the fallback", () => spans(() => undefined, 7), 7],
    ["spans null result stays null", () => spans(() => null, 7), null],
    ["spans 0 stays 0", () => spans(() => 0, 7), 0],
    ["spans false stays false", () => spans(() => false, true), false],
    ["spans empty string stays empty", () => spans(() => "", "x"), ""],
    ["spans throw is the fallback, not {error}", () => spans(boom, "fb"), "fb"],
    ["spans throw with no fallback is undefined", () => spans(boom), undefined],
    ["picker value", () => picker(() => 42), 42],
    ["picker undefined result stays undefined", () => picker(() => undefined), undefined],
    ["picker null stays null", () => picker(() => null), null],
    ["picker 0 stays 0", () => picker(() => 0), 0],
    ["picker throw Error is {error: message}", () => picker(boom), { error: "boom" }],
    ["picker throw string", () => picker(() => { throw "nope"; }), { error: "nope" }],
    ["picker throw null", () => picker(() => { throw null; }), { error: "null" }],
    ["picker throw {message}", () => picker(() => { throw { message: "m" }; }), { error: "m" }],
    ["picker throw empty message stringifies the value", () => picker(() => { throw { message: "" }; }), { error: "[object Object]" }],
    ["picker throw Error('') stringifies the Error", () => picker(() => { throw new Error(""); }), { error: "Error" }],
    ["apex value", () => apex(() => 42, 7), 42],
    ["apex undefined result stays undefined, fallback is not substituted", () => apex(() => undefined, 7), undefined],
    ["apex null result stays null", () => apex(() => null, 7), null],
    ["apex 0 result stays 0", () => apex(() => 0, 7), 0],
    ["apex throw uses a string fallback", () => apex(boom, "fb"), "fb"],
    ["apex throw uses null fallback", () => apex(boom, null), null],
    ["apex throw uses 0 fallback", () => apex(boom, 0), 0],
    ["apex throw uses empty-string fallback", () => apex(boom, ""), ""],
    ["apex throw uses false fallback", () => apex(boom, false), false],
    ["apex throw with no fallback is {error}", () => apex(boom), { error: "boom" }],
    ["apex throw string with no fallback", () => apex(() => { throw "nope"; }), { error: "nope" }],
    ["apex throw null with no fallback", () => apex(() => { throw null; }), { error: "null" }],
  ];
  // A value born in the spans/picker vm has that realm's Object prototype; compare the data.
  const plain = (v) => (v !== null && typeof v === "object" ? JSON.parse(JSON.stringify(v)) : v);
  for (const [name, run, expected] of rows) assert.deepEqual(plain(run()), expected, name);
  assert.notDeepEqual(picker(boom), spans(boom, "fb"), "{error} and the PerfSpans fallback are different results");
  assert.notDeepEqual(apex(() => undefined, "fb"), spans(() => undefined, "fb"), "diag keeps undefined; PerfSpans.safe substitutes");
});

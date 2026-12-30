/* hunt-render-rec-persist.test.mjs — the PHONE TEST storage mirror never goes stale.
 *
 * Row 3 of docs/notes/HUNT-RENDER-2026-12-08.md: persist() skipped the write once the recording's JSON
 * passed MAX_SAVE_CHARS, so storage kept an OLDER, smaller copy and adopt()
 * loaded it as the latest after an iOS tab kill (and the final STOP write was
 * skipped too). Over the budget the mirror now carries the newest samples. Since #15640 a periodic sample
 * writes one block, so "the mirror" is what the next boot's adopt() reads back.
 *
 * Run: node --test tests/unit/hunt-render-rec-persist.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const SRC = readFileSync(join(ROOT, "js/perf/phone-recorder.js"), "utf8");
const MAX_SAVE_CHARS = +/MAX_SAVE_CHARS = (\d+)/.exec(SRC)[1];

function recorder(pad, json = JSON) {
  const sandbox = { Math, JSON: json, Object, Array, String, Number, Date, Promise, Map, isFinite, setTimeout };
  sandbox.globalThis = sandbox;
  sandbox.__spans = { r2: (n) => Math.round(n * 100) / 100, pct: () => null, median: () => 0, safe: (fn, d) => { try { const v = fn(); return v === undefined ? d : v; } catch (_) { return d; } } };
  vm.runInNewContext("const PerfSpans = __spans;", sandbox);
  const PR = vm.runInNewContext(SRC + "\n;PhoneRecorder", sandbox, { filename: absSrc("js/perf/phone-recorder.js") });
  const e = { t: 1000, saved: [], slots: new Map() };
  const env = {
    now: () => e.t, wall: () => Date.UTC(2026, 11, 8) + e.t,
    facts: () => ({ ua: "test" }), sample: () => ({ blob: "x".repeat(pad) }),
    save: (txt, slot) => { e.saved.push(txt); e.slots.set(slot, txt); return true; }, load: (slot) => e.slots.get(slot) ?? null,
    drop: (slot) => e.slots.delete(slot),
  };
  const r = PR.create(env);
  e.boot = () => { const next = PR.create(env); assert.equal(next.adopt(env.load()), true); return next.record(); };
  e.held = () => [...e.slots.values()].reduce((a, t) => a + t.length, 0);
  return { PR, r, e };
}

test("past the storage budget the mirror still carries the newest sample", () => {
  const { r, e } = recorder(20000);
  r.start();
  const n = Math.ceil(MAX_SAVE_CHARS / 20000) + 10;
  for (let i = 0; i < n; i++) { e.t += 120000; r.sample("timer"); }
  assert.ok(r.serialize().length > MAX_SAVE_CHARS, "the full recording is over the budget");
  assert.ok(e.held() <= MAX_SAVE_CHARS, "the blocks together keep the budget");
  const last = e.boot();
  assert.ok(e.held() <= MAX_SAVE_CHARS, "and so does the copy the next boot folds them into");
  assert.equal(last.samples[last.samples.length - 1].n, r.record().samples.length - 1, "the stored copy ends at the newest sample");
  assert.equal(last.truncated, true);
  assert.equal(last.mirroredSamples, last.samples.length);
  assert.equal(r.record().samples.length, n + 1, "the in-memory recording SHARE sends keeps every sample");
});

test("the final STOP write lands when the recording is over the budget", () => {
  const { r, e } = recorder(20000);
  r.start();
  for (let i = 0; i < Math.ceil(MAX_SAVE_CHARS / 20000) + 10; i++) { e.t += 120000; r.sample("timer"); }
  r.stop();
  const last = JSON.parse(e.saved[e.saved.length - 1]);
  assert.ok(last.endedAt, "the stored copy is the ended recording");
  assert.equal(last.samples[last.samples.length - 1].trigger, "stop");
});

test("under the budget the mirror is the whole recording, untouched", () => {
  const { r, e } = recorder(10);
  r.start(); e.t += 120000; r.sample("timer");
  const back = e.boot();
  assert.equal(JSON.stringify(back), r.serialize());
  assert.equal(back.mirroredSamples, undefined);
});

// #13723: over the budget each sample re-stringified the whole recording, then every halving down to the
// one that fit (log2 n passes). The recorder now starts at the halving depth the last persist needed.
test("an over-budget sample persists with one serialisation, not the whole halving ladder (#13723)", () => {
  let calls = 0;
  const json = { parse: JSON.parse, stringify: (...a) => { calls++; return JSON.stringify(...a); } };
  const { r, e } = recorder(20000, json);
  r.start();
  const n = Math.ceil(MAX_SAVE_CHARS / 20000) * 4;
  for (let i = 0; i < n; i++) { e.t += 120000; r.sample("timer"); }
  calls = 0;
  e.t += 120000; r.sample("timer");
  assert.equal(calls, 1, "one JSON.stringify for a steady over-budget sample");
  const last = e.boot();
  assert.ok(e.held() <= MAX_SAVE_CHARS);
  assert.equal(last.samples[last.samples.length - 1].n, r.record().samples.length - 1, "still the newest sample");
  assert.equal(last.mirroredSamples, last.samples.length);
});

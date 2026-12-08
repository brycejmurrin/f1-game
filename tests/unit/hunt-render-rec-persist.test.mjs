/* hunt-render-rec-persist.test.mjs — the PHONE TEST storage mirror never goes stale.
 *
 * Row 3 of docs/notes/HUNT-RENDER-2026-12-08.md: persist() skipped the write once the recording's JSON
 * passed MAX_SAVE_CHARS, so storage kept an OLDER, smaller copy and adopt()
 * loaded it as the latest after an iOS tab kill (and the final STOP write was
 * skipped too). Over the budget the mirror now carries the newest samples.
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

function recorder(pad) {
  const sandbox = { Math, JSON, Object, Array, String, Number, Date, Promise, Map, isFinite, setTimeout };
  sandbox.globalThis = sandbox;
  sandbox.__spans = { r2: (n) => Math.round(n * 100) / 100, pct: () => null, median: () => 0, safe: (fn, d) => { try { const v = fn(); return v === undefined ? d : v; } catch (_) { return d; } } };
  vm.runInNewContext("const PerfSpans = __spans;", sandbox);
  const PR = vm.runInNewContext(SRC + "\n;PhoneRecorder", sandbox, { filename: absSrc("js/perf/phone-recorder.js") });
  const e = { t: 1000, saved: [] };
  const r = PR.create({
    now: () => e.t, wall: () => Date.UTC(2026, 11, 8) + e.t,
    facts: () => ({ ua: "test" }), sample: () => ({ blob: "x".repeat(pad) }),
    save: (txt) => e.saved.push(txt), load: () => e.saved[e.saved.length - 1] || null,
  });
  return { PR, r, e };
}

test("past the storage budget the mirror still carries the newest sample", () => {
  const { r, e } = recorder(20000);
  r.start();
  const n = Math.ceil(MAX_SAVE_CHARS / 20000) + 10;
  for (let i = 0; i < n; i++) { e.t += 120000; r.sample("timer"); }
  assert.ok(r.serialize().length > MAX_SAVE_CHARS, "the full recording is over the budget");
  const last = JSON.parse(e.saved[e.saved.length - 1]);
  assert.ok(e.saved[e.saved.length - 1].length <= MAX_SAVE_CHARS);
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
  assert.equal(e.saved[e.saved.length - 1], r.serialize());
  assert.equal(JSON.parse(e.saved[e.saved.length - 1]).mirroredSamples, undefined);
});

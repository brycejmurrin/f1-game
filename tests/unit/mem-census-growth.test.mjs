// The track-switch growth verdict (tools/lib/mem-census.mjs sustainedGrowthMB), replayed on the
// numbers that motivated it. The bound is read from the spec so the two cannot drift, and it must
// stay 10 MiB: the five-visit policy uses the median of warmed intervals (same-parity growth on a sawtooth), never a wider bound.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sustainedGrowthMB } from "../../tools/lib/mem-census.mjs";
import { postWarmSlope, robustHeapSlope, cycleCensusIssues, HEAP_SLOPE_HARD_MB } from "../helpers/race-cycle-memory.mjs";

test("race-cycle census rejects fallback or absent telemetry before interpreting retention", () => {
  const sample = () => ({ backend: { renderer: "three", api: "webgl2" }, instrumentation: { tracksReady: true },
    heapMB: 50, audioMB: 0, three: { geometries: 1, textures: 2 } });
  assert.deepEqual(cycleCensusIssues(sample()), []);
  const gpu = sample(); gpu.backend.api = "webgpu";
  assert.deepEqual(cycleCensusIssues(gpu), []);
  for (const mutate of [
    (s) => { s.backend.renderer = "webgl2"; },
    (s) => { s.backend.api = null; },
    (s) => { s.instrumentation.tracksReady = false; },
    (s) => { s.heapMB = null; },
    (s) => { s.audioMB = NaN; },
    (s) => { s.three = null; },
    (s) => { s.three.textures = Infinity; },
  ]) {
    const s = sample(); mutate(s);
    assert.ok(cycleCensusIssues(s).length > 0, JSON.stringify(s));
  }
  assert.ok(cycleCensusIssues(null).length > 0);
});

test("race-cycle slope requires finite post-warm heap and audio observations", () => {
  for (const field of ["heapMB", "audioMB"]) for (const cycle of [5, 6]) {
    for (const value of [null, undefined, NaN, Infinity, -Infinity, -1, "50"]) {
      const rows = { 5: { heapMB: 50, audioMB: 2 }, 6: { heapMB: 51, audioMB: 3 } };
      rows[cycle][field] = value;
      const result = postWarmSlope(rows);
      assert.equal(result.ok, false, `${cycle}:${field}=${String(value)} is unavailable, not a pass`);
      assert.equal(result.reason, "finite nonnegative post-warm heap and audio observations required");
    }
  }
});

test("race-cycle slope retains signed deltas and the existing leak boundaries", () => {
  const rows = new Map([[5, { heapMB: 50, audioMB: 2 }], [6, { heapMB: 61, audioMB: 8 }]]);
  const leak = postWarmSlope(rows);
  assert.equal(leak.ok, true);
  assert.equal(leak.heapDelta, 11);
  assert.equal(leak.heapHardFail, true);
  assert.equal(leak.audioSoftFail, true);
  rows.set(6, { heapMB: 60, audioMB: 7 });
  assert.equal(postWarmSlope(rows).heapHardFail, false);
  assert.equal(postWarmSlope(rows).audioSoftFail, false);
  rows.set(6, { heapMB: 49, audioMB: 0 });
  assert.equal(postWarmSlope(rows).heapDelta, -1);
  assert.equal(postWarmSlope(rows).audioDelta, -2);
});

const GROWTH_MB = +/const GROWTH_MB = (\d+);/.exec(readFileSync(new URL("../specs/track-switch-memory.spec.js", import.meta.url), "utf8"))[1];
const leaks = (heaps) => sustainedGrowthMB(heaps, GROWTH_MB).growthMB > GROWTH_MB;
// What the spec asserted before: the third visit against the second.
const oldVerdictFails = (heaps) => heaps[2] - heaps[1] > GROWTH_MB;

test("the bound stays 10 MB", () => assert.equal(GROWTH_MB, 10));

test("the leaks this spec was written for still fail it, every interval over the bound", () => {
  // #773 (docs/notes/TRACK-SWITCH-LEAKS-2026-10-02.md): monza 100 -> 151 -> 203 MB a cycle, continuing.
  assert.ok(leaks([100, 151, 203, 254, 306]), "#773 monza");
  // 2026-10-04 nodeBuilderCache key mismatch: +14 MB a round (14-26 measured).
  assert.ok(leaks([100, 114, 128, 142, 156]), "+14 MB a round");
  assert.ok(leaks([100, 126, 152, 178, 204]), "+26 MB a round");
  // The smallest leak the old assertion could see (just over the bound) fails both ways.
  assert.ok(leaks([100, 111, 122, 133, 144]), "11 MB a pick");
  assert.ok(oldVerdictFails([100, 111, 122, 133, 144]));
});

test("a Metal one-time warm-up step does not fail it, wherever the step lands", () => {
  // macos-latest, WebGPU, monza visits 1..5: run 39018575798 attempt 1 (step at 2) and attempt 2 (steps at 2 and 3).
  assert.ok(!leaks([133.1, 148.6, 149.9, 150.5, 151.2]), "step at visit 2");
  assert.ok(!leaks([134.2, 151.5, 165.8, 166.4, 167.1]), "steps at visits 2 and 3");
  assert.ok(!leaks([134.7, 148.7, 149.4, 150.0, 150.9]), "monaco");
  // The original red (#2604 run 39012574309): 133 -> 150.4 -> 164.8, the step at visit 3; the old check failed it.
  assert.ok(oldVerdictFails([133, 150.4, 164.8]), "the old verdict failed on timing alone");
  assert.ok(!leaks([133, 150.4, 164.8, 165.4, 166.1]), "the same readings with the plateau that follows");
});

test("a step cannot hide a leak: growth in every later interval still fails", () => {
  assert.ok(leaks([133, 150, 165, 180, 195]), "a 15 MB step followed by 15 MB a pick");
});

test("#7464: the Metal GC sawtooth (two alternating retained states) does not fail it", () => {
  // Both reds in tests/data/flaky-quarantine.json, macos-latest Metal, usedJSHeapSize visits 1..5.
  const monaco = [131.7, 133.4, 151.3, 134.7, 152.1]; // PR #7007 20197e3f, run 45881964604: +17.9/-16.6/+17.4
  const monza = [122.1, 126.0, 151.9, 127.6, 154.5]; // PR #7480 5d120c54, run 46109757702: +25.9/-24.3/+26.9
  for (const [name, s] of [["monaco", monaco], ["monza", monza]]) {
    const g = sustainedGrowthMB(s, GROWTH_MB);
    assert.equal(g.sawtooth, true, name);
    assert.ok(g.median > GROWTH_MB, `${name}: the median policy read this as growth (${g.median})`);
    assert.ok(g.sameParityMB < 2, `${name}: same-parity growth is near zero (${g.sameParityMB})`);
    assert.ok(!leaks(s), name);
  }
});

test("#7464: the same-parity read clears nothing without a heap drop", () => {
  // The original ~17 MB-per-pick leak (#773 class, docs/notes/TRACK-SWITCH-METAL-2026-10-17.md).
  assert.ok(leaks([131.7, 148.7, 165.7, 182.7, 199.7]), "17 MB a pick");
  // That leak riding on the sawtooth still fails: drift survives the alternation.
  assert.ok(leaks([131.7, 133.4, 168.3, 168.7, 203.1]), "sawtooth + 17 MB a pick");
  assert.ok(leaks([100, 111, 139, 133, 161]), "sawtooth + 11 MB a pick");
  // A leak every second pick, and a leak with one GC drop in it.
  assert.ok(leaks([100, 100, 122, 122, 144]), "22 MB every other pick");
  assert.ok(leaks([100, 111, 122, 105, 144]), "11 MB a pick with one drop");
  // The sawtooth plus a leak over half the bound is not excused (stricter than the bound: a mixed signal fails).
  assert.ok(leaks([131.7, 133.4, 157.3, 146.7, 170.1]), "sawtooth + 6 MB a pick");
  // An intermittent leak at exactly the edge of the excuse.
  assert.ok(leaks([100, 100, 110.5, 110.5, 121]), "10.5 MB every other pick");
  // Exhaustive: no non-negative warmed series with two intervals over the bound passes.
  for (let a = 0; a <= 30; a += 1.5) for (let b = 0; b <= 30; b += 1.5) for (let c = 0; c <= 30; c += 1.5) {
    if ([a, b, c].filter((x) => x > GROWTH_MB).length < 2) continue;
    assert.ok(leaks([100, 120, 120 + a, 120 + a + b, 120 + a + b + c]), `${a}/${b}/${c}`);
  }
});

test("fewer than three readings is an error, not a pass", () => {
  assert.throws(() => sustainedGrowthMB([100, 101]));
  assert.throws(() => sustainedGrowthMB([100, NaN, 102]));
});

// Presentation controls deliberately avoid a browser/GPU: exercise source identity,
// fixed targets and the Node watchdog independently of software-adapter timing.
import { presentationDeadline, installPickerReceipt, pickerReceiptStatus } from '../../tools/lib/presentation.mjs';
test('presentation wall deadline bounds a page operation that never resolves', async () => {
  await assert.rejects(presentationDeadline(20)('stopped rAF', () => new Promise(() => {})), /wall deadline.*stopped rAF/);
});
function pickerControl(run) {
  const saved = Object.fromEntries(['window', 'GLX', 'Log'].map((k) => [k, globalThis[k]]));
  const logs = [{ id: 1, msg: 'build done monza old' }, { id: 2, msg: 'menu warm drawn monza' }];
  const state = { submittedGen: 10, shownGen: 9, epoch: 1, display: [320, 180] };
  globalThis.window = {};
  globalThis.Log = { records: () => logs };
  globalThis.GLX = { softPresent: () => true, softPresentState: () => ({ ...state }),
    present() { state.submittedGen++; } };
  try { run({ logs, state, gfx: globalThis.GLX }); }
  finally { for (const [k, value] of Object.entries(saved)) { if (value === undefined) delete globalThis[k]; else globalThis[k] = value; } }
}
test('picker receipt rejects stale same-track warm and freezes the final submission target', () => pickerControl(({ logs, state, gfx }) => {
  installPickerReceipt('monza');
  gfx.present();
  state.shownGen = 11;
  assert.equal(pickerReceiptStatus('monza').ok, false);
  logs.push({ id: 3, msg: 'build done monza new' }, { id: 4, msg: 'menu warm drawn monza' });
  gfx.present();
  assert.equal(pickerReceiptStatus('monza').target, 12);
  for (let n = 0; n < 8; n++) gfx.present();
  assert.equal(pickerReceiptStatus('monza').target, 12);
  assert.equal(pickerReceiptStatus('monza').ok, false);
  state.shownGen = 12;
  assert.equal(pickerReceiptStatus('monza').ok, true);
  state.display = [640, 360];
  assert.match(pickerReceiptStatus('monza').error, /resized/);
}));
test('warm log with failed/no submission is incomplete, even if an old read completes', () => pickerControl(({ logs, state, gfx }) => {
  gfx.present = () => {};
  installPickerReceipt('monza');
  logs.push({ id: 3, msg: 'build done monza new' }, { id: 4, msg: 'menu warm drawn monza' });
  gfx.present(); state.shownGen = 99;
  assert.equal(pickerReceiptStatus('monza').ok, false);
  assert.equal(pickerReceiptStatus('monza').phase, 'awaiting-submission');
  window.__pickerPresentation.awaitSince -= window.__pickerPresentation.awaitMs + 1; // the bounded wait ran out
  assert.equal(pickerReceiptStatus('monza').ok, false);
  assert.match(pickerReceiptStatus('monza').error, /no proven submission/);
}));
test('#13813: a visit stuck before its warm present fails with a measured stage, not the wall deadline', () => pickerControl(({ logs }) => {
  installPickerReceipt('monza');
  logs.push({ id: 3, msg: 'build done monza new' });
  const first = pickerReceiptStatus('monza');
  assert.equal(first.error, null);
  assert.equal(first.timing.stage, 'awaiting-warm');
  assert.equal(first.timing.presents, 0);
  assert.ok(window.__pickerPresentation.budgetMs < 180000, 'the receipt budget must fire under waitUntilDrawn\'s 180 s wall deadline');
  window.__pickerPresentation.firstPolledAt -= window.__pickerPresentation.budgetMs + 1;
  const stuck = pickerReceiptStatus('monza');
  assert.equal(stuck.ok, false);
  assert.match(stuck.error, /^picker presentation incomplete after \d+ ms in stage awaiting-warm: 0 present\(\) calls, last never ms ago; rAF never ran/);
  logs.push({ id: 4, msg: 'menu warm drawn monza' });
  assert.match(pickerReceiptStatus('monza').error, /stage warm-logged-no-present/);
}));
test('#13813: a completed visit is never failed by the budget, and restore stops the rAF probe', () => pickerControl(({ logs, state, gfx }) => {
  const frames = new Map(); let next = 0;
  globalThis.requestAnimationFrame = (fn) => { frames.set(++next, fn); return next; };
  globalThis.cancelAnimationFrame = (h) => frames.delete(h);
  try {
    installPickerReceipt('monza');
    for (const [h, fn] of [...frames]) { frames.delete(h); fn(); }
    assert.equal(window.__pickerPresentation.rafTicks, 1);
    logs.push({ id: 3, msg: 'build done monza new' }, { id: 4, msg: 'menu warm drawn monza' });
    gfx.present(); state.shownGen = 99;
    window.__pickerPresentation.firstPolledAt = Date.now() - 1e6;
    const done = pickerReceiptStatus('monza');
    assert.equal(done.ok, true);
    assert.equal(done.timing.stage, 'complete');
    assert.equal(done.timing.presents, 1);
    window.__pickerPresentation.restore();
    assert.equal(frames.size, 0, 'restore cancels the pending rAF tick');
  } finally { delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame; }
}));
test('a final warm draw that submits nothing adopts the same build\'s next submission (train #12737)', () => pickerControl(({ logs, state, gfx }) => {
  const submit = gfx.present;
  let deferred = true;
  gfx.present = () => { if (!deferred) submit(); };
  installPickerReceipt('monza');
  logs.push({ id: 3, msg: 'build done monza new' }, { id: 4, msg: 'menu warm drawn monza' });
  gfx.present(); // the final warm draw: readback deferred, nothing submitted
  state.shownGen = 10; // the OLD in-flight read completes: never adopted
  assert.equal(pickerReceiptStatus('monza').error, null);
  assert.equal(pickerReceiptStatus('monza').ok, false);
  deferred = false;
  gfx.present(); // the same build's next submission
  assert.equal(pickerReceiptStatus('monza').target, 11);
  assert.equal(pickerReceiptStatus('monza').phase, 'after-final-warm');
  assert.equal(pickerReceiptStatus('monza').ok, false);
  state.shownGen = 11;
  assert.equal(pickerReceiptStatus('monza').ok, true);
  // a newer build before it lands is still a conflicting identity, never an adoption
  logs.push({ id: 5, msg: 'build done monza newer' });
  assert.equal(pickerReceiptStatus('monza').error, 'conflicting build identity');
}));
test('WGX invalidates once and excludes an old-generation read while preserving pending', () => pickerControl(({ logs, state, gfx }) => {
  delete state.submittedGen;
  Object.assign(state, { seq: 4, shown: 3, sceneGen: 6, shownGen: 6, pending: true });
  let invalidations = 0;
  gfx.invalidateSoftPresent = () => { invalidations++; state.sceneGen++; };
  gfx.present = () => { state.seq++; };
  installPickerReceipt('monza');
  assert.equal(state.pending, true);
  logs.push({ id: 3, msg: 'build done monza new' }, { id: 4, msg: 'menu warm drawn monza' });
  gfx.present(); state.shown++;
  assert.equal(pickerReceiptStatus('monza').ok, false);
  state.shownGen = 7;
  assert.equal(pickerReceiptStatus('monza').ok, false, 'same scene generation cannot substitute for final copy completion');
  state.shown = state.seq;
  assert.equal(pickerReceiptStatus('monza').ok, true);
  assert.equal(invalidations, 1);
  state.hold = true;
  assert.equal(pickerReceiptStatus('monza').ok, false);
}));
test('native receipt registers before the final warm draw and requires its success notification', async () => {
  let complete, receipt;
  pickerControl(({ logs, gfx }) => {
    gfx.softPresent = () => false;
    gfx.awaitSoftPresent = (_ms, mode) => {
      assert.equal(mode, 'frame');
      return new Promise((resolve) => { complete = resolve; });
    };
    gfx.present = () => { assert.equal(typeof complete, 'function'); complete('frame'); };
    installPickerReceipt('monza');
    logs.push({ id: 3, msg: 'build done monza new' }, { id: 4, msg: 'menu warm drawn monza' });
    gfx.present();
    assert.equal(pickerReceiptStatus('monza').mode, 'native-frame');
    assert.equal(pickerReceiptStatus('monza').ok, false);
    receipt = window.__pickerPresentation;
  });
  await Promise.resolve();
  assert.equal(receipt.nativeShown, 1);
});

import { waitUntilDrawn } from '../../tools/lib/mem-census.mjs';
import { presentationDiagnostics } from '../../tools/lib/presentation.mjs';
import { runInNewContext } from 'node:vm';
test('picker timeout stops polling before cleanup even when its in-flight status resolves later', async () => {
  let statusReads = 0, release;
  const page = {
    evaluate(fn) {
      if (fn === pickerReceiptStatus) {
        statusReads++;
        return new Promise((resolve) => { release = resolve; });
      }
      return Promise.resolve(null); // failure diagnostics and restoration
    },
    waitForTimeout: () => Promise.resolve(),
  };
  await assert.rejects(waitUntilDrawn(page, 'monza', 20), /deadline/);
  release({ ok: false });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(statusReads, 1, 'late evaluation must not restart the poll loop');
});
test('picker observer detects replacement inside the stable GLX facade', () => pickerControl(({ gfx }) => {
  installPickerReceipt('monza');
  gfx.present = () => {};
  assert.match(pickerReceiptStatus('monza').error, /renderer replaced/);
  installPickerReceipt('monza');
  gfx.__tlx = { renderer: {} };
  assert.match(pickerReceiptStatus('monza').error, /renderer replaced/);
  installPickerReceipt('monza');
  gfx.__tlx.renderer = {};
  assert.match(pickerReceiptStatus('monza').error, /renderer replaced/);
}));
test('diagnostics retain both surfaces and select visible WGX canvas over hidden stale overlay', () => pickerControl(({ state }) => {
  const savedDocument = globalThis.document, savedStyle = globalThis.getComputedStyle;
  const nodes = Object.fromEntries(['game', 'game-soft'].map((id) => [id, {
    id, width: 320, height: 180, getBoundingClientRect: () => ({ width: 320, height: 180 }),
  }]));
  globalThis.document = { getElementById: (id) => nodes[id] };
  globalThis.getComputedStyle = (node) => ({ display: 'block', visibility: node.id === 'game-soft' ? 'hidden' : 'visible', opacity: '1' });
  state.sceneGen = 1;
  try {
    const result = presentationDiagnostics();
    assert.equal(result.canvas.id, 'game');
    assert.equal(result.canvases.length, 2);
    assert.equal(result.canvases.find((c) => c.id === 'game-soft').visible, false);
    globalThis.getComputedStyle = () => ({ display: 'none', visibility: 'visible', opacity: '1' });
    assert.equal(presentationDiagnostics().canvas, null);
  } finally {
    if (savedDocument === undefined) delete globalThis.document; else globalThis.document = savedDocument;
    if (savedStyle === undefined) delete globalThis.getComputedStyle; else globalThis.getComputedStyle = savedStyle;
  }
}));
test('shipped TLX and GLX native waiters resolve literal frame from their actual present notifications', async () => {
  for (const [name, path] of [['tlx', '../../js/render/three/tlx.js'], ['glx', '../../js/render/glx/soft.js']]) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const helper = name === 'tlx'
      ? source.match(/const _awaitFrame = \(ms\) => SoftWaiters\.awaitFrame\(_frameWaiters, ms\);/)[0]
      : source.match(/function _awaitFrame\(ms\) \{[\s\S]*?\n    \}/)[0];
    const notification = name === 'tlx'
      ? source.match(/if \(painted && _frameWaiters\.length\) SoftWaiters\.drainFrame\(_frameWaiters\);/)[0]
      : source.match(/if \((?:painted && )?_frameWaiters.length\) _frameWaiters.splice\(0\).forEach\([^\n]+/)[0];
    if (name === 'tlx') assert.match(notification, /painted &&/, 'TLX notification requires successful painting');
    const context = { setTimeout, clearTimeout };
    const prelude = name === 'tlx'
      ? readFileSync(new URL('../../js/render/shared/soft-waiters.js', import.meta.url), 'utf8') + '\n'
      : '';
    runInNewContext(prelude + 'const _frameWaiters = []; let painted = true;\n' + helper + '\nthis.wait = _awaitFrame; this.notify = () => { ' + notification + ' };', context);
    const result = context.wait(1000);
    context.notify();
    assert.equal(await result, 'frame', name + ' actual native notification');
    assert.match(source, /arguments\[1\] === "frame" \? _awaitFrame/, name + ' public native API routes to verified helper');
  }
});

test('median catches intermittent warmed drift without weakening the previous minimum policy', () => {
  const growth = sustainedGrowthMB([100, 100, 120, 119, 139]);
  assert.deepEqual(growth.intervals, [20, -1, 20]);
  assert.deepEqual(growth.rawIntervals, [20, -1, 20]);
  assert.equal(growth.min, -1);
  assert.equal(growth.median, 20);
  assert.equal(growth.netAfterWarmupMB, 39);
  assert.equal(growth.policyReady, true);
  assert.ok(leaks([100, 100, 120, 119, 139]));
  for (const values of [[100, 151, 203, 254, 306], [100, 114, 128, 142, 156], [100, 126, 152, 178, 204], [100, 111, 122, 133, 144]]) {
    const result = sustainedGrowthMB(values);
    assert.ok(result.median >= result.min);
    assert.ok(result.median > GROWTH_MB);
  }
});
test('all documented complete warm-up series stay within median budget; short records remain insufficient', () => {
  // Every complete series in TRACK-SWITCH-METAL-2026-10-17.md, plus recorded monaco.
  for (const series of [
    [133.1, 148.6, 149.9, 150.5, 151.2], [134.2, 151.5, 165.8, 166.4, 167.1],
    [133.2, 148.7, 150.0, 150.6, 151.3], [136.0, 151.6, 153.0, 153.5, 154.2],
    [138.6, 155.4, 157.1, 157.0, 158.0], [142.1, 158.6, 159.6, 160.9, 160.5],
    [134.7, 148.7, 149.4, 150.0, 150.9], [133, 150.4, 164.8, 165.4, 166.1],
  ]) {
    const result = sustainedGrowthMB(series);
    assert.equal(result.policyReady, true);
    assert.ok(result.median <= GROWTH_MB, JSON.stringify(series));
  }
  for (const series of [[133.1, 148.5, 150.0], [136.2, 151.4, 152.9], [133, 150.4, 164.8]]) {
    assert.equal(sustainedGrowthMB(series).policyReady, false, 'historical three-visit records cannot establish the five-visit verdict');
  }
  assert.equal(sustainedGrowthMB([100, 100, 101, 102]).policyReady, false);
});

import { acquirePresentationResource } from '../../tools/lib/presentation.mjs';
test('resource acquisition disposes a server or browser that resolves after its wall timeout', async () => {
  for (const kind of ['server', 'browser']) {
    let release, disposed = 0;
    const resource = { kind };
    const operation = acquirePresentationResource(presentationDeadline(15), kind,
      () => new Promise((resolve) => { release = resolve; }), async (late) => {
        assert.equal(late, resource); disposed++;
      });
    await assert.rejects(operation, /wall deadline/);
    release(resource);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(disposed, 1);
  }
});
test('successful acquisition retains ownership until caller teardown', async () => {
  const resource = {};
  let disposed = false;
  const got = await acquirePresentationResource(presentationDeadline(100), 'browser',
    () => resource, () => { disposed = true; });
  assert.equal(got, resource);
  assert.equal(disposed, false);
});
test('WGX final copy remains incomplete when the preceding same-scene copy is already shown', () => pickerControl(({ logs, state, gfx }) => {
  delete state.submittedGen;
  Object.assign(state, { seq: 5, shown: 5, sceneGen: 6, shownGen: 7, pending: true });
  gfx.invalidateSoftPresent = () => { state.sceneGen++; };
  gfx.present = () => { state.seq++; };
  installPickerReceipt('monza');
  logs.push({ id: 3, msg: 'build done monza new' }, { id: 4, msg: 'menu warm drawn monza' });
  gfx.present();
  const pending = pickerReceiptStatus('monza');
  assert.equal(pending.requiredSeq, 6);
  assert.equal(pending.ok, false);
  state.shown = 6;
  assert.equal(pickerReceiptStatus('monza').ok, true);
}));
test('GLX soft picker arms its final warm copy on demand exactly once', () => pickerControl(({ logs, state, gfx }) => {
  delete state.submittedGen; delete state.shownGen;
  Object.assign(state, { gen: 3, maxPx: 255, post: 'glx' });
  let armed = false, invalidations = 0;
  gfx.invalidateSoftPresent = () => { armed = true; invalidations++; };
  gfx.present = () => { if (armed) { state.gen++; armed = false; } };
  installPickerReceipt('monza');
  gfx.present();
  assert.equal(invalidations, 0, 'do not request an old-scene copy');
  logs.push({ id: 3, msg: 'build done monza new' }, { id: 4, msg: 'menu warm drawn monza' });
  gfx.present();
  assert.equal(pickerReceiptStatus('monza').ok, true);
  gfx.present();
  assert.equal(invalidations, 1);
}));
test('raw median enforces unchanged 10 MiB boundary before display rounding', () => {
  const result = sustainedGrowthMB([100, 100, 110.04, 120.08, 130.12]);
  assert.deepEqual(result.intervals, [10, 10, 10]);
  assert.equal(result.min, 10, 'legacy rounded minimum is compatible');
  assert.ok(result.median > GROWTH_MB, '10.04 MiB must exceed 10 MiB');
  assert.ok(leaks([100, 100, 110.04, 120.08, 130.12]));
  assert.equal(leaks([100, 100, 110, 120, 130]), false);
});
test('picker permits display and epoch changes before final submission but rejects later changes', () => pickerControl(({ logs, state, gfx }) => {
  installPickerReceipt('monza');
  state.display = [960, 540]; state.epoch = 2;
  assert.equal(pickerReceiptStatus('monza').error, null, 'build-time resize has no frozen target to invalidate');
  logs.push({ id: 3, msg: 'build done monza new' }, { id: 4, msg: 'menu warm drawn monza' });
  gfx.present();
  state.shownGen = state.submittedGen;
  assert.equal(pickerReceiptStatus('monza').ok, true);
  state.display = [1280, 720];
  assert.match(pickerReceiptStatus('monza').error, /resized/);
  state.display = [960, 540]; state.epoch = 3;
  assert.match(pickerReceiptStatus('monza').error, /epoch changed/);
}));
test('native receipt freezes dimensions after present synchronously resizes the final warm draw', async () => {
  let receipt;
  pickerControl(({ logs, state, gfx }) => {
    let notify;
    gfx.softPresent = () => false;
    gfx.awaitSoftPresent = () => new Promise((resolve) => { notify = resolve; });
    gfx.present = () => { state.display = [960, 540]; state.epoch = 4; notify('frame'); };
    installPickerReceipt('monza');
    logs.push({ id: 3, msg: 'build done monza new' }, { id: 4, msg: 'menu warm drawn monza' });
    gfx.present();
    receipt = window.__pickerPresentation;
    assert.deepEqual(receipt.display, [960, 540]);
    assert.equal(receipt.epoch, 4);
    assert.equal(pickerReceiptStatus('monza').error, null);
    state.display = [844, 390];
    assert.match(pickerReceiptStatus('monza').error, /resized/);
  });
  await Promise.resolve();
  assert.equal(receipt.nativeShown, 1);
});
test('final warm backpressure accepts only the completed submission observed after the matching build', () => pickerControl(({ logs, state, gfx }) => {
  let pending = false;
  gfx.present = () => { if (!pending) { state.submittedGen++; pending = true; } };
  installPickerReceipt('monza');
  logs.push({ id: 3, msg: 'build done monza new' });
  gfx.present(); // first warm submits the current world
  logs.push({ id: 4, msg: 'menu warm drawn monza' });
  gfx.present(); // final warm is intentionally backpressured
  const receipt = pickerReceiptStatus('monza');
  assert.equal(receipt.error, null);
  assert.equal(receipt.target, 11);
  assert.equal(receipt.submissionBuilt, 3);
  assert.equal(receipt.phase, 'earlier-warm');
  assert.equal(receipt.ok, false, 'a pending same-build submission is not completion');
  state.shownGen = 11;
  assert.equal(pickerReceiptStatus('monza').ok, true);
}));
test('pre-build pending submission cannot satisfy a later final warm no-op', () => pickerControl(({ logs, state, gfx }) => {
  let pending = false;
  gfx.present = () => { if (!pending) { state.submittedGen++; pending = true; } };
  installPickerReceipt('monza');
  gfx.present(); // still the preceding world
  logs.push({ id: 3, msg: 'build done monza new' }, { id: 4, msg: 'menu warm drawn monza' });
  gfx.present(); state.shownGen = 11;
  assert.equal(pickerReceiptStatus('monza').ok, false);
  assert.equal(pickerReceiptStatus('monza').target, null, 'the older submission is never adopted');
  window.__pickerPresentation.awaitSince -= window.__pickerPresentation.awaitMs + 1; // no new submission in the wait
  assert.match(pickerReceiptStatus('monza').error, /no proven submission/);
}));
test('repeated same-track builds cannot reuse an earlier build submission receipt', () => pickerControl(({ logs, state, gfx }) => {
  let pending = false;
  gfx.present = () => { if (!pending) { state.submittedGen++; pending = true; } };
  installPickerReceipt('monza');
  logs.push({ id: 3, msg: 'build done monza earlier' });
  gfx.present();
  logs.push({ id: 4, msg: 'build done monza newest' }, { id: 5, msg: 'menu warm drawn monza' });
  gfx.present(); state.shownGen = 11;
  assert.equal(pickerReceiptStatus('monza').ok, false);
  assert.equal(pickerReceiptStatus('monza').target, null, 'the older submission is never adopted');
  window.__pickerPresentation.awaitSince -= window.__pickerPresentation.awaitMs + 1; // no new submission in the wait
  assert.match(pickerReceiptStatus('monza').error, /no proven submission/);
}));

// #14352: the real TLX readback module, with the test settling each read by hand. `present` mirrors tlx.js present():
// while a read is in flight and not overdue it submits nothing.
function tlxPicker(run) {
  const src = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
  const reads = [];
  const canvas = { width: 2, height: 2, setAttribute() {},
    getContext: () => ({ createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }) };
  const box = { document: { createElement: () => canvas }, performance, setTimeout, clearTimeout };
  runInNewContext(src('js/render/shared/soft-waiters.js') + src('js/render/three/tlx-softblit.js')
    + ';globalThis.TLXSoftBlit = TLXSoftBlit;', box);
  const soft = box.TLXSoftBlit.create({ renderer: {
    readRenderTargetPixelsAsync: () => new Promise((resolve) => reads.push(() => resolve(new Uint8Array(16).fill(200)))) } });
  soft.setEnabled(true);
  soft.mount({ parentNode: { insertBefore() {} }, nextSibling: null });
  return pickerControlAsync(({ logs, gfx }) => {
    Object.assign(gfx, { softPresentState: () => soft.state(true), invalidateSoftPresent: () => soft.cancel(),
      present() { if (!soft.blocking()) soft.queue({ width: 2, height: 2 }); return true; } });
    const settleRead = async (i) => { reads[i](); await new Promise((resolve) => setImmediate(resolve)); };
    return run({ logs, gfx, reads, settleRead });
  });
}
async function pickerControlAsync(run) {
  const saved = Object.fromEntries(['window', 'GLX', 'Log'].map((k) => [k, globalThis[k]]));
  const logs = [];
  globalThis.window = {}; globalThis.Log = { records: () => logs }; globalThis.GLX = { softPresent: () => true };
  try { await run({ logs, gfx: globalThis.GLX }); }
  finally { for (const [k, value] of Object.entries(saved)) { if (value === undefined) delete globalThis[k]; else globalThis[k] = value; } }
}
test('#14352: a previous world\'s slow TLX read cannot starve the next pick\'s warm presents', () => tlxPicker(async ({ logs, gfx, reads, settleRead }) => {
  gfx.present(); // monaco's late (lit) warm pair, after its own receipt completed: a read is in flight
  assert.equal(reads.length, 1);
  installPickerReceipt('monza');
  logs.push({ id: 1, msg: 'build done monza total=1' });
  gfx.present();
  logs.push({ id: 2, msg: 'menu warm drawn monza' });
  gfx.present(); // the picker is paused after this one: nothing else would ever submit
  assert.equal(reads.length, 2, 'the new world submitted exactly one read');
  let status = pickerReceiptStatus('monza');
  assert.equal(status.target, 2);
  assert.equal(status.voidedRead.submittedGen, 1);
  await settleRead(0);
  status = pickerReceiptStatus('monza');
  assert.equal(status.ok, false, 'the voided read never counts as this world');
  await settleRead(1);
  status = pickerReceiptStatus('monza');
  assert.equal(status.error, null);
  assert.equal(status.ok, true);
}));
test('#14352: the same build\'s own read is never voided, and a build with no stale read voids nothing', () => tlxPicker(async ({ logs, gfx, reads, settleRead }) => {
  installPickerReceipt('monza');
  logs.push({ id: 1, msg: 'build done monza total=1' });
  gfx.present();
  logs.push({ id: 2, msg: 'menu warm drawn monza' });
  gfx.present(); gfx.present();
  assert.equal(reads.length, 1, 'back-pressure still holds inside one build');
  assert.equal(pickerReceiptStatus('monza').voidedRead, null);
  await settleRead(0);
  assert.equal(pickerReceiptStatus('monza').ok, true);
}));
test('#14352: a starved receipt names the read that held it', () => pickerControl(({ logs, state, gfx }) => {
  gfx.present = () => {}; state.pending = false;
  installPickerReceipt('monza');
  logs.push({ id: 3, msg: 'build done monza new' }, { id: 4, msg: 'menu warm drawn monza' });
  gfx.present();
  state.pending = true;
  window.__pickerPresentation.awaitSince -= window.__pickerPresentation.awaitMs + 1;
  assert.equal(pickerReceiptStatus('monza').error, 'final warm present has no proven submission; presentation incomplete '
    + '(none within 15000 ms); soft read pending=true submitted=10 shown=9');
}));

test("robust post-warm slope outvotes one odd reading but still catches the H12 leak", () => {
  const ser = (heaps) => heaps.map((heapMB, i) => ({ cycle: i + 1, heapMB }));
  // Pages #4577: cycle 5 dipped, cycle 6 back on the plateau (pair = +14.3), two confirming cycles flat.
  assert.ok(robustHeapSlope(ser([148.2, 145.7, 148.1, 148.1, 134.9, 149.2, 149.0, 149.1])).slope <= HEAP_SLOPE_HARD_MB);
  // PR #4316: flat, then a one-time step at cycle 6 (+15.5), plateau after.
  assert.ok(robustHeapSlope(ser([143.8, 145, 146, 146.5, 146.9, 162.4, 162.3, 162.5])).slope <= HEAP_SLOPE_HARD_MB);
  // H12: ~12 MiB every cycle must stay over the bound with the same readings count.
  const leak = robustHeapSlope(ser([100, 112, 124, 136, 148, 160, 172, 184]));
  assert.ok(leak.slope > HEAP_SLOPE_HARD_MB, `leak slope ${leak.slope}`);
  // ...also with noise on each reading.
  assert.ok(robustHeapSlope(ser([100, 112, 124, 136, 141, 163, 170, 186])).slope > HEAP_SLOPE_HARD_MB);
  assert.equal(robustHeapSlope(ser([100, 101, 102, 103])).slope, null);
});

// #4778: wrapper-object growth between the last two cycles.
test("wrapperGrowth flags a GPU class that grew and ignores a flat pair", async () => {
  const { wrapperGrowth } = await import("../helpers/race-cycle-memory.mjs");
  const row = (cycle, bundles, nodes) => ({ cycle, wrappers: { GPURenderBundle: bundles, GPUBuffer: 10 }, dom: { nodes } });
  assert.equal(wrapperGrowth([row(5, 100, 1000), row(6, 100, 1010)], 6).ok, true);
  const bad = wrapperGrowth([row(5, 100, 1000), row(6, 181, 1000)], 6);
  assert.equal(bad.ok, false);
  assert.match(bad.issues[0], /GPURenderBundle 100 → 181 \(\+81\)/);
  assert.equal(wrapperGrowth([row(6, 1, 1)], 6).ok, false);
});

// #4778: `system / Context` closure scopes are gated at +5 % between post-warm cycles.
test("wrapperGrowth gates system / Context scopes at +5 % and countSnapshotClass counts by name", async () => {
  const { wrapperGrowth, countSnapshotClass } = await import("../helpers/race-cycle-memory.mjs");
  const row = (cycle, contexts) => ({ cycle, wrappers: {}, dom: null, contexts });
  assert.equal(wrapperGrowth([row(5, 10000), row(6, 10400)], 6).ok, true);
  assert.equal(wrapperGrowth([row(5, 10000), row(6, 9000)], 6).ok, true);
  const bad = wrapperGrowth([row(5, 10000), row(6, 10700)], 6);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.issues.map((i) => i.startsWith("system / Context 10000 → 10700")), [true]);
  assert.equal(wrapperGrowth([row(5, null), row(6, 10700)], 6).ok, true, "an unavailable count is not a gate");
  const snap = { snapshot: { meta: { node_fields: ["type", "name", "id"] } }, strings: ["", "system / Context", "x"],
    nodes: [3, 1, 1, 3, 2, 2, 3, 1, 3] };
  assert.equal(countSnapshotClass(snap, "system / Context"), 2);
});

// #4778: a census that cannot see a channel says so; a zero context count is blind, not a reading.
test("contextCensus reads 0 as blind and names the context-like classes it did see", async () => {
  const { contextCensus } = await import("../helpers/race-cycle-memory.mjs");
  const snap = (names) => ({ snapshot: { meta: { node_fields: ["type", "name"] } }, strings: ["", ...names], nodes: names.flatMap((_, i) => [3, i + 1]) });
  assert.deepEqual(contextCensus(snap(["system / Context", "x", "system / Context"])), { count: 2, blind: null });
  // Chrome's V8 names each context by its scope site (PR #5189 CI): those count; a different class does not.
  assert.deepEqual(contextCensus(snap(["system / Context / scope @126171", "system / Context / scope @9", "system / Contextual"])), { count: 2, blind: null });
  const z = contextCensus(snap(["system / NativeContext", "x", "system / NativeContext"]));
  assert.equal(z.count, null);
  assert.match(z.blind, /^0 "system \/ Context" nodes in 3/);
  assert.deepEqual(z.names, { "system / NativeContext": 2 });
});

test("censusBlindness lists every channel the wrapper census could not see", async () => {
  const { censusBlindness } = await import("../helpers/race-cycle-memory.mjs");
  const seen = { cycle: 1, wrappers: { GPUBuffer: 3 }, contexts: 900, dom: { nodes: 1 } };
  assert.deepEqual(censusBlindness([seen], "webgpu"), []);
  assert.deepEqual(censusBlindness([], "webgpu"), ["no wrapper readings"]);
  const b = censusBlindness([{ cycle: 2, wrappers: { GPUBuffer: null }, contexts: null, contextsBlind: "snap failed", dom: null }], "webgpu");
  assert.equal(b.length, 3);
  assert.match(b[0], /WebGPU api observed but wrapper counts are null/);
  assert.match(b[2], /system \/ Context blind at cycle 2: snap failed/);
  assert.match(censusBlindness([{ ...seen, wrappers: { GPUBuffer: null } }], "webgl2")[0], /api webgl2/);
});

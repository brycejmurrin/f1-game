/* #15635 rows M4, M8, M9, M13, M14: a phone speed reading says what produced it. The frames reply carries scale, tier
   and render mode; an active ?lab= flag is named; a leg that fell back is not printed under the planned renderer; a
   long recording pages; the link panel offers no stale issue number. VM with fakes, no browser. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { ROOT, read } from "../helpers/root.mjs";

const plain = (v) => JSON.parse(JSON.stringify(v));

function bridge({ search = "", extra = {}, apex = {} } = {}) {
  const ctx = vm.createContext({
    window: { __apex: apex, devicePixelRatio: 3, innerWidth: 852, innerHeight: 393 },
    location: { search, href: "https://brycejmurrin.github.io/f1-game/" + search, reload() {} },
    navigator: { userAgent: "test" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    performance: { now: () => 0 }, setTimeout: () => 0, clearTimeout() {}, Log: { info() {} }, ...extra,
  });
  loadDom(ctx);
  ensureM4(ctx);
  for (const f of ["js/agent/bridge-link.js", "js/agent/apex-bridge.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  return vm.runInContext("ApexBridge", ctx);
}

function summary() {
  const ctx = vm.createContext({ performance: { now: () => 0 } });
  for (const f of ["js/perf/spans.js", "js/perf/bench-summary.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  return vm.runInContext("BenchSummary", ctx);
}

test("M4: the frames reply carries scale and tier at both ends, the render mode and the drawn count", async () => {
  let t = 0, scale = 1, tier = 0, drawn = 100;
  const api = bridge({
    search: "?lab=dpr2",
    apex: { info: () => ({ state: "race" }), renderScale: () => ({ scale, tier }) },
    extra: {
      RenderRate: { state: () => ({ mode: "30", tier: 30, active: true, drawn }) },
      requestAnimationFrame: (cb) => setImmediate(() => { t += 20; drawn += 0.5; scale = 0.75; tier = 2; cb(t); }),
    },
  });
  const v = plain((await api.handle({ cmd: "frames", args: { seconds: 1 } })).value);
  assert.equal(v.fps, 50, "the rAF rate, as before");
  assert.deepEqual([v.start.scale, v.start.tier, v.end.scale, v.end.tier], [1, 0, 0.75, 2]);
  assert.deepEqual(v.renderRate, { mode: "30", tier: 30, active: true, changed: false });
  assert.ok(v.drawn >= 25 && v.drawn <= 26, "about half the callbacks drew: " + v.drawn);
  assert.deepEqual(v.labs, ["dpr2"]);
});

test("M4: a hidden page still names its state, and a build without RenderRate or a restarted count reads null", async () => {
  const hidden = { hidden: true, addEventListener() {}, removeEventListener() {} };
  const none = plain((await bridge({ extra: { document: hidden } }).handle({ cmd: "frames", args: { seconds: 1 } })).value);
  assert.equal(none.timedOut, true);
  assert.deepEqual([none.drawn, none.renderRate, none.start.scale], [null, null, null]);
  let reads = 0;
  const RenderRate = { state: () => ({ mode: reads++ ? "45" : "auto", tier: 60, active: false, drawn: reads > 1 ? 3 : 900 }) };
  const reset = plain((await bridge({ extra: { document: hidden, RenderRate } }).handle({ cmd: "frames", args: { seconds: 1 } })).value);
  assert.equal(reset.drawn, null);
  assert.equal(reset.renderRate.changed, true);
});

test("M8: facts name the active lab flags; text the code does not know is never posted", () => {
  const labs = (search) => plain(bridge({ search }).facts().labs);
  assert.deepEqual(labs("?apex=1"), []);
  assert.deepEqual(labs("?apex=1&lab=postSubmit,dpr2"), ["postSubmit", "dpr2"]);
  assert.deepEqual(labs("?lab=tlxLite%2CfxaaSub40"), ["tlxLite", "fxaaSub40"]);
  assert.deepEqual(labs("?lab=dpr2,my-secret,<b>"), ["dpr2", "unlisted"]);
  assert.deepEqual(labs("?lab=%zz"), ["unlisted"], "a bad escape does not throw");
});

test("M8: every lab flag js/ reads is one the bridge can name", () => {
  const names = new Set();
  for (const f of fs.readdirSync(path.join(ROOT, "js"), { recursive: true })) {
    if (!f.endsWith(".js")) continue;
    for (const line of read("js/" + f).split("\n")) {
      for (const m of line.matchAll(/labOn\("([A-Za-z0-9]+)"\)|\blabs\.includes\("([A-Za-z0-9]+)"\)|\.trim\(\) === "([A-Za-z][A-Za-z0-9]+)"/g)) names.add(m[1] || m[2] || m[3]);
      if (/get\("lab"\)/.test(line)) for (const m of line.matchAll(/includes\("([A-Za-z0-9]+)"\)/g)) names.add(m[1]);
    }
  }
  assert.ok(names.size >= 15, "the scan still finds the flags: " + names.size);
  assert.deepEqual(plain(bridge({ search: "?lab=" + [...names].join(",") }).facts().labs), [...names]);
});

test("M9: a leg is named after the renderer that drew it", () => {
  const S = summary();
  const lap = (o) => ({ kind: "lap", path: "webgpu", label: "Lap WEBGPU", state: "done", backend: "three", steps: [{ p50: 17 }], ...o });
  assert.equal(S.legLabel(lap({ api: "webgpu" })), "Lap WEBGPU");
  assert.equal(S.legLabel(lap({ api: "webgl2", rendererMismatch: true })), "Lap WEBGL2 (planned WEBGPU)");
  assert.equal(S.legLabel(lap({ api: null, state: "pending" })), "Lap WEBGPU", "nothing drew yet");
  assert.equal(S.legLabel({ label: "Monza dry", path: null, backend: "webgl2", api: "webgl2", fallbackWhy: "device lost" }), "Monza dry (ran GLX/WEBGL2)");
  assert.equal(S.legLabel(lap({ path: "webgl2", label: "Lap WEBGL2", api: "webgl2", backend: "webgl2", rendererMismatch: true })), "Lap WEBGL2 (ran GLX/WEBGL2)");
  const rows = plain(S.scenes([lap({ api: "webgl2" }), lap({ api: "webgl2", state: "failed", reason: "hidden" })]));
  assert.deepEqual(rows.map((r) => r.label), ["Lap WEBGL2 (planned WEBGPU)", "Lap WEBGL2 (planned WEBGPU)"]);
});

test("M9: bench status names the renderer that drew", async () => {
  const plan = { test: "quick", state: "complete", legs: [{ label: "Lap WEBGPU", path: "webgpu", api: "webgl2", state: "done" }] };
  const api = bridge({ search: "?lab=dpr3", extra: { BenchSummary: summary(), BenchRun: { KEY: "k", TESTS: [] },
    localStorage: { getItem: (k) => (k === "k" ? JSON.stringify(plan) : null), setItem() {}, removeItem() {} } } });
  assert.equal((await api.handle({ cmd: "bench", args: { op: "status" } })).value.legs[0].label, "Lap WEBGL2 (planned WEBGPU)");
  assert.deepEqual(plain((await api.handle({ cmd: "bench", args: { op: "result" } })).value.pageLabs), ["dpr3"]);
});

test("a bench result posts each leg's build and known switches, and a COMPARE run's samples whole enough to compare (#16430)", async () => {
  const leg = (i) => ({ kind: "race", label: "Sample " + i, state: "done", api: "webgpu", backend: "three", track: "monza", capture: { logs: ["x".repeat(9000)] },
    made: { sha: "a", labs: ["dpr2", "mysecret"], preset: "high", field: 22 }, steps: [{ id: "race", frames: 1800, fps: 60, missedPerMin: 0, spans: { frame: { mean: 8 } }, cap: { heap: 1 } }] });
  const plan = { test: "compare", state: "complete", mixed: ["sha"], facts: {}, legs: [1, 2, 3, 4, 5, 6, 7].map(leg) };
  const api = bridge({ extra: { BenchSummary: summary(), BenchRun: { KEY: "k", TESTS: [] }, localStorage: { getItem: (k) => (k === "k" ? JSON.stringify(plan) : null), setItem() {}, removeItem() {} } } });
  const ask = async (args) => plain((await api.handle({ cmd: "bench", args })).value);
  const r = await ask({ op: "result" });
  assert.deepEqual([r.mixed, r.made[0].labs, r.legs.length], [["sha"], ["dpr2", "unlisted"], 7]);
  assert.deepEqual([r.legs[6].steps[0].spans.frame.mean, r.legs[6].capture, r.legs[6].steps[0].cap], [8, undefined, undefined]);
  assert.deepEqual((await ask({ op: "leg", i: 0 })).made.labs, ["dpr2", "unlisted"], "a stored name the code does not know is not posted");
});

test("M13: a long recording pages and joins back whole; a short one is the plain string", async () => {
  let text = JSON.stringify({ samples: [1, 2] });
  const api = bridge({ extra: { PhoneRecorder: { json: () => text, isOn: () => false } } });
  const ask = (args) => api.handle({ cmd: "recorder", args: { op: "json", ...args } });
  assert.equal((await ask({ page: 1 })).ok, false, "no page 0 yet");
  assert.equal((await ask({})).value, text);

  // Quotes and backslashes only: the worst growth when the page is written into the reply.
  const long = text = JSON.stringify({ samples: Array.from({ length: 9000 }, (_, i) => ({ i, note: '"\\"' })) });
  const first = await ask({});
  assert.equal(first.truncated, undefined);
  assert.equal(first.value.chars, long.length);
  text = "a later recording";   // the run goes on: later pages still come from page 0's text
  const parts = [first.value.text];
  for (let n = 1; n < first.value.pages; n++) {
    const r = await ask({ page: n });
    assert.ok(r.value, "page " + n + " fits: " + r.truncated);
    assert.ok(JSON.stringify(r).length < 65000);
    parts.push(r.value.text);
  }
  assert.ok(parts.length > 2);
  assert.equal(parts.join(""), long);
  for (const page of [first.value.pages, -1, 1.5, "x"]) assert.equal((await ask({ page })).ok, false, String(page));
  assert.equal((await api.handle({ cmd: "recorder", args: { op: "isOn" } })).value, false);
});

// The least DOM the panel builds on: every node records its children, listeners and fields.
function panelDom() {
  const made = [];
  const node = () => {
    const n = { style: {}, value: "", setAttribute() {}, addEventListener() {}, append() {}, appendChild() {}, showModal() {}, contains: () => false };
    made.push(n);
    return n;
  };
  return { made, document: { body: node(), createElement: node, getElementById: () => null, addEventListener() {} } };
}

test("M14: the link panel pre-fills only the address's own issue", () => {
  const prefill = (search) => {
    const { made, document } = panelDom();
    const ctx = vm.createContext({ document, location: { search }, localStorage: { getItem: () => null },
      window: { addEventListener() {} }, setInterval: () => 0, clearInterval() {}, URLSearchParams });
    vm.runInContext(read("js/agent/bridge-link.js"), ctx, { filename: absSrc("js/agent/bridge-link.js") });
    assert.equal(vm.runInContext("BridgeLink", ctx).open({}), true);
    return made.find((n) => n.id === "bridge-link-issue").value;
  };
  assert.equal(prefill(""), "", "no fixed issue to go stale");
  assert.equal(prefill("?apex=1&bridge=42"), "42");
});

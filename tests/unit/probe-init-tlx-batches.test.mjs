// #8420: on a software adapter TLX/WebGPU skips every TrackGraph prop batch (skipBatches), so a track-session look
// check showed every grandstandEx stand as a bare slab and was filed as a renderer defect. installProbeInit's
// tlxBatches option puts the batches back through apex26.tlxForceHw=batches (track-session asks for it; shot.mjs and
// apex-capture.mjs since #8472), and a
// session that still skips them says so loudly (skipBatchesWarning).
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { installProbeInit } from "../../tools/shot/probe-page.mjs";
import { skipBatchesWarning, summarizeCaptureFallbacks } from "../../tools/shot/capture-fallbacks.mjs";

// Run the init script installProbeInit registers against a stub localStorage; returns the store.
async function initStore(opts, seed = {}) {
  let fn = null, arg = null;
  await installProbeInit({ addInitScript: async (f, a) => { fn = f; arg = a; } }, opts);
  const store = { ...seed };
  const ctx = {
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    sessionStorage: { setItem() {} },
    window: { matchMedia: () => ({}), addEventListener() {} },
  };
  vm.runInNewContext(`(${fn.toString()})(${JSON.stringify(arg)})`, ctx);
  return store;
}

test("tlxBatches on TLX adds batches to apex26.tlxForceHw", async () => {
  const s = await initStore({ backend: "three", tlxForceGL: false, tlxBatches: true });
  assert.equal(s["apex26.gfxBackend"], "three");
  assert.equal(s["apex26.tlxForceHw"], "batches");
});

test("tlxBatches merges into an existing tlxForceHw list and never duplicates or narrows it", async () => {
  assert.equal((await initStore({ backend: "three", tlxBatches: true }, { "apex26.tlxForceHw": "env" }))["apex26.tlxForceHw"], "env,batches");
  assert.equal((await initStore({ backend: "three", tlxBatches: true }, { "apex26.tlxForceHw": "batches,sky" }))["apex26.tlxForceHw"], "batches,sky");
  assert.equal((await initStore({ backend: "three", tlxBatches: true }, { "apex26.tlxForceHw": "all" }))["apex26.tlxForceHw"], "all");
});

test("without tlxBatches, or off TLX, tlxForceHw is untouched (every other caller keeps its behaviour)", async () => {
  assert.equal((await initStore({ backend: "three", tlxForceGL: false }))["apex26.tlxForceHw"], undefined);
  assert.equal((await initStore({ backend: "webgl2", tlxBatches: true }))["apex26.tlxForceHw"], undefined);
  assert.equal((await initStore({ backend: "webgpu", tlxBatches: true }))["apex26.tlxForceHw"], undefined);
});

test("skipBatchesWarning speaks only when the batches were skipped", () => {
  const on = skipBatchesWarning(summarizeCaptureFallbacks({ tlx: true, skipBatches: true }));
  assert.ok(on && on.startsWith("WARNING: skipBatches is true"), on);
  assert.equal(skipBatchesWarning(summarizeCaptureFallbacks({ tlx: true, skipBatches: false })), null);
  assert.equal(skipBatchesWarning(summarizeCaptureFallbacks({ tlx: false })), null);
});

// #8472: shot.mjs and apex-capture.mjs take the same TLX capture path as track-session, so every installProbeInit
// call in them must ask for the batches, and shot.mjs prints skipBatchesWarning beside its fallback line. Both are
// browser scripts (shot.mjs runs on import), so this pins the call arguments in the source, not by running them.
const CALLERS = ["tools/shot/shot.mjs", "tools/shot/apex-capture.mjs", "tools/shot/track-session.mjs"];
function probeInitCalls(src) {
  const calls = [];
  for (let i = src.indexOf("installProbeInit(page,"); i >= 0; i = src.indexOf("installProbeInit(page,", i + 1)) {
    calls.push(src.slice(i, src.indexOf("});", i) + 3));
  }
  return calls;
}
for (const file of CALLERS) {
  test(`${file}: every installProbeInit call passes tlxBatches: true`, () => {
    const calls = probeInitCalls(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"));
    assert.ok(calls.length > 0, `${file} no longer calls installProbeInit(page, …); move this pin`);
    for (const call of calls) assert.match(call, /tlxBatches:\s*true/, `${file}: ${call}`);
  });
}

test("shot.mjs prints skipBatchesWarning on the summary reportCaptureFallbacks returned", () => {
  const src = readFileSync(new URL("../../tools/shot/shot.mjs", import.meta.url), "utf8");
  assert.match(src, /const fallbacks = await reportCaptureFallbacks\(/);
  assert.match(src, /skipBatchesWarning\(fallbacks\)/);
});

// alloc-per-call.mjs — JS heap bytes one call of a hot function allocates, measured, for a pinned per-step test.
//
// The census (tools/perf/vm-alloc-census.mjs) measures a whole race frame; this measures ONE function in
// isolation, so a fix gets a test that fails before it and passes after. A child
// `node --expose-gc --max-semi-space-size=64 --no-concurrent-recompilation` (room for small allocations; the
// flags cannot leak into the runner) evaluates `setup` (a JS source whose completion value is the function to
// call), warms it WARM times so the JIT has tiered, gc()s twice, then reads used_heap_size around N calls.
//
// Same answer on a busy machine (#15986): V8 optimises on a background thread, and when that thread is starved
// the window opens on unoptimised code, which allocates (31 B a call for code that allocates none) and brings a
// collection. --no-concurrent-recompilation compiles on the main thread, so WARM calls tier it at any load.
// A window with a collection inside has no usable reading: it is thrown away and measured again, up to WINDOWS
// times. The FIRST clean window is the answer, not the lowest: a list that grows on every call reallocates only
// now and then, and the lowest window would hide it. No clean window: gcInside is true and the caller must fail.
//
//   const r = allocPerCall(`(() => { const w = make(); return () => w.tick(); })()`, { prelude: [file] });
//   r.bytesPerCall   // floor(heap delta / N)
// The child is a CJS vm: it cannot load three's ESM bundle. The TLX draw census (#16441) lives in
// tools/perf/vm-alloc-census.mjs measureTlxDraw, which boots the fake-GPU rig in its own --expose-gc child.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const CHILD = String.raw`
const v8 = require("node:v8"), vm = require("node:vm"), fs = require("node:fs");
const { performance, PerformanceObserver } = require("node:perf_hooks");
const a = JSON.parse(process.argv[1]);
const gcs = []; const obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) gcs.push(e); }); obs.observe({ entryTypes: ["gc"] });
const ctx = vm.createContext({ Log: { info() {}, warn() {}, error() {}, debug() {} }, console });
for (const f of a.prelude) vm.runInContext(fs.readFileSync(f, "utf8"), ctx, { filename: f });
const fn = vm.runInContext(a.setup, ctx);
// Warm the same call and loop sites that the measurement will exercise.
function run(n) { for (let i = 0; i < n; i++) fn(i); }
run(a.warm);
const used = () => v8.getHeapStatistics().used_heap_size;
function measure(left) {
  gcs.length = 0;
  global.gc(); global.gc();
  used();  // Prime heap-statistics bookkeeping after collection, outside the baseline.
  const start = performance.now();
  const b0 = used();
  run(a.n);
  const b1 = used();
  const end = performance.now();
  // Node queues native GC entries after this synchronous turn. Drain entries
  // still pending delivery as well as those the observer already received.
  setImmediate(() => {
    gcs.push(...obs.takeRecords());
    const gcInside = gcs.some(e => e.startTime < end && e.startTime + e.duration > start);
    if (gcInside && left > 1) return measure(left - 1);
    obs.disconnect();
    process.stdout.write("\n" + JSON.stringify({ delta: b1 - b0, gcInside, windows: a.windows - left + 1 }) + "\n");
  });
}
measure(a.windows);
`;

const WINDOWS = 5;

/** Measure bytes per call of the function `setup` evaluates to. `prelude`: absolute paths of IIFE files to load first.
 *  `gcInside`: true when all WINDOWS windows had a collection inside, so `bytes` is void. `windows`: how many were measured. */
export function allocPerCall(setup, { prelude = [], warm = 20000, n = 20000 } = {}) {
  for (const f of prelude) readFileSync(f);   // fail here, not in the child, on a bad path
  const r = spawnSync(process.execPath, ["--expose-gc", "--max-semi-space-size=64", "--no-concurrent-recompilation", "-e", CHILD,
    JSON.stringify({ setup, prelude, warm, n, windows: WINDOWS })],
    { encoding: "utf8", timeout: 120000 });
  const line = String(r.stdout || "").trim().split("\n").pop();
  if (r.status !== 0 || !line || !line.startsWith("{")) throw new Error(`alloc-per-call child failed (${r.status}):\n${String(r.stderr || "").slice(-2000)}`);
  const { delta, gcInside, windows } = JSON.parse(line);
  return { bytes: delta, bytesPerCall: Math.floor(Math.max(0, delta) / n), gcInside, windows };
}

/** Setup-source prefix for audio cases: a Web Audio stub (`ctx`) whose params allocate nothing per aim, and
 *  GameAudioSignal re-bound to a copy whose `aim` keeps its opts reachable (`_aimOpts`). Inlined into a small
 *  harness, V8 escape-analyses an opts literal away; in the game the frame is too big to inline, so the
 *  literal is real garbage. Keeping it reachable measures the game's case, not the harness's. */
export const AUDIO_STUB_SRC = `
  const _aim = GameAudioSignal.aim; let _aimOpts = null;
  GameAudioSignal = Object.assign({}, GameAudioSignal, { aim(p, tg, t, tau, o) { _aimOpts = o; return _aim(p, tg, t, tau, o); } });
  const param = (v) => ({ value: v, setTargetAtTime(x) { this.value = x; }, setValueAtTime(x) { this.value = x; },
    linearRampToValueAtTime(x) { this.value = x; }, exponentialRampToValueAtTime(x) { this.value = x; }, cancelScheduledValues() {}, cancelAndHoldAtTime() {} });
  const node = () => ({ connect(t) { return t; }, disconnect() {}, start() {}, stop() {}, type: "", loop: false, buffer: null,
    gain: param(1), frequency: param(440), Q: param(1), playbackRate: param(1), pan: param(0) });
  const ctx = { currentTime: 0, state: "running", sampleRate: 8000, destination: node(),
    createBuffer: (ch, len, sr) => ({ getChannelData: () => new Float32Array(len), sampleRate: sr, length: len, numberOfChannels: ch, duration: len / sr }),
    createBufferSource: node, createBiquadFilter: node, createGain: node, createStereoPanner: node };`;

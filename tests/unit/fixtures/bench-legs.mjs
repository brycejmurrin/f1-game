// BENCHMARK legs as a results file records them: the input of the BenchSummary characterization test (bench-run.test.mjs).
const phase = (id, p50, p95, fps, links, pipes) => ({ id, p50, p95, fps, links, pipes });
const gpuLeg = (api, path, base, extra) => Object.assign({ kind: "gpu", path, api, state: "done", label: "GPU TEST",
  gpuTest: { phases: [phase("default", base, base * 1.8, 1000 / base, 1, 2), phase("s50", base - 3, base * 1.5, 1000 / (base - 3), 0, 1),
    phase("s100", base + 5, base * 2.1, 1000 / (base + 5))],
    fill: { msPerFullFrame: base / 3 }, mirrorMs: base / 10, gpuTimer: { supported: api === "webgpu" } },
  entry: { cold: { buildMs: 3000 + base * 10, goMs: 9000 }, warm: { buildMs: 800 + base } } }, extra);
export const LEGS = [
  gpuLeg("webgpu", "webgpu", 17.25), gpuLeg("webgl2", "webgl2", 20.5), gpuLeg("webgl2", "webgl2", 22.75),
  gpuLeg("webgpu", "webgpu", 19.5, { entry: { cold: { goMs: 7000 } } }), gpuLeg("webgl2", "webgpu", 31),
  gpuLeg(null, null, 18), { path: "webgpu", state: "reloaded", reason: "the page reloaded during this leg" },
  gpuLeg("webgpu", "webgpu", 99, { state: "failed" }), null,
  { kind: "race", label: "Monza dry", state: "done", entry: { cold: { goMs: 5100 } },
    steps: [{ id: "race", p50: 16.6, p95: 24, p99: 31, fps: 59.5, n33: 2, n50: 0, links: 0, pipes: 1 }] },
  { kind: "race", label: "Spa rain", state: "failed", reason: "race could not start" },
  { kind: "lap", label: "Lap WEBGPU", state: "done", entry: { cold: { buildMs: 4100, goMs: 9100 } },
    steps: [{ id: "lap", p50: 17, p95: 26, p99: 40, fps: 58, n33: 4, n50: 1, links: 1, pipes: 2, lapS: 84.2 }] },
  { kind: "garage", label: "Garage", state: "done", steps: [{ id: "tabs", p50: 8, p95: 12, fps: 120 }, { id: "spin", p50: 9, p95: 14, fps: 110 }] },
  { kind: "livery", label: "Livery", state: "done", steps: [{ id: "finish", p50: 10, p95: 15, editMs: 42 }],
    mem: { growth: { textures: 2, geometries: 0, sticky: -1, texMB: 1.25 } } },
  { kind: "livery", label: "Livery", state: "running" },
];
export const FRAMES = [[16, 17, 34, 40, 51, 16, 16, 16, 16, 16], [], [33.4, 33.5, 50, 50.01], [100]];
export const COUNTERS = [[{ textures: 40, geometries: 70, texMB: 12.5, flapSets: null }, { textures: 40, geometries: 72, texMB: 12.25, flapSets: 2, extra: 1 }],
  [null, { textures: 1 }], [{ a: 1 }, null], [{ a: NaN, b: 2 }, { a: 3, b: Infinity }]];
// GRAPHICS CHECK results: mirror off wins in both scenes (the advice names it).
export function graphicsResults(plan) {
  return plan.legs.map((l) => ({ ...l, state: "done", api: "webgpu", steps: [{ frames: 900, p95: { base: 30, mirror: 20, resolution: 26 }[l.variant],
    tier: 2, scale: l.variant === "resolution" ? 0.75 : 1, mirror: l.variant !== "mirror" }] }));
}

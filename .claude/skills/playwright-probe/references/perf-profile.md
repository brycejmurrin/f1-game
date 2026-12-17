# CPU profiling — headless Playwright + CDP

**Start with `tools/perf/profile.mjs`** — one CLI for `--mode spans|cpu|hitch|trace|step`, with `--repeat N`
(noise floor: a delta inside the spread is noise, under 3 repeats every verdict is "unproven") and
`--base <git-ref>` (A/B on an ephemeral worktree). Flags: its header or `--help`.

```sh
node tools/perf/profile.mjs singapore --mode spans --repeat 3              # per-subsystem p50/p95/p99
node tools/perf/profile.mjs singapore --mode step --repeat 3 --base HEAD   # physics/AI step alone, A/B
```

The raw V8 `.cpuprofile` below is the `--mode cpu` leg (`profile.mjs` wraps it); use it directly
when you need the file. Writes `scratch/profiles/<track>-<mode>.cpuprofile`.

```sh
node tools/shot/profile-gameloop.mjs [track] [physics|render]
node tools/shot/profile-gameloop.mjs singapore render   # rAF + WebGL draw (~10 s)
node tools/shot/profile-gameloop.mjs vegas physics      # __apex.step() loop (default)
```

The tool prints a self-time table itself; `getError/finish/readPixels`
are split out as "GPU sync" (SwiftShader draining queued GL work, not a JS
cost) and the JS percentages are normalised without them.

- **`physics`** (default): a synchronous `__apex.step()` loop — uncapped physics, no compositor.
- **`render`**: `recordVideo`-ticked rAF with throttle on — includes WebGL upload.

The tool does **not** call `setTimeOfDay`. Night-default circuits still build
floodlights; forced night on a day track needs a one-off `page.evaluate`.
CPU charts cannot see fill-bound work — `__apex.gpuTimer(true)` then
`__apex.gpuTimer().ms` (Chrome/Android; `-1` under SwiftShader).

Open the `.cpuprofile` in Chrome DevTools → Performance → Load profile.
Flame-chart symbols, GC folklore (light-upload is pooled — do not re-blame it),
and cost-center order are below. Live GC-jitter tracing in a running page is
`performance_start_trace` via **mcp-probe** (chrome-devtools MCP).

## Reading a game-loop flame chart

Open `scratch/profiles/<track>-<mode>.cpuprofile` in Chrome DevTools →
**Performance** → **Load profile**.

| Function | What it means |
|---|---|
| `updateCar` | Per-car physics tick — hot if AI count is high |
| `buildTrackLights` | Light culling each frame — should be < 0.5 ms |
| `begin` / `gl.uniform*` | Shader uniform upload — flag if > 2 ms |
| `(garbage collector)` | GC jitter — look for `Minor GC` during night races |
| `buildRoad` / `buildProps` | Track mesh build — runs once on load, not per-frame |

### Interpreting GC spikes on night tracks

The light-upload path was a known GC source but is **fixed**: `js/render/glx/glx.js`
allocates its per-lamp uniform scratch (one interleaved `_luL` Float32Array,
16 floats per light) **once at module scope** and writes into it each frame, and
`js/lighting/frame-lights.js`'s per-frame selection buffers (`_tlSel`, `_gHeap`, …) are pooled objects reused in place. **Don't blame "per-frame
`new Float32Array` in light upload" from memory — that folklore predates the
pooling fix.** If `Minor GC` still shows up on Vegas/Singapore, profile fresh
and find the actual allocator.

Current cost centers, in rough order of likely impact:

| Cost center | Where | What to look for |
|---|---|---|
| Shadow pass | `js/render/glx/shadow.js` (`GLXShadow`) | Static sun map + dynamic car/lamp maps — flag if the shadow FBO is a large slice |
| Uniform upload | `js/render/glx/glx.js` `gl.uniform*` | Flag if `> 2 ms`; check `numLights` isn't maxed |
| Particles | `js/fx/particles.js` | Pooled typed arrays sized to `MAX` — profile the update/pack loop, not allocation |
| `appendCarTailLights` selection | `js/lighting/frame-lights.js` (insertion into `_tlSel`, the nearest five, :82-87; `_byDistAsc` sorts only the `_rankSet` heap, :553) | CPU time scaling with nearby-car count in `tailRange`, not GC |
| `(garbage collector)` | anywhere | Bottom-up view for the *actual* allocation site — don't reattach it to light upload |

Check `GLX.hdrMode()` returns `true` (RGBA16F FBO). RGBA8 fallback does extra
copies.

### Legacy inline harness

Prefer `tools/perf/profile.mjs` (or `node tools/shot/profile-gameloop.mjs` for a raw profile). Hand-roll only for custom staging
(`setTimeOfDay("night")` before `Profiler.start`, a specific car count). Pattern:
free port → static server → Chromium + SwiftShader → CDP
`Profiler.enable/start/stop` → write JSON to `scratch/profiles/`.

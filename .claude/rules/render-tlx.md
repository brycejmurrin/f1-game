---
paths:
  - "js/render/three/**"
---

# TLX (three.js / TSL) — loads with js/render/three/

- Default when `apex26.gfxBackend` is unset; also selected explicitly with
  `apex26.gfxBackend=three`. Probes and tests pin three's WebGL2 path with
  `apex26.tlxForceGL=1` — three's WebGPU path dies under SwiftShader
  (`mappedAtCreation`); use `--tlx-webgpu` only on purpose.
- Canvas alpha must be opaque for correct compositing (the transparent-cars
  class of defect).
- Gate: `node tools/gfx/gfx-probe.mjs --backend three --tlx-webgpu --lavapipe montreal`,
  then the same with `--ls apex26.tlxForceHw=env` (and `sky`/`batches`/
  `chunked`/`shadow` when touched) — `gpuErrors` 0 in every run. Then request
  `gpu-census.yml` on `macos-latest` (push an edit of
  `.github/gpu-census-request.json`; a worker cannot dispatch it) and read its
  Verdict step: a software probe is not evidence about a player's machine (two
  shipped defects were invisible to every software test).
  One census run per branch — a second queues, a third replaces it; request A/B
  arms sequentially. When a gfx spec or its
  launch config changed, `renderer_macos` must run: a ready PR whose diff selects
  `renderer` runs it; a draft asks with `needs-orchestrator`. Both routes: skill
  `renderer-debug` `references/phone-reports.md` §Requesting the census.
- For a hardware screenshot, run `node tools/gfx/gfx-probe.mjs --backend three
  --tlx-webgpu --hardware <track>`. This selects full Chromium, avoids
  software-adapter pins and refuses to proceed unless WebGPU reports an
  identifiable, non-fallback hardware adapter. It still needs a host/runner
  that exposes a physical GPU. The default software probe remains unchanged.
- Never compare the census's two TLX legs on frames, FPS or luma without
  reading the `path:` row. The WebGPU leg pins `tlxForceGL=0` and `tlx.js`
  soft-blits (GPU readback + `putImageData` every frame) whenever
  `!forceWebGL && (_softAdapter || _headless || cap==="1")`; the WebGL2 leg
  pins `"1"` and short-circuits that off. `headless=true` prints on both and
  discriminates nothing; a headed player has neither flag.
- A look that differs from GLX/WGX: `docs/ARCHITECTURE.md` §Cross-backend
  parity. Skill: `renderer-debug`. Live probe: `mcp-probe` /
  `node tools/mcp/mcp-cli.mjs probe --backend three`.

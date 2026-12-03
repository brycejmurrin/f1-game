---
paths:
  - "js/render/webgpu/**"
---

# WGX (WebGPU) — loads with js/render/webgpu/

- **FROZEN (D-049, 2026-11-25).** WGX stays opt-in and takes only crash and
  validation fixes. No parity ports from TLX or GLX, no new looks or knobs; the
  same holds for #3115 and #5651. GLX's own role is "safe mode" (boot and race
  correctly on any WebGL2 device; `docs/ARCHITECTURE.md` §Cross-backend parity,
  #6861). Re-assess WGX only on new evidence (e.g. a three.js WebGPU blocker).
- Opt-in via `apex26.gfxBackend=webgpu`. TLX (three.js) is the DEFAULT when the
  key is unset; GLX is the explicit `webgl2` pick and the fallback every
  backend failure lands on. Software / headless adapters (Dawn, SwiftShader,
  empty adapter info) now BOOT WGX at MSAA 1 behind the 2D soft-present blit —
  refusing used to bind GLX silently while SETTINGS still read WEBGPU.
  `apex26.gfxWgxAllowSoftware` is a legacy no-op that eight tools and one test still set.
- Gate every WGSL or pipeline edit with `node tools/gfx/wgx-validate.mjs --static`
  FIRST (no browser, subagent-safe), then the bare run — real Dawn WGSL +
  pipeline validation in Chromium, PARENT session only (~5 s; never ship
  "read-verified" WGSL) — plus `tests/unit/webgpu-lifecycle.test.mjs` and
  `renderer-soft-lifecycle.test.mjs` (both in `test:tooling-fast`). Then
  `node tools/gfx/gfx-probe.mjs --backend webgpu montreal` with `gpuErrors` 0.
  Pixel truth needs a real GPU: request `gpu-census.yml` on `macos-latest`
  (push an edit of `.github/gpu-census-request.json`; skill `renderer-debug`
  `references/phone-reports.md` §Requesting the census) and read its Verdict step.
  One census run per branch — a second queues, a third replaces it; request A/B
  arms sequentially.
- Five WGSL rules a mock device cannot enforce; breaking any makes the backend
  refuse silently and fall back (`docs/research/WEBGPU-PARITY.md` §5a):
  `sampleCount` is 1 or 4 only; `dpdx`/`dpdy`/`fwidth` only under uniform
  control flow (WebKit errors where Dawn warns — hoist derivatives to the top
  of `fs_main`); a TSL placeholder texture must carry the sampling state of the
  texture that replaces it; register `addEventListener("uncapturederror")`
  before `device.onuncapturederror` (deaf on iOS/Safari 26.0–26.5); WebKit caps
  module-scope `var<private>` at 8,192 bytes per module.
- A unit test is not boot evidence. Boot it live from a secure context
  (`python3 -m http.server -b 127.0.0.1 3456`, then
  `node tools/mcp/mcp-cli.mjs probe --backend webgpu --wait 12000 --console 'WGX|error'`)
  and confirm one positive signal: a clean WGX boot writes nothing, so assert
  `canvas.getContext("webgl2") === null`. Traps: `docs/ARCHITECTURE.md`
  §Boot evidence (the one home; skill `mcp-probe` drives the probe).
- Real pixels on SwiftShader: `node tools/gfx/wgx-capture.mjs <track>` reads
  back via `GLX.capturePixels()` (software adapters soft-present into a
  COPY_SRC texture and never call `getCurrentTexture()`, whose first call breaks
  `mapAsync` device-wide in headless). Not a performance oracle; MSAA paths
  never run on software (forced MSAA 1).
- Skill: `renderer-debug`. Live probe: `mcp-probe`. Never probe github.io from
  Chrome in this container — the deployed build is `deploy-research`.

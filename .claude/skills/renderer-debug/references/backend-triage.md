# Backend triage: where the stack lives, Step 0 and the non-shader suspects

Load from SKILL.md before any shader edit, to learn which backend answered and
whether the defect is a shader at all.

## Where things live (rendering stack)

| Layer | Path | Notes |
|---|---|---|
| Backend factory | `js/render/gfx.js` | `Gfx.create(canvas, opts)` returns the resolved pick (TLX or WGX) or `null` on absence or any failure; `js/render/renderer-boot.js` then falls back to GLX and stores `gfx` on `G` |
| TLX (default) | `js/render/three/tlx.js`, `tsl-*.js`, `tlx-post.js` | `TLX.create`; pin with `apex26.gfxBackend` / `apex26.tlxForceGL` |
| GLX fallback | `js/render/glx/glx.js`, `glsl-*.js` | WebGL2 path; `GLX.create` |
| WGX opt-in | `js/render/webgpu/wgx.js`, `wgsl-chunks.js` | `WGX.create`; failures land in `apex26.gfxWgxFail` |
| Shared assets | `js/render/shared/assets.js` | PBR pack layers — **asset-pack** |
| Soft present (CI) | `js/render/glx/soft.js` (GLX) / `js/render/three/tlx.js` (TLX) + `#game-soft` | Headless blit; probes use `awaitSoftPresent()` |
| Scene bridge | `js/game.js` | Per-frame `gfx` draw/update; garage uses the same `gfx` in `js/garage/scene.js` |
| Screen-space FX overlays | `js/fx/visor-optics.js`, `js/fx/droplets.js` | DOM canvases `#fx-visor` / `#fx-droplets` over `#game`: `VisorOptics.clear()`, `VisorOptics.stats()` |
| Car body meshes | `js/car/car-body-geom.js`, `js/car/car3d.js` | geometry the backends draw; not a shader layer |
| Diagnose | `js/agent/apex.js` | `__apex.diag().env.backend`, `texCensus()`, `assets()` |

Cross-backend parity → `tests/unit/backend-surface-parity.test.mjs`.

## Step 0 — which backend answered (BROWSER-ONLY: needs a live page)

```js
__apex.diag({download:false}).env.backend   // "three" | "webgl2" | "webgpu"
```

- A value like `webgl2 (pick: webgpu)` means the pick failed and the fallback
  bound: `env.backendFallback` says why (written by `js/render/renderer-boot.js`:
  null or slow adapter, canary strike, hung fetch/init, refused create). Then read
  `localStorage["apex26.gfxWgxFail"]` / `["apex26.gfxTlxFail"]` and
  `env.backendState` (`pin`, `forceWebGL`, `gpuErrors`).
- The TLX-leg read, the apex-eval `--backend` trap and the soft-present gap are
  SKILL.md §Gotchas; the gfxdebug `three api=` row also names the TLX leg.
- "Black screen after an HDR format change" is decided here: read the backend
  first, then go to its reference; `env.hdr` is that backend's `hdrMode()` (TLX,
  GLX and WGX each implement it).

## Not a shader

- **Ghost glint or haze over a menu or results screen, canvas fine:** a DOM
  overlay. Check `#fx-visor` / `#fx-droplets` in a DOM snapshot and
  `VisorOptics.stats()` (`shown`) before touching a shader; an overlay nobody
  cleared on race exit (no `VisorOptics.clear()` call on that path) is the usual
  cause.
- **Car/body function edits:** `lsp {op: "definition"}` it first: a hoisted duplicate
  declaration in the same IIFE silently wins (skill code-nav).

## Grok Bot box Chrome: use llvmpipe, not SwiftShader

On the shared Grok Bot box, default `box-chrome` uses SwiftShader WebGL. Under Apex race load the
Chrome GPU process stalls about 60 s after To the Grid, then crashes (exit 512). After a few crashes
Chrome blocklists WebGL and the game shows "Graphics reset" or "Graphics unavailable". That is a box
limit, not a build regression: do not file it as one.

```bash
echo llvmpipe > /tmp/sand-box-browser-no-swiftshader
```

The flag file is wiped on a box refresh. Then fully restart Chrome (every process must exit) and run
`box-chrome about:blank`. The launcher adds `--use-gl=angle --use-angle=gl --ignore-gpu-blocklist`.
`chrome://gpu` should show `ANGLE (Mesa, llvmpipe ...)` with WebGL not Disabled.

Verified on build 33160 (`4f74e33`), 4 Dec 2026: grid in about 20 s, about 6 fps on tier 4, no GPU
crash.

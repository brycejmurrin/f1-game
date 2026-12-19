# WGX shipped defect classes and the device-loss ladder

Load this when the world is missing, the road is NaN-white, bloom dropped, or
a real device shows a black screen.

## Three shipped defect classes

1. **Late sky erased the world.** Sky pipelines must use
   `depthCompare: "less-equal"` with `depthWriteEnabled: false` (GLX LEQUAL
   parity). With `"always"` + `skyLate` default-ON, the sky (depth 1.0, drawn
   AFTER the world) overwrote everything except cars/FX. Only the MSAA
   depth-resolve pipeline legitimately uses `"always"` (it fills depth).
   `tools/gfx/wgx-validate.mjs --static` asserts this without a browser.

2. **WGSL derivative uniformity — the NaN-white road.** Unlike GLSL, WGSL
   makes a `dpdx`/`dpdy`/`fwidth` call reached through a non-uniform branch
   or early return a `derivative_uniformity` error. Strict Dawn rejects the
   module (WGX silently falls back to GLX); warning-mode Dawn (phones)
   executes UNDEFINED derivatives where returns diverge — the road rendered
   NaN-white while grass/walls/cars looked fine. The shape that ships:
   `fs_main` takes ALL derivatives of varyings FIRST, in uniform flow
   (`fwWpos`, `fwTrk`), and threads the widths into the material helpers.
   Enforced by `tests/unit/webgpu-lifecycle.test.mjs` (helpers must contain
   no derivative calls). Never add a derivative inside `applyMaterial*`,
   `roadMarkings`, `matBumpHeight`, or `matTexUV`.

   SAA/clearcoat derivatives stay on geometric N (`topNgeo`). GLX uses
   post-bump `dFdx(N)`, which is illegal in WGSL after a material branch —
   that is a documented look gap, not a hoist miss.

3. **Spec-invalid resources.** WebGPU allows ONLY sample counts 1 and 4 —
   `MSAA_COUNT` (its assignments in `wgx.js` pick per tier/adapter) must stay one of those; a 2 invalidates every MS pipeline.
   `rg11b10ufloat` is color-renderable only behind
   `rg11b10ufloat-renderable` — `create()` requests it when the adapter has
   it, else `POST_HDR_FORMAT` downgrades to `rgba16float`. Re-derive the
   format from the **device**, not the adapter. Bloom down/up pipelines must
   target `POST_HDR_FORMAT` (not `SCENE_FORMAT`) or a granted rg11b10
   feature becomes a color-format mismatch and bloom drops. `DEPTH_RESOLVE`
   must min samples 0–3 (the 4× leftover mined only 0 and 1).

`tools/gfx/wgx-validate.mjs --static` covers sky compare, no MSAA 2, bloom
`POST_HDR_FORMAT`, depth-resolve sample 3, and no leftover `fw1`.

## Device-loss escalation (black screen on real hardware)

Persisted per origin in `apex26.gfxWgxLevel`; one `device.lost` = one rung
up + one reload (per-rung MSAA / shadows / timestamp: the ladder comment atop `wgx.js`):

- rung 0 full — desktop stack; rung and graphics preset are independent axes
- rung 1 lite — phone parity. Phones/WebKit apply the lite stack immediately via
  `WGX_LITE = IS_MOBILE || IS_WEBKIT || _litePref` (`_litePref` = a persisted rung ≥ 1:
  `apex26.gfxWgxLevel`, or the legacy `apex26.gfxWgxLite` flag) while persisted
  `apex26.gfxWgxLevel` stays 0 on first launch; rung 1 is the device-loss
  escalation floor, not the stored key on first boot (`js/render/webgpu/wgx.js`)
- rung 2 minimal — lite + no post chain, DPR capped at 1
- loss on rung 2 → session-skip to GLX; the user's RENDERER pick is preserved

The ladder HEALS (`HEAL_SESSIONS` clean sessions step a rung down; `apex26.gfxWgxOk`). An
explicit RENDERER re-pick clears it (`js/perf/renderer-picker.js` RESET RENDERER). JS
exceptions do NOT latch a dead canvas: `JS_STRIKE_CAP` strikes surrender
to GLX with the reason in `apex26.gfxWgxFail`. A persistent black screen on
hardware means the ladder itself is broken — check those keys before
touching pipelines.

A misleading classic: `createBuffer failed, size (N) is too large` on a tiny
N is Chrome's LOST DEVICE error, not an allocation bug.

## Trace: "device lost mid-race and the frame freezes" (static, no browser)

Handler = `device.lost.then` in `wgx.js`; every branch sets `_lost`,
which makes begin()/present() inert, so a branch that cannot reload IS a
frozen frame (DOM menus stay usable; RENDERER re-pick is the way out):

- `reason: "destroyed"` -> ignored (own teardown).
- visible, shortly after `visibilitychange`/bfcache `pageshow` (`_shownAt`; iOS
  background loss) -> `_lost`, deferred reload, rung and pick untouched.
- visible otherwise -> writes `envProbeOff` + `perChunkOff`, `_wgxEscalate`
  : rung < 2 reloads one rung up, but ONLY if `gfxWgxLevel` reads back
  (blocked storage falls through); rung 2 / unpersistable -> `_markGlxBound`,
  `sessionStorage gfxClaimFail`, reload into GLX (`_surrenderTab`). Blocked
  sessionStorage -> arms the boot canary in localStorage and still reloads into
  GLX (#9038); only with BOTH stores blocked: no reload, `_lost` stays.
- hidden -> `_lost`, reload deferred to the next `visibilitychange`, rung kept.
- Not device.lost: `GPU_ERR_ESCALATE_CAP` uncaptured GPU errors over `GPU_ERR_ESCALATE_FRAMES`
  frames also call `_wgxEscalate`; `_jsStrike` (begin/present throw) drops the
  frame until `JS_STRIKE_CAP`, then the same `_surrenderTab` exit to GLX (frozen only with both
  stores blocked).

Constants: `HEAL_SESSIONS`, `JS_STRIKE_CAP`, `GPU_ERR_ESCALATE_*`, all in
`wgx.js` only (read the values there). Pinned by `tests/unit/webgpu-lifecycle.test.mjs` ("device.lost
climbs the ladder", "...climbs to minimal", "minimal rung: ... exits to GLX",
"a JS throw in begin() strikes out...", "a minimal loss with blocked
sessionStorage arms the boot canary and reloads into WebGL2 (#9038)", "clean sessions
heal the ladder") and, as source-text only, `gfx-backend-canary.test.mjs` (a comment pointing back at the lifecycle tests; no constant is asserted). A visible-loss freeze with either
store writable is a real bug: run the lifecycle test first.
Verdict to record: which branch ran (read `apex26.gfxWgxFail`, `gfxWgxLevel`,
sessionStorage `gfxClaimFail`, `gfxBackendProbe`) and whether reload fired.

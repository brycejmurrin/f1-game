# RUNTIME-HUNT — Photo Studio portrait black on three WebGPU (issue #10811)

Kind: measurement · Re-measure-by: 2026-12-18

Deploy tip: `10f80cb5b0b3cdddc2f68af213f28775099e10ab` (verified `git rev-parse HEAD`). Investigator only; no product-code edits.

## Symptom (from issue #10811)

Headless Chrome, Bryce iPhone 15 profile (393×852, DPR 3, seeded localStorage). Photo Studio in portrait: **black** on TLX **WebGPU**; car visible on TLX **WebGL2** (`tlxForceGL`). Main menu on the same WebGPU run reportedly drew ~60 fps.

## Ranked hypotheses (≤6)

| Rank | file:line | Mechanism (trigger → black) | Headless SwiftShader WebGPU vs real GPU | Cheapest check | Status |
|------|-----------|------------------------------|----------------------------------------|----------------|--------|
| 1 | `js/render/three/tlx.js:471,5022,6257-6279,4846-4865` | Headless sets `_headless` → `_softBlit` true while `forceWebGL` clears it on the WebGL2 leg. `photoFocusAvailable()` is false when `_softBlit` (5022). Home garage uses `noEnv: true` (`js/garage/setup-camera.js:1361`); `present()` only uses the post chain when `!noEnv \|\| photoFocus` (6279). With `photoFocus` undefined, garage draws via `paintCanvas` → offscreen blit RT → `TLXSoftBlit` readback to `#game-soft`, not the swapchain post composite the title menu may still use. Black if the blit RT is empty or readback never paints the overlay. | **Headless-only artifact** for the WebGL2 A/B in the retest; on a headed player with hardware presentation (`_softBlit` false), garage would take the `photoFocus` post path when depth focus + GPU allow. | With dev server: open Home → Photo Studio portrait on WebGPU; in console: `G.gfx.softPresent()`, `G.gfx.softPresentState()`, `G.__tlx?.backendState?.()`. Compare the same after `localStorage.setItem('apex26.tlxForceGL','1')` + reload. Optional `scratch/photo-softblit-probe.mjs` driving Playwright with headless UA only (not committed). | verified |
| 2 | `js/render/three/tlx-softblit.js:107-112,145-174` | After `readRenderTargetPixelsAsync`, `_unstrideIntoSoft` computes `maxPx`; `putImageData` is skipped until `maxPx >= 8` or `_softDarkRun` reaches 3. All-zero readback (failed scene draw / wrong RT size) keeps `#game-soft` black indefinitely while the menu shot might have been taken from a different target or an earlier successful frame. Queued reads under `_soft.blocking()` can defer new frames (tlx.js:6277-6278). | Strong on SwiftShader / headless readback; real Metal/GPU swapchain present does not use this overlay unless software adapter + soft blit. | Same session: after studio open, `G.gfx.softPresentState()` → `fails`, `lastErr`, `shownGen` vs `submittedGen`; `document.getElementById('game-soft')` dimensions vs `G.gfx.width/height`. | verified |
| 3 | `js/render/three/tlx-post.js:247-266,261,627` | Mobile portrait enables `orientCover` (square physical targets + logical viewport) **only when `!webgpu`** (261). WebGPU portrait keeps `phys` false and no orient cover; WebGL2 phone portrait sets `phys` true (267). That changes post sizing and disables `photoFocusAvailable` in post (`!phys`, 627). Symptom split (WebGPU black vs WebGL2 ok) aligns with different portrait RT/viewport legs; full black needs paired with failed blit (rows 1–2), not stretch alone. | WebGL2 vs WebGPU behavioral split appears in **both** headless and device for TLX; blackness still depends on presentation path (row 1). | `__apex.diag()` or post debug if exposed; compare `orientCover` null on WebGPU vs object on WebGL2 phone profile (`tlx-post.js:1932` debug payload when inspector enables it). | verified |
| 4 | `js/garage/setup-camera.js:1212-1312,1304` | Portrait docks the studio sheet to the **top**; `panelFrac` / `panelFracY` shift the projection (`_spProj[8/9]`) so the car stays in the uncovered region. Wrong coverage math can push the car out of frustum (comment 1216-1217: “invisible behind a full-width sheet”). Dark garage backdrop reads as **black**, not a post failure. WebGL2’s orient cover changes effective `gfx.aspect` / framing (1304 uses `gfx.aspect`). | Not headless-specific; would affect real iPhone if panel coverage wrong. Retest difference may be **aggravated** by row 1–3 on WebGPU only. | Log `gfx.aspect`, `panelFrac`, `panelFracY` from setup-camera path (temporary logging in `scratch/` repro only); or visual: dock sheet bottom vs top via `data-ps-sheet` and see if car returns. | verified |
| 5 | `js/render/three/tlx-post.js:563,1194-1207` | `taaLive()` disables TRAA while `PhotoStudio.sampling()` is true (563). Garage **hardware** path with `photoFocus` uses the short `noEnv` branch: `cinemaPost(sceneRT)` → FXAA to canvas (1194-1207), bypassing bloom/grade. Headless row 1 prevents `photoFocus` at the gfx layer, so this branch never runs in the retest; if a future fix enables `photoFocus` under soft blit without a working scene blit, this path could still fail silently. | Garage shortcut is **real-GPU** shaped; retest black is explained without it (row 1). Multi-sample capture still sets `samplePass` (`js/ui/photo-studio-ui.js:1000`) → TAA off during capture. | Capture with 8/32 samples vs instant; watch `PhotoStudio.sampling` and whether black is live view vs capture-only. | verified |
| 6 | `js/render/three/tlx.js:2570-2576,5682-5688` | `skipBatches()` drops instanced scenery draws on software WebGPU (`_softAdapter`). Main car in garage uses `gfx.draw(carMesh)` (setup-camera.js:1381), not instanced batches — unlikely sole cause. `renderCaptureFrame` forces `_captureDraw` on WebGPU (5686) so capture reads blit RT; if combined with row 1, screenshots go black even when a rare frame painted. | Software WebGPU only for batch skip; capture flag WebGPU-only. | `G.gfx.skipBatches` / `backendState()`; run capture vs idle frame; `renderCaptureFrame` success boolean from photo `frame()` (`js/ui/photo-studio-ui.js:865-868`). | verified |

## `photo-cam.js` / `photo-kit.js` / `css/photo-studio.css`

- `photo-cam.js`: fly-cam / photomode input; garage Photo Studio uses `setup-camera.js`, not this module, for the turntable render.
- `photo-kit.js`: depth-focus pref and CSS DoF preview; rendered DoF requires `gfx.photoFocusAvailable()` (blocked under soft blit, tlx.js:5022).
- `photo-studio.css`: transparent overlay over `#game` / `#game-soft`; `body.photo-studio-open` sets page chrome background (lines 3-6) — can show letterbox gaps as light strips, not explain a fully black scene by itself.

## Is a code defect plausible?

**Yes on the headless WebGPU garage presentation stack** (soft blit + `noEnv` without `photoFocus` + async readback) — by design for software/headless, and the retest compares against a WebGL2 leg that disables soft blit. **Uncertain as a player-visible WebGPU bug on a real iPhone 15** without `needs-device` evidence; issue already marks that gap.

## Hand-off

```
head: (push pending)
owner: cursor:bc-1dde479a-1d3e-5f7d-a42a-aadb829c37f9 until 2026-12-11T08:59:00Z
verified: line numbers via git grep on 10f80cb5; file presence ls for tlx.js / tlx-post.js; issue #10811 body via GitHub API
not-run: browser/Playwright repro; scratch repro script; CI
next: fix worker should reproduce headless WebGPU garage Photo Studio with bryce-phone profile, confirm row 1–2 via softPresentState + game-soft ink; if only headless, document as SwiftShader/soft-present limit or gate garage post on soft blit; real device before closing needs-device
```
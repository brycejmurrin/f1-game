# HUNT-RENDER 2026-12-08

Kind: measurement · Re-measure-by: 2027-01-31

Bug and perf hunt over RENDER on Bryce's phone path (TLX WebGPU, iPhone 15, D-013): `js/render/` (three/ and
shared/ first, then glx/), `js/camera/`, `js/perf/`. Tree: `6b1deb06`. Task `hunt-render-r1208`.

Method: agent `prior-art-scout` (30 KNOWN rows, the do-not-re-report list), seven `code-hunter` passes (render/three
×3, render/shared, render/glx, camera+perf ×2), every row through agent `finding-verifier`. Static only: no browser
was opened and nothing was timed, so every cost below is `est.`

Result: 16 rows, 12 CONFIRMED, 4 REFUTED. No high-severity defect and nothing new on the
TLX WebGPU frame path: the hunters traced the instancing, pool, drop-queue, post-chain, texpool, lamp-grid, shadow
and mirror code and found the earlier hunts' fixes in place.

## Ranked findings

| # | file:line | Mechanism (trigger → effect) | Verdict | Outcome |
|---|---|---|---|---|
| 1 | `js/camera/trackside.js:130-134,143` | One-ray sight test, hard 0.35 threshold, re-run every 5 m, no hysteresis → each flip forces a camera cut behind a tree line | CONFIRMED in code; flip rate in play NEEDS-BROWSER | #9432 |
| 2 | `js/camera/flyby-sight.js:159` | First TRACKSIDE sight test on a track with no `_fsScene` builds the scene synchronously → one 25-35 ms task per track (the file's own figure) | CONFIRMED | #9433 |
| 3 | `js/perf/phone-recorder.js:236-239` | `persist()` skips the write past 600000 chars → storage keeps an older copy that `adopt()` loads as the latest after a tab kill | CONFIRMED | fixed, PR #9448 |
| 4 | `js/camera/photo-cam.js:122-131` | Per-axis clamp → the photo / free camera flies √2 × the SPEED dial on a diagonal | CONFIRMED | #9445 (decision: `photomode-hold.test.mjs:476-479` pins the square corner) |
| 5 | `js/render/shared/mirror-pass.js:149-169` | Held lamp re-rank reuses last frame's ranked lamp colours for up to 8 mirror frames | CONFIRMED, cosmetic, may be by design | #9435 |
| 6 | `js/render/glx/chunked.js:505`, `js/render/webgpu/wgx-chunked.js:397` | `LampChunks.resolve` re-compares every lamp on every `drawChunked` call (TLX resolves once a frame) | CONFIRMED, low value | #9434 |
| 7 | `js/render/three/tlx.js:6737-6756` | `mirrorLedger.refs` pruned only on a null-mirror throw → dead WeakRefs accumulate per renderer; three WebGL2 only, not WebGPU | CONFIRMED, bounded | #9436 |
| 8 | `js/camera/trackside.js:130` | `FlybySight.transmit` re-run ~16×/s at race speed | CONFIRMED, est. < 0.1 ms a call | dropped: not worth a change; the real cost is row 2 |
| 9 | `js/camera/flyby-seq.js:946-948` | `boundaries()` memo key collides for [2,1,2] vs [1,3,1] retimed in place | CONFIRMED arithmetically | dropped: no UI path changes two durations between calls (`flyby-editor.js:370` edits one, which moves the total) |
| 10 | `js/render/three/tlx-chunked.js:981` | `roadRanges` steps by `coarseTris / sectionTris`, fractional for a non-multiple | CONFIRMED, latent | dropped: the one shipped caller passes 1024 / 128 |
| 11 | `js/render/glx/glx.js:1051-1062` | `renderSizeOverride` branch of `resize()` skips the `maxDim` clamp | CONFIRMED, latent | dropped: `setRenderSizeOverride` has no js/ caller, tests only |
| 12 | `js/render/glx/materials.js:26-33,62` | `attach()` keeps the dummy and material textures of the previous `gl` | CONFIRMED, latent | dropped: init runs once per page and context restore reloads |

## Fixed

- PR #9448 `claude/hunt-render-rec-persist`: the PHONE TEST storage mirror carries the newest samples once the
  recording passes the budget. Test `tests/unit/hunt-render-rec-persist.test.mjs` (2 of 3 cases fail on the old source).

One fix, not three. Row 4 was written and its new test passed, but it turned `photomode-hold.test.mjs:478` red (an
existing assertion pins the √2 corner), so it went to #9445 as a decision instead of a PR. No other confirmed row
was both reachable in shipped play and small.

## Filed

#9432, #9433, #9434, #9435, #9436, #9445 (label `source:hunt`).

## Refuted

- `tlx-shadow-math.js:286` lamp cache key written before the pass: `lampXBegin` fails only where `lampXKeep` also
  refuses, and a failed render disables the slot (`tlx-shadow.js:837`).
- `tlx-shadow.js:931` `_lampStaticValid` inheriting a stale `_lastPassOk`: `lampStaticEnd` runs only after a true
  begin, and `endPass` clears the flag at `:798` before its try block.
- `tlx-post.js:1683` bloom RT shed churn: `useLv` is 0 only when bloom is not drawn and does not oscillate in play.
- `glx.js:2314` stale `_activeVAO` after `freeInstancedBatch`: a deleted VAO object can never be asked for again.

## Not covered

`js/render/three/`: `tsl-post.js`, `tsl-lit.js`, `tsl-gi.js`, `tsl-chunks.js`, `tsl-surface.js`, `tsl-carsurf.js`;
`tlx.js` 700-1060, 1300-1447, 3215-3318. `js/render/shared/`: `mesh-detail.js`, `assets.js` 143-840.
`js/render/glx/`: `shaders/`, `post.js` 585-1100, `drawDecal`, `drawSky`, `drawGlow`. `js/render/webgpu/` (not in
the brief). `js/camera/`: the `flyby-seq.js` planner internals, `photo-cam.js` 290 on, the editor and tuner panels.
`js/perf/`: the bench, soak and overlay panels.

## Hand-off (runtime checks owed)

- Row 1: trackside camera on a tree-heavy circuit, log `TracksideCams.pose().cut` per frame over a lap.
- Row 2: `__apex.perf()` long-task read on the first TRACKSIDE frame of a race entered with the intro skipped.

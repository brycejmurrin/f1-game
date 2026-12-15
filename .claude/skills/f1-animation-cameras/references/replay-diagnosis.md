# Diagnosis and prerequisites

## Anchor owners (symbols via apex-lsp, skill code-nav)
- `js/race/real-replay.js` — replay `follow` / `setLocked` / seek state (the followed car id);
  `setLocked` delegates to the object built by `ReplayBroadcast.create` (`js/race/replay-broadcast.js`),
  which holds the lock (`setLocked`, `viewerOwnsPicture()`) and the auto-cut shots.
- `js/ui/watch-transport.js` — FOLLOWED DRIVER select, FOLLOW LOCK, director chip.
- `js/camera/director.js`, `js/camera/replay-buf.js` — TV director cuts, replay buffer.
- `js/game.js` `cameraDampingState()` (`__apex.cameraState()`): eye, target, fov,
  `previousAnchor`/`nextAnchor` (car-frame damping), `renderFrame`, `simulationTime`.

## Seek is a designed discontinuity
`seekTo` → `reposition(T, highlight, paint = G.paused)` → `G.snapGameCam(paint)` (it paints only while paused): the camera snaps on
every non-continuous seek, and a HIGHLIGHTS scrub also cuts to the reel item ahead (`HOLD_S`,
#2196) and calls `bc.onCut`. A snap at seek is not the bug; the subject after it, or the blend
after it, may be.

## Likely causes of "old car after a seek"
- HIGHLIGHTS only: FOLLOW LOCK is on (`setLocked(true)`): `reposition()` in `real-replay.js` skips the auto re-follow (`setFollow`) while `bc.viewerOwnsPicture()` (FOLLOW LOCK, or a manual pick still in its hold). A WATCH seek (no reel) passes `highlight = null` and never re-follows, locked or not.
- The follow id was not re-pointed on seek (`setFollow` not called for the new car).

## Fields to diff per phase (probe JSON on stdout)
Saved probe JSON to one line per phase: `node tools/shot/replay-probe-summary.mjs <probe.json> [--json]`.
`samples[].phase`, `samples[].frame.camera`, `samples[].eyeDeltaMetres` (jump between
consecutive samples), `samples[].replay`, `preferences.restored`, `exit.replay.active`,
top-level `ok` (which ignores `eyeDeltaMetres`). A large delta AT seek is expected (the snap
onto the new position); a stale anchor shows as seek frame 1..N drifting from frame 0, or as
`previousAnchor`/`nextAnchor` not matching the followed car (needs `--frames` > 1).

## Non-Baku circuit
`--fixture default` requires `--track baku`. For another circuit pass `--fixture FILE`
(compiled `script` or raw OpenF1 data; `--plan` validates it offline) with matching `--track`.

## ffmpeg (only if step 3 fails on missing ffmpeg-<revision>)
```sh
apex_browser_cache="$(node tools/lib/chromium-path.mjs --cache-path)" &&
  PLAYWRIGHT_BROWSERS_PATH="$apex_browser_cache" npx playwright install ffmpeg
```
Use that same `PLAYWRIGHT_BROWSERS_PATH` for the live run.

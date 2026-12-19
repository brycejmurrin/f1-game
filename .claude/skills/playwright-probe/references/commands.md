# Playwright-probe commands — committed tools, `node tools/shot/shot.mjs`, before/after, motion

## Contents
- Committed tools (use these first)
- Single framed screenshot (`node tools/shot/shot.mjs`)
- Before/after captures
- Motion and profiling

## Committed tools (use these first)

`apex_viewer` (MCP, no browser) writes one self-contained car/circuit viewer page under `artifacts/viewer/`.

```sh
# Same CLIs via MCP (takes scratch/apex-browser.lock; apex_status first). The listed tool is the router
# apex_capture {mode}; the old route names (apex_shot, apex_hud_shot, …) left tools/list in #11184 but still run by name:
#   ./tools/mcp/apex-tools-mcp.sh call apex_eval '{"track":"monza","expr":"a.info()"}'
#   apex_capture {mode:"track_frame",track:"monza",frac:0.1}     # = call apex_shot '{"track":"monza","frac":0.1}'
#   apex_capture {mode:"hud_frame",cam:"cockpit",preset:"clean"} # = call apex_hud_shot …; race HUD: shot + boxes + findings (survey-ui-matrix)
# Plain CLIs (no MCP wrap): tools/car/carshot.mjs, tools/check/quick-validate.mjs. apex_eval takes `backend` and `vm`;
# track_frame cannot pin a backend (durable_frame, a job, takes `backend`).
# One-off: boot the game, evaluate an __apex expression, print JSON.
node tools/shot/apex-eval.mjs <track> "<expr>"        # `a` = __apex; async ok; --raw for full JSON
node tools/shot/apex-eval.mjs monaco "a.camera()"
node tools/shot/apex-eval.mjs spa    "({c:a.corners().length, w:a.wallStats()})"
node tools/shot/apex-eval.mjs monaco "a.info()" --backend webgl2   # pin a backend (recipes.md §Backends)
node tools/shot/apex-eval.mjs monza "a.corners().length" --vm     # Node VM: no Chromium, no pixels (header: what it can't answer)

# Parallel screenshot validation (writes PNGs + a blank/fail manifest):
node tools/shot/apex-capture.mjs cameras [track] [outdir]
node tools/shot/apex-capture.mjs modes   [outdir]
node tools/shot/apex-capture.mjs tracks  [outdir] [id ...]

# SAME framed scene on GLX vs TLX (+ numeric pixel diff, per-backend console errors):
# Inside a bore use `eye` at a mid-bore frac (flicker-gate --list), never `park` (the chase rig):
node tools/shot/backend-compare.mjs monaco 0.47 eye --backends webgl2,three --out artifacts/cmp/before --label tunnel-mid
```

## Single framed screenshot (`node tools/shot/shot.mjs`)

```sh
node tools/shot/shot.mjs <trackId> <frac> [cam] [out.png|out.jpg] \
  [--az N] [--el N] [--dist N] [--side -1|1] [--tod day|dusk|dawn|night] [--hud] \
  [--weather dry|wet|rain|overcast|fog] [--gpu swiftshader] \
  [--team <id>] [--wait <s>] [--jpeg] [--raster]   # BROWSER (one Chromium; --help ok)
# --gpu llvmpipe / APEX_GL=llvmpipe is CI-only (needs /dev/dri): here it fails fast, never falls back.
# Many frames, one boot (JSON array / {jobs} / JSONL); same track reuses race():
node tools/shot/shot.mjs --batch jobs.json [--jpeg] [--raster]
```

`cam` = `park` (the in-game **chase** rig: snapCam, no free-cam) | `eye` | `orbit`
(default) | `cinematic` | `trackside`. Default out
`scratch/captures/playwright-probe/<track>-<pct>-<cam>.png`; `.jpg` / `--jpeg`
writes JPEG q85 (human review); `--raster` writes `__apex.render` JSON only
(no pixels). It warns on blank frames and `free-cam inactive`. Speed notes:
`docs/notes/SCREENSHOT-TOOL-SPEED-2026-10-10.md`.

Finding `frac` (no browser): `turns:` in `js/circuits/<id>.js` (its comment names each bend;
read the value there). `turns:` has no tunnel/bridge entries: read the circuit file's comments (Monaco's
measured bore window) or `node tools/shot/flicker-gate.mjs --list` (sites carry racing/scenery fracs).
`trackside` here is the free-cam `view({look:"in"})`, not the `trackside` CAM_MODES rig.

## Before/after captures

The tools serve the working tree, so never edit sources while a capture runs (AGENTS.md rule 2: edit, then verify).
Edit already made:

1. `git stash push -m pp-<tag>`, then `git stash list --format='%H %gs'` to read its sha.
2. Shoot BEFORE.
3. `git stash apply <sha>` (never `pop`; the stack is shared), then drop that entry: `git stash drop` takes
   `stash@{n}`, not the message, so `git stash list --format='%gd %gs' | grep pp-<tag>` prints it, then
   `git stash drop stash@{<n>}`.
4. Shoot AFTER with the SAME args.

Name the out path per state: `artifacts/cmp/{before,after}/<track>-T1.png`. Several corners: one
`--batch` file per state,
`[{"track":"bahrain","frac":<turns[0]>,"cam":"park","out":"artifacts/cmp/before/bahrain-T1.png"}, …]`
(one boot each). `backend-compare` diffs GLX vs TLX within one run, not A vs B; compare the two
runs' PNGs/manifests (`<label>-manifest.json`) yourself. Worked tunnel example: recipes.md
§Tunnel before/after. Car-only: `tools/shot/garage-angles.mjs --against=<git ref>` does both in one run.

## Motion and profiling

```sh
node tools/shot/motion-capture.mjs monaco 4 50      # driven clip → per-frame flicker score (trust p90)
node tools/perf/profile.mjs singapore --mode spans --repeat 3              # THE profiler: per-subsystem p50/p95/p99 + noise floor
node tools/perf/profile.mjs singapore --mode spans --repeat 3 --base HEAD  # A/B delta table (inside the spread = noise)
node tools/shot/profile-gameloop.mjs singapore render        # raw .cpuprofile only (profile.mjs --mode cpu wraps it)
```

`node tools/shot/flicker-gate.mjs` (still camera, fixed SITES, `--list` is no-browser; a probe, not a CI gate) and
`tools/track/coplanar-audit.cjs <id>` (no browser) are the z-fight probes; motion-capture.md and
perf-profile.md say what the numbers mean.

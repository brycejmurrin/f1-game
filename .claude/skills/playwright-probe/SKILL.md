---
name: playwright-probe
description: "Use when you need batch headless screenshots, GLX/TLX diffs, flicker clips, CPU/frame-time profiles, CAR STUDIO livery, sponsors, or cockpit/camera modes and lag. Not menus → survey-ui-matrix; backend bugs → renderer-debug; live canvas → mcp-probe."
---

# Headless Playwright probing

Drive the real game and `__apex` from Node under SwiftShader (deterministic headless) to validate
cameras, modes, tracks and physics, and capture screenshots that prove it. The parent owns one
browser session and serializes captures; subagents plan recipes or review artifacts but never
launch a browser (AGENTS.md rule 10, hook-enforced).

## Gotchas

- Call `snapCam()` after `park()`/`jump()` in a game camera mode, never after `orbit()`/`eye()`: it clears the free-cam
  `dbgCam` (`js/agent/apex-cam.js`) and throws the framed shot away. A chase eye hundreds of metres from the car means
  a missing `snapCam()`, not a short wait (cameras.md).
- A still frame cannot show shimmer (headless rAF freezes at 0 fps), and a CPU chart cannot see
  fill-bound work: use `node tools/shot/motion-capture.mjs` (trust p90) or `profile.mjs --repeat 3`.
- Inside a tunnel bore use cam `eye` at a mid-bore frac, never `park` (recipes.md §Tunnel).
- Before/after: `git stash apply <sha>`, never `pop` (commands.md §Before/after captures).
- `browserType.launch: Executable doesn't exist`: `bash tools/env/install-browsers.sh` (what
  `session-start.sh` runs, AGENTS.md rule 1; log `artifacts/session-browsers.log`).

## Workflow

1. Pick the tool. The MCP wraps `apex_eval` and `apex_capture {mode:"track_frame"}` are the cheaper route
   (`track_frame` cannot pin a backend; `references/commands.md`):
   - one `__apex` value → `tools/shot/apex-eval.mjs` (`--vm` / `apex_eval {vm:true}`: Node VM, no browser, for any value
     that needs no pixels)
   - one framed still → `tools/shot/shot.mjs`; mode/track fanout → `tools/shot/apex-capture.mjs`
   - GLX vs TLX → `tools/shot/backend-compare.mjs`; matched A/B views in one gallery → `tools/shot/ab-gallery.mjs`
   - flicker → `tools/shot/motion-capture.mjs` (z-fight, no browser: `tools/track/coplanar-audit.cjs <id>`)
   - frame time → `tools/perf/profile.mjs`; car only → `tools/car/render-car.mjs`
   - camera rig numbers with no pixels → `tools/shot/cam-motion.mjs`, `tools/shot/cam-corners.mjs`
   Menus/DOM resize surveys are the `browser_*` MCP (skill `survey-ui-matrix`); one-screen CSS is skill `css-play`.
2. Find the place with no browser first: `node tools/track/turn-frac.mjs <id> T<n>` (frac from `turns:` in
   `js/circuits/<id>.js`, never from prose). A corner name resolves only where `tools/track/corner-names/<id>.json`
   exists (6 circuits); elsewhere read the bend's `T<n>` off the `turns:` comment. Tunnel/bridge sites:
   `node tools/shot/flicker-gate.mjs --list`.
3. Multi-minute captures, so AGENTS.md rule 4 applies: the GLX `webgl2` boot, `backend-compare`,
   `motion-capture`, `profile.mjs --repeat`.
4. Write captures under `artifacts/` (or the tool's `scratch/` default); A/B: commands.md §Before/after; a pair from
   two worktrees needs no stash: `node tools/shot/ab-gallery.mjs --add --a <png> --b <png> --id <slug>`.
5. Check the output: blank-frame / `free-cam inactive` warnings, the capture manifest, and
   console errors; view images within the image budget (recipes.md §Galleries and image budget).
6. Return paths plus every cell left unverified.

Editing this skill: `node --test tests/unit/skill-descriptions.test.mjs tests/unit/skill-progressive.test.mjs`;
routing prompts live in `tests/data/skill-routing/phone.json`.

## References

- [references/commands.md](references/commands.md) — read when you need exact command lines:
  the committed tools and their MCP wraps, `node tools/shot/shot.mjs` flags and cams, the stash-based
  before/after procedure, motion and profiling one-liners.
- [references/recipes.md](references/recipes.md) — read when shooting UI/DOM screens, fanning
  out cameras, pinning a backend or fixing soft-present (`#game-soft`) / dead `DISPLAY`
  capture (§Backends and display), budgeting images
  ([§Galleries and image budget](references/recipes.md#galleries-and-image-budget)), writing a
  custom harness, or doing the Monaco tunnel before/after.
- [references/motion-capture.md](references/motion-capture.md) — read when chasing flicker,
  z-fighting or shadow shimmer while driving: why headless rAF freezes, the `recordVideo` fix,
  reading p90, kerb shimmer with `tools/track/coplanar-audit.cjs` and `flicker-gate`.
- [references/perf-profile.md](references/perf-profile.md) — read when hunting a frame-budget
  hog (`tools/perf/profile.mjs --mode spans|cpu|step`), GC jitter, a slow track build, or
  reading flame-chart symbols.
- [references/car-studio.md](references/car-studio.md) — read for a track-free look at just the
  car (`tools/carview.html`, `tools/car/render-car.mjs`), team/livery/part audits, and angle
  grids (`tools/shot/garage-angles.mjs`, `tools/garage-angles-fetch.mjs`).
- [references/car-viewer-presets.md](references/car-viewer-presets.md) — read for car-viewer
  preset views, named shot sets, CLI options, the `CARVIEW` API and decal handedness.
- [references/cameras.md](references/cameras.md) — read for the built-in camera modes
  (`CAM_MODES`, `js/camera/mode-switch.js`), `orbit()` vs `snapCam()`, `camState()` /
  `viewState()`, and measuring camera lag (fixes live in skill f1-animation-cameras).
- [references/debug-cameras-framing.md](references/debug-cameras-framing.md) — read when framing
  a shot with the free debug camera: the free-cam table, `previewCam`, `look:"in"` vs
  `roadside()`, framing recipes.

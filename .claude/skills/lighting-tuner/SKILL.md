---
name: lighting-tuner
description: "Use when lighting looks wrong: night washed out or like day, dawn sun too high, floodlights dark, flat day, shiny wet road, exposure/fog off, or baking LightPresets into presets.js. Not for: bloom → renderer-debug; floodlight masts → scenery-dress; textures → asset-pack."
---

# Tune and validate scene lighting via __apex probes

## Gotchas

- `apex-eval … --vm` needs no browser (a subagent may run it); without `--vm`, `apex-eval`, `slider-effect --live`,
  the live `__apex` probes and every capture boot Chromium: parent session only (AGENTS.md rule 10). Under `--vm`
  `lightState()` builds lamps (`bakedLights`, `lampPosts`, `builtNight`, `floodEmit` answer "were lamps built"),
  but no frame renders: `numLights`, `meanLampRGB`, `meanPerChunkRGB`, `perChunkLights`/`perChunkHeld` are browser-only.
- A value a `"<track>|<tod>|<wx>"` row does not pin is inherited from the shared `"*|<tod>|<wx>"` stamp, not the
  knob default, so a remembered number is usually wrong: read the resolved value with `__apex.lightTune()`.
- A `"*|tod|wx"` stamp edit or `lightCopy()` reaches every circuit; use them only for a fleet complaint, and say so
  in the PR. A one-track complaint edits that track's row (layers: [references/precedence.md](references/precedence.md)).
- localStorage (`apex26.lightTune`) outranks shipped presets, so a stale local value hides your edit: RESET in the
  LIGHTING TUNER (`reset()` in `js/lighting/profiles.js`) before measuring shipped presets.
- `numLights` counts only `G.frame.lights`: read the other lamp fields (references/symptoms.md
  §lightState) before calling floodlights off.
- COPY VALUES exports a `window.LightEdits` DELTA; `node .claude/skills/lighting-tuner/scripts/bake.mjs` is a FULL REPLACE: never feed it a
  delta or a one-key object (references/bake.md).

## Workflow

1. **Pin the condition**: track, time of day and weather (wet/rain is a different row). The key is
   `<track>|<tod>|<weather>` (`key()` in `js/lighting/profiles.js`: tod `default` → `def.night`, storm → rain).
   Lighting is backend-independent (`condLayer` has no device gate), so a GLX or desktop result transfers to the
   owner's iPhone TLX WebGPU play; confirm on that path only for a renderer-looking defect.
2. **Measure before any knob** (`--vm`: no browser; drop it for lamp counts and RGB, parent only):
   ```sh
   node tools/shot/apex-eval.mjs singapore "(a.setTimeOfDay('night'), a.lightState())" --raw --vm
   ```
3. **Resolve the layers**, don't read the 7000-line `presets.js`:
   `node tools/lighting/resolve-knob.mjs <track> <tod> <wx> [knob,…] [--changed]` prints the track row, the
   `"*|<tod>|<wx>"` stamp and the other layers per knob and names the winner (`--changed`: every pinned knob).
4. **Map symptom → field → knob** with [references/symptoms.md](references/symptoms.md) (it holds the
   night-washed-out knob order: start at the resolved `nightAmbLift`).
5. **A/B the knob in the VM** (no browser; knobs are `TUNE_DEFS` in `js/lighting/knobs.js`). An apply-only or
   ambient knob moves `lightState()` in one call, and the VM keeps no localStorage between runs:
   ```sh
   node tools/shot/apex-eval.mjs singapore "(a.setTimeOfDay('night'), [a.lightState().ambientSky, (a.lightTune({nightAmbLift:1.1}), a.lightState().ambientSky)])" --raw --vm
   ```
   The CLASS and MOVES columns of `slider-effect.mjs --gate night` (or `--group <G>`) say whether a knob is
   per-frame or apply/build-only and which `lightState()` fields prove it is wired. Pixel A/B (`--live <one id>`,
   parent only) is for pixel-visible lamp/bloom knobs; for ambient knobs it reads near zero.
   In the browser `lightTune()` PERSISTS to localStorage: RESET in the LIGHTING TUNER before measuring shipped presets.
6. **Compare** `lightState()` before/after (it is the resolved snapshot after `applyRaceSettings`);
   don't guess from docs.
7. **Ship**: `node .claude/skills/lighting-tuner/scripts/merge-proposals.mjs` with the `LightEdits` delta (`--check` first: its `diff` is the line count it
   would touch; a one-knob delta is a few lines, comments kept), or hand-edit the one row. Edit
   `applyRaceSettings` only for STRUCTURAL changes.
8. **Verify** a `js/lighting/` or `presets.js` edit (the unit tests for presets and these scripts:
   `node --test tests/unit/validation-cli-lighting.test.mjs tests/unit/light-presets.test.mjs tests/unit/light-store-cond-layer.test.mjs`):
   ```sh
   mkdir -p artifacts/tmp
   git diff --name-only origin/claude/f1-game-project-26h3ng > artifacts/tmp/changed.txt
   # the local floor first (AGENTS.md rule 3): it selects the light-* unit tests
   node tools/ci/geometry-paths.mjs --targeted artifacts/tmp/changed.txt   # the fleet-sweep suite it names (lamp-fixture-anchor for js/lighting/)
   node tools/ci/pick-tests.mjs                                            # names the CI groups
   ```
   `tests/specs/lighting-ab.spec.js` runs in the `gfx` group on CI, never locally (AGENTS.md rule
   5); a whole `gfx` group (`remote-group.mjs`) is Bryce's opt-in.

## References

- [references/symptoms.md](references/symptoms.md): read when a complaint names a look (night like
  day, dim lamps, warm cast) and you need the `lightState()` field, the knob, before/after or
  same-corner A/B commands, or which contract spec covers it.
- [references/precedence.md](references/precedence.md): read when a value does not change, a slider
  edit "doesn't stick", or you must choose which presets layer to edit or fan out with `lightCopy()`.
- [references/slider-effect.md](references/slider-effect.md): read before running
  `tools/lighting/slider-effect.mjs` (classify or `--live` A/B), or when tempted to run a sweep.
- [references/bake.md](references/bake.md): read when the user pastes a `window.LightEdits` or
  `window.LightPresets` blob, or you are about to write `js/lighting/presets.js`.
- [references/graphics-atmosphere-playbook.md](references/graphics-atmosphere-playbook.md): read
  when translating Three.js atmosphere/grading/shadow advice into Apex knobs.

Adjacent: car paint in CAR STUDIO (`--refl` is not a scene knob) →
[../playwright-probe/references/car-studio.md](../playwright-probe/references/car-studio.md); capture camera framing →
[../playwright-probe/references/cameras.md](../playwright-probe/references/cameras.md).

## Scripts (run, don't read)

- `scripts/merge-proposals.mjs`: run for a `window.LightEdits` paste or agent proposals in
  `artifacts/lighting/proposals/`. Splices only the given keys and knobs into `js/lighting/presets.js`
  (comments and formatting stay; validates against `TUNE_DEFS`).
  `node .claude/skills/lighting-tuner/scripts/merge-proposals.mjs [artifacts/tmp/edits.js] [--check]`
- `scripts/bake.mjs`: run ONLY for a complete `window.LightPresets` snapshot. FULL REPLACE of the
  `window.LightPresets` literal in `js/lighting/presets.js`; refuses `LightEdits`, and refuses fewer
  profiles than shipped unless `--force`.
  `node .claude/skills/lighting-tuner/scripts/bake.mjs artifacts/tmp/presets.txt [--check]`

Both take `--check` (dry run) and `--json`; neither commits or bumps cache. Read
[references/bake.md](references/bake.md) first.

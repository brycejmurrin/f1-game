---
name: asset-pack
description: "Use when tarmac or grass textures look garbled, flat or wrong, PBR materials (MAT layers, assets/pack, matTexMix) differ between GLX/TLX/WGX, or checking a GLB model or Blender room. Not exposure → lighting-tuner; liveries → garage-parts-livery; other render bugs → renderer-debug."
---

# Baked asset pack

Optional PBR material arrays in `assets/pack/` (albedo+roughness, normal+AO)
indexed by per-vertex **MAT id**, blended over the procedural look via
`matTexMix`. Tool: `tools/gen/assets.mjs`. Loader: `js/render/shared/assets.js`.

The pack's standing facts (ships ON, the `matTex(0)` A/B switch, all three backends)
live in AGENTS.md §Baked asset pack. Deep reference: `docs/research/ASSET-API-RESEARCH.md` (its CLI examples
lag; `node tools/gen/assets.mjs --help` lists the subcommands, its `KNOWN` table each one's flags).

**Start with `__apex.assets()`** (browser-only, parent session: `mcp-probe`/`apex_eval`; a subagent marks it
unverified and starts at the static trace). It splits the two causes of a flat look: `uploaded: false` (or
`supported: false`) means every surface is procedural, a pack-load problem for this skill; `uploaded: true`
with the look still flat is exposure/sheen → **lighting-tuner**.

A garbled, wrong-layer or wrong-colour material on any backend, TLX (`three`, the default) included,
belongs here (`references/workflow.md`, one-backend-only trace); other renderer
defects (black canvas, GPU errors, shaders) are **renderer-debug**.

A WGX `supported: false` is a device/feature miss, not "WGX has no pack."

**Agents cannot bake.** `.claude/settings.json` denies `node tools/gen/assets.mjs bake*`
(every `bake-*` subcommand); `verify` is the read-only check (`--help` lists all). A regenerate step is a hand-off:
write the exact command into the PR body for Bryce, or ask him for a grant (in a worker:
`needs-decision` plus one comment, skill `steward` §Lane 6).

## When to Use

- Planning a pack regeneration (`bake-synthetic`, Bryce runs it) or adding CC0 scan layers.
- Validate a room spec or draft a procedural Blender room: `python3 tools/assets/procedural-room.py validate tools/assets/procedural-room.example.json --out artifacts/unused` (`validate` checks the contract and writes nothing; `--out` is required but unused) (full flow: `docs/DESIGN-TOOLS.md` §Zero-spend room adapter).
- Check a GLB / glTF model: `node tools/assets/gltf-check.mjs <file.glb> --out scratch/<name>.json` (`--help`).
  Getting a GLB into the game is `bake-model <id> <file.glb>` (Bryce runs it: `bake*` is denied); no circuit
  consumes a baked model yet, scenery props are procedural (**scenery-dress**).
- Licence/hash/size guards (`verify`).
- Invisible / wrong / not-loading baked materials.
- Tuning `matTexMix` / `__apex.matTex` or tier (`hd`/`high`/`low`; `off` = the pack failed or the backend is unsupported, read `error`; `browser-bake` = layers baked in the browser by `adopt()` in `assets.js`, not the shipped PNGs).
- Aligning MAT ids across `TrackGeom.MAT`, `tools/gen/assets.mjs`, and shaders.

## When NOT to Use

- Cache-busting shell assets — the pack has **no `?v=`**; `node tools/gen/gen-shell.mjs --check` ([shell/cache](../check-changes/references/bump.md)) is
  for `js/`/`css/`/`index.html` tags only.
- Lighting-only tweaks with no pack change → **lighting-tuner**.

| Command / hook | Role |
|---|---|
| `node tools/gen/assets.mjs bake-synthetic` | Regenerate pack, no network (Bryce runs it) |
| `node tools/gen/assets.mjs verify` | Licence allow-list, md5, size budget; read-only, prints `verify: OK` |
| `__apex.assets()` (browser-only) | `{ supported, pack, uploaded, tier, layers, error, … }` |
| `__apex.matTex(v?)` (browser-only) | Blend 0..1; same as `lightTune({ matTexMix })` |

Verify: edit check `node --test tests/unit/assets-pack.test.mjs tests/unit/mat-lockstep.test.mjs` plus
`node tools/assets/mat-lockstep.mjs` (`lockstep: OK`), then the AGENTS.md loop; the browser spec
`tests/specs/assets-api.spec.js` runs on CI in the group `pick-tests.mjs` names (workflow step 7).


## Load on demand

- MAT-slot lockstep, bake/A/B, one-backend-only garble trace, mistakes →
  [references/workflow.md](references/workflow.md).
- MAT-id drift: `node tools/assets/mat-lockstep.mjs [--live assets.json]` (workflow step 1); exit 1 on drift.

## Local 3D authoring

Room drafts and glTF checks (flows in [DESIGN-TOOLS](../../../docs/DESIGN-TOOLS.md)) are authoring
evidence, not the material-array loader. Primitive drafts are not final assets: keep the
Function/Form/Runtime review gates.

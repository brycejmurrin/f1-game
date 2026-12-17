---
name: scenery-dress
description: "Use when adding/fixing track scenery: buildings, trees, grandstands, barriers, billboards, floodlight masts, gantries/footbridges (overheadSpan), props that float/sink/vanish, scenery(api), TrackGraph.instance/parity, batches()/bakeOnly. Not lighting → lighting-tuner; real places → survey-track."
---

# Dress a circuit's scenery

`buildProps` (`js/track/scenery/*.js`, orchestrated by `js/track/tracks.js`)
calls `def.scenery(api)` then merges one mesh. Full reference: `docs/SCENERY-API.md`.
The `api` surface is a FROZEN contract — its home is `js/track/AGENTS.md`; adding a member
means updating `tests/unit/scenery-api-contract.test.mjs` in the same commit.


## Placement model

Node-based helpers take `(k, side, dist, …)`:
- `k` — node index `0 … n-1`. Lap fraction: `Math.round(s * n) % n`.
- `side` — `-1` left / `+1` right of racing direction.
- `dist` — metres **beyond the road edge**.
- `s` — lap fraction `0 → 1` where helpers take it.
- Exceptions: `grandstand` / `grandstandEx` take a lap fraction `(s,side,...)`; range helpers take fraction
  endpoints; raw primitives take world coordinates.

Destructure `out` from `api` first; `verify-track` catches a `scenery()` throw.

`K(s)` is AUTHORED-frame: pass it straight through to a wrapped helper — but a RAW read
(`px/py/pz/hw[k]`, `groundYAt(k, …)`) stays in the ENGINE frame. Frames, `along()` and the `_sceneryShift`
print command: [references/rules.md](references/rules.md) §Frames (one home; rule:
`js/track/CLAUDE.md`).

## Helper families

- **Trackside boxes:** `place`, `prop`, `backdrop`, `groundPlane`.
- **Vegetation:** `tree`, `pine`/`conifer`, `palm`, `bush`, `hedge`,
  `forestEdge`.
- **Structures:** `building`, `tower`, `grandstand`, `billboard`, `gantry`,
  `marshalPost`.
- **Over the track** (footbridge, gantry, bridge deck): `overheadSpan(spec)` only, never raw boxes — it
  checks the declared `clearance` (≥ 4.8 m) and the support feet; `startLights: true` makes it the start
  gantry (`docs/SCENERY-API.md` helper table). Moving the road under it → **new-track**.
- **Barriers** (tighten the driving boundary; trees/lamps must never book one — keep furniture clear of the
  collision edge): `wall`, `fence`, `guardrail`, `tyreWall`.
- **Terrain/raw:** `mountain`, `addBox`/`addCyl`/`addCone`/`addPrism`/
  `addPyramid`/`addFrustum`.
- **Utilities:** `every`, `along` (walk nodes `s0→s1` every ~`stepM` — the per-tree loop), `hash`,
  `K`, `anchor`, `onTrack`.
- **Ground and reservation** (`docs/SCENERY-API.md` §Reserving ground, §Grounding): `groundYAt(k, …)` is a
  NODE query; `terrainYAt(x, z)` is the WORLD-XZ ground (null off the ribbon) — use it once a
  placement leaves the centreline; `groundUnder`, `seat` / `foundation`; `indexSolid` reserves a
  footprint BEFORE you plant around it; `recordBarrier` books a barrier line. A FOOT's height is
  `groundAt(x, z, { size, basis, pick, fallback })`, never raw `terrainYAt` (a test only; the
  `scenery-terrainyat-ratchet` test lets the per-file count only fall, #7333).
- **Floodlight masts/lamps:** the generic mast pass owns ordinary lamps; a hand-modelled
  luminaire uses `lampPost(spec)` (`docs/SCENERY-API.md`). Whether lights FIRE
  (dusk/dawn/night gate, lamp cap) → **lighting-tuner**.

The triage takes ~30 s (all seven node-VM checks; it ignores `--checks`); `node tools/track/audit-circuit.cjs <id> --checks a,b`
runs a subset (~7 s). Run the triage as ONE background task logging to `artifacts/logs/` (AGENTS.md rule 4).
```sh
node tools/track/scenery-triage.cjs <id>  # audit-circuit, then on a float/ground FAIL the --why source lines (--force: when green)
node tools/track/audit-circuit.cjs <id> --checks float,ground   # while iterating; drop --checks for the final verdict
```

Grounded = `node tools/track/audit-circuit.cjs <id>` ends `= audit-circuit <id>: ok`. Its `WARN ground … footprint warnings N, unjudged
samples M (advisory)` line does not fail it (the header of `tools/track/audit-circuit.cjs` names each check's baseline).
Props triangles (`tools/track/props-tris-baseline.json`, gated by `tests/unit/props-tri-ratchet.test.mjs`) fail both
ways: past +0.5 % raise that circuit's row in a commit that says why; under 99 % (a float fix that drops a span) the
row is STALE — lower it in the same commit. Then `npm run gen:check`
([shell/cache](../check-changes/references/bump.md)). The rest is the PR's CI: `node tools/ci/pick-tests.mjs`
names the groups (`circuits`, plus `sweeps` for an engine edit).

**Built on demand:** `tools/shot/scenery-locations.json` is gitignored (`ON_DEMAND_PATHS`, AGENTS.md rule 11): its
reader rebuilds it, or run `node tools/gen/ensure-built.mjs --with tools/shot/scenery-locations.json`.

Visual: **playwright-probe** `node tools/shot/shot.mjs` (browser steps are parent-only, AGENTS.md rule 10).
Picture-driven realism vs the real place → **survey-track**.

## Load on demand

- Floating/sunk prop fix (find the emitter, footing, a floating `forestEdge` treeline, engine-fix gates) →
  [references/float-fix.md](references/float-fix.md).
- Denser vegetation (forestEdge `density`, `dressingExclusions`, an exclusion-aware `along()` rank) →
  [references/rules.md](references/rules.md) §Denser vegetation.
- Rejection / engine-only `rejBox` / `RAW.*` / vertex budget / trees vs barriers →
  [references/rules.md](references/rules.md).
- A new LOD kind (scaffolding, validation) → [Scenery API §LOD](../../../docs/SCENERY-API.md#lod).
- `TrackGraph.instance` migration, `apex_graph_parity` / `BASE=` parity,
  `batches()` / `bakeOnly`, `__apex.trackGraph()` stats →
  [references/instancing.md](references/instancing.md).

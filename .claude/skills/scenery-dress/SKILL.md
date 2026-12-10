---
name: scenery-dress
description: "Use when adding or fixing track scenery: buildings, trees, grandstands, barriers, billboards, floodlight masts, props that float, sink or vanish, a circuit scenery(api) callback, TrackGraph.instance migration, graph parity, batches()/bakeOnly. Not lamps → lighting-tuner; real places → survey-track."
---

# Dress a circuit's scenery

`buildProps` (`js/track/scenery/*.js`, orchestrated by `js/track/tracks.js`)
calls `def.scenery(api)` then merges one mesh. Full reference: `docs/SCENERY-API.md`.
The `api` surface is a FROZEN contract — its home is `js/track/AGENTS.md`; adding a member
means updating `tests/unit/scenery-api-contract.test.mjs` in the same commit.

For LOD kind scaffolding and validation, see [Scenery API §LOD](../../../docs/SCENERY-API.md#lod).

## Placement model

Node-based helpers take `(k, side, dist, …)`:
- `k` — node index `0 … n-1`. Lap fraction: `Math.round(s * n) % n`.
- `side` — `-1` left / `+1` right of racing direction.
- `dist` — metres **beyond the road edge**.
- `s` — lap fraction `0 → 1` where helpers take it.

Destructure `out` from `api` first; `verify-track` catches a `scenery()` throw.

`K(s)` is AUTHORED-frame: pass it straight through to a wrapped helper — but a RAW read
(`px/py/pz/hw[k]`, `groundYAt(k, …)`) stays in the ENGINE frame. Frames, `along()` and the `_sceneryShift`
print command: [references/rules.md](references/rules.md) §Frames (one home; rule:
`js/circuits/CLAUDE.md`).

## Helper families

- **Trackside boxes:** `place`, `prop`, `backdrop`, `groundPlane`.
- **Vegetation:** `tree`, `pine`/`conifer`, `palm`, `bush`, `hedge`,
  `forestEdge`.
- **Structures:** `building`, `tower`, `grandstand`, `billboard`, `gantry`,
  `marshalPost`.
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
- Argument kinds: `grandstand` / `grandstandEx` take a lap fraction `(s,side,...)`; range
  helpers take fraction endpoints; raw primitives take world coordinates.
- **Floodlight masts/lamps:** the generic mast pass owns ordinary lamps; a hand-modelled
  luminaire uses `lampPost(spec)` (`docs/SCENERY-API.md`). Whether lights FIRE
  (dusk/dawn/night gate, lamp cap) → **lighting-tuner**.

```sh
node tools/track/audit-circuit.cjs <id>     # node-VM, seconds: verify + every per-circuit audit vs its baseline, one verdict
node tools/track/float-audit.cjs <id> --why # on a FAIL: the emitting source line (ground-audit / clip-audit take --why too)
```

Grounded = `audit-circuit.cjs <id>` ends `= audit-circuit <id>: ok` (a `WARN ground` row is the footprint advisory
and does not fail it; the comment block at the top of `tools/track/audit-circuit.cjs` names each check's baseline); a denser circuit raises the
props-tris baseline (`tests/unit/props-tri-ratchet.test.mjs`) in a commit that says why. Then `npm run gen:check`
([shell/cache](../check-changes/references/bump.md)). The rest is the PR's CI: `node tools/ci/pick-tests.mjs`
names the groups (`circuits`, plus `sweeps` for an engine edit); a whole group (`remote-group.mjs`) is Bryce's opt-in.

**Built on demand:** `tools/shot/scenery-locations.json` is gitignored (`ON_DEMAND_PATHS` in
`tools/lib/generated-paths.mjs`): its reader rebuilds a stale copy (`node tools/gen/ensure-built.mjs --with
tools/shot/scenery-locations.json`), and the merge gate builds it on the merge. Never commit or hand-edit it.

Visual: **playwright-probe** `shot.mjs` (browser steps are parent-only, AGENTS.md rule 10).
A floating or sunk prop is fixed HERE ([float-fix.md](references/float-fix.md)); picture-driven realism vs the real
place → **survey-track**.

## Load on demand

- Floating/sunk prop fix (find the emitter, footing, a floating `forestEdge` treeline, engine-fix gates) →
  [references/float-fix.md](references/float-fix.md).
- Denser vegetation (forestEdge `density`, `dressingExclusions`, an exclusion-aware `along()` rank) →
  [references/rules.md](references/rules.md) §Denser vegetation.
- Rejection / engine-only `rejBox` / `RAW.*` / vertex budget / trees vs barriers →
  [references/rules.md](references/rules.md).
- `TrackGraph.instance` migration, `apex_graph_parity` / `BASE=` parity,
  `batches()` / `bakeOnly`, `__apex.trackGraph()` stats →
  [references/instancing.md](references/instancing.md).

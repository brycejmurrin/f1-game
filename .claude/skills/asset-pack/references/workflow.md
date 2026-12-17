# Asset-pack bake, MAT layers, mistakes

Load this when regenerating the pack, adding a CC0 layer, or chasing a MAT-id
mismatch.

## Contents
- MAT layers
- Workflow
- One material garbled on ONE backend (e.g. grass, TLX only)
- Common mistakes

## MAT layers

One slot per `TrackGeom.MAT` id (`js/track/core/geom.js`, `MAT.FLAT` … `MAT.ASPHALT`). `MAT_LAYERS` is a
hand literal in TWO files: `js/render/shared/assets.js` (pinned by `tests/unit/assets-pack.test.mjs`, "the
shader's layer count matches the MAT table size", which also pins every backend's shader/uniform sizing literal
to it) and `tools/gen/assets.mjs` (which that test does not read; `tools/assets/mat-lockstep.mjs` is its gate).
Edit both when the MAT count changes;
a missed shader literal silently reads the extra layer's scale as `0.0` (GLX) or drops it (TLX/WGX).

**Never bake:** `GLASS`, `FLAG`, `FLAT` — glass needs mirror read; flags are
vertex-displaced; FLAT is the no-material id.

## Workflow

1. **Check MAT lockstep statically** (Node, writes nothing):
   ```sh
   node tools/assets/mat-lockstep.mjs            # table of TrackGeom.MAT, both MAT_LAYERS, SCALES, manifest layers
   node tools/assets/mat-lockstep.mjs --live assets.json   # plus a saved __apex.assets() (uploaded scales)
   ```
   `lockstep: OK`, exit 0; exit 1 names the drifting row. A scale on the wrong index, or `0` where the
   manifest has a layer, is MAT-id drift between `TrackGeom.MAT` and the pack, not a texture problem.

2. **Inspect live state** after a track load (BROWSER-ONLY):
   ```js
   __apex.assets()
   __apex.matTex()
   __apex.lightTune({ matTexMix: 0.5 })
   ```
   Wrong layer on a surface: save `__apex.assets()` (its `scales[m]` is the per-MAT scale the backend
   holds) and feed it to `mat-lockstep.mjs --live` (step 1).

3. **Check the pack offline** (Node only, writes nothing; expect
   `verify: OK` under the budget it prints; `tests/unit/assets-pack.test.mjs` is the
   guard incl. MAT-id lockstep) — or **regenerate synthetic pack**
   (no network; rewrites `assets/pack/`, `git checkout -- assets/pack` undoes; Bryce runs it):
   ```sh
   node tools/gen/assets.mjs bake-synthetic
   node tools/gen/assets.mjs verify
   ```
   `verify` enforces the licence allow-list, recorded hashes, PNG and tier consistency, and the
   size budget (`tools/gen/assets.mjs` `verify`).

4. **A/B the blend** without reloading JS (BROWSER-ONLY: `__apex` needs a live
   page — `mcp-probe`, or `apex_eval`; no Node-VM route). Tarmac is `MAT.ASPHALT`, so
   `matTex(0)` vs `matTex(1)` on any track is the textured-vs-procedural tarmac
   A/B; confirm `__apex.assets()` reads `supported:true, uploaded:true` first,
   else both arms are procedural and the A/B proves nothing:
   ```js
   __apex.matTex(0)   // procedural-only
   __apex.matTex(1)   // full baked detail (triggers load if needed)
   ```
   Blend is **multiplicative** — per-track tarmac tint and racing-line wear
   survive.

5. **Review generated 4×4 atlas material** in an owner-only experiment. Bryce runs
   `node tools/gen/assets.mjs bake-atlas --preset generated` with `APEX_PACK_DIR`
   set to an isolated copy of the pack. The preset leaves ASPHALT unmapped and
   records each layer's `generated:<file>#col,row` source. The current shipping
   allow-list makes `verify` reject the preset's `LicenseRef-AI-Generated-OpenAI`
   layers even in the isolated pack. See the [atlas source and licence policy](../../../../assets/atlases/README.md).
   For a custom tile map, pair `--map BRICK=1,0` with `--albedo <png>` to supply
   the albedo sheet. The shipped material sources are listed in
   `assets/pack/manifest.json` under `materials.layers`.

6. **Add a real CC0 layer** — tool-driven; the manifest is tool-written, never hand-edited (every MAT already
   owns a slot, so a copied entry adds no pixels):
   ```sh
   node tools/gen/assets.mjs search <type> <query>          # CC0 candidates (Poly Haven, ambientCG)
   node tools/gen/assets.mjs fetch <MAT> <host:id> [--res 1k]   # source maps -> assets/pack/src/<mat>/ (gitignored)
   node tools/gen/assets.mjs bake-material <MAT> <dir>      # Bryce runs it (bake* denied): strips + manifest layer
   node tools/gen/assets.mjs verify
   ```
   `bake-material` rewrites the strip PNGs and that MAT's `materials.layers` entry (and the low/hd tiers).
   `scale` is world metres per tile (no `worldTile` field; manifest and `SCALES` both call it `scale`).

7. **Validate**:
   ```sh
   node --test tests/unit/assets-pack.test.mjs tests/unit/mat-lockstep.test.mjs
   node tools/assets/mat-lockstep.mjs
   node tools/ci/pick-tests.mjs                # the browser group(s) this change needs
   ```
   `tests/specs/assets-api.spec.js` is a browser spec: CI runs it (AGENTS.md rule 5).
   Visual: **lighting-tuner** or **renderer-debug** on a track
   with varied surfaces.

8. **Ship** — commit `assets/pack/` when regenerated. Nothing to bump
   ([shell/cache](../../check-changes/references/bump.md): `?v=dev`, no bump); run
   `node tools/gen/gen-shell.mjs --check` if you touched `js/` or `css/`. Pack
   URLs rely on the network-first manifest and its `?h=<md5>` file URLs (`sw.js`), not shell `?v=`.

## One material garbled on ONE backend (e.g. grass, TLX only)

Static trace, no browser (line anchors drift — grep the names). Every backend
does `tex = array[layer = MAT id]`, `uv = wp.xz / scale[mid]` (the `matWallLike`
ids use `(wp.x|wp.z, wp.y)`), `albedo * tex.rgb * 2`, only for
mid 1..top MAT id with scale > 0 — the same numbers in `glsl-lit.js` `matTexUV`,
`wgsl-chunks.js` `matTexUV`/`matUvLit`, `tsl-lit.js` `matTexUV`/`matTexLayer`.
Whole road/surface wrong colour (single id, e.g. tarmac = `MAT.ASPHALT`, not a seam)? First A/B
`matTex(0)` vs `matTex(1)` per backend (Workflow step 4), then check the per-track tarmac
tint, `colorSpace = NoColorSpace` on the array (no sRGB decode), and the TLX road texture
sample: `matTexLayer` (a clamp to the MAT range) and `matAlbedoNode.sample(uv).grad(uvDx, uvDy).depth(int(matTexLayer(mid)))` in
`tsl-lit.js` (`lgRoad` there, and the `opts.surfaceId` road check in `tlx.js`, are the road-LAMP gate, not the texture). Mixed-id seams:
Diff these seams, in order:
1. **Layer index**: TLX `surfaceId = floor(matA + 0.5)` where `matA` is a SMOOTH
   `attribute("mat")` (GLX/WGX: `flat vMat`), so a triangle spanning two
   materials interpolates the id and samples a neighbouring layer; then
   `.depth(int(matTexLayer(mid)))` truncates. First suspect for mixed-id seams.
2. **Sampling state** (`tlx-matpack.js` `createTextureArray` vs the 1x1 placeholders
   `grey()`): wrap, filter and anisotropy must match or WGSL
   compiles a `textureLoad` edge-texel read (flat grass/asphalt on WebGPU).
   Pinned by `gfx-backend-canary.test.mjs` "TLX placeholder material arrays…".
3. **Pixel bytes**: TLX fills the layer bytes through `Assets.readLayerBytesAsync` (the DEFAULT:
   PIXEL_PACK_BUFFER + fence); a layer it refuses drops to `fill2dLayer` (2d canvas, colour-managed, so
   that layer flattens toward grey). `localStorage apex26.tlxPackAsync = "0"` forces the old sync
   `readbackTextureLayers` path — that is the A/B (all three in `tlx-matpack.js`). A wrong-but-not-flat pack = check
   those bytes and the layer order. The array is a `DataArrayTexture` (no `flipY`; GLX resets `UNPACK_FLIP_Y` to
   false for `texSubImage3D`).
4. **Bake side**: the layer itself (`tools/gen/assets.mjs` GRASS row of
   `ATLAS_PRESETS.generated`, `SCALES`). If GLX/WGX look right it is not this.

Parity gates (all static): `tests/unit/assets-pack.test.mjs` (pins `MAT_LAYERS`, `uMatTexScale` and manifest
ids; inspect GLX/TLX/WGX together when changing the MAT count), `mat-lockstep.mjs`, the canary tests
above and `webgpu-lifecycle.test.mjs` (WGX `textureSample` uniform-CF).
Per-backend pixel truth is BROWSER-ONLY: `matTex(0)` vs `matTex(1)` per
backend, `__apex.assets()` `uploaded:true`. Record which of 1-4 was ruled out.

## Common mistakes

- Assuming upload alone changes the render — `matTexMix` must be > 0
  (it ships ON: AGENTS.md). The pack is fetched at the first idle slice after boot
  regardless (game.js `kickPack`); at 0 it is uploaded but blends nothing.
- MAT id drift — run `node tools/assets/mat-lockstep.mjs` (Workflow step 1), not a hand grep.
- Baking GLASS/FLAG/FLAT.
- Skipping `verify` — licence or md5 drift fails CI via
  `tests/unit/assets-pack.test.mjs`.
- Bumping `?v=` for pack-only changes.
- Rebaking or editing the pack under an open page (or mid test run) — it keeps the arrays it uploaded; reload
  it. (`sw.js` `/assets/pack/` branch: manifest network-first, `?h=<md5>` files cache-first by content.)
- Normal maps missing — every tier ships a normal strip; read `__apex.assets().normal` (`false` = the normal
  strip failed to fetch or decode), not `tier`.

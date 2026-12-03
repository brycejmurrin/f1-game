# Bloat hunt — CSS, assets, comments (2026-12-02)

Kind: measurement · Re-measure-by: 2027-03-01
Summary: Five unfetched pack models (22,290 B), two crown-pinned LODs, and CSS comments that still name js/game/.

Read-only survey of unused CSS selectors, unreferenced files under `assets/`, and stale comments. Deploy tip read: `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0`. Ranked by bytes that can leave the tree. Shipped CSS comments are not in the ranking: `tools/desktop/minify.mjs` `minifyCss` strips `/* */` on the default Pages stage, so comment bytes are repo and dev-server cost only.

Tools used: lsp 15 · grep 38 · read 32 · subagents 8

## Ranked rows

| # | Bytes | Where | What |
|---|------:|-------|------|
| 1 | 22,290 | `assets/pack/manifest.json:427` and the five bins | Five pack models no scenery source quotes, so the race path never fetches them |
| 2 | 2,449 | `assets/pack/manifest.json:712` `pine_lod1`, `:742` `tree_lod1` | LOD bins no circuit places; the crown test still loads them |
| 3 | 173 shipped | `css/overlays.css:965` and `:973` | `#vsfriend .vs-codebox` rules keyed on `maxlength="64"`, which no input has |
| 4 | 0 shipped | comments in `css/` and `js/ui/sheet-shape.js:50` | Comments name `js/game/*.js` or put `.pane-pair` in `css/components.css` |

### 1. Five Kenney / palm bins never quoted (22,290 B)

What/where:

- `assets/pack/models/k_grandstand.bin:1` (6,530) — key `assets/pack/manifest.json:472`
- `assets/pack/models/k_tentclosed.bin:1` (5,036) — `manifest.json:652`
- `assets/pack/models/k_billboard.bin:1` (4,884) — `manifest.json:427`
- `assets/pack/models/k_tent.bin:1` (3,968) — `manifest.json:637`
- `assets/pack/models/palm_lod1.bin:1` (1,872) — `manifest.json:772`

Mechanism: `Assets.modelsReady` (`js/render/shared/assets.js:1104`) is the only caller of `loadModels` (`lsp_callers` at `:1078` → one use, `modelsReady`). Both live callers pass scenery source (`lsp_callers` `modelsReady` → `js/core/lazy-bundles.js:285` `sceneryModels`, `js/track/build-worker.js:201`). `_idsNamedIn` (`assets.js:1028`) keeps only quoted strings that are manifest keys. A repo grep for the five quoted ids in `*.js`, `*.mjs`, `*.cjs`, and `*.html` returned no hits. Longer neighbours (`k_tentlong`, `k_tentclosedlong`, `k_grandstandawning`, `k_billboardlow`, `palm_lod0`) are quoted and are a different id. `sw.js` has no `pack/models/` entries, so the precache does not ship the bins either.

Player impact: none on the race path. Payoff is 22,290 bytes in git plus the matching `manifest.json` entries (and the credits / `data/packs/model-index.json` rows if those are regenerated with the manifest).

Fix: drop the five ids from the manifest and delete the bins in one change. Pin: a unit test that every `manifest.models` id appears as a quoted string in `js/circuits/` or `js/track/`, with no silent allow-list.

Risk: a caller of `modelsReady(timeout)` with `src` omitted still runs `loadModels()`, which fetches every key (`assets.js:1084`). Nothing in js/ does that today (`lsp_callers` of `loadModels` is only `modelsReady`).

Collides: `search/issues` for open PRs naming these ids returned 0.

### 2. `pine_lod1` and `tree_lod1` (2,449 B) — pinned, not placed

What/where: `assets/pack/models/pine_lod1.bin:1` (1,181), `tree_lod1.bin:1` (1,268). Manifest keys `assets/pack/manifest.json:712` and `:742`.

Mechanism: same fetch filter as row 1. The only quoted hits are `tests/unit/baked-model-instancing.test.mjs:229`, which asserts both LODs keep a crown (`foliage >= wood`, width ≥ 30% of height). `TrackDetail.TREE_MODELS` (`js/track/scenery/detail.js:54`) is `pine_lod0`, `tree_lod0`, `palm_lod0` only. `palm_lod1` is not in that test (it is row 1).

Player impact: not fetched on the race path. Payoff 2,449 bytes if the bake pin is retired with the bins.

Fix: either leave them as the crown pin, or delete the bins and drop those two ids from the test in the same commit.

Risk: deleting the bins alone fails `baked-model-instancing.test.mjs`.

Collides: no open PR hit.

### 3. `maxlength="64"` never matches (173 B, shipped)

What/where: `css/overlays.css:965` (`#vsfriend .vs-codebox:not([maxlength="64"])`, 74 B) and `:973` (`#vsfriend .vs-codebox[maxlength="64"]`, 99 B).

Mechanism: `index.html:2721` sets `maxlength="12"` on `#vs-code-in.vs-codebox`. No `maxlength="64"` in `index.html`, `controller.html`, or `js/`. The `:not(...)` rule therefore matches every `.vs-codebox` and only sets `--touch-field-size: 22px`. The `14px` rule never matches. These are rules, so `minifyCss` keeps them.

Player impact: 173 bytes on the overlays sheet. The room-code field does not get the 14px treatment the selector was written for.

Fix: set `--touch-field-size: 22px` on `#vsfriend .vs-codebox` and delete both attribute selectors.

Test: a unit grep that `#vsfriend .vs-codebox[maxlength=` names a `maxlength` value present on that input in `index.html`.

Risk: low. Confirm no script sets `maxlength` to 64 after paint (grep of `js/` found none).

Collides: no open PR hit.

### 4. CSS comments still name `js/game/`, and `.pane-pair` is not in `components.css`

What/where (the path does not exist; the real file does):

| Cite | Real home |
|------|-----------|
| `css/components.css:353`, `css/tokens.css:130`, `css/tokens.css:140` `js/game/scrollfade.js` | `js/ui/scroll-fade.js` (toggles `.sf-t` at `:135`) |
| `css/tokens.css:161`, `:172`, `:311`, `css/carsetup.css:1752`, `css/overlays.css:1681` `js/game/sheetshape.js` | `js/ui/sheet-shape.js` |
| `css/dialog-platform.css:4`, `css/dialogs.css:152` `js/game/topmodal.js` | `js/ui/modal.js` (`TopModal`, `lsp_symbols`) |
| `css/overlays.css:670` `js/game/uilayers.js` | `js/ui/layers.js` (`window.UiLayers`) |
| `css/tuner.css:155` `js/game/tuner.js` `closeLightTuner` | `js/lighting/tuner-panel.js:467` and `js/lighting/tuner-boot.js:23` (`lsp_symbols closeLightTuner`) |
| `css/tokens.css:787` `js/car/teams.js` | `js/data/teams.js` |
| `css/settings-controls.css:460`, `css/tuner.css:695` `js/ui/opt-group.js` | no file and no `OptGroup` symbol |
| `css/tokens.css:185` `js/game/menus.js` chip-height | no `chip-height` symbol in `js/` |
| `js/ui/sheet-shape.js:50`, `css/career.css:87`, `css/career.css:118`, `css/carsetup.css:1062` say `.pane-pair` is in `css/components.css` | the rules are `css/overlays.css:1720`. `css/components.css` has no `.pane-pair` |
| `js/ui/sheet-shape.js:52` and `css/career.css:118` still list `#select` as a `.pane-pair` user | `index.html:2579` `#sel-inner` is `class="sheet"` only; `css/select.css:11` says the primitive is no longer used. `#cr-inner` and `#cs-inner` still wear it |

Mechanism: the 2026-09 move left the design comments pointing at `js/game/`. `minifyCss` drops them from the staged site, so the player does not download the wrong path.

Player impact: none. Payoff is the next editor opening a path that 404s. Also present tense and wrong: `js/render/shared/assets.js:1102` says the closure names "29 of 77" models; `manifest.models` has 28 keys. The past-tense line at `js/core/lazy-bundles.js:283` ("used to prefetch all 77") can stay.

Fix: replace each cite with the real path. Do not delete the measurement comments to chase bytes.

Test: none needed beyond the dated note. A grep guard for `js/game/` inside `css/` would catch a regression.

Risk: low. The comments are load-bearing explanations; only the path is wrong.

Collides: no open PR hit on `sheetshape`.

## Checked and not a finding

- Dead classes: `docs/COMPONENTS.md` §Dead classes is empty. `node --test tests/unit/component-inventory.test.mjs` — 6 pass, 0 fail, on this tip.
- Custom properties: 371 defined across `css/`, 0 with no consumer outside the declaration (`var()` / other uses). `@keyframes`: 28 defined, 0 whose name appears only at the definition.
- Selectors that looked unused and are not: `#learn-studio` is `learn/**`; `#visor-bend-*` are SVG filter urls; `#ps-look-room|crew|mood` are built as `"ps-look-" + key` in `js/ui/photo-studio-ui.js:355`; `#pm-files-save|restore|share` are asserted in `tests/unit/settings-export.test.mjs`.
- `assets/atlases/` (15,050,599 B) is already off the Pages stage (`tools/desktop/stage-files.mjs:46` `STAGE_EXCLUDE`). `assets/atlases/README.md:6` says the game never fetches them; `tools/gen/assets.mjs` still names them as `bake-atlas` inputs, and the README leaves the AI-generated licence to the owner. Not a new delete.
- `assets/source/garage-entrance-camera-proposal.blend` (792,148 B) is the `--source` named in `docs/notes/GARAGE-ENTRANCE-BLENDER.md:9`. `assets/source/` is `STAGE_EXCLUDE` (`stage-files.mjs:48`). Not unreferenced.
- `assets/voice/` (~108 MB): every stem matches `VoicePack.packFor` (`js/audio/voice-pack.js:41`, `VOICES` at `:27`, `lsp_references` of `packFor` → `js/audio/radio-voice.js:398`). Opus files are named inside the sibling json and fetched only when the probe decodes Opus (`voice-pack.js:249-271`); the `.bin` MP3 stays the fallback. Both encodings are live.
- Music and `assets/sfx/f1_engine.mp3` are named from `js/audio/soundtrack.js` and `js/audio/engine.js`. Stills use both sizes (`js/ui/select-screen.js:1116` srcset). Atlases are bake inputs in `tools/gen/assets.mjs` and `stageExcluded`. `assets/source/*.blend` are the Blender sources named by the generator scripts. `assets/telemetry/source/Silverstone-*.csv` are read by `assets/telemetry/source/build.mjs` via `'Silverstone-' + kind + '.csv'`.
- No `TODO` / `FIXME` in `js/` or `css/`. The two `TODO`s in `tools/check/vstd-lint.mjs:71` and `tools/check/tree-counts.mjs:295` still wait on an `all-lazy-rosters` helper (`lsp_symbols allLazy` = no symbol), so they are open, not stale.
- No byte-identical asset pairs ≥ 500 B outside `assets/voice/`.

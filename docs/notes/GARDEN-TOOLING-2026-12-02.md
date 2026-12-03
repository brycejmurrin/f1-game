# GARDEN-TOOLING — 2026-12-02

Kind: design · Re-measure-by: 2027-01-02

Gardener survey of `tools/` (except `tools/ci/**`) and `tests/` structure. Read-only: the output is this note and one tracking issue. No behaviour change.

Deploy tip read: `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0` (merge of #8322, 2026-12-02 22:02 PT).

**Census.** `node tools/check/ratchets.mjs --json` → `ok: true`, 50 rows, `over` and `loose` empty. No `tools/` or `tests/` file ceiling except `tools/ci/pick-tests.mjs` `blanketOnlyRoutes` 2/2, which is outside this slice.

**LSP.** apex-lsp outlines a `tools/*.mjs` file. Cross-file `lsp_callers` / `lsp_references` are PARTIAL: `tools/` is outside jsconfig, so importers are not indexed. `lsp_callers` on `parseFlags` (`tools/lib/cli-args.mjs:38`) returned 0 uses and named 37 other files via its git-grep hint. That argv row is already on #7151. Ranked numbers below are body comparisons (Read or finding-verifier), and the LSP query is cited where one was run.

**Not re-reported.** Closed plans #6456, #7408, #7404, and the still-open tooling lines on #7151 (one VM loader, one gh transport, one deploy-branch constant, `flag()` / `cli-args`, DOM and storage fakes, chromium launch path). Also #7408.19 (`ps` / `/proc` parsers), #7408.21 (`median`), #7408.8–11 and #7408.18–25. `makeStorage` copies and hand-rolled `flag()` in `tools/perf` and `tools/desktop` were still live and stayed off this list.

**Late returns.** `tools/check`, `tools/shot`, and `tools/track` reported after the first push. Rows 13–16 are the new copies confirmed from those reports. `flag()` readers, the #7408.10 boot-and-race helper, and the #7408.9 source walks in those reports are not repeated.

**Collides.** Open-PR search for these filenames hit only #8305 (`guards-record`), which edits `tests/groups.json` and two CI unit tests, not the files below.

## Ranked checklist (payoff ÷ risk)

Only rows confirmed on this tree are ranked.

### 1. One menu catalog

- What/where: `tools/ui/menu-screens.mjs:91` (`export const SCREENS`, async `open`), `tools/ui/flows/core.mjs:41` (click chains, subset), `tools/ui/css-play.mjs:47` (clicks object). `css-play.mjs:46` says its ids are a subset of the layout-audit list. `flows/core.mjs` and `css-play.mjs` do not import `menu-screens.mjs`. Verifier claim 1.
- Hurts: a new title door lands in one tool and the other two keep the old click.
- Payoff: menu probes and captures stay on the same doors.
- Shape: one id / root / first-click table. Each tool keeps its own opener (async function vs selector list). Lists that are intentionally shorter stay a named subset, with a test that every subset id exists on the full catalog.
- Pin first: a unit test that `select`, `settings`, `career`, `datahub` agree on root and first click across the three tables.
- Risk: med. The openers are different shapes on purpose.
- Collides: none found.

### 2. Screen settle has already drifted

- What/where: `tools/ui/menu-capture.mjs:158` `waitScreenReady` waits on `menuReady`, then for `select` also waits `previewMapSettled`. `tools/ui/layout-audit.mjs:858` repeats `waitForFunction(menuReady, screen.root, { polling: 100, timeout: 5000 })` and the 150 ms timeout, and does not call `waitScreenReady`. Verifier claim 2.
- Hurts: the select-map settle lives in one tool. Layout audit can measure the map mid-load.
- Payoff: one settle helper for every menu capture.
- Shape: layout-audit calls `waitScreenReady`. Keep the audit-only reload path above it.
- Pin first: existing layout-audit / menu-capture tests, plus one select cell that asserts the map wait ran.
- Risk: low.
- Collides: none found.

### 3. Closed-loop driver law, five spellings

- What/where: dry constants `VMAX = 94`, `A_LAT = 13`, `A_BRAKE = 24`, `KP = 2.4` and `DISTS` from 5 to 160 step 6 at `tools/gfx/gpu-game-check.mjs:588`, `tools/gfx/live-frame-census.mjs:108` (comment names gpu-game-check), `tests/specs/autopilot.spec.js:64` and `:100` and `:115`, `tests/specs/perf-frametime.spec.js:73`. `js/perf/soak-run.js:37` has the same `DISTS` and dry pair, and a wet pair `A_LAT_WET = 9`, `A_BRAKE_WET = 16` the gfx copies do not have. `lsp_symbols` does not index these locals; the lines were read.
- Hurts: a braking-envelope tweak in the spec can leave the censuses and the soak on the old law. The wet pair is a real second policy.
- Payoff: perf gates and the soak drive the same dry law.
- Shape: one exported dry tuple and one wet tuple. Callers pick. Record the wet pair; do not fold it into the dry numbers.
- Pin first: a table test of the five sites' dry constants, and soak-run's wet pair, as they are today.
- Risk: high. These numbers drive the car in tests and in `SoakRun`. A carve copies the constants; it does not retune them.
- Collides: none found. A carve that touches `js/perf/soak-run.js` waits on whatever PR owns that file.

### 4. Car mesh queries copied into the fit audit

- What/where: `tools/car/parts-sweep.mjs:301` `distPointTri` and `:445` `visibleTris` (`VIS_N = 192`, `VIS_EPS = 0.02`). `tools/car/lib/fit-geom.mjs:253` `closestOnTri` and `:294` `visibleMask` (`VIS_N = 448`, `VIS_EPS = 0.006`). Each file's comment names the other. The fit raster also snaps the frame to a 5 cm grid (`fit-geom.mjs:298`).
- Hurts: an Ericson region fix or a visibility-direction fix has to land twice, and the fit audit can silently disagree with parts-sweep.
- Payoff: one closest-point and one ortho mask, with the two resolutions passed in.
- Shape: `closestPointOnTri` returns the point; parts-sweep keeps a distance wrapper. `orthoVisMask(T, { n, eps, frame })` keeps 192/0.02 and 448/0.006 as named options. The 5 cm frame snap stays a fit-audit option.
- Pin first: `tests/unit/fit-audit-car.test.mjs` plus one golden mesh whose both masks match today's outputs.
- Risk: med. The thresholds differ on purpose (the fit comment says why).
- Collides: none found.

### 5. TLX census page boot copied

- What/where: `tools/gfx/pass-census.mjs:91` `initScript` and `tools/gfx/gpu-mem-census.mjs:59` `initScript`. Same comment, same `apex26.gfxBackend` / `tlxForceGL` / `gfxBootStepMs` / `wgxCapture` pins and the same WebGL `linkProgram` stub. pass-census also applies an `ls` map; gpu-mem-census does not.
- Hurts: a storage-key rename lands in one census and the other still boots the old backend.
- Payoff: one TLX census init.
- Shape: `tlxCensusInit({ stub, mobile, webgpu, ls })` in `tools/gfx/`. gpu-mem passes no `ls`.
- Pin first: the existing pass-census and gpu-mem-census tests, asserting the storage keys each script writes.
- Risk: med. The script runs inside the page.
- Collides: none found.

### 6. Pipeline hook copied to land early

- What/where: `tools/perf/boost-press-census.mjs:23` `hookPipelines` and `tools/perf/idle-pipeline-census.mjs:17` `hookPipelines`. The idle header (`idle-pipeline-census.mjs:11`) says the hook was copied so that gate could land without waiting. Both start from `const P = window.__bpp = { count: 0, log: [], frames: 0 }`.
- Hurts: a pipeline-log field added for one gate is missing from the other, so the two censuses count different events.
- Payoff: one page hook, idle adds only its extra counters.
- Shape: export the shared hook from the boost module (or `tools/perf/lib.mjs`) and import it.
- Pin first: `tests/specs/perf-boost-press-pipelines*.spec.js` and `perf-idle-pipeline-churn.spec.js`.
- Risk: med. Compare the two function bodies before deleting either; idle may have grown past the original copy.
- Collides: none found.

### 7. Four MCP stdio hosts

- What/where: each file has its own `initialize` / `tools/list` / `tools/call` handler and none import a shared host: `tools/mcp/lsp-mcp.mjs:2140` `handleRpc`, `tools/mcp/js-debugger-mcp.mjs:178` `handleRpc`, `tools/mcp/apex-tools-mcp.mjs:3049` `handleRpc`, `tools/mcp/probe-mcp.py:653`. Verifier claim 9. `lsp_outline` on `js-debugger-mcp.mjs` shows the tool catalog, not a shared host import.
- Hurts: a JSON-RPC framing fix (newline vs Content-Length, error codes) is four edits.
- Payoff: one validate-and-respond host. Servers stay separate.
- Shape: `tools/mcp/mcp-stdio-host.mjs` for the envelope only. Dispatch stays in each server.
- Pin first: the existing mcp-smoke and listing-cost handshakes.
- Risk: high. `tools/mcp/` is a routine `CONFIG_PATH` (`merge-gate.mjs:129`), so the carve needs `config-ok`. It is not on `PROTECTED_CONFIG_PATH`.
- Collides: none found.

### 8. Two "read the marked defaults" evals

- What/where: `tools/gen/garage-defaults.mjs:47` `readDefaults` and `tools/gen/settings-defaults.mjs:126` `readDefaults`. Both `indexOf(START)` / `indexOf(END)` and `new Function` the block. Garage returns `{ DEF, META }`; settings returns `DEF`. `lsp_outline` was not required; both functions were read. Verifier claim 6.
- Hurts: a marker-scan bug (CRLF, a second block) gets fixed in one generator.
- Payoff: one marked-block reader.
- Shape: `readMarkedEval(src, start, end, returnExpr)` in `tools/gen/gen-lib.mjs`.
- Pin first: the garage-defaults and settings-defaults unit tests, on a fixture snippet.
- Risk: low. `new Function` on repo source stays as it is.
- Collides: none found.

### 9. Two marker splicers

- What/where: `tools/gen/gen-lib.mjs:46` `replaceBlock` (fixed `<!-- GENERATED: name -->` / `<!-- /GENERATED -->`). `tools/gen/gen-shell.mjs:60` `replaceMarked` (caller-supplied open and close). `lsp_outline` of `gen-shell.mjs` lists `replaceMarked` at line 60. gen-shell imports `ROOT, isMain, firstDiff` from gen-lib and does not call `replaceBlock`. The close-marker keep is different: replaceBlock slices at the close marker; replaceMarked slices at the previous newline. Verifier claim 5.
- Hurts: generators that hand-roll a third splice (`title-art.mjs`, `gen-arch-table.mjs`, per the gen hunt) drift from both.
- Payoff: one splice, with the two close-marker behaviours named.
- Shape: extend `replaceMarked` (or a sibling) so `replaceBlock` is a wrapper. Keep both close-marker policies as arguments. `gen-test-groups.mjs` stays out of this carve (protected, gate import closure).
- Pin first: `generated-docs` / gen-shell `--check` and `gen-arch-table.test.mjs`.
- Risk: med. The two splicers do not keep the tail the same way. Pin both outputs before sharing code.
- Collides: none found.

### 10. flows and explorer repeat the same two guards

- What/where: `tools/ui/flows/core.mjs:111` `loadDeferral` and `tools/ui/explorer.mjs:131` `loadDeferral` (load ≥ 3, exit 75). `tools/ui/flows/core.mjs:102` and `tools/ui/explorer.mjs:122` both reject an in-repo `--out` that is outside `artifacts/` and `scratch/`. `tools/lib/output-paths.mjs:7` already exports `OUTPUT_ROOTS` and `assertContainedPath`. Verifier claims 3 and 4.
- Hurts: the deferral message and the path rule drift, and a third UI tool copies them again.
- Payoff: one deferral and one out-dir check.
- Shape: `loadDeferral` in one module both import. Out-dir uses `output-paths.mjs`.
- Pin first: the flows and explorer exit-75 tests, and a path-helper unit test.
- Risk: low.
- Collides: none found. This is a new site of the containment helper #7408.23 asked shot CLIs to use; those shot files are not repeated here.

### 11. Data-tab tests each build their own DOM

- What/where: `function el(tag, cls, text)` at `tests/unit/data-results.test.mjs:84`, `tests/unit/real-race-script.test.mjs:341`, `tests/unit/real-race-tab-gap-refresh.test.mjs:123`, `tests/unit/real-race-tab-no-race.test.mjs:40`. The same three files also each define `load(extra)` that evals the real-race script (`real-race-tab-gap-refresh.test.mjs:24`, `real-race-tab-no-race.test.mjs:25`, `real-race-script.test.mjs:54`). Verifier claims 13 and 14. Separate from the #6456 DOM-fake row (`mini-dom` / `seed-dom` / `makeStorage`), which is still live and not repeated here.
- Hurts: a results-cell field (`classList`, listeners) gets added in one test and the other three go stale.
- Payoff: one data-tab DOM stand-in and one `bootDataRealRace`.
- Shape: `tests/helpers/data-tab-dom.mjs` and a thin loader next to `eval-real-race.mjs`.
- Pin first: `node --test` on those four unit files, assertions unchanged.
- Risk: low.
- Collides: none found.

### 12. Two hook payloads, one Python block — PROTECTED

- What/where: `tools/hooks/scratch-md-only.sh:11` and `tools/hooks/surveyor-scope.sh:15`. The same heredoc reads the hook JSON, `realpath`s the path, runs `git -C <dir> rev-parse --show-toplevel`, and fail-closes on a bad payload. The allow-regex and the BLOCKED text differ (`scratch/.+\.md` vs the circuit-pair pattern).
- Hurts: a realpath or payload fix has to be typed twice, and a miss fail-opens one agent and fail-closes the other.
- Payoff: one path resolver, two thin allow-lists.
- Shape: a shared snippet both scripts source, or one Python helper with the regex passed in. The allow-lists stay separate.
- Pin first: a fixture payload for each hook: allowed path exits 0, anything else exits 2 with that hook's BLOCKED line.
- Risk: med. `tools/hooks/` is on `PROTECTED_CONFIG_PATH` (`merge-gate.mjs:143`). Bryce's own `config-ok` tap. The `git -C` inside the hook is the hook's own command, not a new one.
- Collides: none found.

### 13. Two `captureContextOptions`, two contracts

- What/where: `tools/shot/capture-options.mjs:89` returns `{ viewport, deviceScaleFactor }` from width, height, and dpr. `tools/shot/capture-runtime.mjs:84` returns `{ viewport }` unless `compositorRecording`, then adds a 320×180 `recordVideo`. Same export name.
- Hurts: an import of the wrong module drops DPR or starts a video recording.
- Payoff: one name means one contract.
- Shape: rename the runtime helper to `playwrightContextOptions`. Leave the capture-options function as the viewport and DPR builder.
- Pin first: an import test that `capture-runtime.mjs` does not export `captureContextOptions`.
- Risk: low.
- Collides: none found.

### 14. One ESTree walker, seven copies

- What/where: `function each(node, fn)` with the same `SKIP_KEYS` set at `tools/check/vm-filename-lint.mjs:35` (the only export), `tools/check/vm-portable.mjs:132`, `tools/check/wait-polling-lint.mjs:51`, `tools/check/cross-file-paths.mjs:51`, `tools/check/html-sink-lint.mjs:62`, `tools/check/i18n-lint.mjs:38`, `tools/check/reject-lint.mjs:73`. The first two bodies were read; they match. The other five are the same declaration.
- Hurts: a key that must be skipped (`loc` already is) gets added in one lint and not the others, so one lint walks into ranges and another does not.
- Payoff: one `each` in `tools/lib`, imported by the seven lints.
- Shape: move the exported function out of `vm-filename-lint.mjs`. Do not fold this into the filesystem walker from #7408.9.
- Pin first: `node --test tests/unit/vm-filename-lint.test.mjs` and one lint test per file after the import swap.
- Risk: low.
- Collides: none found.

### 15. Committed circuit path parsed twice

- What/where: the same `path: { len, pts }` regex in `tools/track/startline-snap.cjs:162` `loadCommitted` (sync, returns the point array) and `tools/track/import-circuit-path.mjs:139` `loadCommitted` (async, returns `{ len, pts }`). `signedArea` is the same shoelace at `tools/track/track-accuracy-validator.mjs:5` and `tools/track/import-circuit-path.mjs:117`.
- Hurts: a path-key format change breaks one tool's self-check and not the other's. The two `loadCommitted` results are not the same shape.
- Payoff: one trace reader and one shoelace.
- Shape: one `loadCommittedTraces` that can return either shape through a named option. `signedArea` lives next to it. Keep both return shapes.
- Pin first: `import-circuit-path --self-check` and a startline-snap read of one circuit's `pts`.
- Risk: med. The return shapes differ on purpose.
- Collides: none found.

### 16. CDP shot budget copied

- What/where: `tools/shot/probe-page.mjs:675` `shotTimeoutMs` and `tools/shot/hud-survey.mjs:377` `shotTimeoutMs`. Both return 180000 when width times height exceeds 1.5e6, else 60000. The probe-page comment names the hud-survey copy.
- Hurts: a budget change for large sheets lands in one capture path.
- Payoff: hud-survey imports the probe-page helper.
- Shape: delete the local function. Keep the Number() guards that probe-page already has.
- Pin first: a unit test of the threshold at 1920×1080 and at a phone size.
- Risk: low.
- Collides: none found.

## Confirmed, lower rank

- `tools/gfx/gfx-probe.mjs:41` `GfxStageReceipt` and `tools/gfx/gpu-census.mjs:36` `GpuCensusStageReceipt` construct the same stage log. Low risk to share. Pin the receipt JSON fixtures.
- `tools/mcp/playwright-mcp.sh:64` and `tools/mcp/chrome-devtools-mcp.sh:33` share the Chromium env fallback into `chromium-path.mjs`. `playwright-mcp.sh:78` and `browserstack-mcp.sh:92` share the cold-`npx` timeout. Routine `CONFIG_PATH` (`tools/mcp/`). Verifier claims 11 and 12.
- `tools/gen/import-models.mjs:88` and `tools/gen/assets.mjs:286` both undo a PNG scanline filter (Paeth included). Verifier claim 7.
- `tools/gen/blender/crew-body.py:166` and `tools/gen/blender/garage-previz.py:40` both define `xyz(p)` as `(p[0], -p[2], p[1])`. Verifier claim 8.
- `tools/lighting/preset-validation.mjs:10` and `tools/lighting/slider-effect-live.mjs:40` both set `TODS` to dawn/day/dusk/night. `tools/lib/track-shot-survey.mjs:11` and `tools/shot/track-session.mjs:51` spell the same four names in another order. Small.

## Known still live, not ranked

- #7151 argv `flag()` copies, including `tools/perf/profile.mjs` and `tools/desktop/stage.mjs`.
- #6456.1 VM loaders, including helmet and crest `new Function` boots under `tools/car/`.
- #6456.5 `mini-dom` / `seed-dom` / `dom-vm` and `makeStorage` (export still has other local copies).
- #7408.19 process-table parsers in `tools/lib/process-tree.mjs` and `run-pid.mjs`.

Re-measure-by: 2027-01-02

Tools used: lsp 61 · grep 302 · read 369 · subagents 18

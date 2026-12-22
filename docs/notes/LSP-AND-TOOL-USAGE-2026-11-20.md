# apex-lsp and tool usage by agents: measured 2026-11-20

Kind: measurement · Re-measure-by: 2027-01-31 (re-run Part 1 on whole transcripts, not newest pages).

## Re-measured 2026-12-21

**Usage (Part 1).** Eight worker sessions created 2026-12-21 20:43-22:44Z, the newest 100 events of each. This is a
partial sample, not comparable call for call with November's 13 sessions, and not every session was checked for js/ edits.

| Measure | 2026-11-20 (658 calls, 13 sessions) | 2026-12-21 (201 calls, 8 sessions) |
|---|---|---|
| apex-lsp MCP calls | 0 | 9, in 5 sessions (6 by the `pr-reviewer` subagent, 3 by workers) |
| `lsp-mcp.mjs` shell calls | 0 | 0 |
| ToolSearch calls that load lsp / `code-nav` Skill calls | 0 / 0 | 0 / 0 |
| Bash grep / Grep tool | 181 / 1 | 16 / 19 |
| Read tool | 4 | 22 |

So the tool is now used, mostly by the reviewer. Symbol-shaped greps were not classified this time.

**Accuracy (Part 2), tip 601436bb.** `lsp-coverage` was archived (`docs/archive/tools/`) and was run from a scratch
copy; TypeScript 7.1.2 is now stable, so both compilers were measured:

| Measure | 7.0.2 (pinned) | 7.1.2 |
|---|---|---|
| refs missed / 64,086 same-file refs (11,533 bindings) | 0 | 0 |
| members: sampled reads resolving | 115/400 | 115/400 |
| defs correct (mean) | 445/450 (57 ms) | 445/450 (61 ms) |
| `lsp-eval` | 17/17 | 17/17 |

7.1.2 gains nothing measurable, so there is no accuracy reason to move the pin. Three of the five wrong defs are
`SettingsNav` members in `js/ui/settings-tabs.js`, which the tool resolves against `settings-export-body.js`; the other two
(`DesignerProfile`) are right answers tagged as fallbacks.

**Superseded steering (§4).** `alwaysLoad` was taken off apex-lsp again
([MCP-CONTEXT-DIET-2026-12-08](MCP-CONTEXT-DIET-2026-12-08.md)): the server is deferred like the rest, and the separate
`lsp_*` tools are now one `lsp` tool with an `op`. Everything below is the November record.

Ask: Bryce, 2026-11-20 ~07:05Z: "my sessions haven't been using our lsp or tools as much as I think they should.
Launch a session to investigate session transcripts and also test and use the lsp a ton to find bugs, coverage
issues, so web research how to fix so it can be used to really be helpful for agents".

## 1. Usage: workers never call it

The sample is 13 recent worker sessions, children of the orchestrator, run between 11-19 09:00Z and 11-20 06:41Z. They made 658 tool calls. Seven sessions were read back to their start; the other six cover only their newest ~90 assistant events.

| Measure | Count |
|---|---|
| apex-lsp MCP calls / `lsp-mcp.mjs` shell calls | **0 / 0** |
| apex-tools calls | 0 |
| ToolSearch calls | 11, all for GitHub, Monitor or TaskStop; **0 for lsp** |
| Skill calls | 8, all `steward`; `code-nav` 0 |
| Subagent launches | 1 (`ci-red-triage`, which has no lsp tools) |
| Bash grep calls / Grep tool calls | 181 / 1 |
| Bash `sed -n` / `cat` / `head` reads / Read tool calls | 247 / 4 |
| Symbol-shaped greps / aimed at js/ (the LSP answers these) | 42 / ~19, in 8 sessions |
| Times the `lsp-hint.py` hook would fire on those 396 calls | 2 (it matched 3 of the 42 symbol greps) |

Examples the LSP answers directly:
- `grep -n 'penaltyWhy' js/game.js …`
- `grep -rn "openTrackDetail" js tests … | grep -v "^js/ui/select-screen.js:14"` (a hand-made "uses except the definition")
- `grep -n "^function setRoomy\|const setRoomy" js/core/store.js`
- six chained hunts for `mirrorMips\|TEXTURE_MAX_LEVEL`, `mipCap`, `function bootGlx\|bootGlx =`

**Why**, in order of weight:
1. **The tools are deferred.** Claude Code shows only the names of MCP tools until a ToolSearch `select:` loads them (https://code.claude.com/docs/en/mcp.md#scale-with-mcp-tool-search). Workers load only the tools their brief or `steward` names, and nothing names apex-lsp.
2. **Nothing a worker reads mentions it.** `tools/ci/worker-prompt.md`, skill `steward` and the orchestrator brief have 0 mentions. AGENTS.md has one clause.
3. **The rule that does mention it never loads.** `.claude/rules/js-nav.md` is `paths: js/**`, so it loads when a js/ file is opened with Read. Workers read through Bash (247 to 4).
4. **The hook misses the common shapes.** `lsp-hint.py` needs a capitalised head and a whole-pattern match, so an `a\|b` alternation (24 of 42) and a camelCase local in js/ get nothing.

No LSP error was seen in the transcripts, because there were no calls to fail.

## 2. Accuracy: stress test of the tool on deploy tip d35f2e29

`node tools/mcp/lsp-coverage.mjs` (new) measures three things against a ground truth that does not come from the checker:
- **refs**: same-file reference recall for every function-scoped binding in the 8 largest files (eslint-scope).
- **members**: whether a sample of 400 `x.y` reads resolves.
- **defs**: whether `lsp_definition Module.member` is right for every export of 40 IIFE modules.

| Measure | Before (HEAD tool) | After (this PR) |
|---|---|---|
| refs: raw tsc 7.0.2 missed / 60,188 same-file refs (10,232 bindings) | 0 | 0 (the tool's lexical union also misses 0) |
| members: sampled reads resolving | 127/400 | 130/400 |
| defs: `Module.member` definitions correct | 474/475 (30 ms mean) | 474/475 (35 ms mean) |
| member reads on the 54 null-initialised factory variables | **0/626** | **610/626** |

The one "wrong" defs row (`RetiredCard.shown`) is a harness strictness case: the answer is right, but it is tagged as a module-file fallback. Most members-sample misses are untyped parameters (`a`, `c`, `p`), which no tool can resolve.

Repro battery (each was answered wrong before):

| Query | Before | After |
|---|---|---|
| `callers LoopHealth.recover` | error "has no member recover" | 0 uses + `index.html:306` named as a text match outside js/ |
| `def ApexRoster.DEFERRED` (`self.X = …`) | error | `js/roster.js:8` |
| `def PhysicsConsts.FIXED_DT` (member added after the declaration) | error | `js/physics/consts.js:286` |
| `callers js/race/start-lights.js:47` (no column) | "0 uses" (queried the indent) | 1 use, `game.js:8632 tickBody`, via the `startLights` instance |
| `callers js/race/pit-lane.js:882` (`update`, factory local) | 0 uses | 2 uses in `updateCar` via `pits`; no `update` noise from index.html |
| `def pits.update` | error (head resolved to `js/data/api.js`) | `js/race/pit-lane.js:882` |
| `def js/agent/apex-cam.js:248:21` (`G.track` where G is an untyped parameter) | 0 definitions | `types/game-ctx.d.ts:371` through the façade |
| `diag` with other js/ files edited | HEAD subtraction skipped (every old error listed) | the edited siblings are put back to HEAD in the overlay, so the result is true "new since HEAD" |
| `diag` on a file using `TrackScenery` | TS2552 false positive | quiet: `(window.X = …)` counts as a global |

What changed, in `tools/mcp/`:
- The clean-room audit's fixes (`claude/cleanroom-1119-audit` a8ef8ca), merged three-way; that branch is an orphan, comment-stripped tree. They cover:
  - the lexical union on references
  - `self.`/`globalThis.` globals and members added later
  - the façade guard when `types/` is absent
  - factory-instance callers
  - the file:line re-query on factory locals
  - the outside-js note
  - `member-check.mjs` (APX1 call / APX2 read of a member nothing defines)
- New fixes from this stress test:
  - line-only positions snap to the declared name
  - the outside-js note applies to script globals only
  - a qualified-name fallback for `Head.member` positions the checker cannot type
  - a local-head error that says how to ask instead
  - the HEAD overlay for edited siblings in diag
  - APX rows deduped against TS2551
  - parenthesised window assignments count as globals

Also: `APEX_LSP_TSC` selects another `tsc` for A/B runs, and 3 new `lsp-eval` questions pin the fixes.

**TypeScript pin: not taken.** The audit pinned `7.1.0-dev.20261119.1` because 7.0.2 dropped the first reference before a declaration. On the clean-room tree (no `types/`) I reproduced it: 622 of 44,434 refs dropped with 7.0.2, 0 with the 7.1 nightly. On the deploy tree, 7.0.2 drops 0 of 60,188, and the ported lexical union covers the latent bug. So `^7.0.2` stays. Move to 7.1 stable when it ships (the 7.1 beta shipped 2026-10-20: https://devblogs.microsoft.com/typescript/announcing-typescript-7-1-beta/).

Annotations: 54 `let x = null` declarations whose only other writes are `x = Module.fn(…)` now carry
`/** @type {ReturnType<typeof Module.fn> | null} */`. That is comment-only, 43 lines in 24 files, and each changed line is byte-identical to HEAD once the comment is removed (checked by script). Why it is needed: in JavaScript a null initialiser types the variable `any`, and a later assignment narrows it only along control flow in the same function (https://www.typescriptlang.org/docs/handbook/type-checking-javascript-files.html, https://www.typescriptlang.org/docs/handbook/release-notes/typescript-2-1.html). TS 7 also requires `typeof` for a value in a JSDoc type (https://raw.githubusercontent.com/microsoft/typescript-go/main/CHANGES.md).

Known limit left: `GLX` gets its members at run time through `Object.defineProperties(this, …)`, which the checker cannot follow. A single `Object.defineProperty` on a literal key is followed; `defineProperties` is not (research probe).

## 3. Bugs the tool surfaced in js/

Sweep: `lsp_diagnostics all` over 616 files took 46 s and produced 404 rows. Most are WebGPU and XR globals missing from `lib` (GPUBufferUsage …, 242 rows) and stub-typed callbacks (TS2349 / TS2554). Real defects, filed:
Both are fixed in this PR (Bryce, 2026-11-20: "Or implement fixes yourself", then "Fix all in same pr"): game.js hands `G` to `VisorOptics.bind(G)` and getters to `RaceEntryProfile.bindGame(...)`, in one line.

- **#5964** (area:render): `js/fx/visor-optics.js:319` reads `typeof G`, but `G` is a function-scoped `const` inside game.js's IIFE (eslint-scope: function scope; game.js has 0 global variables). On a build without `__apex` the visor reads no scene. Triage #5901 had marked audit A27 STALE on the strength of this read.
- **#5965** (area:perf): the same mechanism turns off three branches of `RaceEntryProfile.stallHandoffCover` (`js/perf/race-entry-profile.js:263-273`: countdown, loading phases, soft-raster intro).

Not filed, low impact:
- `js/car/cockpit-rig.js:265` passes a 10th argument (`21`) that `_rigBar` ignores.
- `js/ui/experience.js:177` APX2 reads `.shot`, which the scene never defines; the clean-room audit found the fallback unreachable.

## 1b. Subagents, counted separately

The 13 sampled sessions launched 1 subagent, `ci-red-triage`, which made 5 calls; its card has no lsp tools. Subagent transcripts were not otherwise in the sample (follow-up: re-measure from `.claude/` subagent jsonl in an orchestrator session).

What each card can do:

| Card | apex-lsp in `tools:` | Body points at it |
|---|---|---|
| Explore, code-hunter, finding-verifier | yes (7 tools; Explore lacks diagnostics) | yes |
| worker | `*` (all) | yes |
| physics-contract-auditor (its step 2 is a references hunt for `Tracks.curvature`) | **no → added (this PR)** | **step 2 now starts from `lsp_callers`** |
| ci-red-triage, deploy-research, prior-art-scout, surface-reviewer, track-surveyor, verify-agent | no (logs, web, docs or circuit data: grep is right) | — |

## 1c. Waste, with numbers

**Replay** (a scripted run of 10 real "find X" tasks from the survey on the current tree): grep printed 15,812 chars (~3,950 tokens); the one apex-lsp call per task printed 6,162 chars (~1,540 tokens). Grep cost more on 7 of 10 tasks, by up to 15× (`XrBoot` uses: 4,163 vs 282 chars).

Grep was cheaper or equal on three:
- `where is setRoomy`: grep 53 chars vs 750 with `body: true`, a one-line definition.
- `what does Ghost export`: grep 1,213 vs 1,449.
- `bootGlx`: no longer exists; both find nothing.

The standing 15-question `lsp-eval`: apex-lsp 8,585 chars against grep 147,416 for the same answers.

**Per-call costs:**
- Deferred loading: one ToolSearch call per session. After `alwaysLoad` that becomes ~2,670 tokens of schemas on every turn.
- First query: 1–2.5 s while the project loads, then 30–600 ms.
- `diag js/game.js`: 8 s cold.

**Answers that mislead and drive agents back to grep:**
- `refs penaltyWhy` (a property only ever set on untyped `c` objects) headed its output "0 references" and listed the 11 real `.penaltyWhy` sites only in a note. **Fixed in this PR** (Bryce: "Fix all"): for a bare name or a position, a semantic zero with `.name` text accesses returns those sites as rows, and the header says they are text matches ("11 references in 3 files … all 11 rows are text matches"). Qualified `Head.member` queries keep the note, because their head-aware fallback drops shadowed heads on purpose. Pinned by `lsp-eval` (16/16) and `lsp-factory-member.test.mjs`.
- `def GLX.makeFrustumPlanes`: members installed at run time are invisible (§2).

## 1d. When grep is the right tool (keep guidance two-sided)

Use grep, not apex-lsp, for:
- text, comments, log and error strings, regex shapes
- CSS, HTML, JSON, Markdown
- files outside `js/` (tools/, tests/, workflows)
- a one-line definition you will read whole anyway
- a word that is not a JS identifier

Forcing LSP-first lowered success in the published harness study (§Research). So the guidance names the tool at the moment of a symbol lookup (`alwaysLoad`, briefs, hook) and never blocks grep.

## 4. Fixes to steering (same PR)

| Lever | Change |
|---|---|
| Deferral | `"alwaysLoad": true` on `apex-lsp` in `.mcp.json` / `.cursor/mcp.json` (https://code.claude.com/docs/en/mcp.md#exempt-a-server-from-deferral). The cost is 8 tool schemas, ~2,670 tokens per turn (`tools/mcp/mcp-listing-cost.mjs --only=apex-lsp`). |
| Briefs | the worker prompt, skill `steward` and the orchestrator brief name the calls |
| Subagent card | `physics-contract-auditor` gets `lsp_references` / `lsp_callers` / `lsp_definition`, and its step 2 starts from `lsp_callers Tracks.curvature` |
| Hook (PROTECTED) | `lsp-hint.py` now splits alternations and treats camelCase names inside js/ searches as symbols. Before it fired on 2 of 396 replayed calls. Replayed on the survey: 7 of 7 examples hint, and the old quiet cases stay quiet. History: the auto-mode classifier refused the first hatch edit. Bryce then granted it in this session ("Also do the lsp hint hook patch you have permission", 2026-11-20). It was applied with the Edit tool under `.claude/allow-protected`, which was removed straight after, and is byte-identical to the patch posted on the PR. |
| AGENTS.md | the loop's edit step says to find symbols with apex-lsp, not grep |

## Research (cited by the 2026-11-20 lane; not all re-verified)

- JSDoc types supported in JS: https://www.typescriptlang.org/docs/handbook/jsdoc-supported-types.html; per-file `// @ts-check`: https://www.typescriptlang.org/docs/handbook/intro-to-js-ts.html
- tsgo status ("nearly all" language-service features): https://github.com/microsoft/typescript-go. A probe of 7.0.2 shows `callHierarchyProvider` works on JS, a candidate for `lsp_callers`.
- Agents use LSP tools rarely on "where is X" tasks, and do better when results carry each reference's line text inline. Sources: Xu, arXiv 2608.13568 (https://arxiv.org/abs/2608.13568) and https://agentconnect.md/blog/grep-beat-lsp-harness/. Forcing LSP-first hurt success, which is why this lane names the tool instead of blocking grep. Both are reported by the research subagent; I did not re-read them.
- Project references: https://www.typescriptlang.org/docs/handbook/project-references.html. Not worth it for one global scope with no imports, because splitting would route references through declaration files.

## 5. Round 2: four subagents over js/ (2026-11-20, PR after #5971)

Four read-only agents hit the tool on the branch code, each checking against a grep ground truth they built by hand. Reports are in `scratch/lsp-stress/` (not committed).

| Slice | Queries | Correct |
|---|---|---|
| render / agent / track | 74 | 51 |
| race / physics / car / audio + game.js | 60 | 37 |
| ui / garage / editor / input / core | 46 | 27 |
| protocol / edge / perf | 6 bugs | — |

A bulk script also checked every IIFE module:
- outline: 393/476 match the AST exports. Most misses were the harness splitting one-row multi-declarator constants; 1 real empty outline.
- hover: 468 of 852 members answer `any`.
- callers vs references: 15 of 852 disagree.

**The stale-server finding.** The session's attached MCP server had started before the branch fixes and silently answered with the old code. 11 queries differed from the CLI.

**Fixed in this PR**
| Bug | Before → after |
|---|---|
| A call argument read as an export shorthand (`addEventListener("click", onX, true)`, `setTimeout(render, 0)`; ~250 sites dropped from callers) | `callers onPauseClick` 0 → 1 |
| Refs did not follow `const { tube } = GaragePrims` | `refs GaragePrims.tube` 3 rows in 1 file → 92 in 7 (callers: 84 uses) |
| Callers by symbol missed the declaring file's own calls (export- and def-hop uses never reached the caller table) | `callers Career.inCareer` 21 → 37 functions, equal to the position query; `Input.touchControlsNeeded` 9 → 14 |
| A `window.X = X` self re-export counted as a second declaration | `outline ApexGpuCapture` was empty, now 5 exported; `def` header no longer says "2 separate declarations" |
| `const MIN_SEP = 0.03` tagged `[alias]` | `[def]` |
| Every game.js caller labelled `callback ›` (the file-wrapping IIFE) | `tickBody`, `top level` |
| A destructured key at a position (`const { IDLE_RPM } = PhysicsConsts`) | "nothing resolvable" → `PhysicsConsts.IDLE_RPM` at consts.js |
| CLI crash ("tsc --lsp is not running", uncaught) after an input error | clean error, exit 1 |
| `def file.md:1` / `.mjs` targets read as a malformed symbol | "unsupported language" / a file |
| A server whose own code changed on disk | every answer ends with a restart line |

All are pinned by `tests/unit/lsp-stress-fixes.test.mjs` and `lsp-eval` 16/16.

**Open list (ranked by agent value): all fixed in #5986, pinned by `tests/unit/lsp-stress-fixes.test.mjs`**
1. Re-export chains (B13): `refs TrackSpline.curvature` gave 16 of 68 sites, while `refs Tracks.curvature` gave 67. Fixed (6916cf28): both answer the same set.
2. Duplicated globals (`Damage`, `GameAudio`, a real module beside its `session-stub.js` placeholder) dropped the module's own calls, and PitLane members resolved to `session-stub.js`. Fixed: the member closure runs for repeated `var X` IIFEs, real modules sort before `*stub*.js`, and the text path follows shorthand exports. `refs Damage.apply` 3 → 7 (`callers` 4, equal); `def PitLane.zoneOf` now names `pit-geom.js:275` first.
3. A hung tsc was never reset (each call waited out the 30 s timeout), and one serial queue held `ping` behind it. Fixed: a timeout kills and forgets the server, and only `tools/call` waits in the queue.
4. An untracked new js/ file turned off "new since HEAD" for every file. Fixed: an added file (untracked or staged) is blanked in the HEAD baseline; a deleted or moved one still skips the subtraction.
5. TS2554 / TS2349 false positives came from zero-parameter stubs (22 of game.js's 26 diagnostics). Fixed for TS2554: a row whose callee resolves to a trivial zero-parameter placeholder (`() => {}`, a literal, any zero-parameter member of a `*stub*.js`) is hidden and counted. game.js: 26 → 9, 17 hidden. The 5 kept TS2554 rows are real extra arguments (`startRaceBody(current)`, `MenuQuitTail.afterOverlay(forgetGp)` ×2, `uiExperience.trackCamera(dt)`, `SeasonCal.qualiNext(season)`). The 2 TS2349 rows stay.
6. Compact output kept the head and tail, hid rows behind a correct-looking paging footer, and never named `output_read`. Fixed: the marker says the rows are cut from this page and names `output_read`.
7. Hover ignored the `//` comment blocks this codebase uses for docs. Fixed: with no JSDoc, hover shows the contiguous `//` block above the declaration and a trailing `// …`.
8. Multi-line destructures of `G`, three-part names (`PhysicsConsts.DirtyAir.isLevel`), and a `--path` that matches nothing. Fixed: any `G` identifier (the `create(G)` parameter) is the façade head (`refs G.buildSelect` gains js/race/race-settings.js), and a path that names nothing is refused. Three-part names already resolved at 6916cf28.
9. Did-you-mean for members and globals, and a hint when a name exists only in tools/ or tests/. Fixed: edit distance over js/ names, first letter's case kept, and a `git grep` of tools/ and tests/ for a name js/ never declares.

**Game code the round found (low severity):** extra arguments silently ignored at:
- `js/physics/wall-clamp.js:194`: `AiDrive.wallAiScrub(!!track.street)` takes no parameter
- `js/car/cockpit-rig.js:265`
- `js/render/glx/glx.js:2828`

`js/ui/experience.js:177` reads `.shot`, which the scene never has.

# Apex 26 dev tools

Headless Node scripts for verifying and inspecting the game without a browser
window. The **Suggested skill** column names the `.claude/skills/` skill a tool's
author pointed at; the generator checks only that the skill exists, so the skill
may not mention the tool — this index is the quick map. Run from the repo root. Disposable
output never goes to `/tmp`: use `artifacts/tmp/` for batch logs/probes and
`scratch/` for human-reviewed captures, renders, and profiles.

**Layers:** skill = when; this folder = the CLI; `apex_*` MCP = a **pinned**
subset (safe flags only). Which rows are wrapped, and which must stay CLI-only:
[`docs/AGENT-SURFACE.md`](../docs/AGENT-SURFACE.md).

**Agent output:** terminal commands use `node tools/agent-run.mjs -- <command>`;
configured MCP tools expose `outputLevel`. Both default to `compact`, with
`diagnostic` and `full` selectable. Saved results can be read without rerunning
actions. [Levels, examples and coverage](../docs/agent-output/README.md).

**This file is generated** by `node tools/gen/gen-tools-readme.mjs` from the
`@doc` / `@skill` / `@section` tags in each tool's header comment (first 15
lines). Edit the tool's header, then regenerate; `--check` is the drift gate
(`tests/unit/generated-docs.test.mjs`). The long story behind a row stays in
the tool's own header.

## The tools, by what they do

### `tools/assets/`

Local glTF validation and approval-gated zero-spend procedural Blender room drafts.

| Tool | Does | Suggested skill |
|---|---|---|
| **assets/gltf-check.mjs** | Validate local glTF/GLB assets, resource containment and budgets; optionally deduplicate into a separate GLB. | asset-pack |
| **assets/mat-lockstep.mjs** | MAT-id lockstep: TrackGeom.MAT vs bake CLI MAT/MAT_LAYERS/SCALES vs runtime MAT_LAYERS vs manifest. | asset-pack |
| **assets/procedural-room.py** | Build zero-spend Blender room drafts, mesh-derived plans and approval-gated glTF exports. | asset-pack |

### `tools/`

Root — the load-order truth and the car studio page; every consumer hardcodes these paths.

| Tool | Does | Suggested skill |
|---|---|---|
| **agent-run.mjs** | Runs commands with selectable output levels and saved stdout/stderr; --read retrieves without rerunning. | check-changes |
| **carview.html** | Standalone isolated car photo studio (no track, no game.js): Car3D + LiveryTex via GLX; headless API `window.CARVIEW`. | playwright-probe |
| **garage-angles-fetch.mjs** | Download garage-before-<sha> for a SHA (default merge-base with ship); nearest ancestor + compare staleness. | garage-parts-livery |
| **manifest.cjs** | Load-order truth: `FULL`, `DEFERRED`, `LAZY_AGENT`, `HARD_EDGES`, `TRACK_VM`, `TIERS`; index.html must match. | check-changes |
| **serve.mjs** | Local static server for the working tree on 127.0.0.1:3456 (replaces `npx serve`): no-store, no fd leak, pinned in-repo. | check-changes |

### `tools/agent/`

Bounded agent-output helpers: private artifact retention, subprocess ownership, and the wrappers that present compact/diagnostic/full results (kept out of tools/lib so they do not false-trigger fleet geometry sweeps).

| Tool | Does | Suggested skill |
|---|---|---|
| **agent/assess-shepherd.mjs** | Assess an enriched pr-board snapshot on stdin for the read-only Codex backup pilot. | fleet |
| **agent/build-f1-dev-tools.mjs** | Build the Codex F1 Dev Tools package from base + overlay; --check verifies it, --pull takes Codex edits back. | — |
| **agent/hunter-state.mjs** | Save or read the local Codex hunter cycle across worktrees. No remote access. | fleet |
| **agent/inbox-store.mjs** | Rebuildable SQLite projection of GitHub thread comments; bounded inbox queries and atomic refreshes. | — |
| **agent/inbox.mjs** | Read GitHub thread comments into a rebuildable SQLite inbox; bounded sync, list, get and status JSON. | steward |
| **agent/message.mjs** | Validate and encode untrusted versioned GitHub agent-message envelopes. | — |
| **agent/output.mjs** | Shared bounded agent output with private, retrievable original artifacts. | — |
| **agent/process.mjs** | Owns subprocess lifecycles: forwards cancellation and bounds cleanup of descendants after exits and explicit timeouts. | — |

### `tools/transcripts/`

Stream Grok Bot ReadTranscript JSONL dumps: search, export, digest (line-by-line; no SQLite / no UI).

| Tool | Does | Suggested skill |
|---|---|---|
| **transcripts/cli.mjs** | Stream Grok Bot ReadTranscript JSONL dumps: search / export / digest. | — |
| **transcripts/lib/args.mjs** | Arg parser for tools/transcripts/cli.mjs — rejects unknown flags. | — |
| **transcripts/lib/digest.mjs** | Aggregate counters for digest command (O(1) memory beyond maps). | — |
| **transcripts/lib/format.mjs** | Human and JSON formatters for search hits. | — |
| **transcripts/lib/match.mjs** | Filters + query match for transcript content blocks. | — |
| **transcripts/lib/stream.mjs** | Line-by-line JSONL streamer for Grok transcript dumps — never loads the whole file. | — |

### `tools/lib/`

Shared harnesses and helpers other tools load: git, fs, process, VM and browser helpers (the browser+server harness, the two Node-VM harnesses, the output-path contract, the Chromium flag sets). GitHub and CI-run concepts live in tools/ci/lib instead. A tools/lib file imports nothing from a CLI directory; the edges that predate that rule are listed in tests/unit/tools-lib-layering.test.mjs.

| Tool | Does | Suggested skill |
|---|---|---|
| **lib/ai-ratings-math.mjs** | Pure Pearson / means / style zero-mean helpers for `ai-ratings.mjs` (personality dial census). | — |
| **lib/browser-workers.mjs** | GL-aware Playwright / capture worker defaults (llvmpipe vs SwiftShader). | — |
| **lib/bryce-phone.mjs** | Shared iPhone 15 screen and viewport sizes, native resolution, DPR, safe-area insets and saved settings. | — |
| **lib/cap-ratchet.cjs** | One-way per-circuit count ratchet for the track audits: overCaps (gate) and lowerCaps (--update only lowers). | — |
| **lib/census-entry.mjs** | gpu-game-check's --entry api\|menu\|menu-full and --cam A>B parsing, its menu-prep wait and its race gate. | — |
| **lib/census-hooks.mjs** | Shared TLX census boot and the page pipeline hook the perf censuses evaluate. | renderer-debug |
| **lib/centreline-kinks.cjs** | Centreline kink scan: nodes whose chord-to-chord turn radius is below the road half-width (#2209). | — |
| **lib/changed-files.mjs** | `git diff` path lists naming BOTH ends of a rename, so a file moved out of a watched directory still routes its rules. | — |
| **lib/chromium-path.mjs** | Derives the Chromium executable from playwright-core's browsers.json revision + the browsers root; run it to print. | playwright-probe |
| **lib/circuit-features.cjs** | Game circuit id → reference-trace feature id: the one map the track tools and the accuracy tests read. | survey-track |
| **lib/cli-args.mjs** | Shared CLI flag reader: both `--name=v` and `--name v`, and an unknown flag is an ERROR not a shrug. | — |
| **lib/conflict-cure.mjs** | Pure resolvers for deploy/sync-pr conflict cures: keep both sides' hand edits in index.html and package.json. | — |
| **lib/css-source.mjs** | Reads logical stylesheet families in manifest order for source audits and ratchets. | — |
| **lib/cursor-account-key.mjs** | Resolve a Cursor / Grok Build API key for an account alias from the environment; never prints a value. | — |
| **lib/cursor-transcript.mjs** | Parse Cursor run streams into rows: chat, tool calls (args, outcome, result head), failures, results; modes + masking. | steward |
| **lib/custom-survey-locations.mjs** | Native custom-design imports and source-located authored scenery targets (no browser). | — |
| **lib/deploy-status.mjs** | deploy.mjs verdict markers (`= deploy start/done` in artifacts/logs/deploy.log) and the reader for --status/--wait. | — |
| **lib/flicker-metric.mjs** | Pure per-pixel temporal-instability metric for `shot/flicker-gate.mjs`: luma, flip masks, 8-connected clusters, verdict. | playwright-probe |
| **lib/flyby-audit.cjs** | Fleet audit of the pre-race FLYBY path (FlybySeq.solve) in the node VM: jumps, lift, ground, grid sightline, pan rate. | playwright-probe |
| **lib/frame-fleet.mjs** | Pure FLEET half of frame-report.mjs: compact per-circuit reports, worst-frame summary, and the old-vs-new diff. | — |
| **lib/frame-math.mjs** | Pure framing math for frame-report.mjs: projection, ray-cast vs boxes/terrain, occlusion, horizon, motion, flags. | — |
| **lib/frontmatter.mjs** | One `splitFrontmatter(text)` for skills, agent cards and rules; LF or CRLF, block closed by `---` on its own line. | — |
| **lib/function-crossings.mjs** | Ranks a file's top-level functions by boundary crossings, for extract-module.mjs --rank. | — |
| **lib/game-vm-pool.cjs** | Pool of game-vm contexts in worker threads: one circuit's probe per worker, JSON back — assertions stay in the parent. | — |
| **lib/game-vm.cjs** | Boots js/game.js + `__apex` in a Node VM (renderer/DOM stubbed); `createGame({track})` drives physics, no browser. | — |
| **lib/gate-receipt.mjs** | Gate receipts under artifacts/{merge,ready}-gate/<pr>.json: a gate writes one as a local record; no hook reads it. | steward |
| **lib/generated-paths.mjs** | Generator outputs, one list: deploy.mjs regenerates them at merge. | — |
| **lib/geo-trace.cjs** | Equirectangular lon/lat → metres projection and point-to-segment clamp shared by the circuit-trace tools. | new-track |
| **lib/gh-cli.mjs** | The one `gh` CLI transport for the unprotected tools: thin wrappers over spawnSync / execFileSync / execFile. | — |
| **lib/git-run.mjs** | Shared git helpers: gitRun {code,out,err}, gitMust (throws), gitOut (throwing stdout), gitTry ("" on failure). | — |
| **lib/harness-receipts.mjs** | Classify harness tool result envelopes and retain verifiable issue evidence. | — |
| **lib/harness.mjs** | Shared harness for the headless `__apex` tools: in-process static server + Chromium launch with teardown-safe shutdown. | playwright-probe |
| **lib/hud-geometry.mjs** | In-page HUD box probe (rect, visibility, font px) + the pure overlap/safe-area rules of hud-layout.spec. | — |
| **lib/hud-survey-matrix.mjs** | HUD survey core: cells, quick/full/exhaustive matrices, shards, expected-visible rules, findings, merge, report HTML. | — |
| **lib/impact-map.mjs** | Authored impact-map pins for change-aware spec selection and the generated test index. | — |
| **lib/is-main.mjs** | One entry-point test for tools/: argv[1] and the module resolve to the same real file (symlinks followed). | — |
| **lib/js-strip.mjs** | Dependency-free JS comment/whitespace stripper; the boot wall's eagerCodeBytes ratchet measures its output. | — |
| **lib/junit.mjs** | One reader for Playwright junit.xml: `<testcase>` walk, XML attribute decoding, spec-path normalisation. | — |
| **lib/lint-bins.mjs** | Locates the pinned lint binaries (actionlint, zizmor, glslang, naga, shellcheck) and defines what an absent one means. | — |
| **lib/lint-cache.mjs** | Content-sha-keyed disk cache of per-file linter results, shared by the tree linters (#7917 m2, #8021). | — |
| **lib/mem-census.mjs** | Page-side memory census (track WeakRefs, decoded audio, render objects, forced GC) for the CLI and its spec. | — |
| **lib/node-compile-cache.cjs** | NODE_COMPILE_CACHE env for tooling-fast / run-group child processes (off under coverage). | — |
| **lib/output-paths.mjs** | Path-containment helpers for the `artifacts/` vs `scratch/` output contract; gated by `output-paths.spec.js`. | — |
| **lib/over-road-scan.cjs** | Pure over-road triangle scan shared by tests/specs/terrain-over-road.spec.js (runs in the page) and its unit test. | — |
| **lib/pack-assets.cjs** | Node loader for assets/pack: `parseModel` (mirrors assets.js) and `packAssets()` (the `Assets.modelSync` surface). | asset-pack |
| **lib/paint-floor.mjs** | PAINTED size of every on-screen control and text node (own px × zoom × transform): what a thumb and an eye get. | — |
| **lib/pr-snapshot.mjs** | Shared per-PR GitHub reads (list, PR, files, checks, runs, jobs, comments) behind one ETag cache on disk. | — |
| **lib/presentation.mjs** | Bounded presentation diagnostics, late-resource cleanup, and scene-specific picker receipts for probes. | — |
| **lib/proc-stat-reader.mjs** | Bound shared Linux proc-stat descriptors while reading fresh process metadata on every sample. | — |
| **lib/process-tree.mjs** | Process-tree shutdown shared by Apex jobs and bounded diagnostic supervisors. | — |
| **lib/proxy-fetch.mjs** | A `fetch` honouring HTTPS_PROXY (curl-backed when Node would bypass the agent proxy) for GitHub API callers in tools/. | — |
| **lib/reaper.mjs** | Auto subreaper for tooling-fast/sync-pr where PID 1 is not an init (Codex: `tail`); CI-vs-local Node major check. | — |
| **lib/repo.mjs** | The deploy branch name, one constant: `import { DEPLOY_BRANCH } from "../lib/repo.mjs"`. | — |
| **lib/road-position-checks.cjs** | Position-based road-ribbon checks (running width/advance, skirt depth+attachment, vertical continuity) for verify-track. | — |
| **lib/run-pid.mjs** | Pidfile + tree kill behind `tooling-fast.mjs --stop` and `sync-pr.mjs --stop`; no pgrep -f, no hand-typed PID. | — |
| **lib/screenshot-gallery.cjs** | Shared offline screenshot pages: native navigation, image expansion and responsive cards, without scripts. | — |
| **lib/session-contracts.mjs** | Normalize hosted tool envelopes and diagnose session capability prerequisites without calling remote services. | check-changes |
| **lib/shot-match.mjs** | Pure matcher: where and at what SCALE a live element's pixels appear in a phone screenshot (zero-mean NCC). | — |
| **lib/solid-in-road.cjs** | Solid-in-road audit: `solidsInRoad(track, prims, mesh)` finds shipped prop/glass primitives that stand on the tarmac. | scenery-dress |
| **lib/stats.mjs** | One owner for the copied median/quantile/mean helpers; an empty input answers null (tools/perf/lib keeps NaN). | — |
| **lib/stuck-census.mjs** | Per-car AI stuck / rescue event tracker (pure; the VM loop lives in tools/check/ai-stuck.mjs). | ai-racecraft |
| **lib/survey-scenarios.mjs** | Named survey locations, camera recipes and bounded reproducible scenario plans. | — |
| **lib/sw-stamped.mjs** | Parse sw.js's `const STAMPED_LAZY = [...]` JSON block, LF or CRLF line endings; throws when it is missing. | — |
| **lib/track-build-vm.cjs** | The shared "run the REAL track build headless in a Node VM" harness the audits and VM tests load the engine through. | agent-view |
| **lib/track-shot-survey.mjs** | Shot-survey plans: presets, resume filters, findings/progress JSON, HTML galleries (apex-extras / shot-survey). | survey-track |
| **lib/tumftm.mjs** | Pure TUMFTM racetrack-database CSV parse/decimate → track-designer design + LGPL attribution envelope. | new-track |
| **lib/ui-device-profile.mjs** | Consistent device identities for UI probes; CSS viewports are never inferred from screenshot pixels. | — |
| **lib/ui-mock-core.mjs** | Core of hud-mock/menu-mock: held rAF loop, labelled boxes, CDP capture (png\|jpeg, clip), contact sheet, cell cache. | — |
| **lib/vm-debug-preload.cjs** | Opt-in NODE_OPTIONS=--require preload: rewrite vm filenames to absolute file:// URLs for debug/coverage. | check-changes |
| **lib/vm-sandbox.cjs** | Shared sandbox, console stub, `runFile`, load plan and assets default for the two track VM loaders. | agent-view |
| **lib/vm-script-cache.cjs** | Persist vm.Script cachedData for game-vm manifest eval (content-hash keyed). | — |
| **lib/walk-source.mjs** | `walkSource(dir, { match, skip })`: files depth-first in readdir order; replaces the copied walkJs/walkDir loops. | — |
| **lib/webgpu-chrome-args.cjs** | Single source for WebGPU Chromium flags, shared by `harness.mjs`, `chrome-devtools-mcp.sh` and tests. | mcp-probe |
| **lib/work-tree-id.mjs** | Content id of the WORKING TREE (tracked + untracked, ignore rules honoured) as a git tree hash, and of a commit's tree. | — |

### `tools/ci/`

The test runner and the release pipeline: what to run, how to run it in the background, what CI selected, and the deploy.

| Tool | Does | Suggested skill |
|---|---|---|
| **ci/apt-cached-install.sh** | Installs CI apt packages without the mirror when it can: none if dpkg has them, cached .debs, then bounded apt. | — |
| **ci/auto-sync.mjs** | auto-sync.yml's logic: plan (needs-sync sweep + scope), sync (sync-pr, no push), act (validate, push, label). | steward |
| **ci/bless-artifacts.mjs** | Bless route output: --stage keeps only the baselines a shard rewrote; --merge makes one blessed-baselines artifact. | steward |
| **ci/bot-pr-body.mjs** | Wrap a scheduled bot's one-line PR summary in the PR template (Goal, closed Plan, land item) the merge gate reads. | — |
| **ci/branch-audit.mjs** | Verdicts for branches with no PR and no commit in 48 h: ancestry, merge-tree, line presence, CI (--all: every branch). | — |
| **ci/brief.mjs** | Worker brief: render from a JSON spec, lint a hand-written one (STOP AT, TIP), refuse a duplicate launch. | — |
| **ci/bump-cache.mjs** | Deploy-time content hashing of a STAGED shell (`--apply --at N --root _site`); `--check` in the repo asserts `?v=dev`. | check-changes |
| **ci/carve-gate.mjs** | Gardener carve gate: deploy tip green, ≤10 ready/land PRs, no other Gardener PR, open-PR file overlap. | gardener |
| **ci/change-kind.mjs** | PR diff kind: docs-only, css-only (plus prose), or code — step-level skips, never a pull_request paths filter. | — |
| **ci/check-state.mjs** | PR-body verification state: newest tooling-fast log verdict (fresh or stale vs HEAD) + browser groups not run. | check-changes |
| **ci/check-status.mjs** | /check status: PR state, head pushed/dirty, the = ci line, the gate status, newest local log verdict, live. | check |
| **ci/ci-freeze.mjs** | CI freeze (#13305): pause draft CI while the tip is red, or all PR CI on dispatch:ci-pause; resume by re-run. | — |
| **ci/ci-watch.mjs** | Watches a SHA's or `--pr N`'s CI (`--pages` too); a line per job, `--tests` a red's tests + tail; `= ci <verdict>`. | steward |
| **ci/claude-agents.mjs** | Claude Code CLI adapter, reads only: auth status, the remembered cloud-address registry and local session reads. | — |
| **ci/closing-refs.mjs** | Lists closing keywords (fix/close/resolve #N) in a PR body whose target is an open PR; ship-pr refuses on any (#5929). | steward |
| **ci/config-paths.mjs** | Classifies files (or a PR's) as protected / routine / plain config paths and names the `config-ok` the PR needs. | — |
| **ci/ctx-baseline.mjs** | A transcript's first-turn context by part: system prompt, tool schemas per server, listings, brief. | dispatcher |
| **ci/cursor-agents.mjs** | Cursor agents client: read, wait, artifacts, usage; launch/followup/cancel/archive/delete of agents it launched. | — |
| **ci/decisions-fold.mjs** | Validates `docs/decisions.d` fragments (`--check`); `--fold` appends them into `docs/DECISIONS.md` and deletes them. | — |
| **ci/deploy-child.mjs** | Bounded deploy child supervision, including descendants and cooperative shutdown. | — |
| **ci/deploy.mjs** | The ONE deploy: fetch, merge, tooling-fast, gate node suites, sweeps if geometry moves, verify-track, then `--pr`. | — |
| **ci/docs-fast-tests.mjs** | The unit files a docs-only change runs: read by the pre-commit hook and tooling-fast's docs-only mode; prints them. | — |
| **ci/geometry-paths.mjs** | Single source for "which sweeps does this diff need?": the fleet trigger (from TRACK_VM) and the targeted-suite table. | — |
| **ci/gh-comments.mjs** | Issue reader: title, labels, body, the K newest comments, linked PRs; or comments since T (`--decision`: Bryce's). | steward |
| **ci/grok-bot.mjs** | Grok Bot client, READ ONLY, per account: list bots, a bot's setup, its chat, or export everything to artifacts/. | — |
| **ci/guards-report.mjs** | Names EVERY failing guard in a `node --test` TAP log with its fix command (efficiency review 2026-10-30, finding 4). | — |
| **ci/guards-verdict.mjs** | Commit-gate verdict cache for test:guards (#2889 slice 1). | — |
| **ci/handoff-check.mjs** | Handoff pre-check: origin branch head == local HEAD, and the PR body's one handoff fence names that head. | handoff |
| **ci/job-log.mjs** | Reads job logs by job id or `--run <id>`: failing tests + tail, or `--grep <re>` lines, timestamps stripped. | steward |
| **ci/lib/arg-hint.mjs** | Shared unknown-flag helper: did-you-mean plus a canonical one-line usage; no CLI of its own. | check-changes |
| **ci/lib/brief-from-issue.mjs** | A launch spec (brief.mjs render's JSON) derived from an issue's GitHub state: the planner's body shape is the brief. | — |
| **ci/lib/bus-routing.mjs** | Validate orchestrator bus destinations and match exact successor addresses. | — |
| **ci/lib/conclusions.mjs** | Named sets of GitHub Actions conclusions that count as red, one per meaning, each with its reason. | — |
| **ci/lib/conflict-hunks.mjs** | Pure diff3 conflict-hunk cures for sync-pr: generated blocks, additions-only unions, DECISIONS.md renumbering. | — |
| **ci/lib/github-fetch.mjs** | Async GitHub REST client for fetch-based tools: githubHeaders and retryingFetch (retries 429/5xx). | — |
| **ci/lib/green.mjs** | "Is this sha green?" in one place: first-attempt green over ci.yml and pages.yml runs, and a stdin CLI for shells. | — |
| **ci/lib/guards-record.mjs** | The tooling A `apex-guards` record: the job that writes it, the line, its one parser and a stdin CLI for shell readers. | — |
| **ci/lib/land-ci-evidence.mjs** | Read and bind Land's CI evidence to a PR, run, suite and attempt. | — |
| **ci/lib/lease.mjs** | The Hand-off `owner:` lease: its parser, the seven lease states and the adopted-unleased check. | — |
| **ci/lib/merge-status.mjs** | The merge-gate `gate` commit status (land.yml): its state, age, measured tip and the STALE / REFUSED / ARM-RACE flags. | — |
| **ci/live-run-check.mjs** | Prints WARN if this branch has in-progress ci.yml runs (3 s API lookup); exit 0 always. | — |
| **ci/merge-priority.mjs** | Merge priority tiers (red-fix > priority > normal > docs) and the docs\|code train lane; pure, no I/O. | — |
| **ci/nightly-group.mjs** | Pick the browser GROUP tonight's scheduled ci.yml run should cover. | — |
| **ci/orch-cycle.mjs** | Cycle reads in parallel: one log per step, one filtered summary when all are done. | dispatcher |
| **ci/orch-launch.mjs** | Launch/archive/notifications: `prep` writes args, `archive` lists session ids, `digest` one line each. | dispatcher |
| **ci/owned-registration.mjs** | New tool/test in OWNED → the registration files the guards demand (hand or generated); `--json`. | dispatcher |
| **ci/pages-rearm.mjs** | Re-arm the Pages train when its queue dropped the deploy tip's own run (#5530). | — |
| **ci/path-overlap.mjs** | Advisory delegation overlap against open-PR diffs and supplied sibling briefs; GET-only, never a reservation. | — |
| **ci/playwright-occupancy.mjs** | Classifies process-table lines for Playwright occupancy — the MCP lock oracle; an idle server is not busy. | — |
| **ci/poll-live-shell.mjs** | Poll github.io until the live shell matches this deploy, a newer train | — |
| **ci/pr-line.mjs** | One line per PR in any state (head, draft/ready/merged/closed, mergeable, labels, merged_at), `--files` its paths. | steward |
| **ci/pr-review-read.mjs** | Reviewer's one-call PR read: head sha, state, labels, changed files, check-run tally (failed names) and the body. | challenge |
| **ci/pr-wait.mjs** | Explain one PR's current wait from bounded GET evidence, without polling or changing GitHub. | check |
| **ci/prune-branches.mjs** | Lists or deletes merged/absorbed branches with no open PR; --also verdicts are archived to refs/archive/* first. | steward |
| **ci/ready-gate.mjs** | Pre-flip gate: open draft, Plan closed, Structural guards or the local tooling-fast stamp green on the tip, memory ok. | steward |
| **ci/rebless-baseline.mjs** | Re-bless menu-baseline goldens from a CI run: list moved -actual/-diff to review, --apply copies them. | css-play |
| **ci/remote-group.mjs** | One test:* browser group on 4 llvmpipe runners (browser-group.yml), time-packed shards; line per shard, then `= group`. | check-changes |
| **ci/run-group.mjs** | Runs every node `npm run test:<group>` from tests/groups.json; `--skip-tf` drops what the guards shards ran. | — |
| **ci/sentinel-reconcile.mjs** | PR sentinel reconcile: one line per PR (head, state, labels, CI verdict, merged_at) from one pull GET + ci-watch. | fleet |
| **ci/session-status.mjs** | Prints the branch's handoff block (sessions, commits, dirty/unpushed, verdicts, live run); `--pr` adds live PR state. | check-changes |
| **ci/session-transcript.mjs** | Digest saved `list_events` pages into a timeline: prompts, replies, commands, MCP calls, subagents, errors. | fleet |
| **ci/shepherd-state.mjs** | PR shepherd cycle helper: unreviewed green drafts, record a reviewed head, gate one PR (ready-gate + merge-gate). | fleet |
| **ci/ship-pr.mjs** | Runs ready-gate on a draft PR; on a pass prints the two `gh api` REST calls that land it, or makes them (--apply). | steward |
| **ci/sweep-shards.mjs** | Deterministic measured-time packing for the geometry sweep CI matrix. | — |
| **ci/sync-pr.mjs** | Syncs a PR branch to the deploy tip (fetch, merge, verify). Without --push: no push, HEAD left on sync-pr-<branch>. | check-changes |
| **ci/sync-step.mjs** | The sync worker's adopt and hand-back steps: the ADOPT comment, the lease, the needs-sync re-check. | — |
| **ci/tip-alarm.mjs** | Tip alarm: a red deploy-branch Pages / nightly CI run posts ONE tip-red: on the Board; tip-green: on the next pass. | — |
| **ci/tip-sweep.mjs** | Tip sweep planner: every 2 h, the browser groups no merge since that group's last sweep routed (#7907, D4 A on #7517). | — |
| **ci/token-burn.mjs** | Land's GITHUB_TOKEN core.used lines per UTC hour (peak, low remaining) and per event (a step estimate). | — |
| **ci/train-replay.mjs** | Merge-train replay: fetch closed trains + cars, the Step 0 table, simulated merges/h and time-to-land per policy. | dispatcher |
| **ci/train-size.mjs** | Merge-train sizing: per-car red risk, risk-budget packing, stacked trains with rebuild-above-red, eject+continue. | dispatcher |
| **ci/train-status.mjs** | Merge train status: the open or last train PR, cars, CI tally, gate, the screen job's result line, close reason. | — |
| **ci/twinned-specs.mjs** | Browser specs whose assertions a VM twin replays on the fast gate. `--json`; exits 1 if a twin drifted. | — |
| **ci/unowned-check.mjs** | One line per PR: head sha, draft, labels, and non-plain config paths. Read-only. | fleet |
| **ci/vendor-doctor.mjs** | Vendor doctor, reads only: per vendor (Claude, Cursor, Codex, Grok) CLI, sign-in, key state and the next fix. | — |
| **ci/verification-receipt.mjs** | Source-bound evidence for ordinary local verification; never a landing permission. | — |
| **ci/verify-live.mjs** | Post-deploy byte and SHA-256 verification for the shell, secondary pages, service worker, and eager and lazy assets. | — |
| **ci/wait-for.mjs** | The generic background waiter: block until the 1-min load drops, a file is non-empty, or a pid is gone (exit 0 / 124). | — |

### `tools/bridge/`

The session side of the phone bridge (skill phone-bridge): read-only watchers of the bridge issue.

| Tool | Does | Suggested skill |
|---|---|---|
| **bridge/overlay.mjs** | Phone-bridge overlay: a `dom` reply's element boxes drawn over a `snap` JPEG as one SVG, from files or the issue. | phone-bridge |
| **bridge/send.mjs** | Phone-bridge sender: posts one `apex-cmd` fence (with the driver `by`) and, with --wait, prints its OWNER `apex-result`. | phone-bridge |
| **bridge/snap-decode.mjs** | Phone-bridge snap decoder: a `snap` reply's `value.jpeg` data URL written out as a .jpg, from a file or the issue. | phone-bridge |
| **bridge/watch.mjs** | Phone-bridge watcher for Monitor: one line per new OWNER `apex-result`/hello; rate-limit backoff; never posts. | phone-bridge |

### `tools/check/`

Static guards over the source — a red exit here is a defect, not a report.

| Tool | Does | Suggested skill |
|---|---|---|
| **check/ai-band.mjs** | Rubber-band profile: dead zone, forward/reverse, _bandNow vs gap — Melder checklist. | ai-racecraft |
| **check/ai-field.mjs** | Field behaviour of the AI race: pace spread, stringing out, settled vs oscillating passes, dwell, mistake rate. | ai-racecraft |
| **check/ai-human.mjs** | Does the AI race a HUMAN as it races another AI? Yield elections, lean dwell and contact with a player on the line. | ai-racecraft |
| **check/ai-line.mjs** | Where the AI actually puts the car in a corner: approach offset and apex depth per baked corner, with run-to-run range. | ai-racecraft |
| **check/ai-pace.mjs** | How fast is the AI field, per circuit and per difficulty? Simulated laps in the VM, no browser, no renderer. | ai-racecraft |
| **check/ai-race.mjs** | One entry for the AI instruments: pace / solo / field / tactics / line / human / ratings / band. | ai-racecraft |
| **check/ai-ratings.mjs** | Pearson matrix and column stats over DriverRatings.BASE — the personality dial check. | ai-racecraft |
| **check/ai-solo.mjs** | Each AI car alone on the circuit, fixed seed: best solo lap, field spread, and order vs tier x skill. | ai-racecraft |
| **check/ai-spread.mjs** | AI-only race field spread: gaps to the leader at P2/P5/P10/last per lap, lapped cars, lap-time consistency. | ai-racecraft |
| **check/ai-strategy-census.mjs** | The AI field's tyre strategy over a whole race with TYRE WEAR real: stop counts, stints, compounds, stop reasons. | ai-racecraft |
| **check/ai-stuck.mjs** | AI stuck / rescue census: per-car stuckT episodes and rescue teleports over N seeds (VM, AI-only). | ai-racecraft |
| **check/ai-tactics-ab.mjs** | AI racecraft A/B: ai-tactics on N circuits x seeds vs a saved baseline; median deltas of contact, swaps, stuck. | ai-racecraft |
| **check/ai-tactics.mjs** | AI racecraft over N laps: intervals in s, stuck-behind-slower, attack conversion, swap-backs (+ --mode human). | ai-racecraft |
| **check/audio-test.cjs** | Objective engine-audio pitch test — we cannot listen headless, so it measures the synthesised pitch instead. | audio-debug |
| **check/autopilot-matrix.mjs** | Compare VM autopilot laps. Use --preset for the 68-case suite or --random N for reproducible holdouts. | tune-physics |
| **check/bloat-scan.mjs** | Size report for slim-bloat: ratchets.json line-ceiling slack, SKILL.md / agent line counts. `--json`; never edits. | slim-bloat |
| **check/boot-wall.mjs** | Boot wall size (eager <script> count, raw and code bytes), live or at a git ref: the eager* tree ratchets. | — |
| **check/brake-cue-calibrate.mjs** | Brake-cue calibration (VM): cue call point vs AiDrive.brakeTarget, dry/rain on slicks, conditionCues off/on. | tune-physics |
| **check/car-field-writes.mjs** | Static guard: a `c.<name> =` write in game.js, physics/ or race/ to an undeclared car field fails a test (#6920 U1.4). | check-changes |
| **check/check-gctx.mjs** | Holds `types/game-ctx.d.ts` to the real `G` façade and every module's use of `G` to the `.d.ts` (espree, optional tsc). | check-changes |
| **check/check-js-types.mjs** | Type-checks the JS files that opt in with `// @ts-check` (JSDoc + the repo's local tsc, noEmit). | check-changes |
| **check/check-physics.mjs** | Physics stability probes: `check-physics.mjs <bank\|grip\|roadfollow\|steer>` — no-NaN, forward motion, steering authority. | tune-physics |
| **check/compound-rule-probe.mjs** | Two-compound rule probe (VM): race N laps, optional second compound, finishRace(); DSQ/penalty lines + stints. | race-weekend |
| **check/corner-speeds.mjs** | Per-corner apex and minimum speeds from a headless VM lap, against cited real 2025 pole-lap minimums. | tune-physics |
| **check/defend-duel.mjs** | Staged two-car duels on a straight: defendPull ON vs OFF, same cell both arms (`--track --fracs --gaps --dxs --pair`). | ai-racecraft |
| **check/destructure-usage.mjs** | Fails when a file destructures a name its script-global provider does not export (a dropped name after a rebase). | slim-bloat |
| **check/determinism-bisect.mjs** | First-divergent-step finder: compare two per-step game-vm state traces (seeds or builds). | agent-view |
| **check/doctor.mjs** | Read-only YAML/refs/mirrors/browser/deps doctor; --json and optional --catalog FILE. No browser or network. | check-changes |
| **check/dup-functions.mjs** | Scans js/, tools/, tests/ for a function declared twice in one scope: the hoisted later copy wins, the first is dead. | check-changes |
| **check/dup-keys.mjs** | Scans js/ for a DUPLICATE key in one object literal — the merge hazard where two sessions add a field and later wins. | check-changes |
| **check/episode-diff.mjs** | Names the per-car field that broke seeded replay: replays a seed N times in the VM, diffs cold vs warm. | — |
| **check/extract-module.mjs** | Reorg helper for `game.js` extractions: free-reference analysis of a line range, rewritten against `G.<name>` (`--out`). | slim-bloat |
| **check/font-digits.py** | Measure every shipped font's DIGIT ADVANCES and OpenType figure features | — |
| **check/lifecycle-census.mjs** | Offline VM lifecycle census: typed resource snapshots and diffs across entry, reset, cancellation and failed boot. | check-changes |
| **check/lockup-bench.mjs** | Straight-line brake sweep: peak axFracF / afF, wheelLock, flat-spot growth. | tune-physics |
| **check/lod-kinds.mjs** | Lint the shared LodSelect kinds and asset-pack model references. | — |
| **check/merge-hygiene.mjs** | Keep ratchets.json + groups.json one-entry-per-line and stably sorted; `--check` (default) / `--fix`. | check-changes |
| **check/occlusion-estimate.mjs** | How much would occlusion culling save? Exact software visibility per 72 m cell, no GPU. | renderer-debug |
| **check/physics-ab-sweep.mjs** | One-parameter physics A/B (VM): player-dyn skidpad rows per value x CAR WEIGHT and a yaw/uF/uR/aF/aR delta table. | tune-physics |
| **check/physics-oracle.mjs** | Golden physics traces (VM): raw-double per-step player state + track queries for the apex-26 TypeScript port gate. | tune-physics |
| **check/physics-tune-sweep.mjs** | How DRIVEABLE is each notch of each handling slider? Drives the real DOM slider, then a curvature-fed closed-loop lap. | tune-physics |
| **check/player-dyn.mjs** | Player vehicle-dynamics bench (VM): braking, accel, skidpad, step steer, trail-brake, lift-off, power-on, flick. | tune-physics |
| **check/quali-calibrate.mjs** | Qualifying calibration (VM): measures solo flying laps and writes `tests/data/quali-calibration.json`. | race-weekend |
| **check/quick-validate.mjs** | Fast refactor gate: boots the game once and probes the critical paths (globals, race, physics, lighting) in ~30-60 s. | check-changes |
| **check/ratchets.mjs** | Size ratchets: ratchets.json + ratchets.d/ deltas. `--check`, `--update`, `--fold`, `--json`, `--base`, `--failing`. | — |
| **check/route-subset.mjs** | Routing A/B subset: copies named skills' phone.json rows + their near neighbours into scratch/route-prompts.json. | agent-config |
| **check/scan-globals.mjs** | Derives the REAL global-reference graph of the IIFE build (espree/eslint-scope): assigns, eval-time reads, edges. | check-changes |
| **check/shader-validate.mjs** | glslang over the GLX GLSL ES 3.00 shaders, naga (advisory) over the WGX WGSL; offline, skips LOUDLY without the binary. | renderer-debug |
| **check/shell-ids.mjs** | Every element id the JS looks up must exist: shell, runtime-created, or reported as dynamic. `--json`. | check-changes |
| **check/skill-budget.mjs** | Skill description budget report: words/chars per skill, the always-on totals and headroom vs agent-config-budgets.json. | agent-config |
| **check/skill-cmd-audit.mjs** | Skills audit: missing tools/ paths on node/bash lines and bare backticked script basenames. | agent-config |
| **check/skill-routing-eval.py** | Routes the phone.json prompts through the REAL skill set via `claude -p`; scores which skill fired (correct/wrong/none). | agent-config |
| **check/track-oracle.mjs** | Golden track-query grid (VM): Tracks.sample/banking/onKerb/wallAt/inPitLane as raw doubles for the apex-26 port gate. | agent-view |
| **check/tree-counts.mjs** | Counts behind the `tree` ratchets: CSS classes/spacing/colour, shell nodes, bare catches, waits, sleeps. `--offenders`. | — |
| **check/trim-comments.mjs** | Strips dividers, closed banners and loc pointers; `--headers` shortens headers; `--narrative` needs explicit paths. | slim-bloat |
| **check/twin-fidelity.mjs** | Mutation gate: each tests/data/mutants.json row must redden its declared tests (weekly: twin-fidelity-weekly.yml). | — |
| **check/vm-loader-hunt.mjs** | VM loader hunt: tests/helpers + tests/unit files that name a js/ file, and whether each mentions the missing global. | check-changes |
| **check/vm-portable.mjs** | Which specs `tests/helpers/vm-page.js` could run under `node --test`: per-spec blocking calls + a portable count. | — |
| **check/vstd-lint.mjs** | REPORT, not a gate: lists every `.speed`-vs-literal comparison, always exits 0. The gate is tests/unit/vstd-invariant. | tune-physics |
| **check/workflow-lint.mjs** | actionlint + zizmor over .github/workflows, offline; skips LOUDLY (fails under --require) without the binary. | check-changes |

### `tools/gen/`

Author-time generation: the generated doc blocks, the shell, and the asset bakes.

| Tool | Does | Suggested skill |
|---|---|---|
| **gen/assets.mjs** | Author-time asset bake CLI: `bake-synthetic[-models]`, `bake-atlas`, `bake-model`, `verify` (licence + md5 + budget). | asset-pack |
| **gen/bake-elevation.mjs** | Offline elevation baker — precomputes per-track elevation profiles into a `CircuitElevations` global. | new-track |
| **gen/bake-flyby.mjs** | Bakes a copied `window.FlybyShots = [...]` blob into js/camera/flyby-shots-data.js's DEFAULT shot list. | playwright-probe |
| **gen/blender/assemble-entrance-camera.py** | Assemble exported entrance car samples and Blender camera controls. | — |
| **gen/blender/crew-body.py** | Blender-authors the pit crew body (overalls, full-face helmet, gloves, pit shoes) into js/garage/crew-draw.js. | — |
| **gen/blender/crew-choreo.py** | Blender-authors garage enter/leave crew variants and the in-race pit crew into js/garage/crew-choreo.js. | — |
| **gen/blender/garage-camera-rigs.py** | Blender-authors moving garage camera rigs (crane, orbit, dolly, rear track, drone, steadicam) into js/garage/arrival.js. | — |
| **gen/blender/garage-entrance-camera.py** | Author and export editable Blender entrance camera blocking. | — |
| **gen/blender/garage-entrance.py** | Author and export the entrance car rig from evaluated Blender scenes. | — |
| **gen/blender/garage-light-cues.py** | Blender-authors the garage LIGHT CUES into js/garage/scene-moods.js (lazy) and their index into scene.js. | — |
| **gen/blender/garage-previz.py** | Editable Blender previz of the garage arrival / drive-out (bay, shutter, car, keyed camera) from arrival-poses JSON. | — |
| **gen/blender/garage_entrance_camera_export.py** | Export saved entrance camera F-curves without rebuilding the source. | — |
| **gen/bundle-shell.mjs** | Deploy-only bundling of the EAGER shell scripts into a few content-hashed files (#11105; D-075). | check-changes |
| **gen/compress-audio.mjs** | Cap soundtrack bitrate: re-encode listed assets/music tracks to 128 kbps from their git originals; --check scans frames. | — |
| **gen/ensure-built.mjs** | Builds missing or stale gitignored site outputs (BUILT_PATHS) for serve, test and deploy entries. | check-changes |
| **gen/garage-defaults.mjs** | Apply an exported GARAGE file to the shipped defaults in `js/data/garage-defaults.js`; `--check` reports drift. | — |
| **gen/gen-arch-table.mjs** | Generates the module index block of `docs/ARCHITECTURE.md` from the manifest + each file's header; `--check` drift. | check-changes |
| **gen/gen-changelog.mjs** | Validates `docs/changelog.d` fragments (`--check`); `--fold` writes them into `CHANGELOG.md` under the build. | check-changes |
| **gen/gen-circuit-meta.mjs** | Builds js/track/circuit-meta.js (circuit picker metadata; a gitignored build product, LAZY_CIRCUIT hydrates). | check-changes |
| **gen/gen-codex-agents.mjs** | Emit `.codex/agents/*.toml` (Codex custom agents) from shared cards and host-specific adapters; `--check`. | agent-config |
| **gen/gen-cursor-agents.mjs** | Emit the five forked `.cursor/agents/*.md` cards from `.claude/agents` (Cursor frontmatter, same body); `--check`. | agent-config |
| **gen/gen-cursor-rules.mjs** | Emit `.cursor/rules/*.mdc` from `.claude/rules` (`paths`→`globs`, else `alwaysApply`); `--check`. | agent-config |
| **gen/gen-flags-table.mjs** | Regenerates the DevFlags table in `docs/DEBUG-HOOKS.md` from `js/core/dev-flags.js`; `--check`. | check-changes |
| **gen/gen-hooks-table.mjs** | Regenerates the `__apex` hook index in `docs/DEBUG-HOOKS.md` from the live `__apex` keys (VM boot) + source; `--check`. | agent-view |
| **gen/gen-ladder-figures.mjs** | Prints the gate-ladder sizes (unit files per rung) from tests/groups.json; --json / --table. Writes nothing. | check-changes |
| **gen/gen-lib.mjs** | Shared writer for the `gen-*.mjs` generators: `--check` vs write, marker-block replacement. | check-changes |
| **gen/gen-locales.mjs** | Regenerate locales/en.json and manifest hashes from I18n.t / data-i18n call sites. | — |
| **gen/gen-mcp-configs.mjs** | Emit `.cursor/mcp.json` and `.codex/config.toml`'s `[mcp_servers.*]` block from `.mcp.json`; `--check`. | agent-config |
| **gen/gen-output-surface.mjs** | Generates the agent output catalog from tools, npm scripts and configured MCP routes; --check detects drift. | agent-config |
| **gen/gen-quali-calib.mjs** | Regenerates the qualifying factors in `js/race/quali-model.js` from `tests/data/quali-calibration.json`; `--check`. | race-weekend |
| **gen/gen-roster.mjs** | Builds js/roster.js (ApexRoster) from tools/manifest.cjs; a gitignored BUILT_PATHS product. | check-changes |
| **gen/gen-shell.mjs** | Generates the shell tag blocks, sw.js precache seed and js/roster.js from the manifest; `--check` fails on drift. | check-changes |
| **gen/gen-slider-doc.mjs** | Regenerates the slider tables in `docs/LIGHTING-TUNER-SLIDERS.md` from `TUNE_DEFS`; `--check` fails on drift. | lighting-tuner |
| **gen/gen-test-groups.mjs** | Regenerates package.json's `test:*` scripts (and union groups' files) from tests/groups.json; `--check`. | check-changes |
| **gen/gen-tools-readme.mjs** | Generates `tools/README.md` from each tool's `@doc` / `@skill` / `@section` header tags; `--check` fails on drift. | check-changes |
| **gen/import-models.mjs** | Batch glTF → AX26 model importer for real CC0 model PACKS (directories of .gltf + .bin + textures). | asset-pack |
| **gen/move-tree.mjs** | Tree mover: renames from a JSON old→new map, sweeps every citing path, records MOVED, regenerates the shell; `--plan`. | — |
| **gen/new-kind.mjs** | Scaffold a packed scenery LOD kind in the shared LodSelect table. | — |
| **gen/settings-defaults.mjs** | Apply an exported SETTINGS file to the shipped defaults in `js/data/settings-defaults.js`; `--check` reports drift. | — |
| **gen/synth-models.mjs** | Procedural AX26 model catalog for `assets.mjs bake-synthetic-models` — buildings, grandstands, industrial; no network. | asset-pack |
| **gen/targets.mjs** | Prints the GENERATED doc paths (`TARGET` of every gen-*.mjs), one per line; the hooks derive their block list from it. | — |
| **gen/title-art.mjs** | Draws index.html's #title-car from js/car/car3d.js through the garage camera; --check fails on drift. | — |
| **gen/track-stills.mjs** | One car-free in-game still per circuit into `assets/stills/<id>.webp` for the picker hero (`--only/--frac/--force`). | playwright-probe |
| **gen/trees/bake-trees.mjs** | Manual tool: `npm i --no-save @dgreenheck/ez-tree three` (never a package.json | scenery-dress |
| **gen/trees/caps.mjs** | Frozen LOD0/LOD1 triangle caps from the 2026-10-19 tree-budget measurement | scenery-dress |
| **gen/trees/install-trees.mjs** | Run after `node tools/gen/trees/bake-trees.mjs`. Writes models/<species>_lod<n>.bin and one manifest | asset-pack |
| **gen/vendor-three.mjs** | Vendors three.js (patch, terser-minify, write vendor/three-<ver>/ + MANIFEST.json); `--check` verifies hashes. | check-changes |
| **gen/voice-audition.mjs** | Generate a 12-call voice audition with Kokoro, OpenAI or ElevenLabs; credentials stay author-side. | audio-debug |
| **gen/voice-corpus.mjs** | Races the game VM and writes radio lines by channel to `tools/gen/voice-corpus.json` for voicepack.mjs. | audio-debug |
| **gen/voicepack.mjs** | Author-time radio voice pack (Kokoro-82M) → `assets/voice/<id>.{bin,json}`; `--list` prints the phrases. | audio-debug |

### `tools/docs/`

Agent-facing generated pages: the coverage table, the hook index and the static impact map.

| Tool | Does | Suggested skill |
|---|---|---|
| **docs/gen-agent-index.mjs** | Regenerates the agent index and hook page (`--check`), plus a local impact report. | agent-view |
| **docs/gen-coverage-table.mjs** | Builds the per-file coverage page (artifacts/, never committed) from each suite's header or groups.json note. | check-changes |
| **docs/hunt-note.mjs** | Runtime-hunt note skeleton: header, Method, impact-ranked findings table and Hand-off block. | runtime-hunt |
| **docs/knowledge-gc.mjs** | docs/notes retention: lists uncited notes; `--apply` archives them and repoints links; `--index`; `--move`. | slim-bloat |
| **docs/remeasure-alert.mjs** | Note-expiry alert: notes due for re-measure within REMEASURE_WARN_DAYS or overdue → one Board comment per 24 h. | slim-bloat |

### `tools/shot/`

Headless observation of the running game: framed screenshots, one-expression evals, the agent surface, a CPU profile.

| Tool | Does | Suggested skill |
|---|---|---|
| **shot/ab-gallery.mjs** | Capture matched game views or import image pairs into an appendable, portable A/B comparison gallery. | — |
| **shot/agent.mjs** | Agent toolbelt CLI — boots headless and calls one agent-view surface (`world`/`track`/`scene`/`rollout`/`help`). | agent-view |
| **shot/apex-capture.mjs** | Parallel headless screenshot sweep across cameras/tracks/modes → `scratch/captures/apex-capture/<purpose>/`. | playwright-probe |
| **shot/apex-eval.mjs** | Boot the game headless, evaluate one `__apex` expression, print JSON: `apex-eval.mjs monza '__apex.corners()'`. | playwright-probe |
| **shot/backend-compare.mjs** | Same deterministic scene on GLX/TLX/WGX + numeric pixel diff (MAD, %px changed) and per-backend console errors. | playwright-probe |
| **shot/baked-scenery.mjs** | Curated free-cam gallery of `bakedModel` sites (Monza/Spa/Silverstone/Monaco/Vegas); PNGs + `manifest.json`. | playwright-probe / scenery-dress |
| **shot/cam-corners.mjs** | Straight-vs-corner camera swing on Monaco, Spa, Suzuka, Monza, and Zandvoort. | — |
| **shot/cam-motion.mjs** | Chase/far/heli speed-open and per-mode corner pose, from the rig not a second dolly. | — |
| **shot/capture-benchmark.mjs** | Sequential cold-scene benchmark across GPU/browser/profile combinations; records unsupported cells. | playwright-probe |
| **shot/capture-contract.mjs** | Shared bounded input/output and pixel evidence contracts for capture CLIs. | — |
| **shot/capture-diagnostics.mjs** | Bounded Chromium GPU provenance and opt-in streamed capture tracing. | — |
| **shot/capture-fallbacks.mjs** | What a capture drew LESS of, or loaded MORE of, than a player's page (#5790): the TLX software-renderer fallbacks | — |
| **shot/capture-gallery.mjs** | Verify capture indexes and package all images, recipes and source receipts into a portable static gallery. | — |
| **shot/capture-job.mjs** | Bound a single MCP screenshot job and publish its verified PNG evidence. | — |
| **shot/capture-options.mjs** | Validated shared screenshot profiles, scope, rendering stack, and session options. | — |
| **shot/capture-runtime.mjs** | Serial browser capture lifecycle with identity, diagnostics and teardown on every path. | — |
| **shot/capture-set.mjs** | Run a bounded mixed capture set as one Apex browser job with per-cell evidence. | — |
| **shot/design-matrix.mjs** | Source-bound captures: browser preflight, bounded commands, safe resume, HTML and hashed gallery.json. | garage-parts-livery |
| **shot/export-history-evidence.mjs** | Export selected committed evidence files, preserving Git blob identities without executing the old checkout. | — |
| **shot/flicker-gate.mjs** | Rendered z-fighting gate: still camera at known fight sites, sub-mm dolly jitter, per-site flip ceiling; JSON + exit 1. | playwright-probe |
| **shot/flyby.mjs** | Contact sheet + JSON of the pre-race FLYBY shots, flagging a camera in scenery. `--track --frames --out --u --shots`. | — |
| **shot/frame-report.mjs** | Node-only FRAMING REPORT of flyby shots: cover, occlusion, sky, motion, ASCII; --fleet sweeps all, --diff compares two. | playwright-probe |
| **shot/garage-angles.mjs** | Garage shots, ONE Chromium: walks teams x liveries x parts x cameras x viewports; clears dead DISPLAY. | — |
| **shot/garage-before.mjs** | Recipe for garage-before.yml: 11-team shards, 7 views, MANIFEST, change-gate; fetch script shares it. | garage-parts-livery |
| **shot/garage-frame.mjs** | Garage turntable screenshot + garageCam() JSON for WebGPU/WebGL2 A/B. | — |
| **shot/garage-interior.mjs** | PNG gap-pixel gate for garage-frame.mjs (flat wall / paddock bleed); used after soft/CDP capture. | — |
| **shot/garage-tap.mjs** | GARAGE tap from the title, prebuild ON vs OFF on one tree: tap-to-first-frame ms (__apex.garagePrebuild). | playwright-probe |
| **shot/gen-scenery-locations.cjs** | Regenerate/check the all-circuit emitted-scenery screenshot location catalog. | — |
| **shot/helmet-lid-frame.mjs** | 852×393 helmet-lid studio: front and rear panels, pixel counts for the visor peak and rear spoiler. | — |
| **shot/hud-live-sample.mjs** | Sample moved HUD pieces every few ms in an unfrozen race after position jumps; report time spent off screen. | survey-ui-matrix |
| **shot/hud-mock.mjs** | Race-HUD layout shots on black: mocked widgets, labelled boxes, overlaps in red; portrait race boots with portraitOk. | survey-ui-matrix |
| **shot/hud-survey.mjs** | Race-HUD survey: devices x cameras x presets/themes/scale → overlaps, missing, offscreen, tiny text + shots, gallery. | survey-ui-matrix |
| **shot/lib/camera-rig.mjs** | The camera-rig file list and its VM loader, shared by `cam-motion.mjs` and `cam-corners.mjs`. | f1-animation-cameras |
| **shot/lib/design-matrix-run.mjs** | Source-bound capture manifests, file verification and bounded garage JSON-line transport. | — |
| **shot/lib/design-matrix.mjs** | Design-review matrix core: PART_BOXES, ANGLES, COLOURS, LIGHTS, expandMatrix, frameForPart, labelDiff, manifest. | garage-parts-livery |
| **shot/lib/garage-camera-catalog.mjs** | Named garage targets, camera aliases, stations and livery field mappings. | garage-parts-livery |
| **shot/lib/survey-runner.mjs** | Shared shot-survey runner: identical plans, failure state and gallery rows for CLI and MCP. | survey-track |
| **shot/lib/wx-grid.mjs** | Weather×time grid maths: TODS×WEATHERS layout, Rec.709 luminance, cell ratios. | playwright-probe |
| **shot/loading-probe.mjs** | Tap RACE! headless; record preparation, garage, flyby and first presented race frame. `--settle ms --invalidate`. | — |
| **shot/motion-capture.mjs** | Records a driven clip via `recordVideo` (headless rAF is frozen), extracts frames, scores per-frame flicker. | playwright-probe |
| **shot/pit-shots.mjs** | Pit-lane shot set, one boot per circuit: entry, exit, lane overview and each team's box, from the resolved geometry. | playwright-probe |
| **shot/policy-run.mjs** | Closed-loop policy runner (VM): seeded reset, world() → act() until done; prints off-track entries, laps, cuts. | agent-view |
| **shot/probe-page.mjs** | Probe helpers: reduced-motion init, backend pick, garage open/settle, soft/#game CDP shot. | — |
| **shot/profile-gameloop.mjs** | Headless V8 CPU profile of the game loop → a `.cpuprofile` for Chrome DevTools. | playwright-probe |
| **shot/publish-evidence.mjs** | Packages generated evidence with provenance and publishes checksum-verified GitHub Release assets outside Git history. | — |
| **shot/replay-camera-probe.mjs** | Offline-fixture live-render camera discontinuity probe across replay entry, seek, follow, exit and reentry. | f1-animation-cameras |
| **shot/replay-probe-summary.mjs** | Summarise a replay-camera-probe result per phase: boundary eye jump, max/median step, failures; no browser. | f1-animation-cameras |
| **shot/repro-shot.mjs** | Render a player's exact frame from an `__apex.repro()` blob. Its COCKPIT output is WRONG — read the header. | playwright-probe |
| **shot/run-capture-request.mjs** | Validate bounded CI requests and run native captures plus portable gallery export without shell interpolation. | — |
| **shot/scenery-source-hash.cjs** | Fingerprint all scenery geometry/build inputs used by the named screenshot catalog. | — |
| **shot/shot-gallery.cjs** | Survey gallery entries stay distinct when shot names collide, including the image each card points at. | survey-track |
| **shot/shot-jobs.mjs** | Pure helpers for shot.mjs: CLI/batch job parse, output format, track grouping. | — |
| **shot/shot-survey.mjs** | Multi-track shot survey CLI (job backend): track-session boots, resume, progress/findings JSON. | survey-track |
| **shot/shot.mjs** | One Chromium session for one or many framed shots (`--batch`); JPEG/raster modes for cheaper sweeps. | playwright-probe |
| **shot/steer-triage.mjs** | Steer triage: from one `__apex.inputState()` JSON, the source `Input.steer()` picks and the symptom reference. | input-controls |
| **shot/track-session.mjs** | Persistent track session (`--serve`): boot once, then JSON-line shot/eval/track/sheet/diff ops in seconds each. | survey-track |
| **shot/visor-lab-export.mjs** | Copy the committed Visor Lab authoring files and the game's visor runtime into an existing Site checkout. | — |
| **shot/wx-grid.mjs** | Weather×time 24-cell grid + luminance.json (6 weathers incl. storm × 4 TOD). One Chrome boot; --track --turn. | playwright-probe |

### `tools/perf/`

The profiler: per-subsystem spans, CPU profile, hitch scan, Perfetto trace, and the A/B delta against a git ref.

| Tool | Does | Suggested skill |
|---|---|---|
| **perf/boost-press-census.mjs** | BOOST per-press pipeline census: counts three createRenderPipeline per spaced press vs equal no-BOOST windows. | — |
| **perf/cpuprofile-summary.mjs** | Summarise a .cpuprofile: self ms by file, top-N self and inclusive ms by function url:line:column. | — |
| **perf/devicefarm-host.mjs** | Device Farm automated-run body: on the AWS Mac host, Safari bench legs + Instruments trace into $DEVICEFARM_LOG_DIR. | — |
| **perf/devicefarm-iphone.mjs** | AWS Device Farm: Safari on a real iPhone (remote access + Appium); renderer probe, BENCHMARK WEBGPU vs WEBGL2. | — |
| **perf/devicefarm-method.mjs** | Device Farm harness method helpers (#3676): unit history and governor-tier-moved, kept pure so they are unit-tested. | — |
| **perf/devicefarm-opus-probe.mjs** | A·H18's Opus decodeAudioData probe (#3710): the function devicefarm-iphone.mjs `opus` serialises into Safari. | — |
| **perf/devicefarm-syslog.mjs** | Device Farm iOS syslog -> WebContent footprint dumps, process memory limits, jetsam/kill and GPU-buffer lines. | — |
| **perf/diagnostics.mjs** | Starts one bounded heap, GPU allocation or VM lifecycle census run; read reports with diagnosticQuery. | renderer-debug / mcp-probe |
| **perf/first-race-census.mjs** | First-race pipeline census: TLX WebGPU on Lavapipe, one driven first lap; every createRenderPipeline after | — |
| **perf/garage-census.mjs** | Garage perf census (#B·L24): frame CPU, draws/tris/programs, heap, DOM, Car3D.build ms per body style. | mcp-probe |
| **perf/hot-bench.mjs** | VM microbench of step, physState and nodeAt: 6x hang ceiling vs a checked-in per-call baseline. | — |
| **perf/idle-pipeline-census.mjs** | Idle pipeline-churn census: three createRenderPipeline per equal idle race window (GAS held, no BOOST). | — |
| **perf/lib.mjs** | Aggregation + A/B diff for tools/perf/profile.mjs (median of repeats, spread, win/regress/noise verdict). | — |
| **perf/lit-wgsl-census.mjs** | Hash the WGSL a TLX WebGPU race compiles (lavapipe) and diff two trees: does a change re-key Safari's pipeline cache? | — |
| **perf/live-render-matrix.mjs** | #2572 render matrix: rebuild A/B, context loss, quality tiers, visibility/resize, night/mirror per backend. | renderer-debug |
| **perf/load-census.mjs** | Load census (#6609 step 1): raw / gzip -9 / stripped bytes per tools/manifest.cjs group, plus the P0–P4 phase budgets. | — |
| **perf/lod-census.mjs** | LOD census (#6547): per circuit x detail 0/1/2, tris by channel, instances, batches, texture MB, lazy bytes. | scenery-dress |
| **perf/mesh-census-lib.mjs** | Pure aggregation for mesh-census: pass/source/distance bands + #2657 recommend. | — |
| **perf/mesh-census.mjs** | Mesh census (#2657/#2631): main/mirror tris by distance band and source. | playwright-probe / renderer-debug |
| **perf/p0-census.mjs** | P0 census (#7918): eager js/ files the title never runs, from a VM boot under V8 coverage; shrink-only list. | — |
| **perf/profile.mjs** | One profiler CLI (spans \| cpu \| hitch \| trace \| step) with --repeat noise floor and --base <ref> A/B delta table. | playwright-probe |
| **perf/query.mjs** | Summarise a saved profile (spans JSON or .cpuprofile: top-N self/total, fn/file filter) or compare two spans JSONs. | playwright-probe |
| **perf/runtime-memory.mjs** | Nonintrusive, feature-detected CDP heap/DOM/performance counters on a parent-owned browser session. | mcp-probe / js-debugger |
| **perf/session-budgets.mjs** | Session perf budgets: hang ceilings vs recorded phone lines for garage, grid, frames and heap. | — |
| **perf/vm-alloc-census.mjs** | VM alloc census: object vs boxed-double bytes per race frame in the real game loop vs a baseline (--update). | — |
| **perf/vm-leak-census.mjs** | VM leak census: live GPU handles, event listeners and timers across race → QUIT TO MENU cycles (count-based, exact). | — |

### `tools/gfx/`

Renderer and GPU probes — GLX, WGX, TLX, and the adapter census.

| Tool | Does | Suggested skill |
|---|---|---|
| **gfx/batch-visible-probe.mjs** | Read-only probe: is one instanced scenery batch (cota yellow tecpro) submitted and lit-visible on software or hardware. | — |
| **gfx/black-frame-check.mjs** | Black-frame check: prints the #game-soft luma + glCaps.lost page expression; judges its saved reply. | runtime-hunt |
| **gfx/census-verdict.mjs** | Reads one image's census + four game-check JSONs, prints the Verdict rows and fails on what the game reported. | renderer-debug |
| **gfx/chunk-reach.cjs** | How much chunked scenery a pass reaches, counted headlessly: re-bins triangles into 72 m cells like `createChunkedMesh`. | — |
| **gfx/chunk-share-census.mjs** | Do adjacent chunks share a lamp list? Per baked `LampChunks` table: empty chunks, adjacent-equal pairs, longest run. | renderer-debug / lighting-tuner |
| **gfx/frame-hitch.mjs** | Measures per-rAF-callback main-thread cost and finds PERIODIC hitches (spike train + autocorrelation). | playwright-probe / renderer-debug |
| **gfx/gfx-probe.mjs** | WebGL2 (GLX), WEBGPU + THREE screenshot probe with software, Lavapipe or verified hardware Chromium paths. | renderer-debug / mcp-probe |
| **gfx/gltf-selftest.mjs** | Self-test for the `js/render/shared/gltf.js` GLB loader (Node ESM, no deps). | renderer-debug |
| **gfx/glx-call-census.mjs** | What does ONE GLX frame cost in GL calls? Wraps the live WebGL2 context mid-race; per-frame draw/bind/upload averages. | renderer-debug |
| **gfx/gpu-census.mjs** | Does this machine have a real GPU? Launches full Chromium per flag set and reports the adapter (`census_only` in CI). | — |
| **gfx/gpu-game-check.mjs** | Portable sibling of gfx-probe (no Lavapipe, no Linux paths): boots the game on the runner's real GPU and dumps errors. | — |
| **gfx/gpu-mem-census.mjs** | Requested WebGL2 or WebGPU (--webgpu) allocation estimates by format, with explicit-delete accounting. | renderer-debug / playwright-probe |
| **gfx/gpu-mem-webgpu.mjs** | Page-side WebGPU allocation wrapper: bytes by format and usage, label + stack per create. | renderer-debug |
| **gfx/knob-ab.mjs** | Visual knob A/B: same frame with a lightTune knob ON twice (noise floor) and OFF; fails unless ON vs OFF beats noise. | renderer-debug |
| **gfx/live-frame-census.mjs** | Phone-shaped driven race per backend x track: frame/JS percentiles, GC, slow GL/WebGPU calls, mid-race pipelines. | mcp-probe |
| **gfx/mem-census.mjs** | Memory census: heap after GC, live tracks, three render objects and decoded audio per track load (picker or race path). | mcp-probe / check-changes |
| **gfx/mem-cycles-lib.mjs** | gpu-game-check --mem-cycles helpers: an in-page live GPUBuffer/GPUTexture counter and the per-cycle plateau verdict. | mcp-probe |
| **gfx/pass-census-lib.mjs** | Pure helpers for pass-census --park: the exact cell, its key, the baseline compare and --collect. | renderer-debug |
| **gfx/pass-census.mjs** | Draw calls and triangles per render pass (main, mirror, sun/lamp shadow, post) per frame: the exact count behind #2657. | renderer-debug / playwright-probe |
| **gfx/res-scale-census.mjs** | Counts TLX post-target reallocations, live textures and the step's own cost over a setRenderScale sweep. | renderer-debug |
| **gfx/road-lut-census.mjs** | Census: can WGX's road LUT hand the shader a track frame rotated 90 degrees? | renderer-debug |
| **gfx/ssr-probe.mjs** | Captures the wet-road screen-space reflection and reports why it looks as it does — the SSR lighting probe. | renderer-debug |
| **gfx/tlx-pack-check.cjs** | Decodes packed TLX attributes and asserts no shader DECISION changed (material layer, flag branch, MAT id). No browser. | — |
| **gfx/wgx-capture.mjs** | Thin alias → `gfx-probe.mjs --backend webgpu` (WGX soft-present + optional readback). | renderer-debug |
| **gfx/wgx-shot.mjs** | WebGPU screenshots, one track or `--gallery`: `canvas.png`, HUD, `view.txt`; polls until pixels are non-black. | renderer-debug |
| **gfx/wgx-validate.mjs** | REAL Dawn validation of the WGX renderer in-container (~5 s): full Chromium, races a track, fails on any GPU error. | renderer-debug |

### `tools/track/`

Circuit geometry and scenery: the build guard, the baseline-gated audits, the survey and the start-line maths.

| Tool | Does | Suggested skill |
|---|---|---|
| **track/aero-zone-turns.cjs** | Pairs each geometry-detected straight with the `def.turns[]` indices bounding it, so an aero-zone claim can be checked. | agent-view |
| **track/audit-circuit.cjs** | Per-circuit audits (verify/float/clip/coplanar/props/ground/groundAt) vs baselines, one call; `--json`, `--checks`. | survey-track |
| **track/barrier-jumps.cjs** | Pure helpers: max adjacent \|Δbar\| / wallAt step on a barrier table (run-off terminus teleports). | check-changes |
| **track/build-gallery.cjs** | Build a filterable HTML/WebP gallery from local captures or survey branches; preserves existing output. | survey-track |
| **track/centreline-kinks.cjs** | Lists single-node centreline kinks (node radius < half-width) per circuit; `--gate` pins counts, `--update` lowers. | — |
| **track/clip-audit.cjs** | PROP-VS-PROP interpenetration detector (emission-order adjacency); `--gate` ratchets against `clip-baseline.json`. | scenery-dress |
| **track/coplanar-audit.cjs** | Z-fighting detector — same-facing coplanar faces (`dot ≥ 0.999`); `--gate` ratchets against `coplanar-baseline.json`. | scenery-dress |
| **track/corner-frames.cjs** | Fleet audit: turns[] on curvature peaks, bankZones and corner-labelled scenery kits on the corner they name. | survey-track |
| **track/designer-code.mjs** | Headless designer share-code checker: decode APXT1/APXT2 via editor-vm, validate + insight summary; `--json`. | new-track |
| **track/float-audit.cjs** | Exhaustive FLOATING-scenery detector — wraps `TrackGeom` emitters and reports props above/under the ground; `--all`. | survey-track |
| **track/footprint-rejected.cjs** | Shrink-only ratchet on modelGroups whose emitted footprint is rejected every build (non-pit "footprint rejected"). | scenery-dress |
| **track/footprint-support.cjs** | Library, no CLI: full-footprint support checks for box masses (exact vertical contacts, review shot jobs). | scenery-dress |
| **track/graph-parity.cjs** | Scene-graph migration gate: builds every circuit twice (baseline ref vs tree) and diffs prop geometry vertex for vertex. | scenery-dress |
| **track/ground-audit.cjs** | Buried/unsupported/coplanar gates by count and named prop id, advisory footprint warnings; `--why --json`, `--shots`. | scenery-dress |
| **track/import-circuit-path.mjs** | Projects a `bacinger/f1-circuits` GeoJSON feature into a circuit def's `path`; `--self-check` diffs committed traces. | new-track |
| **track/kerb-inventory.cjs** | Every red/white kerb-looking element per circuit: drawn where, onKerb or grass, walled or not (#7703). | scenery-dress |
| **track/lap-grade.cjs** | Steepest-grade top N and worst terrain-over-road (`groundY().overRoad`) over a lap or a frac window; VM, no browser. | agent-view |
| **track/line-audit.mjs** | Audits the baked racing line on real circuits: slope, clamp time, corner-time / lap-time gains, tighter corners. | agent-view |
| **track/measure-props-over-road.mjs** | Prop geometry on/above the racing line for ONE track; JSON report, `--shots` writes PNGs to `artifacts/tmp/`. | scenery-dress |
| **track/merge-surveyor.mjs** | The track-surveyor hand-back: scope check, merge --no-ff, verify-track, worktree remove; --dry-run prints the plan. | survey-track |
| **track/new-circuit-checklist.mjs** | New-circuit checklist: def + scenery pair, rosters, geojson, flag, golden hash, baselines; --capture-golden. | new-track |
| **track/official-corners.cjs** | Fits the F1 timing outline (FastF1's MultiViewer source) onto the built centreline; places each official turn number. | survey-track |
| **track/props-tris.cjs** | Per-circuit props triangles after hidden-face strip + vertex compaction; proves compaction render-identical. | scenery-dress |
| **track/refresh-f1-circuit-reference.mjs** | Explicit maintenance tool that refreshes the offline F1 circuit reference data; tests never call it or the network. | new-track |
| **track/rotate-markings.cjs** | Rotates each circuit's `turns` onto a corrected start line by the scenery arc shift, then re-sorts (`--write` applies). | new-track |
| **track/scenery-shift.cjs** | Print a circuit's sceneryStartFrac and _sceneryShift; convert a frac between scenery and racing frames. | scenery-dress |
| **track/scenery-triage.cjs** | One-call scenery triage: audit-circuit, then float/ground --why and each emitting js/ line with source. | scenery-dress |
| **track/startline-probe.cjs** | Checks that can FAIL a `startFrac`: \|k\| at s=0 (120 m mean, ±40 m max), the 24-slot grid span, first apex hand. | agent-view |
| **track/startline-snap.cjs** | Derives `startFrac` from a real start/finish coordinate: projects into the def's `path`, snaps to the nearest segment. | new-track |
| **track/stitch-osm-ring.mjs** | Stitches OpenStreetMap `highway=raceway` ways into ONE closed ring for import-circuit-path.mjs. | new-track |
| **track/survey-gallery-lib.cjs** | Shared helpers for build-gallery / survey-gallery-page: survey branch list, raw GitHub URLs, git blobs. | — |
| **track/survey-gallery-page.cjs** | Offline circuit gallery: pre-rendered captures, native circuit navigation and recipe downloads. | — |
| **track/survey-packet.mjs** | Survey-track packet: scaffolds scratch/survey-track/<id>/evidence.json and prints the track-surveyor prompt. | survey-track |
| **track/survey-track.mjs** | One-command circuit survey: aerial/orbit/driver-eye shots per spot plus a flagged ground-profile probe; `--oblique`. | survey-track |
| **track/surveyor-scope.mjs** | Hand-back scope check: lists files a track-surveyor branch changed outside its circuit pair (exit 1 if any). | survey-track |
| **track/track-accuracy-validator.mjs** | Shape-error maths (per-circuit `shapeBound`, global fallback, `signedArea`, …) for the circuit-accuracy tests. | new-track |
| **track/track-model-usage.cjs** | Browser-free track VM report of packed model lookups, recorded placements, and declared asset metadata. | scenery-dress |
| **track/track-sweep.cjs** | Evaluate one __apex expression on listed circuits or --all in the Node VM; one line or JSON row each. | agent-view |
| **track/track-verts.cjs** | Per-circuit vertex + model-diagnostics dump for exact before/after diffing (`--diff before.json`). | agent-view |
| **track/tumftm-import.mjs** | Converts TUMFTM racetrack-database CSV centrelines into track-designer apex26.track envelopes (LGPL-attributed). | new-track |
| **track/turn-frac.mjs** | Racing-lap frac of a circuit's turns by number or corner name (turns: + tools/track/corner-names). | playwright-probe |
| **track/verify-track.cjs** | Headless build guard: runs `buildRoad/Terrain/Props/Gate` for one circuit (or `--all`) in a VM; any THROW fails. | agent-view |

### `tools/car/`

The car and the garage: option sweeps, livery and crest rendering, career economics.

| Tool | Does | Suggested skill |
|---|---|---|
| **car/audit-parts.mjs** | Capture every catalog part, body style and finish with validated selection and resumable evidence. | garage-parts-livery |
| **car/car-fit-audit.mjs** | Do Car3D parts connect? Per-joint GAP/PENETRATION/ZFIGHT/OPEN audit of the 11 cars; --base = no new failures. | garage-parts-livery |
| **car/career-economy.mjs** | Sims a career season per starting team through the real `Career.settleRound()`; reports what a year's income affords. | career-mode |
| **car/carshot.mjs** | Cropped studio-orbit car JPEG, self-booting: `carshot.mjs [az] [tod] [teamIdx] [out]` → `artifacts/tmp/carshot.jpg`. | playwright-probe |
| **car/cockpit-pale-sweep.mjs** | Does anything in the COCKPIT read as a blank pale slab? Ray-casts the real Car3D cockpit from the driver's eye. | playwright-probe |
| **car/crest-sweep.mjs** | Measures every team crest offline by replaying `LiveryTex.drawCrest` into a recording 2D context + scanline raster. | playwright-probe |
| **car/flank-occlusion.mjs** | Ray-tests cover-flank stations against the real car mesh + wheels from a garage camera; reports what is hidden. | garage-parts-livery |
| **car/garage-check.mjs** | Garage node gates in one call: test:garage-unit, parts-ladder, factory-ai-setup and touched livery/crest units. | garage-parts-livery |
| **car/helmet-sheet.mjs** | Rasterises each js/car/helmets.js design onto the real shell and writes a labelled contact-sheet PNG. | playwright-probe |
| **car/helmet-trace.mjs** | Projects the helmet shell into a side-on photo, samples the real colour per (t, az), writes a colour map. | playwright-probe |
| **car/lib/carview-capture.mjs** | Keep the isolated viewer's body, flap and decal identity aligned with capture requests. | — |
| **car/lib/customization-plan.mjs** | Browser-free customization capture plans from canonical body, finish and part registries. | — |
| **car/lib/fit-checks.mjs** | Fit-audit checks over an analysed car: GAP, PENETRATION, ZFIGHT, OPEN edges. | — |
| **car/lib/fit-geom.mjs** | Fit-audit geometry core: load/build Car3D cars, weld pieces, grid queries, visibility mask. | — |
| **car/livery-contrast.mjs** | Sweeps every team x spine design offline and reports any large area that fails to separate from what it covers. | garage-parts-livery |
| **car/logo-authored-sweep.mjs** | Does the colour picked in the TEAM LOGO row get painted? Scores `LiveryTex.markPalette` over team × livery × colours. | playwright-probe |
| **car/parts-ladder.mjs** | Would anyone ever PICK this catalog option? Proves no paid option is dominated by a cheaper one (offline, no browser). | garage-parts-livery |
| **car/parts-sweep.mjs** | How much does each catalog option change the car? Builds all options offline via `node:vm` against the right baseline. | garage-parts-livery |
| **car/render-car.mjs** | Headless batch renderer for `carview.html` — orbit presets, `--team=all` walks the grid, contact sheet; needs :3456. | playwright-probe |
| **car/spine-station.mjs** | Measures + rasterises where every spine design lands on the cover flank, and the crown's own mark — offline, no browser. | garage-parts-livery |
| **car/trace-logo.mjs** | Author-time: regenerates `js/car/crest-paths.js` from a team logo bitmap in git history (k-means inks, contour walk). | playwright-probe |
| **car/tri-census.mjs** | Car mesh census: tris/verts per body style × aero × draw tier (player, field, caster, far); --root = another checkout. | garage-parts-livery |

### `tools/garage/`

Blender authoring and deterministic runtime motion exports for the garage crew.

| Tool | Does | Suggested skill |
|---|---|---|
| **garage/arrival-poses.mjs** | Samples the real GarageArrival poses (pit stop, race start, after-race home) to JSON frames for the Blender previz. | — |
| **garage/arrival-snap.mjs** | Garage arrival snap check (VM): flags a final pose step far larger than the clip's typical last-second step. | f1-animation-cameras |
| **garage/author-crew-motion.py** | Authors editable Blender garage guide actions and exports deterministic runtime motion curves. | — |
| **garage/author-departure.py** | Authors the garage departure blocking scene and exports allocation-light transform samples. | — |

### `tools/ui/`

Menu geometry and the CSS edit loop, plus the axes (viewport, scale, circuit) they share.

| Tool | Does | Suggested skill |
|---|---|---|
| **ui/audit-diff.mjs** | Library behind `layout-audit --diff <before.json>`: added / fixed findings per screen\|viewport cell (no browser). | survey-ui-matrix |
| **ui/audit-summary.mjs** | Bounded summary of a layout-audit audit.json: totals, worst cells, per-screen rollup, one cell expanded on request. | survey-ui-matrix |
| **ui/bryce-paint.mjs** | Owner-phone acceptance: PAINTED text/tap sizes, safe box, page scroll per window × UI SIZE; measure or check. | — |
| **ui/bryce-phone.mjs** | Inspect the iPhone 15 viewport and native resolution, check emulation (--measure) or save a screenshot (--shot). | — |
| **ui/circuit-axis.mjs** | The `--circuits` axis for the two menu screens that draw a circuit (#select preview, #track-detail) in the fit tools. | survey-ui-matrix |
| **ui/css-play.mjs** | One-screen CSS edit loop: host the tree, open a menu, dump structured DOM, hot-swap a stylesheet, screenshot. | css-play |
| **ui/design-evidence.mjs** | Computed design tokens, axe accessibility evidence and standalone screenshot reviews. | css-play |
| **ui/escape-owner.mjs** | Who owns Escape on a screen: top layer, data-esc/-close, door, nested :modal; prints the outcome. | ui-menu-a11y |
| **ui/explorer.mjs** | UI exploration: missions, navigation atlas, filmstrips, phone/fault/a11y probes, replay reduction, scene reports. | survey-ui-matrix |
| **ui/explorer/audit-evidence.mjs** | Strict, bounded joins of native audit evidence; no audit heuristics or CLI imports. | — |
| **ui/explorer/browser.mjs** | UI explorer browser adapter: real actions, bounded DOM evidence, fault injection and Chromium traces. | — |
| **ui/explorer/catalog.mjs** | UI explorer mission recipes and independent-browser task briefs. | — |
| **ui/explorer/core.mjs** | Validated UI replay data, semantic atlas states and bounded delta debugging without executable input. | — |
| **ui/explorer/css-evidence.mjs** | Bounded CDP inherited and container CSS candidates with explicit unavailable evidence. | — |
| **ui/explorer/fault-schedule.mjs** | Replay bounded lazy-script faults through an existing session/action adapter; no browser controller. | — |
| **ui/explorer/inspector.mjs** | Read-only UI inspection: semantic controls, explicit live bindings, hit tests, CDP styles and state differences. | — |
| **ui/explorer/modes.mjs** | Eight UI exploration modes sharing bounded evidence, replay and a real navigation graph. | — |
| **ui/explorer/report.mjs** | Offline UI explorer evidence report with native navigation, linked state graph and safe local artifacts. | — |
| **ui/explorer/summary.mjs** | Offline summaries of saved explorer JSON (replay bundles, inspections); no browser, no inference beyond the data. | — |
| **ui/explorer/transitions.mjs** | Bounded adaptive classification histories and forward/reverse viewport path comparisons. | — |
| **ui/fit-audit.mjs** | The NUMBERS fit audit over viewports × interface scales: tap targets, legibility floor, clipped-without-scroll. | ui-menu-a11y |
| **ui/flows.mjs** | UI interaction flows (844x390 touch): doors, double-tap, focus, Escape, Back, persist, search, rotate, D-pad; --diff. | ui-menu-a11y |
| **ui/flows/core.mjs** | UI flows pure core: flags, catalogs, evidence → pass/fail/warn/skip rows, --diff, flows.md. | ui-menu-a11y |
| **ui/flows/probes.mjs** | UI flows browser probes: real taps/keys, one fresh context per check group; evidence for flows/core.mjs. | ui-menu-a11y |
| **ui/issue-shots.mjs** | Download the screenshots attached to an issue or PR (body + comments) so a worker can open and measure them. | — |
| **ui/layout-audit-timings.mjs** | Records layout audit phase timings and in-flight state in an atomic per-run receipt. | — |
| **ui/layout-audit.mjs** | ONE CLI for menu geometry + PNG/DOM capture: clip/tap/overflow matrix, `--gallery`, `--screen=ID`, `--survey`. | survey-ui-matrix |
| **ui/look-diff.mjs** | Pixel-diff each ScreenLooks/PauseOpts/TitleLayout knob value vs the default: DEAD/SUBTLE/VISIBLE + contact sheet. | css-play |
| **ui/look-diff/core.mjs** | Library for look-diff: knob catalog read in a vm, args, pixel/geometry diff, DEAD/SUBTLE/VISIBLE classes. | css-play |
| **ui/menu-capture.mjs** | Library (not a CLI): `runMenuShot` / `runMenuGallery` behind `layout-audit --gallery` / `--screen=`. | survey-ui-matrix |
| **ui/menu-mock.mjs** | Menu layout shots (SCREENS x VIEWPORTS), 3D off: boxes, tap/overflow/text numbers, cell cache. | survey-ui-matrix |
| **ui/menu-readiness.mjs** | Serializable menu readiness predicate, used with bounded Playwright polling. | — |
| **ui/menu-screen-ids.mjs** | `SCREEN_IDS` + `listScreenIds` (library): the catalog ids for MCP schemas (#13910). | survey-ui-matrix |
| **ui/menu-screens.mjs** | Canonical `SCREENS` + `VIEWPORTS` + `OVERLAY_IDS` (library) for the layout tools. | survey-ui-matrix |
| **ui/phone-shot-diff.mjs** | Compare a phone screenshot with the live page on the Bryce-phone preset: which elements are a different SIZE. | — |
| **ui/profile-survey.mjs** | Owner-profile screen survey: all menu screens at contract windows A/C/D/As, seeded from the settings export. | — |
| **ui/reach-score.mjs** | Offline two-thumb reach + dead-space score per menu screen from layout-audit DOM dumps or explorer inspections. | survey-ui-matrix |
| **ui/review-captures.mjs** | Build a portable offline screenshot review from a bounded local evidence manifest. | css-play |
| **ui/tap-floor.mjs** | Shared tap floors (WCAG 24 + body `--tap`) and in-page measure (label union, ÷ zoom) for the layout tools. | survey-ui-matrix |
| **ui/theme-axis.mjs** | The `--theme=` axis (dark / light) for layout-audit: sets the context colorScheme AND the game's own uiTheme setting. | survey-ui-matrix |
| **ui/ui-reset.mjs** | Shared door-first overlay reset (resetOverlays, titleUsable): hidden=true only as a logged fallback. | survey-ui-matrix |
| **ui/ui-scale-axis.mjs** | The `--scale=` axis (40–200 % interface size) shared by layout-audit and fit-audit. | survey-ui-matrix |

### `tools/lighting/`

The lighting tuner: A/B harnesses, slider effectiveness, and the batch campaign package.

| Tool | Does | Suggested skill |
|---|---|---|
| **lighting/ab-lighting.mjs** | A/B harness for every tunable lighting constant — each knob rendered committed vs swapped; out → `scratch/captures/`. | lighting-tuner |
| **lighting/lighting-tuner-sweep.mjs** | Does each LIGHTING TUNER slider change the image? Sharded, resumable, paired A→B→A' sampling per (condition, knob). | lighting-tuner |
| **lighting/look-survey-n10.mjs** | Capture/stitch 12 N10 lighting surveys → ignored artifacts/lighting/sheets/; --dry-run, --sheets-only, --force. | — |
| **lighting/look-survey-sheet.py** | 4×5 tod×weather sheet: artifacts/lighting/shots/<id>/ → ignored artifacts/lighting/sheets/<id>_grid.png. | mcp-probe |
| **lighting/preset-validation.mjs** | Shared lighting snapshot/proposal validation: profile keys, knob bounds and slider grid; deterministic change receipts. | lighting-tuner |
| **lighting/resolve-knob.mjs** | Shipped lighting layers per knob for track\|tod\|wx, plus LightStore's resolved value (Node VM). | lighting-tuner |
| **lighting/slider-effect-live.mjs** | The `--live` harness imported by `slider-effect.mjs`: chase+park recipes, restores the pre-push live value on exit. | lighting-tuner |
| **lighting/slider-effect-view.py** | Visual filter for a slider A/B: `filter.png`, `heat.png`, `sheet.png`, MAD/p99/max stats. | lighting-tuner |
| **lighting/slider-effect.mjs** | LIGHTING TUNER effectiveness: no-browser catalog (group/class/gate/risk/tag) plus `--live <id>` A/B ramp. | lighting-tuner |

### `tools/mcp/`

MCP wrappers and daemons — the repo's own apex_* server, the Chrome DevTools bridge, the phone report pair.

| Tool | Does | Suggested skill |
|---|---|---|
| **mcp/apex-claude-agents.mjs** | Existing-server Claude tool descriptor and handler (reads only); no separate server or credential store. | — |
| **mcp/apex-claude-auth.mjs** | Check named harness credentials and start isolated Claude, Grok or Cursor CLI approvals. | — |
| **mcp/apex-claude-cloud-control.mjs** | Launch and message scoped Claude Code cloud sessions through the native CLI. | — |
| **mcp/apex-cursor-control.mjs** | Manage repository-scoped Cursor Cloud agents and runs. | — |
| **mcp/apex-evidence-compare.mjs** | Compare two saved, version-pinned job PNGs without opening a browser. | — |
| **mcp/apex-evidence-pack.mjs** | Assemble saved job evidence links, exact read arguments and an optional contact sheet. | — |
| **mcp/apex-extras.mjs** | Handlers for apex_track (track session), apex_job_* (background CLIs), apex_profile and apex_ui_fit / apex_ui_shot. | check-changes |
| **mcp/apex-grok-control.mjs** | Manage registered Grok cloud agents and runs in the Apex Cloud Agents environment. | — |
| **mcp/apex-harness-accounts.mjs** | Resolve host-configured harness account aliases without exposing credentials. | — |
| **mcp/apex-harness-claude-export.mjs** | Register and read private operator exports of an exact Claude Code cloud session. | — |
| **mcp/apex-harness-claude-local.mjs** | Read local Claude Code sessions and paginated transcript text through the public Agent SDK. | — |
| **mcp/apex-harness-codex.mjs** | Read checkout-scoped Codex sessions through the local App Server. | — |
| **mcp/apex-harness-grok-local.mjs** | Replay host-registered Grok CLI headless streams without resuming a session. | — |
| **mcp/apex-harness-grok.mjs** | Read repository-scoped Grok Build Cloud sessions and transcript pages. | — |
| **mcp/apex-harness-grokbot.mjs** | Read an account's Grok Bot bots, their setup and chat transcript pages (GrokBotService, read-only). | — |
| **mcp/apex-harness-inbox.mjs** | Read paged messages from the Apex orchestrator inbox on GitHub issue #8679. | — |
| **mcp/apex-harness-issue.mjs** | Read an open F1 issue and check one scoped transcript page for its canonical reference. | — |
| **mcp/apex-harness-sessions.mjs** | Read repository-scoped agent sessions across harnesses through apex-tools MCP. | — |
| **mcp/apex-harness-text.mjs** | Redact and bound inline and scanned transcript text for harness readers. | — |
| **mcp/apex-job-browser-policy.mjs** | Classifies Apex browser jobs, cancellable runners, and external browser endpoints for shared admission. | — |
| **mcp/apex-job-diagnosis.mjs** | Report job phases, cleanup and observed renderer evidence from a bounded status snapshot. | — |
| **mcp/apex-report.js** | Browser paste, not a node tool: one diagnostic JSON bundle from a live page (diag, GL identity, log ring, errors). | mcp-probe |
| **mcp/apex-sim-trace.mjs** | Record bounded Node VM simulation traces and compare SHA-256-pinned receipts offline. | agent-view |
| **mcp/apex-tools-mcp.mjs** | Repo MCP server: wraps a pinned subset of these CLIs as `apex_*` tools; tree (no lock) vs browser (lock). | check-changes |
| **mcp/apex-tools-mcp.sh** | Cursor / Cloud stdio entry for the `apex_*` MCP (`.mcp.json` → `serve`); `help`/`call`/`smoke` from a shell. | check-changes |
| **mcp/apex-workflows.mjs** | Preferred Apex workflow routes backed by the existing tool handlers. | — |
| **mcp/browser-http-up.mjs** | Keep the phone browser MCP and its public tunnel up. Reuse a live address; start one only when it is dead. | phone-bridge |
| **mcp/browser-http.mjs** | Phone-sized Chromium over streamable HTTP on 127.0.0.1. Not a .mcp.json server. | phone-bridge |
| **mcp/browserstack-mcp.sh** | Official @browserstack/mcp-server wrapper (help/status/run): `browserstack` stdio server, env credentials only. | mcp-probe |
| **mcp/capture-pilot.mjs** | Route one bounded Bahrain pilot to a dedicated Apex HTTP worker. | — |
| **mcp/capture-set-evidence.mjs** | Validate terminal capture-set receipts and project bounded capture provenance for MCP readers. | — |
| **mcp/capture-set-plan.mjs** | Browser-free, typed plan for a bounded menu, garage and race capture job. | — |
| **mcp/capture-set-retry.mjs** | Plan a new capture set from a trusted terminal report and reconciled job state. | — |
| **mcp/catalog-discovery.mjs** | Bounded browser-free canonical parts, livery and garage camera discovery; validated audit filters. | garage-parts-livery |
| **mcp/cdmcp-bg.mjs** | Detach/status/wait/stop twin of `test-bg.mjs` for `cdmcp-measure.py`: `cdmcp-bg.mjs boot --port 3462`. | mcp-probe |
| **mcp/cdmcp-cli.py** | Stdio JSON-RPC client for chrome-devtools MCP: `list-tools`, `call`, `survey-title`, `apex-shot`, `slider-ab`. | mcp-probe |
| **mcp/cdmcp-lamps-tune.py** | Asserts the LAMPS tuner sliders via Chromium MCP using `lightState().meanLampRGB` / `bakedLights` / `lampPosts`. | mcp-probe |
| **mcp/cdmcp-lamps.py** | Night lamp screenshot suite via chrome-devtools MCP (Qatar, Singapore, Bahrain, Monza); `--port`, `--only`, `--limit`. | mcp-probe |
| **mcp/cdmcp-measure.py** | Background-friendly Chromium MCP measure suite: boot (network/console/LCP), ui floors, full(+heap); `= run` verdict. | mcp-probe |
| **mcp/chat-gateway.mjs** | Portable namespaced chat MCP gateway with serialized browser ownership and explicit release. | mcp-probe |
| **mcp/check-chat-contract.mjs** | Check local stdio catalogs, saved native receipts, or read-only hosted MCP canaries. | mcp-probe |
| **mcp/chrome-devtools-mcp.sh** | Wrapper for the local `scratch/chrome-devtools-mcp` clone: `clone`/`build`/`run`/`verify`/`status`/`help`. | mcp-probe |
| **mcp/chrome-devtools-runtime.mjs** | Version gate for chrome-devtools-mcp: materialize the Apex 1.7.0 fixes; 1.11.0 passes unpatched; else fail closed. | — |
| **mcp/claude-code-profile.mjs** | Open Claude Code sign-in or the cloud session picker in an operator's private terminal. | — |
| **mcp/debug-chrome.mjs** | CLI + apex_debug_chrome: start/status/stop the shared headless Chromium (CDP 9222) that debug MCPs attach to. | — |
| **mcp/diagnostics-tools.mjs** | Typed diagnostics job schema and plan for apex_job_start (the apex_diagnostics wrap left 2026-11-03). | renderer-debug / mcp-probe |
| **mcp/doctor-catalog.mjs** | Doctor catalog: canonical F1 environment and plugin support. | — |
| **mcp/fast-verification-receipt.mjs** | Distinguish a completed fast verification result from a producer refusal. | — |
| **mcp/garage-plan.mjs** | Browser-free bounded garage matrix planning over canonical cameras and livery fields. | garage-parts-livery |
| **mcp/graph-parity-receipt.mjs** | Check that the graph-parity verdict, per-track counts and exit code agree. | — |
| **mcp/hud-resource-evidence.mjs** | Register bounded synchronous HUD evidence and verify its bytes at MCP read time. | — |
| **mcp/ios-console.mjs** | CLI: tail the console of an iPhone Safari tab via ios-webkit-debug-proxy (status, tabs, console); needs phone and cable. | — |
| **mcp/job-admission.mjs** | Atomic cross-owner admission and complete manifests for durable Apex jobs. | — |
| **mcp/js-debugger-boot.cjs** | Child-process auto-attach bootloader for debugger_node_test (NODE_OPTIONS=--require): every Node | — |
| **mcp/js-debugger-break-recipe.mjs** | Emit debugger_break JSON that pauses a function in-race at a dash km/h (line found, trigger built). | js-debugger |
| **mcp/js-debugger-cdp.mjs** | Bounded CDP transport and loopback target discovery for js-debugger-mcp. | — |
| **mcp/js-debugger-cli.mjs** | Separate debugger server CLI: stdio, persistent loopback daemon and state-preserving shell calls. | — |
| **mcp/js-debugger-evidence.mjs** | Capability-scoped restart receipts for oversized destructive debugger reads. | — |
| **mcp/js-debugger-http.mjs** | Persistent loopback JSON-RPC bridge for the debugger's separate shell-call processes. | — |
| **mcp/js-debugger-mcp.mjs** | Opt-in stdio JavaScript debugger MCP: attach, breakpoints, step, scopes; no browser launch. | — |
| **mcp/js-debugger-mcp.sh** | Separate JavaScript debugger MCP wrapper: serve, serve-http, call, status, list-tools and parent-only smoke. | js-debugger |
| **mcp/js-debugger-node.mjs** | debugger_node_test: run Node test files under the inspector, in parallel, with counting probes, | — |
| **mcp/js-debugger-packet.mjs** | Debugger evidence packet: sha + dirty diff, page identity, trigger, break reply, cleanup, under artifacts/. | js-debugger |
| **mcp/js-debugger-session.mjs** | Agent debugger session: pause generations, breakpoints, scopes and nonblocking execution. | — |
| **mcp/js-debugger-smoke.mjs** | Parent-only native Chromium smoke for js-debugger-mcp's real stdio/CDP debugging workflow. | — |
| **mcp/js-debugger-trace.mjs** | Non-pausing debugger tools: logpoints, exception log, listener counts, live-object counts (CDP). | — |
| **mcp/js-debugger-workflow.mjs** | Batched debugger workflows: break-and-inspect, logpoint collect, and the scope-locals reader they share. | — |
| **mcp/lsp-eval.mjs** | apex-lsp vs grep on fixed code questions with known answers: correctness, output chars, time; `--json`. | — |
| **mcp/lsp-mcp.mjs** | Stdio MCP code intelligence over TypeScript 7's native `tsc --lsp`: definition, references, symbols, hover, diagnostics. | — |
| **mcp/lsp-mcp.sh** | apex-lsp MCP wrapper: serve (stdio), or def\|refs\|sym\|hover\|diag from a shell over TypeScript 7 `tsc --lsp`. | — |
| **mcp/lsp-script-edges.mjs** | Bounded static load-edge evidence for manifest-covered classic scripts. | — |
| **mcp/mcp-cli.mjs** | chrome-devtools MCP over stdio against a running build: `probe --backend webgpu`, `--eval`, `--console RE`, `--dry-run`. | mcp-probe |
| **mcp/mcp-listing-cost.mjs** | Sizes each .mcp.json server's tools/list: tool count, chars, est. tokens, names-only cost. `--json`, `--entry`. | agent-config |
| **mcp/mcp-preflight.sh** | Sourced by the MCP launchers: bounded wait (<= 60 s) for the SessionStart `npm install`; stderr only. | mcp-probe |
| **mcp/mcp-smoke.mjs** | Pokes repo MCP wrappers (apex_status, chrome-devtools status, js-debugger/apex-lsp list-tools, probe help). No Chromium. | check-changes |
| **mcp/mcp-stdio-host.mjs** | Validate-and-respond JSON-RPC envelope shared by the three JS MCP stdio servers. | — |
| **mcp/member-check.mjs** | apex-lsp diag APX1/APX2: a call or read of a Module.member or factory-instance member nothing defines. | — |
| **mcp/npx-pin.sh** | Sourced by the npx MCP launchers: exec a pinned package as the stdio server, bounding only a cold download. | mcp-probe |
| **mcp/output-level-mcp.mjs** | Wrap a stdio MCP server with bounded output levels and saved-result retrieval. | — |
| **mcp/output-level-mcp.sh** | Agent MCP entrypoint: compact by default; outputLevel diagnostic/full and saved-result retrieval for every tool. | check-changes |
| **mcp/playwright-mcp.sh** | Official `@playwright/mcp@0.0.79` wrapper (help/status/run): the `playwright-official` stdio server. | survey-ui-matrix / css-play / mcp-probe |
| **mcp/probe-mcp.py** | Passthrough for every Chrome DevTools MCP tool (`chrome_*`): list-tools / call / serve, plus the chrome daemon. | mcp-probe |
| **mcp/report-server.mjs** | Localhost half of `apex-report.js`: serves the tree to a PHONE and collects the bundle it posts back. | mcp-probe |
| **mcp/ui-tools.mjs** | Bounded semantic UI inspection and saved inspection comparison for Apex MCP. | ui-menu-a11y |
| **mcp/workflow-harness-client.mjs** | CLI client for bounded workflow-harness calls with file-based probe arguments. | — |
| **mcp/workflow-harness-core.mjs** | Core contracts for frozen-source workflow experiments; imported by the server and fixture tests. | — |
| **mcp/workflow-harness.mjs** | Authenticated loopback server for bounded, frozen-source agent workflow experiments. | — |

### `tools/viewer/`

Self-contained three.js pages of engine-built cars and circuits, for hosts that cannot render an MCP Apps panel.

| Tool | Does | Suggested skill |
|---|---|---|
| **viewer/build-viewer.mjs** | Writes one self-contained three.js viewer page of engine-built team cars and circuits, to open or publish. | playwright-probe |
| **viewer/viewer-data.mjs** | Viewer payloads: Tracks.build circuits as compact JSON, and the js/car sources the page builds cars from. | playwright-probe |
| **viewer/viewer-shots.mjs** | Renders a built viewer page headlessly: a PNG per car/circuit or per livery/finish/part variant, plus a contact sheet. | playwright-probe |
| **viewer/viewer.html** | Template for viewer/build-viewer.mjs: the three.js car and circuit page; data is spliced in at the DATA marker. | — |

### `tools/net/`

WebRTC and Nostr end-to-end harnesses plus the local relay and TURN servers.

| Tool | Does | Suggested skill |
|---|---|---|
| **net/jolpica-probe.mjs** | Data Hub probe: Jolpica `/<year>/driverstandings.json` via the agent proxy; season served, rows, verdict. | data-hub |
| **net/nostr-local.cjs** | A Nostr relay on localhost so the ROOM CODE path can be tested without a public relay. | multiplayer-debug |
| **net/nostr-probe.mjs** | Which public relays will actually carry our signalling? Probes each and reports. | multiplayer-debug |
| **net/rtc-e2e-3p.mjs** | THREE peers over real WebRTC in one room, end to end. | multiplayer-debug |
| **net/rtc-e2e-room.mjs** | The ROOM CODE path end to end, against a relay we run (`nostr-local.cjs`). | multiplayer-debug |
| **net/rtc-e2e.mjs** | A REAL WebRTC handshake between two pages (`npm run rtc:e2e`) — the one path the loopback transport cannot cover. | multiplayer-debug |
| **net/triage-snapshot.mjs** | VS FRIEND / pad triage: a page expression snapshotting net, lobby, SDP, ICE, TURN, logs; one-layer classifier. | multiplayer-debug |

### `tools/env/`

Container bootstrap: browsers and the Cursor Cloud install.

| Tool | Does | Suggested skill |
|---|---|---|
| **env/apex-lightsail-preflight.py** | Check pinned SSH access through managed Tailscale and the two Apex worker revisions from a Cloud executor. | mcp-probe |
| **env/apex-memory.mjs** | List, show, and retire `.claude/memory` topic files from any host; no assume-unchanged. | agent-config |
| **env/chat-mcp-service.mjs** | Idempotent private tunnel startup, bounded restart supervision and environment readiness diagnostics. | mcp-probe |
| **env/cloud-agent-install.sh** | Cursor Cloud dashboard `install`: best-effort mesa/vulkan/xvfb, then `install-browsers.sh`, then the MCP clones. | check-changes |
| **env/codex-cloud-gateway.py** | Launch, resume and inspect sibling Codex Cloud threads through the pinned Apex Lightsail gateway. | dispatcher |
| **env/codex-cloud-history.py** | Export archived or selected Codex Cloud transcripts and native subagents through read-only history APIs. | — |
| **env/codex-login.mjs** | Codex CLI device-auth helper: background login, prints only URL + code; --status, --deps (exporter websockets). | steward |
| **env/codex-setup.sh** | Install dependencies, configure Git hooks, and refresh the Codex skill mirror. | — |
| **env/configure-chat-mcp.mjs** | Derive a full-gateway private runtime profile from an existing tunnel profile without changing identities. | mcp-probe |
| **env/drive-login.mjs** | Two-step gcloud Drive sign-in for a headless container: prints the sign-in URL, then takes the pasted code. | check-changes |
| **env/drive-upload.mjs** | Make a Google Drive folder or upload files into one (resumable 64 MiB chunks) with the drive-login token. | check-changes |
| **env/ensure-mcp-ready.sh** | Set the Playwright browser cache and check repository MCP readiness without launching Chromium. | check-changes |
| **env/install-blender.sh** | Opt-in Blender 4.2.23 LTS install (the version the crew exporters pin), SHA-256 verified; --plan never installs. | — |
| **env/install-browsers.sh** | Idempotent Chromium bootstrap: reuse an installed browser or choose a writable Playwright cache; --plan never installs. | — |
| **env/install-lint-bins.sh** | Pinned, checksummed install of actionlint, shellcheck, zizmor, glslang and naga into artifacts/bin. | — |
| **env/mirror-skills.sh** | Repair the tracked .agents/skills/ Codex mirror: one symlink per skill dir (--check drift, --copy fallback). | agent-config |
| **env/with-subreaper.py** | Reap orphaned descendants during a foreground test command in a Linux container without a working init. | — |

### `tools/desktop/`

Electron desktop packaging: stage the Pages allow-list into a site folder the shell serves over app://.

| Tool | Does | Suggested skill |
|---|---|---|
| **desktop/minify-worker.mjs** | Bounded persistent Terser workers; write disposable results before the stage publishes them. | — |
| **desktop/minify.mjs** | Deploy-only minify of the staged js/ (terser, names kept, unlinked .map), css/*.css and index.html (#5050). | check-changes |
| **desktop/pack-dry-run.mjs** | Desktop pack dry-run: stage + stamp to a temp dir, check every electron-builder input, build no installer. | check-changes |
| **desktop/stage-files.mjs** | Shared allow-list of runtime files/dirs staged for Pages and Electron packaging. | check-changes |
| **desktop/stage.mjs** | Stage the deployable site folder (Pages / Electron) from the shared allow-list; optional content-hash stamp. | check-changes |

### `tools/android/`

The Fire TV APK wrapper (apps/firetv/): the TV-contract check android-tv.yml runs before Gradle.

| Tool | Does | Suggested skill |
|---|---|---|
| **android/check-firetv.mjs** | Check the Fire TV wrapper (apps/firetv/): LEANBACK launcher, 320x180 banner, no touchscreen, landscape, live URL. | check-changes |

### `tools/hooks/`

Per-agent PreToolUse hooks the agent cards wire (`hooks:` frontmatter): read-only Bash, the surveyor's and the reviewer's write scopes.

| Tool | Does | Suggested skill |
|---|---|---|
| **hooks/hook-path.py** | Shared PreToolUse path resolver: payload parse, realpath, nearest existing dir, git toplevel. | — |
| **hooks/readonly-bash.sh** | PreToolUse Bash hook for read-only subagents: an allowlist of read commands; `READONLY_BASH_ALLOW` is the one exception. | agent-config |
| **hooks/scratch-md-only.sh** | PreToolUse Write\|Edit hook for the surface reviewer: the only writable path is scratch/**.md (its report). | agent-config |
| **hooks/surveyor-scope.sh** | PreToolUse Write\|Edit hook for track-surveyor: writes land only in the circuit pair, scratch/** or artifacts/**. | survey-track |

## Test runner & coverage

| Tool | Does |
|---|---|
| **check/class-usage.mjs** | Finds classes APPLIED by index.html or js/ that no css/ rule defines (the opposite of the dead-class check). |
| **check/cross-file-paths.mjs** | Every relative reference between files resolves to a file that exists (espree extraction; built for the tests/ split). |
| **check/evaluate-scope-lint.mjs** | A `page.evaluate()` callback may not close over Node — flags module-scope reads inside serialised callbacks. |
| **check/html-sink-lint.mjs** | Flags non-constant `.innerHTML =` / `.outerHTML =` / `insertAdjacentHTML()` sinks in js/ outside the audited allowlist. |
| **check/i18n-lint.mjs** | Locale lint: unknown keys, placeholders, CLDR plurals; --guard bans new literals in migrated files. |
| **check/offline-precache-check.cjs** | Does an installed PWA still work with the origin gone? The only check that sees a bare circuit after a missed precache. |
| **check/reject-lint.mjs** | An unhandled rejection paints a full-screen overlay — finds promise-returning API calls that discard theirs. |
| **check/tolerance-diff.mjs** | Fails a PR that loosens a test tolerance (toBeCloseTo digits, a bound, tol/eps) or drops an assertion. |
| **check/vm-filename-lint.mjs** | Flags a vm source load in tests/unit or tests/helpers with a relative filename, which breakpoints and coverage miss. |
| **check/wait-polling-lint.mjs** | A declared `waitForFunction` timeout that cannot fire is not a bound — checks every call carries `{ polling }`. |
| **ci/assert-audit.mjs** | Does each declared test ASSERT anything? Grades `asserting` / `implicit` / `vacuous`; flags empty `.catch(() => {})`. |
| **ci/base-green.sh** | Was this commit gated green? Prints `green`, `red` or `unknown` for a sha from its ci.yml / pages.yml runs. |
| **ci/base-verdict.sh** | Whose red is it? One line naming the last deploy-branch CI verdict below this head, with its failed job names. |
| **ci/behind-ship.mjs** | Print how many commits a PR head is behind the ship branch; warn over 10, never fail. |
| **ci/board-log.mjs** | Appends one launch row (`#n model — why (session_…)`) to the live Board block's models: line on #1780; idempotent. |
| **ci/boot-pack.mjs** | Boot pack: tip, ahead/behind, tree, issue + last 5 claims, PR files, pick-tests, skills/rules, PR-body reminder. |
| **ci/child-health.mjs** | Quota watchdog: which open PRs name a child session that died (usage limit, failed turn, lost worker) as owner. |
| **ci/ci-coverage.mjs** | What does the deploy gate execute? Resolves every `npm run test:*` / by-path invocation in `ci.yml` against the specs. |
| **ci/ci-pr-base.sh** | The base a pull_request checkout diffs against: the test commit's FIRST PARENT, else the fallback given. |
| **ci/ci-rerun.mjs** | Guarded CI re-run: refuses a superseded run (head_sha ≠ PR head), a live run, or a second re-run. |
| **ci/ci-resolve-before.sh** | Resolves the selected-specs CI base (`EVENT`/`PUSH_BEFORE`/`PR_BASE`); a Pages call with no base selects all. |
| **ci/ci-select-specs-step.sh** | The CI "select specs for this change" step body: base via `ci-resolve-before.sh`, then `select-specs.mjs --since`. |
| **ci/ci-verdict.mjs** | Aggregate GitHub Actions `needs` results into one required-check verdict. |
| **ci/claim.mjs** | Claims an issue before any edit: refuses an older claim or another open PR closing it, then comment + label. |
| **ci/codex-admission.mjs** | Codex admission ledger: reserve a launch slot, move or retire it, on a fast-forward-only git branch. |
| **ci/codex-launch.mjs** | Attended Codex launch: reserve on the admission ledger, bind the parked task, deliver its brief once, verify, retire. |
| **ci/config-carry.mjs** | Land PRs whose sync voided config-ok: carry (tip merges only, own config change unmoved) or re-read. |
| **ci/coverage-merge.mjs** | Merges raw V8 coverage (APEX_JS_COVERAGE browser runs + NODE_V8_COVERAGE) into one lcov/html report. |
| **ci/debug-unit.mjs** | Wrapper: npm run debug:unit -- <file> loads vm-debug-preload so vm-loaded js/ is file://-debuggable. |
| **ci/dropped-group-runs.mjs** | Ready verdict: a dropped spec counts only when a same-head, same-base browser-group run ran it green on attempt 1. |
| **ci/fat-shard.mjs** | Duration-balanced fat UI spec pieces: static titles + per-title timings, LPT-packed into --test-list files. |
| **ci/file-verdict-reporter.mjs** | A `node --test` reporter writing per-file event counts, so a group runner can refuse an exit 0 that verified nothing. |
| **ci/fixture-consumer-audit.mjs** | RATCHET on `tests/helpers/fixtures.js` adoption: `FLOOR` only rises, and fails when it lags adoption by > `FLOOR_SLACK`. |
| **ci/flake-tally.mjs** | Nightly flake tally — first-try fails and pass-on-retry by spec+title across recent scheduled CI runs. |
| **ci/gfx-shard.mjs** | Runs one duration-balanced piece of a browser group's spec files (the renderer-macos Metal shards). |
| **ci/gh-body.mjs** | Edits PR/issue body lines per op (Plan tick/now/append/drop/replace, Hand-off set/lease/head) in one PATCH. |
| **ci/gh-post.mjs** | Posts an issue/PR comment, new issues (--new-issue, --batch rows) or one comment per <n>.md (--each), footer once. |
| **ci/github-api.mjs** | The one GitHub REST client: token on curl stdin, 5xx/429 backoff, ETag/304 GETs, JSON bodies; repo constants. |
| **ci/github-token.mjs** | Resolve a GitHub token for read-only Actions tools: env first, then `gh auth token`. |
| **ci/inputs-hash.mjs** | Per-job inputs hash for the CI verdict cache (#1712); sha256 of a declared path set + node version. |
| **ci/issue-labels.mjs** | Issue label audit (no type, two types, no area:*); --add/--remove --issues writes labels per steward labels.md. |
| **ci/issue-read.mjs** | Prints an issue or PR's title, state, labels, body, newest claim/release line and its last 5 comments (bounded). |
| **ci/junit-failed.mjs** | Spec files with a failed/errored testcase in `artifacts/test-results-*/junit.xml`, for `select-specs --failed-from`. |
| **ci/land-stall.mjs** | Land stall watchdog: unmoved, parked, conflicted, red-folded or long-unboarded land PRs; idle train; queued jobs. |
| **ci/leg-early-exit.mjs** | A selected browser leg's early exit: stop before the spec when a guard, node-suite or sweep job of this run is red. |
| **ci/lib/deploy-tip.mjs** | Is the deploy tip red on code? Newest completed pages.yml run + its jobs; a Pages-side publish failure is not. |
| **ci/lib/draft-node-slices.mjs** | Draft node plan: keeps a draft PR's needed vm-a*/vm-b* node-suites rows only (#8013 m2). |
| **ci/lib/gh-rows.mjs** | Shared GitHub row helpers: labelsOf, getAll, closingIssues, batchMembers, branchPrPath, ADOPT_RE, RELEASE_RE. |
| **ci/lib/host-token.mjs** | Host tokens (`DAD:`, `cursor:bc-…`, `codex:…`, `grok:…`): which writer posted a comment made with Bryce's token. |
| **ci/lib/node-floor.mjs** | The floor's data: TOOLING_FAST_FILES, ALWAYS_ON_TOPICAL, topicalPool, timings, CI shard split, isPlanNeutralData. |
| **ci/lib/provenance.mjs** | Provenance of GitHub label events and comments: byOwner (owner, no app), byAgent, decision: comments, label events. |
| **ci/lib/roles.mjs** | Fleet roles → env ids (tests/data/fleet-roles.json), env-literal scan, rotation-block parser, routine reaper. |
| **ci/lib/tip-gate.mjs** | Tip gate: the composition-budget unit tests on the bare deploy tip when no completed pages.yml run covers its sha. |
| **ci/lib/tip-sweep-jobs.mjs** | Tip sweep job names and complete shard receipt checks shared by the planner and Board alarm. |
| **ci/lib/transcript-parse.mjs** | Shared list_events page parser: extractPage, parseJson, kindOf, bodyOf (internal_anthropic_catchall), runtimeSessionId. |
| **ci/lib/write-guard.mjs** | Guard parity for node GitHub writes: owner-only labels, `decision:` bodies, the footer, argv, owner. |
| **ci/merge-gate.mjs** | Landing gate (`gate` check): open, hold (Bryce lifts), Plan, CI, config-ok, gen + ratchets + re-test on the merge. |
| **ci/merge-train.mjs** | Merge train: folds green `land` PRs onto the deploy tip as a `train/*` PR; the gate checks each car's own rows. |
| **ci/needs-sync.mjs** | Sync the deploy tip? conflict\|union-conflict\|github-dirty\|stale-red\|retest-refused\|gate-refused\|tip-crossed\|tip-red\|no. |
| **ci/node-plan.mjs** | Per-PR plan for ci.yml's node-suites job: slow VM scripts run only when pick-tests routes the diff to their group. |
| **ci/open-pr.mjs** | Opens the draft PR into the deploy branch, adds lane:claude, claims the issue; idempotent per branch. |
| **ci/orch-restore.mjs** | Rebuild scratch/orch/ (playbook, Needs, state, sessions, PR board) from #1780, #7148 and saved MCP pages. |
| **ci/orch-successor.mjs** | The standard orchestrator successor prompt, built from the live Board block (Bryce's /new-orch and /seat). |
| **ci/pages-live-sha.sh** | Prints the live site's `apex-sha` (the commit stamped into index.html), or nothing if unreadable; never fails. |
| **ci/pages-publishable.sh** | Pages monotonic guard: true when the live apex-sha is an ancestor of the given commit, else false. |
| **ci/pages-reuse-verdict.sh** | Pages gate reuse: prints `reuse=true` (+source/run) when this tree passed CI as this commit, a parent or a merge ref. |
| **ci/pages-verified-base.mjs** | Resolve the last byte-verified Pages publication on the deploy commit's first-parent chain. |
| **ci/pick-tests.mjs** | What do I have to run for THIS change? Maps changed files to `test:<group>` scripts and prints the command (`--staged`). |
| **ci/pick-unit-slices.mjs** | Which Pure-node CI matrix slices a diff needs (fail-safe → all). |
| **ci/pool-share.mjs** | Read-only runner-pool census: who held the 40 Linux slots while land.yml jobs queued (#5848). |
| **ci/pr-board.mjs** | One read-only table of every open PR into the deploy branch, with a SUGGESTION per row for a Claude-run CI Watch. |
| **ci/pr-ci-relay.mjs** | Relay exact-head PR CI failures and cancellations to #7854, with a bounded catch-up sweep. |
| **ci/pr-view.mjs** | Prints a PR's state line, head and base, diff stat (per file, bounded), linked issues with their titles, and body. |
| **ci/preflip-probe.mjs** | Pre-flip probe: merge the deploy tip into a PR head in a temp worktree, run ratchets + fixture audit + diff units. |
| **ci/prepush-live-run.mjs** | Warn-only pre-push notice: a live ci.yml run this push cancels, a HOLD ALL on the Board, or a train car's branch. |
| **ci/process-dashboard.mjs** | Nightly CI process dashboard: per-job p50/p90, cancel and re-gate rates, push-to-live. |
| **ci/push.mjs** | Pushes the current branch alone (`git push -u origin <b>`), retries a network error 4× with backoff, ends `= push`. |
| **ci/queue-depth.mjs** | Informational queue gauge, never a push hold: queued + running JOBS by OS vs 40 Linux / 5 macOS slots. |
| **ci/ratchet-explain.mjs** | Ratchet triage: --changed prints deltas, CEILING-HISTORY need, and carve candidates; writes nothing. |
| **ci/ratchet-fix-hint.mjs** | Ratchet fix hint: per over-ceiling file prints FIX-HINT, the delta and the top 3 carve candidates; writes nothing. |
| **ci/rate-limit.mjs** | One `= rate_limit` line: REST core / search / graphql remaining for the calling token; hourly JSONL log. |
| **ci/ready-sweep.mjs** | Stale-`ready` sweep (reads only): each ready issue's `file:line` cites against the tree, and the "ready over cap" row. |
| **ci/retro-stats.mjs** | Retro numbers: sync merge-tree conflict replay, Actions job queue waits, train boarding gaps, transcript tallies. |
| **ci/reuse-draft-fast.sh** | On ready_for_review, reuse a green draft fast-tier run for the same PR head SHA and base SHA. |
| **ci/reuse-draft-selected.mjs** | Reuse a passed run's selected-spec legs when it tested the same merge tree and base (the deploy tip) and plan. |
| **ci/revert-red.mjs** | Revert-first: a code-red pages.yml run on the deploy tip opens a revert/<sha> PR (deploy:red) that reverts the merge. |
| **ci/run-node-group.mjs** | Run isolated Node benchmarks before the ordinary pool, forwarding npm arguments to every phase. |
| **ci/run-playwright.mjs** | The engine behind every `npm run test:*`: a free port + port-suffixed report paths so runs never share a server. |
| **ci/select-budget.mjs** | Can a change-aware CI job run what it selects? Bills each spec from `spec-timings.json`, else 7.5 s/test (llvmpipe). |
| **ci/select-recall.mjs** | Would the selector have caught it? Replays `select-specs` against real past regressions and asserts recall. |
| **ci/select-specs.mjs** | Per-SPEC change-aware selection for the blocking CI job: cuts at `select-budget` capacity and names every skip. |
| **ci/selected-gate-verdict.mjs** | Selected-specs gate verdict: failed or cancelled shards require a successful rerun. |
| **ci/spec-staleness.mjs** | Replays select-specs over recent history to rank tests/specs/*.spec.js by how long since CI last selected one. |
| **ci/spec-timings.mjs** | Merges junit/reporter durations into `tests/data/spec-timings.json` (bounded, per env); `--check` flags 2x growth. |
| **ci/status-board.mjs** | Orchestrator status page: one HTML board of open PRs, changes to try, live sessions and what to launch now. |
| **ci/test-bg.mjs** | Runs ONE browser spec in the BACKGROUND under a one-run lock and a loadavg gate; `--status`, `--wait`, `--stop`. |
| **ci/test-coverage-audit.mjs** | Coverage guard (`npm run test:audit`): every spec / unit file must be reachable from a topical `test:<group>` script. |
| **ci/test-honesty.mjs** | Finds tests that pass by not testing: unexplained skip/todo, a focused .only, empty bodies, an early bare return. |
| **ci/test-observed.mjs** | Which tests have I never seen run? Declared spec titles (espree) vs every title any `artifacts/logs/` run reported. |
| **ci/tooling-fast-select.mjs** | tooling-fast --changed: selectToolingFastChanged, selectAlwaysForChanged, guardsScope, pin index. |
| **ci/tooling-fast.mjs** | Structural floor or `--changed` edit loop, `--jobs=N`; `--bg` detaches, prints a waiter; `--last` re-reads; exports it. |
| **ci/tooling-timings.mjs** | Refresh tests/data/tooling-fast-timings.json from CI: median per-file durations out of green guards-shard logs. |
| **ci/transcript-digest.mjs** | Fetch-many digest: a manifest of sessions and their saved `list_events` pages → redacted numbers-only digests. |
| **ci/verify-change.mjs** | ONE diff-aware `--fast` gate; `tooling-fast --changed` is the local floor, CI runs the tiers; plan JSON has the budget. |
| **ci/verify-paths.mjs** | Path checker: OK or MISSING (did you mean), accepts path:line, prints the index.html script index. |
| **lib/circuit-scope.cjs** | `scope(ids)` keeps the circuits APEX_CIRCUITS names (all when unset); audit `--all` and sweep loops read it. |
| **lib/stale-rows.mjs** | Which stale baseline rows a fleet sweep fails: all locally, a PR's own circuits on a PR, none on the train (#2183). |

## Data files

No header comment in JSON, so the "read by" column is derived from which tools and unit tests name the file.

| File | Read by |
|---|---|
| **assets/procedural-room.example.json** | `tests/unit/free-design-tools.test.mjs` |
| **check/g-owners.json** | `check/tree-counts.mjs`, `tests/unit/g-writes.test.mjs`, `tests/unit/ratchets.test.mjs` |
| **ci/worker-prompt.md** | `tests/unit/brief.test.mjs` |
| **gen/voice-corpus.json** | `gen/voice-corpus.mjs`, `gen/voicepack.mjs`, `tests/unit/voice-pack.test.mjs` |
| **lighting/look-survey-n10.json** | `lighting/look-survey-n10.mjs`, `tests/unit/cdmcp-measure.test.mjs` |
| **mcp/apex-tools-mcp.json** | `manifest.cjs`, `tests/unit/agent-surface.test.mjs`, `tests/unit/apex-tools-mcp-occupancy.test.mjs`, `tests/unit/apex-tools-mcp.test.mjs` |
| **mcp/browserstack.mcp.json** | `tests/unit/agent-surface.test.mjs`, `tests/unit/apex-tools-mcp.test.mjs` |
| **mcp/js-debugger-mcp.json** | `tests/unit/js-debugger-transport.test.mjs` |
| **perf/baselines/hot-bench.json** | `perf/hot-bench.mjs`, `tests/unit/perf-hot-bench.test.mjs` |
| **perf/baselines/vm-alloc.json** | `perf/vm-alloc-census.mjs`, `tests/unit/perf-vm-alloc-budget.test.mjs` |
| **track/clip-baseline.json** | `ci/select-specs.mjs`, `lib/stale-rows.mjs`, `manifest.cjs`, `tests/unit/comment-citations.test.mjs`, `tests/unit/dijon-clips-coplanar.test.mjs`, `tests/unit/docs-integrity.test.mjs`, `tests/unit/monza-coplanar-clip.test.mjs`, `tests/unit/new-circuit-checklist.test.mjs`, `tests/unit/prop-clipping.test.mjs`, `tests/unit/select-specs.test.mjs`, `track/audit-circuit.cjs`, `track/clip-audit.cjs`, `track/new-circuit-checklist.mjs` |
| **track/coplanar-baseline.json** | `ci/select-specs.mjs`, `manifest.cjs`, `tests/unit/coplanar-faces.test.mjs`, `tests/unit/monza-coplanar-clip.test.mjs`, `track/audit-circuit.cjs`, `track/coplanar-audit.cjs`, `track/new-circuit-checklist.mjs` |
| **track/corner-names/jerez.json** | — |
| **track/corner-names/kyalami.json** | — |
| **track/corner-names/magny_cours.json** | — |
| **track/corner-names/mexico.json** | — |
| **track/corner-names/miami.json** | — |
| **track/corner-names/montreal.json** | — |
| **track/float-baseline.json** | `manifest.cjs`, `tests/unit/audit-circuit.test.mjs`, `tests/unit/scenery-grounding.test.mjs`, `track/audit-circuit.cjs`, `track/float-audit.cjs`, `track/new-circuit-checklist.mjs` |
| **track/osm-circuits.json** | `gen/bake-elevation.mjs`, `lib/circuit-features.cjs`, `manifest.cjs`, `tests/unit/circuit-def-fields.test.mjs`, `tests/unit/shared-track-foundation-characterization.test.cjs`, `track/stitch-osm-ring.mjs` |
| **track/props-tris-baseline.json** | `ci/select-specs.mjs`, `tests/unit/props-tri-ratchet.test.mjs`, `tests/unit/select-specs.test.mjs`, `track/new-circuit-checklist.mjs` |
| **track/verify-track-baseline.json** | `tests/unit/verify-track-def-checks.test.mjs`, `track/verify-track.cjs` |

## Conventions

- **Where a tool goes:** by what it DOES, not by what it is named. The
  directory headings above are the contract — `gen-tools-readme.mjs` fails on
  a tool in a group it does not know, so a new tool picks a group or the group
  gets documented. Only what every consumer hardcodes stays at `tools/` root.
- **Capture tools are a family:** `shot/garage-angles.mjs` and
  `car/render-car.mjs` are the ONE-Chromium multi-angle paths (garage presets /
  carview presets); `shot/apex-capture.mjs` is the parallel sweep,
  `car/carshot.mjs` the ~5 KB studio probe, `shot/shot.mjs` one framed track
  shot, `track/survey-track.mjs <id>` the one-stop circuit pass (`--oblique`
  adds topdown + N/E/S/W). Redundant one-offs were deleted; recover from git
  history if a need returns. `ui/layout-audit.mjs --safe=L,T,R,B` simulates arbitrary notch insets
  (headless Chromium reports every `env(safe-area-inset-*)` as 0).
- **Chromium:** `CHROME` / `PW_CHROMIUM`, then `/opt/pw-browsers/...`, else
  Playwright's bundled browser. Servers bind a free port (or `:3456`).
- **Two Playwright packages on purpose:** specs run on `@playwright/test`;
  ~10 tools import bare `playwright` for direct browser control.
- No cache bump after a `js/*` / `css/*` edit: tags read `?v=dev` and the deploy stamps hashes. A `tools/manifest.cjs` change needs `node tools/gen/gen-shell.mjs`.
- `net/rtc-e2e.mjs` (`npm run rtc:e2e`) is outside every test group on
  purpose: minutes long, host-network dependent; the lobby spec fakes the
  transport because a sandboxed CI browser never finishes ICE.

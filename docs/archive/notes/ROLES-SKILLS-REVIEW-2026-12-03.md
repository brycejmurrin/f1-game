# Roles and skills review — 41 skills, 14 agent cards, the launched roles (2026-12-03)

Summary: one Opus reviewer per skill, card, role and lens found 29 high and 158 medium rows; the top 15 were re-read and all 15 held; the ranked list below is a PROPOSAL, nothing is applied

Kind: review · Re-measure-by: 2027-01-15

Bryce, 2026-12-03 ~08:55Z (12:55 AM PT): "Let's launch another session to analyze our roles and skills and how we
can improve that should message and coordinate with you and that session". Tip read: `b4587201`. Read-only: no
skill, card, hook, rule, label, issue or other PR was touched. The orchestrator turns the ranked list into batches
(D-059). The sibling review of CI, trains and the PR lifecycle is
`docs/archive/notes/CI-PROCESS-REVIEW-2026-12-03.md` on PR #8353 (not on this branch); the split is in §Method.

## The answer in six lines

1. **Skills are accurate about their own subject and wrong about their neighbours.** 0 RETIRE, 0 MERGE, 6 KEEP,
   35 IMPROVE. Most rows are a stale fact about another unit: a moved symbol, a flag a tool lost, a retired GitHub
   route, a rule number.
2. **Four units have no working route today** because their only GitHub path is the retired MCP: cards
   `pr-reviewer` and `ci-red-triage`, skills `challenge` and `phone-bridge`. `pr-reviewer` is the one every code PR
   spawns before the ready flip.
3. **Role text, not tooling, causes the two churn patterns the CI review measured**: capped workers improvise a
   release (#8151: 6 release/adopt cycles in 13 h), and green queued `land` PRs get re-owned (15 of 59 adoptions).
4. **What a read-only TASK session may write is stated three ways** (steward, `worker-prompt.md`, the rendered
   brief). This review's own brief contradicts steward on both points.
5. **Every session pays for orchestrator-only text.** Five orchestrator memories sit in the always-loaded index and
   contradict the orchestrator brief on three rules.
6. **Use is not measured and routing accuracy is not measured.** In a 19-session transcript sample only `steward`
   was invoked as a skill. The routing evaluator has no result on the current fixtures.

## Method, and how each number was counted

- **Fan-out.** 64 subagents on Opus: 62 runs of the tool-restricted `surface-reviewer` card (41 skills, 14 cards,
  the two README indexes, 3 role lenses, 3 cross-cutting lenses), 1 `session-reader` (use), 1 `finding-verifier`
  (second read). One reviewer per skill, per Bryce's standing preference. Each wrote `scratch/rsr/<unit>.md`
  (gitignored, not committed) and tested every claim a unit makes about another unit against the tree.
- **Severity** is the reviewer's: high = an agent following the text today does the wrong thing or stalls; med =
  wasted context or a plausible mis-route; low = cosmetic. Totals over 62 reports: **29 high, 158 med, 163 low**.
- **Second read.** The 15 claims behind the top-ranked rows went to `finding-verifier` on Opus: **15 confirmed, 0
  refuted, 0 stale** (two line numbers corrected, folded in). Every other row is single-reader: run
  `finding-verifier` on a batch's rows before fixing them (steward routes this).
- **Git use.** The clone is shallow (history starts 2026-11-27), so `git log` covers 6 days. The "commits 30 d"
  column is `gh api repos/…/commits?path=<unit>&since=2026-11-03`, first page (cap 100; `steward` is at the cap).
- **Transcript use.** `list_sessions` page 1 (74 sessions, 2026-11-28 → 12-03; page 2 not read), 19 sessions
  sampled by kind, 46 `list_events` pages of kind `assistant`, at most 3 pages a session. The start of only 6
  sessions was reached. A zero in this sample is not proof of non-use.
- **Bytes** are `wc -c`; tokens are bytes ÷ 4.
- **Limits.** Twice 9 reviewers ran at once against the brief's cap of 8 (a counting slip). One reviewer hit its
  turn limit with no report and was resumed. No routing evaluation was run. Hook behaviour was read from source
  and the pinned tests, not exercised.
- **Split with the CI review** (agreed 08:44Z): a fix in `tools/ci/*.mjs`, `.github/workflows` or the gate is in
  its report; a fix in a SKILL.md, card, `fleet-roles.json`, brief or worker-prompt text, AGENTS.md, a rule or a hook
  is here. A measured PR-lifecycle cost stays a measured row there and links here for the text fix. It forwarded
  five rows (cited as CI-1…CI-5); rows sent back are listed in §Sent to the CI review.
- **Not re-reported:** #8075 rows 1–18, #8329 rows 1–10, `SKILL-REVIEW-2026-10-28.md`, `MULTI-AGENT-CODEX-CURSOR-
  2026-11-25.md`. Where a row below extends one, it says so.

Protection key, from `tools/ci/merge-gate.mjs:126-145`: **P** = PROTECTED path (`.claude/hooks/`,
`.claude/settings*.json`, `tools/hooks/`, `.githooks/`, `.cursor/hooks`, `.codex/hooks`, the gate modules): Bryce's
own `config-ok`. **C** = routine config (`.claude/agents/`, `.claude/memory/`, `tools/ci/`, `tools/mcp/`): a
`config-ok`, the orchestrator's counts. **–** = skill, rule, AGENTS.md or docs text: no config label.

## Ranked improvements

Ranked by measured effect (stalled work, wrong routing, wasted context) against cost. V = second-read CONFIRMED.

| # | Improvement | Measured effect | Owner path | Prot. | One-line fix |
|---|---|---|---|---|---|
| 1 | Give the four MCP-only units a `gh api` route | `pr-reviewer` step 1 reads the PR, diff and issue only through `mcp__github__*`; `.mcp.json` has no github server (V). 4 of the 6 code-PR workers sampled spawned it. `ci-red-triage` step 0 (open heads, runs on a sha, check runs) has the same gap; `challenge` posts nothing; `phone-bridge` cannot send (V, V). Extends #8329 rows 2, 3, 5 | `.claude/agents/pr-reviewer.md:30`, `ci-red-triage.md:49-54`; `.claude/skills/challenge/SKILL.md:26-30`, `phone-bridge/SKILL.md:23-45`, `check/SKILL.md:27`, `steward/references/ci-verdicts.md:9-12` | C (cards), – (skills) | One sweep with #8329: name the REST GETs (`pulls/<n>`, `pulls/<n>/files`, the diff Accept header, `commits/<sha>/check-runs`, `actions/runs?head_sha=`) and the REST writes; drop `mcp__github__*` from the three cards' `tools:` |
| 2 | Stop the cap and re-own loops in steward | CI-1: 15 of 59 adoptions in 22 h were green queued `land` PRs. CI-2: #8151 had 6 release/adopt cycles in 13 h. Text cause: §Lane 5 ends at `needs-owner` with a live lease while §Lane 3 lets an adopter take only a release or a lapse; §After land re-owns on "lapsed and archived" with no red or conflict test; a `needs-decision` park lapses after 24 h and is relaunched while still waiting on Bryce | `.claude/skills/steward/SKILL.md:43-45`, `:37-39`, `:146-149`; `dispatcher/references/orchestrator-brief.md:34-36` | – | Lane 5: "if `next:` is work, release and add `needs-owner`; if it only waits (CI, land, Bryce, another PR), park or write `owner: landing`, no `needs-owner`". After land: "re-own a `land` PR only on a red check, failed or REFUSED gate, conflict or red train; else WATCH". Park: "a lapsed park whose label still stands is not re-owned". The `child-health.mjs` half is the CI review's |
| 3 | One home for what a TASK role writes | Steward says a TASK "files issues", never a docs PR; `worker-prompt.md:22` says no branch or PR; a rendered auditor brief (this one) says a docs PR and no issues; `labels.md` §Hunt says one typed issue per finding and omits D-059's staging issue, the batch of at most 3 and the pause at 30+ batches (V). 206 `source:hunt` issues exist and 33 batches are open against the cap of 30. The sentinel brief has the same conflict | `.claude/skills/steward/SKILL.md:18`, `steward/references/labels.md:75-82`, `tools/ci/worker-prompt.md:22,27` | –, C (`worker-prompt.md`) | Steward :18: "TASK: read-only; its brief names the output; default is labels.md §Hunt". Rewrite §Hunt to D-059 (staging issue, batch ≤ 3, pause at 30+, row ledger). `worker-prompt.md`: a TASK reads §Hunt only, not all of steward (saves ~4.5k tokens a TASK). `brief.mjs` output field: CI review |
| 4 | One worker cap | `worker-prompt.md:53` says `start+250k`; the orchestrator brief and the `brief.mjs` example say `start+150k` (V; `brief.mjs` has no default, it renders what the spec passes); `handoff/SKILL.md:22` says the hook advises against the worker-prompt value, but `context-cap.py:102-104` reads the brief's STOP AT; the $10 soft cap is only in steward | `tools/ci/worker-prompt.md:53`, `.claude/skills/handoff/SKILL.md:13,22,44`, `steward/SKILL.md:43-44` | C, – | Pick one number, state it in `orchestrator-brief.md` only, and have the other three point there; say in handoff that the brief's STOP AT is what the hook reads |
| 5 | One rule for asking Bryce, and a relay form a worker may act on | Five texts give four rules: AGENTS.md:99 (label plus comment), steward :48 (no AskUserQuestion), brief §Durable state (AskUserQuestion only while he is active), the brief's FULL and LIGHT routines (AskUserQuestion while he is away), memory (always AskUserQuestion). A worker may act only on Bryce's own click or `decision:` comment, and the guard refuses an agent's `decision:` body, so a relayed answer has no valid form: #8151 carries 5 "decision recorded by the orchestrator" comments that steward :49 voids. Extends #8075 row 17(a) | `AGENTS.md:99` (33 B of budget left), `.claude/skills/steward/SKILL.md:46-50`, `dispatcher/references/orchestrator-brief.md:171-180,224-226`, `.claude/memory/orchestrator-questions-via-tool.md` | –, C (memory) | AGENTS.md: "the orchestrator asks with AskUserQuestion while Bryce is active, else the Needs comment". Steward Lane 6: name the one relay form that counts (for example the orchestrator quoting Bryce's answer with its time under the `needs-decision` comment) or say plainly that only his own click counts and the orchestrator must ask him to click |
| 6 | Move orchestrator memories out of the always-loaded index | 5 index lines (1,129–1,445 B) load in every worker; the topic files (12.4 KB) contradict the brief: fix-worker hold at 10+ against 7+ (V), `children:true` against the lineage view (#8019), "report each check-in to Bryce" against "worker status does not go to Bryce", hunts "any time" against the D-059 pause. `MEMORY.md:6` already calls such entries stale | `.claude/memory/orchestrator-*.md`, `launch-independent-of-merge-queue.md`, `MEMORY.md:21-25` | C | Fold what is still true into `orchestrator-brief.md`, delete the five memories, keep at most one index line pointing at skill `dispatcher` |
| 7 | Remove dispatch steps a worker cannot perform | `bash-guard.py:677-692` refuses every `/actions/` write from a non-orchestrator, and from the orchestrator unless it is `ci.yml`, `browser-group.yml` or the deploy ref (V). Six texts still tell the reader to dispatch `gpu-census.yml`, `ci.yml renderer_macos` or the baseline group | `.claude/skills/renderer-debug/SKILL.md:63`, `references/phone-reports.md:25-29`, `mcp-probe/references/chrome.md:217`, `css-play/references/restructure.md:62`, `css-play/SKILL.md:72`, `.claude/rules/render-tlx.md:16-22`, `render-wgx.md:25-27` | – | Replace each with the route that works: push `.github/gpu-census-request.json`, or add `needs-orchestrator` with one comment; for baseline: name it not-run or ask with `needs-decision` |
| 8 | Close the subagent authority gaps | The `worker` card holds `mcp__claude-code-remote__*` (create, message, interrupt, archive sessions) and no hook or matcher guards it; `settings.json:12` allows the server (V). `.claude/agents/` is routine config although each card wires its own write-scope hook in frontmatter, so a card PR can drop a guard on the orchestrator's `config-ok` (V). `readonly_bash.py` lets `extract-module.mjs --out` and `lsp-mcp.mjs --install-cloud-cwd-shim` write. Exposure is low today: `worker` had zero spawns in the sample | `.claude/agents/worker.md:5`; `tools/ci/merge-gate.mjs:127,140-145`; `.claude/hooks/readonly_bash.py:43`; `tests/unit/skill-progressive.test.mjs:490` | C, **P**, **P**, – | Drop the two wildcard grants from `worker.md` and extend the no-steering test to every card; add `\.claude/agents/` to `PROTECTED_CONFIG_PATH`, or pin each card's `hooks:` block in a test; add the three flags to the write-flag list |
| 9 | Make the two GitHub doors enforce the same roles | `github-mcp-guard.sh` is still the guard for Codex and Cursor GitHub-app writes. There any agent may add `config-ok` on a routine PR, there is no orchestrator check on `priority` or dispatch, and `add_issue_comment` is unguarded so a `decision:` body passes; `bash-guard.py` refuses all three for a worker (V). AGENTS.md:97 lets anyone remove an agent's `hold`, but the gh route refuses every agent touch of `hold`. An orchestrator's `priority` added through gh has no app marker, so the gate reads it as Bryce's click. A rotated successor also needs `APEX_ORCH_ENV`, which neither `fleet-roles.json` nor the environments note names (whether env I sets it was not readable) | `.claude/hooks/github-mcp-guard.sh:71,100`; `.claude/hooks/bash-guard.py:499-503`; `AGENTS.md:97`; `tests/data/fleet-roles.json:14`; `docs/notes/CLOUD-ENVIRONMENTS-2026-12-01.md:18` | **P**, **P**, –, –, – | Bryce decides: port the three orchestrator checks to the MCP guard or refuse all GitHub-app label and comment writes there; decide whether an orchestrator `priority` should count; align the `hold` sentence with the hook; name `APEX_ORCH_ENV` in the roles file |
| 10 | Define the non-Claude orchestrator and one claim format | CI-5: Codex and Cursor both took three issues within 6 minutes; 3 duplicate PRs lived ~4.1 h. Cause in text: DAD claims after launch and checks only open PRs and path overlap; Codex has no pre-check; `open-pr.mjs --lane cursor/codex --dry-run` exists and no non-Claude text names it. CI-4: #8294 was flipped to draft twice by a "Merge Desk ready cap" that is in no repo file: it is in DAD's Grok prompt, and no file defines DAD as orchestrator. CI-3: #7854 carried 141 of 600 comments in 32.5 h; 39 of 100 and 8 of 22 sampled comments open as an ack. Claim and owner tokens differ (`claude:` in the worker prompt against `cloud`; two Codex id forms); Cursor land is stated two ways | `.claude/skills/steward/references/vendors.md:20-29,45-74`, `dispatcher/references/other-hosts.md:3,25-29`, `tools/ci/worker-prompt.md:33`, `tests/unit/rulebook-guards.test.mjs:92` | –, C, – | vendors.md: "before any launch run `open-pr.mjs --issue <n> --lane <host> --dry-run`; an older claim wins"; one owner-id form per host; one Cursor land rule; other-hosts.md: a "Grok/DAD as orchestrator" section; "only `orchestrator-ack:` is a comment, acknowledge anything else with a reaction"; widen the guard regex to `/ready cap\b/i`. Bryce: scrub DAD's prompt |
| 11 | Fix the floor command in `check-changes` | It calls `verify-change.mjs --fast --json` the rule 3 floor; rule 3 is `tooling-fast --changed`; its "append `--bg`" step fails on the command shown (V) | `.claude/skills/check-changes/SKILL.md:33-38,53-56` | – | Show the rule 3 command; move `verify-change` under "what this change needs" |
| 12 | Split `steward` by role | 17.8 KB in every worker's first turn; a green ISSUE run needs ~7.2 KB and never uses ~4.9 KB (take-over, After land, CI, Red 3, reviewer-skip). `references/ci-verdicts.md:9-12,27` contradicts the body twice | `.claude/skills/steward/SKILL.md`, `references/ci-verdicts.md` | – | Move those sections to references with a read-when cue; add a byte budget; fix the two `ci-verdicts` lines |
| 13 | Measure routing, then fix the colliding pairs | No result exists for the current fixtures (39 skills × 3 fire + 1 near row); the 299/341 baseline is for fixtures that are gone; the unit test never scores a near row. Two routing cycles and 14 more pairs: §Routing | `tests/data/skill-routing/phone.json`, `tests/unit/skill-descriptions.test.mjs:56-101` | – | Run `skill-routing-eval.py` where the model harness exists and commit the result; score near rows; one near row per pair |
| 14 | Make the roles table match the launched roles | `agents/README.md:61` maps "surveyor" to `track-surveyor` (a circuit writer) while the launched Surveyor is the UI gallery, and the brief copies that row into SUBAGENTS (V). No row for auditor, planner, architect, sentinel. The brief never names `session-reader` | `.claude/agents/README.md:29,51-64,107-118`, `orchestrator-brief.md:115,123-131` | C, – | Split the surveyor row, add four rows, add `gardener` to the models table, separate the two "workers", name `session-reader` in the brief |
| 15 | Let `prior-art-scout` see GitHub issues | "Local git only", but `docs/BUGS.md` is a pointer saying defects are issues (V); its `git log` covers 6 days in a shallow clone; it misses ~96 archived hunt notes. It is step 0 of every hunt | `.claude/agents/prior-art-scout.md:24-33,57-61` | C | Add `gh api -X GET search/issues` as the first source; print "not read: history before <graft date>"; glob `docs/archive/notes` too |
| 16 | Correct the orchestrator brief where a tool disagrees | Launch hold: brief 7+ landing, `status-board.mjs` landing > 6 and drafts ≥ 8. `tip-alarm.yml` already posts `tip-red:`; the brief asks for a second. `UNWATCH` is missing from the five launch lines. The playbook mirror is 45 KB against the 8 KB cap (orchestrator, 08:54Z) | `orchestrator-brief.md:65-71,140-144,251` | – | State the real rule; "add the fixing PR, do not post a second"; put UNWATCH on the launch lines; keep 24 h of dated state in the playbook |
| 17 | Fix `slim-bloat`'s carve recipe | It puts a carved module on the eager roster; `game-code.md:16-20` says LAZY (V). "The raise is Bryce's alone" contradicts D-042 | `.claude/skills/slim-bloat/references/carves.md:18-25`, `SKILL.md:33` | – | Point both at `game-code.md` |
| 18 | Stop `ci-red-triage` recommending re-runs | It offers a re-run for timeout or infra; steward says a FAILED job is never re-run (V). It says a draft runs a `selected` shard; `ci.yml:2747-2749` skips it | `.claude/agents/ci-red-triage.md:46,109,132` | C | "Follow steward §Red 4"; "a draft runs the fast tier only" |
| 19 | One permission-denial rule in the cards | 5 cards say stop on the first denial, 7 say mark the item UNREAD and continue; the workflows map "unsure" to refuted | last line of `.claude/agents/*.md`; `.claude/workflows/code-survey.js:260` | C, – | Pick "mark UNREAD and continue"; add an UNREAD verdict slot |
| 20 | Make the cards finish | `surface-reviewer` (40 turns) has a write-early line with no number: 1 of 62 runs ended with nothing. `worker` and `track-surveyor` have no stop line; `track-surveyor` commits with no timeout note | `.claude/agents/surface-reviewer.md:120`, `worker.md`, `track-surveyor.md:106` | C | "Write the report by tool call 15"; a PARTIAL line near the limit |
| 21 | `phone-browser`: describe the token flow the tool has | The skill says the token rides in the URL; the tool uses a header unless `--allow-query-token`; a bare run mints a new token. Unusable behind this container's proxy | `.claude/skills/phone-browser/SKILL.md:20-55` | – | Rewrite to the header form; say it needs direct egress |
| 22 | Say who drives the phone bridge | The skill lets any session link the phone and ask Bryce; the memory and the brief say the orchestrator drives one window per wave | `.claude/skills/phone-bridge/SKILL.md:16-35` | – | "The orchestrator drives; a worker labels `needs-device` and lists its `apex-cmd` bodies" |
| 23 | LSP-first is promised and not done | Sampled `finding-verifier` calls: 280, of which apex-lsp 5 (2%) and grep 131; `gardener`'s contract accepts `lsp 0` | `.claude/agents/finding-verifier.md:36`, `gardener.md:30`, `.claude/hooks/subagent-contract.py:87-89` | C, **P** | Require an lsp query per JS-symbol row, or drop the promise |
| 24 | Small cross-unit truths, one sweep | `js-nav.md:8` claims a home neither AGENTS.md nor `code-nav` gives it; `agent-config/SKILL.md:74` contradicts AGENTS.md:18; `claude-config.md:35` says one hatch, `context-cap.py` has a second; AGENTS.md:33 reads as if rule 5a were hooked for a main session; `ship-pr.mjs:4` and `closing-refs.mjs:4` are tagged `@skill ship`, which a model cannot invoke | the paths named | –, C | One-line edits |

Rows 25 onward are the per-unit stale facts in §Per unit: one PR per skill family is enough, and none blocks work.

### Needs Bryce

Rows 8, 9 and 23 touch PROTECTED hooks or the gate, and row 9 holds three policy choices (may an orchestrator's
`priority` count; may an agent hold; refuse Codex and Cursor GitHub-app label writes outright). Row 10's "Merge
Desk ready cap" lives in DAD's Grok prompt, outside the repo. Row 5 edits AGENTS.md, which has 33 bytes of budget.

### Proposed batches (at most 3 rows each, D-059)

| batch | rows | why together | Prot. |
|---|---|---|---|
| A — routes that work | 1, 7, 18 | one sweep of retired or refused routes; merge with #8329 | C |
| B — steward seams | 2, 3, 4 | all three edit steward §Lane and its references | C (`worker-prompt.md`) |
| C — asking and memory | 5, 6, 16 | orchestrator brief, memory, one AGENTS.md sentence | C |
| D — cross-host | 10 | vendors.md, other-hosts.md, one guard regex | – |
| E — context and routing | 12, 13, 14 | steward split, routing fixtures, README roles | C |
| F — cards | 15, 19, 20 | card bodies only | C |
| G — small truths | 11, 17, 24 | one-line edits | – |
| H — authority (Bryce) | 8, 9, 23 | PROTECTED paths and policy | **P** |
| I — phone | 21, 22 | two phone skills | – |

## Roles

### Authority, cap, reporting, environment

Enforced = a hook or tool refuses the opposite. Prose = only text says so.

| role | may write | cap | reports to | environment | what is enforced |
|---|---|---|---|---|---|
| orchestrator | labels incl. routine `config-ok`, `ratchet-raise`, `priority`; run cancel, re-run, dispatch; archive; `ship-pr` flip on a released green PR | ~400k rotation, lineage 8, fresh root at 6 (consistent in 4 files) | Bryce: see row 5 | env I, `APEX_ROLE=orchestrator`; a successor also needs `APEX_ORCH_ENV` (undocumented) | run acts, `config-ok`, `ratchet-raise`, `priority`: `bash-guard.py:503-527,676-724`. Prose: archive, nudge, "never hosts workers", "never changes a label Bryce set" |
| worker (ISSUE, CONTINUE PR, DEPLOY-RED) | its own PR; claim; `lane:*`, `needs-owner`, `needs-decision`, `land` | `start+150k` or `start+250k` (row 4); $10 soft | the orchestrator, by `send_message` at the brief's moments; state in the PR body | env W | the cap is advised once by `context-cap.py`. Prose: "own PR" and "nothing Bryce set" (any session can add `land` or remove a Bryce-set label on any PR: `bash-guard.py:698-725` guards only `config-ok` and `hold`) |
| TASK: hunter, auditor, planner, architect, runtime hunter, UI surveyor, gardener | three texts disagree (row 3) | the brief's | the orchestrator | env W | nothing; `brief.mjs` has no output field and gives a no-PR role the "land added" report moment |
| PR sentinel | "post nothing" (a task fact that loses to "steward binds") | `start+300k` | the orchestrator | env W | nothing; its brief cannot be rendered by `brief.mjs`; a dead sentinel shows only as `DEAD` and its watch list is lost |
| in-session subagents (14 cards) | per card `tools:` and its frontmatter hooks | `maxTurns` | the parent, through the hand-back contract | the parent's | browser ban, read-only Bash, write scope, hand-back shape: hooks and tests. Gaps: row 8 |
| Cursor (run by DAD/Grok), Codex | own PR through the host's GitHub app | none stated | #7854 and the Hand-off block | Bryce launches | `github-mcp-guard.sh`, weaker than the gh route (row 9) |
| Grok/DAD as orchestrator | undefined | – | – | – | no definition file; acted on a retired rule (row 10) |

### Seams: who sets, reads and clears each signal

| signal | set by | read by | cleared by | gap |
|---|---|---|---|---|
| `claimed` | worker, steward §Lane 1 | `ready-sweep` | nobody | known, #8075 row 2 |
| `needs-owner` at the cap | worker, steward §Lane 5 | `child-health` relaunches only a DEAD owner; a capped worker ends idle | the adopter | no reader for an idle capped owner; `handoff/SKILL.md:25` promises a launch |
| lease `owner:` | owner at each push | `pr-board`, `child-health` | release, or lapse after ≤ 4 h | a capped worker is never told to release (row 2) |
| `owner: landing` | `ship-pr` prints the call | sentinel, `child-health` | merge | no until-time: #8075 row 1; re-owned when the owner is archived (row 2) |
| `needs-decision` | worker | Bryce; the orchestrator's Needs | worker, on his click | the park lapses after 24 h and is relaunched while still waiting (row 2); a relayed answer has no valid form (row 5) |
| `UNWATCH #n` | the orchestrator, before a `CONTINUE PR` | sentinel | – | stated once, missing from the five launch lines (row 16) |
| `lane:*` | the opener | sentinel scope, boards | nobody on a cross-host adopt | #8151 `lane:claude` was adopted by a Cursor owner; steward :162 forbids what §Lane 3 allows |
| ownerless green PR | – | `child-health` (PARK/RELAUNCH) and the LIGHT routine (WATCH to the sentinel) | – | two first actors with different verdicts |
| `tip-red:` bulletin | `tip-alarm.yml` and, per the brief, the orchestrator | workers | `tip-green:` | duplicated (row 16) |

### Cross-host

Open from `MULTI-AGENT-CODEX-CURSOR-2026-11-25.md` and #8075 and not repeated: Codex self-land wording, `lane:grok`
and `needs-orchestrator` missing from `labels.json`, lapsed foreign leases unwatched. New here: row 10, plus
`vendors.md:20-21` against `other-hosts.md:29` on `GetDynamicTools`, and `docs/AGENT-SURFACE.md:421` ("Codex Cloud is
not an active lane") against live Codex requests on #7854. `.agents/skills` mirrors `.claude/skills` exactly. The
orchestrator asked DAD for friction rows at #7854 issuecomment-7372664616; no reply existed at 08:45Z.

## Use

| measure | result | how counted |
|---|---|---|
| skills invoked in the sample | `steward` 6 times in 6 sessions; the other 40 skills: 0 | Skill tool calls on the pages read |
| workers that loaded `steward` | 6 of 6 read to their start (5 in the first call, DEPLOY-RED #7485 after ~9 min); 3 more unknown | first assistant page |
| cards spawned | `finding-verifier` 15 threads in 6 sessions; `pr-reviewer` 4 in 4; `code-hunter` 3; `ci-red-triage` 2; `prior-art-scout` 2; `physics-contract-auditor`, `session-reader`, `Explore` 1 each; `general-purpose` 6 (the CI review) | distinct subagent ids on the pages read |
| cards with zero spawns in the sample | `deploy-research`, `gardener`, `surface-reviewer`, `track-surveyor`, `verify-agent`, `worker` | same |
| most-edited units, 30 d | `steward` 100+ (page cap), `dispatcher` 87, `phone-bridge` 33, `check-changes` 22, `handoff` 20 | GitHub commits API by path |

This shows `steward` is loaded by role, so its size matters (row 12). It does **not** support retiring any of the
other 40: most are feature skills, and the sample read only the newest minutes of each session. To measure for real,
give `tools/ci/session-transcript.mjs --tally` a `skills` mode and run it over finished children (C).

## Cost

| always loaded, every session | bytes |
|---|---|
| CLAUDE.md + AGENTS.md | 9,626 (AGENTS.md 9,367 of a 9,400 budget) |
| apex-lsp tool schemas (`alwaysLoad`) | 10,686: larger than AGENTS.md, counted by no budget |
| skill descriptions, 39 model-visible | 9,954 of 11,000 |
| agent-card descriptions, 14 | 4,712, no budget |
| MCP server instructions | ~4,000 |
| memory index | 3,774 (1,129–1,445 of it orchestrator-only) |
| apex-tools deferred tool names | 1,120 |
| **total** | **≈ 43.9 KB ≈ 11.0k tokens** |

First turn by role: ISSUE worker ≈ 66.7 KB; orchestrator ≈ 80.6 KB at the 8 KB playbook cap (117 KB at today's
45 KB mirror); TASK ≈ 77 KB, most of it steward lane text it must not follow. No `.claude/rules` file loads
unconditionally. Card boilerplate repeated in 4 or more cards is about 1 KB per spawn. Dead-weight references named
by reviewers: `garage-parts-livery/references/shot-cli.md`, `mcp-probe/references/traps.md`, `recipes.md`,
`research.md`.

## Routing

Routing accuracy is asserted, not measured (row 13). Colliding pairs found by the per-unit reviewers, deduplicated;
no pair is pinned by a scored fixture row today:

| pair | phrase that collides | boundary sentence proposed |
|---|---|---|
| `new-track` ↔ `survey-track` (cycle) | "monza layout wrong" | evidence that a SHIPPED circuit differs from the real place is `survey-track`, which fixes it using `new-track`'s schema; `new-track` is a new circuit, a designed change, or the TRACK DESIGNER |
| `slim-bloat` ↔ `agent-config` (cycle), card `code-hunter` | "my skill is bloated" | a fat SKILL.md or card is `agent-config`; `slim-bloat` drops its line |
| `slim-bloat` ↔ `gardener`, `code-hunter` focus duplication | "dedupe this" | duplicates are `gardener`; move the paragraph |
| `css-play` ↔ `ui-menu-a11y` | "tap targets too small on the pause menu", "notch hides BACK" | one NAMED element's size is `css-play`; a screen that clips, overflows or hides under the notch is `ui-menu-a11y` |
| `ui-menu-a11y` ↔ `survey-ui-matrix` | "menus break at 150% UI scale" | one screen at a scale against every screen across scales |
| `js-debugger` ↔ `mcp-probe` ↔ `playwright-probe` ↔ `runtime-hunt` | "profile the frame time", "heap leak after 5 races" | profiling while attached at a breakpoint is `js-debugger`; a headless batch profile is `playwright-probe`; the live tab is `mcp-probe`; across restarts is `runtime-hunt` |
| `lighting-tuner` ↔ `renderer-debug` | "bloom too strong" | a broken bloom pipeline is `renderer-debug`; too strong or too weak is `lighting-tuner` |
| `lighting-tuner` ↔ `scenery-dress` (loop) | "floodlight masts invisible at night" | mast placement or geometry is `scenery-dress`; masts that do not light are `lighting-tuner` |
| `career-mode` ↔ `race-weekend` ↔ `season-mode` | "quali or results sheet wrong in my career or season" | add the career and season arrows to `race-weekend`'s description |
| `ai-racecraft` ↔ `race-weekend` | AI pit and tyre strategy | pick one owner for `planFor`, `replan` and `ai-strategy.js`; no description routes it today |
| `race-incidents-control` ↔ `race-weekend` | blue-flag call | the code is in `sporting-regs.js`: hand it to `race-weekend` or add the file to the other skill |
| `audio-debug` ↔ `ui-menu-a11y` | "the music menu" | the page's sound content is `audio-debug`; its focus, Escape or layout is `ui-menu-a11y` |
| `asset-pack` ↔ `garage-parts-livery` | "check the car GLB" | car meshes are `garage-parts-livery` |
| `garage-parts-livery` ↔ `playwright-probe` | garage-angles shots | car-studio shots are `playwright-probe`; garage-angles is here |
| `input-controls` ↔ `game-feel`, `tune-physics` | "gamepad rumble", "GRIP STEER feels numb" | add rumble to `input-controls`; say which side of GRIP STEER each owns |
| `check-changes` ↔ card `verify-agent` | "pre-push" | `.cursor/rules/apex-shared.mdc:10` routes pre-push to `verify-agent`, which says it never stands in for the floor |

Asks no unit catches: "brake cue" (`tune-physics`), CSP refusals (`pwa-cache-service-worker`), "WATCH & DRIVE /
JUMP IN" (`data-hub`), shake or flash too strong (`game-feel`), "Claude Link" or "device check" (`phone-bridge`),
debugging a failing Node test (`js-debugger`, whose first tool is `debugger_node_test`), the owner's desktop cell
(`survey-ui-matrix` never names the 1728×1117 MacBook).

## Sent to the CI review (its report owns the fix)

`tools/ci/deploy.mjs:845-878` still prints "Merge Desk arms MERGE" (pinned by `deploy-pr-rest.test.mjs`);
`ci-watch.mjs:659` says "version.json's apex-sha"; `deploy.mjs:45` says this box cannot reach github.io;
`open-pr.mjs:70` refuses `--lane grok`; `status-board.mjs` launch hold against the brief; `child-health.mjs:140`
against the sentinel route; `brief.mjs:70,148` report moments and first step for TASK roles; `total-audit.js:285`
returns no needs-browser list although `runtime-hunt/SKILL.md:10` reads one.

## Per unit

H/M/L = high/medium/low rows in that unit's report; "first fix" is its top high or medium row, cut short. The full
rows were in the session's gitignored `scratch/rsr/` reports. Total B includes references.

### Skills

| unit | verdict | H/M/L | total B | commits 30 d | first fix |
|---|---|---|---|---|---|
| agent-config | IMPROVE | 0/3/3 | 6216 | 5 | `agent-config/SKILL.md:18-33`: Name `tests/unit/agent-config.test.mjs` in line 20. Drop… |
| agent-view | IMPROVE | 0/1/2 | 36016 | 11 | `agent-view/SKILL.md:29`: Replace all three with "`agent.mjs <track> <tool> --vm… |
| ai-racecraft | IMPROVE | 0/2/4 | 17744 | 11 | `ai-racecraft/references/tactics.md:3,12-13,46`: Line 3: "in `ai-drive.js` / `ai-corridor.js` /… |
| asset-pack | IMPROVE | 0/1/3 | 12454 | 7 | `asset-pack/references/workflow.md:110`: change `tlx.js` to `tlx-matpack.js` at :110 and name… |
| audio-debug | IMPROVE | 0/3/2 | 15915 | 9 | `audio-debug/references/diagnose.md:136`: Change it to "both cores apply it (sample: rate… |
| career-mode | IMPROVE | 0/3/2 | 18252 | 8 | `career-mode/references/traces.md:51`: Replace with `OBJ_BONUS + stake + refund` (refund = the… |
| challenge | IMPROVE | 1/2/2 | 2536 | 6 | `challenge/SKILL.md:26-27`: step 4: `gh api -X POST… |
| check-changes | IMPROVE | 1/3/2 | 29134 | 22 | `check-changes/SKILL.md:33-38`: Show `node tools/ci/tooling-fast.mjs --changed --jobs=3… |
| check | KEEP | 0/1/2 | 4029 | 4 | `check/SKILL.md:13,25,40`: step 2: use `ci-watch.mjs --pr <n> --once` (its PR line… |
| code-nav | KEEP | 0/2/3 | 9495 | 4 | `rules/js-nav.md:8`: Either drop the "one home … point here" sentence and… |
| css-play | IMPROVE | 0/2/3 | 25666 | 10 | `css-play/references/restructure.md:62`: Replace with "see SKILL.md hard don't 5: name `baseline`… |
| data-hub | KEEP | 0/0/3 | 7436 | 7 | low rows only |
| dispatcher | IMPROVE | 0/4/4 | 50491 | 87 | `dispatcher/references/orchestrator-brief.md:65-71`: drop the `drafts >= 8` term (or state it in the brief);… |
| f1-animation-cameras | IMPROVE | 0/2/3 | 15080 | 13 | `f1-animation-cameras/references/replay-diagnosis.md:179-180`: Name `ReplayBroadcast.create` in… |
| game-feel | IMPROVE | 0/1/2 | 11811 | 7 | `game-feel/references/workflow.md:42-44`: Add a channel-table row "Impact hold + flash →… |
| garage-parts-livery | IMPROVE | 0/4/2 | 69590 | 17 | `garage-parts-livery/references/livery-fields.md:25`: replace the literal union with "gloss (default) or any… |
| gardener | IMPROVE | 0/4/3 | 6197 | 2 | `gardener/SKILL.md:43`: drop "About monthly"; say "when: orchestrator-brief… |
| handoff | IMPROVE | 1/3/2 | 8511 | 20 | `handoff/SKILL.md:22`: pick one number. In handoff:22 and steward:43, write… |
| input-controls | KEEP | 0/0/4 | 15369 | 6 | low rows only |
| js-debugger | IMPROVE | 0/2/2 | 15238 | 9 | `js-debugger/SKILL.md:3`: Change the description to "…exception pauses;… |
| lighting-tuner | IMPROVE | 0/3/3 | 40587 | 11 | `lighting-tuner/SKILL.md:82-83`: Either preserve comments (edit per-key in source text)… |
| mcp-probe | IMPROVE | 0/3/3 | 62202 | 12 | `mcp-probe/references/chrome.md:217`: "ask the orchestrator (`needs-orchestrator`) to dispatch… |
| multiplayer-debug | KEEP | 0/2/3 | 23226 | 5 | `multiplayer-debug/SKILL.md:68`: point at the `### net()` heading (or "DEBUG-HOOKS.md… |
| new-track | IMPROVE | 0/2/6 | 28867 | 17 | `new-track/SKILL.md:3`: new-track desc: "an edit you already know the target… |
| phone-bridge | IMPROVE | 2/2/1 | 26684 | 33 | `phone-bridge/SKILL.md:29`: §2 Send: `gh api -X POST… |
| phone-browser | IMPROVE | 2/2/2 | 6123 | 5 | `phone-browser/SKILL.md:41-43,47-55`: Give the user the URL plus the Authorization header… |
| playwright-probe | IMPROVE | 0/3/2 | 46202 | 7 | `playwright-probe/SKILL.md:3`: Narrow the description to "capture/measure with headless… |
| pwa-cache-service-worker | IMPROVE | 0/3/2 | 17545 | 10 | `pwa-cache-service-worker/references/sw-internals.md:47-48`: write "from `LAZY_CAREER_UI` + `LAZY_CAREER` (gen-shell… |
| race-incidents-control | IMPROVE | 0/1/2 | 19396 | 12 | `race-incidents-control/SKILL.md:25`: Give race-weekend both the call and the penalty, since… |
| race-weekend | IMPROVE | 0/1/3 | 6940 | 4 | `race-weekend/SKILL.md:3,14`: Pick race-weekend as the one home. Add an… |
| renderer-debug | IMPROVE | 1/3/3 | 43239 | 12 | `renderer-debug/SKILL.md:63-64`: route: "push an edit of… |
| runtime-hunt | IMPROVE | 0/3/3 | 9313 | 3 | `runtime-hunt/SKILL.md:65`: "(any `__apex` method outside `CALL_DENY`; phone-bridge… |
| scenery-dress | IMPROVE | 0/3/2 | 19046 | 12 | `scenery-dress/references/float-fix.md:17-19`: float-fix:18 "(`groundAt(x, z)`, as spa.js `plantPine`… |
| season-mode | IMPROVE | 0/2/4 | 11546 | 9 | `season-mode/references/config-and-toggles.md:36-37`: replace the list with: game.js, session-kind.js… |
| ship | KEEP | 0/1/2 | 503 | 2 | `tools/ci/ship-pr.mjs:4`: Change both tags to `@skill steward`, then run `node… |
| slim-bloat | IMPROVE | 1/4/2 | 13130 | 13 | `slim-bloat/references/carves.md:18-25`: Replace steps 3-4 with a pointer: "a new file follows… |
| steward | IMPROVE | 1/3/3 | 56985 | 100 | `steward/SKILL.md:18`: rewrite §Hunt to D-059: staging issue (tracking +… |
| survey-track | IMPROVE | 0/2/3 | 33113 | 14 | `survey-track/SKILL.md:26`: Single boundary sentence, in both: "Evidence that a… |
| survey-ui-matrix | IMPROVE | 0/2/3 | 36451 | 17 | `survey-ui-matrix/SKILL.md:18-21,40-42`: step 3: add… |
| tune-physics | IMPROVE | 0/1/3 | 12778 | 7 | `tune-physics/SKILL.md:63-64`: Replace it with: "physics-core runs the physics specs;… |
| ui-menu-a11y | IMPROVE | 0/4/3 | 18637 | 13 | `audio-debug/SKILL.md:3`: change the tail to "Not for: … the music menu's focus,… |

### Agent cards

| unit | verdict | H/M/L | total B | commits 30 d | first fix |
|---|---|---|---|---|---|
| Explore | IMPROVE | 0/0/5 | 4112 | 4 | low rows only |
| ci-red-triage | IMPROVE | 3/1/2 | 9587 | 7 | `ci-red-triage.md:45-48`: "a draft PR runs the fast tier only (the selected legs… |
| code-hunter | IMPROVE | 0/3/3 | 8265 | 11 | `code-hunter.md:18-19`: add `out/g-out/install-cloud-cwd-shim` to WRITE_FLAG (or… |
| deploy-research | IMPROVE | 0/4/4 | 8428 | 6 | `mcp-probe/references/research.md:17`: replace rows 17-18 with "deploy-research: live apex-sha… |
| finding-verifier | KEEP | 0/1/4 | 5596 | 10 | `runtime-hunt/SKILL.md:10-11`: return a separate `needsBrowser` array, as code-survey… |
| gardener | IMPROVE | 0/2/3 | 4330 | 2 | `gardener.md:3,30`: row regex `lsp: (lsp_\w+/n/a \(text shape)`, and a tail… |
| physics-contract-auditor | IMPROVE | 0/3/3 | 5527 | 6 | `physics-contract-auditor.md:35-39`: Step 1: name curvature-contract-vm as the behaviour… |
| pr-reviewer | IMPROVE | 1/1/1 | 6782 | 6 | `pr-reviewer.md:9`: Step 1: `gh api repos/brycejmurrin/f1-game/pulls/<n>`… |
| prior-art-scout | IMPROVE | 2/2/2 | 4095 | 3 | `prior-art-scout.md:30`: add a source: `gh api -X GET search/issues -f… |
| session-reader | IMPROVE | 2/2/2 | 4166 | 3 | `dispatcher/references/orchestrator-brief.md:123-131`: at :130 name it: "→ agent `session-reader` (`ask:… |
| surface-reviewer | IMPROVE | 0/3/4 | 7067 | 6 | `hooks/subagent-contract.py:132-143`: …`, or change it so the first `CLAIM ` line in the card… |
| track-surveyor | IMPROVE | 0/3/3 | 7432 | 7 | `track-surveyor.md:106-107`: add: "stage, then `git commit` in its own call with… |
| verify-agent | IMPROVE | 0/4/2 | 6379 | 5 | `verify-agent.md:35-36`: Replace with "flags: `node tools/ci/verify-change.mjs… |
| worker | IMPROVE | 1/4/2 | 4901 | 5 | `worker.md:5`: drop `mcp__claude-code-remote__*` from tools:; extend… |

Stale code facts after recent refactors (one to three each): audio-debug, career-mode, f1-animation-cameras,
game-feel, scenery-dress, season-mode, multiplayer-debug, ai-racecraft, asset-pack, pwa-cache-service-worker,
tune-physics, agent-view. Two that mislead: `scenery-dress/references/float-fix.md:17` tells the reader to use raw
`terrainYAt`, which a ratchet test refuses; `game-feel` tells the reader to build a render hold and flash that
already ship as `CamFx`. `lighting-tuner`: the merge and bake scripts rewrite the whole `LightPresets` literal and
drop its 79 comment lines, while the skill says only the given keys change.

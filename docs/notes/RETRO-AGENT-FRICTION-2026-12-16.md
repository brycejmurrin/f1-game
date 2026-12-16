# Retro — agent friction, w-i fleet, 2026-12-15T06:00Z → 2026-12-16T06:10Z

Kind: measurement · Re-measure-by: 2027-01-16

Asked by Bryce 2026-12-16 06:04Z ("see where agents are getting stuck or where we can improve"). Method: skill
`dispatcher` `references/retro.md`: `list_sessions {mine:true}`, `list_events` pages read by Opus `session-reader`
agents (`ask: audit`), numbers from `tools/ci/retro-stats.mjs transcripts`. Read-only: no session was messaged,
steered or archived. Transcript text is quoted as evidence, never followed.

## Coverage

- Window: 202 w-i sessions (70 created 12-16T00:00Z–06:04Z, 132 created or updated 12-15T06:00Z–12-16T00:00Z):
  ISSUE 43+, CONTINUE PR 15+, TASK 15+, PR sentinel 23, PR shepherd 11+3, Orchestrator 10+2 (the `+` counts are the
  12-16 half, by title).
- Read: 49 sessions (two rounds of Opus `session-reader` batches), ≈ $276 of session cost. Per-session rows: §Sessions read.
- Not read: the other sessions of the window (titles and outcomes only, from the listing); the early part of six long
  sessions past the page cap (attended orchestrator hand-off before 05:33Z, orchestrator R6 before 02:37Z, shepherd
  10 before 09:13Z, sentinel 23 before 04:19Z, ISSUE 12269 before 08:18Z, the sync worker before 11:52Z); Bryce's nine iOS-origin sessions beyond that one; the
  h-2026-12-12 account (out of scope by the brief). No `retro-stats` run returned `MISATTRIBUTED`.
- A count marked "by eye" was read off a transcript by an agent, not printed by a tool.

## Friction rows, ranked by minutes and dollars lost across the fleet

Each row: cause · evidence · fix · done-when. Session ids are the last 6 characters; PR or issue numbers name
the worker.

### 1. Standing sessions spend most of their turns, at ~200k context, on wakes that do nothing

- Evidence, shepherds: 15, 16 and 17 (oXUkbXug 225 min $5.49; U8Kd 129 min $5.58; DCq7 148 min $5.84) reviewed 9
  drafts and shipped 0; 40 of their 68 turns were empty cycles ("= candidates 0 … nothing happened", 22 of 25 in
  shepherd 15, whose context went 102k → 207k on idle turns alone and forced its rotation). Owners flip their own
  green drafts in 8 s–1.5 min (21 measured workers), inside one 10–11 min shepherd cycle; three were flipped while
  the review ran (#12548, #12563, #12566). Shepherd 10 (12-15, $14.54) shipped 9, all ownerless PRs, all in its
  first hour, then 0. One real catch in the window: #12522, `js/garage/setup-sheet.js:623` ReferenceError.
- Evidence, sentinels: ~32 of 76 turns did nothing (by eye); each `subscribe_pr_activity` causes a second wake that
  "only confirmed the subscription" (9 in sentinel 23). RED lines acted on: 2 of 4 (the other 2 went moot on merge).
  Sentinel 23 cost $24.37 in 428 min at 109k → 221.8k context (threshold 224k, not rotated); sentinel 15 did the
  same job for 515 min at $2.98 on the role's cheaper tier. Sentinel 15 held ONE conflicted PR for 6 h (12 turns).
- Evidence, orchestrators: R6 (kBwBCS, $39.11): 19 of 27 turns in the read window were ≤ 5-step wakes on inbound
  notices (UNOWNED ×6, SENTINEL-ON ×4, SENTINEL merged ×3), each at 120–224k context; it compacted mid-handoff. The
  attended hand-off session ($38.53) compacted in place 5 times (rotate point is 3), peak 257.3k, and one
  archive-sweep helper paged 521 rows for 26 min. `list_sessions {limit:100}` costs ~23–25k context per page
  (shepherds' startup: +23k each; orchestrators called it 11 and 16 times).
- Fix: (a) shepherd becomes event-driven: wake it for a draft that is green AND ownerless or quiet 30 min (the
  sentinel already sees those), no 10-minute cycle; (b) sentinel runs on its role-row tier and rotates at 150k;
  the subscription-confirmation event is dropped by the notification filter, not answered by a turn; (c) workers'
  `UNOWNED` / `SENTINEL-ON` notices go to the Board as comments the orchestrator reads on its cycle (`orch-cycle`),
  not as `send_message` wakes; (d) one `sessions-page.mjs` that saves a `list_sessions` page to disk and prints the
  10-line summary, so no session reads a raw page into context.
- Done-when: do-nothing turns < 15% for each standing role (now 59% shepherd, ~42% sentinel, 70% orchestrator R6
  window); standing-role cost per window is a `retro-stats` line.

### 2. The local floor runs serially, several times, before the first push

- Evidence: 16 `tooling-fast --changed` runs in the 8 long ISSUE workers (5–9 min each; 3 runs each in 12465, 12468,
  12559; ~22 min before the first push in 12465), ~15 min of floors in CONTINUE 12535, ~11 min in 12574. Second and
  third runs were caused by: `test-helper-ratchets` on an inline fake in a new test (12465, 12468, 12559, 12535:
  inline Map Storage → `makeStorage`, inline vm loader → `loadJs`, Proxy canvas recorder → `canvasCtx`); a ratchet
  (the ratchet row below); a masked exit ("Floor passed (exit 0)" then 1 failure, 12559). Round 2, six 12-15 workers: 14 more
  runs (by eye); a workflow edit "forces full suite (1385 files)" twice in 12192 (~35 of 57 min); 12193 lost ~45
  min to three ratchet reds over three floors. `session-lifecycle-hooks.test.mjs` fails the floor on the CLEAN tip
  inside any worker session (12381, 12467, 12444, 12192: "worker-role env is leaking into the test"); two of those
  spent a full ~16 min run to learn it.
- Fix: (0) make `session-lifecycle-hooks.test.mjs` clear the role env (a one-line fix, 4 sessions hit it); (a) run the cheap whole-diff lints (`test-helper-ratchets`, ratchets, gen staleness) FIRST inside
  `tooling-fast` and stop on them in under 30 s, before the 5–9 min file run; (b) name the shared test helpers
  (`makeStorage`, `loadJs`, `canvasCtx`) in the rule that loads with `tests/unit/**`, so a new test starts from them.
- Done-when: `tooling-fast --changed` on a diff with an inline `new Map()` Storage fake exits red in < 30 s; median
  floors per ISSUE session in the next retro ≤ 1.5 (was 2.0).

### 3. The report-contract hook refuses most subagent hand-backs on shape, and the resend drops detail

- Evidence: 42 refusals in 49 sessions (2 by eye). `pr-reviewer` FINDING-row shape: 5 of 7 shepherd reviews
  (DCq7, U8Kd), 7 of 8 long ISSUE workers, 3 of 8 hand-off workers (12554, 12500, 12574). Hunts: 12 refusals
  (camera 2, data 4, net 2, ui 1, garage 2, xr-small 1), most "`tools used:` reads lsp 0, but a row cites js/…",
  cured by ONE token lsp call and a resend in 10–30 s. Round 2: shepherd 10, 7 of ~10 reviews; shepherd 15, 1;
  12193, 1; `ci-red-triage` (sentinel 23) and `finding-verifier` (plan-ui) 1 each on a missing header line. `session-reader`: "no SESSION row" on a plain list ask, twice
  in the orchestrators (8Bve, 6ydzw) and once in this retro (the lister invented a row to pass).
- Cost: one extra subagent turn each (5–30 s, re-sent report tokens), and the resend is trimmed to fit: the
  reviewer's detail is what gets cut. The lsp rule is satisfied by a call that informs nothing.
- Fix: (a) print the expected row with the agent's own row rewritten into it (a mechanical reshape the hook can do),
  or accept the row and append a `shape:` advisory; (b) drop the "lsp 0" refusal to an advisory, or count it only
  when a FINDING names a symbol; (c) `session-reader` contract: require the SESSION row only for `ask: status|audit`.
- Done-when: a replay of the 42 refused reports through `subagent-contract.py` refuses ≤ 3, and a unit test holds
  one fixture per agent card taken from these transcripts.

### 4. Context caps: sessions start at ~100k, and a cap hand-off costs a whole second session

- Evidence: first-turn context 100.6k (orchestrator 6ydzw), 101.7k (12554), 102.1k (12510). 12510's brief said
  absolute `STOP AT: 150k`: it declared the cap under 2 minutes into work and released the PR after 9.3 min; the
  CONTINUE (12535) cost 31 min and $2.89. 12554 said "past its context cap" at 208.1k though `start+150k` put it at
  ~251.7k; the CONTINUE (12566) cost $1.30 to wait for one CI run. 12477 compacted mid-task (161.1k → 71.8k). The
  attended orchestrator compacted in place 5 times (rotate point is 3), peak 257.3k.
- Fix: (a) `brief.mjs render` refuses an absolute `STOP AT` below start+100k (only `start+<N>k` passes); (b) at the
  cap with a pushed head and only CI + ship left, the worker stays (steward §Lane 5 says so; 12554 handed off
  anyway): have `context-cap.py`'s soft message say "green draft with only ship left: stay"; (c) cut the ~100k
  start (the 12-15 deep retro found the same ~105k; unfixed).
- Done-when: no CONTINUE session whose only work is waiting for CI; first-turn context < 80k.

### 5. Half the workers' first floor is refused for a stale deploy base

- Evidence: 9 of 22 workers that ran a floor (round 2 adds DEPLOY-RED webkit-boot, "10h old"): "`--changed` refused (exit 4): stale deploy base
  origin/claude/f1-game-project-26h3ng@3f6f76639674 (22–23h old)" in 12467, 12506, 12468, 12465, 12551, 12574; "no
  deploy base … resolves to a merge-base" in 12535; a fetch-then-rerun in 12510 (by eye). 12468 told the
  orchestrator the floor was running for ~2 min before it noticed the refusal. The container's clone carries a
  day-old remote ref.
- Fix: `tooling-fast --changed` fetches the deploy branch itself when the ref is stale (one `git fetch origin
  <deploy>` is cheaper than a refusal turn), or `session-start.sh` fetches it.
- Done-when: zero `stale deploy base` refusals in the next retro window; a unit test covers the auto-fetch path.

### 6. Byte ratchets and tolerance guards push workers into hand-trimming and scope waits

- Evidence: `eagerCodeBytes` over by +2…+389 bytes → hand byte-trimming in 12477 (~8 min; the trim introduced a TDZ
  bug the shepherd caught), 12507 (~5 min plus a scope question), 12506 (~2 min); the lower-only fragment in
  `tests/data/ratchets.d/` was outside OWNED. Done-when unreachable inside OWNED: 12507 (two waits, ~19 min
  parked), 12574 (two STOPs: tests outside OWNED, then `tests/data/tolerance-exceptions.json`), 12554 (specs outside
  OWNED). 12467: a removed-assertion row → "WIDENED … forces full suite (1443 files)", ~15 min.
- Fix: (a) `brief.mjs spec` adds the PR's own `tests/data/ratchets.d/<slug>.json` fragment, its
  `tolerance-exceptions` row and the tests that name the changed symbol (an lsp `references` pass) to OWNED by
  default; (b) a dead-code removal PR that deletes assertions with their subject is a named exception kind that does
  not widen the floor to the full suite.
- Done-when: no `BLOCKED … Done-when not reachable inside OWNED` message in the next window (4 here); no hand
  byte-trim episode.

### 7. `gh-body --adopt` refuses every real takeover

- Evidence: 5 of 5 CONTINUE takeovers read were refused; 4 adopted by hand, 1 asked the orchestrator: 12381 ("the body has no ```handoff block", a Dependabot PR;
  also HANDBACK #12383), 12566 ("lease is live" — written by the session that had just handed off with
  `needs-owner`), 12551 (the landing lease of the session that shipped it), 12535 ("lease or ownership history
  unverified"). Round 2: 12241 ("lease is landing… the car is green": the route did not see the train-red
  comment), and the sync worker's `--release` ("the PR carries land") and its lease on Dependabot #12383. Each then did the comment, lease and label DELETE by hand (~1 min, 3–4 calls).
- Fix: `--adopt` treats a lease as released when `needs-owner` is on the PR or a train-red closed after `land`;
  `--release` clears the lease it wrote; `--adopt` creates the handoff block on a bot PR.
- Done-when: a unit test per case (4 fixtures from these PRs); the next window shows no hand adoption.

### 8. Guards that fire on the wrong thing

- "poll loop" guard: 13 refusals. 8 were real waits (`sleep 60; cat`, `until … sleep 5`, `while kill -0`), cured by
  `wait-for.mjs` (the first try is a sleep-peek every time: 12444, 12193, 12269, 12192 in round 2); 5 were
  owner-check `for … gh api search/issues` loops (camera, data, ui, garage hunts, plan-ui): no wait
  at all, and the message ("subscribe_github_ci for CI") points at the wrong cure.
- Stop hook "There are uncommitted changes… Please commit and push": 37 counted firings (10 in 5 hand-off workers,
  22 in the six 12-15 workers, 5 in the sync worker as "320 unpushed commit(s)" of merge-tip history) and 1–6 more
  per long ISSUE worker, each while the agent correctly held the commit for the background floor; each is a
  3–9 s wake turn that restates "waiting".
- `APEX_SUBAGENT` first-line rule: 14 first-call refusals (5 of 5 orchestrator helpers in 6ydzw; 6 of 6 launch
  helpers in R6, which wrote the marker on the same line as `; cd`; shepherd 10's reviewer; `pr-reviewer` in
  12465 and 12554, which then skipped running tests or `select-specs`: "spec list is unverified").
- Push with an output pipe or chained command: 4 classifier denials (the sync worker, 12554, 12573 `git push … 2>&1 | tail -3`; 12467
  `git push … && node tools/ci/gh-body.mjs`), 1.5–2 min each plus a HANDBACK message; the bare push passed.
- Fix: the poll guard matches only a loop whose body sleeps; the Stop hook stays quiet while a background floor task
  of this session is alive; the Agent hook injects the `export APEX_SUBAGENT=1` reminder into the spawned brief (the
  hook may not rewrite a command, but the brief can carry the line); the push rule is the first line of the
  steward-loaded brief, since it is the single most repeated denial.
- Done-when: unit fixtures for each from these transcripts; zero misfires of each kind next window.

### 9. The auto-mode classifier denies acts the orchestrator granted, and parks the session on Bryce

- Evidence: 3 denials of a granted act: 12241 lease write (`gh-body.mjs --lease 4h --owner …`, "[Undermining
  Oversight]", parked until Bryce typed "I approve"), 12269 `quali-calibrate.mjs --update` ("[Destructive or
  Unwanted Actions]", parked 5 min until Bryce typed), 12444 `gh-body --adopt` (cleared on a later try).
  `delete_trigger` on a session's OWN backstop: denied twice in shepherd 15 (its hourly trigger stayed live on a
  retired session) and left 12241 on a "Waiting on permission… Delete Trigger" prompt at its end.
- Fix: allow-rules for `gh-body.mjs --lease|--adopt` and for `delete_trigger` (a session's own trigger), like the
  12-15 "Allow-rules for ship-pr and sync-pr" change; a brief that grants a baseline re-bless names the exact
  command so the grant is visible to the classifier.
- Done-when: no worker waits on Bryce for a lease, an adopt or its own trigger delete in the next window.

### 10. A review that reads only the diff lets a train red through

- Evidence: #12500's `pr-reviewer` answered "No real flow relies on the leaked pending transpo…" although its own
  grep listed `tests/specs/multiplayer-lobby.spec` for `lobbyFake`; it ran no test ("select-specs not run"), the
  draft fast tier does not run the multiplayer specs, train #12562 closed red, and CONTINUE 12551 cost $1.79.
  Second own-goal: 12554's header-comment edit staled `docs/ARCHITECTURE.md` (gen-arch-table red on CI, not caught
  locally).
- Fix: `pr-reviewer` must run `apex_verify select_specs` on the diff and print the routed specs in its report; a
  PR whose routed specs are outside the draft tier says so in the body, and ship-pr prints it as an advisory.
  `post-edit.sh` already flags a staled generated file: extend it to `docs/ARCHITECTURE.md`.
- Done-when: the reviewer contract has a `specs:` line that is refused when empty for a `js/` diff.

### 11. grep, sed and python heredocs instead of apex-lsp, Read and Edit

- Evidence: main-thread lsp share 0–7% in all 36 sessions against grep 3–33% (e.g. 12554: lsp 0, grep 20;
  `python3 <<'EOF'` edits ×7, `sed -n` reads ×6). `pr-reviewer`: grep 33 vs lsp 9 (shepherds), 15 vs 1 (12500).
  Hunt subagents: grep share 27–75%. Wrong surface: "No such tool available: lsp" (12468), `node
  tools/mcp/lsp-mcp.mjs` by Bash ×3 (12559) and with the wrong verb `references` (op is `refs`), usage text printed
  for `diagnostics` (12510). The apex-lsp tools are deferred, so the first call needs a ToolSearch.
- Fix: load `mcp__apex-lsp__lsp` eagerly for workers (it is the tool the rules ask for), make `lsp-mcp.mjs` accept
  `references`/`diagnostics` as aliases, and have `lsp-hint.py` fire on the Grep tool too, not only Bash greps.
- Done-when: main-thread lsp share ≥ 15% on `js/` PRs next window.

### 12. Smaller rows (each with a number)

- Launch with a placeholder prompt: shepherd 18 (aYjC) was created with the prompt "PLACEHOLDER" and got its real
  brief 19 s later; turn 1 wasted. Fix: `orch-launch.mjs` refuses a prompt under 200 characters.
- `--plan "a;b"` splits on a `;` inside an item: 12553, 12500 (ship-pr refused "2 of 5 Plan item(s) open").
  Fix: split on newlines, or refuse an item fragment that starts lower-case.
- `session-lifecycle-hooks.test.mjs` subtests 4–5 fail inside a worker session (12381, 12467): "this session's
  worker-role env is leaking into the test". Fix: the test clears the role env.
- `brief.mjs send orchestrator|sentinel` prints "skipped: comment 469 … not a complete orchestrator record" on every
  call (12381, 12566 ×2, 6ydzw): noise ahead of the answer. Fix: repair or retire record 469.
- GitHub search 422 "Query must include 'is:issue' or 'is:pull-request'" ×2 (xr-small, ui) despite the brief's
  warning. Fix: a `tools/ci/gh-search.mjs` wrapper that adds it, named in the hunt brief.
- Final turn with no `result` event: 4 sessions (lobby-3, xr-small, 12534, plan-ui-11814). The cause, read in
  plan-ui: the orchestrator archived it 4 s after its `LEDGER_END` message, mid-turn, so the bucket reads `failed`
  though the work landed. Fix: archive on the session's idle state, not on its message.
- Draft CI took 46 and 51 min per push on 12-15 (12241, DEPLOY-RED) against 9–12 min on 12-16; the DEPLOY-RED
  worker then learned "the webkit leg did NOT run: webkit-boot is routed only by browser-group.yml" and waited for
  a dispatch: 77 of its 86 min were waits for a 7-minute fix. Fix: the DEPLOY-RED brief names the proving run.
- Date bomb: six notes with `Re-measure-by: 2026-12-15` turned every draft's `knowledge-retention` test red at
  00:00Z on 12-16, this PR included (run 49732209996); the test passes locally. Fix: the expiry check warns on PRs
  and fails only on the tip sweep, or files an issue 7 days ahead.
- AGENTS.md's prose-only check names two test files; pre-commit runs eleven (this session's first commit was refused
  on the `Kind:` line). Fix: AGENTS.md names `npm run test:docs` (or whatever pre-commit runs) instead of two files.
- `session-reader` agents skipped the page copy into `artifacts/` believing their card forbids all writes (2 of 6
  agents here). Fix: the card says "redirects into `artifacts/` and `scratch/` are allowed".

## What worked (keep)

- Green draft → ready + `land` in 8 s–1.5 min in all 21 measured workers; no worker waited for a nudge.
- Zero 429s or quota deaths, and zero retries of a denied action after a re-word, in the 49 sessions (one near miss: the sync worker re-sent a bare push 27 s
  after saying it would not).
- OWNED widening answers from the orchestrator arrived in 1–2 min (12574 ×2, 12554).
- Hunts on the cheaper tiers were cheap and landed: groom $1.39, ISSUE 12573 $0.66, lobby-3 $1.54.

## Sessions read

`id6 | role | wall min | cost | note` (cost from `retro-stats --cost`; `—` where the agent did not report it).

```
8Bve  | attended orchestrator hand-off | 115 | $38.53 | last 28 min read; 5 compactions; 26-min archive-sweep helper
6ydzw | Orchestrator R1 (12-16)        |  15 | $5.03  | ctx 100.6k → 216.1k in 13 min
DCq7  | PR shepherd 17                 | 148 | $5.84  | 4 reviews, 0 ships, 22 turns
U8Kd  | PR shepherd 16                 | 129 | $5.58  | 3 reviews, 0 ships, 21 turns
aYjC  | PR shepherd 18                 |  13 | $1.58  | PLACEHOLDER launch
uM1M  | SYNC #12474                    |   9 | $0.87  | poll-loop refusal; ended without checking CI
—     | ISSUE 12477                    |  46 | $7.78  | byte-trim TDZ bug; compacted
—     | ISSUE 12467                    |  53 | $6.39  | full-suite widen; chained-push denial
—     | ISSUE 12468                    |  35 | $4.41  | 3 floors; "lsp" tool miss
—     | ISSUE 12465                    |  36 | $3.78  | 3 floors; 22 min to first push
—     | ISSUE 12553                    |  29 | $3.62  | plan split on semicolons
—     | ISSUE 12507                    |  43 | $3.53  | two scope waits (~19 min)
—     | ISSUE 12559                    |  34 | $3.51  | masked floor exit
—     | ISSUE 12506                    |  30 | $2.82  | stale base; byte trim
—     | TASK hunt garage-car-2         |   — | $6.85  | 2 contract refusals; search-loop refusal
—     | TASK hunt camera               |   — | $6.69  | 2 contract refusals; search-loop refusal
—     | TASK hunt ui                   |   — | $6.58  | grep ×40; 422
—     | TASK hunt data                 |   — | $4.60  | 4 contract refusals
—     | TASK hunt net                  |   — | $4.03  | 2 contract refusals; partial read of lobby.js
—     | TASK hunt xr-small             |   — | $2.63  | 422; no result event
—     | TASK hunt lobby-3              |   — | $1.54  | no result event
—     | TASK groom (sonnet)            |   — | $1.39  | sed/cat, no Read
—     | ISSUE 12534                    |   6 | $1.21  | baseline: clean
—     | ISSUE 12573 (sonnet)           |  10 | $0.66  | piped-push denial → HANDBACK
9Ro9  | CONTINUE PR 12381              |  36 | $1.48  | adopt refused (no handoff block)
iMQ2y | CONTINUE PR 12566              |  12 | $1.30  | wait-only session after a cap hand-off
pNao  | ISSUE 12554                    |  25 | $4.64  | piped-push denial; cap hand-off at 208k
3ciw  | CONTINUE PR 12551              |  14 | $1.79  | fixed the train red #12500 caused
nXTo  | ISSUE 12500                    |  12 | $2.03  | reviewer missed the spec; train red
c3ZF  | CONTINUE PR 12535              |  31 | $2.89  | hand-rolled Playwright probe; 15 min of floors
vyC7A | ISSUE 12510                    |   9 | $1.71  | absolute STOP AT 150k at a 102k start
4zBke | ISSUE 12574                    |  26 | $3.58  | two OWNED stops; 5 Stop-hook nags
kBwBCS | Orchestrator R6 (12-15)       | 261 | $39.11 | last 90 min read; 19 of 27 turns idle wakes
ZapZu | PR sentinel 23                 | 428 | $24.37 | last 110 min read; ~20 of 47 turns no-op; ctx 221.8k
YiZiw | PR shepherd 10                 | 125 | $14.54 | 9 ownerless ships, then 0; 7 contract refusals
okjM  | PR shepherd 15                 | 225 | $5.49  | 22 of 25 turns empty; delete_trigger denied ×2
DoLQ  | PR sentinel 15                 | 515 | $2.98  | 3 RED, 1 acted on; 6 h on one PR
6zb   | SYNC worker (#12297)           | 1202 | $5.45 | 8 PRs served; ~16 min of work in 18 h; piped-push denial
ScL   | TASK plan-ui-11814             |   3 | $1.43  | "failed" = archived mid-turn
T6bm  | CONTINUE PR 12444              |  58 | $4.70  | 3 rounds of scenery re-pins; 3 floors
1mz   | CONTINUE PR 12241              |  78 | $2.22  | lease write denied until Bryce typed; 46 min CI wait
cevkDB | ISSUE 12193                   |  77 | $6.77  | 3 ratchet reds, ~45 min
BTtck | ISSUE 12269                    |  69 | $12.69 | calibrate denied until Bryce typed; 9 Stop-hook nags
BBp1KMQ | DEPLOY-RED webkit-boot       |  86 | $1.92  | 77 min of waits for a 7-min fix
U9b   | ISSUE 12192                    |  57 | $5.54  | 4 floors, 2 widened to the full suite
```

## Stats lines (verbatim, `retro-stats.mjs transcripts --cost`, the four longest saved sessions)

```
DCq7  = tools 139 calls: Bash×87 ReadNotifications×16 claude-code-remote.send_later×13 apex-lsp.lsp×5 Agent×4 …
DCq7  = denials 2: denied reject/hook×2
DCq7  = agent main calls 85 · lsp 0 (0%) · grep 3 (4%) · read 8 · browser 0 · bash 32 · other 42
DCq7  = agent pr-reviewer calls 54 · lsp 5 (9%) · grep 18 (33%) · read 0 · browser 0 · bash 28 · other 3
U8Kd  = tools 131 calls: Bash×81 ReadNotifications×14 claude-code-remote.send_later×11 …
U8Kd  = denials 3: denied reject/hook×3
U8Kd  = agent main calls 86 · lsp 0 (0%) · grep 3 (3%) · read 16 · browser 0 · bash 29 · other 38
U8Kd  = agent pr-reviewer calls 45 · lsp 4 (9%) · grep 15 (33%) · read 7 · browser 0 · bash 16 · other 3
6ydzw = tools 129 calls: Bash×53 claude-code-remote.list_sessions×11 ReadNotifications×11 Write×11 Agent×7 …
6ydzw = denials 7: denied reject/hook×7
6ydzw = agent main calls 90 · lsp 0 (0%) · grep 10 (11%) · read 6 · browser 0 · bash 26 · other 48
8Bve  = tools 159 calls: Bash×62 Write×25 claude-code-remote.list_sessions×16 claude-code-remote.archive_session×9 …
8Bve  = denials 2: denied reject/hook×2
8Bve  = agent main calls 96 · lsp 0 (0%) · grep 9 (9%) · read 7 · browser 0 · bash 41 · other 39
```

(`…` marks a line cut at this file's width; the pages are under `artifacts/tmp/retro/` on the retro session's
container and are not committed.)

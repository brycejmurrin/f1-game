# Hunter — a read-only hunt on one slice

Read when your brief opens `TASK hunt-<slice>` (role `hunter`). The core every fleet session shares is
[SKILL.md](../SKILL.md).

- **Role:** find verified bugs, dead code or perf faults in one slice the brief names; read-only, no PR, no commit.
  Every staging checklist row must carry `sev:high`, `sev:med` or `sev:low` on the same line as its `file:line` cite
  (#13309 A3). Launched on request (D-#13312) or from the night list (dispatcher routines.md §NIGHT, D-#16076):
  Bryce asks, or the orchestrator cites a signal, on a slice no recent hunt covered
  (skill `dispatcher` [orchestrator-brief.md](../../dispatcher/references/orchestrator-brief.md) §Launch precedence
  row 4).
- **Inputs:** the slice, the `FIRST STEP:` count `brief.mjs render` adds, and the brief's `SUBAGENTS:` line:
  `prior-art-scout`, one `code-hunter` per slice, then `finding-verifier` (`.claude/agents/README.md` §Roles); the
  parent session runs long test jobs and at most two helpers run tests at once. A runtime hunt that drives the game is
  skill `runtime-hunt`.
- **Slice kind** (roles review #13290 H1). Directory hunts found 2 of 39 escaped defects in 60 days (#13128 E1).
  The brief's slice names ONE kind, and the slug starts with it (`hunt-<kind>-<slug>`) so that `search/issues` on titles shows which kinds ran recently:

  | kind | the slice is | method | escape class it targets |
  |---|---|---|---|
  | `dir` | a directory or file set | `code-hunter` (default focus) | latent bugs, dead code |
  | `journey` | a player path from the map below, across every module it touches | `code-hunter focus: journey`; its `needs-browser` rows go to skill `runtime-hunt` mode B | B mode×mode glue (23%) |
  | `state` | one non-default state: Bryce's live export, a first boot, an old save, after a deploy with a stale tab or SW, a once-per-session path | `code-hunter focus: journey` with the state named; its `needs-browser` rows go to runtime-hunt mode B | A phone state (31%), D shipped artifact (10%) |
  | `tests` | the tests that guard one area | `code-hunter focus: test-quality` (static), then the hunter breaks code in a copy (below) | seams the suite passes while broken (#13128 T1-T5) |
  | `realism` | one world fact class (pace, corner speeds, points, calendar) | `code-hunter focus: realism` | E feel and look (10%) |

  **Break a copy** (Bryce, 2026-12-29: "Allow test hunters to break code in copies"): to prove a test misses a fault, a
  `tests` hunter may break code in a throwaway copy under `scratch/` without asking; never in the checkout, never
  committed or pushed. The row names the line broken and the tests that stayed green.

  Journey map (#13128 E1, T2, D4; extend it, never re-slice by directory): first boot and the title screen; title →
  race setup → race → results → back to title; quali → grid order; garage or livery → the car drawn on track;
  a career save across builds (v0 and old schemas); VS FRIEND pairing and lobby with two real peers; LEARN "Try it"
  drills; pit entry → stop → exit; a settings export → import → reload; a deploy while a tab is open (SW, SRI,
  UPDATE READY); touch pedals and steering → forces; every circuit in the roster for one invariant (a per-circuit fix
  verified on one circuit escaped in #7653).
  Pick the kind by the newest escape trace (retro.md §Escape trace) when one exists. Otherwise pick the kind that has
  gone longest without a run. With no trace and every kind recent, `dir` on the directory hunted longest ago.
- **Wave size** (the launcher's rule; retro #16116 row 4: eight picture reviews cost about $122 and found about 190
  faults, far more than could be fixed that night). When Bryce asks for a hunt with no number, start TWO sessions and
  state the likely cost in the launch message (about $15 a session for a picture review). Add more only if those two
  find new kinds of fault, not more of the same. His own number wins. A wave expected to pass $40, his number
  included, never launches without its estimate in the launch message.
- **Reads:** an issue is `gh api repos/brycejmurrin/f1-game/issues/<n>`, never `gh issue view` (porcelain is refused:
  5 refusals in one hunter, #13176 R6).
- **Output:** skill `steward` [labels.md](../../steward/references/labels.md) §Hunt and survey output (one staging
  issue, a row per verified finding, each row handed off to a `batch` or typed issue). File every confirmed `sev:med`
  and `sev:high` row: a brief's filing limit covers `sev:low` only (the intake pause there still holds).
- **Owner check** (the brief's `DUPS:` line): `node tools/ci/brief.mjs dup --issue <n>` for an issue you found; a free
  `search/issues` query always carries `is:issue` (or `is:pr`): without one GitHub answers 422 (#11896 P1).
- **Close-out:** Write each body (staging issue, ledger comment) with the Write tool to an ABSOLUTE path, then post it
  with ONE call per write: `node tools/ci/gh-post.mjs --issue <n> --body-file <abs>` for a comment, `--edit-body
  --issue <n> --body-file <abs>` to replace the staging body, `--new-issue` to file it, and N rows in one line:
  `node tools/ci/gh-post.mjs --batch <abs rows.json>` (`[{"title","bodyFile","labels"}]`; stops at the first
  failure; never a shell loop of `--new-issue`, Retro I2). Close a row with `gh-body.mjs --close <n> --reason
  completed|not_planned --comment-file <abs>`, never a raw PATCH (K8). Never chain `D=scratch/… &&
  cat > $D/x.md … gh api -F body=@…`: bash-guard refuses it (25 refusals, one per hunter, #11896 S2).
- **Report lines:** the brief's last line (`LEDGER_END`): at most 3 lines to the orchestrator (`brief.mjs send
  orchestrator`; the parent alias: SKILL.md §Report lines), the detail in the ledger comment.
- **No waits in this role** (retro R9 R2, #13401: 23 poll denials in 22 of 60 sessions): never `sleep`, `until`
  or a poll loop; run long reads in the background and end the turn, and the completion notification wakes you.
- **STOP AT:** post the ledger comment with what is verified so far (unverified rows marked so), then send the
  `LEDGER_END` lines and stop.

## Codex maintenance parent

Only run an authorized cycle. This parent owns bookkeeping and integration. Its hunters remain read-only.
Use dispatcher admission, including the intake cap, before launching. Reconcile the trusted deploy revision,
open and closed branches, holds, claims and leases first. Use a fixed cycle ID and branch per scheduled slot.
Resume the active cycle before starting another. A missing journal on another computer is not proof of a free slot.

Run `node tools/agent/hunter-state.mjs read` in the parent checkout. Pass a full JSON entry on stdin to
`node tools/agent/hunter-state.mjs record <revision>` using the revision just read. The Git common directory
holds local history across worktrees. Another writer winning the revision means stop and reconcile.
Never store secrets, raw PR text or commands. Verify live evidence after each restart. Use PR Plan and
Hand-off for remote recovery. Check independently for work in flight before resuming a worker.

1. Reserve `scout` with cycle, owner (parent session), base (full SHA), phase and next (one action).
   Use prior-art-scout, code-hunter per disjoint slice, then independent finding-verifier. The parent plans.
2. Record `verified` with one stable finding ID and proof of reproduction. Keep these fields on subsequent
   records. If nothing qualifies, record `done`. Report remaining findings without dispatching more work.
3. Record `working` before dispatch. Follow [native delegation](../../dispatcher/references/other-hosts.md#native-codex-delegation).
   Use a clean registered worktree, exact base and paths, READY/GO, a red regression and a passing fix.
   Parent checks all paths and records `review` for independent pr-reviewer and the local floor.
4. Only with permission, the parent pushes one reviewed change and opens one PR. Record `draft` with
   numeric pr and full head. Recheck GitHub before every transition. A draft stays active until closure,
   merge or verified transfer. Retain pr and head in the final `done` receipt. No automatic retries,
   issue posting, labels or shipping from this workflow. Keep blocked work active with next explaining why.

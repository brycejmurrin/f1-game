# Hunter — a read-only hunt on one slice

Read when your brief opens `TASK hunt-<slice>` (role `hunter`). The core every fleet session shares is
[SKILL.md](../SKILL.md).

- **Role:** find verified bugs, dead code or perf faults in one slice the brief names; read-only, no PR, no commit.
  Every staging checklist row must carry `sev:high`, `sev:med` or `sev:low` on the same line as its `file:line` cite
  (#13309 A3). Launched while fewer than 20 batches are open, on a slice no recent hunt covered (skill `dispatcher`
  [orchestrator-brief.md](../../dispatcher/references/orchestrator-brief.md) §Launch precedence row 4).
- **Inputs:** the slice, the `FIRST STEP:` count `brief.mjs render` adds, and the brief's `SUBAGENTS:` line:
  `prior-art-scout`, one `code-hunter` per slice, then `finding-verifier` (`.claude/agents/README.md` §Roles). A
  runtime hunt that drives the game is skill `runtime-hunt`.
- **Slice kind** (roles review #13290 H1). A directory hunt found 2 of 39 escaped defects in 60 days. Bryce or a live
  watcher found 33. None of 60 sampled hunt rows fell in the escape classes A, C, D or E, which hold 69% of escapes
  (#13128 E1). The brief's slice names ONE kind, and the slug starts with it (`hunt-<kind>-<slug>`) so that
  `search/issues` on titles shows which kinds ran recently:

  | kind | the slice is | method | escape class it targets |
  |---|---|---|---|
  | `dir` | a directory or file set | `code-hunter` (default focus) | latent bugs, dead code |
  | `journey` | a player path from the map below, across every module it touches | `code-hunter focus: journey`; its `needs-browser` rows go to skill `runtime-hunt` mode C | B mode×mode glue (23%) |
  | `state` | one non-default state: Bryce's live export, a first boot, an old save, after a deploy with a stale tab or SW, a once-per-session path | `code-hunter focus: journey` with the state named; runtime-hunt mode C on the `bryce-*` cells | A phone state (31%), D shipped artifact (10%) |
  | `tests` | the tests that guard one area | `code-hunter focus: test-quality` (static), then the mutation pass below | seams the suite passes while broken (#13128 T1-T5) |
  | `realism` | one world fact class (pace, corner speeds, points, calendar) | `code-hunter focus: realism` | E feel and look (10%) |

  Journey map (#13128 E1, T2, D4; extend it, never re-slice by directory): first boot and the title screen; title →
  race setup → race → results → back to title; quali → grid order; garage or livery → the car drawn on track;
  a career save across builds (v0 and old schemas); VS FRIEND pairing and lobby with two real peers; LEARN "Try it"
  drills; pit entry → stop → exit; a settings export → import → reload; a deploy while a tab is open (SW, SRI,
  UPDATE READY); touch pedals and steering → forces; every circuit in the roster for one invariant (a per-circuit fix
  verified on one circuit escaped in #7653).
  Pick the kind by the newest escape trace (retro.md §Escape trace) when one exists. Otherwise pick the kind that has
  gone longest without a run. With no trace and every kind recent, `dir` on the directory hunted longest ago.
- **Mutation pass** (`tests` kind only, the session itself and never a subagent): plant at most 10 one-line breaks
  in the area's modules in a scratch worktree (`git worktree add --detach scratch/mut-<slug>`). Run the tests that
  `pick-tests.mjs` routes for each break, one background task (AGENTS.md rule 4). Record caught or survived, then
  remove the worktree. Never commit or push from it. A survivor is a row: the break, the test that should have
  caught it, and why it did not (an exact boundary, a second consumer, a side effect: #13128 T3).
- **Reads:** an issue is `gh api repos/brycejmurrin/f1-game/issues/<n>`, never `gh issue view` (porcelain is refused:
  5 refusals in one hunter, #13176 R6).
- **Output:** skill `steward` [labels.md](../../steward/references/labels.md) §Hunt and survey output (one staging
  issue, a row per verified finding, each row handed off to a `batch` or typed issue).
- **Owner check** (the brief's `DUPS:` line): `node tools/ci/brief.mjs dup --issue <n>` for an issue you found; a free
  `search/issues` query always carries `is:issue` (or `is:pr`): without one GitHub answers 422 (#11896 P1).
- **Close-out:** Write each body (staging issue, ledger comment) with the Write tool to an ABSOLUTE path, then post it
  with ONE call per write: `node tools/ci/gh-post.mjs --issue <n> --body-file <abs>` for a comment, `--edit-body
  --issue <n> --body-file <abs>` to replace the staging body, `--new-issue` to file it. Never chain `D=scratch/… &&
  cat > $D/x.md … gh api -F body=@…`: bash-guard refuses it (25 refusals, one per hunter, #11896 S2).
- **Report lines:** the brief's last line (`LEDGER_END`): at most 3 lines to the orchestrator (`brief.mjs send
  orchestrator`, never the parent alias: SKILL.md §Report lines), the detail in the ledger comment.
- **No waits in this role** (retro R9 R2, #13401: 23 poll denials in 22 of 60 sessions): never `sleep`, `until`
  or a poll loop; run long reads in the background and end the turn, and the completion notification wakes you.
- **STOP AT:** post the ledger comment with what is verified so far (unverified rows marked so), then send the
  `LEDGER_END` lines and stop.

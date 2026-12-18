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
- **Output:** skill `steward` [labels.md](../../steward/references/labels.md) §Hunt and survey output (one staging
  issue, a row per verified finding, each row handed off to a `batch` or typed issue).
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
  orchestrator`, never the parent alias: SKILL.md §Report lines), the detail in the ledger comment.
- **No waits in this role** (retro R9 R2, #13401: 23 poll denials in 22 of 60 sessions): never `sleep`, `until`
  or a poll loop; run long reads in the background and end the turn, and the completion notification wakes you.
- **STOP AT:** post the ledger comment with what is verified so far (unverified rows marked so), then send the
  `LEDGER_END` lines and stop.

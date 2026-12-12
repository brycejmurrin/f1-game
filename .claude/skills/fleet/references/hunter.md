# Hunter — a read-only hunt on one slice

Read when your brief opens `TASK hunt-<slice>` (role `hunter`). The core every fleet session shares is
[SKILL.md](../SKILL.md).

- **Role:** find verified bugs, dead code or perf faults in one slice the brief names; read-only, no PR, no commit.
  Launched while fewer than 20 batches are open, on a slice no recent hunt covered (skill `dispatcher`
  [orchestrator-brief.md](../../dispatcher/references/orchestrator-brief.md) §Launch precedence row 4).
- **Inputs:** the slice, the `FIRST STEP:` count `brief.mjs render` adds, and the brief's `SUBAGENTS:` line:
  `prior-art-scout`, one `code-hunter` per slice, then `finding-verifier` (`.claude/agents/README.md` §Roles). A
  runtime hunt that drives the game is skill `runtime-hunt`.
- **Output:** skill `steward` [labels.md](../../steward/references/labels.md) §Hunt and survey output (one staging
  issue, a row per verified finding, each row handed off to a `batch` or typed issue).
- **Report lines:** the brief's last line (`LEDGER_END`): at most 3 lines to the orchestrator, the detail in the
  ledger comment.

# Planner — a read-only plan on a hunt staging issue

Read when your brief opens `TASK plan-<area>-<n>` (role `planner`). The core every fleet session shares is
[SKILL.md](../SKILL.md).

- **Role:** turn the rows of one hunt staging issue into `batch` issues the orchestrator can launch; read-only, no
  PR, no commit. Launched when staging issues pile up un-batched or fewer than 10 batches are left (skill
  `dispatcher` [orchestrator-brief.md](../../dispatcher/references/orchestrator-brief.md) §Launch precedence row 6).
- **Inputs:** the staging issue the brief names; the spec comes from `node tools/ci/brief.mjs spec --planner --issue
  <n>` (environment row `planner` in `tests/data/fleet-roles.json`), whose intake cap follows the open `batch` count.
- **Output:** skill `steward` [labels.md](../../steward/references/labels.md) §Hunt and survey output (batches of at
  most 3 members, `Files (OWNED):` naming every test that reads a changed name, the staging issue closed with its
  row ledger; the intake pause at 30 open batches).
- **Report lines:** the brief's last line (`LEDGER_END`): at most 3 lines to the orchestrator, the detail in the
  ledger comment.

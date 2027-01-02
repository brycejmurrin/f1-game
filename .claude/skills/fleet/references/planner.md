# Planner — a read-only plan on a hunt staging issue

Read when your brief opens `TASK plan-<area>-<n>` (role `planner`). The core every fleet session shares is
[SKILL.md](../SKILL.md).

- **Role:** turn the rows of one hunt staging issue into `batch` issues the orchestrator can launch; read-only, no
  PR, no commit. Each row keeps the hunter's `sev:high|med|low`; file only high and medium rows as batches, and append
  low rows to the rolling Hygiene issue instead of opening a batch (#13309 A3). Launched on request (D-#13312) or
  from the night list (dispatcher routines.md §NIGHT, D-#16076), never on queue level (skill `dispatcher`
  [orchestrator-brief.md](../../dispatcher/references/orchestrator-brief.md) §Launch precedence row 6).
- **Inputs:** the staging issue the brief names; the spec comes from `node tools/ci/brief.mjs spec --planner --issue
  <n> [--wave <k>]` (environment row `planner` in `tests/data/fleet-roles.json`). Its intake cap is the room left
  under the pause divided by the wave of `k` planners launched together, never over 5; the TASK text has the planner
  re-read the open count before EACH filing and stop at the pause (#11896 T3: 8 planners at 28 open filed to 40).
  Bryce's `--admit-override` must name a count (`"… up to N batches"`), and the cap is then at most N across the
  wave (D-#13312).
- **Re-verify** only rows whose file changed since the hunter's base sha (`git diff --name-only <sha>..<tip>`); the
  rest keep the hunter's verdict (#11896 T4). **Owner check:** the TASK text's `brief.mjs dup --issue <n>` line, and
  any free `search/issues` query carries `is:issue`. **Writes:** as the Close-out line of [hunter.md](hunter.md): one
  `gh-post.mjs` call per Write.
- **Output:** skill `steward` [labels.md](../../steward/references/labels.md) §Hunt and survey output (batches of at
  most 3 members, `Files (OWNED):` naming every test that reads a changed name, the staging issue closed with its
  row ledger; the intake pause at 30 open batches). A batch that prescribes an exact fix is `ready` only once that fix
  turned a failing test green in a throwaway copy; otherwise say the fix is unproven (a row that was only read stays
  unproven too). Plan corrections go in the issue body, not a silent re-file. A change to how rivals drive gets its
  own batch, with field-spread, pit and yellow-flag tests in Done when, and no pace ruling before CI reports.
- **Report lines:** the brief's last line (`LEDGER_END`): at most 3 lines to the orchestrator (`brief.mjs send
  orchestrator`; the parent alias: SKILL.md §Report lines), the detail in the ledger comment.
- **No waits in this role** (retro R9 R2, #13401: 23 poll denials in 22 of 60 sessions): never `sleep`, `until`
  or a poll loop; run long reads in the background and end the turn, and the completion notification wakes you.
- **STOP AT:** post the ledger comment with what is verified so far (unverified rows marked so), then send the
  `LEDGER_END` lines and stop.

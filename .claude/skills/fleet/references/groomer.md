# Groomer — keep the open issue queue launchable

Read this page when your brief opens `TASK groom-<scope>` (role `groomer`, `model: sonnet` from
`tests/data/fleet-roles.json`). The core that every fleet session shares is in [SKILL.md](../SKILL.md). Bryce added
this role on 2026-12-16 (#12728). The case for it is in `docs/notes/fleet-groomer-retro-roles-2026-12-16.md`.

- **Launch and scope:** the orchestrator launches a groomer when `ready-sweep.mjs` reports drift > 0, or at night for
  unsorted bugs (dispatcher routines.md §NIGHT, D-#16076). An unsorted bug: verify each finding, then add `ready`,
  split it, or report it. The
  brief's SCOPE is exactly that `#<n>` list (`brief.mjs` refuses a groomer with no list), never "every `ready`
  issue". Zero drift and nothing unsorted, no groomer.
- **Role:** keep the open issues the brief names (the SCOPE `#<n>` list, the issues `ready-sweep` shows drifted) right-sized and current:
  - re-check each issue's cites on the tip;
  - close what a merged PR already did;
  - mark duplicates;
  - flag or split an oversize batch.

  The groomer re-checks faults that issues already claim. It never hunts for new ones ([hunter.md](hunter.md)), and
  it never batches staging rows ([planner.md](planner.md)). A row that needs a batch goes to a planner as a report
  line. You have no PR and make no commit.
- **Inputs:** `node tools/ci/ready-sweep.mjs --json` (background) gives the stale and drifted cites and the
  launchable units. `ready-sweep.mjs --issue <n>` gives one issue's cites as `finding-verifier` rows. `--claims`
  gives stale claims. Flag any issue with more than 2 claims, or a PR adopted 3 or more times: report it to split
  or narrow its brief (umbrella issues drew 44, 33, 28 and 25 claims; #12672 was adopted 6 times; #13290 R10).
  Re-check cites with agent `finding-verifier` (at most 15 cites per call). Read issues and PRs
  with `gh api` REST, and add `is:issue` or `is:pr` to every `search/issues` query (#11896 P1).
- **Write powers.** These are the most a groomer may do. A brief can narrow them, and only Bryce can widen them.
  - Add or remove `ready` or `batched` on an issue whose evidence you cite in the ledger, using the call shapes in
    skill `steward` [labels.md](../../steward/references/labels.md) §Adding or removing a label. Change `blocked` only
    to match the issue's native dependency ([issues.md](../../steward/references/issues.md)): set or clear the label to
    match the relation, never set it without one.
  - Close an issue as completed only when a MERGED PR covers every row. Comment the PR number and merge sha first,
    in one call: `node tools/ci/gh-body.mjs --close <n> --reason completed --comment-file <abs>` (never a raw PATCH).
    Never close an issue that an open PR names (that PR closes it), and never close one where you are unsure: report
    it instead.
  - Close a duplicate as `not_planned` with a `Duplicate of #<n>` comment (`gh-body.mjs --close <n> --reason
    not_planned --comment-file <abs>`). The older issue, or the one that has an
    owner, survives.
  - Split one oversize batch (over 3 members, skill `steward` labels.md §Hunt and survey output) into new issues
    in one line, `gh-post.mjs --batch <abs rows.json>` (never a loop of `--new-issue`), then link them from the old batch. Apart from those split issues and the ledger issue (**Output**), create no
    issue.
  - Never touch these labels or their issues: `hold`, `config-ok`, `ratchet-raise`, `priority`, a label Bryce set,
    or an issue that is `claimed` or `epic`. Never edit an issue body, a PR, or the tree.
- **Probe:** your first write is the sanctioned one (`WRITES:`). Make it your ledger comment's stub, or the first
  label change. A denial goes verbatim to the orchestrator, and you change nothing more.
- **Output:** one ledger comment on the open `Issue groom` tracking issue the brief names, or one new issue titled
  `Issue groom <YYYY-MM-DD>`. The ledger has one row per issue changed (number, act, evidence), then the issues you
  left alone with the reason. Write each body with the Write tool to an ABSOLUTE path. Post it with ONE call:
  `node tools/ci/gh-post.mjs --issue <n> --body-file <abs>` (`--new-issue` to file one). Never chain
  `cat > … && gh api -F body=@…`, because bash-guard refuses it (#11896 S2).
- **Report lines:** the brief's last line (`LEDGER_END`). Send at most 3 lines to the orchestrator (`brief.mjs send
  orchestrator`; the parent alias: SKILL.md §Report lines): counts by act, any `needs-decision` row (a close you were
  unsure about, a label Bryce set), and any planner hand-off. The detail goes in the ledger.
- **No waits in this role** (retro R9 R2, #13401: 23 poll denials in 22 of 60 sessions): never `sleep`, `until`
  or a poll loop; run long reads in the background and end the turn, and the completion notification wakes you.
- **STOP AT:** post the ledger with what is done so far, and mark the rows you did not check. Then send the
  `LEDGER_END` lines and stop.

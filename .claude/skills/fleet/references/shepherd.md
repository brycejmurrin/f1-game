# PR shepherd — retired (R10 C1)

Read when a brief, a board line or an old block still names a PR shepherd. The standing shepherd session
(`pr-shepherd`, tag `apex:task-pr-shepherd`, #10211, D-073) is **retired**: Bryce approved R10 row C1 at
2026-12-18 01:01Z (#13426). Four shepherd sessions spent $16.84 and made 0 ships. The value was the review, not the
ship, so review now happens at ship time. The orchestrator launches no shepherd, `brief.mjs` refuses a `pr-shepherd`
spec, and `child-health` raises no `SHEPHERD-NONE`.

## Where review lives now

- **The PR's own worker:** `ship-pr` refuses a PR whose diff touches `js/`, `css/`, `index.html` or `sw.js` unless
  the Hand-off has `review: REVIEW <sha7> blockers=0 …` for the current head (`reviewRefusal` in
  `tools/ci/ship-pr.mjs`). The worker runs agent `pr-reviewer` on the diff, then
  `ship-pr --pr <n> --review "blockers=0 nits=<n> agents=<k>"` (skill `steward` §Land 1). It can also pass that
  `--review` with `--apply --unsubscribed --handoff`.
- **An ownerless green draft:** the orchestrator spawns agent `shepherd-pass` inside its own turn
  (skill `dispatcher` §Session or subagent). The agent returns SHIP or NO-SHIP. On SHIP, the orchestrator re-owns
  the draft by the steward route (`references/lease.md`): it adopts it or launches `CONTINUE PR #<n>`.
- **A leftover shepherd session:** `child-health` reads it as `SHEPHERD-IDLE`. Archive it, and never wake or relaunch it.

## Bringing it back

Only on Bryce's word. The C1 row names the trigger: the no-adopt ruling (#13338) lifts, and ownerless green drafts reach
3 or more a day. Restore this page from git history (the commit before R10 C1) together with its `fleet-roles.json`
cap, and drop the `brief.mjs` refusal (`SHEPHERD_RETIRED`).

# A denied act → who does it instead

A hook or classifier denial is final for that act (skill `steward` §Lane 6); this table only names the sanctioned
route, so a refused worker hands the act to the right party in one step instead of re-wording it. Source: census
ledger C row 4 on #8046 (7 of 9 auto-mode denials on 2026-12-01 had a route here). The refusal message of a hook is
its own rule and wins over this table.

| Denied act | Who does it | How to ask, in one step |
|---|---|---|
| Tick or edit a Plan line on a PR body you do not own | its owner; else the orchestrator (a Plan tick is its reversible act, AGENTS.md §Coordination) | `send_message` to the owner, or to the orchestrator when the owner is gone: PR, item prefix, evidence |
| Tick a Plan line on your OWN PR (body PATCH denied) | the orchestrator | your `SHIP` / status message carries the line and its evidence; keep working |
| Open your own draft PR | the orchestrator | push the branch, then `send_message` the branch, head sha and the body file's path (no label: there is no PR yet) |
| Adoption comment on a PR (`adopts PR #<n>`) | yourself, through `gh-body.mjs --adopt --pr <n> --lease 4h` (pre-approved; a hand `gh api` adopts comment is what the classifier denies, retro #13082 C-R5); if `--adopt` itself is denied, the orchestrator | `send_message` the PR and the head sha you would adopt; do not push until the comment exists |
| Claim comment or `claimed` label on an issue | yourself, through `claim.mjs <n>` (pre-approved, one call); if it is denied, the orchestrator | `send_message` the issue and your owner id; edit nothing until the claim exists |
| `sync-pr.mjs --force-clean-behind` | nobody | do not sync: exit 4 means `needs-sync` reads `no`; push as is (§Red 5). A PR GitHub calls dirty while the local merge is clean reads `github-dirty` (criss-cross merge bases, #8412), which syncs with no force flag; a `no` with a criss-cross note means GitHub had not computed mergeability: re-run `needs-sync` |
| `ship-pr.mjs --apply` ("not a cloud session (CLAUDE_CODE_REMOTE_SESSION_ID unset)") | the lease owner, by hand | run `ship-pr --pr <n>` without `--apply`; on exit 0 make the two printed calls yourself; never retry `--apply` |
| Draft → ready flip, or adding `land`, when denied (you do both yourself once `ship-pr` passes, §Land 2-3) | the orchestrator (one act on a green released PR, §After land) | `SHIP` message: PR, head sha, the `ship-pr` pass line |
| A comment closing or superseding PRs you do not own | Bryce | `needs-decision` plus one comment listing them (§Lane 6) |
| `git push` of your own branch (refused or denied) | nobody re-pushes it another way | keep the work before anything else (#13184 D1: two units were reset away): post `git format-patch @{u}..` (no upstream: `origin/<deploy>..`) in a `<details>` comment on your PR (no PR: in the `send_message`), then report the denial; never `git reset --hard` or `checkout -B` the branch |
| Any act not listed | the orchestrator, or Bryce for a label or path he owns | facts only: the act, the denial text, the PR; never the same effect by another tool |

Record the denial as a choice in your PR (a Plan item struck with why, or **Not run**) so the next owner does not
retry it.

---
name: ship
description: "Use when the user types /ship: push the branch, open the draft PR, mark it ready or land it. Not for: a red PR → steward; picking tests → check-changes."
disable-model-invocation: true
---

# /ship — the user's verb for "push this and land it"

/ship is the user's consent to push, open or update the PR, and request `land`; the rest is AGENTS.md §Coordination.
Load skill `steward`, read the state once with `node tools/ci/session-status.mjs --summary --pr` (labels:
`node tools/ci/pr-line.mjs <n>`), then run the first row that matches:

| State | Run |
|---|---|
| 0 commits ahead, clean tree, no PR | nothing to ship: say so and stop |
| no PR for this branch | steward §Open |
| uncommitted or unpushed work | steward §Push |
| CI red, or the PR conflicting or dirty | steward §Red |
| CI on the PR head still running (`running (0 failed)` is not green) | nothing: wait for the wake |
| no `land` yet, CI on the PR head finished green | steward §Land |
| ready with `land` | report "land requested on #<n>" (skill `check`); nothing to do |

A push ends this turn (steward §Push: subscribe, `send_later`). §Land runs on the green-draft wake, never in the
same turn as the push: a ready flip cancels the draft run still in flight on that head (D-046).

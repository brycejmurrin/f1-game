# Bind Land and merge trains to the deploy destination

This implementation plan for [#9833](https://github.com/brycejmurrin/f1-game/issues/9833) reflects the code at `817ec64dc437ec12e884333d748ffef9331a14a1`. It covers the destination check for an unchanged PR head, from gate publication through merge and train cleanup.

## Current behavior

- [Land](../../.github/workflows/land.yml) selects open PRs with the deploy base ref in `resolve`. The `edited` event condition currently requires a body change, and the body screen considers only Plan and manifest changes. Post compares the measured and live deploy tips and rechecks the PR head, draft state, labels and CI, but leaves the destination unchecked.
- Arm reads a fresh PR and deploy tip before its queue checks. Its first `gh pr merge` uses `--match-head-commit`. The clean-status fallback already checks the base ref before the fallback merge, so the first call and fallback currently differ. The queue blocker also checks the base ref when considering whether a missing sibling merged outside its wrapper.
- [Merge train](../../tools/ci/merge-train.mjs) screens fresh candidates for the deploy ref and excludes forks. `trainRow` validates a car's head but credits `merged_at` without checking its destination. `trainDisposition` and `stackPlan` can retain an unchanged open car after a retarget. [Merge gate](../../tools/ci/merge-gate.mjs) derives its base from the live PR, so successful nested car rows alone do not prove the car still targets the wrapper's destination.

## Implementation sequence

Start after [#9834](https://github.com/brycejmurrin/f1-game/issues/9834) has released the shared Land files. Recheck the CI identity fields introduced by that work and confirm the live ownership window. Complete the destination slice before the Plan and eligibility recheck in [#9702](https://github.com/brycejmurrin/f1-game/issues/9702). The protected implementation needs attended review and Bryce's own `config-ok` on its final head.

1. Carry the intended base repository, base ref and measured tip with the trusted PR/head verdict. The expected repository and deploy ref come from the trusted workflow, and post continues to require agreement on the tip between trusted and untrusted legs. Validate the current PR against the intended repository and ref just before publishing success. Keep moved-tip retry behavior for a PR that still targets deploy.
2. Apply one destination predicate to the primary arm, clean-status fallback and base-modified retry paths. Reuse existing PR reads where fresh enough. Place the final destination read after queue checks if those checks introduce a delay before mutation. Treat missing identity or unreadable current state as a stop through the existing defer/error route. Preserve the existing pause, hold, head, gate provenance and queue checks. GitHub's head-match argument pins the head only, so a retarget racing the final read is a residual window.
3. When GitHub delivers an `edited` event with a base change, route it to eligibility invalidation ahead of the body-only screen. Preserve the deploy branch event filter and cosmetic body screening. A retarget away from deploy can be filtered at delivery, so correctness depends on the live destination checks. Avoid disarming an unrelated auto-merge on another branch.
4. Reuse the expected destination predicate for fresh train admission, rechecking live manifest rows, classifying open and closed cars, and retaining a speculative stack. A readable off-destination car makes the wrapper stale and leaves valid siblings eligible for refolding without red attribution. An unreadable car waits under existing behavior. Count a car as already landed on deploy only with the right destination and exact head; use the existing ancestry check where the caller needs proof that the landed commit is in the current deploy tip.

## Verification

Extend the production-Bash fixtures in [merge-gate tests](../../tests/unit/merge-gate.test.mjs). Assert that a same-head retarget before post publishes no success and a retarget after post makes no merge call. Cover retarget during queue checks and before the clean-status fallback, plus missing and mismatched destination identity. Retain a stable deploy control that makes one head-pinned primary call, the clean-status fallback control, the hold and tip-move controls, and the cosmetic body-edit control. Exercise a base-change event with no body change through the resolve fixture.

Extend the [merge-train tests](../../tests/unit/merge-train.test.mjs) for an unchanged car retargeted after boarding and a car merged elsewhere. Assert that the wrapper is stale, healthy siblings can refold, and the disposition does not charge those siblings with a red. Keep controls for an exact-head car merged into deploy, a valid open car, and an unreadable car.

Run the two named Node suites, the repo workflow validation and the selected CI checks for the final protected diff. The draft plan carries no execution claim for those implementation regressions.

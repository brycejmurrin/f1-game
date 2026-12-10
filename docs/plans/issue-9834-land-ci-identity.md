# Bind Land CI evidence to the intended pull request

This plan covers [#9834](https://github.com/brycejmurrin/f1-game/issues/9834). Source checked at deploy commit `817ec64dc437ec12e884333d748ffef9331a14a1`.

## Current behavior

- [Merge gate](../../tools/ci/merge-gate.mjs) reads the PR and its head in `evaluate`, then calls `ciSuitesFor` with that SHA and the head ref. `prCiRun` accepts any `pull_request` event among the returned workflow runs. `ciVerdict` selects the newest Actions `CI` check from the admitted suites.
- `ciCredit` uses the same suite selection on each prior SHA inspected for D-045 clean-sync credit. The eligibility check is therefore needed on each SHA the gate evaluates.
- [Land post](../../.github/workflows/land.yml) re-reads the PR before publishing a successful gate. Its `ci_now` shell function repeats the event-and-suite filter on the current or credited SHA. The early gate and final publication check need the same evidence rules.
- [Ready gate](../../tools/ci/ready-gate.mjs) already binds Structural guards to the PR and destination through `pullKey` and `scopedGuards`, from [#10016](https://github.com/brycejmurrin/f1-game/pull/10016). It checks the exact SHA, run and suite IDs, the check's Actions identity and details URL, and the current attempt's job IDs for reruns. Its ordinary path requires a singleton PR association.

## Implementation

1. Pass a trusted PR identity and the SHA being evaluated into Land's CI evidence reader. Apply the Ready gate identity contract for PR number, head repository ID and ref, and base repository ID and ref. Match the association's SHA to the evaluated SHA so D-045 can attest the old head while preserving the current PR's identity. Check the workflow path, Actions app, run, suite and attempt before assessing the terminal `CI` check.
2. Keep explicit and omitted association handling distinct. Use a complete matching association on the normal path. For an omitted association, look for independent provider evidence tying that exact run or suite to a unique matching PR, repositories, refs and evaluated SHA. Treat ambiguous, unreadable or incomplete evidence as pending or an API error under the existing gate conventions. An explicitly conflicting association is ineligible for fallback. Keep the normal path on existing reads where possible and measure any extra calls on the omitted-association path.
3. Preserve the existing `bot/*` exception for a dispatch on the intended bot's own head ref. Require the verified head repository, ref and SHA and the same check provenance. Retain retry-history rejection and D-061's train-only result for deferred browser legs. An applicable current red still blocks D-045 credit. A valid prior receipt stays eligible only through the existing clean-sync proof and re-test.
4. Share identity and check selection with Land post so the published verdict comes from a fresh read of the same subject. The post job currently has no checkout. Any shared executable reader must come from the trusted workflow revision, with a read-only interface and the existing post-phase time and permission budget. Use the existing extracted post-shell fixtures to pin parity. Leave broader destination invalidation, arm-time checks and Plan rechecks to their sequenced issues.

## Acceptance and order

- Extend [merge-gate fixtures](../../tests/unit/merge-gate.test.mjs) for a matching completed suite, a foreign suite alone, a foreign success alongside an applicable red, a same-ref fork and a different base. Verify that an omitted association passes with unique corroboration and waits with ambiguous, incomplete or missing evidence.
- Cover the current attempt, rejected earlier-red retry history, the named bot dispatch and a non-bot dispatch control. Exercise D-045 credit from valid and invalid historical receipts and preserve D-061 car-only handling.
- Review finding (accepted on 8053a9c9ed): while the newest applicable result on the evaluated SHA is pending (a newer run or a re-run attempt), the newest completed applicable result stands in when it is red (`failure`, `timed_out`, `startup_failure`), so the row fails and D-045 credit is never asked. A cancel, a green or another PR's red leaves the row pending.
- Exercise the production post path for matching, pending, red and unreadable evidence on both current and credited SHAs. Assert that ineligible evidence produces neither a successful gate status nor an arm candidate. Check existing quota and time-limit behavior on the added read path.
- At implementation time, run the focused merge-gate and Ready gate tests and the workflow checks routed by the repo. Review the exact diff through the attended protected lane. Bryce's `config-ok` on the final implementation head is required for landing.
- Recheck the deploy tip and current Land ownership before edits. Take #9834 first, then [#9833](https://github.com/brycejmurrin/f1-game/issues/9833), then [#9702](https://github.com/brycejmurrin/f1-game/issues/9702). Each slice gets its own ownership window and starts from the preceding landed result.

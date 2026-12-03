# Track-switch growth policy: the Metal GC sawtooth (2026-12-03)

Summary: `sustainedGrowthMB` excuses a two-state alternation (same-parity growth under half the bound) and still fails every leak without a heap drop; bound stays 10 MB

Kind: decision record · Re-measure-by: 2027-03-01

Issue #7464 row B: the exit of the `track-switch-memory.spec.js` flaky-quarantine row.

## The reds

Both Metal reds (macos-latest, `usedJSHeapSize` after forced GC, visits 1..5) alternate between two retained states:

| run | circuit | heap MB | warmed intervals | median | same-parity MB a pick |
|---|---|---|---|---|---|
| PR #7007 `20197e3f`, run 45881964604 | monaco | 131.7 / 133.4 / 151.3 / 134.7 / 152.1 | +17.9 / -16.6 / +17.4 | 17.4 | 0.65 |
| PR #7480 `5d120c54`, run 46109757702 | monza | 122.1 / 126.0 / 151.9 / 127.6 / 154.5 | +25.9 / -24.3 / +26.9 | 25.9 | 1.3 |

A median of three intervals reads two-up-one-down as growth. The low state and the high state each stayed flat.

## The policy (tools/lib/mem-census.mjs)

- `sameParityMB`: the larger of `(heaps[i] - heaps[i-2]) / 2` over the warmed series (visits two picks apart).
- `sawtooth`: `sameParityMB <= boundMB / 2`.
- `growthMB` (the spec's verdict): the median, except on a sawtooth, where it is `sameParityMB`.

`GROWTH_MB` stays 10. The excuse can only clear a series with a heap drop: with two of three warmed intervals over
the bound and none negative, one two-pick sum is over the bound, so `sameParityMB > 5`. The unit test checks that
exhaustively on a 1.5 MB grid. Still failing (pinned in `tests/unit/mem-census-growth.test.mjs`): ~17 MB a pick
(the #773 / Metal leak class), that leak riding on the sawtooth, 11 MB a pick on the sawtooth, the sawtooth plus
6 MB a pick (stricter than the bound: a mixed signal fails), 22 MB every other pick, and 10.5 MB every other pick.
Every pre-existing pin (warm-up steps pass, #773 and the 2026-10-04 leaks fail) is unchanged.

Limits: the recorded sawtooth parity drift is at most 1.3 MB a pick against a 5 MB excuse; a Metal sawtooth whose
classes drift over 5 MB a pick would fail again, and should.

## Exit

Three cold CI passes of the spec without retry, then remove the quarantine row (not before). Row A (the iPhone
reading) stays parked on #7149.

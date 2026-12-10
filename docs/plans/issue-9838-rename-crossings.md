# Keep rename sources in Land crossing re-tests

Plan for [#9838](https://github.com/brycejmurrin/f1-game/issues/9838), checked against deploy commit `817ec64dc437ec12e884333d748ffef9331a14a1`.

## Current behavior

`newerTipPaths` reads two sets for the trusted re-test. It unions each newer
first-parent tip delta, then reads the PR delta from the merge base to the
tested head. Both reads use `git diff --name-only`. When Git detects a rename,
the old path drops out before `retestSelect` routes each side and intersects
their selected unit tests. Moving a file out of `js/track/` can therefore lose
track coverage even when both sides touch that subsystem. [Merge gate](../../tools/ci/merge-gate.mjs)

`broadAlone` and `retestBudget` read the fold from its base to the candidate
tree, while `screenTipSide` reads the preceding train from its manifest base
to its head. They have the same destination-only reads. The screen and the
trusted gate already share the selector and timing model through `retestBound`.
They need complete path sets to apply that model consistently. [Merge train](../../tools/ci/merge-train.mjs)

A disposable Git history on this checkout renamed `spline.js` on the tip and
`space.js` on the PR from `js/track/core/` into an archive directory in the
fixture's `docs/` tree. The current `newerTipPaths` returned only the
documentation paths. The existing NUL reader
returned both endpoints for each side. With the production `retestSelect`,
those two inputs planned 11 and 140 unit files respectively. The latter
included `track-build-grids`, `track-fixes`, and `track-foundation`, all absent
from the former. The counts describe the fixture's selection on this base.

## Implementation sequence

1. Reuse `changedPaths` from the existing path reader with the injected Git
   adapters. Preserve their working directories, timeouts and useful stderr.
   Read raw NUL-delimited output without trimming or splitting path text on
   newlines. Use the `firstParentChanges` precedent of `--no-renames` for these
   tree comparisons. A move then yields deletion and addition records and
   the reader retains both endpoints without requiring blob similarity checks
   in a partial clone. [Changed files](../../tools/lib/changed-files.mjs)
2. Apply the reader to the two `newerTipPaths` deltas and the three train
   breadth reads together. Keep the union of first-parent commits selected by
   the timestamp and recorded CI base, the credited-head fallback, the
   same-merge-tree fast path, and the selector's intersection rules. Keep
   `screenFold`'s ratchet path filtering and red-bisect attribution outside
   this change.
3. Preserve failure handling at each caller. An unreadable required delta
   refuses the trusted re-test. An unreadable stacked tip side stays `null`,
   preserving the strict estimate. An unreadable fold or estimate stays
   unclassified in the screen so the trusted gate still measures it. Keep
   existing lead-car and known stacked-train billing behavior. A measured
   increase beyond the cap goes through the existing breadth verdict.

## Verification for the implementation

- Add a real temporary Git history to the gate tests and exercise a rename
  on each side independently, with an ordinary watched-path edit opposite
  it. Assert the old and new paths and the expected track tests on the
  resulting intersection. Keep ordinary modifications, no crossing, and
  same-tree credit as controls. Assert a Git read failure refuses the gate.
  [Gate tests](../../tests/unit/merge-gate.test.mjs)
- Put a rename through a real candidate fold and a stacked tip in the train
  tests. Assert that all three train readers retain both names and that a
  known empty delta differs from an unreadable delta. Include a path with
  spaces or a newline to pin the NUL format. Compare selected files and the
  timing result from `retestBound` and the gate on the same effective inputs,
  then verify the screen's existing stacked-train billing and defer rules
  separately. Cross the limit with a controlled estimate so the test never
  depends on those fixture file counts or runner speed.
  [Train tests](../../tests/unit/merge-train.test.mjs)
- Run the two focused suites and the repository's changed-path floor. Use
  draft CI for the implementation head and verify that the gate and train
  retain the same outcome on equivalent routed inputs.
  [Verification guide](../VERIFICATION.md)

The implementation touches protected gate and train files. Recheck source and
active ownership of those paths, then take an attended editing window without
overlapping the other Land slices. Bryce's `config-ok` applies to the final
implementation head. PR #10117 implements this plan and closes #9838 when it merges.

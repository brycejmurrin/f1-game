# Share the circuit mastery retention cap

[Issue #9769](https://github.com/brycejmurrin/f1-game/issues/9769) tracks making `MasteryStore` the owner of the 63-entry limit used by native mastery and Progress Backup. This plan is based on deploy commit `817ec64dc437ec12e884333d748ffef9331a14a1`.

## Behavior to preserve

- Native [`MasteryStore`](../../js/race/mastery-store.js) normalizes entries before taking the last `KEEP`. `bank` moves the recorded key to the tail and keeps at most 63 entries on disk.
- [`ProgressBackup`](../../js/ui/progress-backup.js) uses `normalizeMasteryEntries` on each device's data independently. Legacy tune classes that resolve to the same key keep the lowest best and sum completed counts, capped at 9,999. Across devices, import keeps the lowest best and the higher completed count, capped at 9,999.
- Progress Backup preserves map order. Updating an existing key leaves it in place, and new keys append in incoming order. The import slices the tail only when writing a changed merge or retrying a pending write. Export can therefore carry a valid legacy bag with 64 rows. Substituting native `entries` or `bank` would change trimming or ordering.
- Keep `circuitMastery` version 1 and preserve validation, write accounting, and idempotence. `MasteryStore` already loads eagerly, and the [`manifest`](../../tools/manifest.cjs) keeps Progress Backup in the lazy settings bundle. Leave access to the cap at the import write site so module initialization, onboarding-only import, and early rejection do not acquire a dependency on it.

## Implementation sequence

1. Recheck [PR #9924](https://github.com/brycejmurrin/f1-game/pull/9924) before taking the carve. At observed head `1f09ee8b2d7f`, it adds LEARN medals in both `js/ui/progress-backup.js` and `tests/unit/progress-backup.test.mjs`. Wait until that patch lands or releases these paths, then pull the deploy tip and keep its behavior and regression coverage. The carve also requires the owner selection and quiet-queue checks in [Gardener](../../.claude/skills/gardener/SKILL.md#carve--a-workers-pr-only-for-an-item-bryce-picked).
2. Commit characterization tests on the existing implementation. Extend [`progress-backup.test.mjs`](../../tests/unit/progress-backup.test.mjs) with an import onto stored `k0` through `k62`, updating `k2` and adding `k63`. Assert the complete retained sequence `k1` through `k63` and the exact updated values, then confirm importing the same bag reports a skip. Keep a separate 64-row export fixture and a legacy alias fixture that distinguishes within-device sum from across-device max. Check onboarding and malformed input without a `MasteryStore` binding. Exercise a refused write and identical retry so the existing pending-write branch still persists the trimmed bag and reports the actual durability.
3. Export `KEEP` through the existing frozen `MasteryStore` object. In Progress Backup, replace the cap at the existing `circuitMastery` write with `MasteryStore.KEEP` and remove the local `MASTERY_MAX`. Keep both modules' current load placement and leave the remaining merge logic intact.
4. Run the characterization unchanged on the carve, plus `node --test tests/unit/progress-backup.test.mjs tests/unit/hunt-sim-mastery-keep.test.mjs`. Confirm exactly one added API member, no new eager script, and measure the source and staged-byte changes on the implementation base. Route the source diff with `node tools/ci/pick-tests.mjs`, run the local floor, and record the selected checks in the implementation PR.

## Planning evidence

The focused Node suites passed all 11 tests on the pinned deploy commit. A separate Node VM probe loaded the real mastery and backup modules with an in-memory store. It verified 64-row export, the exact ordered 63-row import, repeat-import skip, legacy-alias min/max behavior, and onboarding and malformed-input controls with mastery absent. The later implementation needs to run those assertions through the existing real-`GameStore` fixture after reconciling #9924.

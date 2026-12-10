# Classify authored test runner policy

Implementation plan for [#9840](https://github.com/brycejmurrin/f1-game/issues/9840). Source checked at `817ec64dc437ec12e884333d748ffef9331a14a1`.

## Current behavior

The trusted `evaluate` config row in [merge-gate.mjs](../../tools/ci/merge-gate.mjs) calls `generatedPkgCheck` only when GitHub lists an unrenamed `package.json` change. `configFiles` does not classify `tests/groups.json` on its own. The package generator emits stable wrappers for named groups. [run-group.mjs](../../tools/ci/run-group.mjs) and [run-node-group.mjs](../../tools/ci/run-node-group.mjs) use the current group flags and isolation roster at execution time.

An in-memory change from `--test-concurrency=1` to `--test-concurrency=2` for `test:node-slow` changed `nodeGroupPhases` output on the pinned source. The actual `renderPkg` returned byte-identical package text. `generatedPkgVerdict` flagged the metadata difference, while the standalone path classifier found zero config paths and approved the config row without a label. This verifies the classification gap at the pinned source.

## Implementation

1. In the trusted config evaluation, recognize `tests/groups.json` from the full changed path list, including either side of a rename. Read the authored file at the PR head and its own compare merge base, even when the file list contains no `package.json` row. Use that same compare and group receipt for package regeneration when both paths change. An unreadable comparison or missing, malformed or unexpected policy data must leave the config row waiting for evidence.
2. Project the runtime policy from group names, kinds, ordered flags, command strings, union definitions and the shared `isolatedFiles` roster. Use deterministic representations for map keys and policy entries whose order has no effect. Keep ordinary test-file registration and movement, including derived union `files` and `toolingFast` file entries, outside the projection. Treat added and removed group definitions as policy changes. Preserve the existing byte-for-byte package regeneration and checked script restrictions for the `package.json` exemption.
3. Feed a policy delta into the existing **routine** `config-ok` verdict and include the affected policy fields in the gate evidence. Keep protected-path precedence and existing label actor, veto and timing checks. For an older approval, compare the PR-owned policy delta at the label-time head with the delta at the current head, using each head's own merge base. Compare changes by group and field so unrelated base edits and membership-only pushes preserve approval. A policy change after approval requires a fresh grant. A historical read error remains pending. Keep this projection in the approved-diff comparison even when the current head no longer has a policy delta, so removing a previously approved policy edit cannot silently preserve a grant for a mixed config PR.

## Verification and landing

Extend the provider-shaped fixtures in [merge-gate.test.mjs](../../tests/unit/merge-gate.test.mjs). Assert the exact config row for a groups-only runtime change with unchanged wrapper bytes, absent approval, valid routine approval and a later policy edit. Include a label-time head with a mixed config diff, membership-only registration and a clean sync with a nonoverlapping base-policy edit. Cover flag order, group kinds and commands, group add/remove, union and isolation changes, missing historical evidence, and normal generated-package changes alongside real package edits. Keep the existing protected-approval and rename controls.

Start with `node --test tests/unit/merge-gate.test.mjs` and then run the repository's changed tooling floor and exact-head CI for the implementation. Before editing, confirm the attended ownership window for the gate code with the owners of [#9834](https://github.com/brycejmurrin/f1-game/issues/9834), [#9833](https://github.com/brycejmurrin/f1-game/issues/9833) and [#9838](https://github.com/brycejmurrin/f1-game/issues/9838). Scope the implementation PR to the protected gate and its tests. Bryce's own `config-ok` on the implementation PR is required for landing.

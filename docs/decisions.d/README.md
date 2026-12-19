# Decision ledger fragments

One file per PR: `docs/decisions.d/<pr-number-or-slug>.md`. Never append rows to
`docs/DECISIONS.md` in a PR — the fold step writes the ledger, so parallel PRs do not
touch the same file.

Each fragment holds one or more table rows in the same seven-column shape as the
ledger (one row per line):

```
| D-001 | 2026-01-01 | "words" | scope | via | related files | superseded by |
```

Check: `node tools/ci/decisions-fold.mjs --check` (prototype; wire into `gen:check`
when this lands).

Fold: run `node tools/ci/decisions-fold.mjs --fold` on the deploy tip (merge train
or a dedicated workflow, mirroring `tools/gen/gen-changelog.mjs --fold`).

Ids must be the next free `D-NNN` on your branch base, unique across open fragments.
The fold rejects a fragment whose id is already in the committed ledger.
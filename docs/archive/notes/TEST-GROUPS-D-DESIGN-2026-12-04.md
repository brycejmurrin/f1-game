# `tests/groups.d/` — per-test fragment design

Kind: design · Re-measure-by: 2027-03-04

**Status:** design only (no `tests/groups.d/` on the tree yet).  
**Authority:** #7492 decision D6 **A** (design first), phase P14; #7918 member m11 step 1.  
**Tip verified:** `d59924e64af3f9c01faa7ec440a90024c3c964f6` (2026-12-04).

## Why

`tests/groups.json` is the single definition of every `test:*` group, the `toolingFast` edit-loop list, and the inputs to `tools/gen/gen-test-groups.mjs` (#5427 stable wrapper lines). On the deploy-tip audit in #7492 it was ~3,069 lines and appeared in **95 of 164** merges — the largest routine conflict surface in the repo. `merge-hygiene.mjs` sorts lists so independent **adds** usually land on different lines (`tools/check/merge-hygiene.mjs:10-15`, `:99-104`), but many PRs still touch the same file, and any edit outside “add or move a file path” widens the local floor to the full suite (`tools/ci/tooling-fast-select.mjs:464-503`, `:857-860`).

D6 **A** chose the same pattern as `tests/data/ratchets.d/` and `docs/changelog.d/`: **small append-only fragments** that merge cleanly while a shared registry remains authoritative during transition.

## Today’s shape (verified on tip)

| Piece | Role | Where |
| --- | --- | --- |
| Registry | One JSON file: header `//` doc, `toolingFast` (paths + `//` notes), `groups` (each `test:*` name → `kind`, optional `files` / `flags` / `union` / `cmd`), optional `isolatedFiles` | `tests/groups.json:1-10`, `:1895+`, `:3365-3370` |
| Loader | `loadGroups(file)` → `JSON.parse` of that path | `tools/gen/gen-test-groups.mjs:41-43` |
| Union groups | `resolveUnions(doc)` derives `files` for groups with `"union": [...]`; one level only | `tools/gen/gen-test-groups.mjs:48-75` |
| Generator write path | Read groups text → `renderGroupsJson` (union derivation) → `renderPkg` → may rewrite **both** `tests/groups.json` and `package.json` | `tools/gen/gen-test-groups.mjs:219-226` |
| Runtime readers | `groupFiles`, `groupDef`, `expandScript`, `loadGroups()` imported at module load for tooling-fast | `tools/gen/gen-test-groups.mjs:126-181`; `tools/ci/tooling-fast.mjs:68`; `tools/ci/lib/node-floor.mjs:13`, `:37-40` |
| Hygiene | `normalizeGroups` / `renderGroups` — sorted group keys, sorted `files`/`flags`, `toolingFast` blocks sorted by path with notes glued to the next path | `tools/check/merge-hygiene.mjs:76-97`, `:99-135`, `:144-147` |
| Floor narrowing | `groupsMembershipDelta` — a `tests/groups.json` diff is **benign** only when the stripped document is unchanged and every path is only added or moved between lists (never removed from all lists) | `tools/ci/tooling-fast-select.mjs:464-503` |
| Guards | Generated drift: `gen-test-groups.mjs --check`; taxonomy: `tests/unit/test-groups.test.mjs`; union + command rendering: `tests/unit/test-groups-generated.test.mjs:26-44` | — |

There is **no** `tests/groups.d` directory on the tip (`ls` fails). `git grep 'tests/groups.d'` returns no matches.

### Prior art in-repo

| Pattern | Fragment | Merge into | Fold |
| --- | --- | --- | --- |
| Ratchets | `tests/data/ratchets.d/<branch-slug>.json` deltas | `applyFragments(loadBase(), readFragments())` → effective ceilings | `ratchets.mjs --fold` writes absolutes into `tests/data/ratchets.json`, deletes fragments (`tools/check/ratchets.mjs:522-533`, `:544-585`) |
| Changelog | `docs/changelog.d/<slug>.md` lines | `CHANGELOG.md` generator | fragments stay; ledger is append-only |

Ratchet fragments are **per-branch** (one writer per PR). Changelog fragments are **per-PR topic**. Group membership is **per test file path** — the natural conflict unit is “this PR adds `tests/unit/new-thing.test.mjs`”, not “this branch re-sorted `test:guards`”.

## Design: one fragment per test path

### Directory and naming

- **Directory:** `tests/groups.d/` (tracked; no generated output inside).
- **Filename:** stable encoding of the repo-relative path, e.g. `tests/unit/foo.test.mjs` → `tests-unit-foo.test.mjs.json` (slashes → `-`, keep dots; only characters safe on all platforms). The fragment **must** repeat the canonical `path` field; the name is for humans and `readdir` order, not the sole key.
- **Uniqueness:** at most one fragment per `path`. Duplicate paths across fragments are a hard error at merge time (like duplicate object keys).

### Fragment JSON (v1)

```json
{
  "v": 1,
  "path": "tests/unit/example.test.mjs",
  "toolingFast": true,
  "groups": ["test:guards"],
  "toolingFastNotes": [
    "// Optional: lines that merge-hygiene would glue before this path in toolingFast."
  ]
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `v` | yes | Schema version; only `1` for now. |
| `path` | yes | Repo-relative file path (forward slashes). Must exist on disk when the fragment is merged (same spirit as `test-groups-generated.test.mjs:62-70`). |
| `toolingFast` | no (default false) | If true, include `path` in the merged `toolingFast` list (notes before path when `toolingFastNotes` present). |
| `groups` | yes (min 1) | Sorted unique `test:*` group names whose `files` arrays should include `path`. Supports the m11 step-2 invariant: **each `tests/unit/*.test.mjs` appears in exactly one group’s `files`** (browser specs and globs are out of scope for that test). |
| `toolingFastNotes` | no | Only when `toolingFast` is true; each string must start with `//`. |

**Out of scope for v1 fragments:** `kind`, `flags`, `union`, `cmd`, top-level `//` doc, `isolatedFiles`, browser globs, and moving a group definition. Those stay in base `tests/groups.json` until a later phase.

**Command groups** (`kind: "command"`, e.g. `test:tooling-fast` at `tests/groups.json:3272-3274`) and **empty browser discovery groups** (`test` at `:1896-1898`) remain base-only.

### Merge algorithm (effective groups document)

Pure function `mergeGroupFragments(baseDoc, fragments)` (to live beside `loadGroups` in `tools/gen/gen-test-groups.mjs`):

1. Start from `baseDoc` (parsed `tests/groups.json`).
2. For each fragment (sorted by `path` for determinism):
   - Validate `v`, `path`, `groups` ⊆ keys of `baseDoc.groups`, each target group has a `files` array (or is `node`/`browser` with files).
   - If `path` already appears in any list from an **earlier** fragment or from base, throw (duplicate).
3. For each fragment, **append** `path` to each named group’s `files` (set semantics, then sort).
4. If `toolingFast`, insert `toolingFastNotes` (if any) then `path` into `toolingFast` using the same block model as `sortToolingFast` (`tools/check/merge-hygiene.mjs:76-88`).
5. Run `resolveUnions(baseDoc)` on the result (`tools/gen/gen-test-groups.mjs:53-75`).
6. Optionally run `normalizeGroups` for stable text (`tools/check/merge-hygiene.mjs:99-125`) before compare/write.

**`loadGroups()` after implementation:** read base JSON + all `tests/groups.d/*.json` → `mergeGroupFragments` → return merged doc. **No** fragment merge on `--check` writes to base `tests/groups.json` unless a dedicated `--fold` mode copies merged lists back (see migration).

Callers that matter today (all ultimately use `loadGroups` / `groupFiles`):

- `tools/gen/gen-test-groups.mjs` (`main`, `groupFiles`, `--files` for ci.yml path filters)
- `tools/ci/tooling-fast.mjs` / `tools/ci/lib/node-floor.mjs` (`TOOLING_FAST_FILES`)
- `tools/ci/run-group.mjs` (`groupDef`, `tools/ci/run-group.mjs:28-40`)
- `tools/ci/guards-verdict.mjs` (test:guards list from groups)
- `tools/ci/tooling-fast-select.mjs` (`groupsMembershipDelta` must gain a fragment-aware path)

### Generator (`gen-test-groups.mjs`)

| Mode | Behaviour |
| --- | --- |
| Default write | Unchanged outputs: derived union rows in `tests/groups.json` only when base still holds inline `files`; **fragments are never deleted or rewritten** by the generator. |
| `--check` | Merged doc must produce the same `package.json` scripts as today; optionally verify base `tests/groups.json` union derivation only (no requirement that base lists equal merged lists during transition). |
| `--fold` (future) | Copy merged `toolingFast` + all group `files` into base `tests/groups.json`, delete migrated fragment files — batched, human-triggered (like `ratchets.mjs --fold`). |

`renderPkg` / `commandFor` / wrapper lines stay as today (`tools/gen/gen-test-groups.mjs:101-111`, `:185-200`).

### Hygiene and ratchets

- **`merge-hygiene.mjs`:** During transition, run `normalizeGroups` on the **merged** document for `--check` / `--fix`, or check each fragment’s internal sort and the base file separately. Prefer **merged** check so CI sees the same shape runners see. After `--fix` on merged output, do **not** write fragments — only base fields hygiene already owns (`//`, group keys, flags). Fragment authors run fix locally or a dedicated `node tools/gen/gen-test-groups.mjs --normalize-fragments` (future).
- **Ratchets:** No change to `tests/data/ratchets.json` from group fragments. A future optional tree metric “fragment count” would be shrink-only, mirroring `blanketOnlyRoutes` (`tools/check/ratchets.mjs:66-72`).

### Append-only rule (transition)

While open PRs still edit `tests/groups.json` (#7918 m11; D-033 parallel edits allowed):

1. **Existing file:** PRs may only make **benign** edits per `groupsMembershipDelta` (add/move path entries; no group key renames, no flag edits, no note-only churn in toolingFast).
2. **New unit test:** add **`tests/groups.d/<slug>.json` only** — do not also append the same path into base `tests/groups.json`. The merge step adds it to effective lists.
3. **Dual registration:** forbidden — merge must error if the same `path` is in base lists and in a fragment.
4. **Removal / rename:** requires a follow-up PR that edits base (or a fragment delete + base edit) with floor widened intentionally; not part of v1 fragment workflow.

Enforcement ladder: (a) documented in AGENTS.md / TESTING.md; (b) m11 step-2 unit test (one group per unit file); (c) merge-time duplicate detection; (d) optional pre-commit grep refusing new paths in `tests/groups.json` diff.

## Migration plan

1. **Land the one-group-per-unit-test test** (`tests/unit/test-groups-membership.test.mjs` or extend `test-groups.test.mjs`): every `tests/unit/*.test.mjs` on disk appears in **exactly one** `groups[*].files` array in the **merged** effective document; report orphans and duplicates with sorted lists. This may fail until duplicates are cleaned — fix in a dedicated PR before fragments.
2. **Ship this design note** (no code).
3. **Implement merge in `tools/gen/gen-test-groups.mjs`** (`loadGroups` + `mergeGroupFragments`), wired through existing exports; extend `gen-test-groups.mjs --check`. **PROTECTED:** touches `tools/gen/` and CI readers — needs `config-ok` / orchestrator label per `CONFIG_PATH`.
4. **Add empty `tests/groups.d/.gitkeep` or README** and generator tests with fixture fragments (mirror `tests/unit/test-groups-generated.test.mjs` style).
5. **Dual-write window:** new tests use fragments only; optional bot/audit lists paths still only in base for batch migration.
6. **Migrate batches:** move toolingFast + group memberships from base into fragments (one PR per slice, append-only deletes from base only after fragment lands).
7. **`--fold` / base slimming:** when fragment coverage is complete, collapse inline `files` / toolingFast paths from base; base retains `groups` metadata, unions, commands, header `//`.
8. **Tighten guards:** `groupsMembershipDelta` and pre-commit reject new path lines in `tests/groups.json`; `merge-hygiene` documents fragment sort rules.

Step 1 is the first **code** step after this note, per P14 and #7918.

## Open risks

| Risk | Mitigation |
| --- | --- |
| **m11 step-2 test reds** on existing duplicate or orphan unit paths | Run test on tip before implementation PR; fix taxonomy in a small PR first |
| **Union derived `files`** overwritten by merge order | Merge appends only to **non-union** groups; union members stay authoritative (`resolveUnions` after merge) |
| **`toolingFast` note blocks** split across base + fragments | v1: notes for a path live in that path’s fragment; base keeps legacy notes until migrated |
| **Browser globs** (`tests/specs/*.spec.js` in group files) | v1 fragments are single paths; globs stay in base. Spec partition tests remain in `test-groups.test.mjs:89-117` |
| **`groupsMembershipDelta` blind to fragments** | Widen `--changed` when `tests/groups.d/` changes; treat new fragment as benign narrow (like added path) |
| **`gen-test-groups` rewriting base `tests/groups.json`** on union derive | Still true (`gen-test-groups.mjs:223-226`); fragments do not stop union derivation touching base — coordinate edits or limit derivation writes to union groups only |
| **PROTECTED `tools/ci/`** | Pick-tests / tooling-fast-select changes need orchestrator `config-ok` (same as #7492 P10) |
| **Fold / migration churn** | Batch migrations; never hand-edit generated `package.json`; always `node tools/gen/gen-test-groups.mjs` after hygiene |
| **Parallel PR adding same new test** | Same as today’s duplicate path in groups.json; one PR wins, other rebases fragment filename conflict |

## References

- #7492 — D6, P14 (design note → one-group test → fragments)
- #7918 — m11 (this note is step 1 only; m5b, m6*, m12, m13 stay open on the batch issue)
- `docs/notes/DEPLOY-TIME-GEN-2026-10-28.md` — stage 4 runner reads groups at runtime (already true for wrappers)
- `docs/notes/CONCURRENT-PRS-CI-HYGIENE-2026-09-30.md` — merge-hygiene workflow for `tests/groups.json`
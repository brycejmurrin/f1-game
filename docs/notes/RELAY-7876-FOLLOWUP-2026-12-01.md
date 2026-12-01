# batch: careerSetup.* travels in the career file, re-keyed on import, covered by restore points (#7338 D export half, split from #7876)

Kind: design

Split from batch #7876 (member 2) at the orchestrator's 400-line line. #7876 moved the registry row only
(`careerSetup.*` is `section: "career"` in `js/core/save-schema-registry.js`); this batch moves the sheets out
of the GARAGE file and into the career file and the career undo. Cites are on deploy tip `17ffe6e2`.

## Members

### 1. The career file carries each slot's sheets
- `js/ui/settings-export-body.js:591` `collectCareer()` writes only `career.<f>.<i>` and `careerSlot`;
  `js/ui/settings-export.js:633` `isCareerKey()` admits only those, so `applyCareer()` (`settings-export-body.js:659`, the
  `CAREER_SLOT_RE.exec` at `:676`) skips any other key.
- `js/career/career-backup.js:121` `collectSlots()` builds `{ flavour, i, data }` rows with no sheets.
- **Fix:** export each slot's `careerSetup.<f>.<i>.<team>` sheets with its row (for example `row.setups = { <team>: sheet }`),
  in both the key-bag file (body) and the CareerBackup envelope. `validate()` bounds them (team id pattern, 4 KB per
  sheet as `garageValue` does today, a per-row count cap).

### 2. Import re-keys the sheets to the destination slot
- `js/career/career-backup.js:899` `applyCore()` writes only the slot key (`writeSlotValue` at `:999`).
- **Fix:** with each slot it writes, write the row's sheets at `careerSetup.<f>.<dstIdx>.<team>` and remove that
  slot's other `careerSetup.<f>.<dstIdx>.*` keys (a replaced career's sheets carry the old seed; `deleteSlot` already
  drops them, #7751). Preflight the sheet keys' revisions with the slot's, so a conflict writes nothing.

### 3. Undo restores the sheets
- `js/career/restore-points.js:106` `capture()` snapshots only the migrated career JSON (`clean()` at `:75`);
  `restore()` at `:178` writes only `career.<f>.<i>`.
- **Fix:** a restore point carries the slot's sheets beside the career JSON (inside the byte budget), and `restore()`
  writes them back and removes sheets the point did not have, under the same unchanged-slot check.

### 4. The GARAGE file stops carrying them
- `js/ui/settings-export.js:462` `GARAGE_PREFIXES` lists `careerSetup.`.
- **Fix:** drop it there (and the `careerSetup.` branch of `garageValue`), only after members 1-3 land in the same PR,
  so no export loses the sheets in between.

## Files

- `js/ui/settings-export.js`, `js/ui/settings-export-body.js`
- `js/career/career-backup.js`, `js/career/restore-points.js`
- `tests/` (career-backup, settings-export, restore-points tests)

## Merge order

One PR, after #7876 lands (it owns the registry row). Model: Opus.

## Done when

1. A unit test shows the career export (both formats) carries each slot's sheets.
2. A unit test imports a slot into a different index and finds its sheets re-keyed to that index, and the
   destination's old sheets gone.
3. A unit test restores the "before-import" point and finds the old sheets back and the imported ones gone.
4. A unit test shows a GARAGE export no longer carries `careerSetup.*`.
5. The career-backup, settings-export and restore-points tests stay green.

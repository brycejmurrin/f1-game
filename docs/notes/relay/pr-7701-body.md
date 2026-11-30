CHANGELOG: `docs/changelog.d/7661-announcer-madrid-mexico.md` (Fixed: the announcer gives Madrid's lap as 5.416 km and calls Mexico's race the Mexico City Grand Prix).

## Goal
Bryce, 2026-11-30 ~10:52Z (AskUserQuestion, re-bake for #7661): "Go tonight". Apply #7631's two data fixes and re-bake the announcer voice packs so `tests/unit/voice-pack.test.mjs` passes. One PR.

Closes #7661
Closes #7631

## Plan
- [x] Data fixes: `js/circuits/madrid.js` lengthKm 5.47 → 5.416 (formula1.com circuit guide, already cited); `js/circuits/mexico.js` gp "Mexican GP" → "Mexico City GP"; `npm run gen` (circuit-meta.js is built, not committed) — 91597f1f
- [x] Voice packs: smallest diff, `voicepack.mjs --append` (NOT a full re-bake). Only 6 packs lacked lines, 4 clips each (`@line:5.416 kilometres` + 3 Mexico City intros): fable (base announcer, `--append --opus` to keep its Opus twin), bella, george-/michael-/emma-/heart-announcer. Every existing byte is untouched (each old .bin is a byte prefix of the new one, checked with `cmp`). assets/voice diff: +375 KB over 7 binaries (≈50 KB each; fable.opus.bin +30 KB) — 91597f1f
- [x] Metadata pin: `tests/unit/circuit-meta.test.mjs` "roster pins madrid lengthKm 5.416 and mexico gp 'Mexico City GP'" (fails on base: 5.47 / "Mexican GP") — 91597f1f
- [x] Draft CI fast tier on 91597f1f = ci passed (30 jobs, 0 failed)
- [x] Changelog fragment (orchestrator ask) — 3c49f4fa; changelog-fragments + docs-integrity tests green
- [x] review: 3 findings, 0 accepted (3c49f4fa) — all nits: def-factory-golden `_doc` is a dated 2026-11-10 history entry (true then); voice-pack.test.mjs already fails any announcer pack missing a fullPhrases key (it failed on these before the append); "Mexican GP" survives only in 4 code comments in js/circuits/scenery/mexico.js (no runtime string, outside this lane's paths)
- [x] **now:** draft CI on 3c49f4fa = ci passed (30 jobs, 0 failed, 22 skipped); ship-pr's only refusal was this Plan item (plan-open)
- [ ] land: add the `land` label once ready-gate exits 0

## Verified / Not run
- `node --test tests/unit/voice-pack.test.mjs tests/unit/circuit-meta.test.mjs` = pass 101, fail 0
- `verify-track.cjs madrid` = OK; `verify-track.cjs mexico` = OK
- `tooling-fast --changed --jobs=3 --quiet` = tooling-fast passed (94 files, 0 failed)
- pre-commit `test:guards` green; ratchet auto-raise eagerCodeBytes +5 B (tests/data/ratchets.d/claude--voice-rebake-7661-mx2.json, in the diff)
- Draft CI on 91597f1f = ci passed (30 jobs, 0 failed, 22 skipped)
- Draft CI on 3c49f4fa = ci passed (30 jobs, 0 failed, 22 skipped)
- `needs-sync` = sync needed: no (clean-behind)
- Not run: browser groups (CI runs them when ready, rule 5). No listening check of the 24 new clips by ear.

## Hand-off
```handoff
head: 3c49f4fa
owner: cloud:session_017YzwxwyPm1bDiNr7kMZnKK until 2026-11-30T15:15:00Z
next: re-run ship-pr on 3c49f4fa once this body is posted, then ready + land
```

## Locale checklist
n/a

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_017YzwxwyPm1bDiNr7kMZnKK

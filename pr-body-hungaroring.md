CHANGELOG: `docs/changelog.d/hungaroring-trackside.md`

## Goal
Bryce (2026-11-30 ~11:30Z): "Do more for other tracks and fix" / "launch fix workers for the permanent circuits too". This PR is circuit 2 of 4 for the permanent-circuit trackside worker: **Hungaroring**, scenery only. The new block is appended LAST in `js/circuits/scenery/hungaroring.js`, so the drape lift slots of the existing patches don't move. Corners are anchored through `def.turns` (racing frame, `au()`).
- T3, T8 and T9: asphalt run-off on the outside (the gravel there was replaced).
- T4: exit gravel strip with asphalt beyond it.
- T11: astroturf behind the kerb.
- T1: a grey asphalt band in front of the gap-6 tyre wall.
- T14: concrete blocks topped by fencing on the left (2025). The game has no footbridge there, so the run is a bounded 110 m from the apex.

## References
- Pirelli, "The Hungarian Grand Prix from a tyre point of view": gravel traps at T3, T8 and T9 replaced by asphalt run-off. https://press.pirelli.com/the-hungarian-grand-prix-from-a-tyre-point-of-view/
- Sky Sports, Anthony Davidson's lap of the Hungaroring: T4 exit was gravel only, asphalt run-off since added. https://www.skysports.com/f1/news/22058/8836759/anthony-davidsons-lap-of-the-hungaroring
- Coach Dave Academy track guide: T11 is kerb then astroturf on the outside. https://coachdaveacademy.com/tutorials/hungaroring-track-guide/
- GPFans, FIA 2025 Hungarian GP changes: "new concrete blocks with fences at Turn 14 on the left hand side until the bridge". https://www.gpfans.com/en/f1-news/1057582/fia-announce-major-changes-to-hungarian-gp-ahead-of-f1-race/
- Permanent-circuit reference gallery: https://claude.ai/artifact/LANhZFJSZFmA9cZzLgoinH

## Before / after (overhead orbit; software render, so judge shape and colour)
On relay branch `claude/relay-trackside-redbull`: `shots/hungaroring-before-top.png` (T1, T2, T4, T6, T11, T14) and `shots/hungaroring-after-top.png` (T1, T3, T4, T9, T11, T14).

## Plan
- [x] Run-off surfaces and the T14 barrier (c86b6698)
- [x] Pin in `tests/unit/hungaroring-pit-firs-orbit.test.mjs` (pass 3, fail 0)
- [ ] **now:** draft CI fast tier on c86b6698
- [ ] Open question for the researcher: T1/T6 painted-tarmac colours ("yellow/red", per the gallery notes). The source photo was asked for but not yet received, so the paint was left grey.
- [ ] review: agent `pr-reviewer`
- [ ] land: add the `land` label once ready-gate exits 0

## Verified / Not run
- `verify-track hungaroring` = OK (suppressed 2, same as base bf8fa424)
- `tooling-fast --changed --jobs=3 --quiet` = tooling-fast passed (95 files, 0 failed)
- Not run locally: browser groups (rule 5).
- Known engine items, not fixed here: the generic corner tyre box (`build-props.js:1501`) and the full-lap tan gravel band (reported to the #7704 worker).

## Hand-off
```handoff
head: c86b6698
owner: released ccr:session_017YzwxxBEPUhYecWbm1y4eZ
next: open draft PR from this body; after green draft CI: pr-reviewer, ship-pr, ready + land
```

## Locale checklist
n/a

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_017YzwxxBEPUhYecWbm1y4eZ

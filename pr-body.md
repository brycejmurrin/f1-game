CHANGELOG: `docs/changelog.d/cota-trackside-runoff-turf.md`

## Goal
Bryce (2026-11-30 ~11:33Z, via orchestrator): "launch fix workers for the permanent circuits too" — make COTA trackside match the real place. Scenery only (`js/circuits/scenery/cota.js`); no barrier record moves, so the driving limit is unchanged. Sister PR: Interlagos (branch claude/trackside-interlagos-7v3k).

## Plan
- [x] T1 run-off: the red-soil slab (read as a dirt bank) becomes paved run-off painted in red / white / blue bands, band pitch snapped to whole node steps so the bands meet — 864349ef
- [x] T12 run-off: same bands, 4.6 m deep so the paint stays in front of the T12 TecPro (tyreWall gap 6) — 864349ef
- [x] 2024 track-limits works: turf verge inside T6, T13, T14 (rights, +1) and T15 (left, -1); T11 exit resin-bound gravel insert. All emit (none footprint-rejected) — 864349ef
- [x] Pin `tests/unit/cota-trackside.test.mjs` (track VM: every band, verge and gravel id emits) — 864349ef
- [ ] **now:** draft CI on 864349ef
- [ ] Follow-ups not in this PR: T15 painted run-off (researcher reference), green painted stripes, sponsor wraps on barriers; the generic corner stacks ignore `kit.tyre:"tecpro"` (engine, js/track — #7704's lane)
- [ ] land: add the `land` label once ready-gate exits 0

## Before / after (orbit, day, GLX software render — judge geometry and colour, not lighting)
| corner | before | after |
|---|---|---|
| T1 run-off (0.075) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-cota/shots/cota-t1-before.jpg) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-cota/shots/cota-t1-after.jpg) |
| T12 run-off (0.63) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-cota/shots/cota-t12-before.jpg) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-cota/shots/cota-t12-after.jpg) |
| T11 exit gravel (0.425) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-cota/shots/cota-t11-before.jpg) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-cota/shots/cota-t11-after.jpg) |
| T15 inside turf (0.726) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-cota/shots/cota-t15-before.jpg) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-cota/shots/cota-t15-after.jpg) |

## References
- 2024 turf verges (inside T6, T13, T14, T15) and T11 resin-bound gravel: https://www.motorsport.com/f1/news/resurfaced-austin-adds-fake-gravel-grass-and-more-cameras-to-help-with-track-limits/10661196/
- TecPro at T1, 4, 6, 12, 19: https://new.pitpass.com/60418/Changes-at-COTA ; first US TecPro venue: https://circuitoftheamericas.com/blog/2012/8/8/circuit-of-the-americas-installs-state-of-the-art-safety-equipment/
- Painted red/white/blue run-off at T1, T12, T15: permanent-circuit research gallery https://claude.ai/artifact/LANhZFJSZFmA9cZzLgoinH (session_017YzwxxGcM8TNzuD4CuEaN3)

## Verified / Not run
- `node tools/track/verify-track.cjs cota` = OK, suppressed 1 (same as base: cota-pit-garages superseded)
- `tooling-fast --changed --jobs=3 --quiet` = tooling-fast passed (1004 files, 0 failed)
- Not run: browser groups (CI runs them, rule 5). Kerbs untouched (#7703).

## Hand-off
```handoff
head: 864349ef
owner: cloud:session_017YzwxxNWob1h8Xv6QVrfbm until 2026-11-30T16:47Z
next: draft CI on 864349ef, then pr-reviewer, ship-pr, ready + land
```

## Locale checklist
n/a

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_017YzwxxNWob1h8Xv6QVrfbm

CHANGELOG: `docs/changelog.d/interlagos-trackside-tecpro-fences.md`

## Goal
Bryce (2026-11-30 ~11:33Z, via orchestrator): "launch fix workers for the permanent circuits too" — make Interlagos trackside match the real place (barrier types, catch fencing, run-off, sponsors, stands, marshal posts, pit wall). Scenery only: `js/circuits/scenery/interlagos.js`; the driving limit does not move. One PR per circuit (COTA follows separately).

## Plan
- [x] Senna S (T1) outside wall: tyre stack → TecPro at the same gap 5 (tyreWall `style: "tecpro"`; recordBarrier unchanged) — f5db6459
- [x] Catch fence behind every Armco run (0.10–0.22 R, 0.30–0.42 L, 0.50–0.66 R); fence() indexes geometry only — f5db6459
- [x] Outer catch fence: Subida dos Boxes 7.6 m behind the 4.5 m wall, pit straight stand side 0.96–0.04 (stops where the T1 TecPro starts) — f5db6459
- [x] Pin `tests/unit/interlagos-trackside.test.mjs` (toolingFast) — f5db6459
- [ ] **now:** draft CI on f5db6459
- [ ] Follow-ups not in this PR: sponsor wraps on barrier faces / run-off paint (need a look reference), grandstand/marshal-post audit against Setor A/G/M stand map
- [ ] land: add the `land` label once ready-gate exits 0

## Before / after (orbit, day, GLX software render — judge geometry and colour, not lighting)
| corner | before | after |
|---|---|---|
| T1 Senna S (0.055) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-interlagos/shots/interlagos-t1-before.jpg) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-interlagos/shots/interlagos-t1-after.jpg) |
| Curva do Sol Armco (0.15) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-interlagos/shots/interlagos-sol-before.jpg) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-interlagos/shots/interlagos-sol-after.jpg) |
| Subida dos Boxes (0.92) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-interlagos/shots/interlagos-subida-before.jpg) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-interlagos/shots/interlagos-subida-after.jpg) |
| Pit straight (0.98) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-interlagos/shots/interlagos-straight-before.jpg) | ![](https://raw.githubusercontent.com/brycejmurrin/f1-game/claude/relay-trackside-interlagos/shots/interlagos-straight-after.jpg) |

TecPro draws as the low-detail slab here (the strapped-block mesh is the HI path, hardware only).

## References
- TecPro F1 booklet listing "Grand Prix of Brazil, Interlagos" among TecPro circuits: https://www.kartcom.com/wp-content/uploads/2019/04/BookletTecproF12013.pdf
- FIA homologated barrier manufacturers (TecPro): https://www.fia.com/sites/default/files/technical_list_ndeg71_-_safety_barriers_homologated_manufacturers.pdf
- Senna S barrier impacts, 2024/2025 sprint weekends: https://www.the-race.com/formula-1/the-unusual-solution-taken-to-prevent-repeat-of-brazil-sprint-crashes/ , https://motorsport.nextgen-auto.com/en/formula-1/Brazil-moves-tractor-after-Bianchi-crash,83741.html
- Catch fence over Armco / outer straight wall: broadcast onboard and official stills (no single indexed source; flagged for Bryce's eye).
- The permanent-circuit research gallery (session_017YzwxxGcM8TNzuD4CuEaN3) was NOT consulted: my message to it was refused by the auto-mode classifier.

## Verified / Not run
- `node tools/track/verify-track.cjs interlagos` = OK (suppressed 4, same as base; instanced 5363 → 6575)
- `tooling-fast --changed --jobs=3 --quiet` = tooling-fast passed (1004 files, 0 failed)
- commit hook `test:guards` green
- Not run: browser groups (CI runs them, rule 5). Kerbs untouched (#7703). Interlagos lake cells untouched (#7684).

## Hand-off
```handoff
head: f5db6459
owner: cloud:session_017YzwxxNWob1h8Xv6QVrfbm until 2026-11-30T16:21Z
next: draft CI on f5db6459, then pr-reviewer, ship-pr, ready + land
```

## Locale checklist
n/a

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_017YzwxxNWob1h8Xv6QVrfbm

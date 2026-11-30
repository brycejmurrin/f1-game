CHANGELOG: `docs/changelog.d/suzuka-trackside.md`

## Goal
Bryce, 2026-11-30 ~11:30Z: "Do more for other tracks and fix" / ~11:33Z "launch fix workers for the permanent circuits too". This is the trackside-accuracy worker's (orchestrator session_017YzwxvxpVVbAFYAeYxNZXw) Suzuka PR. It makes the corners look like the real ones: run-off surfaces by corner, with barriers behind them. Scenery only: kerbs are #7703; geometry and lighting are untouched.

Changes (`js/circuits/scenery/suzuka.js`, keyed off `def.turns`, not raw fracs):
- **Gravel** (pale grey-beige) on the outside of T1-T2 (22 m deep, with tyres at 25 m), the Esses T3-T6 (narrow strips), Degner 1 (12 m, then tyres) and Degner 2 (5 m, tyres close at 8 m), and Spoon (18 m, then tyres).
- **Asphalt run-off** at the hairpin and on the Casio escape road.
- **TecPro** on the driver's left after 130R, in front of the existing fence.
- **130R**: the tyre wall moves from 3 m to 6 m and the fence from 6 m to 7.5 m. There is no gravel bed there: the crossover deck and the spectator bank at 8 m leave no room for one.
- The Esses catch fences start after T2 (0.155), not 6 m off T1's apex. The Spoon guardrail stops at Spoon entry.

References:
- 2025 works, gravel replacing grass at the corners (Degner, 130R): https://www.gpblog.com/en/news/suzuka-circuit-modifications-formula-1-2025.html · https://racingnews365.com/suzuka-track-undergoes-major-change-for-japanese-gp
- Degner 2 has minimal run-off and close tyre barriers: https://tracinginsights.substack.com/p/all-you-need-to-know-2025-japanese-gp
- 130R: tarmac run-off, then gravel (2003 rebuild): https://en.wikipedia.org/wiki/130R · https://motorcyclenews.com/sport/motogp/2003/march/suzuka-revamped-for-motogp-test
- TecPro on the left after T15 (2014): https://www.racingcircuits.info/asia/japan/suzuka.html

Before/after orbit shots (day, software render; judge geometry and colour) at T1 0.12, Degner 1 0.393, Degner 2 0.421, hairpin 0.499, Spoon 0.66, 130R 0.855, Casio 0.93: relay/suzuka-before.png → relay/suzuka-after.png on branch claude/relay-trackside (the after panel predates 3c6fb706: gravel there is pale and tyre caps blue; 3c6fb706 makes them brown and white)

## Plan
- [x] Survey and before shots (`artifacts/shots/trackside/suzuka-before`)
- [x] Trackside edits, keyed off `def.turns` (0bafb2c2); research-gallery corrections (3c6fb706)
- [x] `audit-circuit suzuka` = ok (verify, float, clip, coplanar, props, ground)
- [x] Pin: `tests/unit/suzuka-trackside.test.mjs`, gravel on T1's outside (left 420, right 0)
- [x] After shots (`artifacts/shots/trackside/suzuka-after2`)
- [ ] **now:** draft CI on the head
- [ ] land: add the `land` label once ready-gate exits 0

## Verified / Not run
- `node tools/track/audit-circuit.cjs suzuka` = `audit-circuit suzuka: ok (6 checks)`
- `node --test tests/unit/suzuka-trackside.test.mjs tests/unit/prepush-gate-coverage.test.mjs tests/unit/test-coverage-audit.test.mjs`: pass 8, fail 0
- `lsp diag js/circuits/scenery/suzuka.js`: 0 new
- `tooling-fast --changed --jobs=3` = `tooling-fast passed (1004 files, 0 failed)` (on 0bafb2c2; 3c6fb706 changed only colours and the hairpin bed's surface, then re-ran audit-circuit = ok and the pin)
- Not run locally: browser groups (rule 5). CI runs them.

Note for the #7704 street-edge worker: the gravel-bed slab helper (level slabs, 9 cm grid with a 0/3/6 cm phase so overlapping slabs are never coplanar, length sized to the far-edge pitch) is per-circuit here and in the Bahrain PR. It is a candidate for a generic `js/track/scenery/` helper.

## Hand-off
```handoff
head: 3c6fb706
owner: cloud:session_017YzwxzgT7VuF21ooPKXkHr until 2026-11-30T16:20Z
next: draft CI green → pr-reviewer → ship-pr → ready + land
```

## Locale checklist
n/a

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_017YzwxzgT7VuF21ooPKXkHr

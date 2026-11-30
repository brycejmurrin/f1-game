CHANGELOG: `docs/changelog.d/redbull-trackside.md`

## Goal
Bryce (2026-11-30 ~11:30Z): "Do more for other tracks and fix" / "launch fix workers for the permanent circuits too". Orchestrator brief: make each permanent circuit's trackside match the real place (barriers, catch fencing, run-off surfaces and paint, sponsors, stands, marshal posts, pit wall). This PR is circuit 1 of 4 for this worker: **Red Bull Ring**, scenery only (`js/circuits/scenery/redbull.js`).

What changes at the Red Bull Ring:
- **Run-off is paved asphalt, painted in red/white candy stripes** at T1, T3, T4 and T9-T10, and plain grey at T7-T8. It was green meadow pans, and the T1 pans sat on the corner INSIDE (+1).
- **The barrier sits at the back of the run-off.** In those windows the left Armco + catch fence move from 3.2 m to 10-13.4 m off the edge. The tyre walls (T1, T3, T4, T7-T8) now stand in front of the Armco at 9-12 m. Before, they were 6.5 m out, behind a full-lap rail at 3.2 m. Straights keep the close Armco + fence.
- **A gravel strip sits behind the exit kerbs** at T1, T3, T4, T6 (+1) and T9, T10. This is the FIA's 2024 change.
- **Tyre wall added at T7.** Barriers were deepened at T4, T7 and T8 in 2017.

## References
- FIA, "Ringing the changes" (2024): gravel strip 2.5 m wide directly behind the T9/T10 exit kerbs on the left; at T1, T3, T4 and T6 the white line is 1.8 m from the gravel. https://www.fia.com/news/f1-ringing-changes-how-fia-finding-limit-red-bull-ring-thanks-key-circuit-updates
- formula1.com, "EXPLAINED: How key changes to the Red Bull Ring…" (2024): the usual asphalt run-off remains beyond the gravel. https://www.formula1.com/en/latest/article/explained-how-key-changes-to-the-red-bull-ring-look-to-avoid-last-years.2ubjMYkbT3HHpwuEJ7PoHw
- Pitpass, "Changes to Red Bull Ring" (2017): tyre barriers deepened at T4, T7 and T8; TecPro around the guardrail end at pit entry. https://www.pitpass.com/59498/Changes-to-Red-Bull-Ring
- Permanent-circuit reference gallery (researcher session): the aerial (Wikimedia Commons, Vanessa Machelett, CC BY-SA 4.0) shows red/white striped tarmac run-off at T1, T3 and T4. https://claude.ai/artifact/LANhZFJSZFmA9cZzLgoinH

## Before / after (overhead orbit at T1, T3, T9/T4, T10; software render, so judge shape and colour)
Before: `shots/redbull-before-top.png`. After: `shots/redbull-after-top.png`. Both are on the relay branch `claude/relay-trackside-redbull`.

## Plan
- [x] Red Bull Ring run-off, barriers and gravel strips (45baed6a)
- [x] Scenery pin in `tests/unit/redbull-orbit-clear.test.mjs`: no meadow pans; asphalt, gravel and candy stripes present; `barL` clearance > 6 m at T1, T4, T8, T9 and T10 exits; < 3 m on the back straight
- [ ] **now:** draft CI fast tier on 45baed6a
- [ ] review: agent `pr-reviewer`
- [ ] land: add the `land` label once ready-gate exits 0

## Verified / Not run
- `node tools/track/verify-track.cjs redbull` = OK (suppressed 0, invalid 0, unsafe 0; guard drops tree 61 → 68)
- `node --test tests/unit/redbull-orbit-clear.test.mjs` = pass 4, fail 0
- `tooling-fast --changed --jobs=3 --quiet` = tooling-fast passed (96 files, 0 failed)
- Not run locally: browser groups (AGENTS.md rule 5; CI runs them when the PR is ready).
- Known, not fixed here (engine; reported to the #7704 street-edge worker): the generic corner pass at `js/track/scenery/build-props.js:1501` still puts a ~1 m dark tyre box 2.2 m off every corner outside, in the middle of the painted run-off, and caps `barL` at hw+1.1 m at each apex. The engine's full-lap tan gravel band (`core/surface.js` `gravelAt`) also stays.
- Kerbs (sausage kerbs behind the T1/T9/T10 exits): #7703's lane, not touched.
- Driving-limit effect: in the run-off windows the left barrier limit moves out (hw+2.1 m → hw+7.9-9.0 m). The extra room is drivable asphalt, as at the real ring. No physics file is touched.

## Hand-off
```handoff
head: 45baed6a
owner: ccr:session_017YzwxxBEPUhYecWbm1y4eZ until 2026-11-30T15:52Z
next: wait for draft CI, then pr-reviewer, ship-pr, ready + land
```

## Locale checklist
n/a

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_017YzwxxBEPUhYecWbm1y4eZ

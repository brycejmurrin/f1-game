CHANGELOG: docs/changelog.d/trackside-spa.md

## Goal
Bryce, 2026-11-30 ~11:30Z: "Do more for other tracks and fix", then "launch fix workers for the permanent circuits too". This lane covers trackside accuracy for silverstone, spa, monza and zandvoort. This PR is **Spa-Francorchamps**, scenery only (`js/circuits/scenery/spa.js`). Silverstone is the sibling PR from `claude/trackside-silverstone`.

Frame: authored apex = FIA turn frac − `_sceneryShift` 0.9577, so La Source is at 0.077, Raidillon 0.186/0.204, Les Combes 0.368, Bruxelles 0.459, Pouhon 0.565/0.599, Stavelot 0.728, Blanchimont 0.858/0.908 and the Bus Stop 0.986.

What changes:
- **Mislabelled barriers fixed.** "Les Combes" stood at Eau Rouge, "Pouhon" at Bruxelles, "Bus Stop" at Blanchimont, and the Stavelot run-off and tyre wall were on the INSIDE of the right-handers (Paul Frère). The labels are now correct, and the inside run-off and wall are gone; the Armco on the inside stays.
- **Run-off on each corner's outside, in the 2022 surfaces:** gravel at La Source, Raidillon (top, to the Kemmel), Les Combes, Pouhon (both apexes), Stavelot and Blanchimont (both apexes; the asphalt strip was replaced by gravel and the barrier pushed back), plus asphalt at the Bus Stop.
- **Barriers at the back of each run-off (8 m):** red/white **TecPro** at Raidillon, Les Combes and the Bus Stop, and belt-faced tyre stacks at La Source, Pouhon, Stavelot and Blanchimont.
- Hash-placed marshal posts skip the new gravel and run-off spans, so a post no longer stands in a trap.
- **Pin:** `tests/unit/trackside-spa.test.mjs` (toolingFast) runs the real scenery(api) and pins, per corner, the barrier side, TecPro, no barrier on the inside, and the run-off surface.

Not changed (outside this lane): the generic `gravelAt()` band (researcher B2), and kerbs (#7703).

References:
- 2022 Eau Rouge/Raidillon run-off: https://www.motorsport.com/f1/news/spa-reveals-eau-rouge-and-raidillon-run-off-changes-in-latest-update/7087606/
- 2022 works (La Source, Raidillon, Les Combes, Stavelot and Blanchimont gravel; Blanchimont barrier pushed back): https://motorsportmagazine.com/archive/article/march-2022/11/spas-winter-overhaul-revealed
- Five corners regain gravel: https://www.planetf1.com/news/spa-francorchamps-revamp-gravel
- TecPro at Les Combes, Pouhon and the Bus Stop; wall and fence up Raidillon: permanent-circuit research gallery https://claude.ai/artifact/LANhZFJSZFmA9cZzLgoinH

## Before / after
`apex_shot_survey` orbit, el 35, dist 110, at the engine apex of each corner. Pairs are on branch `claude/relay-trackside-spa`, `shots/`.
- La Source, Raidillon, Les Combes, Pouhon, Stavelot, Blanchimont: grass → gravel on the outside.
- Bus Stop: grass → asphalt on the outside.
- Tyre walls and TecPro are instanced scenery, which this container's software WebGPU does not draw. The unit pin is their evidence; they need a real-GPU look.

## Plan
- [x] Spa run-off, barriers, TecPro, label fixes and pin (`audit-circuit spa: ok`, pin 1/1)
- [ ] **now:** draft CI on this head
- [ ] land: add the `land` label once ready-gate exits 0

## Verified / Not run
- `node tools/track/audit-circuit.cjs spa` = `audit-circuit spa: ok` (6 checks)
- `node --test tests/unit/trackside-spa.test.mjs` = 1 pass
- `tooling-fast --changed --jobs=3 --quiet` (widened to all files by tests/groups.json) = tooling-fast passed (1004 files, 0 failed)
- Not run: browser groups (CI on ready); a real-GPU look at the instanced barriers

## Hand-off
```handoff
head: 1f89983d
owner: claude:session_017YzwxxKCN5B2RbUuDqvvnJ until 2026-11-30T16:10Z
next: draft CI
```

## Locale checklist
n/a

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_017YzwxxKCN5B2RbUuDqvvnJ

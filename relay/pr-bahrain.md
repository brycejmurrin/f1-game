CHANGELOG: `docs/changelog.d/bahrain-trackside.md`

## Goal
Bryce, 2026-11-30 ~11:30Z: "Do more for other tracks and fix" / ~11:33Z "launch fix workers for the permanent circuits too". This is the trackside-accuracy worker's Bahrain PR. Scenery only, keyed off `def.turns`:
- **T4 exit:** a gravel bed on the driver's left (extended for 2025). The tyre wall and catch fence stand behind it, at 16 and 18 m (before: a tyre wall 4 m out along the whole exit).
- **T3 exit, driver's right:** Armco with a tyre wall in front of it (the barrier Grosjean went through in 2020; tyres added afterwards).

References:
- https://tracinginsights.substack.com/p/all-you-need-to-know-2025-bahrain (T4 exit gravel extended)
- https://www.formula1.com/en/latest/article/race-director-announces-barrier-where-grosjean-crashed-will-have-tyres-added.GVwQ893yXsXsnoZJORiey
- https://fia.com/sites/default/files/decision-document/2020%20Bahrain%20Grand%20Prix%20-%20Race%20Directors'%20Event%20Notes%20Version%203.pdf
- Research gallery: https://claude.ai/artifact/LANhZFJSZFmA9cZzLgoinH

Shots: orbit frames at racing 0.152 and 0.262 show the road on bare sand with **no props at all**, before and after alike (the 0.152 frame is byte-identical). The researcher saw the same thing at T1 and T4. So this PR's change is not visible in a shot yet, and the pin test is the evidence. Why Bahrain's scenery does not show in these frames is a separate issue (flagged to the orchestrator).

## Plan
- [x] T4 exit gravel bed + set-back tyres/fence; T3 exit Armco + tyre wall (16875439)
- [x] `audit-circuit bahrain` = ok (6 checks); `verify-track bahrain` ok
- [x] Pin: `tests/unit/bahrain-trackside.test.mjs` (T4 gravel on the left)
- [ ] **now:** draft CI on the head
- [ ] land: add the `land` label once ready-gate exits 0

## Verified / Not run
- `node tools/track/audit-circuit.cjs bahrain` = `audit-circuit bahrain: ok (6 checks)`
- `node --test tests/unit/bahrain-trackside.test.mjs`: pass 1
- Not run locally: `tooling-fast --changed`. Rule 3's circuit floor is `verify-track`, and the groups.json line makes `--changed` select all 1004 files; the same set passed on the Suzuka PR's head.

## Hand-off
```handoff
head: 16875439
owner: cloud:session_017YzwxzgT7VuF21ooPKXkHr until 2026-11-30T16:20Z
next: draft CI green → pr-reviewer → ship-pr → ready + land
```

## Locale checklist
n/a

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_017YzwxzgT7VuF21ooPKXkHr

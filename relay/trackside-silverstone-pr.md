CHANGELOG: docs/changelog.d/trackside-silverstone.md

## Goal
Bryce, 2026-11-30 ~11:30Z: "Do more for other tracks and fix", then "launch fix workers for the permanent circuits too". This lane covers trackside accuracy (barriers, catch fence, run-off, sponsors, stands, marshal posts) for silverstone, spa, monza and zandvoort, one PR per circuit or two. This PR is **Silverstone**, scenery only (`js/circuits/scenery/silverstone.js`).

Frame note: the scenery is authored in the retired National-straight frame. Authored apex = FIA turn frac − `_sceneryShift` 0.5233, so Copse is at 0.000, Stowe 0.334, Club 0.458, Abbey 0.547, Brooklands 0.818 and Luffield 0.840. Several old tables were written against the wrong numbers.

What changes:
- **Run-off** now sits on each corner's OUTSIDE, in its real surface. Copse and Stowe were on the inside and 150–260 m out of place. Asphalt at Copse, Abbey (gravel lifted after Zhou 2022), Village, Loop, Brooklands, Woodcote and the Club exit. Gravel at Becketts T11/T12, Chapel left, Stowe, the Club entry right and Luffield (2024 track-limits gravel).
- **Barriers:** tyre walls move to the outside of every corner, at the back of the run-off (8.2 m; they were 3.5 m off the kerb and on the INSIDE at Copse, Stowe, Club and Abbey). Copse, Stowe and Club are alternating red/white **TecPro** (`style:"tecpro"`); the rest are belt-faced stacks. The Chapel guardrail starts after the gravel.
- **Marshal posts:** the 29 hash/eyeballed posts are replaced by the FIA's own 31 stations (M1 … M18.7) from the 2025 event circuit map. Each stands b-tenths from turn a to a+1, with its side read off the map, 13 m out behind the catch fence.
- **Boards:** corner-number boards sit at all 18 FIA apexes on the inside. 3-2-1 braking boards go before Village, Brooklands, Stowe and Vale; they used to stand after Copse and at the Hangar straight.
- **Pin:** `tests/unit/trackside-real-place.test.mjs` (toolingFast) runs the real scenery(api) in the track VM. It pins the barrier side and run-off surface per corner, the TecPro at Copse/Stowe/Club, and 31 marshal posts behind the fence. Spa, Monza and Zandvoort add rows to its CORNERS table.

Not changed here (out of this lane's OWNED paths; for the orchestrator):
- `js/circuits/silverstone.js` sets `furniture.lamp:"post"`, so build-props draws a 13 m floodlight mast every 22 m. Silverstone has no track lighting, so the fix is `lamp:"none"`. The researcher's batch B1 covers it. The def file is FORBIDDEN to this worker.
- `core/surface.js gravelAt()` paints a tan gravel band all the way round (researcher B2), so the per-corner surface still shows that generic band between corners.
- Kerbs: #7703.

References:
- Abbey run-off asphalt after Zhou: https://www.autosport.com/f1/news/silverstone-modifies-turn-1-run-off-in-response-to-scary-zhou-f1-crash/10459917/
- 2024 Copse/Stowe/Chapel/Club gravel and track limits: https://www.autosport.com/f1/news/f1s-austria-track-limits-solution-deployed-at-silverstone-too/10631397/
- Luffield and Becketts gravel history: https://en.wikipedia.org/wiki/Development_history_of_Silverstone_Circuit
- Marshal posts: https://www.fia.com/system/files/decision-document/2025_british_grand_prix_-_event_notes_-_circuit_map_v2.pdf
- TecPro, catch fence and no lighting: permanent-circuit research gallery https://claude.ai/artifact/LANhZFJSZFmA9cZzLgoinH (session_017YzwxxGcM8TNzuD4CuEaN3)

## Before / after
`apex_shot_survey` orbit, el 35, dist 110, at the same engine fracs. Files are under `artifacts/shots/trackside-silverstone/{before,after}/` on the worker container, and the pairs are attached on branch `claude/relay-trackside-silverstone`, `shots/`.
- Copse (engine 0.5229): before, grass on the outside → after, an asphalt apron on the outside.
- Stowe (0.8569): before, nothing on the outside → after, a gravel trap on the outside.
- Abbey (0.0705), Luffield (0.3628), Becketts (0.6324), Club (0.9507): the run-off is on the correct side.
- Tyre walls, TecPro and marshal posts are **instanced** scenery. This container's software WebGPU skips instanced batches ("instanced scenery batches not drawn"), so they cannot appear in these shots. The unit pin is the evidence for them, and they need a real-GPU look.

## Plan
- [x] Silverstone run-off sides and surfaces, tyre walls, TecPro, FIA marshal posts, boards, plus the pin (`audit-circuit silverstone: ok`, test 3/3)
- [ ] **now:** draft CI on this head
- [ ] Spa (next PR, same lane)
- [ ] Monza + Zandvoort (next PR, or hand off at the cap)
- [ ] land: add the `land` label once ready-gate exits 0

## Verified / Not run
- `node tools/track/audit-circuit.cjs silverstone` = `audit-circuit silverstone: ok` (6 checks; ground WARN within baseline; props 423,619 tris, identical=true)
- `node --test tests/unit/trackside-real-place.test.mjs` = 3 pass
- `tooling-fast --changed --jobs=3 --quiet` (widened to all 1004 files by tests/groups.json) = see the push comment
- Not run: browser groups (CI runs them on ready); the real-GPU look at instanced barriers (no GPU here)

## Hand-off
```handoff
head: 7e023ca7
owner: claude:session_017YzwxxKCN5B2RbUuDqvvnJ until 2026-11-30T15:45Z
next: draft CI, then Spa PR
```

## Locale checklist
n/a

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_017YzwxxKCN5B2RbUuDqvvnJ

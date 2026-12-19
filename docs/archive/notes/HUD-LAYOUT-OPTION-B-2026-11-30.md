# hud-layout option B: what a combo's boot and race entry cost (#7089, 2026-11-30)

Kind: measurement · Re-measure-by: 2027-01-31, or when `race()` in `tests/specs/hud-layout.spec.js` or the boot path
changes (rerun the probe below at the tip).

Ask (relayed from Bryce, #6557, 2026-11-25 ~10:39Z): P2 is **C**, leave hud-layout as it is; take P7 (duration-aware
sharding), and "measure option B's saving: a fresh boot per combo, sharing only the race entry, with no coverage
loss. Come back with the numbers." Option A (one boot per view, switch steer and gears live) is not chosen.

## What one combo pays today

`race()` (hud-layout.spec.js:254) does, for every test:

1. `page.goto("/")` and wait for `__apex`: the **first boot**, which only gives the page an origin for step 2;
2. write the combo's boot keys (steer, gears, radio off, profile, layout, scales) to `localStorage`, then
   `page.reload()` and wait for `__apex`: the **reload boot**, the one the combo is about;
3. `__apex.race("monza")`, wait for the track, `go()`: the **race entry**;
4. jump, poke the radio card, wait for the published fit, measure.

Probe: `docs/notes/hud-layout-option-b-7089/phases.mjs` runs steps 1-3 exactly as the spec does, for the six steer x
gears combos at 852x393 with touch, one fresh browser context per combo, SwiftShader, on a 4-core cloud container
(not a CI runner). Rep 0 below ran on an idle box; a second rep ran beside the local tooling floor and is not used.

| combo | first boot (s) | reload boot (s) | race entry (s) |
|---|---|---|---|
| tilt / auto | 3.2 | 13.9 | 6.9 |
| tilt / manual | 7.8 | 11.9 | 7.0 |
| buttons / auto | 8.3 | 14.4 | 6.7 |
| buttons / manual | 7.8 | 13.1 | 6.4 |
| touch / auto | 7.3 | 13.4 | 10.8 |
| touch / manual | 9.5 | 13.0 | 7.0 |
| **median** | **7.8** | **13.3** | **7.0** |

Steps 1-3 total about 28 s here. On CI (llvmpipe, committed `spec-timings.json`) the 24 view x combo tests take
33-43 s each, median 34.9 s, 849 s together; if the local proportions hold, steps 1-3 are about 80 % of each.

## Option B, read literally: nothing to share

A fresh boot per combo means a page load per combo, and a page load throws away the race the previous combo
entered. The race entry can only be shared between combos that live in ONE page, and that is option A (switch steer
and gears live), which Bryce turned down because it loses the boot-path coverage for 5 of 6 combos. So B, as worded,
saves **0 s**: each combo still pays its boot and its own race entry.

What sharing the race entry WOULD be worth, for the record: 5 race entries per view, 4 views, about 7 s each here,
so about 140 s of local time per full hud-layout run (about 2.3 min), and it is only reachable through option A.

## The saving B was after, with no coverage loss: one boot per combo, not two

Step 1 exists only so step 2 can write `localStorage` on the page's origin. `race()` already registers an init
script (`PIN_PREVIOUS_LOOK`) that writes boot keys before the page's own scripts run; the combo's keys can go in the
same init script, and `race()` then boots ONCE, cold, with the combo's keys, which is exactly the path step 2 covers
today. Nothing the spec asserts changes; the reload, and the first boot before it, go.

- Saving per test: the first boot, median **7.8 s** here, about 28 % of steps 1-3.
- The 24 view x steer x gears tests P2 is about: 24 x 7.8 s, about **3.1 min** of job time per full hud-layout run
  at the local figure; scaled to CI's 34.9 s per combo test (x 1.25, if the local proportions hold), about
  **3.9 min**. The full run is about 34 min of tests (the four planned legs: 524/523/509/509 s).
- `race()` has 18 call sites (one is the combo loop) across the spec's blocks (broadcast, independence, portrait cases); each test
  through it saves the same first boot. They are not counted above, so the 3.9 min is a floor.
- Wall time: the run is 4 balanced legs (fat-shard.mjs, longest-first), so each leg drops by about a quarter of the
  saving, about 1 min of PR wall when hud-layout is the critical leg (more with the other `race()` callers).

Caveats: the first-boot figure is from SwiftShader on a container, not llvmpipe on a runner (the CI ratio is
inferred, not measured); the first boot here is a cold Chromium context each time, as in CI. `ui-button-touch`
(41 `page.goto` for 86 tests) and `ui-scale` (21 for 45) use the same goto-then-reload shape (#6557 P2) and were not
probed.

## Recommendation (for Bryce's call; not built here)

Keep C for hud-layout's structure. If the saving is wanted, the change that delivers B's intent is "seed the combo's
keys in the init script and boot once" in `race()`: a spec-only edit, one boot per test, the cold boot with each
combo's keys kept. It is a test-behaviour change, so it waits for a `decision:`.

## Related

- P7 of the same issue: hud-layout legs are already split longest-first by recorded per-title time at run time
  (`tools/ci/fat-shard.mjs`, #4548); #7089 extends that to title-fit and pins both in
  `tests/unit/select-specs.test.mjs` (max/median under 1.4).

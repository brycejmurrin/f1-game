# Phone garage prebuild under a budget, plus intent prefetch (#7706 Phase 4)

Kind: design · Re-measure-by: 2027-01-15

Issue #7909 member 2 (#7706 Phase 4). Built at tip `f511ba0d` from the headless/software figures in #7706. The
phone-bridge readings (#7149) were waived by Bryce's standing instruction, "For phone and mac checks let's skip and
continue" (2026-12-03 2:47 PM PT). **The iPhone numbers are still pending.**

## What changed (`js/garage/prebuild.js`)

| before | after |
|---|---|
| `phone-hold` blocked every title prebuild on a phone or a low-RAM client, and the idle poll freed one already held | Only low-RAM clients (`deviceMemory < 4`) keep the hold (blocker `low-memory`). iOS Safari has no `deviceMemory`, so an iPhone is a phone, not low-memory |
| a phone's first GARAGE tap built the car, the room and the programs cold (#7700: 2,329-2,581 ms vs 37-56 ms prebuilt, headless) | a phone runs the same plan as desktop: after the title intro and `QUIET_MS`, car then room, with hidden program frames after `packSettled` |
| no limit | `PHONE_BUDGET_MS` = 3000 ms of car and room build time per page visit. A car step that spends it stops before the room (result `budget`). After that the title is refused (`phone-budget`) until `pagehide` |
| held until the next race start | a phone keeps ONE prebuild, about 11 MB (PERF item 13's figure). It is freed on `pagehide`, which also resets the budget, and at race start (`startRaceBody`, unchanged) |
| the tap was the first signal | **intent**: a `pointerdown` on `#mb-garage`, `#sel-car` or `#rs-go` (`js/game.js`) builds the car one task later and the room one task after that. It needs no idle or quiet wait and is not charged to the budget. It stands down if the garage or a race opens first. The programs are still drawn by the tap or the idle title |

Race settings is never charged to the budget and ignores `low-memory`, as before (#7720).

## Read it

`__apex.garagePrebuild()` returns these fields:
- `phone`: `{ spentMs, budgetMs }` on a phone, `null` on desktop.
- `intents`: how many intent prefetches have run.
- `last`: the newest run. An intent run has `want: "intent"` and `from: <button id>`.
- `firstFrame.prebuilt` and `firstFrame.tapMs`: the measure in the Done-when.

The A/B switch (`apex26.garagePrewarm = "off"`) also turns intent off.

## Done-when (#7706 Phase 4)

| check | status |
|---|---|
| headless with `isMobile`: cold title → GARAGE `firstFrame.tapMs` ≤ 10× the prebuilt figure | pending: rule 5 (no local browser), so the CI tiers and `tools/shot/garage-tap.mjs` must read it |
| after a release, the title holds no more than PERF item 13's budget | by construction: one prebuild at a time, freed on `pagehide` and at race start. Not measured on a device |
| a bridge re-measure on Bryce's iPhone shows no black window and reports `tapMs` | **pending** (#7149 request A, waived for now) |

## Re-measure (2026-12-18)

**Not re-measured.** All three Done-when rows stay pending as dated above: the headless `tapMs` row needs a browser
run (AGENTS.md rule 5: none locally; the CI tiers or `tools/shot/garage-tap.mjs` must read it), and the iPhone row needs
Bryce's device (#7149, waived). No number in this note changed.


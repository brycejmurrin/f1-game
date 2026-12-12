---
name: career-mode
description: "Use when changing DRIVER CAREER, MY TEAM or the standalone Season screen: saves and slots, contracts, sponsors, R&D or DNF money, calendar, weekend format, sprint or qualifying toggles, lap count, points. Not for: reliability failures → race-incidents-control; parts → garage-parts-livery."
---

## Overview

Career mode is a long-form championship flow, not a separate race engine: loaded
saves are inert until `Career.inCareer()`/`flow === "career"` makes the rules
active.

## When to Use

Use this for:

- DRIVER CAREER or MY TEAM setup, hub, saves, slot switching, or delete flows.
- Credits, R&D ownership, fitted budget cap, research facility, sponsors, offers,
  contracts, driver/team development, or MY TEAM hires.
- Career weekend flow: qualifying, race, settlement (incl. what a DNF pays), standings,
  rollover. WHY a car retired (the reliability plan) → **race-incidents-control**.
- Debugging `__apex.career*`, `qualiSim`, `ratings`, or career persistence.

Do **not** use this for:

- One-off Grand Prix or Time Trial unless career state leaks into them. The standalone Season screen (calendar,
  weekend format, sprint/quali toggles, laps, points; `Tracks.SEASON`, `remote-group.mjs modes`) is this skill's
  other half: [references/season-screen.md](references/season-screen.md).
- Qualifying/results sheets outside a career save → **race-weekend**.
- Generic parts physics; use this only for the economy/cap that buys and fits
  parts in career.
- Race-control/debris incidents and the reliability retirement plan (`Reliability.plan`) → **race-incidents-control**.

## Quick Reference

| Concept | Contract |
|---|---|
| Active career | Gameplay accessors are gated on `Career.inCareer()`, not "a save exists" |
| Flow/session axes | `flow: "gp" | "season" | "career"` and `session: "race" | "tt" | "quali"` |
| Saves | `Career.SLOTS` per flavour in `Career.FLAVOURS`: keys `apex26.career.<flavour>.<i>`. Slot mutations (`careerSlotDelete`) keep `ok`/`durable`/`reason`; a session-only deletion is not permanent (pin: `apex-career-delete.test.mjs`) |
| Live slot | `apex26.careerSlot` stores `"flavour:index"` |
| Lost state | `store.write()` `durable:false` on quota, IndexedDB mirror, `save-migrate.js`, `acceptOffer` re-seed — [references/persistence.md](references/persistence.md) |
| Modes | DRIVER uses an existing team/seat; MY TEAM owns `custom` and hires a second driver |
| Season shape | `career.season` matches standalone `apex26.season` so standings/HUD/results share code |
| Economy | Credits buy research; fitting owned parts is free but capped by budget level |
| Research facility | `Career.facilityDiscount()` — discount on **research cost only**; does NOT raise the fitted part budget cap |
| Fitted budget cap | `Career.budget()` / `budgetLvl` — separate from facility; `Career.upgradeBudget()` lives on `Career` in `js/career/career.js` (the UI in `career-ui.js` only calls it) |
| Sponsors | **MY TEAM only** — `sponsorAt()`/`sponsor()` return `null` whenever `career.flavour !== "myteam"`; a DRIVER career never has one, by design (a driver is paid a salary, an owner is paid by sponsors) |
| Regulation eras | `Regulations.ERAS` legality filter, career-only; `career.owned` never touched — `docs/CAREER.md` §Regulation eras |
| Season target | `deal.ambition` (signed) vs `career.amb` (pending); absent = rung 1 — `docs/CAREER.md` (`AMBITION`) |
| Calendar and weekend format | A career races its STAMPED calendar (`Career.calendar()` → `calendarOf` / `stampCalendar` in `js/career/career.js`; `Tracks.SEASON` only when unstamped; `calSet` picks the list a new season stamps, absent = the 24-round one); `SeasonCal` never customises it (`calCustom`, `fmtActive`). Sprint bugs: [workflow step 9](references/workflow.md) |
| Randomness | Use `Career.rnd(...parts)`; never `simRnd` or `Math.random` (pinned: `career-determinism.test.mjs`) |
| Ratings | `DriverRatings` apply in all modes; career adds deltas on top |

Hooks: `__apex.career*` (`careerState`, `careerSim`, `careerSlots`, `careerFacility`, `careerHire`,
`careerAmbition`, `careerEra`, `careerRollover`, …), `persistState`, `qualiSim`, `retirements`, `ratings` —
arguments and returns in `docs/DEBUG-HOOKS.md` §Career & qualifying (`__apex.agentHelp()` at runtime).
Gotchas: `careerState().owned` is a COUNT (part ids: `__apex.career().owned`; `Career.owned(teamId)` is the Set of what may be fitted, null outside a career);
`careerSim(n)` settles through the real `Career.scoreRound()` → `settleRound()` (rolls the whole career back when the
save is refused) and needs a loaded track/grid first; each row returns `sponsorPay` and `sponsorVerdict`.

Sponsor "just paid" / double pay, and research or facility credits that do not add up: traces in
[references/traces.md](references/traces.md) (`careerSim(n)` rows carry `sponsorPay`; a driven race
stashes it in `G.careerSettlement`).

Commands:

```sh
node tools/car/career-economy.mjs --help     # boots Chromium: session only (AGENTS.md rule 10)
node tools/ci/pick-tests.mjs                 # the groups this diff needs (career specs: `modes`)
# the browser specs (`test:modes`) run in the PR's own CI; a whole group (remote-group.mjs) is Bryce's opt-in
# the local floor (AGENTS.md rule 3)
node --test tests/unit/season-cal.test.mjs     # VM: the calendar/format gates (career neutral)
node --test tests/unit/career-settle.test.mjs  # VM: settleRound, mid-weekend `stage`
```

Browser specs are never run locally (AGENTS.md rule 5): CI proves them. Node-VM unit tests (no browser):
`tests/unit/career-*.test.mjs`, `season-cal`, `apex-career-delete`; the floor picks the ones a diff
pins, and CI runs the rest (most sit in the always-on `state-unit` group).

Deep reference: `docs/CAREER.md`.

## Load on demand

- Active-save gate, weekend/quali/reliability flow, settlement, common mistakes → [references/workflow.md](references/workflow.md).
- Sponsor / research / facility money traces → [references/traces.md](references/traces.md).
- Lost upgrades / save not surviving reload → [references/persistence.md](references/persistence.md).
- The standalone Season screen (calendar vs format gates, toggles, sprint points, presets) →
  [references/season-screen.md](references/season-screen.md); toggles and APPLY
  [references/season-config-and-toggles.md](references/season-config-and-toggles.md); sprint points
  [references/season-sprint-scoring.md](references/season-sprint-scoring.md); presets, `normalize()`, points tables
  [references/season-presets-normalize-points.md](references/season-presets-normalize-points.md).

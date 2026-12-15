---
name: race-weekend
description: "Use when changing tyre wear/compounds (tyre-model.js), pit stop time, pit lane (pit-lane.js), AI pit strategy/undercut, the strategy HUD, quali/results sheets, start lights, weather, sporting rules (two-compound rule, penalty). Not for: handling → tune-physics; flags → race-incidents-control."
---

# Race weekend — tyres, pits, quali, start, weather, regs

The rules modules that turn a lap into a weekend. Each is one
`create(G)` file (game.js stays ratcheted); most are pure enough for a VM test.

| File | Global | Owns |
|---|---|---|
| `js/physics/tyre-model.js` | `TyreModel` | wear `LEVELS` (`off`/`light`/`real`, `G.raceTyreWear`), `gripMul`, `spent`, `lapsLeft`, `planLaps` (life scales with the race DISTANCE), `fit` (writes the stint log), fuel burn |
| `js/race/pit-lane.js` | `PitLane` | the driven lane (a state, not a cutaway): limit, box, `lossS`, `estimate`, the AI's `planFor`/`replan`, `twoCompoundApplies()`/`compoundDue()` (instance; both live in `js/race/pit-strategy.js`, where `twoCompoundRule` is closure-private); lane geometry incl. the curvature use `entryRunM` lives in `js/race/pit-geom.js` (`PitGeom`, re-exported), classed **surface** in docs/PHYSICS.md's legitimate-columns table |
| `js/track/core/pit.js` | `TrackPit` | the pit-complex geometry bands every consumer reads (circuit shape → new-track) |
| `js/race/quali-model.js` | `Quali` | one flying lap vs the simulated field: `simulate`, `rows`, `referencePole` |
| `js/race/quali-net.js` | `QualiNet` | VS FRIEND quali gate (rival times on NetPlay `EV.QUALI`) |
| `js/race/start-lights.js` | `StartLights` | five gantry lamps as one-frame flares (`lampsFor`) |
| `js/race/flying-start.js` | `FlyingStart` | quali/TT run-up: dropped in before the line, `HANDOVER_S` of AI driving, never timed |
| `js/race/weather-arc.js` | `WeatherArc` | live weather changes and the optional arc along `LADDER` dry → wet → rain → storm |
| `js/race/jump-start-penalty.js` / `parc-ferme.js` | `JumpStartPenalty` / `ParcFerme` | the jump-start time penalty at the lights; the parc-fermé lock between quali and race (both built or read from `onRaceSessionReady` / `gridFromQuali`) |
| `js/race/forecast.js` / `rain-cells.js` | `Forecast` / `RainCells` | the weather forecast the engineer and strategy read (tread onset via `TyreModel.treadFor`); local showers behind `carWet(c)` |
| `js/race/session-kind.js` | `SessionKind` | which session rules apply: `compoundRule` is false in practice, a duel and a sprint |
| `js/race/sporting-regs.js` | `SportingRegs` | FIA 2026 SR: two dry compounds (`applyCompoundRule`: DSQ, or `SUSPENDED_PEN_S` added to `c.penalty` when the race ended suspended), no passing under SC/VSC (`createPassWatch`, `passPenaltyS`), championship-order grid |
| `js/ui/hud-strategy.js` / `hud-tyres.js` | `HudStrategy` / `HudTyres` | opt-in STRATEGY panel (TYRES / PIT LOSS / NEXT / UNDERCUT, race + wear only); cold/ok/hot tyre band |
| `js/ui/quali-sheet.js` / `results-sheet.js` / `results-story.js` | `QualiSheet` / `GameResultsSheet` (lazy; `GameResults` in `results-boot.js` is the stub game.js calls) / `ResultsStory` | DOM only — paint what the models classified, to the thousandth (`Dom.fmtLap`) |

Design evidence: `docs/research/TYRE-STRATEGY-DESIGN.md`, `docs/research/PIT-*.md`.
Quali pace: the per-circuit CALIB factors in `quali-model.js` are generated; never hand-edit them. Re-measure one
circuit with `node tools/check/quali-calibrate.mjs --verify <track>` (VM, no browser). Refresh only when
`tests/unit/quali-absolute-parity-vm.test.mjs` fails: `--update --track <id>` after an AI-driving change, or
`--model-only` after a change to the model's lap. The whole calendar costs ~30 CPU-minutes, so it is ONE background job
logging to `artifacts/logs/` (AGENTS.md rule 4). Then `npm run gen` (`node tools/gen/gen-quali-calib.mjs --check` verifies).

## Where things live (weekend rules ↔ `js/game.js`)

Rules modules stay out of `game.js`; the entry file **wires** them. Open these symbols first:

- `ensureRaceSession()` (`lazyBundles`) loads pit/radio/reliability before grid setup;
  `onRaceSessionReady` recreates `pits = PitLane.create(G)`. `pits.think` and the human pit UI
  read the same `PitLane` state the AI `planFor` uses.
- `wxArc` / `trackWetness()` / `gripMult(c)` — weather arc vs `TyreModel` wetness for grip and pits.
- `gridFromQuali()` / `openQuali()` — whether a race grids from quali.
- The finish (`endRace`): `cmpApplies` is `cmpAtFlag`, which game.js latches from `pits.twoCompoundApplies()` on the
  step the first car takes the flag (`compoundRuleFor` in `pit-strategy.js` holds the same verdict per car). It falls
  back to a live `twoCompoundApplies()` read. Then the `cmpOn` gate (grep `cmpOn` in game.js), then `SportingRegs.applyCompoundRule(cars, {applies, suspended})`
  (`suspended` = ended under the red flag, never resumed: a time penalty, not a DSQ; realRace WATCH skips it).

SC/VSC pass penalty (`SportingRegs.createPassWatch`) is here; SC/VSC DEPLOYMENT, flags, blue-flag calls,
`raceCtl`, finish order/delay, scripted holds → **race-incidents-control**. Sprint legs inside a Season → career-mode (`references/season-screen.md`).

## Hooks (live page)

Full argument list: `__apex.agentHelp()` (runtime manifest) or `docs/DEBUG-HOOKS.md`.

```js
__apex.tyres()                       // compound, life, wear, grip cost; {field:true} every car
__apex.tyres({level:"real", fit:"hard"})   // wear on + a set fitted the way a stop does
__apex.pit()                         // lane geometry, limit, this car's state; {car:i}; {arm:true} calls the stop
__apex.weatherArc()                  // live arc or null; weatherArc("dry","rain",60) arms one
```

No hook reads the two-compound state. Probe it first with no browser:
`node tools/check/compound-rule-probe.mjs --track monza --laps 8 --json` (one compound: the player is DSQ'd). Contrast
`--fit hard` (two compounds: no DSQ) and `--laps 5` (under `TWO_COMPOUND_MIN_LAPS`, 8: the rule is off). Read
`player`: the AI cars are DSQ'd too, as expected, because `finishRace()` classifies them without driving any laps,
so none pits. Browser fallback: `__apex.tyres({level:"real"})`, then a dry race of ≥ 8 laps on one compound and
a finish. The console shows `DSQ car=… why=…`, or for a suspended race `pen=…s` and `suspended` on the
`Race finished` line. The VM often logs below `Log.info`, so the probe reads the state instead.

Verification selection and browser ownership: [AGENTS.md §Verification](../../../AGENTS.md#verification--scale-it-to-the-change).

## Tests

`node tools/ci/pick-tests.mjs` chooses the groups; the local floor (AGENTS.md loop step 3) runs the unit files that
pin an edited path. Under `tests/unit/`, the fast pure-model files run in the foreground: `tyre-model`, `sporting-regs`,
`flying-start`, `start-lights`, `hud-strategy`, `hud-tyres`, `quali-persist`, and `weather-arc-*` except `-rain`.
The slow VM files are `pit-lane` (~3 min), `pit-lane-vm`, `tyre-strategy-vm` and `weather-arc-rain`. Run them as ONE
background job (AGENTS.md rule 4) or leave them to the floor.
`pit-lane.spec.js` runs with no browser as `APEX_VM_PAGE=1 node --test tests/specs/pit-lane.spec.js` (VM-adapted,
`test:vm-page-b`); the other specs (`quali`, time-trial, real-race) are browser specs, left to the PR's CI
(AGENTS.md rule 5).

## Pitfalls

- Tyre life is a fraction of the SCHEDULED distance, not laps: a 3-lap race is
  tyre-free by design. Per-compound life comes from `lifeOf()` / `deriveLife()`
  (`LIFE_MID`/`LIFE_K`/`LIFE_MIN`/`LIFE_MAX` in `tyre-model.js`, a row's own
  `life` in `js/car/parts.js` wins). Speed comparisons: AGENTS.md §Physics.
- "Two-compound rule not enforced": walk the gates in order. 1. `SessionKind.compoundRule` exempts practice, a duel
  and a sprint. 2. `twoCompoundRule(lapsTarget)` (pit-strategy.js) needs laps ≥ `TWO_COMPOUND_MIN_LAPS` (8,
  closure-private) and a dry tread from `TyreModel.treadFor(raceWeather, trackWetness())`. 3. `enabled()` needs a lane
  AND tyre wear on. Together these make `twoCompoundApplies()`, which the AI planner shares. 4. The `cmpAtFlag` latch.
  5. The finish's `cmpOn` adds only "not NetPlay" and "≥ 1 classified finisher or a suspended race". Most likely
  cause: TYRE WEAR off, persisted as `apex26.tyreWear`. A spec that ends with `finishRace()` meets it via `tyres({fit})`.
- Quali/results sheets never compute order; a wrong classification is the
  model (`Quali.rows`, `RaceControl.finishOrder`), not the DOM.
- Sprint points, quali-on-off or DNF settlement money inside a career save → career-mode (a standalone Season too: its `references/season-screen.md`).

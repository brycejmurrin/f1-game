---
name: race-weekend
description: "Use when changing tyre wear/compounds (tyre-model.js), pit stop time and pit lane (pit-lane.js), the strategy HUD, quali or results sheets, start lights, weather, or sporting rules (two-compound rule, penalty). Not handling → tune-physics; flags → race-incidents-control; calendar → career-mode."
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
| `js/race/sporting-regs.js` | `SportingRegs` | FIA 2026 SR: two dry compounds (`applyCompoundRule`: DSQ, or `SUSPENDED_PEN_S` added to `c.penalty` when the race ended suspended), no passing under SC/VSC (`createPassWatch`, `passPenaltyS`), championship-order grid |
| `js/ui/hud-strategy.js` / `hud-tyres.js` | `HudStrategy` / `HudTyres` | opt-in STRATEGY panel (TYRES / PIT LOSS / NEXT / UNDERCUT, race + wear only); cold/ok/hot tyre band |
| `js/ui/quali-sheet.js` / `results-sheet.js` / `results-story.js` | `QualiSheet` / `GameResultsSheet` (lazy; `GameResults` in `results-boot.js` is the stub game.js calls) / `ResultsStory` | DOM only — paint what the models classified, to the thousandth (`Dom.fmtLap`) |

Design evidence: `docs/research/TYRE-STRATEGY-DESIGN.md`, `docs/research/PIT-*.md`.
Quali pace: the per-circuit CALIB factors in `quali-model.js` are generated. Re-measure with
`node tools/check/quali-calibrate.mjs --verify <track>` (VM, no browser), refresh with `--update`, then
`node tools/gen/gen-quali-calib.mjs` (`--check` to verify); never hand-edit them.

## Where things live (weekend rules ↔ `js/game.js`)

Rules modules stay out of `game.js`; the entry file **wires** them. Open these symbols first:

- `ensureRaceSession()` (`lazyBundles`) loads pit/radio/reliability before grid setup;
  `onRaceSessionReady` recreates `pits = PitLane.create(G)`. `pits.think` and the human pit UI
  read the same `PitLane` state the AI `planFor` uses.
- `wxArc` / `trackWetness()` / `gripMult(c)` — weather arc vs `TyreModel` wetness for grip and pits.
- `gridFromQuali()` / `openQuali()` — whether a race grids from quali.
- The finish (`endRace`): `cmpApplies = pits.twoCompoundApplies()` read AT THE FLAG, then the
  `cmpOn` gate (find it with apex-lsp / grep `cmpOn` in game.js), then `SportingRegs.applyCompoundRule(cars, {applies, suspended})`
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

No hook reads the two-compound state. Probe it: `__apex.tyres({level:"real"})` + a dry race of
≥ `TWO_COMPOUND_MIN_LAPS` (closure-private in `js/race/pit-strategy.js`), one compound, finish; the console shows `DSQ car=… why=…` (`Log.info("game", …)`), or for a suspended race `pen=…s` and `suspended` on the `Race finished` line. No browser: `node tools/check/compound-rule-probe.mjs [--track monza] [--laps 8] [--fit hard] [--json]`.

Verification selection and browser ownership: [AGENTS.md §Verification](../../../AGENTS.md#verification--scale-it-to-the-change).

## Tests

`node tools/ci/pick-tests.mjs` chooses the groups; the local floor (AGENTS.md loop step 3) runs the unit files that
pin an edited path. The pure-model files are `tyre-model`, `tyre-strategy-vm`, `pit-lane(-vm)`, `sporting-regs`,
`weather-arc-*`, `flying-start`, `start-lights`, `hud-strategy`, `hud-tyres` and `quali-persist` under `tests/unit/`.
`pit-lane.spec.js` runs with no browser as `APEX_VM_PAGE=1 node --test tests/specs/pit-lane.spec.js` (VM-adapted,
`test:vm-page-b`); the other specs (`quali`, time-trial, real-race) are browser specs, left to the PR's CI
(AGENTS.md rule 5).

## Pitfalls

- Tyre life is a fraction of the SCHEDULED distance, not laps: a 3-lap race is
  tyre-free by design. Per-compound life comes from `lifeOf()` / `deriveLife()`
  (`LIFE_MID`/`LIFE_K`/`LIFE_MIN`/`LIFE_MAX` in `tyre-model.js`, a row's own
  `life` in `js/car/parts.js` wins). Speed comparisons: AGENTS.md §Physics.
- "Two-compound rule not enforced": the test is `G.pits.twoCompoundApplies()` =
  `enabled()` (a lane AND tyre wear on) && `twoCompoundRule(lapsTarget)` (laps ≥
  `TWO_COMPOUND_MIN_LAPS`, dry tread from `TyreModel.treadFor(raceWeather, trackWetness())` judged
  at the flag, not a season sprint leg), shared with the AI planner; then the finish's `cmpOn`
  (not NetPlay, practice or duel; ≥ 1 classified finisher or a suspended race). Most likely cause: TYRE WEAR off,
  persisted as `apex26.tyreWear`. A spec that ends with `finishRace()` meets it via `tyres({fit})`.
- Quali/results sheets never compute order; a wrong classification is the
  model (`Quali.rows`, `RaceControl.finishOrder`), not the DOM.
- Sprint points, quali-on-off or DNF settlement money inside a career save → career-mode (a standalone Season too: its `references/season-screen.md`).

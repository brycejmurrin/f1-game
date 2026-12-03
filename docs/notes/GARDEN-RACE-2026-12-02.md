# GARDEN-RACE — structure survey 2026-12-02

Kind: gardener survey (read-only). No behaviour change in this note.
Deploy tip: `a5a27ba0cf4625cabe6f68a56f191f9c4ab668d0`
Slice: `js/race`, `js/track`, `js/circuits`, `js/career`, `js/data`, `js/agent`
Re-measure-by: 2027-01-03

Ranked by payoff ÷ risk. Only rows checked on this tip are listed. A row already
owned by an open issue or PR is under "Already queued", not repeated here.

Ratchets at slack 0 inside the slice (`node tools/check/ratchets.mjs --json`):
`js/agent/agentview.js` lines 2357, `js/agent/apex.js` lines 2343 and codeLines 1627,
`js/track/tracks.js` lines 843. A carve that adds lines to those files is blocked
until it shrinks them.

## Ranked checklist

### 1. One "car is in the pits" predicate

- What/where: `js/race/race-facts.js:33` `inPits`, `js/race/race-radio.js:171` `inPits`, `js/race/sporting-regs.js:116` `inPit`. All three are `!!(c && c.pitState && c.pitState !== "none")`.
- Hurts: radio, the facts feed, and the sporting regs each keep a private copy of the same test.
- Player impact: a later edit to one copy makes the radio call a stop the penalty logic does not, or the reverse.
- Shape: one `PitLane.inPits(c)` (or a `CarFields` helper) and three call sites.
- Pin first: a table of `pitState` in `{undefined, "none", "entry", "box"}` through the helper and the three current lambdas.
- Risk: low. The three bodies match.
- Collides: PR #8282 edits `js/race/race-facts.js` and `js/race/pit-lane.js`. `race-radio.js` and `sporting-regs.js` are free. Open batch #7883 also lists `pit-lane.js`. The #7151 "inPits" line is the AI-drive predicate (`js/physics/ai-drive.js`), a different function.
- Evidence: `lsp_definition` at `race-facts.js:33` and `sporting-regs.js:116`; the radio lambda is the same line at `race-radio.js:171`.

### 2. One classified-car expression

- What/where: `Career.scored` at `js/career/career.js:110` is `(c.classified != null ? !!c.classified : !c.retired)`. `SeasonCal.award` repeats that expression at `js/career/season-cal.js:512`.
- Hurts: career settlement and the standalone season calendar each decide "this car scores" on their own.
- Player impact: championship points. The fastest-lap bonus at `season-cal.js:514` adds a further `!c.retired` check; that extra gate stays.
- Shape: `award` calls `Career.scored(c)` for the base test.
- Pin first: three cars — `classified` null and retired, `classified` false, `classified` true and retired — through `Career.scored` and `award`.
- Risk: low for the shared expression. The DSQ path in `settleRound` deliberately uses `paid()`, not `scored()` (`career.js:1349`). Leave `paid()` alone.
- Collides: no open PR on these files. Open batch #7879 lists `career.js`.
- Evidence: `lsp_definition` `Career.scored`; the award line is the same expression.

### 3. One "clean race" gate

- What/where: `objectiveMet` case `"clean"` at `js/career/career.js:1257` and `cleanRun` at `js/career/career.js:1353`. Both are `!retired && !dsq && !(cuts | 0) && !(penalty | 0)` on the player car.
- Hurts: the round brief and the result row that stamps `clean` spell one gate twice.
- Player impact: a "clean race" objective can pass while the stored result says it was not, after a one-sided edit.
- Shape: one `cleanRace(player)` used by `objectiveMet` and the `career.results` push.
- Pin first: retired, DSQ, cuts, penalty, and a clean finish, for the brief and for `results[].clean`.
- Risk: low. The four flags match.
- Collides: no open PR. Open batch #7879 lists `career.js`.
- Evidence: both lines read on this tip.

### 4. One "race or count" session predicate

- What/where: `(G.state === "race" || G.state === "count")` at `js/agent/apex.js:241` (after a teleport, then `refreshHud`) and `js/agent/apex-cam.js:43` (after `setCam`). The complement `G.state !== "race" && G.state !== "count"` gates rollout at `js/agent/agentview.js:1654` and `js/agent/agentview.js:1722`.
- Hurts: four sites spell one "session is live, including a red-flag restart" rule.
- Player impact: an agent rollout and the HUD refresh after a camera cut or teleport can disagree about the count state.
- Shape: one `raceOrCount(G)` in a new small module (both `apex.js` and `agentview.js` are at their line ceiling). `jump` and `setCam` call it before `refreshHud`. Rollout uses the same helper. `info().track` at `apex.js:351` uses the same pair for a different question — the comment at `apex.js:345` says the track id stays null during a menu flyby — and stays as it is.
- Pin first: `info`/`rollout`/`jump` at states `menu`, `count`, and `race`.
- Risk: low. No `__apex` hook rename.
- Collides: no open PR on these three files.
- Evidence: the four lines read on this tip. `lsp_symbols` `isRunning` / `raceRunning` returned no shared helper.

### 5. One wetness ramp

- What/where: `Forecast.wetAt` at `js/race/forecast.js:41` and the inner `wetAt` in `WeatherArc.create` at `js/race/weather-arc.js:378`. Both solve the same lag curve (`TAU_WET = 8`, `TAU_DRY = 36`). Forecast fills a missing `w0` from `from` and floors `dur` at 1 (default 60). WeatherArc reads `a.w0` and `a.dur` directly. The file header at `forecast.js:17` says the copy exists because WeatherArc exports no per-arc wetness accessor. `tests/unit/forecast.test.mjs:96` pins the two TAU lines as text; `:92` compares `wetness()` to `Forecast.wetAt` on the arcs that test builds.
- Hurts: the engineer's rain call and the road wetness are two copies of one law.
- Player impact: a tau or ramp edit in one file makes the radio forecast lie about the grip the car actually has.
- Shape: export the WeatherArc ramp (keeping Forecast's missing-`w0` / short-`dur` guards at the Forecast boundary) and delete the second body.
- Pin first: extend `forecast.test.mjs` with `e <= 0`, missing `w0`, missing `dur`, a wetting arc, and a drying arc, asserted against both current functions before the move.
- Risk: medium. The guards differ; record them, do not drop them in the move.
- Collides: no open PR. Open batch #7883 lists `weather-arc.js` (weather-id list, a different row).
- Evidence: `lsp_definition` of both `wetAt` bodies; `lsp_symbols TAU_WET` = 2 defs (`forecast.js:26`, `weather-arc.js:26`).

### 6. Three career-tally reducers

- What/where: `SaveMigrate.tallyOf(history)` at `js/career/save-migrate.js:136` clamps each field with `finiteNumber` and skips a bad row. `Career.tallyOf(c)` at `js/career/career.js:1732` returns `c.tally` when it is an object, otherwise sums `c.history` with `|| 0` and no skip. `CareerExperience.totals` at `js/career/experience.js:12` prefers `c.tally`, otherwise reduces history, then adds this season's `c.results` (wins and podiums) on top.
- Hurts: migration, the live career object, and the experience screen each build "career totals" with a different rule.
- Player impact: the experience panel can show a win or podium the save migration would not, on a career that has no `tally` yet.
- Shape: keep `SaveMigrate.tallyOf` as the migration reducer. Point the experience fallback at `Career.tallyOf`, and decide in the pin test whether the current-season `results` add stays in the view only.
- Pin first: a career with no `tally` and a history row of `{wins: NaN}`; a career with `tally` plus a win in `results`. Record all three outputs before any call-site change.
- Risk: medium. The three rules disagree; the pin test is the decision.
- Collides: no open PR on `save-migrate.js` or `experience.js`. #7879 lists `career.js`.
- Evidence: `lsp_definition` `SaveMigrate.tallyOf` and `Career.tallyOf`; `experience.js:12` read. `lsp_symbols tallyOf` = those two defs.

### 7. Two "beat the team-mate" tests

- What/where: season-goal `GOAL_KINDS.beatMate.met` at `js/career/career.js:635` is `r.matePos == null || r.pos < r.matePos`. Round brief `objectiveMet` case `"beatMate"` at `js/career/career.js:1258` is `!ctx.mate || ctx.pos < ctx.matePos`.
- Hurts: the season contract and the round brief name one goal and test a different missing-mate case (`matePos` null versus no mate object).
- Player impact: a season goal can read as met on a round whose brief says it was not, or the reverse, when the mate fields are only partly filled.
- Shape: one helper that takes the fields both sites actually have. Pick the null rule in the pin test; do not collapse them in the move.
- Pin first: mate absent, `matePos` null with a mate object present, player ahead, player behind, dead heat.
- Risk: medium.
- Collides: no open PR. #7879 lists `career.js`.
- Evidence: both functions read on this tip. `lsp_outline` `career.js` lists `objectiveMet` at `:1253`.

### 8. Three scenery-origin shifts, sixteen local copies

- What/where: `const SL = …` plus a local `sl(f)` in 16 scenery files. Fourteen use `(1 - api.def._sceneryShift)` (`spa.js:28`, plus vegas, zolder, qatar, shanghai, mont_tremblant, hungaroring, imola, jeddah, jerez, brands_hatch, buddh, donington, abudhabi). `singapore.js:801` uses the shift alone. `monaco.js:1249` uses `(startFrac + _sceneryShift) % 1`. `TrackSpace.sceneryFrac` (`js/track/core/space.js:91`) is the engine mapper. `lsp_references TrackSpace.sceneryFrac files:true` = 4 refs in 3 files (`space.js`, `api-wrap.js`, `overtake-mode.js`). None are under `js/circuits/`.
- Hurts: the same authored-fraction step is copied, and the three formulas are not the same.
- Player impact: Spa's own comment says using `RS()` alone put the start gantry 296 m off the line. Copying the Singapore formula onto a `(1 - shift)` circuit moves scenery by a large fraction of the lap.
- Shape: three named helpers (one per formula already in the tree). Each file calls the helper it already implements. A later unify is a separate decision, circuit by circuit.
- Pin first: `verify-track` on spa, singapore, and monaco, with landmark ids unchanged, before any call-site edit.
- Risk: high if the three formulas are merged. Low if each file keeps the formula it has and only the spelling moves.
- Collides: no open PR on these scenery files. #7151 C17 is the `racingFrac` scenery-shift idiom, a different helper; leave it on that line.
- Evidence: text search `const SL =` under `js/circuits/scenery` (16 files, three right-hand sides); `lsp_references TrackSpace.sceneryFrac files:true`.

### 9. Pit side is a literal in scenery, and a field on the def

- What/where: `const PIT = ±1, STAND = -PIT` at `js/circuits/scenery/spa.js:74`, `suzuka.js:22`, `qatar.js:27`, `mexico.js:26` (all `+1`) and `interlagos.js:319` (`-1`). The defs agree where they were checked: `spa.js:13`, `suzuka.js:8`, `qatar.js:12` are `pit.side: 1`; `interlagos.js:76` is `pit.side: -1`. `mexico.js` has no `pit: { side:` line. The engine already reads the built pit: `pitSide = track.pit ? track.pit.side : 0` at `js/track/scenery/guards.js:16`.
- Hurts: scenery re-types the side the def and the guard query already store.
- Player impact: a pit-side correction on the def leaves the grandstands on the old side wherever the literal was not updated with it.
- Shape: the scenery `api` exposes the guard's `pitSide`, and these five files set `STAND = -pitSide`.
- Pin first: scenery-api contract plus stand/pit side versus `def.pit.side` on spa (side 1) and interlagos (side -1). Record mexico, whose def has no side field.
- Risk: medium. The scenery callback contract is frozen (`tests/unit/scenery-api-contract.test.mjs`); adding `pitSide` updates that test in the same change.
- Collides: no open PR on these files.
- Evidence: the five literals and `guards.js:16` read on this tip. `lsp_symbols pitSide` finds the guard local, not a circuit-scenery def.

### 10. One bridge-issue parser

- What/where: `ApexBridge.issueOf` at `js/agent/apex-bridge.js:81` and `BridgeLink.issueInSearch` at `js/agent/bridge-link.js:53`. Both are `/[?&]bridge=(\d+)(&|$)/` and return `Number(m[1])` or 0.
- Hurts: the phone-bridge boot and the link parser each extract `?bridge=` .
- Player impact: none on track. A drifted copy would attach a phone session to the wrong issue.
- Shape: `ApexBridge.boot` calls `BridgeLink.issueInSearch` and the local function goes away.
- Pin first: `tests/unit/bridge-link.test.mjs` with `?bridge=12`, a bare search, and `bridge=0`.
- Risk: low.
- Collides: no open PR. Open batch #7921 lists `apex-bridge.js` (plan table and flows, a different region).
- Evidence: `lsp_definition` of both functions, `body: true`.

### 11. One backdrop pre-cull

- What/where: the same four-line wrapper (anchor, `onTrack(..., sz[0]/2+6)`, else `api.backdrop`) at `js/circuits/scenery/monaco.js:21`, `shanghai.js:23`, and `redbull.js:16`.
- Hurts: three circuits each pre-cull a backdrop the engine also culls.
- Player impact: none while the copies match. The wrappers exist so a hill that fails the engine cull is never staged.
- Shape: one optional pre-cull on the wrapped `backdrop` in `api-wrap` / `build-props`, then delete the three locals.
- Pin first: `verify-track` guard-drop totals unchanged on monaco, shanghai, and redbull.
- Risk: low.
- Collides: no open PR on these files. `build-props.js` is on the #7927 file list.
- Evidence: the three functions read on this tip.

### 12. One season-id pattern

- What/where: `ID_RE` at `js/career/career-backup.js:428` and `SEASON_ID_RE` at `js/career/save-migrate.js:456`. Both are `/^[A-Za-z0-9_.:-]{1,48}$/`. Backup uses it for quali stamps and `idMap` (`career-backup.js:446`, `:514`). Save-migrate uses it for season field cleaners.
- Hurts: an id that is legal in a backup and illegal after migration, or the reverse, once either regex is edited alone.
- Player impact: a qualifying stamp or a season field dropped on import.
- Shape: backup uses `SaveMigrate.SEASON_ID_RE`.
- Pin first: `tests/unit/season-fields.test.mjs` plus one id of length 48, length 49, and a space, through both current tests.
- Risk: low.
- Collides: PR #8300 edits `career-backup.js`. Open batch #7879 lists that file too.
- Evidence: both regex literals read on this tip.

### 13. Two `sampleAt` functions in the data hub

- What/where: `js/data/telemetry-model.js:380` `sampleAt(car, t)` indexes a car's `{t}` samples. `js/data/telemetry-replay.js:70` `sampleAt(lane, elapsed)` maps lap elapsed to a wall-clock `date` and binary-searches that.
- Hurts: one name, two row shapes.
- Player impact: a data-hub chart that imports the wrong `sampleAt` plots a lap against the other clock.
- Shape: rename the replay export (`sampleLaneAt`) and update its call sites. Leave the model name.
- Pin first: one car-sample fixture and one lane fixture; each function still returns the sample it returns today.
- Risk: low.
- Collides: no open PR. Open batch #7932 is already carving the telemetry files (bracket search and the lap clock). This rename waits for that batch, or rides a file it is not editing.
- Evidence: both functions read. `lsp_symbols sampleAt` lists both defs.

## Already queued (not re-filed)

Checked open, still the owners:

- #7883 — race carves for #7347 R2 and R4–R10 (`isOut`, watch predicate, weather ids, `diffRow`, mastery store, driving-coach gate, `G.raceWeather`, pit-lane split). R3 lap/gap formatters are parked on #7148. `Forecast`/`Dom`/`real-replay` `fmtLap` is that R3 row.
- #7930 — `SessionKind`, `classifiedT`, flag vocabulary, penalty writer, `retire()`. `session-kind.js` is already on the tip.
- #7879 — career-backup split, driver market, `career-ui` sub-factories (#7351 C5–C7, C9).
- #7151 — career `isObj` / deep clone, goals carve, pit-plan extract, `racingFrac` (C17), pit mesh (C18), banking (C19), `tracks.js` phase split (C20). `career-backup.js` now calls `Career.slotKey` and `Career.flavourIn` (the old copied helpers are gone). `M4.isObj` is the plain-object predicate; career-backup does not keep its own.
- #7927 and PR #8293 — `tracks.js` terrain / roster / start-line carves, and the remaining open-coded wrap sites. `tracks.js` is at slack 0. `terrainY` is still in `tracks.js:768` on this tip; #8293 is the open carve.
- #7932 — data-hub helpers, telemetry bracket search, stale-render generation, OpenF1 base, driver labels, blob save, pixel ratio. `F1API.OPENF1` is the single base on this tip (`real-race-fetch.js` reads it).
- #7921 — `apex-bridge.js` plan table and flows. The bridge file still mixes poll/dispatch, device ledgers (`facts` `:184`, `display` `:201`, `geom` `:268`), and DOM tap planning. A ledger split waits until #7921 lands. `lsp_outline` `apex-bridge.js`: 44 exports, 136 internal.

`info().track` staying null on a menu flyby is the comment at `apex.js:345`, not an accidental second predicate.

`TrackGraph.swayAt` (`graph.js:47`) and `TrackGeom.swayMatAt` (`geom.js:32`) share the `id + w * SWAY_FRAC` blend with `SWAY_FRAC = 0.45`, and `track-graph.test.mjs` already pins the constant. The argument lists differ (`us, range` versus `y0, y1`), so this is not a drop-in replacement.

`TrackMesh` (`mesh.js`, 1786 lines) still holds kerbs (`kerbTurnSpans` `:542`), banking, road, terrain, and pit boxes. Banking and pit mesh are #7151 C19 and C18. The kerb block is the piece those lines do not name; #7927 lists `js/track/core/*`, so it waits.

`career.js` (124 exports, `lsp_outline`) still has the budget / sponsor / facility block from `budgetCap` `:980` through `upgradeFacility` `:1155` after the market carve (#7879) and the goals line (#7151). That block is the next split, not a second copy of those rows.

## Coverage

Surveyed with one read-only gardener pass per directory, then the lines above re-read on the tip. Circuits were sampled (defs plus scenery shift, pit side, and the backdrop wrapper), not all 104 files. Not taken to a full body read: `ai-dev.js`, `regulations.js`, `apex-drill.js`, `apex-track.js`, `apex-net.js`, most of `build-worker.js`, and the telemetry render/player files beyond the `sampleAt` pair.

Tools used: lsp 236 · grep 77 · read 95 · subagents 7

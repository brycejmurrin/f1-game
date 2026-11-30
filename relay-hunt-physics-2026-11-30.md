RELAY: new issue TITLE: Hunt: js/physics (player car) 2026-11-30 LABELS: source:hunt, area:physics BODY:
Staging hunt issue (D-059) for the player-car physics: `js/physics/` (consts, tyre model, grip steer, player forces, wheel state, vehicle, body attitude, aero zones, brake cue, wall clamp, wall end face, contact geometry), the `js/game.js` `updateCar` stages that call it, and `js/race/session-phys.js`. Excluded: `ai-drive.js` and `ai-strategy.js` (#7671, #7683) and `collide.js` (open PRs #7647, #7695, #7699). It ran read-only at deploy tip `3f87fef6`. Launched by the orchestrator (session_017YzwxxjHi3ttkvPzoMAaVz) on Bryce's ask of 2026-11-30 ~11:02Z ("Launch 10 more hunters planners gardeners architects etc"). No PR and no source edit.

**How it ran**
- One prior-art scout over DEFECT-LEDGER, docs/BUGS.md, git log, tonight's hunts, plans and batches, and the open `area:physics` issues. It returned 23 known rows.
- One physics-contract-auditor pass: **0 violations**. It classified 16 curvature and racing-line sites in scope, all already listed in the `docs/PHYSICS.md` §Curvature channels table. `curvature-channels.test.mjs` passed 7/7 and `vstd-invariant.test.mjs` passed 14/14. No raw-PACE speed comparison was found in scope.
- Three code-hunter passes:
  - tyre-model, consts, drive-tune and grip-steer;
  - player-forces, wheel-state, vehicle and body-attitude;
  - `updateCar` and its stages (player arms), wall-clamp, wall-end-face, contact-geometry and session-phys.
- One finding-verifier pass over 9 candidate rows: **7 confirmed, 1 needs-browser, 1 refuted**.
- **Nothing was measured: no node VM run, no browser, no device.** Every row is code-traced.

**Do-not-re-report list (prior art):**
- #7676 members 1–3:
  - `game.js:6287-6296`: the untracked `ds` fallback, still present at :6290;
  - `player-forces.js:450`: the unreachable fast-path bleed;
  - `brake-cue.js:64`: an allocation on every call;
  - `aero-zones.js:112-117`: the wrapped span is never tested;
  - the pit-ribbon exit on a mu step.
- #7642: the kerb and grass mu/drag step.
- #6563: ERS realism and lap pace. #7397: the architecture review.
- #7665: the tyre-model AI_CLASS row, rejected.
- DEFECT-LEDGER fixed rows: WallEndFace #1623, the WallClamp IncidentSim bypass, the DIFF guard and the BrakeCue guard.
- Already fixed in recent commits: #7643, #7449, #7423 and #7147.

## Ranked rows (confirmed only)

| # | Sev | Cite | Mechanism | Player impact | Fix | Test that fails on base | Verdict |
|---|---|---|---|---|---|---|---|
| 1 | low (bug) | `js/game.js:6582`, `js/race/car-fields.js:251`, `js/game.js:5254-5262` | `rescuePlayer` sets `c.speed = Math.min(vTop(), 16 * pace.k)` but never writes `gear`. The RESETS row is `["gear", NO, NO, 1, 1]`, so the rescue column is NO. In a manual gearbox, `frac = (speed-lo)/(hi-lo)` is strongly negative in gear 4 or higher (GEAR_TOP `consts.js:204`). That makes `gearMult = clamp(0.7+frac*1.2,0,1)` 0. The only auto-shift (`:5659`) is gated on `!gearsManual()`. | After a wrong-way or high-speed rescue with manual gears, the player sits at 16 m/s with no thrust until they downshift one gear every 0.1 s. | In `rescuePlayer`, when `gearsManual()`, set `c.gear = naturalGear(c.speed)`. Alternatively, make the rescue column of the gear row a CALLER reset. | `car-fields-lifetimes-vm.test.mjs`: manual mode, gear 6, call `rescuePlayer`, assert `gear === naturalGear(speed)` (base: 6). | CONFIRMED |
| 2 | low (bug, opt-in) | `js/physics/player-forces.js:220-222`, `:285`; `js/physics/wheel-state.js:326` | `c.flatSpot` is integrated from the legacy `c.wheelLock` heuristic at :220-222. When WheelState is ON, `WheelState.stepPlayer` (:285) then overwrites `c.wheelLock` with the κ-based value (wheel-state.js:326). :222 is the only flatSpot writer in `js/`. | With WheelState on (default OFF), a real κ lock-up builds no flat spot, but a legacy afF > lockOn does. Render and feel read the κ lock. | Integrate flatSpot after the `useWheel` block, from the final `c.wheelLock`. | Unit test: `WheelState.setEnabled(true,false)`, locked-front brake; flatSpot rises iff the final `wheelLock > 0`. | CONFIRMED |
| 3 | low (bug, opt-in) | `js/physics/wheel-state.js:137-143`, `:274-278`, `:325`, `:118-123` | `c._wsV` has one writer, :325, which sits after the `!enabled()` early return. `setEnabled` does not clear it. `sync()` resyncs vw/κ only when the speed differs from the stale `_wsV` by more than RESYNC_A·dt. | When WheelState is toggled OFF→ON (`apex.js:588`, `session-records.js:19/:24`) at the same speed as before (e.g. both 0), stale `vwF/vwR/kappa` come back. The result is a brief phantom lock or spin. Rare. | Set `c._wsV = NaN` on the disabled early return, or in `setEnabled`. | Unit test: ON, then OFF for N ticks, then ON at the same speed with a different κ history; `kappaF` must be 0 on the first tick. | CONFIRMED |
| 4 | low (dead code) | `js/physics/tyre-model.js:249` | `fuelLoadMul(c, lapsTarget)` has no caller in js/, tools/ or tests/. The only hits are comments: tyre-model.js:258, ai-strategy.js:220, tyre-model.test.mjs:906 and docs/research/PIT-NEXT-STEPS-2026-09.md:489. update() inlines its own fuel load. | None. A future caller would get the non-quali-aware form. | Delete it and re-point the tyre-model comments to update(). Leave the ai-strategy.js:220 comment to #7671 (see #7671). | `tests/unit/tyre-model.test.mjs` stays green. | CONFIRMED |
| 5 | low (mess) | `js/physics/consts.js:276-286` | The BAND_CEIL comment (:276-279) sits above the FIXED_DT comment and assignment (:280-285). BAND_CEIL itself is at :286. | None. It misleads a reader of FIXED_DT. | Move the comment down to :286. | none (comment only) | CONFIRMED |
| 6 | low (perf) | `js/game.js:5092`, `:5742` | `S.pvA = paceVmax(c)` and `S.pvB = paceVmax(c)` run every tick for every car, the player included. Every reader checked (:5102, :5162, :5482, :5535, :5796, :5882, :5926) is AI-only (`!c.human` or `aiT` null for the human). | Negligible: 2 calls per tick for the player. | Gate both on `!c.human`. | The existing characterization spec (values unchanged). | CONFIRMED |
| 7 | low (perf) | `js/game.js:4906`, `:4913-4915` | On banked circuits (`bankPhys && c.x`), each car makes 3 `Tracks.banking` calls per tick (s, s+1, s−1) to get the lateral grade. | Small: 66 calls per tick with 22 cars. Not measured. | Cache the grade per node and x band, or take the ±1 m taps only when the banking varies along s. | A banking VM test comparing `S.lateralGrade` before and after. | CONFIRMED |

## Needs browser

| # | Cite | Mechanism | Probe |
|---|---|---|---|
| N1 | `js/physics/wall-clamp.js:52-54`, `js/physics/wall-end-face.js:50`, `js/race/damage.js:124`, `:137-147` | The end-face hold is intentional (#1623, `wall-end-face-vm.test.mjs:87-88`) and skips the whole first-strike block (:58-75): no `wallHits`, debris `wallImpact`, `notifyWall`, collision audio or shake. Damage.observe then runs after WallClamp and computes `sev` from the already-scrubbed `c.speed` (×FACE_KEEP 0.2). A face strike is therefore booked at about 1/5 of its severity and can fall under `WALL_MIN = 0.08` (no damage at all). Whether the silence is intended is unknown. | Drive the player into a pit-wall end face at about 50 m/s. Read the damage record, `wallHits` and the audio events. If confirmed, stash the pre-scrub speed (e.g. `c._faceSev`) for Damage.observe and fire the strike hooks once on the rising edge. |

## Refuted
- `tyre-model.js:600` vs `:875`: `wetness()` uses `max(1,dur)` and `arcFrac` uses a raw `dur`. Every arc builder floors `dur` at 1 (`weather-arc.js:187`, `:241`, `:542`), so the two cannot disagree. A side note, not judged: `arcFrac` handles the `arc.cell` dry-back tail and `wetness` does not.

## Checked clean
- The brake split's divisor `loadF + beta*loadR` stays above 0, because `axleTilt` clamps to ±0.9 (`tyre-model.js:359`).
- dt=0, speed=0, empty fuel, worn-out tyres and out-of-range tread are all guarded in tyre-model.
- `fit()` clears the per-set state.
- The GripSteer capSm reset holds.
- No per-tick allocations in tyre-model, player-forces, wheel-state or body-attitude (all pooled).
- The reverse slip sign and the low-speed substep blend are continuous.
- The BodyAttitude decay cache is safe across cars.
- WallEndFace handles the ds seam wrap and the `_prevS` reseed on restart, rescue and teleport.
- The WallClamp `wrapS` taps and the contact-geometry node wraps are correct.
- The pit limiter cannot be escaped through the tow gain (the :5641 bleed re-enforces pitV).

## Not covered
- `js/physics/aero-zones.js` and `brake-cue.js` beyond the contract audit; they have known rows in #7676.
- `game.js` 4866-4902 and the render-yaw tail 5278-5353, read only in part.
- The `trackFrom` predictor wrap (`game.js:6216`).
- The order of Damage.observe relative to WallClamp, beyond N1.
- `debris-*`, `incident-sim.js` and `collide.js`.
- `ai-*`, the AI arms of updateCar, and every Tracks.curvature caller outside the physics step.
- No node VM, browser or device measurement for any row.

## Batch proposals
| Batch | Rows | Files |
|---|---|---|
| A: WheelState consistency | 2, 3 | `js/physics/player-forces.js`, `js/physics/wheel-state.js` |
| B: tyre/consts tidy | 4, 5 | `js/physics/tyre-model.js`, `js/physics/consts.js` |
| C: updateCar player tick | 1, 6, 7 | `js/game.js`, `js/race/car-fields.js` (shared with open PRs #7647/#7654/#7695/#7698/#7699 on game.js; parallel is fine per D-033) |

Re-measure-by: 2026-12-30

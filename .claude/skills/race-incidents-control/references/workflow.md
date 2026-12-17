# Race-incidents workflow — debris, takeovers, cautions, common mistakes

Load from the SKILL.md index when the task needs this detail.

## Contents
- Workflow / Implementation
- Traces
- Common Mistakes
- Fresh reset evidence

## Workflow / Implementation

1. **Classify which authority owns the behavior.**
   - Visual shards, marbles, panels, and hazards belong in `DebrisWorld`.
   - Car launches, heavy car-car contact, and pile-ups belong in `IncidentSim`.
   - Flag decisions and overtake gating belong in `RaceControl`.
   - Planned mechanical failures belong in `Reliability`.

2. **Keep DebrisWorld writeback-free.**
   - It mirrors cars into Rapier as kinematic bodies and reads debris transforms
     back for rendering/hazard reporting only.
   - It must not write `px`, `pz`, `head`, speed, or `(s,x)`.
   - Gameplay-adjacent outputs are read-only scalars/state: hazards, panels,
     marble grip. The bespoke collision/barrier model remains authoritative.
   - Marble grip is the exception that feeds the player: SKILL.md, Marbles.

3. **Treat IncidentSim as the bounded exception.**
   - A takeover starts from a clear trigger and always hands back by settle or
     hard time cap.
   - Every pose write must be inside an active takeover and guarded by finite
     checks, teleport bounds, Rapier-world generation checks, and fallback.
   - On anomaly, revert to last-good bespoke state and hand control back.
   - Incident takeovers must explicitly invalidate affected laps/ghosts.

4. **Keep RaceControl read-only and host-owned.**
   - `RaceControl.update()` reads `DebrisWorld.hazards()` every `QUERY_EVERY`;
     the storm SC (`stormTick`) and a scripted `hold()` raise flags with no hazard.
   - It raises caution immediately but lowers with hysteresis/minimum hold and
     hard caps to avoid flicker or permanent neutralization.
   - In multiplayer only the host computes (step 4 of "SC never deploys").
   - The ONE place for the SC/overtake facts this file relies on:
     - OVERTAKE: the Safety Car / red flag disables it until the leader's next
       line crossing after it ends (`otHoldLap`, Art. B7.2.2), so `otEnabled`
       stays false up to a lap after GREEN; a yellow or VSC disables neither
       overtake nor active aero. LOW GRIP (wet: `TyreModel.treadFor` > 0) also
       disables it (B7.2.2(d)) and halves the active-aero trade (`aeroWetK` in
       `js/race/pace-math.js`). Overtake itself is `js/race/overtake-mode.js` (detection line,
       allowance).
     - SPEED CAP: race control never slows a car. game.js applies it live from
       `raceCtl.level` (`cautionV`; AI `holdCap`); under the SC the field QUEUES
       (B5.13): `RaceControl.scQueueFrac` sets each car's fraction of vTop (read
       the values there). Cars at SC pace with `level` 0 point at game.js.

5. **Preserve determinism.**
   - No `Date.now()` or `Math.random()` in debris, incident, caution, or
     reliability decisions.
   - Seed variation from game state: tick counters, car index, quantized `s`,
     incident sequence, round/driver keys.
   - Keep fixed insertion/order guarantees when interacting with Rapier.

6. **Inspect with the SKILL.md Hooks table** (`carAt(i).otEnabled` confirms overtake gating under cautions).

7. **Verify narrowly with the SKILL.md Commands; browser specs run in the PR's CI (`physics-core`).**
   - `race-control.spec.js` and
     `debris.spec.js` do NOT exercise IncidentSim; `collisions-deep.spec.js` /
     `collisions-deep-vm.test.mjs` switch every takeover OFF via
     `incident({flags})` to test the bespoke clamp, so a takeover change can
     break them through that hook.

## Traces

### Takeover never released (cars frozen / floating after a pile-up)

All in `js/physics/incident-sim.js`; `__apex.incident()` is `status()`.
1. `incident().count` / `incidents[].ticks` / `owned`: count 0 means no live
   takeover — the car is bespoke-stuck (next section), not owned.
2. `postStep(dt)` is the only progress path and game.js calls it EVERY tick,
   even with debris off (the unconditional `postStep(dt)` call in `js/game.js`;
   `preStep` only while `DebrisWorld.active()`). A paused or non-race state that skips the physics
   step also freezes the takeover.
3. Normal exit per car: settle (`pose.sleeping` or speed < `SETTLE_V` and spin
   < `SETTLE_W`) for `SETTLE_HOLD_S`, or `inc.elapsed >= WINDOW_MAX_S`
   (hard cap) → `handbackCar(inc, i, false, pose)`.
   `elapsed` advances by `dt`; a NaN/0 `dt` from the caller is the first suspect.
4. Anomaly exits → `handbackCar(…, true)` restores last-good `inc.good`/`snap`
   (`_fallbacks++`): world inactive or `worldGen()` changed, no/NaN body pose,
   teleport past `stepBound`, car retired/finished.
5. External release: `release(c)` (rescuePlayer, retireCar, `__apex.jump`)
   returns false when the car is not in `_owned`. `reset()` hands back ALL.
6. `c1Pileup` (`apex26.c1Pileup`) gates promotion; switching a
   kind off via `incident({flags})` (`setFlags`) also hands back that kind's
   live takeovers as anomalies — the quickest A/B for "is it the takeover?".
Tests: `incident-gate.test.mjs` (`incident window scales with time, not car
count`, `postStep hands a finished car back…`, `a world-generation handback…`).

### Incident reset is a no-op after handback

`IncidentSim.reset()` (`js/physics/incident-sim.js`) only hands back entries in
`_incidents`. Once the takeover settled or hit its time cap that list is empty, so
`incident({reset:true})` does nothing yet still returns a success-looking `status()`.
A car stuck *after* handback is bespoke-model state (off-track, low speed, bad
heading): use `__apex.resetPlayer()` or `__apex.jump(frac, speed, x)`. Reach for
`incident({reset:true})` only while `incident().count > 0`.

### SC never deploys

**"SC never deploys" checklist** (runs headless through `createGame()` in `tools/lib/game-vm.cjs`. Debris needs the
opt-in `createGame({track, rapier:true})`, then `apex.debris(true)` and `await sandbox.DebrisWorld.ready()` (pattern:
`tests/unit/game-vm.test.mjs` "reset clears caution holds…"); without `rapier:true` the dynamic `import()` has no VM
loader, so step 2 reads `active:false` and `caution({hazards:true})` reads 0. Browser presentation is separate; the
gating logic is pinned by `node --test tests/unit/race-control.test.mjs`, focused rules tests, seconds):
0. `RaceControl.update` early exits: not racing (`G.state` other than race), Time Trial or quali → reset, no
   flag ever (a T1 pile-up in quali flies nothing); a WATCH replay owns the snapshot; a peer that does not
   `ownsRaceControl()` computes nothing; and the hazard query runs only every `QUERY_EVERY`.
1. `caution().enabled` — while false no flag the sim raises flies, the storm SC included (default: `readCaution` in `race-control.js`); `caution(true)` or the CAUTIONS race setting turns it on. The switch also gates OVERTAKE lock-out. A scripted `hold()` flies either way.
2. `debris().active` — the hazard loop needs `DebrisWorld.hazards()`, and `update()` returns early (level frozen, only the hard cap ages) while `DebrisWorld.active()` is false AND no car is stopped on track (a `StoppedCars` picture, `js/race/stopped-cars.js`, keeps it running): `apex26.debris` is `"1"`, and the Rapier wasm must have loaded (`_loadState === 2`; a trapped step latches it off). The storm SC (`stormTick`, run before this check) needs no debris.
3. `caution({hazards:true})` — hazard `total` vs `YELLOW_MIN` (one sector) / `VSC_MIN` / `SC_MIN`, and `RED_MIN` on
   `redTotal` (needs ≥ 2 source cars), all in `js/race/race-control.js` (read the values there).
   3a. What counts and when it drops out: SKILL.md "What `hazards()` counts". Sample `caution({hazards:true})`
   every 0.25 s through the settle window and report the PEAK; a below-`SC_MIN` peak after a big pile-up is a
   hazards() design gap (cars are not hazards), not "works as designed" — say so instead of retuning a threshold.
   3b. Stopped cars are a second source: `js/race/stopped-cars.js` (`StoppedCars.picture`) adds to `caution().total`
   but not to `caution({hazards:true})`, which returns `DebrisWorld.hazards()` only.
   3c. `debris({burst:n})` spawns at the PLAYER with NO `sourceCars`: a burst repro can reach SC but never RED.
4. Multiplayer: only the **host** computes flags; guests adopt host `apply()`.
   **`__apex.net()` does NOT carry caution** — compare `__apex.caution()` on
   BOTH peers. Guest green while host shows VSC (roles correct via
   `__apex.net().role`) means the guest failed to adopt `EV.CAUTION` via
   `apply()`. Headless proof: loopback + inject caution, then read both sides.

### SC deploys but never comes back in (stuck out)

Read `__apex.caution()`: `level`, `sinceT`, `cause`. `held` is not in the hook result (a held flag shows its own `cause`, "STORM" for the storm).

**"SC deploys but never comes back in" (stuck out)** — all in `RaceControl.update()`, pinned by `race-control.test.mjs` ("a stuck hazard cannot neutralise the race forever", "a frozen flag still AGES", "hold(): a scripted flag flies past the SC cap"):
- Normal exits: hazards fall below SC_MIN and `sinceT >= MIN_HOLD` (`SC_HOLD` 45 s for a safety car, #5893) lowers it a level at a time, or the hard cap (`SC_MAX` for VSC/SC, `YELLOW_MAX`) forces GREEN even with the hazard picture intact, then `CAP_REARM_HOLD` suppresses a same-level re-raise from that stale picture (an escalation still flies). A flag that outlives `SC_MAX` of `caution().sinceT` is therefore not the hazard loop: look for a `held` flag.
- `held` = max of the script's (`G.holdCaution` from `js/race/real-race.js`) and the storm's (`wxHeld`, cause "STORM"; `rehold()`): exempt from the cap and MIN_HOLD. The script's lasts until `hold(0)` (a real-race replay that never releases keeps the SC out); the storm's until the storm eases or its window (`Storm.SC_START_S` / `SC_ROLL_S`) ends (`storm-weather.test.mjs`, `storm-vm.test.mjs`). Hazard-loop inputs cannot lower it.
- Debris going inactive or CAUTIONS switched off mid-flag freezes the LEVEL but it still ages to the cap (`capDropIfExpired`); `caution(false)` drops it at once.
- "Back in" for the player is two separate things: the flag (`caution().level`) and the OVERTAKE hold / game.js speed cap (step 4).
- Guest: green on the host but SC on the guest = missed `EV.CAUTION` (`apply()`); `update()` returns early for guests, so only a host message clears it (`reset()` clears it when `G.state !== "race"`).
- Repro in the VM (`g = await createGame({track:"monza"})`): `g.apex.caution(true); g.apex.caution({force:3, cause:"X"})`.
  The force only sets the hold (`RaceControl.hold()`); `update()` raises the flag, so it reads level 0 (GREEN)
  until a step runs. Then `g.step(n)` past `SC_MAX` of sim time, reading `caution().level`/`sinceT`/`cause` AND asserting
  `g.G.state === "race"` on every read: the default race reaches `results` around 130-140 s of sim time, and
  `update()` then resets to GREEN, which reads like a dropped hold. `caution({force:0})` releases it. A hazard-raised
  flag needs `rapier:true` (checklist above). Pattern: `tests/unit/agent-hooks-vm.test.mjs` "caution({force:3})…".

### Red flag → restart (wrong order, frozen field, OVERTAKE back too soon)

RED is never scripted (`hold()` clamps to SC) and never networked (a networked race holds an SC instead): it needs
`RED_MIN` on `redTotal`, i.e. ≥ 2 source cars (`js/race/race-control.js`).
1. RaceControl: phase `stopping` for `RED_STOP`, `held` until `RED_STOP + RED_HOLD`, then exactly ONE restart
   request (`restartQueued`; `takeRestart()` consumes it).
2. Order: `syncRedOrder()` in `js/game.js` runs after every `raceCtl.update`/`apply` and snapshots the running
   order into `redOrder` once at the flag, so passes made braking for the red do not stand; it clears `redOrder`
   once no red or queued restart needs it. A wrong restart order starts here.
3. Restart: the race tick's `takeRestart()` → `clearHold()` → `redFlagRestart()` re-grids by `redOrder` rank,
   rewinds the LEADER's lap (others keep the laps they were down), re-arms the lights (standing restart) under
   `Scopes.enter("race", {why:"restart-red"})` (never raceCtl: `raceCtl.rewound()` carries the OVERTAKE hold). It
   declines once any car has finished → `redOrder.clear()` and scope `restart-declined`.
4. OVERTAKE returns at the leader's first crossing after the restart (`otHoldLap`, Workflow step 4).
Tests: `race-control.test.mjs` ("the red procedure: stopping, held, then exactly ONE restart request…", "after a red
flag OVERTAKE returns…", "a red flag whose restart is declined…", "game.js redFlagRestart lowers the hold only…"),
`red-flag-pit-vm.test.mjs`, `red-flag-fuel-vm.test.mjs`, `scopes-vm.test.mjs`.

## Common Mistakes

- Letting DebrisWorld "help" collision response by moving a car; that belongs to
  the bespoke model or bounded IncidentSim only.
- Adding an IncidentSim path without a hard handback cap and last-good fallback.
- Changing tire grip/friction ellipse from IncidentSim; the header forbids it.
- Computing race control on guests (step 4 of "SC never deploys": host only).
- Lowering flags directly on hazard count with no hysteresis, causing flicker as
  debris despawns.
- Assuming `RaceControl.update()` slows cars: it only sets the flag and gates
  overtake; the speed cap is game.js's (Workflow step 4).
- Using wall-clock time or global random sources, breaking seeded determinism.
- Reporting a timeout-shaped CI browser failure as logic before checking load
  (AGENTS.md rule 7) and re-dispatching the group yourself (`remote-group.mjs` is Bryce's opt-in).
- Trusting a clean `incident({reset:true})` return: see "Incident reset is a no-op after handback" above.

## Fresh reset evidence

Use `createGame({track:"monza"})`, `a.headless(true)`, then
`a.reset(0.1,30,0,42)` for fixed-step caution/ownership tests. Fresh episode reset
clears prior caution/hold/restart gates before re-arming the scenario; verify
GREEN after a deliberately held flag. Flags and episode ownership are VM
contracts. Actual Rapier wasm/body motion and displayed cautions need their
specific activation/browser evidence. Close the VM in `finally`.

# Apex 26 — physics

The driving model, the pace discipline, active aero and overtake. Extracted
from the agent brief. `AGENTS.md` states the two rules that constrain code
elsewhere — the `vTop()`/`vStd()` rule and "the arc must not reach the
driver" — and THIS doc owns the curvature channel table (§Curvature
channels below; `tests/unit/curvature-channels.test.mjs` asserts every
consumer file appears in it). For years each doc deferred the table to the
other and it existed nowhere.

---

Per-axle bicycle model. Key tuning variables are the fields of the
`driveTune` bag (`js/physics/drive-tune.js`, `DriveTune.create()`, held by
game.js as `driveTune`): `WHEELBASE`, `STEER_EXPO`, `STEER_MAX_SLIP`,
`STEER_SPEED_REF`, `DRIFT`, `ROAD_FOLLOW`, `PLAYER_GRIP`, `FRONT_GRIP`,
`YAW_DAMP`, `YAW_INERTIA`, `PACE`. Modify via
`__apex.setPhysics(o)` for A/B tests. The model's immutable constants (`VMAX`,
`ACCEL`, `BRAKE`, `LAT_MAX`, `LONG_GRIP`, the `X_*` aero pairs, the ERS/OT
windows, …) live in `js/physics/consts.js` (global `PhysicsConsts`),
destructured once by game.js at eval time — anything a slider or `setPhysics`
can change is a `driveTune` field or a `let` in game.js.

**`PACE` is a ground-speed scale, not a speed cap.** The OVERALL SPEED slider
scales the car's real m/s (and the accel curve) — nothing else. Everything else
measured in speed is pace-normalised through two helpers in `js/race/pace-math.js`
(`PaceMath.create`, which game.js destructures; it reads `driveTune.PACE` through a getter):
`vTop()` (where the envelope tops out in m/s — divide by it to normalise) and
`vStd(v)` (that speed on the standard `PACE` 1 scale — compare hard-coded
thresholds against it). So `VMAX`, `GEAR_TOP`, `TAPER_LO/HI`, `GRASS_V` and
`STEER_SPEED_REF` all keep their literal values, while the gearbox still sweeps
1→8, the tach its whole band, and the dial 0 → ~259 km/h at *every* setting.
Only lap times move. **Adding anything that divides a speed by `VMAX`, or
compares one against a literal, means picking `vTop()` or `vStd()`** — a bare
`VMAX` there silently makes the slider shrink the player's envelope again.
`__apex` hooks stay raw m/s; `obs().dashKph` is what the dial reads. True force
constants (`LAT_MAX`, `BRAKE`, `LONG_GRIP`, `ACCEL`) are deliberately absolute —
that is what makes low pace more forgiving.

**`aStd()` is `vStd()` for ACCELERATION, and it is needed for the same reason.**
`PACE` multiplies the accel curve exactly as it multiplies ground speed
(`axEstTarget` is `ACCEL * PACE * …`), so an acceleration compared against a
hard-coded number is pace-sensitive in precisely the way a speed is. It is
written as the divisor (`a / max(PACE, 0.05)`) rather than `vStd`'s
`VMAX / vTop()` round trip, so at PACE 1 (notch 14) it is the identity to the bit. This
shape is easy to miss because the lint only sees `.speed`: A16's launch-smoke
defect was reached sideways, by flagging the speed window on the same line.

**The slider is GEOMETRIC: `pace(n) = 1.06^(n - 14)` over 19 notches**, a uniform
6 % per notch, defaulting to notch 11 (0.840) with the 1.0 reference exactly
reachable on notch 14. The original piecewise-linear grid had steps of 14-25 % below
the default and 4.8-6 % above, so the half of the slider a player wanting a
calmer car had to use was the half with no resolution. Pace is a multiplicative
scale, so a ratio is its natural unit — which is also why the v2→v3 store regrid
measures "nearest" in LOG space; in absolute pace the two fastest old settings
collapse onto one new notch. See `docs/research/PHASE-C-SLIDER-DESIGN.md`.

**Known absolute-speed exceptions (reviewed 2026-10-09).** Four terms were
reviewed against the rule above; (1) has since been scaled, and (2) to (4) still
read raw numbers and are left as tuning. (1) The ERS deploy accel is now
PACE-scaled like every other accel term (sha `734e4ee1`):
`deploy = DEPLOY_A * pace.k * deployTaper(c)` (`js/game.js`, `DEPLOY_A` 3.0 m/s²
in `js/physics/consts.js`), so the boost keeps the same ratio to the engine's
accel at every OVERALL SPEED; there is no low-pace bias left to compensate. (2) After #1266 moved
the front tyre peak to `CURVE_PEAK_X_F`, `pastF` / `frontUtil`
(`js/physics/player-forces.js`) and GripSteer's `alphaPk` (`js/physics/grip-steer.js`)
read `CURVE_PEAK_X_F` (M42); `frontUtil` is 1.0 at the true front peak. (3) The AI
closing-speed margins of 1/2/3 m/s and the 72 m mirror cap in
`js/physics/ai-drive.js` are raw, where `queueBrake`, `otFireRate` and `passReach`
are pace-scaled. (4) The speed-scaled yaw damp (`SPEED_YAW_LO`/`HI`, 50/65 m/s in
`js/physics/player-forces.js`) compares the PACE-scaled world speed with raw
literals; scaling it is bit-identical at pace 1 but moves three of the four
characterization scenarios at the default slider (pace 0.84), so it stays as
tuned (the verified patch is parked on `handover/bughunt-10.1-speedyawdamp`).
None of these is a defect to chase; a new reader of any of them
should treat the raw number as the intended tuning.

**Lateral tyre curve** (`TyreModel.lateralCurve`, `js/physics/tyre-model.js`):
each of the player's axles turns `x = cs·α/mu` into a normalised force whose
peak force is exactly `mu`. The FRONT (no `hold` argument) is `sin(k·x)` with
`k = (π/2)/CURVE_PEAK_X_F = 10.5/8.5 ≈ 1.235` up to its peak at
`x = CURVE_PEAK_X_F ≈ 1.272` — slope ≈ 1.235 at the origin, not 1, so the
front's linear range is ~24 % stiffer than `CS_FRONT` alone says — then a
Gaussian fall to `CURVE_FLOOR` (0.75) of width `CURVE_FALL_W` (1.4): ≥ 0.97 of
peak out to x ≈ 1.77, 0.80 at x = 3, the floor by x ≈ 5. The REAR is `sin(x)`
(slope 1, so `CS_REAR` keeps its meaning) up to `x = CURVE_PEAK_X` (π/2), and
holds its peak out to `CURVE_HOLD_R` (2.6) before a gentler fall
(`CURVE_FALL_W_R` 2.0) to `CURVE_FLOOR_R` (0.80): with the front's fall on
both axles, full lock while coasting at 32–44 m/s spun the car, because the
rear's peak slip angle is only 6–7° without aero and every turn-in overshoot
carried it past the peak. It replaced `tanh(x)`,
which saturated and never fell, so an overdriven front kept 100 % of its force
at 16° of slip and a flick at full lock cost nothing. The peak slip angle is
`peak·mu/cs` (front `CURVE_PEAK_X_F`, i.e. 8.5/10.5 of the figures that follow; rear π/2) — at π/2, about 9–11° front and 8–9° rear at 45 m/s, lower at low speed,
rising with aero load as it should. Never negative, never oscillating (a Magic
Formula with a sharpening E goes negative at spin-sized slips, which this model
reaches). The front-saturation haptic fires at `x > 1.15`, i.e. before the
peak; a rear haptic fires past the rear's peak. `c.frontUtil` / `c.rearUtil`
(the coach, `obs()`) are `x / peak` — front peak `CURVE_PEAK_X_F`, rear
`CURVE_PEAK_X` (π/2) — 1.0 at that axle's peak, above it past — because
`|Fy| / mu` is not monotonic any more. Measured shapes and the
literature: `docs/notes/PLAYER-PHYSICS-RESEARCH-2026-09.md`; the shape is
locked by `tests/unit/player-dynamics-vm.test.mjs`.

**Frame (one basis, everywhere).** `+vLat` is the car's RIGHT and `+yawRateCur`
turns the nose right (`head -= r·dt`); for a heading `(fx, fz) = (sin h, cos h)`
the right vector is `(−fz, fx)`, the same side as the track's `r = t × up`.
The world writeback (`game.js`), the contact plane (`collide.js` `body` /
`pushVelocity`) and the Rapier promote/handback (`incident-sim.js`) all map
`vLat` along that vector. Until 2026-10-04 all three used `(fz, −fx)`, the LEFT
vector: the body-slip angle was mirrored in the world (β_world = −β_dyn; a
slide swung the car toward the apex) while every yaw/slip/force number was
unchanged. Pinned by `player-dynamics-vm` ("the world path carries the body
slip"), `contact-geometry` and `incident-gate`.

**Combined-slip (friction ellipse), per axle**: `LONG_GRIP = 34 m/s²` is the
longitudinal axis of the traction circle and each axle pays for what IT does.
Braking charges both axles from the smoothed deceleration `axEstSm` (split by
brake bias below; 1/1 at `BB_REF`), so easing off the pedal hands grip back
continuously and trail-braking rotates the car. **Brake stability**
(`BRAKE_STAB*` in `js/physics/consts.js`, the rear brake-by-wire): once the
rear is loaded past 0.55 of its tyre peak, the pedal's rear share eases toward
0.2 by 0.8 and the front takes on half of that relief. A straight-line stop
never engages it. Without it a stamp on the brakes at the cornering limit took
the rear's grip twice (the pedal AND the load moving forward) and spun the car
toward the apex (owner report 2026-09-29; `player-dyn.mjs` `midCorner_*`: 22°
of rear slip against 4.5° coasting, now 5.8°). **Brake over-rotation**
(#6573, `BRAKE_OVER_*` in `js/physics/player-forces.js`): brake stability
gates only the pedal's share, so the load moving forward still unloads the
rear. With factory parts at ×1.0 (§Parts parity) no car had the grip reserve
that hid it, and a mid-corner stamp slid the rear past the front (shipped seat
18.2° and yaw +29 %, pin 14.5° and +16 %). While the pedal is in, an extra yaw
damp engages as the rear's slip angle runs past the front's (0 up to 0.35°
beyond, full at 1°, gain 80/s per `YAW_DAMP`, applied implicitly so it cannot
flip the yaw rate's sign), and the car pushes wide instead
(`trail-brake-turnin.test.mjs`: rear ≤ 8°, yaw rise ≤ 15 % on every seat). A
braked turn-in stays inside that 0.35° and keeps its rotation: at DOWNFORCE 1.3
an onset at equal slip clamped a full-pedal turn-in to 0.964× a coast; the
0.35° onset reads 1.049× (#8153). It reads only the
axles' own slip angles, never the road. Engine braking — the coast
part of a deceleration, `brakeMix` ramps the pedal's share in from coast drag
to 1.5× it — and the THROTTLE charge the driven rear only: the undriven front
spends nothing on the pedal, so a planted throttle at the limit of a slow exit
lightens the rear's lateral grip and the car rotates (power-on oversteer,
emergent). The throttle charge is a fraction of `LONG_GRIP`:
`clamp(THR_VK / vStd, THR_FLOOR, THR_CAP)` (14 / 0.34 / 0.62 in
`js/physics/consts.js`) — traction-limited at ≤ 23 m/s, power-limited (an
engine's P/v) above, floored so planting the throttle mid-corner spends grip
even when speed-limited; ERS deploy adds on top. Full brake is still the bigger
bill (`BRAKE` 22 / 34 ≈ 0.65). Each axle's `sqrt(1 − axFrac²)` scales its own
`mu`; `physState()` exposes `axEstSm`, `axFrac` (the larger axle) and
`slipFactor` (the rear's, which the engine audio reads).
**Grass longitudinal forces** classify road, kerb and the separate pit ribbon
before integration. Grass limits drive and brake traction by the same surface
multiplier used for lateral grip. Passive rolling resistance is a separate
force: `min((1 - surfaceMu) * 24, roadBrake * .75)`, applied only above the
pace-scaled crawl speed and never adding speed. Pedal braking uses the lesser
of surface grip and the remaining `.95 * roadBrake` budget after this drag.
The drag cap leaves pedal authority below crawl speed, and the combined budget
keeps full braking below tarmac even with weak parts or worn tyres, while
full-throttle excursions still bleed speed. The axle estimate uses
the same surface-limited pedal force. The old `20 + offDepth*28` scrub plus full
road braking made grass a stopping shortcut (70→30 m/s at Monza: 90.886 m road
versus 37.732/28.701 m shallow/deep grass). That model is replaced, not its
regression thresholds weakened. `player-dynamics-vm` compares actual braking at
all 19 pace notches, two brake strengths and fresh/worn tyres; `offtrack-vm`
retains the 80→below-60 m/s full-throttle excursion requirement. This remains a
bounded game surface model rather than a soil simulation.

**Brake bias** on the SETUP sheet scales pedal demand under braking.
The front scale is `bb / BB_REF` and the rear scale is
`(1 − bb) / (1 − BB_REF)` (`BB_REF = 0.56`, `js/garage/setup-tune.js`).
At the reference bias both scales are 1. The axle fractions can still differ
because of brake stability, engine braking and throttle demand. In the
legacy grip calculation in `js/physics/player-forces.js`, `bbSlipF` and
`bbSlipR` are the front and rear grip multipliers. `c.slipFactor` reports
the rear value. Forward bias spends
the front's circle (entry understeer); rearward lightens the rear (rotation).

**Load sensitivity** (2026-09-16, `LOAD_SENS` in `js/physics/consts.js`).
`muF`/`muR` used to scale linearly with axle load; each now carries
`1 − LOAD_SENS·(load/static − 1)`, so the loaded axle gains less than its
share and the unloaded one loses less. Static balance is exactly unchanged
(the factor is 1 at rest) and the pair under full braking has ~1.3 % less
lateral grip than at rest — the braking front's gain trimmed, "hard braking
mid-corner understeers" made slightly firmer. (The post-peak drop that landed
with it, a 12 % smoothstep on `tanh`, was superseded by the peaked curve
above in the same day's merge; `tests/unit/physics-rows-vm.test.mjs` pins
both.)

**SECTOR ERS PLAN (#1580, `js/race/energy-plan.js`).** The player may set a
policy per timing sector in Race Settings (ERS SECTOR 1–3): MANUAL, DEPLOY or
SAVE. At each sector entry, DEPLOY switches BOOST on and SAVE switches it off,
so the battery harvests. Either way it asks for the same toggle a BOOST press
makes, so the battery, box, caution and limiter gates still apply, the input
ghost records the flip, and the player can press BOOST to override until the
next entry. MANUAL ×3 ships and changes nothing. Time trial ignores the plan.
`__apex.ersPlan()` reads it and sets it for the session.

**ACTIVE AERO (X-mode / Z-mode)** is the THIRD straight-line lever, next to
BOOST (spends the battery) and OVERTAKE (an extra 0.5 MJ allowance earned at the detection line). It adds
NO thrust and spends NO energy — it trades **downforce for drag**, the 2026
moveable-wing rules. Z-mode (the default) is flaps shut and full downforce;
X-mode is flaps open, `xVmaxGain(c)` on top speed and `xCoastCut(c)` off the
coast drag, paid for with `xDfLoss(c)` of the `DOWNFORCE` aero-load term.
Nothing else in the grip model changes.

**THE SIZE OF THE TRADE IS THE AERO PART'S.** All three were single constants,
which gave a Monza-spec sliver and a maximum-downforce floor exactly the same
deal — backwards, because a big wing has more drag to shed AND more downforce to
lose. `Parts.aeroLoad(setup, team)` reads the resolved aero option's own
`cornering` and normalises it against the catalog's span (0 = `minimal`,
1 = `ground_effect`; derived from the catalog, so a new option re-scales the axis
rather than clipping). The car carries it as `c.aeroLoad`, and each constant
became a `_LO`/`_HI` pair interpolated by it. AI cars now carry their works
`FACTORY_PRESETS` load (Williams low-drag vs McLaren flex); the MY TEAM
teammate carries the player's saved build instead. A car that still
has no resolved setup falls back to 0.5 via `aeroLoadOf`. `AiDrive.houseStyle`
reads `team.stats` (career `tdev` via `Career.teamStats` baked as `c.houseStats`),
then seat 0 attacks / seat 1 holds; `ordersMul` stops #2 diving #1 and lets #1
through. AI corner `vLim` scales with that same `aeroLoad` (±`AI_WING_GRIP`/2,
±4 % at the catalog ends; it was ±8 % before #5791); harvest/overcharge maps shift `wantBoost`; hold cars mix less
racing line and may keep Z-mode. Player `mods.braking` now reaches `axEstTarget`
so garage brakes spend the friction ellipse. Measured end to end:

| aero part | load | top speed | downforce given up | net grip at 70 m/s |
|---|---|---|---|---|
| `minimal` | 0.00 | +5.5 % | 42 % | −26.9 % |
| `medium` | 0.41 | +9.6 % | 57 % | −36.3 % |
| `ground_effect` | 1.00 | +15.5 % | 78 % | −49.9 % |

Net grip is `(1 + D·(1 − loss)·q²) / (1 + D·q²) − 1` at `D = DOWNFORCE` 1.88 (#14132; it read −23.2 / −31.4 /
−43.0 % at 1.3): the same share of a bigger aero term, so open flaps cost more grip in a fast corner. The
lateral μ is `LAT_MAX·(1 + DOWNFORCE·min(1, (v/vTop)²))` for the player AND the AI (`AI_DF` reads
`PhysicsConsts.DOWNFORCE`), keyed on speed only: ~1.9 g at rest, ~4.7 g at 230 km/h; Suzuka Spoon 170 km/h
vs a real 186 (`tools/check/corner-speeds.mjs`, `tests/unit/speed-keyed-downforce-vm.test.mjs`).

The SETUP sheet's rake (rear minus front ride height, from the team's default)
adds `RH_GAIN = 0.06` of load per unit of rake ON TOP of the wing's normalised
load, clamped to [0, 1] — the untouched car and every AI car read exactly the
table above; the cost is that a max-wing car gains nothing from more rake. The
anti-roll bars fold into the four-channel contract through `Parts.getMods(…,
tune)` (stiffer overall: cornering up, accel down; stiffer front: braking up,
accel down; ±5 % clamp), and are exactly 1.0 at the works sheet.

The big-wing car has the LOWEST base top speed and the biggest gain from opening,
so X-mode partly buys back the straight-line speed the wing costs — which is the
real trade, and the reason the two ends are worth choosing between.
That is the PLAYER's trade: the base top-speed cost is the aero part's
`mods.speed`, and AI cars carry no part mods. So an AI car's X-mode reads the
NEUTRAL wing (`xLoadOf` in `js/race/pace-math.js`: `human === false` → 0.5), and
its wing buys only the `AI_WING_GRIP` corner share (#5791, Bryce's `decision: b`: the
wing alone had made the field 4-6 s wide at Monza) and pays for it in top speed
through one rule, `AiDrive.wingDrag` (#15215; §AI aero grip).
`physState()` reports `aeroLoad`, `xVmaxGain`, `xDfLoss`, `vmaxNow`, `aeroGrip`
and `aeroDf`, so none of this has to be read out of `updateCar` again.

### AI aero grip: two rules on purpose

The player and the AI read a wing's grip through DIFFERENT rules, and that is a decision
(Bryce's `decision: 7248-P2c A` on #7148; review #7248 §P2c), not drift to merge away:

- **Player** (`js/physics/player-forces.js`, `aeroGrip`): speed-dependent,
  `1 + DOWNFORCE·aeroDfMult·min(1, (v/vTop)²)` × the wake's `dirtyMul`, feeding the slip
  model's `muBase`. The wing's load moves the downforce itself.
- **AI** (`AiDrive.aeroGrip(load)`, `js/physics/ai-drive.js`): setup-only,
  `1 + (aeroLoad − 0.5)·AI_WING_GRIP` (±4 % at the catalog ends), a calibrated
  competence term of the kinematic AI model. Its speed term is separate (`AI_DF` in
  `AiDrive.lateralScale`), so the planner (`brakeTarget`, `cornerSpeed`) and the lateral
  step read one envelope. `aeroGrip()` is the rule's one home; `lateralScale`,
  `lateralScales` and `brakeTarget` call it (#7258).
- **The AI wing's price** (`AiDrive.wingDrag(load)`, #15215, Bryce's `14936-G1 A`):
  `1 − (aeroLoad − 0.5)·WING_DRAG_K` on the AI's top speed, `WING_DRAG_K` 0.03 (±1.5 % at the
  catalog ends, 1 at the neutral wing). The race (`vmax` in `js/game.js`) and qualifying
  (`Quali.carLap`) both call it, and `BAND_CEIL` still caps the product. On track the player
  never reads it: a human pays through the part's `mods.speed`. A human seat's SIMULATED
  qualifying time reads its seat's works wing, for grip and drag alike.

The wing is a circuit trade for the AI, close to neutral over the calendar. Wing 0 → 1 on one
car (Gasly's), NORMAL, all 52 circuits, as lap time gained (+) or lost (−):

| | calendar mean | Monza | Monaco | circuits where wing costs time |
|---|---|---|---|---|
| qualifying model | +0.2 % (was +1.3 %) | −0.3 % | +1.1 % | 14 (was 0) |
| driven solo lap | +0.8 % (was +2.0 %) | −1.2 % | +1.3 % | 7 (was 0) |

Folding the player's rule into the AI (or back) changes every AI lap time and the field
spread calibration (#5791); either change is its own decision.

**DAMAGE → HANDLING (#1578, opt-in, Race Settings › DAMAGE: HANDLING; ships
DISPLAY).** `js/race/damage-handling.js` is the one setting-gated read of the
Damage readout. ON, the local car's broken front wing scales the FRONT axle's
share of the aero-load term above (up to −60 %), the rear wing the rear (−60 %),
floor damage both (−30 %), and a suspension knock costs both axles 5 % of their
mechanical grip. PlayerForces multiplies `muF`/`muR` by the resulting ratios
(`physState().damageAxF/damageAxR`). With the option OFF, `ctx.damage` is null
and both ratios are exactly 1. Aero load scales with v², so a broken wing is
felt at speed: in the VM skidpad at 72 m/s and 0.8 lock, a lost front wing takes
ay from 3.63 to 2.79 g, and at 20 m/s it barely moves it. A completed pit stop
repairs it. AI cars keep the readout-only contract.

`c.aeroX` is the FLAP TRAVEL (0..1) and is what every consumer reads — physics,
HUD and the wings' own moveable ELEMENTS. Per the 2026 rules every element
except each mainplane rotates, and both wings actuate together: at the default
downforce level that is the front cascade's top two flaps plus the rear wing's
top two planes — four elements, all driven by the one `aeroX`. They are NOT
baked into the car mesh; `Car3D.aeroFlaps()` hands them out as canonical hinged
specs (leading edge at the origin) and `drawAeroFlaps` places them, so the car
at rest is geometrically identical to the old fixed wing. `Car3D.buildFlapGeom`
runs the SAME `addWingFoil` emitter the baked wing uses and both read one
table, so they cannot drift apart. Closed = the element's own incidence plus
`Z_BITE`, CLAMPED per element against the measured nose underside (`NOSE_UNDER`)
so nothing ever swings into the bodywork; open = flat. `X_OPEN_RATE` is set by
the FIA's 400 ms transition cap, not by feel. The GARAGE turntable shares the
same draw, so its ACTIVE AERO button shows the real geometry at real angles.

`c.xOn` is the switch and `c.xArmed` whether the car is allowed the mode here at
all. Allowed means **inside an ACTIVATION ZONE**: the FIA approves fixed zones
per circuit and the standard ECU refuses to rotate the wings outside one, so
`AeroZones.create(G).build()` (`js/physics/aero-zones.js`, wired into game.js as
`aeroZ`) scans each built track for contiguous runs under `X_ZONE_K`
and keeps those longer than `X_STRAIGHT_T × X_ZONE_VREF` (210 m — the game rule's
three seconds at racing speed). On a circuit with an FIA turn-pair table
(`AERO_ZONE_TURNS`) a zone is instead every such run between the two apexes
MERGED into one span, so it also covers the curved gaps between them: the
`X_ZONE_K` bound holds for each run, not for the whole zone (Albert Park
T8–T9: a bend of r ≈ 92 m inside the zone, #5783 K1). Zones are measured against a FIXED reference
speed, never the car's, because they are a property of the circuit and the
OVERALL SPEED slider must not redraw them. A circuit whose longest straight
misses the minimum gets **no zones and no active aero** — that is MONACO, and
`tests/specs/aero-zones.spec.js` pins it. Zones can WRAP the start line, so
`aeroZones()` exposes `midFrac` and every consumer should use it rather than
averaging `startFrac`/`endFrac`.

Braking or leaving the zone shuts the flap AND drops the switch, and
`X_CLOSE_RATE` (8.0/s) is ~3× `X_OPEN_RATE` (2.6/s) — the downforce comes back faster than it
left. The HUD chip counts the next zone down in metres like a DRS board, and
reads `NO AERO ZONE` (struck through, button faded) on a circuit that has none.

**MANUAL or AUTO** is a pause-menu setting (SETTINGS ▸ DRIVING, next to GEARS —
it is a control preference, not a property of the event, which is why it is not
in RACE SETTINGS). On AUTO the wing takes every zone by itself and the AERO
button is **removed from the dock**, not greyed: the survivors close ranks,
which the flex dock can do and the old absolutely-positioned stack could not.
`store.get("aeroMode")`, `__apex.aeroMode()`, `raceAeroMode` in game.js.

Adding a consumer? Read `c.aeroX` (or `aeroDfMult(c)` for the downforce
multiplier) — **never `c.xOn`**. The switch is not the wing.

**OVERTAKE IS NOT ACTIVE AERO, and the two sets of rules must not be crossed.**
Overtake mode is 2026's successor to DRS as the *proximity-gated* overtaking aid,
so it inherits DRS's safety restrictions; active aero inherits none of them.

| | ACTIVE AERO (X-mode) | OVERTAKE |
|---|---|---|
| proximity to the car ahead | **none** — leader and backmarker alike | under `OT_GAP` (1 s) AT THE DETECTION LINE |
| where | inside an ACTIVATION ZONE only | anywhere on the lap after it was earned |
| opening lap | **available** | disabled until the LEADER completes lap 1 |
| under the Safety Car / red | available | disabled (and not earned) |
| LOW GRIP (wet: treaded tyres) | disabled in normal-grip-only zones, half the trade elsewhere | disabled |
| circuit with no zones | unavailable (Monaco) | available |

**THE 2026 OVERTAKE RULE** (FIA 2026 F1 Sporting Regulations Section B Issue 09,
B7.2.3(c); `js/race/overtake-mode.js`). One DETECTION LINE per circuit — 90 % of
the lap from the timing line unless the circuit def sets `otDetectFrac` (authored
like every frac-keyed table, so it goes through `TrackSpace.sceneryFrac` and
honours `def._sceneryShift`; ten circuits set it from the FIA 2026 event maps).
A car under 1 s behind the car ahead ON THE ROAD when it crosses that line is
EARNED (`c.otEarned`); at the next timing line (the lap counter ticking) it is
GRANTED an allowance for that one lap (`c.otE`), which lapses unspent at the
next line. Granting on the timing line is the GAME'S SIMPLIFICATION: the
regulation's Activation Line is set per circuit (B7.2.1(b)(ix); the event notes
put it at e.g. Monza T11, Spa 130 m after T19).
Energy: `c.energy` is the
battery as 0..1 of the Energy Store's 4 MJ window (`ES_MJ`), so the 0.5 MJ
(`OT_MJ`) allowance is 0.125 of the same unit — held SEPARATELY (it is an extra
allowance, not a battery draw) and spent at the rate that empties it over
`otTimeFor(c)` seconds of push (3.2–5.2 s by the ERS part), because Overtake's
push is the profile ABOVE the normal taper, not a second full deploy. So a full
allowance is exactly the push the game was tuned to; what changed is where it is
earned and that there is no lockout. The player's button TOGGLES it (the input is
an edge, like BOOST; a second press stops and keeps the rest); the AI's existing
fire roll (`AiDrive.otShouldFire`, only while a car is within 1 s) switches it on
and it runs out. Below `OT_MIN_SPEED` the push pauses rather than cancels.
Sources: formula1.com "All you need to know about F1's new power units" (detection
point nominally the final corner, +0.5 MJ, following lap only); the-race.com
"Boost, overtake mode, active aero — key 2026 F1 terms explained".

**The 0.5 MJ figure is a separate deploy pot, and the taper band is game balance.**
`OT_MJ` (0.5) lives in `c.otE`, not in the battery: one push of `otTimeFor(c)`
seconds above the normal taper. Technical article C5.2.10's extra energy is a
recharge into the single store; this pot is the game's model of that allowance
(`js/race/overtake-mode.js`). `TAPER_LO` 41 m/s is about 148 km/h and `TAPER_HI`
53 m/s about 191 km/h, floored at `TAPER_FLOOR` 0.35 (`js/physics/consts.js`,
`PaceMath.taperAt`). That band is where deploy is meant to matter in the game.
It is not the 2026 electrical curve, which stays flat to about 290 km/h and
then falls to zero at about 345 km/h. Harvest uses the same `c.energy` MJ
label, not a power model (`js/race/overtake-mode.js`): the real per-lap harvest
cap is not simulated — a Monaco lap can harvest about 10 MJ in-game against the
real 8.5 MJ cap (Monza about 4 MJ against about 4 MJ real).

**Qualifying may use Overtake; Time Trial may not.** Qualifying is a lap-time
session (sporting B7.2.3(b)): `otEnabled()` is on from the start of the session,
and the 0.5 MJ pot is granted once per lap with no car ahead. Time Trial is a
solo game mode, not an FIA session, and `otEnabled()` stays false there. A race
is unchanged: off until the leader starts lap 2, off under the Safety Car, off
in low grip.

**Every qualifying car spends the pot, driven or simulated (#14967).** A rival in a
live session is a modelled lap (`Quali.carLap`), so the pot is in the model:
`rollingLap` fires one allowance of `otTimeFor` seconds on the first pull out of
a corner below `Quali.OT_FIRE_V` (0.9) of `vTop()`, taper bypassed, no battery
drain. An AI-driven qualifying lap (the calibration laps of
`tools/check/quali-calibrate.mjs`) fires on the same rule with no gap test, so
`CALIB` compares like with like. Low grip gets no pot on either side, and the
tier-less reference car behind the Time Trial medals never has one.

**The flying-start run-up spends none of the lap's battery.** The AI
drives the run-up for `HANDOVER_S` and deploys as it likes (its speed sizes the
run-up), but `FlyingStart` refunds what it spent: the wheel passes on the charge
the car was dropped in with. `rollingLap` charges the simulated field nothing
for BOOST over the same 3 s of its run-up.

`otEnabled()` (a game.js delegate to `RaceControl`, `js/race/race-control.js`) is the race-wide gate — it reads `ranked[0].lap` (the
LEADER's, because a field-wide switch is what race control throws, and it is
O(1) since `ranked` is already sorted), `caution.level` and `lowGrip()`.
`RaceControl.otDetectOpen()` is the earning gate at the detection line (no SC /
red / low grip — a queue bunched under the SC would otherwise all earn it for the
restart lap). `c.otArmed` folds the race gate together with the car's own
allowance, speed and pit limiter. The HUD says `OT · CAUTION` / `OT · LOW GRIP` /
`OT · LAP 1` and fades the button while the gate is shut, because "not armed yet"
and "switched off" are different messages; `OT · NEXT LAP` is earned-not-granted,
`OT READY 0.50 MJ` the allowance, `OVERTAKE 0.31 MJ` what is left mid-push.

**LOW GRIP** (B7.1.2(b), B7.2.2(d)): when `TyreModel.treadFor(raceWeather,
trackWetness())` asks for treaded tyres, `aeroWetK()` halves `xVmaxGain`,
`xDfLoss` and `xCoastCut` (partial active aero: half the top-speed gain for half
the downforce and drag change in eligible zones). The eight zones marked
normal-grip-only in the FIA circuit notes (`NORMAL_GRIP_ONLY` in
`js/physics/aero-zones.js`, on seven circuits) are unavailable in low grip.
Overtake is off, and race control shows `LOW GRIP — OVERTAKE OFF` once a race.
When conditions call for slicks, the factor is exactly 1.
No spec drives a wet race: `tests/specs/aero-zones.spec.js` pins the
opening-lap gate instead (Overtake off until the LEADER starts lap 2, active
aero not gated on lap 1), driving a REAL opening lap — `setLap()` moves only
the player's counter, so a teleport cannot exercise a leader-based gate. LOW
GRIP itself is pinned in unit rows: `tests/unit/physics-rows-vm.test.mjs`
(a wet monza race halves `xVmaxGain` / `xDfLoss` against the dry one and
`otEnabled()` is false), `tests/unit/pace-math.test.mjs` (the wet golden
`xVmaxGain` / `xCoastCut` / `aeroDfMult`), `tests/unit/overtake-mode.test.mjs`
(`lowGrip()` shuts `otEnabled` / `otDetectOpen`, the note fires once per race),
`tests/unit/storm-vm.test.mjs` (storm is low grip) and
`tests/unit/hud-feel.test.mjs` (`OT · LOW GRIP`).

**Slope gravity** adds up to `vmax × 1.06` on a descent and never confiscates
speed already above that margin (ERS / X leftover). On the flat or a climb,
speed above the margin bleeds at `0.35 × COAST_DRAG`. A hard `min(vmax×1.06)`
assign used to snap hills.

**The player is a world-space rigid body.** `px`/`pz`/`head` are the authority:
the car integrates its own position in world metres from tyre forces alone and
owes the road nothing. `(s, x)` is READ BACK off that position each frame by
`trackFrom()` — a predictor (distance along the road ÷ the Frenet stretch `h`,
see `frenetH`) plus two local Newton steps onto the perpendicular foot — purely
so the rest of the game can ask "where on the track is that?" (lap timing, walls,
kerbs, race position, HUD). The refinement is deliberately **local**: it never
leaves a few metres of last frame's `s`, so it cannot snap onto the wrong leg of
a hairpin the way a global `Tracks.project()` search does. That was the original
reason this code integrated in the road frame instead — keeping the search local
buys the road frame's robustness without surrendering the car's independence.

Only two things may move the player in road coordinates, because both are hard
constraints rather than suggestions: the **barrier clamp** (`xPinned`) and
**car-to-car collisions** (resolved in the `(prog, x)` plane). Both write back
into `px`/`pz`. Everything else flows world → `(s, x)`. Rebuilding the world
position from `(s, x)` unconditionally — as the code did when `(s, x)` was the
authority — silently puts the car back on the road's rails.

**Road-follow assist is OPT-IN and ships at 0.** `ROAD_FOLLOW` used to default to
0.7 with a DRIVING HELP slider that bottomed out at 0.25, so a quarter to a half
of every corner was steered for you and it could not be switched off (~20 % of
available lock at 50 m/s, ~40 % in a slow corner). Nothing steers the car by
default now except the driver; `helpFromSlider` runs `0 .. 0.70` with v1 = OFF,
and RELAX is the preset that opts back in. When enabled it steers toward the
curvature of the arc the car is actually on (`kPath = k/h`, not the centreline's),
**fades to zero off-track** (`offAssistFade`, over ~3 m of grass past the edge) so
the driver keeps full manual authority to recover, and fades under hard braking
(`brakeFade`) to kill the turn-in snap.

**Changing an assist DEFAULT does not reach existing players.** `store.get(k, d)`
returns the stored value whenever the key exists, so a new default only lands on a
fresh install — anyone who ever opened the settings keeps the old behaviour
forever. Lowering a default and migrating a stored value are DIFFERENT ACTS and
both are usually needed: the first reaches nobody who has opened the settings,
the second reaches nobody who has not.

`STEER_SCHEMA` in `js/input/steer-tuning.js` is the migration, and it is a
per-version LADDER (`STEER_MIGRATIONS`, currently at 5 — `STEER_SCHEMA = 5`, the last rung the `gripSteer` clean-up), not a single gate. That
distinction is load-bearing. It was once `if (stored >= STEER_SCHEMA) return`
followed by the v2 body, which works for exactly one version: bump the constant
and a store already at 2 falls through and receives v2's assist reset a SECOND
time, silently discarding a `drivingHelp`/`raceLine` value the player chose
deliberately after v2 ran. Each step now runs only if the stored schema is below
its own target, and every key a step rewrites is logged through `Log.info` —
a migration quietly rewriting someone's settings should leave a record.
`tests/specs/steer-migration.spec.js` pins all of it, including that a store at the
current schema is left completely alone.

---

## Weather and tyres

Weather and the fitted compound meet in ONE place: `gripMult(c)` in `js/game.js`,
reading `WET_GRIP` in `js/physics/consts.js`. The table is indexed by the
compound's tread class — `wetTread` in the Parts catalog, absent = 0 = slick:

| condition | slick | intermediate (`wetTread: 1`) | full wet (`wetTread: 2`) |
|---|---|---|---|
| dry / overcast / fog | 1 | 0.92 | 0.90 |
| `wet` | 0.70 | 0.80 | 0.76 |
| `rain` (and `storm`) | 0.52 | 0.66 | 0.75 |
| `snow` | 0.42 | 0.58 | 0.68 |

**Snow (#15113)** is an opt-in weather id (`WeatherArc.IDS`; never an arc target, a forecast or a seeded draw). The
road is full-wet for every rule that keys on wetness (`TyreModel.wetness("snow")` is 1, `treadFor` picks the full
wet), with no falling rain: `WeatherArc` has no `INTENSITY` row for it, so the rain bed, thunder and lightning stay
off. Its grip row sits below rain's on every tread, in the order full wet > intermediate > slick. The row is read
by weather id: `weatherGrip(tread, wetness, weather)` scales the water ladder toward the snow row with cover (the
dry road at wetness 0, exactly the row at 1), and `carGrip` and `aquaInto` (every car's grip, player and AI) pass
the id. Braking and traction read the same number, so a full wet stops at 0.68 of dry force. A caller with no id (the AI pit wall's tread pricing, the quali reference) prices water.
Temperature rows are the coldest: air −2 °C (`T_AMBIENT`), track delta 0
(`T_TRACK_DELTA`). The wear `GRIP_FLOOR` is unchanged. `tests/unit/snow-weather.test.mjs` pins all of it.

**What rain costs (#15216).** The table is the whole wet price of a tyre: cornering, braking (§Braking) and
low-speed traction all read it, for the player, the AI and the qualifying model. One AI car's qualifying flying
lap on the right tyre (Node VM, normal difficulty; seconds, and the change against dry):

| circuit | dry | `wet` (inter) | `rain` (full wet) | `snow` (full wet) |
|---|---|---|---|---|
| Monza | 111.78 | 118.25 (+5.8 %) | 120.88 (+8.1 %) | 123.15 (+10.2 %) |
| Monaco | 89.42 | 96.72 (+8.2 %) | 98.58 (+10.3 %) | 101.67 (+13.7 %) |
| Silverstone | 114.40 | 124.83 (+9.1 %) | 128.12 (+12.0 %) | 132.28 (+15.6 %) |

Before it, damp cost 3.0-4.3 % and rain 1.8-3.5 %, so heavy rain was quicker than drizzle. Real wet laps are
roughly 11-15 % slower. The snow row did not move; snow laps moved by under 1.5 % with the braking and traction rules.

**Traction.** `TyreModel.tractionMul(grip, wetness, speedStd)` scales engine and electric thrust: the tyre's whole grip
loss at a standstill, fading to none at 40 m/s (`TRACTION_V`, a `vStd` speed), where power and not grip limits
the car. It is exactly 1 on a dry road and comes in with the water up to `WET_ROAD`. The player's friction
ellipse still charges the throttle by its dry share (`THR_*`).

**The slick column moved with it.** It had been the old weather-only `gripMult()` (0.82 / 0.72) kept value for
value since the treads were added. A slick must still lose to an inter from about `treadFor`'s 0.25, so lowering the
inter lowers the slick. Every dry number is unchanged.

**The inter owns the damp (2026-10-14).** The wet row used to give the full
wet 0.99 against the inter's 0.94, so the full wet out-gripped the inter at every
wetness and `TyreModel.treadFor`'s inter band (0.25–0.72) sent cars to the
slower tyre. Pirelli's rule is the reverse — inters are quicker on a damp or
drizzly track, full wets only in standing water — so the full wet's wet-row
cell stays under the inter's (0.88 then, 0.76 now). Through `weatherGrip`'s lerp the inter/full crossover is wetness
~0.68 on grip alone and ~0.79 with the catalog's dry cornering cost (0.94 vs
0.90), bracketing treadFor's 0.72; slick/inter with that cost crosses at ~0.24.
(Those are the 2026-10-14 figures; the table above crosses at ~0.65 and ~0.22.)
`tests/unit/wet-grip-ladder.test.mjs` pins the ordering. The table cannot say
"a full wet is worse than an inter on a near-dry road" through its `dry` row
(slick 1, inter 0.92, full wet 0.90; #5289, 2026-11-11). That cost used to live
in the catalog's stat rows on the player alone; a wet set now costs a human
what it costs an AI (`TyreModel.applyCompound`), so both pay it here. CLOSED
(was a KNOWN GAP): `gripMult` once mapped `tread == null` (wear-off AI) to the
full-wet column, which is not "the right tyre" below wetness ~0.68;
`js/game.js` `gripMult` now reads `TyreModel.carGrip(c, raceWeather,
trackWetness(), surface)`: a tread-less car gets the tyre the conditions call
for (`treadFor` on the lap mean), and a wear-off car on its own garage slick
(`c.wxFollow`, #5253) is on ONE set, the best tread for the lap-mean road,
which the session changes as the road wets or dries; a change blends the new
set's grip in over 3 s (`c.wxMix`), so grip never steps.

### The three call shapes

- **`gripMult()`** — the slick column: the ROAD's condition, with no tyre in the
  question. Every readout wants this and every one of them is unchanged:
  `physState()`, agentview's `surface`/`gripMult` pair, `quali.lapTime`, the
  debug HUD line.
  NOT the reference pole: `Quali.referencePole()` (time-trial and daily medals, the planner's pit loss in
  laps, a real-race jump-in's clock) is a lap a car drives, so it takes the weather's tyre as the field does
  (`weatherGrip(treadFor(weather, wetness), wetness)`, #5585). On the slick column it was 137.26 s in the rain
  at Monza against the field's 132.70 s pole.
- **`gripMult(c)`** — what that car actually has. The physics seams only:
  `muBase`, the friction-ellipse budget `axFrac`, the AI steer term and
  `_aiBr.grip`.
- **`c.tread == null` → the top column.** See below.

`world().ego.grip` carries all three: `gripMult` (the road), `tyreGrip` (what
this car's compound has on it) and `fieldGrip` (what the AI around it have).
They are equal in the dry and on slicks, and separate only once it is wet —
which makes "am I on the right tyre for these conditions?" one subtraction for
an agent, rather than something it has to infer from lap times.

### Parts parity

Since 2026-11-25 the works car races at ×1.0 plus a grip reserve. This was Bryce's decision: scale factory parts
to about ×1.0, then (#6705) keep half the grip bonus. The
catalog multiplies twelve categories, so a team's `FACTORY_PRESETS` build read 1.1–2.8× per stat, while the AI
never reads mods (it runs on `tierV × skill`). As a result, a factory-kit player lapped Monza at 101.7–104.8 s against
the field's 114.0 s. Now `Parts.playerMods(setup, team, tune)` divides raw `getMods` by the team's works build
(`factoryResolved`, legality-keyed), and `modsFor`, the garage stat bars, the part comparison and the wall board all
read it:

- **The works build is ×1.0 in speed and accel, and keeps a GRIP RESERVE in cornering and braking.** The reserve
  (`Parts.worksMods`, `Parts.RESERVE`) is half the works bonus as a log share, `max(1, raw)^0.5`: a works Red Bull
  corners ×1.46 and brakes ×1.29, McLaren ×1.66 / ×1.39, and Williams (whose works cornering is under ×1) ×1.0 / ×1.02.
  Bryce picked it (B, #6705, 2026-11-25 ~21:51Z) after "braking and grip got worse". The full ×1.0 had cut the
  shipped car's braking from 108 m to 181 m (300→100 km/h) and its skidpad grip by half. With the reserve it is 141 m
  on his profile, and a works McLaren laps Monza in 135.7 s against 143.9 s neutral and 111.3 s for the raw kit
  (`docs/notes/BRAKE-GRIP-AB-2026-11-25.md`). A part above the works one multiplies in as before: upgrades and
  career R&D (`Career.teamStats` → `statMult`) stack unchanged.
- **The works bonus does not follow team tier.** It comes from the parts each team is fitted with: cornering is
  McLaren (tier 1) ×1.662, Aston Martin (tier 4) ×1.581, Mercedes (tier 0) ×1.379 (`Parts.worksMods`, 2026-12-29).
  Bryce kept the numbers (#15213). Only the chassis line below is tier-ordered.
- **Team character stays** in `statMult(team.stats)`, the tier-ordered chassis line the field is built from, and in
  `aeroLoad` / `ersProfile`, which read the fitted wing and ERS unit themselves.
- **No works build (MY TEAM) divides by 1**, so it is unchanged.
- **A free-play sheet is read over the works build** (`getTeamParts`), so an unset category is the works part. The
  test seat's empty `parts.mclaren` is therefore the real McLaren works car.
- **The free-play cap** is `Parts.freeBudget(team)`, the works cost plus `BUDGET`. The works car is free, and the 780 cr
  are the upgrade allowance on top of it. The garage, the wall board, agentview and the lobby's rival check all read it.
- **Raw `getMods` is unchanged** for `ai-dev.js` ranking and `buildPace`, which compare two builds of one team.
- **Saves are untouched.** A career's `fitted` is a full map, and the mods are derived at every race start, so
  nothing migrates. A hand-stripped stock build now reads below ×1.0, because stock is a downgrade from the works car.

Pinned by `tests/unit/factory-parts-parity.test.mjs`.

### The AI field is assumed competent

AI cars carry no stat mods — `modsFor` is player-only and `updateCar` falls
back to `NEUTRAL_MODS` — and, with one exception, no compound to read: the
MY TEAM teammate (`mate` in `makeCars`) shares the player's saved build, so it
carries the build's `wetTread`, `aeroLoad` and ERS axes. Every other AI car
has `tread: null`, which resolves to the top column: **the field is assumed to
have fitted the right tyre for the conditions.** That holds with TYRE WEAR
OFF, where an AI has no pit plan and so no way to change tyres. With wear on
an AI is fitted real sets (the weather's tread at the lights, a weather stop
when it turns), and `TyreModel.applyCompound` gives it that set's `tread` like
the player's: before 2026-10-04 an AI still on slicks as rain came in cornered
on the full-wet column until it pitted.

This is a design decision, not an oversight, and it is what keeps rain a race.
The alternative was a player-only advantage, which would have made a correct
tyre call worth ~35% more grip than every other car on track and turned a whole
weather condition into a walkover. As it stands a correct call roughly matches
the field and a wrong one costs about a quarter of your cornering.

Each AI car's free pace is `VMAX × PACE × tierV × skill × DIFF.ai`, then a
zero-mean `pacePhase` wobble so equal cars do not lockstep. Driver skill is
bounded (~0.90–1.0 from `DriverRatings.skill`); difficulty scales the whole
field, not the gap to the player.

**AI PACE** (`apex26.aiPace`, Race Settings › FIELD):

| mode | behaviour |
|---|---|
| `scripted` (default) | No live boost from how far the player is ahead. Fair racing driven by car/driver data — Pure / Black Rock race-scripted intent ([Pure Advantage](https://www.gamedeveloper.com/design/the-pure-advantage-advanced-racing-game-ai), [GI: rubber banding](https://www.gamesindustry.biz/rubber-banding-is-not-fair-and-not-fun-black-rock)). |
| `catchup` | Legacy reverse-only rubber band in `js/physics/ai-band.js`: when the lead human is ahead by less than a full lap, AI vmax and corner authority rise by up to `DIFF.band` (saturating past `GAP_REF_M` 700 m), gated off the start (8 s) and once lapped (`gap < total`; the half-lap cut, `total * 0.5`, left the far cars nothing, #5900). Melder / Game AI Pro ch.42. |

`DIFF.band` magnitudes stay frozen; catch-up reuses them. AI-only benches
(`ai-pace` / `ai-field` / `ai-line`) have no human, so the band never fires
there either way. Measure catch-up with `node tools/check/ai-race.mjs band`.

### Deliberate AI / player differences

The AI and the player do not run one model, on purpose. Each row is a decision, not drift to merge away; the
home names the file and the exported symbol that hold the AI side (`tests/unit/rule-numbers-traits.test.mjs` loads
each file and fails when its symbol is gone). The energy row is Bryce's `D6 A` on #7506: write the shortcut down, do not
give the AI a per-lap budget now.

| Difference | AI | Player | Home |
|---|---|---|---|
| Corner grip from the wing | setup-only, `1 + (aeroLoad − 0.5)·AI_WING_GRIP` (§AI aero grip) | speed-dependent downforce in the slip model | `js/physics/ai-drive.js` `AiDrive.aeroGrip` |
| Top speed the wing costs | setup-only, `1 − (aeroLoad − 0.5)·0.03` (§AI aero grip) | the aero part's `mods.speed` | `js/physics/ai-drive.js` `AiDrive.wingDrag` |
| Driver ratings | racecraft axes and style traits steer attack, defence, ERS and strategy | never read on the force path | `js/data/driver-ratings.js` `DriverRatings.toTraits` |
| Pace and stat mods | no mods (`NEUTRAL_MODS` in game.js): `tierV × skill × DIFF.ai`, skill ~0.90–1.0 | `modsFor`: the garage build over the works car | `js/data/driver-ratings.js` `DriverRatings.skill` |
| Catch-up band | opt-in `catchup` raises AI vmax and corner authority | never | `js/physics/ai-band.js` `AiBand.applyVmax` |
| Track curvature | the racing line, brake targets and lane choice read it | never (§Curvature channels) | `js/physics/ai-drive.js` `AiDrive.cornerSpeed` |
| ERS energy | a deploy wish per situation, no per-lap budget (D6 A) | ENERGY PLAN per sector plus the BOOST toggle | `js/physics/ai-drive.js` `AiDrive.wantBoost` |
| Tyre tread with wear off | `tread: null`: the right tyre for the conditions | the fitted compound's tread | `js/physics/tyre-model.js` `TyreModel.treadOf` |
| Strategy roll | the plan roll widened by the strategic temper (a rookie gambles) | the book roll, 0.5 | `js/physics/ai-strategy.js` `AiStrategy.tasteRoll` |
| Two-compound rule | the planner refuses a one-compound plan | judged at the flag | `js/race/sporting-regs.js` `SportingRegs.compoundRuleMet` (one predicate for both) |

### The racing line the AI drives

`js/track/core/line.js` (`TrackLine`) bakes a lateral offset per centreline
node at track build, beside `track.curv`: outside-inside-outside through every
corner — the turn-in from the outside edge at `sqrt(2 · 1.5R · 2w)` before the
apex, the apex a plateau on the inside edge wherever the road is still above
55% of the corner's peak curvature, the exit released to the outside 1.25× the
turn-in distance later. Corners are runs of |curv| above 0.006 rad/m (R < ~170
m; gentler bends are flat-out kinks) that end only below 0.0036 (hysteresis, so
a long opening bend like Parabolica keeps the inside to its real end); chicanes
share a knot through the middle. `lineW` is 1 in a corner window and 0 on a
straight, where the car's own lane preference spreads the field. The AI's
target is `lerp(lane, line, w · AiDrive.lineFollow)` read 8–25 m ahead.

Before it, the target was `-k · 130 · hw` mixed 55% with the lane: an
inside-hugging line (measured on monza: approach +1..+3.6 m INSIDE, apex only
+1.2 m inside on a 7 m half-width) and a lane-biased car apexed on the outside
all lap. After: approach 3–6 m outside, apex within a metre of the inside edge
(`tests/unit/ai-racecraft-vm.test.mjs`, the line test; `track-line.test.mjs`
for the geometry). The AI's corner SPEED comes from the path's curvature when
the car is ON the line and the road's when it is not (`TrackLine.pathK`, an
AI-only read — see the curvature table above).

`brakeTarget` sizes that corner off a flat `latMax`, and that is a DELIBERATE
choice as of 2026-09-09, not an oversight. Giving it the player's aerodynamic
term (`aeroGrip` = `1 + DOWNFORCE·aeroDfMult·(v/vTop)²`, 65 % more grip at the
top speed) was tried and reverted the same day, because the AI does not
simulate lateral grip the way the player does. The player integrates a slip
model whose `muBase` carries `aeroGrip`; the AI takes a kinematic lateral step
whose grip term is `gripScale = 1 - clamp((vStd(speed) - 20)/(VMAX - 20), 0, 1)
* 0.28` — it FALLS with speed — and a yaw cap with no aero term either. Adding
aero to the planner alone put planned grip (rising 65 %) and available grip
(falling 28 %) on opposite slopes: the AI planned entry speeds it could not
turn at and washed 0.60 m out of a short corner's apex at Monza while the long
ones were unmoved. That planner/actuator disagreement was CLOSED on
2026-09-14 (`bf1979d`): `AiDrive.lateralScale` is now the one grip envelope
(load ±4 %, grip, the 0.28 speed taper) that both the kinematic lateral step
in `updateCar` and `brakeTarget` read, and `AiDrive.cornerSpeed` inverts the
taper analytically so the planner's entry speed is one the actuator can turn
at. 2026-09-24: the envelope now carries the car's downforce — `1 +
DOWNFORCE·(v/vTop)²`, the player's own `aeroGrip` shape, minus the player-only
`PLAYER_GRIP` headroom — in BOTH the lateral step and the planner, so they
still agree and the AI finally corners fast corners like a car with wings
(solo hard lap at Monza 127.1 → 120.8 s). The heading controller's yaw
budget alone keeps the old 0.28 taper (`AiDrive.yawScale`): it is a
smoothness budget, and letting it rise too took the solo-lap lateral-jerk
figure past its 7.5 m/s² cap. The 12 m
look-ahead floor that let every AI carry `sqrt(vC² + 449)` into an apex was
removed on 2026-09-15 with the `corner` difficulty dimension
(`docs/notes/AI-FIELD-RESEARCH.md`).

**2026-10-04 — the AI drives the plan it makes.** `brakeDecision` is now
FEED-FORWARD plus a P trim: `brakeTarget` hands back its binding sample, and the
pedal starts at `(v² − vC²)/(2·d·brake)` — exactly the planner's `0.85·brake`
budget on the envelope — instead of a pure P band that reached 0.85 only at
~6 m/s of standing overspeed (the AI arrived 12–41 % above its own `vC` at
Monza and braked into the apex). Consistency still moves the onset (`soft`)
and the trim. The AI's arc advance is ground distance ÷ `frenetH(s, x)`, as
the player's `trackFrom` charges (an AI-only geometry read: speed·dt gave ~7 %
free arc round the outside of a bend and nothing on the inside). X-mode's
downforce cost reaches the AI's lateral ACTUATOR (`lateralScale(…, aeroDfMult(c))`)
but not the planner: `xArmed` requires `!braking`, so every braked corner is a
Z-mode corner by the time the car reaches it, and a planner that saw the open
flap on the straight would brake early for downforce the car will have back.
The DIFF table is NOT re-scaled for it yet: solo AI laps moved +1.0 % (monza),
+0.2 % (spa) and +2.5 % (monaco), circuit-dependent like the 2026-09 drift, and
`hard` already sits at both documented ceilings (`ai` 1.030, `corner` 1.072).

### Racecraft: who passes, who yields

The AI's traffic decisions live in `js/physics/ai-drive.js` as pure rules; the
O(n) scan and the Frenet lateral step that consume them stay in `updateCar`.
Three rules keep the field from welding itself together, each with a measured
defect behind it (`tests/unit/ai-stuck-vm.test.mjs`,
`tests/unit/ai-racecraft-vm.test.mjs`, and `docs/notes/CEILING-HISTORY.md` for
the numbers):

- **Overtake want compares PACE with pace** (`AiDrive.otWant`). The pull fires
  when the follower is closing, OR its free-running target speed beats the
  blocker's own ceiling by ~7% of the top speed (5.5% on a street circuit) —
  falling to 30 % of that as QUEUE PRESSURE builds (`AiDrive.queuePress`:
  seconds held by the queue cap behind the same car, over a craft-scaled
  3.5–7 s patience), so evenly matched cars no longer queue for a whole race —
  OR
  the blocker is crawling (under 12% of the top speed — an obstacle whatever
  its pace). So an AI blocker that is slow for a corner, but no slower over a
  lap, is left alone; a genuinely slower car is attacked even while both are
  slow; and a parked car is passed, not queued behind at the crawl floor
  (measured: the crawl floor sits below the closing margin, so without the
  third clause an AI crept into the back of a stopped player and welded). A
  HUMAN blocker's `_vmaxNow` is only its car's; since 2026-10-01 it is judged
  by `paceVmax` — that vmax times `paceF`, its speed/vmax against a per-node
  profile the AI cars teach in free air (`AiDrive.paceSample`). Its LIVE speed,
  the read before, is low in every corner and braking zone, so the AI attacked
  a player exactly where it would never attack an AI.
  Comparing instantaneous speeds alone let AI cars follow a slower car for
  36 s (monza) and 43 s (monaco); the pace comparison halved both.
- **A pass is a LATCH with a target beside the passed car** (`c.passOf`,
  `AiDrive.passTarget/passHold/passCooldown`). Once committed, the passer aims
  for a lateral position `minLatGap` beside the blocker rather than mirroring
  its own line, and the queue cap releases it as soon as it is 1.8 m clear
  laterally — before, the cap re-caught the passer the moment it fell back into
  the blocker box, which is why a pass kept aborting. Patience runs
  2.4–4.2 s by `craft`; a failed pass costs a 1.8–3.5 s cooldown by
  `experience`. `queueBrake` adds a real brake command behind a blocker only
  when the closing speed cannot be shed by lift alone within the gap.
- **A COMPLETED pass locks out the counter-attack** (the `passFailOf` /
  `passFailT` pair, written onto the PASSED car). Every cooldown above is on the
  attacker after a FAILURE; nothing distinguished a completed pass from a
  re-pass, so the car that had just been passed attacked straight back. It now
  takes the same `2 × passCooldown` lockout against that car specifically that a
  lunge-abandon already gives, scaled by its own `experience` and (since
  2026-10-01, `AiDrive.repassLock`) cut to as little as 30 % by a pace edge,
  and never written onto a human — a player may re-pass whenever they like.
  Since 2026-10-01 ANY order flip with the car alongside writes it (a player's
  pass included, latched or not), and while it runs the passer is the passed
  car's blocker across the lane (|dx| < 6 m): it concedes the place instead of
  running parallel and swapping back. Without it, 74 % of
  monza's order changes were the same PAIRS trading places rather than the field
  racing (`tools/check/ai-field.mjs` splits settled passes from oscillation).
- **Exactly one car yields in an alongside pair** (`AiDrive.sideYieldsA`): the
  car behind on arc, or the outer car when level. The same rule drives the
  collision resolver's side branch (only the yielder is scrubbed and flagged;
  with a human in the pair both are flagged, since the human's flag gates their
  stuck rescue and the AI's makes it compliant to a player leaning on it) and a
  hard planner constraint (the yielder's lane target is pushed clear of the
  other car). Scrubbing and softening BOTH gave neither priority: pairs
  sank to ~17 m/s at a 70 m/s ceiling for as long as the corner kept them
  touching — six such standoffs per four minutes on monza, none after.

### Racecraft tactics (2026-10-01)

"AI cars bunch up and aren't very tactical about how to manoeuvre around each
other or me." Measured with `tools/check/ai-tactics.mjs` (before/after in
`docs/notes/AI-FIELD-RESEARCH.md` §2026-10-01):

- **The follow gap is a time on a permanent circuit** (`AiDrive.followGap`,
  IDM's s0 + v·T): s0 is the old `followBase` (6 m), T = 0.15–0.30 s by
  awareness (house hold and team orders scale it), shrinking toward 0.05 s
  while a pass is latched or armed (`c.atkOn`) or in a tow on a straight (to 0.6 of the way while the car merely wants the move).
  The surface under the follower adds up to 0.10 s, proportional to local
  wetness. Fog gets the full 0.10 s even on dry asphalt. This allowance
  shrinks with pass intent and vanishes at full commitment or in the tow.
  Street circuits retain their metre gap. The permanent-circuit gap is capped at 28 m so
  the tow (TOW_RANGE 34 m) still reaches. It was a flat 6.7–8.2 m — a tenth
  of a second at speed. The first cut (0.25–0.45 s, tight 0.12 s) cost a third
  of silverstone's settled passes — a car 0.4 s back at a corner exit is out of
  the tow for the straight — and was retuned on measurement (the ablation table
  is in `docs/notes/AI-FIELD-RESEARCH.md`). The queue window (the cap, `queueT`, the free-pace
  read) reaches `max(16, follow + 6)` m: at 16 m a car under a 20–28 m
  headway hovered uncapped at the edge and queue pressure never built.
- **The pass is for the next corner.** `c.kTurn` (the largest-magnitude of three
  curvature samples 10/30/55 m past the next turn-in, `AiDrive.cornerK`, AI-only) breaks `otSide`'s tie and scores the inside of that corner
  +0.8 in `AiCorridor` (`passSideBonus`). **Get a run**: through the corner onto
  a passing straight (next zone q ≥ 0.4) a follower that wants the move holds
  +0.15 s (`runExtra`), then closes in the tow and latches LATE (`latchLate`:
  far down a straight it waits for a 1.5 %-of-top-speed closing rate or a 10 m
  gap, or the tight gap, or its queue patience spent).
  **AiCorridor looks down the lane**: a slower car within 1.5 s ahead in
  the target lane that would be caught before the pass completes closes it.
  **The attack roll is per attempt** (`attemptRoll`: a hash of the per-car race
  hash, lap and zone — never a `simRnd()` draw), not the race-long
  `c.phaseRoll` that left some cars timid all race.
- **Side by side resolves.** Level, the car on the OUTSIDE of the next corner
  yields (`sideYieldsA(.., kTurn)`; `collide.js` passes `kTurn` only between AI
  cars, so no curvature read decides a player's scrub). A yielder still
  alongside after 2 s that is not clearly the faster lifts to 0.97 of the other
  car and tucks in (`sbsLimits`: commit time and ease); a latched attacker keeps its own
  patience instead.
- **Defending** (`defendPull`): mid-train when the chaser is nearer than the
  car ahead; the chaser scan sees the adjacent lane (|dx| < 5.5 m) within half
  a second; dead behind on a straight the cover goes to the inside of the next
  corner once it is within two seconds (the attacker's own chooser) — those
  three on permanent circuits only (on a 9 m street the adjacent lane is the
  whole road, and the extra covers cut monaco's attack conversion); never
  closer than a car width + 0.5 m to the road edge; zeroed under braking; one
  move per straight (`defendOnce`). The chaser may be the player — same rules.
- **The player**: judged by pace (`paceVmax`, above); one yielder always — a
  held line inside the band arms `humanYieldT` at a quarter rate (1.2 s of rub,
  then the AI concedes) and the concession holds while the pair is alongside;
  the post-pass lockout applies when the player passes an AI too.
- **The first lap** (`AiStart.startCalm`): a launching car, and for 20 s from
  the green, +0.2 s of headway and half the attack quality; `c.calmUntil` is
  set when the launch ends, so a car placed at speed is never calm.
- **Street circuits keep the old passing game** (`track.street`). Every gate
  above that pays on a long wide straight cost monaco passes (settled 48 → 33
  at 5 seeds × 8 laps), so on a street: the METRE follow gap (8 m + the old
  awareness pad, halved; only the first-lap +0.2 s is time — at monaco speeds
  that gap is already ~0.25 s), no lane look-ahead, no `latchLate` or
  `runExtra`, otSide's 0.3 tiebreak instead of the 0.8 next-corner bonus, no
  defending extras, and the passer is not a wide blocker during the re-pass
  lockout (the lockout itself, the per-attempt roll, commit-or-yield, the
  next-corner level election and the first-lap calm all stay). After: monaco
  settled 50, conversion 4.8 %, swap-back 13 %, AI-AI contact 73 (base 83).

- **A standing start is a launch** (`AiStart.launchPlan` / `launchMul`). Every
  AI car used to accelerate identically, so a 22-car grid held its 8 m pitch for
  fifteen seconds and braked for T1 as one train (measured: median gap 8.0–8.6 m
  from t=1 to t=15, all speeds within 2 m/s). Each car now draws, per race, a
  reaction (0.05–0.75 s, shorter with awareness) and a getaway multiplier
  (0.7–1.08, better with craft and skill) that fades to ordinary acceleration
  over three seconds. The draw is a hash of the seed and grid slot, never a
  `simRnd()` — the stream's draw count is a contract. After: speeds span 8 m/s
  at t=4 and the first ten seconds see 17 order changes instead of 3.
- **Pace drifts over a stint** (`AiDrive.pacePhase`). Two cars of equal pace ran
  in lockstep for a whole race with no reason to pass; each AI car's `vmax` now
  carries a zero-mean sinusoid — ±0.5% for a consistent driver, ±1.6% for a
  rookie, period 24–60 s, phase from the same hash — so equal-pace pairs cross
  over and races happen inside the field, not only at its pace boundaries.
- **A crawling blocker is one that is not pulling away**: the `otWant` crawl
  clause reads the blocker's acceleration (`c.accSm` on an AI car, `axEstSm` on
  a human), so a launching grid is not 21 cars latching a pass on the car ahead.

- **A pass is engaged only where the move is on** (`AiDrive.attackOK`,
  `TrackLine.attackAt`). Each corner's braking zone (130 m before the turn-in)
  carries a baked quality: the length of the straight feeding it (0 at 60 m,
  1 at 450 m) times the road width (0 at a 4 m half-width, 1 at 6.5 m) — Game
  AI Pro's per-corner overtaking flags. Outside a zone a straight is 0.6 and a
  bend fades to 0.15. The utility is that quality times the closing rate, times
  craft (0.7–1.25) and a per-car roll; below 0.32 the car FOLLOWS — it does not
  hang half alongside (the bias without the commitment parked pairs side by
  side at monaco). A car with real pace in hand is passed wherever: the quality
  floor rises from a 6% deficit (the field's own tier spread) to 0.6 at 12%,
  and a crawling car is 1. A pass still behind by more than half a car at the
  turn-in is a lunge: abandoned, and that car is not re-attacked for twice the
  cooldown (rFactor 2's "threshold endured") — unless the attacker has 12% of
  pace in hand, in which case it will be alongside under braking anyway.
  Measured (sticking position swaps per field lap, six minutes, after the first
  minute): monaco 1.29 → 0.65 with flip-backs 25 → 3 — the real Monaco sees a
  handful of passes per race; monza 3.7 → 3.8, unchanged, since a long straight
  into a wide braking zone is where the move IS on.
- **On the line, the line's own corner speed** (`TrackLine.pathK`). The AI's
  brake target reads the road's curvature eased toward the line's arc — the
  widest arc touching the outside edge at the corner's ends and the inside at
  the apex, `ρ = (a² + b² − 2ab cos(θ/2)) / (2(b − a cos(θ/2)))` — never below
  85% of the road's, and only while the car is within 1.5 m of the line. Off
  the line, fighting, it gets the road's curvature: being off-line costs what it
  costs a real car. The whole geometric gain is not handed over because the
  AI's corner-speed model is an abstraction calibrated on the road's curvature
  against what the player can do; 85% is an 8% corner-speed edge for the line.
  **Linked fast esses are the exception (#8470):** where a corner's window
  overlaps an opposite-sign neighbour's and both are at least 30 m in radius
  (Maggotts–Becketts, Suzuka's Esses, Ascari), the per-corner arc does not
  exist — the line runs apex to apex across the pair — so `pathK` there is the
  relaxed line's own curvature (±25 m mean), never tighter than the road and
  never below 40% of it. AI-only like the rest of `pathK`. Measured on a solo lap: monza 124.97 → 123.30 s, monaco 86.05 → 85.03 s, and
  the difficulty scales in `js/physics/consts.js` came down 1% so each level's
  lap time holds — the pace moved from the straights into the corners.
  **The AI's lateral controller is a heading state** (2026-09-08, game.js
  "--- lateral ---"): steered toward the target path's tangent plus a
  Stanley cross-track term, yaw-rate capped by the lateral grip budget, with
  the pass / defend / yield / separation biases slewed at 3 m/s; measured on
  a solo Monza lap the lateral acceleration RMS fell 10.0 → 5.9 m/s²
  (`docs/notes/RACING-LINE-RESEARCH.md` §7). Defending or passing blends
  toward a baked line FAMILY (`TrackLine.at(track, s, fam)`: inner / outer)
  rather than pushing the racing line sideways. The brake look samples every
  curvature node, node-aligned, so the target no longer steps as the 14 m
  stride slid across the nodes.
  The line's GEOMETRY was relaxed on 2026-09-08 (`TrackLine.bake`: minimum
  curvature plus a path-length term, `docs/notes/RACING-LINE-RESEARCH.md`);
  `pathK` and its 85% floor did not change, so the AI's brake model and the
  difficulty scales stay calibrated — the relaxation moves where the cars
  are, not how fast the model lets them corner. Since 2026-09-16 the
  relaxation minimises the offset curve's EXACT curvature (the first-order
  form taxed a road crossing up to 1.3×), converges through a stride-2 level
  with alternating sweeps, and is held under a 0.45 m/m lurch cap by
  projected relaxation afterwards (`RACING-LINE-RESEARCH.md` §11 — the
  cap is load-bearing: an uncapped 0.54 m/m crossing at Monza's first
  chicane cost the AI field 1.6 % of lap time).
- **The compound is the strategy** (`AiDrive.tyreClass` / `tyrePace`) — **while
  TYRE WEAR is off** (the fixtures' setting; the shipped default is `real`, below). Each AI car draws a class for
  the race distance (sprints on softs, long races mixed): a soft starts +0.4% and
  degrades 0.12%/lap, a medium 0 and 0.07%, a hard −0.4% and 0.04%, capped at
  −2.5%. Soft- and hard-starters cross at lap 10, inside the 10- and 25-lap races
  hards are drawn for. Zero-mean over a mixed field, so the AI's pace against the
  player is unchanged on average. With TYRE WEAR **on**, this fudge is bypassed
  entirely and the AI's pace comes off the same `TyreModel` curve the player is
  driving, so a strategy fight is fought on one model (§Wear, and the stop), and
  the STARTING compound comes from the car's own plan rather than the class draw.
- **The field races a strategy** (`AiDrive.stintPlan` / `pitNow`, bodies in `js/physics/ai-strategy.js`, executed by
  `PitLane.planFor` / `think`), when TYRE WEAR is on. Each car enumerates every
  0-, 1- and 2-stop plan over the three dry compounds and keeps the cheapest
  under `Σ stint costs + stops × pit loss` — the formulation strategists
  actually solve, with pit loss taken from the LANE's own geometry so a circuit
  that costs more to stop at really does see fewer stops. Two per-car tastes
  come out of a hash of seed, round and DRIVER (so arming still costs the sim
  RNG nothing): one for stopping, one for grip over durability. Both are
  needed — biasing only the stop count measured as twenty cars on one plan.
  The taste is widened by the driver's **strategic temper**
  (`AiDrive.strategyTemper`, from the ratings): `gamble` (1 − experience) lets
  a rookie's roll reach the extra stop or the marathon stint while a veteran
  runs the book; `react` (experience + awareness) and `attack` (craft) gate
  the rival rules below.
  Strategies MIX because a full tank wears tyres (`FUEL_WEAR`), which is what
  puts harder rubber early and softer late.
  Three rules override the plan: the **free stop** under a caution (worth
  8-12 s, the biggest lever in the sport), the **wrong tyre for the conditions**
  in either direction, and a **spent set**. The last two ignore the plan's stop
  budget, because both are about a tyre that cannot do its job rather than about
  strategy — gating them left every 0-stop car circulating on slicks in the rain.
  **The plan adapts.** Each AI re-cuts it from the wear it measures
  (`PitLane.replan`, fuel-adjusted): a set that lasts runs longer, one going
  off stops sooner — only on a real surprise (a 2-3 lap move) and at most
  every 4 laps. A rival's stop moves later only on a price that counts the laps
  the set has already done and the fuel still aboard (`firstRan`, `tank`,
  #16674): priced as a fresh set with a short life, a worn one looked cheap to
  keep and every re-cut put the stop later, to about 89 % of a full-distance
  Monza. That price holds a stop; it never adds one. A re-cut adds a stop only
  when the planned ones would run a set past its life. The player's reference
  plan is priced as before. And each car gets ONE **rival call** a race, pulling a stop the
  plan already wants forward: **cover** when the car directly behind (≤ 2 s)
  boxes, **undercut** after a lap stuck within 1 s of a car that has not.
  Neither fires when the next set cannot reach its own stop, nor under a red
  flag (it is not a pit window) — and neither does the caution stop: pulled up
  to `CAUTION_REACH` laps forward onto a set that could not reach the flag, an
  early safety car turned the field's one-stop into two or three. On the right
  WET tyre the dry plan's stop laps are ignored (they were cut for slicks): the
  wet stint is re-cut on the wet class's life (`PitLane` `wetLapsToStop`) — no
  stop when the set reaches the flag, otherwise one midway between the first
  lap a fresh wet would reach it and the lap this one is gone. `tools/check/ai-strategy-census.mjs` runs
  full races and reports stops, reasons, re-cuts and strategies.
- **Tyre lives** (`js/physics/tyre-model.js`), as a fraction of the race distance before the circuit is priced:

  | | soft | medium | hard |
  |---|---|---|---|
  | AI (`AI_CLASS`) | 0.48 | 0.74 | 1.05 |
  | Player (the `js/car/parts.js` row's `life`) | 0.67 | 0.88 | 1.06 |

  The gap is deliberate: the AI's pit strategy is tuned on its own lives, so
  matching them to the player's would move every AI stop count. Each side plans
  on the lives it wears by (`PitLane.planFor`, `replan`).
  A set then lasts that fraction ÷ `severity()`, which is the circuit's
  `tyreSeverity` over its `LIFE_SCALE` (`tyre-model.js`). The scale applies to every car
  alike and exists so a full-distance dry AI field plans the stop count of the
  2025 race: Singapore 1.7, COTA 1.3, Mexico 1.3, Miami 1.55 and Abu Dhabi 1.2
  plan one stop, Interlagos 0.75 plans two (#15255; counts from OpenF1 stints, checked against
  formula1.com pit-stop summaries). Every other circuit is 1: it already
  matched, or 2025 gave no clean pattern (a wet race, a mid-race safety car, a
  mandated stop count, unusable data, or no race).
- **Rain tyres wear out on a dry road** (`dryWear`, `DRY_WEAR`, #15546). The wear step multiplies a treaded
  set's wear by 2.5 (intermediate) or 3.8 (full wet) on a dry road, by exactly 1 where the road under the car
  is at `WET_ROAD` or wetter, and linearly between. So on a dry road the full wet goes first, then the
  intermediate, then the AI's soft; on a wet road both last what their life says. Laps left (HUD and pit wall) takes
  the dry share out of the measured rate and prices the laps to come on the road as it is now (the lap mean). While
  the weather is moving it never uses less than a running average of the last laps' cost, so a dry line or a
  half-dry lap counts. That average has a one-lap time constant, so laps left recovers over two or three laps when
  the road gets wetter. `planLaps` takes a life, not a tread, so it stays the wet-road figure.
- **Mistakes, under pressure most of all** (`AiDrive.mistakeChance`). Once per
  braking point a car may miss it: `MISTAKE_BASE` (≈ 2.27%) × (1 + 2 ×
  pressure) × (1.3 − consistency) × `err`, pressure being the share of the last
  six seconds spent with a car within 0.6 s behind and `err` the
  difficulty-ladder rate scale (`PhysicsConsts.DIFF[d].err`). On HARD a
  metronome unpressured errs ≈ 0.68% a zone (once in ~15 laps), a rookie under
  sustained pressure ≈ 5.4% a zone (once in ~2). The error is a LATE
  phase (1.2 s: brakes 5% later, runs most of the way to the outside edge,
  fronts locked for the render) then a GATHER phase (1.8 s at 85% pace) —
  half a second to a second and a half lost, never while alongside another
  car, and rolled from a hash of the seed, grid slot, lap and braking point,
  never from the seeded stream. This is rFactor 2's Composure-scheduled "bad
  driving zones" and AMS2's forced-mistake channel; F1 22's two or three
  lock-ups a race was what players called too many; the reasoning was written
  for the old 0.4% base, which `MISTAKE_BASE` replaced (see the re-measure
  below).
  2026-09-22, by request: at the shipped (pre-`err`) rate every level read the
  same, and `tools/check/ai-field.mjs` measured under one mistake for the
  WHOLE FIELD over a default 3-lap race — invisible even on EASY, where a
  visible mistake or two is wanted. `err` scales ONLY the rate (never the
  mistake's shape, and never the rubber band — the ladder is a rate axis of
  its own: easy ≥ normal ≥ hard = 1, `tests/unit/mechanics-coherence.test.mjs`
  and `tests/unit/ai-drive.test.mjs` both hold it). Measured at Monza, 21 AI
  cars, wear off (`tools/check/ai-race.mjs field`), converted to expected
  field mistakes over a default 3-lap race via
  `mistakesPer100s × cars × raceDuration` (raceDuration from `ai-race.mjs
  pace`'s median lap × 3 laps: easy 425 s, normal 398 s, hard 374 s):

  | level  | `err` | mistakesPer100s before → after | ~field mistakes / 3-lap race before → after |
  |--------|-------|----------------------------------|-----------------------------------------------|
  | easy   | 3.5   | 0.020 → 0.040 (median, n=15)     | ~1.8 → ~3.6 |
  | normal | 1.8   | 0.020 → 0.040 (median, n=5)      | ~1.7 → ~3.3 |
  | hard   | 1.0   | 0.020 → 0.020 (byte-identical run) | ~1.6 → ~1.6 (unchanged) |

  **Re-measured 2026-11-18 (#5783 JD1): the rates in this table are stale.**
  `node tools/check/ai-field.mjs --diff hard --seconds 240 --runs 2` (Monza, 21
  AI cars, wear off) prints `0.159 [0.099–0.218] per car per 100 s` at HARD,
  about 8× the 0.020 above; a full 22-car 3-lap Monza race with lap 1 excluded
  gave 0.103 (hard) and 0.177 (normal). So "under one mistake for the whole
  field" no longer describes any level: expect roughly 8–15 rolled mistakes a
  3-lap race at HARD on Monza, more where there are more braking zones (the
  roll is per braking zone: Monaco 33 with lap 1 included). The ladder's order
  (easy ≥ normal ≥ hard) still holds. A rolled mistake cost the car 0–0.12 s on
  that lap in those runs, so the player does not see one. The rate moved in
  `a727d0346c` (2026-11-10, W26 row 2): `err` was applied once instead of
  twice and the base became `MISTAKE_BASE` = 0.004 × (1 + 7 × 0.8/1.2) ≈
  0.02267, the old NORMAL base, which raised HARD's base ~5.7× from 0.004.

  At n=5 the "mistakes" count per run is a small integer (0–4), so the MEDIAN
  is too coarse to resolve a shift reliably at that sample: EASY at 5 runs
  first showed no median movement at all under a straight 2.5× (the same
  1.4× gap NORMAL:HARD implies), even though its own max moved 0.02→0.079 and
  its unit-level formula test confirmed the multiplication was exact. Going to
  n=15 explained why: EASY's median STAYED at 1 even at 2.5×, meaning its
  PRE-scaling base rate is lower than NORMAL's (a slower, looser field draws
  less following pressure, so it earns less of `mistakeChance`'s pressure
  term) — both had rounded to the same 0.020/100s at n=5 by coincidence, not
  because the underlying rates matched. EASY's multiplier was raised to 3.5 to
  compensate; re-measured at n=15 it now shows the same clean 2× median move
  NORMAL showed at n=5 (0.020→0.040), landing at ~3.6/race. NORMAL's clean 2×
  at n=5 and HARD's exact no-op (confirming `errMul` is wired correctly) were
  the load-bearing evidence for those two; `tests/unit/ai-drive.test.mjs`'s
  `mistakeChance(t, p, errMul)` unit tests pin the multiplication itself
  (errMul 2 doubles the rate exactly, independent of sampling noise). Full
  artifacts: `artifacts/ai-mistakes-baseline/` (before) and
  `artifacts/ai-mistakes-after/` (after, including the n=15 easy runs). A rising edge on `c.errCount` also emits a `mistake` race-fact so nearby rivals can trigger `eng.rivalErr` / `tv.mistake` radio (`js/race/race-facts.js`, `race-radio.js`); that path does not change the roll or the rate. `PhysicsConsts.REVISION` is `2026-09-ai-mistakes-1` so records/ghosts keyed on the post–Slice-4 formula do not compare against pre-raise laps.
- **The aim, not the contact** (`AiDrive.aimIntrudes`, 2026-09-16). Every
  side-by-side rule keyed on where the cars ARE — the clear-gap election and
  the rub clamp began when the boxes were 0.8 m apart, and against a human
  only after a 0.3 s grace — while the AI steers toward a point 8–25 m ahead
  on its line. A car overlapping by half a length and a lane over was aimed
  THROUGH until they touched. Now, for a HUMAN neighbour, the question is
  asked of the AIM: if the target point is inside the player's clear gap and
  on their side of where we are (steering into them, not holding while they
  come to us), the AI holds the gap at the aim — nobody else in the pair
  will. Between AI cars the contact-time election stays: asked at the aim of
  every neighbour it cost the AI-only field a quarter of its settled passes
  (40 → 30 per 240 s at Monza), two cars each conceding a side-by-side
  neither had lost. Measured with `tools/check/ai-human.mjs`
  (a driven scripted player 3 % under the field's pace, 3 seeds × 240 s,
  Monza): first touches per 100 s 5.6 → 4.9 with the player on the line, and
  the share of alongside frames spent touching 25 → 13 %; 5.8 → 3.9 with the
  player 1.5 m wide of it (rear-end 2.7 → 2.3, side 4.3 → 3.7, diagonal
  7.0 → 3.3). `queueBrake` gained a light brake for a small closing rate
  INSIDE the follow distance (a +1.5 m/s excess reached neither of its gates
  and was carried into the tail of the car ahead).
- **No moving under braking** (`AiDrive.holdLineGap`). Braking with a car
  within a second behind (eight metres at least), and not itself attacking,
  an AI freezes its offset from the racing line at what it was when the brakes
  went on — the line itself still sweeps into the corner. This is the FIA
  guideline's "no change of direction by the defending car once the
  deceleration phase has begun, except to follow the racing line", and it
  removes the class of contact a player can do nothing about: the car ahead
  changing line as you commit to a side. Measured: line changes over 1.5 m in
  half a second under braking with a chaser fell 128 → 93 per four minutes at
  monza, 155 → 135 at monaco; what remains is the line sweep and attackers.
- **One defensive move per straight** (`AiDrive.defendOnce`). The first
  defensive pull fixes the side; a pull the other way on the same straight is a
  second change of direction and is refused. The side resets in the braking
  zone, so the next straight is new.
- **Braking for the car ahead reads the time to collision** (`queueBrake`'s
  second gate, after Speed Dreams' simplix): catch time under 3 s and a required
  deceleration above 5 m/s² brake in proportion to the need (`aReq / BRAKE`),
  so a creep the closing-rate gate could not see is caught early and a train
  brakes smoothly instead of tapping and stamping.

Grid lanes interleave left/right by grid slot, so the start pack is already two
lines rather than one file. All of this is AI-only — every read sits inside
the `!c.human` arm, and `otSide`'s corner-inside tie-break is in the arc table
below.

### Slipstream vs wake — the two are not one number

`c.wake` is the positions-only proximity to the car ahead
(`PhysicsConsts.DirtyAir.wakeOf` in `js/physics/consts.js`, window
`TOW_RANGE`/`TOW_FADE`/`TOW_HALF_W`) and is recorded for EVERY car every step;
`DirtyAir.mul` / game.js `dirtyAirMul(c.wake)` charges it at `aeroGrip`
(player) and `_aiBr.grip` (AI), so both pay dirty air in the corners.
`c.towing` is the tow BENEFIT actually applied to vmax — gated on the
driver (not braking, wheel near straight) for the player and on the curvature
lookahead for the AI — and is what the HUD chip and engine audio read. The
player's wake used to be the gated value, so it paid no dirty air in corners
while the AI always did.

**Race setting `dirtyAir`** (`off` / `classic` / `cfd`, ships **`classic`**):

| level | wake shape | max aero-share loss | why |
|---|---|---|---|
| `off` | still recorded | 0 | no grip penalty; tow HUD unchanged |
| `classic` | linear fade `(range−gap)/fade × lateral` | 0.35 | FIA ~20 % DF at 20 m / ~35 % at 10 m; default safe for characterization and AI-field measurements (`docs/notes/AI-FIELD-RESEARCH.md`) |
| `cfd` | `exp(−gap/λ) × Gaussian(dx)` | 0.67 | SAE 2017-01-1546 close-spacing ceiling; λ and σ are starters to tune |

Raising the classic loss past ~0.35 to fix AI churn was measured and reverted
(0.35 → 0.60); the next lever for field behaviour is AI-side, not this model.

Under a caution (`raceCtl.level >= 2`) a car above its cap (`RaceControl.carRule`:
the VSC's flat `0.6·vTop()`, the SC queue's `scQueueFrac`, the red flag's walking
pace) is braked at `CAUTION_BRAKE · BRAKE` (game.js) toward it, on descents too.
The VSC is NOT a real per-sector delta time: a flat cap leaves slow corners at full
pace, and a true delta needs a per-station reference speed, which taken from the
racing line would reach the player (§Curvature channels), so the flat cap stays; the cut vmax
alone was only an acceleration ceiling, and the field was still rolling at the
restart.

**Lapped cars unlap behind the Safety Car when race control allows it.**
Sporting B5.13.4(c) sends "LAPPED CARS MAY NOW OVERTAKE" so cars the leader
has lapped can pass the field and rejoin at the back of the queue. After the
Safety Car has been out long enough for the train to form, `RaceControl`
opens that window: a car a lap down (at least one track length behind the
leader by progress; the lap counter alone differs for the whole field each time
the leader crosses the line) is released from `holdCap`, runs
`UNLAP_PACE` through `scQueueFrac`, and lead-lap cars look past lapped cars
so the queue stays closed. Once it has passed the leader it is a queueing car
again: it runs the catch-up cap round to the back of the train. The message
goes out only when a running car is lapped. Classification stays a lap down;
the unlap only puts the lapped cars at the back. The procedure is seed-reproducible and
runs only with CAUTIONS on (`RACE SETTINGS › CAUTIONS`).

**The restart is a skill.** After "SAFETY CAR IN THIS LAP", a leading player
sets pace inside a band until the flag drops (`scQueueFrac` raises the
leader cap to the top of that band). An AI leader draws the punch-it point
from the race seed, as a fraction of the ~15 s cue at SC pace. **The field may
follow the leader once it goes:** until then a follower keeps the queue cap;
after it, a follower's cap is at least the leader's pace (an AI leader's
cap, or a leading player's actual speed, inside `SC_PACE`..`RESTART_HI`), so
the gap does not open for free. That pace band ends when the flag drops, which
is on a clock and can be anywhere on the lap. `holdCap` still stops an AI car
passing until that car crosses the line. Tyres cool at SC pace through the existing
`js/physics/tyre-model.js` thermal step; weaving adds modest heat for the
player and the AI, and the engineer calls "TYRES COOLING, WEAVE".
Networked races follow the host: the CAUTION snapshot carries `endCued` and
`wxR`, and every peer arms the same restart, unlap and weave flags from it.

**"SAFETY CAR IN THIS LAP" and "VSC ENDING" go out before the flag drops.**
A VSC or Safety Car that race control is about to withdraw announces that
message while the flag is still showing (B5.12.4, B5.13.6; the storm path keeps
its own "STORM EASING — SAFETY CAR IN THIS LAP"). Passing stays on the caution
watch until the level actually falls, so the message is not the green.

**After a safety car there is no passing until the line (B5.13.2(c)).** While the
safety car flies, `beginLineStep` notes each car's lap. Once
the flag drops, a car keeps that mark until it next crosses the line
(`RaceControl.lineHeld`). The player's pass watch is judged at
`RaceControl.passLevel`, so a place gained before the line is warned and priced as
under the safety car; an AI car keeps `holdCap`, with full braking in hand as in a
local yellow and no speed cap. The player sees "NO PASSING UNTIL THE LINE". A VSC
on its own ends at once. A red flag, CAUTIONS off and a new race end the hold.

The lead is `END_LEAD_S` (15 s). A picture that clears inside the last 15 s of
the minimum hold (6 s VSC, 45 s safety car) is called at once and the flag
drops when the hold ends; one that clears after the hold is called at once and
the flag drops 15 s later, so the restart above always runs. The hard cap
(90 s) is called 15 s ahead and drops on its own clock. A VSC already called
"ENDING" that steps up to a safety car (debris, a storm, a scripted flag)
drops the call: the safety car makes its own.

**Overtake after a red flag** returns at the leader's first crossing after the
standing restart. `redFlagRestart` hands `RaceControl.rewound(lap)` the lap the
leader is gridded on, so a leader that crossed the line while slowing for the
red does not wait an extra lap.

**The free change under a red flag** (FIA 2026 B5.14.4(a)): the restart repairs
every car and, with tyre wear on, `PitLane.redFlagFit` puts a fresh set on it.
It counts toward the two-compound rule but not as a stop; a planned stop for the
set just fitted is dropped. A race that ends under the red is classified at the
end of the penultimate lap before the one it was called on
(`RaceControl.countback`, B5.14.2), points included.

### Car-to-car contact: what a touch costs

The resolver (`Collide.resolveCollisions` → `_colResolvePair` / `_colSepPair`,
`js/physics/collide.js`, `Collide.create(G)`) works in
the `(prog, x)` plane on 4.8 × 2.0 m boxes, four relaxation passes and a
separation pass per step. Its rules, each with the measurement that set it
(`scratch/collision-bench.mjs`, `tests/unit/collision-contact-vm.test.mjs`):

- **A rear-end is an impulse, `j = (1 + e) · relV / (invA + invB)`**, with
  `ContactGeometry.bumpRestitution`: e = 0 below 1 m/s closing (a resting contact — a
  car sitting on a bumper must not jitter off it), 0.1 from 3 m/s (real cars'
  floor at speed), a ramp between. The old `0.5 · relV` was (1 + e) = 0.5: the
  pair was still closing at half speed after it and penetration ate the rest
  over ~30 frames, which is why a bump read as being pushed along. The car in
  front takes the punt in full; a HUMAN in front is capped at a closing speed
  of `ContactGeometry.humanPuntCap()` (8 m/s at PACE 1, pace-scaled) so an AI misjudging
  a braking zone cannot launch the player, while the AI still pays its share.
  The human's inverse mass stays 0.5 (`AiDrive.humanInvMass`): the player is
  the heavy car in every exchange.
- **A YAWED pair skips all of the above and goes through a real impulse**
  (`ContactGeometry.impulse`, reached from `Collide.orientedResponse` whenever
  either car's `psi * yawMix(psi)` is non-zero — the player past 20 degrees of
  yaw, never an AI car, which has no real heading). Since 2026-09-16 that
  impulse carries restitution and Coulomb friction: `e` is the SAME
  `ContactGeometry.bumpRestitution` ramp as the rear-end bullet above, and a tangential
  impulse clamped to `0.5 * j` is what lets leaning on a rival transfer lateral
  momentum and yaw at all — before it, the resolver could only ever push along
  the contact normal, so a rub was a shove and never a scrub. The tangential
  half is solved from the velocities AFTER the normal one, which is what keeps
  the pair's kinetic energy monotonically falling; solving both from the same
  pre-velocities leaves the `j*jt*(n.K.t)` cross term unaccounted for and can
  create energy. `FRICTION = 0.5` is a first value with no measurement behind
  it. The gate is structural rather than numeric: the unyawed field is
  bit-identical by construction, because `e` is zero and the friction block
  does not run when both angles are zero, which is every AI pair and every
  player under the yaw floor.
- **A side rub is a small deceleration, taken once a frame**
  (`ContactGeometry.rubDecel`, 3 m/s² permanent / 3.5 street, on the yielder only). It
  was a 0.995 factor applied on every relaxation pass — 2 % a frame, 48 m/s² at
  40 m/s — and a player boxed between two AI cars lost 18 m/s in a second with
  zero slip. Bodywork on bodywork costs little; interlocking wheels are the
  incident sim's business.
- **"Behind" means less than half a car alongside** (`AiDrive.sideYieldsA`,
  2.4 m of 4.8). The old ±0.5 m level band made a car a bumper back the one
  that yields and pays the rub — that was the player, every time an AI was
  marginally ahead. Inside half a car both must leave room, so the outer car
  concedes; past it the leader may take the line. This is the FIA driving
  standards' "significant portion alongside" (front axle past the mirror) in
  arc-length.
- **The yielding AI keeps its steering when steering AWAY.** Contact compliance
  (`AiDrive.contactGive`) exists so a player leaning on an AI can move it; it
  used to scale every lateral step, so the same compliance held the AI against
  the car it was trying to leave. It now applies only toward the contact.
- **The alongside constraint targets the LATERALLY nearest car.** With a car on
  each side, the scan picked the one half a metre closer in arc and two lanes
  away, so the constraint aimed at the wrong car and the sandwich rubbed for two
  seconds with nobody yielding.
- **A squeezed yielder backs out** (`AiDrive.squeezeEase` / `squeezeBrake`):
  in contact, ours to yield, and no lane on the far side to yield into — the
  pace ceiling drops to 90% of the other car's speed (88% street) with a quarter
  brake, and any pass in progress is abandoned with its cooldown. This is what
  a driver does when walked to the edge. It became necessary the moment a rub
  stopped costing 48 m/s²: AI pairs then ground along a barrier for seconds
  where the old scrub had knocked the trailing car back (prolonged-contact
  pairs 0 → 4 on monaco; 0 again with the back-out).

Measured on monza's start straight, before → after: boxed between two AI cars
at 40 m/s, player loss over one second 18 → 0 m/s; a wheel-to-wheel lean 15 →
0 m/s; a rear-end bump leaves ≤ 15 % of the closing speed instead of 55 % per
pass. Left as is, deliberately: the aggressive position correction (~93 % of a
penetration per step — Box2D would use 20 %) because a lateral shove of 2 cm a
frame is what the player actually receives; and a pair sitting exactly at the
5 cm slop exchanges momentum without raising `contactT` (the flag is gated on a
real penetration), so a full-throttle push along a slower car rumbles through
`collideFx` but does not flag either car as colliding.

### Braking

A wet road takes braking as it takes cornering: the pedal's force is `BRAKE × gripMult(c)` (with wear, parts and class
on top), read from the road under the car. It is exactly 1 on slicks in the dry. The AI's executor, its planner's
budget (`_aiBr.brake`), the brake cue (`conditionCapacity`), the driving line (`_dlApi.brake`) and the qualifying model all use the same factor.

Until #15216 the factor was `gripMult(c) / gripMult()`, the tyre's advantage over a slick on the same wet road. That
gave the tread its credit but never charged the road's loss, so a full wet in rain stopped from 200 km/h in 52.3 m
against a dry slick's 70.5 m, and under a local shower a slick on a dry sector braked harder because it rained
elsewhere (the divisor was the lap mean).

### Brake temperature and fade (opt-in, #1577)

Rides on the wheel state, default OFF (`WheelState.setThermal(true)` or `apex26.brakeThermal = "1"`;
session-only `__apex.setPhysics({brakeThermal})`). Each axle's disc heats with the player's own
brake power (demand x speed), cools with airflow, and past ~650 C the pads lose bite, up to 35% at
950 C; the lost share goes back into `c.speed` through the lock-up shortfall path. Driver-only: it
reads the pedal and speed, never track curvature. Six back-to-back 83 m/s stops: 152.2 m cold,
156.0 m on the sixth (`player-dynamics-vm.test.mjs`). Telemetry: `physState().brakeTemp {f,r}` and
`brakeFade`. `c.brakeHeat` stays the visual-only glow.

### Wheel state: torque-balanced lock-up and wheelspin (opt-in, #1628)

`js/physics/wheel-state.js` gives the player's axles a rim speed (`vwF`/`vwR`)
and slip ratio (`kappaF`/`kappaR`). It is **opt-in and default OFF by decision**
(option B, 2026-10-27; turning it on by default is #3983)
(`WheelState.setEnabled(true)` or `apex26.wheelState = "1"`; a session-only dev
toggle is `__apex.setPhysics({wheelState})`, read back by `tuning().wheelState`):
OFF never enters the branch, so `physics-characterization` stays bit-identical to
its baseline. The rim fields are episode rows of the CarFields `RESETS` table (`js/race/car-fields.js`), so
`__apex.reset()` clears them and `WheelState.ensure` re-seeds them from `c.speed`.

ON, PlayerForces bills each axle's brake or drive demand against its tyre's
longitudinal capacity on the same circle the legacy `axFracF`/`axFracR` charge
uses (`LONG_GRIP × weather`, `brakeFront`, the rear `beta`, the bias split), and
adds the surface, kerb, wear, marble and aero grip the legacy pedal never saw.
Under the peak the slip settles at demand/capacity × `KAPPA_PEAK` and the tyre
delivers what was asked; over it the rim runs away (lock or spin), the tyre
delivers only its sliding force, and the shortfall goes back into `c.speed`
(and the weight-transfer estimate) through game.js's `axTarget`. Lateral grip
is the combined force's sideways share, `F(ρ)·|αN|/ρ` against `F(|αN|)`: a fully
locked front does not steer. On a wet road the pedal asks for the dry stop (`pedalWet`, 1 in the dry), so a full
pedal over-asks a wet tyre and locks it; the stop then pays only what the slide loses against that tyre's peak (#15216).

VM bench, Monza start straight (`tests/unit/player-dynamics-vm.test.mjs`):

| scenario | OFF | ON |
|---|---|---|
| dry stop from 200 km/h | 70.6 m, no lock | 70.6 m, κF −0.064, no lock |
| dry 0–100 km/h | 6.33 s | 6.33 s, κR 0.062, no spin |
| storm, slicks, bias 0.75: stop from 100 km/h | 33.4 m | 38.3 m, κF −1 (locked) |
| same, from 200 km/h | 179.6 m | 188.3 m, locked |
| grass launch, speed at 0.5 s | 1.7 m/s | 1.1 m/s, κR 1, 49 % force lost |

Not yet: ABS/TC levels and the default-ON decision (a characterization
re-baseline). Detail: `docs/notes/WHEEL-STATE-2026-10-19.md`.

**Record keys (#5024, Bryce 2026-11-11: "Yes, separate key").** WheelState ON (no assist,
but a different tyre model) and GRIP STEER above OFF each give a lap its own leaderboard
and ghost class: `SessionPhys.controls` adds `wheelState: "on"` / `gripSteer: <level>` to
`recordControls()` only when not OFF, so every key recorded before them stays valid. A
STANDARD daily runs with both OFF (`prepareDaily`, session-only, restored after) and
`accept()` refuses a lap if either is turned back on. WIND OFF is its own class the same way
(#5895): `config()` adds `wind: "off"` only then, so keys recorded at the default REAL stay valid.

### Wear, and the stop

> Until 2026-09-14 this section read "Two things this does NOT do", and the
> first was **"There are no pit stops. The compound is a pre-race commitment."**
> That is no longer true. What follows replaces it; the design and the cited
> numbers behind every constant are in
> [research/TYRE-STRATEGY-DESIGN.md](research/TYRE-STRATEGY-DESIGN.md).

**`js/physics/tyre-model.js` (`TyreModel`) wears the tyre, and
`js/race/pit-lane.js` (`PitLane`) lets you do something about it.** Both are
gated on the TYRE WEAR race setting (`off` / `light` / `real`), which **ships
`real`** (`js/data/settings-defaults.js`). `off` is still a *true* no-op:
`gripMul`, `tractionMul` and the two fuel multipliers all return exactly 1, so
`tests/specs/physics-characterization.spec.js` and the game-vm fixtures pin
`off` and measure the driving model rather than the wear default.
`js/race/reliability.js` ships off.

- **Fuel is a small effect, on purpose.** A full tank costs about 0.3 to 0.7 s a lap at the start: the fuel-only
  slopes in `tests/data/learn-drill-refs.json` (`stint`) are −0.034 to −0.071 s a lap over 10 laps. A real 2026
  tank is worth about 2.1 to 2.8 s, 3 to 8 times more. It slows acceleration and top speed only (`FUEL_ACCEL`,
  `FUEL_VMAX`); braking and cornering feel it only through extra tyre wear (`FUEL_LOAD`): a design shortcut Bryce kept (#15213).
- **Life is a fraction of the SCHEDULED distance, not a lap count.** Real
  degradation over a 25-lap stint accumulates ~1.5 s against a ~21 s pit loss,
  so a literal port of real rates means no stop is ever worth making at any
  distance the lap ladder offers (3 / 5 / 10 / 25 / FULL). A 0.5-life compound
  is spent halfway through a 5-lap race and halfway through a 50-lap race alike,
  and `MIN_LIFE_LAPS` keeps a 3-lap blast off the cliff — applied AFTER the
  circuit's `tyreSeverity` (`effLifeLapsAt`, read by both the wear and the plan),
  so a severe circuit cannot divide the floor away.
- **Wear reads the forces the car made, never the arc.** Lateral and
  longitudinal friction-circle use, body slip, kerbs, off-track — no curvature
  read anywhere, which is both the rule above and the correct physics (sliding
  wears tyres; corners do not). The player and the AI are scored differently
  because only human cars run the full bicycle model, and both land on one ~1.0
  scale — `LOAD_REF` is measured off driven laps, not guessed.
- **`tyreMu` enters at `muBase`, beside `marbleMu`** — the same external-scalar
  seam, on the same terms. Traction and braking take a smaller share of the drop.
- **There is no pit button.** A stop is called the way a driver calls one: put
  the car on the pit side at the entry and hold it there. A control made the
  stop a MODE you toggle on the approach; the real thing is a LINE you take.
  Telling that apart from a car that merely ran wide at the entry is the same
  discrimination the half-plane `inLane` failed at, and `committing()`
  (`js/race/pit-lane.js`) does it, with the lane open: not off the road, wrong way
  or in rescue (which refuses the spun or beached car); faster than 10 % of
  `vTop()`; on the entry road, or in the window up to `COMMIT_CLEAR` (25 m) short
  of the car's own box; the car's centre `COMMIT_IN` (0.5 m) past the lane's inner
  edge (the painted lane's inner line where there is no separate lane); all held
  for `COMMIT_S` (0.55 s). The HUD's compound chip fills with the dwell,
  because a gesture needs the feedback a button gave for free.
- **The stop is a STATE, not a place.** The first cut opened the driving
  boundary across the pit window so the lane was real tarmac. It measured well
  and broke two other things: lap distance jumped 250 m at Monaco, and a beached
  car stopped reading as off-track and so was never rescued. The lane is
  therefore longitudinal — arm a stop, and the limiter, the box and the release
  are keyed to `pitState` and arc distance, with no geometry mutation at all
  (`docs/research/TYRE-STRATEGY-DESIGN.md` §5.2 erratum). **Pit loss is still
  emergent**: window length over the limiter against racing the same stretch,
  plus the box. Measured **23.6 s at Monza** on the original 530 m window,
  inside the real 20-25 s band, and it varies by circuit the way real strategy
  does. The window was shortened on 2026-09-16 (`TrackPit` ENTRY_MAX 400→260,
  EXIT_M 130→110, a 370 m lane at most; the box hold 2.4→2.2 s). `PitLane.lossS()`
  prices the stop at **31.8 s at Monza**, 29.5 s at Bahrain and 24.8 s at Suzuka:
  the lane and its roads at the limiter, the brake to it, the box brake and
  launch, the hold, and the climb back to the speed of the road. A clean-air AI
  stop costs within 2 s of that at all three (`tests/unit/pit-lane-vm.test.mjs`
  "#14895 R1" drives the stops and prints both figures).
- **Temperature is TWO states, and the second one is not decoration.** A real
  tyre fails in two opposite ways a single temperature cannot tell apart:
  **graining** is SURFACE damage from cold or sliding rubber, costs a couple of
  tenths, and drives itself clean again; **blistering** is BULK damage from a
  core that got too hot, costs a second or more, and never recovers. One state
  gives you one failure and therefore no decision — with two, backing off is a
  real move. The carcass follows the surface on a ~35 s constant against the
  surface's ~9 s, and that gap *is* the distinction. Optimum window is derived
  from `life` rather than authored twice (soft ~91 °C, hard ~111 °C), and the
  cooling coefficient is *solved* so each compound equilibrates near its own
  window — scaling only the heating made a soft both warm faster and want less
  heat, so it sat 19 °C above its window permanently. What still differs
  between compounds is the time constant: straight off the blankets, at load 1.1
  and 0.75 of top speed in the dry, a soft (life 0.67) reaches its window in
  5.5 s, a medium (0.88) in 12 s and a hard (1.05) in 21 s
  (`tests/unit/tyre-model.test.mjs` "#15382").
  Heating follows oxiphysics (`Q_gen = slip_force · slip_speed`): `HEAT_ROLL`
  is the clean-lap load·speed term the equilibrium solve targets; `HEAT_SLIP`
  adds slide·load·v on top. Cooling is toward a blend of **ambient** and
  **track temperature** (`SINK_TRACK` · asphalt + air; `T_TRACK_DELTA` by
  weather — dry asphalt runs ~18 °C above air; rain closes the gap). Peak grip
  is still `tempGrip(ts, life, tread)` (quadratic either side of the window).
  Treaded tyres are off the slick line (#7741): the inter's optimum is 75 °C and
  the full wet's 60 °C, and each solves its cooling against its own weather
  (wet, rain), so in rain they sit on their window and out-grip a slick, and on
  a dry track they run hot. Slicks settle 2-5 °C under their optimum because the
  cooling solve omits the surface-to-carcass drain (`EXCH`).
- **Heat costs life, not only grip** (`hotWear`, `HOT_WEAR`, #15546). While the surface is above its window the
  set wears faster, rising to 1.6 times at 40 °C over the window's top edge and no further. Inside or below the
  window the factor is exactly 1, so a clean lap wears as it did.
- **Night is cooler** (`T_NIGHT_AIR`, `NIGHT_TRACK_K`, #15546). When `M4.isNight` holds for the session, the air is
  4 °C under the day's figure for that weather and the asphalt keeps a quarter of its daytime lead over the air
  (dry: 26 °C air and 30.5 °C track, against 30 and 48). The cooling solve keeps its daytime reference, so a set
  runs about 10 °C cooler at night. At the reference racing load every slick still settles inside its window. On
  an AI car's own clean lap, which works the tyre less, the soft reaches it at Las Vegas and Bahrain, the medium at
  Las Vegas only and the hard at neither (it lost 0.7 % and 1.2 % of grip there). Temperatures per circuit are not
  modelled: `tyreSeverity` carries them for wear.
- **A fresh slick comes out of blankets at 70 °C, an intermediate at 60 °C, and a wet at ambient (no blanket).** All three slicks below start under their windows: a soft (life 0.67) 0.7 % of grip
  down, a medium 2.2 %, a hard 4.0 %. The intermediate starts INSIDE its window
  (60 °C against a 57 °C floor); the wet starts below it. The slick's deficit is
  the out-lap cost, and it depends on the compound. Measured from the tyre fit to
  the end of the first full lap, against the same car on the same set held at
  or above its optimum (#15382):

  | Set (life) | Grip lost leaving the lane | Time to reach the window | Time lost, mean (range) |
  |---|---|---|---|
  | Soft (0.67) | 1.8-2.6 % | 10-30 s | 0.13 s (0.02-0.23) |
  | Medium (0.88) | 3.2-4.2 % | 14-105 s | 0.27 s (0.12-0.53) |
  | Hard (1.05) | 4.8-6.0 % | 24-92 s, once not within the lap | 0.49 s (0.27-0.80) |

  Conditions: dry, wear `real`, 20-lap race, one AI car alone, one stop at the
  end of lap 2, three cars at each of Monza, Red Bull Ring, Suzuka and Bahrain;
  no player lap was driven. So the warm-up takes the edge off an undercut on a
  hard and hardly touches one on a soft; the pit loss is what makes a stop
  expensive. The real-world 0.4-0.6 s (`docs/research/TYRE-STRATEGY-DESIGN.md` §2.8)
  is met on the hard only. FIA C10.8.4 says what a blanket may be, not the set-point; the
  60 °C intermediate and the unblanketed wet are the 2026 tyre-supplier practice
  the rules batch adopted. A qualifying set is still put on at its optimum.
- **Wear is per-axle, as a bias on one integration.** Braking loads the front
  (and brake bias says how much), traction loads the rear; the two shares
  average to exactly 1, so `c.tyreWear` — what the planner, the AI, the HUD and
  the pit call all read — is untouched and only `muF`/`muR` differ. Worn fronts
  stop the car turning in, worn rears let it step out: opposite complaints with
  opposite answers, which is what makes a gone tyre something you can drive
  around. `axleSplit` is a RATIO against `gripMul` because `muBase` already
  carries the shared drop. The wear integral is distance × load ×
  `(1 + W_SLIP_SPD · slide)` — rolling load still spends the set; sliding
  spends it faster (oxiphysics TireWearModel: wear ~ load × slip speed).
  At caution level 2 and above (VSC, safety car, red) race control stamps
  `c._scCaution` on every car in `beginLineStep`, the same per-car seam as
  `_scWeave`, and the wear step multiplies by `CAUTION_WEAR` (0.40). Green
  and a local yellow leave the mark at 0, so racing wear is unchanged. The
  mark is the flag, not the car's speed: a slow lap with no caution still
  wears by distance. Nothing here reads curvature or the racing line.
- **Circuit severity is what the SURFACE does, on top of what the layout does.**
  The emergent load already says how hard a LAYOUT works a tyre — it falls out
  of the forces the car made, with no authoring. `tyreSeverity` says what the
  abrasiveness, the tarmac age and the track temperature do on top, none of
  which geometry can know, and the two multiply. That decomposition is what
  lets the model say something one number could not: Monaco's layout works the
  tyre hard (1.221 emergent) while its surface and speeds work it gently, which
  is how one of the sport's most demanding layouts is one of its LOWEST deg
  circuits (0.050 s/lap against Austria's 0.097). Authored on the measured
  circuits (`docs/notes/TYRE-SEVERITY-AUTHORING-2026-09-30.md`); the rest use
  `SEVERITY_DEFAULT = 1.0` — the calendar-neutral placeholder, not a guessed
  surface class (`docs/research/TYRE-STRATEGY-DESIGN.md` §5.5).
- **The player is told, in words they can act on** (`js/race/engineer.js`).
  Every line names something to DO: graining says ease off and clean them up
  because it heals, blistering says the set is done because it does not, and
  the axle split says brake earlier or ease on the throttle. It ADVISES and
  never decides — nothing it says arms a stop. That is §11 decision 1 ("live,
  not pre-planned") made good: the AI has a plan and `PitLane.think` executes
  it; the player has an engineer.
  It reads the race around the player too: an undercut THREAT before the car
  behind boxes, where the stop rejoins (behind whom, or clear air), MANAGE when
  the set is short of the flag and PUSH when it has laps to spare and a car to
  catch, and PLAN B with the reason when the re-cut moves the stop. The
  driving coach files tyre wear by turn and names the corner eating a set
  that wears faster than its plan.
- **A stop fits what you OWN.** Real F1 allocates 13 sets a weekend and Apex has
  no practice sessions to allocate across — but career already tracks which
  parts you own, so `PitLane.pickFor` fits the fastest owned compound that still
  reaches the flag, and the career economy becomes the allocation rule with no
  new system (§6). Tread comes first and is not a preference: a save that owns
  no wet tyre still gets one from the class ladder, because the alternative is a
  player who cannot respond to the weather. This also fixed a real defect — a
  player stopping in the rain used to refit their garage slick, the exact loop
  the AI's weather rule exists to prevent.
- **The weather recourse now exists.** This section used to warn that a
  `dry→rain` arc "punishes a slick with no recourse… the first thing to revisit
  if rain feels unfair". Pitting IS the recourse. Acting on it automatically is
  the AI strategy phase's job, not the lane's.

Multiplayer replicates a car's rubber (`js/net/strategy-wire.js`, applied by
`netplay.js`): the fitted and pending set, tread, wear, temperatures, the stint
log and the pit state. Race plans are not replicated.

---

## Curvature channels — the "arc must not reach the driver" table

Every consumer of `Tracks.curvature()` (direct calls plus the
destructured aliases in `js/track/tracks.js` /
`js/track/scenery/build-props.js`)
classified into its legitimate channel. Audited 2026-08-27 by the
physics-contract-auditor: ZERO violations — every player-path read is
behind an assist knob that defaults to 0, or reaches only render / audio /
telemetry. `tests/unit/curvature-channels.test.mjs` asserts every file that
reads curvature appears here, so a new consumer must be classified before
it lands. That guard is bookkeeping (it counts call sites); the BEHAVIOURAL guard is
`tests/unit/curvature-contract-vm.test.mjs`: with assists off it swaps every runtime curvature,
racing-line and attack-zone table (`curv`, `lineRoadK`, `lineK` — what `TrackLine.pathK` reads, added #10399 —, `line`, `lineIn`, `lineOut`, `lineW`, `attackQ`, `toTurnIn`) under the player
on a straight and the three tightest corners of three circuits and requires the trajectory to stay
bit-identical (red on an injected steer, grip or racing-line read, 2026-11-10). The same swap runs again
with the AI field alive, parked half a lap away so that window cannot touch the player.

| file | sites (symbol) | channel | why it never reaches the player with assists off |
|---|---|---|---|
| `js/game.js` | `updateCar` k/`c.kCur` cache | **assist-gated** | every player-path use is multiplied by `ROAD_FOLLOW` (def 0) or sits inside `if (raceLineAssist !== 0)` (def 0); `c.kCur` feeds only render, and only for AI cars, WATCH & DRIVE replay puppets and net-owned cars (`netPlay.owns(c)`: posed off the wire, never the local player's): BodyAttitude's AI roll and the visible steer (`js/car/car-wheels.js` `steerFrac`: the front-wheel angle and the cockpit wheel's roll, the bend's Ackermann `atan(L·k)`, only where `arcSteered(c)` — `!c.human`, `G.realRace.owns(c)` or `G.netPlay.owns(c)` — `tests/unit/watch-wheel-roll.test.mjs` pins that the local player's car stays out, in a friend race too, and `tests/unit/car-fx.test.mjs` guards that a driven human car's wheels read no curvature). A puppet or a net-owned car skips the driving model, so its `updateCar` branch writes `c.kCur` from its posed heading change per metre (`CarWheels.poseArc`, no `.curvature(` call; #12751, #16477); nothing drives with it. `kPath` is `k / frenetH(c.s, c.x)` and reaches the player only as that same `ROAD_FOLLOW` term. The player's other `frenetH` is the `trackFrom` predictor stretch (a local guess the Newton foot replaces; §The player is a world-space rigid body), not a force |
| `js/game.js` | `updateCar` ERS boost / OT fire / brake look / lane target / overtake side pick / next-corner `c.kTurn` / get-a-run | **AI-only** | each inside the `!c.human` arm. The side pick passes the SAME `kA` the lane target already sampled into `AiDrive.otSide`, which breaks an equal-room tie toward the inside of the next corner — the arc chooses which way an AI goes around another AI, and touches no player force path. `c.kTurn` (2026-10-01: pass side, the level side-by-side election, the defender's predicted side) and `runExtra`'s read of `k` are the same kind: they move only AI targets. `attackQ` (baked zone quality into `runExtra` / `otWant`) and `toTurnIn` (the baked distance to the next turn-in, `TrackLine.attackAt`, which places `c.kTurn`, the zone gate and the `_aiOtPull` / `_aiDefend` contexts), `TrackLine.pathK` in the brake look (read only when the AI car is `onLine`, else the centreline `k`), `Tracks.bankAngle` in the brake look, and the AI arc advance (`c.human ? 1 : frenetH`) sit in that same arm. `js/physics/collide.js` reads `kTurn` only for an all-AI pair, so it never picks which car a PLAYER rub scrubs |
| `js/game.js` | `updateCar` AI lateral block: marble drop from the AI car's own state — body slip `atan2(vlOwn, max(4,|v|))` of its own lateral step; lock = hard braking at speed or `c.wheelLock` — for `DebrisWorld.tyreMarble` | **surface** | no curvature read (was `|k|·v²/g` until 2026-10-26; audit4 F1, DECISIONS #4); settled marbles are road state that cuts the player's grip via `DebrisWorld.marbleGrip` (≤7 %, debris on + `apex26.marbleGrip`); guard `tests/unit/debris-step-skip.test.mjs` |
| `js/game.js` | `updateCar` AI `yawTarget` (`steerVis·0.35 + clamp(-k·v·0.14)`) → `c.yawVis` | **broadcast-only** | the `else` arm of `if (c.human && c.head != null)`; writes the DRAWN heading only, never a force or steer input (swept 2026-10-05) |
| `js/game.js` | `updateCar` RACING LINE assist | **assist-gated** | inside `if (raceLineAssist !== 0)`; slider def 0 |
| `js/game.js` | `drivingLineApi` (feeds `js/render/shared/driving-line.js`) | **surface** | the DRIVING LINE ribbon: the adapter hands the builder the static curvature LUT, read once per circuit to place the line and shade its braking zones; a picture on the road, no car reads it. Same lateral formula as the assist-gated `lineX` so the two agree. The builder it feeds ALSO derives an audible cue — see the `driving-line.js` row |
| `js/render/shared/driving-line.js` | ribbon `build`/`speedAt`, plus `cue()` | **assist-gated** | the ribbon itself is surface; `cue()` turns the LUT's cornering speed into a brake-urgency ramp that `js/game.js` hands to `GameAudio.brakeCue` — AUDIBLE TO THE PLAYER, but gated by `DrivingLineOpts.brakeCue()` and audio-only: no force, torque or steer path. The one-time brake coach mark also reads it, as text (the `brake-cue.js` row). Escaped this table until 2026-09-22 because it reads an INJECTED `api.curvature(s)`, which the guard's alias test could not see |
| `js/garage/exterior-geometry.js` | `TrackSpline.curvature(track, s)` passed to detached pit scenery | **surface** | build-time placement of static garage-exterior geometry; owned mesh slice only, never read by a car or physics |
| `js/track/scenery/pits.js` | `ctx.curvature(box.s)` at the pit-box rows | **surface** | static dressing: each box's yaw follows the pit-lane arc, resolved once per circuit at build time and never read back by a car |
| `js/race/real-race-boot.js` | `dropSpeed()` (`AiDrive.cornerSpeed`) at a mid-race JUMP IN (the eager RealRace stub; the body reads it) | **AI-only** | the speed a car is DROPPED IN at without a real trace: the AI's own corner model and entry budget (`AiDrive.cornerSpeed`, `BRAKE`) over the next 220 m, read once at the drop for cars the AI drives — the seat car is handed to the AI (`setCarRole(me, false)`) BEFORE the drop and stays its for the 4 s hand-over, so no player-driven car ever takes the value; with the positions loaded the speed is the real car's instead. `FlyingStart.place()` (`js/race/flying-start.js`) reads the same value under the same rule: the car is the AI's for the run-up hand-over before the wheel passes |
| `js/race/flying-start.js` | `place()` → `plan()` `Tracks.curvature(track, s)` (time-trial / qualifying flying start, #12269) | **AI-only** | placement only: read once on the first countdown frame to choose the drop distance and the straight where the 3 s hand-over ends (`handover.far`, a distance, not a force). The car is the AI's (`setCarRole` AI) from the drop until `tick()` hands it over; after that nothing reads it, so the arc never steers, brakes or grips the player's car (granted by Bryce, #12283) |
| `js/game.js` | `coast` | **broadcast-only** | runs only on `c.finished` cars — driving control is already disconnected. Any future reuse of `coast()` on a live car is a BLOCKER |
| `js/race/pit-strategy.js` | `roadWalk` (the pit-loss estimate, #14895) | **AI-only** | the speed a car staying out carries past the pit complex, and the climb back to it, from the AI's own `AiDrive.cornerSpeed` over the road 1200 m either side; walked once per track, pace and caution level. The seconds go to the AI planner and, as text, to the PIT LOSS line, the strategy HUD and the player's advisory plan (**broadcast-only**: never executed for a human); no car's speed, force or steering reads it |
| `js/race/pit-geom.js` | `entryRunM` (now the fallback for a track built without the engine's window; `js/track/core/pit.js` `straightRun`, same `PIT_K`, owns it) | **surface** | where the pit lane OPENS, walked back from the start/finish line once per circuit to find where the last corner lets go. The aero-zones row below is the precedent and this is the same shape: a fixed zone computed from the static arc, gating a driver-INITIATED action (calling a stop) identically for every car, no force path, nothing read per frame. Replaced a flat 320 m that landed Monza's entry inside Parabolica — where the commit gesture (hold the pit side) asks a driver to hold a line mid-corner. Threshold 0.0035 (r ~= 285 m) is deliberately looser than a DRS zone's 0.0014: an entry needs "not actively cornering", not a proper straight |
| `js/physics/aero-zones.js` | `build` (plus the `def.turns` turn-pair spans) | **surface** | fixed FIA-style activation zones computed once per circuit; gates the driver-INITIATED X-mode button identically for all cars; no steer torque |
| `js/physics/debris-world.js` | `registerFurniture` (cones at the `def.turns` apexes) | **broadcast-only** | apex-kerb cones in the one-way cosmetic Rapier side-world |
| `js/camera/vantage.js` | `vantage` | **broadcast-only** | heli/side/cinematic plus ExtraRigs drone (side sway); trackside uses corner poses (no curvature); cam-avoid uses prop boxes only; 0 in every driven mode |
| `js/camera/flyby-seq.js` | `buildLine` (`Tracks.curvature`), `driveHero` (`TrackLine.at`) | **broadcast-only** | the Flyby hero car, below: a speed profile for the POSED menu car, held apart from the `DrivingLine` cache and dropped when the loading screen hands the cars back; no driving happens in that state |
| `js/camera/extra-rigs.js` | `droneFollow` | **broadcast-only** | optional `Tracks.curvature` read for drone side sway only; never reaches the car |
| `js/race/quali-model.js` | `lapTime` | **AI-only** | offline lap-time model for the simulated field, its corner speeds from the AI's own `AiDrive.cornerSpeed`; a player-driven lap always overrides it. Its corner samples read the road opened by half of the AI's `TrackLine.pathK` gain through linked fast esses (#8470), the same AI-only channel. A second read samples the road 60 m ahead for `AiDrive.wantBoost`, the driven AI's own ERS gate (#14433) |
| `js/physics/brake-cue.js` | `tick` | **assist-gated** | behind the BRAKE CUE slider (notch 1 = OFF); audio/haptic pulse only, no force path. Ships OFF: the store fallback is notch 1 (`store.get("brakeCue", 1)` in `js/input/steer-tuning.js` `applySteerTuning`, matched by the STANDARD preset); only picking a preset that writes a higher notch (ROOKIE 9, RELAX 8, PRO 4) or moving the slider turns it on. Its condition-aware estimate (`conditionCues`, default ON since #2177) scales the cue's grip by weather/tread and solves the corner speed with the car's aero load; still no force path (docs/notes/BRAKE-CUE-CALIBRATION-2026-10-27.md). **One exception, granted by Bryce (#15213):** with the cue OFF, the ONE-TIME brake coach mark (`lineUrgency` in `js/ui/onboard.js`) still reads the corner, as `DrivingLine.speedAt` / `cue` one second ahead (the `driving-line.js` row), until it has been shown once. It is text only (**broadcast-only**): no sound, no vibration, no force, and the cue setting stays off |
| `js/audio/driving-cues.js` | `tick` | **assist-gated** | behind the AUDIO DRIVING CUES slider (`audioCues`, notch 1 = OFF, STANDARD/PRO stay OFF; ROOKIE/RELAX bundle mid notches); braking tone + L/R corner calls via `GameAudio.driveBrakeTone` / `cornerCall` — audio-only, no force/steer path, never `G.announce` / race radio. Early-returns before any `Tracks.curvature` read when OFF |
| `js/agent/apex.js` | probe/scan/cinematic/tourShots/corners/obs/trackShape/trackProfile, the `def.turns` count in `info` | **broadcast-only** | `__apex` dev/telemetry reads; nothing writes into the driving model |
| `js/agent/agentview.js` | state dump, corner table (its `def.turns` source label) | **broadcast-only** | agent telemetry output |
| `js/perf/soak-run.js` | `probe` + the `control` look-ahead loop (AUTO SOAK) | **assist-gated** | a soak-only INPUT SYNTHESISER, the same law as `tests/specs/autopilot.spec.js`: it writes `G._testInput` (the seam `inputOf()` reads for the local car) and nothing else on the car. It exists only between `SoakRun.start()` and `finish()`; `start()` is called only by perf harnesses a person starts (PhoneRecorder's AUTO SOAK button, `js/perf/bench-run.js` BENCHMARK legs, `js/perf/gpu-test-run.js`), and it is not a setting, persists nothing, and clears `_testInput` on completion, quit, or a hidden page. `drive()` / `policy()` (#6397) lend the same law, bent onto the pit lane by PitLane's own `laneX` / `laneDrive` / `entryV` / `approachV`, to an AGENT: the phone bridge's `drive` command and `__apex.rollout({policy:"autopilot"\|"box"})`; same seam, started only by that command, released on stop, pause, quit, a hidden page or a trusted touch/key. A normal race never reaches it, with assists on or off |
| `js/ui/track-maps.js` | measureApex/detectDRS/detectCorners, `def.turns` corner labels, `cornerSpeed` (the AI model's speed, km/h, for the corner readouts) | **broadcast-only** | 2D picker/popup/minimap outlines and their corner-speed text (menus + HUD drawing only) |
| `js/editor/validate.js` | `straightRun` (TrackPit's `PIT_K` walk from the start line) + the built `curv` LUT in `judge` (aliased `curv = tr.curv`) | **broadcast-only** | the track designer's validator: judges a design's BUILT centreline for the editor's issue list (radius, kink, fold, start straights, lap estimate) and the picker's baked turns, read once per edit in a menu — the race that follows builds its own LUT and no car reads these numbers |
| `js/track/core/surface.js` | findCorners, bankingProfile, `bankAngle`, banked-corner pick, `bankZones`' and `turnCorners`' `def.turns` anchors (turnCorners: the kerb pass's curated-turn kerbs, #13751; moved from core/mesh.js, #9330; mesh.js's `buildRoad` racing-line wear band reads `track.line`, the line LUT TrackLine.bake derived from curv, and no curvature itself) | **surface** | build-time road-geometry decisions baked into the mesh — road shape itself; `bankAngle` is the accessor the AI look and the agent corner report call; the wear band is vertex COLOUR along the baked line, a picture on the asphalt no car reads |
| `js/track/tracks.js` | build LUT bake (`track.curv`); re-exports `bankAngle` | **surface** | the producer itself (centreline curv[] bake); `bankAngle` is TrackMesh's accessor, re-exported here |
| `js/track/scenery/build-props.js` | signboard side pick, pit-pass curvature, `def.turns` fence gaps / run-offs / lane corners | **surface** | static scenery placement (`TrackBuildProps.build`) |
| `js/track/scenery/lamps.js` | braking-zone lamp placement (the custom-lamp cap's priority, `selectCustomLamps`) | **surface** | static scenery placement (`SceneryLamps`, called by `TrackBuildProps.build`) |

### Token ledger — curvature by any route

The table above counts `.curvature(` CALLS; a player-path read can also arrive as the cached field
`c.kCur`, a racing-line read (`TrackLine.at` / `attackAt` / `pathK`), a direct LUT index (`track.curv[i]`,
`lineRoadK`, `lineK`, `kPath`), a bound alias (`const f = Tracks.curvature; f(s)`), the banking angle
(`bankAngle`), the Frenet stretch (`frenetH`), the next-corner curvature (`kTurn`) or the baked attack-zone
quality (`attackQ`), and since #10399 a destructured `pathK`, an aliased LUT (`const cv = track.curv; cv[i]`), the baked
distance to the next turn-in (`toTurnIn`), the TLX line corners (`lineCorners`), the AI corner-speed model
(`cornerSpeed`) or the curated apex fractions (`def.turns`). So `tests/unit/curvature-channels.test.mjs` also pins, per
file, the count of the bare tokens `kCur kPath pathK lineRoadK lineK TrackLine. .curv curvature bankAngle frenetH kTurn
attackQ toTurnIn lineCorners cornerSpeed def.turns` on comment-stripped source (`TOKENS`). A file
with hits must be a row of the table above or a bullet here; raising a count means editing `TOKENS` and
the row or bullet that classifies the new hit. The player-force path — `js/physics/player-forces.js`,
`js/physics/grip-steer.js`, `js/physics/wheel-state.js` — must carry ZERO hits (fixtures inject each route
into a copy of `player-forces.js` and require red). Files with hits that are not table rows:

- `js/agent/agentview-corners.js` — **broadcast-only** — the corner report calls `Tracks.bankAngle` and names its corners from `def.turns` for the agent help table; nothing writes the driving model. The other hit is the word in that help string.
- `js/car/car-wheels.js` — **broadcast-only** — the visible steer `steerFrac` (front-wheel angle and cockpit wheel roll, the race drawer `createRaceWheels`) from `c.kCur`, only for an AI, a WATCH & DRIVE replay puppet or a net-owned car (`arcSteered`; the `js/game.js` `kCur` row).
- `js/input/adaptive-assists.js` — **assist-gated** — reads `c.kCur` only to hold a pending DRIVING HELP step until the car is out of the corner; it writes the existing `drivingHelp` setting and never a force.
- `js/physics/ai-drive.js` — **AI-only** — racecraft rules (`otWant`'s `attackQ`, `sideYieldsA` / `otSide` / `passSideBonus` / cover on `kTurn` and `ctx.toTurnIn`) and the AI corner-speed model `cornerSpeed` it defines and exports. Callers pass the numbers; this file reads no track table.
- `js/physics/body-attitude.js` — **broadcast-only** — AI body roll from `c.kCur` (a net-owned AI car's too); drawn only, the human branch reads its own `speed·yawRateCur` (the `js/game.js` `kCur` row).
- `js/physics/collide.js` — **AI-only** — `sideYieldsA` gets `cornerK(a.kTurn, b.kTurn)` only when both cars are AI, else 0, so a curvature read never picks a player's scrub (the `js/game.js` `kTurn` row).
- `js/race/car-fields.js` — **surface** — the car-field schema names `kCur` and `kTurn` as fields (reset to `undefined`); no read of either value.
- `js/circuits/scenery/indianapolis.js` — **surface** — `lineK` is a local index into the scenery spline's knots, not the line LUT.
- `js/render/glx/glx.js` — **surface** — `lineK` is the DRIVING LINE ribbon's uniform cache, a name collision.
- `js/editor/insight.js` — **broadcast-only** — the track designer's insight panel reads the built `curv` LUT (aliased `curv = tr.curv`) to draw corner bands in a menu.
- `js/editor/randomise.js` — **broadcast-only** — DESIGNED RANDOMISE's `features` reads the built `curv` LUT to score a candidate circuit's corner-radius variety in the editor (moved from insight.js, #8338 m6; it guards on `tr.curv`); no car reads it.
- `js/editor/scenery-preview.js` — **surface** — hands `Tracks.curvature` and the built `curv` LUT to `TrackPit.build` / the scenery api for an editor preview.
- `js/track/core/line.js` — **surface** — the racing-line producer (`TrackLine` bakes `line`, `lineK`, `lineRoadK`, `attackQ`, `toTurnIn` and `lineCorners` from `curv` and the `def.turns` apexes, and defines `pathK`).
- `js/track/core/pit.js` — **surface** — `straightRun` walks an injected `curvature` once per circuit to open the pit lane (the `js/race/pit-geom.js` row).
- `js/track/core/spline.js` — **surface** — defines and exports `curvature` itself (it reads its own `track.curv` LUT).
- `js/learn-drills/aero.js` — **surface** — `TrackLine.at` seats the drill cars at `begin()` and places the braking-zone road strip before the first `def.turns` apex; no force read.
- `js/learn-drills/charge.js` — **surface** — `TrackLine.at` seats the car once at `begin()` (placement, #6559 §1e rule 2); never read while driving.
- `js/learn-drills/dive.js` — **surface** — the same one-shot `begin()` placement.
- `js/learn-drills/grip.js` — **surface** — the same one-shot `begin()` placement, a lead before the last `def.turns` apex.
- `js/learn-drills/harvest.js` — **surface** — the same one-shot `begin()` placement.
- `js/learn-drills/lines.js` — **surface** — the same one-shot `begin()` placement before the last `def.turns` apex; `sample()` (read-only accumulator) and the widget place the drill marks and readout from that apex.
- `js/learn-drills/sim-drill.js` — **surface** — the same one-shot placement of the strategy drills' AI car (`place()`, run by `begin()` and each round's restaging); the player's car is parked, no steer.
- `js/learn-drills/taper.js` — **surface** — the same one-shot `begin()` placement.
- `js/learn-drills/telemetry.js` — **surface** — the same one-shot `begin()` placement.
- `js/learn-drills/torque.js` — **surface** — the same one-shot `begin()` placement.
- `js/learn-drills/tyre-heat.js` — **surface** — the same one-shot `begin()` placement.
- `js/learn-drills/wake.js` — **surface** — the same one-shot `begin()` placement, both cars before a `def.turns` apex.
- `js/learn-drills/thumb-drill.js` — **broadcast-only** — goal metres for the thumb drill's corner list from `def.turns`; drill text, no input to the car.
- `js/race/coach-lap-tracker.js` — **broadcast-only** — corner bounds from `def.turns` for the coach's per-corner split; telemetry only.
- `js/race/driving-coach.js` — **broadcast-only** — coaching text ("TURN n IS EATING THE FRONTS") keyed by `def.turns`; writes no input.
- `js/race/race-insights.js` — **broadcast-only** — HUD insight lines placed by the `def.turns` apexes.
- `js/data/telemetry-view.js` — **broadcast-only** — Data Hub corner-speed readout via `TrackMaps.cornerSpeed` (text only).
- `js/ui/circuit-details-panel.js` — **broadcast-only** — the circuit details panel's corner speeds via `TrackMaps.cornerSpeed` (menu text).
- `js/ui/loading-screen.js` — **broadcast-only** — the loading screen's corner speeds via `TrackMaps.cornerSpeed` (text).
- `js/editor/designer.js` — **broadcast-only** — the designer card's corner count, `def.turns.length` (menu text).
- `js/editor/followup-tools.js` — **broadcast-only** — the designer's memory cards from `def.turns` (menu panel).
- `js/editor/track-themes.js` — **surface** — the editor theme's scenery builder takes the built `curv` LUT from its api; static placement.
- `js/track/build-worker.js` — **surface** — posts the built `curv` LUT back from the track-build worker; the producer's transport.
- `js/track/core/mesh.js` — **surface** — kerb rows anchored at the `def.turns` apexes, baked into the road mesh once per circuit.
- `js/track/scenery/structures.js` — **surface** — wall-height rows anchored at a `def.turns` apex; static scenery.
- `js/render/three/tlx-util.js` — **surface** — uses `def.turns` to centre smooth lighting changes on apexes. Camera position controls the blend. No input reaches vehicle physics.
- `js/render/three/tlx.js` — **surface** — sets the DRIVING LINE's `lineCorners` uniform (fade the straights); a picture on the road.
- `js/render/three/tsl-fx.js` — **surface** — declares that `lineCorners` uniform for the line shader; a picture on the road.
- `js/render/three/tsl-surface.js` — **surface** — reads `track.lineCorners` to shade the line's corner zones; a picture on the road.
- `js/circuits/scenery/abudhabi.js` — **surface** — static scenery anchored at `def.turns` apexes (build time).
- `js/circuits/scenery/bahrain.js` — **surface** — static scenery anchored at `def.turns` apexes (build time).
- `js/circuits/scenery/baku.js` — **surface** — static scenery anchored at `def.turns` apexes (build time).
- `js/circuits/scenery/catalunya.js` — **surface** — static scenery anchored at `def.turns` apexes (build time).
- `js/circuits/scenery/hungaroring.js` — **surface** — static scenery anchored at `def.turns` apexes (build time).
- `js/circuits/scenery/jacarepagua.js` — **surface** — static scenery anchored at `def.turns` apexes (build time).
- `js/circuits/scenery/jeddah.js` — **surface** — static scenery anchored at `def.turns` apexes (build time).
- `js/circuits/scenery/jerez.js` — **surface** — static scenery anchored at `def.turns` apexes (build time).
- `js/circuits/scenery/kyalami.js` — **surface** — static scenery anchored at `def.turns` apexes (build time).
- `js/circuits/scenery/qatar.js` — **surface** — static scenery anchored at `def.turns` apexes (build time).
- `js/circuits/scenery/singapore.js` — **surface** — static scenery anchored at `def.turns` apexes (build time).
- `js/circuits/scenery/suzuka.js` — **surface** — static scenery anchored at `def.turns` apexes (build time).
- `js/circuits/scenery/vegas.js` — **surface** — static scenery anchored at `def.turns` apexes (build time).

The `def.turns` readers (#10399 X5) read no curvature, so they are bullets here, not table rows (the no-ghosts check
rejects a row that does not call `curvature`); the issue's list (race-insights, driving-coach, coach-lap-tracker, the
Lines and thumb drills, track-maps) is a subset of the files the widened regex found.

The learn-door `TrackLine.at` reads #7251 named (drill grid placement, Aero road marking) moved with the drills
into `js/learn-drills/`; `js/ui/learn-door.js` carries no token today. The drills' placement is the same kind
of one-shot reset as the incident handback below: it writes the car's lateral seat before the drill's clock runs and
no force, steer or grip input reads the line afterwards (`tests/unit/curvature-contract-vm.test.mjs` drives the Lines drill).

A module that consumes only REPORTS other code already produced is not in this
table, because it has no curvature site to classify — the first-run coach marks
(`js/ui/onboard.js`) are the worked example: they read `BrakeCue.debug().urgency`,
the overtake arm flag the HUD already draws and `G.aeroZoneAhead`, and write only
to `#announce`. `tests/unit/onboard.test.mjs` asserts the source contains no
`Tracks` read, no `curvature`, and no assignment to a car — which is what keeps
it out of this table honestly rather than by omission.

**Grip steer** (`js/physics/grip-steer.js`) is likewise absent: it caps the
player's `driverDelta` from own-state only (`vLat`, yaw rate, speed, `muF`)
behind `GripSteer.setLevel` (notch 1 = OFF). `tests/unit/grip-steer.test.mjs`
asserts the source has no `Tracks` / `curvature` / `kCur` and that notch 1 is
identity.

**The Flyby hero car** (`js/camera/flyby-seq.js` `driveHero`) sits in the **broadcast-only** channel (its
table row above). It reads the racing line (`TrackLine.at`) and its own speed profile, built from the curvature LUT
for the class of the car on screen (`buildLine`; never the last race's `DrivingLine` cache, which it puts back as it
was, #14550): during the pre-race
Flyby, while the loading screen is up in the menu state (`js/race/start-lights.js` hands it `G.cars` only
then, via `setHeroCars`), it POSES the hero car on the line at the filmed corner (`placeHero` writes its
drawn position and speed) and `restoreHero()` puts the saved state back when the cars are handed back. No
force or steer input is read or written; no driving happens in that state. Flagged by the 2026-11-18
physics-contract audit (#5716).

**Localized rain** (`js/race/rain-cells.js`, read by `js/race/weather-arc.js`
`wetnessAt`) is a classified exception in the **surface** channel, not a
table row, because it reads no curvature (the no-ghosts check would reject the
row): under a MIXED shower that covers a window of the lap, `gripMult(c)` in
`js/game.js` reads the road wetness at the car's own arc position `c.s` — the
water on the asphalt under the tyre, like a gravel trap or a kerb, never the
track's shape or the racing line. The cell is placed from the start weather,
the host's plan `{to, dur}` and the track length alone, drifts on the shared
race clock, and every segment keeps WeatherArc's closed-form τ lag, so it is
the same for every car at the same `s` and on every peer. Tread advice and pit
calls (`treadFor`) read the LAP MEAN (`trackWetness()`), which is what makes a
half-wet lap a tyre dilemma. Ruled 2026-10-14 with the localized-rain change; a
curvature or line read added to the cell model would make it a table row.

**The drying line** (`dryLine` in `js/race/weather-arc.js`, #1627) extends that surface read laterally:
`wetnessAt(s, x)` shaves up to 60 % off the wetness inside a groove ~2.2 m either side of a worn-in line, scaled by
`sqrt(1 - w)`, so a part-dry road dries on the line first while a soaked (1) or bone-dry (0) road has no line and the
dry pins stay unchanged. The groove centre is a smooth hash of the lap fraction alone (traffic-worn rubber, a surface
property): no curvature, no `kCur`, no racing-line or AI-line read, so nothing the arc could tell the driver. `gripMult`
passes `c.x` and `frame.wetness` reads the view's own `(s, x)`, so grip, shaders and the HUD agree. Tread advice stays on
the lap mean. The line exists only where the road is drying or steady (#15545): `grooveOf` scales it by the share of the
last 5 s (`DRYLINE_FADE_S`) in which that road was NOT getting wetter (`RainCells.wettingS`, exact on the race clock), so
arriving rain takes it away and grip never steps. The actual rate decides, not the target: a road held steady under a
wetter target (LEARN's Wet Weather Lines) keeps its line. Under a local shower each segment has its own value for grip;
the drawn road has one strength for the lap, the view car's (`frame.wetnessGroove`).

**A MIXED race's clock** (#15545): the change takes 2 to 7 minutes at any distance, and above 5 laps it starts late.
`WeatherArc.startFor` hashes the start weather, the plan `{to, dur}`, the laps and the track length, which both peers of
a friend race hold, so nothing new is sent; a change that starts late ends by 90 % of a race driven at 70 m/s. The arc's `t` is
negative until the start. The drying lag is the arc's own `tauD`: 36 s × `sqrt(laps / 5)`, held between ×1 and ×3. That
scale is game balance, not a measurement.

**The incident handback heading reset** (`js/physics/incident-sim.js`, the
settled-backwards branch of the Rapier takeover's handback, fbaf18822) is a
classified exception, not a table row, because it reads no curvature (the
no-ghosts check above would reject the row): when a HUMAN car comes back from
the takeover settled and facing against the track, `c.head` is snapped to the
centreline TANGENT from `Tracks.sample(G.track, c.s)`. Channel: **surface** — a
one-shot recovery reset onto the road's own direction, the same move
`rescuePlayer()` in `js/game.js` makes, fired by an incident rather than per
frame, with no curvature, racing line or `kCur` input and nothing applied while
the player is driving. Ruled 2026-10-05 from the physics-contract sweep at
`934e8b2cb`; a curvature or line read added to that branch would make it a
table row and need its own ruling.

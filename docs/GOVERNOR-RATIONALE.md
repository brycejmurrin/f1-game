# PerfGov — the governor's design rationale (`js/perf/governor.js`)

Moved verbatim out of `js/perf/governor.js` (2026-11-10) so the eager boot wall stops parsing ~42 KB of
comments on every visit; the same method as [GFX-CONTRACT.md](GFX-CONTRACT.md). Each long comment block in the
source became a one-line `// Why: docs/GOVERNOR-RATIONALE.md §gov-N.` pointer; §gov-N below is that block, word
for word, with the code line it sat above. Edit the rationale here. The tier table stays in the source (a test
pins it). Line numbers are from the tip before the move (`9adb7a38`).

### gov-1

Above `let _frameEMA = 16.7;` (was line 14).

```text
Holds framerate by scaling the 3D render resolution (gfx.setRenderScale) when
frames run slow, restoring sharpness when there's headroom. Conservative:
only downscales when clearly missing THIS DEVICE'S OWN observed budget (see
_floorMs below — ~19 ms EMA at the 60 fps default) so a healthy vsync-capped
display never degrades; upscales slowly to avoid oscillation.

SETTLE, don't HUNT: every scale change reallocates all HDR/bloom targets
(setRenderScale -> resize -> createTargets) — a visible hitch. The old
governor bounced around the budget edge (down at >19 ms, straight back up at
<14 ms, with a coarse 0.1 down-step that easily overshot the up threshold),
so a phone on GRAPHICS: HIGH — which sits right at that edge (DPR 2.0 + the
haze/lamp-volumetric passes STANDARD keeps off) — oscillated ~once a second
and each realloc read as a "jump". Now: snap down promptly, then HOLD the
lower scale (_downHold) and only creep back up under clear, sustained
headroom (within 0.6 ms of the derived budget, `RESTORE_WITHIN` — see _floorMs). Desktop /
STANDARD-tier sit at scale 1 and never enter these branches, so their
(already smooth) behaviour is unchanged.
```

### gov-2

Above `let _govT = 0;            // frames since the last evaluation` (was line 32).

```text
TWO CLOCKS. `_frameEMA` settles per FRAME (alpha 0.1 a frame), so the
windows that exist only to let it settle before a verdict — the 45-frame
evaluation cadence and the short post-step verify windows in `_govCool` —
stay frame-counted: they are the same number of samples at any refresh
rate. The waits this file PROMISES IN SECONDS — the recovery hold, the
refused-climb backoff, the restore and verify-fail cooldowns — were frame
counts too, and every comment translated them at 60 fps: a 120/144 Hz
display ran each ~2x faster than designed, weakening exactly the settling
guarantees described below on the devices most likely to run the game.
Those now run on `_govCoolMs` / `_downHold` in ms of the dtMs tick() gets.
```

### gov-3

Above `let _live = false;` (was line 50).

```text
A COOLDOWN ONLY MEANS SOMETHING WHILE FRAMES ARE BEING MEASURED. Boot arms
two of them before the first race tick — js/ui/scale.js applyResMode() ->
setAutoRes(true) on every load, js/perf/quality-preset.js applyLive() -> setUserTier(2)
on every phone — and tick() only counts them down in a race, so the first
300 race frames were spent inside a cooldown that protected nothing. That
window is the ONLY one in which a device slow from frame 1 is catchable:
`_frameEMA` (alpha 0.1) outruns `_floorMs` (0.02 upward) over roughly frames
10–95, then the floor arrives at the same number and the device reads as
externally capped for the rest of the session. A phone steady at 33 ms from
lights-out was never degraded at all. So: arm a cooldown only while live
(menu-time changes are settled by the race-start reset in sentinelArm
anyway), and re-open the window at every race start.
```

### gov-4

Above `const CLIMB_SURVIVE_MS = 30000;` (was line 70).

```text
A CLIMB IS NOT PROVED BY SURVIVING ONE EVALUATION — IT IS PROVED BY SURVIVING
THE LOAD. `_pendingVerify` reverts a climb that was wrong within one
evaluation window; it cannot see a climb that the next heavy corner undoes
eight seconds later. Both are the same mistake — the headroom was A GAP IN
THE LOAD, not the device getting faster — but only the first one cost the
governor any patience, and `_upBackoff` was then reset by every climb that
merely passed its verify. So on a circuit with one heavy section per lap,
which is every circuit, the governor cut in the heavy part, climbed back
through the light part, and did the same again next lap, for the whole race.
Each end of that cycle reallocates every HDR/bloom/SSAO/god-ray target
(setRenderScale -> resize -> createTargets) — what this file's header already
calls "a visible hitch". Measured against this same tick() (a 26 ms section
for 8 s of a 35 s lap, 13 ms elsewhere): 30 reallocations in a 300 s race, a
median 8.1 s apart, clustering at 4.7 s, and the scale ends back at 1.0 —
every one of them bought nothing, which is the whole complaint. A cut that
lands while a climb is still on probation is therefore charged exactly like a
verify-refused climb, and patience is restored only by a climb that OUTLIVES
the window. The governor then settles on the scale that holds through the
heavy section instead of chasing the track layout around the lap.
One lap's worth of load variance: shorter, and the next lap's heavy section
still reads as a fresh, uncharged cut, which is the bug.
```

### gov-5

Above `let _scaleCap = Infinity;` (was line 92).

```text
A CUT IS EVIDENCE ABOUT THE SCALE IT CUT FROM, and nothing kept it.
`_scaleFutile` records that the scale LEVER bought nothing; no state recorded
that a particular scale VALUE did not hold. So one hold later the restore
ladder climbed straight back toward the resolution the governor had just
measured as too expensive, the next heavy section proved it too expensive
again, and the pair repeated for the whole race. Patience alone cannot fix
that — it only spaces the same wrong climb further apart. Keeping the
ceiling ends it: never climb to within one down-step of a scale that missed.
THE SENTINEL MUST NOT BE A VALUE THE MEASUREMENT CAN PRODUCE. This was
initialised to 1 and compared with `>= 1`, which made "nothing refused yet"
and "scale 1.0 missed the budget" the same state — and 1.0 is the scale a
cut most often comes FROM. So on the single most common shape, a device
that holds the budget at 0.9 and misses only at full resolution (this
file's own header example: "a phone on GRAPHICS: HIGH... sits right at that
edge"), the ceiling stayed 1, the ladder climbed straight back into the
resolution that had just missed, and the cap contributed nothing. Verified
against the unfixed code: byte-identical reallocation timestamps. Infinity
is unreachable by any cut or refused climb, so `> 1` now means exactly
"no measurement yet".
```

### gov-6

Above `let _capProbeMs = CLIMB_SURVIVE_MS;` (was line 117).

```text
The ceiling EXPIRES, or a device that was slower for one stretch — a weather
effect, a full field on lap one, a thermal excursion that passed — could
never have its resolution back. UNBROKEN headroom is the whole
discriminator, and it is the SAME question the survival window above asks
from the other side: a climb is believed once it has outlived a lap's load
variance, so a ceiling is forgotten once it has gone that long unchallenged.
One constant, both directions. It lifts the ceiling ALL THE WAY rather than
a step at a time — a genuine recovery should not buy its resolution back one
reallocation per minute — and a ceiling that was right is simply re-measured
by the one climb that follows, at the doubling patience every refusal earns.
```

### gov-7

Above `const DEGRADE_CONFIRM = 2;` (was line 142).

```text
THE OTHER SIDE OF THE SAME LOOP, from PR #190. The state above damps the
RESTORE side — a climb must outlive the load, and a scale that missed is
remembered so the ladder stops walking back into it. This damps the DEGRADE
side: a repeat cut must be confirmed before it is paid for. They are
independent and both are kept; between them the cut and the climb each have
to mean something before a reallocation is spent on it.
Consecutive evaluations over the degrade threshold before the governor spends
a render-target reallocation. Two is one confirmation, ~0.75 s apart at 60 fps
(tick() evaluates every 45 frames) — long enough that a transient cannot move
the scale, short enough that real overload is still caught promptly.
```

### gov-8

Above `let _scaleFutile = false;` (was line 156).

```text
The scale lever is INEFFECTIVE on this device right now — set when a
scale-down step was reverted for buying nothing, cleared once a tier has been
shed (the next rung may change that) or once headroom returns.

Without it the ladder cannot be reached on a CPU-bound frame. The degrade
branch sheds a tier only in the `else` of "did setRenderScale move?", and
setRenderScale only refuses at the 0.5 clamp or its 0.02 dead zone — so while
the scale can still nominally step, `stepped` is true every time and the
tier branch is never evaluated. On a frame whose cost is not fill-bound,
every one of those steps is then reverted by the verify below for failing to
improve the EMA, and the governor loops forever on the one lever that cannot
help while shedding nothing. Measured on an iPhone at Bahrain/night, build
1284, 25 s per backend: WebGL2 sat at scale 0.80 / tier 0 / 23 fps, while
WebGPU and three.js — where the scale lever did bite — reached tier 2 and ran
at 60 and 40 fps. The slowest backend was shedding the least work.

"Reverted for buying nothing" is the honest signal that the lever is wrong,
and it is already computed; this just stops throwing it away.
```

### gov-9

Above `let _computeBound = false;` (was line 192).

```text
THE §2au DISCRIMINATOR (docs/notes/PERF-FINDINGS.md §2au). The floor below does
what it was built to do — and that is the defect: on a genuinely slow phone
it converges on the sustained frame time within ~2.7 s, `degradeAt` becomes
unreachable, and only the ladder's FIRST rung is ever taken (live capture:
Suzuka, 32.2 fps, scale 0.5, tier 0, nothing shed). The floor cannot tell a
slow device from an externally capped one, but `_pendingVerify` already
can: an external cap is INDIFFERENT to render scale, a compute-bound frame
is not. So a verified step — a down-step the EMA felt, or an up-step it
refused — latches `_computeBound`: the floor rewinds to the lowest value
observed this race (`_floorMinMs`, the budget the device had when the
episode began) and may then only creep at FLOOR_UP_A_BOUND, so the ladder
keeps shedding rather than restoring until the rungs run out or stop
helping. A verified INDIFFERENCE — a down-step that bought nothing, big
probe included, or a tier probe rolled back — clears the latch, as do the
restore branch (the device meeting its pre-episode budget again), a frame
below the race's best cadence (a cheap moment: the budget is intact), and
race start. The capped-clock protection is untouched: a capped device never
produces the evidence that latches this, so its floor still converges on
the cap and it still settles at full quality.

Two guards keep the held floor from overshooting. The ceiling's headroom
test in _ageClocks reads `_floorShadowMs` — a shadow floor that adapts at
the normal rates and never rewinds — because against the held floor a
plateaued EMA would read as "still missing" forever and a measured ceiling
could never age out. And a latched degrade step must clear the held
threshold by DEGRADE_OVER a second time: the margin over a stale minimum
is weaker evidence than the margin over a live floor, so it is asked for
twice — the same conservatism DEGRADE_CONFIRM applies in time, applied in
magnitude. A lap's heavy section, ~1 ms over the held threshold after two
cuts, is absorbed; a §2au device, several ms over it at every rung, is not.
```

### gov-10

Above `let _floorMs = 16.7;` (was line 231).

```text
THE BUDGET IS DERIVED, NOT HARDCODED. "> 19 ms" only ever meant "slower than
a 60 Hz display can go" — it silently assumed the frame INTERVAL is a proxy
for frame COST, which is true only while the display is what you are
competing with. Under an external cap (iOS Low Power Mode throttles rAF to
30 fps, a 30 Hz panel, a browser background throttle) the two decouple: every
frame lands at ~33.3 ms no matter how cheap it is to draw, an interval-driven
governor downscales to the floor and sheds every optional feature within ~27 s,
and NONE of it can help — the clock is capped externally and has nothing to
do with how long the frame takes to draw. `_floorMs` tracks the FLOOR of
observed frame intervals (a low percentile, not the mean — the fastest this
display has actually gone) and the thresholds below are relative to it, so a
60 Hz panel keeps the plain numbers (floor settles near 16.7 ms) while
a capped device is correctly judged to be MEETING its budget instead of
chasing a number it cannot move. Pulled toward a faster observed frame
quickly (that is direct evidence the device can go there); crept toward a
slower one slowly, so a single stray heavy frame can't redefine the budget —
only a SUSTAINED absence of fast frames (exactly what a hard rAF cap looks
like) moves it.
```

### gov-11

Above `const SPIKE_MS = 100;` (was line 253).

```text
DEGRADE_OVER sits ABOVE the floor; RESTORE_WITHIN also sits above it, just
barely. That asymmetry is what lets the governor go both ways: a restore
threshold 4.2 ms BELOW the floor, `_frameEMA < _floorMs - 4.2`, is
UNSATISFIABLE: `_floorMs` chases dt down at alpha 0.3 and
up at 0.02 while `_frameEMA` moves at 0.1 in both directions, so from their
shared 16.7 start `_floorMs <= _frameEMA` is an invariant and the EMA can
never get 4.2 ms below a floor that is already at or under it. Simulated
over 60 million frames across constant 8.3/16.7/33.3, bimodal, uniform
1-96 ms and load-then-recover sequences: the predicate fired ZERO times and
its closest approach was exactly 4.2000 ms — the threshold itself, at every
steady state. Any device that degraded once would stay degraded for the
whole session, and the crash sentinel's pre-drop at js/game.js could never
climb back either.

The reason no statistic over dt could have worked: the frame INTERVAL is
clamped from below by vsync. A frame costing 4 ms and one costing 15 ms both
report 16.7 ms on a 60 Hz panel, so headroom is invisible in the interval by
construction. Degrade works because slowness genuinely stretches the
interval; restore cannot be the mirror of it. What IS observable is the EMA
settling back ONTO the floor — that means frames have stopped missing — so
restore asks for exactly that, and the up-step is verified like the down-step.
SPIKE_MS is the "this frame is not evidence" cap; SPIKE_RUN is how many
consecutive over-cap frames stop being a spike and start being the device.
3 at <10 fps is ~0.3-0.6 s — long enough that a resume or a GC pause never
reaches it, short enough that a genuinely slow device is seen almost at once.
SLOW_CAP is the ceiling on a sample from inside such a run. It is NOT
SPIKE_MS: clamping a run to 100 would make every sub-10-fps state read as
exactly 100 ms, and `_pendingVerify` judges a step by whether the EMA MOVED —
so the governor could see that it was slow but never whether a cut helped,
and would revert every step it took. 1 s keeps real magnitude across the
whole 10-fps-to-1-fps range while still bounding a pathological hitch; a tab
resume never reaches it at all, because one frame is not a run.
```

### gov-12

Above `let _pendingVerify = null;   // {kind:"scale"|"tier", prev, ema} for the last unverified step` (was line 291).

```text
MAKE THE DEGRADE CAUSAL. The derived budget above is the right model but
takes a couple of seconds to settle; this is the net for while it does, and
for any cause of capping the model does not anticipate. Every downscale/
feature-shed step is provisional until the NEXT evaluation: if the EMA did
not improve by a meaningful margin, the step bought nothing, so fill rate
was not the bottleneck — revert it and hold off rather than immediately
repeating the same failed step, which is what turned one bad guess into
"runs to the bottom of the ladder and stays there for the session".
VERIFY_MARGIN is deliberately SMALL, not "how much better should this look":
a genuinely GPU-bound step (fill rate really was the cost) still shows a
real, if partial, improvement — a 0.1 scale cut rarely halves the frame,
because plenty of per-frame cost does not shrink with the render target —
so a margin sized for "meaningfully better" discarded real, working steps
and re-tried them every cycle, which is a slower version of the exact
oscillation _downHold exists to prevent (measured while tuning this: at
margin 2 a genuinely slow device cycled its scale down and back up every
~7 s forever instead of settling). A capped clock, by contrast, shows
~zero improvement — the frame time was never coupled to the render target
at all — so even a small margin still tells the two apart.
```

### gov-13

Above `const STALL_TRIM = 2;` (was line 313).

```text
ONE STALL IS NOT A VERDICT EITHER, and the verify above is where it lands.
A single 50-100 ms frame (a compositor hitch, a GC: SPIKE_MS lets anything
under 100 ms through) lifts `_frameEMA` 3-8 ms, decaying over ~10 frames.
Taken just before an evaluation it crosses `degradeAt`, the cut is priced
against that inflated EMA, and 75-135 frames later the EMA has relaxed back,
so the step "verifies" by regression to the mean, whatever it bought. On a
phone a verified shed then latches `_phoneSlowLatch` for the rest of that race (raised
by #3657; replays: docs/notes/PERF-GOVERNOR-QUANTUM-2026-10-23.md). So the degrade
gate and both ends of a verify read `_evEMA`: the same alpha-0.1 average,
fed the same samples, except that a multi-vsync stall (over 2.5 floors)
enters as ONE missed vsync (2 floors), for at most STALL_TRIM per evaluation
window. A 16.7/33.3 mixture, the shape of real overload at 60 Hz, is fed
unchanged; so is every frame of a run of stalls past the second, and onset
is as fast as the EMA's (a boxcar window mean was tried first: it lags a step
in load, and replay D's slow-from-lights-out device was never cut). The
restore gate keeps the plain EMA, so a stall can still only delay a climb.
```

### gov-14

Above `const SENT_ACTIVE = "apex26.raceActive";` (was line 345).

```text
Crash sentinel.
A jetsam/OOM kill leaves NO signal — no pagehide, no contextlost, no error.
The only detectable trace is the in-race flag persisted at race start still
being set at the NEXT boot. Mobile tier only: desktop tabs don't get
jetsam-killed, and the desktop test suite must never enter safe mode. The
flag is disarmed whenever the tab is hidden (a background kill is normal iOS
housekeeping, not our crash) and re-armed on return. Strikes pre-degrade the
governor at boot so a phone that died mid-race last session starts
conservative instead of dying the same way again; each cleanly FINISHED race
pays one strike back down (as does the next race start after 60 s of race time
without a finish), so a recovered device climbs back to full quality.
```

### gov-15

Above `const SENT_BUILD = "apex26.crashStrikesBuild";` (was line 363).

```text
The build those strikes were earned against. A strike is evidence that THIS
CODE killed this device — and the moment the code is replaced that evidence
expires. Without this the safe mode is a one-way door: a build that ran the
phone out of memory leaves two strikes behind, the floor pins at tier 4 with
the render scale pre-dropped to 0.7, and the ONLY way back is finishing whole
races on a game that now looks broken enough that nobody wants to. Exactly
that happened: shipping vendor/ switched a Rapier world on, phones started
dying, and fixing it changed nothing on the devices already in safe mode.
```

### gov-16

Above `let _autoShed = 0;` (was line 387).

```text
How many rungs the GOVERNOR has shed on its own measurements, net of what it
has restored. This is NOT _perfTier, and the difference is a bug that shipped:
the degrade branch steps from `_floorTier()`, so on a device whose player had
chosen GRAPHICS: MEDIUM (_userTier 2) the first measured shed wrote
`_perfTier = 3` — the governor ADOPTED the preset as its own evidence — and
the restore branch walks back down only as far as `_floorTier()`, i.e. 2. So
`autoTier()`, which reads _perfTier, was pinned at >= 2 for the rest of the
session however completely the device recovered, and every gate spelled
`autoTier() >= 1` (PER-CHUNK LAMPS and the PER-CHUNK ROAD rider on it) stayed
off for good. Reported from a MEDIUM preset as "chunk lights isn't working
even with the slider", while the tuner's own note promised it "returns on its
own when frames recover" — which below GRAPHICS: HIGH it could not.

autoTier() cannot simply be redefined as floor + this count: the degrade
branch stops once the EFFECTIVE tier reaches 4, so the count saturates at
`4 - _userTier` and the tier-4 post consumers (bloom, SSAO, god rays) would
become UNSHEDDABLE on exactly the low presets that most need them shed — the
post-mortem recorded above autoTier(). So the two answers stay two accessors:
autoTier() is WHERE THE LADDER STANDS (still _perfTier, still reaches 4), and
autoShed() is HOW MUCH THE GOVERNOR SHED BY EVIDENCE, which is what a feature
held off "because this device is missing frames" has to ask.
```

### gov-17

Above `let _tierHold = false;` (was line 409).

```text
HOLD THE LADDER. A measurement that compares two captures of the same scene
(the image-grade tonal tests, lighting-ab's fog glow) is only a measurement of
the thing it changed if the tier is the same at both captures. On the Metal
runner it was not: at 26-38 fps the governor stepped 0 -> 2 -> 4 between a
baseline and its "changed" frame, and the tests read bloom/SSR/lamp-budget
sheds as a grade curve darkening highlights by 44/255 (run 3469). Pinning the
scale made it WORSE — with the scale lever gone the ladder is the only lever
left (see the degrade branch). setUserTier() is a floor, so it cannot hold a
tier at 0; this is the missing pin. Held: no shed, no restore; the scale
lever and every accessor keep working. Never set by the game itself.
```

### gov-18

Above `const OPEN_FRAMES = 600;   // ~10 s at 60 fps, ~20 s at 30` (was line 422).

```text
THE OPENING WINDOW, recorded so a player's own device can answer a question
this repo's containers cannot. "WebGPU lags for the first few seconds and
then runs fine" is a report about frames that have already gone by the time
anyone can read `perf()`, and every EMA in this file is designed to forget
them — `_frameEMA` at alpha 0.1 has lost a 400 ms frame within a second.
R23 measured four candidate causes on SwiftShader and excluded all four
(docs/PERF-FINDINGS.md §2x); what was missing was not another hypothesis but
the ability to see the stall on the hardware that has it. So: over the first
OPEN_FRAMES after a race starts, keep the single worst frame and a count of
how many ran over twice the derived budget. Two numbers, no allocation, and
they survive into `__apex.perf()` for as long as the race does.
```

### gov-19

Above `let _userTier = 0;` (was line 437).

```text
The USER's floor, from the GRAPHICS preset (js/perf/quality-preset.js). It is a
third term in tier()'s max(), and that is the whole interaction rule:

  a manual choice sets the FLOOR of degradation, never the ceiling.

The player may always ask for LESS than the governor would run, and never for
MORE than the device has measurably earned. `_perfTier` is evidence about
THIS device THIS session (the derived _floorMs budget); `_userTier` is a
prior, and a prior may narrow the search downward but may not assert the
device is faster than it measured — GRAPHICS: ULTRA on a thermally throttled
laptop must not re-enable the god-ray march the governor just proved
unaffordable. Folding it in HERE rather than at the eight PerfGov.tier() call
sites in js/game.js means the render path needs no edit at all, and it makes
the crash-sentinel floor undefeatable by CONSTRUCTION — it is a term in the
same max(), so no caller can forget to check it.
```

### gov-20

Above `st.rawSet(SENT_BUILD, build);` (was line 492).

```text
New code, clean slate for the LADDER: a strike is evidence about code
that no longer exists, so the safe-mode floor must not outlive it.

The ticked-session evidence was recorded first. SENT_ACTIVE is the trace a
jetsam kill leaves, and a busy day ships a fresh build every ~8 minutes
(the shell version guard pushes returning players straight onto it), so
dropping it here wipes the record between a crash and the next launch
and `crashStrikes: 0` reads as "no OOM kill has happened", which the
field cannot say either way. This counter is DIAGNOSTIC ONLY —
it feeds no tier, no floor, nothing the player can feel — so it can
survive a deploy without the safe-mode one-way door the comment on
SENT_BUILD warns about.
```

### gov-21

Above `function sentinelResume() {` (was line 534).

```text
RE-ARM WITHOUT THE RESET. The visibilitychange handler used sentinelArm(true)
for a tab RETURN, which is not a race start: it dragged the boot-window reset
along, snapping _frameEMA and _floorMs back to 16.7 on a device whose budget
the governor had already derived. On a 30 Hz capped display (Low Power Mode)
that re-armed the exact "degrade a capped clock" bug _floorMs exists to
prevent — one scale step down, a revert 45 frames later, two visible target
re-allocs per app switch — and it made __apex.perf().open describe the last
un-hide instead of the race start. This only re-arms the sentinel.
```

### gov-22

Above `if (on) { _frameEMA = _floorMs = 16.7; _slowRun = 0; _openN = 0; _openMax = 0; _openSlow = 0;` (was line 555).

```text
Race start / return to a live session: re-open the boot window described
at `_live` — both averages restart from their shared 16.7 so the EMA can
outrun the floor once more. Desktop too (above the mobile-only guard):
the governor runs everywhere, only the sentinel is mobile.
_scaleMoves resets with the race so every race gets one prompt cut; the
confirmation gate then applies to the repeats within it. The ceiling and
the probation reset with it for the same reason: a new race is a fresh
device, and neither half may carry a verdict into it. The restore hold
and its backoff reset too (#7501): a refused climb doubles the wait
within one race, but the next race's first climb must not wait out the
last race's penalty. Likewise the phone slow latch is cleared here. It engages
without a climb; `_tierClimbTried` only decides when it blocks restore, so a
shed that verified because an opening slow spell ended gets its one
restore probe instead of carrying the tier into every later race.
ONE VERDICT SURVIVES THE RACE START (#15211, Bryce's pick A, 2026-12-29):
a steady 30 Hz cadence no step could improve. The averages then restart
from 33.3 instead of 16.7. See §gov-44.
```

### gov-23

Above `_setCrashFloor();` (was line 592).

```text
RECOMPUTE THE FLOOR. Paying a strike down must move the floor, not just
the counter, or _perfTierFloor stays at whatever init() derived for the
WHOLE session. One strike floors the tier at 2, and tier() >= 2 is exactly
the gate that sheds dry SSR and lamp shadows (wet roads use a smaller budget),
while per-chunk lamps shed on autoShed() and the env probe on tier() >= 1 — so a single
crash (or one sentinel trip that was never a crash) would pin those
features off until a reload, whatever GRAPHICS says. On mobile only ULTRA
forces that reload (it flips the mobileHigh bit, see
js/perf/quality-preset.js syncBootTier), so the symptom reads as "wet
sheen and per-chunk only work on ULTRA" rather than as a stuck floor.
clearStrikes() recomputes the floor the same way; both go through
_setCrashFloor() so they cannot drift apart.
```

### gov-24

Above `function _ageClocks(stepMs) {` (was line 636).

```text
JUDGE DRAWN FRAMES ONLY. RenderRate (js/perf/render-rate.js) skips rAFs on
purpose: every second one on a 120 Hz phone, a credit-paced share in its
"45"/"30" tiers. The interval after a skipped rAF is the bare vsync, no draw
in it, and judging it dragged `_floorMs` down to the fast cadence: replayed
against this tick(), a 120 Hz phone holding a steady half-rate draw made 4
reallocations, and a 60 Hz phone on "30" (33.3/16.7 alternating) made 10 and
shed to tier 4. Judging the summed interval between DRAWN frames instead was
tried and is worse: the tiers' credit pacing draws some rAFs back to back, so
those intervals jitter by a whole vsync and a cheap 120 Hz phone on "45" shed
to tier 4. So `drawn === false` (game.js passes RenderRate.drew(), the
verdict on the rAF this interval began at) keeps only the wall clocks
running, since every hold in this file is a promise in ms, and the frame is
not evidence. Omitted or true: exactly the old path.
```

### gov-25

Above `_live = true;` (was line 688).

```text
`_autoRes` gates the RESOLUTION stage ONLY — it must not return early here,
or a user-facing control silently disables a safety system: RESOLUTION:
LOW/MED/HIGH (js/game.js, applyResMode) calls setAutoRes(false) to stop
the governor fighting the pinned scale, and an early return takes stage 2
down with it. A player who pins the resolution — a control shown to
EVERYONE, desktop included — would get no feature shedding at all for the
session: `_perfTier` frozen at whatever init() left it, and a pre-degraded
crash floor never paid back down (cleanRace() alone does not move `_perfTier`).
Pinning the resolution is a statement about SHARPNESS, not a request to
stop adapting; it makes stage 2 MORE important, not less, because the
cheaper lever is now unavailable. So the EMA and the derived floor are
tracked unconditionally (stage 2 judges against the same budget and needs
the data), and `_autoRes` is consulted only at the two places that actually
move the scale. It also reaches feature restore through `_floorHold`: a pinned
phone with a high floor does not climb.
Ignore huge spikes (tab resume, GC): they'd yank the scale. But a SPIKE is
one frame: a bare `if (dtMs < SPIKE_MS)` that drops every sample above the
cap makes the governor BLIND ON EXACTLY THE DEVICES IT EXISTS FOR. Below
~10 fps every frame is over the cap, nothing reaches the EMA, and
`_frameEMA` sits at the 16.7 that sentinelArm() left it: the governor reads
59.9 fps, `degradeAt` is never crossed, and the whole ladder stays parked
at tier 0 during a slideshow. Measured 2026-09-02 in a live browser
(bahrain, GLX): 2 rAF frames in 17.5 s — 0.11 fps real — while
`__apex.perf()` reported `{fps: 59.9, floorMs: 16.7, tier: 0, scale: 1}`.

A backgrounded tab cannot fake a run: js/game.js hides -> setPaused(true),
and the tick call site is gated on `!paused`, so Chrome's ~1 Hz background
rAF throttle never reaches the governor at all. Checked, not assumed.
So: keep discarding an ISOLATED over-cap frame (tab resume, a GC pause),
and stop discarding a RUN of them. SPIKE_RUN consecutive slow frames is not
a spike, it is the device's actual speed, and from there the sample is fed
clamped to SLOW_CAP — enough for the EMA to outrun the floor and trip
`degradeAt`, and to still MOVE when a step helps, without letting a
pathological hitch enter at its full value.
```

### gov-26

Above `const failed = v.up ? (ev > v.ema + VERIFY_MARGIN)` (was line 765).

```text
A DOWN step is a bet that frames get cheaper: revert unless the EMA fell
by at least VERIFY_MARGIN. An UP step is the opposite bet — that the
headroom was real — so it is judged the other way round: revert if the
EMA got WORSE by that margin. Same instrument, mirrored, because a step
that made things worse should be undone whichever direction it went.
The floor probe (below) must buy back at least half the miss: crossing a
quantum moves the average by a whole vsync, and a probe that deep must
not be kept on the 0.5 ms of evaluation-phase noise a small step is.
```

### gov-27

Above `const now = _gfx.getRenderScale ? _gfx.getRenderScale() : 1, big = 0.5;` (was line 787).

```text
ONE QUANTUM PROBE BEFORE "FUTILE". The interval is vsync-quantised:
a fill-bound phone whose frame costs 18-22 ms presents every 33.3 ms,
and a 0.1 cut that takes it to 17-19.5 ms still presents at 33.3, so
the EMA cannot move and the cut reads as buying nothing. Replayed, cost
c*(0.4+0.6*s^2) with c = 22 or 20 ended at scale 1, floor 33.3: 30 fps
for good where ~0.75 scale gives 60. So a small cut that failed is
retried ONCE as a big one, judged against the same pre-cut EMA. A
capped clock or a CPU-bound frame fails that too: the scale goes back
and is declared futile, at the price of one more cut and revert, and the
effects ladder runs next against the same pre-cut EMA (§gov-45); a
cut that crossed climbs back through the usual verified restore steps
under the ceiling.
THE PROBE GOES TO THE FLOOR, not to half the pixels. Half the pixels
crosses only while the fixed share leaves room: replayed with 40 %
fixed cost, c = 24-30 ms ended at scale 1 / 33.3 ms, where 0.5-0.7
holds 60 (sweep: docs/notes/PERF-GOVERNOR-QUANTUM-2026-10-23.md).
The floor is the one probe that answers "can the scale lever cross a
quantum at all"; a second, deeper probe would cost every Low Power
Mode phone one more reallocation per session (per race before #15211,
§gov-44). The climb then finds the
highest scale that holds: the ceiling (one step under the small cut)
and the verified halving climb do the search.
"Half the miss" is measured to the shadow floor, which keeps creeping while
the budget itself is held still (§gov-45); while _computeBound holds it is
measured to the budget.
```

### gov-28

Above `if (ev <= degradeAt) _degradeArm = 0;` (was line 856).

```text
ONE SPIKE IS NOT A TREND. Every scale change reallocates all HDR/bloom
targets, and on TLX tlx-post.js disposes each texture and the depth texture
before reallocating, so the node renderer rebuilds the post chain's bind
groups too — a visible hitch either way. Acting on a single evaluation
therefore spends a hitch on any load spike, and a race is made of them: a
restart with the field bunched, rain arriving, a pile-up spawning debris.

MEASURED against the real tick() over ten simulated minutes. Steady load
never degrades at all, and neither does a smooth swing of up to 12 ms
(_floorMs is derived, so it rises to meet sustained cost — the EMA came
within 1.1 ms of the threshold and never crossed). But load that STEPS
faster than the floor estimator adapts produced 35-83 reallocations per ten
minutes, gaps of 1-5 s: exactly "a lag spike every few seconds". Requiring
the condition twice took the same six cases from 424 reallocations to 126,
and to ZERO wherever the step was 10 ms or less, while still degrading on
genuinely sustained overload. A doubling backoff on held climbs was also
measured and is noise (424 -> 383), so it is not here.
THE FIRST CUT OF A RACE STAYS PROMPT IN ITS FIRST 600 FRAMES (after them a phone
on RESOLUTION AUTO takes a second look, §gov-47). A device that is slow from lights-out
is catchable only for about frames 10-95 — the EMA (alpha 0.1) outruns the
derived floor (0.02 upward) for that long and then the floor catches up and
a steady cost reads as an external cap for good. That window is barely two
evaluations wide, so confirming inside it means never degrading such a
device at all; perf-governor.test.mjs pins exactly that case, and it failed
when this gate applied to every step. Confirmation is therefore only asked
of REPEAT cuts, which is where the oscillation lives: one spike costs at
most one reallocation per race instead of dozens.
```

### gov-29

Above `let stepped = false;` (was line 885).

```text
With the scale PINNED (_autoRes false) the ladder is the only lever left,
so fall straight through to shedding instead of skipping the evaluation.
THE RENDERER'S BOOLEAN IS THE "SCALE LEVER EXHAUSTED" SIGNAL — ask it,
don't predict it from `cur > 0.5`. This was `if (_autoRes && cur > 0.5) {
if (setRenderScale(...)) {...} } else if (shed)`, and that structure made
the WHOLE LADDER DEAD CODE in the shipped default. Traced in floats:
stepping 1.0 by -0.1 gives 1 -> 0.9 -> 0.8 -> 0.7000000000000001 ->
0.6000000000000001 -> 0.5000000000000001. That last value is one ULP
ABOVE 0.5, so `cur > 0.5` is true forever; setRenderScale then clamps the
request to 0.5 and rejects it as a 1.1e-16 change against its own
`Math.abs(s - renderScale) < 0.02` dead zone in GLX.setRenderScale; and
because the outer `if` was ENTERED, the `else if` that sheds a feature was
never evaluated. Net effect: with _autoRes on (the default) the governor
could scale down and then did nothing at all, forever — no tier was ever
shed by evidence. Only the GRAPHICS preset's _userTier still bit, because
that is a separate term in tier()'s max().
Using the return value removes the epsilon dependency entirely rather than
chasing the constant; tests/unit/perf-governor.test.mjs pins that boolean
as the gfx contract PerfGov.tick() relies on.
```

### gov-30

Above `_pendingVerify = { kind: "tier", prev: _perfTier, shed: _autoShed, ema: ev };` (was line 913).

```text
Step from the EFFECTIVE tier, not from _perfTier alone. A rung at or
below the floor (crash sentinel, or the player's GRAPHICS preset) is
already shed, so incrementing onto it changes nothing the EMA can see:
the causal check would read "this step bought nothing", revert it, and
re-try the same dead rung every cycle while frames keep missing —
_pendingVerify's own failure mode, reached from a direction it cannot
distinguish, because the step genuinely did not help and the reason
(redundant, not mis-targeted) is invisible to a frame-time delta.
Skipping to floor+1 guarantees every step is one that can be felt.

THE GUARD READS _perfTier, NOT THE EFFECTIVE TIER, and that is the
whole point. Gating on `Math.max(_perfTier, _floorTier()) < 4` made
GRAPHICS: LOW (_userTier 4, so _floorTier() 4) false on its very first
evaluation: _perfTier and _autoShed could never leave 0, so autoTier()
and autoShed() — which exclude the user floor ON PURPOSE — returned 0
for the whole session and bloom, SSAO, god-rays, contact shadows and
per-chunk lamps were UNSHEDDABLE on the preset that exists to make the
game cheap. That is verbatim the failure the autoTier() comment below
says it fixed ("_perfTier is the effective tier and can always climb to
4"); the accessor was corrected and the producer that feeds it was not.
Stepping still starts from the floor, so LOW takes one felt 0 -> 4 step
and every other preset behaves exactly as before.
```

### gov-31

Above `let stepped = false;` (was line 952).

```text
The up-step is VERIFIED like the down-step. Restoring is a guess that the
headroom is real, and the same _pendingVerify machinery that reverts a
useless cut reverts a premature restore one evaluation later — without
it, a governor that can finally go up could climb straight back into the
frame misses it just escaped, which is the oscillation the header warns
about arriving from the other side.
SAME SHAPE AS THE DEGRADE BRANCH, and for the same reason. Climbing from
the floor at +0.06 reaches 0.9800000000000004, and the next request —
Math.min(1, cur + 0.06) === 1 — is a delta of 0.019999999999999574, just
under setRenderScale's 0.02 dead zone, so it is rejected and the scale
pins at 0.98 for the session. That is a 4% pixel deficit nobody asked for,
but the real damage was structural: `cur < 1` then stays true forever, so
the tier-restore `else if` below was unreachable and a shed feature could
never come back. That is the same one-way door the RESTORE_UNDER = 4.2
post-mortem in this header was written to close, reintroduced by a float
epsilon. Falling through on a rejected step lets the ladder restore.
THE SNAP HAS TO HAPPEN A STEP EARLY, not at the end. Going to 1 only once
cur + 0.06 exceeds 1 does not work: from 0.9800000000000004 the request IS
exactly 1, and |1 - 0.98000000000000043| = 0.019999999999999574, still
inside the 0.02 dead zone. The last 0.02 of the range is unreachable by
any step that starts inside it. So snap when the remaining gap is under
one and a half steps and take it in one 0.08 move, which clears the zone:
0.5 -> ... -> 0.9200000000000004 -> 1. (Verified by float trace; the
recovery test in tests/unit/perf-governor.test.mjs asserts it lands on
exactly 1.)
```

### gov-32

Above `const gap = ceil - cur;` (was line 984).

```text
HALVE THE GAP, don't crawl it. A fixed +0.06 needs eight steps to get
from the 0.5 floor back to full — eight target reallocations, eight
hitches, to undo one cut — and the crawl was the only thing protecting
the climb from overshooting, because nothing remembered a scale that
had already missed. `_scaleCap` is that memory now, so a bigger step is
the SAFER one: it converges on the ceiling in four, and a step that
does overshoot is reverted by the same verify and lowers the ceiling
onto the rung it refused, which a crawl never learned to do.
SNAP FROM ONE DOWN-STEP OUT, not from 0.09. The threshold has to clear
the width of a CUT (0.1) or the commonest climb there is — undoing a
single cut, 0.9 back to 1.0 — costs two reallocations instead of one:
0.1 is not under 0.09, so it stepped to 0.96 and snapped from there.
Every snap delta this admits is at least 0.03, still far outside
setRenderScale's 0.02 dead zone.
```

### gov-33

Above `let _drift = null;` (was line 1022).

```text
Forget the crash history and lift the floor NOW, without waiting for whole
finished races to pay it down one at a time. The escape hatch behind
__apex.safeMode(false).
#2652 thermal drift (opt-in, apex26.thermalDrift=1): a phone that heats up gets
slower minutes before frames MISS, so ThermalDrift's slow-drift detector may take
ONE existing rung early. It is the degrade branch minus the verify: the step is
a bet on the future, not on the next EMA, so a verify would revert it at once.
_scaleCap = cur keeps the restore gate from climbing straight back; the cap
ages out on unbroken headroom exactly as for a measured miss.
```

### gov-34

Above `function driftRenderRate() {` (was line 1035); since #10535 the `cap()` of `ThermalDrift.drift(rr)` in `js/perf/thermal-drift.js`.

```text
Thermal drift, first resort on a phone: cap the PRESENTED rate before
trading quality. RenderRate's 45 tier draws 3 of every 4 vsyncs at
60 Hz — a quarter less work per second to sustain — while every drawn
frame keeps full quality; the governor rungs (driftStep) trade pixels
and features instead. Only an UNDECIDED player is moved: mode "auto"
means no explicit DISPLAY choice, and setMode is session-only
(js/perf/render-rate.js: persisting is the caller's job) — a hot
afternoon must not rewrite the stored preference, so the next boot
re-reads the store and starts at "auto" again. An explicit mode
(off / half / 45 / 30) is the player's word and is never overridden,
and desktops keep the governor rung: render-rate tiers are a mobile
facility (state().mobile). Once this engages, the mode is no longer
"auto", so a later drift step in the same session falls through to
driftStep — the response still escalates, one mechanism per step.
```

The cap lifts once the phone cools (#10535, Bryce 2026-12-10): it is set with
`RenderRate.setMode("45", "drift")` (now `ThermalDrift`'s `cap()`), so `RenderRate.state().drift` tells the drift's 45 from the player's.
The detector's `lift()` returns a drift-set 45 to `"auto"` when `ThermalDrift`'s `recovered()` says the post-step EMA sits
clearly (12 %, ≥ 1 ms) under the hot post-step baseline, and at the latest at the next race start
(`resetFrameStats` → `reset()`; the frametime bench reset lifts too, harmlessly). A 45 the player picked, stored or at run time, is never lifted. The lift acks with
`lifted()`: the step keeps its rung of MAX_STEPS (so heat/cool flapping is finite), the detector re-baselines on the uncapped frames and runs the same
cooldown minute, so a re-heat steps down again no sooner than one minute later. A post-step baseline that is
already at the vsync floor cannot show recovery; that cap waits for the race start.

### gov-35

Above `autoTier: () => Math.max(_perfTierFloor, _perfTier),` (was line 1085).

```text
Crash + measured only — no GRAPHICS user floor. Wet-road SSR still reads
this (the lighting-tuner "why off" note reads autoShed()): a healthy LOW must keep a
reduced wet-reflection budget (post-common.roadReflection) without the
crash floor, and raising the preset must not need a reload to undo a
measured shed. READS _perfTier ON PURPOSE — see the degrade-branch note
above autoShed(). Do NOT gate bloom/SSAO/god-rays/contact/lampVol on this
alone: that left GRAPHICS: LOW with the full look-post stack on a healthy
phone (autoTier 0 while tier() is already 4), which measured slower than
MEDIUM on iPhone WebGPU (BrowserStack 2026-10-21). Those passes read
lookPostShed() instead.
```

### gov-36

Above `if (t < prev) {` (was line 1124).

```text
RAISING QUALITY MUST RELEASE WHAT THE OLD PRESET CAUSED. The degrade
branch steps from _floorTier(), which folds in _userTier, so a shed taken
while the player sits on MEDIUM writes _perfTier = 3 — the governor
adopting the preset as its own evidence, exactly what the note below
forbids. Without this, GRAPHICS is one-way on a phone (default MEDIUM):
raising to HIGH leaves tier() at 3, so SSR, per-chunk lamps and both
shadow maps stay off until a reload (ULTRA only seems to work because it
flips the mobileHigh bit and forces one). Dropping to the new floor on a
RAISE gives the device a clean chance to prove itself; if it still cannot
hold the budget the governor re-sheds within a couple of evaluations, on
its own measurements. Also clears the phone slow latch: the player opted
back into more effects.
```

### gov-37

Above `_pendingVerify = null;` (was line 1140).

```text
_perfTier is deliberately NOT touched here. It is the governor's OWN
evidence-based tier; the floors are applied at READ time in tier(). An
earlier draft pulled _perfTier up to the new floor, which conflated "shed
because the device struggled" with "shed because the player asked" — and
then lowering the preset could not release what the preset itself had
caused, because the governor had adopted it as its own finding. The
redundant-step problem that motivated the pull-up is solved where it
actually lives, in the degrade branch, which skips rungs the floor
already covers.
Both feature and resolution attribution expire when the preset changes
frame cost. Keep the current provisional scale: restoring its old value
here would override a potentially necessary cut without new evidence.
```

### gov-38

Above `scaleFutile: () => _scaleFutile,` (was line 1170).

```text
THE TWO LATCHES THAT CAN DISABLE A LEVER FOR THE REST OF THE SESSION,
exported rather than left private so "why did this device shed nothing?"
is answerable from a hook, not by re-deriving this file's state by hand
against a diagnostic payload (docs/notes/PERF-FINDINGS.md §2au). A latch is
not a fault on its own: the restore branch clears them when headroom returns
(except `_tierFutile`, which stays set while the phone slow latch is on), so
reading them TRUE means a lever is currently parked, not that it is broken. Read them
beside floorMs and autoShed — floorMs says what budget the device is being
judged against, and autoShed (not tier, which folds in the crash floor and
the player's GRAPHICS preset) says what the governor shed on its own
evidence.
```

### gov-39

Above `function _shedDprBoost() {` (#5222).

```text
RESOLUTION MAX's DPR boost (gfx.setDprBoost, TLX and GLX) is what a missed
frame budget or a thermal drift takes back first, ahead of the scale and
feature rungs (a drift's 45 Hz rate cap still comes before it): one step
down to the tier's DPR cap. Not restored within the race; the next
sentinelArm(true) gives back the boost the player chose (UiScale reports
it through setDprBoostWant, #7500 row 7), and a RESOLUTION pick or reload
re-applies it at once. In UiScale only MAX carries a `dpr`; every other mode passes 0 and
drops the boost. MAX is HIGH's scale plus the device's own pixel ratio (up
to 3) instead of the phone's 1.5 DPR cap; no default picks it.
```

### gov-40

Inside `function sentinelResume() {`, above `_sinceUp = -1;` (moved 2026-11-19, #5675).

```text
A CLIMB CANNOT BE ON PROBATION ACROSS TIME NOBODY MEASURED. `_sinceUp`
ages only inside tick(), which never runs while the tab is hidden, so a
climb accepted before a ten-minute background stint came back reading as
seconds old — and the first cut after the resume then charged it the full
doubling penalty for load the climb was never tested against. That is the
same reasoning that keeps this function from resetting the EMAs: a tab
return is not evidence. Drop the probation instead of charging it.
```

### gov-41

Above `function _setCrashFloor() {` (moved 2026-11-19, #5675).

```text
Re-derive the crash floor from the strike counter. When it DROPS, _perfTier
may be sitting on the OLD one (init() seeds it there, and the degrade branch
steps from _floorTier(), so it absorbs whatever floor was live when it fired).
Release it to the new CRASH floor and let the governor re-earn any shed from
its own measurements. Not _floorTier(): that folds in the GRAPHICS preset, so
one strike paid down on MEDIUM (2 > 2 is false) left autoTier() pinned at the
old floor for the session (#3294). tier() still applies the preset at read time.
```

### gov-42

Above `let _xShed = 0;` (added 2026-11-20, #5951; design: `docs/notes/DESKTOP-GRAPHICS-TIERS-2026-11-20.md`).

```text
THE UPPER LADDER. Desktop ULTRA and EXTREME on TLX add extras above tier 0
(GfxQuality.FEATURES). They are the most expensive and least look-defining
work in the frame, so when the frame slips they go FIRST: one extra per
evaluation via GfxQuality.setShed(n), last of SHED_ORDER first (SSGI, then
supersampling, SSR, GTAO, SSAO, rays, lights), rungs the level never enabled
skipped. Each step is provisional like every other: a verify that shows no
gain tries the next extra; when none helped the whole trial rolls back,
_xFutile latches, and today's levers (DPR boost, scale, tier 1-4) run as
before. Restore runs in reverse and LAST: scale first, then tier, then one
extra per ~4 s, under the same _downHold / backoff / probation as a climb.

A SECOND SIGNAL. The rAF interval cannot tell "the GPU is full" from "the
display caps the rate": both read as a calm EMA at the floor. While the
upper ladder is live the governor switches the TLX GPU timer on
(gpuTimer(true), timestamp-query) and reads gpuMs() when fresh (< 2 s):
- degrade: GPU ms under 75 % of the frame means the bottleneck is CPU or a
  cap; shedding a GPU extra cannot help, so the step goes to today's ladder.
- restore: GPU ms over 70 % of the floor means a capped display has no GPU
  room left; the extra stays shed even though the EMA looks calm.
No reading (WebGL2 without the extension, software GL, Inspector hold) is
-1 and the frame-time logic alone decides, as today.

SUPERSAMPLING CEILING. The restore climb tops out at
gfx.maxRenderScale() when the backend publishes one above 1 (TLX: 1.5
with superSample, 2 with CINEMA ss2x, else 1), so a cut from 1.5 can come
back above 1.0. A measured _scaleCap is any finite value (it may now exceed
1); Infinity still means "none".

INERT AT DETAIL 0. _xq() is null for HIGH and below, every phone, and any
backend without __tlx (GLX, WGX): no timer, no extras, no step; with
maxRenderScale absent or 1 the climb top is _resCeil. The verdict is
frame-for-frame identical to the governor before this section
(tests/unit/perf-governor-upper.test.mjs replays today's traces both ways).
setTierHold pins this ladder too. Extras verdicts never touch the §2au
latch: an extra says nothing about fill.

CINEMA (level 3: dof / motionBlur / ss2x) is not on this ladder: game.js
tickBody sets GfxQuality.setCinema(garage || photo mode || replay scrub)
every frame, and only EXTREME lifts those features.
```

### gov-43

Above `let _chaseFutile = false;` (#6417, 2026-11-25).

```text
DESKTOP REFRESH CHASE. The budget above is "60 fps or this device's own
floor", and the floor resets to 16.7 ms at race start. A 120 Hz desktop that
is fill-bound at full scale presents every second or third vsync (16.7 /
25 ms), which the floor absorbs, so nothing ever reads as a miss: Bryce's
16-inch MacBook raced Monza at 45 fps at scale 1 and a solid 120 at 0.67
(issue #6417, comment 7149301256).
On a desktop at RESOLUTION AUTO the resolution stage also chases the
display: RenderRate.displayMs() is the lowest STEADY cadence the MENUS
showed (never a race frame; a frame within 20 % of the EMA, the larger of
the two, so a catch-up burst cannot drag it down; it creeps back up slowly
so a slower panel is forgotten). When that is at least 2 ms faster than
60 fps the chase is ARMED and the feature ladder keeps a 60 fps budget
(max(floor, 16.7)): a floor the chase dragged to the display's cadence
must not shed features for it. An evaluation inside that budget but over
displayMs + DEGRADE_OVER cuts the
scale 0.1, verified like any cut, with the same one quantum probe (§gov-27)
to the CHASE FLOOR instead of 0.5. A scale climb needs headroom against the
chase target while it is armed, so it never gives the refresh back; tier
and extras restores keep the 60 fps gate.
THE CHASE FLOOR is one buffer pixel per CSS pixel (CSS width / present
width, clamped 0.5..1): 0.5 on a 2x panel, 0.8 at 1.25x; a 1x monitor never
arms the chase. Features are never shed for the chase.
GIVING UP. A chase cut that bought nothing or could not be taken (CPU-bound,
capped, the scale lever already futile), or three evaluations in a row at
the floor still over the target, set _chaseFutile for the race, clear the
measured ceiling and lift the derived floor back to 16.7 ms, so the usual
verified climb returns to the sharpest scale that holds 60. Cleared at race
start, by a GRAPHICS change and by setAutoRes. A heavy section that outlasts
the three evaluations at the floor ends the chase for that race (accepted:
the next race re-arms).
INERT on a phone (RenderRate halves a 120 Hz phone instead), on any pinned
RESOLUTION (LOW / MED / HIGH / MAX mean the scale they say), at the 60 FPS
race target, and on a 60 Hz display: tests/unit/perf-governor-chase.test.mjs
replays those frame for frame against the chase disabled.
```

### gov-44

Above `const CAP_MS = 1000 / 30` (#15211, 2026-12-29; Bryce picked option A on #7148).

```text
THE 30 HZ VERDICT OUTLIVES THE RACE. On a display held at 30 Hz (iOS Low
Power Mode, a 30 Hz panel) every race start restarted the budget at 16.7 ms,
so every race re-ran the same futile probe during the lights and launch:
three render-target reallocations at RESOLUTION AUTO, or the whole feature
ladder shed and restored with it pinned.
LEARNED when BOTH ladders were refused (#15652): the scale probe, unless the
scale is pinned or at its floor, and then every effects tier. A tier hold means
the effects were not tried, so no verdict. (The desktop's extras and LOD steps
still set it alone.) Until #15652 a refused scale probe was enough, so an
effects-bound phone at 33.3 ms was called capped with nothing turned down.
Also needed: the reading before the step was within 1.5 ms of 33.3, and the mean
distance of recent frames from 33.3 is under 1.5 ms. One frame under 28 ms
restarts that evidence (about 50 frames): a capped display shows no cheap
moment, a heavy section on a 60 or 120 Hz one does. A slow device that is
not vsync-locked to 30 fails this too; one a step helps never has the
step refused.
USED at race start: the averages open at 33.3 instead of 16.7, and while the
verdict stands the floor does not drop below 33.3 (two catch-up frames after
a stall would otherwise pull it to ~25 ms and start the probe).
FORGOTTEN when the cadence changes, and the race then opens as a first race
(_openWindow: 16.7, no step pending, no lever spent). Three readings:
- FASTER: a capped display cannot run ahead of a 30 Hz schedule. Time gained on
  it is summed with a 1 % leak per frame, a stall paying for its catch-up
  frames; 80 ms ahead ends the verdict (5 frames at 60 Hz, or a slow device's
  one cheap frame in 20).
- SLOWER: the smoothed frame time 2.3 ms over 33.3 for 30 drawn frames. Holding
  the 33.3 floor there was not enough: it crept up to a 36-45 ms frame before
  the ladder took a rung. The first evaluation over the line therefore sheds
  nothing: the verdict ends first, and the ladder then runs against 60 fps.
- THE MENUS, read at race start. With Low Power Mode off, a 60 Hz phone whose
  race costs 18-30 ms still presents every 33.3 ms, exactly like the cap, and a
  step would give it 60. RenderRate.displayMs() tells them apart: 30 Hz menu
  frames only creep it up, faster ones drop it back near 16.7, no menu frame
  leaves it as it was.
Also forgotten at
race start when the settings differ from those it was measured under (GRAPHICS
tier, RESOLUTION, the per-feature choices); a photo-mode pin that was undone
compares equal.
ACCEPTED COST: a 60 Hz phone that presents a steady 33.3 ms in the menus as
well, or whose Low Power Mode went off with no menu since, looks the same and is
not re-probed until one of the above.
Session only: a reload starts clean.
```

### gov-45

Above `function _slowestCapMs()` and in `_floorStep()` (#15652, 2026-12-30; hunt #15624 rows G3 and G9).

```text
A STEADY 33.3 MS IS NOT PROOF OF A CAP. Replayed on RESOLUTION AUTO, a phone
that only an effects tier could bring to 60 fps stayed at 30 for the race: the
scale probe was refused at 6.5 s, the budget had crept to 33 meanwhile, and the
30 Hz verdict was set with no tier tried. A steady 26 ms stranded the same way.
Three rules (a VM replay; not measured on a phone):
- A refused scale probe goes straight on to the effects ladder, judged against
  the reading from before the scale cut. The scale goes back first.
- THE BUDGET DOES NOT RISE WHILE A CUT IS BEING VERIFIED. It may fall, and come
  back up to its value when the cut was taken. The shadow floor is not held.
- ON A PHONE THE BUDGET STOPS AT 30 FPS (or the player's slower render rate).
  No clock we know holds a phone below 30 Hz from outside, so a steady 50 ms is
  overload. When every rung was refused there, the sheds are kept and the
  smallest scale is tried with them, instead of handing the load back. With no
  effects rung left to try (a crash floor of 4, a tier hold) only the scale goes.
Sheds kept that way were never shown to help, so they do not set the phone slow
latch and _floorHold() does not hold them: once the load ends they climb back
through the usual verified steps, on a 30 Hz clock too.
COST: the first race of a session on a clock really held at 30 Hz now tries the
four effects tiers once after the scale, about 18 s longer than before, then
gets everything back. Later races are covered by the verdict (§gov-44).
A race restarted in the middle of the effects trial takes the trial back.
DESKTOP follows the first two rules as well, so a desktop at a steady 26 ms on
AUTO tries its effects too, instead of settling at 26. It keeps its old budget
ceiling and reverts what did not help: a software renderer runs far below 30 fps.
```

### gov-46

Above `function _syncPresetDpr()` (#15770, 2026-12-30; Bryce picked A,
<https://github.com/brycejmurrin/f1-game/issues/7148#issuecomment-8226322626>). Replaces #5222's "not budget-shed".

```text
GRAPHICS HIGH GIVES UP SHARPNESS BEFORE EFFECTS, ONE STEP, ONCE A RACE. With
RESOLUTION pinned at HIGH nothing lowered the 2x picture (1.339 M pixels a frame
against 0.754 M at 1.5x, counted from the code), so missed frames took effects.
WHEN: two evaluations in a row over the line (DEGRADE_CONFIRM). The first only
holds the budget still (_dprWait), or it would creep up to the misses before the
second look. One hitch is over by then and changes nothing.
ORDER: RESOLUTION MAX's boost (§gov-39), then this, then the effects tiers, each
judged against the reading from before the first cut. A thermal drift step takes
it at the same place.
NEVER BACK UP DURING THE RACE, even when it did not help: repeated resolution
changes can make iOS 26 reload the page (WebKit bug 312563, noted in #15624). 2x
returns at the next race start, or when the player changes a graphics setting:
GRAPHICS at once, any other at the next evaluation of a running race
(_settingsKey, so a photo-mode round trip does not count). A second drop in the
same race never happens.
THE NEXT RACE STARTS AT 2X, like RESOLUTION MAX's boost: one slow circuit is not
evidence about the next, and a phone that cooled would otherwise stay soft until
someone opened the settings. The cost is one more drop in a race that is slow
again. While the 30 Hz verdict stands (§gov-44) the next race sheds nothing, so
it keeps 2x: on a clock held at 30 Hz only the first race is softer.
NOT on RESOLUTION AUTO (the scale is its pixel lever), nor on a RESOLUTION pinned
below HIGH, which is already at or under 1.5x.
```

### gov-47

Above `function _phoneAuto()`, in `_ageClocks()` and before the scale cut in `tick()` (#15620 G1 and G2, 2026-12-30;
option A, chosen by the orchestrator under Bryce's grant). A phone on RESOLUTION AUTO only.

```text
A HITCH IS NOT LOAD. Two 33 ms frames ten seconds apart cost a race its
resolution (0.75 to 0.65 in 36 of 45 replays, and in all 45 with frame times in
whole ms, as a phone may stamp them), and a hitch every 10 s then kept
it there: each one restarted the ceiling's 30 s clock (§gov-6).
THE FIRST CUT, once the first 600 drawn frames are over, needs a second
evaluation over the line, 20 frames after the first. The budget holds still in
between (_dprWait, as in §gov-46), so a slow device cannot turn into its own
budget while it waits, which is why §gov-28 kept that cut prompt. The opening
still cuts on the first look. Cost: a steady 50 ms that starts mid-race is cut
1.0 s later (3.2 s after it starts instead of 2.2).
THE CEILING'S CLOCK is restarted only by load: at least half of the recent drawn
frames more than 1.2 ms over the 60 fps budget, or a slower chosen one
(_slowShare; 14 slow frames in a row get there). The line is not the race's
lowest floor: whole-ms stamps (17, 17, 16) and catch-up frames pull that under
a healthy frame, and every frame then read as load. Below the share the clock
pauses until the average is back. Counting frames over the line in a row was
tried first and is worse: the end of a heavy section looked like a hitch, so a
lap with one was climbed into again.
NOT DONE: #15624 G5, fewer resizes when every lap has a heavy section. Two
versions were replayed and dropped. Remembering a cut for longer than a lap took
20-22 resizes in 10 laps to 6, but the picture stayed at 0.55 instead of coming
back to 0.75. Waiting longer after a refused cut took 27-30 to 12, but a real
overload after three refusals was then never cut (22 ms a frame instead of 20).
The second came back in §gov-49 with that fault cured.
All figures are replays of this module in Node, none is from a phone.
```

### gov-48

Above `_latchPhone()`, in `_ageClocks()`, `setUserTier()` and the restore gate in `tick()` (#15624 G4, 2026-12-31).

```text
ONE REFUSED CLIMB IS NOT A VERDICT ON THE RACE. A phone that was hot for the
first 120 s had its one tier climb refused at 17-20 s and then kept the lower
effects for the remaining 13 minutes at a clean 16.7 ms. The latch now ends:
after a wait of 2 minutes, then 4, then 8, one climb is tried again. The first
climb of a race still needs no wait (§gov-22). GRAPHICS LOW, whose measured cut
sits at its own floor, had no climb at all under the latch and gets the same
wait.
THE WAIT NEEDS CALM. Load (_slowShare, §gov-47) restarts it, so a section that
is slow every lap keeps it from ending.
A CUT AFTER A WAITED CLIMB LATCHES AT ONCE. Where a cut cures the heavy section
completely nothing looks slow, so the wait does end; the climb passes in the
light part and the next lap undoes it. Without this the unconfirmed-cut rule
(#7885) let that repeat every lap: 21 tier changes in 900 s, 6 before.
A phone held at 30 Hz from outside (Low Power Mode) reads as load, so its wait
never ends and it keeps the old behaviour.
Cost: a phone that stays hot spends about 5 s over budget per retry, three
retries in 15 minutes.
```

### gov-49

Above `_scaleLocked()` and before the verify in `tick()` (#15624 G5, 2026-12-31). A phone on RESOLUTION AUTO only.

```text
A CUT THAT WAS REFUSED TWICE IS NOT NEWS THE THIRD TIME. Where fewer pixels do
not help, each refused cut is three resizes (down, further down, back), each a
rebuild of the canvas and its targets. Calm frames re-opened the lever at once
(§gov-31), so a section that is heavy once a lap bought all three again on
nearly every lap: 24-48 resizes in 10 laps with a 30-36 ms section, now 6-10.
After FUTILE_LOCK refusals with no cut that helped in between, calm frames no
longer re-open it (thermal drift's step skips the scale then too). A GRAPHICS or
RESOLUTION change ends the lock.
A LOCK MUST NOT OUTLIVE ITS EVIDENCE. An average over the budget for 30 s, longer
than a heavy section, re-opens the lever for one try. That try is judged against the refresh,
because the floor has crept up to the slow frames by then; without that a real
overload after the lock was never cut (§gov-47, last paragraph).
NOT DONE: the same section where fewer pixels DO help. There the 30 s ceiling
(§gov-6) is climbed out of and back into every lap, 16-28 resizes. Holding the
ceiling for longer than a lap takes that to 5-9 and costs sharpness for the
whole lap (mean scale 0.70 to 0.59-0.65 with a 30 ms section).
All figures are replays of this module in Node, none is from a phone.
```

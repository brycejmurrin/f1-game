# Recipe: "it understeers in slow corners — make turn-in snappier, prove it"

Node VM only, no browser.

0. Rule out assists/input and label both cars (phone and desktop `carWeight` defaults, `heavyDefault` in js/input/steer-tuning.js): SKILL.md §Which car?.
1. Baseline: `node tools/check/player-dyn.mjs --json > scratch/pd-base.json` (the bare `pin` seat: McLaren, empty parts sheet; a
   player's desktop boots `--seat shipped`, so baseline that too before reading a player's report). `TRACK`/`FRAC` only pick the
   straight the car is pinned to (position only), so they do not select a corner. Slow corner = `skidpad` rows whose
   STANDARD speed `vStd(v) = v / PACE` (`player-dyn --json` has no tuning field; read PACE with
   `node -e 'require("./tools/lib/game-vm.cjs").createGame().then(g=>console.log(g.apex.tuning().pace))'`) falls in the `lockTaper` blend (its thresholds: `updateCarBicycle`, js/game.js;
   the script's `30` mirrors the upper one). At shipped PACE only the `v` 20 rows land there
   (the speeds `[20, 30, 45, 60, 72]` are fixed in `player-dyn.mjs`, no flag): add a slower row to sample the blend.
2. Sweep one knob per call, a fresh game per value (the tool is this step; do not hand-copy its loop). A
   three-value sweep (6 VM games) takes ~11-17 s on a busy box: run it in the foreground; only a wider sweep that
   nears 2 min goes to a background task logging to `artifacts/logs/` (or `apex_job_start`; AGENTS.md rule 4):
   `node tools/check/physics-ab-sweep.mjs --param maxSlip --values 0.315,0.35,0.385 --base 0.35 --weights 5,10 [--seat pin|shipped] [--json]`
   (braking: `node tools/check/lockup-bench.mjs --json`). Read the shipped value from `tuning()` and step it ±10%, so
   knobs compare at the same relative step. Which knob moves the slow (vStd ≤ 30) rows, measured 2026-12-14 at ±10%
   around the shipped defaults, v 20, desktop car (`carWeight` 10):
   - `maxSlip` (the linear steer gain): yaw ±0.11 at full lock and ±0.045 at steer 0.6 — the lever for slow turn-in
     (it is also the STEER LOCK slider, so landing it is input-controls).
   - `yawInertia`: yaw ±0.012 at full lock, ±0.003-0.007 at steer 0.6-0.8, `uF` flat (about half that on the phone
     car, `carWeight` 5, whose shipped `yawInertia` is lower).
   - `frontGrip`: yaw ±0.01-0.015 at full lock only (0 below steer 0.8) but `uF` ∓0.05-0.07: it moves front
     utilisation, not slow-corner yaw; sweep it with a higher `--vmax` for mid-corner understeer at speed.
   Numbers drift with every retune: re-measure before quoting, and report directions.
3. Read the same-`v`, same-`steer` skidpad rows: `uF` (front utilisation), `uR`, `aF`/`aR` (slip angles), `yaw`.
   Understeer = front slip `aF` past its peak with `uR` settled below ~1.
4. Improved = at the slow `v` rows, `yaw` rises (or `uF` falls) for the same `steer`, and `uR` stays below saturation
   (rear not the new limit). `skidpad` is steady state and `stepSteer` (`rise_ms`) runs at one high speed only, so "snappier" at slow speed
   is proven as more steady-state yaw, not a faster rise; no slow-speed transient probe exists (a scratch step at `reset(20-30)` copying that block would add one). Report the before/after rows; never assert absolute magnitudes.
5. `node --test tests/unit/player-dynamics-vm.test.mjs` (shapes still hold). Browser proof runs on CI: push, and the
   PR's own CI runs `physics-core` (or `aero` for `understeer-cue.spec.js`); SKILL.md has the mapping.
6. Landing a winner: SKILL.md §Landing a default change (the committed physics baseline goes red by design and is
   re-blessed on CI; input-controls owns the sliders). Report the win for the phone car and the desktop car separately.

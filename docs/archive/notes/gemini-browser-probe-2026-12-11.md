# Gemini review — the 10 NEEDS-BROWSER rows, probed (2026-12-11)

Kind: measurement · Was due: 2026-12-25

Archived 2026-12-21 (#14323), not re-measured: a finished browser probe; it needs a browser, so it was not repeated. The figures keep their original date.

Issue #10845, from the Gemini review #10816. Build `74dd2121`. Box: Chromium on SwiftShader, TLX on WebGL2
soft-blit (`#game-soft`), 852×393, one chrome-devtools page (skill `runtime-hunt`, mode B). D12 was settled in
a Node VM with the real OpenF1 fixture, because a condensed jump-in can't be staged from the menus.

## Verdicts

| Row | Verdict | Issue |
|---|---|---|
| PR-05-3 `bench.html:7,271` | CONFIRMED | filed (see #10816 tick) |
| E11 `js/input/input.js:1338-1390` | REFUTED | — |
| B9 `js/lighting/atmosphere.js:183` | CONFIRMED (designed held-knob step; visible) | filed with B13b |
| B13 `js/race/forecast.js:77-81,165` | REFUTED for the timeline; sub-finding B13b CONFIRMED (stated order can invert) | filed with B9 |
| D12 `js/race/real-race.js:394-396` | CONFIRMED (Node VM, real fixture) | filed |
| E4 `js/input/input.js:848-874` | NOT PROBED: needs a real wheel pedal trace | — |
| H6 `js/render/three/tlx-post.js:643-654,1199,1611` | NOT PROBED: needs three's WebGPU path | — |
| H7 `js/render/three/tlx-post.js:1194-1208` | NOT PROBED: needs software or real WebGPU | — |
| J3 `js/perf/menu-quit-tail.js:29` | NOT REPRODUCED; unsettled | — |
| K5 `js/net/netplay.js:195,1575` | NOT PROBED: no local spectator role | — |

## Confirmed rows (runtime-hunt table)

| # | Repro (exact calls) | file:line | Mechanism (trigger → effect) | Player impact | Fix sketch | Test that would catch it |
|---|---|---|---|---|---|---|
| D12 | Node VM: the `real-race.test.mjs` harness on `tests/fixtures/openf1-baku-2026-race.json`, `stage(script,{seat:"LEC",startLap:2..50,laps})` for laps 5/8/10/15/20/25, one count tick and one race tick, then each AI car's `pitStops`, `pitPlan.lapsAt` and `tyre` | `js/race/real-race.js:394-396`; `js/race/real-race-pace.js:105-130`; `js/physics/ai-pitwall.js:202-203` | `planFor` clamps an in-lap to `≥ prev+1` and rounds it, so a real stop made before `startLap` maps to sim lap `≥ ls`. `made = lapsAt.filter(l => l < ls)` then misses it, yet `refit(…, made+1)` fits the post-stop compound. AI pitwall reads `lapsAt[pitStops] - lap = 0` and boxes again for the same compound. | An extra pit stop on the first lap after a jump-in. 288 car-cases over the sweep; by laps: 5→98, 8→85, 10→48, 15→32, 20→12, 25→13. Example: laps 10, startLap 22, SAI: sim lap 4, pitStops 0, lapsAt [4,6,7], seq [medium,soft,soft,soft], tyre soft. | Count `made` from the real stints (`stints[i].from <= startLap`), not from sim laps, or drop `lapsAt` entries `≤ ls` that the refit already consumed. | A `real-race.test.mjs` case: Baku fixture, laps 10, startLap 22. Assert no AI car has `tyre === seq[pitStops+1]` with `lapsAt[pitStops] <= lap`. |
| PR-05-3 | Open `bench.html` (it frames `index.html?bench=1`), then in the parent `iframe.contentWindow.eval("typeof GLX")` | `bench.html:7,270-273,416,471` | The page CSP has no `'unsafe-eval'`, so `gval()`'s `win.eval` throws an EvalError, which the catch swallows and returns `null`. `env.backend` falls to `"unknown"` and `lampSt` is null. `typeof w.GLX === "object"`, so the comment's premise (GLX is no window property) is stale. | BENCHMARK reports read backend `unknown` and carry no lamp state. | Read `win.GLX` / `win.__apex` directly instead of `eval`. | A bench unit test that `gval` is not built on `eval`, plus a spec that the bench report's backend is not `unknown`. |
| B9 | Imola night race: `__apex.weatherArc("dry","overcast",2)`, then sample `__apex.lightTune()` every 0.2 s for 30 s and read `#game-soft` mean luma | `js/lighting/atmosphere.js:176-183`; `js/lighting/profiles.js:199-235` | Held knobs (`rebuild:true`, plus `lampNearClamp`, `lampBake`, `tailLightEmit`) are frozen during the 25 s `WX_BLEND_S` fade and land at `f ≥ 1` in one `applyLightTune(true,{heldOnly:true})`. Imola night: `bleedMul` 0.6→1.15, `beamCone` 0.5→1, `beamCore` 0.5→1, all at t=26.0 s. | The lamp pools step once at the end of the fade: soft-blit luma rose about 5% (22.14→23.29) in one sample. There was no frame hitch (median 17 ms, ≤33 ms around the step). This is designed (#5990), but visible. Singapore night dry→rain does not step, because its held knobs match. | Ease the held knobs that don't need a rebuild (bleed, beam) across the blend, and keep only true rebuild knobs on the step. | A unit test on `Atmosphere` tick: a non-rebuild held knob is monotone across the blend, with no step above ε at `f = 1`. |
| B13b | `Forecast.compute({arc:{from:"dry",to:"storm",dur:20,t:0},raceT:0})` at Monza day, seed 0 | `js/race/forecast.js:140-170` | Each event's error (`said = max(1, lead + u*bound)`) is drawn on its own, so `heavy` can be stated before `rain`. Observed: rain 16 s (spread 5, conf 0.95), heavy 15 s (spread 11, conf 0.9). | The strategy HUD says heavy rain arrives before rain starts. | Clamp each stated time to at least the previous event's stated time (or draw one shared error). | A forecast unit test over seeds: stated event times are non-decreasing in timeline order. |

B13 main claim (forecast vs live WeatherArc times): REFUTED. `Forecast.timeline` gave rain T=10.97 s and heavy
T=22.17 s. The live arc's tread crossings were tread1 at arcT 11.22 s (w 0.259, stage `wet`) and tread2 at
22.22 s (w 0.722, stage `storm`), sampled every 0.25 s. They agree within one sample.

## Refuted and unsettled rows

- **E11 REFUTED.** In a Monza race, P opened the pause menu and P again closed it, one toggle each. With pause
  bound to Space (`Input.setKeyBinding('pause',1,'Space')`) and `pm-drivingline` focused, Space resumed with zero
  click events, and the label stayed `LINE: FULL`. Enter on that same button activated only the button (label →
  `LINE: OFF`, one trusted click), and the menu stayed open. Bindings were restored with `Input.resetKeys()`.
- **J3 NOT REPRODUCED.** In a Monza race on the software path, `history.replaceState(null,'','#vs=ABCD')`, then
  `#pm-quit.click()`. `#mb-season` had no `offsetParent` 82 ms later, so the title buttons were not clickable during
  the deferral. Over 4 s no lobby screen appeared, and `Log.records()` held neither `lobby open` nor `lobby open
  skipped`. So the `#vs=` tail never reached `open()` in that run, and why is untraced (`NetHandshake` is frozen, so it
  can't be wrapped). A second race via `__apex.go('monza')` did not reach `inRace()` within 30 s, so the run was not
  repeated. Next probe: a js-debugger logpoint at `menu-quit-tail.js:29` and in `openFromUrl`.
- **E4 NOT PROBED.** The repo holds no wheel pedal traces. By construction, any inward excursion ≥ 0.225
  (`AXIS_CAPTURE_MOVE/2`) on an axis that starts at 0 sets `startupZero`. The open question is whether a real
  zero-rest pedal dips that far, and only hardware answers it. Hand-off: a pedal trace from a real wheel, via
  `__apex` input capture.
- **H6 / H7 NOT PROBED.** three's WebGPU backend dies under SwiftShader on this box (render-tlx rule), and both rows
  name the WebGPU path. Hand-off: `gpu-census.yml` on `macos-latest` with `track=monza`, a garage photo-mode entry,
  `images=1`, or the phone bridge on Bryce's TLX WebGPU iPhone: `{"cmd":"path"}`, then a garage photo capture.
- **K5 NOT PROBED.** `__apex.netLoopback` pins `role` to host or guest (`js/agent/apex-net.js:47`), so one browser
  can't stage a spectator. Hand-off: a two-browser `peer` profile run (host plus a spectator joiner) through countdown
  and results.

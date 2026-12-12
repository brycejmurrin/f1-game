---
name: run-f1-game
description: "Use when asked to run, launch, play or screenshot the game: menus, races, driving. Not batches → playwright-probe."
---

# Run Apex 26 (headless, driven)

Serve the working tree with `node tools/serve.mjs`, then drive the real game page with
`.claude/skills/run-f1-game/driver.mjs`: a stdin REPL over headless Chromium (SwiftShader GL) that clicks
menus, starts races, drives the car and screenshots. Paths are relative to the repo root. One browser at a
time (AGENTS.md rule 5); a subagent never runs this (rule 10, `launchChromium` refuses under `APEX_SUBAGENT`).

## Prerequisites

Nothing to install in a session container: `session-start.sh` runs `npm ci` and builds `BUILT_PATHS`, and
Playwright's Chromium is preinstalled. No xvfb, no GPU.

## Run (agent path)

1. Start the server as ONE background task (`run_in_background`; the Bash hook refuses `until curl …` poll
   loops), then confirm it with a bounded retry:

```bash
node tools/serve.mjs                       # background task; serves :3456, no-store
curl -s --retry 20 --retry-connrefused --retry-delay 1 -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3456/
```

2. Pipe a script to the driver. Each line prints `> ok <cmd>: …` or `> ERR <cmd>: …`. This is the real
   menu flow: title → RACE → Spa → RACE SETUP → GRID: PACE ORDER (skips qualifying) → START RACE → drive.

```bash
timeout 400 node .claude/skills/run-f1-game/driver.mjs <<'EOF'
launch three
click #mb-race
click .track-row[aria-label="SPA"]
click button:has-text("RACE SETUP")
click summary:has-text("FIELD")
select #rs-quali-sel tier
click #rs-go
wait 20000
info
drive 6
ss spa
errors
quit
EOF
```

To get straight into a race without the menus (about 17-21 s to build the circuit):

```bash
timeout 400 node .claude/skills/run-f1-game/driver.mjs <<'EOF'
launch three
race monaco
drive 6
drive 3 -0.4
ss monaco
quit
EOF
```

Screenshots go to `artifacts/run-f1-game/<name>.png` (gitignored). **Open them and look**: the HUD
(POS, LAP, speed, gear) shows whether the race is actually running.

| command | what it does |
|---|---|
| `launch [three\|webgl2\|webgpu] [WxH\|phone]` | boot (default `three` = shipped TLX, pinned to its WebGL2 backend; 1280x720; `phone` = 852x393) |
| `screens` | the open `.screen` ids and up to 40 visible buttons (`#id LABEL`), i.e. what you can click |
| `click <selector>` | Playwright selector click, 10 s timeout |
| `select <selector> [value\|label]` | set a `<select>`; with no value, list its options |
| `drive <secs> [steer] [brake]` | hold still through the start lights, then sim `secs` at full throttle (steer -1..1, `brake` brakes) via `__apex.setInput` + `step`; prints a `world()` brief |
| `race <track> [tod] [weather]` | `__apex.race`: monza, spa, monaco …; dawn/day/dusk/night; dry/wet/rain/fog |
| `key <Key> [ms]` / `keys <ms> K1+K2` | real keyboard press or hold (see the gotcha on speed below) |
| `info` / `eval <js>` | `__apex.info()` / any page expression, as JSON |
| `goto [path]` / `wait <ms>` / `errors` / `quit` | reload, sleep, console errors so far, close cleanly |

For a live session, run the same driver under tmux and send one line at a time:

```bash
tmux new-session -d -s apex -x 200 -y 50 'node .claude/skills/run-f1-game/driver.mjs 2>&1 | tee artifacts/logs/run-f1-game.log'
tmux send-keys -t apex 'launch three' Enter
timeout 60 tail -f artifacts/logs/run-f1-game.log | grep -m1 'ok launch'   # read results from the log
tmux send-keys -t apex 'race monza day dry' Enter
tmux send-keys -t apex 'quit' Enter                                         # ends the tmux session too
```

## Direct invocation (no browser)

Most PRs touch internals (physics, track, race logic), not pixels. The real `js/game.js` boots in a Node VM
in about 3 s, with no Chromium:

```bash
node tools/shot/agent.mjs monza world --detail brief --vm
node tools/shot/agent.mjs monza rollout --seconds 6 --throttle --vm
```

`node tools/shot/agent.mjs help` lists every command (skill `agent-view`).

## Run (human path)

`node tools/serve.mjs`, then open http://127.0.0.1:3456/ in a desktop browser. That is useless headless; use
the driver.

## Test

```bash
node --test tests/unit/load-order.test.mjs    # one unit file: 61 pass, ~12 s
```

The local floor before a push is AGENTS.md §The loop step 3. Browser specs run only in CI (rule 5).

## Gotchas

- **Real-time keys barely move the car.** Under SwiftShader the page draws about 2 frames a second, and the
  sim ticks per frame. `key ArrowUp 8000` advanced 13 ticks (0.5 sim-s, 0.6 km/h). Use `drive`: it steps
  the fixed-dt sim (8 s → 107 km/h, P22 → P8 at Monza).
- **Throttle during the lights is a +5 s FALSE START** (Race Control says so on the HUD). `drive` coasts until
  `info().state` leaves `count`; a hand-rolled `__apex.step` loop must do the same.
- **`drive … brake` past a stop reverses.** 4 s of brake from 95 km/h ended at -18 km/h.
- **The title menu is not a `.screen`.** Its buttons are `#mb-*` (`#mb-race`, `#mb-tt`, `#mb-garage` …);
  `screens` lists them.
- **Quali is on by default.** START becomes START QUALIFYING and leads to `#quali` (`#q-sim` SIMULATE, then
  `#q-go` TO THE GRID). To skip it, open the collapsed FIELD section and set `#rs-quali-sel` to `tier`. Its
  ‹ › arrows go `aria-hidden` and never settle, so `click #rs-quali-next` times out.
- **`has-text` is a substring match.** `button:has-text("SPA")` hit the SPACE key-binding chip. Circuit chips
  are `.track-row[aria-label="SPA"]`.
- **Conditions are not fixed.** One Monza race came up STORM / MIXED (`world().ego.grip.surface` "storm",
  gripMult 0.72). Pass them to `race` (`race monza day dry`) for a reproducible run.
- **The default backend is not pinned in headless.** The driver writes `apex26.gfxBackend` and, for `three`,
  `apex26.tlxForceGL=1` before boot: TLX on SwiftShader WebGPU is not the path being tested.

## Troubleshooting

- **`BLOCKED: poll loop`** when waiting for the server: use `curl --retry` as above, not `until …; do sleep`.
- **`ERR drive: … no race running (state menu)`**: the race has not been built yet (`wait` longer after
  `#rs-go`, or check `info`).
- **`ERR click: … element is not visible`**: the target sits in a collapsed `<details>` or a closed screen;
  run `screens`, then open its parent first.

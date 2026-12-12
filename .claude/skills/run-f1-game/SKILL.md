---
name: run-f1-game
description: "Use when asked to run, start or launch the game locally: menus to a race, driving, screenshot. Not batch screenshot sweeps → playwright-probe."
---

# Run and drive Apex 26 like a player

The game is static files served by `node tools/serve.mjs`; the player path is driven by the REPL
`.claude/skills/run-f1-game/driver.mjs` (Playwright + headless SwiftShader Chromium, no GPU, no xvfb). It reads one
command per line on stdin, prints `ok …` or `ERR …` per command, and writes screenshots to `scratch/run-f1-game/`.
Paths are relative to the repo root. Nothing to install: `session-start.sh` already ran `npm ci` and built
`BUILT_PATHS`; Chromium is preinstalled.

## Run (agent path)

1. Serve the tree as ONE background task (it stays up; stop it by its task id, never by name — AGENTS.md rule 6):
   ```sh
   node tools/serve.mjs > artifacts/logs/serve.log 2>&1        # run_in_background: true
   curl -s --retry 20 --retry-connrefused --retry-delay 1 -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3456/
   ```
2. Pipe a script to the driver. This is the whole player flow, title → RACE → Monza → qualifying (simulated) → grid →
   lights out → throttle, ~45 s:
   ```sh
   node .claude/skills/run-f1-game/driver.mjs <<'EOF' > artifacts/logs/run-f1-game.log 2>&1
   open
   ss title
   click [aria-label^="Race —"]
   click button:has-text("MONZA")
   click button:has-text("RACE SETUP")
   click button:has-text("START QUALIFYING")
   click button:has-text("SIMULATE")
   click button:has-text("TO THE GRID")
   until __apex.info().state==="race"
   hold ArrowUp 6000
   eval [__apex.info().state, __apex.world({detail:"brief"}).ego.speedKph]
   ss driving
   errors
   EOF
   ```
   Then `Read` the PNGs in `scratch/run-f1-game/` and check `errors` printed `[]`.
3. Skip the menus when only the race matters: `race monza day dry` calls `__apex.race(id, tod, weather)` and returns
   `__apex.info()`; the lights go out 12 s or more later (`until __apex.info().state==="race"`).

| command | does |
|---|---|
| `open [?query]` | launch Chromium, load `http://127.0.0.1:3456/`, wait for `__apex` and the title buttons |
| `buttons` | labels of every visible enabled button — run it on each new screen to learn what to click |
| `click <selector>` | Playwright selector, then 600 ms settle |
| `tap <x> <y>` / `key <Key>` / `hold <Key> <ms>` | touch tap; key press; key held (ArrowUp gas, ArrowDown brake, ArrowLeft/Right steer) |
| `race <id> [tod] [wx]` | straight into a race via `__apex.race` |
| `eval <js>` | any page expression, JSON out (`__apex.*`: `docs/DEBUG-HOOKS.md`) |
| `until <js>` | poll an expression until truthy (180 s cap) — use it, not `wait`, before acting on a new state |
| `text [sel]` / `ss <name>` / `wait <ms>` / `errors` / `quit` | innerText; screenshot; sleep; page + console errors so far; exit |

Flags: `--desktop` (1440×900, mouse; default is Bryce's iPhone 15 852×393 with touch), `--viewport WxH`,
`--backend three|webgl2|webgpu` (default `three`, the shipped TLX path forced to GL; only `three` was exercised when
this skill was written), `--out <dir>`, `--keep-going` (a piped script otherwise stops at the first `ERR`, exit 1).

## No browser: the real game.js in a Node VM

When the question is state, not pixels, skip Chromium: `--vm` boots `js/game.js` with renderer and DOM stubbed and
answers in ~2 s (skill `agent-view` owns the commands):
```sh
node tools/shot/agent.mjs monza world --detail brief --vm
```
Without `--vm` the same CLI boots Chromium (~30 s) and also serves the rasters, e.g.
`node tools/shot/agent.mjs monza frame --cols 72 --rows 20`.

## Run (human path)

`node tools/serve.mjs`, then open `http://127.0.0.1:3456/` in a desktop browser. Useless headless.

## Gotchas

- **Real-time driving crawls.** SwiftShader renders ~4.6 fps (`eval __apex.perf().fps`); the sim drops time, so
  `hold ArrowUp 8000` advanced the race clock ~3 s. Physics questions go to `node tools/shot/agent.mjs monza rollout
  … --vm` (skill `agent-view`), not to held keys.
- **`text=RACE` times out** — it matches the first hidden node containing "RACE". Title tiles have aria-labels
  ("Race — One Grand Prix", "Time Trial — You against the clock"): select with `[aria-label^="Race —"]`.
- **Race setup is not neutral.** A fresh profile showed STORM · MIXED · DUSK · HARD, 3 laps, qualifying grid; pass
  weather/time explicitly with `race <id> day dry` when the picture must be comparable.
- **`__apex.info().track` is `null` on menus** even though the flyby has a track loaded; `state` stays `menu` through
  the qualifying screens and turns `count` (lights) then `race`.
- **Lights-out takes ~24 s of wall time** after TO THE GRID (23.8 s and 25.1 s measured). The gantry counts clamped sim `dt`,
  so at 3-5 fps it crawls, and the hold before green is random. A fixed `wait 15000` then `hold ArrowUp` read 0 km/h
  because the hold ended before the start: `until __apex.info().state==="race"` first.
- **`until` polls from Node** (`page.evaluate` once a second). Playwright's `page.waitForFunction` on this page timed
  out at 180 s while the same expression read true via `eval` — don't "simplify" it back.
- **Cockpit is the default camera** on the phone viewport; the first race frame is the wheel and HUD, not the car.

## Test

An edit to this skill: `node --test tests/unit/skill-descriptions.test.mjs tests/unit/agent-config.test.mjs
tests/unit/skill-progressive.test.mjs` (the description word budget is shared by every skill). A game change: AGENTS.md
§The loop.

## Troubleshooting

- **`ERR locator.click: Timeout 10000ms exceeded`** — the selector matched a hidden element or the screen changed;
  run `buttons` and `ss` to see what is actually on screen.
- **A `until curl …; do sleep 1; done` wait is refused** by a hook (poll loop); use the `curl --retry` line above.

---
name: run-f1-game
description: "Use when asked to run, start or launch the game locally: menus to a race, driving, screenshot. Not batch screenshot sweeps → playwright-probe."
---

# Run and drive Apex 26 like a player

The player path is driven by the REPL `.claude/skills/run-f1-game/driver.mjs` (Playwright + headless SwiftShader
Chromium, no GPU, no xvfb). It reads one command per line on stdin, prints `ok …` or `ERR …` per command, and writes
screenshots to `scratch/run-f1-game/`. Paths are relative to the repo root. Nothing to install or start:
`session-start.sh` already ran `npm ci`, Chromium is preinstalled, and `open` serves the tree on :3456 itself when
nothing answers there (and stops it on exit).

## Run (agent path)

The whole player flow, title → RACE → Monza → qualifying (simulated) → grid → lights out → 5 s flat out, ~30 s:
```sh
node .claude/skills/run-f1-game/driver.mjs <<'EOF' > artifacts/logs/run-f1-game.log 2>&1
open
ss title
press Race — One Grand Prix
press MONZA
press RACE SETUP
press START QUALIFYING
press SIMULATE
press TO THE GRID
until __apex.info().state==="count"
sim 12
sim 5 1
ss driving
errors
EOF
```
Then `Read` the PNGs in `scratch/run-f1-game/` and check `errors` printed `[]`. `sim` prints
`{"state","t","kph","lap","pos","onTrack"}` after each step, so the log is the telemetry.

Skip the menus when only the race matters: `race spa day dry` (= `__apex.race(id, tod, weather)`), then
`until __apex.info().state==="count"`, `sim 12`, and drive.

| command | does |
|---|---|
| `open [?query]` | serve if needed, launch Chromium, load the game, wait for `__apex` and the title buttons |
| `buttons` | labels of every visible enabled button — run it on each new screen to learn what to press |
| `press <label>` | click the visible button with that label (exact, else prefix, case-insensitive) |
| `sim <s> [thr] [steer] [brake]` | advance `s` seconds of SIM time at 60 Hz holding that input (0..1, steer −1..1); deterministic, ~25× real time |
| `until <js>` | poll an expression until truthy (180 s cap) — use it before acting on a new state |
| `race <id> [tod] [wx]` | straight into a race via `__apex.race` |
| `eval <js>` | any page expression, JSON out (`__apex.*`: `docs/DEBUG-HOOKS.md`) |
| `click <sel>` / `tap <x> <y>` / `key <Key>` / `hold <Key> <ms>` | Playwright selector; touch tap; key press; key held in wall time |
| `text [sel]` / `ss <name>` / `wait <ms>` / `errors` / `quit` | innerText; screenshot; sleep; page + console errors so far; exit |

On any `ERR` the driver saves `scratch/run-f1-game/error.png` and prints the visible buttons. Flags: `--desktop`
(1440×900, mouse; default is Bryce's iPhone 15 852×393 with touch), `--viewport WxH`, `--backend three|webgl2|webgpu`
(default `three`, the shipped TLX path forced to GL; only `three` was exercised when this skill was written),
`--out <dir>`, `--keep-going` (a piped script otherwise stops at the first `ERR`, exit 1).

## No browser: the real game.js in a Node VM

When the question is state, not pixels, skip Chromium: `--vm` boots `js/game.js` with renderer and DOM stubbed and
answers in ~2 s (skill `agent-view` owns the commands):
```sh
node tools/shot/agent.mjs monza world --detail brief --vm
```
Without `--vm` the same CLI boots Chromium (~30 s) and also serves the rasters, e.g.
`node tools/shot/agent.mjs monza frame --cols 72 --rows 20`.

## Run (human path)

`node tools/serve.mjs` (stop it by its own pid or task id, never by name — AGENTS.md rule 6), then open
`http://127.0.0.1:3456/` in a desktop browser. Useless headless.

## Gotchas

- **Drive with `sim`, not keys.** SwiftShader renders 3-5 fps and the game drops sim time, so `hold ArrowUp 8000`
  advanced the race clock ~3 s and the result depended on the box. `sim` steps `__apex.setInput` + `__apex.step`:
  5 s of race in ~0.2 s, same answer every run.
- **`sim` before the grid exists does nothing.** Right after TO THE GRID the field is still building (~12 s; `state`
  stays `menu`); `sim 12` there returned `{"state":"menu"}`. `until __apex.info().state==="count"` first, then
  `sim 12` runs the five lamps and the random hold to green.
- **Holding brake at a standstill reverses.** `sim 2 0 0 1` from 71 km/h read −18 km/h.
- **`text=RACE` (as a `click` selector) times out** — it matches the first hidden node containing "RACE". `press`
  matches the labels `buttons` prints ("Race — One Grand Prix") and never picks a hidden node.
- **`until` polls from Node** (`page.evaluate` once a second). Playwright's `page.waitForFunction` on this page timed
  out at 180 s while the same expression read true via `eval` — don't "simplify" it back.
- **Race setup is not neutral.** A fresh profile showed STORM · MIXED · DUSK · HARD, 3 laps, qualifying grid; use
  `race <id> day dry` when the picture must be comparable.
- **`__apex.info().track` is `null` on menus** even though the flyby has a track loaded.
- **Cockpit is the default camera** on the phone viewport; the touch pedals and arrows appear once the car moves.

## Test

An edit to this skill: `node --test tests/unit/skill-descriptions.test.mjs tests/unit/agent-config.test.mjs
tests/unit/skill-progressive.test.mjs` (the description word budget is shared by every skill). A game change: AGENTS.md
§The loop.

## Troubleshooting

- **`ERR locator.click: Timeout 10000ms exceeded`** — the selector matched a hidden element or the screen changed;
  run `buttons` and `ss` to see what is actually on screen.
- **`ERR press: no visible button labelled …`** — wrong screen or label; the next line lists what is pressable.
- **A `until curl …; do sleep 1; done` wait is refused** by a hook (poll loop). The driver serves the tree itself;
  for a standalone server (`node tools/serve.mjs`) use `curl -s --retry 20 --retry-connrefused --retry-delay 1`.

---
name: run-f1-game
description: "Use when you run or launch the game locally: menus, race, screenshot. Not for: sweeps → playwright-probe; state → agent-view; CDP → mcp-probe."
---

# Run and drive Apex 26 like a player

The player path is driven by the REPL `.claude/skills/run-f1-game/driver.mjs` (Playwright + headless SwiftShader
Chromium, no GPU, no xvfb). It reads one command per line on stdin, prints `ok …` or `ERR …` per command, and writes
screenshots to `scratch/run-f1-game/`. Paths are relative to the repo root. Nothing to install or start:
`session-start.sh` already ran `npm ci`, Chromium is preinstalled, and `open` serves the tree on :3456 itself when
nothing answers there (and stops it on exit).

By default the page is **Bryce's phone**: the iPhone 15 standalone window 852×393 at DPR 2 (his phone is 3×; `--dpr 3`
for true density, slower under SwiftShader), iPhone UA, touch, safe-area insets, and his newest settings export
(`tests/data/settings-live-export-*.json`), all through
`openBrycePhone` (`tools/lib/bryce-phone.mjs`). `--fresh` drops his settings; `--desktop` is 1440×900 at DPR 1 with a mouse.

## Run (agent path)

A recipe is a saved script in `recipes/<name>.txt` (arguments `$1`, `${1:-default}`):
```sh
node .claude/skills/run-f1-game/driver.mjs <<'EOF' > artifacts/logs/run-f1-game.log 2>&1
open
run menu-race MONZA
drive lap
finish
ss results
errors
EOF
```
`menu-race [LABEL]` presses through the real menus (title → RACE → circuit → setup → simulated quali → grid →
lights; `press` scrolls a circuit tile off the picker strip into view; LABEL is the tile's country label, words and all: `ABU DHABI`, not `YAS MARINA`); `quick-race [id] [tod] [wx]` skips them with `__apex.race`; `full-lap [id]` is quick-race, one autopilot lap
and the results. Then `Read` the PNGs in `scratch/run-f1-game/`, check `errors` printed `[]` (also in
`<out>/last-errors.json`) and no line said `black 3D view`. A menu-race + lap + finish script runs for minutes under
SwiftShader: run it as one background task (AGENTS.md rule 4), as the redirect above suggests.

Write your own lines with `buttons` (what `press` can click on this screen) and these commands (`help` prints all):

| command | does |
|---|---|
| `open [?query]` | take the browser lock, serve if needed, launch, load, wait for `__apex` and the title buttons; prints window, profile, renderer |
| `press <label>` / `buttons` | click a button by label (exact, else prefix, case-insensitive), scrolling one hidden only by a scroll container into view / list the on-screen ones |
| `race <id> [tod] [wx]` | straight onto the grid via `__apex.race`, then `settle` |
| `sim <s> [thr] [steer] [brake]` | `s` seconds of SIM time at 60 Hz holding that input; deterministic, ~25× real time |
| `drive <s>` / `drive lap [n]` | the autopilot (`__apex.rollout`) drives; prints laps, `lastLapS`, max km/h, off-track s, wall contacts |
| `finish [ceremony]` | `__apex.finishRace`, waits for the results screen, then `settle` |
| `settle` | wait for a presented frame; state, screen and 3D-view brightness, new warn/error logs; ERR on a black 3D view in a race |
| `bridge <cmd> [json]` | one `ApexBridge` command (`nav`, `tap`, `batch`, …), the step that replays on Bryce's phone (skill `phone-bridge`) |
| `run <recipe> [args]` | a recipe; nests two deep |
| `eval <js>` / `until <js>` | a page expression, JSON out (`docs/DEBUG-HOOKS.md`) / poll it until truthy (180 s cap) |
| `click <sel>` / `type <sel> <text>` / `tap <x> <y>` / `key <Key>` / `hold <Key> <ms>` | selector; fill an input (`type #sel-track-search spa`); touch tap; key; key held in wall time |
| `text [sel]` / `ss <name>` / `wait <ms>` / `errors` / `quit` | innerText; screenshot; sleep; page errors so far; exit |

On any `ERR` the driver saves `<out>/error.png` and prints the visible buttons. Flags: `--window
standalone|safari|safari-short|portrait|w844`, `--dpr N`, `--fresh`, `--desktop`, `--viewport WxH`, `--backend
three|three-webgpu|webgl2|webgpu` (default `three`, the shipped TLX path forced to GL), `--url`, `--out <dir>`,
`--json` (one object per command), `--keep-going` (a piped script otherwise stops at the first `ERR`). Exit 0 when
every command printed ok, 1 after any `ERR` (also with `--keep-going`), 2 when refused at start.

## No browser: the real game.js in a Node VM

When the question is state, not pixels, skip Chromium: `--vm` boots `js/game.js` with renderer and DOM stubbed and
answers in ~3 s of CPU, wall time growing with box load (rule 7; skill `agent-view` owns the commands):
```sh
node tools/shot/agent.mjs monza world --detail brief --vm
```

## Run (human path)

`node tools/serve.mjs` (stop it by its own pid or task id, never by name — AGENTS.md rule 6), then open
`http://127.0.0.1:3456/` in a desktop browser. Useless headless.

## Gotchas

- **One browser at a time (AGENTS.md rule 5).** `open` writes `scratch/apex-browser.lock` and refuses with
  `browser busy: …` beside a Playwright spec run, a browser job or an MCP browser; it never kills one. A subagent is
  refused (exit 2) before any browser starts (rule 10).
- **Drive with `sim` or `drive`, not keys.** SwiftShader renders 3-5 fps and the game drops sim time, so `hold
  ArrowUp 8000` advanced the race clock ~3 s. `sim` steps `__apex.setInput` + `__apex.step`: same answer every run.
- **`sim` before the grid exists does nothing.** After TO THE GRID the field builds for ~12 s (`state` stays
  `menu`). Wait with `until ["count","race"].includes(__apex.info().state)`, not `==="count"`: on a fast box the
  lights are out before the first poll lands (a 180 s timeout).
- **`drive lap` counts from the current lap.** The Spa grid sits behind the line, so a naive "one lap" ended at the
  line after 5.9 s; the driver targets lap `max(lap,1)+n`.
- **`lastLapS: null` after a lap means it was invalid**, not lost: the game records only valid laps, and the
  autopilot ran 1.8 s off track at Monza (`offTrackS`), so that lap had no time.
- **Bryce's profile changes the race.** His export's `changed` list (60 keys: `steering.pace`, the steering preset,
  `driving.raceDraft`, …) differs from a fresh profile; it carries no car or garage, and both grid from qualifying
  (`raceGrid` defaults `quali`). `sim 5 1` from the lights at Monza read 104 km/h vs 71. Compare like with like.
- **`three-webgpu` captures black headless.** It boots and races (`renderer="three"`) and the HUD draws, but the 3D
  view reads ~4/255; `settle` flags it. Pixel sign-off needs `three` or a real GPU (skill `phone-bridge`).
- **`bridge nav {"flow":"race",…}` stalled at the quali screen on Bryce's profile** (step `rs-go` timed out with
  BACK / DRIVE MY LAP / SIMULATE showing); use `run menu-race` here. nav/batch/plan answer `ok:true` with the real
  verdict in `value.ok`, which the driver turns into `ERR`.
- **Holding brake at a standstill reverses.** `sim 2 0 0 1` from 71 km/h read −18 km/h.
- **`text=RACE` (as a `click` selector) times out**: it matches the first hidden node. `press` never picks a hidden
  node.
- **`until` polls from Node** (`page.evaluate` once a second): `page.waitForFunction` timed out here while the same
  expression read true via `eval`. Don't "simplify" it back.
- **`__apex.info().track` is `null` on menus** even though the flyby has a track loaded.

## Test

An edit to this skill: `node --test tests/unit/run-f1-game-driver.test.mjs tests/unit/skill-descriptions.test.mjs
tests/unit/agent-config.test.mjs tests/unit/skill-progressive.test.mjs` (flags, press matching, recipes, help vs
commands and the refusals, without a browser; the description word budget is shared by every skill), then run one
recipe. A game change: AGENTS.md §The loop.

## Troubleshooting

- **`ERR browser busy: … held by pid N (tool)`**: another browser owns the lock (a dead holder's lock is reaped);
  wait for it or use its surface.
- **`ERR locator.click: Timeout 10000ms exceeded`**: the selector matched a hidden element or the screen changed;
  run `buttons` and `ss`.
- **`ERR press: no visible button labelled …`**: wrong screen or label; the next line lists what is on screen. A
  match outside any scroll container is never pressed; `type` into a search box, or `click` its selector.
- **A `until curl …; do sleep 1; done` wait is refused** by a hook (poll loop). The driver serves the tree itself;
  for a standalone server use `curl -s --retry 20 --retry-connrefused --retry-delay 1`.

# Mode B — scripted play

## Contents
- Flows · After every transition · Errors · Calibration case

## Flows

Drive the game the way a player does: real menu ids from `index.html` (`.click()` through `debugger_evaluate`, or
chrome-devtools `click` in a chrome-devtools pass) plus `__apex` for state you cannot click. The bridge
(`js/agent/apex-bridge.js`) has `tap`, `nav` and `batch`; ids under its TAP_DENY areas are refused. Write each flow as
bridge steps (phone-bridge `references/commands.md`) so it replays on Bryce's phone unchanged. Cover at least: quick race, time trial (garage → track), season
weekend entry, restart, quit to title, settings round-trip mid-race. Without a debugger attached, skill `run-f1-game`
plays the same flows headless from a script (`run menu-race`, `drive lap`, `finish`, `bridge <cmd>`, and `settle` for
step 1, `info()`/`logs()` and a screenshot non-black check, on Bryce's phone profile).

## After every transition

1. `__apex.awaitPresent()` — a real frame is on screen.
2. Read `info()`, `viewState()`, `lightState()`, `scene({visible:true})`, `diag({download:false})` and
   `logs()` (docs/DEBUG-HOOKS.md).
3. Non-black check: `black-frame-check.mjs --expr` / `--verdict` (SKILL.md §Mode B; the expression already waits
   for a present and reads the lost-context flag). A black frame with the context not lost is a finding, with the
   state that produced it.

## Errors

js-debugger `debugger_exception_log` (start before the flow, read after each transition) or `debugger_exceptions`
(pause on uncaught); caught-and-logged errors are in `__apex.logs()` (or `list_console_messages` in a chrome-devtools
pass). Each throw gets its stack, the
transition that raised it and the file:line.

## Calibration case

Prove the read-out flags black before trusting a clean run. Judge side (no browser): a saved reply
`{"lost":false,"soft":{"w":4,"h":4,"n":4,"luma":[0,0,0,0]}}` must give `--verdict` exit 1 ("BLACK frame"), and the
first real reply of the pass (a lit title screen) exit 0. Page side: a lit frame must not read black; a hunt whose
every reply is black, or whose `awaitPresent` hangs, has a broken read-out (often a canvas left under
`headless(true)`, SKILL.md step 2). The old positive, #6390's black time-trial garage, is fixed and no longer
reproduces: do not use it.

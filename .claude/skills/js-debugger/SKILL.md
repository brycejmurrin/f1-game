---
name: js-debugger
description: "Use when debugging JS: breakpoints, step, locals/stack, exception pauses, Node unit tests, attached CPU/heap. Not live page → mcp-probe; frame-time → playwright-probe; leaks → runtime-hunt."
---

# Source debugging with the separate debugger MCP

Use `__apex` to establish a small reproduction first. Load this skill when a
branch decision, call stack or local variable is the next useful evidence.
[Setup, tool schemas and limits](../../../docs/research/AGENT-JS-DEBUGGER-MCP.md)
are the reference; `docs/AGENT-SURFACE.md` maps the surrounding agent tools.

## Own one local page

The parent owns one browser group (`debug-chrome start` refuses beside a test run).
Reuse the parent's authorized local Chrome page and dedicated debug profile.
The debugger attaches; it never launches a browser. Browser setup and canvas
inspection belong to `mcp-probe`.

- Session only: `mcp-browser-guard.sh` refuses `mcp__js-debugger__*` in a subagent except the no-browser set
  (`debugger_node_test`, `output_read`, `debugger_targets`, `debugger_state`, `debugger_wait`,
  `debugger_collect_status`: `JS_DEBUGGER_TREE` in `.claude/hooks/mcp_browser_rules.py`) and two read-backs in read
  form only (`debugger_logpoint_read` without `clear: true`; `debugger_exception_log` with `action: "read"`)
  (AGENTS.md rule 10). No hook covers the shell wrapper: a subagent uses only its `list-tools` / `status`
  (references/setup.md).
- One browser at a time: never beside a Playwright test run, `playwright-official`
  `browser_*` or chrome-devtools. Attached here, profile with `debugger_profile`
  (cpu / heap / hitch; references/tools.md) instead of opening chrome-devtools.

Daemon, bootstrap, tool-schema listing and the Chrome launch line (`debug-chrome.mjs start --headless-game`):
[references/setup.md](references/setup.md).

## Without pausing, long runs, workers

Logpoints, exception logs, listener/instance counts, `debugger_run` side effects,
`timeoutMs`, `pageUnresponsive`, `sw.js`/worker targets and `--device` →
[references/tools.md](references/tools.md).

## One call first

- A Node test or tool question → `debugger_node_test` (no attach, files in parallel, probes return
  hit counts, values and locals). One probe per line: a second on the same line fails with "already exists",
  so merge expressions (`({v, vC})`) or put a conditioned twin on the next line. `hits` is a lower bound unless
  `hitsExact`; captureLocals and the interactive route: [references/tools.md](references/tools.md) §Node tests.
  Which vm filenames bind, breakpoint cost and the hang-on-exit trap: `docs/TESTING.md` §Debug a Node test.
- "Stop here and show me the locals" → `debugger_break {breakpoints, trigger}`: stack, cause and
  locals in one reply, paused with a token (or `resume:true`).
- A `condition` runs IN the paused frame (`c.speed`, not `speed`). One that throws never pauses: `debugger_break`
  times out and `debugger_node_test` reports `hits: 0` with no error. Dry-run the expression first, as a
  `debugger_collect` logpoint on a page, or a probe with no condition on a Node test.
  A per-car function (`updateCar` runs for every car, every tick) needs `c.isPlayer &&` (a VS FRIEND rival is also `c.human`); worked
  in-race example: [references/step-loop.md](references/step-loop.md) §Pause the player at a speed.
- In-race pause at a dash speed: `node tools/mcp/js-debugger-break-recipe.mjs --fn updateCar --kph 80` prints the debugger_break JSON (line, kph/3.6 condition, headless race trigger).
- "How often, with what values" on a running page → `debugger_collect {logpoints, trigger}`.
- When the next step depends on what a pause shows: the step-by-step loop (targets → attach →
  source → breakpoint → run → state/token → control → resume), the in-race pause recipe and
  side-effect rules → [references/step-loop.md](references/step-loop.md).

## Confirm a bug and finish

Establish expected behavior from source/tests/contracts, record the smallest
actual failure, and challenge synthetic inputs against the real calling path.
Check ownership and existing fixes before changing source. Follow `steward`
and `check-changes` for a verified fix/PR; debugger poking is not a push gate.
Keep rejected hypotheses and operator mistakes separate from software defects.
If expected scripts do not return within a bounded reload probe, inspect state,
broader scripts and page lifecycle; a timeout alone establishes neither a bug nor a pass.

Reload requires fresh script IDs and pause/object handles. Exact-URL
breakpoints persist. Remove unused breakpoints with `debugger_remove_breakpoint`,
then always `debugger_detach`; record `cleanupErrors` and any observed resume.
Shell sessions and anything you launched shut down per
[references/setup.md](references/setup.md) §Shut down. Never stop an inherited controller or browser.

Save bounded evidence under `artifacts/`: source SHA/dirty diff, page identity,
trigger, breakpoint/stack/locals, result, expected versus actual, and cleanup.
Label synthetic packets/replay samples and source/VM/software-browser evidence.
No physical-device, GPU-performance or long-session claim follows from these.
- Evidence: save the break/info/cleanup replies, then `node tools/mcp/js-debugger-packet.mjs --label <slug> --kind software-browser --trigger "<expr>" --break break.json --page info.json --cleanup cleanup.json`.

Native debugger transport/lifecycle check: `bash tools/mcp/js-debugger-mcp.sh smoke`
(parent-only, serialized; it launches its own fixture browser).

Editing this skill or its tools: `node --test tests/unit/js-debugger-*.test.mjs` (tools), then the local floor
(AGENTS.md rule 3).

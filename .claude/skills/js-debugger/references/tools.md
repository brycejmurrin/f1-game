# js-debugger — non-pausing tools, long runs, workers

Load from SKILL.md when a pause is the wrong instrument (hot loops, leaks) or a
run is long, hung, or targets a worker.

## Without pausing (hot loops, leaks)

- `debugger_profile` start/stop/hitch: realtime CDP CPU profile, heap sampling and
  rAF hitch capture on the attached page. Use it instead of chrome-devtools while
  attached (one browser at a time).
- `debugger_logpoint` records a value per hit into a bounded ring; read it with
  `debugger_logpoint_read`.
- `debugger_exception_log` (start/read/clear/stop) collects exceptions without pausing.
- `debugger_incident` saves the latest exception-log entry, `__apex` state and a JPEG under
  `scratch/debug-incidents` (the shot is later than the failing frame).
- `debugger_listeners` and `debugger_instances` report counts across restarts.
- `debugger_run` is always mutating (no `allowSideEffects`; only `debugger_evaluate`
  has it), and a new run abandons a hung one.
- `debugger_scripts` hides anonymous scripts and reports `total`/`truncated`.

## Long runs

- Chunk long loops: a `race()` loop or minutes of `headless(false)` blocks the page;
  `debugger_state` then shows `pageUnresponsive`. `debugger_control cancel` ends the
  script; then reload.
- A `timeoutMs` deadline leaves the op `timedOut` but tracked; page JS is not
  cancelled and its late result still lands.
- Node target: Node dispatches no inspector command (cancel, pause) while a `debugger_run`
  expression is still executing, so `cancel` times out after ~5 s and the loop runs to its end
  (#8554, re-tested live 2026-12-08 on Node 22). JS the program started (timer, I/O) is reached at
  once, but `cancel` there ends the whole Node process (exit 1), not just the loop; `pause` breaks
  in it. So start long work as `setTimeout(...)` inside `debugger_run` and stop it with `pause`, or
  chunk it. Page targets cancel a `debugger_run` busy loop (smoke T10, same date).
- `debugger_profile hitch` and `debugger_listeners` need a page target and refuse a Node one.

## Node tests (one call, parallel)

- `debugger_node_test {files, probes:[{file?, line, expression?, condition?, captureLocals?}]}` runs
  several test files (cap: `list-tools`) under the inspector at once and returns exit code, TAP pass/fail, failing test
  names, per-probe hit counts, values and locals. No attach; it runs beside a page session.
- Probing `js/` game code a test loads through `vm`: give the repo path (`js/physics/brake-cue.js`);
  every filename form and unnamed copies bind (see the reference §Node tests and processes). Probe a body line past
  the early returns you care about, not the `function` header line (page breakpoints too).
- One probe per position: a second probe on the same line gets `resolved: []`, `hits: 0` and "Breakpoint at
  specified location already exists". Merge the expressions into one object (`({v, vC})`), or put the conditioned
  twin on the next line.
- `hits` is exact only when `hitsExact` is not `false`; past `maxValues` (default 20) a vm context that did not
  flush reports `hitsAtLeast` (raise `maxValues` for the exact count). `captureLocals: N` pauses the first N hits
  per vm context, so a suite that loads the file in 5 contexts returns up to 5×N captures.
- `runner:"test"` = real `node --test`; `children:true` auto-attaches Node processes the test spawns.
- Interactive instead: the `--inspect-brk` recipe (and why `--test` with several files hangs) lives in
  `docs/TESTING.md` §Debug a Node test.

## Targets and viewport

- `debugger_targets targetType:"service_worker"|"worker"|"node"` reaches `sw.js`, workers and Node.
- `node tools/mcp/debug-chrome.mjs start --device phone-landscape|desktop` guarantees
  the viewport (presets: `debug-chrome.mjs --help`; check with `status`).

## Behaviour the tool schemas leave out (#11187)

- `debugger_control resume` returns at once; with `waitMs` it waits for the next pause
  (breakpoint, exception, `debugger` statement) and returns its token, or `paused:false` with a
  note. A step may finish without pausing. An acknowledged `cancel` marks tracked operations
  `cancelRequested`; the outcome is in `debugger_state` (Node caveats: §Long runs).
- `debugger_break` with a trigger that returns a Promise: `awaitPromise:true`, and
  `stopOnTriggerComplete:true` to return when it settles before a pause. `keep` with temporary
  breakpoints: leave already armed positions out of `breakpoints` to keep them. After `resume:true`,
  read the operation's terminal state before detaching.
- `debugger_run`: a full `runCapacity` refuses new execution before dispatch.
- `debugger_node_test`: up to 8 files, each on its own port; a probe file binds vm-loaded copies
  under any filename and unnamed vm scripts by source; exceptions are recorded, never left paused.
  `vmTopLevel:false` binds off `scriptParsed` and can miss a call in the load's own tick.
- `debugger_breakpoint`/`debugger_logpoint` `url`: a bare repo path such as `js/agent/apex.js`
  matches by path suffix; a URL with a query matches only that exact `?v=`.

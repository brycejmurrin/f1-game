# Runtime hunt, mode B: restarts, title entry, garage, career (2026-12-04)

Kind: measurement · Re-measure-by: 2027-01-04

Build `d72d270d` (deploy tip, green; live apex-sha matches). Ask (Bryce, 2026-12-04 07:51 UTC): "Runtime hunt".
Verdict: **no confirmed defect on the tip.** No throw, rejection, leak or black frame on any flow below; the one
open question (TLX WebGPU soft-read on this box) is NEEDS-BROWSER and handed off, not ranked.

Scope note: of the brief's lazy-load PRs only #8548 (built `js/roster.js`) is merged at this tip. #8466
(LAZY_DEBRIS), #8592 (SurveyHud lazy), #8589 (garage phone prebuild) and #8538 (build-run carve) are still open,
so they were not on the build and are not covered here. #8538's train red (`TrackTerrainQuery is not defined` from
`build-props.js` `terrainYAt`) does NOT reproduce on the tip's career path (§Career).

## Setup

One headless Chromium (chrome-devtools MCP, HeadlessChrome 158, SwiftShader), 852x393, `python3 -m http.server`.
TLX pinned to three's WebGL2 path (`apex26.tlxForceGL=1`, rules/render-tlx.md). Readout per transition: window
`error` / `unhandledrejection` listeners from an init script, a rAF gap recorder (>250 ms), `performance.memory`
used heap, DOM node count, `__apex.tlxMem()` MB, `__apex.render({what:"view"})` grid coverage, `awaitPresent()`.
Times on this box are relative only (AGENTS.md §Seeing the game).

## Flows run (all clean)

| Flow | Route | Result |
|---|---|---|
| Title → race, circuit 1 | `#mb-race` → Suzuka tile → `#sel-go` → `#rs-preset-quick` → `#rs-go` | count at 6.6 s; one 2.7 s rAF gap during build; 0 throws |
| Restart x3 back to back | Escape → `#pm-restart` handler (the real `onclick`; see note 2) | each: count at ~0.5 s → green 9-13 s; heap 151→150→148→150 MB; DOM 5837 flat; TLX 134 MB flat; view rendered; 0 throws |
| Quit to menu | Escape → `#pm-quit` handler | title in 3.5 s; heap 149 MB |
| Garage open / close / reopen / close | `#mb-garage`, `#cs-done` | cold open box-slow (prior art: ~25 s/click); warm reopen 1.1 s, close 0.5 s; heap 160 MB flat, DOM flat; 0 throws |
| Title → race, circuit 2 | same route, Monaco | count 1.2 s, green 11 s; heap fell to 141 MB (Suzuka released); TLX 134.7 MB; 0 throws |
| Career (fresh page) | `__apex.career({flavour:"driver"})` → `#cr-go` → `#rs-go` (START QUALIFYING) → `#q-sim` → `#q-go` | Albert Park count at 3.8 s; 0 throws, no `TrackTerrainQuery` ReferenceError |
| Pause menu round trips mid-race | `#pm-settings`, `#pm-strategy`, `#pm-review`, `#pm-howto`, each closed, then `#pm-resume` | all return to the pause card; race resumes; 0 throws |
| VM restart lifecycle | `apex_job_start vm_lifecycle {track:"suzuka", cycles:6}` | timers 17 / rAF 6 / rejection listeners 1 before every cycle; 0/0/0 after close |
| #8548 deploy | deploy-research subagent, curl of live index.html / roster.js | live `js/roster.js?v=cdd1e8169aa1`, 200, SRI matches served bytes, defines `self.ApexRoster` with all LAZY_* lists |

Only window error seen: `ResizeObserver loop completed with undelivered notifications` (twice, select-screen entry
and a restart). Already counted by the game's own `diag().roLoops`; browser-benign; not filed.

## Notes on the readout

1. **Box stalls are GPU-process waits, not JS.** A 24 s trace mid-race (Suzuka) had 5-19 s long tasks whose self
   time is synchronous GL calls (`bindTexture` 5.2 s, `bufferSubData` 4.8 s, `useProgram` 4.6 s,
   `blendFuncSeparate` 4.5 s); game JS was < 2 %. SwiftShader throughput, not a player conclusion.
2. **A synthetic `.click()` on `#pm-restart` / `#pm-quit` only arms "TAP AGAIN"** (js/ui/pause-opts.js
   `onPauseClick` swallows an untrusted press). The first loop therefore restarted nothing; the counted loop calls the
   button's own handler (js/game.js `$("pm-restart").onclick`). By design, but a harness trap: scripted play must
   use trusted input (chrome-devtools `click`) or the handler.
3. **No black-garage calibration (#6390) this run**: the GL path draws on `#game`, not `#game-soft`, so the pixel
   luma sample read null; non-black was judged from `render({what:"view"})` coverage (19-20 % sky/blank cells,
   scene present) and `awaitPresent()`. A frozen-still defect of the #6390 kind would not show in that readout.
4. Static check, no defect: `Tracks.terrainY` (eager js/track/tracks.js:665) calls `TrackTerrainQuery`, which lives
   only in `LAZY_TRACK_BUILD` (tools/manifest.cjs). Callers (lsp_callers `Tracks.terrainY`: 20 uses, 13 calls, 10
   files) are the build kit, race-bundle flyby, lamp bake after a build, and agent hooks that need a built track; on
   a fresh title `typeof TrackTerrainQuery === "object"` already (prefetched). No reachable path before the bundle.
5. `js/roster.js` is precached: `sw.js` has no static list for eager scripts and parses the shell's own tags at
   install (sw.js:707), and `js/roster.js` is a `FULL` shell tag (tools/manifest.cjs:136). A grep of live `sw.js` for
   the name finds nothing, by design. Not a gap.

All five static claims above: finding-verifier CONFIRMED 5/5 (0 refuted, 0 stale).

## NEEDS-BROWSER, not settled

- **TLX WebGPU soft-read never completed in race on this browser.** Unpinned TLX picked three's WebGPU path
  (SwiftShader adapter, `softBlit:true`); after `__apex.race("monza")`, `awaitPresent()` timed out at 15 s and
  `diag().env.backendState.softRead` stayed `{gen:3, lastMs:3463, pending:true}` while 1806 presents ran; `#game-soft`
  read all-zero. The 2026-11-27 hunt ran this path at ~60 fps under Playwright's Chromium, so this may be the MCP
  Chromium build (158) rather than the game. Not ranked: the browser lock stayed with the chrome-devtools server, so a
  `gfx-probe --tlx-webgpu` cross-check could not run here.

## Hand-off

- Orchestrator: one `node tools/gfx/gfx-probe.mjs --backend three --tlx-webgpu --lavapipe monza` (Playwright
  Chromium) to settle the NEEDS-BROWSER row; and `memory_census {mode:"race", tracks:["suzuka","monaco"], cycles:4}`
  for post-GC RACE→QUIT numbers, which this session could not take (lock).
- Phone (skill `phone-bridge`), Bryce's TLX WebGPU path, after a race restart:
  ```apex-cmd
  {"cmd":"path"}
  ```
  ```apex-cmd
  {"cmd":"frames","args":{"seconds":20}}
  ```
- Re-run this hunt once #8466, #8592, #8589 and #8538 merge: the flows above are the script.

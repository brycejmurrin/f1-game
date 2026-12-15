## Choose a workflow

| Request | Helper / route |
|---|---|
| Inspect UI / compare snapshots | [UI workflow](ui-inspection.md); capability-detected `apex_ui_inspect` / `apex_ui_diff` |
| Profile CPU / frames / heap / leaks / graphics | [Profiling workflow](profiling.md); `apex_profile`, `node tools/perf/query.mjs`, `node tools/perf/diagnostics.mjs` |
| Inspect garage angles / car parts | [Garage workflow](garage-parts.md); `apex_garage`, `node tools/car/parts-ladder.mjs --json`, catalog discovery and bounded jobs |
| Reproduce a scene | `F1Dev.capture()` and `await F1Dev.restore(scene)`; team/halo require the documented boot setup |
| Identify the page and release | `F1Dev.diagnose()` before `F1Dev.inspect()` and `await F1Dev.trace({frames:12})` |
| Verify published assets | `await F1Dev.checkAssets(["/version.json", "/js/game.js?v=..."])` and compare returned byte hashes with the claimed manifest |
| Check storage pressure | `await F1Dev.storageReport()`; record the estimate and key sizes, never saved values |
| Inspect game state | `F1Dev.inspect()` and `await F1Dev.trace({frames:12})` |
| Compare a change | Matching traces and opening/middle/end PNGs; `scripts/compare.mjs` produces metrics and an HTML comparison |
| Check WATCH transitions | Start the real Data Hub WATCH flow, then `await F1Dev.replayCheck(actions)`; also exercise a real user control and exit/re-entry |
| Tune/export presets | Existing game Camera Tuner UI; `F1Dev.previewPreset(mode, values)` returns a native preset pack without persisting it |

Browser-owning tools share the repository lock. Close persistent garage/track sessions or cancel and wait for background jobs to exit before another browser workflow. Do not nest them inside an existing debugger/browser session. Use local targets; arbitrary shell/eval and unbounded suites stay out of typed MCP routes.

For finite tools/jobs, preserve their native job ID, status and source identity. Pending work, expected no-match, monitor deadline, interrupted work and terminal failure are different outcomes. A wait deadline or wrapper exit alone does not prove the underlying run failed or ended; inspect the owned runner and its supported terminal verdict before restarting. Verify the expected artifact and acceptance evidence before reporting completion. Keep the original status/error visible and do not invent unsupported server fields. See [readiness.md — jobs waits and completion](readiness.md) and, for Codex child/host boundaries, [Codex workflows](../../f1-agent-coordination/references/codex-workflows.md).

Read the linked workflow before running the helper. Never infer a successful restore from a screenshot, or smooth motion from physics stepping, a VM, or one still frame. Preserve camera ownership and driving preferences. `camTune()` persists immediately: the preview helper instead uses the current raw `CamTune` pack, mutates it synchronously in memory, and restores it in `finally` without a storage write.

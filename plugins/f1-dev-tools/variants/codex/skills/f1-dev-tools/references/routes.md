## Project workflows

Choose the narrowest match. Check the gateway revision against the intended checkout before using results.

| Project task | Starting tool |
|---|---|
| [Launch the game locally](../../f1-run-game/SKILL.md) | Checkout driver or local server |
| [Find JS definitions and callers](../../f1-code-nav/SKILL.md) | `lsp_definition`, `lsp_callers` |
| [Inspect JavaScript execution](../../f1-js-debugger/SKILL.md) | `debugger_node_test` |
| [Survey an existing circuit](../../f1-survey-track/SKILL.md) | `apex_agent` |
| [Inspect garage parts and liveries](../../f1-garage-parts-livery/SKILL.md) | `apex_garage_plan` |
| [Check changes](../../f1-check-changes/SKILL.md) | `apex_verify` |
| [Runtime hunt](../../f1-runtime-hunt/SKILL.md) | `apex_profile` |
| [Agent view](../../f1-agent-view/SKILL.md) | `apex_agent` with `vm:true` or `apex_sim_trace` |
| [Responsive UI survey](../../f1-survey-ui-matrix/SKILL.md) | `apex_ui_fit` |
| [Renderer debug](../../f1-renderer-debug/SKILL.md) | `apex_job_start` |
| [Tune physics](../../f1-tune-physics/SKILL.md) | `apex_sim_trace` |
| [AI racecraft](../../f1-ai-racecraft/SKILL.md) | `apex_agent` with `vm:true` for supported state queries |
| [Race incidents control](../../f1-race-incidents-control/SKILL.md) | `apex_agent` with `vm:true` for supported state queries |
| [Multiplayer debug](../../f1-multiplayer-debug/SKILL.md) | `apex_status` |
| [Race weekend](../../f1-race-weekend/SKILL.md) | `apex_agent` with `vm:true` for supported state queries |
| [New track](../../f1-new-track/SKILL.md) | `apex_graph_parity` |
| [Scenery dress](../../f1-scenery-dress/SKILL.md) | `apex_track_model_usage` |
| [Lighting tuner](../../f1-lighting-tuner/SKILL.md) | `apex_eval` |
| [Career mode](../../f1-career-mode/SKILL.md) | `apex_agent` with `vm:true` for supported state queries |
| [Input controls](../../f1-input-controls/SKILL.md) | `apex_eval` |
| [Audio debug](../../f1-audio-debug/SKILL.md) | `apex_status` |
| [Asset pack](../../f1-asset-pack/SKILL.md) | `apex_capture` |
| [Data hub](../../f1-data-hub/SKILL.md) | `apex_ui_inspect` |
| [Menu accessibility](../../f1-ui-menu-a11y/SKILL.md) | `apex_ui_fit` |
| [PWA cache and service worker](../../f1-pwa-cache-service-worker/SKILL.md) | `apex_verify` |
| Guided UI replay plan | `apex_ui_mission_plan` with a supported mission, then collect evidence separately |
| TrackGraph geometry vs git base | `apex_graph_parity` with id and base |
| Flyby framing | `apex_frame_report` for VM metrics and ASCII previews. For animation, camera cuts and WATCH use the standalone `f1-animation-cameras` skill when available or the checkout’s `.claude/skills/f1-animation-cameras/SKILL.md`. Confirm changes with matched rendered frames. |

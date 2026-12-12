---
name: f1-animation-cameras
description: "Use when changing camera motion: garage arrivals, chase or Flyby cameras, jumpy cuts, replay snaps or a stale anchor after seek, or weak crashes, kerbs or shifts (shake, hit-stop, sparks). Not measuring lag → playwright-probe; handling → tune-physics."
---

# Animation and cameras in f1-game

Separate car/world state from camera interpolation, and measure the transition that prompted the change with a
deterministic fixture before editing. Start with [references/game.md](references/game.md) (owners, garage arrival,
motion validation), then pick the branch:

| Symptom | Read | Why |
|---|---|---|
| Cut or blend jumps, camera owner unknown | [references/cut-jump.md](references/cut-jump.md) | owner table for `js/camera/` plus the cut-jump recipe |
| Replay or WATCH/HIGHLIGHTS snaps, stale follow anchor after seek, exit or re-entry | [references/replay.md](references/replay.md) | a seek snap is designed; ask which symptom the user saw before coding. Anchors: [replay-diagnosis.md](references/replay-diagnosis.md); probe contract: [replay-workflow.md](references/replay-workflow.md) |
| Crashes, kerbs or gear shifts feel weak (shake, hit-stop, sparks, tyre marks, haptics, sound) | [references/game-feel.md](references/game-feel.md) | render/audio layer only; the channel table is [game-feel-workflow.md](references/game-feel-workflow.md), shake math [game-feel-recipes.md](references/game-feel-recipes.md) |
| Flyby framing (cover, occlusion, sky) | `node tools/shot/frame-report.mjs --track monza --frames 6` (MCP `apex_frame_report`) | no browser needed; Flyby only, not the director or mode cuts |

Measuring camera lag, modes or still framing is [playwright-probe](../playwright-probe/references/cameras.md); fixing
lag (rig, blend, tuner defaults) is this skill. Garage meshes and ownership are **garage-parts-livery**. Find symbols
(`seekTo`, `GarageArrival.pose`, `G.snapGameCam`) with apex-lsp, skill **code-nav**. Browsers follow AGENTS.md rules 4, 5
and 10: the parent owns them; subagents read source, fixtures and recorded evidence.

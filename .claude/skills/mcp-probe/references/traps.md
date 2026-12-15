# MCP probe traps (load on demand)

Measured war stories. Open only the slice you need:

| When | File |
|---|---|
| Playwright vs Chrome MCP conflict, park/`about:blank`, CPU starve, Garage tab clicks | [traps-chrome.md](traps-chrome.md) |
| `snapCam` / free-cam / chase / rAF / lat vs gap | [traps-camera.md](traps-camera.md) |
| Soft-present, lights, `scene()`, occlusion, same-value noise floor | [traps-scene.md](traps-scene.md) |

The rule itself (never render in the MCP browser while Playwright runs) is SKILL.md hard rule 1 (AGENTS.md rule 5);
traps-chrome.md holds the measured cost of breaking it.

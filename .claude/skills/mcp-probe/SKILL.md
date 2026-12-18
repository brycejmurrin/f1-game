---
name: mcp-probe
description: "Use when poking the live game in Chrome DevTools: __apex, console, network, heap, traces, a frozen HUD. Not for: breakpoints → js-debugger; restart leak hunts → runtime-hunt; batch screenshots → playwright-probe; scripted hooks → agent-view."
---

# Probing the live game with the Chrome MCP

**chrome-devtools** is the live-poking MCP: the working tree, canvas visible. The
isolated launch leaves SwiftShader WebGPU pins off so a race screenshot paints
through GLX; `APEX_CDT_WEBGPU=1` adds `tools/lib/webgpu-chrome-args.cjs` (and
`mcp-cli probe --backend webgpu` / `--tlx-webgpu` set it). traps-chrome.md.
Claude Code attaches its tools as
`mcp__chrome-devtools__<tool>` (e.g. `mcp__chrome-devtools__evaluate_script`); the probe-mcp.py CLI and the apex
docs call them `chrome_<tool>` (`chrome_click` = `click`). `tools/mcp/probe-mcp.py` is a CLI (not
MCP-attached since 2026-09) whose `chrome-start` daemon keeps ONE Chromium alive across `call`s.
Page-scoped calls take a `pageId` (chrome.md §pageId and frame hooks).

**Pick one client:** use the attached `mcp__chrome-devtools__*` tools when the session lists them;
otherwise use one persistent CLI daemon, then `call`. `chrome-start` requires
`tmux`; on a host without it, use the owned foreground-daemon procedure in
[offline preflight](references/offline.md). A bare `call` without a daemon
spawns a fresh Chromium each time, so navigate → evaluate → screenshot breaks.

## Entry

No browser — run these FIRST (safe beside a Playwright run):

```sh
python3 tools/mcp/probe-mcp.py status                # local bin/Chrome path + daemon UP/DOWN
bash tools/mcp/apex-tools-mcp.sh call apex_status '{}' # next.action decides (hard rule 1); prerequisites can pass while it says wait
# "Bin: missing" alone is not a blocker: the wrapper uses its pinned npm fallback.
# Checkout dependencies and Chromium are required; an uncached npm fallback needs egress.
# Clone/build is optional server-development work, not routine probe setup.
```

Browser — each launches Chromium (only `mcp-cli.mjs --dry-run` does not); never beside a live Playwright run:

```sh
python3 tools/mcp/probe-mcp.py list-tools
python3 tools/mcp/probe-mcp.py chrome-start          # tmux path; refused while a Playwright run is live
python3 tools/mcp/probe-mcp.py call chrome_...
python3 tools/mcp/probe-mcp.py chrome-stop           # stop a daemon started with chrome-start; foreground mode: see offline.md
node tools/mcp/mcp-cli.mjs probe --backend webgpu --wait 12000 --eval '...'
```

HUD/menu glitch repro: serve `node tools/serve.mjs` (AGENTS.md §The loop, :3456), `chrome-start` (attached tools:
a `pageId` on every call, chrome.md §Setup step 0), navigate `http://127.0.0.1:3456/`, `await __apex.race(id); __apex.go()` (`id` from `__apex.tracks()`) ([references/chrome.md](references/chrome.md)
§Setup: `race()` is a promise, and `go()` before it settles finds no grid), then
`take_snapshot` (DOM/a11y text, cheap) before any screenshot; the HUD is DOM, so
`awaitPresent()` matters only if the 3D behind it must be current. Done = the
glitch reproduced as a snapshot/`evaluate_script` value (element text/rect), then
`navigate_page about:blank` + `chrome-stop`. Flags: `node tools/lib/webgpu-chrome-args.cjs [mcp|json]`.
Heap leak across races, console errors → [chrome.md](references/chrome.md)
§Heap leak across N races (`take_heapsnapshot` needs `filePath` under the repo's `artifacts/`,
never `/tmp`; `list_console_messages`). `obs()`/`physState()` return `null` until the player
exists: awaited `race()` + `go()`, then `jump()` (+ `snapCam()`) or `step()`. `null` = not
initialised, not broken.
Bryce's phone (iPhone 15, 852x393 @3, touch, Dynamic Island RIGHT, his live settings): `emulate`
`852x393x3,mobile,touch,landscape` gives the size but puts the island LEFT (landscape-primary). For island-right with
his settings use `node tools/ui/bryce-phone.mjs --measure --eval '<js>' --shot artifacts/phone/x.png` (`--island left`
flips it), or attach to `node tools/mcp/debug-chrome.mjs start` (its phone-landscape device is island-right).
Heap/CPU while a **js-debugger** session is attached to that page → its `debugger_profile` (one owner per page).
A leak or hitch HUNT across many restarts (repeat loops, the leak bar, a `RUNTIME-HUNT-*` note) is skill
`runtime-hunt`; its heap pass uses the chrome.md procedure above.

If this session's host catalog is empty, use `./tools/mcp/apex-tools-mcp.sh call` or the
daemon above. Which tool owns what (apex-tools, this skill, deploy-research, playwright-official) and the MCP
config files: `docs/AGENT-SURFACE.md`; deep playbook: `docs/research/CHROME-DEVTOOLS-MCP.md`. Never run
**playwright-official** (`browser_*`) beside this Chrome. **playwright-official** and **chrome-devtools** share `apex-browser.lock` — call gateway `release_browser` before switching (measured Cursor cloud). The deployed site is
agent **deploy-research**'s ("is it live?" is skill `check`): github.io is unreachable from a container browser
([web-egress.md](references/web-egress.md)).

## Hard rules (always)

1. **One browser; never render Chrome MCP while Playwright runs** (AGENTS.md rule 5, including `browser_*`).
   `apex_status` judges it: `next.action` `ready` = go. Read `playwright.busy` / `playwright.suite`, not
   `playwright.live`: the idle host Playwright MCP (`hostMcp`) reports `live:true` and does not block. On
   `wait`, the `reason` names an owner (lock, job, daemon, suite): follow its `hint`. A `loadavg ≥ 3` wait has no
   owner: arm ONE background re-check of `apex_status` (waits: skill `check-changes`), never a sleep loop
   (AGENTS.md rule 13) and never `chrome-start --force`. Done: park to `about:blank`, then `chrome-stop`, then
   check CPU (`test-bg.mjs` and `chrome-start` refuse each other, but nothing sees a page left open, so close it
   yourself; measured cost: [traps-chrome.md](references/traps-chrome.md)).
2. **`snapCam()` after `jump()`/`park()` only** — `orbit()`/`view()` and the other free-cam calls set a
   camera that `snapCam()` cancels, so the shot lands somewhere else ([traps-camera.md](references/traps-camera.md)).
3. SwiftShader WebGPU **executes**; pixels come from the soft-present blit, never the
   hidden swapchain: `await __apex.awaitPresent()` in a live session, or
   `node tools/gfx/gfx-probe.mjs --backend webgpu <track>` (TLX: `--backend three`).
   Never call `getCurrentTexture()` on software adapters. Commands, probe flags (`--backend`, secure context,
   `gfxBound`) and traps: [`references/renderer.md`](references/renderer.md).
4. **Image budget** — [playwright-probe recipes §Galleries and image budget](../playwright-probe/references/recipes.md#galleries-and-image-budget) (one copy).

Other clients: `mcp-cli.mjs probe --backend …` for batched renderer recipes;
`tools/mcp/cdmcp-cli.py` for lighting/shot recipes. UI matrix → `tools/ui/layout-audit.mjs`.

## Load on demand

- Shot / lighting / camera comparison failures → read
  [`references/traps.md`](references/traps.md), or its slice directly:
  [traps-chrome.md](references/traps-chrome.md) (Playwright vs Chrome MCP),
  [traps-camera.md](references/traps-camera.md) (`snapCam` / free-cam),
  [traps-scene.md](references/traps-scene.md) (soft-present / lights / `scene()`).
- HUD/DOM stops updating (pit stop, lap change) → [`references/hud-freeze.md`](references/hud-freeze.md).
- Chrome setup, A/B ports, heap/perf, census tools, private chat tunnel → [`references/chrome.md`](references/chrome.md).
- Public-web research → agent `deploy-research` ([`references/research.md`](references/research.md) is the pointer).
- Real-device reports → [`references/device-report.md`](references/device-report.md).
- Offline capability checks → [`references/offline.md`](references/offline.md).
- The complete recipe index → [`references/recipes.md`](references/recipes.md).
- Boot evidence (a backend unit test is not proof it runs) → `docs/ARCHITECTURE.md` §Boot evidence.

Editing this skill: `node --test tests/unit/skill-progressive.test.mjs tests/unit/skill-descriptions.test.mjs
tests/unit/skill-routing-eval.test.mjs tests/unit/agent-config.test.mjs` (`node tools/check/skill-budget.mjs` for the
description).

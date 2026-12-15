# F1 Dev Tools

A private skills plugin for Apex 26 / brycejmurrin/f1-game. Version 0.4.3 expands the existing scene, camera, WATCH and preset workflows with semantic UI inspection, CPU/heap/memory/leak diagnostics, graphics profiling, garage angles and car parts. Asset checks cap response bodies; scene restore bounds `race()`; diagnose keeps page identity when inspect fails mid-boot. The manifest advertises the repository MCPs that make those workflows reproducible.

Select this plugin in a coding session with the game checkout and browser execution available. Its skill reuses the game's existing Apex MCP server, browser integrations, camera tuner and production replay API. It needs no new hosted service or credentials. It does not add a new MCP server or run local game tools from a chat without an execution environment.

The browser helper is under `skills/f1-dev-tools/scripts/browser.js`; the Node comparison/report tool is alongside it. `F1Dev.diagnose()` produces a read-only evidence record with the exact page URL, document visibility/readiness, service-worker controller, Apex API manifest, renderer and viewport inspection. `F1Dev.checkAssets(urls)` hashes exact fetched bytes for release verification, and `F1Dev.storageReport()` records localStorage footprint and browser quota estimates without exposing saved values. Instructions, examples, compatibility limits and the existing frozen cockpit capture caveat are in the skill's workflow reference.

## Existing MCPs

The plugin consumes the five MCP servers already configured by the game checkout; it does not start a second copy or add a hosted service. See [`docs/AGENT-SURFACE.md`](https://github.com/brycejmurrin/f1-game/blob/claude/f1-game-project-26h3ng/docs/AGENT-SURFACE.md) for the checkout-wide MCP catalog and concurrency rules.

| Server | Use | Fallback when the MCP is unavailable |
|---|---|---|
| `apex-tools` | `apex_status`, `apex_catalog`, `apex_doctor` and deterministic Apex probes | `bash tools/mcp/apex-tools-mcp.sh call <tool> '{}'` |
| `playwright-official` | Serialized navigation, DOM assertions and screenshots | The repository Playwright probe after reading `.claude/skills/mcp-probe/SKILL.md` |
| `chrome-devtools` | Serialized live-page console, network, heap and performance inspection | The repository Chrome/Playwright harness documented by the checkout |
| `js-debugger` | Parent-owned source breakpoints, stepping and paused scopes on an existing local Chrome page | Persistent `bash tools/mcp/js-debugger-mcp.sh serve-http`, then separate `call debugger_*` clients; see [debugger setup](https://github.com/brycejmurrin/f1-game/blob/claude/f1-game-project-26h3ng/docs/research/AGENT-JS-DEBUGGER-MCP.md) |
| `apex-lsp` | Definition (with body), references with enclosing functions, callers, module outlines, hover and new-since-HEAD diagnostics over `js/` via TypeScript 7 `tsc --lsp` | `bash tools/mcp/lsp-mcp.sh def <Name|Head.member> --body` (`refs`, `callers`, `outline`, `sym`, `hover`, `diag`); see [LSP-MCP](https://github.com/brycejmurrin/f1-game/blob/claude/f1-game-project-26h3ng/docs/notes/LSP-MCP-2026-10-18.md) |
| `browserstack` (optional, configure separately) | Official BrowserStack MCP (real devices/browsers, Live/Automate, test management) via the pinned `@browserstack/mcp-server`; reads `BROWSERSTACK_USERNAME` / `BROWSERSTACK_ACCESS_KEY` from the environment only | `bash tools/mcp/browserstack-mcp.sh run` (stdio); `bash tools/mcp/browserstack-mcp.sh status` needs no credentials |

Use one browser server and one browser process at a time. The repository MCP configuration is the source of truth; the plugin advertises these names for routing and does not install or launch them.
The debugger attaches to that same parent-owned local page. A pause stops its
JavaScript: inspect the current pause token, resume before dependent browser
actions, and detach before finishing. Source inspection does not measure GPU
performance.

## Installing and host notes

- **Format.** `plugin.json` is an [Agent Plugins 1.0.0](https://agent-plugins.org/specification) root manifest. Cursor (and Grok Build) load it as an Agent Plugin: the `skills/` folder only. Codex reads `extensions.com.openai`. The package deliberately ships no `mcp.json`, so installing it never starts a second copy of a server.
- **Install routes.** The repository is private, so the public marketplace (`cursor.com/marketplace/publish`, public Git repositories only) is not a route. Use a team or private marketplace that imports this repository (a `.cursor-plugin/marketplace.json` entry whose `source` is `plugins/f1-dev-tools`), or copy `skills/f1-dev-tools/` into the host's local skills. A copied skill needs the game checkout beside it: every relative path in the skill resolves from the checkout root.
- **MCP servers stay in the checkout.** `.mcp.json` and `.cursor/mcp.json` launch `bash tools/mcp/<server>.sh` with paths relative to the checkout root. A host that starts servers from another working directory needs a wrapper per server that runs `cd <checkout> && exec bash tools/mcp/<server>.sh "$@"`; a bare symlink to `tools/mcp/` resolves `ROOT` to the wrong directory and the server exits 0 without output. Hosts may prefix server names (`user-apex-tools`, `plugin-<plugin>-<server>`); match on the suffix.
- **BrowserStack** requires separate configuration and reads `BROWSERSTACK_USERNAME` / `BROWSERSTACK_ACCESS_KEY` from the host environment or secret store. Without them the server is absent and the rest of the plugin still works.

## Setup behavior

When the checkout is local, run the existing idempotent bootstrap before the first probe:

```sh
bash tools/env/ensure-mcp-ready.sh
```

It verifies the Apex wrapper, runs the MCP smoke checks, and discovers the available Chromium binary. Add `--strict` when a missing local dependency should fail the workflow. This does not change host trust, attach project `.mcp.json`, or edit a user's global Codex/Claude/Cursor configuration; those actions require the host's own settings and approval flow.

From the game repository, validate the plugin against the real game VM:

```sh
node --test tests/unit/f1-dev-tools.test.mjs
```

The test also runs in `test:docs-guards` and `test:tooling-fast`. VM checks verify state contracts; rendered camera motion requires the browser workflow in the skill. Source changes to this package do not automatically update the private account release.

## Focused inspection workflows

Start with the skill’s [UI inspection](skills/f1-dev-tools/references/ui-inspection.md), [profiling and debugging](skills/f1-dev-tools/references/profiling.md), and [garage/parts](skills/f1-dev-tools/references/garage-parts.md) references. Discover current `tools/list` schemas and catalog IDs before execution; package updates do not upgrade checkout capabilities. Browser-owning operations share the repository lock and session lifecycle; long operations use bounded start/status/cancel jobs. Installation and CLI tests do not prove attached host tools or hardware GPU performance.

The repository source is a skills-only package and intentionally retains its own author, prompt, capabilities and newer diagnosis/asset/storage helpers. ## Variants: the Codex account package

Bryce's private ChatGPT/Codex account package is built from this base plus the overlay in
[`variants/codex/`](variants/codex/README.md) (D-074). It is never a fork. Run `node tools/agent/build-f1-dev-tools.mjs` to write it to
`artifacts/plugins/f1-dev-tools-codex/`, or `--check` to verify it without keeping it. The build copies this base, then the
overlay. The overlay may replace only `plugin.json`, `README.md` and `skills/f1-dev-tools/SKILL.md`; it adds the Codex-only
references, role skills, bridge and readiness scripts. A shared reference or helper changes here, once, for both packages.
`tests/unit/f1-dev-tools-codex.test.mjs` fails on a fork, a drifted manifest, a dead link or an email in a manifest.
An edit made in Codex's installed copy (Codex bumps the version per edit) comes back with `--pull`; see the
[overlay README](variants/codex/README.md#editing-the-installed-plugin-in-codex).

What differs on Codex (0.175):

- `.codex-plugin/plugin.json` is derived from the overlay's `plugin.json`, so the two cannot drift. `.app.json` binds the
  F1 Cloud MCP app for a marketplace or Legacy-format install; a locally installed Agent Plugin ignores it.
- A skill is manual only through `agents/openai.yaml` (`policy.allow_implicit_invocation: false`). Codex ignores
  `disable-model-invocation`. The overlay's `f1-orchestrator` and `f1-pr-steward` are manual only, and so are the
  repository's `ship` and `challenge` skills; the test keeps the two hosts' settings in step.
- Never put a `.claude-plugin/`, `.codex-plugin/` or `.cursor-plugin/` manifest above shared skills: Codex would
  prefix every skill under it with the plugin name.

Neither a source change nor a build publishes the account release; Bryce uploads the built directory.

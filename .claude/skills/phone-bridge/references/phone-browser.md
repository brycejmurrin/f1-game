# Phone browser

The user has a phone and no computer. Grok, on their phone, is the MCP client: its custom connector calls this
checkout's `tools/mcp/browser-http.mjs` through a tunnel. You never call those tools; you keep the server and tunnel up
and hand over the URL. Do not tell them to install anything or run a command. The connector uses software GL and the standard iPhone 15 preset in
`tests/data/phone-windows.json`. Full-screen capture uses 852×393 CSS px in landscape or 393×852 in portrait at 3×.
For the live build use `deploy-research`; for a UI audit use survey-ui-matrix / ui-menu-a11y.

## First, which route

- PLAY or MEASURE the live game: not this file ([SKILL.md](../SKILL.md) routes both).
- They want to SEE this working tree driven for them: this file, and it needs a Grok custom connector.
- Up front: in a proxied Claude cloud container the tunnel CANNOT start (the download's Node `fetch` ignores the
  proxy, and cloudflared needs direct egress to Cloudflare's edge — [`phone-browser-failures.md`](phone-browser-failures.md)). There, offer the live
  URL instead of trying.

## Already connected

The connector's tools (`browser_open`, `browser_eval`, `browser_shot`, `browser_status`; schemas: `TOOLS` in
`tools/mcp/browser-http.mjs`) are Grok's, not in your tool list, and never added to it. If the user says it works,
there is nothing to do: Grok calls `browser_open` (optional `orientation`, no URL argument: it serves THIS working
tree). To check the address still answers without starting anything: `node tools/mcp/browser-http-up.mjs --status`
(the recorded state and whether each end answers). A subagent cannot run it: `.claude/hooks/bash-guard.py` treats
every `browser-http-up.mjs` call except `--stop` and `--help` as a launch, so `--status` is the parent's. The server exits after 30 minutes with no authenticated request
(`--idle-min`), so a connector idle that long needs the start below.

## Start it, or it stopped answering

From the game repo (the bare script starts a server; use it only to start one):

```bash
node tools/mcp/browser-http-up.mjs
```

It prints two lines: `phone-browser <reuse|new> https://…/mcp` and `phone-browser header: Authorization: Bearer <token>`.

- `reuse`: the connector they already added still works. Say nothing about a new address.
- `new`: the server restarted, so the public host AND the token changed. Give them both lines and tell them to open
  their Grok connectors page (grok.com/connectors), edit the custom connector, paste the URL, and set the
  Authorization header to `Bearer <token>`. That is the only step they do.
- A connector that cannot send headers: re-run with `--allow-query-token`; a third line prints the `…/mcp?token=…` URL
  to paste instead.

The script throws, takes long, or a URL needs checking (`browser_status`, `orientation`): [`phone-browser-failures.md`](phone-browser-failures.md).

## The token is a credential

The header line (and the `?token=` URL, when printed) lets whoever holds it run `browser_eval` (arbitrary
`page.evaluate`) in a page that can reach this container's 127.0.0.1 services (apex-tools :3713 among them). A
`?token=` URL also lands in tunnel and proxy logs, so prefer the header. Give it to the user only; never paste it into
a PR body, commit, doc, issue comment or a shared transcript. No hook scans for it: keeping it out of shared text is on you.
To rotate it: `node tools/mcp/browser-http-up.mjs --stop` (stops the recorded server and tunnel and forgets
the token — the running server keeps its old token, and the old tunnel URL keeps answering, until both are stopped),
then re-run it and give them the `new` lines. Deleting `state.json` alone rotates nothing.

## When done

`node tools/mcp/browser-http-up.mjs --stop`. Until then (or its 30-minute idle exit) the server keeps headless Chromium
alive, detached, and the next browser tool breaks one browser at a time (AGENTS.md rule 5).

## Grok Bot box Chrome

"Graphics reset" or "Graphics unavailable" in the Grok Bot box's `box-chrome` (SwiftShader) → **renderer-debug**
[`references/backend-triage.md`](../../renderer-debug/references/backend-triage.md) §Grok Bot box Chrome.

## Do not

- Add this server to `.mcp.json`. Keep the checkout's configured catalog; phone-browser stays a separate bridge.
- Run it beside another browser (Playwright, chrome-devtools, playwright-official `browser_*`, `apex_*` browser
  tools) — one browser at a time — or from a subagent (AGENTS.md rules 5 and 10). `bash-guard.sh` refuses
  `browser-http-up.mjs` (all but `--stop`) in a subagent, and there its `launchChromium` throws under `APEX_SUBAGENT`;
  nothing catches a direct `node tools/mcp/browser-http.mjs` or a run beside another browser, so that rule is yours to keep.
- Hand them a localhost address. The phone cannot open it.

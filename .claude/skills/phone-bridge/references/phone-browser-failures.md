# When browser-http-up.mjs fails or the address looks dead

- It throws one of: "fetch failed" or "could not download cloudflared" (the download), "browser mcp did not come up"
  (the :3001 server; its log is `scratch/browser-http/server.log`), "tunnel did not come up" (the tunnel log, `LOG`
  in `tools/mcp/browser-http-up.mjs`, under `scratch/browser-http/`), "public mcp did not come up" (a tunnel host
  was printed but its `/healthz` never answered), or "a server is live on :3001 with no recorded token" (state was
  deleted under a running server: stop it by its listed PID, AGENTS.md rule 6). Read the matching log, retry once.
- In a proxied Claude cloud container both network steps fail by design, not by chance: Node's `fetch` ignores
  `HTTPS_PROXY` unless `NODE_USE_ENV_PROXY=1` (so the download throws "fetch failed"), and `cloudflared` needs
  direct egress to Cloudflare's edge (port 7844, QUIC/HTTP2), which the session proxy does not carry.
  Do not retry there: say plainly the tunnel cannot start from this container, and
  offer the live URL ([phone-browser.md](phone-browser.md) §First, which route).
- A run that failed after starting the server leaves it detached: `node tools/mcp/browser-http-up.mjs --stop` stops
  whatever the state file recorded; an unrecorded one is stopped by its listed PID.
- A fresh container has no saved state, so `new` is the expected result there; `reuse` only follows a run in the
  same checkout. Each stage polls with a bounded wait (`waitFor` in `browser-http-up.mjs`); it leaves the tunnel and server detached.
- Token rotation and teardown: [phone-browser.md](phone-browser.md#the-token-is-a-credential) §The token is a credential.
- After they re-paste it, a re-run printing `reuse` proves the public address answers; asking Grok to call
  `browser_status` proves the connector itself does (you cannot call it).
- The page is an emulated phone on software GL, not the user's GPU: no evidence about their real rendering.

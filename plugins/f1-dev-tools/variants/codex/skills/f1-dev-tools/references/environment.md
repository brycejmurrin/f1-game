# F1 Cloud MCP 1.19 recovery

Discover the tool exposed by the current host and call `apex_status` first. A
working hosted response needs no local setup. Record its reported gateway
version and occupancy. The local checkout's version and SHA identify local
evidence. Use independent build identity for the hosted gateway. If status asks
you to wait because of load, defer hosted browser work.

## Check the attached executor

If the requested capability needs a local route, read the Cloud Environment
Runtime guidance and check the selected instance. Resolve the intended
`brycejmurrin/f1-game` checkout and read its AGENTS.md. For the prepared
executor, begin at `/workspace/f1-game` and verify the checkout's identity.
Run these from that checkout when diagnosing its existing private service:

```sh
node tools/env/chat-mcp-service.mjs status
node tools/env/chat-mcp-service.mjs doctor
```

`status` reads the PID-validated supervisor record for that checkout. A
`running: false` result exits 1 and means this checkout has no running
supervisor recorded by this manager. A hosted PID or a credential binding by
itself cannot establish ownership. `doctor` checks local prerequisites and
credential-reference presence. Use the selected environment's configured
bindings without printing the profile, executable binding, credentials or
process environment.

For project CLI readiness, use `bash tools/env/ensure-mcp-ready.sh --strict`
when the selected checkout supports it. Inspect any blocked optional
capability in its report before claiming coverage. For a local tool fallback,
use `bash tools/mcp/apex-tools-mcp.sh call apex_status '{}'` from the verified
checkout. The checker `node tools/mcp/check-chat-contract.mjs` starts a
disposable protocol client. Give it a file containing the actually exposed
host tool names when comparing catalogs. Use a live hosted call to verify
attachment independently.

## Hosted readiness

Start with `apex_help` for the preferred workflow routes and call `apex_status`
through the attached App. Use the [repository's hosted MCP checks](https://github.com/brycejmurrin/f1-game/blob/claude/f1-game-project-26h3ng/docs/AGENT-SURFACE.md#per-vendor)
for Cloud version, App catalog, both worker SHAs, browser occupancy, and named
harness accounts. Pass the names observed in the current chat to
`f1_gateway_contract`. If a route or schema exists on the gateway and is stale
in the App, refresh the existing App connection in ChatGPT Settings → Apps →
F1 Cloud MCP 1.19 and repeat a read-only check in a fresh chat.

For Lightsail, identify the gateway and capture worker separately. Verify
each host key and authorized SSH identity before using the existing
service supervisor. Record the deployed SHA and any pilot changes before
selecting a deployment revision. Wait for browser jobs to finish and keep
the App and tunnel identities throughout the change. Use the Cloud
Environment VPN settings for tailnet access. Enter credentials only in
managed settings or the existing secret store.

## Verify a software-rendered capture

Check the browser lock, suite, and load before launching. For one frame,
use a typed `capture_shot` job at 640×360 with WebGL2 and SwiftShader.
Verify the actual renderer, returned PNG, and terminal cleanup. For a
gallery, dry-run `apex_shot_survey` and inspect the current schema for
`backend`. When advertised, request `backend:"webgl2"` with
`gl:"swiftshader"` and `profile:"preview"`. Confirm the number of
planned cells and inspect `findings.json` for captured, failed, and
unattempted cells. After a lost track session, retain successful cells and
resume with consistent settings once a new browser can be opened.

## Hosted initialization recovery

Classify the failure first. For a missing tool, recheck discovery and the
schema, then use the documented local capability if available. For 401 or 403,
record the authorization blocker and stop retries. For a browser-only failure,
the browser owner releases only its owned route and checks occupancy before
switching. Browser localhost is scoped to the browser's executor.

For `Session terminated` or HTTP 409 `mcp_initialization_required`, use the
existing connection and confirm that the intended executor owns the same
gateway and tunnel before any lifecycle action.

1. Run the checkout service status and doctor. If ownership is unknown or
   another executor serves the connection, stop the lifecycle attempt. Keep
   the exact hosted error and use the supported checkout fallback.
2. If the verified owner has a healthy supervisor, inspect only bounded
   initialization fields on the existing loopback operator surface when the
   installed tunnel client exposes it. The supervisor records its health
   locator in `artifacts/run/chat-mcp/health.url`. Verify the locator is local
   and belongs to that supervisor before using it. A healthy transport or an
   accepted initialize response alone does not verify the notification or an
   actual hosted tool call. When the initial handshake is missing, the host
   must initialize the child through its existing connection.
3. On the verified owner of the existing stopped service, use
   `node tools/env/chat-mcp-service.mjs start` once with its existing runtime
   bindings, after local prerequisites pass. Use
   `node tools/env/chat-mcp-service.mjs restart` only for a confirmed owned
   supervisor when a diagnosed launcher or service fault requires it. The
   supervisor uses the supported command override and initialized-notification
   option. That option supplies the notification after a forwarded successful
   initialize. Preserve the existing App, tunnel and credential bindings.
4. A `starting` result is pending. Observe the same runner through terminal
   readiness or failure. If the deadline expires with work still pending,
   retain that verdict and runner identity. After readiness, make one fresh
   harmless hosted call. If it still fails, keep its exact error and report
   the hosted route separately from the local fallback.

Package checks, account updates, local readiness, hosted attachment and live
browser verification each have their own evidence. Use the existing plugin
update route for package changes and the Cloud Environment workflow for
changes to the published executor.

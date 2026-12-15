# F1 Cloud MCP 1.19 recovery

Discover and call the host's `apex_status` first. Record gateway version and occupancy. Defer hosted browser work on a load warning. Working hosted reads need no local setup. Verify hosted build identity independently of local checkout version and SHA.

## Check the attached executor

For local work read Cloud Environment Runtime guidance and check the instance. Resolve the requested `brycejmurrin/f1-game` checkout (prepared executor path `/workspace/f1-game`), verify identity and read AGENTS.md. Diagnose its private service from that root.

```sh
node tools/env/chat-mcp-service.mjs status
node tools/env/chat-mcp-service.mjs doctor
```

`status` checks the checkout's PID-validated supervisor record. `running: false` (exit 1) means this manager records no running supervisor here. Hosted PID or credential binding alone cannot establish ownership. `doctor` checks local prerequisites and credential references. Use configured bindings without printing profiles, executable binding, credentials or process environment.

Where supported, run `bash tools/env/ensure-mcp-ready.sh --strict`. Inspect blocked optional capabilities before claiming coverage. Local fallback is `bash tools/mcp/apex-tools-mcp.sh call apex_status '{}'`. Give disposable protocol client `node tools/mcp/check-chat-contract.mjs` a file of actual host tool names for catalog comparison. Verify attachment separately with a live hosted call.

## Hosted readiness

Consult `apex_help` for preferred routes. Call `apex_status` via the attached App. Follow [repository's hosted MCP checks](https://github.com/brycejmurrin/f1-game/blob/claude/f1-game-project-26h3ng/docs/AGENT-SURFACE.md#per-vendor) for Cloud version, App catalog, both worker SHAs, occupancy and named accounts. Pass current chat tool names to `f1_gateway_contract`. If the App lacks a current gateway route or schema, refresh the existing connection in ChatGPT Settings → Apps → F1 Cloud MCP 1.19 and repeat a read-only check in a fresh chat.

On Lightsail identify gateway and capture worker separately. Verify each host key and authorized SSH identity before using existing supervisors. Record deployed SHA and pilot changes before selecting a deployment revision. Wait for browser jobs to finish. Preserve App and tunnel identities. Use Cloud Environment VPN settings for tailnet access and only managed settings or the existing secret store for credentials.

## Verify a software-rendered capture

Check browser lock, suite and load. For one frame use typed `capture_shot` at 640×360 with WebGL2 and SwiftShader. Verify actual renderer, PNG and terminal cleanup.

For galleries check `apex_help` and use `apex_capture` with `mode:"track_survey"`, `dryRun:true`. Use `apex_shot_survey` only if exposed. Check `backend`. Where advertised request `backend:"webgl2"`, `gl:"swiftshader"` and `profile:"preview"`. Reconcile planned cell count against captured, failed and unattempted cells in `findings.json`. After losing a track session, keep successes and resume with identical settings when a new browser is available.

## Hosted initialization recovery

- For missing tools recheck discovery/schema then use documented local capability if available.
- On 401/403 record authorization blocker and stop retries.
- For browser failures the owner releases only its own route and verifies occupancy before switching. Localhost belongs to that browser executor.

For `Session terminated` or HTTP 409 `mcp_initialization_required` preserve the existing connection.

1. Run checkout service status and doctor. Confirm this executor owns both gateway and tunnel before lifecycle changes. If uncertain or served elsewhere, stop lifecycle work, retain the exact hosted error and use supported checkout fallback.
2. For a healthy owned supervisor verify its `artifacts/run/chat-mcp/health.url` locator is local and belongs to it. If exposed by the installed tunnel client, inspect only bounded initialization fields on its existing loopback operator surface. Healthy transport and accepted initialize alone cannot verify notification or hosted calls. For a missing initial handshake the host must initialize the child via the existing connection.
3. For a stopped owned service, after local prerequisites pass run `node tools/env/chat-mcp-service.mjs start` once. Use `node tools/env/chat-mcp-service.mjs restart` only for diagnosed launcher/service faults on a verified owned supervisor. Preserve runtime, App, tunnel and credential bindings. The supervisor's supported command override and initialized-notification option supply the notification after forwarded initialize succeeds.
4. `starting` means pending. Observe the same runner until ready or failed. Preserve pending verdict and ID on timeout. After readiness make one fresh harmless hosted call. If it fails report exact error separately from local fallback.

Verify package, account update, local readiness, hosted attachment and live rendering independently. Use the existing plugin update route for package changes and Cloud Environment workflow for published executor changes.

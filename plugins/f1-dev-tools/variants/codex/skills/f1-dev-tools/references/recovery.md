# Recover a failed F1 MCP call

For discovery or call failures retain tool name, exact error, scope, known source and browser/runner owner. Classify first. Try one bounded recovery per unchanged route and prerequisite state.

| Failure | Response |
|---|---|
| Missing tool or schema rejection | Discover host names and schema. Correct input once if schema gives a fix. For absent tools use documented local CLI from verified checkout or report blocked if no executor. |
| Missing browser executable or launch prerequisites while Apex/LSP reads work | Parent records startup error, releases only its own mode and checks occupancy. Verify executable, checkout and dependencies before documented local browser fallback. Retry hosted launch only after relevant prerequisites change. |
| Session terminated or HTTP 409 requiring MCP initialization | Check Cloud status and follow [documented lifecycle procedure](environment.md#hosted-initialization-recovery). Parent runs checkout service `status` and `doctor`, checks initialization evidence and verifies executor ownership of gateway and tunnel. A hosted PID alone is insufficient. Start an existing stopped service only on its verified owner with current runtime bindings. Follow the same runner to completion, then make one harmless fresh hosted call. For unknown ownership or stale hosted status use documented fallback and report hosted route blocked. |
| 401, 403, missing binding or unavailable provider auth | Inspect safe status/capability fields. Stop affected retries until access changes. Leave credentials and identity settings untouched. |
| Browser busy or runner pending | Keep owner/runner ID. Observe existing work. Deadline leaves result unresolved. Parent may release its own gateway mode after confirming terminal result, cleanup and free lock. If switching remains refused after browser close, use gateway browser release before one new-mode attempt. |
| `Connection timed out`, `MCP request timed out` or 429 | Retry the same hosted route at most once in this task. If it fails again, use `bash tools/mcp/apex-tools-mcp.sh call` or `tools/mcp/lsp-mcp.sh` for the rest of the task and report the hosted route blocked. |
| Other errors | Check bounded native error or saved output. Identify changed prerequisite or corrected input before retry. Report unavailable routes. |

Continue independent authorized work. Use [readiness](readiness.md) for source-bound preflight and receipts. Errors grant no authority to install dependencies, change trust or credentials, rebuild servers, restart shared services or replace connections.

Children may discover tools and perform assigned browser-free reads. Send parent exact error, route, source, observed ownership and suggested safe browser/tunnel step. Parent alone handles those recoveries. Report hosted recovery, local fallback and rendered acceptance separately.

#!/usr/bin/env node
// @doc Opt-in stdio JavaScript debugger MCP: attach, breakpoints, step, scopes; no browser launch.
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { DebugSession } from "./js-debugger-session.mjs";
import { nodeTest } from "./js-debugger-node.mjs";
import { DEBUGGER_RESULT_BYTES } from "./js-debugger-workflow.mjs";
import { recoveryDigest } from "./js-debugger-evidence.mjs";
import { isMain } from "../lib/is-main.mjs";
import { handleStdioRpc, rpcError } from "./mcp-stdio-host.mjs";

const str = (description, maxLength = 4000) => ({ type: "string", minLength: 1, maxLength, description });
const integer = (description, minimum = 1, maximum = 1000000) => ({ type: "integer", minimum, maximum, description });
const endpoint = str("Loopback Chrome debugging origin, e.g. http://127.0.0.1:9222");
const token = str("Current pause.token from debugger_state; invalid after resume, step, reload or detach");
const expression = str("JavaScript expression", 16000);
const recoveryKey = { type: "string", minLength: 64, maxLength: 64, pattern: "^[a-f0-9]{64}$",
  description: "A caller-generated secret of 32 random bytes encoded as lowercase hexadecimal. Supply the same key when clearing and when recovering receipts after restart." };
// destructiveHint where the call can lose page state or run page JavaScript: detach (drops owned
// breakpoints, resumes), control (cancel terminates a running script), evaluate/run (JS can mutate the page),
// breakpoint (its condition is JavaScript evaluated in the frame on every hit), logpoint (its expression is
// evaluated in the frame on every hit) and instances (evaluates the constructor expression).
// Removing a breakpoint and exception-pause configuration only change debugger state.
const DESTRUCTIVE = new Set(["debugger_detach", "debugger_control", "debugger_evaluate", "debugger_run", "debugger_break", "debugger_collect", "debugger_collect_cancel", "debugger_node_test", "debugger_profile",
  "debugger_breakpoint", "debugger_logpoint", "debugger_instances"]);
// Breakpoint/logpoint URL guidance: the shell tags scripts ?v=dev and deferred loads use other ?v= values, so a
// URL WITH a query matches only that exact load; a query-less URL or a bare repo path matches any ?v=.
const SCRIPT_URL = "Script URL WITHOUT the ?v= query (matches the script under any query), or a bare repo path such as js/agent/apex.js (matched by path suffix). A URL that includes a query matches only that exact query; on a Node target a repo path";
const obj = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const arr = (items, maxItems, description) => ({ type: "array", items, maxItems, description });
const location = { url: str(SCRIPT_URL, 1000),
  line: integer("ONE-based line"), column: integer("ONE-based column") };
const IDEMPOTENT = new Set(["debugger_detach", "debugger_breakpoint", "debugger_remove_breakpoint", "debugger_exceptions", "debugger_collect_cancel"]);
const COLLECTION_CONTROLS = new Set(["debugger_control", "debugger_evaluate", "debugger_properties"]);
const def = (name, description, properties = {}, required = [], readOnlyHint = false, { requiredAnyOf } = {}) => ({ name, description,
  inputSchema: { type: "object", properties, required, additionalProperties: false },
  ...(requiredAnyOf ? { requiredAnyOf } : {}),
  annotations: { readOnlyHint, ...(readOnlyHint ? {} : { destructiveHint: DESTRUCTIVE.has(name), idempotentHint: IDEMPOTENT.has(name) }), openWorldHint: true } });
export const TOOLS = [
  def("debugger_targets", "List targets at a local Chrome (--remote-debugging-port) or Node inspector (node --inspect-brk=PORT, incl. a node --test child) endpoint. Default: pages and node targets; targetType service_worker|worker|node|all. No browser is launched; endpoint defaults to the shared debug-chrome.mjs browser when it runs.", { endpoint, targetType: { type: "string", enum: ["page", "service_worker", "worker", "node", "all"] } }, [], true),
  def("debugger_attach", "Attach a target by id: a local page, worker, service worker or Node process. One session at a time. A Node --inspect-brk process is released and stops at Break on start (set breakpoints, then resume). Warns when another client already holds the target. endpoint may be omitted (last used, else the shared debug-chrome.mjs browser).", { endpoint, targetId: str("Target id from debugger_targets") }, ["targetId"]),
  def("debugger_detach", "Remove owned breakpoints, reset exception pauses, resume, disable and detach. Reports cleanup failures; never closes the browser."),
  def("debugger_state", "Read current pause/stack/scopes and operation results. By default only the latest operation includes its full result. Pass operationId to read another retained result. Reports `detached: target gone` after a lost target and `pageUnresponsive` when a long run blocks the page. An acknowledgment is not a pause verdict. Use evidenceOnly to recover saved logpoint clear receipts without contacting the target.",
    { operationId: integer("ID of a retained operation from debugger_run or debugger_state", 1, Number.MAX_SAFE_INTEGER),
      evidenceOnly: { type: "boolean", description: "Show up to eight recent oversized logpoint clear receipts. Survives detach. Pass a recoveryKey to read its receipts across a debugger restart. Use without operationId." },
      probe: { type: "boolean", description: "Default true. False returns local state without checking target responsiveness through CDP." },
      includeAsyncStack: { type: "boolean", description: "Include bounded inline async ancestry for the current pause when CDP provided it." },
      recoveryKey }, [], true),
  def("debugger_wait", "Wait for a retained operation on the current attachment. Returns the operation when settled or wait-expired. Use until:pause to also return an observed pause token. Detach or target loss ends the wait. Waiting does not resume or cancel execution.",
    { operationId: integer("A retained operation ID from debugger_run or debugger_state", 1, Number.MAX_SAFE_INTEGER),
      until: { type: "string", enum: ["settled", "pause"], description: "Default settled. pause also returns if the operation pauses before settling." },
      timeoutMs: integer("Wait deadline in ms (default 5000, max 10000, 0 checks immediately). Separate from the operation's execution deadline.", 0, 10000) }, ["operationId"], true),
  def("debugger_incident", "Save the latest exception-log entry, current Apex state and a JPEG of the attached local page under scratch/debug-incidents. Call after an exception while the page is running. The observations are later than the failing frame. Never launches a browser.",
    { includeRepro: { type: "boolean", description: "Save a bounded race scene seed and provide the Explorer replay command when the attached game has one." } }, [], false),
  def("debugger_scripts", "List parsed scripts (named URLs first, default 50, `limit` up to 200; reports total/truncated). Anonymous/eval scripts hidden unless includeAnonymous. Filter = URL substring, or regex with regex:true.",
    { filter: { type: "string", maxLength: 1000 }, regex: { type: "boolean" }, includeAnonymous: { type: "boolean" }, limit: { type: "integer", minimum: 1, maximum: 200, description: "Rows to return (default 50)" } }, [], true),
  def("debugger_source", "Read a bounded script source excerpt. Pass scriptId or url. Lines and columns in this MCP are ONE-based.",
    { scriptId: str("Script id from debugger_scripts or a stack frame (or pass url)"), url: str("Exact script URL including query and fragment, or a repo-relative path that matches one distinct URL. Returns the resolved URL and its newest scriptId.", 1000),
      startLine: integer("First line"), endLine: integer("Last line (alternative to count)"), count: integer("Line count, max 200", 1, 200) }, [], true,
    { requiredAnyOf: [{ required: ["scriptId"] }, { required: ["url"] }] }),
  def("debugger_breakpoint", "Set a URL breakpoint, optionally conditional. ONE-based line/column; URL breakpoints survive reload. Pass the URL without its ?v= query (or a bare repo path) so a reload with a different ?v= still binds. Conditions execute page JavaScript on every hit. Setting the same location again replaces it. Empty locations + warning = wrong URL or script not parsed.",
    { url: str(SCRIPT_URL, 1000), line: integer("Source line"), column: integer("Source column"), condition: { type: "string", maxLength: 4000, description: "JavaScript evaluated in the frame on every hit; pauses when truthy" } }, ["url", "line"]),
  def("debugger_remove_breakpoint", "Remove a breakpoint created by this debugger session.", { id: str("Breakpoint id") }, ["id"]),
  def("debugger_control", "Pause on the next JS statement, resume, step over/into/out, or request cancellation of current execution. An acknowledged cancel request adds cancelRequested on tracked operations; read debugger_state for the evaluation outcome. Node target (#8554): cancel cannot stop a debugger_run that is still executing (Node dispatches no inspector command until it returns, so cancel times out and the run completes), and cancelling JS the program started (a timer, I/O) ends the whole Node process; page targets cancel both. Steps and pause wait up to waitMs (default 1500) for the new pause token. A step may finish without pausing. Resume is immediate unless waitMs is passed: then it waits up to waitMs for the next pause (breakpoint, exception or debugger statement) and returns that pause token, or paused:false with a note when nothing pauses in time.",
    { action: { type: "string", enum: ["pause", "resume", "over", "into", "out", "cancel"] }, pauseToken: token, waitMs: integer("Wait for the next pause after a step/pause (default 1500; 0 = do not wait). On resume, omit to return immediately; pass a positive value to wait for the next pause.", 0, 10000) }, ["action"]),
  def("debugger_exceptions", "Configure pause-on-exceptions for this session: none, uncaught or all.", { state: { type: "string", enum: ["none", "uncaught", "all"] } }, ["state"]),
  def("debugger_evaluate", "Evaluate in a paused stack frame (frame = zero-based index). Side effects rejected by default (V8 also refuses localStorage reads: retry with allowSideEffects:true). Exceptions are tool errors.",
    { pauseToken: token, frame: integer("Zero-based frame index (first 10 frames retained)", 0, 9), expression, allowSideEffects: { type: "boolean" } }, ["pauseToken", "expression"]),
  def("debugger_properties", "Read own property descriptors without invoking getters. Object must belong to the current pause. snapshot:true captures bounded descriptors for paging with snapshotId. Resume, detach and evaluation invalidate snapshots.",
    { pauseToken: token, objectId: str("Scope/evaluation/property objectId"), offset: integer("Property offset", 0), limit: integer("Page size", 1, 100),
      snapshot: { type: "boolean", description: "Retain the descriptors if they fit the snapshot limits. Oversized objects return a live page with snapshotUnavailable." },
      snapshotId: str("Snapshot ID from an earlier property page for this pause and object", 36) }, ["pauseToken", "objectId"], true),
  def("debugger_logpoint", "Non-pausing breakpoint: records `expression` (page JavaScript evaluated in the frame) on each hit into a bounded page-side ring. For hot loops (NaN tracing). Read with debugger_logpoint_read.",
    { url: str(SCRIPT_URL, 1000), line: integer("Source line"), column: integer("Source column"), expression: str("Expression to record, e.g. `speed`", 1000),
      maxHits: integer("Ring size (default 100)", 1, 300), maxChars: integer("Max chars per value (default 200)", 10, 500) }, ["url", "line", "expression"]),
  def("debugger_logpoint_read", "Read (and optionally clear) logpoint hits: total hit count plus the newest `limit` retained values. Page must be running. A clear retains oversized snapshots for output_read and preserves hits recorded after the snapshot. Recover a lost receipt with debugger_state {evidenceOnly:true}.",
    { id: str("Logpoint id (default: all)", 20), clear: { type: "boolean" }, limit: integer("Newest values per logpoint (default 50)", 1, 300), recoveryKey }, [], false),
  def("debugger_exception_log", "Record caught or uncaught exceptions and auto-resume. See debugger_state if resume fails. Actions start|read|clear|stop. Oversized entries are saved for output_read before clear or stop discards them.",
    { action: { type: "string", enum: ["start", "read", "clear", "stop"] }, state: { type: "string", enum: ["all", "uncaught"] }, max: integer("Retained entries (default 100)", 1, 300) }, ["action"]),
  def("debugger_listeners", "Count event listeners by type on window, document or a CSS selector (first match) via DOMDebugger.getEventListeners. For leak hunts across restarts.",
    { target: str("window | document | CSS selector (default window)", 500), detail: integer("Also list the first N listeners with script:line (default 0)", 0, 100) }, [], true),
  def("debugger_instances", "Count live objects for a constructor/prototype expression (Runtime.queryObjects; GCs first). Includes subclass instances. For AudioNode/Mesh leak counts. Page must be running.",
    { expression: str("Constructor or prototype expression, e.g. AudioNode", 1000) }, ["expression"]),
  def("debugger_break", "WORKFLOW, one call: set breakpoints, optionally run a trigger expression, wait for the first pause and return its cause, stack and the locals of the top frames (values, not handles). Without a trigger on a paused target (e.g. Node's Break on start) it resumes and runs to the next pause. Leaves the target paused with `token` for debugger_evaluate, unless resume:true (then it also removes these breakpoints). Attached target required (page or Node).",
    { breakpoints: arr(obj({ ...location, condition: { type: "string", maxLength: 4000 } }, ["url", "line"]), 10, "Breakpoints to set first (may be empty to wait on existing ones)"),
      trigger: str("Expression run (debugger_run semantics) after the breakpoints are set", 16000), awaitPromise: { type: "boolean" },
      stopOnTriggerComplete: { type: "boolean", description: "Return if the trigger settles before a pause (default false, so delayed pauses can still be caught). Use awaitPromise:true when the trigger returns a Promise." },
      timeoutMs: integer("Wait for the pause (default 10000)", 100, 30000), frames: integer("Frames whose locals are read (default 1)", 0, 3),
      executionTimeoutMs: integer("Trigger response deadline including time spent paused (default 600000). Check the operation's terminal state after resume before detaching.", 1000, 600000),
      maxLocals: integer("Variables per frame (default 40)", 1, 100), resume: { type: "boolean", description: "Resume after reading and remove these breakpoints" },
      keep: { type: "boolean", description: "Keep the breakpoints (default: keep unless resume). For temporary breakpoints, omit any already armed positions to preserve them." } }, ["breakpoints"]),
  def("debugger_collect", "WORKFLOW on a running page/Node target: set logpoints, run a trigger, wait, read hit counts plus recorded values, then remove the logpoints (keep:true leaves them). Large collections save their values for output_read. async:true returns a collectionId immediately.",
    { logpoints: arr(obj({ ...location, expression: str("Expression recorded per hit, e.g. `({speed, gear})`", 1000) }, ["url", "line", "expression"]), 10, "Logpoints"),
      trigger: str("Expression run after the logpoints are set; without one, collect for waitMs", 16000), awaitPromise: { type: "boolean", description: "Await a returned Promise (default true)" },
      waitMs: integer("Max wait for the trigger, or the collection window (default 2000)", 50, 30000), limit: integer("Newest values per logpoint (default 20)", 1, 100), keep: { type: "boolean" },
      async: { type: "boolean", description: "Return a collectionId immediately; read or wait with debugger_collect_status." } }, ["logpoints"]),
  def("debugger_collect_status", "Read an asynchronous collection, or wait for it to finish for up to 10 seconds. Reuse its collectionId for another status read. Reports the result and cleanup, including remaining owned probes or rings.",
    { collectionId: str("ID from debugger_collect {async:true}", 36), waitMs: integer("Wait for completion, 0 reads immediately (default 0)", 0, 10000) }, ["collectionId"], true),
  def("debugger_collect_cancel", "Request cancellation of a running collection and cleanup of its temporary probes. Use debugger_collect_status for the final cleanup receipt. The request does not terminate the trigger or resume the target.",
    { collectionId: str("ID from debugger_collect {async:true}", 36) }, ["collectionId"]),
  def("debugger_node_test", "WORKFLOW, no attach needed: run Node test files (repo paths) under the inspector, up to 8 in parallel, each on its own port. Pass file or files. Probes count hits and record `expression` values; a probe file matches vm-loaded copies under any filename (absolute, repo-relative, bare) and unnamed vm scripts by source; captureLocals pauses the first N hits to read locals and stack; exceptions are recorded, never left paused. runner:\"test\" uses the real node --test; children:true auto-attaches spawned Node processes. Returns per-file exit code, TAP pass/fail, failing test names and probe results.",
    { file: str("Test file, repo-relative", 1000), files: arr(str("Test file", 1000), 8, "Several test files (run in parallel)"),
      probes: arr(obj({ file: str("Source file (default: each run's test file)", 1000), line: integer("ONE-based line"), column: integer("ONE-based column"),
        expression: str("Value recorded per hit", 1000), condition: str("Only count hits where this is truthy", 1000), captureLocals: integer("Pause the first N hits PER vm CONTEXT to capture locals + stack (each context keeps its own counter; default 0)", 0, 5) }, ["line"]), 20, "Probes"),
      testNamePattern: str("Only tests whose name matches (--test-name-pattern)", 500), runner: { type: "string", enum: ["direct", "test"], description: "direct (default): node --inspect-brk <file>; test: node --test <file>, child auto-attached" },
      children: { type: "boolean", description: "Auto-attach Node child processes the test spawns (NODE_OPTIONS bootloader)" },
      vmPauseBudget: integer("Script executions pause-bound before falling back to scriptParsed binding (default 300)", 1, 100000),
      vmTopLevel: { type: "boolean", description: "Bind probes in unnamed vm scripts by pausing each script before it runs (default true in the entry process: one short pause per script execution; false = bind off scriptParsed, which can miss a call in the load's own tick)" }, exceptions: { type: "string", enum: ["none", "uncaught", "all"], description: "Exception records (default uncaught)" },
      maxValues: integer("Values kept per probe (default 20)", 1, 200), concurrency: integer("Parallel files (default 4)", 1, 8), timeoutMs: integer("Per-file kill deadline (default 120000)", 1000, 600000) }, [], false,
    { requiredAnyOf: [{ required: ["file"] }, { required: ["files"] }] }),
  def("debugger_run", "Execute potentially mutating JS while running. Returns immediately with operationId so a breakpoint cannot block resume. Read result via debugger_state. ALWAYS mutating: it has no allowSideEffects flag (only debugger_evaluate has one, default off). A new run abandons a pending/unknown one without cancelling its JS. A full runCapacity rejects new execution before dispatch.",
    { expression, awaitPromise: { type: "boolean", description: "Wait for a returned Promise in the background operation (default false)" },
      timeoutMs: integer("Response deadline in ms (default 600000). Past it the op is timedOut but still tracked and a late result is recorded", 1000, 600000) }, ["expression"]),
  def("debugger_profile", "Realtime CDP profiling on the attached local page (CPU Profiler, sampling HeapProfiler counting collected objects too, or rAF hitch windows). action start|stop|status|hitch; kind cpu|heap. Page must be running (resume first). stop returns a bounded summary (top files/fns + hitch windows) and optionally writes scratch/debug-profiles/*.cpuprofile. Does not measure GPU; software-GL stalls are not player conclusions. Prefer over chrome-devtools MCP when already attached here.",
    { action: { type: "string", enum: ["start", "stop", "status", "hitch"] },
      kind: { type: "string", enum: ["cpu", "heap"], description: "cpu (default) or heap sampling; ignored for hitch" },
      intervalUs: integer("CPU sampling interval µs (default 1000)", 100, 100000),
      durationMs: integer("hitch window length ms (default 2000)", 100, 30000),
      thresholdMs: integer("Hitch threshold ms for CPU timeDelta or rAF gap (default 50)", 8, 2000),
      top: integer("Summary rows (default 20)", 1, 50),
      maxWindows: integer("Max hitch windows (default 10)", 1, 50),
      save: { type: "boolean", description: "Write raw profile under scratch/debug-profiles (default true)" } }, ["action"]),
];

// T12: parameter names agents guess. Accepted as aliases only when the tool has the real one;
// any other unknown key is refused with the list of valid names.
const ALIASES = { frameIndex: "frame", frame_index: "frame", mode: "state", token: "pauseToken", scriptUrl: "url", target_id: "targetId" };
function branchRequired(args, properties, required) {
  for (const key of required) if (!Object.hasOwn(args, key)) throw Error(`Missing argument: ${key}${properties[key]?.description ? ` (${properties[key].description.slice(0, 80)})` : ""}`);
}
function validate(tool, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) throw Error("arguments must be an object");
  const { properties, required } = tool.inputSchema;
  const anyOf = tool.requiredAnyOf;
  for (const [alias, real] of Object.entries(ALIASES)) {
    if (Object.hasOwn(args, alias) && !properties[alias] && properties[real] && !Object.hasOwn(args, real)) { args[real] = args[alias]; delete args[alias]; }
  }
  if (anyOf?.length) {
    let mismatch;
    for (const branch of anyOf) {
      try { branchRequired(args, properties, branch.required || []); mismatch = undefined; break; }
      catch (error) { mismatch = error; }
    }
    if (mismatch) throw mismatch;
  } else branchRequired(args, properties, required);
  for (const [key, value] of Object.entries(args)) {
    const spec = properties[key];
    if (!spec) throw Error(key === "allowSideEffects" && tool.name === "debugger_run"
      ? "debugger_run is always mutating and takes no allowSideEffects; that flag exists only on debugger_evaluate (paused frames, default off)"
      : `Unknown argument: ${key}; valid arguments: ${Object.keys(properties).join(", ") || "(none)"}`);
    check(spec, value, key);
  }
}
function check(spec, value, key) {
  if (spec.type === "array") {
    if (!Array.isArray(value)) throw Error(`Invalid type for ${key}`);
    if (value.length > spec.maxItems) throw Error(`Too many items: ${key} (max ${spec.maxItems})`);
    return value.forEach((v, i) => check(spec.items, v, `${key}[${i}]`));
  }
  if (spec.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error(`Invalid type for ${key}`);
    for (const k of spec.required) if (!Object.hasOwn(value, k)) throw Error(`Missing argument: ${key}.${k}`);
    for (const [k, v] of Object.entries(value)) {
      if (!spec.properties[k]) throw Error(`Unknown argument: ${key}.${k}; valid: ${Object.keys(spec.properties).join(", ")}`);
      check(spec.properties[k], v, `${key}.${k}`);
    }
    return;
  }
  if (spec.type === "integer" ? !Number.isInteger(value) : typeof value !== spec.type) throw Error(`Invalid type for ${key}`);
  if (spec.enum && !spec.enum.includes(value)) throw Error(`Invalid ${key}; valid: ${spec.enum.join(", ")}`);
  if (spec.type === "integer" && (value < spec.minimum || value > spec.maximum)) throw Error(`Out of range: ${key}`);
  if (spec.type === "string" && (value.length < (spec.minLength || 0) || value.length > spec.maxLength)) throw Error(`Invalid length: ${key}`);
}
export function bindShutdownSignals(cleanup) {
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => {
    cleanup().catch(error => {
      process.stderr.write(`${String(error?.message || error).slice(0, 2000)}\n`);
      process.exitCode = 1;
    }).finally(() => process.exit(process.exitCode || 0));
  });
}
export { validate };
// #8554 Node-target gaps, handled at the tool layer (re-tested live 2026-12-08, Node 22; a page target
// cancels a debugger_run busy loop, smoke T10). Node dispatches no inspector command while a
// Runtime.evaluate it is serving (a debugger_run) still executes, so cancel and pause time out behind
// it and the run completes. JS the program started itself (timer, I/O) is interrupted at once: pause
// breaks in it, but cancel (terminateExecution) ends the whole Node process, not just that loop.
// A new pause that follows this call's own pause request is attributed to it, not to an unknown client.
const NODE_BUSY = "Node target: Node dispatches no inspector command while a debugger_run expression is still executing, so it cannot be cancelled or paused until it returns; wait for the operation (debugger_wait). JS the program started itself (timer, I/O) can be paused at once, but cancelling it ends the whole Node process. For long work, start it with setTimeout(...) inside debugger_run and stop it with pause, or chunk it.";
async function control(session, a) {
  const before = session.pause?.token;
  let st;
  const waitMs = a.action === "resume"
    ? (Object.hasOwn(a, "waitMs") ? a.waitMs : undefined)
    : (a.waitMs ?? 1500);
  try { st = await session.control(a.action, a.pauseToken, waitMs); }
  catch (e) {
    if (session.target?.type === "node" && ["cancel", "pause"].includes(a.action) && /timed out/.test(e.message)) throw Error(`${e.message}. ${NODE_BUSY}`);
    throw e;
  }
  const p = session.pause;
  if (a.action === "pause" && p && p.token !== before && p.reason === "other" && !p.hitBreakpoints?.length) p.cause = "pause request (this debugger_control call; inferred: a debugger statement reads the same)";
  return st;
}
// Window-only tools refuse a Node or worker target up front instead of failing inside its JavaScript
// (pages, iframes and webviews have a window).
function pageOnly(session, what) {
  const type = session.target?.type;
  if (["node", "worker", "service_worker", "shared_worker"].includes(type)) throw Error(`${what} needs a page target; the attached target is type ${type}`);
}
export async function callTool(session, name, args = {}) {
  try {
    const tool = TOOLS.find(t => t.name === name);
    if (!tool) throw Error(`Unknown tool: ${name}`);
    validate(tool, args);
    const a = args;
    if (name === "debugger_state" && a.evidenceOnly && a.operationId !== undefined) throw Error("evidenceOnly and operationId must be requested separately");
    const digest = a.recoveryKey === undefined ? undefined : recoveryDigest(a.recoveryKey);
    if (digest && !(a.evidenceOnly || a.clear)) throw Error("recoveryKey requires evidenceOnly:true or clear:true");
    const routes = {
      debugger_targets: () => session.listTargets(a.endpoint, a.targetType), debugger_attach: () => session.attach(a.endpoint, a.targetId),
      debugger_detach: () => session.detach(), debugger_state: () => a.evidenceOnly ? session.evidenceState(digest)
        : a.probe === false ? session.state(true, a.operationId, a.includeAsyncStack) : session.stateWithHealth(undefined, a.operationId, a.includeAsyncStack),
      debugger_wait: () => session.waitForOperation(a),
      debugger_incident: () => session.incident(a), debugger_scripts: () => session.scriptsList(a.filter, { regex: a.regex, includeAnonymous: a.includeAnonymous, limit: a.limit }),
      debugger_logpoint: () => session.setLogpoint(a), debugger_logpoint_read: () => session.readLogpoints({ id: a.id, clear: a.clear, limit: a.limit, recoveryDigest: digest }),
      debugger_exception_log: () => session.exceptionLogControl(a), debugger_listeners: () => (pageOnly(session, "debugger_listeners (window/document)"), session.listeners(a)), debugger_instances: () => session.instances(a),
      debugger_source: () => session.source(a.scriptId, a.startLine ?? 1, a.count ?? 40, { url: a.url, endLine: a.endLine }),
      debugger_breakpoint: () => session.setBreakpoint(a.url, a.line, a.column, a.condition),
      debugger_remove_breakpoint: () => session.removeBreakpoint(a.id), debugger_control: () => control(session, a),
      debugger_break: () => session.breakAndInspect(a), debugger_collect: () => a.async ? session.startCollection(a) : session.collect(a),
      debugger_collect_status: () => session.collectionStatus(a), debugger_collect_cancel: () => session.cancelCollection(a.collectionId),
      debugger_node_test: () => nodeTest(a),
      debugger_exceptions: () => session.exceptions(a.state), debugger_evaluate: () => session.evaluate(a.pauseToken, a.frame ?? 0, a.expression, a.allowSideEffects),
      debugger_properties: () => session.properties(a.pauseToken, a.objectId, a.offset ?? 0, a.limit ?? 30, { snapshot: a.snapshot, snapshotId: a.snapshotId }), debugger_run: () => session.runTool(a.expression, a.awaitPromise, a.timeoutMs),
      debugger_profile: () => (a.action === "hitch" && pageOnly(session, "hitch (requestAnimationFrame)"), session.profileControl(a)),
    };
    // detach never waits behind a stuck command: it is the recovery path (T13).
    // debugger_node_test owns its own processes and sockets, so it runs beside the attached session.
    const changesSession = !["debugger_targets", "debugger_state", "debugger_wait", "debugger_scripts", "debugger_detach", "debugger_node_test",
      "debugger_collect_status", "debugger_collect_cancel"].includes(name);
    if (changesSession && session.toolBusy) throw Error("Another debugger command is in progress; inspect state or retry after its response");
    if (changesSession && session.activeCollection && !(name === "debugger_attach" && !session.cdp) && !COLLECTION_CONTROLS.has(name)) {
      throw Error("An asynchronous collection is in progress; use debugger_collect_status or debugger_collect_cancel");
    }
    const owner = changesSession ? Symbol(name) : session.toolBusy;
    let body;
    if (changesSession) session.toolBusy = owner;
    try { body = await routes[name](); }
    finally {
      // A command can finish after a detach and reattach. Release only the gate it held or detached.
      if ((changesSession || name === "debugger_detach") && session.toolBusy === owner) session.toolBusy = false;
    }
    const serialized = JSON.stringify(body);
    if (Buffer.byteLength(serialized, "utf8") > DEBUGGER_RESULT_BYTES) throw Error("Result exceeds 128KB; narrow the request. The debugger action may already have completed.");
    const content = [{ type: "text", text: serialized }];
    if (name === "debugger_incident" && body.ok) {
      for (const [file, mimeType] of [[body.screenshot, "image/jpeg"], [body.report, "application/json"]])
        content.push({ type: "resource_link", uri: pathToFileURL(file).href, name: file.split("/").at(-1), mimeType });
    }
    return { content, structuredContent: body,
      isError: (body.ok === false && name !== "debugger_node_test") || !!body.cleanupErrors?.length || !!body.exceptionDetails };
  } catch (error) {
    const body = { ok: false, error: String(error.message || error).slice(0, 2000) };
    return { content: [{ type: "text", text: JSON.stringify(body) }], structuredContent: body, isError: true };
  }
}
export async function handleRpc(session, msg) {
  return handleStdioRpc(msg, {
    invalidRequest: "Invalid JSON-RPC request",
    invalidId: "Invalid request id",
    invalidParams: "params must be an object",
    methodNotFound: "Method not found",
    order: "notify-first",
    async respond({ method, params, result, error }) {
      if (method === "initialize") return result({ protocolVersion: "2025-06-18", capabilities: { tools: {} },
        serverInfo: { name: "js-debugger-mcp", version: "0.1.0" },
        instructions: "Local Chrome page debugger. ONE browser, parent-owned; attaches only, never launches. Use a dedicated debug profile. ONE-based source positions, ZERO-based frame index. Inspect pause.token after every control. debugger_run returns immediately; read operation status separately. debugger_profile start/stop/hitch for realtime CDP CPU/heap/rAF hitch on the attached page. Code evaluation can mutate the page. Detach before ending." });
      if (method === "ping") return result({});
      if (method === "tools/list") return result({ tools: TOOLS });
      if (method === "tools/call" && Object.hasOwn(params ?? {}, "arguments") &&
          (!params.arguments || typeof params.arguments !== "object" || Array.isArray(params.arguments))) return error(-32602, "tools/call arguments must be an object");
      if (method === "tools/call") return result(await callTool(session, params?.name, params?.arguments ?? {}));
    },
  });
}

export async function serve() {
  const session = new DebugSession(), work = new Set();
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let closing = false;
  const cleanup = async () => {
    if (closing) return; closing = true;
    const result = await session.detach();
    if (result.cleanupErrors?.length) {
      process.stderr.write(`Debugger cleanup incomplete: ${result.cleanupErrors.join("; ")}\n`);
      process.exitCode = 1;
    }
  };
  bindShutdownSignals(cleanup);
  for await (const line of input) {
    if (!line.trim()) continue;
    let msg;
    try { if (line.length > 64000) throw Error("too large"); msg = JSON.parse(line); }
    catch { process.stdout.write(JSON.stringify(rpcError(null, -32700, "Invalid or oversized JSON")) + "\n"); continue; }
    // Never serialize transport processing behind a paused/evaluating target.
    const p = handleRpc(session, msg).then(response => {
      if (response) process.stdout.write(JSON.stringify(response) + "\n");
    }).catch(e => process.stderr.write(`Debugger request failed: ${e.message}\n`)).finally(() => work.delete(p));
    work.add(p);
  }
  await Promise.allSettled(work); await cleanup();
}
if (isMain(import.meta.url)) {
  if (process.argv.includes("--help")) process.stdout.write("node tools/mcp/js-debugger-mcp.mjs [--help | --list-tools]\nStdio MCP; attaches to an existing loopback Chrome. No browser launch.\n");
  else if (process.argv.includes("--list-tools")) process.stdout.write(JSON.stringify(TOOLS, null, 2) + "\n");
  else serve().catch(e => { process.stderr.write(e.message + "\n"); process.exitCode = 1; });
}

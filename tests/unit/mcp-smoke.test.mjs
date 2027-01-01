// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// mcp-smoke.test.mjs — six-wrapper shell probe (no Chromium).
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { GAME_REL } from "../helpers/game-source.mjs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { checkHostedCanary } from "../../tools/mcp/check-chat-contract.mjs";
import { DIGEST_FORMAT, inputSchemaDigest } from "../../tools/mcp/doctor-catalog.mjs";
import { smokePlan, realCalls } from "../../tools/mcp/mcp-smoke.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";
const SMOKE = path.join(ROOT, "tools/mcp/mcp-smoke.mjs");
const SH = path.join(ROOT, "tools/mcp/apex-tools-mcp.sh");

const CANARY_HEAD = "a".repeat(40);
const CANARY_START = "2026-10-01T00:00:00.000Z";
const CANARY_CALLS = new Map([
  ["apex_tools__apex_status", {args: {outputLevel: "full"}, body: {ok: true, lock: {held: false},
    server: {checkout: CANARY_HEAD, startedAt: CANARY_START, stale: false}}}],
  ["apex_lsp__lsp_script_edges", {args: {file: GAME_REL, kind: "declared", limit: 1}, body: {file: GAME_REL, kind: "declared", rows: []}}],
  ["js_debugger__debugger_state", {args: {evidenceOnly: true}, body: {scope: "debugger-session", evidenceReceipts: []}}],
]);

function hostedCanaryFixture() {
  const families = ["apex-tools", "apex-lsp", "js-debugger", "gateway", "playwright-official", "chrome-devtools"];
  const tools = [...CANARY_CALLS.keys(), "f1_gateway_contract", "playwright_official__unused", "chrome_devtools__unused"]
    .map(name => ({name, inputSchema: {type: "object", properties: {}}}));
  const receipt = () => ({receiptVersion: 1, observedAt: new Date().toISOString(), digestFormat: DIGEST_FORMAT,
    apex: {checkout: CANARY_HEAD, startedAt: CANARY_START, stale: false}, apexBinding: "same_client", toolCount: tools.length,
    families: families.map(name => ({name, available: true, count: 1})),
    schemaDigests: tools.map(tool => ({name: tool.name, digest: inputSchemaDigest(tool.inputSchema)}))});
  return {tools, receipt};
}

test("hosted canary lists and calls only the read-only routes on one Streamable HTTP session", async t => {
  const {tools, receipt} = hostedCanaryFixture();
  const server = new Server({name: "canary-fixture", version: "1"}, {capabilities: {tools: {}}});
  const transport = new StreamableHTTPServerTransport({sessionIdGenerator: randomUUID, enableJsonResponse: true});
  const calls = [], requests = [];
  server.setRequestHandler(ListToolsRequestSchema, () => ({tools}));
  server.setRequestHandler(CallToolRequestSchema, ({params}) => {
    calls.push([params.name, params.arguments]);
    const body = params.name === "f1_gateway_contract" ? receipt() : CANARY_CALLS.get(params.name)?.body;
    return {content: [], structuredContent: body};
  });
  await server.connect(transport);
  const http = createServer((req, res) => {
    requests.push([req.method, req.headers["mcp-session-id"]]);
    return transport.handleRequest(req, res);
  });
  await new Promise(resolve => http.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await server.close();
    await new Promise(resolve => http.close(resolve));
  });
  const endpoint = `http://127.0.0.1:${http.address().port}`;
  const {stdout} = await promisify(execFile)(process.execPath, [path.join(ROOT, "tools/mcp/check-chat-contract.mjs"),
    "--hosted-canary", endpoint + "/mcp", "--expected-checkout", CANARY_HEAD],
  {timeout: 15000, env: {...cleanEnv(), APEX_HOSTED_CANARY_TOKEN: ""}});
  const result = JSON.parse(stdout);
  assert.equal(result.ok, true);
  assert.equal(result.endpoint, endpoint);
  assert.equal(result.activation.checkout, CANARY_HEAD);
  assert.deepEqual(result.probes.map(probe => probe.status), ["pass", "pass", "pass"]);
  const sessions = new Set(requests.map(([, id]) => id).filter(Boolean));
  assert.equal(sessions.size, 1);
  assert.deepEqual(requests.filter(([method]) => method === "DELETE"), [["DELETE", [...sessions][0]]]);
  assert.deepEqual(calls, [...CANARY_CALLS].map(([name, {args}]) => [name, args]).concat([
    ["f1_gateway_contract", {includeDigests: true}],
  ]));
});

test("hosted canary rejects an Apex restart between the probe and the contract", async () => {
  const {tools, receipt} = hostedCanaryFixture();
  const client = {
    listTools: async () => ({tools}),
    callTool: async ({name}) => {
      if (name !== "f1_gateway_contract") return {structuredContent: CANARY_CALLS.get(name).body};
      const native = receipt();
      native.apex.startedAt = "2026-10-01T00:01:00.000Z";
      return {structuredContent: native};
    },
  };
  const result = await checkHostedCanary(client, CANARY_HEAD);
  assert.equal(result.ok, false);
  assert.deepEqual(result.probes.map(probe => probe.status), ["pass", "pass", "pass"]);
  assert.deepEqual(result.activation.issues, [{severity: "fail", code: "apex_probe_connection_changed"}]);
});

test("opt-in harness canary verifies live reads and scoped provider access without returning payloads", async () => {
  const issueRoute = "apex_tools__apex_harness_issue";
  const inboxRoute = "apex_tools__apex_harness_inbox";
  const sessionsRoute = "apex_tools__apex_harness_sessions";
  const outcomes = [];
  for (const scenario of ["configuration", "provider_empty", "missing_inbox", "missing_cli", "dry_run", "denied", "claude_registry", "claude_live", "unsupported"]) {
    const {tools, receipt} = hostedCanaryFixture();
    const paths = scenario === "missing_inbox" ? [issueRoute, sessionsRoute] : [issueRoute, inboxRoute, sessionsRoute];
    tools.push(...paths.map(name => ({name, inputSchema: {type: "object", properties: {}}})));
    const calls = [];
    const claude = scenario.startsWith("claude_");
    const provider = claude ? "claude-cloud" : scenario === "unsupported" ? "grok-cloud"
      : ["provider_empty", "denied"].includes(scenario) ? "cursor-cloud" : undefined;
    const account = claude ? "a" : undefined;
    const client = {
      listTools: async () => ({tools}),
      callTool: async ({name, arguments: args}, _schema, options) => {
        if (name === "f1_gateway_contract") {
          const native = receipt();
          native.families.find(family => family.name === "apex-tools").count += paths.length;
          return {structuredContent: native};
        }
        if (CANARY_CALLS.has(name)) return {structuredContent: CANARY_CALLS.get(name).body};
        calls.push([name, args, options.timeout]);
        if (name === issueRoute) return {structuredContent: {ok: true, issue: {number: 8679, state: "open", body: "private fixture"},
          evidence: {issueRead: {source: "github.com", issueNumber: 8679, status: "succeeded"}}}};
        if (name === inboxRoute) {
          const body = {ok: true, issue: {number: 8679}};
          if (scenario === "missing_cli") return {isError: true, structuredContent: {ok: false, error: "cli_unavailable", message: "private fixture"}};
          if (scenario === "dry_run") return {structuredContent: {...body, dryRun: true}};
          return {structuredContent: {...body, untrustedData: true, scanned: 1, items: [{message: "private fixture"}], malformed: []}};
        }
        const readiness = claude ? {check: "registered_references", state: "empty", live: scenario === "claude_live"} : args.probe
          ? {check: "scoped_list", ...(scenario === "unsupported" ?
            {state: "unsupported", error: "provider_unsupported", next: "Install Grok Build 2.x."} :
            {state: scenario === "denied" ? "auth_denied" : "empty"})}
          : {check: "configuration", state: "unchecked"};
        return {structuredContent: {ok: true, operations: ["capabilities"], providers: [{provider: provider ?? "cursor-cloud", account, readiness}]}};
      },
    };
    const report = await checkHostedCanary(client, CANARY_HEAD, {checkHarness: !provider, harnessProvider: provider, harnessAccount: account});
    const expectedCalls = paths.map(name => [name, name === issueRoute ? {issueNumber: 8679} :
      name === inboxRoute ? {limit: 1} : {operation: "capabilities", ...(provider && {provider, probe: true}), ...(account && {account})}, 45000]);
    assert.deepEqual(calls, expectedCalls);
    assert.equal(JSON.stringify(report).includes("private fixture"), false);
    if (scenario === "unsupported") assert.equal(report.probes.at(-1).next, "Install Grok Build 2.x.");
    outcomes.push([report.ok, ...report.probes.slice(-3).map(({status, reason}) => reason ?? status)]);
  }
  assert.deepEqual(outcomes, [
    [true, "pass", "pass", "pass"],
    [true, "pass", "pass", "pass"],
    [false, "pass", "unavailable", "pass"],
    [false, "pass", "cli_unavailable", "pass"],
    [false, "pass", "unexpected_response", "pass"],
    [false, "pass", "pass", "auth_denied"],
    [true, "pass", "pass", "pass"],
    [false, "pass", "pass", "unexpected_response"],
    [false, "pass", "pass", "provider_unsupported"],
  ]);
  await assert.rejects(checkHostedCanary({}, CANARY_HEAD, {harnessProvider: "claude-cloud"}), /--harness-account/);
});

function idleCapture() {
  return { lock: { held: false }, browserJob: null, chromeDaemon: { up: false }, debugChrome: { up: false },
    testBg: { browserRunning: [] }, playwright: { busy: false }, sessions: { garage: null, track: null } };
}

test("hosted canary verifies capture worker identity and reports occupancy separately", async () => {
  const worker = "f1_pilot_capture_worker_status";
  const head = "b".repeat(40);
  const outcomes = [];
  for (const scenario of ["not_checked", "route_unavailable", "request_failed", "unexpected_response",
    "checkout_mismatch", "freshness_unverified", "unverified", "occupied", "debug", "garage", "track", "suite", "wait", "idle"]) {
    const { tools, receipt } = hostedCanaryFixture();
    if (scenario !== "route_unavailable") tools.push({ name: worker, inputSchema: { type: "object" } });
    const calls = [];
    const client = {
      listTools: async () => ({ tools }),
      callTool: async ({ name, arguments: args }) => {
        if (name === "f1_gateway_contract") {
          const native = receipt();
          if (scenario !== "route_unavailable") native.families.find(({ name }) => name === "gateway").count++;
          return { structuredContent: native };
        }
        if (name !== worker) return { structuredContent: CANARY_CALLS.get(name).body };
        calls.push(args);
        if (scenario === "request_failed") throw new Error("private route detail");
        const checkout = scenario === "unexpected_response" ? "private identity" : scenario === "checkout_mismatch" ? CANARY_HEAD : head;
        const workerState = idleCapture();
        if (scenario === "unverified") delete workerState.testBg;
        if (scenario === "occupied") workerState.lock.held = true;
        if (scenario === "debug") Object.assign(workerState, {debugChrome: {up: true}, next: {action: "attach"}});
        if (scenario === "garage" || scenario === "track") workerState.sessions[scenario] = {id: "private session"};
        if (scenario === "suite") workerState.playwright.suite = true;
        if (scenario === "wait") workerState.next = {action: "wait"};
        return { structuredContent: { ok: true, ...workerState,
          server: { checkout, startedAt: CANARY_START, stale: scenario === "freshness_unverified" } } };
      },
    };
    const result = await checkHostedCanary(client, CANARY_HEAD, scenario === "not_checked" ? {} : { expectedCaptureCheckout: head });
    const { status, reason, occupied } = result.captureActivation;
    outcomes.push([result.ok, status, reason ?? occupied ?? null, calls, JSON.stringify(result).includes("private")]);
  }
  assert.deepEqual(outcomes, [
    [true, "not_checked", null, [], false],
    [false, "fail", "route_unavailable", [], false],
    [false, "fail", "request_failed", [{}], false],
    [false, "fail", "unexpected_response", [{}], false],
    [false, "fail", "checkout_mismatch", [{}], false],
    [false, "fail", "freshness_unverified", [{}], false],
    [false, "fail", "occupancy_unverified", [{}], false],
    ...Array.from({length: 6}, () => [true, "pass", true, [{}], false]),
    [true, "pass", false, [{}], false],
  ]);
});

test("#12228: the harness canary calls apex_harness {op} when the gateway lists the router", async () => {
  const {tools, receipt} = hostedCanaryFixture();
  const router = "apex_tools__apex_harness";
  tools.push({name: router, inputSchema: {type: "object", properties: {}}});
  const calls = [];
  const bodies = {
    issue: {ok: true, issue: {number: 8679, state: "open"}, evidence: {issueRead: {source: "github.com", issueNumber: 8679, status: "succeeded"}}},
    inbox: {ok: true, untrustedData: true, issue: {number: 8679}, scanned: 0, items: [], malformed: []},
    sessions: {ok: true, operations: ["capabilities"], providers: [{provider: "cursor-cloud", readiness: {check: "configuration", state: "unchecked"}}]},
  };
  const client = {
    listTools: async () => ({tools}),
    callTool: async ({name, arguments: args}) => {
      if (name === "f1_gateway_contract") {
        const native = receipt();
        native.families.find(family => family.name === "apex-tools").count += 1;
        return {structuredContent: native};
      }
      if (CANARY_CALLS.has(name)) return {structuredContent: CANARY_CALLS.get(name).body};
      calls.push([name, args]);
      return {structuredContent: bodies[args.op]};
    },
  };
  const report = await checkHostedCanary(client, CANARY_HEAD, {checkHarness: true});
  assert.deepEqual(calls, [[router, {op: "issue", issueNumber: 8679}], [router, {op: "inbox", limit: 1}],
    [router, {op: "sessions", operation: "capabilities"}]]);
  assert.deepEqual(report.probes.slice(-3).map(({name, status}) => [name, status]), [
    ["apex_tools__apex_harness_issue", "pass"], ["apex_tools__apex_harness_inbox", "pass"], ["apex_tools__apex_harness_sessions", "pass"]]);
});

test("post-deploy canary reports independent Cloud, App, browser, and named account observations", async () => {
  const {tools, receipt} = hostedCanaryFixture();
  const capture = "f1_pilot_capture_worker_status", browser = "f1_gateway_browser_status";
  const issue = "apex_tools__apex_harness_issue", inbox = "apex_tools__apex_harness_inbox", sessions = "apex_tools__apex_harness_sessions";
  tools.push(...[capture, browser, issue, inbox, sessions].map(name => ({name, inputSchema: {type: "object"}})));
  const captureHead = "b".repeat(40);
  const checks = [];
  const client = {
    listTools: async () => ({tools}),
    callTool: async ({name, arguments: args}) => {
      checks.push([name, args]);
      const native = name === "f1_gateway_contract" && receipt();
      if (native) {
        native.families.find(row => row.name === "gateway").count += 2;
        native.families.find(row => row.name === "apex-tools").count += 3;
        return {structuredContent: native};
      }
      const claude = args.provider === "claude-cloud";
      const body = {
        [capture]: {ok: true, server: {checkout: captureHead, startedAt: CANARY_START, stale: false}, ...idleCapture()},
        [browser]: {target: "apex", readiness: "blocked", owner: {family: "playwright-official", jobId: "private job"},
          ownerReceipt: "private receipt", debuggerAttached: false, host: {lockHeld: true}},
        [issue]: {ok: true, issue: {number: 8679, state: "open"}, evidence: {issueRead: {source: "github.com", issueNumber: 8679, status: "succeeded"}}},
        [inbox]: {ok: true, untrustedData: true, issue: {number: 8679}, scanned: 0, items: [], malformed: []},
        [sessions]: {ok: true, operations: ["capabilities"], providers: [{provider: args.provider, account: args.account,
          readiness: claude ? {check: "registered_references", state: "populated", live: false} : {check: "scoped_list", state: "empty"}}]},
      }[name] ?? CANARY_CALLS.get(name)?.body;
      return {structuredContent: body};
    },
  };
  const version = "cecfgver_" + "a".repeat(32);
  const cloud = {source_config_version_id: version, latest_published_config_version_id: version};
  const hostToolNames = tools.map(({name}) => "mcp__codex_apps__f1_cloud_mcp_1_19_" + name);
  const harnessTargets = [{provider: "cursor-cloud", account: "a"}, {provider: "claude-cloud", account: "b"}];
  const options = {expectedCaptureCheckout: captureHead, harnessTargets, postDeployEvidence: {cloud, hostToolNames}};
  const report = await checkHostedCanary(client, CANARY_HEAD, options);
  assert.equal(report.ok, true);
  assert.equal(report.captureActivation.checkout, captureHead);
  assert.equal(report.postDeploy.cloud.status, "pass");
  assert.equal(report.postDeploy.appCatalog.verdict, "match");
  assert.deepEqual(report.postDeploy.gatewayBrowser,
    {status: "pass", occupied: true, ownerFamily: "playwright-official", debuggerAttached: false, lockHeld: true});
  assert.equal(JSON.stringify(report).includes("private"), false);
  assert.deepEqual(report.probes.filter(row => row.name === sessions).map(({target, access, state}) => [target, access, state]), [
    [harnessTargets[0], "scoped_list", "empty"],
    [harnessTargets[1], "registered_references", "populated"],
  ]);
  assert.deepEqual(checks.filter(([name]) => [issue, inbox, sessions].includes(name)), [
    [issue, {issueNumber: 8679}], [inbox, {limit: 1}],
    ...harnessTargets.map(target => [sessions, {operation: "capabilities", probe: true, ...target}]),
  ]);
  const drift = await checkHostedCanary(client, CANARY_HEAD, {...options, postDeployEvidence: {
    cloud: {...cloud, latest_published_config_version_id: "cecfgver_" + "b".repeat(32)}, hostToolNames: hostToolNames.slice(1),
  }});
  assert.equal(drift.ok, false);
  assert.equal(drift.activation.ok, true);
  assert.equal(drift.postDeploy.cloud.status, "outdated");
  assert.equal(drift.postDeploy.appCatalog.verdict, "drift");
  assert.deepEqual(drift.postDeploy.appCatalog.missingFromHost.rows, [tools[0].name]);
  await assert.rejects(checkHostedCanary(client, CANARY_HEAD, {...options, harnessTargets: [harnessTargets[0], harnessTargets[0]]}),
    /Duplicate harness target/);
});

test("hosted canary bounds a stalled initialized notification and releases its session", async t => {
  const server = new Server({name: "canary-stall", version: "1"}, {capabilities: {tools: {}}});
  const transport = new StreamableHTTPServerTransport({sessionIdGenerator: randomUUID, enableJsonResponse: true});
  let notifiedSession, deletedSession;
  await server.connect(transport);
  const http = createServer(async (req, res) => {
    if (req.method === "DELETE") deletedSession = req.headers["mcp-session-id"];
    if (req.method !== "POST") return transport.handleRequest(req, res);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body.method === "notifications/initialized") {
      notifiedSession = req.headers["mcp-session-id"];
      return;
    }
    return transport.handleRequest(req, res, body);
  });
  await new Promise(resolve => http.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await server.close();
    http.closeAllConnections();
    await new Promise(resolve => http.close(resolve));
  });
  await assert.rejects(promisify(execFile)(process.execPath, [path.join(ROOT, "tools/mcp/check-chat-contract.mjs"),
    "--hosted-canary", `http://127.0.0.1:${http.address().port}/mcp`, "--expected-checkout", CANARY_HEAD],
  {timeout: 15000, env: {...cleanEnv(), APEX_HOSTED_CANARY_TOKEN: ""}}), error => {
    assert.equal(error.code, 1);
    assert.equal(JSON.parse(error.stdout).reason, "connection_unverified");
    return true;
  });
  assert.equal(typeof notifiedSession, "string");
  assert.equal(deletedSession, notifiedSession);
});

test("advertised canary failures are distinct from stale checkout and missing routes", async () => {
  const {tools, receipt} = hostedCanaryFixture();
  const apex = "apex_tools__apex_status", lsp = "apex_lsp__lsp_script_edges", debuggerTool = "js_debugger__debugger_state";
  const client = {
    listTools: async ({cursor} = {}) => cursor ? {tools: tools.slice(2).filter(tool => tool.name !== debuggerTool)}
      : {tools: tools.slice(0, 2), nextCursor: "more"},
    callTool: async ({name}) => {
      if (name === apex) return {isError: true, content: [{type: "text", text: "private failure detail"}]};
      if (name === lsp) throw Error("private network detail");
      return {structuredContent: {...receipt(), apex: {checkout: "b".repeat(40), stale: false}}};
    },
  };
  const result = await checkHostedCanary(client, CANARY_HEAD);
  assert.equal(result.ok, false);
  assert.deepEqual(result.probes.map(({name, status, reason}) => [name, status, reason]), [
    [apex, "fail", "tool_error"], [lsp, "fail", "request_failed"], [debuggerTool, "unavailable", undefined],
  ]);
  assert.ok(result.activation.issues.some(issue => issue.code === "checkout_mismatch"));
  assert.equal(JSON.stringify(result).includes("private"), false);
  client.listTools = async () => ({tools: [], nextCursor: "repeat"});
  assert.equal((await checkHostedCanary(client, CANARY_HEAD)).reason, "catalog_unverified");
});

test("ensure-mcp-ready skips mcp-smoke when cache is newer than inputs (non-strict)", (t) => {
  const fixture = fs.mkdtempSync(path.join(ROOT, "scratch/mcp-smoke-skip-"));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  fs.mkdirSync(path.join(fixture, "tools/mcp"), { recursive: true });
  fs.mkdirSync(path.join(fixture, "artifacts/logs"), { recursive: true });
  fs.writeFileSync(path.join(fixture, "tools/mcp/mcp-smoke.mjs"), "// stub\n");
  fs.writeFileSync(path.join(fixture, "tools/mcp/apex-tools-mcp.mjs"), "// stub\n");
  fs.writeFileSync(path.join(fixture, "artifacts/logs/mcp-smoke.json"), '{"ok":true}');
  const base = Math.floor(Date.now() / 1000);
  fs.utimesSync(path.join(fixture, "artifacts/logs/mcp-smoke.json"), base, base + 60);
  fs.utimesSync(path.join(fixture, "tools/mcp/mcp-smoke.mjs"), base, base);
  fs.utimesSync(path.join(fixture, "tools/mcp/apex-tools-mcp.mjs"), base, base);
  const source = fs.readFileSync(path.join(ROOT, "tools/env/ensure-mcp-ready.sh"), "utf8");
  const runAt = source.indexOf("run_mcp_smoke() {");
  const fn = source.slice(source.indexOf("file_mtime() {"), source.indexOf('\nmkdir -p "$ROOT/artifacts/logs"', runAt));
  const r = spawnSync("bash", ["-c", `${fn}\nROOT="$1"\nSTRICT=0\nrun_mcp_smoke`, "skip-test", fixture], { encoding: "utf8", timeout: 5000 });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(/^mcp-smoke: skipped/m.test(r.stdout), true);
});

test("ensure-mcp-ready re-runs mcp-smoke when cached json has ok:false or a launch input is newer (#16250)", (t) => {
  const fixture = fs.mkdtempSync(path.join(ROOT, "scratch/mcp-smoke-fail-cache-"));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  fs.mkdirSync(path.join(fixture, "tools/mcp"), { recursive: true });
  fs.mkdirSync(path.join(fixture, "artifacts/logs"), { recursive: true });
  fs.writeFileSync(path.join(fixture, "tools/mcp/mcp-smoke.mjs"), `
    import fs from "node:fs";
    fs.writeFileSync(new URL("../../artifacts/logs/mcp-smoke.json", import.meta.url), JSON.stringify({ ok: true, ran: true }));
    console.log("mcp-smoke ok");
  `);
  fs.writeFileSync(path.join(fixture, "tools/mcp/apex-tools-mcp.mjs"), "// stub\n");
  fs.writeFileSync(path.join(fixture, ".mcp.json"), "{}\n");
  const stamp = path.join(fixture, "artifacts/logs/mcp-smoke.json");
  fs.writeFileSync(stamp, '{"ok":false}');
  const base = Math.floor(Date.now() / 1000);
  fs.utimesSync(stamp, base, base + 60);
  fs.utimesSync(path.join(fixture, "tools/mcp/mcp-smoke.mjs"), base, base);
  fs.utimesSync(path.join(fixture, "tools/mcp/apex-tools-mcp.mjs"), base, base);
  fs.utimesSync(path.join(fixture, ".mcp.json"), base, base);
  const source = fs.readFileSync(path.join(ROOT, "tools/env/ensure-mcp-ready.sh"), "utf8");
  const runAt = source.indexOf("run_mcp_smoke() {");
  const fn = source.slice(source.indexOf("file_mtime() {"), source.indexOf('\nmkdir -p "$ROOT/artifacts/logs"', runAt));
  const failRun = spawnSync("bash", ["-c", `${fn}\nROOT="$1"\nSTRICT=0\nrun_mcp_smoke`, "fail-cache-test", fixture], { encoding: "utf8", timeout: 5000 });
  assert.equal(failRun.status, 0, failRun.stderr + failRun.stdout);
  assert.deepEqual(JSON.parse(fs.readFileSync(stamp, "utf8")), { ok: true, ran: true }, "ok:false cache must not skip");
  // Touching a tracked launch input newer than a passing cache invalidates it too.
  fs.writeFileSync(stamp, '{"ok":true}');
  fs.utimesSync(stamp, base, base + 60);
  fs.utimesSync(path.join(fixture, ".mcp.json"), base, base + 120);
  const inputRun = spawnSync("bash", ["-c", `${fn}\nROOT="$1"\nSTRICT=0\nrun_mcp_smoke`, "input-mtime-test", fixture], { encoding: "utf8", timeout: 5000 });
  assert.equal(inputRun.status, 0, inputRun.stderr + inputRun.stdout);
  assert.deepEqual(JSON.parse(fs.readFileSync(stamp, "utf8")), { ok: true, ran: true }, "newer .mcp.json must invalidate cache");
});

test("bootstrap preserves machine-readable smoke evidence separately from console output", () => {
  const fixture = fs.mkdtempSync(path.join(ROOT, "scratch/mcp-bootstrap-evidence-"));
  try {
    fs.mkdirSync(path.join(fixture, "tools/mcp"), { recursive: true });
    fs.mkdirSync(path.join(fixture, "artifacts/logs"), { recursive: true });
    fs.writeFileSync(path.join(fixture, "tools/mcp/mcp-smoke.mjs"), `
      import fs from 'node:fs';
      fs.writeFileSync(new URL('../../artifacts/logs/mcp-smoke.json', import.meta.url), JSON.stringify({ok:true}));
      console.log('mcp-smoke ok');
    `);
    const source = fs.readFileSync(path.join(ROOT, "tools/env/ensure-mcp-ready.sh"), "utf8");
    const runAt = source.indexOf("run_mcp_smoke() {");
    const fn = source.slice(source.indexOf("file_mtime() {"), source.indexOf('\nmkdir -p "$ROOT/artifacts/logs"', runAt));
    const result = spawnSync("bash", ["-c", fn + '\nROOT="$1"\nSTRICT=1\nrun_mcp_smoke', "bootstrap-test", fixture], { encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(fixture, "artifacts/logs/mcp-smoke.json"), "utf8")), {ok:true});
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

// #12864: the whole script in a fixture tree with stub wrappers, so its first and last lines are real output.
function readinessFixture(t, { smokeFail = "", evidence = null } = {}) {
  const fixture = fs.mkdtempSync(path.join(ROOT, "scratch/mcp-ready-"));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  for (const d of ["tools/env", "tools/mcp", "tools/lib", "scratch"]) fs.mkdirSync(path.join(fixture, d), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "tools/env/ensure-mcp-ready.sh"), path.join(fixture, "tools/env/ensure-mcp-ready.sh"));
  fs.writeFileSync(path.join(fixture, "tools/lib/chromium-path.mjs"), "console.log('/opt/pw-browsers');\n");
  fs.writeFileSync(path.join(fixture, "tools/mcp/apex-tools-mcp.mjs"), "if (process.argv[2] === 'call') console.log(JSON.stringify({ok:true}));\n");
  fs.writeFileSync(path.join(fixture, "tools/mcp/mcp-smoke.mjs"),
    smokeFail ? `console.log(${JSON.stringify(`mcp-smoke FAIL\nfail: ${smokeFail}`)}); process.exit(1);\n` : "console.log('mcp-smoke ok');\n");
  if (evidence) fs.writeFileSync(path.join(fixture, "scratch/post-deploy-evidence.json"), JSON.stringify(evidence));
  return fixture;
}
function runReadiness(fixture, args = [], env = {}) {
  return spawnSync("bash", [path.join(fixture, "tools/env/ensure-mcp-ready.sh"), ...args],
    { encoding: "utf8", timeout: 20000, env: cleanEnv({ APEX_SERVING_SHA: "", APEX_STATUS_FILE: "", ...env }) });
}
// The connector line as fields, or null when the line is not that shape.
function connectorFields(line) {
  const m = /^connector: (.+) servingSha=(unknown|[0-9a-f]{7,40}) HEAD=(unknown|[0-9a-f]{40}) \((match|STALE|unknown)\)$/.exec(line);
  return m && { name: m[1], serving: m[2], head: m[3], verdict: m[4] };
}
const userActions = (r) => r.stdout.split("\n").filter((l) => l.startsWith("USER ACTION: "));

test("ensure-mcp-ready's first line names the current connector and its serving SHA against HEAD (#12864)", (t) => {
  const fixture = readinessFixture(t);
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const first = (r) => connectorFields(r.stdout.split("\n")[0]);
  const none = runReadiness(fixture);
  assert.equal(none.status, 0, none.stderr + none.stdout);
  assert.deepEqual(first(none), { name: "F1 Cloud MCP", serving: "unknown", head, verdict: "unknown" });
  assert.deepEqual(first(runReadiness(fixture, [], { APEX_SERVING_SHA: head.slice(0, 8) })), { name: "F1 Cloud MCP", serving: head.slice(0, 8), head, verdict: "match" });
  const status = path.join(fixture, "scratch/status.json");
  fs.writeFileSync(status, JSON.stringify({ ok: true, server: { checkout: "0".repeat(40) } }));
  assert.deepEqual(first(runReadiness(fixture, [], { APEX_STATUS_FILE: status })), { name: "F1 Cloud MCP", serving: "0".repeat(40), head, verdict: "STALE" });
  assert.deepEqual(userActions(none), [], "a pass names no user step");
});

test("ensure-mcp-ready --strict ends with one USER ACTION line only for a user-only failure (#12864)", (t) => {
  const lastLine = (r) => r.stdout.trimEnd().split("\n").at(-1);
  const secret = runReadiness(readinessFixture(t, { smokeFail: "launch gateway: APEX_GATEWAY_TOKEN is required" }), ["--strict"]);
  assert.equal(secret.status, 1, secret.stderr + secret.stdout);
  assert.equal(connectorFields(secret.stdout.split("\n")[0])?.name, "F1 Cloud MCP");
  const secretStep = "USER ACTION: add the missing secret as a Codex environment secret, publish the environment, then start a NEW task (launch gateway: APEX_GATEWAY_TOKEN is required)";
  assert.deepEqual(userActions(secret), [secretStep], "exactly one USER ACTION line");
  assert.equal(lastLine(secret), secretStep, "and it is the last line");

  const version = runReadiness(readinessFixture(t, { evidence: { cloud: { source_config_version_id: "v7", latest_published_config_version_id: "v8" } } }), ["--strict"]);
  assert.equal(version.status, 1, version.stderr + version.stdout);
  assert.equal(lastLine(version), "USER ACTION: publish the Codex environment version, then start a NEW task (this task runs v7; latest published is v8)");

  const agentFix = runReadiness(readinessFixture(t, { smokeFail: "launch playwright: exit 3" }), ["--strict"]);
  assert.equal(agentFix.status, 1);
  assert.deepEqual(userActions(agentFix), [], "an agent-fixable failure names no user step");

  const warnOnly = runReadiness(readinessFixture(t, { smokeFail: "launch gateway: APEX_GATEWAY_TOKEN is required" }));
  assert.equal(warnOnly.status, 0, "without --strict a failure warns");
  assert.deepEqual(userActions(warnOnly), []);
});

test("preflight waits on the lock file only and logs a missing sharp without waiting", (t) => {
  const fixture = fs.mkdtempSync(path.join(ROOT, "scratch/mcp-preflight-"));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const incomplete = "mcp-preflight: node_modules still incomplete after 1s; continuing (run: npm install)";
  const readyFn = fs.readFileSync(path.join(ROOT, "tools/mcp/mcp-preflight.sh"), "utf8");
  const readyBody = readyFn.slice(readyFn.indexOf("mcp_node_modules_ready() {"), readyFn.indexOf("mcp_preflight() {"));
  assert.equal(readyBody.split(".package-lock.json").length > 1, true, readyBody);
  assert.equal(readyBody.split("sharp").length, 1, readyBody);
  for (const [name, lock, sharp, finishing, expected] of [
    ["missing", false, false, false, incomplete],
    ["lock-only", true, false, false, "mcp-preflight: node_modules/sharp is missing; continuing without waiting (no MCP server imports it at startup)"],
    ["sharp-only", false, true, false, incomplete],
    ["ready", true, true, false, ""],
    ["finish-at-deadline", false, true, true, "mcp-preflight: node_modules ready after 1s"],
  ]) {
    const root = path.join(fixture, name);
    const deps = path.join(root, "node_modules");
    fs.mkdirSync(deps, { recursive: true });
    if (lock) fs.writeFileSync(path.join(deps, ".package-lock.json"), "");
    if (sharp) fs.mkdirSync(path.join(deps, "sharp"));
    const started = Date.now();
    const r = spawnSync("bash", ["-c", [
      '. "$1"',
      'finishing="$2"',
      'sleep() { if [[ "$finishing" == true ]]; then : > "$ROOT/node_modules/.package-lock.json"; fi; }',
      'mcp_preflight',
    ].join("\n"), "preflight-test", path.join(ROOT, "tools/mcp/mcp-preflight.sh"), String(finishing)], {
      env: { ...cleanEnv(), ROOT: root, APEX_MCP_PREFLIGHT_SECS: "1" },
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(r.status, 0, name + ": " + r.stderr);
    assert.equal(r.stdout, "", name);
    assert.equal(r.stderr.trimEnd().split("\n").at(-1), expected, name);
    if (name === "lock-only") {
      assert.equal(r.stderr.split("waiting up to").length, 1, name + ": " + r.stderr);
      assert.equal(r.stderr.split("still waiting").length, 1, name + ": " + r.stderr);
      assert.ok(Date.now() - started < 1500, `${name} waited ${Date.now() - started} ms`);
    }
  }
});

function run(args, extraEnv = {}) {
  return spawnSync(process.execPath, [SMOKE, ...args], {
    encoding: "utf8",
    cwd: ROOT,
    env: { ...cleanEnv(), ...extraEnv },
    timeout: 15000,
  });
}

test("mcp-smoke --dry-run pokes the two attached shell wrappers and never launches Chromium", () => {
  // The checkout also registers js-debugger; its separate native smoke owns
  // debugger validation. This legacy smoke pokes the apex and Chrome shells; the probe / playwright
  // wrappers may stay in the plan as CLI probes but are not MCP-attached (tinyfish left the tree 2026-11-03).
  const r = run(["--dry-run"]);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const body = JSON.parse(r.stdout);
  assert.equal(body.ok, true);
  assert.equal(body.dryRun, true);
  const servers = body.plan.map((s) => s.server);
  for (const need of ["apex-tools", "chrome-devtools"]) {
    assert.ok(servers.includes(need), `dry-run plan missing ${need}`);
  }
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, ".mcp.json"), "utf8"));
  for (const gone of ["probe", "playwright", "tinyfish", "chrome-devtools-official"]) {
    assert.equal(cfg.mcpServers[gone], undefined, `${gone} must not be MCP-attached`);
  }
  const argv = body.plan.flatMap((s) => s.argv).join(" ");
  assert.doesNotMatch(argv, /\bverify\b/);
  assert.doesNotMatch(argv, /deploy-check/);
  assert.doesNotMatch(argv, /chrome-start/);
  assert.doesNotMatch(argv, /test-bg/);
  assert.doesNotMatch(argv, /playwright-mcp\.sh run/);
  assert.ok(!body.steps?.length, "dry-run must not spawn");
});

test("smokePlan chrome (and any CLI-only wrapper it still pokes) stays status/help", () => {
  const plan = smokePlan();
  const chrome = plan.find((s) => s.server === "chrome-devtools");
  assert.ok(chrome.argv.includes("status"));
  assert.ok(!chrome.argv.includes("verify"));
  assert.ok(!chrome.argv.includes("run"));
  const pw = plan.find((s) => s.server === "playwright");
  if (pw) {
    assert.ok(pw.argv.includes("status"));
    assert.ok(!pw.argv.includes("run"));
  }
  assert.equal(plan.find((s) => s.server === "tinyfish"), undefined, "the tinyfish proxy left the tree 2026-11-03");
});

test("apex-tools-mcp.sh smoke --dry-run delegates", () => {
  const r = spawnSync("bash", [SH, "smoke", "--dry-run"], {
    encoding: "utf8",
    cwd: ROOT,
    timeout: 15000,
  });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const body = JSON.parse(r.stdout);
  assert.equal(body.dryRun, true);
  assert.ok(body.plan.some((s) => s.server === "apex-tools"));
});

test("help names the never-wrap and the write path", () => {
  const r = run(["--help"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Never wraps test-bg/);
  assert.match(r.stdout, /mcp-smoke\.json/);
  assert.match(r.stdout, /tools\/list does not launch a browser/);
});

test("cloud-agent-install clones chrome-devtools and embeds no key", () => {
  const src = fs.readFileSync(path.join(ROOT, "tools/env/cloud-agent-install.sh"), "utf8");
  assert.match(src, /chrome-devtools-mcp\.sh" clone/);
  assert.match(src, /ensure_mcp_clones/);
  assert.ok(!src.includes("sk-" + "tinyfish-"));
  assert.ok(!src.includes("BAKED" + "_KEY"));
});

test("mcp-smoke reads no TinyFish key and reports none (the proxy left 2026-11-03)", () => {
  const src = fs.readFileSync(SMOKE, "utf8");
  assert.ok(!src.includes("sk-" + "tinyfish-"));
  assert.doesNotMatch(src, /TINYFISH_API_KEY|tinyfish-mcp/);
  const r = run(["--dry-run"]);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const body = JSON.parse(r.stdout);
  assert.equal(body.tinyfishKey, undefined);
  assert.doesNotMatch(body.warnings.join("\n"), /tinyfish/i);
});

test("smoke --real: tree tools only, judged on ok + a result, exit 0 in mock mode", async () => {
  const { realTools, judgeReal, REAL_SKIP } = await import("../../tools/mcp/mcp-smoke.mjs");
  const lt = spawnSync(process.execPath, [path.join(ROOT, "tools/mcp/apex-tools-mcp.mjs"), "list-tools"], {
    encoding: "utf8", cwd: ROOT, env: { ...cleanEnv(), APEX_MCP_MOCK: "1" }, timeout: 15000, maxBuffer: 16e6,
  });
  const names = realTools(JSON.parse(lt.stdout));
  assert.ok(names.includes("apex_status") && names.includes("apex_pick_tests"));
  const safeModes = realCalls(JSON.parse(lt.stdout), { only: ["apex_sim_trace", "apex_evidence_pack"] });
  assert.deepEqual(safeModes.find(([name]) => name === "apex_sim_trace")[1], {op: "record", dryRun: true});
  assert.equal(safeModes.find(([name]) => name === "apex_evidence_pack")[1].exportBundle, undefined);
  for (const n of ["apex_shot", "apex_eval", "apex_track", "apex_garage", "apex_hud_shot", ...REAL_SKIP]) assert.ok(!names.includes(n), `${n} is not a real-smoke tool`);
  assert.equal(judgeReal({ ok: true, out: { a: 1 } }).pass, true);
  assert.equal(judgeReal({ ok: true, out: null }).pass, false, "ok:true with nothing to show is a fail");
  assert.equal(judgeReal({ ok: true, exit: 0, argv: [], out: null }).pass, false);
  assert.equal(judgeReal({ ok: true, out: null, dryRun: true }).pass, true);
  assert.equal(judgeReal({ ok: true, jobs: [], total: 0 }).pass, true, "a tool's own result keys count");
  assert.equal(judgeReal({ ok: false, error: "x" }).pass, false);
  assert.equal(judgeReal({ ok: true, out: { answer: 42 } }, 1).pass, false, "a nonzero process exit cannot be a pass even after valid output");
  assert.equal(judgeReal({ ok: true, out: { answer: 42 } }, null).pass, false, "termination by signal is not a successful tool process");
  assert.throws(() => realCalls([]), /No smoke tools available/, "an empty tool catalog cannot report 0/0 green");
  const r = run(["--real", "--no-write", "--only=apex_status,apex_pick_tests,apex_help"], { APEX_MCP_MOCK: "1" });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /PASS apex_status/);
  assert.match(r.stdout, /PASS apex_pick_tests/);
  assert.match(r.stdout, /PASS apex_help/, "required help arguments must work through the real smoke path");
  assert.match(r.stdout, /mcp-smoke --real ok: 3\/3/);
});

// 2026-10-10: --real covered only the tree tools. --browser adds one cheap call per browser path (ui_fit, ui_shot, eval), one at a
// time. Mock mode here: no Chromium, and the loadavg refusal (a browser call under load times the box) is skipped.
test("smoke --real --browser adds the browser checks, opt-in, and judges them the same way", async () => {
  const { BROWSER_CHECKS } = await import("../../tools/mcp/mcp-smoke.mjs");
  assert.deepEqual(BROWSER_CHECKS.map(([n]) => n), ["apex_ui_fit", "apex_ui_shot", "apex_eval"]);
  const off = run(["--real", "--no-write", "--only=apex_status"], { APEX_MCP_MOCK: "1" });
  assert.doesNotMatch(off.stdout, /apex_ui_fit/, "no browser call without --browser");
  const on = run(["--real", "--browser", "--no-write", "--only=apex_status,apex_ui_fit,apex_ui_shot"], { APEX_MCP_MOCK: "1" });
  assert.equal(on.status, 0, on.stderr + on.stdout);
  assert.match(on.stdout, /PASS apex_ui_fit/);
  assert.match(on.stdout, /PASS apex_ui_shot/);
  assert.match(on.stdout, /mcp-smoke --real ok: 3\/3 tools \(tree \+ browser\)/);
});

test("real smoke runs a built-in tree tool for real with its fresh-checkout args and leaves no fixture behind", () => {
  const fixtures = () => fs.existsSync(path.join(ROOT, "scratch")) ? fs.readdirSync(path.join(ROOT, "scratch")).filter(n => n.startsWith("mcp-smoke-")) : [];
  const before = fixtures();
  const r = run(["--real", "--no-write", "--only=apex_help,apex_catalog"], { APEX_MCP_MOCK: "" });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /PASS apex_help/);
  assert.match(r.stdout, /PASS apex_catalog/);
  assert.match(r.stdout, /mcp-smoke --real ok: 2\/2/);
  assert.deepEqual(fixtures(), before, "no synthetic fixture survives the check (2026-11-03: none is written any more)");
});

test("misspelled, empty, unsupported and mixed selections fail before running any tool", () => {
  for (const only of ["apex_statuz", "", "apex_status,apex_statuz", "apex_shot", "apex_ui_fit"]) {
    const r = run(["--real", "--no-write", `--only=${only}`], { APEX_MCP_MOCK: "1" });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /No valid smoke selection/);
    assert.match(r.stderr, /Available/);
    assert.doesNotMatch(r.stdout, /PASS|0\/0/);
  }
});

test("invalid smoke timeouts are errors instead of silently restoring defaults", () => {
  for (const timeout of ["0", "-1", "NaN", "1.5", "3601", ""]) {
    const r = run(["--real", "--no-write", "--only=apex_status", `--timeout=${timeout}`]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /--timeout must be an integer/);
    assert.equal(r.stdout, "");
  }
});

// W25 (2026-11-10): report.ok was report.apexTools, so a broken lsp, js-debugger or gateway was recorded and ignored,
// and no .mcp.json launch line was ever started. Now every step counts and every launch line does initialize + tools/list.
test("the launch plan is .mcp.json exactly: every server, its command and args verbatim", async () => {
  const { launchPlan, NPM_BACKED } = await import("../../tools/mcp/mcp-smoke.mjs");
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, ".mcp.json"), "utf8")).mcpServers;
  const plan = launchPlan();
  assert.deepEqual(plan.map((s) => s.server), Object.keys(cfg));
  for (const s of plan) {
    assert.equal(s.command, cfg[s.server].command, s.server);
    assert.deepEqual(s.args, cfg[s.server].args, s.server);
    assert.equal(s.backend, NPM_BACKED[s.server] ? "npm-package" : "in-repo");
  }
  const dry = JSON.parse(run(["--dry-run"]).stdout);
  assert.deepEqual(dry.launchPlan.map((s) => s.server), Object.keys(cfg), "the dry run shows every launch line");
  assert.equal(dry.launch, undefined, "a dry run launches nothing");
});

test("judgeSmoke fails on ANY failed step, not only apex-tools", async () => {
  const { judgeSmoke } = await import("../../tools/mcp/mcp-smoke.mjs");
  const okStep = { server: "apex-tools", status: 0 };
  const okLaunch = { server: "apex-lsp", pass: true, backend: "in-repo" };
  assert.equal(judgeSmoke({ steps: [okStep], launch: [okLaunch], apexTools: true }).ok, true);
  const lsp = judgeSmoke({ steps: [okStep, { server: "apex-lsp", status: 1 }], launch: [okLaunch], apexTools: true });
  assert.equal(lsp.ok, false);
  assert.deepEqual(lsp.failures, ["apex-lsp: exit 1"]);
  const gw = judgeSmoke({ steps: [okStep], launch: [{ server: "js-debugger", pass: false, why: "exited 1 before tools/list answered", backend: "in-repo" }], apexTools: true });
  assert.equal(gw.ok, false);
  assert.deepEqual(gw.failures, ["launch js-debugger: exited 1 before tools/list answered"]);
  const npm = judgeSmoke({ steps: [okStep], launch: [{ server: "browserstack", pass: false, why: "timeout", backend: "npm-package", note: "x" }], apexTools: true });
  assert.deepEqual(npm.failures, ["launch browserstack: timeout [x; a cold npx cache needs the registry]"]);
  const missing = { server: "browserstack", pass: false, blocked: "missing_credentials" };
  assert.equal(judgeSmoke({ steps: [okStep], launch: [okLaunch, missing], apexTools: true }).ok, true);
  assert.equal(judgeSmoke({ steps: [{ server: "apex-tools", status: null }], launch: [], apexTools: false }).failures.length, 2);
});

test("BrowserStack without bindings is blocked without launching the configured server", (t) => {
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch/mcp-smoke-browserstack-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = path.join(dir, "mcp.json");
  fs.writeFileSync(config, JSON.stringify({ mcpServers: {
    browserstack: { command: process.execPath, args: ["-e", "process.exit(4)"] },
  } }));
  const r = run(["--json", `--mcp-json=${config}`], { BROWSERSTACK_USERNAME: "", BROWSERSTACK_ACCESS_KEY: "" });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const report = JSON.parse(r.stdout);
  assert.equal(report.launch[0].pass, false);
  assert.equal(report.launch[0].blocked, "missing_credentials");
});

test("mcp-smoke exits 1 on a broken CLI step or a broken launch line, and passes the launch lines that work", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch/mcp-smoke-broken-"));
  try {
    // A python3 that fails: the probe steps break while apex-tools still answers (before W25 this reported ok, exit 0).
    fs.mkdirSync(path.join(dir, "bin"));
    fs.writeFileSync(path.join(dir, "bin/python3"), "#!/bin/sh\necho broken >&2\nexit 3\n", { mode: 0o755 });
    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, ".mcp.json"), "utf8")).mcpServers;
    fs.writeFileSync(path.join(dir, "mcp.json"), JSON.stringify({ mcpServers: {
      "apex-lsp": cfg["apex-lsp"],   // in-repo, no tsc spawn for tools/list
      broken: { type: "stdio", command: process.execPath, args: ["-e", "process.exit(4)"] },
    } }));
    const r = spawnSync(process.execPath, [SMOKE, "--json", `--mcp-json=${path.join(dir, "mcp.json")}`], {
      encoding: "utf8", cwd: ROOT, env: { ...cleanEnv(), PATH: `${path.join(dir, "bin")}:${process.env.PATH}` }, timeout: 60000,
    });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const body = JSON.parse(r.stdout);
    assert.equal(body.ok, false);
    assert.equal(body.apexTools, true, "apex-tools alone answering is no longer enough");
    const failures = new Set(body.failures);
    assert.ok(failures.has("probe: exit 3"), body.failures.join("\n"));
    assert.ok(failures.has("launch broken: exited 4 before tools/list answered"), body.failures.join("\n"));
    const lsp = body.launch.find((l) => l.server === "apex-lsp");
    assert.equal(lsp.pass, true, JSON.stringify(lsp));
    assert.ok(lsp.tools > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("--real graph parity measures against a real base, and a reported mismatch is the tool working", async () => {
  const { parityBase, judgeParity, realCalls } = await import("../../tools/mcp/mcp-smoke.mjs");
  const { selfParity } = await import("../../tools/mcp/apex-tools-mcp.mjs");
  const base = parityBase();
  assert.notEqual(base, "HEAD");
  assert.equal(selfParity(base), false, `${base} must differ from the tree under js/ (or be unknown, which the CLI reports)`);
  const call = realCalls([{ name: "apex_graph_parity", annotations: {} }]).find(([n]) => n === "apex_graph_parity");
  assert.deepEqual(call[1], { base, id: "monza" });
  assert.equal(judgeParity({ ok: false, exit: 1, stdout: "FAIL monza: x\n0/1 tracks at parity with abc~1" }, 1).pass, true);
  assert.equal(judgeParity({ ok: false, error: "bad_args", message: "vacuously" }, 1).pass, false, "a refusal is not a run");
  assert.equal(judgeParity({ ok: true, exit: 0, out: null, stdout: "1/1 tracks at parity with abc~1" }, 0).pass, true);
});

// apex-tools-mcp.sh process handling (#8565): a SIGTERM to the wrapper pid reaches node,
// a refused `call` is not labelled a loader error, and a real load failure keeps the npm hint.
const HINT = /node entry crashed|loader error/;

// A zombie (exited, not yet reaped by a container init) counts as gone.
const alive = (pid) => {
  try { process.kill(pid, 0); } catch { return false; }
  try { return !/^\d+ \(.*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return false; }
};

test("a refused call prints its bad_args JSON and no loader-error hint (#8565 row 2)", () => {
  const r = spawnSync("bash", [SH, "call", "apex_catalog", '{"kind":"--bad"}'], {
    encoding: "utf8", timeout: 60_000, env: { ...cleanEnv(), APEX_MCP_PREFLIGHT_SECS: "0" },
  });
  assert.notEqual(r.status, 0, "a refusal still exits non-zero");
  assert.equal(JSON.parse(r.stdout).error, "bad_args");
  assert.doesNotMatch(r.stderr, HINT);
});

test("a node entry that fails to load still gets the npm install hint", () => {
  const root = mkTmpDir("apex-wrap-");
  fs.mkdirSync(path.join(root, "tools/mcp"), { recursive: true });
  for (const f of ["apex-tools-mcp.sh", "mcp-preflight.sh"]) {
    fs.copyFileSync(path.join(ROOT, "tools/mcp", f), path.join(root, "tools/mcp", f));
  }
  fs.writeFileSync(path.join(root, "tools/mcp/apex-tools-mcp.mjs"), 'import "apex-no-such-package-8565";\n');
  const r = spawnSync("bash", [path.join(root, "tools/mcp/apex-tools-mcp.sh"), "help"], {
    encoding: "utf8", timeout: 30_000, env: { ...cleanEnv(), APEX_MCP_PREFLIGHT_SECS: "0" },
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /ERR_MODULE_NOT_FOUND/);
  assert.match(r.stderr, /apex-tools-mcp: node entry crashed .*npm install/);
});

test("apex-tools-mcp.sh resolves symlinks when launched from another directory", () => {
  const dir = mkTmpDir("apex-sym-");
  const link = path.join(dir, "apex-tools-mcp.sh");
  fs.symlinkSync(SH, link);
  const r = spawnSync("bash", [link, "help"], {
    cwd: dir, encoding: "utf8", timeout: 30_000, env: { ...cleanEnv(), APEX_MCP_PREFLIGHT_SECS: "0" },
  });
  assert.equal(r.status, 0, r.stderr);
});

// stderr goes to a FILE: with a pipe, spawnSync itself waits for the filter to close it and hides an early exit.
test("apex-tools-mcp.sh exits only after the whole stderr is forwarded, and removes its temp dir", () => {
  const root = mkTmpDir("apex-err-");
  const bin = path.join(root, "bin"), tmp = path.join(root, "tmp");
  for (const d of [bin, tmp, path.join(root, "tools/mcp")]) fs.mkdirSync(d, { recursive: true });
  for (const f of ["apex-tools-mcp.sh", "mcp-preflight.sh"]) {
    fs.copyFileSync(path.join(ROOT, "tools/mcp", f), path.join(root, "tools/mcp", f));
  }
  fs.mkdirSync(path.join(root, "node_modules/sharp"), { recursive: true });
  fs.writeFileSync(path.join(root, "node_modules/.package-lock.json"), "{}");
  fs.writeFileSync(path.join(root, "tools/mcp/apex-tools-mcp.mjs"),
    'console.log("out"); for (let i = 0; i < 50; i++) console.error(`line ${i}`); process.exitCode = 7;\n');
  const shim = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const launch = () => {
    const errFile = path.join(root, "stderr.txt");
    const fd = fs.openSync(errFile, "w");
    try {
      const r = spawnSync("bash", [path.join(root, "tools/mcp/apex-tools-mcp.sh")], {
        encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", fd],
        env: { ...cleanEnv(), PATH: `${bin}:${process.env.PATH}`, TMPDIR: tmp, APEX_MCP_PREFLIGHT_SECS: "0" },
      });
      return { ...r, err: fs.readFileSync(errFile, "utf8") };
    } finally { fs.closeSync(fd); }
  };
  const realAwk = execFileSync("sh", ["-c", "command -v awk"], { encoding: "utf8" }).trim();
  shim("awk", `sleep 1\nexec "${realAwk}" "$@"`);
  const ok = launch();
  assert.equal(ok.status, 7, ok.err);
  assert.equal(ok.stdout, "out\n");
  assert.equal(ok.err, Array.from({ length: 50 }, (_, i) => `line ${i}\n`).join(""));
  assert.deepEqual(fs.readdirSync(tmp), [], "temp dir left after a normal exit");

  shim("mkfifo", "exit 1");
  const failed = launch();
  assert.notEqual(failed.status, 0);
  assert.equal(failed.stdout, "", "node must not start without its stderr pipe");
  assert.deepEqual(fs.readdirSync(tmp), [], "temp dir left after a failed mkfifo");
});

// SKIP-OK: the test uses Linux ps to identify the wrapper's direct child.
for (const [name, entry] of [["apex-tools-mcp.sh", "apex-tools-mcp.mjs"], ["js-debugger-mcp.sh", "js-debugger-cli.mjs"]])
test(`SIGTERM to the ${name} pid alone makes node exit (#8565 row 1, #16050)`, { skip: process.platform !== "linux" }, async () => {
  // stdin is a FIFO this test holds open: a spawn "pipe" is a socketpair that
  // reads EOF when bash dies, which ends node by the stdio-close path and would
  // pass on the old wrapper too. Only the forwarded signal may end node here.
  const fifo = path.join(mkTmpDir("apex-sig-"), "stdin");
  execFileSync("mkfifo", [fifo]);
  const inFd = fs.openSync(fifo, "r+");
  const w = spawn("bash", [path.join(ROOT, "tools/mcp", name), "serve"], {
    stdio: [inFd, "pipe", "pipe"], env: { ...cleanEnv(), APEX_MCP_PREFLIGHT_SECS: "0" },
  });
  w.stderr.resume();
  let nodePid = 0;
  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("no initialize reply in 30 s")), 30_000);
      let out = "";
      w.stdout.on("data", (d) => {
        out += d;
        if (out.includes('"id":1')) { clearTimeout(t); resolve(); }
      });
      w.on("exit", () => { clearTimeout(t); reject(new Error("wrapper exited early")); });
      fs.writeSync(inFd, `${JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "1" } },
      })}\n`);
    });
    const children = execFileSync("ps", ["--ppid", String(w.pid), "-o", "pid=,args="], { encoding: "utf8", timeout: 5000 });
    const nodeChild = children.split("\n").find(line => line.includes(entry));
    nodePid = Number(nodeChild?.trim().split(/\s+/, 1)[0]) || 0;
    assert.ok(nodePid, "node child of the wrapper");
    process.kill(w.pid, "SIGTERM");
    const deadline = Date.now() + 2_000;
    while (alive(nodePid) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    assert.equal(alive(nodePid), false, "node outlived the wrapper's SIGTERM by 2 s");
  } finally {
    if (nodePid && alive(nodePid)) process.kill(nodePid, "SIGKILL");
    if (w.exitCode === null) w.kill("SIGKILL");
    fs.closeSync(inFd);
  }
});

test("an unknown flag exits 2 before the dry run, and every flag a caller passes still parses (#10980)", async () => {
  const r = run(["--dry-run", "--totally-unknown-flag"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(r.stdout, "", "no report: a typo is not a passed smoke run");
  assert.equal(r.stderr, 'mcp-smoke: unknown argument "--totally-unknown-flag" (see --help)\n');
  const { unknownArg } = await import("../../tools/mcp/mcp-smoke.mjs");
  // ensure-mcp-ready.sh passes none; apex-tools-mcp.sh smoke forwards these; the --real cases above use the rest.
  assert.equal(unknownArg([]), null);
  assert.equal(unknownArg(["--dry-run", "--json", "--mcp-json=x.json"]), null);
  assert.equal(unknownArg(["--real", "--browser", "--no-write", "--only=apex_status", "--timeout=30"]), null);
  assert.equal(unknownArg(["--only", "apex_status"]), "--only", "the value form is --only=…");
});

test("a missing --mcp-json exits 2 with one stderr line, no stack (#10980)", () => {
  const r = run(["--dry-run", "--mcp-json=/no/such/file.json"]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "mcp-smoke: cannot read --mcp-json /no/such/file.json: no such file\n", "one line, no stack");
});

// #11517 m3: the failure cause survives into the row, warnings are pushed, and the written JSON names itself.
test("a launch that dies carries its stderr in the row; a blocked launch is a warning; out is in the written JSON", (t) => {
  const dir = fs.mkdtempSync(path.join(ROOT, "scratch/mcp-smoke-cause-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = path.join(dir, "mcp.json");
  fs.writeFileSync(config, JSON.stringify({ mcpServers: {
    dying: { command: process.execPath, args: ["-e", "process.stderr.write('BOOM-CAUSE: missing thing\\n'); process.exit(4)"] },
    browserstack: { command: process.execPath, args: ["-e", "process.exit(4)"] },
  } }));
  const r = run(["--json", `--mcp-json=${config}`], { BROWSERSTACK_USERNAME: "", BROWSERSTACK_ACCESS_KEY: "" });
  const report = JSON.parse(r.stdout);
  const dying = report.launch.find((l) => l.server === "dying");
  assert.equal(dying.pass, false);
  assert.equal(dying.why, "exited 4 before tools/list answered");
  assert.equal(dying.stderr.split("\n").filter((l) => l === "BOOM-CAUSE: missing thing").length, 1, "the stderr is in the row");
  assert.equal(report.warnings.filter((w) => w.split(" (")[0] === "launch browserstack not exercised: missing_credentials").length, 1, report.warnings.join("\n"));
  assert.equal(report.out, "artifacts/logs/mcp-smoke.json");
  const written = JSON.parse(fs.readFileSync(path.join(ROOT, report.out), "utf8"));
  assert.equal(written.out, "artifacts/logs/mcp-smoke.json", "out is set before the write");
  assert.ok(Array.isArray(written.warnings) && written.warnings.length >= 1);
});

test("--real: a failing list-tools keeps its exit status and stderr in a row instead of a TypeError", async () => {
  const { catalogOf } = await import("../../tools/mcp/mcp-smoke.mjs");
  const bad = catalogOf({ status: 1, stdout: "", stderr: "Error: Cannot find module 'x'\n" });
  assert.equal(bad.catalog, undefined);
  assert.equal(bad.row.tool, "list-tools");
  assert.equal(bad.row.pass, false);
  assert.equal(bad.row.status, 1);
  assert.equal(bad.row.why.split(" (")[0], "apex-tools-mcp list-tools exit 1: unparseable catalog");
  assert.equal(bad.row.stderr, "Error: Cannot find module 'x'\n");
  assert.equal(catalogOf({ status: 0, stdout: "{}", stderr: "" }).row.why, "apex-tools-mcp list-tools exit 0: no catalog array");
  assert.equal(catalogOf({ status: null, signal: "SIGTERM", stdout: "", stderr: "" }).row.why.split(":")[0], "apex-tools-mcp list-tools signal SIGTERM");
  assert.deepEqual(catalogOf({ status: 0, stdout: "[{\"name\":\"a\"}]" }).catalog, [{ name: "a" }]);
});

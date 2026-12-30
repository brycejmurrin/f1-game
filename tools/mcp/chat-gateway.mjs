#!/usr/bin/env node
// @doc Portable namespaced chat MCP gateway with serialized browser ownership and explicit release.
// @skill mcp-probe
import path from 'node:path';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {ListToolsRequestSchema,CallToolRequestSchema, ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema, ReadResourceRequestSchema, ToolListChangedNotificationSchema,
  ErrorCode, McpError} from '@modelcontextprotocol/sdk/types.js';
import {compareGatewayCatalog, contractInputSchema, doctorWithCatalog, hostToolNamesSchema, parseHostSnapshot} from './doctor-catalog.mjs';
import {apexBrowserRunnerCanCancel, apexJobNeedsCleanupDetail, apexJobUsesBrowser, BROWSER_LEASE_ID,
  BROWSER_LEASE_META, BROWSER_WRAPPER_META, EXTERNAL_BROWSER_ENDPOINTS, isBrowserListing} from './apex-job-browser-policy.mjs';
import {createCapturePilot} from './capture-pilot.mjs';
import {validCaptureRequestId} from './job-admission.mjs';
import {resolveWorkflow} from './apex-workflows.mjs';
import {presentMcpResult} from '../agent/output.mjs';
import { isMain } from "../lib/is-main.mjs";

export const UPSTREAMS = ['apex-tools','apex-lsp','js-debugger','playwright-official','chrome-devtools'];
export const RELEASE = 'f1_gateway_browser_release';
export const BROWSER_STATUS = 'f1_gateway_browser_status';
export const CONTRACT = 'f1_gateway_contract';
const PILOT_HEALTH = 'f1_pilot_health';
export const TIMING_META = 'apex/gateway-timing';
export const OUTCOME_META = 'apex/gateway-outcome';
const GATEWAY_INFO = {name: 'apex-chat-gateway', version: '1.0.0'};
const BROWSER_TARGETS = {apex: 'apex-tools', playwright: 'playwright-official', devtools: 'chrome-devtools'};
const READ_ONLY = {readOnlyHint: true, idempotentHint: true, openWorldHint: false};
const OWNER_RECEIPT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DEBUG_CHROME = 'apex_tools__apex_debug_chrome';
const DEBUG_LEASE_TOOLS = new Set([
  DEBUG_CHROME, 'js_debugger__debugger_attach',
  'js_debugger__debugger_control', 'js_debugger__debugger_detach',
]);
const CATALOG_CHANGED = new Error('Upstream catalog changed during discovery');
const CATALOG_NOTIFY_MS = 25;
export const GATEWAY_TOOLS = new Map([
  [RELEASE, {
    name: RELEASE,
    description: 'Close this gateway session’s active browser client and release ownership. Pass ifOwner from browser status to require the same observed owner. Detach debugger first. A running Apex browser job or shared debug browser must finish or stop first.',
    inputSchema: {type: 'object', properties: {
      ifOwner: {type: 'string', minLength: 36, maxLength: 36, pattern: OWNER_RECEIPT.source},
    }, additionalProperties: false},
  }],
  [BROWSER_STATUS, {
    name: BROWSER_STATUS,
    description: 'Observe whether this gateway session can use Apex, Playwright, or DevTools. Reports the owner and cleanup state without launching or releasing a browser.',
    inputSchema: {type: 'object', additionalProperties: false, required: ['target'], properties: {
      target: {type: 'string', enum: Object.keys(BROWSER_TARGETS)},
    }},
    annotations: READ_ONLY,
  }],
  [CONTRACT, {
    name: CONTRACT,
    description: 'Report the running gateway catalog and compare it with observed host tool names and optional input-schema digests. Does not execute the tools it lists.',
    inputSchema: contractInputSchema,
    annotations: READ_ONLY,
  }],
]);
const PREFIXES = UPSTREAMS.map(name => [name.replaceAll('-', '_') + '__', name]);
const APEX = 'apex-tools';
const APEX_HELP = 'apex_tools__apex_help';
// #12798 L2: every bound sits under the caller's own limits (the host's 120 s call limit, the connector's 20 s
// connect limit), so a slow or queued call ends in a gateway answer, never a bare client-side timeout.
export const TOOL_TIMEOUT = 110000;
/** Longest a call waits for its turn in the ordered or LSP queue before a structured `busy` answer. */
export const QUEUE_WAIT_MS = 15000;
/** Kept per-call queue-wait log (orderedWaitMs / lspWaitMs), JSON lines; rotated once at start past the cap. */
export const WAIT_LOG = 'artifacts/logs/chat-gateway-waits.jsonl';
const WAIT_LOG_MAX_BYTES = 4 * 1024 * 1024;
const MAX_STATUS_WAITS = 4;
const APEX_BACKGROUND = new Set(['apex_profile', 'apex_hud_shot', 'apex_hud_survey', 'apex_hud_mock', 'apex_capture_set']);
const APEX_READS = new Set(['apex_tools__apex_status', 'apex_tools__apex_job_status',
  'apex_tools__apex_catalog', APEX_HELP, 'apex_tools__apex_evidence_pack',
  'apex_tools__apex_evidence_compare', 'apex_tools__apex_track_model_usage', 'apex_tools__apex_sim_trace',
  'apex_tools__apex_harness_sessions', 'apex_tools__apex_harness_issue', 'apex_tools__apex_harness_inbox']);

// #12228: the vendor tools are listed as apex_harness {op}; the three read ops and a cursor-cloud control keep
// the direct path their own names had.
const APEX_HARNESS = 'apex_tools__apex_harness';
const HARNESS_READ_OPS = new Set(['sessions', 'issue', 'inbox']);
const harnessOp = (name, args) => name === APEX_HARNESS ? args?.op : undefined;

function mayStartSurveyJob(route, args) {
  return route.original === 'apex_shot_survey' || (route.original === 'apex_track' && args.op === 'survey');
}

function textResult(text, isError = false) {
  return { ...(isError ? {isError} : {}), content: [{type: 'text', text}] };
}

function structuredResult(body) {
  return {content: [{type: 'text', text: JSON.stringify(body)}], structuredContent: body};
}

function inputProperties(name) {
  if (name === 'apex_tools__apex_doctor') return {hostToolNames: hostToolNamesSchema};
  if (!DEBUG_LEASE_TOOLS.has(name)) return null;
  return {ifOwner: {type: 'string', pattern: OWNER_RECEIPT.source,
    description: name === DEBUG_CHROME
      ? 'Current unowned browser receipt for start, or current owned receipt after detach for stop.'
      : 'Current browser ownership receipt. Refresh after attach or detach.'}};
}

function addInputProperties(inputSchema, properties) {
  const projected = {...inputSchema.properties, ...properties};
  if (Object.hasOwn(properties, 'ifOwner')) delete projected.expectedLaunchId;
  return {...inputSchema, properties: projected};
}

function apexOccupancy(status) {
  if (status?.ok !== true || typeof status.lock?.held !== 'boolean' ||
      typeof status.debugChrome?.up !== 'boolean' || typeof status.chromeDaemon?.up !== 'boolean') {
    return {state: 'unknown', reason: 'host_status_unverified'};
  }
  if (status.browserJob != null) return {state: 'blocked', reason: 'host_apex_job'};
  if (status.debugChrome.up) return {state: 'blocked', reason: 'shared_debug_chrome'};
  if (status.chromeDaemon.up) return {state: 'blocked', reason: 'chrome_daemon'};
  if (status.testBg?.browserRunning?.length) return {state: 'blocked', reason: 'host_browser_suite'};
  if (status.playwright?.busy) return {state: 'blocked', reason: 'host_playwright'};
  if (status.sessions?.garage) return {state: 'blocked', reason: 'garage_session'};
  if (status.sessions?.track) return {state: 'blocked', reason: 'track_session'};
  if (status.lock.held) return {state: 'blocked', reason: 'host_browser_lock'};
  return {state: 'clear', reason: null};
}

// The hosted canary and pilot health must agree before reporting a free worker.
export function captureOccupancy(capture) {
  const occupancy = apexOccupancy(capture);
  if (occupancy.state !== 'clear') return occupancy;
  if (!Object.hasOwn(capture, 'browserJob') || !Array.isArray(capture.testBg?.browserRunning) ||
      capture.testBg.error || typeof capture.playwright?.busy !== 'boolean') {
    return {state: 'unknown', reason: 'host_status_unverified'};
  }
  if (capture.playwright.suite) return {state: 'blocked', reason: 'host_playwright'};
  return occupancy;
}

function sameDebugChrome(lease, status) {
  return !!lease?.debugLaunch && status?.debugChrome?.up === true &&
    status.debugChrome.launchId === lease.debugLaunch.id && status.debugChrome.endpoint === lease.debugLaunch.endpoint;
}

function usesSharedDebugChrome(lease, upstream, status) {
  const env = EXTERNAL_BROWSER_ENDPOINTS[upstream];
  return !!env && sameDebugChrome(lease, status) && process.env[env] === lease.debugLaunch.endpoint;
}

function resultBody(response) {
  let body = response.structuredContent;
  if (!body) for (const block of response.content || []) {
    if (block.type !== 'text') continue;
    try { body = JSON.parse(block.text); break; } catch { /* ordinary error text */ }
  }
  return body?.summary?.structuredContent ?? body?.summary?.content?.[0]?.data ?? body;
}

function preflightRefusal(response, body) {
  return response.isError && ['bad_args', 'local_only', 'path_escaped', 'jobs_busy', 'job_running',
    'lock_held', 'debug_chrome_up', 'chrome_daemon_up', 'playwright_live'].includes(body?.error);
}

function isCaptureStart(route, args) {
  return route.original === 'apex_capture_set' ||
    (route.original === 'apex_job_start' && args.kind === 'capture_shot');
}

function captureStartDidNotLaunch(route, args, body) {
  return isCaptureStart(route, args) && typeof args.requestId === 'string' &&
    (body?.reused === true || body?.requestState === 'not_started');
}

function isSavedOutput(name, schema) {
  return /^_*output_read$/.test(name) && schema?.required?.includes('artifact') &&
    schema.properties?.format?.enum?.includes('original');
}

function browserEffect(route, args) {
  if (isSavedOutput(route.original, route.tool.inputSchema)) return null;
  if (route.upstream !== APEX) {
    // Only the synthetic dispatcher resolves descriptions locally. A native tool can share its name.
    if (route.dispatch && args.describe === true) return null;
    if (route.wrapper === 'release' ||
        (route.wrapper === 'managed' && isBrowserListing(route.upstream, route.original, args))) return null;
    return Object.hasOwn(EXTERNAL_BROWSER_ENDPOINTS, route.upstream) ? 'session' : null;
  }
  if (args.dryRun === true) return null;
  if (route.original === 'apex_job_start') return apexJobUsesBrowser(args.kind) ? 'job' : null;
  if (route.original === 'apex_debug_chrome') return args.action === 'start' ? 'debug-chrome' : null;
  if (route.original === 'apex_eval' && args.vm === true) return null;
  if (route.original === 'apex_shot_survey') return args.reports == null ? 'session' : null;
  if (['apex_track', 'apex_garage'].includes(route.original) && ['status', 'close'].includes(args.op ?? 'status')) return null;
  if (APEX_BACKGROUND.has(route.original) && (route.original === 'apex_profile' || args.async !== false)) return 'job';
  if (apexBrowserRunnerCanCancel(route.original)) return 'session';
  return /^Browser\b/i.test(route.tool.description || '') ? 'session' : null;
}

function isStatusWait(name, args) {
  return name === 'apex_tools__apex_job_status' && typeof args.jobId === 'string' && args.jobId.length > 0 &&
    Number.isInteger(args.wait) && args.wait > 0 && args.wait <= 300;
}

/** The answer a call gets when its queue stays held past the wait bound: it was not dispatched. */
export function busyResult(lane, ahead, waitedMs) {
  const retryAfterSec = Math.min(60, Math.max(5, 5 * ahead));
  return {...structuredResult({ok: false, error: 'busy', lane, ahead, waitedMs: Math.round(waitedMs), retryAfterSec,
    message: `busy, retry after ${retryAfterSec} s: ${ahead} call(s) ahead in the ${lane} queue. This call was not dispatched.`}),
  isError: true};
}

async function prepareWaitLog(file) {
  try {
    await fs.promises.mkdir(path.dirname(file), {recursive: true});
    const size = await fs.promises.stat(file).then(stat => stat.size, () => 0);
    if (size > WAIT_LOG_MAX_BYTES) await fs.promises.rename(file, file + '.1');
    return true;
  } catch { return false; }
}

async function withDeadline(action, ms, message = 'discovery timed out') {
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  try { return await Promise.race([action, deadline]); }
  finally { clearTimeout(timer); }
}

function recordTiming(timing, key, start) {
  timing.spans[key] = (timing.spans[key] ?? 0) + Math.max(0, timing.now() - start);
}

function measure(timing, key, run) {
  if (!timing) return run();
  return measureStage(timing, key, run);
}

async function measureStage(timing, key, run) {
  const start = timing.now();
  try { return await run(); }
  finally { recordTiming(timing, key, start); }
}

function errorWithMeta(error, key, value) {
  // The SDK can fan out one disconnect Error instance to several pending calls.
  const failure = error instanceof Error
    ? Object.create(Object.getPrototypeOf(error), Object.getOwnPropertyDescriptors(error))
    : new Error(String(error));
  const existing = failure.data;
  const data = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing :
    existing === undefined ? {} : {upstreamData: existing};
  failure.data = {...data, [key]: value};
  return failure;
}

export async function createGateway({
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  connect, discoveryTimeoutMs = 20000, now = () => performance.now(),
  captureWorkerUrl = process.env.APEX_CAPTURE_WORKER_URL, queueWaitMs = QUEUE_WAIT_MS,
  // An injected `connect` is a test fixture: it keeps no log unless a path is given.
  waitLog = connect ? null : path.join(root, WAIT_LOG),
} = {}) {
  const clients = new Map(), listings = new Map();
  const guardedDebugStopTools = new WeakSet();
  const capturePilot = captureWorkerUrl ? createCapturePilot(captureWorkerUrl) : null;
  const lanes = {ordered: {tail: Promise.resolve(), depth: 0}, lsp: {tail: Promise.resolve(), depth: 0}};
  const waitLogReady = waitLog ? prepareWaitLog(waitLog) : null;
  let owner = null, ownerReceipt = randomUUID(), debugAttached = false, closed = false, waits = 0;
  let catalogNotifyTimer, downstreamInitialized = false;
  const configured = connect ? null : JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8')).mcpServers;

  function setOwner(next) {
    if (owner === next) return;
    owner = next;
    ownerReceipt = randomUUID();
  }

  function setDebugAttached(next) {
    if (debugAttached === next) return;
    debugAttached = next;
    ownerReceipt = randomUUID();
  }

  const ownsUpstream = name => owner?.upstream === name || (name === 'js-debugger' && debugAttached);

  function notifyCatalogChange() {
    if (closed || !downstreamInitialized || catalogNotifyTimer) return;
    catalogNotifyTimer = setTimeout(() => {
      catalogNotifyTimer = undefined;
      if (closed || !downstreamInitialized) return;
      void server.sendToolListChanged().catch(() => {});
    }, CATALOG_NOTIFY_MS);
  }

  function evictFamily(name) {
    const listing = listings.get(name);
    if (!listing) return false;
    listings.delete(name);
    listing.controller.abort(CATALOG_CHANGED);
    return true;
  }

  async function connectUpstream(name) {
    if (connect) return withDeadline(Promise.resolve().then(() => connect(name)), discoveryTimeoutMs);
    const config = configured[name];
    if (!config || config.type !== 'stdio') throw new Error('Expected configured stdio upstream: ' + name);
    const client = new Client({name: 'apex-chat-gateway', version: '1.0.0'});
    const transport = new StdioClientTransport({command: config.command, args: config.args, cwd: root,
      env: {...process.env, npm_config_prefer_offline: process.env.npm_config_prefer_offline || 'true'}, stderr: 'pipe'});
    transport.stderr?.on('data', () => {});
    try { await client.connect(transport, {timeout: discoveryTimeoutMs}); return client; }
    catch (error) { await transport.close(); throw error; }
  }

  async function upstream(name) {
    if (closed) throw new Error('Gateway is closed');
    const cached = clients.get(name);
    if (cached) {
      const client = await cached;
      if (!ownsUpstream(name) && client instanceof Client && !client.transport && clients.get(name) === cached) {
        clients.delete(name);
        if (evictFamily(name)) notifyCatalogChange();
      }
    }
    if (closed) throw new Error('Gateway is closed');
    if (!clients.has(name)) {
      const pending = connectUpstream(name).then(client => {
        client.setNotificationHandler?.(ToolListChangedNotificationSchema, () => {
          if (closed || clients.get(name) !== pending) return;
          evictFamily(name);
          notifyCatalogChange();
        });
        const onclose = client.onclose;
        client.onclose = () => {
          onclose?.call(client);
          if (closed || clients.get(name) !== pending) return;
          // Leave unresolved stateful connections available for explicit release.
          if (ownsUpstream(name) || evictFamily(name)) notifyCatalogChange();
        };
        return client;
      }).catch(error => {
        if (clients.get(name) === pending) clients.delete(name);
        throw error;
      });
      clients.set(name, pending);
    }
    return clients.get(name);
  }

  async function listUpstream(name, prefix, client, signal) {
    if (process.env.APEX_CHAT_MCP_DIAGNOSTICS === '1') process.stderr.write('catalog ' + name + '\n');
    const routes = new Map(), seen = new Set();
    let cursor;
    do {
      signal.throwIfAborted();
      const list = await client.listTools(cursor === undefined ? undefined : {cursor}, {signal, timeout: discoveryTimeoutMs});
      signal.throwIfAborted();
      for (const tool of list.tools) {
        const key = prefix + tool.name;
        if (routes.has(key)) throw new Error('Duplicate tool: ' + key);
        const exposed = {...tool, name: key};
        // Connector argument projection needs a flat object. The saved-output
        // wrapper still enforces its native per-format constraints on each call.
        if (isSavedOutput(tool.name, tool.inputSchema) && tool.inputSchema.allOf) {
          const {allOf: _formatConstraints, ...inputSchema} = tool.inputSchema;
          exposed.inputSchema = inputSchema;
        }
        if (key === DEBUG_CHROME && tool.inputSchema?.properties?.expectedLaunchId) guardedDebugStopTools.add(exposed);
        const properties = inputProperties(key);
        if (properties) exposed.inputSchema = addInputProperties(exposed.inputSchema, properties);
        const wrapper = Object.hasOwn(EXTERNAL_BROWSER_ENDPOINTS, name) ? tool._meta?.[BROWSER_WRAPPER_META] : undefined;
        if (wrapper) {
          const meta = {...tool._meta};
          delete meta[BROWSER_WRAPPER_META];
          if (Object.keys(meta).length) exposed._meta = meta;
          else delete exposed._meta;
        }
        const dispatch = wrapper === 'dispatch' || wrapper === 'managed-dispatch';
        routes.set(key, {upstream: name, original: tool.name, tool: exposed, dispatch,
          wrapper: wrapper === 'managed-dispatch' ? 'managed' : wrapper});
      }
      cursor = list.nextCursor;
      if (cursor !== undefined && seen.has(cursor)) throw new Error('Repeated catalog cursor');
      if (cursor !== undefined) seen.add(cursor);
    } while (cursor !== undefined);
    return routes;
  }

  function familyListing(prefix, name, client) {
    const cached = listings.get(name);
    if (cached?.client === client) return cached;
    const listing = {client, controller: new AbortController(),
      transport: client instanceof Client ? client.transport : undefined};
    listings.set(name, listing);
    listing.promise = withDeadline(listUpstream(name, prefix, client, listing.controller.signal), discoveryTimeoutMs)
      .then(routes => Object.assign(listing, {routes})).catch(error => {
        if (listings.get(name) === listing) listings.delete(name);
        listing.controller.abort();
        throw new Error(name + ' catalog unavailable: ' + error.message, {cause: error});
      });
    return listing;
  }

  async function family(prefix, name) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const listing = familyListing(prefix, name, await upstream(name));
      try {
        const catalog = await listing.promise;
        if (listings.get(name) === catalog) return catalog;
      } catch (error) {
        if (listing.controller.signal.reason !== CATALOG_CHANGED) throw error;
      }
    }
    throw new Error(name + ' catalog changed repeatedly during discovery');
  }

  function catalogStillCurrent(name, catalog) {
    return listings.get(name) === catalog && (!(catalog.client instanceof Client) ||
      (catalog.transport != null && catalog.client.transport === catalog.transport));
  }

  async function catalogSnapshot(currentOnly = true) {
    const snapshots = await Promise.allSettled(PREFIXES.map(([prefix, name]) => family(prefix, name)));
    const routes = new Map(), catalogs = new Map(), unavailable = [];
    for (const [index, snapshot] of snapshots.entries()) {
      const name = PREFIXES[index][1];
      if (snapshot.status === 'fulfilled' && (!currentOnly || catalogStillCurrent(name, snapshot.value))) {
        catalogs.set(name, snapshot.value);
        for (const [key, route] of snapshot.value.routes) routes.set(key, route);
      } else {
        unavailable.push(name);
        if (snapshot.status === 'rejected' && process.env.APEX_CHAT_MCP_DIAGNOSTICS === '1') {
          process.stderr.write(snapshot.reason.message + '\n');
        }
      }
    }
    for (const [name, tool] of GATEWAY_TOOLS) routes.set(name, {tool});
    if (capturePilot) {
      for (const [name, tool] of capturePilot.tools) routes.set(name, {tool});
      routes.set(PILOT_HEALTH, {tool: {name: PILOT_HEALTH,
        description: 'Read debugger ownership and dedicated capture-worker readiness without starting a browser.',
        inputSchema: {type: 'object', additionalProperties: false}, annotations: READ_ONLY}});
    }
    return {routes, unavailable, catalogs};
  }

  async function routeFor(name) {
    const scope = PREFIXES.find(([prefix]) => name.startsWith(prefix));
    if (scope) {
      const upstreamName = scope[1];
      const unavailable = () => new McpError(ErrorCode.InternalError, 'Upstream catalog unavailable', {
        reason: 'catalog_unavailable', [OUTCOME_META]: {stage: 'discovery', dispatch: 'not_dispatched'},
        upstream: upstreamName,
      });
      let catalog;
      try { catalog = await family(...scope); }
      catch { throw unavailable(); }
      const route = catalog.routes.get(name);
      if (route) return {...route, catalog};
      if (!catalogStillCurrent(upstreamName, catalog)) throw unavailable();
    }
    throw new McpError(ErrorCode.InvalidParams, 'Unknown tool: ' + name);
  }

  function routeClient(route) {
    if (listings.get(route.upstream) !== route.catalog) {
      throw new McpError(ErrorCode.InternalError, 'Upstream catalog changed before dispatch', {reason: 'catalog_changed'});
    }
    return route.catalog.client;
  }

  async function callLeaf(client, route, args, options, timing) {
    try {
      return await measure(timing, 'upstreamMs', () => client.callTool({name: route.original, arguments: args}, undefined, options));
    } catch (error) {
      if (error instanceof McpError && [ErrorCode.ConnectionClosed, ErrorCode.RequestTimeout].includes(error.code)) {
        throw errorWithMeta(error, OUTCOME_META, {stage: 'upstream', dispatch: 'outcome_unknown'});
      }
      throw error;
    }
  }

  async function dispatch(route, args, signal, timing) {
    signal?.throwIfAborted();
    const client = routeClient(route);
    // A status wait shares the cap: the Apex leaf refuses a `wait` over 45 s (JOB_STATUS_WAIT_MAX), well inside it.
    return callLeaf(client, route, args, {timeout: TOOL_TIMEOUT, ...(signal ? {signal} : {})}, timing);
  }

  async function observeApex(name, args = {}, catalog) {
    const key = 'apex_tools__' + name;
    const route = catalog ? catalog.routes.get(key) : await routeFor(key);
    if (!route) return null;
    const properties = route.tool.inputSchema?.properties;
    if (properties?.outputLevel) args = {...args, outputLevel: 'full'};
    const summary = name === 'apex_job_status' && args.detail === 'summary' && properties?.detail?.enum?.includes('summary');
    if (name === 'apex_job_status' && !summary) {
      const {detail: _detail, ...statusArgs} = args;
      args = properties?.image ? {...statusArgs, image: false} : statusArgs;
    }
    const client = catalog ? catalog.client : routeClient(route);
    const response = await withDeadline(client.callTool({name, arguments: args}, undefined, {timeout: discoveryTimeoutMs}),
      discoveryTimeoutMs, 'Apex observation timed out');
    if (catalog && response.isError) return null;
    const body = resultBody(response);
    return summary && typeof body?.cleanupPending !== 'boolean' ? null : body;
  }

  async function observeBrowserHost(lease) {
    const status = await observeApex('apex_status');
    if (lease?.guard !== 'debug-chrome' && status?.debugChrome?.up !== true) return status;
    const direct = await observeApex('apex_debug_chrome', {action: 'status'});
    if (direct?.ok !== true || typeof direct.out?.running !== 'boolean') {
      throw new Error('Direct debug Chrome status is unavailable');
    }
    const {running, chromeAlive, cdpResponding, targets, endpoint, launchId} = direct.out;
    const exited = chromeAlive === false && cdpResponding === false && targets?.error === 'ECONNREFUSED';
    if ((running && !exited) || cdpResponding === true) {
      return {...status, debugChrome: {...status?.debugChrome, up: true, endpoint, launchId}};
    }
    if (status?.debugChrome?.up !== false) throw new Error('Debug Chrome status disagrees with Apex');
    return status;
  }

  async function apexCleanup(lease, status) {
    const occupancy = apexOccupancy(status);
    if (occupancy.state !== 'clear' || lease?.guard !== 'job') return occupancy;
    if (!lease.jobId) return status.browserJob === null ? occupancy : {state: 'unknown', reason: 'job_unverified'};
    let job = await observeApex('apex_job_status', {jobId: lease.jobId, detail: 'summary'});
    const needsCleanupDetail = job?.jobId === lease.jobId && job.cleanupNeedsDetail === true;
    const needsStatusDetail = job?.jobId === lease.jobId && job.statusNeedsDetail === true;
    if ((needsCleanupDetail || needsStatusDetail) && job.cleanupPending !== true) {
      const detail = await observeApex('apex_job_status', {jobId: lease.jobId});
      job = needsStatusDetail || detail?.state === job.state ? detail : null;
    }
    if (job?.jobId !== lease.jobId) return {state: 'unknown', reason: 'job_unverified'};
    if (job.cleanupPending === true) return {state: 'blocked', reason: 'job_cleanup_pending', jobState: job.state};
    const needsCleanupProof = needsCleanupDetail || (needsStatusDetail && apexJobNeedsCleanupDetail(job));
    const verified = job.kind === 'capture_shot' && job.cleanupVerified === true;
    if (!verified && (job.out?.cleanupComplete === false || (needsCleanupProof && job.out?.cleanupComplete !== true))) {
      return {state: 'unknown', reason: 'job_cleanup_unverified', jobState: job.state};
    }
    if (['starting', 'running'].includes(job.state)) return {state: 'blocked', reason: 'job_running', jobState: job.state};
    if (['done', 'failed', 'cancelled'].includes(job.state)) return {...occupancy, jobState: job.state};
    return {state: 'unknown', reason: 'job_unverified'};
  }

  async function browserStatus(args, signal) {
    if (typeof args?.target !== 'string' || !Object.hasOwn(BROWSER_TARGETS, args.target) || Object.keys(args).length !== 1) {
      throw new McpError(ErrorCode.InvalidParams, 'Browser status needs target: apex, playwright, or devtools');
    }
    const lease = owner, observedReceipt = ownerReceipt;
    const target = BROWSER_TARGETS[args.target];
    let status, cleanup;
    try {
      status = await observeBrowserHost(lease);
      cleanup = await apexCleanup(lease, status);
    } catch {
      cleanup = {state: 'unknown', reason: status ? 'job_unverified' : 'host_status_unverified'};
    }
    signal?.throwIfAborted();
    let readiness = cleanup.state === 'clear' ? 'ready' : cleanup.state;
    let blocker = cleanup.reason;
    const ownerChanged = ownerReceipt !== observedReceipt;
    if (ownerChanged) {
      readiness = 'unknown';
      blocker = 'owner_changed';
    } else if (usesSharedDebugChrome(lease, target, status)) {
      readiness = 'ready';
      blocker = null;
    } else if (debugAttached && cleanup.state === 'clear') {
      readiness = 'blocked';
      blocker = 'debugger_attached';
    } else if (lease && !lease.guard && lease.upstream !== target) {
      readiness = 'blocked';
      blocker = 'gateway_browser_owner';
    } else if (lease?.upstream === target && lease.uncertain && cleanup.state === 'clear') {
      readiness = 'unknown';
      blocker = 'gateway_browser_outcome_unknown';
    } else if (lease?.upstream === target && !lease.guard && !lease.uncertain && lease.leaseId &&
        status?.lock?.held === true && status.lock.tool === target && status.lock.leaseId === lease.leaseId &&
        (blocker === 'host_browser_lock' || (target === 'playwright-official' && blocker === 'host_playwright'))) {
      readiness = 'ready';
      blocker = null;
    }
    return structuredResult({
      target: args.target, readiness, blocker,
      owner: lease && {family: lease.upstream, guard: lease.guard, ...(lease.jobId && {jobId: lease.jobId})},
      ownerReceipt: ownerChanged ? null : observedReceipt,
      debuggerAttached: !!debugAttached,
      releaseBlocker: debugAttached ? 'debugger_attached' : lease?.guard ? cleanup.reason : null,
      cleanup,
      host: status?.ok === true ? {
        lockHeld: status.lock?.held ?? null, lockTool: status.lock?.tool ?? null, browserJob: status.browserJob ?? null,
        debugChromeUp: status.debugChrome?.up ?? null, chromeDaemonUp: status.chromeDaemon?.up ?? null,
        playwrightBusy: status.playwright?.busy ?? null,
        browserSuites: status.testBg?.browserRunning?.length ?? null,
      } : null,
      observedAt: new Date().toISOString(),
    });
  }

  async function gatewayContract(args, signal, timing) {
    let host;
    try { host = parseHostSnapshot(args); }
    catch (error) { throw new McpError(ErrorCode.InvalidParams, error.message); }
    // Keep the catalog and binding together even when the historical snapshot can no longer be verified.
    const {routes, unavailable, catalogs} = await measure(timing, 'discoveryMs', () => catalogSnapshot(false));
    const apexCatalog = catalogs.get(APEX);
    signal?.throwIfAborted();
    let apex = null, apexBinding = 'catalog_unavailable';
    if (apexCatalog) {
      let status;
      if (catalogStillCurrent(APEX, apexCatalog)) {
        try { status = await measure(timing, 'upstreamMs', () => observeApex('apex_status', {}, apexCatalog)); }
        catch { /* catalog availability is independent of the status read */ }
      }
      const server = status?.ok === true && status.server;
      if (!catalogStillCurrent(APEX, apexCatalog)) {
        apexBinding = 'connection_changed';
      } else if (!server || typeof server !== 'object' || Array.isArray(server)) {
        apexBinding = 'status_unavailable';
      } else {
        apexBinding = 'same_client';
        apex = {
          version: server.version ?? null, checkout: server.checkout ?? null,
          startedAt: server.startedAt ?? null, stale: server.stale ?? null,
        };
      }
    }
    signal?.throwIfAborted();
    // The Apex status await can invalidate other families too. Only Apex has
    // a binding field that describes whether retained rows are historical.
    for (const [name, catalog] of catalogs) {
      if (name === APEX || catalogStillCurrent(name, catalog)) continue;
      unavailable.push(name);
      for (const key of catalog.routes.keys()) routes.delete(key);
    }
    const counts = new Map([['gateway', 0], ...UPSTREAMS.map(name => [name, 0])]);
    for (const route of routes.values()) {
      const name = route.upstream ?? 'gateway';
      counts.set(name, counts.get(name) + 1);
    }
    const families = [...counts].map(([name, count]) => ({name, available: !unavailable.includes(name), count}));
    const tools = [...routes.values()].map(route => route.tool);
    return structuredResult({
      receiptVersion: 1, observedAt: new Date().toISOString(),
      gateway: GATEWAY_INFO, apex, apexBinding, families, ...compareGatewayCatalog(tools, unavailable, host, args.includeDigests),
    });
  }

  async function release(args) {
    const ifOwner = args?.ifOwner;
    if (!args || Object.keys(args).some(key => key !== 'ifOwner') ||
        (ifOwner !== undefined && (typeof ifOwner !== 'string' || !OWNER_RECEIPT.test(ifOwner)))) {
      throw new McpError(ErrorCode.InvalidParams, 'Browser release takes an optional ifOwner receipt from browser status');
    }
    if (ifOwner !== undefined && ifOwner !== ownerReceipt) {
      return {...structuredResult({ok: false, error: 'ownership_changed',
        message: 'Browser ownership changed. Read browser status for a fresh receipt.'}), isError: true};
    }
    if (debugAttached) {
      // An exited debug browser can leave the gateway's attachment flag behind.
      // Recover only a matching lease and independently prove both resources gone.
      if (ifOwner === undefined || owner?.guard !== 'debug-chrome') {
        return textResult('Detach the JavaScript debugger before releasing its browser.', true);
      }
      try {
        const occupancy = await apexCleanup(owner, await observeBrowserHost(owner));
        if (occupancy.state !== 'clear' || !await reconcileDebugAttachment()) {
          return textResult('Detach the JavaScript debugger before releasing its browser.', true);
        }
      } catch {
        return textResult('Debugger cleanup could not be verified. Ownership stays reserved.', true);
      }
    }
    if (owner) {
      const active = owner;
      if (active.guard) {
        try {
          if ((await apexCleanup(active, await observeBrowserHost(active))).state !== 'clear') {
            return textResult('Apex still owns its browser or cleanup is unresolved. Stop the debug browser or finish/cancel the job before releasing.', true);
          }
        } catch { return textResult('Apex browser cleanup could not be verified. Ownership stays reserved.', true); }
      }
      const client = clients.get(active.upstream);
      if (client) await (await client).close();
      clients.delete(active.upstream);
      if (evictFamily(active.upstream)) notifyCatalogChange();
      setOwner(null);
    }
    return textResult('Browser ownership released.');
  }

  const bindingFor = (route, client) => ({client, transport: route.catalog.transport});
  const matchesBinding = (binding, route, client) => binding && binding.client === client &&
    binding.transport === route.catalog.transport && (!(client instanceof Client) || binding.transport === client.transport);

  async function reconcileDebugAttachment() {
    const binding = debugAttached;
    if (!binding) return true;
    const route = await routeFor('js_debugger__debugger_state');
    const client = routeClient(route);
    if (!matchesBinding(binding, route, client)) return false;
    const result = await callLeaf(client, route, {probe: false}, {timeout: discoveryTimeoutMs});
    const state = resultBody(result);
    if (debugAttached !== binding || !catalogStillCurrent(route.upstream, route.catalog) || result.isError ||
        state?.connected !== false || state.paused !== false || state.target !== null) return false;
    setDebugAttached(false);
    return true;
  }

  async function browserAdmission(route, effect) {
    if (!effect) return {allowed: true, attached: false};
    if (!owner) return {allowed: !debugAttached, attached: false};
    if (owner.guard) {
      const current = owner;
      try {
        const status = await observeBrowserHost(current);
        if (usesSharedDebugChrome(current, route.upstream, status)) {
          return {allowed: true, attached: true};
        }
        if ((await apexCleanup(current, status)).state === 'clear' &&
            (!debugAttached || (current.guard === 'debug-chrome' && await reconcileDebugAttachment()))) {
          setOwner(null);
          return {allowed: true, attached: false};
        }
      } catch { /* failed observation cannot release the owner */ }
      return {allowed: false};
    }
    return {allowed: owner.upstream === route.upstream, attached: false};
  }

  async function orderedCall(name, args, signal, timing) {
    signal?.throwIfAborted();
    if (name === RELEASE) return release(args);
    const attaching = name === 'js_debugger__debugger_attach';
    const detaching = name === 'js_debugger__debugger_detach';
    let guardedStop = false;
    if (name === DEBUG_CHROME && Object.hasOwn(args, 'expectedLaunchId')) {
      throw new McpError(ErrorCode.InvalidParams, 'Use ifOwner from browser status to guard debug Chrome stop');
    }
    if (DEBUG_LEASE_TOOLS.has(name) && Object.hasOwn(args, 'ifOwner')) {
      const {ifOwner, ...forwarded} = args;
      if (typeof ifOwner !== 'string' || !OWNER_RECEIPT.test(ifOwner)) {
        throw new McpError(ErrorCode.InvalidParams, 'ifOwner must be a browser ownership receipt');
      }
      const startsChrome = name === DEBUG_CHROME && args.action === 'start';
      const expectedOwner = startsChrome ? owner === null && !debugAttached : owner?.guard === 'debug-chrome';
      if (ifOwner !== ownerReceipt || !expectedOwner) {
        return {...structuredResult({ok: false, error: 'ownership_changed'}), isError: true};
      }
      if (name === DEBUG_CHROME && !startsChrome && (args.action !== 'stop' || debugAttached)) {
        return textResult('Receipt-guarded stop requires a detached debugger on the owned browser.', true);
      }
      args = forwarded;
      if (name === DEBUG_CHROME && !startsChrome) {
        if (!owner.debugLaunch) return textResult('The browser startup identity is unresolved. Ownership stays reserved.', true);
        guardedStop = true;
        args.expectedLaunchId = owner.debugLaunch.id;
      }
      if (attaching) {
        try {
          if (!sameDebugChrome(owner, await observeBrowserHost(owner)) ||
              (args.endpoint !== undefined && args.endpoint !== owner.debugLaunch.endpoint)) {
            return textResult('The observed browser does not match the owned debug Chrome launch.', true);
          }
        } catch {
          return textResult('The owned debug Chrome launch could not be verified.', true);
        }
        args.endpoint = owner.debugLaunch.endpoint;
      }
    }
    const route = await measure(timing, 'discoveryMs', () => routeFor(name));
    if (guardedStop && !guardedDebugStopTools.has(route.tool)) {
      return textResult('The upstream cannot conditionally stop the owned debug Chrome launch.', true);
    }
    if (name === 'apex_tools__apex_doctor' && args.hostToolNames !== undefined) {
      const body = await doctorWithCatalog(root, args);
      return {...structuredResult(body), isError: !body.ok};
    }
    // The canonical route still gets the original call. Only browser policy
    // looks through the facade, so it recognizes surveys, durable capture sets,
    // request recovery, and runners that support cancellation.
    const capture = route.original === 'apex_capture' ? resolveWorkflow(route.original, args) : null;
    const policyRoute = capture?.name ? {...route, original: capture.name} : route;
    const policyArgs = capture?.args ?? args;
    const effect = route.original === 'apex_capture' && !capture?.name ? null : browserEffect(policyRoute, policyArgs);
    const admission = await measure(timing, 'admissionMs', () => browserAdmission(route, effect));
    if (!admission.allowed) {
      if (isCaptureStart(policyRoute, policyArgs) && validCaptureRequestId(policyArgs.requestId)) {
        return {...structuredResult({ok: false, error: 'browser_busy', requestId: policyArgs.requestId,
          message: 'The browser is occupied. This attempt was not dispatched.',
          fix: 'Check apex_job_status {requestId} with the original ID. A returned jobId identifies the reserved capture.'}), isError: true};
      }
      return textResult('Another browser mode owns this session. Close/release it first.', true);
    }
    // Acquire the client before changing ownership. A cold connect failure cannot have launched a tool.
    signal?.throwIfAborted();
    const client = routeClient(route);
    const prior = owner, previouslyAttached = debugAttached;
    if ((attaching || detaching || name === 'js_debugger__debugger_control') &&
        debugAttached && !matchesBinding(debugAttached, route, client)) {
      return textResult('Debugger ownership belongs to a different upstream connection.', true);
    }
    const cancellable = !!effect && route.upstream === APEX && apexBrowserRunnerCanCancel(policyRoute.original);
    if (effect && !admission.attached) {
      const guard = effect === 'job' || effect === 'debug-chrome' ? effect : null;
      if (prior?.upstream !== route.upstream || prior.guard !== guard || prior.jobId !== undefined) {
        setOwner({upstream: route.upstream, guard, ...(route.wrapper === 'managed' && {uncertain: true})});
      }
    }
    if (attaching && !debugAttached) setDebugAttached(bindingFor(route, client));
    let response;
    try {
      response = await callLeaf(client, route, args, {timeout: TOOL_TIMEOUT, ...(cancellable && signal ? {signal} : {})}, timing);
    } catch (error) {
      // SDK cancellation rejects before the leaf has necessarily reaped its children.
      if (cancellable && owner) setOwner({...owner, guard: 'runner'});
      if (route.wrapper === 'managed' && effect && !admission.attached && owner?.upstream === route.upstream && !owner.uncertain) {
        setOwner({...owner, uncertain: true});
      }
      if (effect && route.upstream === APEX && mayStartSurveyJob(policyRoute, policyArgs)) setOwner({...owner, guard: 'job'});
      throw error;
    }
    const body = route.upstream === APEX ? resultBody(response) : null;
    const receipt = response._meta?.[BROWSER_LEASE_META];
    const validLeaseId = typeof receipt?.leaseId === 'string' && BROWSER_LEASE_ID.test(receipt.leaseId);
    const isCurrentWrapper = !admission.attached && owner?.upstream === route.upstream && !owner.guard;
    if (route.wrapper === 'managed' && effect && isCurrentWrapper) {
      if (response.isError && receipt?.state === 'refused' && receipt.dispatch === 'not_sent' &&
          resultBody(response)?.error === 'browser_reservation_refused') {
        setOwner(prior);
      } else if (receipt?.state === 'reserved' && validLeaseId && (owner.leaseId !== receipt.leaseId || owner.uncertain)) {
        setOwner({...owner, leaseId: receipt.leaseId, uncertain: false});
      }
    }
    if (route.wrapper === 'release' && isCurrentWrapper && !response.isError &&
        receipt?.state === 'released' && validLeaseId && owner.leaseId === receipt.leaseId) {
      const result = resultBody(response);
      if (result?.ok === true && result.lock?.held === false && !result.survivors?.length) setOwner(null);
    }
    if (route.wrapper && receipt !== undefined) {
      response = {...response, _meta: {...response._meta}};
      delete response._meta[BROWSER_LEASE_META];
      if (!Object.keys(response._meta).length) delete response._meta;
    }
    if (attaching && response.isError) setDebugAttached(previouslyAttached);
    if (effect && route.upstream === APEX) {
      const debugStartRefused = effect === 'debug-chrome' && response.isError &&
        body?.error === 'debug_chrome_start_refused' && body?.out?.started === false;
      if (preflightRefusal(response, body) || debugStartRefused || body?.mock === true ||
          captureStartDidNotLaunch(policyRoute, policyArgs, body)) setOwner(prior);
      else if (typeof body?.jobId === 'string') setOwner({...owner, guard: 'job', jobId: body.jobId});
      else if (effect === 'debug-chrome' && !response.isError && body?.ok === true && body.out?.started === true &&
          typeof body.out.launchId === 'string' && OWNER_RECEIPT.test(body.out.launchId) && typeof body.out.endpoint === 'string') {
        setOwner({...owner, debugLaunch: {id: body.out.launchId, endpoint: body.out.endpoint}});
      }
    }
    if (!response.isError && name === 'playwright_official__browser_close' && owner?.upstream === route.upstream) setOwner(null);
    if (attaching && previouslyAttached && !response.isError) setDebugAttached(bindingFor(route, client));
    if (detaching && resultBody(response)?.detached === true &&
        matchesBinding(debugAttached, route, client)) {
      try { await reconcileDebugAttachment(); } catch { /* keep the attachment reservation */ }
    }
    return response;
  }

  async function statusWait(name, args, signal, timing) {
    signal?.throwIfAborted();
    if (waits >= MAX_STATUS_WAITS) return textResult('Too many active Apex job-status waits. Use apex_job_status without wait for an immediate snapshot.', true);
    waits++;
    try { return await directCall(name, args, signal, timing); }
    finally { waits--; }
  }

  async function directCall(name, args, signal, timing) {
    const route = await measure(timing, 'discoveryMs', () => routeFor(name));
    return dispatch(route, args, signal, timing);
  }

  async function fullHelp(args, properties, signal, timing) {
    const response = await directCall(APEX_HELP, args, signal, timing);
    const body = response.structuredContent;
    if (response.isError || body?.ok !== true || body.tool !== args.tool || !body.inputSchema) return response;
    const updated = {...body, inputSchema: addInputProperties(body.inputSchema, properties)};
    // The native Apex help payload mirrors structuredContent in its first text block.
    const [nativeText, ...extraContent] = response.content;
    const result = {...response, structuredContent: updated, content: [
      {...nativeText, type: 'text', text: JSON.stringify(updated)}, ...extraContent,
    ]};
    if (!Object.hasOwn(result._meta ?? {}, 'apex/agent-output')) return result;
    const {'apex/agent-output': _nativeReceipt, ...meta} = result._meta;
    // The saved original must contain the same gateway schema as the full reply.
    return presentMcpResult({...result, _meta: meta}, {root, tool: 'apex-tools/apex_help', level: 'full'});
  }

  // Join a serial lane. A call still waiting at `deadline` gets a structured busy answer and never runs later; its
  // slot passes straight through, so the lane order of the calls that did wait is unchanged.
  function enterLane(name, run, timing, deadline) {
    const lane = lanes[name], key = name + 'WaitMs', queuedAt = now(), ahead = lane.depth;
    let timer, started = false, abandoned = false;
    const go = () => {
      if (abandoned) return undefined;
      started = true;
      clearTimeout(timer);
      if (timing) recordTiming(timing, key, queuedAt);
      return run();
    };
    lane.depth++;
    const work = lane.tail.then(go, go);
    lane.tail = work.catch(() => {}).finally(() => { lane.depth--; });
    const busy = new Promise(resolve => {
      timer = setTimeout(() => {
        if (started) return;
        abandoned = true;
        if (timing) recordTiming(timing, key, queuedAt);
        resolve(busyResult(name, ahead, Math.max(0, now() - queuedAt)));
      }, Math.max(0, deadline - Date.now()));
    });
    return Promise.race([work, busy]);
  }

  function queueLsp(run, timing, deadline = Date.now() + queueWaitMs) {
    return enterLane('lsp', run, timing, deadline);
  }

  async function pilotHealth(signal) {
    const [debuggerWorker, captureWorker] = await Promise.allSettled([
      browserStatus({target: 'apex'}, signal),
      capturePilot.call('f1_pilot_capture_worker_status', {}, signal),
    ]);
    signal?.throwIfAborted();
    const capture = captureWorker.status === 'fulfilled' ? resultBody(captureWorker.value) : null;
    const unverified = captureWorker.status === 'rejected' && captureWorker.reason?.data?.reason === 'capture_worker_unverified'
      ? captureWorker.reason.data : null;
    const occupancy = captureOccupancy(capture);
    return structuredResult({
      debugger: debuggerWorker.status === 'fulfilled' ? resultBody(debuggerWorker.value) : {readiness: 'unknown'},
      capture: {readiness: occupancy.state === 'clear' ? 'ready' : occupancy.state, blocker: unverified?.reason ?? occupancy.reason,
        ...(capture ? {checkout: capture.server?.checkout, stale: capture.server?.stale, lock: capture.lock, browserJob: capture.browserJob} : unverified?.worker)},
    });
  }

  function dispatchRequest(request, signal, timing) {
    const {name, arguments: args = {}} = request;
    if (capturePilot && name === PILOT_HEALTH) {
      if (Object.keys(args).length) throw new McpError(ErrorCode.InvalidParams, 'Pilot health takes no arguments');
      return pilotHealth(signal);
    }
    if (capturePilot?.tools.has(name)) return capturePilot.call(name, args, signal);
    if (name === BROWSER_STATUS || name === CONTRACT) {
      signal?.throwIfAborted();
      return name === BROWSER_STATUS ? browserStatus(args, signal) : gatewayContract(args, signal, timing);
    }
    if (name === APEX_HELP && GATEWAY_TOOLS.has(args?.tool)) {
      signal?.throwIfAborted();
      if (Object.keys(args).some(key => !['tool', 'outputLevel'].includes(key)) ||
          (args.outputLevel !== undefined && !['compact', 'diagnostic', 'full'].includes(args.outputLevel))) {
        throw new McpError(ErrorCode.InvalidParams, 'Gateway tool help takes tool and an optional outputLevel');
      }
      const {name: tool, description, inputSchema} = GATEWAY_TOOLS.get(args.tool);
      return Promise.resolve(structuredResult({ok: true, tool, description, inputSchema}));
    }
    if (name === APEX_HELP && args?.outputLevel === 'full' && typeof args.tool === 'string' && args.variant === undefined) {
      const properties = inputProperties('apex_tools__' + args.tool);
      if (properties) return fullHelp(args, properties, signal, timing);
    }
    if (isStatusWait(name, args)) return statusWait(name, args, signal, timing);
    // The Apex leaf validates the durable job identity and shares duplicate
    // cancellation work for that ID. A cancel never changes this gateway lease.
    if (name === 'apex_tools__apex_job_cancel') {
      return directCall(name, args, signal, timing);
    }
    // Cursor Cloud runs have their own identity and do not use this gateway's browser.
    const captureDryRun = name === 'apex_tools__apex_capture' &&
      resolveWorkflow('apex_capture', args)?.args?.dryRun === true;
    if (name === 'apex_tools__apex_cursor_control' ||
        (name === 'apex_tools__apex_harness_control' && args.provider === 'cursor-cloud') ||
        (harnessOp(name, args) === 'control' && args.provider === 'cursor-cloud') ||
        name === 'apex_tools__apex_evidence' || captureDryRun) return directCall(name, args, signal, timing);
    // These observations do not touch the browser lease or diagnostic overlays.
    // Debugger collection control must remain reachable during a pending command.
    if (APEX_READS.has(name) || HARNESS_READ_OPS.has(harnessOp(name, args)) || name === 'apex_lsp__lsp_script_edges' || (name === 'apex_lsp__lsp' && args?.op === 'edges') || name === 'js_debugger__debugger_wait' ||
        name === 'js_debugger__debugger_collect_status' || name === 'js_debugger__debugger_collect_cancel' ||
        (name === 'apex_tools__apex_agent' && args?.vm === true) ||
        (name === 'apex_tools__apex_capture_set' && args?.dryRun === true)) {
      return directCall(name, args, signal, timing);
    }
    const run = () => orderedCall(name, args, signal, timing);
    // Navigation remains independent of browser discovery. Diagnostics joins both lanes: it must
    // wait for browser work and keep the compiler's temporary diagnostic state private from readers.
    const diagnostic = name === 'apex_lsp__lsp_diagnostics' || name === 'apex_lsp__lsp_diagnostics_change';
    if (name.startsWith('apex_lsp__') && !diagnostic) return queueLsp(run, timing);
    // One deadline covers both lanes, so a diagnostic call's busy answer still comes inside queueWaitMs.
    const deadline = Date.now() + queueWaitMs;
    return enterLane('ordered', diagnostic ? () => queueLsp(run, timing, deadline) : run, timing, deadline);
  }

  function call(request, signal) {
    const report = request._meta?.[TIMING_META] === true;
    if (!report && !waitLogReady) return dispatchRequest(request, signal);
    return timedCall(request, signal, report);
  }

  async function timedCall(request, signal, report) {
    const start = now(), timing = {now, spans: {}};
    const receipt = () => ({...timing.spans, totalMs: Math.max(0, now() - start)});
    try {
      const result = await dispatchRequest(request, signal, timing);
      logWait(request.name, receipt(), result?.structuredContent?.error === 'busy' ? 'busy' : 'ok');
      return report ? {...result, _meta: {...result._meta, [TIMING_META]: receipt()}} : result;
    } catch (error) {
      logWait(request.name, receipt(), 'error');
      if (!report) throw error;
      throw errorWithMeta(error, TIMING_META, receipt());
    }
  }

  // Only queued calls are logged: a direct call has no wait to report.
  function logWait(tool, spans, outcome) {
    if (!waitLogReady || (spans.orderedWaitMs === undefined && spans.lspWaitMs === undefined)) return;
    const round = value => value === undefined ? undefined : Math.round(value);
    const line = JSON.stringify({at: new Date().toISOString(), tool, outcome, orderedWaitMs: round(spans.orderedWaitMs),
      lspWaitMs: round(spans.lspWaitMs), totalMs: round(spans.totalMs)}) + '\n';
    void waitLogReady.then(ready => ready && fs.promises.appendFile(waitLog, line)).catch(() => {});
  }

  const server = new Server(GATEWAY_INFO, {capabilities: {tools: {listChanged: true}, resources: {}}});
  server.oninitialized = () => { downstreamInitialized = true; };
  server.onclose = () => {
    downstreamInitialized = false;
    clearTimeout(catalogNotifyTimer);
    catalogNotifyTimer = undefined;
  };
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const {routes, unavailable} = await catalogSnapshot();
    return {tools: [...routes.values()].map(r => r.tool),
      ...(unavailable.length ? {_meta: {'apex/gateway-discovery': {unavailable}}} : {})};
  });
  server.setRequestHandler(CallToolRequestSchema, (request, {signal}) => call(request.params, signal));
  // Apex owns its resource URI allowlist and reads evidence without a browser.
  server.setRequestHandler(ListResourcesRequestSchema, async (request, {signal}) =>
    (await upstream(APEX)).listResources(request.params, {signal, timeout: discoveryTimeoutMs}));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, async (request, {signal}) =>
    (await upstream(APEX)).listResourceTemplates(request.params, {signal, timeout: discoveryTimeoutMs}));
  server.setRequestHandler(ReadResourceRequestSchema, async (request, {signal}) =>
    capturePilot?.ownsResource(request.params.uri) ? capturePilot.readResource(request.params.uri, signal) :
      (await upstream(APEX)).readResource(request.params, {signal, timeout: discoveryTimeoutMs}));
  return {server, catalog: async () => (await catalogSnapshot()).routes, call, close: async () => {
    closed = true;
    clearTimeout(catalogNotifyTimer);
    for (const listing of listings.values()) listing.controller.abort();
    await Promise.allSettled([...clients.values()].map(async pending => (await pending).close()));
    clients.clear();
    listings.clear();
    setOwner(null);
  }};
}

if (isMain(import.meta.url)) {
  if (process.argv.includes('--help')) console.log('Usage: node tools/mcp/chat-gateway.mjs\nStdio protocol only. Launch through the existing private tunnel; no new public listener or credential.');
  else {
    const gateway = await createGateway();
    let stopping = false;
    const close = async () => {
      if (stopping) return;
      stopping = true;
      await gateway.close();
      await gateway.server.close();
      process.exit(0);
    };
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
    process.stdin.once('end', close);
    await gateway.server.connect(new StdioServerTransport());
  }
}

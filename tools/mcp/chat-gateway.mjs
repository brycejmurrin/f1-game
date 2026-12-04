#!/usr/bin/env node
// @doc Portable namespaced chat MCP gateway with serialized browser ownership and explicit release.
// @skill mcp-probe
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {ListToolsRequestSchema,CallToolRequestSchema, ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema, ReadResourceRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import {hostToolNamesSchema, doctorWithCatalog} from './doctor-catalog.mjs';
import {apexBrowserRunnerCanCancel, apexJobUsesBrowser, EXTERNAL_BROWSER_ENDPOINTS} from './apex-job-browser-policy.mjs';
import { isMain } from "../lib/is-main.mjs";

export const UPSTREAMS = ['apex-tools','apex-lsp','js-debugger','playwright-official','chrome-devtools'];
export const RELEASE = 'f1_gateway_browser_release';
const PREFIXES = UPSTREAMS.map(name => [name.replaceAll('-', '_') + '__', name]);
const APEX = 'apex-tools';
const TOOL_TIMEOUT = 180000;
const MAX_STATUS_WAITS = 4;
const APEX_BACKGROUND = new Set(['apex_profile', 'apex_hud_shot', 'apex_hud_survey', 'apex_hud_mock']);
const APEX_READS = new Set(['apex_tools__apex_status', 'apex_tools__apex_job_status',
  'apex_tools__apex_catalog', 'apex_tools__apex_help']);

function mayStartSurveyJob(route, args) {
  return route.original === 'apex_shot_survey' || (route.original === 'apex_track' && args.op === 'survey');
}

function textResult(text, isError = false) {
  return { ...(isError ? {isError} : {}), content: [{type: 'text', text}] };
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

function browserEffect(route, args) {
  if (route.upstream !== APEX) {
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

async function withDeadline(action, ms) {
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('discovery timed out')), ms); });
  try { return await Promise.race([action, deadline]); }
  finally { clearTimeout(timer); }
}

export async function createGateway({
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  connect, discoveryTimeoutMs = 20000,
} = {}) {
  const clients = new Map(), listings = new Map();
  let queue = Promise.resolve(), lspQueue = Promise.resolve();
  let owner = null, debugAttached = false, closed = false, waits = 0;
  const configured = connect ? null : JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8')).mcpServers;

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
      const stateful = owner?.upstream === name || (name === 'js-debugger' && debugAttached);
      if (!stateful && client instanceof Client && !client.transport && clients.get(name) === cached) {
        clients.delete(name);
        listings.delete(name);
      }
    }
    if (closed) throw new Error('Gateway is closed');
    if (!clients.has(name)) {
      const pending = connectUpstream(name).catch(error => {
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
      for (const tool of list.tools) {
        const key = prefix + tool.name;
        if (routes.has(key)) throw new Error('Duplicate tool: ' + key);
        routes.set(key, {upstream: name, original: tool.name, tool: {...tool, name: key}});
      }
      cursor = list.nextCursor;
      if (cursor !== undefined && seen.has(cursor)) throw new Error('Repeated catalog cursor');
      if (cursor !== undefined) seen.add(cursor);
    } while (cursor !== undefined);
    const doctor = routes.get('apex_tools__apex_doctor');
    if (doctor) doctor.tool.inputSchema = {...doctor.tool.inputSchema,
      properties: {...doctor.tool.inputSchema.properties, hostToolNames: hostToolNamesSchema}};
    return routes;
  }

  async function family(prefix, name) {
    const client = await upstream(name);
    const cached = listings.get(name);
    if (cached?.client === client) return cached.promise;
    const controller = new AbortController();
    const promise = withDeadline(listUpstream(name, prefix, client, controller.signal), discoveryTimeoutMs)
      .catch(error => {
        controller.abort();
        if (listings.get(name)?.promise === promise) listings.delete(name);
        throw new Error(name + ' catalog unavailable: ' + error.message, {cause: error});
      });
    listings.set(name, {client, promise});
    return promise;
  }

  async function catalogSnapshot() {
    const snapshots = await Promise.allSettled(PREFIXES.map(([prefix, name]) => family(prefix, name)));
    const routes = new Map(), unavailable = [];
    for (const [index, snapshot] of snapshots.entries()) {
      if (snapshot.status === 'fulfilled') {
        for (const [key, route] of snapshot.value) routes.set(key, route);
      } else {
        unavailable.push(PREFIXES[index][1]);
        if (process.env.APEX_CHAT_MCP_DIAGNOSTICS === '1') process.stderr.write(snapshot.reason.message + '\n');
      }
    }
    routes.set(RELEASE, {tool: {name: RELEASE, description: 'Close this gateway session’s active browser client and release ownership. Detach debugger first. A running Apex browser job or shared debug browser must finish or stop first.', inputSchema: {type: 'object', properties: {}, additionalProperties: false}}});
    return {routes, unavailable};
  }

  async function routeFor(name) {
    const scope = PREFIXES.find(([prefix]) => name.startsWith(prefix));
    const route = scope && (await family(...scope)).get(name);
    if (!route) throw new Error('Unknown tool: ' + name);
    return route;
  }

  async function dispatch(route, args, signal) {
    const client = await upstream(route.upstream);
    signal?.throwIfAborted();
    const timeout = isStatusWait(route.tool.name, args) ? Math.max(TOOL_TIMEOUT, args.wait * 1000 + 5000) : TOOL_TIMEOUT;
    return client.callTool({name: route.original, arguments: args}, undefined, { timeout, ...(signal ? {signal} : {}) });
  }

  async function observeApex(name, args = {}) {
    const route = await routeFor('apex_tools__' + name);
    const properties = route.tool.inputSchema?.properties;
    if (properties?.outputLevel) args = {...args, outputLevel: 'full'};
    if (name === 'apex_job_status' && properties?.image) args = {...args, image: false};
    const client = await upstream(APEX);
    const response = await client.callTool({name, arguments: args}, undefined, {timeout: discoveryTimeoutMs});
    return resultBody(response);
  }

  async function apexIdle(lease, status) {
    if (status?.ok !== true || status.lock?.held !== false || status.debugChrome?.up !== false ||
        status.chromeDaemon?.up !== false || status.playwright?.busy || status.sessions?.garage || status.sessions?.track) return false;
    if (status.browserJob != null) return false;
    if (lease.guard !== 'job') return true;
    if (!lease.jobId) return status.browserJob === null;
    const job = await observeApex('apex_job_status', {jobId: lease.jobId});
    return job?.jobId === lease.jobId && ['done', 'failed', 'cancelled'].includes(job.state) && job.cleanupPending !== true;
  }

  async function release() {
    if (debugAttached) return textResult('Detach the JavaScript debugger before releasing its browser.', true);
    if (owner) {
      const active = owner;
      if (active.guard) {
        try {
          if (!(await apexIdle(active, await observeApex('apex_status')))) {
            return textResult('Apex still owns its browser or cleanup is unresolved. Stop the debug browser or finish/cancel the job before releasing.', true);
          }
        } catch { return textResult('Apex browser cleanup could not be verified. Ownership stays reserved.', true); }
      }
      const client = clients.get(active.upstream);
      if (client) await (await client).close();
      clients.delete(active.upstream);
      listings.delete(active.upstream);
      owner = null;
    }
    return textResult('Browser ownership released.');
  }

  async function browserAdmission(route, effect) {
    if (!effect || !owner) return {allowed: true, attached: false};
    if (owner.guard) {
      const current = owner;
      try {
        const status = await observeApex('apex_status');
        const env = EXTERNAL_BROWSER_ENDPOINTS[route.upstream];
        if (current.guard === 'debug-chrome' && env && status?.debugChrome?.up === true &&
            typeof status.debugChrome.endpoint === 'string' && process.env[env] === status.debugChrome.endpoint) {
          return {allowed: true, attached: true};
        }
        if (await apexIdle(current, status)) {
          owner = null;
          return {allowed: true, attached: false};
        }
      } catch { /* failed observation cannot release the owner */ }
      return {allowed: false};
    }
    return {allowed: owner.upstream === route.upstream, attached: false};
  }

  async function orderedCall(name, args, signal) {
    signal?.throwIfAborted();
    if (name === RELEASE) return release();
    const route = await routeFor(name);
    if (name === 'apex_tools__apex_doctor' && args.hostToolNames !== undefined) {
      const body = await doctorWithCatalog(root, args);
      return {isError: !body.ok, content: [{type: 'text', text: JSON.stringify(body)}], structuredContent: body};
    }
    const effect = browserEffect(route, args);
    const admission = await browserAdmission(route, effect);
    if (!admission.allowed) return textResult('Another browser mode owns this session. Close/release it first.', true);
    // Acquire the client before changing ownership. A cold connect failure cannot have launched a tool.
    const client = await upstream(route.upstream);
    signal?.throwIfAborted();
    const prior = owner, previouslyAttached = debugAttached;
    const attaching = name === 'js_debugger__debugger_attach';
    const cancellable = !!effect && route.upstream === APEX && apexBrowserRunnerCanCancel(route.original);
    if (effect && !admission.attached) owner = {
      upstream: route.upstream, guard: effect === 'job' || effect === 'debug-chrome' ? effect : null,
    };
    if (attaching) debugAttached = true;
    let response;
    try {
      response = await client.callTool({name: route.original, arguments: args}, undefined,
        {timeout: TOOL_TIMEOUT, ...(cancellable && signal ? {signal} : {})});
    } catch (error) {
      // SDK cancellation rejects before the leaf has necessarily reaped its children.
      if (cancellable && owner) owner.guard = 'runner';
      if (effect && route.upstream === APEX && mayStartSurveyJob(route, args)) owner.guard = 'job';
      throw error;
    }
    const body = route.upstream === APEX ? resultBody(response) : null;
    if (attaching && response.isError) debugAttached = previouslyAttached;
    if (effect && route.upstream === APEX) {
      if (preflightRefusal(response, body) || body?.mock === true) owner = prior;
      else if (typeof body?.jobId === 'string') { owner.guard = 'job'; owner.jobId = body.jobId; }
    }
    if (!response.isError && name === 'playwright_official__browser_close' && owner?.upstream === route.upstream) owner = null;
    if (!response.isError && name === 'js_debugger__debugger_detach') debugAttached = false;
    return response;
  }

  async function statusWait(name, args, signal) {
    signal?.throwIfAborted();
    if (waits >= MAX_STATUS_WAITS) return textResult('Too many active Apex job-status waits. Use apex_job_status without wait for an immediate snapshot.', true);
    waits++;
    try { return await dispatch(await routeFor(name), args, signal); }
    finally { waits--; }
  }

  function queueLsp(run) {
    const result = lspQueue.then(run, run);
    lspQueue = result.catch(() => {});
    return result;
  }

  function call(request, signal) {
    const {name, arguments: args = {}} = request;
    if (isStatusWait(name, args)) return statusWait(name, args, signal);
    // The pinned agent VM branch cannot launch Chromium. Keep it available under a live browser owner or queue.
    if (APEX_READS.has(name) || (name === 'apex_tools__apex_agent' && args?.vm === true)) {
      return routeFor(name).then(route => dispatch(route, args, signal));
    }
    const run = () => orderedCall(name, args, signal);
    // Navigation remains independent of browser discovery. Diagnostics joins both lanes: it must
    // wait for browser work and keep the compiler's temporary diagnostic state private from readers.
    const diagnostic = name === 'apex_lsp__lsp_diagnostics';
    if (name.startsWith('apex_lsp__') && !diagnostic) return queueLsp(run);
    const ordered = diagnostic ? () => queueLsp(run) : run;
    const result = queue.then(ordered, ordered);
    queue = result.catch(() => {});
    return result;
  }

  const server = new Server({name: 'apex-chat-gateway', version: '1.0.0'}, {capabilities: {tools: {}, resources: {}}});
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
    (await upstream(APEX)).readResource(request.params, {signal, timeout: discoveryTimeoutMs}));
  return {server, catalog: async () => (await catalogSnapshot()).routes, call, close: async () => {
    closed = true;
    await Promise.allSettled([...clients.values()].map(async pending => (await pending).close()));
    clients.clear();
    listings.clear();
    owner = null;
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

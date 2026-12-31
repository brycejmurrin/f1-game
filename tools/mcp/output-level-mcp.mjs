#!/usr/bin/env node
// @doc Wrap a stdio MCP server with bounded output levels and saved-result retrieval.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { spawnAgentProcess } from '../agent/process.mjs';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { presentMcpResult, readSavedMcpOutput, saveOutputArtifact, validateOutputLevel } from '../agent/output.mjs';
import { BROWSER_LEASE_META, BROWSER_WRAPPER_META, EXTERNAL_BROWSER_ENDPOINTS, isBrowserListing } from './apex-job-browser-policy.mjs';
import { browserLeaseId, lockPayload, processBirth, publishJobFileOnce, publishJobManifest, readLock, reapStaleLock } from './job-admission.mjs';
import { killTreeAndWait, processTree as treeOf } from '../lib/process-tree.mjs';

// tools/list is the text every schema-loading client pays, and a deferring client pays it per loaded
// tool (docs/notes/MCP-SINGLE-TOOL-REDESIGN-2026-10-20.md: the per-tool prose was 56-68 % of each
// server's listing). So LEVEL is the bare enum on all ~150 tools (an absent key is compact: validateOutputLevel),
// and the level and paging prose goes once into initialize's instructions (#11185).
const LEVEL = { enum: ['compact', 'diagnostic', 'full'] };
const ENVELOPE = { type: 'object', required: ['outputLevel', 'summary', 'artifact'], properties: { outputLevel: { enum: ['compact', 'diagnostic'] }, summary: {}, artifact: { type: 'object' } } };
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const CATALOG_TIMEOUT_MS = 20000;
const MAX_CATALOG_PAGES = 64;
class CatalogError extends Error {}

function withinCatalogDeadline(work, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new CatalogError('Upstream tools/list discovery timed out')), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}
// Third-party servers that send no instructions of their own: a deferring client sees only tool names and
// instructions before it searches, so say when each server is the right one (docs/notes/MCP-SINGLE-TOOL-REDESIGN-2026-10-20.md).
/** The retained-stderr bound: APEX_MCP_STDERR_CAP (bytes, >= 1024) or 1 MiB. */
export const STDERR_CAP_DEFAULT = 1024 * 1024;
export function stderrCapBytes(raw) {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 1024 ? n : STDERR_CAP_DEFAULT;
}

export const SERVER_PREFACES = {
  // The page is not served for them: name the URL and the command (a cold agent spent two calls finding both, MCP-REFINE-2026-10-30).
  'playwright-official': 'Host browser (browser_*): menus and HUD (owner iPhone 15: debug-chrome phone-landscape, 852x393@3x) at http://127.0.0.1:3456/ (`node tools/serve.mjs`). browser_find beats a full snapshot. browser_close or release_browser before apex_* browser tools; never beside chrome-devtools.',
  'chrome-devtools': 'Live canvas over DevTools: __apex hooks (__apex.agentHelp() lists them), console, network, traces, heap, at http://127.0.0.1:3456/ (`node tools/serve.mjs`). One browser at a time: never beside a Playwright run or the host browser_*. release_browser frees the lock (close_page keeps the last tab).',
};
// The upstream tools a server does NOT list (#11182, docs/notes/MCP-CONDENSE-2026-12-12.md): every
// schema-loading client pays each listed entry, and the repo never references these. They stay callable by
// name (mcp-cli.mjs, probe-mcp.py) and through ONE dispatch tool, tool_call {tool, args}. Named, not
// allow-listed: a tool a new upstream release adds stays listed, and chat-gateway.mjs routes only listed
// tools. A server absent from this table lists everything.
export const UNLISTED_TOOLS = {
  'chrome-devtools': [
    'analyze_heapsnapshot_contexts', 'drag', 'fill', 'fill_form', 'get_css_styles', 'get_heapsnapshot_details',
    'get_heapsnapshot_dominators', 'get_heapsnapshot_edges', 'get_heapsnapshot_object_details',
    'get_heapsnapshot_retainers', 'handle_dialog', 'hover', 'query_heapsnapshot_objects', 'resize_page',
    'screencast_start', 'screencast_stop', 'type_text', 'upload_file',
  ],
  'playwright-official': [
    'browser_click', 'browser_console_messages', 'browser_drop', 'browser_file_upload', 'browser_fill_form',
    'browser_handle_dialog', 'browser_hover', 'browser_navigate_back', 'browser_network_requests',
    'browser_press_key', 'browser_select_option', 'browser_type', 'browser_wait_for',
  ],
};
export const GATEWAY_INSTRUCTIONS ='Output gateway: outputLevel=compact(default)|diagnostic|full is presentation only. output_read rereads artifact.path (structuredContent or _meta["apex/agent-output"]): page bytes, collection rows at pointer, or original (outputLevel full; needed if page.requiresReplay).';
// MCP 2025-06-18 ToolAnnotations defaults; a hint equal to its default says nothing.
const HINT_DEFAULTS = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };
// annotations.title is the older display name; Tool.title, when present, takes precedence, so an equal copy is dropped too.
export function withoutDefaultHints(annotations, toolTitle) {
  if (!annotations || typeof annotations !== 'object' || Array.isArray(annotations)) return annotations;
  return Object.fromEntries(Object.entries(annotations).filter(([k, v]) =>
    !(own(HINT_DEFAULTS, k) && HINT_DEFAULTS[k] === v) && !(k === 'title' && toolTitle !== undefined && v === toolTitle)));
}

// Moving a schema into anyOf changes the root of document-local JSON pointers.
// Rewrite only schema positions, leaving literal example/const payloads untouched.
function relocateSchema(original, prefix) {
  const singles = new Set(['additionalProperties', 'additionalItems', 'contains', 'contentSchema', 'else', 'if', 'then', 'items', 'not', 'propertyNames', 'unevaluatedItems', 'unevaluatedProperties']);
  const arrays = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems']);
  const maps = new Set(['$defs', 'definitions', 'dependentSchemas', 'dependencies', 'patternProperties', 'properties']);
  function move(schema) {
    if (!schema || typeof schema !== 'object' || Array.isArray(schema) || schema.$id) return schema;
    const out = { ...schema };
    for (const [key, value] of Object.entries(schema)) {
      if (['$ref', '$dynamicRef', '$recursiveRef'].includes(key) && typeof value === 'string' && (value === '#' || value.startsWith('#/'))) out[key] = prefix + value.slice(1);
      else if (singles.has(key)) out[key] = Array.isArray(value) ? value.map(move) : move(value);
      else if (arrays.has(key) && Array.isArray(value)) out[key] = value.map(move);
      else if (maps.has(key) && value && typeof value === 'object') out[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, move(child)]));
    }
    return out;
  }
  return move(original);
}
// Only inline a receipt for plain open objects. Even without additionalProperties:false,
// a reference, composition, property constraint or sibling dependency can forbid it.
const openObjectKeys = new Set(['type', 'properties', 'required', 'additionalProperties', 'minProperties',
  'title', 'description', 'examples', 'default', '$schema', '$id', '$defs', 'definitions', '$comment']);
function allowsInlineArtifact(schema) {
  return schema === undefined || (schema?.type === 'object' && !own(schema.properties ?? {}, 'artifact') &&
    (schema.additionalProperties === undefined || schema.additionalProperties === true) &&
    Object.keys(schema).every(key => openObjectKeys.has(key)));
}
function resultSchema(original) {
  const envelope = original.properties?.page?.properties?.rows ? {
    ...ENVELOPE,
    properties: { ...ENVELOPE.properties, page: { type: 'object', required: ['rows', 'previewRows', 'requiresReplay'],
      properties: { rows: { type: 'integer' }, previewRows: { type: 'integer' }, requiresReplay: { const: true } } } },
  } : ENVELOPE;
  return { type: 'object', anyOf: [relocateSchema(original, '#/anyOf/0'), envelope] };
}

// A root $schema only names the dialect (2,565 + 1,368 listed chars on the browser servers, #11185); every
// MCP client already reads tool schemas as JSON Schema, so the gateway drops it from the listing.
function withoutDialect(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema) || !own(schema, '$schema')) return schema;
  const { $schema: _dialect, ...rest } = schema;
  return rest;
}

function inputWithLevel(schema, parameter) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema;
  // A local pointer is relative to its schema resource, not necessarily the
  // outer tool document. Keep the id on the decorated resource only: copying
  // it into the preserved source would change the relocated pointers' base.
  const resourceId = schema.$id;
  if (resourceId) { schema = { ...schema }; delete schema.$id; }
  const restoreId = result => resourceId ? { ...result, $id: resourceId } : result;
  const definitions = { ...schema.$defs }, adapted = new Map();
  let originalName = '__upstreamInput';
  while (own(definitions, originalName)) originalName = '_' + originalName;
  const originalPrefix = '#/$defs/' + originalName;
  function target(ref) {
    if (ref === '#') return schema;
    if (!ref.startsWith('#/')) return undefined;
    let value = schema;
    try {
      for (const part of decodeURIComponent(ref.slice(2)).split('/')) {
        const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
        if (!value || typeof value !== 'object' || !own(value, key)) return undefined;
        value = value[key];
      }
    } catch { return undefined; }
    return value;
  }
  function adapt(branch) {
    if (!branch || typeof branch !== 'object' || Array.isArray(branch)) return branch;
    if (branch.$id) return inputWithLevel(branch, parameter);
    // A preserved source document keeps nested references to the root (or an
    // applicator) from resolving back into a gateway-decorated argument schema.
    const relocated = relocateSchema(branch, originalPrefix);
    const out = { ...relocated, properties: { ...relocated.properties, [parameter]: LEVEL } };
    // Only same-instance applicators get the presentation key. Leave property
    // values and the original definitions closed, even when they reuse a ref.
    if (typeof branch.$ref === 'string') {
      const source = target(branch.$ref);
      if (source !== undefined) {
        if (!adapted.has(branch.$ref)) {
          let name = '__outputLevel';
          while (own(definitions, name)) name = '_' + name;
          definitions[name] = {}; // reserve before following a recursive alias
          adapted.set(branch.$ref, '#/$defs/' + name);
          definitions[name] = adapt(source);
        }
        out.$ref = adapted.get(branch.$ref);
      }
    }
    for (const key of ['allOf', 'anyOf', 'oneOf']) if (Array.isArray(branch[key])) out[key] = branch[key].map(adapt);
    for (const key of ['if', 'then', 'else', 'not']) if (branch[key] !== undefined) out[key] = adapt(branch[key]);
    for (const key of ['dependentSchemas', 'dependencies']) if (branch[key] && typeof branch[key] === 'object') out[key] = Object.fromEntries(Object.entries(branch[key]).map(([name, child]) => [name, adapt(child)]));
    return out;
  }
  const result = adapt(schema);
  if (adapted.size) {
    definitions[originalName] = relocateSchema(schema, originalPrefix);
    result.$defs = definitions;
  } else {
    // No referenced same-instance schema was adapted, so references need no relocation.
    return restoreId(adaptWithoutRefs(schema));
  }
  return restoreId(result);

  function adaptWithoutRefs(branch) {
    if (!branch || typeof branch !== 'object' || Array.isArray(branch)) return branch;
    if (branch.$id) return inputWithLevel(branch, parameter);
    const out = { ...branch, properties: { ...branch.properties, [parameter]: LEVEL } };
    for (const key of ['allOf', 'anyOf', 'oneOf']) if (Array.isArray(branch[key])) out[key] = branch[key].map(adaptWithoutRefs);
    for (const key of ['if', 'then', 'else', 'not']) if (branch[key] !== undefined) out[key] = adaptWithoutRefs(branch[key]);
    for (const key of ['dependentSchemas', 'dependencies']) if (branch[key] && typeof branch[key] === 'object') out[key] = Object.fromEntries(Object.entries(branch[key]).map(([name, child]) => [name, adaptWithoutRefs(child)]));
    return out;
  }
}

// Idle release (#8560 / #8550): a session left on about:blank gives the shared browser back after this long. 0 disables.
const idleMsFromEnv = () => { const n = Number(process.env.APEX_BROWSER_IDLE_MS ?? 30000); return Number.isFinite(n) && n >= 0 ? n : 30000; };
const BROWSER_EXE = /^(chrome|chromium|chromium-browser|google-chrome(-stable)?|chrome-headless-shell|headless_shell)$/;
function isBrowserProcess(pid) {
  const names = [];
  try { names.push(path.basename(fs.readlinkSync(`/proc/${pid}/exe`)).replace(/ \(deleted\)$/, '')); } catch { /* no /proc entry */ }
  try { names.push(path.basename(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')[0])); } catch { /* gone or no /proc */ }
  if (!names.length) {
    try { names.push(path.basename(execFileSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8', timeout: 2000 }).trim())); } catch { /* gone */ }
  }
  return names.some(name => BROWSER_EXE.test(name));
}
/** The Chromium processes under an MCP upstream, topmost first. Matches the executable, never the
 *  `chrome-devtools` node server whose name merely starts with chrome. */
export function browserProcesses(rootPid, tree = treeOf, isBrowser = isBrowserProcess) {
  return tree(rootPid).filter(pid => pid !== rootPid && isBrowser(pid));
}
/** The urls a pages/tabs listing names. Pure. */
export const listedUrls = (text) => [...String(text || '').matchAll(/about:blank|\b[a-z][a-z0-9+.-]*:\/\/[^\s)\]]+/gi)].map(m => m[0]);
/** True only when the listing proves nothing but about:blank is open (or no tabs at all). Pure. */
export function onlyAboutBlank(text) {
  if (/no open tabs/i.test(String(text || ''))) return true;
  const urls = listedUrls(text);
  return urls.length > 0 && urls.every(url => url === 'about:blank');
}

function runGateway({ server, command, args = [], root = process.cwd() }) {
  const processTree = spawnAgentProcess(command, args, { env: process.env, stdio: ['pipe', 'pipe', 'pipe'], cleanupOnExit: true });
  const { child } = processTree;
  const pending = new Map(), internal = new Map(), schemas = new Map();
  const catalogPages = new Map(), catalogRequests = new Map();
  const discoveryPrefix = `output-gateway:${randomUUID()}:`;
  let retrievalName = 'output_read', stopping = false, stderrBytes = 0, discoveryComplete = false, catalogRevision = 0;
  let stderrArtifact, stderrFd, retentionError = false, stderrFileBytes = 0, stderrTail = Buffer.alloc(0), stderrClipped = 0;
  const ownsLocalBrowser = Object.hasOwn(EXTERNAL_BROWSER_ENDPOINTS, server) && !process.env[EXTERNAL_BROWSER_ENDPOINTS[server]];
  const browserLockPath = path.resolve(root, process.env.APEX_BROWSER_LOCK || 'scratch/apex-browser.lock');
  // closeSeen: a successful browser_close, the newest browser call, is waiting for overlapping calls to settle.
  let browserLease, browserEpoch = 0, closeSeen = false;
  function ownsBrowserLease() {
    if (!browserLease) return false;
    const lock = readLock(browserLockPath, { includeLeaseId: true });
    return lock.tool === server && lock.leaseId === browserLeaseId(browserLease);
  }
  function reserveBrowser() {
    if (ownsBrowserLease()) return true;
    // Our lock file was removed or replaced: that lease is stale, and only a fresh lock may supersede it.
    fs.mkdirSync(path.dirname(browserLockPath), { recursive: true });
    reapStaleLock(browserLockPath);
    const payload = lockPayload(server);
    if (!publishJobFileOnce(browserLockPath, payload)) return false;
    browserLease = payload.token;
    return true;
  }
  function finishBrowserLease(survivors = []) {
    if (!browserLease) return;
    try {
      // The live holder is the only wrapper allowed to unlink its reservation.
      const holder = JSON.parse(fs.readFileSync(browserLockPath, 'utf8'));
      if (holder.token === browserLease) {
        if (survivors.length) {
          const cleanup = survivors.map(pid => ({pid, birth: processBirth(pid)}));
          publishJobManifest(browserLockPath, {...holder, cleanup});
        } else {
          fs.unlinkSync(browserLockPath);
        }
      }
      browserLease = undefined;
    } catch (error) {
      if (error.code === 'ENOENT') browserLease = undefined;
      else process.stderr.write('output-level-mcp: browser reservation could not be updated\n');
    }
  }
  // Release once the close is acknowledged and no other browser call is still in flight (#8560).
  function settleBrowser() {
    if (!closeSeen || [...pending.values()].some(other => other.epoch !== undefined)) return;
    closeSeen = false;
    finishBrowserLease();
  }
  // The wrapper-owned release (#8550): quit the Chromium this session launched, then drop the lease. close_page cannot
  // (the last tab stays open) and nothing else frees chrome-devtools. Never unlink while a browser process is alive.
  function releaseBrowserName() {
    let name = 'release_browser';
    while (schemas.has(name)) name = `_${name}`;
    return name;
  }
  function releaseBrowserTool() {
    return {
      name: releaseBrowserName(),
      description: `Quit the Chromium this ${server} session launched, then release the Apex browser lock so apex_status reads lock.held false. The next browser call launches a fresh browser. A browser left on about:blank is released the same way after APEX_BROWSER_IDLE_MS (default 30000; 0 disables).`,
      inputSchema: { type: 'object', additionalProperties: false, properties: { outputLevel: LEVEL } },
      annotations: { idempotentHint: true, openWorldHint: false },
      _meta: { [BROWSER_WRAPPER_META]: 'release' },
    };
  }
  // The unlisted tail and its dispatch tool (#11182).
  const unlisted = new Set(own(UNLISTED_TOOLS, server) ? UNLISTED_TOOLS[server] : []);
  const isHidden = name => unlisted.has(name);
  function dispatchName() {
    let name = 'tool_call';
    while (schemas.has(name)) name = `_${name}`;
    return name;
  }
  const hiddenNames = () => [...schemas.keys()].filter(isHidden).sort();
  function dispatchTool() {
    return {
      name: dispatchName(),
      _meta: { [BROWSER_WRAPPER_META]: ownsLocalBrowser ? 'managed-dispatch' : 'dispatch' },
      description: `Call or describe an unlisted ${server} tool by name: {tool, args}. {tool, describe:true} returns its description and inputSchema without calling it.`,
      inputSchema: { type: 'object', required: ['tool'], additionalProperties: false, properties: {
        tool: { enum: hiddenNames() }, args: { type: 'object' }, describe: { type: 'boolean' }, outputLevel: LEVEL } },
    };
  }
  const probes = new Map();
  let probeSeq = 0, releasing, idleTimer;
  const idleMs = idleMsFromEnv();
  const browserBusy = () => [...pending.values()].some(other => other.epoch !== undefined);
  // A wrapper-made upstream call (never reserves the lock): the reply goes to the caller, not the host.
  function callUpstream(name, callArgs, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      const id = `${discoveryPrefix}probe:${++probeSeq}`, probeKey = key(id);
      const timer = setTimeout(() => { probes.delete(probeKey); reject(new Error(`${name} timed out`)); }, timeoutMs);
      probes.set(probeKey, reply => { clearTimeout(timer); resolve(reply); });
      if (!upstream({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: callArgs } })) {
        clearTimeout(timer); probes.delete(probeKey); reject(new Error('upstream is closed'));
      }
    });
  }
  const pagesProbe = server === 'chrome-devtools' ? { name: 'list_pages', args: {} } : server === 'playwright-official' ? { name: 'browser_tabs', args: { action: 'list' } } : null;
  async function openPagesText() {
    if (!pagesProbe || !schemas.has(pagesProbe.name)) return null;
    const reply = await callUpstream(pagesProbe.name, pagesProbe.args);
    if (reply.error || reply.result?.isError) return null;
    return (reply.result?.content ?? []).map(block => block?.text ?? '').join('\n');
  }
  // Playwright closes its own browser first; every server then has any Chromium left under it ended.
  async function quitBrowser() {
    if (server === 'playwright-official' && schemas.has('browser_close')) { try { await callUpstream('browser_close', {}); } catch { /* sweep below */ } }
    const pids = browserProcesses(child.pid);
    if (!pids.length) return [];
    return (await killTreeAndWait(pids, { graceMs: 3000, maxMs: 10000 })).survivors;
  }
  function releaseOwnedBrowser() {
    releasing ??= (async () => {
      // Yield before cleanup so even a no-op releases the in-flight guard.
      await Promise.resolve();
      try {
        let survivors = [], releasedLeaseId;
        // Quit our own browser even when the lock file is already gone (#16086).
        if (!browserBusy() && browserLease) {
          const leaseId = browserLeaseId(browserLease);
          survivors = await quitBrowser();
          // A browser that would not exit keeps the lease.
          if (!survivors.length) finishBrowserLease();
          if (!browserLease) releasedLeaseId = leaseId;
        }
        const held = readLock(browserLockPath).held;
        const body = { ok: held === false && !browserLease, lock: { held }, ...(survivors.length ? { survivors } : {}) };
        return { body, ...(body.ok && releasedLeaseId && { releasedLeaseId }) };
      } finally { releasing = undefined; }
    })();
    return releasing;
  }
  function disarmIdle() { clearTimeout(idleTimer); idleTimer = undefined; }
  function armIdle() {
    disarmIdle();
    if (!browserLease || !idleMs || stopping || browserBusy()) return;
    idleTimer = setTimeout(() => { void idleRelease(); }, idleMs);
    idleTimer.unref();
  }
  async function idleRelease() {
    idleTimer = undefined;
    if (!browserLease || stopping || releasing || browserBusy()) return;
    const epoch = browserEpoch;
    let text = null;
    try { text = await openPagesText(); } catch { /* unknown pages: keep the lease */ }
    // Only a listing that proves about:blank, and no call that started meanwhile, releases it.
    if (text === null || !onlyAboutBlank(text) || epoch !== browserEpoch || browserBusy() || !browserLease) return;
    await releaseOwnedBrowser();
  }
  const cancelled = new Set(), discovering = new Set();
  const send = message => process.stdout.write(`${JSON.stringify(message)}\n`);
  const upstream = message => child.stdin.writable && child.stdin.write(`${JSON.stringify(message)}\n`);
  const key = id => JSON.stringify(id);
  const error = (request, code, message) => { if (own(request, 'id')) send({ jsonrpc: '2.0', id: request.id, error: { code, message } }); };
  function remember(tool) {
    let parameter = 'outputLevel';
    const sharesOutputLevel = server === 'apex-tools' && tool.name === 'apex_evidence';
    // Do not reinterpret an upstream argument, including one hidden behind a schema composition.
    const serialized = JSON.stringify(tool.inputSchema ?? {});
    while (!sharesOutputLevel && serialized.includes(JSON.stringify(parameter))) parameter = `_${parameter}`;
    schemas.set(tool.name, { tool, parameter });
    while (schemas.has(retrievalName)) retrievalName = `_${retrievalName}`;
  }
  function decorate(tool) {
    const { parameter } = schemas.get(tool.name);
    const input = tool.inputSchema ?? { type: 'object' };
    // The general hint is in the server instructions; a renamed level key is per tool, so it stays here.
    const collision = parameter !== 'outputLevel' ? { description: `${tool.description ?? ''}\nOutput level key: ${parameter} (upstream outputLevel unchanged; collision).` } : {};
    const annotations = tool.annotations ? { annotations: withoutDefaultHints(tool.annotations, tool.title) } : {};
    const { _meta: upstreamMeta, ...definition } = tool;
    const meta = { ...upstreamMeta };
    delete meta[BROWSER_WRAPPER_META];
    // chat-gateway.mjs routes browser leases by this per-tool marker, so it stays (#11185 follow-up).
    if (ownsLocalBrowser) meta[BROWSER_WRAPPER_META] = 'managed';
    return { ...definition, ...collision, ...annotations, ...(Object.keys(meta).length && { _meta: meta }),
      inputSchema: inputWithLevel(withoutDialect(input), parameter),
      ...(tool.outputSchema ? { outputSchema: resultSchema(withoutDialect(tool.outputSchema)) } : {}) };
  }
  const retrieval = () => ({
    name: retrievalName,
    // The formats are explained once, in GATEWAY_INSTRUCTIONS; the allOf below still enforces them.
    description: 'Reread a saved result by artifact.path without repeating its action.',
    inputSchema: {
      type: 'object', required: ['artifact'], additionalProperties: false,
      properties: {
        artifact: { type: 'string' },
        format: { enum: ['page', 'collection', 'original'] },
        pointer: { type: 'string' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 65536 },
        outputLevel: { ...LEVEL, description: 'original requires full' },
      },
      // Keep the root property list available to hosts that project tool arguments from it.
      allOf: [
        {
          if: { required: ['format'], properties: { format: { const: 'collection' } } },
          then: { properties: { limit: { maximum: 100 } } },
          else: { properties: { pointer: false } },
        },
        {
          if: { required: ['format'], properties: { format: { const: 'original' } } },
          then: { required: ['outputLevel'], properties: { outputLevel: { const: 'full' }, offset: false, limit: false } },
        },
      ],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  });
  function rememberPage(cursor, result, revision) {
    if (revision !== catalogRevision) throw new CatalogError('Upstream tool catalog changed during discovery; retry the request');
    if (!Array.isArray(result?.tools) || result.tools.some(tool => typeof tool?.name !== 'string') ||
        (result.nextCursor !== undefined && typeof result.nextCursor !== 'string')) throw new CatalogError('Invalid upstream tools/list result');
    for (const tool of result.tools) remember(tool);
    catalogPages.set(cursor, result.nextCursor);
    // A resumed final page alone does not establish the earlier schemas or retrieval name.
    let next;
    for (let i = 0; i < MAX_CATALOG_PAGES && catalogPages.has(next); i++) {
      next = catalogPages.get(next);
      if (next === undefined) { discoveryComplete = true; return; }
    }
    discoveryComplete = false;
  }
  function discover(cursor) {
    const cached = catalogRequests.get(cursor);
    if (cached) return cached;
    const id = `${discoveryPrefix}${randomUUID()}`;
    const response = new Promise((resolve, reject) => {
      internal.set(key(id), { resolve, reject, cursor, revision: catalogRevision });
      upstream({ jsonrpc: '2.0', id, method: 'tools/list', ...(cursor !== undefined ? { params: { cursor } } : {}) });
    });
    const request = withinCatalogDeadline(response, CATALOG_TIMEOUT_MS).finally(() => {
      internal.delete(key(id));
      if (catalogRequests.get(cursor) === request) catalogRequests.delete(cursor);
    });
    catalogRequests.set(cursor, request);
    return request;
  }
  async function findSchema(name) {
    if (schemas.has(name) || discoveryComplete) return;
    const revision = catalogRevision, deadline = Date.now() + CATALOG_TIMEOUT_MS, seen = new Set();
    let cursor;
    do {
      if (seen.has(cursor)) throw new CatalogError('Upstream tools/list returned a repeated cursor');
      if (seen.size >= MAX_CATALOG_PAGES) throw new CatalogError('Upstream tools/list exceeded the discovery page limit');
      seen.add(cursor);
      if (!catalogPages.has(cursor)) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new CatalogError('Upstream tools/list discovery timed out');
        await withinCatalogDeadline(discover(cursor), remaining);
        if (revision !== catalogRevision) throw new CatalogError('Upstream tool catalog changed during discovery; retry the request');
      }
      cursor = catalogPages.get(cursor);
    } while (cursor !== undefined && !schemas.has(name));
  }
  async function fromHost(message) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) { upstream(message); return; }
    if (message.method === 'notifications/cancelled') {
      const id = key(message.params?.requestId);
      if (discovering.has(id)) cancelled.add(id);
      // Apex and the browser SDK suppress replies after abort. Forget the whole
      // call so it neither pins the lease nor accumulates in pending (#8560).
      const call = pending.get(id);
      if (call?.method === 'tools/call' && (server === 'apex-tools' || call.epoch !== undefined)) pending.delete(id);
      settleBrowser();
      armIdle();
    }
    if (message.method === 'tools/call') {
      let name = message.params?.name;
      try {
        if (own(message, 'id')) discovering.add(key(message.id));
        await findSchema(name);
        let args = message.params?.arguments;
        const helpTarget = server === 'apex-tools' && name === 'apex_help' ? args?.tool : undefined;
        // Check every unseen upstream page for a native tool with this name before handling help locally.
        if (helpTarget === retrievalName && !discoveryComplete) await findSchema(retrievalName);
        discovering.delete(key(message.id));
        if (own(message, 'id') && cancelled.delete(key(message.id))) { error(message, -32800, 'Request cancelled before dispatch'); return; }
        // tool_call: describe a hidden tool here, or rewrite the call to it and run it like any upstream call
        // (output level, browser lease and presentation all apply to the target).
        if (unlisted.size && name === dispatchName() && !schemas.has(name)) {
          const call = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
          const target = call.tool;
          if (typeof target !== 'string' || !schemas.has(target) || !isHidden(target)) throw new Error(`${name}: ${JSON.stringify(target)} is not an unlisted ${server} tool (listed tools are called directly)`);
          if (call.args !== undefined && (!call.args || typeof call.args !== 'object' || Array.isArray(call.args))) throw new Error(`${name}: args must be an object`);
          const { parameter } = schemas.get(target);
          if (call.describe === true) {
            const { name: tool, description, inputSchema } = decorate(schemas.get(target).tool);
            const body = { ok: true, tool, description, inputSchema };
            const result = presentMcpResult({ content: [{ type: 'text', text: JSON.stringify(body) }], structuredContent: body },
              { root, tool: `${server}/${name}`, level: validateOutputLevel(call.outputLevel) });
            if (own(message, 'id')) send({ jsonrpc: '2.0', id: message.id, result });
            return;
          }
          args = { ...call.args, ...(own(call, 'outputLevel') ? { [parameter]: call.outputLevel } : {}) };
          name = target;
          message = { ...message, params: { ...message.params, name, arguments: args } };
        }
        if (ownsLocalBrowser && pagesProbe && name === releaseBrowserName()) {
          const { body, releasedLeaseId } = await releaseOwnedBrowser();
          const result = { content: [{ type: 'text', text: JSON.stringify(body) }], structuredContent: body,
            ...(releasedLeaseId && { _meta: { [BROWSER_LEASE_META]: { state: 'released', leaseId: releasedLeaseId } } }) };
          if (own(message, 'id')) send({ jsonrpc: '2.0', id: message.id, result });
          return;
        }
        const evidenceRead = server === 'apex-tools' && name === 'apex_evidence' &&
          schemas.has(name) && args?.operation === 'read';
        if (name === retrievalName || evidenceRead) {
          const readArgs = { ...args };
          if (evidenceRead) delete readArgs.operation;
          const result = readSavedMcpOutput(readArgs, root);
          if (own(message, 'id')) send({ jsonrpc: '2.0', id: message.id, result });
          return;
        }
        const parameter = schemas.get(name)?.parameter ?? 'outputLevel';
        const level = validateOutputLevel(args?.[parameter]);
        if (helpTarget === retrievalName && Object.keys(args).every(k => k === 'tool' || k === parameter)) {
          const { name: tool, description, inputSchema } = retrieval();
          const body = { ok: true, tool, description, inputSchema };
          const result = presentMcpResult({ content: [{ type: 'text', text: JSON.stringify(body) }], structuredContent: body },
            { root, tool: `${server}/${name}`, level });
          if (own(message, 'id')) send({ jsonrpc: '2.0', id: message.id, result });
          return;
        }
        if (args && own(args, parameter)) {
          const forwarded = { ...args }; delete forwarded[parameter];
          message = { ...message, params: { ...message.params, arguments: forwarded } };
        }
        // A listing with no lease held asks about a browser this session never opened: answer it here, so it
        // neither reserves the lock nor launches Chromium. With a lease held it goes upstream as usual.
        const listsPages = ownsLocalBrowser && !browserLease && isBrowserListing(server, name, message.params?.arguments);
        if (listsPages) {
          const text = server === 'chrome-devtools'
            ? '## Pages\n(no browser is open in this session: the first page tool call launches one; list_pages made no reservation)'
            : '### Result\nNo open tabs. Navigate to a URL to create one.';
          if (own(message, 'id')) send({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text }] } });
          return;
        }
        const closesBrowser = server === 'playwright-official' && name === 'browser_close';
        const browserCall = ownsLocalBrowser && schemas.has(name) && (!closesBrowser || !!browserLease);
        let refusal;
        if (browserCall) {
          try {
            if (releasing) refusal = 'The browser is being released. Retry after cleanup.';
            else if (!reserveBrowser()) refusal = 'The shared Apex browser reservation is held. Close the owning browser or wait for cleanup.';
          } catch {
            refusal = 'The shared Apex browser reservation could not be verified.';
          }
        }
        if (refusal) {
          // The refusal proves that this request never reached the browser tool.
          const body = { ok: false, error: 'browser_reservation_refused', message: refusal };
          const result = { isError: true, content: [{ type: 'text', text: JSON.stringify(body) }], structuredContent: body,
            _meta: { [BROWSER_LEASE_META]: { state: 'refused', dispatch: 'not_sent' } } };
          if (own(message, 'id')) send({ jsonrpc: '2.0', id: message.id, result });
          return;
        }
        // Any browser call after a close reopens the browser, so the pending release no longer applies.
        if (browserCall && !closesBrowser) closeSeen = false;
        const epoch = browserCall ? ++browserEpoch : undefined;
        if (browserCall) disarmIdle();
        const leaseId = browserCall ? browserLeaseId(browserLease) : undefined;
        // A list_changed notification may replace the catalog before this call returns.
        const inlineArtifact = allowsInlineArtifact(schemas.get(name)?.tool.outputSchema);
        if (own(message, 'id')) pending.set(key(message.id), { method: 'tools/call', level, name, epoch, closesBrowser, leaseId, inlineArtifact });
      } catch (e) {
        discovering.delete(key(message.id));
        if (cancelled.delete(key(message.id))) error(message, -32800, 'Request cancelled before dispatch');
        else error(message, e instanceof CatalogError ? -32000 : -32602, e.message);
        return;
      }
    } else if ((message.method === 'tools/list' || message.method === 'initialize') && own(message, 'id')) {
      pending.set(key(message.id), { method: message.method, cursor: message.params?.cursor, revision: catalogRevision });
    }
    upstream(message);
  }
  function fromChild(message) {
    if (message.method === 'notifications/tools/list_changed') {
      catalogRevision++;
      for (const request of internal.values()) request.reject(new CatalogError('Upstream tool catalog changed during discovery; retry the request'));
      internal.clear();
      schemas.clear(); catalogPages.clear(); catalogRequests.clear();
      discoveryComplete = false; retrievalName = 'output_read';
    }
    if (!message.method && own(message, 'id')) {
      const probe = probes.get(key(message.id));
      if (probe) { probes.delete(key(message.id)); probe(message); return; }
      const internalRequest = internal.get(key(message.id));
      if (internalRequest) {
        internal.delete(key(message.id));
        try {
          if (message.error) throw new CatalogError('Cannot inspect upstream tool schema: tools/list failed');
          rememberPage(internalRequest.cursor, message.result, internalRequest.revision);
          internalRequest.resolve();
        } catch (e) { internalRequest.reject(e); }
        return;
      }
      // Timed-out or invalidated internal requests may still get a late upstream reply.
      if (typeof message.id === 'string' && message.id.startsWith(discoveryPrefix)) return;
      const request = pending.get(key(message.id));
      pending.delete(key(message.id)); cancelled.delete(key(message.id));
      // A late reply after cancellation has no reservation to attest. Keep
      // untracked RPC replies intact except for the wrapper's private key.
      if (!request && ownsLocalBrowser && message.result?._meta) delete message.result._meta[BROWSER_LEASE_META];
      if (request?.closesBrowser && request.epoch !== undefined && request.epoch === browserEpoch && message.result && !message.result.isError) closeSeen = true;
      if (request?.epoch !== undefined) { settleBrowser(); armIdle(); }
      if (request && own(message, 'result')) {
        if (request.method === 'initialize') {
          const upstreamText = typeof message.result?.instructions === 'string' && message.result.instructions ? message.result.instructions : SERVER_PREFACES[server] ?? '';
          message = { ...message, result: { ...message.result, instructions: upstreamText ? `${upstreamText}\n\n${GATEWAY_INSTRUCTIONS}` : GATEWAY_INSTRUCTIONS } };
        } else if (request.method === 'tools/list') {
          try { rememberPage(request.cursor, message.result, request.revision); }
          catch (e) { error(message, -32000, e.message); return; }
          const tools = message.result.tools.filter(tool => !isHidden(tool.name)).map(decorate);
          if (message.result.nextCursor === undefined && discoveryComplete) {
            tools.push(retrieval());
            if (ownsLocalBrowser && pagesProbe) tools.push(releaseBrowserTool());
            if (hiddenNames().length) tools.push(dispatchTool());
          }
          message = { ...message, result: { ...message.result, tools } };
        } else {
          // Replace the private key even when an upstream result uses the same name.
          const { _meta: upstreamMeta, ...result } = message.result;
          const meta = { ...upstreamMeta };
          delete meta[BROWSER_LEASE_META];
          let presented = { ...result, ...(Object.keys(meta).length && { _meta: meta }) };
          try { presented = presentMcpResult(presented, { root, tool: `${server}/${request.name}`, level: request.level, inlineArtifact: request.inlineArtifact }); }
          catch { /* Preserve the original evidence if presentation or persistence fails. */ }
          // Presentation can replace the body, so attach internal provenance afterwards.
          if (request.leaseId) presented._meta = { ...presented._meta,
            [BROWSER_LEASE_META]: { state: 'reserved', leaseId: request.leaseId } };
          message = { ...message, result: presented };
        }
      }
    }
    send(message);
  }
  const hostLines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const childLines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  hostLines.on('line', line => { try { const msg = JSON.parse(line); void fromHost(msg); } catch { if (child.stdin.writable) child.stdin.write(`${line}\n`); } });
  childLines.on('line', line => { try { fromChild(JSON.parse(line)); } catch { process.stdout.write(`${line}\n`); } });
  // Default: retain privately (tests pin that upstream stderr stays off the host pipe).
  // APEX_MCP_STDERR_PASS=1 tees to process.stderr so preflight / a diagnosing host
  // sees the real exit reason instead of only "stderr retained at …".
  const passStderr = /^(1|true|yes)$/i.test(String(process.env.APEX_MCP_STDERR_PASS || '').trim());
  // A chatty upstream (a server that logs every request) ran for a whole session into one artifact with no bound.
  // Past the cap the file is rewritten as a one-line clip note plus the newest half-cap bytes (#11517 m5).
  const stderrCap = stderrCapBytes(process.env.APEX_MCP_STDERR_CAP);
  const stderrKeep = Math.floor(stderrCap / 2);
  function retainStderr(chunk) {
    stderrBytes += chunk.length;
    if (passStderr) {
      try { process.stderr.write(chunk); } catch { /* host closed stderr */ }
    }
    stderrTail = Buffer.concat([stderrTail, chunk]);
    if (stderrTail.length > stderrKeep) stderrTail = stderrTail.subarray(stderrTail.length - stderrKeep);
    try {
      if (!stderrArtifact) {
        stderrArtifact = saveOutputArtifact('', { root, tool: `${server}-stderr`, kind: 'stderr' });
        stderrFd = fs.openSync(path.resolve(root, stderrArtifact.path), fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW);
      }
      if (stderrFileBytes + chunk.length <= stderrCap) {
        fs.writeSync(stderrFd, chunk);
        stderrFileBytes += chunk.length;
        return;
      }
      stderrClipped = stderrBytes - stderrTail.length;
      const note = Buffer.from(`[output-level-mcp: stderr clipped at ${stderrCap} bytes; ${stderrClipped} earlier bytes dropped, newest ${stderrTail.length} kept]\n`);
      fs.ftruncateSync(stderrFd, 0);
      fs.writeSync(stderrFd, note);
      fs.writeSync(stderrFd, stderrTail);
      stderrFileBytes = note.length + stderrTail.length;
    } catch { retentionError = true; }
  }
  child.stderr.on('data', retainStderr);
  function stop() {
    if (stopping) return;
    stopping = true;
    void processTree.stop({ graceful: true });
  }
  hostLines.on('close', stop);
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  child.stdin.on('error', () => {});
  child.on('error', error => {
    retainStderr(Buffer.from(`Unable to start ${server}: ${error.stack ?? error.message}\n`));
    hostLines.close(); process.stdin.destroy();
  });
  void processTree.done.then(({ exitCode, signal, error, cleanupError, survivors }) => {
    disarmIdle();
    if (!cleanupError || survivors?.length) finishBrowserLease(survivors);
    for (const request of internal.values()) request.reject(new CatalogError('Upstream server exited during discovery'));
    internal.clear();
    if (stderrFd !== undefined) { try { fs.closeSync(stderrFd); } catch {} }
    if ((!stopping && (exitCode || signal)) || error || cleanupError) {
      const diagnostic = stderrArtifact ? `stderr retained at ${stderrArtifact.path} (${stderrBytes} bytes${stderrClipped ? `, clipped to the newest ${stderrTail.length}` : ''}${retentionError ? ', retention incomplete' : ''})` : 'no stderr diagnostic retained';
      process.stderr.write(`output-level-mcp: ${server} ${cleanupError ? 'cleanup failed' : error ? 'unable to start' : 'exited'} (${cleanupError ? `${cleanupError}; survivors=${(survivors ?? []).join(',')}` : error?.code ?? exitCode ?? signal}); ${diagnostic}\n`);
    }
    // Non-zero upstream exits must win over a later host EOF (`stopping`): otherwise a
    // crashed server looks like a clean shutdown when the client closes stdin.
    process.exitCode = error || cleanupError ? 1
      : (typeof exitCode === 'number' && exitCode !== 0) ? exitCode
      : stopping ? 0
      : (exitCode ?? 1);
    process.removeListener('SIGTERM', stop); process.removeListener('SIGINT', stop);
    hostLines.close(); process.stdin.destroy();
  });
  return child;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2), split = args.indexOf('--');
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write('Usage: node tools/mcp/output-level-mcp.mjs --server NAME -- EXECUTABLE [ARGS...]\nAdds compact (default), diagnostic, full outputLevel and output_read saved-result paging.\n');
  } else if (split !== 2 || args[0] !== '--server' || !args[1] || !args[split + 1]) {
    process.stderr.write('Expected --server NAME -- EXECUTABLE [ARGS...]; use --help\n'); process.exitCode = 2;
  } else runGateway({ server: args[1], command: args[split + 1], args: args.slice(split + 2) });
}

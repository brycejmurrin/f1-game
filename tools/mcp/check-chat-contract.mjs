#!/usr/bin/env node
// @doc Check local stdio catalogs, saved native receipts, or read-only hosted MCP canaries.
// @skill mcp-probe
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {captureOccupancy, CONTRACT,GATEWAY_TOOLS,RELEASE,UPSTREAMS} from './chat-gateway.mjs';
import {safeText, validateHarnessRead} from './apex-harness-sessions.mjs';
import { isMain } from "../lib/is-main.mjs";
import {compareGatewayCatalog, DIGEST_FORMAT, inputSchemaDigest, normalizeHostName, parseHostSnapshot,
  verifyNativeGatewayReceipt} from './doctor-catalog.mjs';
export {normalizeHostName};
export function checkCatalog(tools,host=[]){
  const names=tools.map(t=>t.name),set=new Set(names),errors=[];
  if(set.size!==names.length)errors.push('Duplicate advertised tool names');
  for(const prefix of UPSTREAMS.map(n=>n.replaceAll('-','_')+'__'))if(!names.some(n=>n.startsWith(prefix)))errors.push('Missing upstream: '+prefix);
  if(!set.has(RELEASE))errors.push('Browser release route missing');
  for(const name of GATEWAY_TOOLS.keys())if(name!==RELEASE&&!set.has(name))errors.push('Missing gateway route: '+name);
  for(const name of host.map(normalizeHostName))if(!set.has(name))errors.push('Host advertises missing route: '+name);
  for(const t of tools)if(t.inputSchema?.type!=='object')errors.push('Invalid input schema: '+t.name);
  return {ok:!errors.length,count:names.length,hostCompared:host.length,errors};
}
const OFFLINE_FLAGS = ['--native-receipt', '--expected-checkout', '--expected-catalog'];
const HOSTED_FLAGS = ['--hosted-canary', '--expected-checkout'];
const CAPTURE_CHECKOUT_FLAG = '--expected-capture-checkout';
const HARNESS_FLAG = '--harness-readiness';
const HARNESS_PROVIDER_FLAG = '--harness-provider';
const HARNESS_ACCOUNT_FLAG = '--harness-account';
const HARNESS_TARGET_FLAG = '--harness-target';
const POST_DEPLOY_FLAG = '--post-deploy-evidence';
const MAX_HARNESS_TARGETS = 12;
const EXPECTED_CHECKOUT = /^[0-9a-f]{40}$/;
const CLOUD_VERSION = /^(?:[0-9a-f]{64}~)?cecfgver_[0-9a-f]{32}$/;
const PROBE_TIMEOUT_MS = 10000;
const HARNESS_TIMEOUT_MS = 45000;
const SESSION_CLEANUP_MS = 2000;
const MAX_CATALOG_PAGES = 8;
const MAX_CATALOG_TOOLS = 512;
const CANARY_FILE = 'js/game.js';
const APEX_STATUS_PROBE = 'apex_tools__apex_status';
const CAPTURE_STATUS_PROBE = 'f1_pilot_capture_worker_status';
const BROWSER_STATUS_PROBE = 'f1_gateway_browser_status';
const CANARY_PROBES = [
  {name: APEX_STATUS_PROBE, args: {outputLevel: 'full'}, valid: body => body?.ok === true && typeof body.lock?.held === 'boolean'},
  {name: 'apex_lsp__lsp_script_edges', args: {file: CANARY_FILE, kind: 'declared', limit: 1},
    valid: body => body?.file === CANARY_FILE && body.kind === 'declared' && Array.isArray(body.rows)},
  {name: 'js_debugger__debugger_state', args: {evidenceOnly: true},
    valid: body => body?.scope === 'debugger-session' && Array.isArray(body.evidenceReceipts)},
];
const HARNESS_ISSUE = 8679;
const HARNESS_ERRORS = new Set(['cli_unavailable', 'scope_required', 'issue_read_failed', 'inbox_read_failed', 'issue_closed',
  'invalid_comments', 'scan_limit', 'timeout', 'cancelled']);
const PROVIDER_ERRORS = new Set(['missing_credential', 'scope_required', 'runtime_unavailable', 'auth_denied', 'access_denied',
  'egress_blocked', 'transport_error', 'timeout', 'rate_limited', 'cancelled', 'read_failed', 'unsupported']);
const PROVIDER_ACCESS = new Set(['ready', 'empty', 'empty_page']);
const REFERENCE_STATES = new Set(['missing', 'empty', 'populated']);
const harnessCapabilities = body => body?.ok === true && Array.isArray(body.operations) &&
  body.operations.includes('capabilities') && Array.isArray(body.providers) && body.providers.length > 0;

function validateHarnessProbe(provider, account) {
  if (provider === undefined && account === undefined) return;
  const invalid = validateHarnessRead({operation: 'capabilities', provider, account, probe: true});
  if (invalid) throw new Error(invalid.message);
  if (provider === 'claude-cloud' && account === undefined) throw new Error('Pass --harness-account for a Claude Cloud reference probe.');
}

// #12228: a gateway on this tree lists the vendor reads as apex_harness {op}; one deployed before it lists the
// three route names. A probe keeps its route name in the report and is called through whichever is advertised.
const HARNESS_ROUTER = 'apex_tools__apex_harness';
const HARNESS_READ_PROBES = [
  {name: 'apex_tools__apex_harness_issue', op: 'issue', args: {issueNumber: HARNESS_ISSUE}, timeout: HARNESS_TIMEOUT_MS,
    failure: body => HARNESS_ERRORS.has(body?.error) ? body.error : null,
    valid: body => {
      const read = body?.evidence?.issueRead;
      return body?.ok === true && body.issue?.number === HARNESS_ISSUE && body.issue.state === 'open' &&
        read?.source === 'github.com' && read.issueNumber === HARNESS_ISSUE && read.status === 'succeeded';
    }},
  {name: 'apex_tools__apex_harness_inbox', op: 'inbox', args: {limit: 1}, timeout: HARNESS_TIMEOUT_MS,
    failure: body => HARNESS_ERRORS.has(body?.error) ? body.error : null,
    valid: body => body?.ok === true && body.untrustedData === true && body.issue?.number === HARNESS_ISSUE &&
      Number.isInteger(body.scanned) && body.scanned >= 0 && body.scanned <= 1 &&
      Array.isArray(body.items) && Array.isArray(body.malformed)},
];

function harnessSessionProbe({provider, account}) {
  const providerArgs = provider ? {provider, probe: true, ...(account !== undefined && {account})} : {};
  const readiness = body => Array.isArray(body?.providers)
    ? body.providers.find(row => row?.provider === provider && (account === undefined || row.account === account))?.readiness : undefined;
  return {name: 'apex_tools__apex_harness_sessions', op: 'sessions', args: {operation: 'capabilities', ...providerArgs}, timeout: HARNESS_TIMEOUT_MS,
    target: provider && {provider, ...(account !== undefined && {account})},
    access: provider === 'claude-cloud' ? 'registered_references' : provider ? 'scoped_list' : 'configuration',
    observation: body => readiness(body)?.state,
    failure: body => {
      const probe = readiness(body);
      if (body?.ok === false && typeof body.error === 'string' && /^[a-z_]+$/.test(body.error)) return body.error;
      if (probe?.check !== 'scoped_list' || !PROVIDER_ERRORS.has(probe.state)) return null;
      return probe.state === 'unsupported' ? 'provider_unsupported' : probe.state;
    },
    recovery: body => {
      const probe = readiness(body);
      return probe?.state === 'unsupported' && typeof probe.next === 'string' ? safeText(probe.next, 240) : null;
    },
    valid: body => {
      if (!harnessCapabilities(body)) return false;
      if (!provider) return true;
      const probe = readiness(body);
      if (provider === 'claude-cloud') return probe?.check === 'registered_references' && probe.live === false
        && REFERENCE_STATES.has(probe.state);
      return probe?.check === 'scoped_list' && PROVIDER_ACCESS.has(probe.state);
    }};
}

function namedFlags(argv, keys, optional = [], repeatable = []) {
  const args = new Map();
  for (let i = 0; i < argv.length; i += 2) {
    const [key, value] = argv.slice(i, i + 2);
    if (repeatable.includes(key) && value && !value.startsWith('--')) {
      args.set(key, [...(args.get(key) ?? []), value]);
      continue;
    }
    if ((!keys.includes(key) && !optional.includes(key)) || !value || value.startsWith('--') || args.has(key)) {
      throw new Error('Supply each flag at most once: ' + [...keys, ...optional].join(', '));
    }
    args.set(key, value);
  }
  const missing = keys.filter(key => !args.has(key));
  if (missing.length) throw new Error('Missing required flags: ' + missing.join(', '));
  return args;
}

function selectHarnessTargets(targets, provider, account) {
  validateHarnessProbe(provider, account);
  if (targets.length > MAX_HARNESS_TARGETS) throw new Error(`Use at most ${MAX_HARNESS_TARGETS} harness targets`);
  if (targets.length && provider !== undefined) throw new Error('Use --harness-target or --harness-provider, separately');
  const seen = new Set();
  for (const target of targets) {
    if (!target?.provider) throw new Error('Pass a provider for each harness target');
    validateHarnessProbe(target.provider, target.account);
    const key = `${target.provider}:${target.account ?? ''}`;
    if (seen.has(key)) throw new Error('Duplicate harness target');
    seen.add(key);
  }
  return targets.length ? targets : [{provider, account}];
}

function parsePostDeployEvidence(evidence) {
  const cloud = evidence?.cloud;
  const source = cloud?.source_config_version_id ?? null;
  const published = cloud?.latest_published_config_version_id ?? null;
  if (!cloud || [source, published].some(id => id !== null && (typeof id !== 'string' || !CLOUD_VERSION.test(id)))) {
    throw new Error('Supply valid Cloud Environment source and published version IDs');
  }
  if (!Array.isArray(evidence.hostToolNames) || !evidence.hostToolNames.length) {
    throw new Error('Supply the attached App tool names in post-deploy evidence');
  }
  return {cloud: {source, published, status: !source || !published ? 'unverified' : source === published ? 'pass' : 'outdated'},
    host: parseHostSnapshot({hostToolNames: evidence.hostToolNames})};
}

// The upstream's stale flag covers watched files since boot, not the Git ref the caller meant.
export function checkSavedStatus(native, expectedCheckout) {
  if (typeof expectedCheckout !== 'string' || !EXPECTED_CHECKOUT.test(expectedCheckout)) {
    throw new Error('Expected checkout must be a full lowercase Git commit SHA');
  }
  const body = native?.structuredContent ?? native;
  const {checkout, stale} = body?.server ?? {};
  if (native?.isError || body?.ok !== true || typeof checkout !== 'string' || !EXPECTED_CHECKOUT.test(checkout)) {
    return {ok: false, reason: 'invalid_status', expectedCheckout};
  }
  const sameRevision = checkout === expectedCheckout;
  const reason = !sameRevision ? 'checkout_mismatch' : stale === true ? 'watched_files_changed' :
    stale === false ? null : 'freshness_unverified';
  return {ok: !reason, reason, expectedCheckout, checkout, sameRevision,
    watchedFilesChanged: typeof stale === 'boolean' ? stale : null};
}

function savedStatusReport(argv) {
  const args = namedFlags(argv, ['--status-file', '--expected-checkout']);
  let native;
  try { native = JSON.parse(fs.readFileSync(args.get('--status-file'), 'utf8')); }
  catch { throw new Error('Cannot read apex_status JSON'); }
  const report = checkSavedStatus(native, args.get('--expected-checkout'));
  if (report.reason === 'checkout_mismatch') {
    // Local history only. Missing objects cannot turn a mismatch into a pass.
    const result = spawnSync('git', ['--no-replace-objects', 'rev-list', '--left-right', '--count',
      report.checkout + '...' + report.expectedCheckout, '--'], {
      encoding: 'utf8', timeout: 5000, env: {...process.env, GIT_NO_LAZY_FETCH: '1'},
    });
    const counts = result.status === 0 && /^(\d+)\s+(\d+)$/.exec(result.stdout.trim());
    report.localHistory = counts ? {hostOnly: Number(counts[1]), targetOnly: Number(counts[2])} : null;
  }
  return report;
}

function verifySavedReceipt(argv) {
  const args = namedFlags(argv, OFFLINE_FLAGS);
  const load = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const native = load(args.get('--native-receipt'));
  return verifyNativeGatewayReceipt(native?.isError === true ? null : native?.structuredContent ?? native, {
    expectedCheckout: args.get('--expected-checkout'),
    expectedCatalog: load(args.get('--expected-catalog')),
    requiredFamilies: ['gateway', ...UPSTREAMS],
  });
}

async function canaryCatalog(client) {
  const tools = [], cursors = new Set();
  let cursor;
  do {
    const page = await client.listTools(cursor === undefined ? undefined : {cursor}, {timeout: PROBE_TIMEOUT_MS});
    tools.push(...page.tools);
    cursor = page.nextCursor;
    if (tools.length > MAX_CATALOG_TOOLS || (cursor !== undefined && (cursors.size >= MAX_CATALOG_PAGES - 1 || cursors.has(cursor)))) {
      throw new Error('Catalog exceeds canary limits');
    }
    cursors.add(cursor);
  } while (cursor !== undefined);
  return tools;
}

function canaryBody(result, includeError = false) {
  if (result.isError && !includeError) return null;
  if (result.structuredContent) return result.structuredContent;
  const first = result.content?.[0];
  if (first?.type !== 'text') return null;
  try { return JSON.parse(first.text); } catch { return null; }
}

async function captureCanary(client, advertised, expectedCheckout) {
  if (expectedCheckout === undefined) return {status: 'not_checked', advertised};
  const fail = (reason) => ({status: 'fail', reason, expectedCheckout});
  if (!advertised) return fail('route_unavailable');
  let result;
  try {
    result = await client.callTool({name: CAPTURE_STATUS_PROBE, arguments: {}}, undefined, {timeout: PROBE_TIMEOUT_MS});
  } catch { return fail('request_failed'); }
  if (result?.isError) return fail('tool_error');
  const body = canaryBody(result ?? {});
  const server = body?.server;
  if (body?.ok !== true || typeof server?.checkout !== 'string' || !EXPECTED_CHECKOUT.test(server.checkout) || typeof body.lock?.held !== 'boolean' ||
      !Object.hasOwn(body, 'browserJob')) return fail('unexpected_response');
  const checkout = server.checkout;
  if (checkout !== expectedCheckout) return {...fail('checkout_mismatch'), checkout};
  if (server.stale !== false || !Number.isFinite(Date.parse(server.startedAt))) {
    return {...fail('freshness_unverified'), checkout};
  }
  const occupancy = captureOccupancy(body);
  if (occupancy.state === 'unknown') return fail('occupancy_unverified');
  const occupied = occupancy.state === 'blocked' || body.next?.action === 'wait' || body.next?.action === 'attach';
  return {status: 'pass', expectedCheckout, checkout, occupied};
}

async function browserCanary(client, advertised) {
  if (!advertised) return {status: 'unavailable'};
  try {
    const result = await client.callTool({name: BROWSER_STATUS_PROBE, arguments: {target: 'apex'}}, undefined, {timeout: PROBE_TIMEOUT_MS});
    const body = canaryBody(result);
    if (body?.target !== 'apex' || !['ready', 'blocked'].includes(body.readiness) ||
        typeof body.debuggerAttached !== 'boolean' || typeof body.host?.lockHeld !== 'boolean') {
      return {status: 'unverified'};
    }
    const ownerFamily = UPSTREAMS.includes(body.owner?.family) ? body.owner.family : null;
    const occupied = body.readiness === 'blocked' || body.owner != null || body.debuggerAttached || body.host.lockHeld;
    return {status: 'pass', occupied, ownerFamily, debuggerAttached: body.debuggerAttached, lockHeld: body.host.lockHeld};
  } catch { return {status: 'unverified'}; }
}

/** Run fixed read-only probes through the same connected MCP client. */
export async function checkHostedCanary(client, expectedCheckout, {
  expectedCaptureCheckout, checkHarness = false, harnessProvider, harnessAccount, harnessTargets = [], postDeployEvidence,
} = {}) {
  if (!EXPECTED_CHECKOUT.test(expectedCheckout)) throw new Error('Expected checkout must be a full lowercase Git commit SHA');
  if (expectedCaptureCheckout !== undefined && !EXPECTED_CHECKOUT.test(expectedCaptureCheckout)) {
    throw new Error('Expected capture checkout must be a full lowercase Git commit SHA');
  }
  const targets = selectHarnessTargets(harnessTargets, harnessProvider, harnessAccount);
  const evidence = postDeployEvidence === undefined ? null : parsePostDeployEvidence(postDeployEvidence);
  if (evidence && !expectedCaptureCheckout) throw new Error('Post-deploy checks require --expected-capture-checkout');
  let tools;
  try { tools = await canaryCatalog(client); }
  catch { return {ok: false, expectedCheckout, stage: 'discovery', reason: 'catalog_unverified', probes: [],
    ...(evidence && {postDeploy: {cloud: evidence.cloud}})}; }

  const entries = new Set(tools.map(tool => tool.name));
  const probes = [];
  let apexStartedAt;
  const selectedProbes = checkHarness || harnessProvider || harnessTargets.length || evidence
    ? [...CANARY_PROBES, ...HARNESS_READ_PROBES, ...targets.map(harnessSessionProbe)] : CANARY_PROBES;
  for (const {name, op, args, valid, failure, recovery, target, access, observation, timeout = PROBE_TIMEOUT_MS} of selectedProbes) {
    const probe = {name, ...(target && {target}), ...(access && {access})};
    const call = op && entries.has(HARNESS_ROUTER) ? {name: HARNESS_ROUTER, arguments: {op, ...args}} : {name, arguments: args};
    if (!entries.has(call.name)) {
      probes.push({...probe, status: 'unavailable'});
      continue;
    }
    const start = performance.now();
    try {
      const result = await client.callTool(call, undefined, {timeout});
      const body = canaryBody(result, Boolean(failure));
      let reason = failure?.(body) ?? (result.isError ? 'tool_error' : valid(body) ? null : 'unexpected_response');
      if (!reason && name === APEX_STATUS_PROBE) {
        const identity = body.server;
        if (identity?.checkout !== expectedCheckout) reason = 'apex_probe_checkout_mismatch';
        else if (identity.stale !== false || !Number.isFinite(Date.parse(identity.startedAt))) reason = 'apex_probe_freshness_unverified';
        else apexStartedAt = identity.startedAt;
      }
      const next = reason && recovery?.(body);
      const state = !reason && target && observation(body);
      probes.push({...probe, status: reason ? 'fail' : 'pass', latencyMs: Math.round(performance.now() - start),
        ...(reason && {reason}), ...(next && {next}), ...(state && {state})});
    } catch {
      probes.push({...probe, status: 'fail', reason: 'request_failed', latencyMs: Math.round(performance.now() - start)});
    }
  }

  let activation = {ok: false, reason: 'contract_unavailable'};
  if (entries.has(CONTRACT)) {
    try {
      const native = await client.callTool({name: CONTRACT, arguments: {includeDigests: true}}, undefined, {timeout: PROBE_TIMEOUT_MS});
      const receipt = canaryBody(native);
      const catalog = {digestFormat: DIGEST_FORMAT, toolCount: tools.length,
        schemaDigests: tools.map(tool => ({name: tool.name, digest: inputSchemaDigest(tool.inputSchema)}))};
      const result = verifyNativeGatewayReceipt(receipt, {expectedCheckout, expectedCatalog: catalog,
        requiredFamilies: ['gateway', ...UPSTREAMS]});
      const generationChanged = apexStartedAt !== undefined && apexStartedAt !== receipt?.apex?.startedAt;
      const issues = [...result.issues, ...(generationChanged ? [{severity: 'fail', code: 'apex_probe_connection_changed'}] : [])];
      activation = {ok: result.ok && !generationChanged, verdict: generationChanged ? 'fail' : result.verdict,
        checkout: result.checkout, ageMs: result.ageMs, issues};
    } catch { activation = {ok: false, reason: 'contract_unverified'}; }
  }
  const captureActivation = await captureCanary(client, entries.has(CAPTURE_STATUS_PROBE), expectedCaptureCheckout);
  const postDeploy = evidence && {
    cloud: evidence.cloud,
    appCatalog: compareGatewayCatalog(tools, [], evidence.host).comparison,
    gatewayBrowser: await browserCanary(client, entries.has(BROWSER_STATUS_PROBE)),
  };
  const environmentReady = !postDeploy || (postDeploy.cloud.status === 'pass' && postDeploy.appCatalog.verdict === 'match' &&
    postDeploy.gatewayBrowser.status === 'pass');
  const ok = environmentReady && activation.ok && captureActivation.status !== 'fail' && probes.every(probe => probe.status === 'pass');
  return {ok, expectedCheckout, toolCount: tools.length, probes, activation, captureActivation, ...(postDeploy && {postDeploy})};
}

export async function runHostedCanary(argv, {ClientClass = Client, TransportClass = StreamableHTTPClientTransport,
  check = checkHostedCanary} = {}) {
  const flags = argv.filter(arg => arg !== HARNESS_FLAG);
  const harnessFlagCount = argv.length - flags.length;
  if (harnessFlagCount > 1) throw new Error('Supply --harness-readiness at most once');
  const args = namedFlags(flags, HOSTED_FLAGS, [CAPTURE_CHECKOUT_FLAG, HARNESS_PROVIDER_FLAG, HARNESS_ACCOUNT_FLAG, POST_DEPLOY_FLAG],
    [HARNESS_TARGET_FLAG]);
  const expectedCheckout = args.get('--expected-checkout');
  if (!EXPECTED_CHECKOUT.test(expectedCheckout)) throw new Error('Expected checkout must be a full lowercase Git commit SHA');
  const expectedCaptureCheckout = args.get(CAPTURE_CHECKOUT_FLAG);
  if (expectedCaptureCheckout !== undefined && !EXPECTED_CHECKOUT.test(expectedCaptureCheckout)) {
    throw new Error('Expected capture checkout must be a full lowercase Git commit SHA');
  }
  const harnessProvider = args.get(HARNESS_PROVIDER_FLAG);
  const harnessAccount = args.get(HARNESS_ACCOUNT_FLAG);
  const harnessTargets = (args.get(HARNESS_TARGET_FLAG) ?? []).map(value => {
    const [provider, account, extra] = value.split(':');
    if (extra !== undefined) throw new Error('Use --harness-target PROVIDER[:ALIAS]');
    return {provider, account};
  });
  selectHarnessTargets(harnessTargets, harnessProvider, harnessAccount);
  const evidencePath = args.get(POST_DEPLOY_FLAG);
  let postDeployEvidence, evidence;
  if (evidencePath) {
    if (!expectedCaptureCheckout) throw new Error('Post-deploy checks require --expected-capture-checkout');
    if (fs.statSync(evidencePath).size > 256 * 1024) throw new Error('Post-deploy evidence exceeds 256 KiB');
    postDeployEvidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
    evidence = parsePostDeployEvidence(postDeployEvidence);
  }
  const endpoint = URL.parse(args.get('--hosted-canary'));
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(endpoint?.hostname);
  if (!endpoint || endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      (endpoint.protocol !== 'https:' && !(local && endpoint.protocol === 'http:'))) {
    throw new Error('Use an HTTPS MCP endpoint without credentials, query, or fragment (loopback HTTP is supported)');
  }
  const token = process.env.APEX_HOSTED_CANARY_TOKEN;
  if (token && endpoint.protocol !== 'https:') throw new Error('Canary bearer authentication requires HTTPS');
  if (token && (token.length > 8192 || !/^[A-Za-z0-9._~+/-]+=*$/.test(token))) {
    throw new Error('Invalid canary bearer token format');
  }
  const client = new ClientClass({name: 'apex-hosted-canary', version: '1.0.0'});
  const requestInit = {redirect: 'error', ...(token && {headers: {Authorization: `Bearer ${token}`}})};
  const transport = new TransportClass(endpoint, {requestInit});
  const identity = {endpoint: endpoint.origin, endpointDigest: `sha256:${createHash('sha256').update(endpoint.href).digest('hex')}`};
  const connectTimer = setTimeout(() => { void transport.close(); }, PROBE_TIMEOUT_MS);
  let connected = false;
  try {
    await client.connect(transport, {timeout: PROBE_TIMEOUT_MS});
    connected = true;
    clearTimeout(connectTimer);
    return {...identity, checkedAt: new Date().toISOString(), ...await check(client, expectedCheckout, {
      expectedCaptureCheckout, checkHarness: harnessFlagCount === 1, harnessProvider, harnessAccount, harnessTargets, postDeployEvidence,
    })};
  } catch {
    // A throw after connect is the probe validators' own failure, not the connection's.
    return {ok: false, ...identity, checkedAt: new Date().toISOString(), expectedCheckout,
      ...(connected ? {stage: 'validate', reason: 'validation_failed'} : {stage: 'connect', reason: 'connection_unverified'}),
      probes: [], ...(evidence && {postDeploy: {cloud: evidence.cloud}})};
  } finally {
    clearTimeout(connectTimer);
    if (transport.sessionId !== undefined) {
      // A connection timeout can abort the transport after the host has allocated
      // a session. A fresh DELETE still needs its own bounded signal.
      const cleanup = new TransportClass(endpoint, {
        requestInit, sessionId: transport.sessionId,
        fetch: (url, options) => fetch(url, {...options, signal: AbortSignal.timeout(SESSION_CLEANUP_MS)}),
      });
      if (transport.protocolVersion) cleanup.setProtocolVersion(transport.protocolVersion);
      try { await cleanup.terminateSession(); } catch { /* host may retain a session until its own expiry */ }
    }
    await client.close();
    await transport.close();
  }
}

async function main(argv=process.argv.slice(2)){
  if (argv.includes('--help')) {
    console.log([
      'Usage: node tools/mcp/check-chat-contract.mjs [host-tools.json]',
      'Starts a disposable local protocol client and checks actual exposed tool names.',
      '       node tools/mcp/check-chat-contract.mjs --status-file status.json --expected-checkout SHA',
      'Check a saved apex_status response offline. Exit 0 requires the exact commit and stale:false at observation time.',
      '       node tools/mcp/check-chat-contract.mjs --native-receipt receipt.json --expected-checkout SHA --expected-catalog catalog.json',
      'Save a native f1_gateway_contract {includeDigests:true} response. Compare it offline to expected route names and input-schema digests.',
      'Native receipt results are full (exit 0), partial (exit 2), or fail (exit 1). Receipts older than 10 minutes cannot pass fully.',
      '       node tools/mcp/check-chat-contract.mjs --hosted-canary https://host/mcp --expected-checkout SHA [--expected-capture-checkout SHA] [--harness-readiness] [--harness-provider NAME [--harness-account ALIAS]]',
      'Run read-only Apex, LSP, and debugger probes on one hosted Streamable HTTP MCP session. Optional bearer token: APEX_HOSTED_CANARY_TOKEN.',
      'Harness readiness reads issue #8679 and one inbox comment. A provider option also checks one scoped list for that provider.',
      'Use repeatable --harness-target PROVIDER[:ALIAS] for multiple provider checks in one session.',
      'Add --post-deploy-evidence FILE and --expected-capture-checkout SHA to include Cloud configuration, App tool-name parity and browser ownership.',
    ].join('\n'));
    return;
  }
  if (argv.some(arg => arg.startsWith('--'))) {
    if (argv.includes('--status-file')) {
      const report = savedStatusReport(argv);
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = report.ok ? 0 : 1;
      return;
    }
    if (argv.includes('--hosted-canary')) {
      const report = await runHostedCanary(argv);
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = report.ok ? 0 : 1;
      return;
    }
    try {
      const report = verifySavedReceipt(argv);
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = {full: 0, partial: 2, fail: 1}[report.verdict];
    } catch (error) {
      console.log(JSON.stringify({ok: false, verdict: 'fail', issues: [{severity: 'fail', code: 'invalid_verification_input'}]}));
      console.error(error.message);
      process.exitCode = 1;
    }
    return;
  }
  if(argv.length>1)throw new Error('Expected at most one host snapshot');
  let host=[];if(argv[0]){const raw=JSON.parse(fs.readFileSync(argv[0],'utf8'));host=Array.isArray(raw)?raw:raw.tools;if(!Array.isArray(host))throw new Error('Expected tool-name array');host=host.map(t=>typeof t==='string'?t:t.name);if(host.some(n=>typeof n!=='string'))throw new Error('Invalid tool name');}
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
  const client=new Client({name:'apex-contract-check',version:'1.0.0'});
  const transport=new StdioClientTransport({command:process.execPath,args:[path.join(root,'tools/mcp/chat-gateway.mjs')],cwd:root,env:{...process.env},stderr:'pipe'});transport.stderr?.on('data',data=>{if(process.env.APEX_CHAT_MCP_DIAGNOSTICS==='1')process.stderr.write(data);});
  try{
    await client.connect(transport,{timeout:20000});if(process.env.APEX_CHAT_MCP_DIAGNOSTICS==='1')console.error('contract initialized');const list=await client.listTools(undefined,{timeout:120000});
    if(process.env.APEX_CHAT_MCP_DIAGNOSTICS==='1')console.error('contract catalog received');const report=checkCatalog(list.tools,host);report.hostSnapshot=argv[0]?'supplied':'not-supplied';
    const status=await client.callTool({name:'apex_tools__apex_status',arguments:{}},undefined,{timeout:20000});
    report.statusCall=status.isError?'fail':'pass';report.ok&&=!status.isError;
    console.log(JSON.stringify(report,null,2));if(!report.ok)process.exitCode=1;
  }finally{await client.close();await transport.close();}
}
if(isMain(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});

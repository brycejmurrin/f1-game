// @doc Doctor catalog: canonical F1 environment and plugin support.
import {createHash} from 'node:crypto';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

export const hostToolNamesSchema = {
  type: 'array', maxItems: 2000,
  items: {type: 'string', minLength: 1, maxLength: 256, pattern: '^[A-Za-z0-9_.:-]+$'},
  description: 'Current tool names actually exposed by the calling host. Session evidence only; not gateway configuration or proof of tool execution.'
};

export async function doctorWithCatalog(root, args) {
  const names = args.hostToolNames;
  if (!Array.isArray(names) || names.length > 2000 || names.some(n =>
    typeof n !== 'string' || n.length > 256 || !/^[A-Za-z0-9_.:-]+$/.test(n))) {
    throw new Error('hostToolNames must contain at most 2000 bounded tool names');
  }
  for (const key of Object.keys(args)) if (!['hostToolNames', 'full', 'dryRun', 'outputLevel'].includes(key)) {
    throw new Error('Unknown doctor argument: ' + key);
  }
  for (const key of ['full', 'dryRun']) if (args[key] !== undefined && typeof args[key] !== 'boolean') {
    throw new Error(key + ' must be boolean');
  }
  if (args.outputLevel !== undefined && !['compact', 'diagnostic', 'full'].includes(args.outputLevel)) throw new Error('Invalid outputLevel');
  if (args.dryRun) return {ok: true, dryRun: true, catalogSource: 'caller-supplied-host-tool-names'};
  const {diagnose} = await import(pathToFileURL(path.join(root, 'tools/check/doctor.mjs')).href);
  const out = diagnose({root, catalog: {tools: names.map(name => ({name}))}});
  if (!args.full && args.outputLevel !== 'full') {
    out.passed = out.checks.filter(c => c.status === 'pass').length;
    out.checks = out.checks.filter(c => c.status !== 'pass' || c.id === 'session.catalog');
  }
  return {ok: out.ok, exit: out.ok ? 0 : 1, out,
    catalogSource: 'caller-supplied-host-tool-names', catalogInspectedAt: new Date().toISOString(),
    checkout: root};
}

const MAX_HOST_TOOLS = 512;
const MAX_DIFFERENCE_ROWS = 50;
const TOOL_NAME = hostToolNamesSchema.items;
const NAME_PATTERN = new RegExp(TOOL_NAME.pattern);
const DIGEST_PATTERN = /^[a-f0-9]{64}$/;
export const DIGEST_FORMAT = 'sha256-json-key-order-v1';
export const contractInputSchema = {
  type: 'object',
  properties: {
    hostToolNames: {
      ...hostToolNamesSchema, maxItems: MAX_HOST_TOOLS,
      description: 'Complete route names actually exposed by the calling host. Omit to report the gateway catalog without a comparison.',
    },
    hostSchemaDigests: {
      type: 'array', maxItems: MAX_HOST_TOOLS,
      description: 'Observed input-schema digests. May cover a subset of hostToolNames; without hostToolNames this list is the complete host snapshot.',
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'digest'],
        properties: {name: TOOL_NAME, digest: {type: 'string', pattern: DIGEST_PATTERN.source}},
      },
    },
    includeDigests: {
      type: 'boolean',
      description: 'Include all gateway route names and input-schema digests for reuse as a snapshot.',
    },
  },
  additionalProperties: false,
};

export function normalizeHostName(name) {
  return name.replace(/^mcp__codex_apps__f1_cloud_mcp_(?:\d+_\d+(?:_\d+)?_)?/, '');
}

function keyOrderedJson(value) {
  if (Array.isArray(value)) return '[' + value.map(keyOrderedJson).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const fields = Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + keyOrderedJson(value[key]));
    return '{' + fields.join(',') + '}';
  }
  return JSON.stringify(value);
}

/** Object keys use lexicographic order at every level; JSON array order is preserved. */
export function inputSchemaDigest(schema) {
  return createHash('sha256').update(keyOrderedJson(schema)).digest('hex');
}

function validToolName(name) {
  if (typeof name !== 'string' || name.length > TOOL_NAME.maxLength || !NAME_PATTERN.test(name)) {
    throw new TypeError('Host snapshots require bounded tool names');
  }
  const normalized = normalizeHostName(name);
  if (!normalized) throw new TypeError('Host snapshots require bounded tool names');
  return normalized;
}

export function parseHostSnapshot(args) {
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(contractInputSchema.properties, key)) throw new TypeError('Unknown gateway contract argument: ' + key);
  }
  const {hostToolNames, hostSchemaDigests, includeDigests} = args;
  if (includeDigests !== undefined && typeof includeDigests !== 'boolean') {
    throw new TypeError('includeDigests must be boolean');
  }
  for (const [key, rows] of Object.entries({hostToolNames, hostSchemaDigests})) {
    if (rows !== undefined && (!Array.isArray(rows) || rows.length > MAX_HOST_TOOLS)) {
      throw new TypeError(key + ' must contain at most ' + MAX_HOST_TOOLS + ' entries');
    }
  }

  const names = new Set();
  for (const rawName of hostToolNames ?? []) {
    const name = validToolName(rawName);
    if (names.has(name)) throw new TypeError('Duplicate host tool name: ' + name);
    names.add(name);
  }

  const digests = new Map();
  for (const row of hostSchemaDigests ?? []) {
    if (!row || typeof row !== 'object' || Object.keys(row).length !== 2 ||
        typeof row.digest !== 'string' || !DIGEST_PATTERN.test(row.digest)) {
      throw new TypeError('Each host schema digest needs a tool name and a lowercase SHA-256 digest');
    }
    const name = validToolName(row.name);
    if (digests.has(name)) throw new TypeError('Duplicate host schema digest: ' + name);
    if (hostToolNames && !names.has(name)) throw new TypeError('Host schema digest has no tool in hostToolNames: ' + name);
    names.add(name);
    digests.set(name, row.digest);
  }
  return {names, digests, supplied: hostToolNames !== undefined || hostSchemaDigests !== undefined};
}

function differences(rows) {
  return {count: rows.length, rows: rows.slice(0, MAX_DIFFERENCE_ROWS)};
}

export function compareGatewayCatalog(tools, unavailable, host, includeDigests = false) {
  const local = new Map(tools.map(tool => [tool.name, tool.inputSchema]));
  const allNames = [...local.keys()].sort();
  const report = {digestFormat: DIGEST_FORMAT, toolCount: allNames.length};
  const getDigest = name => inputSchemaDigest(local.get(name));
  if (includeDigests) report.schemaDigests = allNames.map(name => ({name, digest: getDigest(name)}));
  return {...report, comparison: compareCatalog(allNames, getDigest, unavailable, host)};
}

function compareCatalog(gatewayNames, getDigest, unavailable, host) {
  if (!host.supplied) return {mode: 'not_provided', verdict: 'not_compared'};
  const local = new Set(gatewayNames);
  const unavailablePrefixes = unavailable.map(family => family.replaceAll('-', '_') + '__');
  const missingFromGateway = [], unverified = [], schemaChanges = [];
  let schemasCompared = 0;
  for (const name of [...host.names].sort()) {
    if (!local.has(name)) {
      const rows = unavailablePrefixes.some(prefix => name.startsWith(prefix)) ? unverified : missingFromGateway;
      rows.push(name);
    } else if (host.digests.has(name)) {
      const gateway = getDigest(name), hostDigest = host.digests.get(name);
      schemasCompared++;
      if (gateway !== hostDigest) schemaChanges.push({name, gateway, host: hostDigest});
    }
  }
  const missingFromHost = gatewayNames.filter(name => !host.names.has(name));
  const hasDrift = missingFromGateway.length || missingFromHost.length || schemaChanges.length;
  return {
    mode: host.digests.size === 0 ? 'names_only' : host.digests.size === host.names.size ? 'schemas' : 'partial_schemas',
    verdict: hasDrift ? 'drift' : unavailable.length ? 'incomplete' : 'match',
    hostToolCount: host.names.size, schemasCompared,
    missingFromGateway: differences(missingFromGateway), missingFromHost: differences(missingFromHost),
    unverified: differences(unverified), schemaChanges: differences(schemaChanges),
  };
}

const CHECKOUT_PATTERN = /^[a-f0-9]{40}$/;
const RECEIPT_MAX_AGE_MS = 10 * 60 * 1000;
const CLOCK_SKEW_MS = 60 * 1000;

function expectedCatalogSnapshot(snapshot) {
  const tools = Array.isArray(snapshot) ? snapshot : snapshot?.tools;
  if (Array.isArray(tools)) {
    if (snapshot.nextCursor !== undefined) {
      throw new TypeError('Expected a complete catalog. Combine all tools/list pages before verification.');
    }
    if (!tools.length || tools.length > MAX_HOST_TOOLS) {
      throw new TypeError('Expected catalog must contain 1..' + MAX_HOST_TOOLS + ' tools');
    }
    const hostToolNames = [];
    const hostSchemaDigests = [];
    for (const tool of tools) {
      const name = typeof tool === 'string' ? tool : tool?.name;
      hostToolNames.push(name);
      if (!tool || typeof tool !== 'object' || !Object.hasOwn(tool, 'inputSchema')) continue;
      const schema = tool.inputSchema;
      if (!schema || typeof schema !== 'object' || Array.isArray(schema) || schema.type !== 'object') {
        throw new TypeError('Expected catalog inputSchema must be an object schema: ' + validToolName(name));
      }
      hostSchemaDigests.push({name, digest: inputSchemaDigest(schema)});
    }
    return parseHostSnapshot({hostToolNames, hostSchemaDigests});
  }
  if (snapshot?.digestFormat !== DIGEST_FORMAT || !Array.isArray(snapshot.schemaDigests) || !snapshot.schemaDigests.length ||
      (snapshot.toolCount !== undefined && snapshot.toolCount !== snapshot.schemaDigests.length)) {
    throw new TypeError('Expected catalog needs tool names or a complete supported digest snapshot');
  }
  return parseHostSnapshot({hostSchemaDigests: snapshot.schemaDigests});
}

/** Re-evaluate a saved native gateway receipt without trusting its supplied comparison verdict. */
export function verifyNativeGatewayReceipt(receipt, {expectedCheckout, expectedCatalog, requiredFamilies, now = Date.now()}) {
  if (typeof expectedCheckout !== 'string' || !CHECKOUT_PATTERN.test(expectedCheckout)) {
    throw new TypeError('Expected checkout must be a full lowercase Git commit SHA');
  }
  const expected = expectedCatalogSnapshot(expectedCatalog);
  const issues = [];
  const fail = code => issues.push({severity: 'fail', code});
  const partial = (code, details = {}) => issues.push({severity: 'partial', code, ...details});
  let checkout = null, comparison = null, ageMs = null;
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    fail('invalid_native_receipt');
  } else {
    if (receipt.receiptVersion === undefined) partial('legacy_native_receipt');
    else if (receipt.receiptVersion !== 1) fail('unsupported_receipt_version');

    if (receipt.observedAt === undefined) partial('observation_time_missing');
    else {
      const observedAt = typeof receipt.observedAt === 'string' ? Date.parse(receipt.observedAt) : NaN;
      if (!Number.isFinite(observedAt) || observedAt > now + CLOCK_SKEW_MS) fail('invalid_observation_time');
      else {
        ageMs = Math.max(0, now - observedAt);
        if (ageMs > RECEIPT_MAX_AGE_MS) partial('observation_expired');
      }
    }

    if (receipt.apexBinding !== 'same_client') {
      const bindings = ['catalog_unavailable', 'connection_changed', 'status_unavailable'];
      partial('apex_binding_unverified', {binding: bindings.includes(receipt.apexBinding) ? receipt.apexBinding : 'unknown'});
    }
    const observedCheckout = receipt.apex?.checkout;
    if (typeof observedCheckout !== 'string' || !CHECKOUT_PATTERN.test(observedCheckout)) partial('checkout_unverified');
    else {
      checkout = observedCheckout;
      if (checkout !== expectedCheckout) fail('checkout_mismatch');
    }
    if (receipt.apex?.stale === true) fail('stale_apex_process');
    else if (receipt.apex?.stale !== false) partial('source_freshness_unverified');

    const families = new Map();
    if (!Array.isArray(receipt.families)) partial('family_inventory_missing');
    else {
      for (const row of receipt.families) {
        if (!row || !requiredFamilies.includes(row.name) || families.has(row.name) ||
            typeof row.available !== 'boolean' || !Number.isSafeInteger(row.count) || row.count < 0 ||
            (!row.available && row.count !== 0)) {
          fail('invalid_family_inventory');
          break;
        }
        families.set(row.name, row);
      }
    }
    const unavailable = requiredFamilies.filter(name => !families.get(name)?.available);
    if (unavailable.length) partial('families_unavailable', {families: unavailable});

    if (!expected.digests.size) partial('expected_schema_digests_missing');
    else if (expected.digests.size < expected.names.size) partial('expected_schema_digests_partial');
    if (!receipt.schemaDigests) partial('native_schema_digests_missing');
    else if (receipt.digestFormat !== DIGEST_FORMAT) fail('unsupported_digest_format');
    else {
      let actual;
      try { actual = parseHostSnapshot({hostSchemaDigests: receipt.schemaDigests}); }
      catch { fail('invalid_native_schema_digests'); }
      if (actual) {
        const names = [...actual.names].sort();
        if (names.length !== receipt.toolCount) fail('native_catalog_count_mismatch');
        if (families.size === requiredFamilies.length) {
          const counts = new Map(requiredFamilies.map(family => [family, 0]));
          for (const name of names) {
            const family = requiredFamilies.find(candidate => candidate !== 'gateway' &&
              name.startsWith(candidate.replaceAll('-', '_') + '__')) ?? 'gateway';
            counts.set(family, counts.get(family) + 1);
          }
          if (requiredFamilies.some(family => families.get(family).count !== counts.get(family))) {
            fail('native_family_count_mismatch');
          }
        }
        comparison = compareCatalog(names, name => actual.digests.get(name), unavailable, expected);
        if (comparison.verdict === 'drift') fail('catalog_mismatch');
      }
    }
  }
  const verdict = issues.some(issue => issue.severity === 'fail') ? 'fail' : issues.length ? 'partial' : 'full';
  return {ok: verdict === 'full', verdict, expectedCheckout, checkout, ageMs, comparison, issues};
}

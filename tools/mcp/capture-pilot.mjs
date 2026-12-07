// @doc Route one bounded Bahrain pilot to a dedicated Apex HTTP worker.
import {randomUUID} from 'node:crypto';
import {ErrorCode, McpError} from '@modelcontextprotocol/sdk/types.js';

const CHECKOUT = '5375bf6a6263a0717c0f0cd474df64ead173791d';
const REQUEST_ID = '^[A-Za-z0-9_-]{16,96}$';
const JOB_ID = '^capture_shot-[0-9a-z]{1,12}-[1-9][0-9]{0,9}-[0-9a-f]{12}$';
const PREFIX = 'f1_pilot_capture_';
const EVIDENCE = 'apex://pilot-job-evidence/';
const NATIVE_EVIDENCE = 'apex://job-evidence/';
const requestId = {type: 'string', pattern: REQUEST_ID};
const jobId = {type: 'string', pattern: JOB_ID};

function tool(action, description, properties = {}, required = []) {
  const name = PREFIX + action;
  return [name, {name, description, inputSchema: {type: 'object', properties, required, additionalProperties: false}}];
}

const TOOLS = new Map([
  tool('worker_status', 'Inspect the dedicated capture worker and check its pinned checkout.'),
  tool('start', 'Start the 90-second Bahrain capture on the dedicated worker. Recover a lost reply by requestId.', {requestId}, ['requestId']),
  tool('status', 'Read a pilot capture by jobId or recover a start by requestId. With jobId, image:true retrieves the PNG.', {
    jobId, requestId, image: {type: 'boolean'},
  }),
  tool('cancel', 'Cancel only a capture job on the dedicated pilot worker.', {jobId}, ['jobId']),
]);

const invalid = message => new McpError(ErrorCode.InvalidParams, message);

export function createCapturePilot(endpoint, checkout = process.env.APEX_CAPTURE_WORKER_CHECKOUT || CHECKOUT) {
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/mcp$/.test(endpoint) || !URL.canParse(endpoint)) {
    throw new Error('APEX_CAPTURE_WORKER_URL must be a loopback HTTP /mcp URL with an explicit port');
  }
  if (!/^[0-9a-f]{40}$/.test(checkout)) {
    throw new Error('APEX_CAPTURE_WORKER_CHECKOUT must be a full Git commit SHA');
  }

  async function rpc(method, params, signal) {
    const id = randomUUID();
    const reply = await fetch(endpoint, {
      method: 'POST', redirect: 'error', headers: {'content-type': 'application/json'},
      body: JSON.stringify({jsonrpc: '2.0', id, method, params}),
      signal: AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])]),
    });
    if (!reply.ok) throw new Error('Capture worker returned HTTP ' + reply.status);
    const body = await reply.json();
    if (body.id !== id || body.jsonrpc !== '2.0') throw new Error('Invalid capture worker response');
    if (body.error || !body.result) throw new Error(body.error?.message ?? 'Capture worker returned no result');
    return body.result;
  }

  const callApex = (name, args, signal) => rpc('tools/call', {name, arguments: args}, signal);

  async function workerStatus(signal) {
    const result = await callApex('apex_status', {}, signal);
    const status = result.structuredContent;
    if (result.isError || status?.ok !== true || status.server?.checkout !== checkout || status.server?.stale !== false) {
      throw new Error('Capture worker checkout or server freshness could not be verified');
    }
    return result;
  }

  async function call(name, args, signal) {
    const schema = TOOLS.get(name).inputSchema;
    for (const [key, value] of Object.entries(args)) {
      const prop = Object.hasOwn(schema.properties, key) && schema.properties[key];
      if (!prop || typeof value !== prop.type || (prop.pattern && !new RegExp(prop.pattern).test(value))) {
        throw invalid('Invalid capture pilot argument: ' + key);
      }
    }
    if (schema.required.some(key => !Object.hasOwn(args, key))) throw invalid('Missing required capture pilot argument');
    switch (name) {
      case PREFIX + 'worker_status':
        return workerStatus(signal);
      case PREFIX + 'start':
        await workerStatus(signal);
        return callApex('apex_job_start', {
          kind: 'capture_shot', track: 'bahrain', frac: 0.2, view: 'park', backend: 'webgl2',
          gpu: 'swiftshader', width: 320, height: 180, timeoutS: 90, requestId: args.requestId,
        }, signal);
      case PREFIX + 'status': {
        if (Boolean(args.jobId) === Boolean(args.requestId) || (args.requestId && args.image !== undefined)) {
          throw invalid('Use jobId or requestId. Image retrieval requires jobId.');
        }
        const result = await callApex('apex_job_status', args, signal);
        return {...result, content: result.content.map(block =>
          block.type === 'resource_link' && block.uri.startsWith(NATIVE_EVIDENCE)
            ? {...block, uri: EVIDENCE + block.uri.slice(NATIVE_EVIDENCE.length)} : block)};
      }
      case PREFIX + 'cancel':
        return callApex('apex_job_cancel', args, signal);
    }
  }

  async function readResource(uri, signal) {
    const suffix = uri.slice(EVIDENCE.length);
    const [id, role] = suffix.split('/');
    if (!new RegExp(JOB_ID).test(id) || !/^capture(?:\?version=sha256:[0-9a-f]{64})?$/.test(role) ||
        suffix !== id + '/' + role) throw invalid('Invalid capture pilot evidence URI');
    const result = await rpc('resources/read', {uri: NATIVE_EVIDENCE + suffix}, signal);
    return {...result, contents: result.contents.map(content => ({...content, uri}))};
  }

  return {tools: TOOLS, call, ownsResource: uri => uri.startsWith(EVIDENCE), readResource};
}

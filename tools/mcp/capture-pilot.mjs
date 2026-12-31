// @doc Route one bounded Bahrain pilot to a dedicated Apex HTTP worker.
import {randomUUID} from 'node:crypto';
import {Agent, request} from 'node:http';
import {ErrorCode, McpError} from '@modelcontextprotocol/sdk/types.js';

const CHECKOUT = '5375bf6a6263a0717c0f0cd474df64ead173791d';
const REQUEST_ID = '^[A-Za-z0-9_-]{16,96}$';
const JOB_ID = '^capture_shot-[0-9a-z]{1,12}-[1-9][0-9]{0,9}-[0-9a-f]{12}$';
const PREFIX = 'f1_pilot_capture_';
const EVIDENCE = 'apex://pilot-job-evidence/';
const NATIVE_EVIDENCE = 'apex://job-evidence/';
const MAX_RECEIPTS = 256;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const requestId = {type: 'string', pattern: REQUEST_ID};
const jobId = {type: 'string', pattern: JOB_ID};

function tool(action, description, properties = {}, required = []) {
  const name = PREFIX + action;
  return [name, {name, description, inputSchema: {type: 'object', properties, required, additionalProperties: false}}];
}

const TOOLS = new Map([
  tool('worker_status', 'Inspect the dedicated capture worker and check its pinned checkout.'),
  tool('start', 'Start the 90-second Bahrain capture (park placement, helmet camera) on the dedicated worker. Recover a lost reply by requestId.', {requestId}, ['requestId']),
  tool('status', 'Read a pilot capture by jobId or recover a start by requestId. With jobId, image:true retrieves the PNG.', {
    jobId, requestId, image: {type: 'boolean'},
  }),
  tool('cancel', 'Cancel only a capture job on the dedicated pilot worker.', {jobId}, ['jobId']),
]);

const invalid = message => new McpError(ErrorCode.InvalidParams, message);

function workerMismatch(server) {
  const checkout = /^[0-9a-f]{40}$/.test(server?.checkout ?? '') ? server.checkout : null;
  return new McpError(ErrorCode.InternalError, 'Capture worker checkout, freshness, or instance could not be verified. ' +
    'Ask the verified former worker’s operator to recover unresolved jobs.', {
    reason: 'capture_worker_unverified', worker: {checkout, stale: typeof server?.stale === 'boolean' ? server.stale : null},
  });
}

function withWorker(result, worker) {
  const structuredContent = {...result.structuredContent, worker};
  return {...result, structuredContent, content: (result.content ?? []).map(block => {
    if (block.type === 'resource_link' && block.uri.startsWith(NATIVE_EVIDENCE)) {
      return {...block, uri: EVIDENCE + block.uri.slice(NATIVE_EVIDENCE.length)};
    }
    if (block.type === 'text') {
      try {
        const body = JSON.parse(block.text);
        if (body && typeof body === 'object' && !Array.isArray(body)) {
          return {...block, text: JSON.stringify({...body, worker})};
        }
      } catch { /* human-readable progress or error text */ }
    }
    return block;
  })};
}

export function createCapturePilot(endpoint, checkout = process.env.APEX_CAPTURE_WORKER_CHECKOUT || CHECKOUT) {
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/mcp$/.test(endpoint) || !URL.canParse(endpoint)) {
    throw new Error('APEX_CAPTURE_WORKER_URL must be a loopback HTTP /mcp URL with an explicit port');
  }
  if (!/^[0-9a-f]{40}$/.test(checkout)) {
    throw new Error('APEX_CAPTURE_WORKER_CHECKOUT must be a full Git commit SHA');
  }

  const requests = new Map(), jobs = new Map();

  function rpc(agent, method, params, signal, verifiedSocket) {
    const id = randomUUID();
    const body = JSON.stringify({jsonrpc: '2.0', id, method, params});
    return new Promise((resolve, reject) => {
      const req = request(endpoint, {
        agent, method: 'POST', headers: {'content-type': 'application/json', 'content-length': Buffer.byteLength(body)},
        signal: AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])]),
      }, async reply => {
        const socket = reply.socket;
        try {
          if (reply.statusCode !== 200) throw new Error('Capture worker returned HTTP ' + reply.statusCode);
          const chunks = [];
          let size = 0;
          for await (const chunk of reply) {
            size += chunk.length;
            if (size > MAX_RESPONSE_BYTES) throw new Error('Capture worker response exceeds the size limit');
            chunks.push(chunk);
          }
          const response = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (response.id !== id || response.jsonrpc !== '2.0') throw new Error('Invalid capture worker response');
          if (response.error || !response.result) throw new Error(response.error?.message ?? 'Capture worker returned no result');
          resolve({result: response.result, socket});
        } catch (error) {
          reply.destroy();
          reject(error);
        }
      });
      req.once('error', reject);
      req.once('socket', socket => {
        // A new connection to the same port could reach a replacement worker.
        if (verifiedSocket && socket !== verifiedSocket) req.destroy(new Error('Verified capture worker connection changed'));
        else req.end(body);
      });
    });
  }

  async function onWorker(signal, action) {
    const agent = new Agent({keepAlive: true, maxSockets: 1});
    try {
      const {result, socket} = await rpc(agent, 'tools/call', {name: 'apex_status', arguments: {}}, signal);
      const {server} = result.structuredContent ?? {};
      if (result.isError || result.structuredContent?.ok !== true || server?.checkout !== checkout || server?.stale !== false ||
          !Number.isSafeInteger(server.pid) || server.pid <= 0 || !Number.isFinite(Date.parse(server.startedAt))) {
        throw workerMismatch(server);
      }
      const worker = {checkout, stale: false};
      const identity = `${checkout}:${server.pid}:${server.startedAt}`;
      const send = (method, params) => rpc(agent, method, params, signal, socket).then(response => response.result);
      const callApex = (name, args) => send('tools/call', {name, arguments: args});
      return await action({result, worker, identity, server, send, callApex});
    } finally {
      agent.destroy();
    }
  }

  function requireReceipt(receipt, identity, server) {
    if (!receipt) throw invalid('No owned capture receipt in this gateway. Ask the verified former worker’s operator to recover it.');
    if (receipt.identity !== identity) throw workerMismatch(server);
  }

  function recordJob(receipt, result) {
    const {jobId: id, ok, requestState} = result.structuredContent ?? {};
    if (result.isError || ok === false || ['pending', 'not_started'].includes(requestState) ||
        typeof id !== 'string' || !new RegExp(JOB_ID).test(id) || receipt.evicted) return;
    if ((receipt.jobId && receipt.jobId !== id) || (jobs.has(id) && jobs.get(id) !== receipt)) {
      throw new Error('Capture worker returned a conflicting job receipt');
    }
    receipt.jobId = id;
    jobs.set(id, receipt);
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
        return onWorker(signal, ({result}) => result);
      case PREFIX + 'start':
        return onWorker(signal, async ({identity, server, worker, callApex}) => {
          let receipt = requests.get(args.requestId);
          const fresh = !receipt;
          if (receipt) {
            requireReceipt(receipt, identity, server);
            if (receipt.starting) throw invalid('Capture start is already in progress. Use request-ID lookup to recover a lost reply.');
          }
          else {
            if (requests.size >= MAX_RECEIPTS) {
              const [oldId, old] = requests.entries().next().value;
              old.evicted = true;
              requests.delete(oldId);
              if (old.jobId && jobs.get(old.jobId) === old) jobs.delete(old.jobId);
            }
            receipt = {identity, jobId: null};
            requests.set(args.requestId, receipt);
          }
          receipt.starting = true;
          try {
            if (fresh) {
              try {
                const before = await callApex('apex_job_status', {requestId: args.requestId});
                if (before.isError || before.structuredContent?.requestState !== 'not_found') {
                  throw invalid('Capture request may already belong to a worker. Use a new request ID for a new capture.');
                }
              } catch (error) {
                if (requests.get(args.requestId) === receipt) requests.delete(args.requestId);
                throw error;
              }
            }
            const result = await callApex('apex_job_start', {
              kind: 'capture_shot', track: 'bahrain', frac: 0.2, view: 'park', raceCamera: 'helmet', backend: 'webgl2',
              gpu: 'swiftshader', width: 320, height: 180, timeoutS: 90, requestId: args.requestId,
            });
            if (fresh && (result.structuredContent?.reused || result.structuredContent?.error === 'job_request_conflict')) {
              if (requests.get(args.requestId) === receipt) requests.delete(args.requestId);
              throw invalid('Capture request belongs to an existing worker receipt. Use a new request ID for a new capture.');
            }
            recordJob(receipt, result);
            return withWorker(result, worker);
          } finally {
            receipt.starting = false;
          }
        });
      case PREFIX + 'status': {
        if (Boolean(args.jobId) === Boolean(args.requestId) || (args.requestId && args.image !== undefined)) {
          throw invalid('Use jobId or requestId. Image retrieval requires jobId.');
        }
        return onWorker(signal, async ({identity, server, worker, callApex}) => {
          const receipt = args.jobId ? jobs.get(args.jobId) : requests.get(args.requestId);
          requireReceipt(receipt, identity, server);
          const result = await callApex('apex_job_status', args);
          if (!receipt.starting) recordJob(receipt, result);
          return withWorker(result, worker);
        });
      }
      case PREFIX + 'cancel':
        return onWorker(signal, async ({identity, server, worker, callApex}) => {
          requireReceipt(jobs.get(args.jobId), identity, server);
          return withWorker(await callApex('apex_job_cancel', args), worker);
        });
    }
  }

  async function readResource(uri, signal) {
    const suffix = uri.slice(EVIDENCE.length);
    const [id, role] = suffix.split('/');
    if (!new RegExp(JOB_ID).test(id) || !/^capture(?:\?version=sha256:[0-9a-f]{64})?$/.test(role) ||
        suffix !== id + '/' + role) throw invalid('Invalid capture pilot evidence URI');
    return onWorker(signal, async ({identity, server, worker, send}) => {
      requireReceipt(jobs.get(id), identity, server);
      const result = await send('resources/read', {uri: NATIVE_EVIDENCE + suffix});
      return {...result, contents: result.contents.map(content => ({...content, uri})), _meta: {...result._meta, worker}};
    });
  }

  return {tools: TOOLS, call, ownsResource: uri => uri.startsWith(EVIDENCE), readResource};
}

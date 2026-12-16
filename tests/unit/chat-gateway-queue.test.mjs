// #12798 L2: the chat gateway answers a held queue with a fast structured `busy` instead of waiting past its
// callers (host 120 s call limit, connector 20 s connect limit), and logs each queued call's wait to a kept file.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {mkTmpDir} from '../helpers/tmp-dir.mjs';
import {createGateway, QUEUE_WAIT_MS, TOOL_TIMEOUT, WAIT_LOG} from '../../tools/mcp/chat-gateway.mjs';

const probeResult = {content: [{type: 'text', text: 'fixture probe'}]};
const tool = name => ({name, description: 'Tree', inputSchema: {type: 'object'}});

/** A gateway whose playwright `probe` and `lsp_references` calls hold until released. */
async function heldGateway(options = {}) {
  const requests = [], held = Promise.withResolvers(), started = Promise.withResolvers();
  const gateway = await createGateway({...options, connect: async family => ({
    listTools: async () => ({tools: family === 'apex-lsp'
      ? [tool('lsp_references'), tool('lsp_outline'), tool('lsp_diagnostics')] : [tool('probe'), tool('other')]}),
    callTool: async request => {
      requests.push(family + ':' + request.name);
      if (request.name === 'probe' && family === 'playwright-official' || request.name === 'lsp_references') {
        started.resolve();
        await held.promise;
      }
      return probeResult;
    },
    close: async () => {},
  })});
  return {gateway, requests, held, started};
}

test('every gateway bound sits under the caller limits (120 s call, 20 s connect)', () => {
  assert.ok(TOOL_TIMEOUT < 120000, `TOOL_TIMEOUT ${TOOL_TIMEOUT} must be under the host's 120 s call limit`);
  assert.ok(QUEUE_WAIT_MS < 20000, `QUEUE_WAIT_MS ${QUEUE_WAIT_MS} must be under the connector's 20 s limit`);
  const source = fs.readFileSync(new URL('../../tools/mcp/chat-gateway.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /Math\.max\(TOOL_TIMEOUT/, 'no call may stretch the timeout past TOOL_TIMEOUT');
});

test('a held ordered queue answers the next call busy, fast, and never runs it later', {timeout: 5000}, async () => {
  const {gateway, requests, held, started} = await heldGateway({queueWaitMs: 150});
  try {
    const browser = gateway.call({name: 'playwright_official__probe'});
    await started.promise;
    const t0 = Date.now();
    const blocked = await gateway.call({name: 'playwright_official__other'});
    const waited = Date.now() - t0;
    assert.ok(waited < 20000 && waited < 2000, `busy came after ${waited} ms`);
    assert.equal(blocked.isError, true);
    assert.equal(blocked.structuredContent.error, 'busy');
    assert.equal(blocked.structuredContent.lane, 'ordered');
    assert.equal(blocked.structuredContent.ahead, 1);
    assert.ok(blocked.structuredContent.retryAfterSec > 0);
    assert.match(blocked.content[0].text, /busy, retry after \d+ s/);
    held.resolve();
    assert.deepEqual(await browser, probeResult);
    // The abandoned call never dispatches; the lane runs the next call normally.
    assert.deepEqual(await gateway.call({name: 'playwright_official__other'}), probeResult);
    assert.deepEqual(requests, ['playwright-official:probe', 'playwright-official:other']);
  } finally { held.resolve(); await gateway.close(); }
});

test('a held LSP queue answers busy; a call that gets its turn in time still runs in order', {timeout: 5000}, async () => {
  const {gateway, requests, held, started} = await heldGateway({queueWaitMs: 150});
  try {
    const first = gateway.call({name: 'apex_lsp__lsp_references'});
    await started.promise;
    const busy = await gateway.call({name: 'apex_lsp__lsp_outline'});
    assert.equal(busy.structuredContent.error, 'busy');
    assert.equal(busy.structuredContent.lane, 'lsp');
    // Diagnostics joins both lanes under one deadline: the ordered lane is free, the LSP lane is held.
    const diag = await gateway.call({name: 'apex_lsp__lsp_diagnostics'});
    assert.equal(diag.structuredContent.error, 'busy');
    assert.equal(diag.structuredContent.lane, 'lsp');
    const later = gateway.call({name: 'apex_lsp__lsp_outline'});
    held.resolve();
    assert.deepEqual(await first, probeResult);
    assert.deepEqual(await later, probeResult);
    assert.deepEqual(requests, ['apex-lsp:lsp_references', 'apex-lsp:lsp_outline']);
  } finally { held.resolve(); await gateway.close(); }
});

test('the gateway logs orderedWaitMs / lspWaitMs per queued call to the kept file', {timeout: 5000}, async () => {
  assert.equal(WAIT_LOG, 'artifacts/logs/chat-gateway-waits.jsonl');
  const dir = mkTmpDir('gateway-waits-');
  const waitLog = path.join(dir, 'nested', 'waits.jsonl');
  const {gateway, held, started} = await heldGateway({queueWaitMs: 150, waitLog});
  try {
    const browser = gateway.call({name: 'playwright_official__probe'});
    await started.promise;
    await gateway.call({name: 'chrome_devtools__probe'});
    held.resolve();
    await browser;
    await gateway.call({name: 'apex_lsp__lsp_outline'});
    let lines = [];
    for (let i = 0; i < 50 && lines.length < 3; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
      lines = fs.existsSync(waitLog) ? fs.readFileSync(waitLog, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
    }
    const byTool = Object.fromEntries(lines.map(row => [row.tool + ':' + row.outcome, row]));
    assert.equal(lines.length, 3);
    assert.ok(byTool['chrome_devtools__probe:busy'].orderedWaitMs >= 100);
    assert.equal(typeof byTool['playwright_official__probe:ok'].orderedWaitMs, 'number');
    assert.equal(typeof byTool['apex_lsp__lsp_outline:ok'].lspWaitMs, 'number');
    // Plain results carry no timing metadata unless the caller asked for it.
    assert.equal((await gateway.call({name: 'apex_lsp__lsp_outline'}))._meta, undefined);
  } finally { held.resolve(); await gateway.close(); fs.rmSync(dir, {recursive: true, force: true}); }
});

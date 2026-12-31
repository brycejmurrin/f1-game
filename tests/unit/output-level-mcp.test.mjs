import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { readLock, CORRUPT_LOCK_STALE_MS } from "../../tools/mcp/job-admission.mjs";

const gateway = fileURLToPath(new URL('../../tools/mcp/output-level-mcp.mjs', import.meta.url));
const { withoutDefaultHints, browserProcesses, onlyAboutBlank, SERVER_PREFACES, UNLISTED_TOOLS } = await import(new URL('../../tools/mcp/output-level-mcp.mjs', import.meta.url));
const fixture = String.raw`
const {createInterface}=require('node:readline');
let calls=0;
const tools=[
 {name:'echo',description:'Echo',inputSchema:{type:'object',properties:{value:{type:'string'}},additionalProperties:false},outputSchema:{type:'object',required:['value'],properties:{value:{type:'string'}}}},
 {name:'plain',inputSchema:{type:'object',properties:{}}},
 {name:'collision',inputSchema:{type:'object',properties:{outputLevel:{type:'string'},_outputLevel:{type:'string'}},additionalProperties:false}},
 {name:'failure',inputSchema:{type:'object',properties:{}}}
];
function send(m){process.stdout.write(JSON.stringify(m)+'\n')}
createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);
 if(m.method==='initialize') return send({jsonrpc:'2.0',id:m.id,result:{protocolVersion:'2025-03-26',capabilities:{tools:{listChanged:true},resources:{subscribe:true}},serverInfo:{name:'fixture',version:'1'},_meta:{pid:process.pid}}});
 if(m.method==='tools/list') return send({jsonrpc:'2.0',id:m.id,result:m.params?.cursor?{tools:tools.slice(2)}:{tools:tools.slice(0,2),nextCursor:'second'}});
 if(m.method==='notifications/initialized') {send({jsonrpc:'2.0',method:'notifications/progress',params:{progressToken:0,progress:1}});return send({jsonrpc:'2.0',id:null,method:'sampling/createMessage',params:{messages:[]}})}
 if(m.method==='notifications/cancelled') return send({jsonrpc:'2.0',method:'cancel-observed',params:m.params});
 if(!m.method) return send({jsonrpc:'2.0',method:'response-observed',params:m});
 if(m.method==='die') process.exit(7);
 if(m.method!=='tools/call') return;
 calls++;
 if(m.params.name==='failure' && m.params.arguments?.rpc) return send({jsonrpc:'2.0',id:m.id,error:{code:-32000,message:'uncertain upstream error',data:{maybe:true}}});
 const a=m.params.arguments||{}, result={content:[{type:'text',text:'uncertain evidence '+ 'x'.repeat(22000)}],structuredContent:{value:'fixture',args:a,calls},...(m.params.name==='failure'?{isError:true}:{})};
 setTimeout(()=>send({jsonrpc:'2.0',id:m.id,result}),a.delay||0);
});
process.stderr.write('PRIVATE RAW OUTPUT SHOULD NEVER BE LOGGED');
`;
function harness(t, code = fixture, server = 'fixture', nodeArgs = [], env = cleanEnv()) {
  const root = mkTmpDir('output-gateway-');
  const child = spawn(process.execPath, [...nodeArgs, gateway, '--server', server, '--', process.execPath, '-e', code], { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] });
  const messages = [], waiters = []; let stderr = '';
  child.stderr.on('data', b => { stderr += b; });
  const closed = new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal })));
  createInterface({ input: child.stdout }).on('line', line => {
    const m = JSON.parse(line); messages.push(m);
    for (const w of [...waiters]) if (w.predicate(m)) { waiters.splice(waiters.indexOf(w), 1); clearTimeout(w.timer); w.resolve(m); }
  });
  const wait = predicate => {
    const found = messages.find(predicate); if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => { const w = { predicate, resolve, timer: setTimeout(() => reject(new Error('Missing response; stderr: ' + stderr)), 4000) }; waiters.push(w); });
  };
  const send = m => child.stdin.write(JSON.stringify(m) + '\n');
  const request = async (id, method, params) => { send({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }); return wait(m => !m.method && Object.hasOwn(m, 'id') && m.id === id); };
  const call = (id, name, args) => request(id, 'tools/call', { name, arguments: args });
  t.after(async () => { child.stdin.end(); await closed; fs.rmSync(root, { recursive: true, force: true }); });
  return { root, child, closed, messages, wait, send, request, call, stderr: () => stderr };
}

test('annotation hints equal to the MCP 2025-06-18 defaults are dropped; the rest pass through', () => {
  assert.deepEqual(withoutDefaultHints({ title: 'T', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }), { title: 'T' });
  assert.deepEqual(withoutDefaultHints({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
    { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  assert.deepEqual(withoutDefaultHints({ readOnlyHint: false, destructiveHint: false }), { destructiveHint: false }, 'a non-default destructiveHint survives');
  assert.equal(withoutDefaultHints(undefined), undefined);
  // Bryce 2026-10-20 ("All five"): annotations.title is dropped when it repeats Tool.title, kept when it differs or stands alone.
  assert.deepEqual(withoutDefaultHints({ title: 'Same', readOnlyHint: true }, 'Same'), { readOnlyHint: true });
  assert.deepEqual(withoutDefaultHints({ title: 'Other' }, 'Same'), { title: 'Other' });
  assert.deepEqual(withoutDefaultHints({ title: 'Only' }), { title: 'Only' });
});

test('help starts no executable and documents presentation levels', () => {
  const r = spawnSync(process.execPath, [gateway, '--help', '--server', 'fake', '--', '/nonexistent'], { encoding: 'utf8' });
  assert.equal(r.status, 0); assert.match(r.stdout, /compact.*diagnostic.*full/); assert.equal(r.stderr, '');
});

test('paginated schemas retain upstream constraints and full output schema; collision is explicit', async t => {
  const h = harness(t);
  const first = (await h.request(0, 'tools/list')).result;
  assert.equal(first.nextCursor, 'second'); assert.equal(first.tools.length, 2);
  for (const tool of first.tools) assert.deepEqual(tool.inputSchema.properties.outputLevel.enum, ['compact', 'diagnostic', 'full']);
  assert.equal(first.tools[0].inputSchema.additionalProperties, false);
  // The presentation hint is said once, in initialize's instructions (next test), not per tool.
  assert.equal(first.tools[0].description, 'Echo', 'upstream description untouched');
  assert.equal(Object.hasOwn(first.tools[1], 'description'), false, 'no description invented for a tool that had none');
  // #11185: the bare enum on every tool; an absent key is compact (validateOutputLevel), said once in the instructions.
  for (const tool of first.tools) assert.deepEqual(tool.inputSchema.properties.outputLevel, { enum: ['compact', 'diagnostic', 'full'] }, 'LEVEL is the bare enum');
  assert.equal(first.tools[0].outputSchema.anyOf[0].required[0], 'value');
  assert.equal(first.tools[0].outputSchema.anyOf[1].required[0], 'outputLevel');
  assert.equal(Object.hasOwn(first.tools[1], 'outputSchema'), false);
  const second = (await h.request('second', 'tools/list', { cursor: first.nextCursor })).result;
  const collision = second.tools.find(x => x.name === 'collision');
  assert.deepEqual(collision.inputSchema.properties.outputLevel, { type: 'string' });
  assert.deepEqual(collision.inputSchema.properties.__outputLevel, { enum: ['compact', 'diagnostic', 'full'] });
  assert.match(collision.description, /collision/);
  assert.equal(second.tools.at(-1).name, 'output_read');
  const result = await h.call('c', 'collision', { outputLevel: 'upstream-value', _outputLevel: 'also-upstream', __outputLevel: 'full', unknown: 3 });
  assert.deepEqual(result.result.structuredContent.args, { outputLevel: 'upstream-value', _outputLevel: 'also-upstream', unknown: 3 });
});

test('the listing drops a root $schema dialect and keeps output_read to one short schema (#11185)', async t => {
  const dialect = "$schema:'http://json-schema.org/draft-07/schema#',";
  const h = harness(t, fixture.replace("inputSchema:{type:'object',properties:{value", `inputSchema:{${dialect}type:'object',properties:{value`)
    .replace("outputSchema:{type:'object'", `outputSchema:{${dialect}type:'object'`));
  const first = (await h.request('dialect', 'tools/list')).result;
  const echo = first.tools[0];
  assert.equal(Object.hasOwn(echo.inputSchema, '$schema'), false, 'input dialect dropped');
  assert.equal(Object.hasOwn(echo.outputSchema.anyOf[0], '$schema'), false, 'output dialect dropped');
  assert.equal(echo.inputSchema.additionalProperties, false, 'the rest of the schema is untouched');
  const tools = (await h.request('rest', 'tools/list', { cursor: first.nextCursor })).result.tools;
  const read = tools.find(row => row.name === 'output_read');
  // 1,611 chars before #11185; the paging prose moved into GATEWAY_INSTRUCTIONS, the allOf still enforces it.
  assert.ok(JSON.stringify(read).length <= 960, `output_read is ${JSON.stringify(read).length} chars`);
  for (const [name, prop] of Object.entries(read.inputSchema.properties)) if (name !== 'outputLevel') assert.equal(prop.description, undefined, `${name}: paging prose lives in the instructions`);
});

test('native receipts respect the output schema at dispatch, including across catalog invalidation', async t => {
  const code = fixture.replace("calls++;", `
    calls++;
    const resultBody = {value:'small'};
    send({jsonrpc:'2.0',method:'notifications/tools/list_changed'});
    return send({jsonrpc:'2.0',id:m.id,result:{content:[{type:'text',text:'small'}],structuredContent:resultBody}});
  `);
  for (const [constraint, inline] of [
    [{ additionalProperties: false }, false],
    [{ allOf: [{ maxProperties: 1 }] }, false],
    [{ properties: { value: { type: 'string' }, artifact: { type: 'string' } } }, false],
    [{ additionalProperties: true }, true],
  ]) {
    const h = harness(t, code.replace('function send(m)', `Object.assign(tools[0].outputSchema,${JSON.stringify(constraint)}); function send(m)`));
    const schema = (await h.request('list', 'tools/list')).result.tools[0].outputSchema;
    const validate = new Ajv().compile(schema);
    for (const outputLevel of ['compact', 'diagnostic', 'full']) {
      const { result } = await h.call(outputLevel, 'echo', { outputLevel });
      assert.ok(validate(result.structuredContent), JSON.stringify(validate.errors));
      const receipt = result._meta['apex/agent-output'].artifact;
      assert.deepEqual(result.structuredContent, inline && outputLevel !== 'full' ? { value: 'small', artifact: receipt } : { value: 'small' });
      const replay = await h.call('read-' + outputLevel, 'output_read', { artifact: receipt.path, format: 'original', outputLevel: 'full' });
      assert.deepEqual(replay.result.structuredContent, { value: 'small' });
    }
  }
});

test('compact and diagnostic retain artifacts; full is exact; reading never repeats the action', async t => {
  const h = harness(t);
  const compact = (await h.call('compact', 'echo', { unknown: 'forwarded' })).result;
  const diagnostic = (await h.call('diagnostic', 'plain', { outputLevel: 'diagnostic' })).result;
  const full = (await h.call('full', 'echo', { outputLevel: 'full', unknown: 'forwarded' })).result;
  assert.equal(compact.structuredContent.outputLevel, 'compact');
  assert.equal(diagnostic.structuredContent.outputLevel, 'diagnostic');
  assert.ok(JSON.stringify(compact).length < JSON.stringify(full).length);
  assert.ok(JSON.stringify(diagnostic).length > JSON.stringify(compact).length);
  assert.equal(full.content[0].text, 'uncertain evidence ' + 'x'.repeat(22000));
  assert.equal(full.structuredContent.calls, 3); assert.deepEqual(full.structuredContent.args, { unknown: 'forwarded' });
  const artifact = compact.structuredContent.artifact.path;
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(h.root, artifact))).structuredContent.args, { unknown: 'forwarded' });
  const a = (await h.call('read', 'output_read', { artifact, limit: 101 })).result.structuredContent;
  const b = (await h.call('read2', 'output_read', { artifact, offset: a.nextOffset, limit: 101, outputLevel: 'full' })).result.structuredContent;
  assert.equal(a.bytes, 101); assert.equal(b.offset, 101); assert.equal(b.bytes, 101);
  // The page text goes out raw after a one-line header, not re-escaped inside a JSON string.
  const raw = (await h.call('read3', 'output_read', { artifact, limit: 4096 })).result.content[0].text;
  const [header, ...body] = raw.split('\n');
  assert.equal(JSON.parse(header).bytes, 4096);
  assert.equal(body.join('\n'), fs.readFileSync(path.join(h.root, artifact), 'utf8').slice(0, 4096));
  assert.equal((await h.call('count', 'plain', { outputLevel: 'full' })).result.structuredContent.calls, 4);
  assert.ok(fs.readdirSync(path.join(h.root, 'artifacts/agent-output')).length >= 4);
  assert.equal((await h.call('invalid', 'plain', { outputLevel: 'bogus' })).error.code, -32602);
  assert.equal((await h.call('escape', 'output_read', { artifact: '../private' })).error.code, -32602);
});

test('collection reader restores exact fetched rows and refuses incompatible options', async t => {
  const h = harness(t);
  const native = (await h.call('rows-source', 'plain', {})).result;
  const artifact = native.structuredContent.artifact.path;
  const saved = JSON.parse(fs.readFileSync(path.join(h.root, artifact), 'utf8'));
  saved.structuredContent.rows = Array.from({ length: 40 }, (_, id) => ({ id }));
  saved.structuredContent.nextCursor = 'native-next-page';
  fs.writeFileSync(path.join(h.root, artifact), JSON.stringify(saved));
  const page = (await h.call('rows', 'output_read', { artifact, format: 'collection', pointer: '/structuredContent/rows', offset: 3, limit: 4 })).result.structuredContent;
  assert.deepEqual(page.items, [{ id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }]);
  assert.equal(page.totalItems, 40); assert.equal(page.nextOffset, 7);
  assert.equal((await h.call('rows-invalid', 'output_read', { artifact, pointer: '/rows' })).error.code, -32602);
  assert.equal((await h.call('rows-limit', 'output_read', { artifact, format: 'collection', pointer: '/structuredContent/rows', limit: 101 })).error.code, -32602);
  assert.equal((await h.call('rows-count', 'plain', { outputLevel: 'full' })).result.structuredContent.calls, 2);
});

test('retrieval schema rejects mode-specific arguments the handler rejects', async t => {
  const h = harness(t);
  const first = (await h.request('first-page', 'tools/list')).result;
  const list = (await h.request('second-page', 'tools/list', { cursor: first.nextCursor })).result;
  const tool = list.tools.find(row => row.name === 'output_read');
  const validate = new Ajv({ strict: false }).compile(tool.inputSchema);
  const artifact = (await h.call('source', 'plain', {})).result.structuredContent.artifact.path;
  for (const invalid of [
    { format: 'collection', limit: 101 },
    { format: 'original' },
    { format: 'original', outputLevel: 'full', offset: 0 },
    { pointer: '/rows' },
  ]) {
    assert.equal(validate({ artifact, ...invalid }), false, JSON.stringify(invalid));
    assert.equal((await h.call(JSON.stringify(invalid), 'output_read', { artifact, ...invalid })).error.code, -32602);
  }
  assert.equal(validate({ artifact, limit: 65536 }), true);
  assert.equal(validate({ artifact, format: 'collection', pointer: '/rows', limit: 100 }), true);
  assert.equal(validate({ artifact, format: 'original', outputLevel: 'full' }), true);
});

test('initialize, progress, cancellation, bidirectional ids including null, concurrent replies and upstream errors survive', async t => {
  const h = harness(t);
  const init = await h.request('init', 'initialize', {});
  assert.deepEqual(init.result.capabilities, { tools: { listChanged: true }, resources: { subscribe: true } });
  // #11185: output_read's paging prose moved here, said once per server instead of once per listing row.
  for (const needed of ['outputLevel=compact(default)', 'diagnostic', 'full', 'output_read', 'artifact.path', 'structuredContent', '_meta["apex/agent-output"]', 'page', 'collection', 'pointer', 'original', 'page.requiresReplay']) assert.ok(init.result.instructions.includes(needed), needed);
  assert.ok(init.result.instructions.length <= 300, 'the hint stays one short sentence per server');
  await h.request('list', 'tools/list');
  h.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal((await h.wait(m => m.method === 'notifications/progress')).params.progressToken, 0);
  assert.equal((await h.wait(m => m.method === 'sampling/createMessage')).id, null);
  h.send({ jsonrpc: '2.0', id: null, result: { accepted: true } });
  assert.equal((await h.wait(m => m.method === 'response-observed')).params.id, null);
  h.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 0, reason: 'user request' } });
  assert.equal((await h.wait(m => m.method === 'cancel-observed')).params.requestId, 0);
  const slow = h.call(0, 'echo', { delay: 80, outputLevel: 'full' });
  const fast = h.call(null, 'plain', { outputLevel: 'diagnostic' });
  assert.equal((await fast).result.structuredContent.outputLevel, 'diagnostic');
  assert.equal((await slow).result.structuredContent.args.delay, 80);
  assert.ok(h.messages.findIndex(m => !m.method && m.id === null) < h.messages.findIndex(m => !m.method && m.id === 0));
  const fail = await h.call('fail', 'failure', {}); assert.equal(fail.result.isError, true);
  const rpc = await h.call('rpc', 'failure', { rpc: true }); assert.deepEqual(rpc.error, { code: -32000, message: 'uncertain upstream error', data: { maybe: true } });
  assert.doesNotMatch(h.stderr(), /PRIVATE/);
});

test('JSONL buffering accepts split input; stdin EOF terminates own child', async t => {
  const h = harness(t);
  h.child.stdin.write('{"jsonrpc":"2.0","id":"split","method":"tools/');
  h.child.stdin.write('list"}\n');
  assert.equal((await h.wait(m => m.id === 'split')).result.tools[0].name, 'echo');
  const pid = (await h.request('pid', 'initialize')).result._meta.pid;
  h.child.stdin.end(); assert.equal((await h.closed).code, 0);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('upstream failure exits gateway and does not expose upstream stderr', async t => {
  const h = harness(t); h.send({ jsonrpc: '2.0', method: 'die' });
  assert.equal((await h.closed).code, 7);
  assert.match(h.stderr(), /exited/); assert.doesNotMatch(h.stderr(), /PRIVATE/);
});

test('spawn failure closes gateway promptly', async t => {
  const h = harness(t, '');
  h.child.stdin.end(); await h.closed;
  const r = spawnSync(process.execPath, [gateway, '--server', 'missing', '--', '/no-such-executable'], { encoding: 'utf8', timeout: 4000 });
  assert.equal(r.status, 1); assert.match(r.stderr, /unable to start/);
});


test('output schema local references retain their original target after adding the envelope', async t => {
  const code = fixture.replace("required:['value'],properties:{value:{type:'string'}}", "required:['value'],$defs:{Value:{type:'string'}},properties:{value:{$ref:'#/$defs/Value'}},examples:[{$ref:'#/literal'}]");
  const h = harness(t, code);
  const schema = (await h.request('refs', 'tools/list')).result.tools[0].outputSchema;
  assert.equal(schema.anyOf[0].properties.value.$ref, '#/anyOf/0/$defs/Value');
  assert.equal(schema.anyOf[0].examples[0].$ref, '#/literal');
  assert.equal(schema.anyOf[0].$defs.Value.type, 'string');
});

test('the published output schema includes the replay receipt for a compact paged result', async t => {
  const code = fixture
    .replace("required:['value'],properties:{value:{type:'string'}}",
      "required:['value'],properties:{value:{type:'string'},page:{type:'object',properties:{rows:{type:'integer'}}}}")
    .replace("structuredContent:{value:'fixture',args:a,calls}",
      "structuredContent:{value:'fixture',items:[1,2,3,4],page:{rows:4},nextCursor:'fixture-next'}");
  const h = harness(t, code);
  const schema = (await h.request('list', 'tools/list')).result.tools[0].outputSchema;
  const validate = new Ajv().compile(schema);
  const response = (await h.call('preview', 'echo', {})).result.structuredContent;
  assert.ok(validate(response), JSON.stringify(validate.errors));
  assert.deepEqual(response.page, { rows: 4, previewRows: 4, requiresReplay: true });
  assert.equal(response.summary.structuredContent.nextCursor, undefined);
});

test('cancellation while discovering schemas never dispatches the cancelled action', async t => {
  const code = fixture.replace("if(m.method==='tools/list') return send(", "if(m.method==='tools/list') return setTimeout(()=>send(").replace("nextCursor:'second'}});", "nextCursor:'second'}}),80);");
  const h = harness(t, code);
  const cancelled = h.call('cancel-me', 'echo', {});
  h.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'cancel-me' } });
  assert.equal((await cancelled).error.code, -32800);
  assert.equal((await h.call('next', 'echo', { outputLevel: 'full' })).result.structuredContent.calls, 1);
});

test('concurrent cold calls share cursor requests and preserve typed request IDs', async t => {
  const code = fixture.replace(" if(m.method==='tools/list') return", ` if(m.method==='tools/list') send({jsonrpc:'2.0',method:'catalog-page',params:{cursor:m.params?.cursor}});
 if(m.method==='tools/list') return`);
  const h = harness(t, code);
  const all = await Promise.all([
    h.call(0, 'echo', { value: 'numeric', outputLevel: 'full' }),
    h.call('0', 'echo', { value: 'string', outputLevel: 'full' }),
    h.call('second', 'collision', { outputLevel: 'native', __outputLevel: 'full' }),
  ]);
  assert.deepEqual(all.map(reply => [reply.id, reply.result.structuredContent.args]), [
    [0, { value: 'numeric' }], ['0', { value: 'string' }], ['second', { outputLevel: 'native' }],
  ]);
  assert.deepEqual(h.messages.filter(m => m.method === 'catalog-page').map(m => m.params.cursor), [undefined, 'second']);
});

test('cyclic upstream catalogs return an error without retrying a cursor or forwarding the tool call', async t => {
  const code = fixture.replace("let calls=0;", "let calls=0, pages=0;").replace(" if(m.method==='tools/list') return", ` if(m.method==='tools/list') {
   send({jsonrpc:'2.0',method:'catalog-page',params:{cursor:m.params?.cursor}});
   if(++pages<=4) send({jsonrpc:'2.0',id:m.id,result:{tools:[],nextCursor:''}});
   return;
 }
 if(m.method==='tools/list') return`);
  const h = harness(t, code);
  const result = await h.call('cycle', 'echo', {});
  assert.deepEqual(result.error, { code: -32000, message: 'Upstream tools/list returned a repeated cursor' });
  assert.deepEqual(h.messages.filter(m => m.method === 'catalog-page').map(m => m.params.cursor), [undefined, '']);
});

test('resuming at the last page does not mark earlier native schemas or retrieval names discovered', async t => {
  const code = fixture.replace("name:'plain'", "name:'output_read'")
    .replace("properties:{value:{type:'string'}},additionalProperties:false", "properties:{value:{type:'string'},outputLevel:{type:'string'}},additionalProperties:false");
  const h = harness(t, code);
  const tail = (await h.request('direct-final', 'tools/list', { cursor: 'second' })).result;
  assert.deepEqual(tail.tools.map(tool => tool.name), ['collision', 'failure']);
  const reply = await h.call('native-key', 'echo', { outputLevel: 'native value', _outputLevel: 'full' });
  assert.deepEqual(reply.result.structuredContent.args, { outputLevel: 'native value' });
  const visited = (await h.request('complete', 'tools/list', { cursor: 'second' })).result;
  assert.equal(visited.tools.at(-1).name, '_output_read');
});

test('late discovery replies after a catalog change stay private and cannot replace the new schema', async t => {
  const code = fixture.replace('let calls=0;', 'let calls=0, firstPage;').replace(" if(m.method==='tools/list') return", ` if(m.method==='tools/list' && !firstPage) {
   firstPage={jsonrpc:'2.0',id:m.id,result:{tools:JSON.parse(JSON.stringify(tools.slice(0,2))),nextCursor:'second'}};
   return send({jsonrpc:'2.0',method:'catalog-held'});
 }
 if(m.method==='change-held') {
   tools[0].inputSchema.properties.outputLevel={type:'string'};
   send({jsonrpc:'2.0',method:'notifications/tools/list_changed'});
   send(firstPage);
   return send({jsonrpc:'2.0',method:'late-page-sent'});
 }
 if(m.method==='tools/list') return`);
  const h = harness(t, code);
  const stale = h.call('stale', 'echo', { outputLevel: 'full' });
  await h.wait(m => m.method === 'catalog-held');
  h.send({ jsonrpc: '2.0', method: 'change-held' });
  assert.equal((await stale).error.code, -32000);
  await h.wait(m => m.method === 'late-page-sent');
  assert.ok(h.messages.every(m => !String(m.id).startsWith('output-gateway:')));
  const updated = await h.call('updated', 'echo', { outputLevel: 'native value', _outputLevel: 'full' });
  assert.deepEqual(updated.result.structuredContent.args, { outputLevel: 'native value' });
});

test('discovery timeout permits a fresh request and keeps a delayed internal response private', async t => {
  const fasterDeadline = `
    const set = globalThis.setTimeout;
    let shortened = false;
    globalThis.setTimeout = (fn, ms, ...args) => {
      if (!shortened && ms >= 19000 && ms <= 20000) {
        shortened = true;
        return set(fn, 60, ...args);
      }
      return set(fn, ms, ...args);
    };
  `;
  const code = fixture.replace('let calls=0;', 'let calls=0, heldPage;').replace(" if(m.method==='tools/list') return", ` if(m.method==='tools/list' && !heldPage) {
   heldPage={jsonrpc:'2.0',id:m.id,result:{tools:[],nextCursor:'stale'}};
   return;
 }
 if(m.method==='release-timed-page') {
   send(heldPage);
   return send({jsonrpc:'2.0',method:'timed-page-sent'});
 }
 if(m.method==='tools/list') return`);
  const h = harness(t, code, 'fixture', ['--import', `data:text/javascript,${encodeURIComponent(fasterDeadline)}`]);
  const timed = await h.call('deadline', 'echo', {});
  assert.deepEqual(timed.error, { code: -32000, message: 'Upstream tools/list discovery timed out' });
  const fresh = await h.call('fresh', 'echo', { outputLevel: 'full' });
  assert.equal(fresh.result.structuredContent.calls, 1);
  h.send({ jsonrpc: '2.0', method: 'release-timed-page' });
  await h.wait(m => m.method === 'timed-page-sent');
  assert.ok(h.messages.every(m => !String(m.id).startsWith('output-gateway:')));
});

test('original retrieval restores saved image blocks without executing the action again', async t => {
  const code = fixture.replace("setTimeout(()=>send({jsonrpc:'2.0',id:m.id,result})", "if(m.params.name==='image') result.content=[{type:'image',mimeType:'image/png',data:'iVBORw0KGgo='},{type:'text',text:'image evidence'}]; setTimeout(()=>send({jsonrpc:'2.0',id:m.id,result})");
  const h = harness(t, code);
  const compact = (await h.call('image', 'image', {})).result;
  const artifact = compact.structuredContent.artifact.path;
  const saved = JSON.parse(fs.readFileSync(path.join(h.root, artifact), 'utf8'));
  const original = (await h.call('original', 'output_read', { artifact, format: 'original', outputLevel: 'full' })).result;
  assert.deepEqual(original, saved);
  assert.equal(original.content[0].type, 'image');
  assert.equal((await h.call('count-image', 'plain', { outputLevel: 'full' })).result.structuredContent.calls, 2);
  assert.equal((await h.call('need-full', 'output_read', { artifact, format: 'original' })).error.code, -32602);
  fs.writeFileSync(path.join(h.root, artifact), ' '.repeat(8 * 1024 * 1024 + 1));
  const large = await h.call('too-large', 'output_read', { artifact, format: 'original', outputLevel: 'full' });
  assert.equal(large.error.code, -32602);
});

test('Apex evidence read shares output_read paging and full replay', async t => {
  const code = fixture.replace(
    "{name:'plain',inputSchema:{type:'object',properties:{}}}",
    "{name:'apex_evidence',inputSchema:{type:'object',properties:{operation:{type:'string'},outputLevel:{type:'string'}}}}",
  );
  const h = harness(t, code, 'apex-tools');
  const list = (await h.request('list-evidence', 'tools/list')).result.tools;
  const schema = list.find(tool => tool.name === 'apex_evidence').inputSchema;
  assert.ok(schema.properties.outputLevel);
  assert.equal(schema.properties._outputLevel, undefined);
  const artifact = (await h.call('save-evidence', 'echo', {})).result.structuredContent.artifact.path;
  for (const options of [{ limit: 101 }, { format: 'original', outputLevel: 'full' }]) {
    const old = await h.call(`old-${options.format}`, 'output_read', { artifact, ...options });
    const current = await h.call(`new-${options.format}`, 'apex_evidence', { operation: 'read', artifact, ...options });
    assert.ok(old.result);
    assert.deepEqual(current.result, old.result);
  }
  const compare = await h.call('compare-evidence', 'apex_evidence', { operation: 'compare', outputLevel: 'full' });
  assert.deepEqual(compare.result.structuredContent.args, { operation: 'compare' });
  assert.equal(compare.result.structuredContent.calls, 2);
});

test('failure stderr is retained privately with an actionable artifact reference', async t => {
  const h = harness(t);
  h.send({ jsonrpc: '2.0', method: 'die' });
  assert.equal((await h.closed).code, 7);
  const match = h.stderr().match(/stderr retained at (artifacts\/agent-output\/[^ ]+)/);
  assert.ok(match, h.stderr());
  assert.match(fs.readFileSync(path.join(h.root, match[1]), 'utf8'), /PRIVATE RAW OUTPUT SHOULD NEVER BE LOGGED/);
  assert.equal(fs.statSync(path.join(h.root, match[1])).mode & 0o777, 0o600);
  assert.doesNotMatch(h.stderr(), /PRIVATE RAW/);
});

test('stdin EOF lets the upstream perform graceful cleanup before escalation', async t => {
  const code = fixture + `\nrequire('node:readline').createInterface({input:process.stdin}).on('close',()=>{require('node:fs').writeFileSync('graceful-cleanup','yes');setTimeout(()=>process.exit(0),80)});`;
  const h = harness(t, code);
  await h.request('ready', 'initialize');
  h.child.stdin.end();
  assert.equal((await h.closed).code, 0);
  assert.equal(fs.readFileSync(path.join(h.root, 'graceful-cleanup'), 'utf8'), 'yes');
});

const isLive = pid => {
  try {
    process.kill(pid, 0);
    // A reparented zombie has exited; some container init processes reap slowly.
    if (process.platform === 'linux' && /\) Z /.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8'))) return false;
    return true;
  } catch (error) { if (error.code === 'ESRCH' || error.code === 'ENOENT') return false; throw error; }
};

test('EOF bounds ignored SIGTERM and cleans the owned grandchild process group', { skip: process.platform === 'win32' }, async t => {
  const grandchild = "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)";
  const code = fixture + `\nconst gc=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(grandchild)}],{stdio:'ignore'});require('node:fs').writeFileSync('grandchild.pid',String(gc.pid));process.on('SIGTERM',()=>{});setInterval(()=>{},1000);`;
  const h = harness(t, code);
  const pid = (await h.request('root-pid', 'initialize')).result._meta.pid;
  const descendant = Number(fs.readFileSync(path.join(h.root, 'grandchild.pid'), 'utf8'));
  h.child.stdin.end();
  assert.equal((await h.closed).code, 0);
  assert.equal(isLive(pid), false);
  assert.equal(isLive(descendant), false);
});

test('closed object branches in composed input schemas accept the presentation key', async t => {
  const code = fixture.replace("inputSchema:{type:'object',properties:{value:{type:'string'}},additionalProperties:false}", "inputSchema:{type:'object',allOf:[{type:'object',properties:{value:{type:'string'}},additionalProperties:false}]}");
  const validatingCode = code.replace('calls++;', "if(m.params.name==='echo' && Object.keys(m.params.arguments||{}).some(k=>k!=='value'))return send({jsonrpc:'2.0',id:m.id,error:{code:-32602,message:'unknown upstream argument'}});calls++;");
  const h = harness(t, validatingCode);
  const tool = (await h.request('composite', 'tools/list')).result.tools[0];
  assert.deepEqual(tool.inputSchema.properties.outputLevel.enum, ['compact', 'diagnostic', 'full']);
  assert.equal(tool.inputSchema.allOf[0].additionalProperties, false);
  assert.deepEqual(tool.inputSchema.allOf[0].properties.outputLevel.enum, ['compact', 'diagnostic', 'full']);
  assert.deepEqual((await h.call('composed-call', 'echo', { value: 'original', outputLevel: 'full' })).result.structuredContent.args, { value: 'original' });
  assert.equal((await h.call('upstream-validation', 'echo', { unknown: true, outputLevel: 'full' })).error.message, 'unknown upstream argument');
});

test('same-object local refs accept outputLevel without opening nested values or original definitions', async t => {
  const schema = { type: 'object', $ref: '#/$defs/Args', $defs: {
    Args: { type: 'object', properties: { value: { type: 'string' }, child: { $ref: '#/$defs/Args' } }, additionalProperties: false },
    __outputLevel: { type: 'number' },
  } };
  const code = fixture.replace("inputSchema:{type:'object',properties:{value:{type:'string'}},additionalProperties:false}", 'inputSchema:' + JSON.stringify(schema));
  const h = harness(t, code);
  const decorated = (await h.request('local-ref', 'tools/list')).result.tools[0].inputSchema;
  assert.notEqual(decorated.$ref, schema.$ref);
  const refName = decorated.$ref.split('/').at(-1);
  const args = decorated.$defs[refName];
  assert.deepEqual(args.properties.outputLevel.enum, ['compact', 'diagnostic', 'full']);
  assert.equal(args.additionalProperties, false);
  assert.deepEqual(decorated.$defs.Args, schema.$defs.Args, 'nested child ref retains the original closed schema');
  const preserved = Object.keys(decorated.$defs).find(name => name.startsWith('__upstreamInput'));
  assert.deepEqual(args.properties.child, { $ref: '#/$defs/' + preserved + '/$defs/Args' }, 'recursive property resolves to the preserved source');
  assert.deepEqual(decorated.$defs.__outputLevel, { type: 'number' }, 'generated definition avoids upstream names');
  assert.deepEqual((await h.call('ref-call', 'echo', { value: 'ok', outputLevel: 'full' })).result.structuredContent.args, { value: 'ok' });
});

test('nested root refs retain the original argument restrictions', async t => {
  const schema = { type: 'object', $ref: '#/$defs/Args', $defs: {
    Args: { type: 'object', properties: { child: { $ref: '#' } }, additionalProperties: false },
  } };
  const code = fixture.replace("inputSchema:{type:'object',properties:{value:{type:'string'}},additionalProperties:false}", 'inputSchema:' + JSON.stringify(schema));
  const h = harness(t, code);
  const decorated = (await h.request('nested-root-ref', 'tools/list')).result.tools[0].inputSchema;
  const args = decorated.$defs[decorated.$ref.split('/').at(-1)];
  const originalRoot = decorated.$defs[args.properties.child.$ref.split('/').at(-1)];
  const originalArgs = originalRoot.$defs.Args;
  assert.equal(originalArgs.additionalProperties, false);
  assert.equal(originalArgs.properties.outputLevel, undefined, 'nested object must still reject presentation arguments');
  assert.equal(originalRoot.$ref, args.properties.child.$ref + '/$defs/Args');
});

test('same-instance reference cycles terminate while being decorated', async t => {
  const schema = { type: 'object', $ref: '#/$defs/A', $defs: { A: { $ref: '#/$defs/B' }, B: { $ref: '#/$defs/A' } } };
  const code = fixture.replace("inputSchema:{type:'object',properties:{value:{type:'string'}},additionalProperties:false}", 'inputSchema:' + JSON.stringify(schema));
  const h = harness(t, code);
  const decorated = (await h.request('cyclic-refs', 'tools/list')).result.tools[0].inputSchema;
  const first = decorated.$defs[decorated.$ref.split('/').at(-1)];
  const second = decorated.$defs[first.$ref.split('/').at(-1)];
  assert.equal(second.$ref, decorated.$ref);
  assert.deepEqual(decorated.$defs.A, schema.$defs.A);
});

test('local refs inside an embedded resource use its own definitions', async t => {
  const outerArgs = { type: 'object', properties: { outer: { type: 'string' } }, additionalProperties: false };
  const innerArgs = { type: 'object', properties: { inner: { type: 'string' } }, additionalProperties: false };
  const schema = { type: 'object', $defs: { Args: outerArgs }, allOf: [{
    $id: 'https://example.invalid/local', $ref: '#/$defs/Args', $defs: { Args: innerArgs },
  }] };
  const code = fixture.replace("inputSchema:{type:'object',properties:{value:{type:'string'}},additionalProperties:false}", 'inputSchema:' + JSON.stringify(schema));
  const h = harness(t, code);
  const decorated = (await h.request('resource-refs', 'tools/list')).result.tools[0].inputSchema;
  const inner = decorated.allOf[0];
  assert.equal(inner.$id, schema.allOf[0].$id);
  const target = inner.$defs[inner.$ref.split('/').at(-1)];
  assert.ok(target, 'adapted definition must be inside its resource');
  assert.deepEqual(target.properties.inner, { type: 'string' });
  assert.equal(target.properties.outer, undefined);
  assert.deepEqual(target.properties.outputLevel.enum, ['compact', 'diagnostic', 'full']);
  assert.equal(target.additionalProperties, false);
  assert.deepEqual(decorated.$defs.Args, outerArgs);
  const original = Object.values(inner.$defs).find(value => value.$ref);
  assert.equal(original.$id, undefined, 'preserved source must not redeclare the resource id');
});

test('a root resource id is retained once while local refs are relocated', async t => {
  const schema = { $id: 'https://example.invalid/root', type: 'object', $ref: '#/$defs/Args', $defs: {
    Args: { type: 'object', properties: { inner: { type: 'string' }, child: { $ref: '#' } }, additionalProperties: false },
  } };
  const code = fixture.replace("inputSchema:{type:'object',properties:{value:{type:'string'}},additionalProperties:false}", 'inputSchema:' + JSON.stringify(schema));
  const h = harness(t, code);
  const decorated = (await h.request('root-resource', 'tools/list')).result.tools[0].inputSchema;
  assert.equal(decorated.$id, schema.$id);
  const target = decorated.$defs[decorated.$ref.split('/').at(-1)];
  assert.ok(target.properties.outputLevel);
  const source = decorated.$defs[target.properties.child.$ref.split('/').at(-1)];
  assert.equal(source.$id, undefined);
  assert.ok(source.$ref.startsWith('#/$defs/'), 'preserved root refs use their new document position');
  assert.equal(source.$defs.Args.properties.outputLevel, undefined);
});


test('retrieval tool name avoids upstream names regardless of pagination order', async t => {
  const code = fixture.replace("name:'plain'", "name:'_output_read'").replace("name:'failure'", "name:'output_read'");
  const h = harness(t, code);
  const first = (await h.request('names1', 'tools/list')).result;
  assert.equal(first.tools[1].name, '_output_read');
  const second = (await h.request('names2', 'tools/list', { cursor: first.nextCursor })).result;
  assert.equal(second.tools.at(-1).name, '__output_read');
  const result = (await h.call('save-name', 'echo', {})).result;
  const artifact = result.structuredContent.artifact.path;
  const read = await h.call('retrieve-name', '__output_read', { artifact, limit: 10 });
  assert.equal(read.result.structuredContent.bytes, 10);
  const upstream = (await h.call('original-name', 'output_read', { outputLevel: 'full' })).result;
  assert.equal(upstream.structuredContent.calls, 2);
});

test('Apex help describes the wrapper retrieval route without shadowing an upstream name', async t => {
  const apex = fixture.replace("const tools=[", "const tools=[{name:'apex_help',inputSchema:{type:'object',properties:{tool:{type:'string'}}}},");
  const normal = harness(t, apex, 'apex-tools');
  const help = (await normal.call('retrieve-help', 'apex_help', { tool: 'output_read', outputLevel: 'full' })).result.structuredContent;
  assert.equal(help.tool, 'output_read');
  assert.deepEqual(help.inputSchema.properties.format.enum, ['page', 'collection', 'original']);
  assert.equal((await normal.call('echo', 'echo', { outputLevel: 'full' })).result.structuredContent.calls, 1);

  const collision = harness(t, apex.replace("name:'failure'", "name:'output_read'"), 'apex-tools');
  const upstream = (await collision.call('native-help', 'apex_help', { tool: 'output_read', outputLevel: 'full' })).result.structuredContent;
  assert.deepEqual(upstream.args, { tool: 'output_read' });
  const renamed = (await collision.call('renamed-help', 'apex_help', { tool: '_output_read', outputLevel: 'full' })).result.structuredContent;
  assert.equal(renamed.tool, '_output_read');
  assert.deepEqual(renamed.inputSchema, help.inputSchema);
});

test('unexpected root exit cleans the owned grandchild before gateway completion', { skip: process.platform === 'win32' }, async t => {
  const grandchild = "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)";
  const code = fixture + `\nconst gc=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(grandchild)}],{stdio:'ignore'});require('node:fs').writeFileSync('grandchild.pid',String(gc.pid));`;
  const h = harness(t, code);
  await h.request('unexpected-ready', 'initialize');
  const descendant = Number(fs.readFileSync(path.join(h.root, 'grandchild.pid'), 'utf8'));
  h.send({ jsonrpc: '2.0', method: 'die' });
  assert.equal((await h.closed).code, 7);
  assert.equal(isLive(descendant), false);
});

test('opaque empty cursors and tool-list changes preserve discovery and collision safety', async t => {
  const code = fixture.replace("m.params?.cursor?", "m.params && Object.hasOwn(m.params,'cursor')?").replace("nextCursor:'second'", "nextCursor:''").replace("if(m.method==='die')", "if(m.method==='change'){tools[0].inputSchema.properties.outputLevel={type:'string'};return send({jsonrpc:'2.0',method:'notifications/tools/list_changed'})} if(m.method==='die')");
  const h = harness(t, code);
  const first = (await h.request('empty-first', 'tools/list')).result;
  assert.equal(first.nextCursor, '');
  assert.equal(first.tools.length, 2);
  const second = (await h.request('empty-second', 'tools/list', { cursor: '' })).result;
  assert.equal(second.tools.at(-1).name, 'output_read');
  h.send({ jsonrpc: '2.0', method: 'change' });
  await h.wait(m => m.method === 'notifications/tools/list_changed');
  const changed = (await h.call('changed-call', 'echo', { outputLevel: 'upstream', _outputLevel: 'full' })).result;
  assert.deepEqual(changed.structuredContent.args, { outputLevel: 'upstream' });
});

// A playwright-official stand-in: `hold` calls get no reply until `release-held` (a cancel drops one, as the SDK does).
const browserFixture = String.raw`
const {createInterface}=require('node:readline');
const held=new Map();
function send(m){process.stdout.write(JSON.stringify(m)+'\n')}
const reply=id=>send({jsonrpc:'2.0',id,result:{content:[{type:'text',text:'ok '+id}]}});
createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);
 if(m.method==='tools/list') return send({jsonrpc:'2.0',id:m.id,result:{tools:['browser_navigate','browser_close'].map(name=>({name,inputSchema:{type:'object'}}))}});
 if(m.method==='notifications/cancelled') { held.delete(JSON.stringify(m.params.requestId)); return send({jsonrpc:'2.0',method:'cancel-observed',params:m.params}); }
 if(m.method==='release-held') { for(const id of held.values()) reply(id); held.clear(); return; }
 if(m.method==='late-reply') return send({jsonrpc:'2.0',id:m.params.id,result:{content:[{type:'text',text:'late'}],_meta:{other:1,'apex/browser-lease':{state:'reserved',leaseId:'fake'}}}});
 if(m.method!=='tools/call') return;
 if(m.params.arguments?.hold) { held.set(JSON.stringify(m.id),m.id); return send({jsonrpc:'2.0',method:'held',params:{id:m.id}}); }
 reply(m.id);
});
`;
function browserHarness(t) {
  const h = harness(t, browserFixture, 'playwright-official', [], { ...cleanEnv(), APEX_BROWSER_LOCK: 'scratch/lease.lock', APEX_PW_CDP: '' });
  return { ...h, lock: path.join(h.root, 'scratch/lease.lock') };
}

// #11182: what each browser server hides from tools/list. A change here is a listing-cost change: re-measure
// with `node tools/mcp/mcp-listing-cost.mjs --json` (docs/notes/MCP-CONDENSE-2026-12-12.md).
test('the unlisted tails are pinned (#11182)', () => {
  assert.deepEqual(UNLISTED_TOOLS['chrome-devtools'], [
    'analyze_heapsnapshot_contexts', 'drag', 'fill', 'fill_form', 'get_css_styles', 'get_heapsnapshot_details',
    'get_heapsnapshot_dominators', 'get_heapsnapshot_edges', 'get_heapsnapshot_object_details',
    'get_heapsnapshot_retainers', 'handle_dialog', 'hover', 'query_heapsnapshot_objects', 'resize_page',
    'screencast_start', 'screencast_stop', 'type_text', 'upload_file',
  ]);
  assert.deepEqual(UNLISTED_TOOLS['playwright-official'], [
    'browser_click', 'browser_console_messages', 'browser_drop', 'browser_file_upload', 'browser_fill_form',
    'browser_handle_dialog', 'browser_hover', 'browser_navigate_back', 'browser_network_requests',
    'browser_press_key', 'browser_select_option', 'browser_type', 'browser_wait_for',
  ]);
  assert.deepEqual(Object.keys(UNLISTED_TOOLS).sort(), ['chrome-devtools', 'playwright-official'], 'other servers list everything');
  // The gateway itself calls these by name (lease probes and close); they stay listed.
  const gatewayCalls = ['browser_tabs', 'browser_close', 'list_pages'];
  assert.deepEqual(Object.values(UNLISTED_TOOLS).flat().filter(name => gatewayCalls.indexOf(name) >= 0), []);
});

const tailFixture = String.raw`
const {createInterface}=require('node:readline');
function send(m){process.stdout.write(JSON.stringify(m)+'\n')}
const tools=['browser_navigate','browser_close','browser_click','browser_hover'].map(name=>({name,description:name+' tool',inputSchema:{type:'object',properties:{ref:{type:'string'}}}}));
createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);
 if(m.method==='tools/list') return send({jsonrpc:'2.0',id:m.id,result:{tools}});
 if(m.method!=='tools/call') return;
 send({jsonrpc:'2.0',id:m.id,result:{content:[{type:'text',text:'ran '+m.params.name}],structuredContent:{name:m.params.name,args:m.params.arguments}}});
});
`;

test('a hidden tool is unlisted yet runs through tool_call, with the browser lease and output level (#11182)', async t => {
  const h = harness(t, tailFixture, 'playwright-official', [], { ...cleanEnv(), APEX_BROWSER_LOCK: 'scratch/lease.lock', APEX_PW_CDP: '' });
  const lock = path.join(h.root, 'scratch/lease.lock');
  const tools = (await h.request('list', 'tools/list')).result.tools;
  assert.deepEqual(tools.map(x => x.name), ['browser_navigate', 'browser_close', 'output_read', 'release_browser', 'tool_call']);
  const dispatch = tools.at(-1);
  assert.deepEqual(dispatch.inputSchema.properties.tool.enum, ['browser_click', 'browser_hover']);
  assert.deepEqual(dispatch.inputSchema.required, ['tool']);

  const described = (await h.call('describe', 'tool_call', { tool: 'browser_hover', describe: true })).result.structuredContent;
  assert.equal(described.tool, 'browser_hover');
  assert.equal(described.description, 'browser_hover tool');
  assert.deepEqual(described.inputSchema.properties.ref, { type: 'string' });
  assert.ok(!fs.existsSync(lock), 'describing never reserves the browser');

  const ran = (await h.call('click', 'tool_call', { tool: 'browser_click', args: { ref: 'e7' }, outputLevel: 'full' })).result;
  assert.deepEqual(ran.structuredContent, { name: 'browser_click', args: { ref: 'e7' } }, 'the target runs with its own args; the level key is not forwarded');
  assert.ok(fs.existsSync(lock), 'a dispatched browser call reserves the lease like a direct one');

  // Hidden is a listing filter only: the name still works directly (mcp-cli.mjs, cdmcp-*.py).
  assert.equal((await h.call('direct', 'browser_hover', { ref: 'e1' })).result.structuredContent.name, 'browser_hover');
  const listedViaDispatch = await h.call('listed', 'tool_call', { tool: 'browser_navigate' });
  assert.equal(listedViaDispatch.error.code, -32602, 'a listed tool is called directly, not dispatched');
  assert.equal((await h.call('unknown', 'tool_call', { tool: 'nope' })).error.code, -32602);
  assert.equal((await h.call('badargs', 'tool_call', { tool: 'browser_click', args: [1] })).error.code, -32602);
});

test('a server without an allow-list lists every tool and gets no tool_call (#11182)', async t => {
  const h = harness(t, tailFixture, 'fixture');
  const names = (await h.request('list', 'tools/list')).result.tools.map(x => x.name);
  assert.deepEqual(names, ['browser_navigate', 'browser_close', 'browser_click', 'browser_hover', 'output_read']);
});

test('a cancelled playwright browser call no longer pins the lease: a later close releases it (#8560)', async t => {
  const h = browserHarness(t);
  await h.request('list', 'tools/list');
  h.send({ jsonrpc: '2.0', id: 'nav', method: 'tools/call', params: { name: 'browser_navigate', arguments: { hold: true } } });
  await h.wait(m => m.method === 'held' && m.params.id === 'nav');
  assert.ok(fs.existsSync(h.lock), 'the browser call reserved the lock');
  h.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'nav', reason: 'user interrupt' } });
  await h.wait(m => m.method === 'cancel-observed');
  assert.ok(fs.existsSync(h.lock), 'a cancel alone does not release the browser');
  assert.equal((await h.call('close', 'browser_close', {})).result.isError, undefined);
  assert.ok(!fs.existsSync(h.lock), 'the successful close unlinks the lock');
});

test('a late reply to a cancelled browser call cannot attest a released lease', async t => {
  const h = browserHarness(t);
  await h.request('list', 'tools/list');
  h.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'browser_navigate', arguments: { hold: true } } });
  await h.wait(m => m.method === 'held');
  h.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } });
  await h.wait(m => m.method === 'cancel-observed');
  const close = await h.call('1', 'browser_close', {});
  assert.equal(close.result._meta['apex/browser-lease'].state, 'reserved');
  assert.ok(!fs.existsSync(h.lock));
  h.send({ jsonrpc: '2.0', method: 'late-reply', params: { id: 1 } });
  const late = await h.wait(m => m.id === 1);
  assert.equal(late.result._meta.other, 1);
  assert.equal(Object.hasOwn(late.result._meta, 'apex/browser-lease'), false);
});

test('a close that overlaps another browser call releases once both settle (#8560)', async t => {
  const h = browserHarness(t);
  await h.request('list', 'tools/list');
  h.send({ jsonrpc: '2.0', id: 'nav', method: 'tools/call', params: { name: 'browser_navigate', arguments: { hold: true } } });
  await h.wait(m => m.method === 'held' && m.params.id === 'nav');
  assert.equal((await h.call('close', 'browser_close', {})).result.isError, undefined);
  assert.ok(fs.existsSync(h.lock), 'the in-flight navigate still holds the browser');
  h.send({ jsonrpc: '2.0', method: 'release-held' });
  await h.wait(m => !m.method && m.id === 'nav');
  assert.ok(!fs.existsSync(h.lock), 'the lease is released once the overlapping call settles');
  // A browser call after a close reopens the browser and keeps its own reservation.
  await h.call('nav2', 'browser_navigate', {});
  assert.ok(fs.existsSync(h.lock), 'a new call reserves again');
});

test('a browser call after a close cancels the pending release (#8560)', async t => {
  const h = browserHarness(t);
  await h.request('list', 'tools/list');
  h.send({ jsonrpc: '2.0', id: 'nav', method: 'tools/call', params: { name: 'browser_navigate', arguments: { hold: true } } });
  await h.wait(m => m.method === 'held' && m.params.id === 'nav');
  await h.call('close', 'browser_close', {});
  await h.call('reopen', 'browser_navigate', {});
  h.send({ jsonrpc: '2.0', method: 'release-held' });
  await h.wait(m => !m.method && m.id === 'nav');
  assert.ok(fs.existsSync(h.lock), 'the reopened browser keeps the reservation');
});

test('a lock-file write failure is a private non-dispatch tool error (#8561)', async t => {
  const root = mkTmpDir('output-gateway-lockfail-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const blocker = path.join(root, 'not-a-dir');
  fs.writeFileSync(blocker, '');
  const h = harness(t, browserFixture, 'playwright-official', [], { ...cleanEnv(), APEX_BROWSER_LOCK: path.join(blocker, 'lease.lock'), APEX_PW_CDP: '' });
  await h.request('list', 'tools/list');
  const reply = await h.call('nav', 'browser_navigate', {});
  assert.equal(reply.error, undefined);
  assert.equal(reply.result.isError, true);
  assert.deepEqual(reply.result.structuredContent, {
    ok: false,
    error: 'browser_reservation_refused',
    message: 'The shared Apex browser reservation could not be verified.',
  });
  assert.deepEqual(reply.result._meta['apex/browser-lease'], {state: 'refused', dispatch: 'not_sent'});
  assert.ok(!JSON.stringify(reply.result).includes(blocker));
});

test('cancelling the last overlapping call after an acknowledged close releases the lease (#8560)', async t => {
  const h = browserHarness(t);
  await h.request('list', 'tools/list');
  h.send({ jsonrpc: '2.0', id: 'nav', method: 'tools/call', params: { name: 'browser_navigate', arguments: { hold: true } } });
  await h.wait(m => m.method === 'held' && m.params.id === 'nav');
  await h.call('close', 'browser_close', {});
  assert.ok(fs.existsSync(h.lock), 'the in-flight navigate still holds the browser');
  h.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'nav', reason: 'user interrupt' } });
  await h.wait(m => m.method === 'cancel-observed');
  assert.ok(!fs.existsSync(h.lock), 'the cancel settles the last call, so the close releases');
});

test('a cancelled browser_close keeps the lease; the next close releases it (#8560)', async t => {
  const h = browserHarness(t);
  await h.request('list', 'tools/list');
  await h.call('nav', 'browser_navigate', {});
  h.send({ jsonrpc: '2.0', id: 'close', method: 'tools/call', params: { name: 'browser_close', arguments: { hold: true } } });
  await h.wait(m => m.method === 'held' && m.params.id === 'close');
  h.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'close', reason: 'user interrupt' } });
  await h.wait(m => m.method === 'cancel-observed');
  assert.ok(fs.existsSync(h.lock), 'a cancelled close releases nothing');
  await h.call('close2', 'browser_close', {});
  assert.ok(!fs.existsSync(h.lock), 'the next successful close releases');
});

const chromeFixture = browserFixture.replace("['browser_navigate','browser_close']", "['list_pages','navigate_page']");
function chromeHarness(t) {
  const h = harness(t, chromeFixture, 'chrome-devtools', [], { ...cleanEnv(), APEX_BROWSER_LOCK: 'scratch/lease.lock', APEX_CDT_BROWSER_URL: '' });
  return { ...h, lock: path.join(h.root, 'scratch/lease.lock') };
}

test('chrome-devtools reserves the browser lease and release_browser unlinks it (#8550)', async t => {
  const h = chromeHarness(t);
  const listed = (await h.request('list', 'tools/list')).result;
  assert.ok(listed.tools.some(tool => tool.name === 'release_browser'), 'the gateway advertises release_browser');
  assert.equal(fs.existsSync(h.lock), false, 'listing tools does not take the lease');
  await h.call('pages', 'list_pages', {});
  assert.equal(fs.existsSync(h.lock), false, 'a list with no lease held reserves nothing');
  await h.call('open', 'navigate_page', {});
  assert.equal(readLock(h.lock).held, true, 'a chrome-devtools browser call reserves the lock');
  assert.equal(readLock(h.lock).tool, 'chrome-devtools');
  const released = await h.call('release', 'release_browser', {});
  assert.equal(released.error, undefined);
  assert.equal(released.result.isError, undefined);
  assert.equal(released.result.structuredContent.lock.held, false);
  assert.equal(readLock(h.lock).held, false, 'apex_status lock.held is false after release_browser');
  assert.equal(fs.existsSync(h.lock), false);
  const again = await h.call('release2', 'release_browser', {});
  assert.equal(again.result.structuredContent.lock.held, false, 'a second release stays clear');
});

test('an old corrupt lock is reaped when a browser call reserves (#8561)', async t => {
  const h = browserHarness(t);
  fs.mkdirSync(path.dirname(h.lock), { recursive: true });
  fs.writeFileSync(h.lock, 'garbage');
  const seconds = (Date.now() - CORRUPT_LOCK_STALE_MS - 5000) / 1000;
  fs.utimesSync(h.lock, seconds, seconds);
  await h.request('list', 'tools/list');
  const reply = await h.call('nav', 'browser_navigate', {});
  assert.equal(reply.result?.isError, undefined);
  const info = readLock(h.lock);
  assert.equal(info.held, true, 'the call replaced the corrupt lock with its own lease');
  assert.equal(info.tool, 'playwright-official');
  assert.notEqual(fs.readFileSync(h.lock, 'utf8').trim(), 'garbage');
});

test('a fresh corrupt lock proves non-dispatch without exposing its path (#8561, #9856)', async t => {
  const h = browserHarness(t);
  fs.mkdirSync(path.dirname(h.lock), { recursive: true });
  fs.writeFileSync(h.lock, 'garbage');
  await h.request('list', 'tools/list');
  const reply = await h.call('nav', 'browser_navigate', {});
  assert.equal(reply.error, undefined);
  assert.equal(reply.result.isError, true);
  assert.equal(reply.result.structuredContent.error, 'browser_reservation_refused');
  assert.deepEqual(reply.result._meta['apex/browser-lease'], {state: 'refused', dispatch: 'not_sent'});
  assert.ok(!JSON.stringify(reply.result).includes(h.lock));
  assert.equal(fs.readFileSync(h.lock, 'utf8'), 'garbage', 'a fresh corrupt lock is not reaped');
});

// ---- list answers locally, release_browser quits the browser, idle release (#8560 / #8550) ----
// An upstream stand-in that launches a fake Chromium (a node process whose argv0 is `chrome`) on its first browser call.
const idleFixture = String.raw`
const {createInterface}=require('node:readline');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
let chrome=null, pages=[];
const held=new Map();
function send(m){process.stdout.write(JSON.stringify(m)+'\n')}
const reply=(id,text)=>send({jsonrpc:'2.0',id,result:{content:[{type:'text',text}]}});
function up(c){ try{ return !/^\d+ \(.*\) [ZX]/.test(fs.readFileSync('/proc/'+c.pid+'/stat','utf8')); }catch{ return false; } }
function launch(){ if(chrome&&up(chrome)) return; chrome=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{argv0:'chrome',stdio:'ignore'}); fs.writeFileSync('chrome.pid',String(chrome.pid)); const mine=chrome; mine.on('exit',()=>{ if(chrome===mine){ chrome=null; pages=[]; } }); pages=['about:blank']; }
function quit(){ if(chrome){ try{chrome.kill('SIGKILL')}catch{} chrome=null; } pages=[]; }
createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);
 if(m.method==='initialize') return send({jsonrpc:'2.0',id:m.id,result:{protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}}});
 if(m.method==='tools/list') return send({jsonrpc:'2.0',id:m.id,result:{tools:['list_pages','navigate_page','browser_tabs','browser_close'].map(name=>({name,inputSchema:{type:'object'}}))}});
 if(m.method==='release-held'){ for(const [id,text] of held.values()) reply(id,text); held.clear(); return; }
 if(m.method!=='tools/call') return;
 const a=m.params.arguments||{}, name=m.params.name;
 fs.appendFileSync('upstream.log',name+(a.action?':'+a.action:'')+'\n');
 if(name==='list_pages') return reply(m.id, pages.length?'## Pages\n'+pages.map((u,i)=>(i+1)+': '+u+(i===0?' [selected]':'')).join('\n'):'## Pages\nNo pages');
 if(name==='browser_tabs'&&a.action==='list') return reply(m.id, pages.length?'### Result\n'+pages.map((u,i)=>'- '+i+': '+(i===0?'(current) ':'')+'[]('+u+')').join('\n'):'### Result\nNo open tabs. Navigate to a URL to create one.');
 if(name==='browser_close'){ if(!chrome) return reply(m.id,'No open tabs.'); quit(); return reply(m.id,'closed'); }
 launch();
 if(a.url) pages=[a.url];
 if(a.hold){ held.set(JSON.stringify(m.id),[m.id,'ok']); return send({jsonrpc:'2.0',method:'held',params:{id:m.id}}); }
 reply(m.id,'ok');
});
`;
const until = async (predicate, ms = 4000) => { const stop = Date.now() + ms; while (Date.now() < stop) { if (await predicate()) return true; await new Promise(r => setTimeout(r, 25)); } return false; };
// Per server: the call that opens a browser, and the call that lists its pages.
const SERVERS = {
  'chrome-devtools': { open: (url = 'about:blank', more = {}) => ['navigate_page', { url, ...more }], list: ['list_pages', {}], localText: '## Pages\n(no browser is open in this session: the first page tool call launches one; list_pages made no reservation)', forwardedText: '## Pages\n1: about:blank [selected]', log: 'navigate_page\nlist_pages\n' },
  'playwright-official': { open: (url = 'about:blank', more = {}) => ['browser_tabs', { action: 'new', url, ...more }], list: ['browser_tabs', { action: 'list' }], localText: '### Result\nNo open tabs. Navigate to a URL to create one.', forwardedText: '### Result\n- 0: (current) [](about:blank)', log: 'browser_tabs:new\nbrowser_tabs:list\n' },
};
function idleHarness(t, server, idle = '0') {
  const h = harness(t, idleFixture, server, [], { ...cleanEnv(), APEX_BROWSER_LOCK: 'scratch/lease.lock', APEX_PW_CDP: '', APEX_CDT_BROWSER_URL: '', APEX_BROWSER_IDLE_MS: idle });
  const file = name => path.join(h.root, name);
  const read = name => (fs.existsSync(file(name)) ? fs.readFileSync(file(name), 'utf8') : '');
  t.after(() => { const pid = Number(read('chrome.pid')); if (pid && isLive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } });
  return { ...h, lock: file('scratch/lease.lock'), upstreamLog: () => read('upstream.log'), chromePid: () => Number(read('chrome.pid')) || 0 };
}

for (const [server, spec] of Object.entries(SERVERS)) {
  test(`${server}: a page listing is answered locally while no lease is held, and forwarded once one is (#8560)`, async t => {
    const h = idleHarness(t, server);
    await h.request('list', 'tools/list');
    const local = (await h.call('l1', ...spec.list)).result;
    assert.equal(local.isError, undefined);
    assert.equal(local.content[0].text, spec.localText);
    assert.equal(fs.existsSync(h.lock), false, 'a listing takes no lock');
    assert.equal(h.upstreamLog(), '', 'a listing is never forwarded, so no browser launches');
    assert.equal(h.chromePid(), 0, 'no Chromium was started');
    await h.call('open', ...spec.open());
    assert.equal(readLock(h.lock).tool, server, 'a browser call still reserves');
    const forwarded = (await h.call('l2', ...spec.list)).result;
    assert.equal(forwarded.content[0].text, spec.forwardedText, 'with a lease held the listing reaches the browser');
    assert.equal(h.upstreamLog(), spec.log, 'one open, one listing: the first listing never reached the browser');
  });

  test(`${server}: release_browser is advertised, quits the Chromium it launched, then frees the lock (#8550)`, async t => {
    const h = idleHarness(t, server);
    const init = (await h.request('init', 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).result;
    assert.equal(init.instructions.split('\n\n')[0], SERVER_PREFACES[server], 'the preface (which names release_browser) leads the instructions');
    const advertised = (await h.request('list', 'tools/list')).result.tools.find(tool => tool.name === 'release_browser');
    assert.equal(advertised.description.split('APEX_BROWSER_IDLE_MS').length, 2, 'the tool description names the idle window once');
    await h.call('open', ...spec.open());
    const pid = h.chromePid();
    assert.ok(pid && isLive(pid), 'the fixture launched a Chromium');
    assert.equal(readLock(h.lock).held, true);
    const released = (await h.call('release', 'release_browser', {})).result;
    assert.equal(released.isError, undefined);
    assert.deepEqual(released.structuredContent, { ok: true, lock: { held: false } });
    assert.equal(isLive(pid), false, 'the browser process is gone before the lock is');
    assert.equal(fs.existsSync(h.lock), false);
    if (server === 'playwright-official') assert.equal(h.upstreamLog(), 'browser_tabs:new\nbrowser_close\n', 'Playwright closes its own browser first');
    // The next browser call launches a fresh browser and takes a fresh lease.
    await h.call('again', ...spec.open('about:blank'));
    assert.equal(readLock(h.lock).held, true);
    assert.notEqual(h.chromePid(), pid);
  });

  test(`${server}: a lock file removed from outside still releases the browser, and the next call reserves (#16086)`, async t => {
    const h = idleHarness(t, server);
    await h.request('list', 'tools/list');
    await h.call('open', ...spec.open());
    const pid = h.chromePid();
    fs.unlinkSync(h.lock);
    const released = (await h.call('release', 'release_browser', {})).result;
    assert.deepEqual(released.structuredContent, { ok: true, lock: { held: false } });
    assert.equal(released._meta['apex/browser-lease'].state, 'released');
    assert.equal(isLive(pid), false, 'the browser is quit though its lock was already gone');
    const again = (await h.call('again', ...spec.open())).result;
    assert.equal(again.isError, undefined, 'the stale lease no longer refuses browser calls');
    assert.equal(readLock(h.lock).tool, server);
    // Without a release in between, the next call replaces the stale lease.
    fs.unlinkSync(h.lock);
    assert.equal((await h.call('third', ...spec.open())).result.isError, undefined);
    assert.equal(readLock(h.lock).tool, server);
  });

  test(`${server}: a browser left on about:blank is released after the idle window, a real page or a call in flight keeps it (#8550)`, async t => {
    const h = idleHarness(t, server, '250');
    await h.request('list', 'tools/list');
    // A real page stays leased past the window.
    await h.call('open', ...spec.open('http://127.0.0.1:3456/'));
    const busyPid = h.chromePid();
    await new Promise(r => setTimeout(r, 900));
    assert.equal(readLock(h.lock).held, true, 'a real page keeps the lock');
    assert.ok(isLive(busyPid), 'and its browser');
    // Back to about:blank: the browser quits first, then the lock goes.
    await h.call('blank', ...spec.open('about:blank'));
    assert.ok(await until(() => !fs.existsSync(h.lock)), 'the idle window released the lock');
    assert.equal(isLive(busyPid), false, 'the browser was torn down, not just unlocked');
    // A call still in flight is never interrupted by the idle window.
    h.send({ jsonrpc: '2.0', id: 'slow', method: 'tools/call', params: { name: spec.open()[0], arguments: spec.open('about:blank', { hold: true })[1] } });
    await h.wait(m => m.method === 'held' && m.params.id === 'slow');
    const slowPid = h.chromePid();
    await new Promise(r => setTimeout(r, 900));
    assert.equal(readLock(h.lock).held, true, 'an in-flight call holds the lease');
    assert.ok(isLive(slowPid));
    h.send({ jsonrpc: '2.0', method: 'release-held' });
    await h.wait(m => !m.method && m.id === 'slow');
    assert.ok(await until(() => !fs.existsSync(h.lock)), 'once the call settles the idle window applies again');
    assert.equal(isLive(slowPid), false);
  });
}

test('browserProcesses names the Chromium under a root and nothing else; onlyAboutBlank is conservative', async t => {
  const spawnNamed = argv0 => { const c = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { argv0, stdio: 'ignore' }); t.after(() => c.kill('SIGKILL')); return c.pid; };
  const parent = spawn(process.execPath, ['-e', `
    const {spawn}=require('node:child_process');
    for (const argv0 of ['chrome','headless_shell','chrome-devtools','node']) spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{argv0,stdio:'ignore'});
    setInterval(()=>{},1000);`], { stdio: 'ignore' });
  t.after(() => { try { process.kill(-parent.pid); } catch { /* not a leader */ } parent.kill('SIGKILL'); });
  void spawnNamed;
  const nameOf = pid => fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')[0];
  assert.ok(await until(() => browserProcesses(parent.pid).length === 2), 'chrome and headless_shell are found');
  assert.deepEqual(browserProcesses(parent.pid).map(nameOf).sort(), ['chrome', 'headless_shell']);
  assert.deepEqual(browserProcesses(parent.pid).filter(pid => pid === parent.pid), [], 'the root itself is never listed');
  for (const pid of browserProcesses(parent.pid)) process.kill(pid, 'SIGKILL');
  assert.equal(onlyAboutBlank('## Pages\n1: about:blank [selected]'), true);
  assert.equal(onlyAboutBlank('### Result\n- 0: (current) [](about:blank)'), true);
  assert.equal(onlyAboutBlank('### Result\nNo open tabs. Navigate to a URL to create one.'), true);
  assert.equal(onlyAboutBlank('## Pages\n1: about:blank [selected]\n2: http://127.0.0.1:3456/'), false, 'any other page keeps the browser');
  assert.equal(onlyAboutBlank('## Pages\n1: file:///tmp/x.html'), false);
  assert.equal(onlyAboutBlank(''), false, 'an unreadable listing never releases');
  assert.equal(onlyAboutBlank('error: target closed'), false);
});

test('the server prefaces name release_browser within the length budget', () => {
  for (const server of ['playwright-official', 'chrome-devtools']) {
    assert.equal(SERVER_PREFACES[server].split('release_browser').length, 2, `${server}: the preface names release_browser once`);
    assert.ok(SERVER_PREFACES[server].length <= 300);
  }
});

// #11517 m5: the retained stderr artifact is bounded; past the cap it keeps a clip note and the newest bytes.
test('retained stderr is clipped at the cap and keeps the newest bytes', async t => {
  const { stderrCapBytes, STDERR_CAP_DEFAULT } = await import(new URL('../../tools/mcp/output-level-mcp.mjs', import.meta.url));
  assert.equal(stderrCapBytes(undefined), STDERR_CAP_DEFAULT);
  assert.equal(stderrCapBytes('12'), STDERR_CAP_DEFAULT, 'a cap under 1 KiB is ignored');
  assert.equal(stderrCapBytes('4096'), 4096);
  const cap = 4096;
  const code = fixture + `\nlet n=0;const burst=()=>{for(let i=0;i<40;i++)process.stderr.write('line-'+String(n++).padStart(5,'0')+' '+'y'.repeat(80)+'\\n');if(n<400)setTimeout(burst,2);else process.stderr.write('LAST-LINE\\n',()=>process.exit(7));};burst();`;
  const h = harness(t, code, 'fixture', [], { ...cleanEnv(), APEX_MCP_STDERR_CAP: String(cap) });
  assert.equal((await h.closed).code, 7);
  const match = h.stderr().match(/stderr retained at (artifacts\/agent-output\/[^ ]+) \((\d+) bytes, clipped to the newest (\d+)\)/);
  assert.ok(match, h.stderr());
  assert.ok(Number(match[2]) > 400 * 80, 'the total counts every byte the upstream wrote');
  const kept = fs.readFileSync(path.join(h.root, match[1]), 'utf8');
  assert.ok(Buffer.byteLength(kept) <= cap, `artifact ${Buffer.byteLength(kept)} bytes > cap ${cap}`);
  const note = kept.split('\n')[0].match(/^\[output-level-mcp: stderr clipped at (\d+) bytes; \d+ earlier bytes dropped, newest \d+ kept\]$/);
  assert.equal(note?.[1], String(cap), kept.slice(0, 200));
  assert.equal(kept.slice(-'LAST-LINE\n'.length), 'LAST-LINE\n', 'the newest bytes are kept');
  assert.equal(kept.split('\n').filter((l) => l.slice(0, 11) === 'line-00000 ').length, 0, 'the oldest bytes are dropped');
  assert.equal(h.stderr().split('PRIVATE RAW').length, 1);
});

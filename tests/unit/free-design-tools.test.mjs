import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {screenshotReview,localImage,tokenHTML} from '../../tools/ui/design-evidence.mjs';
import {checkCatalog,checkHostedCanary,normalizeHostName} from '../../tools/mcp/check-chat-contract.mjs';
import {createEvidenceCompare} from '../../tools/mcp/apex-evidence-compare.mjs';
import {BROWSER_STATUS,CONTRACT,createGateway,GATEWAY_TOOLS,UPSTREAMS,RELEASE,TIMING_META,OUTCOME_META} from '../../tools/mcp/chat-gateway.mjs';
import {BROWSER_LEASE_META, BROWSER_WRAPPER_META} from '../../tools/mcp/apex-job-browser-policy.mjs';
import {DebugSession} from '../../tools/mcp/js-debugger-session.mjs';
import {callTool as callDebugger} from '../../tools/mcp/js-debugger-mcp.mjs';
import {FakeCdp} from '../helpers/js-debugger-rig.mjs';
import {inputSchemaDigest,verifyNativeGatewayReceipt} from '../../tools/mcp/doctor-catalog.mjs';
import {presentMcpResult,readSavedMcpOutput} from '../../tools/agent/output.mjs';
import {nodeRun} from '../helpers/node-run.mjs';
import {GAME_REL} from '../helpers/game-source.mjs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {ListToolsRequestSchema,CallToolRequestSchema,ToolListChangedNotificationSchema} from '@modelcontextprotocol/sdk/types.js';
import {localResource,validateAsset,optimizeAsset,main as gltfCheckMain} from '../../tools/assets/gltf-check.mjs';
import {parseCssPlayArgs} from '../../tools/ui/css-play.mjs';
import {gatewayProfile} from '../../tools/env/configure-chat-mcp.mjs';
import {readService,gatewayRunArgs} from '../../tools/env/chat-mcp-service.mjs';
import sharp from 'sharp';
import {Document,NodeIO} from '@gltf-transform/core';
const root=path.resolve(new URL('../..',import.meta.url).pathname);
function fixture(t){fs.mkdirSync(path.join(root,'scratch'),{recursive:true});const dir=fs.mkdtempSync(path.join(root,'scratch','apex-design-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}

test('gallery is self-contained and escapes labels, metadata and script-closing text',t=>{
  const dir=fixture(t);fs.writeFileSync(path.join(dir,'shot.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'));
  const html=screenshotReview(dir,{title:'<script>x</script>',shots:[{file:'shot.png',before:'shot.png',label:'<img onerror=x>',metadata:{text:'</script>'}}]});
  assert(html.includes('data:image/png;base64,'));assert(!html.includes('<img onerror'));assert(html.includes('&lt;script&gt;'));assert(html.includes('type="range"'));assert(!html.includes('src="https:'));
  assert.throws(()=>localImage(dir,'../missing.png'));
  fs.symlinkSync('/etc/hosts',path.join(dir,'escape.png'));assert.throws(()=>localImage(dir,'escape.png'),/escapes/);
  assert.throws(()=>screenshotReview(dir,{shots:[]}),/1..40/);
  assert(tokenHTML({selector:'<x>',tokens:{'--bad':'<script>'},controls:[]}).includes('&lt;script&gt;'));
});

test('contract check finds advertised route drift, duplicates and missing release',()=>{
  const tools=UPSTREAMS.map(n=>({name:n.replaceAll('-','_')+'__test',inputSchema:{type:'object'}}));
  tools.push(...GATEWAY_TOOLS.values());
  assert(checkCatalog(tools).ok);assert(!checkCatalog([...tools,tools[0]]).ok);
  assert(!checkCatalog(tools.filter(({name})=>name!==RELEASE)).ok);
  assert(!checkCatalog(tools.filter(({name})=>name!==BROWSER_STATUS)).ok);
  assert(!checkCatalog(tools,['mcp__codex_apps__f1_cloud_mcp_apex_tools__missing']).ok);
  assert(checkCatalog(tools,['mcp__codex_apps__f1_cloud_mcp_1_19_apex_tools__test',
    'mcp__codex_apps__f1_cloud_mcp_1_19_0_'+RELEASE,'apex_lsp__test']).ok);
  assert(!checkCatalog(tools,['mcp__codex_apps__f1_cloud_mcp_1_19_apex_tools__missing']).ok);
  assert.equal(normalizeHostName('mcp__codex_apps__f1_cloud_mcp_'+RELEASE),RELEASE);
});

test('gateway serializes calls, blocks conflicting browsers and reconnects released mode',async()=>{
  const closed=[];let active=0,max=0,connections=0;
  const gateway=await createGateway({connect:async name=>{connections++;return {
    listTools:async()=>({tools:[{name:'probe',description:name==='apex-tools'?'Tree':'Browser',inputSchema:{type:'object'}}]}),
    callTool:async()=>{active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,5));active--;return {content:[]};},
    close:async()=>closed.push(name)
  };}});
  try{
    await gateway.catalog();
    const calls=await Promise.all([gateway.call({name:'playwright_official__probe'}),gateway.call({name:'playwright_official__probe'})]);
    assert.equal(max,1);assert(!calls[0].isError);
    assert((await gateway.call({name:'chrome_devtools__probe'})).isError);
    await gateway.call({name:RELEASE});assert(closed.includes('playwright-official'));
    assert(!(await gateway.call({name:'chrome_devtools__probe'})).isError);
    await gateway.call({name:RELEASE});await gateway.call({name:'playwright_official__probe'});assert.equal(connections,6);
    await assert.rejects(gateway.call({name:'no-such-tool'}),/Unknown/);
  }finally{await gateway.close();}
});

async function memoryUpstream(tools, callTool, listChanged=false){
  const server=new Server({name:'fixture',version:'1'},{capabilities:{tools:{listChanged}}});
  const client=new Client({name:'fixture-client',version:'1'});
  const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair();
  server.setRequestHandler(ListToolsRequestSchema,async()=>({tools}));
  server.setRequestHandler(CallToolRequestSchema,callTool);
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {server,client};
}

const probeTool={name:'probe',description:'Tree',inputSchema:{type:'object'}};

test('gateway only clears a debug start lease for a confirmed pre-launch refusal', async () => {
  const idle = {ok: true, out: {running: false}};
  const refusal = {ok: false, error: 'debug_chrome_start_refused', out: {started: false}};
  const uncertain = {ok: false, error: 'timeout'};
  let startReply = refusal;
  const gateway = await createGateway({connect: async family => ({
    ...mockUpstream(),
    listTools: async () => ({tools: family === 'apex-tools'
      ? ['apex_status','apex_debug_chrome'].map(name => ({...probeTool,name})) : [probeTool]}),
    callTool: async ({name, arguments: args}) => {
      if (name === 'apex_status') return mcpBody(idleApex);
      if (args.action === 'status') return mcpBody(idle);
      return {...mcpBody(startReply), isError: true};
    },
  })});
  const start = () => gateway.call({name:'apex_tools__apex_debug_chrome', arguments:{action:'start'}});
  const status = async () => (await gateway.call({name:BROWSER_STATUS, arguments:{target:'apex'}})).structuredContent;
  try {
    assert.equal((await start()).isError,true);
    assert.equal((await status()).owner,null);
    startReply = uncertain;
    assert.equal((await start()).isError,true);
    assert.equal((await status()).owner.guard,'debug-chrome');
  } finally { await gateway.close(); }
});

test('gateway exposes saved-output arguments as a flat object for hosted callers', async () => {
  const inputSchema = {type:'object', required:['artifact'], additionalProperties:false,
    properties:{artifact:{type:'string'},format:{type:'string',enum:['page','collection','original']}},
    allOf:[{if:{properties:{format:{const:'original'}}},then:{required:['outputLevel']}}]};
  const gateway = await createGateway({connect: async () => ({
    ...mockUpstream(),
    listTools: async () => ({tools:[probeTool,{...probeTool,name:'output_read',inputSchema}]}),
    callTool: async () => probeResult,
  })});
  try {
    const catalog = await gateway.catalog();
    for (const family of UPSTREAMS) {
      const schema = catalog.get(family.replaceAll('-','_')+'__output_read').tool.inputSchema;
      assert.equal(schema.allOf,undefined);
      assert.deepEqual(schema.required,['artifact']);
      assert.deepEqual(schema.properties,inputSchema.properties);
    }
    assert.equal(inputSchema.allOf.length,1,'upstream schema is preserved');
    const browserStatus = async () => (await gateway.call({name:BROWSER_STATUS, arguments:{target:'playwright'}})).structuredContent;
    await gateway.call({name:'playwright_official__probe'});
    const owner = await browserStatus();
    assert.equal(owner.owner.family,'playwright-official');
    const output = await gateway.call({name:'chrome_devtools__output_read', arguments:{artifact:'saved'}});
    assert.equal(output.isError,undefined);
    assert.equal((await browserStatus()).ownerReceipt,owner.ownerReceipt);
  } finally { await gateway.close(); }
});

const debugEndpoint = 'http://127.0.0.1:9222';
const debugLaunchA = '281c2077-061c-4987-9c43-92e03a5a25b3';
const debugLaunchB = 'e2810d32-4647-4b6d-a12b-53cc40079b9c';
const debugTool = name => ({...probeTool, name, ...(name === 'apex_debug_chrome' && {
  inputSchema: {type:'object', properties:{expectedLaunchId:{type:'string'}}},
})});

test('gateway binds guarded stop and attach to the startup launch and reconciles stale attachment on transfer', async t => {
  let liveLaunch = null, running = false, connected = false, stops = 0, entries = 0, lostStart = false;
  const previousEndpoint = process.env.APEX_PW_CDP;
  process.env.APEX_PW_CDP = debugEndpoint;
  t.after(() => {
    if (previousEndpoint === undefined) delete process.env.APEX_PW_CDP;
    else process.env.APEX_PW_CDP = previousEndpoint;
  });
  const forwarded = [];
  const gateway = await createGateway({connect: async family => ({
    ...mockUpstream(),
    listTools: async () => ({tools: (family === 'apex-tools' ? ['apex_status','apex_debug_chrome']
      : family === 'js-debugger' ? ['debugger_attach','debugger_detach','debugger_state'] : ['probe']).map(debugTool)}),
    callTool: async ({name, arguments: args}) => {
      if (name === 'apex_status') return mcpBody(idleApex);
      if (name === 'apex_debug_chrome' && args.action === 'status') {
        return mcpBody({ok:true,out:{running, endpoint:debugEndpoint, launchId:liveLaunch}});
      }
      if (name === 'debugger_state') {
        assert.deepEqual(args, {probe:false});
        return mcpBody({connected, paused:false, target:connected ? {id:'page'} : null});
      }
      forwarded.push({name,args});
      if (name === 'apex_debug_chrome' && args.action === 'start') {
        running = true;
        liveLaunch = debugLaunchA;
        if (lostStart) throw Error('lost startup receipt');
        return mcpBody({ok:true,out:{started:true,endpoint:debugEndpoint,launchId:liveLaunch}});
      }
      if (name === 'apex_debug_chrome') {
        if (args.expectedLaunchId !== liveLaunch) return {...mcpBody({ok:false,error:'debug_chrome_identity_changed'}),isError:true};
        stops++;
        running = false;
      }
      if (name === 'debugger_attach') connected = true;
      if (name === 'debugger_detach') {
        connected = false;
        return mcpBody({detached:true});
      }
      if (name === 'probe') entries++;
      return probeResult;
    },
  })});
  const call = (name, args = {}) => gateway.call({name,arguments:args});
  const status = async () => (await call(BROWSER_STATUS,{target:'apex'})).structuredContent;
  const start = ifOwner => call('apex_tools__apex_debug_chrome',{action:'start',ifOwner});
  try {
    const idle = await status();
    assert.equal(idle.owner,null);
    assert.equal((await start(idle.ownerReceipt)).isError,undefined);
    assert.deepEqual(forwarded,[{name:'apex_debug_chrome',args:{action:'start'}}]);
    const first = await status();
    assert.notEqual(first.ownerReceipt,idle.ownerReceipt);
    for (const receipt of [idle.ownerReceipt,first.ownerReceipt]) {
      assert.equal((await start(receipt)).structuredContent.error,'ownership_changed');
    }
    assert.equal(forwarded.length,1,'rejected starts never reach Apex');
    assert.equal(first.host.debugChromeUp,true);
    assert.equal(first.blocker,'shared_debug_chrome');
    assert.equal((await call(RELEASE,{ifOwner:first.ownerReceipt})).isError,true);
    liveLaunch = debugLaunchB;
    assert.equal((await call('playwright_official__probe')).isError,true);
    assert.equal((await call('js_debugger__debugger_attach',{targetId:'page',ifOwner:first.ownerReceipt})).isError,true);
    assert.equal((await call('apex_tools__apex_debug_chrome',{action:'stop',ifOwner:first.ownerReceipt})).isError,true);
    assert.deepEqual(forwarded.at(-1),{name:'apex_debug_chrome',args:{action:'stop',expectedLaunchId:debugLaunchA}});
    assert.deepEqual([entries,stops,connected],[0,0,false]);
    liveLaunch = debugLaunchA;
    await call('js_debugger__debugger_attach',{targetId:'page',ifOwner:first.ownerReceipt});
    assert.deepEqual(forwarded.at(-1),{name:'debugger_attach',args:{targetId:'page',endpoint:debugEndpoint}});
    const second = await status();
    assert.notEqual(second.ownerReceipt,first.ownerReceipt);
    assert.equal((await call('js_debugger__debugger_detach',{ifOwner:first.ownerReceipt})).isError,true);
    await call('js_debugger__debugger_detach',{ifOwner:second.ownerReceipt});
    const third = await status();
    assert.equal((await call('apex_tools__apex_debug_chrome',{action:'stop',ifOwner:second.ownerReceipt})).isError,true);
    await call('js_debugger__debugger_attach',{targetId:'page',ifOwner:third.ownerReceipt});
    const orphan = await status();
    assert.equal((await call('apex_tools__apex_debug_chrome',{action:'stop',ifOwner:orphan.ownerReceipt})).isError,true);
    running = false;
    assert.equal((await call('playwright_official__probe')).isError,true);
    assert.equal((await status()).ownerReceipt,orphan.ownerReceipt);
    connected = false;
    assert.equal((await call('playwright_official__probe')).isError,undefined);
    const transferred = await status();
    assert.equal(transferred.debuggerAttached,false);
    assert.notEqual(transferred.ownerReceipt,orphan.ownerReceipt);
    assert.equal((await call(RELEASE,{ifOwner:orphan.ownerReceipt})).isError,true);
    assert.equal((await call(RELEASE,{ifOwner:transferred.ownerReceipt})).isError,undefined);
    const callCount = forwarded.length;
    assert.equal((await start(idle.ownerReceipt)).structuredContent.error,'ownership_changed');
    assert.equal(forwarded.length,callCount,'the old idle receipt cannot start a browser after release');
    lostStart = true;
    await assert.rejects(start((await status()).ownerReceipt), {message:'lost startup receipt'});
    const unresolved = await status();
    assert.equal((await call('apex_tools__apex_debug_chrome',{action:'stop',ifOwner:unresolved.ownerReceipt})).isError,true);
    assert.equal((await call('js_debugger__debugger_attach',{targetId:'page',ifOwner:unresolved.ownerReceipt})).isError,true);
    assert.equal(stops,0);
  } finally { await gateway.close(); }
});

test('gateway conditional browser release fences same-family ownership and debugger changes', async () => {
  let observations = 0, closes = 0;
  const makeGateway = () => createGateway({connect: async family => ({
    ...mockUpstream(),
    listTools: async () => ({tools: family === 'apex-tools' ? [{...probeTool, name:'apex_status'}]
      : family === 'js-debugger' ? ['debugger_attach','debugger_detach','debugger_state'].map(name => ({...probeTool,name})) : [probeTool]}),
    callTool: async ({name}) => {
      if (name === 'debugger_state') return mcpBody({connected:false,paused:false,target:null});
      if (name === 'debugger_detach') return mcpBody({detached:true});
      if (name !== 'apex_status') return probeResult;
      observations++;
      return mcpBody(idleApex);
    },
    close: async () => { if (family === 'playwright-official') closes++; },
  })});
  const gateway = await makeGateway(), foreign = await makeGateway();
  const call = (name, args = {}) => gateway.call({name,arguments:args});
  const status = async (session = gateway) => (await session.call({name:BROWSER_STATUS,arguments:{target:'playwright'}})).structuredContent;
  const statusReceipt = async () => (await status()).ownerReceipt;
  try {
    const idle = await statusReceipt();
    assert.equal((await call(RELEASE,{ifOwner:idle})).isError, undefined);
    await call('playwright_official__probe');
    const first = await status();
    await call('playwright_official__probe');
    assert.equal(await statusReceipt(),first.ownerReceipt,'same owner can perform additional actions');
    assert.equal((await call(RELEASE,{ifOwner:first.ownerReceipt})).isError,undefined);
    assert.equal(closes,1);

    await call('playwright_official__probe');
    const second = await status();
    assert.deepEqual(second.owner,first.owner);
    assert.notEqual(second.ownerReceipt,first.ownerReceipt);
    const foreignReceipt = (await status(foreign)).ownerReceipt;
    const beforeStale = observations;
    for (const receipt of [idle,first.ownerReceipt,foreignReceipt]) {
      const rejected = await call(RELEASE,{ifOwner:receipt});
      assert.equal(rejected.isError,true);
      assert.equal(rejected.structuredContent.error,'ownership_changed');
    }
    assert.equal(observations,beforeStale,'stale release performs no upstream observation');
    assert.equal(closes,1,'stale release never closes the current client');
    await assert.rejects(call(RELEASE,{ifOwner:'invalid'}),{code:-32602});

    await call('js_debugger__debugger_attach');
    const attached = await statusReceipt();
    assert.notEqual(attached,second.ownerReceipt);
    assert.equal((await call(RELEASE,{ifOwner:attached})).isError,true,'matching receipt still requires a debugger detach');
    await call('js_debugger__debugger_detach');
    assert.notEqual(await statusReceipt(),attached);
    assert.equal((await call(RELEASE)).isError,undefined,'legacy release remains available');
    assert.equal(closes,2);
  } finally { await gateway.close(); await foreign.close(); }
});

test('gateway keeps native detach errors and only clears attachment with a positive receipt and same-client state', async () => {
  const target = {id:'page',type:'page',url:'about:blank',webSocketDebuggerUrl:'ws://127.0.0.1:9222/devtools/page/page'};
  let debuggerClient;
  const session = new DebugSession({
    discover:async () => [target],
    open:async () => { debuggerClient = new FakeCdp(); return debuggerClient; },
  });
  let loseDetach = false, running = false, stops = 0, stateCalls = 0;
  const gateway = await createGateway({connect: async family => ({
    ...mockUpstream(),
    listTools:async () => ({tools:(family === 'apex-tools' ? ['apex_status','apex_debug_chrome']
      : ['debugger_attach','debugger_detach','debugger_state']).map(debugTool)}),
    callTool:async ({name, arguments:args}) => {
      if (name === 'apex_status') return mcpBody(idleApex);
      if (name === 'apex_debug_chrome') {
        const launch = {endpoint:debugEndpoint,launchId:debugLaunchA};
        if (args.action === 'start') {
          running = true;
          return mcpBody({ok:true,out:{...launch,started:true}});
        }
        if (args.action === 'status') return mcpBody({ok:true,out:{...launch,running}});
        assert.equal(args.expectedLaunchId,debugLaunchA);
        running = false;
        stops++;
        return mcpBody({ok:true});
      }
      if (name === 'debugger_state') {
        stateCalls++;
        assert.deepEqual(args,{probe:false});
      }
      const result = await callDebugger(session,name,args);
      return loseDetach && name === 'debugger_detach' ? probeResult : result;
    },
  })});
  const call = (name, args = {}) => gateway.call({name,arguments:args});
  const status = async () => (await call(BROWSER_STATUS,{target:'apex'})).structuredContent;
  try {
    await call('apex_tools__apex_debug_chrome',{action:'start'});
    let owner = await status();
    assert.equal((await call('js_debugger__debugger_attach',{targetId:'page',ifOwner:owner.ownerReceipt})).isError,false);
    owner = await status();
    loseDetach = true;
    await call('js_debugger__debugger_detach',{ifOwner:owner.ownerReceipt});
    assert.equal(session.state().connected,false);
    assert.equal((await status()).ownerReceipt,owner.ownerReceipt);
    assert.equal((await call('apex_tools__apex_debug_chrome',{action:'stop',ifOwner:owner.ownerReceipt})).isError,true);
    assert.equal(stateCalls,0);

    loseDetach = false;
    await call('js_debugger__debugger_attach',{targetId:'page',ifOwner:owner.ownerReceipt});
    owner = await status();
    debuggerClient.reply = async method => {
      if (method === 'Runtime.releaseObjectGroup') throw Error('fixture cleanup error');
      if (method === 'Debugger.disable') throw Error('fixture cleanup warning');
      return {};
    };
    const detached = await call('js_debugger__debugger_detach',{ifOwner:owner.ownerReceipt});
    assert.deepEqual([detached.isError, detached.structuredContent.detached, detached.structuredContent.cleanupErrors,
      detached.structuredContent.cleanupWarnings], [true,true,["Runtime.releaseObjectGroup: fixture cleanup error"],["Debugger.disable: fixture cleanup warning"]]);
    const released = await status();
    assert.equal(released.debuggerAttached,false);
    assert.notEqual(released.ownerReceipt,owner.ownerReceipt);
    assert.equal((await call('apex_tools__apex_debug_chrome',{action:'stop',ifOwner:released.ownerReceipt})).isError,undefined);
    assert.deepEqual([stateCalls,stops],[1,1]);
  } finally { await gateway.close(); }
});

test('gateway coalesces family catalog changes, fences stale pages, and lets dispatched calls settle once', {timeout:5000}, async () => {
  const heldPage = Promise.withResolvers(), oldPageStarted = Promise.withResolvers();
  const actionStarted = Promise.withResolvers(), finishAction = Promise.withResolvers();
  const changeObserved = Promise.withResolvers();
  const lists = [], calls = [];
  let revision = 1, otherReads = 0, notices = 0;
  const leaf = await memoryUpstream([], async request => {
    calls.push(request.params.name);
    actionStarted.resolve();
    await finishAction.promise;
    return probeResult;
  }, true);
  leaf.server.setRequestHandler(ListToolsRequestSchema, async ({params}) => {
    const cursor = params?.cursor;
    lists.push([revision,cursor]);
    if (cursor === 'stale-page') {
      oldPageStarted.resolve();
      await heldPage.promise;
      return {tools:[{...probeTool,name:'stale_tail'}]};
    }
    return {tools:[{...probeTool,name:'revision_'+revision}], ...(revision === 1 && {nextCursor:'stale-page'})};
  });
  const gateway = await createGateway({connect: async family => family === 'apex-lsp' ? leaf.client : ({
    ...mockUpstream(), listTools: async () => { otherReads++; return {tools:[probeTool]}; },
  })});
  const caller = new Client({name:'list-changed-caller',version:'1'});
  const [callerTransport,gatewayTransport] = InMemoryTransport.createLinkedPair();
  caller.setNotificationHandler(ToolListChangedNotificationSchema, () => { notices++; changeObserved.resolve(); });
  const familyNames = result => result.tools.filter(tool => tool.name.startsWith('apex_lsp__')).map(tool => tool.name);
  try {
    await gateway.server.connect(gatewayTransport);
    await caller.connect(callerTransport);
    assert.equal(caller.getServerCapabilities().tools.listChanged,true);
    const listing = caller.listTools();
    await oldPageStarted.promise;
    revision = 2;
    await Promise.all([leaf.server.sendToolListChanged(),leaf.server.sendToolListChanged(),leaf.server.sendToolListChanged()]);
    const refreshed = await listing;
    heldPage.resolve();
    assert.deepEqual(familyNames(refreshed),['apex_lsp__revision_2']);
    await changeObserved.promise;
    assert.equal(notices,1);
    assert.deepEqual(lists,[[1,undefined],[1,'stale-page'],[2,undefined]]);
    assert.equal(otherReads,UPSTREAMS.length-1,'only the changed family is refreshed');

    const action = caller.callTool({name:'apex_lsp__revision_2'});
    await actionStarted.promise;
    revision = 3;
    await leaf.server.sendToolListChanged();
    assert.deepEqual(familyNames(await caller.listTools()),['apex_lsp__revision_3']);
    finishAction.resolve();
    assert.deepEqual(await action,probeResult);
    await assert.rejects(caller.callTool({name:'apex_lsp__revision_2'}),{code:-32602});
    assert.deepEqual(calls,['revision_2'],'a notification never replays a dispatched call');
    assert.equal(otherReads,UPSTREAMS.length-1);
  } finally {
    heldPage.resolve();
    finishAction.resolve();
    await caller.close();
    await gateway.close();
    await leaf.server.close();
    await gateway.server.close();
  }
});

test('gateway notifies after first catalog failure and types discovery failures before dispatch', {timeout:5000}, async () => {
  const firstNotice = Promise.withResolvers(), closeNotice = Promise.withResolvers();
  const peers = [], calls = [];
  let notices = 0, reads = 0, available = false, staleNotification;
  const gateway = await createGateway({connect: async family => {
    if (family !== 'apex-lsp') return mockUpstream();
    const peer = await memoryUpstream([], async request => {
      calls.push(request.params.name);
      return probeResult;
    }, true);
    peer.server.setRequestHandler(ListToolsRequestSchema, async () => {
      reads++;
      if (!available) throw new Error('private fixture failure');
      return {tools: [{...probeTool, name:'recovered'}]};
    });
    if (!peers.length) {
      const register = peer.client.setNotificationHandler.bind(peer.client);
      peer.client.setNotificationHandler = (schema, handler) => {
        staleNotification = handler;
        return register(schema, handler);
      };
    }
    peers.push(peer);
    return peer.client;
  }});
  const caller = new Client({name:'discovery-recovery-caller',version:'1'});
  const [callerTransport,gatewayTransport] = InMemoryTransport.createLinkedPair();
  caller.setNotificationHandler(ToolListChangedNotificationSchema, () => {
    notices++;
    if (notices === 1) firstNotice.resolve();
    if (notices === 2) closeNotice.resolve();
  });
  const route = 'apex_lsp__recovered';
  try {
    await gateway.server.connect(gatewayTransport);
    await caller.connect(callerTransport);
    await assert.rejects(caller.callTool({name:route}), error => {
      assert.equal(error.code, -32603);
      assert.equal(error.message.split(': ').at(-1), 'Upstream catalog unavailable');
      assert.deepEqual(error.data, {
        reason:'catalog_unavailable', [OUTCOME_META]:{stage:'discovery',dispatch:'not_dispatched'}, upstream:'apex-lsp',
      });
      return true;
    });
    assert.deepEqual(calls, []);
    assert.equal(reads, 1);

    available = true;
    await Promise.all([peers[0].server.sendToolListChanged(), peers[0].server.sendToolListChanged()]);
    await firstNotice.promise;
    const list = await caller.listTools();
    assert.deepEqual(list.tools.filter(tool => tool.name.startsWith('apex_lsp__')).map(tool => tool.name), [route]);
    await assert.rejects(caller.callTool({name:'apex_lsp__missing'}), {code:-32602});
    assert.deepEqual(calls, []);
    assert.deepEqual(await caller.callTool({name:route}), probeResult);
    assert.equal(reads, 2);
    assert.equal(notices, 1);

    await peers[0].server.close();
    await closeNotice.promise;
    await caller.listTools();
    assert.equal(peers.length, 2);
    assert.equal(reads, 3);
    await staleNotification();
    await caller.listTools();
    await delay(60);
    assert.equal(reads, 3);
    assert.equal(notices, 2);
    assert.deepEqual(calls, ['recovered']);
  } finally {
    await caller.close();
    await gateway.close();
    for (const peer of peers) await peer.server.close();
    await gateway.server.close();
  }
});

test('gateway lists and fully describes overlay properties while preserving native help variants', async t => {
  const fixtureRoot = fixture(t);
  const leafHelp = new Map(['apex_debug_chrome','apex_doctor'].map(tool => [tool,{
    ok:true, tool, description:'Full help for '+tool,
    inputSchema:{type:'object',properties:{action:{type:'string',description:'Full action help'}}},
    variants:{legacy:{type:'object',properties:{legacy:{type:'boolean'}}}},
  }]));
  const calls = [];
  const leaf = await memoryUpstream([probeTool, ...[...leafHelp.keys()].map(name => ({
    name, description:'List summary',
    inputSchema:{type:'object',properties:{action:{type:'string',description:'Summary'}}},
  })), {...probeTool,name:'apex_help'}], async ({params}) => {
    calls.push(params.name);
    const {tool,variant} = params.arguments;
    const body = leafHelp.get(tool);
    const response = mcpBody(variant ? {ok:true,tool,variant,inputSchema:body.variants[variant]} : body);
    return presentMcpResult(response,{root:fixtureRoot,tool:'apex-tools/apex_help',level:'full'});
  });
  const gateway = await createGateway({root:fixtureRoot,connect:async family => family === 'apex-tools' ? leaf.client : mockUpstream()});
  const caller = new Client({name:'help-parity-caller',version:'1'});
  const [callerTransport,gatewayTransport] = InMemoryTransport.createLinkedPair();
  const help = (tool, extra = {}) => caller.callTool({
    name:'apex_tools__apex_help', arguments:{tool,outputLevel:'full',...extra},
  });
  try {
    await gateway.server.connect(gatewayTransport);
    await caller.connect(callerTransport);
    const list = new Map((await caller.listTools()).tools.map(tool => [tool.name,tool]));
    for (const [tool, property] of [['apex_debug_chrome','ifOwner'],['apex_doctor','hostToolNames']]) {
      const native = leafHelp.get(tool);
      const listed = list.get('apex_tools__'+tool).inputSchema.properties[property];
      assert.equal(listed.type, property === 'ifOwner' ? 'string' : 'array');
      const expected = {...native,inputSchema:{...native.inputSchema,properties:{...native.inputSchema.properties,[property]:listed}}};
      const full = await help(tool);
      assert.deepEqual(full.structuredContent, expected);
      assert.deepEqual(JSON.parse(full.content[0].text), expected);
      const artifact = full._meta['apex/agent-output'].artifact.path;
      assert.deepEqual(readSavedMcpOutput({artifact,format:'original',outputLevel:'full'},fixtureRoot).structuredContent, expected);
      const variant = await help(tool,{variant:'legacy'});
      assert.deepEqual(variant.structuredContent,{ok:true,tool,variant:'legacy',inputSchema:native.variants.legacy});
      assert.deepEqual((await leaf.client.callTool({name:'apex_help',arguments:{tool}})).structuredContent, native);
    }
    for (const tool of [RELEASE,CONTRACT]) {
      const {description,inputSchema} = list.get(tool);
      assert.deepEqual((await help(tool)).structuredContent,{ok:true,tool,description,inputSchema});
    }
    assert.deepEqual(calls, Array(6).fill('apex_help'));
  } finally {
    await caller.close();
    await gateway.close();
    await leaf.server.close();
    await gateway.server.close();
  }
});
const probeResult={content:[{type:'text',text:'fixture probe'}]};
const mockUpstream=()=>({listTools:async()=>({tools:[probeTool]}),callTool:async()=>probeResult,close:async()=>{}});


test('gateway contract exposes digest and availability evidence without calling browser tools', {timeout: 5000}, async () => {
  const calls = [];
  let chromeAvailable = false;
  const schema = {type:'object', properties:{mode:{type:'string', enum:['first','second']}}};
  const status = {ok:true, server:{version:'1.19.0', checkout:'7'.repeat(40), stale:false}};
  const gateway = await createGateway({connect: async family => ({
    listTools: async () => {
      if (family === 'chrome-devtools' && !chromeAvailable) throw new Error('fixture unavailable');
      const tools = [{name:'probe', inputSchema:schema}];
      if (family === 'apex-tools') tools.push({name:'apex_status', inputSchema:{type:'object'}});
      return {tools};
    },
    callTool: async ({name}) => {
      calls.push([family,name]);
      assert.deepEqual([family,name], ['apex-tools','apex_status']);
      return mcpBody(status);
    },
    close: async () => {},
  })});
  const client = new Client({name:'fixture-gateway-contract',version:'1'});
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await gateway.server.connect(serverTransport);
    await client.connect(clientTransport);
    await assert.rejects(client.callTool({name:CONTRACT, arguments:{hostToolNames:Array(513).fill('a')}}), {code:-32602});
    await assert.rejects(client.callTool({name:CONTRACT, arguments:{
      hostToolNames:['apex_lsp__probe','mcp__codex_apps__f1_cloud_mcp_1_19_apex_lsp__probe'],
    }}), {code:-32602});
    assert.deepEqual(calls, []);

    const listed = await client.listTools();
    for (const name of [BROWSER_STATUS,CONTRACT]) {
      const tool = listed.tools.find(candidate => candidate.name === name);
      assert.equal(tool.inputSchema.type, 'object');
      assert.equal(tool.annotations.readOnlyHint, true);
      const help = (await client.callTool({name:'apex_tools__apex_help',arguments:{tool:name}})).structuredContent;
      assert.deepEqual(help,{ok:true,tool:name,description:tool.description,inputSchema:tool.inputSchema});
    }
    assert.equal(client.getServerVersion().name, 'apex-chat-gateway');
    const report = (await client.callTool({name: CONTRACT, arguments:{includeDigests:true}})).structuredContent;
    assert.deepEqual(report.gateway, client.getServerVersion());
    assert.equal(report.apex.checkout, status.server.checkout);
    assert.equal(report.apex.version, status.server.version);
    assert.deepEqual(report.comparison, {mode:'not_provided',verdict:'not_compared'});
    assert.deepEqual(report.families.find(({name})=>name==='chrome-devtools'),
      {name:'chrome-devtools',available:false,count:0});
    assert.deepEqual(report.families.find(({name})=>name==='gateway'), {name:'gateway',available:true,count:3});
    assert.equal(report.schemaDigests.length, report.toolCount);
    const orderedDifferently = {properties:{mode:{enum:['first','second'],type:'string'}},type:'object'};
    assert.equal(inputSchemaDigest(schema), inputSchemaDigest(orderedDifferently));

    const names = report.schemaDigests.map(({name}) => name);
    const namesOnly = (await client.callTool({name:CONTRACT, arguments:{hostToolNames:names}})).structuredContent.comparison;
    assert.equal(namesOnly.mode, 'names_only');
    assert.equal(namesOnly.schemasCompared, 0);
    assert.equal(namesOnly.verdict, 'incomplete');

    const changed = inputSchemaDigest({type:'object',properties:{mode:{type:'string',enum:['first']}}});
    const hostToolNames = names.filter(name => name !== RELEASE);
    hostToolNames.push('chrome_devtools__probe','apex_tools__host_only');
    const hostSchemaDigests = [
      {name:'mcp__codex_apps__f1_cloud_mcp_1_19_apex_lsp__probe', digest:changed},
      {name:'apex_tools__probe', digest:inputSchemaDigest(orderedDifferently)},
    ];
    const compared = (await client.callTool({name:CONTRACT, arguments:{hostToolNames,hostSchemaDigests}})).structuredContent.comparison;
    assert.equal(compared.mode, 'partial_schemas');
    assert.equal(compared.verdict, 'drift');
    assert.equal(compared.schemasCompared, 2);
    assert.deepEqual(compared.missingFromGateway, {count:1,rows:['apex_tools__host_only']});
    assert.deepEqual(compared.missingFromHost, {count:1,rows:[RELEASE]});
    assert.deepEqual(compared.unverified, {count:1,rows:['chrome_devtools__probe']});
    assert.deepEqual(compared.schemaChanges, {count:1,rows:[{name:'apex_lsp__probe',gateway:inputSchemaDigest(schema),host:changed}]});
    chromeAvailable = true;
    const complete = [...report.schemaDigests, {name:'chrome_devtools__probe',digest:inputSchemaDigest(schema)}];
    const matched = (await client.callTool({name:CONTRACT,arguments:{hostSchemaDigests:complete}})).structuredContent.comparison;
    assert.equal(matched.mode,'schemas');
    assert.equal(matched.verdict,'match');
    assert.equal(matched.schemasCompared,complete.length);
    assert.deepEqual(calls, Array.from({length:4},()=>['apex-tools','apex_status']));
  } finally { await client.close(); await gateway.close(); await gateway.server.close(); }
});

test('saved native receipt verification recomputes checkout, freshness and complete catalog evidence', async t => {
  const expectedCheckout = 'a'.repeat(40);
  const now = Date.now();
  const status = {ok:true, server:{version:'1.19.0', checkout:expectedCheckout, stale:false}};
  const inputSchema = {type:'object', properties:{
    tracks:{type:'array', maxItems:12, items:{type:'string'}},
    cam:{type:'string', enum:['orbit','park'], default:'park'},
  }};
  const gateway = await createGateway({connect:async family=>({
    ...mockUpstream(),
    listTools:async()=>({tools:family==='apex-tools' ? [{...probeTool,name:'apex_status',inputSchema}] : [probeTool]}),
    callTool:async()=>mcpBody(status),
  })});
  const receipt = (await gateway.call({name:CONTRACT,arguments:{includeDigests:true}})).structuredContent;
  const tools = [...(await gateway.catalog()).values()].map(({tool})=>tool);
  await gateway.close();
  assert.equal(receipt.apexBinding, 'same_client');
  const {digestFormat, schemaDigests, toolCount} = receipt;
  const expectedCatalog = {digestFormat, schemaDigests, toolCount};
  const check = (candidate, expected = expectedCatalog, sha = expectedCheckout) =>
    verifyNativeGatewayReceipt(candidate, {expectedCheckout:sha, expectedCatalog:expected,
      requiredFamilies:['gateway', ...UPSTREAMS], now});
  assert.equal(check(receipt).verdict, 'full');
  assert.equal(check(receipt, tools).verdict, 'full');
  assert.equal(check(receipt, {tools}).verdict, 'full');
  for (const nextCursor of ['more', '']) {
    assert.throws(()=>check(receipt, {tools, nextCursor}), /complete catalog/);
  }
  assert.deepEqual(check(receipt, schemaDigests.map(({name})=>name)).issues,
    [{severity:'partial',code:'expected_schema_digests_missing'}]);
  const statusName = 'apex_tools__apex_status';
  const mixed = check(receipt, tools.map(tool=>tool.name === statusName ? tool : tool.name));
  assert.equal(mixed.verdict, 'partial');
  assert.equal(mixed.comparison.mode, 'partial_schemas');
  assert.equal(mixed.comparison.schemasCompared, 1);
  assert.deepEqual(mixed.issues, [{severity:'partial',code:'expected_schema_digests_partial'}]);
  for (const change of [
    properties=>{properties.tracks.maxItems = 4;},
    properties=>{properties.cam.enum = ['orbit'];},
    properties=>{properties.cam.default = 'orbit';},
  ]) {
    const altered = structuredClone(tools);
    const schema = altered.find(({name})=>name === statusName).inputSchema;
    change(schema.properties);
    const drift = check(receipt, {tools:altered});
    assert.equal(drift.verdict, 'fail');
    assert.deepEqual(drift.comparison.schemaChanges.rows,
      [{name:statusName,gateway:inputSchemaDigest(inputSchema),host:inputSchemaDigest(schema)}]);
  }
  for (const invalid of [null, [], {type:'array'}, {}]) {
    assert.throws(()=>check(receipt, [{name:statusName,inputSchema:invalid}]), /inputSchema must be an object schema/);
  }
  assert.throws(()=>check(receipt, [...tools, {name:'mcp__codex_apps__f1_cloud_mcp_1_19_' + statusName,inputSchema}]),
    /Duplicate host tool name/);
  assert.deepEqual(check(receipt, expectedCatalog, 'b'.repeat(40)).issues,
    [{severity:'fail',code:'checkout_mismatch'}]);
  assert.deepEqual(check({...receipt,apex:{...receipt.apex,stale:true}}).issues,
    [{severity:'fail',code:'stale_apex_process'}]);
  const old = check({...receipt,observedAt:new Date(now - 601000).toISOString()});
  assert.equal(old.verdict, 'partial');
  assert.deepEqual(old.issues, [{severity:'partial',code:'observation_expired'}]);

  const changed = {...receipt, comparison:{verdict:'match'}, schemaDigests:schemaDigests.map(row=>
    row.name === 'apex_tools__apex_status' ? {...row,digest:'0'.repeat(64)} : row)};
  assert.equal(check(changed).verdict, 'fail', 'a claimed match cannot override recomputed schema drift');
  assert.equal(check(changed).comparison.schemaChanges.count, 1);

  const unavailable = {...receipt, families:receipt.families.map(row=>row.name==='chrome-devtools'
    ? {...row,available:false,count:0} : row),
    schemaDigests:schemaDigests.filter(({name})=>!name.startsWith('chrome_devtools__')), toolCount:toolCount-1};
  assert.deepEqual(check(unavailable).issues,
    [{severity:'partial',code:'families_unavailable',families:['chrome-devtools']}]);

  const dir = fixture(t), receiptFile = path.join(dir,'receipt.json'), catalogFile = path.join(dir,'catalog.json');
  fs.writeFileSync(receiptFile, JSON.stringify({structuredContent:receipt}));
  const checkCli = catalog => {
    fs.writeFileSync(catalogFile, JSON.stringify(catalog));
    return nodeRun('tools/mcp/check-chat-contract.mjs', [
      '--native-receipt',receiptFile,'--expected-checkout',expectedCheckout,'--expected-catalog',catalogFile,
    ]);
  };
  const cli = checkCli(expectedCatalog);
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).verdict, 'full');
  const rawCli = checkCli({tools});
  assert.equal(rawCli.status, 0, rawCli.stderr);
  assert.equal(JSON.parse(rawCli.stdout).verdict, 'full');
  const partialCli = checkCli(schemaDigests.map(({name})=>name));
  assert.equal(partialCli.status, 2, partialCli.stderr);
  assert.equal(JSON.parse(partialCli.stdout).verdict, 'partial');
  fs.writeFileSync(receiptFile, JSON.stringify(changed));
  const failedCli = checkCli(expectedCatalog);
  assert.equal(failedCli.status, 1, failedCli.stderr);
  assert.equal(JSON.parse(failedCli.stdout).verdict, 'fail');
});

test('native receipt never joins an older Apex catalog to a replacement connection', {timeout:5000}, async () => {
  const chromeStarted = Promise.withResolvers(), finishChrome = Promise.withResolvers();
  let connections = 0, reads = 0;
  const peers = [];
  const gateway = await createGateway({connect:async family=>{
    if (family === 'chrome-devtools') return {
      ...mockUpstream(), listTools:async()=>{chromeStarted.resolve(); await finishChrome.promise; return {tools:[probeTool]};},
    };
    if (family !== 'apex-tools') return mockUpstream();
    const generation = ++connections;
    const peer = await memoryUpstream([{...probeTool,name:'apex_status'},{...probeTool,name:'probe_'+generation}], async request=>{
      if (request.params.name !== 'apex_status') return probeResult;
      reads++;
      return mcpBody({ok:true, server:{checkout:String(generation).repeat(40),stale:false}});
    });
    peers.push(peer.server);
    return peer.client;
  }});
  const read = async () => (await gateway.call({name:CONTRACT,arguments:{includeDigests:true}})).structuredContent;
  try {
    const first = read();
    await chromeStarted.promise;
    assert.deepEqual(await gateway.call({name:'apex_tools__probe_1'}),probeResult);
    await peers[0].close();
    // Explicitly reconnect with a separate live request while the old snapshot waits for another family.
    assert.deepEqual((await gateway.call({name:'apex_tools__apex_status'})).structuredContent.server.checkout, '2'.repeat(40));
    finishChrome.resolve();
    const mixed = await first;
    assert.equal(mixed.apexBinding, 'connection_changed');
    assert.equal(mixed.apex, null);
    assert.equal(mixed.schemaDigests.some(({name})=>name==='apex_tools__probe_1'), true);
    assert.equal(reads, 1, 'the older receipt never reads the replacement status');
    const recovered = await read();
    assert.equal(recovered.apexBinding, 'same_client');
    assert.equal(recovered.apex.checkout, '2'.repeat(40));
    assert.equal(recovered.schemaDigests.some(({name})=>name==='apex_tools__probe_2'), true);
    assert.equal(connections, 2);
    assert.equal(reads, 2);
  } finally {
    finishChrome.resolve();
    await gateway.close();
    await Promise.allSettled(peers.map(peer=>peer.close()));
  }
});

test('hosted canary does not certify a catalog invalidated during its final Apex observation', {timeout: 5000}, async () => {
  const expectedCheckout = 'b'.repeat(40);
  const identity = {checkout:expectedCheckout, stale:false, startedAt:new Date(0).toISOString()};
  const lsp = await memoryUpstream([], () => mcpBody({file:GAME_REL, kind:'declared', rows:[]}), true);
  let advertise = true, observations = 0;
  lsp.server.setRequestHandler(ListToolsRequestSchema, () => ({tools:advertise ? [{...probeTool,name:'lsp_script_edges'}] : []}));
  const gateway = await createGateway({connect: async family => {
    if (family === 'apex-lsp') return lsp.client;
    if (family === 'js-debugger') return {
      ...mockUpstream(), listTools:async()=>({tools:[{...probeTool,name:'debugger_state'}]}),
      callTool:async()=>mcpBody({scope:'debugger-session',evidenceReceipts:[]}),
    };
    if (family !== 'apex-tools') return mockUpstream();
    return {
      ...mockUpstream(), listTools:async()=>({tools:[{...probeTool,name:'apex_status'}]}),
      callTool:async()=>{
        if (++observations === 2) {
          advertise = false;
          await lsp.server.sendToolListChanged();
        }
        return mcpBody({...idleApex,server:identity});
      },
    };
  }});
  const client = {listTools:async()=>({tools:[...(await gateway.catalog()).values()].map(route=>route.tool)}),callTool:gateway.call};
  try {
    const result = await checkHostedCanary(client, expectedCheckout);
    assert.deepEqual(result.probes.map(row=>row.status), ['pass','pass','pass']);
    assert.equal(result.ok, false);
    assert.deepEqual(result.activation.issues, [{severity:'partial',code:'families_unavailable',families:['apex-lsp']}]);
  } finally {
    await gateway.close();
    await lsp.server.close();
  }
});

test('durable capture receipts without a new launch cannot replace browser ownership', async () => {
  const kinds = [['apex_capture_set', {}], ['apex_job_start', {kind:'capture_shot'}]];
  for (const [route, args] of kinds) {
    const kind = args.kind ?? 'capture_set';
    const jobId = `${kind}-abc-123-012345abcdef`;
    const names = ['apex_status','apex_job_status','apex_shot',route];
    let start, statusReads = 0;
    const gateway = await createGateway({connect: async family => family !== 'apex-tools' ? mockUpstream() : ({
      ...mockUpstream(),
      listTools: async () => ({tools:names.map(name=>({...probeTool,name,description:name === 'apex_shot' ? 'Browser lock' : 'Tree'}))}),
      callTool: async ({name}) => {
        if (name === 'apex_status') return mcpBody(idleApex);
        if (name === 'apex_job_status') {
          statusReads++;
          return {...mcpBody({ok:false,error:'unknown_job'}),isError:true};
        }
        return name === route ? mcpBody(start) : probeResult;
      },
    })});
    const call = (name, params = {}) => gateway.call({name,arguments:params});
    const status = async () => (await call(BROWSER_STATUS,{target:'playwright'})).structuredContent;
    const attempt = () => call('apex_tools__' + route,{...args,requestId:'good-request-token'});
    try {
      for (const receipt of [
        {ok:false,requestState:'not_started',error:'job_request_not_started'},
        {ok:false,requestState:'not_started',error:'job_spawn_failed'},
        {ok:true,reused:true,requestState:'launch_committed'},
        {ok:true,reused:true,requestState:'pending'},
      ]) {
        start = {...receipt,kind,jobId};
        assert.deepEqual((await attempt()).structuredContent,start);
        assert.equal((await status()).owner,null);
      }
      assert.equal(statusReads,0);

      await call('apex_tools__apex_shot');
      const prior = (await status()).owner;
      assert.deepEqual(prior,{family:'apex-tools',guard:null});
      await attempt();
      assert.deepEqual((await status()).owner,prior);

      start = {ok:true,kind,jobId,requestState:'pending',state:'running'};
      await attempt();
      const pending = await status();
      assert.deepEqual(pending.owner,{family:'apex-tools',guard:'job',jobId});
      assert.equal(pending.blocker,'job_unverified');
      assert.equal((await call(RELEASE)).isError,true);
      assert.equal((await call('playwright_official__probe')).isError,true);
    } finally { await gateway.close(); }
  }
});

test('busy capture replay returns typed request recovery without replacing browser ownership', async () => {
  const requestId = 'original-capture-request';
  const jobId = 'capture_set-abc-123-012345abcdef';
  const receipt = {ok:true,jobId,kind:'capture_set',requestState:'launch_committed'};
  let launches = 0, occupied = false;
  const gateway = await createGateway({connect: async family => family !== 'apex-tools' ? mockUpstream() : ({
    ...mockUpstream(),
    listTools: async () => ({tools:['apex_status','apex_job_status','apex_capture_set'].map(name=>({...probeTool,name}))}),
    callTool: async ({name, arguments: args}) => {
      if (name === 'apex_status') return mcpBody({...idleApex,lock:{held:occupied},browserJob:occupied ? {jobId} : null});
      if (name === 'apex_job_status') return mcpBody(args.requestId === requestId ? receipt : {jobId,state:occupied ? 'running' : 'done'});
      assert.equal(name,'apex_capture_set');
      launches++;
      occupied = true;
      return mcpBody({...receipt,state:'running'});
    },
  })});
  const call = (name, args = {}) => gateway.call({name,arguments:args});
  const start = (id) => call('apex_tools__apex_capture_set',{requestId:id});
  const owner = async () => (await call(BROWSER_STATUS,{target:'playwright'})).structuredContent.owner;
  try {
    assert.equal((await start(requestId)).structuredContent.jobId,jobId);
    const prior = await owner();
    assert.deepEqual(prior,{family:'apex-tools',guard:'job',jobId});
    for (const id of [requestId,'new-capture-while-busy']) {
      const blocked = await start(id);
      assert.equal(blocked.isError,true);
      assert.deepEqual(blocked.structuredContent,{
        ok:false,error:'browser_busy',requestId:id,
        message:'The browser is occupied. This attempt was not dispatched.',
        fix:'Check apex_job_status {requestId} with the original ID. A returned jobId identifies the reserved capture.',
      });
    }
    assert.deepEqual((await call('apex_tools__apex_job_status',{requestId})).structuredContent,receipt);
    assert.deepEqual(await owner(),prior);
    assert.equal(launches,1);
  } finally { await gateway.close(); }
});

test('gateway browser status preserves a terminal capture-set lease and reports cleanup failures', {timeout: 5000}, async () => {
  const calls = [], closes = [];
  const jobId = 'capture_set-abc-123-012345abcdef';
  const statusSchema = {type:'object',properties:{outputLevel:{type:'string'},image:{type:'boolean'}}};
  let active = false, browserSuite = false, observation = 'done';
  const gateway = await createGateway({connect: async family => ({
    listTools: async () => ({tools: family === 'apex-tools'
      ? ['apex_status','apex_job_status','apex_capture_set'].map(name=>({name,inputSchema:statusSchema}))
      : [probeTool]}),
    close: async () => closes.push(family),
    callTool: async ({name,arguments:args}) => {
      calls.push([family,name,args]);
      if (name === 'apex_status') return mcpBody({...idleApex,lock:{held:active},
        browserJob:active ? {jobId,kind:'capture_set'} : null,
        testBg:{browserRunning:browserSuite ? [{id:'fixture'}] : []}});
      if (name === 'apex_job_status') {
        assert.deepEqual(args,{jobId,outputLevel:'full',image:false});
        if (observation === 'transport') throw new Error('fixture connection closed');
        return mcpBody({jobId,state:'done',...(observation==='pending'&&{cleanupPending:true}),
          ...(observation==='incomplete'&&{out:{cleanupComplete:false}})});
      }
      if (name === 'apex_capture_set') {
        if (args.dryRun) return mcpBody({ok:true,dryRun:true});
        active = true;
        return mcpBody({ok:true,jobId,state:'running'});
      }
      assert.equal(family,'playwright-official');
      return probeResult;
    },
  })});
  const call = (name, args = {}) => gateway.call({name,arguments:args});
  const browserStatus = () => call(BROWSER_STATUS,{target:'playwright'}).then(result=>result.structuredContent);
  try {
    await assert.rejects(call(BROWSER_STATUS,{target:['apex']}),{code:-32602});
    assert.deepEqual(calls, []);
    await call('apex_tools__apex_capture_set',{dryRun:true});
    assert.equal((await browserStatus()).owner, null);
    browserSuite = true;
    assert.equal((await browserStatus()).blocker,'host_browser_suite');
    browserSuite = false;
    await call('apex_tools__apex_capture_set');
    const running = await browserStatus();
    assert.equal(running.readiness,'blocked');
    assert.equal(running.blocker,'host_apex_job');
    assert.deepEqual(running.owner,{family:'apex-tools',guard:'job',jobId});
    assert.deepEqual(running.host.browserJob,{jobId,kind:'capture_set'});
    assert(!calls.some(([family])=>family!=='apex-tools'));
    active = false;
    observation = 'pending';
    assert.equal((await browserStatus()).blocker,'job_cleanup_pending');
    observation = 'incomplete';
    assert.equal((await browserStatus()).blocker,'job_cleanup_unverified');
    observation = 'transport';
    const unverified = await browserStatus();
    assert.equal(unverified.readiness,'unknown');
    assert.equal(unverified.blocker,'job_unverified');
    observation = 'done';
    const terminal = await browserStatus();
    assert.equal(terminal.readiness,'ready');
    assert.equal(terminal.blocker,null);
    assert.deepEqual(terminal.cleanup,{state:'clear',reason:null,jobState:'done'});
    assert.deepEqual(terminal.owner,running.owner);
    assert.deepEqual((await browserStatus()).owner,running.owner);
    assert.deepEqual(closes,[]);
    assert(!(await call('playwright_official__probe')).isError);
    const differentTarget = (await call(BROWSER_STATUS,{target:'devtools'})).structuredContent;
    assert.equal(differentTarget.blocker,'gateway_browser_owner');
    assert.equal(differentTarget.owner.family,'playwright-official');
  } finally { await gateway.close(); }
});

test('gateway checks summary metadata first and confirms flagged cleanup with full detail', {timeout: 5000}, async () => {
  const jobId = 'capture_set-abc-123-012345abcdef';
  const calls = [];
  let needsDetail = false, legacyVerdict = false, detail;
  const schema = {type:'object', properties:{detail:{enum:['summary','diagnosis','retry']}, image:{type:'boolean'}}};
  const gateway = await createGateway({connect: async family => family !== 'apex-tools' ? mockUpstream() : ({
    ...mockUpstream(),
    listTools: async () => ({tools: ['apex_status','apex_job_status','apex_capture_set'].map(name => ({name,inputSchema:schema}))}),
    callTool: async ({name,arguments:args}) => {
      if (name === 'apex_status') return mcpBody(idleApex);
      if (name === 'apex_capture_set') return mcpBody({ok:true,jobId,state:'running'});
      calls.push(args);
      if (args.detail) {
        return mcpBody({jobId, state:legacyVerdict ? 'unknown' : needsDetail ? 'failed' : 'done',
          cleanupPending:false, cleanupNeedsDetail:needsDetail, statusNeedsDetail:legacyVerdict});
      }
      return mcpBody({jobId, state:'failed', ...detail});
    },
  })});
  const call = (name, args = {}) => gateway.call({name,arguments:args});
  const status = () => call(BROWSER_STATUS,{target:'devtools'}).then(result => result.structuredContent);
  try {
    await call('apex_tools__apex_capture_set');
    assert.equal((await status()).readiness,'ready');
    const summaryArgs = {jobId,detail:'summary'}, detailArgs = {jobId,image:false};
    assert.deepEqual(calls.splice(0),[summaryArgs]);
    needsDetail = true;
    for (const [response, blocker] of [
      [{out:{cleanupComplete:false}}, 'job_cleanup_unverified'],
      [{}, 'job_cleanup_unverified'],
      [{out:{cleanupComplete:null}}, 'job_cleanup_unverified'],
      [{state:'done'}, 'job_unverified'],
      [{jobId:'other-job'}, 'job_unverified'],
      [{cleanupPending:true,out:{cleanupComplete:true}}, 'job_cleanup_pending'],
    ]) {
      detail = response;
      assert.equal((await status()).blocker,blocker);
      assert.deepEqual(calls.splice(0),[summaryArgs,detailArgs]);
    }
    detail = {};
    assert.equal((await call(RELEASE)).isError,true);
    assert.equal((await call('playwright_official__probe')).isError,true);
    needsDetail = false;
    legacyVerdict = true;
    detail = {kind:'capture_set',exit:1};
    assert.equal((await status()).blocker,'job_cleanup_unverified');
    detail.out = {cleanupComplete:true};
    assert.equal((await status()).readiness,'ready');
    assert.equal((await call(RELEASE)).isError,undefined);
  } finally { await gateway.close(); }
});

test('gateway accepts verified managed cleanup over the historical timeout result', async () => {
  const jobId = 'capture_shot-abc-123-012345abcdef';
  let cleanupPending = true;
  let cleanupVerified = false;
  const gateway = await createGateway({connect:async family=>({
    ...mockUpstream(),
    listTools:async()=>({tools:family === 'apex-tools' ? [
      {...probeTool,name:'apex_job_start'},
      {...probeTool,name:'apex_status'},
      {...probeTool,name:'apex_job_status',inputSchema:{type:'object',properties:{detail:{enum:['summary']}}}},
    ] : [probeTool]}),
    callTool:async({name})=>{
      if (name === 'apex_job_start') return mcpBody({ok:true,jobId,state:'running'});
      if (name === 'apex_status') return mcpBody(idleApex);
      if (name === 'apex_job_status') return mcpBody({jobId,kind:'capture_shot',state:'failed',
        cleanupPending,cleanupVerified,out:{cleanupComplete:false}});
      return probeResult;
    },
  })});
  const call = (name,args) => gateway.call({name,arguments:args});
  const readiness = () => call(BROWSER_STATUS,{target:'playwright'}).then(result=>result.structuredContent);
  try {
    await call('apex_tools__apex_job_start',{kind:'capture_shot'});
    assert.equal((await readiness()).blocker,'job_cleanup_pending');
    cleanupPending = false;
    assert.equal((await readiness()).blocker,'job_cleanup_unverified');
    cleanupVerified = true;
    assert.equal((await readiness()).readiness,'ready');
    assert.deepEqual(await call('playwright_official__probe'),probeResult);
  } finally { await gateway.close(); }
});

test('gateway browser status notices ownership updates during a read without queuing browser work', {timeout: 5000}, async () => {
  const started = Promise.withResolvers(), observed = Promise.withResolvers();
  const gateway = await createGateway({connect: async family => ({
    listTools: async () => ({tools: family === 'apex-tools' ? [{...probeTool,name:'apex_status'}] : [probeTool]}),
    callTool: async ({name}) => {
      if (name !== 'apex_status') return probeResult;
      started.resolve();
      return observed.promise;
    },
    close: async () => {},
  })});
  const browserStatus = () => gateway.call({name:BROWSER_STATUS,arguments:{target:'devtools'}});
  try {
    const pending = browserStatus();
    await started.promise;
    assert.deepEqual(await gateway.call({name:'playwright_official__probe'}),probeResult);
    observed.resolve(mcpBody(idleApex));
    const changed = (await pending).structuredContent;
    assert.equal(changed.readiness,'unknown');
    assert.equal(changed.blocker,'owner_changed');
    assert.equal((await browserStatus()).structuredContent.blocker,'gateway_browser_owner');
  } finally { observed.resolve(mcpBody(idleApex)); await gateway.close(); }
});

test('local stdio gateway lists and reads Apex resources without browser discovery', async () => {
  const client = new Client({ name: 'apex-resource-test', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [path.join(root, 'tools/mcp/chat-gateway.mjs')], cwd: root, stderr: 'pipe' });
  try {
    await client.connect(transport, { timeout: 20000 });
    assert.deepEqual(client.getServerCapabilities().resources, {});
    const { resources } = await client.listResources();
    const index = resources.find(resource => resource.name === 'debug-hooks');
    assert.equal(index.uri, 'apex://debug-hooks');
    const { resourceTemplates } = await client.listResourceTemplates();
    assert.equal(resourceTemplates.find(template => template.name === 'debug-hooks-section').uriTemplate, 'apex://debug-hooks/{section}');
    const content = (await client.readResource({ uri: index.uri })).contents;
    assert.equal(content[0].mimeType, 'text/markdown');
    assert.equal(content[0].uri, index.uri);
    assert.ok(content[0].text.length > 100);
    await assert.rejects(client.readResource({ uri: 'apex://missing-resource' }), { code: -32002 });
  } finally {
    await client.close();
    await transport.close();
  }
});

test('cancelling an Apex job-status wait interrupts it without dispatching a pre-aborted waiter', {timeout: 5000}, async () => {
  const started=Promise.withResolvers(), observed=Promise.withResolvers();
  const waitTool={name:'apex_job_status',description:'Tree',inputSchema:{type:'object'}};
  let waits=0;
  const peer=await memoryUpstream([waitTool,probeTool], (request,{signal})=>{
    if(request.params.name!=='apex_job_status')return probeResult;
    waits++;
    return new Promise(resolve=>{
      signal.addEventListener('abort',()=>{observed.resolve();resolve(probeResult);},{once:true});
      started.resolve();
    });
  });
  const gateway=await createGateway({connect:async name=>name==='apex-tools'?peer.client:mockUpstream()});
  const client=new Client({name:'wait-client',version:'1'});
  const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair();
  try{
    await gateway.catalog();
    await gateway.server.connect(serverTransport);
    await client.connect(clientTransport);
    const request={name:'apex_tools__apex_job_status',arguments:{jobId:'ui_matrix-abc-123-012345abcdef',wait:100}};
    const active=new AbortController();
    const first=assert.rejects(client.callTool(request,undefined,{signal:active.signal}),/cancelled/);
    await started.promise;
    await assert.rejects(gateway.call(request, AbortSignal.abort(Error('queued wait cancelled'))), /cancelled/);
    const following=client.callTool({name:'apex_tools__probe'});
    active.abort(Error('active wait cancelled'));
    await Promise.all([first,observed.promise]);
    assert.deepEqual(await following,probeResult);
    assert.equal(waits,1);
  }finally{ await client.close(); await gateway.close(); await gateway.server.close(); await peer.server.close(); }
});

test('a pending debugger wait does not queue detach behind it', {timeout: 5000}, async () => {
  const started = Promise.withResolvers(), detached = Promise.withResolvers();
  const names = ['debugger_attach', 'debugger_wait', 'debugger_detach'];
  const gateway = await createGateway({connect: async family => family !== 'js-debugger' ? mockUpstream() : ({
    ...mockUpstream(), listTools: async () => ({tools: names.map(name => ({name, inputSchema:{type:'object'}}))}),
    callTool: async ({name}) => {
      if (name === 'debugger_wait') {
        started.resolve();
        await detached.promise;
        return mcpBody({outcome:'detached'});
      }
      if (name === 'debugger_detach') detached.resolve();
      return mcpBody({ok:true});
    },
  })});
  const call = (tool, args = {}) => gateway.call({name:`js_debugger__${tool}`, arguments:args});
  try {
    await call('debugger_attach');
    const wait = call('debugger_wait', {operationId: 1});
    await started.promise;
    assert.equal((await call('debugger_detach')).structuredContent.ok, true);
    assert.equal((await wait).structuredContent.outcome, 'detached');
  } finally {
    detached.resolve();
    await gateway.close();
  }
});

test('debugger collection status and cancellation remain reachable while a command is queued', {timeout: 5000}, async () => {
  const entered = Promise.withResolvers(), command = Promise.withResolvers();
  const waiting = Promise.withResolvers(), cancelled = Promise.withResolvers();
  const names = ['debugger_attach', 'debugger_run', 'debugger_collect_status', 'debugger_collect_cancel'];
  const gateway = await createGateway({connect: async family => family !== 'js-debugger' ? mockUpstream() : ({
    ...mockUpstream(), listTools: async () => ({tools: names.map(name => ({name,inputSchema:{type:'object'}}))}),
    callTool: async ({name}) => {
      if (name === 'debugger_run') {
        entered.resolve();
        await command.promise;
      }
      if (name === 'debugger_collect_status') {
        waiting.resolve();
        await cancelled.promise;
        return mcpBody({status:'cancelled'});
      }
      if (name === 'debugger_collect_cancel') cancelled.resolve();
      return mcpBody({ok:true});
    },
  })});
  const call = (tool, args = {}) => gateway.call({name:`js_debugger__${tool}`,arguments:args});
  try {
    await call('debugger_attach');
    const running = call('debugger_run');
    await entered.promise;
    const collectionId = 'test-collection';
    const status = call('debugger_collect_status',{collectionId,waitMs:1000});
    await waiting.promise;
    assert.equal((await call('debugger_collect_cancel',{collectionId})).structuredContent.ok,true);
    assert.equal((await status).structuredContent.status,'cancelled');
    command.resolve();
    await running;
  } finally {
    command.resolve();
    cancelled.resolve();
    await gateway.close();
  }
});

test('cold discovery is shared per family and a failed browser catalog does not block Apex or LSP', {timeout: 5000}, async () => {
  const chromeList = Promise.withResolvers(), chromeStarted = Promise.withResolvers();
  const count = new Map();
  let chromeAvailable = false;
  const gateway = await createGateway({connect: async name => ({...mockUpstream(), listTools: async () => {
    count.set(name, (count.get(name) ?? 0) + 1);
    if (name === 'chrome-devtools' && !chromeAvailable) { chromeStarted.resolve(); return chromeList.promise; }
    return {tools: [probeTool]};
  }})});
  const client = new Client({name: 'catalog-client', version: '1'});
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await gateway.server.connect(serverTransport);
    await client.connect(clientTransport);
    const listings = [client.listTools(), gateway.catalog(), gateway.catalog()];
    await chromeStarted.promise;
    assert.deepEqual(await gateway.call({name: 'apex_tools__probe'}), probeResult);
    assert.deepEqual(await gateway.call({name: 'apex_lsp__probe'}), probeResult);
    chromeList.reject(Error('unavailable'));
    const [partial, ...maps] = await Promise.all(listings);
    assert.deepEqual(partial._meta['apex/gateway-discovery'].unavailable, ['chrome-devtools']);
    for (const map of maps) assert.deepEqual([...map.keys()], ['apex_tools__probe', 'apex_lsp__probe', 'js_debugger__probe', 'playwright_official__probe', ...GATEWAY_TOOLS.keys()]);
    assert(UPSTREAMS.every(name => count.get(name) === 1));
    chromeAvailable = true;
    const recovered = await client.listTools();
    assert(recovered.tools.some(tool => tool.name === 'chrome_devtools__probe'));
    assert.equal(recovered._meta?.['apex/gateway-discovery'], undefined);
    assert.equal(count.get('chrome-devtools'), 2);
    assert.equal(count.get('apex-tools'), 1);
  } finally { await client.close(); await gateway.close(); await gateway.server.close(); }
});

test('an unresponsive upstream discovery is bounded even when it never rejects', {timeout: 5000}, async () => {
  const gateway = await createGateway({discoveryTimeoutMs: 20, connect: async name => name === 'chrome-devtools'
    ? {...mockUpstream(), listTools: () => new Promise(() => {})} : mockUpstream()});
  try {
    const partial = await gateway.catalog();
    assert(partial.has('apex_tools__probe'));
    assert(!partial.has('chrome_devtools__probe'));
  } finally { await gateway.close(); }
});

for (const diagnosticTool of ['lsp_diagnostics', 'lsp_diagnostics_change']) test(
  `LSP navigation bypasses browser work without overlapping ${diagnosticTool}`, {timeout: 5000}, async () => {
  const firstBrowser = Promise.withResolvers(), finishBrowser = Promise.withResolvers();
  const firstDiagnostic = Promise.withResolvers(), finishDiagnostic = Promise.withResolvers();
  const graphStarted = Promise.withResolvers(), graphFinished = Promise.withResolvers();
  const calls = [];
  const gateway = await createGateway({connect: async upstream => ({...mockUpstream(),
    listTools: async () => ({tools: upstream === 'apex-lsp' ? [probeTool, ...[diagnosticTool, 'lsp_script_edges'].map(name => ({...probeTool, name}))] : [probeTool]}),
    callTool: async ({name}) => {
      calls.push([upstream, name]);
      if (upstream === 'playwright-official') { firstBrowser.resolve(); await finishBrowser.promise; }
      if (name === diagnosticTool) { firstDiagnostic.resolve(); await finishDiagnostic.promise; }
      if (name === 'lsp_script_edges') { graphStarted.resolve(); await graphFinished.promise; }
      return probeResult;
    },
  })});
  try {
    const browser = gateway.call({name: 'playwright_official__probe'});
    await firstBrowser.promise;
    const diagnostic = gateway.call({name: `apex_lsp__${diagnosticTool}`});
    assert.deepEqual(await gateway.call({name: 'apex_lsp__probe'}), probeResult);
    assert.equal(calls.length, 2, 'diagnostics must wait for ordered browser work');
    finishBrowser.resolve(); await browser;
    await firstDiagnostic.promise;
    const reading = gateway.call({name: 'apex_lsp__probe'});
    await new Promise(setImmediate);
    assert.equal(calls.length, 3, 'navigation must not observe the compiler while diagnostics is active');
    const graph = gateway.call({name: 'apex_lsp__lsp_script_edges'});
    await graphStarted.promise;
    assert.equal(calls.length, 4, 'disk graph reads can run while diagnostic overlays are active');
    finishDiagnostic.resolve();
    assert.deepEqual(await diagnostic, probeResult);
    assert.deepEqual(await reading, probeResult);
    graphFinished.resolve();
    assert.deepEqual(await graph, probeResult);
  } finally { finishBrowser.resolve(); finishDiagnostic.resolve(); graphFinished.resolve(); await gateway.close(); }
});

test('simulation traces, harness reads and capture request recovery can overlap browser work', {timeout: 5000}, async () => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const gateway = await createGateway({connect: async upstream => ({...mockUpstream(),
    listTools: async () => ({tools: upstream === 'apex-tools'
      ? ['apex_sim_trace', 'apex_job_status', 'apex_harness_sessions'].map(name => ({...probeTool, name})) : [probeTool]}),
    callTool: async () => {
      if (upstream === 'playwright-official') { started.resolve(); await finish.promise; }
      return probeResult;
    },
  })});
  const browser = gateway.call({name: 'playwright_official__probe'});
  try {
    await started.promise;
    assert.deepEqual(await gateway.call({name: 'apex_tools__apex_sim_trace', arguments: {op: 'record'}}), probeResult);
    assert.deepEqual(await gateway.call({name: 'apex_tools__apex_harness_sessions', arguments: {operation: 'capabilities'}}), probeResult);
    assert.deepEqual(await gateway.call({name: 'apex_tools__apex_job_status',
      arguments: {requestId: 'capture-request-fixture'}}), probeResult);
  } finally { finish.resolve(); await browser; await gateway.close(); }
});

test('gateway timing metadata describes actual stages and stays local to the gateway', {timeout:5000}, async () => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const requests = [];
  let now = 0;
  const gateway = await createGateway({now:()=>now,connect:async family=>{
    if (family === 'apex-lsp') now += 3;
    const tools = family === 'apex-lsp'
      ? [{...probeTool,name:'lsp_diagnostics'},{...probeTool,name:'lsp_script_edges'}]
      : [probeTool];
    return {
      ...mockUpstream(),
      listTools:async()=>{if (family === 'apex-lsp') now += 5; return {tools};},
      callTool:async request=>{
        requests.push(request);
        if (family === 'playwright-official') {
          started.resolve();
          await finish.promise;
        } else now += 7;
        return {...probeResult,_meta:{fixture:true}};
      },
    };
  }});
  const client = new Client({name:'fixture-timing',version:'1'});
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const args = {filter:'fixture'};
  const meta = {[TIMING_META]:true};
  try {
    await gateway.server.connect(serverTransport);
    await client.connect(clientTransport);
    const browser = gateway.call({name:'playwright_official__probe',arguments:args});
    await started.promise;
    const warmLater = gateway.call({name:'apex_lsp__lsp_diagnostics',arguments:args,_meta:meta});
    const direct = await client.callTool({name:'apex_lsp__lsp_script_edges',arguments:args,_meta:meta});
    assert.deepEqual(direct._meta, {fixture:true,[TIMING_META]:{discoveryMs:8,upstreamMs:7,totalMs:15}});
    now += 20;
    finish.resolve();
    assert.deepEqual((await browser)._meta, {fixture:true});
    assert.deepEqual((await warmLater)._meta, {fixture:true,
      [TIMING_META]:{orderedWaitMs:35,lspWaitMs:0,discoveryMs:0,admissionMs:0,upstreamMs:7,totalMs:42}});
    assert.deepEqual(requests, ['probe','lsp_script_edges','lsp_diagnostics'].map(name=>({name,arguments:args})));
    const plain = await client.callTool({name:'apex_lsp__lsp_script_edges',arguments:args});
    assert.deepEqual(plain._meta, {fixture:true});
  } finally { finish.resolve(); await client.close(); await gateway.close(); await gateway.server.close(); }
});

test('a bounded Apex wait lane lets the same job cancel and immediate status reads dispatch', {timeout: 5000}, async () => {
  const waiters = [], waiting = Promise.withResolvers();
  const jobId = 'ui_matrix-abc-123-012345abcdef';
  const reply = (state) => ({content: [{type: 'text', text: state}], structuredContent: {jobId, state}});
  const gateway = await createGateway({connect: async () => ({
    listTools: async () => ({tools: ['apex_job_status', 'apex_job_cancel', 'apex_status'].map(name => ({...probeTool, name}))}),
    callTool: async ({name, arguments: args}) => {
      if (name === 'apex_job_status' && args.wait) {
        const waiter = Promise.withResolvers(); waiters.push(waiter);
        if (waiters.length === 4) waiting.resolve();
        return waiter.promise;
      }
      if (name === 'apex_job_cancel') {
        for (const waiter of waiters) waiter.resolve(reply('cancelled'));
        return reply('cancelled');
      }
      return probeResult;
    },
    close: async () => {},
  })});
  const wait = () => gateway.call({name: 'apex_tools__apex_job_status', arguments: {jobId, wait: 300}});
  try {
    const requests = Array.from({length: 4}, wait);
    await waiting.promise;
    assert((await wait()).isError);
    assert.deepEqual(await gateway.call({name: 'apex_tools__apex_job_status', arguments: {jobId}}), probeResult);
    assert.deepEqual(await gateway.call({name: 'apex_tools__apex_status'}), probeResult);
    assert.deepEqual(await gateway.call({name: 'apex_tools__apex_job_cancel', arguments: {jobId}}), reply('cancelled'));
    for (const outcome of await Promise.all(requests)) assert.deepEqual(outcome, reply('cancelled'));
  } finally { await gateway.close(); }
});

const mcpBody = body => ({content: [{type: 'text', text: JSON.stringify(body)}], structuredContent: body});
const idleApex = {ok: true, lock: {held: false}, chromeDaemon: {up: false}, debugChrome: {up: false}, browserJob: null};

test('Apex cancels a distinct durable job while browser launch is still ordered', {timeout:5000}, async () => {
  const browserStarted = Promise.withResolvers(), finishLaunch = Promise.withResolvers();
  const browserId = 'capture_set-abc-123-012345abcdef', otherId = 'frame_fleet-abc-123-123456abcdef';
  const names = ['apex_job_start','apex_capture','apex_status','apex_job_status','apex_job_cancel'];
  let occupied = false, cancelCalls = 0;
  const gateway = await createGateway({connect: async family => ({
    ...mockUpstream(),
    listTools: async () => ({tools:family === 'apex-tools' ? names.map(name=>({...probeTool,name})) : [probeTool]}),
    callTool: async ({name,arguments:args}) => {
      if (name === 'apex_job_start') return mcpBody({ok:true,jobId:otherId,state:'running'});
      if (name === 'apex_capture') {
        if (args.options?.dryRun === true) return mcpBody({ok:true,dryRun:true});
        assert.deepEqual(args, {mode:'capture_set', requestId:'gateway-capture-fixture'});
        occupied = true;
        browserStarted.resolve();
        await finishLaunch.promise;
        return mcpBody({ok:true,jobId:browserId,state:'running'});
      }
      if (name === 'apex_job_cancel') {
        assert.equal(args.jobId,otherId);
        cancelCalls++;
        return mcpBody({ok:true,jobId:otherId,state:'cancelled'});
      }
      if (name === 'apex_status') return mcpBody({...idleApex,lock:{held:occupied},
        browserJob:occupied ? {jobId:browserId,kind:'capture_set'} : null});
      if (name === 'apex_job_status') {
        assert.equal(args.jobId,browserId);
        return mcpBody({jobId:browserId,state:occupied ? 'running' : 'done'});
      }
      assert.equal(family,'playwright-official');
      return probeResult;
    },
  })});
  const call = (name,args={},signal) => gateway.call({name,arguments:args},signal);
  const status = () => call(BROWSER_STATUS,{target:'playwright'}).then(result=>result.structuredContent);
  try {
    await call('apex_tools__apex_job_start',{kind:'frame_fleet'});
    const launching = call('apex_tools__apex_capture',{mode:'capture_set', requestId:'gateway-capture-fixture'});
    await browserStarted.promise;
    assert.equal((await call('apex_tools__apex_capture',{mode:'capture_set', options:{dryRun:true}})).structuredContent.dryRun,true);
    await assert.rejects(call('apex_tools__apex_job_cancel',{jobId:otherId},AbortSignal.abort(Error('aborted before dispatch'))), /aborted before dispatch/);
    assert.equal(cancelCalls,0);
    assert.equal((await call('apex_tools__apex_job_cancel',{jobId:otherId})).structuredContent.state,'cancelled');
    assert.equal(cancelCalls,1);
    assert.equal((await status()).owner.guard,'job');
    finishLaunch.resolve();
    await launching;
    assert.equal((await status()).owner.jobId,browserId);
    assert((await call('playwright_official__probe')).isError);
    occupied = false;
    assert.deepEqual(await call('playwright_official__probe'),probeResult);
  } finally { finishLaunch.resolve(); await gateway.close(); }
});

test('Apex browser job and debug Chrome actions own the browser until observed cleanup', {timeout: 5000}, async t => {
  const calls = [];
  const jobId = 'capture_shot-abc-123-012345abcdef';
  const endpoint = 'http://127.0.0.1:9222';
  const prev = process.env.APEX_PW_CDP;
  delete process.env.APEX_PW_CDP;
  t.after(() => { if (prev === undefined) delete process.env.APEX_PW_CDP; else process.env.APEX_PW_CDP = prev; });
  let browserJob = null, jobRunning = false, debugUp = false;
  const gateway = await createGateway({connect: async upstream => ({...mockUpstream(),
    listTools: async () => ({tools: upstream === 'apex-tools'
      ? ['apex_job_start','apex_job_status','apex_status','apex_debug_chrome','apex_shot'].map(name => ({
        ...probeTool, name,
        ...(name === 'apex_shot' ? {description: 'Browser'} : {}),
        ...(name === 'apex_job_status' ? {inputSchema: {type: 'object', properties: {image: {type: 'boolean'}}}} : {}),
      }))
      : [probeTool]}),
    callTool: async ({name, arguments: args}) => {
      calls.push([upstream, name, args]);
      if (name === 'apex_status') return mcpBody({...idleApex, lock: {held: jobRunning}, browserJob,
        debugChrome: {up: debugUp, endpoint: debugUp ? endpoint : null}});
      if (name === 'apex_job_status') {
        assert.equal(args.image, false, 'ownership observations do not transport capture images');
        return mcpBody({jobId, state: jobRunning ? 'running' : 'done'});
      }
      if (name === 'apex_job_start' && args.kind === 'capture_shot' && !args.dryRun) {
        jobRunning = true; browserJob = {jobId, kind: args.kind};
        return mcpBody({ok: true, jobId, state: 'running'});
      }
      if (name === 'apex_debug_chrome' && args.action === 'status') {
        return mcpBody({ok:true,out:{running:debugUp,endpoint,launchId:debugLaunchA}});
      }
      if (name === 'apex_debug_chrome') {
        debugUp = args.action === 'start';
        if (debugUp) return mcpBody({ok:true,out:{started:true,endpoint,launchId:debugLaunchA}});
      }
      return probeResult;
    },
  })});
  const call = (name, args) => gateway.call({name, arguments: args});
  const play = () => call('playwright_official__probe');
  const chrome = () => call('chrome_devtools__probe');
  const capture = (args = {}) => call('apex_tools__apex_job_start', {kind: 'capture_shot', ...args});
  try {
    assert(!(await call('apex_tools__apex_shot', {dryRun: true})).isError);
    assert(!(await play()).isError);
    assert((await capture()).isError, 'Playwright prevents a competing Apex launch');
    assert(!(await capture({dryRun: true})).isError, 'user can inspect a plan without owning the browser');
    assert(!(await call('apex_tools__apex_job_start', {kind: 'float_all'})).isError, 'Node-only jobs remain available');
    assert(!(await call(RELEASE)).isError);
    assert(!(await capture()).isError);
    assert((await play()).isError);
    assert((await call(RELEASE)).isError, 'release may not close a live durable owner');
    jobRunning = false; browserJob = null;
    assert(!(await play()).isError, 'terminal job and clear lock allow the competing owner');
    assert(!(await call(RELEASE)).isError);
    assert(!(await call('apex_tools__apex_debug_chrome', {action: 'start'})).isError);
    assert((await chrome()).isError);
    process.env.APEX_PW_CDP = endpoint;
    assert(!(await play()).isError, 'a configured attach to the same shared browser is allowed');
    assert((await call(RELEASE)).isError, 'the attach must not replace the debug Chrome owner');
    assert(!(await call('apex_tools__apex_debug_chrome', {action: 'stop'})).isError);
    assert(!(await chrome()).isError);
    assert.equal(calls.filter(([, name, args]) => name === 'apex_job_start' && args.kind === 'capture_shot' && !args.dryRun).length, 1);
  } finally { await gateway.close(); }
});

for (const tool of ['apex_ui_fit', 'apex_ui_inspect']) test(`${tool} cancellation reaches the leaf and waits for cleanup`, {timeout: 5000}, async () => {
  const started = Promise.withResolvers(), cancelled = Promise.withResolvers(), reap = Promise.withResolvers();
  let held = false;
  const peer = await memoryUpstream([{...probeTool, name: tool, description: 'Browser'}, {...probeTool, name: 'apex_status'}], async (request, {signal}) => {
    if (request.params.name === 'apex_status') return mcpBody({...idleApex, lock: {held}});
    const aborted = Promise.withResolvers();
    signal.addEventListener('abort', aborted.resolve, {once: true});
    held = true; started.resolve();
    await aborted.promise;
    cancelled.resolve(); await reap.promise;
    held = false;
    return probeResult;
  });
  const gateway = await createGateway({connect: async name => name === 'apex-tools' ? peer.client : mockUpstream()});
  const client = new Client({name: 'ui-client', version: '1'});
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await gateway.server.connect(serverTransport);
    await client.connect(clientTransport);
    const controller = new AbortController();
    const runner = assert.rejects(client.callTool({name: `apex_tools__${tool}`, arguments: {screen: 'settings'}}, undefined, {signal: controller.signal}), /cancelled/);
    await started.promise;
    controller.abort(Error('UI runner cancelled'));
    await Promise.all([runner, cancelled.promise]);
    assert((await client.callTool({name: 'playwright_official__probe'})).isError);
    assert((await client.callTool({name: RELEASE})).isError);
    reap.resolve(); await new Promise(setImmediate);
    assert(!(await client.callTool({name: 'playwright_official__probe'})).isError);
  } finally {
    reap.resolve(); await client.close(); await gateway.close(); await gateway.server.close(); await peer.server.close();
  }
});

const browserPeer = String.raw`
const {createInterface} = require('node:readline');
let calls = 0;
createInterface({input: process.stdin}).on('line', line => {
  const {method, id, params} = JSON.parse(line);
  const send = result => process.stdout.write(JSON.stringify({jsonrpc: '2.0', id, result}) + '\n');
  if (method === 'initialize') send({protocolVersion: params.protocolVersion, capabilities: {tools: {}}, serverInfo: {name: 'browser fixture', version: '1'}});
  if (method === 'tools/list') send({tools: ['open', 'browser_close'].map(name => ({name, inputSchema: {type: 'object'}}))});
  if (method === 'tools/call') send({content: [{type: 'text', text: params.name + ' dispatched ' + ++calls}]});
});
`;

test('independent browser wrappers atomically reserve one Apex slot until actual release', {timeout: 15000}, async t => {
  const dir = fixture(t), lock = path.join(dir, 'browser.lock');
  const script = path.join(root, 'tools/mcp/output-level-mcp.mjs');
  const peers = [];
  async function openPeer(server, opts = {}) {
    const transport = new StdioClientTransport({command: process.execPath,
      args: [script, '--server', server, '--', process.execPath, '-e', browserPeer], cwd: dir, stderr: 'pipe',
      env: {APEX_BROWSER_LOCK: lock, APEX_PW_CDP: '', APEX_CDT_BROWSER_URL: '', ...opts}});
    const client = new Client({name: 'browser-lock-client', version: '1'});
    peers.push(client);
    await client.connect(transport);
    await client.listTools();
    return client;
  }
  const call = (client, name = 'open') => client.callTool({name, arguments: {outputLevel: 'full'}});
  try {
    const [playwright, devtools] = await Promise.all([openPeer('playwright-official'), openPeer('chrome-devtools')]);
    assert(!fs.existsSync(lock), 'listing tools cannot claim a browser');
    const [play, chrome] = await Promise.all([call(playwright), call(devtools)]);
    assert.equal(Number(!play.isError) + Number(!chrome.isError), 1);
    const previousOwner = JSON.parse(fs.readFileSync(lock, 'utf8'));
    const existing = await openPeer('playwright-official', {APEX_PW_CDP: 'http://127.0.0.1:9222'});
    assert(!(await call(existing)).isError, 'a configured CDP attachment does not reserve another browser');
    await existing.close();
    assert.equal(JSON.parse(fs.readFileSync(lock, 'utf8')).token, previousOwner.token);
    if (play.isError) {
      await devtools.close();
      assert(!(await call(playwright)).isError);
    }
    assert(!(await call(playwright, 'browser_close')).isError);
    assert(!fs.existsSync(lock), 'Playwright close acknowledgement releases the reservation');
    const successor = await openPeer('chrome-devtools');
    assert(!(await call(successor)).isError);
    assert.notEqual(JSON.parse(fs.readFileSync(lock, 'utf8')).token, previousOwner.token);
    // release_browser (#8550) frees a DevTools lease while the wrapper keeps running, and the other wrapper takes over.
    for (const peer of [playwright, successor]) {
      assert((await peer.listTools()).tools.some(tool => tool.name === 'release_browser'), 'both wrappers advertise release_browser');
    }
    const handedBack = await call(successor, 'release_browser');
    assert(!handedBack.isError);
    assert.equal(handedBack.structuredContent.lock.held, false);
    assert(!fs.existsSync(lock), 'release_browser unlinks the DevTools lease without the wrapper exiting');
    assert(!(await call(playwright)).isError, 'the other wrapper reserves once the lock is free');
    assert.equal(JSON.parse(fs.readFileSync(lock, 'utf8')).tool, 'playwright-official');
  } finally { await Promise.allSettled(peers.map(peer => peer.close())); }
});

for (const [family, other, listing, listArgs] of [
  ['playwright-official', 'chrome-devtools', 'browser_tabs', {action: 'list'}],
  ['chrome-devtools', 'playwright-official', 'list_pages', {}],
]) {
  test(`gateway reconciles managed ${family} ownership through the exact wrapper lease (#9856)`, {timeout: 45000}, async t => {
    const {readLock, lockPayload} = await import('../../tools/mcp/job-admission.mjs');
    const dir = fixture(t), lock = path.join(dir, 'browser.lock');
    const script = path.join(root, 'tools/mcp/output-level-mcp.mjs');
    const mockBrowser = browserPeer.replace(
      "['open', 'browser_close']", "['open', 'browser_close', 'browser_tabs', 'list_pages', 'release_browser', 'tool_call', 'hover', 'browser_hover']",
    ).replace("params.name + ' dispatched ' + ++calls",
      "params.name + ' dispatched ' + ++calls + (params.name === 'open' ? 'x'.repeat(32000) : '')");
    const peers = [];
    async function openPeer(server, env = {}) {
      const client = new Client({name: 'browser-receipt-fixture', version: '1'});
      peers.push(client);
      await client.connect(new StdioClientTransport({command: process.execPath,
        args: [script, '--server', server, '--', process.execPath, '-e', mockBrowser], cwd: dir, stderr: 'pipe',
        env: {APEX_BROWSER_LOCK: lock, APEX_BROWSER_IDLE_MS: '0', APEX_PW_CDP: '', APEX_CDT_BROWSER_URL: '', ...env}}));
      return client;
    }
    const gateway = await createGateway({connect: async name => {
      if ([family, other].includes(name)) return openPeer(name);
      return {...mockUpstream(),
        listTools: async () => ({tools: [{...probeTool, name: 'apex_status'}]}),
        callTool: async () => mcpBody({...idleApex, lock: readLock(lock, {includeLeaseId: true})}),
      };
    }});
    const call = (tool, args = {}, mode = family) =>
      gateway.call({name: mode.replaceAll('-', '_') + '__' + tool, arguments: args});
    const status = () => gateway.call({name: BROWSER_STATUS,
      arguments: {target: family === 'playwright-official' ? 'playwright' : 'devtools'}})
      .then(result => result.structuredContent);
    try {
      const hidden = mode => mode === 'playwright-official' ? 'browser_hover' : 'hover';
      const describe = mode => call('_tool_call', {tool: hidden(mode), describe: true}, mode);
      assert.equal((await describe(family)).structuredContent.tool, hidden(family));
      assert.equal((await status()).owner, null, 'describing a hidden tool claims no browser');
      assert.equal((await call('_tool_call', {tool: hidden(family)})).isError, undefined);
      const held = await status();
      assert.equal(held.owner.family, family);
      assert.equal(held.readiness, 'ready');
      assert.equal((await describe(other)).structuredContent.tool, hidden(other));
      assert.equal((await call('tool_call', {describe: true}, other)).isError, true, 'native name collision still needs admission');
      assert.equal((await call('_tool_call', {tool: hidden(other), describe: false}, other)).isError, true);
      assert.equal((await status()).ownerReceipt, held.ownerReceipt);
      await call('_release_browser');
      assert.equal((await status()).owner, null);
      const foreign = await openPeer(family);
      await foreign.listTools();
      assert.equal((await call(listing, listArgs)).isError, undefined);
      assert.equal((await status()).owner, null, 'unowned managed listing claims nothing');
      assert.equal(fs.existsSync(lock), false);
      await foreign.callTool({name: 'open'});
      const original = fs.readFileSync(lock, 'utf8');
      assert.equal((await call('open')).isError, true);
      assert.equal((await status()).owner, null, 'foreign refusal proves no dispatch');
      assert.equal((await status()).blocker, 'host_browser_lock');
      assert.equal((await call('_release_browser')).structuredContent.lock.held, true);
      assert.equal(fs.readFileSync(lock, 'utf8'), original, 'unowned releases cannot touch another wrapper');
      await foreign.close();

      const acquired = await call('open');
      assert.equal(acquired.structuredContent.outputLevel, 'compact');
      const current = await status();
      assert.equal(current.readiness, 'ready', 'compaction retains the matching lease');
      assert.equal((await call(listing, listArgs)).isError, undefined);
      assert.equal((await status()).ownerReceipt, current.ownerReceipt, 'current owner listing preserves the receipt');
      assert.equal((await call('release_browser')).isError, undefined, 'upstream collision is an ordinary tool');
      assert.equal((await status()).ownerReceipt, current.ownerReceipt);
      assert.equal((await call('_release_browser')).structuredContent.lock.held, false);
      assert.equal((await status()).owner, null);
      assert.equal((await call('open', {}, other)).isError, undefined, 'the other mode can acquire');
      await gateway.call({name: RELEASE});

      await call('open');
      const replacement = lockPayload(family);
      fs.writeFileSync(lock, JSON.stringify(replacement));
      assert.equal((await status()).blocker, 'host_browser_lock', 'same family is not same lease');
      const staleRelease = await call('_release_browser');
      assert.equal(staleRelease.structuredContent.lock.held, true);
      assert.equal(JSON.parse(fs.readFileSync(lock)).token, replacement.token);
      assert.equal((await call('open', {}, other)).isError, true);
    } finally { await gateway.close(); await Promise.allSettled(peers.map(peer => peer.close())); }
  });
}

test('gateway requires positive managed release proof and preserves external CDP admission (#9856)', async () => {
  const leaseId = 'a'.repeat(64), calls = [];
  let lock = idleApex.lock, openingLost = true, releasingLost = false, releaseReceipt, releaseBody;
  const managed = (name, kind) => ({...probeTool, name, _meta: {[BROWSER_WRAPPER_META]: kind}});
  const gateway = await createGateway({connect: async family => ({
    ...mockUpstream(),
    listTools: async () => ({tools: family === 'apex-tools' ? [{...probeTool, name: 'apex_status'}]
      : family === 'chrome-devtools' ? [managed('open', 'managed'), managed('_release_browser', 'release')]
      : [{...probeTool, name: 'browser_tabs'}]}),
    callTool: async ({name}) => {
      calls.push(name);
      if (name === 'apex_status') return mcpBody({...idleApex, lock});
      if (name === 'open') {
        if (openingLost) throw new Error('transport lost');
        lock = {held: true, tool: 'chrome-devtools', leaseId};
        return {...probeResult, _meta: {[BROWSER_LEASE_META]: {state: 'reserved', leaseId}}};
      }
      if (name === '_release_browser') {
        if (releasingLost) throw new Error('release transport lost');
        return {...mcpBody(releaseBody), _meta: {[BROWSER_LEASE_META]: releaseReceipt}};
      }
      return probeResult;
    },
  })});
  const open = () => gateway.call({name: 'chrome_devtools__open'});
  const release = () => gateway.call({name: 'chrome_devtools___release_browser'});
  const externalList = () => gateway.call({name: 'playwright_official__browser_tabs', arguments: {action: 'list'}});
  const status = () => gateway.call({name: BROWSER_STATUS, arguments: {target: 'devtools'}}).then(result => result.structuredContent);
  try {
    await assert.rejects(open(), /transport lost/);
    assert.equal((await status()).blocker, 'gateway_browser_outcome_unknown');
    assert.equal((await status()).owner.family, 'chrome-devtools');
    assert.equal((await externalList()).isError, true, 'an external CDP listing still needs admission');
    assert.ok(!calls.includes('browser_tabs'));
    await gateway.call({name: RELEASE});
    assert.equal((await externalList()).isError, undefined);
    await gateway.call({name: RELEASE});

    openingLost = false;
    await open();
    const current = await status();
    releaseReceipt = {state: 'released', leaseId};
    releaseBody = {ok: false, lock: {held: true}, survivors: [1234]};
    await release();
    releasingLost = true;
    await assert.rejects(release(), /release transport lost/);
    releasingLost = false;
    releaseReceipt = {state: 'released', leaseId: 'b'.repeat(64)};
    releaseBody = {ok: true, lock: {held: false}};
    await release();
    assert.equal((await status()).ownerReceipt, current.ownerReceipt);
    assert.equal((await externalList()).isError, true);
    releaseReceipt = {state: 'released', leaseId};
    lock = idleApex.lock;
    await release();
    assert.equal((await status()).owner, null, 'only the matching free receipt clears the owner');
  } finally { await gateway.close(); }
});

async function managedCaptureFixture(t, hooks = {}) {
  const {createExtras} = await import('../../tools/mcp/apex-extras.mjs');
  const {extrasCtx} = await import('../helpers/apex-tools-mcp.mjs');
  const {lockPayload,writeLock} = await import('../../tools/mcp/job-admission.mjs');
  const dir = fixture(t);
  const lock = path.join(dir,'browser.lock');
  const stop = path.join(dir,'stop-survivor');
  for (const name of ['tools/shot/capture-job.mjs','tools/mcp/job-admission.mjs','tools/lib/process-tree.mjs','tools/lib/proc-stat-reader.mjs','tools/lib/cli-args.mjs']) {
    fs.mkdirSync(path.dirname(path.join(dir,name)),{recursive:true});
    fs.copyFileSync(path.join(root,name),path.join(dir,name));
  }
  fs.writeFileSync(path.join(dir,'capture-survivor.mjs'), `
    import {existsSync} from 'node:fs';
    const check = setInterval(() => { if (existsSync('stop-survivor')) clearInterval(check); }, 25);
    setTimeout(() => clearInterval(check), 12000).unref();
  `);
  fs.writeFileSync(path.join(dir,'tools/shot/shot.mjs'), `
    import {readFileSync, writeFileSync} from 'node:fs';
    import {spawn} from 'node:child_process';
    function checkpoint(phase) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('fixture handshake stalled')),3000);
        process.once('message', reply => {
          clearTimeout(timer);
          if (reply.captureLeaseAck === phase) resolve();
          else reject(Error('unexpected handshake'));
        });
        process.send({captureLeaseCheckpoint:phase});
      });
    }
    const mode = readFileSync('mode','utf8');
    if (mode !== 'preboot') await checkpoint('launch');
    if (mode === 'cancel') {
      // The shot must still belong to the worker when cancellation takes its
      // snapshot. A wall-clock exit could race the canceller under load.
      if (!process.connected) throw Error('capture IPC missing');
      const disconnected = new Promise(resolve => process.once('disconnect', resolve));
      writeFileSync('cancel-ready', '');
      await disconnected;
    }
    if (mode === 'survivor') {
      const survivor = spawn(process.execPath, ['capture-survivor.mjs'], {detached:true,stdio:'ignore'});
      writeFileSync('survivor.pid', String(survivor.pid));
      survivor.unref();
      await checkpoint('shutdown');
    }
    process.exitCode = 7;
  `);
  const {ctx} = extrasCtx({ROOT:dir,captureLockPath:()=>lock,acquireLock:tool=>writeLock(lock,lockPayload(tool)),
    releaseLock:()=>assert.fail('the original server must not unlink an adopted live lease'), ...hooks});
  const originalListeners = new Set(process.listeners('exit'));
  const owner = createExtras(ctx).handlers;
  for (const listener of process.listeners('exit')) {
    if (!originalListeners.has(listener)) t.after(()=>process.removeListener('exit',listener));
  }
  async function cancel() {
    fs.writeFileSync(path.join(dir,'mode'),'cancel');
    const job = JSON.parse(owner.apex_job_start({kind:'capture_shot',track:'monza'}).content[0].text);
    assert.equal(job.ok,true);
    for (let n=0;n<120 && !fs.existsSync(path.join(dir,'cancel-ready'));n++) await delay(25);
    // Cancel even when setup missed the readiness bound. Never leave the mock
    // waiting for its worker after a failed assertion.
    const ready = fs.existsSync(path.join(dir,'cancel-ready'));
    const reply = await owner.apex_job_cancel({jobId:job.jobId});
    assert(ready, 'capture fixture did not reach cancellation checkpoint');
    return JSON.parse(reply.content[0].text);
  }
  return {dir,lock,stop,owner,cancel};
}

test('an early shot exit keeps a cancelled capture locked despite zero survivors', {timeout:15000}, async t => {
  const {alive,killTreeAndWait} = await import('../../tools/lib/process-tree.mjs');
  const {readLock} = await import('../../tools/mcp/job-admission.mjs');
  const {spawn} = await import('node:child_process');
  const {once} = await import('node:events');
  let wrapper;
  const {dir,lock,cancel} = await managedCaptureFixture(t, {
    spawnJob(...args) {
      wrapper = spawn(...args);
      return wrapper;
    },
    async killJobTree(owned) {
      if (!fs.existsSync(path.join(dir,'cancel-ready'))) return killTreeAndWait(owned);
      // The durable cancellation snapshot is already published. End only the
      // fake shot first, so the worker observes its exit without a shutdown ack.
      const {token} = JSON.parse(fs.readFileSync(lock,'utf8'));
      const receipt = source => JSON.parse(fs.readFileSync(lock+'.'+token+'.capture-'+source+'.json','utf8'));
      const shot = receipt('launch').identities[0].pid;
      assert(owned.includes(shot));
      assert.equal(receipt('cancel').state,'tracked');
      // Production jobs are detached and unref'd. The fixture needs the real
      // shell exit to keep the test alive until the worker has published proof.
      wrapper.ref();
      const exited = once(wrapper,'exit');
      await killTreeAndWait([shot]);
      await exited;
      assert.equal(receipt('worker').state,'unknown');
      return {survivors:owned.filter(alive)};
    },
  });
  const result = await cancel();
  assert.equal(result.survivors,0);
  assert.equal(result.ok,false);
  assert.equal(result.error,'job_cleanup_unverified');
  assert.equal(result.cleanupPending,true);
  assert.equal(readLock(lock).held,true);
  assert.equal(readLock(lock).cleanup,'unverified');
});

test('a second browser wrapper waits for a managed capture survivor and refuses unknown cleanup', {timeout:15000}, async t => {
  const {rpc} = await import('../helpers/apex-tools-mcp.mjs');
  const {alive} = await import('../../tools/lib/process-tree.mjs');
  const {processBirth, readLock, recordCaptureBrowserCleanup} = await import('../../tools/mcp/job-admission.mjs');
  const {statusNext} = await import('../../tools/mcp/apex-tools-mcp.mjs');
  const {dir,lock,stop,owner,cancel} = await managedCaptureFixture(t);
  const client = new Client({name:'capture-recovery-browser-peer',version:'1'});
  const transport = new StdioClientTransport({command:process.execPath,
    args:[path.join(root,'tools/mcp/output-level-mcp.mjs'),'--server','playwright-official','--',process.execPath,'-e',browserPeer],
    cwd:dir,stderr:'pipe',env:{APEX_BROWSER_LOCK:lock,APEX_PW_CDP:'',APEX_CDT_BROWSER_URL:''}});
  const parse = result => JSON.parse(result.content[0].text);
  const open = () => client.callTool({name:'open',arguments:{outputLevel:'full'}});
  const close = () => client.callTool({name:'browser_close'});
  async function terminal(mode) {
    fs.writeFileSync(path.join(dir,'mode'),mode);
    const job = parse(owner.apex_job_start({kind:'capture_shot',track:'monza'}));
    assert.equal(job.ok,true,JSON.stringify(job));
    assert.equal(readLock(lock).captureId,job.jobId);
    for (let n=0;n<120;n++) {
      const info = parse(owner.apex_job_status({jobId:job.jobId,detail:'summary'}));
      if (info.state === 'failed') return info;
      await delay(25);
    }
    assert.fail('fixture capture did not reach terminal state');
  }
  try {
      await client.connect(transport);
    const preboot = await terminal('preboot');
    assert.equal(preboot.cleanupPending,false);
    assert(!(await open()).isError,'a proven pre-boot failure frees the shared slot');
    assert(!(await close()).isError);

    const retained = await terminal('survivor');
    assert.equal(retained.cleanupPending,true);
    assert.equal(readLock(lock).cleanup,'pending');
    assert((await open()).isError,'another wrapper cannot take the slot while the captured descendant lives');
    const survivor = Number(fs.readFileSync(path.join(dir,'survivor.pid'),'utf8'));
    assert(alive(survivor));
    const survivorBirth = processBirth(survivor);
    const reusedBirth = survivorBirth.replace(/\d+$/, ticks=>String(Number(ticks)+1));
    assert.equal(readLock(lock,{alive:pid=>pid===survivor,birthOf:()=>reusedBirth}).stale,true,
      'a provably reused PID is not confused with the owned survivor');
    fs.writeFileSync(stop,'');
    for (let n=0;n<80 && alive(survivor);n++) await delay(25);
    assert(!alive(survivor));
    assert(!(await open()).isError,'the second wrapper reaps and acquires after positive liveness proof');
    const recovered = parse(owner.apex_job_status({jobId:retained.jobId,detail:'summary'}));
    assert.equal(recovered.cleanupPending,false);
    assert.equal(recovered.cleanupVerified,true,'the old job retains affirmative proof after the lock is replaced');
    assert(!(await close()).isError);

    const cancelled = await cancel();
    assert.equal(cancelled.survivors,0);
    assert.equal(cancelled.ok,true,JSON.stringify(cancelled));
    assert.equal(readLock(lock).held,false);
    assert(!(await open()).isError,'durable cancellation supplies independent cleanup proof');
    assert(!(await close()).isError);

    const unknown = await terminal('unknown');
    assert.equal(unknown.cleanupPending,true);
    const unknownLock = readLock(lock);
    assert.equal(unknownLock.cleanup,'unverified');
    const next = statusNext(unknownLock,null,[],{jobId:unknown.jobId});
    assert.equal(next.code,'capture_cleanup_unverified');
    assert(next.hint.includes('host operator'));
    const refusal = rpc([{jsonrpc:'2.0',id:'unknown-cleanup',method:'tools/call',params:{
      name:'apex_debug_chrome',arguments:{action:'start',dryRun:true},
    }}],{APEX_BROWSER_LOCK:lock,APEX_MCP_MOCK:'0'})[0].result;
    assert.equal(refusal.isError,true);
    assert.equal(refusal.structuredContent.error,'lock_held');
    assert.equal(refusal.structuredContent.reason,'capture_cleanup_unverified');
    assert((await open()).isError,'an exit without a known tree does not free the lease');

    // Model the worker disappearing before its terminal receipt, then a
    // canceller arriving after the launched shot supervisor itself is gone.
    const {token} = JSON.parse(fs.readFileSync(lock,'utf8'));
    fs.unlinkSync(`${lock}.${token}.capture-worker.json`);
    const launchReceipt = JSON.parse(fs.readFileSync(`${lock}.${token}.capture-launch.json`,'utf8'));
    assert.equal(alive(launchReceipt.identities[0].pid),false);
    assert.equal(recordCaptureBrowserCleanup({file:lock,id:unknown.jobId,token},'cancel',
      {state:'tracked',identities:[...launchReceipt.identities,{pid:survivor,birth:survivorBirth}]}),false);
    assert.equal(readLock(lock).cleanup,'unverified');
    assert((await open()).isError,'a cancellation snapshot missing the launch supervisor cannot authorize release');
  } finally {
    fs.writeFileSync(stop,'');
    await client.close();
    await transport.close();
  }
});

test('gateway reconnects a terminal read-only client on the next explicit call without replay',async()=>{
  let connections=0,calls=0,peer;
  let started;
  const inFlight=new Promise(resolve=>{started=resolve;});
  const gateway=await createGateway({connect:async name=>{
    if(name!=='apex-lsp')return mockUpstream();
    connections++;
    const {server,client}=await memoryUpstream([probeTool],async(_request,{signal})=>{
      calls++;
      if(calls===1){
        started();
        await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
      }
      return probeResult;
    });
    peer=server;
    return client;
  }});
  try {
    await gateway.call({name:'playwright_official__probe'});
    const read=()=>gateway.call({name:'apex_lsp__probe'});
    const interrupted=assert.rejects(read(),/Connection closed/);
    await inFlight;
    await peer.close();
    await interrupted;
    assert.equal(connections,1);
    assert.equal(calls,1);
    const reads=await Promise.all([read(),read()]);
    assert.equal(connections,2);
    assert.equal(calls,3);
    for(const result of reads)assert.deepEqual(result.content,probeResult.content);
    assert((await gateway.call({name:'chrome_devtools__probe'})).isError,'an unrelated browser owner remains in place');
  } finally {await gateway.close();}
});

test('gateway keeps a closed apex-tools generation while it owns the browser',async()=>{
  let connections=0,peer;
  const gateway=await createGateway({connect:async name=>{
    if(name!=='apex-tools')return mockUpstream();
    connections++;
    const {server,client}=await memoryUpstream([probeTool,{...probeTool,name:'browser',description:'Browser fixture'}],async()=>probeResult);
    peer=server;
    return client;
  }});
  try {
    const read=()=>gateway.call({name:'apex_tools__probe'});
    await read();
    await peer.close();
    assert.deepEqual((await gateway.call({name:'apex_tools__browser'})).content,probeResult.content);
    assert.equal(connections,2,'browser can start after its previously read-only connection closed');
    await peer.close();
    await assert.rejects(read(),/Not connected/);
    assert.equal(connections,2);
    assert((await gateway.call({name:'chrome_devtools__probe'})).isError);
    assert(!(await gateway.call({name:RELEASE})).isError);
    assert.deepEqual((await read()).content,probeResult.content);
    assert.equal(connections,3);
  } finally {await gateway.close();}
});

test('gateway preserves unresolved debugger attachment when the transport closes',async()=>{
  let connections=0,peer;
  let started;
  const inFlight=new Promise(resolve=>{started=resolve;});
  const gateway=await createGateway({connect:async name=>{
    if(name!=='js-debugger')return mockUpstream();
    connections++;
    const {server,client}=await memoryUpstream([probeTool,{...probeTool,name:'debugger_attach'}],async(_request,{signal})=>{
      started();
      await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
      return probeResult;
    });
    peer=server;
    return client;
  }});
  try {
    await gateway.call({name:'playwright_official__probe'});
    const interrupted=assert.rejects(gateway.call({name:'js_debugger__debugger_attach'}), {
      code:-32000, data:{[OUTCOME_META]:{stage:'upstream',dispatch:'outcome_unknown'}},
    });
    await inFlight;
    await peer.close();
    await interrupted;
    await assert.rejects(gateway.call({name:'js_debugger__probe'}),/Not connected/);
    assert.equal(connections,1);
    assert((await gateway.call({name:RELEASE})).isError,'release stays guarded until detachment is known');
  } finally {await gateway.close();}
});

test('a browser disconnect after dispatch reports uncertainty without replaying or clearing ownership', async () => {
  const started = Promise.withResolvers();
  let connections = 0, calls = 0, now = 0;
  let peer;
  const gateway = await createGateway({now:()=>now,connect:async family=>{
    if (family !== 'playwright-official') return mockUpstream();
    connections++;
    peer = await memoryUpstream([probeTool], async(_request,{signal})=>{
      calls++;
      started.resolve();
      await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
      return probeResult;
    });
    return peer.client;
  }});
  try {
    const pending = assert.rejects(gateway.call({name:'playwright_official__probe',_meta:{[TIMING_META]:true}}), {
      code:-32000, data:{
        [OUTCOME_META]:{stage:'upstream',dispatch:'outcome_unknown'},
        [TIMING_META]:{orderedWaitMs:0,discoveryMs:0,admissionMs:0,upstreamMs:23,totalMs:23},
      },
    });
    await started.promise;
    now = 23;
    await peer.server.close();
    await pending;
    assert.equal((await gateway.call({name:'chrome_devtools__probe'})).isError, true);
    assert.deepEqual([connections,calls], [1,1]);
  } finally {await gateway.close();}
});

test('external glTF buffers cannot escape through traversal, scheme or symlinks',async t=>{
  const dir=fixture(t);fs.writeFileSync(path.join(dir,'buffer.bin'),'data');
  assert.equal((await localResource(dir,'buffer.bin')).length,4);
  for(const uri of ['../outside.bin','https://example.com/model.bin','file:///etc/hosts','%2fetc/hosts','%xx'])await assert.rejects(localResource(dir,uri));
  fs.symlinkSync('/etc/hosts',path.join(dir,'escape.bin'));await assert.rejects(localResource(dir,'escape.bin'),/escapes/);
});

test('real triangle GLB validates; budgets fail and dedup output preserves original',async t=>{
  const dir=fixture(t),input=path.join(dir,'model.glb'),output=path.join(dir,'optimized.glb');
  const doc=new Document(),buffer=doc.createBuffer();
  const position=doc.createAccessor().setType('VEC3').setArray(new Float32Array([0,0,0,1,0,0,0,1,0])).setBuffer(buffer);
  const primitive=doc.createPrimitive().setAttribute('POSITION',position);
  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(primitive)));
  await new NodeIO().write(input,doc);
  const before=fs.readFileSync(input),report=await validateAsset(input);assert(report.ok,JSON.stringify(report));assert.equal(report.triangles,1);
  assert(!(await validateAsset(input,{maxBytes:1})).ok);
  const reportOverwrite=spawnSync(process.execPath,['tools/assets/gltf-check.mjs',input,'--out',input],{cwd:root,encoding:'utf8'});
  assert.notEqual(reportOverwrite.status,0);assert.ok(/Report must not replace input/.test(reportOverwrite.stderr),reportOverwrite.stderr);assert.deepEqual(fs.readFileSync(input),before);
  const result=await optimizeAsset(input,output);assert(result.ok);assert.deepEqual(fs.readFileSync(input),before);
  await assert.rejects(optimizeAsset(input,input),/separate/);await assert.rejects(optimizeAsset(input,output),/overwrite/);
});

test('room adapter rejects unapproved final composition and export before importing Blender',()=>{
  for(const stage of ['compose','export']){
    const r=spawnSync('python3',['tools/assets/procedural-room.py',stage,'tools/assets/procedural-room.example.json','--out','artifacts/must-not-exist'],{cwd:root,encoding:'utf8'});
    assert.notEqual(r.status,0);assert.ok(/Function approval required/.test(r.stderr),r.stderr);
  }
});

test('CSS inspection accepts explicit axe/token flags; stale service records are not live',t=>{
  const opts=parseCssPlayArgs(['--screen','settings','--axe','--tokens']);assert(opts.axe&&opts.tokens);
  const dir=fixture(t),record=path.join(dir,'service.json');fs.writeFileSync(record,JSON.stringify({pid:process.pid,identity:'not-this-process'}));
  assert.equal(readService(record).running,false);
});

test('profile upgrade retains tunnel identity and never accepts literal credential values',()=>{
  const original={control_plane:{tunnel_id:'fixture-tunnel',api_key:'env:FIXTURE_KEY'},mcp:{commands:[{command:'old',channel:'main'}]}};
  const next=gatewayProfile(original,'/checkout path/tools/mcp/chat-gateway.mjs');
  assert.deepEqual(next.control_plane,original.control_plane);assert.equal(original.mcp.commands[0].command,'old');
  assert(next.mcp.commands[0].command.includes('checkout path'));
  assert.throws(()=>gatewayProfile({control_plane:{tunnel_id:'fixture',api_key:'literal-secret'}},'/gateway'),/reference/);
});

test('procedural arrival cannot be declared outside its wall',t=>{
  const dir=fixture(t),brief=JSON.parse(fs.readFileSync(path.join(root,'tools/assets/procedural-room.example.json')));
  brief.openings[0].centerX=100;const file=path.join(dir,'room.json');fs.writeFileSync(file,JSON.stringify(brief));
  const r=spawnSync('python3',['tools/assets/procedural-room.py','validate',file,'--out',path.join(dir,'unused')],{cwd:root,encoding:'utf8'});
  assert.notEqual(r.status,0);assert.ok(/strictly within/.test(r.stderr),r.stderr);
});

test('texture budgets use dimensions from the validator resource report',async t=>{
  const dir=fixture(t),file=path.join(dir,'textured.glb'),doc=new Document(),buffer=doc.createBuffer();
  const position=doc.createAccessor().setType('VEC3').setArray(new Float32Array([0,0,0,1,0,0,0,1,0])).setBuffer(buffer);
  const uv=doc.createAccessor().setType('VEC2').setArray(new Float32Array([0,0,1,0,0,1])).setBuffer(buffer);
  const image=await sharp({create:{width:8,height:8,channels:4,background:'#fff'}}).png().toBuffer();
  const material=doc.createMaterial().setBaseColorTexture(doc.createTexture().setImage(image).setMimeType('image/png'));
  const primitive=doc.createPrimitive().setAttribute('POSITION',position).setAttribute('TEXCOORD_0',uv).setMaterial(material);
  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(primitive)));
  await new NodeIO().write(file,doc);
  const normal=await validateAsset(file);assert(normal.ok,JSON.stringify(normal.report.issues));
  const small=await validateAsset(file,{maxTextureDimension:4});assert(!small.ok);assert(small.budgetErrors.includes('Texture dimensions exceed budget'));
});




import {doctorWithCatalog} from '../../tools/mcp/doctor-catalog.mjs';

test('caller catalog reaches doctor and the checkout SDK resolves', async () => {
  const before = Date.now();
  const body = await doctorWithCatalog(root, {hostToolNames: ['apex_tools__apex_status'], full: true});
  const inspectedAt = Date.parse(body.catalogInspectedAt);
  assert(inspectedAt >= before && inspectedAt <= Date.now());
  assert.equal(body.catalogCapturedAt, undefined, 'the caller supplied no capture time');
  assert.equal(body.out.checks.find(c => c.id === 'session.catalog').status, 'pass');
  assert.equal(body.out.checks.find(c => c.id === 'runtime.dependencies').status, 'pass');
});
test('catalog input cannot select files, commands, or roots', async () => {
  for (const args of [{hostToolNames: '../secret'}, {hostToolNames: ['../secret']},
    {hostToolNames: Array(2001).fill('tool')}, {hostToolNames: [], root: '/tmp'},
    {hostToolNames: [], command: 'install'}, {hostToolNames: [], full: 'true'}]) {
    await assert.rejects(doctorWithCatalog(root, args));
  }
});
test('gateway advertises host input, preserves ordinary doctor, and dispatches supplied input', async () => {
  let calls = 0;
  const gateway = await createGateway({connect: async () => ({
    listTools: async () => ({tools: [{name: 'apex_doctor', inputSchema: {type: 'object', properties: {full: {type: 'boolean'}}}}]}),
    callTool: async () => {calls++; return {content: [{type: 'text', text: 'upstream'}]};}, close: async () => {}
  })});
  try {
    assert.equal((await gateway.catalog()).get('apex_tools__apex_doctor').tool.inputSchema.properties.hostToolNames.maxItems, 2000);
    await gateway.call({name: 'apex_tools__apex_doctor', arguments: {}});
    const response = await gateway.call({name: 'apex_tools__apex_doctor', arguments: {hostToolNames: ['apex_tools__apex_status']}});
    assert.equal(calls, 1);
    assert.equal(response.structuredContent.out.checks.find(c => c.id === 'session.catalog').status, 'pass');
  } finally {await gateway.close();}
});

test('VM eval and rejected preflight do not create browser ownership; runtime errors keep it',async()=>{
  let response={content:[]};
  const gateway=await createGateway({connect:async name=>({
    listTools:async()=>({tools:[{name:name==='apex-tools'?'apex_eval':'probe',description:'Browser probe',inputSchema:{type:'object'}}]}),
    callTool:async()=>{if(response instanceof Error)throw response;return response;},close:async()=>{}
  })});
  const evalCall=arguments_=>gateway.call({name:'apex_tools__apex_eval',arguments:arguments_});
  const chrome=()=>gateway.call({name:'chrome_devtools__probe'});
  const release=()=>gateway.call({name:RELEASE});
  try {
    await evalCall({vm:true});assert(!(await chrome()).isError,'VM must not claim ownership');
    assert(!(await evalCall({vm:true})).isError,'VM must also work under an existing Chrome owner');
    assert((await evalCall({})).isError,'real browser eval remains blocked by Chrome');
    await release();
    for(const error of ['bad_args','local_only']) {
      response={isError:true,content:[{type:'text',text:JSON.stringify({error})}]};
      await evalCall({});response={content:[]};
      assert(!(await chrome()).isError,error+' must not claim ownership');await release();
    }
    await evalCall({});
    response={isError:true,structuredContent:{error:'bad_args'},content:[]};await evalCall({});
    response={content:[]};assert((await chrome()).isError,'a rejected call must preserve its pre-existing owner');await release();
    response={isError:true,structuredContent:{error:'bad_args'},content:[]};await evalCall({});
    response={content:[]};assert(!(await chrome()).isError,'structured preflight refusal must not claim ownership');await release();
    response=new Error('transport lost after possible launch');await assert.rejects(evalCall({}),/transport lost/);
    assert((await chrome()).isError,'transport failures must retain ownership');await release();
    response={isError:true,content:[{type:'text',text:'runtime failure after launch'}]};await evalCall({});
    response={content:[]};assert((await chrome()).isError,'runtime failure must retain ownership');await release();
  } finally {await gateway.close();}
});

test('VM eval supports the advertised __apex expression and existing a/g bindings',()=>{
  const r=spawnSync(process.execPath,['tools/shot/apex-eval.mjs','bahrain','({same:a===__apex,track:__apex.info().track,handle:typeof g.close})','--vm','--raw'],{cwd:root,encoding:'utf8',timeout:20000});
  assert.equal(r.status,0,r.stderr);assert.deepEqual(JSON.parse(r.stdout),{same:true,track:'bahrain',handle:'function'});
});

// The expr compiles in the GAME context (vm.runInContext on g.ctx), not apex-eval's own realm.
// Pinned both ways: what that removes, and what it does not (game-vm.cjs builds its globals from host
// objects and `g` is the host handle on purpose), so nobody reads --vm as a security boundary.
test('VM eval compiles the expr in the game realm and returns JSON; it is not a security boundary',()=>{
  const expr=`(async()=>{let dyn;try{await import('node:fs');dyn='loaded'}catch(e){dyn='refused'}
    return {process:typeof process,require:typeof require,module:typeof module,slot:typeof globalThis.__apexEvalHandle,
      sameFn:a.info.constructor===Function,dyn,track:__apex.info().track,
      hostViaGameGlobal:performance.now.constructor('return typeof process')(),hostViaHandle:typeof g.close.constructor('return process')()}})()`;
  const r=spawnSync(process.execPath,['tools/shot/apex-eval.mjs','bahrain',expr.replace(/\n\s*/g,''),'--vm','--raw'],{cwd:root,encoding:'utf8',timeout:20000});
  assert.equal(r.status,0,r.stderr);
  assert.deepEqual(JSON.parse(r.stdout),{process:'undefined',require:'undefined',module:'undefined',slot:'undefined',sameFn:true,dyn:'refused',track:'bahrain',
    hostViaGameGlobal:'object',hostViaHandle:'object'});
});

function evidenceCompare(resolveEvidence) {
  const toolResult = (body, options) => ({...mcpBody(body), ...(options?.isError && {isError: true})});
  const refuse = (error, message, fix) => toolResult({ok: false, error, message, fix}, {isError: true});
  return createEvidenceCompare({resolveEvidence, toolResult, refuse});
}

const comparisonJob = 'capture_set-abc-123-012345abcdef';
const comparisonVersion = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const comparisonRef = (bytes, cellId) => ({jobId: comparisonJob, role: 'capture', version: comparisonVersion(bytes), cellId});
const pngEvidence = (bytes, observed) => ({bytes, observed, mimeType: 'image/png', file: '/private/fixture-path/image.png'});
const solidPng = (width = 12, height = 5) => sharp({create: {width, height, channels: 3, background: '#b03110'}}).png().toBuffer();

test('evidence compare validates both pinned references before resolving either', async () => {
  let calls = 0;
  const compare = evidenceCompare(() => calls++);
  const ref = comparisonRef(await solidPng(), 'race');
  for (const args of [
    {before: ref, after: {...ref, file: '/private/source.png'}},
    {before: ref, after: {...ref, uri: 'file:///private/source.png'}},
    {before: ref, after: {...ref, version: undefined}},
    {before: ref, after: {...ref, version: `${ref.version}\n`}},
    {before: ref, after: {...ref, jobId: '../private/source.png'}},
    {before: ref, after: {...ref, cellId: '../private/source.png'}},
    {before: ref, after: {...ref, role: 'report'}},
    {before: ref, after: {...ref, role: 'shot'}},
    {before: ref, after: ref, heatmap: 'true'},
    {before: ref, after: ref, path: '/private/source.png'},
  ]) {
    const result = await compare(args);
    const expected = {ok:false, error:'bad_args', message:'Invalid evidence comparison arguments.',
      fix:'Pass before and after PNG job evidence with exact versions.'};
    assert.deepEqual(result.structuredContent, expected);
    assert.equal(result.isError, true);
    assert.deepEqual(result.content, [{type:'text', text: JSON.stringify(expected)}]);
  }
  assert.equal(calls, 0);
});

test('evidence compare returns zero for an identical legacy PNG and reports unknown provenance', async () => {
  const bytes = await solidPng();
  const original = Buffer.from(bytes);
  const ref = {jobId: 'hud_shot-abc-123-012345abcdef', role: 'shot', version: comparisonVersion(bytes)};
  const compare = evidenceCompare(() => pngEvidence(bytes));
  const result = await compare({before: ref, after: ref});
  assert.deepEqual(result.structuredContent, {
    ok: true, width: 12, height: 5,
    provenance: {status: 'unknown', compared: [], unverified: ['rendering', 'backend', 'gpu']},
    pixels: {changed: 0, total: 60, fraction: 0, format: 'rgba8-srgb'}, heatmap: null,
  });
  assert.deepEqual(result.content, [{type:'text', text: JSON.stringify(result.structuredContent)}]);
  assert.deepEqual(bytes, original);
});

test('evidence compare counts a single changed alpha channel and retains it in the downscaled heatmap', async () => {
  const width = 800, height = 4, channels = 4;
  const pixels = Buffer.alloc(width * height * channels, 255);
  const encode = () => sharp(pixels, {raw: {width, height, channels}}).png().toBuffer();
  const before = await encode();
  pixels[pixels.length - 1] = 254;
  const after = await encode();
  const calls = [];
  const compare = evidenceCompare((jobId, role, cellId) => {
    calls.push({jobId, role, cellId});
    return pngEvidence(cellId === 'baseline' ? before : after, {rendering: 'dom', screen: 'title'});
  });
  const sources = {before: comparisonRef(before, 'baseline'), after: comparisonRef(after, 'candidate')};
  const result = await compare({...sources, heatmap: true});
  assert.deepEqual(calls, [sources.before, sources.after].map(({jobId, role, cellId}) => ({jobId, role, cellId})));
  assert.deepEqual(result.structuredContent.provenance, {status: 'compatible', compared: ['rendering', 'screen'], unverified: []});
  assert.deepEqual(result.structuredContent.pixels, {changed: 1, total: 3200, fraction: 1 / 3200, format: 'rgba8-srgb'});
  const image = result.content.at(-1);
  assert.equal(image.type, 'image');
  assert.equal(image.mimeType, 'image/png');
  const map = result.structuredContent.heatmap;
  assert.equal(map.status, 'ready');
  assert.deepEqual([map.width, map.height], [640, 3]);
  const {data, info} = await sharp(Buffer.from(image.data, 'base64')).toColourspace('b-w').raw().toBuffer({resolveWithObject: true});
  assert.deepEqual([info.width, info.height, info.channels], [640, 3, 1]);
  assert.equal(data.at(-1), 255);
  assert.equal(data.filter(Boolean).length, 1);
});

test('evidence compare refuses unequal dimensions and known capture condition differences', async () => {
  const before = await solidPng();
  const after = await solidPng(12, 6);
  const ref = comparisonRef(before, 'baseline');
  const compareDimensions = evidenceCompare((_jobId, _role, cellId) => pngEvidence(cellId === ref.cellId ? before : after));
  const dimensions = await compareDimensions({before: ref, after: comparisonRef(after, 'candidate')});
  assert.equal(dimensions.structuredContent.error, 'evidence_compare_incompatible');
  assert.equal(dimensions.structuredContent.reason, 'dimensions');
  assert.deepEqual(dimensions.structuredContent.dimensions, {before: {width: 12, height: 5}, after: {width: 12, height: 6}});
  const compareObserved = evidenceCompare((_jobId, _role, cellId) => pngEvidence(before, {
    rendering: 'race', track: 'bahrain', fraction: 0.2, raceCamera: 'helmet', backend: 'webgl2', gpu: 'SwiftShader',
    visor: cellId === ref.cellId ? 'clear' : 'off', visorPortDisplayed: cellId === ref.cellId,
  }));
  const incompatible = await compareObserved({before: ref, after: comparisonRef(before, 'candidate'), heatmap: true});
  assert.equal(incompatible.structuredContent.error, 'evidence_compare_incompatible');
  assert.equal(incompatible.structuredContent.reason, 'provenance');
  assert.deepEqual(incompatible.structuredContent.provenance, {status: 'incompatible', mismatches: ['visor', 'visorPortDisplayed']});
  assert.equal(incompatible.content.length, 1);
});

test('evidence compare checks both components of observed garage camera pan', async () => {
  const bytes = await solidPng();
  const before = comparisonRef(bytes, 'baseline'), after = comparisonRef(bytes, 'candidate');
  const pose = {active: true, az: 1.2, el: 0.3, effectiveDistance: 7, pan: [2, -1]};
  let candidatePose = pose;
  const compare = evidenceCompare((_jobId, _role, cellId) => pngEvidence(bytes, {
    rendering: 'garage', team: 'ferrari', backend: 'webgl2', gpu: 'SwiftShader',
    cameraPose: cellId === before.cellId ? pose : candidatePose,
  }));
  for (const pan of [[3, -1], [2, 0]]) {
    candidatePose = {...pose, pan};
    const different = await compare({before, after});
    assert.equal(different.structuredContent.error, 'evidence_compare_incompatible');
    assert.deepEqual(different.structuredContent.provenance, {status: 'incompatible', mismatches: ['cameraPose.pan']});
  }
  for (const pan of [pose.pan, [2 + 0.0000005, -1 - 0.0000005]]) {
    candidatePose = {...pose, pan};
    const same = await compare({before, after});
    assert.equal(same.structuredContent.provenance.status, 'compatible');
    assert.equal(same.structuredContent.provenance.compared.filter(field => field === 'cameraPose.pan').length, 1);
  }
  for (const pan of [undefined, null, [2], [2, 0, -1, 0], [2, Infinity], ['2', -1]]) {
    candidatePose = {...pose, pan};
    const unknown = await compare({before, after});
    assert.equal(unknown.structuredContent.provenance.status, 'unknown');
    assert.deepEqual(unknown.structuredContent.provenance.unverified, ['cameraPose.pan']);
  }
  candidatePose = {...pose, active: false, pan: [3, 0]};
  const inactive = await compare({before, after});
  assert.equal(inactive.structuredContent.provenance.status, 'unknown');
  assert.deepEqual(inactive.structuredContent.provenance.unverified,
    ['cameraPose.az', 'cameraPose.el', 'cameraPose.effectiveDistance', 'cameraPose.pan']);
});

test('evidence compare checks live garage world offsets and leaves mixed pan representations unknown', async () => {
  const bytes = await solidPng();
  const before = comparisonRef(bytes, 'baseline'), after = comparisonRef(bytes, 'candidate');
  // garageCam() publishes the measured world-space X/Y/Z pan in the capture sidecar.
  const pose = {active: true, az: 1.2, el: 0.3, effectiveDistance: 7, pan: [2, 0, -1]};
  let candidatePan = [2, 0, -1];
  const compare = evidenceCompare((_jobId, _role, cellId) => pngEvidence(bytes, {
    rendering: 'garage', team: 'ferrari', backend: 'webgl2', gpu: 'SwiftShader',
    cameraPose: cellId === before.cellId ? pose : {...pose, pan: candidatePan},
  }));
  const same = await compare({before, after});
  assert.equal(same.structuredContent.provenance.status, 'compatible');
  for (const pan of [[3, 0, -1], [2, 1, -1], [2, 0, -2]]) {
    candidatePan = pan;
    const different = await compare({before, after});
    assert.deepEqual(different.structuredContent.provenance, {status: 'incompatible', mismatches: ['cameraPose.pan']});
  }
  for (const pan of [[2, -1], [2, NaN, -1], [2, undefined, -1]]) {
    candidatePan = pan;
    const unknown = await compare({before, after});
    assert.equal(unknown.structuredContent.provenance.status, 'unknown');
    assert.deepEqual(unknown.structuredContent.provenance.unverified, ['cameraPose.pan']);
  }
});

test('evidence compare requires matching observed race seeds and keeps legacy seed evidence unknown', async () => {
  const bytes = await solidPng();
  const before = comparisonRef(bytes, 'baseline'), after = comparisonRef(bytes, 'candidate');
  const observed = {rendering: 'race', track: 'bahrain', fraction: 0.2, raceCamera: 'helmet', visor: 'clear',
    visorPortDisplayed: true, backend: 'webgl2', gpu: 'SwiftShader'};
  let candidateSeed = 31;
  const compare = evidenceCompare((_jobId, _role, cellId) => pngEvidence(bytes, {
    ...observed, seed: cellId === before.cellId ? 31 : candidateSeed,
  }));
  const same = await compare({before, after});
  assert.equal(same.structuredContent.provenance.status, 'compatible');
  assert.deepEqual(same.structuredContent.provenance.compared, [...Object.keys(observed), 'seed']);
  candidateSeed = 17;
  const different = await compare({before, after});
  assert.deepEqual(different.structuredContent.provenance, {status: 'incompatible', mismatches: ['seed']});
  candidateSeed = undefined;
  const legacy = await compare({before, after});
  assert.equal(legacy.structuredContent.provenance.status, 'unknown');
  assert.deepEqual(legacy.structuredContent.provenance.unverified, ['seed']);
});

test('evidence compare stops on a stale pin, an oversized PNG or a cancelled request', async () => {
  const bytes = await solidPng();
  const before = comparisonRef(bytes, 'baseline');
  const after = comparisonRef(bytes, 'candidate');
  let calls = 0;
  const compare = evidenceCompare(() => { calls++; return pngEvidence(bytes); });
  const stale = await compare({before: {...before, version: `sha256:${'f'.repeat(64)}`}, after});
  assert.equal(stale.structuredContent.error, 'job_evidence_changed');
  assert.equal(stale.structuredContent.side, 'before');
  assert.equal(calls, 1);
  const huge = await solidPng(9000, 1);
  const oversized = await evidenceCompare(() => pngEvidence(huge))({before: comparisonRef(huge, 'baseline'), after});
  assert.equal(oversized.structuredContent.error, 'evidence_compare_limit');

  const controller = new AbortController();
  controller.abort();
  const cancelled = await compare({before, after}, {signal: controller.signal});
  assert.equal(cancelled.structuredContent.error, 'cancelled');
  assert.equal(calls, 1);
  const unavailable = await evidenceCompare(() => { throw new Error('/private/fixture-path/image.png'); })({before, after});
  const expected = {ok:false, error:'evidence_compare_failed',
    message:'The job evidence resolver could not complete the comparison.', side:'before'};
  assert.deepEqual(unavailable.structuredContent, expected);
  assert.deepEqual(unavailable.content, [{type:'text', text: JSON.stringify(expected)}]);
});

test('gltf-check names a missing input instead of a raw ENOENT (#11507 m3)',async()=>{
  await assert.rejects(gltfCheckMain(['missing.glb','--out','artifacts/x.json']),{message:'asset not found: missing.glb'});
  assert.equal(fs.existsSync(path.join(root,'artifacts','x.json')),false);
});

test('chat-mcp-service spawns the gateway with --mcp.stdio-send-initialized-notification (#12847)',()=>{
  // The hosted-gateway handshake fails without it (#12740 row 11, ~20 h to find): pin the argv.
  const gw=path.join(root,'tools/mcp/chat-gateway.mjs');
  assert.deepEqual(gatewayRunArgs('/x/health.url','/x/profile.json'),['run','--health.url-file','/x/health.url','--profile-file','/x/profile.json','--log.level','warn','--mcp.stdio-send-initialized-notification','--mcp.command',`command=${JSON.stringify(process.execPath)} ${JSON.stringify(gw)},channel=main`]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {evalRealRace} from '../helpers/eval-real-race.mjs';
import path from 'node:path';
import {webcrypto} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import sharp from 'sharp';
import {lowerEnvelope, frozen} from '../../design-preview/concept-bodies/envelope-limits.mjs';
import {compare, summarize, main} from '../../plugins/f1-dev-tools/skills/f1-dev-tools/scripts/compare.mjs';
const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '../..');
const {createGame} = require(root + '/tools/lib/game-vm.cjs');
const source = fs.readFileSync(root + '/plugins/f1-dev-tools/skills/f1-dev-tools/scripts/browser.js','utf8');
const plain = value => JSON.parse(JSON.stringify(value));

test('real game API: capture/restore, raw preset inheritance, invalid inputs and failure cleanup', async () => {
  const g = await createGame({track:'monza', carMeshes:false});
  try {
    vm.runInContext(source, g.ctx);
    vm.runInContext('__apex.agentHelp()',g.ctx);
    g.apex.go(); g.apex.jump(0.2,60,0);
    const dev = g.ctx.F1Dev;
    const inspection = dev.inspect();
    assert.equal(inspection.info.track,'monza');
    const diagnostic = dev.diagnose();
    assert.equal(diagnostic.schema,'f1-dev-diagnostic/v1');
    assert.equal(diagnostic.inspection.info.track,'monza');
    assert.ok(diagnostic.manifest && typeof diagnostic.manifest === 'object');
    assert.ok(['visible','hidden',null].includes(diagnostic.page.visibility));
    g.ctx.crypto = webcrypto;
    g.ctx.fetch = async url => ({ ok:true, status:200,
      headers:{get(name){ return name === 'content-type' ? 'application/javascript' : null; }},
      async arrayBuffer(){ return Uint8Array.from([114,101,108,101,97,115,101,45,98,121,116,101]).buffer; } });
    const assets = await dev.checkAssets(['/version.json']);
    assert.equal(assets.schema,'f1-dev-assets/v1');
    assert.equal(assets.results[0].bytes,12);
    assert.equal(assets.results[0].sha256,'eee72d707e993fd13d8d85ac1d29e252be7b283f561fce296eed019a1ed4c9cd');
    const storageReport = await dev.storageReport();
    assert.equal(storageReport.schema,'f1-dev-storage/v1');
    assert.ok(Array.isArray(storageReport.localStorage));
    const originalDiag=g.apex.diag,originalTimer=g.apex.gpuTimer;
    g.apex.diag=()=>({env:{backend:'webgl2',backendState:{api:'webgl2'},renderScale:0.5},gl:{renderer:'ANGLE (Google, Vulkan SwiftShader Device)'},perf:{tier:4}});
    g.apex.gpuTimer=()=>({software:false});
    assert.equal(dev.inspect().renderer.software,true,'device identifies SwiftShader even if backend software flag is false');
    g.apex.diag=originalDiag;g.apex.gpuTimer=originalTimer;
    const scene = plain(dev.capture());
    const baseline = JSON.stringify(g.apex.repro());
    const savedBeforeInvalid = vm.runInContext('JSON.stringify(CamTune.exportPack()) + localStorage.getItem("apex26.camTune")',g.ctx);
    for (const corrupt of [
      b => { b.cars[0].x = null; }, b => { delete b.cars[0].speed; },
      b => { b.cars[0].prog = '12'; }, b => { b.cars.push({...b.cars[0]}); },
      b => { b.cars.forEach(c => {c.me=false;}); }, b => { b.cars.find(c=>c.me).team='wrong'; },
      b => { b.cam.mode='missing'; }, b => { b.cam.tune.height=1e8; },
      b => { b.cam.tune.unknown=1; },
    ]) {
      const malformed=structuredClone(scene);corrupt(malformed.repro);
      await assert.rejects(dev.restore(JSON.parse(JSON.stringify(malformed))),/Invalid scene/);
      assert.equal(JSON.stringify(g.apex.repro()),baseline,'invalid JSON must not partly apply a scene');
      assert.equal(vm.runInContext('JSON.stringify(CamTune.exportPack()) + localStorage.getItem("apex26.camTune")',g.ctx),savedBeforeInvalid);
    }
    g.apex.jump(0.5,10,1);
    const restored = await dev.restore(scene);
    assert.equal(restored.result.restored,true);
    assert.equal(restored.result.skipped,0);
    assert.equal(dev.capture().repro.cars.find(c=>c.me).s,scene.repro.cars.find(c=>c.me).s);
    const wrong = structuredClone(scene); wrong.repro.teamIdx = 100000;
    await assert.rejects(dev.restore(wrong),/Team\/halo differ/);
    g.apex.view("chase"); // leave the helper-owned static scene before previewing a driving rig
    vm.runInContext('CamTune.setGlobal("height", 0.4); CamTune.set("chase","dist",2); CamTune.comfortSet("bob",0.5)',g.ctx);
    const saved = vm.runInContext('JSON.stringify(CamTune.exportPack())',g.ctx);
    const storage = vm.runInContext('localStorage.getItem("apex26.camTune")',g.ctx);
    const mode = g.apex.camera().mode;
    const preview = dev.previewPreset('chase',{height:0.6,fov:-4});
    assert.equal(preview.preset.modes.chase.height,0.6);
    assert.ok(preview.preview.eye.every(Number.isFinite));
    assert.equal(vm.runInContext('JSON.stringify(CamTune.exportPack())',g.ctx),saved);
    assert.equal(vm.runInContext('localStorage.getItem("apex26.camTune")',g.ctx),storage);
    assert.equal(g.apex.camera().mode,mode);
    assert.equal(g.apex.viewState().dbgCamActive,false);
    assert.throws(()=>dev.previewPreset('chase',{height:1e8}),/Invalid tuner value/);
    assert.equal(vm.runInContext('JSON.stringify(CamTune.exportPack())',g.ctx),saved);
    assert.throws(()=>dev.previewPreset('missing',{height:0}),/Unknown camera/);
    g.apex.view({eye:[10,20,30],target:[0,0,0],fov:60});
    assert.throws(()=>dev.previewPreset('chase',{height:0.7}),/Exit sky\/free\/debug/);
    assert.equal(g.apex.camState().debug,true);
    g.apex.view('chase');
    await assert.rejects(dev.replayCheck([{seek:20}]),/Start Data Hub WATCH/);
    await assert.rejects(dev.trace({frames:1}),/frames/);
    // Throw inside the real preview solver call and prove finally restores the entire raw pack.
    vm.runInContext('globalThis.originalPreview = __apex.previewCam; __apex.previewCam = () => { throw new Error("forced preview failure") }',g.ctx);
    assert.throws(()=>dev.previewPreset('chase',{height:0.7}),/forced preview failure/);
    assert.equal(vm.runInContext('JSON.stringify(CamTune.exportPack())',g.ctx),saved);
    vm.runInContext('__apex.previewCam = originalPreview',g.ctx);
  } finally {g.close();}
});

// #11748 R2: a teammate record on the player's index must not move the player; a null record must not throw.
test('repro(obj) skips null records and never writes a rival record onto the player', async () => {
  const g = await createGame({track:'monza', carMeshes:false});
  try {
    g.apex.go(); g.apex.jump(0.2,60,0);
    const blob = g.apex.repro();
    const pi = g.G.cars.findIndex(c => c.isPlayer);
    const before = JSON.stringify(blob.cars[pi]);
    assert.ok(g.G.player.team, 'the player has a team');
    const rival = {i: pi, me: false, team: g.G.player.team.id, s: 123.4, x: 2.5, prog: 9999, speed: 77};
    const out = g.apex.repro({...blob, cars: [...blob.cars, rival, null]});
    assert.equal(out.restored, true);
    assert.equal(out.skipped, 2, 'the rival-on-player record and the null record are skipped');
    assert.equal(JSON.stringify(g.apex.repro().cars[pi]), before, 'player unchanged');
    assert.doesNotThrow(() => g.apex.repro({...blob, cars: [null]}));
  } finally {g.close();}
});


test('scene restore keeps absent and seeded camera preferences and sparse inheritance on success and failure', async () => {
  for (const seeded of [false, true]) {
    const g = await createGame({track:'monza', carMeshes:false});
    try {
      vm.runInContext(source, g.ctx);
      g.apex.go(); g.apex.jump(0.2,60,0);
      vm.runInContext('CamTune.setGlobal("height",0.4); CamTune.set("chase","dist",2); CamTune.comfortSet("bob",0.5)',g.ctx);
      if (seeded) vm.runInContext('CamTune.persist(); __apex.camera("cockpit")',g.ctx);
      const dev = g.ctx.F1Dev, scene = plain(dev.capture());
      // Restore a different scene mode without changing the player's current camera.
      scene.repro.cam.mode = seeded ? 'chase' : 'cockpit';
      const storage = () => vm.runInContext('JSON.stringify(Object.fromEntries(Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).sort().map(k=>[k,localStorage.getItem(k)])))',g.ctx);
      const raw = () => vm.runInContext('JSON.stringify(CamTune.exportPack())',g.ctx);
      const beforeStorage = storage(), beforeRaw = raw(), mode = g.apex.camera().mode;
      const restored = await dev.restore(scene);
      assert.equal(restored.result.restored,true);
      assert.equal(restored.cameraOverride,'static-scene');
      assert.equal(g.apex.camera().mode,mode);
      assert.equal(raw(),beforeRaw,'resolved scene knobs must not materialize into raw per-mode overrides');
      assert.equal(storage(),beforeStorage,'including missing keys and seeded camera mode');
      assert.deepEqual(plain(g.apex.camState().eye),scene.inspection.frame.eye);
      assert.deepEqual(plain(g.apex.camState().tgt),scene.inspection.frame.tgt);
      g.apex.view('chase');
      vm.runInContext('CamTune.setGlobal("height",0.7)',g.ctx);
      assert.equal(g.apex.camTune('chase').height,0.7,'the scene must not replace global inheritance with a fixed mode value');
      const rawBeforeFailure = raw(), original = g.apex.repro;
      g.apex.repro = function(value) { if (value) throw new Error('placement failed'); return original.call(this); };
      await assert.rejects(dev.restore(scene),/placement failed/);
      assert.equal(raw(),rawBeforeFailure);
      assert.equal(storage(),beforeStorage);
      assert.equal(g.apex.camera().mode,mode);
      g.apex.repro = original;
      for (const corrupt of [
        s => { delete s.inspection.frame; }, s => { delete s.inspection; },
        s => { s.inspection.frame.eye[0] = null; }, s => { s.inspection.frame.tgt = [0,1]; },
        s => { s.inspection.frame.fov = Infinity; }, s => { s.inspection.frame.lens = {far:-1}; },
      ]) {
        const malformed = structuredClone(scene); corrupt(malformed);
        await assert.rejects(dev.restore(malformed),/Invalid scene/);
        assert.equal(storage(),beforeStorage);
        assert.equal(raw(),rawBeforeFailure);
      }
    } finally { g.close(); }
  }
});

test('production WATCH API: batch validation is atomic and timeout restores replay state', async()=>{
  const g=await createGame({track:'baku',carMeshes:false});
  try {
    vm.runInContext(source,g.ctx);
    evalRealRace(g.ctx);
    const fixture=JSON.parse(fs.readFileSync(root+'/tests/fixtures/openf1-baku-2026-race.json','utf8'));
    g.ctx.fixture=fixture;
    vm.runInContext(`{
      const script=DataRealRaceScript.build(fixture,name=>Teams.LIST.find(t=>t.name===name)||null,Tracks.LIST);
      const line=(p,v,x)=>{const t=[],prog=[],xs=[];for(let tt=-5;tt<=120;tt+=0.5){t.push(tt);prog.push(tt<0?p:p+v*tt);xs.push(x);}return {t,prog,x:xs};};
      RealRace.launch(script,{seat:'LEC',watch:true,camera:'chase',traces:{frame:'track',cars:{63:line(-14,50,0),16:line(-22,48,1)}},startLap:1});
    }`,g.ctx);
    await g.settle(()=>g.G.state==='count',8000);g.step(2);g.apex.go();
    const r=vm.runInContext('RealRace.replay()',g.ctx), initial=plain(r.status());
    await assert.rejects(g.ctx.F1Dev.replayCheck([{seek:20},{follow:'NO_SUCH_DRIVER'}]),/Invalid replay action/);
    assert.equal(r.status().T,initial.T);
    const beforeUnsafe=JSON.stringify(r.status());
    await assert.rejects(g.ctx.F1Dev.replayCheck([{pause:true},{seek:initial.duration-0.5},{pause:false}],{frames:2,timeoutMs:100}),/budget could reach the finish/);
    assert.equal(JSON.stringify(r.status()),beforeUnsafe,'whole unsafe batch rejected before pause or seek');
    assert.equal(g.G.state,'race');
    const unavailable=r.describe().drivers.find(d=>d.code!==initial.follow);
    const unavailableCar=g.G.cars.find(c=>c.code===unavailable.code);
    unavailableCar.retired=true;
    assert.equal(r.describe().drivers.find(d=>d.code===unavailable.code).available,false);
    await assert.rejects(g.ctx.F1Dev.replayCheck([{follow:unavailable.code}],{frames:2,timeoutMs:100}),/driver is unavailable/);
    assert.equal(r.status().follow,initial.follow);
    // The production seek re-poses cars; use its live availability after cleanup.
    const other=r.describe().drivers.find(d=>d.code!==initial.follow && d.available);
    assert.ok(other);
    const nativeFollow=r.follow;
    r.follow=()=>null;
    try {
      await assert.rejects(g.ctx.F1Dev.replayCheck([{follow:other.code}],{frames:2,timeoutMs:100}),/follow did not select/);
    } finally {r.follow=nativeFollow;}
    // Deliberately provide NO render frames. The tool must reject this VM as motion evidence.
    const hostTimers=new Set();
    g.ctx.setTimeout=(fn,ms,...args)=>{const timer=setTimeout(()=>{hostTimers.delete(timer);fn(...args);},ms);hostTimers.add(timer);return timer;};
    g.ctx.clearTimeout=timer=>{hostTimers.delete(timer);clearTimeout(timer);};
    g.ctx.requestAnimationFrame=()=>1;g.ctx.cancelAnimationFrame=()=>{};
    try {
      await assert.rejects(g.ctx.F1Dev.replayCheck([{seek:20}],{frames:2,timeoutMs:100}),/Trace timed out/);
    } finally {for(const timer of hostTimers)clearTimeout(timer);}
    const restored=r.status();
    for(const key of ['T','follow','speed','paused'])assert.equal(restored[key],initial[key],key);
  }finally{g.close();}
});

function trace({track='monza', step=1}={}) {
  return {schema:'f1-dev-trace/v1',label:'test',before:{info:{track},viewport:{width:1280,height:720},camera:{mode:'chase'},renderer:{backend:'three',software:true},reducedMotion:false},
    samples:[0,1,2].map(i=>({wallTime:10+i*16,damping:{renderFrame:i,eye:[i*step,0,0],target:[i,0,1],fov:60}}))};
}
test('comparison detects mismatches, rejects non-rendering and non-finite traces',()=>{
  const same = compare(trace(),trace({step:2}));
  assert.equal(same.comparable,true);assert.equal(same.delta.maxEyeStep,1);
  assert.deepEqual(compare(trace(),trace({track:'baku'})).mismatches,['track']);
  const unknown=trace();unknown.before.renderer={unavailable:'unsupported'};
  assert.equal(compare(unknown,unknown).comparable,false);
  const invalid=trace();invalid.samples[1].damping.eye[0]=NaN;
  assert.throws(()=>summarize(invalid),/invalid camera/);
  const repeated=trace();repeated.samples[1].damping.renderFrame=0;
  assert.throws(()=>summarize(repeated),/advancing render frames/);
  assert.throws(()=>main(['compare','a','b','--out','/workspace/escape.json']),/artifacts/);
});


test('plugin advertises the checkout MCP catalog without owning server startup', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'plugins/f1-dev-tools/plugin.json'), 'utf8'));
  const advertised = manifest.extensions?.['com.openai']?.interface?.capabilities;
  assert.deepEqual(advertised, ['apex-tools', 'playwright-official', 'chrome-devtools', 'js-debugger', 'apex-lsp']);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/, 'plugin manifest carries a semver version');

  const checkout = JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8'));
  assert.deepEqual(Object.keys(checkout.mcpServers).sort(), [...advertised].sort());
  const cursor = JSON.parse(fs.readFileSync(path.join(root, '.cursor/mcp.json'), 'utf8'));
  assert.deepEqual(Object.keys(cursor.mcpServers).sort(), [...advertised].sort());
  const codex = fs.readFileSync(path.join(root, '.codex/config.toml'), 'utf8');
  for (const server of advertised) assert.match(codex, new RegExp(`\\[mcp_servers\\.${server.replace('-', '\\-')}\\]`));

  const readme = fs.readFileSync(path.join(root, 'plugins/f1-dev-tools/README.md'), 'utf8');
  const skill = fs.readFileSync(path.join(root, 'plugins/f1-dev-tools/skills/f1-dev-tools/SKILL.md'), 'utf8');
  for (const server of advertised) {
    assert.match(readme, new RegExp('`' + server + '`'));
    assert.match(skill, new RegExp('`' + server + '`'));
  }
  // Structure, not wording: the docs must point at scripts that exist.
  for (const rel of ['tools/env/ensure-mcp-ready.sh', 'tools/mcp/js-debugger-mcp.sh']) {
    assert.ok(fs.existsSync(path.join(root, rel)), `${rel} exists`);
    assert.ok(readme.includes(rel) || skill.includes(rel), `${rel} is referenced by the plugin docs`);
  }
  assert.match(readme, /serve-http/);
  assert.equal(typeof manifest.extensions['com.openai'].interface.defaultPrompt, 'string');
  assert.ok(manifest.extensions['com.openai'].interface.defaultPrompt.includes('js-debugger'));
});

test('audit: comparison rejects scene identity drift and output aliases', () => {
  for (const [field, a, b] of [['view',{dbgCamActive:true,eye:[1,2,3]},{dbgCamActive:true,eye:[3,2,1]}], ['replay',{T:10,follow:'LEC',speed:1,paused:true},{T:20,follow:'LEC',speed:1,paused:true}]]) {
    const before=trace(),after=trace();before.before[field]=a;after.before[field]=b;
    assert.ok(compare(before,after).mismatches.includes(field));
  }
  const dir=fs.mkdtempSync(path.join(root,'scratch','comparison-alias-'));
  try {
    const real=path.join(dir,'real');fs.mkdirSync(real);fs.symlinkSync(real,path.join(dir,'alias'),'dir');
    const input=path.join(real,'input.json');fs.writeFileSync(input,JSON.stringify(trace()));
    assert.throws(()=>main(['compare',input,input,'--out',path.join(dir,'alias','input.json')]),/differ/);
    assert.equal(JSON.parse(fs.readFileSync(input)).schema,'f1-dev-trace/v1');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('audit: an escaping symlink parent is refused before mkdir creates anything outside the roots', () => {
  // Ported from the retired tools/environment/plugin-sources copy (2026-11-10, W17): the check runs on the
  // existing physical ancestor, so `mkdir -p` never follows the link and builds dirs outside artifacts/ or scratch/.
  const outside=fs.mkdtempSync(path.join(os.tmpdir(),'comparison-outside-'));
  const dir=fs.mkdtempSync(path.join(root,'scratch','comparison-escape-'));
  try {
    fs.symlinkSync(outside,path.join(dir,'out'),'dir');
    const input=path.join(dir,'input.json');fs.writeFileSync(input,JSON.stringify(trace()));
    assert.throws(()=>main(['compare',input,input,'--out',path.join(dir,'out','deep','nested','r.json')]),/escape through a symlink/);
    assert.deepEqual(fs.readdirSync(outside),[],'nothing was created behind the link');
  } finally {fs.rmSync(dir,{recursive:true,force:true});fs.rmSync(outside,{recursive:true,force:true});}
});

test('audit: asset evidence identifies redirects and the final resource', async () => {
  const ctx=vm.createContext({globalThis:null,window:null,URL,AbortController,setTimeout,clearTimeout,performance,crypto:webcrypto,
    location:{href:'http://localhost/'},fetch:async()=>({url:'http://localhost/final.js',redirected:true,ok:true,status:200,headers:{get:()=>null},arrayBuffer:async()=>new Uint8Array([1]).buffer})});
  ctx.globalThis=ctx;ctx.window=ctx;vm.runInContext(source,ctx,{filename:path.join(root,'plugins/f1-dev-tools/skills/f1-dev-tools/scripts/browser.js')});
  const r=await ctx.F1Dev.checkAssets(['/initial.js']);
  assert.equal(r.results[0].url,'http://localhost/final.js');
  assert.equal(r.results[0].requestedUrl,'http://localhost/initial.js');assert.equal(r.results[0].redirected,true);
});

test('audit: checkAssets caps response bodies and diagnose keeps page identity when inspect fails', async () => {
  let cancelled = 0;
  const oversized = {
    url: 'http://localhost/huge.js', redirected: false, ok: true, status: 200,
    // No Content-Length: prove the streamed byte cap, not only the header short-circuit.
    headers: { get() { return null; } },
    body: {
      getReader() {
        return {
          async read() { return { done: false, value: new Uint8Array(2048) }; },
          async cancel() { cancelled++; },
          releaseLock() {},
        };
      },
      async cancel() { cancelled++; },
    },
    arrayBuffer: async () => { throw new Error('must not buffer an oversized body'); },
  };
  const ctx = vm.createContext({
    globalThis: null, window: null, URL, AbortController, setTimeout, clearTimeout, performance, crypto: webcrypto,
    location: { href: 'http://localhost/page' },
    document: { visibilityState: 'visible', readyState: 'interactive', querySelector() { return null; } },
    fetch: async () => oversized,
    __apex: {
      agentHelp() { return { hooks: ['info'] }; },
      info() { throw new Error('boot incomplete'); },
      camera() { return { mode: 'chase', modes: ['chase'] }; },
      cameraState() { return {}; }, camState() { return {}; }, viewState() { return {}; },
      diag() { return { env: {}, gl: {} }; }, gpuTimer() { return {}; },
    },
  });
  ctx.globalThis = ctx; ctx.window = ctx;
  vm.runInContext(source, ctx, { filename: path.join(root, 'plugins/f1-dev-tools/skills/f1-dev-tools/scripts/browser.js') });
  const capped = await ctx.F1Dev.checkAssets(['/huge.js'], { maxBytes: 4096 });
  assert.equal(capped.results[0].error, 'too_big');
  assert.equal(capped.results[0].maxBytes, 4096);
  assert.ok(cancelled >= 1, 'oversized bodies must cancel the stream');
  await assert.rejects(ctx.F1Dev.checkAssets(['/huge.js'], { maxBytes: 100 }), /maxBytes/);

  const diagnostic = ctx.F1Dev.diagnose();
  assert.equal(diagnostic.page.url, 'http://localhost/page');
  assert.equal(diagnostic.inspection.unavailable, 'boot incomplete');
  assert.equal(diagnostic.manifest.hooks[0], 'info');
});

test('audit: restore bounds a hung race() start with timeoutMs', async () => {
  const g = await createGame({ track: 'monza', carMeshes: false });
  let releaseHang;
  try {
    vm.runInContext(source, g.ctx);
    g.apex.go(); g.apex.jump(0.2, 60, 0);
    const scene = plain(g.ctx.F1Dev.capture());
    const hang = new Promise((resolve) => { releaseHang = resolve; });
    g.apex.race = () => hang;
    g.apex.info = () => ({ track: 'spa', state: 'title' });
    // game-vm queues setTimeout and does not auto-fire; flush all so withTimeout can reject.
    // Attach rejection handling before flushTimers so the test runner does not see an unhandledRejection.
    let restoreError = null;
    let restoreOk = false;
    const pending = g.ctx.F1Dev.restore(scene, { timeoutMs: 100 }).then(
      () => { restoreOk = true; },
      (error) => { restoreError = error; },
    );
    for (let i = 0; i < 40 && !restoreOk && !restoreError; i++) {
      g.flushTimers();
      await new Promise((resolve) => setImmediate(resolve));
    }
    await pending;
    assert.equal(restoreError && restoreError.message, 'Scene race() timed out before the grid was ready.');
    assert.equal(restoreOk, false);
  } finally {
    if (releaseHang) releaseHang();
    g.close();
  }
});

test('audit: design lab skips invalid entries, derives counts and retains existing cards on load-more', async () => {
  class Element {
    constructor(){this.children=[];this.listeners={};this.classList={add(){},toggle(){}};this.dataset={};this.hidden=false;}
    append(...children){this.children.push(...children);} replaceChildren(...children){this.children=children;}
    get firstElementChild(){return this.children[0];} setAttribute(){} addEventListener(n,fn){this.listeners[n]=fn;}
    querySelector(){return {focus(){}};} focus(){}
  }
  const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
  get('preview-notice').hidden=true;
  get('collection-link').href='http://localhost/collection/';
  const items=[null,{},...Array.from({length:30},(_,i)=>({title:'Capture '+i,src:'/img/'+i+'.png',lane:'Current PR combinations',geometryOnly:i===0}))];
  const fetched=[];
  const ctx=vm.createContext({URL,Intl,Date,window:{location:{href:'http://localhost/',origin:'http://localhost'}},
    document:{getElementById:get,createElement:()=>new Element(),querySelectorAll:()=>[],addEventListener(){}},
    fetch:async(url,opts)=>{fetched.push({url:String(url),method:(opts&&opts.method)||'GET'});return{ok:true,json:async()=>({items,source:{revision:'123'}})}}});
  vm.runInContext(fs.readFileSync(path.join(root,'sites/design-lab/app.js'),'utf8'),ctx,{filename:path.join(root,'sites/design-lab/app.js')});
  await new Promise(resolve=>setImmediate(resolve));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(get('load-error').hidden,true);assert.equal(get('capture-grid').children.length,24);
  assert.equal(get('source-backend').textContent,'29 native screenshots / 1 CPU previews');
  const first=get('capture-grid').children[0];get('load-more').listeners.click();
  assert.equal(get('capture-grid').children.length,30);assert.equal(get('capture-grid').children[0],first);
  assert.ok(fetched.some(f=>f.url.includes('collection')&&f.method==='HEAD'),'probeSidecars HEADs collection/');
  assert.ok(!fetched.some(f=>f.url.includes('captures.json')&&f.method==='HEAD'),'does not double-HEAD captures.json');
  assert.equal(get('preview-notice').hidden,true,'sidecars present → no preview banner');
  assert.ok(!get('source-note').textContent.includes('123'),'the catalog pin is not the captures.json revision (#13013)');
});

test('audit: design-lab scope labels and intro counts track the loaded captures.json (#13014)', async () => {
  const html=fs.readFileSync(path.join(root,'sites/design-lab/index.html'),'utf8');
  const select=html.match(/<select id="review-scope">([\s\S]*?)<\/select>/)[1];
  const opts=[...select.matchAll(/<option value="([^"]+)" data-label="([^"]+)">([^<]*)<\/option>/g)];
  const stats=[...html.matchAll(/data-scope-count="([^"]+)"/g)].map(m=>m[1]);
  // No literal gallery sizes left in the HTML: every option and intro count is filled at load.
  assert.deepEqual({options:opts.map(m=>m[1]),digits:opts.filter(m=>/\d/.test(m[3])).length,stats:stats.sort()},
    {options:['palettes','native','latest','current','all'],digits:0,stats:['current','latest','native','palettes']});
  const run=async items=>{
    class Element {
      constructor(){this.children=[];this.listeners={};this.classList={add(){},toggle(){}};this.dataset={};this.hidden=false;}
      append(...children){this.children.push(...children);} replaceChildren(...children){this.children=children;}
      get firstElementChild(){return this.children[0];} setAttribute(){} addEventListener(n,fn){this.listeners[n]=fn;}
      querySelector(){return {focus(){}};} focus(){}
    }
    const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
    get('review-scope').options=opts.map(m=>({value:m[1],dataset:{label:m[2].replace('&amp;','&')},textContent:m[3]}));
    const counters=stats.map(scope=>({dataset:{scopeCount:scope},textContent:'—'}));
    const ctx=vm.createContext({URL,Intl,Date,window:{location:{href:'http://localhost/',origin:'http://localhost'}},
      document:{getElementById:get,createElement:()=>new Element(),querySelectorAll:sel=>sel==='[data-scope-count]'?counters:[],addEventListener(){}},
      fetch:async()=>({ok:true,json:async()=>({items,source:{}})})});
    vm.runInContext(fs.readFileSync(path.join(root,'sites/design-lab/app.js'),'utf8'),ctx,{filename:path.join(root,'sites/design-lab/app.js')});
    await new Promise(resolve=>setImmediate(resolve));
    await new Promise(resolve=>setImmediate(resolve));
    return {options:get('review-scope').options.map(o=>o.textContent),counts:Object.fromEntries(counters.map(c=>[c.dataset.scopeCount,c.textContent]))};
  };
  const mk=(n,extra)=>Array.from({length:n},(_,i)=>({title:'C'+i,src:'/c/'+i+'.png',...extra}));
  const a=await run([...mk(3,{lane:'Current PR combinations'}),...mk(2,{lane:'Native CI capture'}),...mk(4,{geometryOnly:true})]);
  assert.deepEqual(a,{options:['Color & finish studies · 3','All native screenshots · 5','Latest native captures · 2','Deploy geometry · 4','Complete collection · 9'],
    counts:{palettes:'3',native:'5',latest:'2',current:'4'}});
  const b=await run([...mk(1,{lane:'Current PR combinations'}),...mk(1,{geometryOnly:true})]);
  assert.deepEqual(b.options,['Color & finish studies · 1','All native screenshots · 1','Latest native captures · 0','Deploy geometry · 1','Complete collection · 2']);
});

test('audit: design-lab deploy catalog is a dated snapshot whose roster and headline match the live bodies (#13013)', async () => {
  const html=fs.readFileSync(path.join(root,'sites/design-lab/index.html'),'utf8');
  const open=html.match(/<section[^>]*id="deploy-review"[^>]*>/)[0],start=html.indexOf(open);
  const block=html.slice(start,html.indexOf('<div class="catalog-categories">',start));
  const attr=name=>(open.match(new RegExp(`${name}="([^"]*)"`))||[])[1]||'';
  const {loadParts}=await import('../../tools/car/parts-sweep.mjs');
  const live=Object.keys(loadParts().Car3D.BODY_STYLES);
  const rows=[...block.matchAll(/data-review-body="([^"]+)"/g)].map(m=>m[1]);
  const missing=attr('data-snapshot-missing-bodies').split(/\s+/).filter(Boolean);
  const sha=attr('data-snapshot-sha'),date=attr('data-snapshot-date');
  const eyebrow=block.match(/<p class="eyebrow">([^<]*)</)[1];
  const headline=block.match(/<h2 id="deploy-title">[^<]*?(\d+) bodies at ([0-9a-f]{7,})/)||[];
  const cap=id=>id[0].toUpperCase()+id.slice(1);
  // m1: dated snapshot, never "current"; m2: rows + documented missing = live roster; m3: headline = rows at the pin.
  assert.deepEqual({
    current:/CURRENT/i.test(eyebrow), dated:eyebrow.includes(`SNAPSHOT ${date}`), shaOk:/^[0-9a-f]{40}$/.test(sha),
    linked:block.includes(`/commit/${sha}"`),
    roster:[...rows,...missing].sort(), dupes:rows.length-new Set(rows).size,
    unnamed:missing.filter(id=>!new RegExp(`\\b${cap(id)}\\b`).test(block)),
    headline:[Number(headline[1]),sha.startsWith(headline[2]||'-')],
    summary:block.includes(`All ${rows.length} body styles at this snapshot`),
  },{current:false,dated:true,shaOk:true,linked:true,roster:[...live].sort(),dupes:0,unnamed:[],headline:[rows.length,true],summary:true});
});

test('audit: design-lab hides the collection link when the sidecar 404s', async () => {
  class Element {
    constructor(){this.children=[];this.listeners={};this.classList={add(){},toggle(){}};this.dataset={};this.hidden=false;this.href='http://localhost/collection/';}
    append(...children){this.children.push(...children);} replaceChildren(...children){this.children=children;}
    get firstElementChild(){return this.children[0];} setAttribute(){} addEventListener(n,fn){this.listeners[n]=fn;}
    querySelector(){return {focus(){}};} focus(){}
  }
  const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
  get('preview-notice').hidden=true;
  get('collection-link').href='http://localhost/collection/';
  const ctx=vm.createContext({URL,Intl,Date,window:{location:{href:'http://localhost/',origin:'http://localhost'}},
    document:{getElementById:get,createElement:()=>new Element(),querySelectorAll:()=>[],addEventListener(){}},
    fetch:async(url)=>{
      const u=String(url);
      if(u.includes('captures.json')) return{ok:false,status:404,json:async()=>({})};
      if(u.includes('collection')) return{ok:false,status:404};
      return{ok:true,json:async()=>({items:[]})};
    }});
  vm.runInContext(fs.readFileSync(path.join(root,'sites/design-lab/app.js'),'utf8'),ctx,{filename:path.join(root,'sites/design-lab/app.js')});
  await new Promise(resolve=>setImmediate(resolve));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(get('collection-link').hidden,true);
  assert.equal(get('preview-notice').hidden,false);
  assert.equal(get('load-error').hidden,false);
});


test('audit: optics stops scheduling when paused and responds to motion preference changes', () => {
  const html=fs.readFileSync(path.join(root,'examples/visor-lab/optics.html'),'utf8');
  const callbacks=new Map(),listeners={},motion={addEventListener:(event,fn)=>listeners[event]=fn};let serial=0;
  const preference={matches:false,addEventListener:(event,fn)=>listeners.media=fn};
  const ctx=vm.createContext({window:{},document:{getElementById:()=>motion},motionPreference:preference,
    requestAnimationFrame:fn=>{callbacks.set(++serial,fn);return serial;},cancelAnimationFrame:id=>callbacks.delete(id),
    Droplets:{tick(){}},reduced:false,sceneLoading:false,image:{},rain:0,storm:false,speed:0});
  const scheduler=html.slice(html.indexOf('let last=0'),html.indexOf("configure({visor:"));
  const controls=html.slice(html.indexOf("const motion=document"),html.indexOf('const controlsButton='));
  vm.runInContext(scheduler+controls,ctx,{filename:path.join(root,'examples/visor-lab/optics.html')});
  assert.equal(callbacks.size,1);ctx.window.animate=false;assert.equal(callbacks.size,0);
  ctx.window.animate=true;assert.equal(callbacks.size,1);listeners.media({matches:true});
  assert.equal(ctx.window.animate,false);assert.equal(callbacks.size,0);assert.equal(motion.checked,false);
  motion.checked=true;listeners.change();listeners.media({matches:true});
  assert.equal(ctx.window.animate,true,'explicit motion override wins over later OS changes');
});

// #11160: a tiny DOM stand-in that records every src/href a visor-lab script assigns.
function visorDom(assigned){
  const els=new Map(),attrs=el=>el._attrs;
  const make=()=>{const el={_attrs:{},style:{setProperty(){}},children:[],dataset:{},hidden:false,disabled:false,textContent:'',value:'',
    setAttribute(k,v){attrs(el)[k]=String(v);if(k==='src'||k==='href')assigned.push(String(v));},getAttribute:k=>attrs(el)[k]??null,
    removeAttribute(k){delete attrs(el)[k];},addEventListener(){},querySelectorAll:()=>[],querySelector:()=>make(),append(...c){el.children.push(...c);pick();},
    replaceChildren(...c){el.children=c;pick();},classList:{toggle(){}},scrollIntoView(){}};
    // A select shows its first option until a matching value is set.
    const pick=()=>{if(!el.children.some(c=>c.value===el.value))el.value=el.children[0]?.value??'';};
    for(const k of ['src','href'])Object.defineProperty(el,k,{get:()=>attrs(el)[k]??'',set:v=>el.setAttribute(k,v)});
    return el;};
  return {els,document:{getElementById:id=>{if(!els.has(id))els.set(id,make());return els.get(id);},createElement:()=>make(),body:make()},
    Image:class{set src(v){assigned.push(String(v));this._s=v;}get src(){return this._s;}decode(){return Promise.resolve();}},
    Option:class{constructor(text,value){this.text=text;this.value=value;}}};
}
const settle=async()=>{for(let i=0;i<6;i++)await new Promise(resolve=>setImmediate(resolve));};

test('#11160 m1: every optics.html src/href exists or is an exporter alias behind the soft fallback', () => {
  const dir=path.join(root,'examples/visor-lab'),html=fs.readFileSync(path.join(dir,'optics.html'),'utf8');
  const exporter=fs.readFileSync(path.join(root,'tools/shot/visor-lab-export.mjs'),'utf8');
  const aliases=new Set([...exporter.matchAll(/\['[^']+','(visor-[a-z-]+\.(?:js|css))'\]/g)].map(m=>m[1]));
  const refs=[...html.matchAll(/\s(?:src|href)="([^"]+)"/g)].map(m=>m[1]);
  assert.ok(refs.length>=7,'tags found');
  const missing=refs.filter(ref=>!fs.existsSync(path.join(dir,ref)));
  assert.deepEqual(missing.filter(ref=>!aliases.has(ref)),[],'a missing file is only an exporter alias');
  // The fallback: with the aliases absent the page names the export command and throws nothing.
  const main=html.slice(html.indexOf("<script>",html.indexOf('visor-droplets.js'))+8,html.lastIndexOf('</script>'));
  const dom=visorDom([]);
  vm.runInContext(main,vm.createContext({document:dom.document,window:{}}),{filename:path.join(dir,'optics.html')});
  assert.ok(dom.els.get('scene-status').textContent.includes('node tools/shot/visor-lab-export.mjs'),'the fallback names the export command');
});

test('#11160 m2: a poisoned shots.json file or thumb is never assigned to src or href', async () => {
  const src=fs.readFileSync(path.join(root,'examples/visor-lab/app.js'),'utf8');
  const run=async file=>{
    const assigned=[],dom=visorDom(assigned),scene='bahrain-day-dry';
    const shots={verdict:'PASS',requestedBackend:'glx',source:{sha:'0'.repeat(40),fingerprint:'0'.repeat(64)},
      scenes:[{id:scene,label:'S',track:'bahrain',tod:'day',weather:'dry',note:''}],captures:[{scene,variant:'off',file,thumb:file}]};
    const ctx=vm.createContext({document:dom.document,Image:dom.Image,matchMedia:()=>({matches:false}),Map,Promise,Error,
      fetch:async()=>({ok:true,json:async()=>shots})});
    vm.runInContext(src,ctx,{filename:path.join(root,'examples/visor-lab/app.js')});await settle();return assigned;
  };
  assert.ok((await run('images/bahrain-day-dry--off.webp')).includes('images/bahrain-day-dry--off.webp'),'control: a clean path is assigned');
  for(const bad of ['https://evil.example/x.webp','../x.webp','images/../../x.webp','javascript:alert(1)']){
    const assigned=await run(bad);
    assert.equal(assigned.some(v=>v.includes(bad)||v.includes('..')),false,`${bad} reached ${JSON.stringify(assigned)}`);
  }
});

test('#11160 m3: zero eligible comparison pairs leave no src and no download href', async () => {
  const src=fs.readFileSync(path.join(root,'examples/visor-lab/comparisons.js'),'utf8');
  const assigned=[],dom=visorDom(assigned),file=c=>'comparison-images/'+c.repeat(64)+'.webp';
  const pair={id:'p',title:'P',width:16,height:9,a:{file:file('a'),label:'A'},b:{file:file('b'),label:'B'},selection:{race:'monza'}};
  const ctx=vm.createContext({document:dom.document,Image:dom.Image,Option:dom.Option,innerWidth:1200,Promise,Error,JSON,Number,Math,Set,String,
    fetch:async()=>({ok:true,json:async()=>({version:1,pairs:[pair]})})});
  vm.runInContext(src,ctx,{filename:path.join(root,'examples/visor-lab/comparisons.js')});await settle();
  assert.equal(dom.els.get('b').getAttribute('src'),file('b'),'the pair was shown first');
  vm.runInContext('pairs=[];refreshFilters();',ctx);await settle();
  for(const id of ['a','b'])assert.equal(dom.els.get(id).getAttribute('src'),null,id+' src cleared');
  for(const id of ['download-a','download-b'])assert.equal(dom.els.get(id).getAttribute('href'),null,id+' href cleared');
  assert.equal(dom.els.get('label-b').textContent,'B');
});

test('audit: M8 capture explicitly selects GLX and closes the browser after navigation failure', async () => {
  const code=fs.readFileSync(path.join(root,'spike/capture-m8.mjs'),'utf8');
  const shot=code.slice(code.indexOf('async function shot('),code.indexOf('const srv ='));
  const preferences=new Map();let closed=0;
  const ctx=vm.createContext({chromium:{launch:async()=>({newPage:async()=>({on(){},addInitScript:async(fn,b)=>fn(b),goto:async()=>{throw Error('navigation failed');}}),close:async()=>{closed++;}})},
    VP:{width:960,height:540},chromePath:()=>undefined,localStorage:{setItem:(k,v)=>preferences.set(k,v),removeItem:k=>preferences.delete(k)}});
  vm.runInContext(shot,ctx,{filename:path.join(root,'spike/capture-m8.mjs')});await assert.rejects(ctx.shot({port:1,backend:'glx',track:'monza'}),/navigation failed/);
  // One pin: GLX preference + browser close + shared chromium-path (no pinned 1194 literal).
  assert.equal(preferences.get('apex26.gfxBackend')==='webgl2' && closed===1
    && /chromium-path\.mjs/.test(code) && /function chromePath\(\) \{ return chromiumPath\(\); \}/.test(code), true);
});

test('audit: fixed-point camera result reports the coordinates used for projection', () => {
  const source=fs.readFileSync(path.join(root,'design-preview/concept-bodies/solve-cam.mjs'),'utf8');
  const result=[];const ctx=vm.createContext({best:[[1,2,3,0,-.5,900,380,250],0],FIX:[321,234],PTS:[[0,0,0,0,0]],proj:()=>[0,0],console:{log:x=>result.push(JSON.parse(x))}});
  vm.runInContext(source.slice(source.indexOf('const [p, e] = best')),ctx,{filename:path.join(root,'design-preview/concept-bodies/solve-cam.mjs')});
  assert.equal(result[0].cx,321);assert.equal(result[0].cy,234);
});


test('audit: envelope enforces the lower current or historical size per dimension', () => {
  assert.deepEqual(lowerEnvelope({'n2.2h': frozen['n2.2h'] + 100, 'n1.9h': 100}), {'n2.2h': frozen['n2.2h'], 'n1.9h': 100});
  const app=fs.readFileSync(path.join(root,'examples/visor-lab/app.js'),'utf8');
  const env=fs.readFileSync(path.join(root,'design-preview/concept-bodies/envelope.mjs'),'utf8');
  const side=fs.readFileSync(path.join(root,'spike/physics/deep-sideworld-run.mjs'),'utf8');
  let missing=false; try { lowerEnvelope({unknown:1}); } catch (error) { missing=/Missing envelope dimension/.test(error.message); }
  // One pin: unknown dim throws + authoring gallery / envelope exit / shared chromium-path contracts.
  assert.equal(missing && /mode:'off'/.test(app) && /function setPreview\(img,c\)/.test(app)
    && /process\.exitCode = 1/.test(env) && /chromiumPath\(\)/.test(side) && !/chromium-1194/.test(side), true);
});

test('audit: concept comparison writes to the supplied confined destination', async () => {
  const dir=fs.mkdtempSync(path.join(root,'scratch','concept-comparison-'));
  try {
    fs.mkdirSync(path.join(dir,'scratch'));const image=await sharp({create:{width:800,height:600,channels:3,background:'red'}}).png().toBuffer();
    fs.writeFileSync(path.join(dir,'scratch/d1d-ref.png'),image);fs.writeFileSync(path.join(dir,'shot.png'),image);
    const out=path.join(dir,'output/cmp.jpg');const run=spawnSync(process.execPath,[path.join(root,'design-preview/concept-bodies/cmp.mjs'),path.join(dir,'shot.png'),'front','',out],{cwd:dir,encoding:'utf8',timeout:10000});
    assert.equal(run.status,0,run.stderr);assert.ok(fs.statSync(out).size>100);
    const overwrite=spawnSync(process.execPath,[path.join(root,'design-preview/concept-bodies/cmp.mjs'),path.join(dir,'shot.png'),'front','',path.join(dir,'shot.png')],{cwd:dir,encoding:'utf8',timeout:10000});
    assert.notEqual(overwrite.status,0);assert.ok(overwrite.stderr.split('\n').some(line=>line.endsWith('Output must differ from source images')), overwrite.stderr);
    assert.deepEqual(fs.readFileSync(path.join(dir,'shot.png')),image);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});


test('audit: side-world file server rejects decoded parent traversal before accessing files', () => {
  const source=fs.readFileSync(path.join(root,'spike/physics/deep-sideworld-run.mjs'),'utf8');
  const route=source.slice(source.indexOf('const server = createServer('),source.indexOf('await new Promise((r) => server.listen'));
  let handler,status=0,reads=0;
  const ctx=vm.createContext({ROOT:root,URL,join:path.join,normalize:path.normalize,extname:path.extname,sep:path.sep,
    createServer:fn=>{handler=fn;return {};},statSync:()=>{reads++;throw Error('must not read');}});
  vm.runInContext(route,ctx,{filename:path.join(root,'spike/physics/deep-sideworld-run.mjs')});
  handler({url:'/%2e%2e%2fAGENTS.md'},{writeHead:n=>{status=n;return {end(){}};},end(){}});
  assert.equal(status,403);assert.equal(reads,0);
});


test('audit: failed M8 shots produce a failing verdict and close the static server', async () => {
  const source=fs.readFileSync(path.join(root,'spike/capture-m8.mjs'),'utf8');
  const main=source.slice(source.indexOf('try {\nfor (const j of jobs)'));
  for(const result of [{blank:true,errors:[]},{blank:false,errors:['render failed']},null]) {
    let closed=0;const process={exitCode:0};
    const ctx=vm.createContext({process,jobs:[{name:'test'}],results:[],OUT:'unused',srv:{port:1,close:async()=>{closed++;}},
      shot:async()=>{if(!result)throw Error('shot failed');return result;},writeFileSync(){},join:path.join,console:{log(){}}});
    await vm.runInContext('(async()=>{'+main+'})()',ctx,{filename:path.join(root,'spike/capture-m8.mjs')});
    assert.equal(process.exitCode,1);assert.equal(closed,1);
  }
});

test('#12861 m2: the Codex host guidance falls back to the local CLI on a hosted 429 or timeout', () => {
  const host = fs.readFileSync(path.join(root, 'plugins/f1-dev-tools/variants/codex/skills/f1-dev-tools/references/host.md'), 'utf8');
  assert.match(host, /On HTTP 429 or a timeout, use `bash tools\/mcp\/apex-tools-mcp\.sh call …` for the rest of the task; no hosted retries\./);
});

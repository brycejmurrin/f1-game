import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { materializeRuntime } from '../../tools/mcp/chrome-devtools-runtime.mjs';
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const INPUT_FRAGMENT = `                    await handle.asLocator().click({
                        count: request.params.dblClick ? 2 : 1,
                    });`;
const CONTEXT_FRAGMENT = `        await page.pptrPage.close({ runBeforeUnload: false });
    }
    get #hasNetworkBlockOrAllowlist()`;
const sha = value => crypto.createHash('sha256').update(value).digest('hex');

function fixture() {
  const root = mkTmpDir("chrome-server-fixes-");
  const source = path.join(root, 'source');
  const input = `const logger=()=>{}; export async function click(request,handle){\n${INPUT_FRAGMENT}\n}\n`;
  const context = `export class McpContext {\n    async closePage(page) {\n${CONTEXT_FRAGMENT} { return false; }\n}\n`;
  fs.mkdirSync(path.join(source, 'build/src/tools'), { recursive: true });
  fs.mkdirSync(path.join(source, 'build/src/bin'), { recursive: true });
  fs.mkdirSync(path.join(source, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: 'chrome-devtools-mcp', version: '1.7.0', type: 'module' }));
  fs.writeFileSync(path.join(source, 'build/src/tools/input.js'), input);
  fs.writeFileSync(path.join(source, 'build/src/McpContext.js'), context);
  fs.writeFileSync(path.join(source, 'build/src/bin/chrome-devtools-mcp.js'), '#!/usr/bin/env node\n');
  return { root, source, cache: path.join(root, 'cache'), guards: { 'build/src/tools/input.js': sha(input), 'build/src/McpContext.js': sha(context) } };
}

test('materialized Chrome server fixes dialog click and selected-page close without mutating source', t => {
  const f = fixture(); t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const bin = materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards });
  const runtime = path.resolve(path.dirname(bin), '../../..');
  const patchedInput = fs.readFileSync(path.join(runtime, 'build/src/tools/input.js'), 'utf8');
  const patchedContext = fs.readFileSync(path.join(runtime, 'build/src/McpContext.js'), 'utf8');
  assert.match(patchedInput, /Promise\.race/);
  assert.match(patchedInput, /pptrPage\.once\('dialog'/);
  assert.match(patchedContext, /await this\.createPagesSnapshot\(\)/);
  assert.match(patchedInput, /completed === 'dialog'[\s\S]*locatorClick\.catch/, 'only a click that opened a new dialog consumes the late locator rejection');
  assert.equal(fs.readFileSync(path.join(f.source, 'build/src/tools/input.js'), 'utf8').includes('Promise.race'), false);
  assert.equal(fs.readFileSync(path.join(f.source, 'build/src/McpContext.js'), 'utf8').includes('createPagesSnapshot'), false);
  assert.ok(fs.lstatSync(path.join(runtime, 'node_modules')).isSymbolicLink());
  for (const file of ['build/src/tools/input.js', 'build/src/McpContext.js']) {
    const checked = spawnSync(process.execPath, ['--check', path.join(runtime, file)], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stderr);
  }
  assert.equal(materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards }), bin, 'validated cache is reused');
  fs.appendFileSync(path.join(runtime, 'build/src/tools/input.js'), '// corrupt cache\n');
  assert.equal(materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards }), bin, 'invalid cache is atomically rebuilt');
  assert.doesNotMatch(fs.readFileSync(path.join(runtime, 'build/src/tools/input.js'), 'utf8'), /corrupt cache/);
  const manifestPath = path.join(runtime, 'apex-patch-manifest.json');
  const stale = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  stale.patchedHashes = {};
  stale.identity.transformDigest = 'stale-transform';
  fs.writeFileSync(manifestPath, JSON.stringify(stale));
  materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards });
  const repaired = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.deepEqual(Object.keys(repaired.patchedHashes).sort(), ['build/src/McpContext.js', 'build/src/tools/input.js']);
  assert.notEqual(repaired.identity.transformDigest, 'stale-transform');
});

test('materializer fails closed on package version and reviewed-source drift', t => {
  const f = fixture(); t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(f.source, 'package.json'), JSON.stringify({ name: 'chrome-devtools-mcp', version: '1.7.1' }));
  assert.throws(() => materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards }), /1\.7\.0 required/);
  fs.writeFileSync(path.join(f.source, 'package.json'), JSON.stringify({ name: 'chrome-devtools-mcp', version: '1.7.0' }));
  fs.appendFileSync(path.join(f.source, 'build/src/tools/input.js'), '// drift\n');
  assert.throws(() => materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards }), /SHA256 drift/);
});

test('materializer rejects a hash-approved file when the reviewed patch fragment is absent', t => {
  const f = fixture(); t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const inputPath = path.join(f.source, 'build/src/tools/input.js');
  const changed = fs.readFileSync(inputPath, 'utf8').replace('await handle.asLocator().click({', 'await handle.click({');
  fs.writeFileSync(inputPath, changed);
  f.guards['build/src/tools/input.js'] = sha(changed);
  assert.throws(() => materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards }), /reviewed upstream fragment missing/);
});

test('different source roots cannot race for or replace the same runtime target', t => {
  const a = fixture(); const b = fixture();
  t.after(() => { fs.rmSync(a.root, { recursive: true, force: true }); fs.rmSync(b.root, { recursive: true, force: true }); });
  const sharedCache = path.join(mkTmpDir('chrome-server-shared-'), 'cache');
  t.after(() => fs.rmSync(sharedCache, { recursive: true, force: true }));
  const aBin = materializeRuntime({ sourceRoot: a.source, cacheRoot: sharedCache, guards: a.guards });
  const bBin = materializeRuntime({ sourceRoot: b.source, cacheRoot: sharedCache, guards: b.guards });
  assert.notEqual(aBin, bBin);
  assert.ok(fs.existsSync(aBin)); assert.ok(fs.existsSync(bBin));
  const aManifest = JSON.parse(fs.readFileSync(path.resolve(path.dirname(aBin), '../../../apex-patch-manifest.json')));
  const bManifest = JSON.parse(fs.readFileSync(path.resolve(path.dirname(bBin), '../../../apex-patch-manifest.json')));
  assert.notEqual(aManifest.identity.sourceRoot, bManifest.identity.sourceRoot);
});

test('dead materializer owner is recovered while a live owner is preserved', t => {
  const f = fixture(); t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const bin = materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards });
  const runtime = path.resolve(path.dirname(bin), '../../..');
  const cacheKey = path.basename(path.dirname(runtime));
  const lock = path.join(f.cache, `.${cacheKey}.lock`);
  fs.rmSync(runtime, { recursive: true, force: true });
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: 999_999_999, cacheKey }));
  assert.equal(materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards, lockWaitMs: 200 }), bin);
  assert.equal(fs.existsSync(lock), false, 'recovered stale lock is removed after materialization');

  fs.rmSync(runtime, { recursive: true, force: true });
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, cacheKey }));
  assert.throws(() => materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards, lockWaitMs: 30, lockPollMs: 5 }), /timed out waiting/);
  assert.equal(fs.existsSync(lock), true, 'live owner lock is not removed');
  fs.rmSync(lock, { recursive: true, force: true });
});

// #11504 m3: a live PID is not proof of ownership (PID reuse), and a crash between mkdir(prepared) and the rename
// must not leave `.prepared-*` dirs behind for ever.
test('a reused-PID materializer owner is recovered and dead owners\' prepared dirs are swept', t => {
  const f = fixture(); t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const bin = materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards });
  const runtime = path.resolve(path.dirname(bin), '../../..');
  const cacheKey = path.basename(path.dirname(runtime));
  const lock = path.join(f.cache, `.${cacheKey}.lock`);
  fs.rmSync(runtime, { recursive: true, force: true });
  // Live PID (this process), but a recorded start that is not this process's: a foreign owner whose PID was reused.
  fs.mkdirSync(lock);
  const foreign = 'proc:00000000-0000-0000-0000-000000000000:1';
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, birth: foreign, cacheKey }));
  const deadPrepared = `${lock}.prepared-999999999-deadbeef`;
  fs.mkdirSync(deadPrepared);
  fs.writeFileSync(path.join(deadPrepared, 'owner.json'), JSON.stringify({ pid: 999_999_999, cacheKey }));
  const livePrepared = `${lock}.prepared-${process.ppid}-cafef00d`;
  fs.mkdirSync(livePrepared);
  assert.equal(materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards, lockWaitMs: 200, lockPollMs: 5 }), bin);
  assert.equal(fs.existsSync(lock), false, 'the reused-PID lock is recovered and released');
  assert.equal(fs.existsSync(deadPrepared), false, 'a dead owner\'s prepared dir is swept');
  assert.equal(fs.existsSync(livePrepared), true, 'a live owner\'s prepared dir is left alone');
  fs.rmSync(livePrepared, { recursive: true, force: true });
});

test('patched click action handles dialog and all locator settlements without leaking listeners', async t => {
  const f = fixture(); t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const bin = materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards });
  const inputPath = path.resolve(path.dirname(bin), '../tools/input.js');
  const { click } = await import(`${pathToFileURL(inputPath).href}?test=${Date.now()}`);
  const run = action => {
    const page = new EventEmitter();
    const request = { params: { dblClick: false }, page: { pptrPage: page } };
    const handle = { asLocator: () => ({ click: action }) };
    return { page, result: click(request, handle) };
  };

  let rejectLate;
  const dialog = run(() => new Promise((_, reject) => { rejectLate = reject; }));
  dialog.page.emit('dialog', {});
  assert.equal(await dialog.result, undefined, 'new dialog completes the action promptly');
  assert.equal(dialog.page.listenerCount('dialog'), 0);
  rejectLate(new Error('locator paused by modal dialog'));
  await new Promise(resolve => setImmediate(resolve)); // late rejection is consumed

  const asyncFailure = run(() => Promise.reject(new Error('ordinary async failure')));
  await assert.rejects(asyncFailure.result, /ordinary async failure/);
  assert.equal(asyncFailure.page.listenerCount('dialog'), 0);

  const syncFailure = run(() => { throw new Error('ordinary sync failure'); });
  await assert.rejects(syncFailure.result, /ordinary sync failure/);
  assert.equal(syncFailure.page.listenerCount('dialog'), 0);

  const success = run(() => Promise.resolve());
  await success.result;
  assert.equal(success.page.listenerCount('dialog'), 0);
});

test('audited 1.11.0 runtime passes through unpatched, untouched and uncached', t => {
  const f = fixture(); t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(f.source, 'package.json'), JSON.stringify({ name: 'chrome-devtools-mcp', version: '1.11.0' }));
  const inputBefore = fs.readFileSync(path.join(f.source, 'build/src/tools/input.js'), 'utf8');
  const bin = materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards });
  assert.equal(bin, path.join(f.source, 'build/src/bin/chrome-devtools-mcp.js'), 'the package\'s own built bin is served');
  assert.equal(fs.readFileSync(path.join(f.source, 'build/src/tools/input.js'), 'utf8'), inputBefore, 'source is not transformed');
  assert.equal(fs.existsSync(f.cache), false, 'no patched copy is materialized for an unpatched version');
});

test('materializer still fails closed on an unaudited version', t => {
  const f = fixture(); t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(f.source, 'package.json'), JSON.stringify({ name: 'chrome-devtools-mcp', version: '1.12.0' }));
  assert.throws(() => materializeRuntime({ sourceRoot: f.source, cacheRoot: f.cache, guards: f.guards }), /1\.7\.0 required; found 1\.12\.0/);
});

test('Chrome wrapper routes local and pinned npm backends through the version gate', () => {
  const wrapper = fs.readFileSync(new URL('../../tools/mcp/chrome-devtools-mcp.sh', import.meta.url), 'utf8');
  assert.ok(wrapper.includes('npm exec --yes --prefer-offline --package="$MCP_NPM_PACKAGE"'));
  assert.match(wrapper, /runtime_bin="\$\(node "\$PATCHER"/);
  assert.match(wrapper, /exec node "\$runtime_bin"/);
  assert.doesNotMatch(wrapper, /exec npx -y "\$MCP_NPM_PACKAGE"/);
});

// #8677: chrome-devtools-mcp.sh derived the clone tag `v1.11.0` from the npm pin,
// but upstream tags releases `chrome-devtools-mcp-v1.11.0`, so `clone` could never
// fetch its pin. These tests drive the real script against a local fixture repo
// (file:// remote), so the derivation and the fetch run with no network.
const PIN_SCRIPT = fileURLToPath(new URL('../../tools/mcp/chrome-devtools-mcp.sh', import.meta.url));
const pinVersion = () => /MCP_NPM_PACKAGE="chrome-devtools-mcp@([^"]+)"/.exec(fs.readFileSync(PIN_SCRIPT, 'utf8'))[1];

const runWrapper = (args, cwd) => spawnSync('bash', [PIN_SCRIPT, ...args], { cwd, encoding: 'utf8' });
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

/** A bare "upstream" whose only tag is `tag`, plus a shallow clone of it with no tags. */
function pinFixture(tag) {
  const dir = mkTmpDir('cdmcp-pin-');
  const work = path.join(dir, 'work');
  fs.mkdirSync(work);
  git(work, 'init', '-q');
  fs.writeFileSync(path.join(work, 'f'), 'base\n');
  git(work, 'add', 'f');
  git(work, 'commit', '-q', '-m', 'base');
  fs.writeFileSync(path.join(work, 'f'), 'release\n');
  git(work, 'commit', '-q', '-am', 'release');
  const tagged = git(work, 'rev-parse', 'HEAD');
  if (tag) git(work, 'tag', tag);
  fs.writeFileSync(path.join(work, 'f'), 'later\n');
  git(work, 'commit', '-q', '-am', 'later');
  const bare = path.join(dir, 'upstream.git');
  git(dir, 'clone', '-q', '--bare', work, bare);
  const clone = path.join(dir, 'clone');
  git(dir, 'clone', '-q', '--depth', '1', '--no-tags', `file://${bare}`, clone);
  return { clone, tagged };
}

test('pin-tags puts the upstream chrome-devtools-mcp-v<ver> form first', () => {
  const ver = pinVersion();
  const r = runWrapper(['pin-tags']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), [`chrome-devtools-mcp-v${ver}`, `v${ver}`]);
});

test('checkout-pin fetches the upstream-form tag (the #8677 case)', () => {
  const ver = pinVersion();
  const { clone, tagged } = pinFixture(`chrome-devtools-mcp-v${ver}`);
  const r = runWrapper(['checkout-pin', clone]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `chrome-devtools-mcp-v${ver}`);
  assert.equal(git(clone, 'rev-parse', 'HEAD'), tagged);
});

test('checkout-pin falls back to a bare v<ver> tag', () => {
  const ver = pinVersion();
  const { clone, tagged } = pinFixture(`v${ver}`);
  const r = runWrapper(['checkout-pin', clone]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `v${ver}`);
  assert.equal(git(clone, 'rev-parse', 'HEAD'), tagged);
});

test('checkout-pin fails loudly, naming every tag tried, when origin has none', () => {
  const ver = pinVersion();
  const { clone } = pinFixture(null);
  const r = runWrapper(['checkout-pin', clone]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`chrome-devtools-mcp-v${ver.replace(/\./g, '\\.')} v${ver.replace(/\./g, '\\.')}`));
});

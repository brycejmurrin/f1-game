import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VmPage } from '../helpers/vm-page.js';
import vm from 'node:vm';
import { cleanEnv } from '../helpers/clean-env.mjs';

const adapter = new URL('../helpers/vm-page.js', import.meta.url).href;

test('VM evaluate follows the new realm after reload and close/reopen', async () => {
  const page = new VmPage(); let generation = 0, closed = 0;
  // Keep production goto/reload/close/evaluate; only replace costly game boot.
  page._boot = async function () {
    this._handle = { ctx: vm.createContext({ generation: ++generation }),
      record: { rejections: [], scripts: [], console: [] }, close() { closed++; } };
    return this._handle;
  };
  await page.goto('/');
  assert.equal(await page.evaluate(() => generation), 1);
  await page.reload();
  assert.equal(await page.evaluate(() => generation), 2, 'reload must invalidate the compiled runner');
  await page.close(); await page.goto('/');
  assert.equal(await page.evaluate(() => generation), 3, 'close/reopen must not retain the old realm');
  await page.close(); assert.equal(closed, 3);
});

function pumpingPage({ timers = () => {}, frame = () => {} } = {}) {
  const page = new VmPage(), calls = { timers: 0, frames: 0 };
  page._handle = {
    record: { meshes: 0 },
    flushTimers() { calls.timers++; timers(); },
    pumpFrame() { calls.frames++; frame(); },
  };
  return { page, calls };
}

test('VM evaluate observes fulfilled promise chains without advancing timers or frames', async () => {
  const { page, calls } = pumpingPage();
  const ready = Promise.resolve(40).then(n => Promise.resolve(n + 2)).then(n => n);
  assert.equal(await page._awaitPumping(ready), 42);
  assert.deepEqual(calls, { timers: 0, frames: 0 });
});

test('VM evaluate preserves an already rejected promise without pumping a frame', async () => {
  const { page, calls } = pumpingPage(), error = new Error('page rejection');
  await assert.rejects(page._awaitPumping(Promise.reject(error)), actual => actual === error);
  assert.deepEqual(calls, { timers: 0, frames: 0 });
});

test('VM evaluate observes timer-resolved promise chains before pumping an unrelated frame', async () => {
  let resolve;
  const pending = new Promise(r => { resolve = r; }).then(n => Promise.resolve(n + 1));
  const { page, calls } = pumpingPage({ timers: () => resolve(6) });
  assert.equal(await page._awaitPumping(pending), 7);
  assert.deepEqual(calls, { timers: 1, frames: 0 });
});

test('VM evaluate continues to pump a pending animation-frame promise', async () => {
  let resolve;
  const pending = new Promise(r => { resolve = r; });
  const { page, calls } = pumpingPage({ frame: () => resolve('frame ready') });
  assert.equal(await page._awaitPumping(pending), 'frame ready');
  assert.deepEqual(calls, { timers: 1, frames: 1 });
});

test('VM evaluate rejects timer settlement after the unchanged 60-second deadline', async t => {
  let clock = 0, resolve;
  t.mock.method(Date, 'now', () => clock);
  const pending = new Promise(r => { resolve = r; });
  const { page, calls } = pumpingPage({ timers: () => { clock = 60_001; resolve('late'); } });
  await assert.rejects(page._awaitPumping(pending), /promise did not settle in 60000ms/);
  assert.deepEqual(calls, { timers: 1, frames: 0 });
});
function child(body) {
  const env = { ...cleanEnv() };
  delete env.NODE_TEST_CONTEXT;
  // Repo-root scratch/ (gitignored), resolved from the root, not a relative "../../scratch/" ref (cross-file-paths).
  const root = path.join(fileURLToPath(new URL('../../', import.meta.url)), 'scratch');
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(path.join(root, 'vm-lifecycle-'));
  const file = path.join(dir, 'control.test.mjs');
  writeFileSync(file, `import { makeVmTest } from ${JSON.stringify(adapter)}; const test = makeVmTest(); ${body}`);
  let r;
  try {
    r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file],
      { env, encoding: 'utf8', timeout: 10000 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.ifError(r.error);
  return { status: r.status, out: r.stdout + r.stderr };
}

test('VM async afterEach rejection fails the test and remaining cleanup runs', () => {
  const r = child(`
    test.afterEach(async () => { await Promise.resolve(); throw new Error('cleanup-failure'); });
    test.afterEach(async () => { console.log('remaining-cleanup-ran'); });
    test('body-passes', async () => {});
  `);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /cleanup-failure/);
  assert.match(r.out, /remaining-cleanup-ran/);
});

test('VM afterAll is awaited and its rejection fails the process', () => {
  const r = child(`
    test.afterAll(async () => { await Promise.resolve(); throw new Error('after-all-failure'); });
    test('body-passes', async () => {});
  `);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /after-all-failure/);
});

test('VM nested suite hooks survive declaration and run in their own scope', () => {
  const r = child(`
    let n = 0;
    test.describe('nested', () => {
      test.beforeEach(async () => { n++; });
      test.afterEach(async () => { if (n !== 1) throw new Error('nested hook lost'); n = 0; });
      test('uses hook', async () => { if (n !== 1) throw new Error('before hook lost'); });
    });
    test('outside suite', async () => { if (n !== 0) throw new Error('hook leaked'); });
  `);
  assert.equal(r.status, 0, r.out);
});

test('VM preserves a body failure while reporting a teardown failure too', () => {
  const r = child(`
    test.afterEach(async () => { throw new Error('cleanup-failure'); });
    test('body-fails', async () => { throw new Error('body-failure'); });
  `);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /VM test and cleanup failed/);
});


test('VM honors hooks declared after tests and cleans up inner scopes first', () => {
  const r = child(`
    const seen = [];
    test.describe('outer', () => {
      test.afterEach(() => { seen.push('outer'); if (seen.join(',') !== 'inner,outer') throw new Error('wrong cleanup order'); });
      test.describe('inner', () => {
        test('registered before hooks', async () => {});
        test.afterEach(async () => { seen.push('inner'); });
      });
    });
    test.afterAll(() => { if (seen.join(',') !== 'inner,outer') throw new Error('late hook lost'); });
  `);
  assert.equal(r.status, 0, r.out);
});

test('VM fixture setup failure still closes its page and runs cleanup', () => {
  const r = child(`
    const { VmPage } = await import(${JSON.stringify(adapter)});
    VmPage.prototype.close = async () => { console.log('partial-page-closed'); };
    test.afterEach(async () => { console.log('setup-cleanup-ran'); });
    test('bad fixture', async ({ page, nonexistentFixture }) => {});
  `);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /no VM fixture named/);
  assert.match(r.out, /setup-cleanup-ran/);
  assert.match(r.out, /partial-page-closed/);
});

test('VM page close failure fails the test', () => {
  const r = child(`
    test('close rejects', async ({ page }) => { page.close = async () => { throw new Error('page-close-failure'); }; });
  `);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /page-close-failure/);
});

// #10307 M2: reload() used to boot from the constructor's seed and drop every
// write the page made, so a "survives a reload" spec under the VM was vacuous.
test('VM reload keeps localStorage and sessionStorage like a browser reload', async () => {
  const page = new VmPage();
  try {
    await page.goto('/');
    await page.evaluate(() => {
      localStorage.setItem('apex26.caution', 'true');
      localStorage.setItem('raw-key', 'raw value');
      sessionStorage.setItem('tab-key', '7');
    });
    await page.reload();
    assert.deepEqual(await page.evaluate(() => [
      localStorage.getItem('apex26.caution'), window.__apex.caution().enabled,
      localStorage.getItem('raw-key'), sessionStorage.getItem('tab-key'),
    ]), ['true', true, 'raw value', '7']);
  } finally { await page.close(); }
});

test('VM reload replays init scripts after the carried storage, as a browser does', async () => {
  const page = new VmPage();
  try {
    await page.addInitScript(() => { localStorage.setItem('apex26.init-wins', '"init"'); });
    await page.goto('/');
    await page.evaluate(() => localStorage.setItem('apex26.init-wins', '"page"'));
    await page.reload();
    assert.equal(await page.evaluate(() => localStorage.getItem('apex26.init-wins')), '"init"');
  } finally { await page.close(); }
});

// #10307 M6: test.fail mapped to node's todo (green either way) and the
// conditional test.skip/fixme forms were silently ignored. Asserted on each
// child test's TAP outcome, not on its output text.
function outcomes(out) {
  const map = {};
  for (const m of out.matchAll(/^\s*(not ok|ok) \d+ - (.+?)(?: # (SKIP|TODO)\b.*)?$/gm))
    map[m[2]] = m[3] ? m[3].toLowerCase() : m[1] === 'ok' ? 'pass' : 'fail';
  return map;
}

test('VM test.fail passes only when its body fails', () => {
  const r = child(`
    test.fail('expected failure', async () => { throw new Error('boom'); });
    test.fail('unexpected pass', async () => {});
  `);
  assert.equal(r.status, 1, r.out);
  assert.deepEqual(outcomes(r.out), { 'expected failure': 'pass', 'unexpected pass': 'fail' }, r.out);
});

test('VM test.skip(cond) and test.fixme(cond) skip the running test only when cond is truthy', () => {
  const r = child(`
    test('skipped in body', async () => { test.skip(true, 'not here'); throw new Error('ran past skip'); });
    test('fixme in body', async () => { test.fixme(1 === 1); throw new Error('ran past fixme'); });
    test('falsy skip runs', async () => { test.skip(false); });
  `);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(outcomes(r.out),
    { 'skipped in body': 'skip', 'fixme in body': 'skip', 'falsy skip runs': 'pass' }, r.out);
});

test('VM test.skip(cond) at declaration skips its describe only', () => {
  const r = child(`
    test.describe('gated', () => {
      test.skip(true, 'gated off');
      test('inside', async () => { throw new Error('gated test ran'); });
    });
    test('outside', async () => {});
  `);
  assert.equal(r.status, 0, r.out);
  const o = outcomes(r.out);
  assert.equal(o.inside, 'skip', r.out);
  assert.equal(o.outside, 'pass', r.out);
});

test('VM refuses the callback and conditional forms it cannot honour', () => {
  // Each child test passes only if the form throws the named refusal.
  const r = child(`
    const refused = (fn) => {
      try { fn(); } catch (e) { if (/unsupported under VM page/.test(e.message)) return; throw e; }
      throw new Error('accepted silently');
    };
    test('skip callback', async () => { refused(() => test.skip(({ browserName }) => browserName === 'vm')); });
    test('fixme callback', async () => { refused(() => test.fixme(() => true)); });
    test('conditional fail', async () => { refused(() => test.fail(true)); });
  `);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(outcomes(r.out),
    { 'skip callback': 'pass', 'fixme callback': 'pass', 'conditional fail': 'pass' }, r.out);
});

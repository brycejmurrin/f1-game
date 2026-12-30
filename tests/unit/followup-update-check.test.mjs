import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { absSrc } from '../helpers/abs-src.mjs';
const source = fs.readFileSync(new URL('../../js/ui/update-check.js', import.meta.url), 'utf8');
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function harness(fetchImpl, abort = true, opts = {}) {
  let clock = 100, calls = 0, serial = 0;
  const timers = new Map(), signals = [];
  const sb = vm.createContext({ Promise, Number, Date, Object, ...(abort ? { AbortController } : {}),
    setTimeout(fn, ms) { const id = ++serial; timers.set(id, { fn, at: clock + ms }); return id; },
    clearTimeout(id) { timers.delete(id); }, setInterval: () => 1, clearInterval() {}, navigator: {} });
  vm.runInContext(source + ';globalThis.U = UpdateCheck;', sb);
  const api = sb.U.create({ ...opts, booted: 100, now: () => clock, fetch: (url, init) => {
    calls++; signals.push(init.signal); return fetchImpl(calls);
  } });
  return { api, timers, signals, calls: () => calls, async advance(ms) {
    clock += ms;
    for (const [id, t] of [...timers]) if (t.at <= clock) { timers.delete(id); t.fn(); }
    await flush();
  } };
}
for (const mode of ['fetch', 'body']) for (const abort of [true, false]) {
  test(`hung ${mode} recovers with abort=${abort} and ignores late build`, async () => {
    let resolveLate;
    const late = new Promise(r => { resolveLate = r; });
    const h = harness(n => n === 1
      ? mode === 'fetch' ? late : Promise.resolve({ ok: true, json: () => late })
      : Promise.resolve({ ok: true, json: async () => ({ build: 105 }) }), abort);
    const first = h.api.check(true);
    assert.equal(h.api.check(true), first);
    await flush(); await h.advance(15000);
    assert.equal(await first, false); assert.equal(h.api.state().checking, false);
    if (abort) assert.equal(h.signals[0].aborted, true);
    await h.advance(29999); assert.equal(await h.api.check(false), false); assert.equal(h.calls(), 1);
    await h.advance(1); const next = h.api.check(false);
    resolveLate(mode === 'fetch' ? { ok: true, json: async () => ({ build: 999 }) } : { build: 999 });
    assert.equal(await next, true); await flush();
    assert.equal(h.api.state().ready, 105); assert.equal(h.calls(), 2); assert.equal(h.timers.size, 0);
    h.api.stop();
  });
}
test('successful and rejected reads release their deadline', async () => {
  for (const fail of [false, true]) {
    const h = harness(() => fail ? Promise.reject(Error('offline')) : Promise.resolve({ ok: true, json: async () => ({ build: 101 }) }));
    assert.equal(await h.api.check(true), !fail);
    assert.equal(h.timers.size, 0); assert.equal(h.api.state().checking, false); h.api.stop();
  }
});
test('a boot whose shell guard did not report success re-checks after the 30 s backoff, not 10 minutes (#4925)', async () => {
  const newer = () => Promise.resolve({ ok: true, json: async () => ({ build: 105 }) });
  const failed = harness(newer);
  await failed.advance(29000); failed.api.onVisible(); await flush();
  assert.equal(failed.calls(), 0);
  await failed.advance(2000); failed.api.onVisible(); await flush();
  assert.equal(failed.calls(), 1); assert.equal(failed.api.state().ready, 105); failed.api.stop();
  // The guard's read may land after create(): the flag is read lazily, at the first check.
  let reported = false;
  const ok = harness(newer, true, { guardOk: () => reported });
  reported = true;
  await ok.advance(31000); ok.api.onVisible(); await flush();
  assert.equal(ok.calls(), 0, 'a guard that read version.json keeps the 10-minute throttle');
  await ok.advance(10 * 60 * 1000); ok.api.onVisible(); await flush();
  assert.equal(ok.calls(), 1); ok.api.stop();
});
// #5070: the chip stayed live through the "results" ceremony (one tap reloaded mid-podium) and
// hid only on the 2 s follow timer, so it painted over GAS into the start lights.
test('UPDATE READY stands down at the lights at once and refuses a reload there (#5070); results offers it (D3 A)', async () => {
  let observed = null;
  const chip = { hidden: true, setAttribute() {} };
  const cover = { hidden: true };
  let state = 'menu', replaced = 0;
  const sb = vm.createContext({ Promise, Number, Date, Object, URLSearchParams, navigator: {},
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {}, sessionStorage: { setItem() {} },
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe(el, init) { observed = { el, init, fn: this.fn }; } } });
  vm.runInContext(source + ';globalThis.U = UpdateCheck;', sb, { filename: absSrc('js/ui/update-check.js') });
  const api = sb.U.create({ booted: 100, chip: () => chip, cover: () => cover, state: () => state,
    inRace: () => state === 'race' || state === 'count',
    location: { search: '', pathname: '/', hash: '', replace() { replaced++; } } });
  api.markReady(101);
  assert.equal(chip.hidden, false, 'title: the chip is offered');
  assert.ok(observed && observed.el === cover && observed.init.attributeFilter.includes('hidden'), 'the #loading cover is watched');
  cover.hidden = false; observed.fn();
  assert.equal(chip.hidden, true, 'START raises the cover: the chip hides with no timer tick');
  cover.hidden = true; state = 'count'; observed.fn();
  assert.equal(chip.hidden, true, 'lights: still hidden');
  assert.equal(await api.apply(), false, 'a tap at the lights does not reload');
  assert.equal(replaced, 0);
  // #7918 m7, #7492 D3 A: results offers it too (a worker that took over there refuses
  // lazy loads, and a hidden chip left those doors dead); only the player's tap reloads.
  state = 'results'; api.render();
  assert.equal(chip.hidden, false, 'results: offered (D3 A)');
  state = 'menu'; api.render();
  assert.equal(chip.hidden, false, 'back on the title: offered again');
  assert.equal(await api.apply(), true); assert.equal(replaced, 1);
  api.stop();
});

// #7918 m7 (#7492 phase 3 Done-when): ready > booted on results is a visible, announced signal.
test('UPDATE READY on results is visible and spoken once; the lights hide it again (D3 A)', async () => {
  const chip = { hidden: true, setAttribute() {} };
  const said = [];
  let state = 'results';
  const sb = vm.createContext({ Promise, Number, Date, Object, URLSearchParams, navigator: {},
    setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
    LiveRegion: { say: (msg, kind) => said.push([msg, kind]) } });
  vm.runInContext(source + ';globalThis.U = UpdateCheck;', sb, { filename: absSrc('js/ui/update-check.js') });
  const api = sb.U.create({ booted: 100, chip: () => chip, state: () => state, inRace: () => state === 'race' || state === 'count' });
  api.markReady(101);
  assert.equal(chip.hidden, false, 'shown on results');
  assert.deepEqual(said, [['UPDATE READY', 'save']], 'announced');
  api.render();
  assert.equal(said.length, 1, 'once per build');
  state = 'count'; api.render();
  assert.equal(chip.hidden, true, 'the lights hide it');
  api.stop();
});

// #15597 A3: valid JSON with no usable build used to count as a good read and wait the full 10 minutes.
test('a version.json body with no positive whole-number build is a failed read: asked again after 30 s (#15597)', async () => {
  for (const body of [{}, null, { build: 'x' }, { build: 0 }, { build: -5 }, { build: 105.5 }]) {
    const label = JSON.stringify(body);
    const h = harness(n => Promise.resolve({ ok: true, json: async () => n === 1 ? body : { build: 105 } }));
    assert.equal(await h.api.check(true), false, label);
    assert.equal(h.api.state().ready, 0, label);
    await h.advance(29999); assert.equal(await h.api.check(false), false, label); assert.equal(h.calls(), 1, label);
    await h.advance(1); assert.equal(await h.api.check(false), true, label);
    assert.equal(h.calls(), 2, label); assert.equal(h.api.state().ready, 105, label);
    h.api.stop();
  }
});
test('a valid build that is not newer keeps the 10-minute wait (#15597)', async () => {
  for (const build of [100, 99]) {
    const h = harness(() => Promise.resolve({ ok: true, json: async () => ({ build }) }));
    assert.equal(await h.api.check(true), false);
    await h.advance(10 * 60 * 1000 - 1); await h.api.check(false); assert.equal(h.calls(), 1);
    await h.advance(1); await h.api.check(false); assert.equal(h.calls(), 2);
    h.api.stop();
  }
});

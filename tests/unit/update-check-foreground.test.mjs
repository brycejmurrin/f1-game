// #6633 L1 + L2: a foreground check that finds a newer build starts the new
// worker's install (register("sw.js?v=<new>"), #7918 m7 / #7492 D1 A: update() on
// the old URL installed nothing on a js-only deploy), and pageshow(persisted) / focus
// poll as visibilitychange does, without a double read when they fire together.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { absSrc } from '../helpers/abs-src.mjs';
const source = fs.readFileSync(new URL('../../js/ui/update-check.js', import.meta.url), 'utf8');
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function harness({ build = 105, register, fail = false, controller = 0 } = {}) {
  let clock = 1e6, calls = 0;
  const timers = [];
  const sb = vm.createContext({ Promise, Number, Date, Object, AbortController,
    setTimeout: (f) => { timers.push(f); return 1; }, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    navigator: controller ? { serviceWorker: { controller: { scriptURL: 'https://a.test/sw.js?v=' + controller } } } : {} });
  vm.runInContext(source + ';globalThis.U = UpdateCheck;', sb, { filename: absSrc('js/ui/update-check.js') });
  const chip = { hidden: true, setAttribute() {}, textContent: '' };
  const api = sb.U.create({ booted: 100, now: () => clock, guardOk: () => true, chip: () => chip, register,
    fetch: () => { calls++; return fail ? Promise.reject(Error('offline')) : Promise.resolve({ ok: true, json: async () => ({ build }) }); } });
  return { U: sb.U, api, chip, timers, calls: () => calls, setBuild(b) { build = b; }, advance(ms) { clock += ms; } };
}
function fakeRegister() {
  const reg = { urls: [], chipAtRegister: null };
  reg.fn = (u) => { reg.urls.push(u); return Promise.resolve({}); };
  return reg;
}
function target() {
  const ls = {};
  return { ls, addEventListener(t, fn) { (ls[t] ||= []).push(fn); }, fire(t, e = {}) { for (const fn of ls[t] || []) fn(e); } };
}

test('L1: a check that finds a newer build registers sw.js?v=<new> before the chip shows, once per build', async () => {
  const reg = fakeRegister();
  let h;
  h = harness({ register: (u) => { reg.chipAtRegister = h.chip.hidden; return reg.fn(u); } });
  assert.equal(await h.api.check(true), true);
  await flush();
  assert.deepEqual(reg.urls, ['sw.js?v=105'], 'the NEW build\'s URL: a new script URL installs even when sw.js bytes are unchanged');
  assert.equal(h.chip.hidden, false, 'chip shows');
  assert.equal(await h.api.check(true), true); await flush();
  assert.equal(reg.urls.length, 1, 'the same build does not register twice');
  h.api.stop();
});

test('L1: no register for the same or an older build or a failed read; a failing register still shows the chip', async () => {
  for (const opts of [{ build: 100 }, { build: 99 }, { fail: true }]) {
    const reg = fakeRegister();
    const h = harness({ ...opts, register: reg.fn });
    assert.equal(await h.api.check(true), false); await flush();
    assert.equal(reg.urls.length, 0, JSON.stringify(opts)); h.api.stop();
  }
  for (const register of [() => null, () => Promise.reject(Error('x')), () => { throw Error('sync'); }]) {
    const h = harness({ register });
    assert.equal(await h.api.check(true), true, 'the chip still shows'); await flush();
    assert.equal(h.api.state().ready, 105); h.api.stop();
  }
});

test('L1: a register() that rejects is retried at the next check of the same build', async () => {
  let n = 0;
  const h = harness({ register: () => (++n === 1 ? Promise.reject(Error('5xx')) : Promise.resolve()) });
  await h.api.check(true); await flush();
  await h.api.check(true); await flush();
  assert.equal(n, 2);
  await h.api.check(true); await flush();
  assert.equal(n, 2, 'a successful nudge is not repeated'); h.api.stop();
});

function installer(state = 'installing') {
  const listeners = new Set();
  return {
    state, listeners,
    addEventListener(type, fn) { assert.equal(type, 'statechange'); listeners.add(fn); },
    removeEventListener(type, fn) { assert.equal(type, 'statechange'); listeners.delete(fn); },
    transition(next) { this.state = next; for (const fn of listeners) fn(); },
  };
}

for (const initial of ['installing', 'redundant']) {
  test(`foreground retries a failed install after the throttle, initially ${initial}`, async () => {
    const first = installer(initial), second = installer();
    const urls = [];
    const h = harness({ register: url => ({ installing: urls.push(url) === 1 ? first : second }) });
    await h.api.check(true); await flush();
    if (initial === 'installing') first.transition('redundant');
    assert.equal(first.listeners.size, 0);
    h.api.onVisible(); await flush();
    assert.equal(urls.length, 1);
    h.advance(h.U._test.THROTTLE_MS); h.api.onVisible(); await flush();
    assert.deepEqual(urls, ['sw.js?v=105', 'sw.js?v=105']);
    assert.equal(second.listeners.size, 1);
    second.transition('installed');
    assert.equal(second.listeners.size, 0);
    second.transition('redundant'); // retirement after success is not an install failure
    h.advance(h.U._test.THROTTLE_MS); h.api.onVisible(); await flush();
    assert.equal(urls.length, 2);
    h.api.stop();
  });
}

test('an older install failure cannot unlock a newer build or a later registration of the same build', async () => {
  for (const build of [105, 106]) {
    const old = installer(), urls = [];
    const register = url => ({ installing: urls.push(url) === 1 ? old : null });
    const h = harness({ register });
    await h.api.check(true); await flush();
    if (build === 105) await h.U.registerWorker(100, register); // delayed boot registration follows the nudge
    else { h.setBuild(build); await h.api.check(true); }
    await flush();
    old.transition('redundant');
    assert.equal(old.listeners.size, 0);
    h.advance(h.U._test.THROTTLE_MS); h.api.onVisible(); await flush();
    assert.deepEqual(urls, ['sw.js?v=105', 'sw.js?v=' + build]);
    h.api.stop();
  }
});

for (const outcome of ['installed', 'redundant']) {
  test(`a rejected delayed boot registration preserves the original install outcome: ${outcome}`, async () => {
    const worker = installer(), urls = [];
    const register = async url => {
      urls.push(url);
      if (urls.length === 2) throw Error('offline');
      return urls.length === 1 ? { installing: worker } : {};
    };
    const h = harness({ register });
    await h.api.check(true); await flush();
    if (outcome === 'installed') worker.transition('installed');
    await assert.rejects(h.U.registerWorker(100, register), /offline/);
    assert.deepEqual(urls, ['sw.js?v=105', 'sw.js?v=105'], 'the delayed boot request was promoted');
    if (outcome === 'redundant') worker.transition('redundant');
    h.advance(h.U._test.THROTTLE_MS); h.api.onVisible(); await flush();
    assert.equal(h.calls(), 2, 'the foreground check ran');
    assert.equal(urls.length, outcome === 'installed' ? 2 : 3);
    h.api.stop();
  });
}

test('a rejected newer registration preserves deduplication of the previous success', async () => {
  const urls = [];
  const h = harness({ register: async url => {
    urls.push(url);
    if (url === 'sw.js?v=106') throw Error('offline');
  } });
  for (const build of [105, 106, 105]) {
    h.setBuild(build);
    await h.api.check(true); await flush();
  }
  assert.deepEqual(urls, ['sw.js?v=105', 'sw.js?v=106']);
  h.api.stop();
});

test('phase 2: a controller older than this page re-registers this build on foreground, once per throttle window (#7918 m7)', async () => {
  const reg = fakeRegister();
  const h = harness({ build: 100, controller: 99, register: reg.fn });
  h.api.onVisible(); await flush();
  assert.deepEqual(reg.urls, ['sw.js?v=100'], 'the rejected install of this build is asked for again');
  h.api.onVisible(); await flush();
  assert.equal(reg.urls.length, 1, 'not again inside the throttle window');
  h.advance(10 * 60 * 1000); h.api.onVisible(); await flush();
  assert.equal(reg.urls.length, 2, 'once per window');
  h.api.stop();
  for (const controller of [0, 100]) {
    const quiet = fakeRegister();
    const q = harness({ build: 100, controller, register: quiet.fn });
    q.api.onVisible(); await flush();
    assert.deepEqual(quiet.urls, [], 'no controller, or a current one: nothing to retry (' + controller + ')'); q.api.stop();
  }
});

test('a newer controlling worker offers the chip with no version.json read, directly and on foreground (#15597 B10)', async () => {
  for (const ask of ['newerActive', 'onVisible']) {
    const h = harness({ build: 100, controller: 105 });
    assert.equal(h.chip.hidden, true);
    const r = h.api[ask]();
    if (ask === 'newerActive') assert.equal(r, true);
    assert.equal(h.chip.hidden, false, ask + ': UPDATE READY is offered');
    assert.equal(h.api.state().ready, 105);
    assert.equal(h.calls(), 0, 'the worker alone was enough');
    h.api.stop();
  }
  for (const controller of [0, 99, 100]) {
    const h = harness({ build: 100, controller });
    assert.equal(h.api.newerActive(), false);
    assert.equal(h.chip.hidden, true, 'no newer worker: no chip (' + controller + ')'); h.api.stop();
  }
});

test('L2: focus reads version.json but sends the worker no generation probe', async () => {
  let posts = 0;
  const h = harness();
  h.api.newerActive = () => { posts++; };
  const win = target(), doc = target();
  h.U.listen(h.api, win, doc);
  h.advance(10 * 60 * 1000);
  win.fire('focus'); await flush();
  assert.equal(h.calls(), 1);
  assert.equal(posts, 0);
  h.api.stop();
});

test('#13068: a nudge to N+1 before the boot reg() for N still ends on sw.js?v=<N+1>; the ordinary order too', async () => {
  // Stale shell: UpdateCheck's check finds 105 and registers it before index.html's deferred reg() for 100.
  let reg = fakeRegister();
  let h = harness({ register: reg.fn });
  assert.equal(await h.api.check(true), true); await flush();
  await h.U.registerWorker(100, reg.fn); await flush();   // index.html reg(): UpdateCheck.registerWorker(loaded, swUrl)
  assert.deepEqual([...reg.urls], ['sw.js?v=105', 'sw.js?v=105'], 'the boot reg() must not point the registration back at the older build');
  h.api.stop();
  // Ordinary order: boot reg() first, the nudge later.
  reg = fakeRegister();
  h = harness({ register: reg.fn });
  await h.U.registerWorker(100, reg.fn); await flush();
  assert.equal(await h.api.check(true), true); await flush();
  assert.deepEqual([...reg.urls], ['sw.js?v=100', 'sw.js?v=105']);
  h.api.stop();
  // A failed register gives its build back: the boot reg() then registers its own build.
  const urls = [];
  h = harness({ register: (u) => { urls.push(u); return Promise.reject(Error('5xx')); } });
  await h.api.check(true); await flush();
  await h.U.registerWorker(100, (u) => { urls.push(u); return Promise.resolve({}); }); await flush();
  assert.equal(urls.at(-1), 'sw.js?v=100');
  h.api.stop();
  // The foreground re-register of an old controller follows the same rule: never back below the nudge.
  reg = fakeRegister();
  h = harness({ controller: 90, register: reg.fn });
  await h.api.check(true); await flush();
  h.advance(11 * 60 * 1000); h.api.onVisible(); await flush();
  assert.deepEqual([...reg.urls], ['sw.js?v=105', 'sw.js?v=105']);
  h.api.stop();
});

test('L1: the default register is navigator.serviceWorker.register()', async () => {
  const urls = [];
  const sb = vm.createContext({ Promise, Number, Date, Object, AbortController, setTimeout: () => 1, clearTimeout() {},
    setInterval: () => 1, clearInterval() {}, navigator: { serviceWorker: { register: (u) => { urls.push(u); return Promise.resolve({}); } } } });
  vm.runInContext(source + ';globalThis.U = UpdateCheck;', sb, { filename: absSrc('js/ui/update-check.js') });
  const api = sb.U.create({ booted: 100, now: () => 1e6, fetch: () => Promise.resolve({ ok: true, json: async () => ({ build: 101 }) }) });
  assert.equal(await api.check(true), true); await flush();
  assert.deepEqual(urls, ['sw.js?v=101']); api.stop();
});

test('L2: pageshow(persisted) and focus poll; a fresh pageshow does not', async () => {
  for (const [type, ev, expect] of [['pageshow', { persisted: true }, 1], ['pageshow', { persisted: false }, 0], ['focus', {}, 1]]) {
    const h = harness();
    const win = target(), doc = target();
    h.U.listen(h.api, win, doc);
    h.advance(10 * 60 * 1000);   // past the boot throttle (the guard reported its read)
    win.fire(type, ev); await flush();
    assert.equal(h.calls(), expect, type + ' ' + JSON.stringify(ev)); h.api.stop();
  }
});

// #14975 B7: visibilitychange ALONE. An ordinary return to an installed app fires it, and only it (or a
// bfcache restore) asks about the worker: focus is a throttled version.json read and nothing else.
test('L2: visibilitychange alone offers a newer worker and re-registers past an older one (#14975 B7)', async () => {
  for (const [controller, chipHidden, urls] of [[105, false, []], [99, true, ['sw.js?v=100']]]) {
    const reg = fakeRegister();
    const h = harness({ build: 100, controller, register: reg.fn });
    const win = target(), doc = target();
    h.U.listen(h.api, win, doc);
    win.fire('focus'); await flush();
    assert.equal(h.chip.hidden, true, 'focus asks nothing about the worker');
    assert.deepEqual(reg.urls, []);
    doc.fire('visibilitychange'); await flush();
    assert.equal(h.chip.hidden, chipHidden, 'controller ' + controller);
    assert.deepEqual(reg.urls, urls, 'controller ' + controller);
    assert.equal(h.calls(), 0, 'inside the read throttle: the worker alone was enough');
    h.advance(h.U._test.THROTTLE_MS); doc.fire('visibilitychange'); await flush();
    assert.equal(h.calls(), 1, 'past the throttle it reads version.json too');
    h.api.stop();
  }
});

test('L2: focus + visibilitychange together read version.json once; the throttle still holds', async () => {
  const h = harness();
  const win = target(), doc = target();
  h.U.listen(h.api, win, doc);
  h.advance(10 * 60 * 1000);
  doc.fire('visibilitychange'); win.fire('focus'); await flush();
  assert.equal(h.calls(), 1, 'same tick: coalesced in flight');
  win.fire('focus'); doc.fire('visibilitychange'); await flush();
  assert.equal(h.calls(), 1, 'after it settles: throttled');
  h.advance(10 * 60 * 1000); win.fire('focus'); await flush();
  assert.equal(h.calls(), 2, 'a long-foregrounded app polls again on focus');
  h.api.stop();
});

// #7075 17a: an uncontrolled first visit reads version.json at idle, so a lazy load finds it settled.
test('17a: listen() forces a deferred read when the last one is stale and no worker controls the tab', async () => {
  const h = harness();
  h.U.listen(h.api, target(), target());
  assert.equal(h.calls(), 0, 'deferred, not run at boot');
  h.advance(61000);
  h.timers[0]();
  await flush();
  assert.equal(h.calls(), 1);
});

test('17a: the build-mixing guard stays: a newer build seen at idle still blocks lazy loads', async () => {
  const h = harness({ build: 106 });
  h.U.listen(h.api, target(), target());
  h.advance(61000);
  h.timers[0]();
  await flush();
  assert.equal(h.U.blocksLazyLoad(), true);
});

test('a quiet blocksLazyLoad is the same answer and leaves the chip text alone', () => {
  const h = harness();
  assert.equal(h.U.blocksLazyLoad({ quiet: true }), false);
  assert.equal(h.chip.textContent, '');
  h.api.markReady(105);
  assert.equal(h.U.blocksLazyLoad({ quiet: true }), true);
  assert.equal(h.chip.textContent, '', 'quiet read does not explain the refusal');
  assert.equal(h.U.blocksLazyLoad(), true);
  assert.equal(h.chip.textContent, 'UPDATE READY · RELOAD TO CONTINUE');
});

test('#14172 r2: a tab that stays visible reads version.json on the slow tick, throttled, never hidden or in a race', async () => {
  const ticks = [];
  let clock = 1e6, reads = 0, racing = false, build = 100;
  const sb = vm.createContext({ Promise, Number, Date, Object, AbortController, setTimeout: () => 1, clearTimeout() {},
    setInterval: (f, ms) => { ticks.push({ f, ms }); return ticks.length; }, clearInterval() {}, navigator: {} });
  vm.runInContext(source + ';globalThis.U = UpdateCheck;', sb, { filename: absSrc('js/ui/update-check.js') });
  const chip = { hidden: true, setAttribute() {}, textContent: '' };
  const api = sb.U.create({ booted: 100, now: () => clock, guardOk: () => true, chip: () => chip, inRace: () => racing,
    register: () => Promise.resolve({}), fetch: async () => { reads++; return { ok: true, json: async () => ({ build }) }; } });
  const doc = { ...target(), hidden: false };
  sb.U.listen(api, target(), doc);
  assert.equal(ticks.length, 1, 'listen() starts one timer');
  const tick = async () => { clock += ticks[0].ms; ticks[0].f(); await flush(); };
  await tick();
  assert.equal(reads, 0, 'inside the throttle: no read');
  clock += sb.U._test.THROTTLE_MS; build = 105;
  doc.hidden = true; await tick();
  assert.equal(reads, 0, 'hidden: no read');
  doc.hidden = false; racing = true; await tick();
  assert.equal(reads, 0, 'in a race: no read');
  racing = false; await tick();
  assert.equal(reads, 1); assert.equal(chip.hidden, false, 'UPDATE READY shows with no foreground event');
  await tick();
  assert.equal(reads, 1, 'throttled again after a good read');
  api.stop();
});

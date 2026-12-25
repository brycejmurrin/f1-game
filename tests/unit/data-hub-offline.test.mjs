/* Render the real hub's failure/retry path; source text is not a UI oracle. */
import test from 'node:test';
import { i18nStub } from "../helpers/i18n-stub.mjs";
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { makeDom } from '../helpers/mini-dom.mjs';
import { absSrc } from "../helpers/abs-src.mjs";

function harness(online, { loadTelemetry } = {}) {
  const dom = makeDom();
  let now = Date.now(), calls = 0, staleSeq = 0, staleEvent = null;
  const pending = [];
  const navigator = { onLine: online };
  const empty = () => Promise.resolve(dom.document.createElement('div'));
  const create = (value) => ({ create: () => value });
  class Clock extends Date { static now() { return now; } }
  const ctx = vm.createContext({ I18n: i18nStub(),  document: dom.document, navigator, Date: Clock, queueMicrotask,
    Log: { info() {}, warn() {} }, F1API: { cancelAll() {}, staleMark: () => staleSeq,
      staleSince: mark => staleEvent && staleEvent.seq > mark ? staleEvent.at : null },
    DataSchedule: create({ loadSchedule: () => { calls++; return new Promise((resolve, reject) => pending.push({resolve, reject})); } }),
    DataStandings: create({ loadStandings: empty }), DataResults: create({ loadResults: empty }),
    DataLive: create({ loadLive: empty, stopLiveAuto() {}, disarmLiveAuto() {} }),
    DataTelemetry: create({ loadTelemetry: loadTelemetry ? () => loadTelemetry(dom.document) : empty, closeTelemPopup() {} }),
    DataRealRace: create({ loadRealRace: empty, cancel() {} }), DataExport: create({ loadExport: empty }) });
  for (const file of ['js/ui/dom.js', 'js/data/tab-utils.js', 'js/data/session-select.js', 'js/data/hub.js']) {
    vm.runInContext(fs.readFileSync(new URL('../../' + file, import.meta.url), 'utf8'), ctx, { filename: absSrc(file) });
  }
  const hub = vm.runInContext('DataHub', ctx);
  const root = dom.byId('datahub'); root.hidden = true;
  hub.init(root);
  const panel = () => root.querySelector('#dh-panel');
  const flush = () => new Promise(resolve => setImmediate(resolve));
  async function answer(ok, text = 'Race at Monza', options = {}) {
    const request = pending.shift(); assert.ok(request, 'the hub must actually request the tab');
    if (ok) {
      if (options.staleAgeMs != null) staleEvent = {seq: ++staleSeq, at: now - options.staleAgeMs};
      const n = dom.document.createElement('div'); n.className = 'schedule-data'; n.textContent = text;
      if (options.nextFlipInMs != null) n.nextFlipAt = now + options.nextFlipInMs;
      if (options.dispose) n.dispose = options.dispose;
      if (options.feed) n.feed = options.feed;
      request.resolve(n);
    }
    else request.reject(new Error('service failed'));
    await flush();
  }
  return {hub, root, panel, answer, flush, navigator, advance: (ms = 7 * 3600000) => { now += ms; },
    calls: () => calls, click: n => { assert.ok(n, 'recovery control exists'); dom.dispatch(n, {type:'click'}); } };
}

for (const online of [false, true]) for (const cached of [false, true]) {
  test(`${online ? 'upstream' : 'offline'} failure ${cached ? 'retains cached data' : 'has no cached data'} and RETRY recovers`, async () => {
    const h = harness(online);
    h.hub.open('schedule');
    if (cached) {
      await h.answer(true);
      h.hub.close(); h.advance(); h.hub.open('schedule');
    }
    await h.answer(false);
    const error = h.panel().querySelector('.dh-error');
    assert.ok(error, 'a failure renders an error instead of an empty tab');
    assert.equal(error.getAttribute('role'), 'status');
    assert.equal(error.dataset.reason, (online ? 'upstream' : 'offline') + (cached ? '-cached' : ''));
    assert.equal(error.children.find(n => n.dataset.role === "title")?.textContent,
      cached ? (online ? 'REFRESH FAILED · CACHED' : 'OFFLINE · CACHED') : (online ? 'SERVICE UNAVAILABLE' : 'OFFLINE'));
    const messages = error.querySelectorAll('.dh-error-msg').map(n => n.textContent).join(' ');
    assert.match(messages, cached ? /Showing the last data/ : online ? /F1 data service/ : /No network/);
    assert.equal(!!h.panel().querySelector('.schedule-data'), cached, 'only a successful old answer supplies stale rows');
    if (cached) assert.equal(h.panel().querySelector('.schedule-data').textContent, 'Race at Monza');
    const before = h.calls();
    h.navigator.onLine = true;
    const retry = error.querySelector('.dh-retry');
    h.click(retry);
    assert.equal(h.calls(), before + 1, 'RETRY starts a new request');
    if (cached) {
      assert.equal(h.panel().querySelector('.schedule-data').textContent, 'Race at Monza');
      assert.equal(h.panel().querySelector('.dh-retry'), retry, 'the focused control stays mounted');
      assert.equal(retry.textContent, 'REFRESHING…');
      h.click(retry);
      assert.equal(h.calls(), before + 1, 'retry remains single-flight');
    }
    await h.answer(true, 'Fresh race at Spa');
    assert.equal(h.panel().querySelector('.dh-error'), null);
    assert.equal(h.panel().querySelector('.schedule-data').textContent, 'Fresh race at Spa');
    h.hub.close(); h.hub.open('schedule'); await h.flush();
    assert.equal(h.calls(), before + 1, 'reopening reuses the recovered successful answer');
  });
}

test('online stale-cache response dates its data; a later fresh response clears the stale label', async () => {
  const h = harness(true);
  h.hub.open('schedule');
  await h.answer(true, 'Cached race at Monza', {staleAgeMs: 3 * 3600000});
  assert.equal(h.panel().querySelector('.dh-footnote').textContent, 'updated 3h 0m ago · offline copy');
  assert.equal(h.panel().querySelector('.schedule-data').textContent, 'Cached race at Monza');
  h.hub.close(); h.advance(); h.hub.open('schedule');
  await h.answer(true, 'Fresh race at Spa');
  assert.equal(h.panel().querySelector('.dh-footnote').textContent, 'updated just now');
  assert.equal(h.panel().querySelector('.schedule-data').textContent, 'Fresh race at Spa');
});

test('reopening reuses schedule before NEXT expiry and refreshes at the exact boundary', async () => {
  const h = harness(true);
  h.hub.open('schedule');
  await h.answer(true, 'Before expiry', {nextFlipInMs: 1000});
  h.hub.close(); h.advance(999); h.hub.open('schedule'); await h.flush();
  assert.equal(h.calls(), 1);
  assert.equal(h.panel().querySelector('.schedule-data').textContent, 'Before expiry');
  h.hub.close(); h.advance(1); h.hub.open('schedule');
  assert.equal(h.calls(), 2, 'NEXT expires even though the generic six-hour cache remains young');
  await h.answer(true, 'After expiry', {nextFlipInMs: 60000});
  assert.equal(h.panel().querySelector('.schedule-data').textContent, 'After expiry');
  h.hub.close(); h.hub.open('schedule'); await h.flush();
  assert.equal(h.calls(), 2, 'the replacement has its own expiry');
});


test('superseded and closed tab loads dispose owned nodes without attaching them', async () => {
  const h = harness(true);
  let disposed = 0;
  for (let i = 0; i < 40; i++) {
    h.hub.open('schedule');
    h.hub.close();
    await h.answer(true, 'Obsolete schedule', {dispose: () => disposed++});
  }
  assert.equal(disposed, 40, 'a cancelled generation cannot retain a schedule observer');
  assert.equal(h.panel().querySelector('.schedule-data'), null);
});

test('schedule cache is disposed only when successfully replaced', async () => {
  const h = harness(true);
  let oldDisposed = 0, freshDisposed = 0;
  h.hub.open('schedule');
  await h.answer(true, 'Cached schedule', {dispose: () => oldDisposed++});
  h.hub.close(); h.hub.open('schedule'); await h.flush();
  assert.equal(h.calls(), 1);
  assert.equal(oldDisposed, 0, 'hiding and reattaching the cached view preserves its observer');
  h.hub.close(); h.advance(); h.hub.open('schedule');
  await h.answer(false);
  assert.equal(oldDisposed, 0, 'failed refresh keeps the stale view usable');
  h.click(h.panel().querySelector('.dh-retry'));
  await h.answer(true, 'Replacement schedule', {dispose: () => freshDisposed++});
  assert.equal(oldDisposed, 1);
  h.hub.close(); h.hub.open('schedule'); await h.flush();
  assert.equal(freshDisposed, 0);
  assert.equal(h.panel().querySelector('.schedule-data').textContent, 'Replacement schedule');
});


// #13102: reselecting a schedule still loading reuses that load instead of
// starting (and then retiring) a new one per tap.
test('reselecting a pending schedule then changing tabs reuses the one load in flight', async () => {
  const h = harness(true);
  let disposed = 0;
  for (let i = 0; i < 40; i++) h.hub.open('schedule');
  assert.equal(h.calls(), 1, 'reselecting a pending tab does not start another load');
  h.hub.open('standings');
  await h.answer(true, 'Delayed schedule', {dispose: () => disposed++});
  assert.equal(disposed, 0, 'the one load is cached, not retired');
  assert.equal(h.panel().querySelector('.schedule-data'), null, 'no delayed schedule was attached to the other tab');
  h.hub.open('schedule'); await h.flush();
  assert.equal(h.calls(), 1, 'the surviving cached view is reusable');
  assert.equal(h.panel().querySelector('.schedule-data').textContent, 'Delayed schedule');
  assert.equal(disposed, 0);
});

// D-032: both feeds are CC BY-NC-SA 4.0; the tab that shows their data credits them.
test('a tab showing feed data carries the data-source line with the licence', async () => {
  const h = harness(true);
  h.hub.open('schedule');
  await h.answer(true, 'Race at Monza');
  const find = (n) => (n.dataset && n.dataset.feed ? n : (n.children || []).map(find).find(Boolean) || null);
  const src = find(h.panel());
  assert.ok(src, 'the schedule tab has a source line');
  assert.equal(src.dataset.feed, 'jolpica');
  const text = src.children.map((n) => n.textContent).join('');   // mini-dom keeps text per node
  assert.equal(text, 'Data: Jolpica F1, CC BY-NC-SA 4.0 · unofficial, non-commercial');
  const links = src.querySelectorAll('a');
  assert.deepEqual(links.map((a) => a.href), ['https://github.com/jolpica/jolpica-f1', 'https://creativecommons.org/licenses/by-nc-sa/4.0/']);
});

test('a Schedule node built from OpenF1 rows is credited to OpenF1, on a revisit too', async () => {
  const h = harness(true);
  const find = (n) => (n.dataset && n.dataset.feed ? n : (n.children || []).map(find).find(Boolean) || null);
  h.hub.open('schedule');
  await h.answer(true, 'Bahrain', { feed: 'openf1' });
  for (const visit of ['first', 'cached']) {
    const src = find(h.panel());
    assert.equal(src.dataset.feed, 'openf1', visit);
    assert.equal(src.children.map((n) => n.textContent).join(''), 'Data: OpenF1, CC BY-NC-SA 4.0 · unofficial, non-commercial', visit);
    assert.equal(src.querySelectorAll('a')[0].href, 'https://openf1.org', visit);
    h.hub.close(); h.hub.open('schedule'); await h.flush();
  }
  h.hub.close(); h.advance(); h.hub.open('schedule');
  await h.answer(true, 'Jolpica has the year now');
  assert.equal(find(h.panel()).dataset.feed, 'jolpica', 'the credit follows the feed back');
});

// #14167 f3: a split tab's credit lives INSIDE its .dh-split (compact landscape's
// grid sets it under the right pane); as a sibling of the split it took 78 px off
// the rail. A revisit repaints it once, not twice.
test('a split tab keeps its footnote and source line inside .dh-split, once per visit', async () => {
  const h = harness(true, { loadTelemetry: (doc) => {
    const wrap = doc.createElement('div'); wrap.className = 'dh-tabbody dh-split';
    for (const c of ['dh-split-L', 'dh-split-R']) { const p = doc.createElement('div'); p.className = c; wrap.appendChild(p); }
    return Promise.resolve(wrap);
  } });
  h.hub.open('telemetry'); await h.flush();
  const split = h.panel().querySelector('.dh-split');
  assert.ok(split, 'the telemetry split painted');
  const direct = h.panel().children;
  assert.ok(!direct.some((n) => n.classList.contains('dh-footnote') || (n.dataset && n.dataset.feed)),
    'neither footer line is a sibling of .dh-split');
  const tail = () => split.children.slice(2);
  assert.deepEqual(tail().map((n) => n.classList.contains('dh-footnote') ? 'footnote' : n.dataset.feed), ['footnote', 'openf1'],
    'L, R, then the freshness footnote and the OpenF1 credit');
  h.hub.close(); h.hub.open('telemetry'); await h.flush();
  assert.equal(split.children.length, 4, 'a cached revisit replaces the footer rather than stacking a second one');
});

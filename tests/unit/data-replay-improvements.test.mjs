import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { absSrc } from "../helpers/abs-src.mjs";
import { seedDom } from "../helpers/seed-dom.mjs";
const root = path.resolve(new URL('../..', import.meta.url).pathname);
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const copy = (v) => JSON.parse(JSON.stringify(v));
// The replay pair formats laps through Dom.fmtLap (#9207): a real Dom for the sandboxes below.
const domFor = () => seedDom(vm.createContext({ Math, isFinite })).Dom;
function dataHarness(request = () => Promise.reject(new Error('offline'))) {
  const disk = new Map(); const ctx = vm.createContext({ Dom: domFor(), Log: { info() {}, warn() {} }, F1API: { request, cancelAll() {} }, localStorage: { getItem: (k) => disk.get(k) || null, setItem: (k, v) => disk.set(k, v), removeItem: (k) => disk.delete(k) } });
  for (const f of ['js/core/mat4.js', 'js/race/real-race-pace.js', 'js/race/real-race-boot.js', 'js/race/real-race.js', 'js/race/real-replay.js', 'js/data/real-race-script.js', 'js/data/real-race-fetch.js', 'js/data/real-race-tab.js']) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const Tab = vm.runInContext('DataRealRace', ctx);
  const S = vm.runInContext('DataRealRaceScript', ctx);
  const F = vm.runInContext('DataRealRaceFetch', ctx);
  return { Tab, S, F, R: vm.runInContext('RealReplay', ctx), ctx, disk };
}
function rawStatus(flag) { return { session: { session_key: 1, date_start: '2026-01-01T00:00:00Z' }, drivers: [{ driver_number: 44, name_acronym: 'HAM' }], laps: [1, 2].map((n) => ({ driver_number: 44, lap_number: n, lap_duration: 90, date_start: new Date(Date.UTC(2026, 0, 1) + (n - 1) * 90000).toISOString() })), result: [{ driver_number: 44, position: flag ? null : 1, number_of_laps: 2, [flag || 'fin']: true }] }; }
test('completed-distance DSQ never generates an invented OUT highlight; true DNF still does', () => {
  const { S, R } = dataHarness();
  const dsq = S.build(rawStatus('dsq'), null, []); assert.equal(dsq.drivers[0].dsq, true); assert.equal(dsq.drivers[0].outT, undefined); assert.equal(R.highlightsFor(dsq).filter((e) => e.kind === 'out').length, 0);
  const dnf = S.build(rawStatus('dnf'), null, []); assert.equal(R.highlightsFor(dnf).find((e) => e.kind === 'out').lap, 3);
  const dnsRaw = rawStatus('dns'); dnsRaw.laps = []; dnsRaw.result[0].number_of_laps = 0;
  assert.equal(R.highlightsFor(S.build(dnsRaw, null, [])).filter((e) => e.kind === 'out').length, 0);
});
test('only comparisons downstream of filled laps are marked approximate, without changing cumulative simulation times', () => {
  const { S, ctx } = dataHarness(); const script = { drivers: [{ num: 1, code: 'A', laps: [90, 90, 90], stints: [] }, { num: 2, code: 'B', laps: [91, null, 92], stints: [] }, { num: 3, code: 'C', laps: [92, 92, 92], stints: [] }] };
  ctx.script = script; const before = vm.runInContext('JSON.stringify(RealRace.cumTable(script))', ctx);
  assert.equal(S.lapBoard(script, 1).every((r) => !r.gapApproximate), true);
  const board = S.lapBoard(script, 3); assert.equal(board.find((r) => r.num === 2).gapApproximate, true); assert.equal(board.find((r) => r.num === 3).gapApproximate, false);
  assert.equal(vm.runInContext('JSON.stringify(RealRace.cumTable(script))', ctx), before);
});
test('explicit refresh bypasses raw cache and failed refresh preserves previous usable cached script', async () => {
  const seen = []; const { Tab, S, F, disk } = dataHarness((url, ttl, options) => { seen.push(options); return Promise.reject(new Error('offline')); });
  const script = S.build(rawStatus(null), null, []); assert.ok(Date.parse(script.fetchedAt)); F.remember(script);
  const tab = Tab.create({}); const hit = await tab.scriptFor(1); assert.equal(hit.provenance, 'cached'); const before = disk.get(F.CACHE_KEY + 1);
  await assert.rejects(tab.scriptFor(1, true), /offline/); assert.equal(disk.get(F.CACHE_KEY + 1), before); assert.ok(seen.length && seen.every((o) => o.cache === false));
});
// #13110 m1: a rejected meetings() read left the fallback "<country> Grand Prix" name in a
// script remember() cached for 7 days. It is now never remembered, so the next open retries.
test('a failed meetings() read is never remembered; the next build carries the real meeting name (#13110 m1)', async () => {
  const raw = rawStatus(null); raw.session = { ...raw.session, meeting_key: 7, year: 2026, country_name: 'Italy' };
  const body = { sessions: [raw.session], drivers: raw.drivers, laps: raw.laps, session_result: raw.result };
  let fail = true, asked = 0;
  const { S, F, disk, ctx } = dataHarness((url) => Promise.resolve(copy(body[url.match(/\/v1\/(\w+)\?/)[1]] || [])));
  ctx.F1API.OPENF1 = 'https://api.openf1.org/v1';
  ctx.F1API.meetings = () => { asked++; return fail ? Promise.reject(new Error('offline')) : Promise.resolve([{ meetingKey: 7, name: 'Emilia Romagna Grand Prix' }]); };
  const first = S.build(await F.fetchRaw(1, false), null, []);
  assert.equal(first.complete, true); assert.equal(first.name, 'Italy Grand Prix', 'the fallback name');
  F.remember(first);
  assert.equal(disk.has(F.CACHE_KEY + 1), false, 'nothing is remembered'); assert.equal(F.cached(1), null);
  fail = false;
  const second = S.build(await F.fetchRaw(1, false), null, []);
  assert.equal(asked, 2, 'the next build asks for the meetings again');
  assert.equal(second.name, 'Emilia Romagna Grand Prix', 'the real meeting name');
  F.remember(second);
  assert.equal(F.cached(1).name, 'Emilia Romagna Grand Prix', 'the named script is cached');
});
// #13110 m2: partial pit, overtakes and radio bodies fetched right after the flag stuck for 7 days.
test('a provisional rebuild revalidates /pit?, /overtakes? and /team_radio? (#13110 m2)', async () => {
  const urls = []; const { F, ctx } = dataHarness((url) => { urls.push(url); return Promise.resolve([]); });
  const forgot = []; ctx.F1API.OPENF1 = 'https://api.openf1.org/v1'; ctx.F1API.forgetSession = (key, paths) => forgot.push(...paths.map((p) => key + p));
  await F.fetchRaw(9, false, { revalidate: true });
  const pit = urls.find((u) => u.includes('/pit?'));
  assert.ok(pit && pit.includes('/pit?session_key=9') && forgot.includes('9/pit?'), 'the /pit? URL takes the revalidate branch');
  for (const p of ['/pit?', '/overtakes?', '/team_radio?', '/session_result?', '/race_control?']) assert.ok(forgot.includes('9' + p), p + ' is revalidated');
  for (const p of ['/sessions?', '/drivers?', '/stints?', '/weather?']) assert.ok(!forgot.includes('9' + p), p + ' stays on the 7-day cache');
  forgot.length = 0; await F.fetchRaw(9, false); assert.deepEqual(forgot, [], 'no revalidate, nothing forgotten');
});
// #13110 m1, the success route: meetings() resolves, but the list lacks this meeting (a stale cached year).
test('a meetings() list without the meeting is never remembered; the next build carries the real name (#13110 m1)', async () => {
  const raw = rawStatus(null); raw.session = { ...raw.session, meeting_key: 7, year: 2026, country_name: 'Italy' };
  const body = { sessions: [raw.session], drivers: raw.drivers, laps: raw.laps, session_result: raw.result };
  let list = [{ meetingKey: 6, name: 'Miami Grand Prix' }, { meetingKey: 7 }];
  const { S, F, disk, ctx } = dataHarness((url) => Promise.resolve(copy(body[url.match(/\/v1\/(\w+)\?/)[1]] || [])));
  ctx.F1API.OPENF1 = 'https://api.openf1.org/v1';
  ctx.F1API.meetings = () => Promise.resolve(copy(list));
  const first = S.build(await F.fetchRaw(1, false), null, []);
  assert.equal(first.name, 'Italy Grand Prix', 'the fallback name');
  F.remember(first);
  assert.equal(disk.has(F.CACHE_KEY + 1), false, 'a nameless meeting is not remembered');
  list = [{ meetingKey: 7, name: 'Emilia Romagna Grand Prix' }];
  const second = S.build(await F.fetchRaw(1, false), null, []);
  assert.equal(second.name, 'Emilia Romagna Grand Prix', 'the real meeting name');
  F.remember(second);
  assert.equal(F.cached(1).name, 'Emilia Romagna Grand Prix', 'the named script is cached');
});
test('#13720: the meetings lookup starts once /sessions answers, overlapping the rest of the WATCH & DRIVE batch', async () => {
  const held = []; const order = [];
  const { F, ctx } = dataHarness((url) => {
    if (url.includes('/sessions?')) return Promise.resolve([{ session_key: 7, meeting_key: 99, year: 2026, date_start: '2026-01-01T00:00:00Z' }]);
    return new Promise((res) => held.push(() => { order.push('batch'); res([]); }));
  });
  ctx.F1API.meetings = (year) => { order.push('meetings:' + year); return Promise.resolve([{ meetingKey: 99, name: 'Test Grand Prix' }]); };
  const raw = F.fetchRaw(7, false);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.deepEqual(order, ['meetings:2026'], 'meetings is requested while the other ten requests are still in flight');
  assert.equal(held.length, 10);
  held.forEach((go) => go());
  assert.equal((await raw).session.meeting_name, 'Test Grand Prix');
  // A failed lookup or a failed /sessions is a miss, never an unhandled rejection.
  ctx.F1API.meetings = () => Promise.reject(new Error('offline'));
  const miss = F.fetchRaw(7, false); held.splice(0).forEach((go) => go());
  for (let i = 0; i < 5; i++) await Promise.resolve();
  held.forEach((go) => go());
  assert.equal((await miss).session.meeting_name, undefined);
});
test('#13720: packTrace keeps date-ordered rows unsorted and still orders a shuffled feed', () => {
  const { F } = dataHarness();
  const rows = [0, 1, 2, 3].map((i) => ({ date: 1000 + i * 1000, x: i * 10, y: i * 20 }));
  const sorted = []; const sort = Array.prototype.sort;
  Array.prototype.sort = function (...a) { sorted.push(this.length); return sort.apply(this, a); };
  let ordered;
  try { ordered = Array.from(F.packTrace(rows, 1000)); } finally { Array.prototype.sort = sort; }
  assert.deepEqual(sorted, [], 'a date-ordered feed is not sorted');
  assert.deepEqual(ordered, [0, 0, 0, 1, 1, 2, 2, 2, 4, 3, 3, 6]);
  assert.deepEqual(Array.from(F.packTrace([rows[2], rows[0], { date: NaN, x: 1, y: 1 }, rows[3], rows[1]], 1000)), ordered);
});

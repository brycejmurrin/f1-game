/* WATCH & DRIVE before the race has run (#5063).
 *
 * 1. An empty pre-race OpenF1 body must not stay cached behind the seven-day
 *    TTL: scriptFor forgets the raw bodies BEFORE it throws "no race".
 * 2. "No race timing yet" is an answer, not a fetch failure: no RETRY.
 * 3. A WATCH tapped while the same race's positions load starts the replay
 *    when they land, instead of being dropped.
 *
 * 4. A year or Grand Prix pick that is loading or failed says so; only a weekend
 *    that answered without a race says "no race timing" (#14473).
 *
 * Run: node --test tests/unit/real-race-tab-no-race.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { bootDataRealRace, makeDataTabDom } from "../helpers/data-tab-dom.mjs";
import { ROOT } from "../helpers/root.mjs";

const settle = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const load = (extra = {}) => bootDataRealRace(extra, { float32: true, monza: true });

function dom() {
  return makeDataTabDom("tab");
}

/** F1API.request over a cache that keeps what it served, like api-transport's seven-day TTL. */
function cachingApi() {
  const cache = new Map(), forgotten = [];
  return {
    cache, forgotten,
    api: {
      request: async (url, _ttl, opts) => {
        if (!(opts && opts.cache === false) && cache.has(url)) return cache.get(url);
        const body = [];                                          // OpenF1's pre-race 404 "No results found" → []
        if (!(opts && opts.cache === false)) cache.set(url, body);
        return body;
      },
      forget: (url) => { forgotten.push(url); cache.delete(url); },
      OPENF1: "https://api.openf1.org/v1",
      forgetSession(key, paths) { for (const x of paths) this.forget(this.OPENF1 + x + "session_key=" + key); },
      cancelAll() {},
    },
  };
}

test("an empty pre-race body is forgotten before scriptFor throws NO_RACE (#5063)", async () => {
  const f = cachingApi();
  const { D } = load({ F1API: f.api });
  const tab = D.create({});
  await assert.rejects(tab.scriptFor(11420), /No race timing published/);
  const drivers = [...f.cache.keys()].filter((u) => u.includes("/drivers?"));
  assert.deepEqual(drivers, [], "the empty /drivers body must not stay cached for a week");
  assert.ok(f.forgotten.some((u) => u.includes("/drivers?session_key=11420")), "forgetRaw ran for the session");
});

test("no race timing yet shows NO_RACE without a RETRY (#5063)", async () => {
  const f = cachingApi();
  const { D } = load({ F1API: f.api });
  const ui = dom();
  const tab = D.create({
    el: ui.el, clear: ui.clear, emptyMsg: (t) => ui.el("div", "dh-empty", t), spinner: () => ui.el("div"),
    sel: { meta: { sessionKey: 11420, name: "Race", type: "Race" } },
    ensureSession: () => Promise.resolve(), buildPicker: () => ui.el("div"),
    teamChip: (c) => ui.el("span", null, c), fmtDateTime: (v) => String(v), isOpen: () => true, close() {},
  });
  const tree = await tab.loadRealRace();
  await settle();
  const nodes = ui.walk(tree);
  assert.ok(nodes.some((n) => /No race timing published/.test(n.textContent || "")), "the slot says no timing yet");
  assert.ok(!nodes.some((n) => /could not fetch/i.test(n.textContent || "")), "not the fetch-failure copy");
  assert.ok(!nodes.some((n) => n.tag === "button" && n.textContent === "RETRY"), "no RETRY to spend requests on");
});

test("FP2 keeps its shared selection and requires an explicit Race or Sprint open (#14078)", async () => {
  const f = cachingApi(), keys = [], focus = [];
  const request = f.api.request;
  f.api.request = (url, ttl, opts) => {
    keys.push(new URL(url).searchParams.get("session_key"));
    return request(url, ttl, opts);
  };
  const practice = { sessionKey: 201, meetingKey: 2, type: "Practice", name: "Practice 2" };
  const sprint = { sessionKey: 202, meetingKey: 2, type: "Race", name: "Sprint" };
  const race = { sessionKey: 203, meetingKey: 2, type: "Race", name: "Race" };
  f.api.sessionsForMeeting = async (meetingKey) => {
    assert.equal(meetingKey, 2);
    return [practice, sprint, race];
  };
  const { D } = load({ F1API: f.api });
  const ui = dom();
  const sel = { meta: practice, sessionKey: practice.sessionKey };
  let pick;
  const tab = D.create({
    el: (tag, cls, text) => {
      const n = ui.el(tag, cls, text);
      n.focus = () => focus.push(text);
      return n;
    },
    clear: ui.clear, emptyMsg: (t) => ui.el("div", null, t), spinner: () => ui.el("div"),
    sel, ensureSession: async () => {}, buildPicker: (cb) => { pick = cb; return ui.el("div"); },
    isOpen: () => true,
  });
  const tree = await tab.loadRealRace();
  await settle();
  const button = (text) => ui.walk(tree).find((n) => n.tag === "button" && n.textContent === text);
  const oldRace = button("Open Race"), oldSprint = button("Open Sprint");
  assert.ok(oldRace && oldSprint, "both scheduled sessions are named instead of assuming Race");
  assert.deepEqual(keys, [], "opening the tab does not fetch Race or Sprint timing");
  oldSprint.fire("click");
  await settle();
  assert.ok(keys.length > 0 && keys.every((key) => key === "202"), "the timing request uses the explicit Sprint key");
  assert.ok(ui.walk(tree).some((n) => /No Sprint timing published/.test(n.textContent || "")));
  assert.equal(sel.meta, practice);
  assert.equal(sel.sessionKey, 201);
  assert.equal(focus.at(-1), "Back to Practice 2");
  button("Back to Practice 2").fire("click");
  assert.equal(focus.at(-1), "Open Sprint", "Back restores focus to the exact choice");
  assert.ok(button("Open Race"));
  button("Open Race").fire("click");
  await settle();
  assert.ok(keys.some((key) => key === "203"), "the explicit Race open uses the Race key");
  assert.equal(sel.meta, practice);
  assert.equal(sel.sessionKey, 201);
  assert.equal(focus.at(-1), "Back to Practice 2");
  button("Back to Practice 2").fire("click");
  assert.equal(focus.at(-1), "Open Race", "Back from Race restores focus to Open Race");
  const before = keys.length;
  oldRace.fire("click");
  assert.equal(keys.length, before, "a detached control cannot open a different session");
  pick(race);
  await settle();
  assert.ok(keys.slice(before).length && keys.slice(before).every((key) => key === "203"),
    "a direct Race picker choice still loads in one step");
  assert.equal(button("Open Race"), undefined);
});

test("Qualifying keeps its shared selection through an explicit Sprint open and Back (#14078)", async () => {
  const f = cachingApi(), keys = [], focus = [];
  const request = f.api.request;
  f.api.request = (url, ttl, opts) => {
    keys.push(new URL(url).searchParams.get("session_key"));
    return request(url, ttl, opts);
  };
  const qualifying = { sessionKey: 301, meetingKey: 3, type: "Qualifying", name: "Qualifying" };
  const sprint = { sessionKey: 302, meetingKey: 3, type: "Race", name: "Sprint" };
  const race = { sessionKey: 303, meetingKey: 3, type: "Race", name: "Race" };
  f.api.sessionsForMeeting = async (meetingKey) => {
    assert.equal(meetingKey, 3);
    return [qualifying, sprint, race];
  };
  const { D } = load({ F1API: f.api });
  const ui = dom();
  const sel = { meta: qualifying, sessionKey: qualifying.sessionKey };
  const tab = D.create({
    el: (tag, cls, text) => {
      const n = ui.el(tag, cls, text);
      n.focus = () => focus.push(text);
      return n;
    },
    clear: ui.clear, emptyMsg: (t) => ui.el("div", null, t), spinner: () => ui.el("div"),
    sel, ensureSession: async () => {}, buildPicker: () => ui.el("div"),
    isOpen: () => true,
  });
  const tree = await tab.loadRealRace();
  await settle();
  const button = (text) => ui.walk(tree).find((n) => n.tag === "button" && n.textContent === text);
  assert.ok(button("Open Race") && button("Open Sprint"), "Qualifying names both Race and Sprint");
  assert.deepEqual(keys, [], "opening Qualifying does not fetch Race or Sprint timing");
  button("Open Sprint").fire("click");
  await settle();
  assert.ok(keys.length > 0 && keys.every((key) => key === "302"), "the timing request uses the explicit Sprint key");
  assert.ok(ui.walk(tree).some((n) => /Viewing Sprint · selected session: Qualifying/.test(n.textContent || "")));
  assert.equal(sel.meta, qualifying);
  assert.equal(sel.sessionKey, 301);
  assert.equal(focus.at(-1), "Back to Qualifying");
  button("Back to Qualifying").fire("click");
  assert.equal(focus.at(-1), "Open Sprint", "Back restores focus to the exact Sprint choice");
  assert.ok(button("Open Race"));
});

function idb() {
  const records = new Map();
  return { open() {
    const rq = {};
    queueMicrotask(() => {
      rq.result = { transaction() {
        const tx = {};
        const request = (value) => { const r = {}; queueMicrotask(() => { r.result = value === undefined ? undefined : structuredClone(value); r.onsuccess?.(); }); return r; };
        tx.objectStore = () => ({ get: (k) => request(records.get(k)), put: (v, k) => { records.set(k, structuredClone(v)); return request(k); } });
        setImmediate(() => tx.oncomplete?.());
        return tx;
      } };
      rq.onsuccess();
    });
    return rq;
  } };
}

test("a WATCH tapped during LOAD POSITIONS starts once the positions land (#5063)", async () => {
  const launched = [], pending = [];
  const t0 = 1_000_000;
  const script = { sessionKey: 5063, t0, complete: true, laps: 6, name: "Queue Grand Prix", session: "Race", v: 6,
    weather: "dry", circuit: "Monza", country: "Italy", trackId: "monza", year: 2026, cautions: [], rain: [],
    drivers: [1, 2].map((num) => ({ num, code: "Q" + num, name: "Q " + num, team: "T", grid: num, pos: num, stints: [], pits: [],
      lapStart: [0, 10, 20, 30, 40, 50], laps: [10, 10, 10, 10, 10, 10], lapsDone: 6 })) };
  const rows = () => Array.from({ length: 301 }, (_, i) => ({ date: t0 + (i - 90) * 500, x: i, y: i }));   // > 100 samples: RealReplay can fit it
  const { D } = load({
    indexedDB: idb(),
    RealRace: { replay() {}, launch: (_s, o) => { launched.push(o); return true; } },
    F1API: { locationData: () => new Promise((resolve) => pending.push(() => resolve(rows()))), cancelAll() {} },
  });
  const tab = D.create({ isOpen: () => true, close() {} });
  assert.equal(tab.loadTraces(script, null, null), true, "LOAD POSITIONS starts the download");
  await settle();
  tab.watch(script, null, 5, false);                       // RACE STORY → WATCH on lap 5, mid-download
  while (pending.length) { pending.shift()(); await settle(5); }
  await tab.positionsSettled();
  await settle();
  assert.equal(launched.length, 1, "the queued WATCH launched the replay");
  assert.equal(launched[0].startLap, 5);
  assert.equal(launched[0].watch, true);
});

test("a picker change cancels the abandoned session's queued OpenF1 requests (#7315)", async () => {
  let cancels = 0, pick = null;
  const never = () => new Promise(() => {});
  const { D } = load({ indexedDB: idb(), F1API: { request: never, sessionsForMeeting: never, locationData: never, cancelAll() { cancels++; } } });
  const ui = dom();
  const sel = { meta: null };
  const tab = D.create({
    el: ui.el, clear: ui.clear, emptyMsg: (t) => ui.el("div", "dh-empty", t), spinner: () => ui.el("div"),
    sel, ensureSession: () => Promise.resolve(), buildPicker: (cb) => { pick = cb; return ui.el("div"); },
    teamChip: (c) => ui.el("span", null, c), fmtDateTime: (v) => String(v), isOpen: () => true, close() {},
  });
  await tab.loadRealRace();
  await settle();
  assert.equal(cancels, 0, "an idle open cancels nothing");
  // 1. LOAD POSITIONS in flight, then the picker moves to another race.
  const script = { sessionKey: 7315, t0: 1_000_000, complete: true, laps: 1, drivers: [{ num: 1, code: "A" }, { num: 2, code: "B" }] };
  assert.equal(tab.loadTraces(script, null, null), true);
  await settle();
  pick({ sessionKey: 7316, name: "Race", type: "Race" });
  assert.equal(cancels, 1, "the abandoned trace download is cancelled");
  // 2. The new race's script bodies still in flight, and the picker moves again.
  await settle();
  pick({ sessionKey: 7317, name: "Race", type: "Race" });
  assert.equal(cancels, 2, "the abandoned body fetch is cancelled");
  // 3. A meeting with no session paints NO_RACE with nothing in flight: the
  //    next pick must not cancel another tab's queued requests.
  pick({ sessionKey: null });
  assert.equal(cancels, 3, "the in-flight body fetch of 7317 is cancelled");
  pick({ sessionKey: 7318, name: "Race", type: "Race" });
  assert.equal(cancels, 3, "an idle picker change cancels nothing");
});

test("lapList's WATCH passes the real slot, not the detached .wrap (#7712)", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/data/real-race-tab.js"), "utf8");
  assert.match(src, /function lapList\(script, slot, bindDrive\)/);
  assert.match(src, /story\.appendChild\(lapList\(script, slot, bindDrive\)/, "the caller hands lapList the slot");
  assert.doesNotMatch(src, /tbody\.parentNode\.parentNode/, "no detachable wrap as the WATCH slot");
  assert.match(src, /watch\(script, slot, b\.lap, false\)/);
});

test("Drive checks the selected seat and published lap, and drops stale controls on a session switch", async () => {
  const ui = makeDataTabDom(), launches = [];
  const { D, F, S } = bootDataRealRace({
    RealRace: { mapField: s => s.drivers, launch(s, opts) { launches.push([s.sessionKey, opts.seat, opts.startLap]); return true; } },
    F1API: { cancelAll() {} },
  }, { monza: true, placeLabel: true });
  const drivers = ["ONE", "GAP", "OUT", "DNS"].map((code, i) => ({
    code, name: code, num: i + 1, grid: i + 1, team: "T", stints: [], pits: [],
    laps: [10, 10, 10], lapStart: [0, 10, 20], lapsDone: 3,
  }));
  drivers[1].lapStart[2] = null;
  Object.assign(drivers[2], { dnf: true, lapsDone: 2 });
  drivers[3].dns = true;
  const meta = sessionKey => ({ sessionKey, name: "Race", type: "Race" });
  for (const sessionKey of [101, 102]) F.remember({
    sessionKey, v: S.SCRIPT_V, t0: 100000, complete: true, laps: 3, drivers,
    trackId: "monza", session: "Race", name: "Test", weather: "dry", cautions: [], rain: [],
  });
  let change;
  const tab = D.create({
    ...ui, emptyMsg: t => ui.el("div", null, t), spinner: () => ui.el("div"),
    sel: { meta: meta(101) }, ensureSession: async () => {},
    buildPicker(fn) { change = fn; return ui.el("div"); },
    teamChip: c => ui.el("span", null, c), isOpen: () => true,
  });
  const tree = await tab.loadRealRace();
  await new Promise(resolve => setImmediate(resolve));
  const find = predicate => ui.walk(tree).find(predicate);
  const drive = find(n => n.cls === "dh-livebtn");
  const picker = find(n => n["aria-label"] === "DRIVER");
  const third = find(n => n["aria-label"] === "JUMP IN at lap 3");
  const entry = find(n => n["aria-label"] === "JUMP IN — race as ONE");
  find(n => n["aria-label"]?.startsWith("JUMP IN — race as DNS")).fire("click");
  assert.equal(drive.disabled, false);
  assert.equal(drive.text, "JUMP IN AS ONE · L1");
  for (const code of ["GAP", "OUT", "DNS"]) {
    picker.value = code;
    picker.fire("change");
    assert.equal(third.disabled, true);
    third.fire("click");
    if (code === "GAP") assert.equal(third.text, "Lap timing unavailable");
    if (code === "OUT") assert.equal(third.text, "Last completed lap 2");
    if (code === "DNS") drive.fire("click");
  }
  assert.deepEqual(launches, []);
  picker.value = "ONE";
  picker.fire("change");
  assert.equal(third.disabled, false);
  third.fire("click");
  assert.deepEqual(launches, [[101, "ONE", 3]]);
  change(meta(102));
  await new Promise(resolve => setImmediate(resolve));
  picker.value = "OUT";
  picker.fire("change");
  third.fire("click");
  drive.fire("click");
  entry.fire("click");
  find(n => n.cls === "dh-livebtn").fire("click");
  assert.deepEqual(launches, [[101, "ONE", 3], [102, "ONE", 1]]);
});

test("WATCH launches a recreation and JUMP IN stays the driven scored path (#14078)", async () => {
  const launches = [];
  const { D, F, S } = bootDataRealRace({
    RealRace: {
      mapField: s => s.drivers,
      replay() {},
      launch(s, opts) { launches.push(opts); return true; },
    },
    F1API: { cancelAll() {} },
  }, { monza: true, placeLabel: true });
  const drivers = [{
    code: "ONE", name: "ONE", num: 1, grid: 1, team: "T", stints: [], pits: [],
    laps: [10, 10, 10], lapStart: [0, 10, 20], lapsDone: 3,
  }];
  F.remember({
    sessionKey: 401, v: S.SCRIPT_V, t0: 100000, complete: true, laps: 3, drivers,
    trackId: "monza", session: "Race", name: "Test", weather: "dry", cautions: [], rain: [],
  });
  const ui = makeDataTabDom();
  const tab = D.create({
    ...ui, emptyMsg: t => ui.el("div", null, t), spinner: () => ui.el("div"),
    sel: { meta: { sessionKey: 401, name: "Race", type: "Race" } },
    ensureSession: async () => {}, buildPicker: () => ui.el("div"),
    teamChip: c => ui.el("span", null, c), isOpen: () => true, close() {},
  });
  const tree = await tab.loadRealRace();
  await settle();
  const script = F.cached(401);
  const rows = Array.from({ length: 160 }, (_, i) => ({ date: script.t0 + i * 500, x: i * 10, y: i * 10 }));
  tab.setTraces({
    v: F.TRACE_V, sessionKey: 401, coverage: JSON.stringify([script.t0, 30, true, [[1, false, 3]]]),
    complete: true, cars: { 1: F.packTrace(rows, script.t0) },
  });
  ui.walk(tree).find(n => n.cls === "dh-livebtn").fire("click");
  assert.equal(launches.length, 1);
  assert.equal(!!launches[0].watch, false, "JUMP IN is the driven path");
  tab.watch(script, null, 1, false);
  assert.equal(launches.length, 2);
  assert.equal(launches[1].watch, true, "WATCH is a recreation, not a driven race");
});

test("WATCH & DRIVE prints weather unavailable instead of DRY when nothing was observed (#14104)", async () => {
  const driver = (num, offset) => ({ num, code: "D" + num, name: "D " + num, team: "T", grid: num, pos: num, stints: [], pits: [2],
    laps: [10, 10, 10], lapStart: [0, 10, 20].map((t) => t + offset), lapsDone: 3 });
  const paint = async (weather) => {
    const { D, F, S } = bootDataRealRace({
      RealRace: { mapField: s => s.drivers, replay() {}, launch: () => true }, F1API: { cancelAll() {} },
    }, { monza: true, placeLabel: true });
    F.remember({ sessionKey: 14104, v: S.SCRIPT_V, t0: 100000, complete: true, laps: 3, drivers: [driver(1, 0), driver(2, 1)],
      trackId: "monza", session: "Race", name: "Test", cautions: [], weather: "dry", rain: [false, false, false, false], ...weather });
    const ui = makeDataTabDom();
    const tab = D.create({
      ...ui, emptyMsg: t => ui.el("div", null, t), spinner: () => ui.el("div"),
      sel: { meta: { sessionKey: 14104, name: "Race", type: "Race" } },
      ensureSession: async () => {}, buildPicker: () => ui.el("div"),
      teamChip: c => ui.el("span", null, c), isOpen: () => true, close() {},
    });
    const tree = await tab.loadRealRace();
    await settle();
    const nodes = ui.walk(tree);
    for (const [label, value] of [["First driver and stop", "1:2"], ["Second driver and stop", "2:2"]]) {
      const pick = nodes.find((n) => n["aria-label"] === label);
      pick.value = value;
      pick.fire("change");
    }
    const text = (start) => nodes.map((n) => n.text ?? n.textContent ?? "").find((t) => t.includes(start));
    return [text("safety car / VSC").split(" · ").at(-1), text("Observed net gap change:").split(" · ").at(-1)];
  };
  assert.deepEqual(await paint({}), ["WEATHER UNAVAILABLE", "rain data unavailable"], "a script cached before coverage was recorded");
  assert.deepEqual(await paint({ observed: { weather: null, rain: [null, null, null, null] } }), ["WEATHER UNAVAILABLE", "rain data unavailable"]);
  assert.deepEqual(await paint({ observed: { weather: "dry", rain: [null, null, false, null] } }), ["DRY", "no recorded rain overlap"]);
  assert.deepEqual(await paint({ weather: "wet", observed: { weather: "wet", rain: [null, null, true, null] } }), ["WET", "rain overlap"]);
});

test("a loading or failed picker change never claims the weekend has no race (#14473)", async () => {
  const f = cachingApi(), waiting = [];
  const deferred = () => new Promise((resolve, reject) => { waiting.push({ resolve, reject }); });
  f.api.meetings = deferred;
  f.api.sessionsForMeeting = deferred;
  const answer = async (how, value) => { waiting.shift()[how](value); await settle(); };
  const { D } = load({ F1API: f.api });
  const ui = dom();
  const el = (tag, cls, text) => Object.assign(ui.el(tag, cls, text), { classList: { toggle() {} }, removeAttribute() {} });
  const ctx = vm.createContext({
    Dom: { el }, DataTabUtils: { clear: ui.clear, openf1Years: () => [2026, 2025] }, F1API: f.api,
    I18n: { t: (_k, _v, d) => d }, Log: { info() {}, warn() {} }, Date,
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/data/session-select.js"), "utf8")
    + ";globalThis.DataSessionSelect = DataSessionSelect;", ctx, { filename: path.join(ROOT, "js/data/session-select.js") });
  let tab;
  const state = {}, gen = {};
  const picker = ctx.DataSessionSelect.create({
    state, gen, isOpen: () => true, activeTab: () => "race", cancelRealRace: () => tab.cancel(),
  });
  // A picked practice session: its weekend's sessions name the Race to open, so the body is not empty.
  const practice = { sessionKey: 101, meetingKey: 1, type: "Practice", name: "Practice 1" };
  Object.assign(picker.sel, { year: 2026, meetingKey: 1, sessionKey: 101, meta: practice, pinned: true });
  tab = D.create({
    el, clear: ui.clear, emptyMsg: (t) => el("div", "dh-empty", t), spinner: () => el("div", "dh-spinner"),
    sel: picker.sel, ensureSession: picker.ensureSession, buildPicker: picker.buildPicker, invalidateOther: picker.invalidateOther,
    teamChip: (c) => el("span", null, c), fmtDateTime: (v) => String(v), isOpen: () => true, close() {},
  });
  const tree = await tab.loadRealRace();
  let [box, body] = tree.children;
  const has = (re) => ui.walk(body).some((n) => re.test(n.textContent || ""));
  const loading = () => ui.walk(body).some((n) => n.cls === "dh-spinner");
  const NO_RACE = /No race timing published/, FAILED = /Couldn't load race timing/;
  const gp = ui.walk(box).filter((n) => n.tag === "select")[0];
  const button = (text) => ui.walk(box).find((n) => n.tag === "button" && n.textContent === text);
  const meetings = [{ meetingKey: 1, name: "One", dateStart: "2026-03-01" }, { meetingKey: 2, name: "Two", dateStart: "2026-04-01" }];
  const isLoading = (when) => { assert.ok(loading(), when + ": loading"); assert.ok(!has(NO_RACE) && !has(FAILED), when + ": no verdict yet"); };
  const isFailed = (when) => { assert.ok(has(FAILED), when + ": the load failure"); assert.ok(!has(NO_RACE) && !loading(), when + ": only the failure"); };

  // Opening asks for the meetings (picker) and the weekend's sessions (body), then the picker's own sessions.
  const [forA, forB] = waiting.splice(0);
  for (const w of [forA, forB]) w.resolve([]);
  await settle();
  waiting.length = 0;

  for (const id of ["live", "telemetry", "results"]) { state[id] = { node: id }; gen[id] = 1; }
  gp.value = "2";
  gp.fire("change");
  isLoading("a pending GP change");
  for (const id of ["live", "telemetry", "results"]) {
    assert.equal(state[id], null, id + " drops the old session while the pick is still pending (#14533)");
    assert.equal(gen[id], 2, id + ": a load in flight for the old session is retired");
  }
  await answer("reject", new Error("offline"));
  isFailed("a failed GP change");
  // Leaving and coming back with nothing picked: the new picker loads its lists again.
  [box, body] = (await tab.loadRealRace()).children;
  isLoading("a tab reopened after a failed pick");
  await answer("reject", new Error("offline"));
  isFailed("a reopened tab whose lists fail");
  await tab.loadRealRace();
  const stale = waiting.shift();
  const again = tab.loadRealRace();
  stale.reject(new Error("late"));
  [box, body] = (await again).children;
  assert.ok(body, "a late failure from the tab just left does not blank the new one");
  isLoading("a tab reopened over a late failure");
  await answer("resolve", meetings);
  isLoading("the reopened tab's sessions still pending");
  await answer("reject", new Error("offline"));
  isFailed("the reopened tab's failed sessions");
  button("RETRY").fire("click");
  isLoading("a retried GP change");
  await answer("resolve", []);
  assert.ok(has(NO_RACE), "a weekend that answered without sessions still says no race timing");
  assert.ok(!loading() && !has(FAILED));

  button("2025").fire("click");
  isLoading("a pending year change");
  await answer("reject", new Error("offline"));
  isFailed("a failed year change");
  button("RETRY").fire("click");
  await answer("resolve", meetings);
  isLoading("the year's sessions still pending");
  await answer("resolve", [{ sessionKey: 201, meetingKey: 2, type: "Race", name: "Race", dateStart: "2026-04-01T12:00:00Z" }]);
  assert.ok(has(NO_RACE), "a race whose timing is not published still says so");
  assert.ok(!loading() && !has(FAILED));
});

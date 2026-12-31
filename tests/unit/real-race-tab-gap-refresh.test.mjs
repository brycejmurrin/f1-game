/* WATCH recording-gap cache (#2465).
 *
 * A complete IndexedDB recording may still contain an interior hole. An explicit
 * refresh must bypass memory, IndexedDB and the raw API cache and replace that
 * hole. A pit-stop hole and a red-flag hole stay in the recording: they are
 * stoppages, not a failed download.
 *
 * Run: node --test tests/unit/real-race-tab-gap-refresh.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { bootDataRealRace, makeDataTabDom } from "../helpers/data-tab-dom.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const host = (v) => JSON.parse(JSON.stringify(v));
const load = (extra = {}) => bootDataRealRace(extra, { float32: true, placeLabel: true });

function idb(records) {
  return { open() {
    const rq = {};
    queueMicrotask(() => {
      rq.result = { transaction() {
        const tx = {};
        const request = (value) => {
          const r = {};
          queueMicrotask(() => { r.result = structuredClone(value); r.onsuccess?.(); });
          return r;
        };
        tx.objectStore = () => ({
          get: (k) => request(records.get(k)),
          put: (v, k) => { records.set(k, structuredClone(v)); return request(k); },
        });
        setImmediate(() => tx.oncomplete?.());
        return tx;
      } };
      rq.onsuccess();
    });
    return rq;
  } };
}

function gapScript() {
  const t0 = 1_000_000;
  return {
    sessionKey: 2465, t0, complete: true, laps: 1, name: "Gap Grand Prix", session: "Race",
    weather: "dry", circuit: "Monza", country: "Italy", trackId: "monza", year: 2026,
    cautions: [{ level: 4, from: 1, to: 1, cause: "RED FLAG", tFrom: 50, tTo: 550 }],
    drivers: [
      { num: 1, code: "STL", name: "Stale", team: "A", grid: 1, pos: 1, stints: [], pits: [], lapStart: [0], laps: [600] },
      { num: 2, code: "PIT", name: "Pit", team: "B", grid: 2, pos: 2, stints: [], pits: [1], pitT: [50], pitDur: [500], lapStart: [0], laps: [600] },
      { num: 3, code: "RED", name: "Red", team: "C", grid: 3, pos: 3, stints: [], pits: [], lapStart: [0], laps: [600] },
    ],
  };
}

/** 0..50 and 550..600: 102 samples, one interior hole. Dense is one sample per second. */
function rows(num, repair) {
  const hole = num !== 1 || !repair;
  const ts = hole
    ? [...Array(51).keys(), ...Array.from({ length: 51 }, (_, i) => 550 + i)]
    : Array.from({ length: 601 }, (_, i) => i);
  return ts.map((t) => ({ date: 1_000_000 + t * 1000, x: 100 + t, y: 200 + t }));
}

test("explicit refresh replaces a stale interior gap and keeps pit and red-flag gaps", async () => {
  const records = new Map(), requests = [];
  let repair = false, rejectStale = false;
  const script = gapScript();
  const { D, S, F } = load({ indexedDB: idb(records), F1API: { locationData: async (_key, num, _start, _end, options) => {
    requests.push({ num, options });
    if (rejectStale && num === 1) throw new Error("offline");
    return rows(num, repair);
  } } });

  const first = await F.fetchTraces(script);
  assert.equal(first.complete, true, "an interior hole is still a usable recording, including a pit stop and a red flag");
  const gapsOf = (tr, num) => host(S.traceDetails(script, tr).find((d) => d.num === num).gaps);
  assert.deepEqual(gapsOf(first, 1), [[50, 550]], "the stale hole is disclosed");
  assert.deepEqual(gapsOf(first, 2), [[50, 550]], "the pit-stop hole is kept");
  assert.deepEqual(gapsOf(first, 3), [[50, 550]], "the red-flag hole is kept");
  assert.deepEqual(host(first.failed), []);

  const cached = await F.fetchTraces(script, null, first);
  assert.equal(requests.length, 3, "a later open reuses the persisted recording");
  assert.deepEqual(gapsOf(cached, 1), [[50, 550]]);

  repair = true;
  const fixed = await F.fetchTraces(script, null, first, { refresh: true });
  assert.equal(requests.length, 6, "refresh asks the API again for every car");
  assert.ok(requests.slice(3).every((r) => r.options && r.options.cache === false), "refresh bypasses the raw API cache");
  assert.deepEqual(gapsOf(fixed, 1), [], "the repaired feed replaces the stale hole");
  assert.deepEqual(gapsOf(fixed, 2), [[50, 550]], "refresh does not invent positions across a pit stop");
  assert.deepEqual(gapsOf(fixed, 3), [[50, 550]], "refresh does not invent positions across a red flag");
  assert.equal(fixed.complete, true);
  assert.deepEqual(gapsOf(records.get("2465"), 1), [], "the repaired recording replaces the persisted one");

  await F.fetchTraces(script);
  assert.equal(requests.length, 6, "the next open reuses the repaired recording");

  rejectStale = true;
  await assert.rejects(F.fetchTraces(script, null, fixed, { refresh: true }), /refresh did not load every car/);
  assert.deepEqual(gapsOf(records.get("2465"), 1), [], "a failed refresh leaves the playable recording in place");
});

function dom() {
  return makeDataTabDom("tab");
}

test("the positions control offers refresh while WATCH stays available", async () => {
  const records = new Map();
  let requests = 0;
  const script = gapScript();
  script.v = 6;
  const store = new Map();
  const { D, S, F } = load({
    indexedDB: idb(records),
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
      key: () => null,
      length: 0,
    },
    Tracks: { LIST: [{ id: "monza", name: "MONZA" }] },
    RealRace: { replay() {} },
    F1API: { locationData: async (_k, num) => { requests++; return rows(num, requests > 3); }, cancelAll() {} },
  });
  await F.fetchTraces(script);
  F.remember(script);
  const ui = dom();
  const tab = D.create({
    el: ui.el, clear: ui.clear, emptyMsg: (t) => ui.el("div", null, t), spinner: () => ui.el("div"),
    sel: { meta: { sessionKey: script.sessionKey, name: "Race", type: "Race" } },
    ensureSession: () => Promise.resolve(), buildPicker: () => ui.el("div"),
    teamChip: (c) => ui.el("span", null, c), fmtDateTime: (v) => String(v),
    isOpen: () => true, close() {},
  });
  const tree = await tab.loadRealRace();
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const nodes = ui.walk(tree);
  const refresh = nodes.find((n) => n.tag === "button" && n.textContent === "REFRESH POSITIONS · ABOUT 60 MB");
  assert.ok(refresh, "a saved recording with an interior gap offers an explicit refresh");
  assert.equal(refresh.hidden, false);
  assert.match(refresh["aria-label"], /60 megabytes/);
  const watch = nodes.find((n) => n.tag === "button" && String(n.textContent).startsWith("WATCH FROM"));
  assert.ok(watch);
  assert.equal(watch.disabled, false, "a pit or red-flag gap does not disable WATCH");
  const before = requests;
  refresh.fire("click");
  await tab.positionsSettled();
  assert.equal(requests, before + 3, "the refresh control downloads the field again");
  assert.equal(tab.traces().complete, true);
});

// H3-10 (2026-10-22): WATCH STOP DUEL set seatCode to the first duellist even
// with no roster seat, and RealRace.stage() refuses an unseated code.
test("WATCH STOP DUEL follows a SEATED duellist, never an unseated one", async () => {
  const records = new Map(), launched = [];
  let launchOk = true;
  const driver = (num, offset) => ({ num, code: "D" + num, name: "Driver " + num, team: "T", grid: num, pos: num,
    laps: [10, 10, 10, 10, 10], lapStart: [0, 10, 20, 30, 40].map((t) => t + offset), lapsDone: 5, pits: [2],
    stints: [{ c: "SOFT", from: 1, to: 2 }, { c: "HARD", from: 3, to: 5 }] });
  const script = { sessionKey: 3101, t0: 1_000_000, complete: true, laps: 5, name: "Duel Grand Prix", session: "Race",
    weather: "dry", circuit: "Monza", country: "Italy", trackId: "monza", year: 2026, v: 6,
    cautions: [], rain: [false, false, false], drivers: [driver(1, 2), driver(2, 0)] };
  const store = new Map();
  const { D, S, F } = load({
    indexedDB: idb(records),
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k), key: () => null, length: 0 },
    Tracks: { LIST: [{ id: "monza", name: "MONZA" }] },
    RealRace: { replay() {}, mapField: () => [{ num: 2 }], launch: (_s, o) => { launched.push(o.seat); return launchOk; } },
    F1API: { locationData: async (_k, num) => rows(num, true), cancelAll() {} },
  });
  await F.fetchTraces(script);
  F.remember(script);
  const ui = dom();
  const tab = D.create({
    el: ui.el, clear: ui.clear, emptyMsg: (t) => ui.el("div", null, t), spinner: () => ui.el("div"),
    sel: { meta: { sessionKey: script.sessionKey, name: "Race", type: "Race" } },
    ensureSession: () => Promise.resolve(), buildPicker: () => ui.el("div"),
    teamChip: (c) => ui.el("span", null, c), fmtDateTime: (v) => String(v),
    isOpen: () => true, close() {},
  });
  const tree = await tab.loadRealRace();
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const nodes = ui.walk(tree);
  const picks = nodes.filter((n) => n.tag === "select" && /driver and stop/.test(n["aria-label"] || ""));
  assert.equal(picks.length, 2);
  picks[0].value = "1:2"; picks[1].value = "2:2";            // D1 has no roster seat, D2 has one
  picks[0].fire("change");
  const action = nodes.find((n) => n.tag === "button" && n.textContent === "WATCH STOP DUEL");
  assert.equal(action.disabled, false, "the duel is available");
  action.fire("click");
  for (let i = 0; i < 40 && !launched.length; i++) await new Promise((r) => setImmediate(r));
  await tab.positionsSettled();
  for (let i = 0; i < 20 && !launched.length; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(launched, ["D2"], "the replay follows the seated duellist");
  launchOk = false;
  launched.length = 0;
  tab.setSeat("D2");
  tab.setStartLap(1);
  picks[0].value = "1:2"; picks[1].value = "2:2";
  picks[0].fire("change");
  action.fire("click");
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
  launchOk = true;
  launched.length = 0;
  tab.jumpIn(script, "D2");
  assert.deepEqual(launched, ["D2"], "#8160: a refused pit duel must not change the next JUMP IN seat");
});

test("Retry and Watch keeps the original seat through a failure and a partial response", async () => {
  const script = { ...gapScript(), v: 6, sessionKey: 2466 };
  const launched = [];
  let missing = new Set([1, 2, 3]);
  const store = new Map();
  const { D, S, F } = load({
    localStorage: {
      getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value),
      removeItem: (key) => store.delete(key), key: () => null, length: 0,
    },
    Tracks: { LIST: [{ id: "monza", name: "MONZA" }] },
    RealRace: { replay() {}, launch: (_script, options) => { launched.push(options); return true; } },
    F1API: {
      locationData: async (_key, num) => {
        if (missing.has(num)) throw new Error("feed unavailable");
        return rows(num, true);
      },
      cancelAll() {},
    },
  });
  F.remember(script);
  const ui = dom();
  const tab = D.create({
    el: ui.el, clear: ui.clear, emptyMsg: (text) => ui.el("div", null, text), spinner: () => ui.el("div"),
    sel: { meta: { sessionKey: script.sessionKey, name: "Race", type: "Race" } },
    ensureSession: () => Promise.resolve(), buildPicker: () => ui.el("div"),
    teamChip: (code) => ui.el("span", null, code), fmtDateTime: String,
    isOpen: () => true, close() {},
  });
  const tree = await tab.loadRealRace();
  await new Promise((resolve) => setImmediate(resolve));
  const button = (label) => ui.walk(tree).find((node) => node.tag === "button" && node.textContent === label);
  tab.setSeat("PIT");
  button("HIGHLIGHTS").fire("click");
  await tab.positionsSettled();
  assert.equal(launched.length, 0);

  tab.setSeat("RED");
  missing = new Set([2]);
  button("RETRY AND WATCH").fire("click");
  await tab.positionsSettled();
  assert.equal(launched.length, 0, "a partial response gives the player an explicit choice");
  assert.equal(button("WATCH WITH PARTIAL POSITIONS").hidden, false);

  missing.clear();
  button("RETRY AND WATCH").fire("click");
  await tab.positionsSettled();
  assert.equal(launched.length, 1);
  assert.equal(launched[0].seat, "PIT");
  assert.equal(launched[0].reel, true);
});

// #11523 H4: cancel(), a picker change and a refreshed script share one abandon-download
// reset. Each path leaves the same download state; only REFRESH THIS SESSION drops a
// complete recording (its script is replaced), the other two keep it.
test("the three abandon-download paths leave the same state; only a refresh drops complete traces", async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/openf1-baku-2026-race.json"), "utf8"));
  const raw = { ...host(fixture), session: { ...fixture.session, meeting_name: fixture.meeting_name } };
  const endpoints = { sessions: [raw.session], drivers: raw.drivers, laps: raw.laps, stints: raw.stints,
    pit: raw.pits, overtakes: raw.overtakes, race_control: raw.raceControl, weather: raw.weather,
    session_result: raw.result, position: raw.positions, team_radio: raw.teamRadio };
  const TRACKS = [{ id: "baku", name: "BAKU" }];
  let cancels = 0;
  const { D, S, F, findTeam } = bootDataRealRace({
    Tracks: { LIST: TRACKS },
    localStorage: makeStorage(new Map()),
    RealRace: { replay() {} },
    F1API: { OPENF1: "https://api.openf1.org/v1",
      request: async (url) => endpoints[new URL(url).pathname.split("/").at(-1)] || [],
      meetings: async () => [], locationData: () => new Promise(() => {}), cancelAll() { cancels++; } },
  }, { float32: true, placeLabel: true, teams: true });
  const script = S.build(raw, findTeam, TRACKS);
  F.remember(script);
  const meta = { sessionKey: script.sessionKey, name: "Race", type: "Race" };
  const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

  const paths = {
    cancel: { keepsTraces: true, run: (h) => h.tab.cancel() },
    picker: { keepsTraces: true, run: (h) => h.pick({ sessionKey: null }) },
    refresh: { keepsTraces: false, run: async (h) => {
      h.ui.walk(h.tree).find((n) => n.tag === "button" && n.textContent === "REFRESH THIS SESSION").onclick();
      await flush();
    } },
  };
  for (const [name, row] of Object.entries(paths)) {
    const ui = makeDataTabDom("tab");
    let pick = null;
    const tab = D.create({
      el: ui.el, clear: ui.clear, emptyMsg: (t) => ui.el("div", null, t), spinner: () => ui.el("div"),
      sel: { meta }, ensureSession: () => Promise.resolve(), buildPicker: (fn) => { pick = fn; return ui.el("div"); },
      teamChip: (c) => ui.el("span", null, c), fmtDateTime: String, findTeam, isOpen: () => true, close() {},
    });
    const tree = await tab.loadRealRace();
    await flush();
    tab.loadTraces(script, null, () => {});   // a download in flight with a queued WATCH
    const complete = tab.setTraces({ complete: true, cars: {}, failed: [] });
    const { loading, queuedGo, replayUi: oldUi, bodyGen, requestGen } = tab._resetState();
    assert.ok(loading && queuedGo && oldUi, name + ": a download with a queued WATCH is running first");
    const cancelsBefore = cancels;
    await row.run({ tab, pick, ui, tree });
    const st = tab._resetState();
    assert.ok(cancels > cancelsBefore, name + ": queued OpenF1 requests are dropped");
    assert.deepEqual(host({ loading: st.loading, bodyFetch: st.bodyFetch, refreshing: st.refreshing, queuedGo: st.queuedGo,
      traceError: st.traceError, partialTraces: st.partialTraces }),
    { loading: null, bodyFetch: 0, refreshing: null, queuedGo: null, traceError: "", partialTraces: null }, name + ": the download state is cleared");
    assert.notEqual(st.replayUi, oldUi, name + ": the old replay row is released");
    assert.ok(st.bodyGen > bodyGen && st.requestGen > requestGen, name + ": both generations move on");
    assert.equal(st.traces === complete, row.keepsTraces, name + (row.keepsTraces ? ": keeps" : ": drops") + " the complete recording");
  }
});

// #14978: the row promised SAVED ON THIS DEVICE and ended on READY when the save had failed.
test("positions that could not be saved are ready, and the status says they were not saved", async () => {
  const script = gapScript();
  script.v = 6; script.cautions = [];
  for (const d of script.drivers) { d.pits = []; delete d.pitT; delete d.pitDur; }
  const records = new Map();
  let full = true;
  const db = idb(records), open = db.open;
  db.open = () => {   // storage full: every readwrite transaction aborts
    const rq = open();
    queueMicrotask(() => {
      const transaction = rq.result.transaction;
      rq.result.transaction = (st, mode) => {
        if (!full || mode !== "readwrite") return transaction(st, mode);
        const tx = { error: Object.assign(new Error("full"), { name: "QuotaExceededError" }), objectStore: () => ({ get: () => ({}) }) };
        setImmediate(() => tx.onabort?.());
        return tx;
      };
    });
    return rq;
  };
  const { D, F } = load({
    indexedDB: db,
    localStorage: makeStorage(),
    Tracks: { LIST: [{ id: "monza", name: "MONZA" }] },
    RealRace: { replay() {} },
    F1API: { locationData: async () => Array.from({ length: 601 }, (_, t) => ({ date: 1_000_000 + t * 1000, x: 100 + t, y: 200 + t })), cancelAll() {} },
  });
  F.remember(script);
  const ui = dom();
  const tab = D.create({
    el: ui.el, clear: ui.clear, emptyMsg: (t) => ui.el("div", null, t), spinner: () => ui.el("div"),
    sel: { meta: { sessionKey: script.sessionKey, name: "Race", type: "Race" } },
    ensureSession: () => Promise.resolve(), buildPicker: () => ui.el("div"),
    teamChip: (c) => ui.el("span", null, c), fmtDateTime: (v) => String(v),
    isOpen: () => true, close() {},
  });
  const tree = await tab.loadRealRace();
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const nodes = ui.walk(tree);
  const text = () => nodes.map((n) => String(n.textContent || "")).filter((t) => /^REAL POSITIONS/.test(t));
  assert.deepEqual(text(), ["REAL POSITIONS · ABOUT 60 MB ON FIRST LOAD · SAVED ON THIS DEVICE"]);
  nodes.find((n) => n.tag === "button" && n.textContent === "LOAD POSITIONS").fire("click");
  await tab.positionsSettled();
  assert.equal(records.size, 0, "nothing reached the device");
  assert.deepEqual(text(), ["REAL POSITIONS READY · NOT SAVED ON THIS DEVICE · 3 CARS"]);
  full = false;
});

// #15791: a bare "P1" under the winner's name read as a finishing place.
test("the DRIVER picker labels its number as the grid position", async () => {
  const script = gapScript();
  script.v = 6;
  script.drivers[0].grid = 2;   // STL won from P2
  script.drivers[1].grid = 1;
  script.drivers[2].grid = null;
  const store = new Map();
  const { D, F } = load({
    indexedDB: idb(new Map()),
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k), key: () => null, length: 0 },
    Tracks: { LIST: [{ id: "monza", name: "MONZA" }] },
    RealRace: { replay() {}, mapField: () => [{ num: 1 }, { num: 2 }, { num: 3 }] },
    F1API: { locationData: async () => [], cancelAll() {} },
  });
  F.remember(script);
  const ui = dom();
  const tab = D.create({
    el: ui.el, clear: ui.clear, emptyMsg: (t) => ui.el("div", null, t), spinner: () => ui.el("div"),
    sel: { meta: { sessionKey: script.sessionKey, name: "Race", type: "Race" } },
    ensureSession: () => Promise.resolve(), buildPicker: () => ui.el("div"),
    teamChip: (c) => ui.el("span", null, c), fmtDateTime: (v) => String(v), isOpen: () => true, close() {},
  });
  const tree = await tab.loadRealRace();
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const pick = ui.walk(tree).find((n) => n.tag === "select" && n["aria-label"] === "DRIVER");
  const options = ui.walk(pick).filter((n) => n.tag === "option");
  assert.deepEqual(options.map((o) => o.textContent), ["GRID P2 · STL · Stale", "GRID P1 · PIT · Pit", "RED · Red"]);
  assert.deepEqual(options.map((o) => o.value), ["STL", "PIT", "RED"], "the seat values are unchanged");
});

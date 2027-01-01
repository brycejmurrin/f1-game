// #9510: the telemetry popup's lap-context panel. m1 (#9490 row 3): a stint with no compound printed
// "Tyres: null". m2 (#9471): the panel started its six requests (one an all-driver `location` window)
// when built, open or not; it now starts them when the <details> opens, and a cancelled load is not cached.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function setup(request, clock = Date) {
  const dom = makeDom();
  const context = vm.createContext({ Date: clock, Promise, Number, Object, JSON, Blob: class {},
    F1API: { OPENF1: "https://openf1.test/v1", request } });
  seedLog(context);
  for (const file of ["js/core/mat4.js", "js/data/telemetry-model.js", "js/data/telemetry-context.js"])
    vm.runInContext(readFileSync(file, "utf8"), context, { filename: absSrc(file) });
  const el = (tag, cls, text) => {
    const node = dom.document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  };
  return { dom, el, C: vm.runInContext("DataTelemetryContext", context) };
}
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const lines = (node) => node.querySelectorAll("p").map((p) => p.textContent);
const lane = () => ({ sessionKey: 9122, d: { num: 1, name: "Driver" },
  lap: { dateStart: "2023-07-08T15:14:00Z", lapDuration: 90, lapNumber: 25 } });

test("m1: a stint without a compound reads 'unknown', never 'Tyres: null'", async () => {
  const { el, C } = setup(() => Promise.resolve([]));
  const tel = lane();
  const summary = { tyre: { compound: null, ageAtStintStart: 2, lapsSinceStintStart: 3, stint: 1 }, weatherAtStart: null,
    weatherAgeSeconds: null, weatherDuringLap: [], eventsDuringLap: [], deletionReported: null, sectorSumErrorSeconds: null,
    speedTraps: { sector1: null, sector2: null, speedTrap: null }, carQuality: { samples: 0, maxGapSeconds: null },
    locationQuality: { samples: 0, maxGapSeconds: null }, traffic: { observations: [] } };
  tel.contextPromise = Promise.resolve({ sources: {}, summary });
  const box = C.panel(tel, el);
  await flush();
  assert.equal(lines(box)[0], "Tyres: unknown · age at stint start: 2 laps · 3 laps since stint start");
  assert.deepEqual(lines(box).filter((l) => l.split(" ").some((w) => w.startsWith("null"))), [], "no line prints null");
});

test("m2: the panel requests nothing until it opens; a cancelled load is refetched on reopen", async () => {
  const urls = [];
  let cancel = true;
  const { dom, el, C } = setup((url) => {
    urls.push(url);
    return cancel ? Promise.reject(Object.assign(new Error("cancelled"), { cancelled: true })) : Promise.resolve([]);
  });
  const tel = lane();
  const box = C.panel(tel, el);
  await flush();
  assert.deepEqual(urls, [], "building the panel starts no request");
  assert.equal(tel.contextPromise, undefined);
  box.open = true; dom.dispatch(box, { type: "toggle" });
  assert.equal(C.pending(), 1, "an open panel's load is counted while in flight");
  await flush();
  assert.equal(urls.filter((u) => u.includes("/location?")).length, 1, "opening starts the traffic window once");
  assert.equal(C.pending(), 0);
  assert.equal(tel.contextPromise, null, "a cancelled load is not cached as 'unavailable'");
  cancel = false;
  const again = C.panel(tel, el);
  again.open = true; dom.dispatch(again, { type: "toggle" });
  await flush();
  assert.equal(urls.filter((u) => u.includes("/location?")).length, 2, "the reopened panel refetches");
  assert.ok(tel.contextPromise, "a completed load is reused");
  assert.equal(lines(again)[0], "Tyres: unavailable or ambiguous stint");
});

test("#11020: panel paints in-lap weather and location sample quality", async () => {
  const { el, C } = setup(() => Promise.resolve([]));
  const start = Date.parse("2023-07-08T15:14:00Z");
  const during = [{ date: new Date(start + 5000).toISOString(), track_temperature: 99, rainfall: 1 }];
  const locationQuality = { samples: 7, maxGapSeconds: 0.4 };
  const summary = {
    tyre: null, weatherAtStart: { track_temperature: 27, air_temperature: 25, rainfall: 0 }, weatherAgeSeconds: 20,
    weatherDuringLap: during, eventsDuringLap: [], deletionReported: null, sectorSumErrorSeconds: 0,
    speedTraps: { sector1: null, sector2: null, speedTrap: null },
    carQuality: { samples: 2, maxGapSeconds: 1.5 }, locationQuality, traffic: { observations: [] },
  };
  const tel = lane();
  tel.contextPromise = Promise.resolve({ sources: {}, summary });
  const box = C.panel(tel, el);
  await flush();
  const L = lines(box);
  const last = during[during.length - 1];
  assert.equal(L.find((l) => l.startsWith("In-lap weather:")),
    "In-lap weather: " + during.length + " samples · last track " + last.track_temperature + " °C · rainfall " + last.rainfall);
  assert.equal(L.find((l) => l.startsWith("Location samples:")),
    "Location samples: " + locationQuality.samples + " · largest gap " + locationQuality.maxGapSeconds + " s");
});

test("#16313: a context cached 1 h after the lap is refetched 7 h after the lap", async () => {
  const lapStart = Date.parse("2023-07-08T15:14:00Z");
  const lapEnd = lapStart + 90 * 1000;
  let now = lapEnd + 3600_000;
  class FakeDate extends Date {
    constructor(...a) { super(...(a.length ? a : [now])); }
    static now() { return now; }
  }
  const cache = new Map();
  let fetches = 0;
  const request = (url, ttl) => {
    const hit = cache.get(url);
    if (hit && now - hit.t < ttl) return Promise.resolve(hit.data);
    fetches++;
    const data = [{ date: new Date(lapStart).toISOString() }];
    cache.set(url, { t: now, data });
    return Promise.resolve(data);
  };
  const { C } = setup(request, FakeDate);
  const tel = { sessionKey: 9122, d: { num: 1, name: "Driver" },
    lap: { dateStart: "2023-07-08T15:14:00Z", lapDuration: 90, lapNumber: 25 } };
  await C.load(tel);
  const first = fetches;
  assert.equal(first, 6, "six OpenF1 channels on first load");
  now = lapEnd + 7 * 3600_000;
  await C.load(tel);
  assert.ok(fetches > first, "pre-freeze cache is stale once the lap is 7 h old; context refetches");
});

test("traffic parses each timestamp once and keeps UTC order and the earlier equidistant sample", () => {
  let parses = 0;
  const { C } = setup(null, { parse(date) { parses++; return Date.parse(date); } });
  const row = (driver_number, ms, x) => ({ driver_number, date: new Date(ms).toISOString(), x, y: 1 });
  const data = [
    row(1, 2000, 10), row(2, 1500, 11), row(2, 500, 13),
    { driver_number: 2, x: 10, y: 1 }, { ...row(2, 1000, 0), y: 0 },
    row(1, 1000, 10), row(1, 2001, 10), { ...row(2, 1000, 10), date: "bad" },
  ];
  const { observations } = C.traffic(lane(), data, 1000, 2001);
  assert.deepEqual(Array.from(observations, o => ({ ...o })), [
    { date: 1000, driverNumber: 2, distanceSourceUnits: 3, timestampSkewSeconds: 0.5 },
    { date: 2000, driverNumber: 2, distanceSourceUnits: 1, timestampSkewSeconds: 0.5 },
  ]);
  assert.equal(parses, data.length);
});

test("weather and race control parse each source date once and retain the original rows", () => {
  const tel = lane(), start = Date.parse(tel.lap.dateStart);
  const before = { date: new Date(start - 1000).toISOString() };
  const during = { date: new Date(start + 1000).toISOString() };
  const events = [{ ...during, message: "DELETED" }, { ...during, message: "REINSTATED" }]
    .map(r => ({ ...r, driver_number: 1, lap_number: 25 }));
  let parses = 0;
  const { C } = setup(null, { parse(date) {
    if (date !== tel.lap.dateStart) parses++;
    return Date.parse(date);
  } });
  const summary = C.summarize(tel, { stints: { rows: [] }, traffic: { rows: [] },
    weather: { rows: [during, {}, before] }, raceControl: { rows: events } });
  assert.equal(summary.weatherAtStart, before);
  assert.equal(summary.weatherAgeSeconds, 1);
  assert.deepEqual(Array.from(summary.weatherDuringLap), [during]);
  assert.deepEqual(Array.from(summary.eventsDuringLap), events);
  assert.equal(summary.deletionReported, false);
  assert.equal(parses, 5);
});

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

function setup(request) {
  const dom = makeDom();
  const context = vm.createContext({ Date, Promise, Number, Object, JSON, Blob: class {},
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
const text = (node) => node.querySelectorAll("p").map((p) => p.textContent).join("\n");
const lane = () => ({ sessionKey: 9122, d: { num: 1, name: "Driver" },
  lap: { dateStart: "2023-07-08T15:14:00Z", lapDuration: 90, lapNumber: 25 } });

test("m1: a stint without a compound reads 'unknown', never 'Tyres: null'", async () => {
  const { el, C } = setup(() => Promise.resolve([]));
  const tel = lane();
  const summary = { tyre: { compound: null, ageAtStintStart: 2, lapsSinceStintStart: 3, stint: 1 }, weatherAtStart: null,
    weatherAgeSeconds: null, eventsDuringLap: [], deletionReported: null, sectorSumErrorSeconds: null,
    speedTraps: { sector1: null, sector2: null, speedTrap: null }, carQuality: { samples: 0, maxGapSeconds: null },
    traffic: { observations: [] } };
  tel.contextPromise = Promise.resolve({ sources: {}, summary });
  const box = C.panel(tel, el);
  await flush();
  assert.match(text(box), /^Tyres: unknown · age at stint start: 2 laps/m);
  assert.doesNotMatch(text(box), /null/);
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
  assert.match(text(again), /^Tyres: unavailable or ambiguous stint/m);
});

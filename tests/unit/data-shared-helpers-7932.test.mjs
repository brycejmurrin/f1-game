// #7932: shared helpers for the Data Hub and its tabs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { seedDom } from "../helpers/seed-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedNativeDownload } from "../helpers/seed-native-download.mjs";

function host(extra = {}) {
  const clicks = [], revoked = [], timers = [];
  const a = { click() { clicks.push(this.download); }, remove() {} };
  const ctx = vm.createContext({
    document: { createElement: () => a, body: { appendChild() {} } },
    URL: { createObjectURL: () => "blob:x", revokeObjectURL: (u) => revoked.push(u) },
    setTimeout: (fn, ms) => { timers.push(ms); fn(); },
    window: { devicePixelRatio: 2 }, ...extra,
  });
  seedDom(ctx);
  seedNativeDownload(ctx);
  for (const f of ["js/data/tab-utils.js", "js/data/real-race-script.js"]) {
    try { vm.runInContext(readFileSync(f, "utf8").replace(/^const\b/m, "var"), ctx, { filename: absSrc(f) }); } catch (e) { if (f.endsWith("tab-utils.js")) throw e; }
  }
  return { ctx, clicks, revoked, timers };
}

test("DataTabUtils.saveBlob: anchor click and one revoke without NativeDownload", async () => {
  const h = host();
  await vm.runInContext("DataTabUtils", h.ctx).saveBlob({}, "f.json");
  assert.deepEqual(h.clicks, ["f.json"]); assert.deepEqual(h.revoked, ["blob:x"]); assert.deepEqual(h.timers, [30000]);
});

test("DataTabUtils.saveBlob: native path saves once and clicks nothing", async () => {
  const saved = [];
  const h = host({ NativeDownload: { viable: () => true, saveBlob: async (b, n) => { saved.push(n); } } });
  await vm.runInContext("DataTabUtils", h.ctx).saveBlob({}, "g.ics");
  assert.deepEqual(saved, ["g.ics"]); assert.equal(h.clicks.length, 0); assert.equal(h.revoked.length, 0);
});

test("DataTabUtils.driverLabel / driverIndex / canvasRatio / staleTracker", () => {
  const U = vm.runInContext("DataTabUtils", host().ctx);
  assert.equal(U.driverLabel({ code: "VER" }, 1), "VER");
  assert.equal(U.driverLabel({}, 44), "#44");
  assert.equal(U.driverLabel(undefined, 44), "#44");
  assert.equal(U.driverLabel({}, null), "—");
  assert.equal(U.driverLabel({}, undefined), "—");
  assert.deepEqual(Object.keys(U.driverIndex([{ num: 1 }, { num: null }, null, { num: 4 }])), ["1", "4"]);
  assert.equal(U.canvasRatio(1, 2), 2);          // dpr 2, cap 2
  assert.equal(U.canvasRatio(2, 3, 1), 3);       // capped at 3
  assert.equal(U.canvasRatio(0.1, 3, 1), 1);        // floor 1
  assert.equal(U.staleTracker().since(), null);   // no F1API: tracks nothing
});

test("DataTabUtils owns the one LIVE_PAD_MS / RACE_MS live.js and schedule.js read", async () => {
  const U = vm.runInContext("DataTabUtils", host().ctx);
  assert.deepEqual([U.LIVE_PAD_MS, U.RACE_MS], [30 * 60 * 1000, 4 * 3600 * 1000]);
  const { readFile } = await import("node:fs/promises");
  for (const f of ["live", "schedule"]) {
    const src = await readFile(new URL(`../../js/data/${f}.js`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /(const|let|var) (LIVE_PAD_MS|RACE_MS)\s*=/, f + ".js declares no copy");
  }
});

test("DataTabUtils.findTeam preserves ordered aliases and unmatched fallbacks", () => {
  const racingBulls = { short: "RB" };
  const redBull = { short: "RBR" };
  const audi = { short: "AUD" };
  const U = vm.runInContext("DataTabUtils", host({ Teams: { LIST: [redBull, racingBulls, audi] } }).ctx);
  assert.equal(U.findTeam("VISA Cash App Racing Bulls / Red Bull"), racingBulls);
  assert.equal(U.findTeam("Oracle Red Bull Racing"), redBull);
  assert.equal(U.findTeam("Sauber Motorsport"), audi);
  // OpenF1's names in the picker's first seasons (#15340): 2024 "RB", 2023 "AlphaTauri" and "Alfa Romeo".
  assert.equal(U.findTeam("RB"), racingBulls);
  assert.equal(U.findTeam(" rb "), racingBulls);
  assert.equal(U.findTeam("AlphaTauri"), racingBulls);
  assert.equal(U.findTeam("Alfa Romeo"), audi);
  assert.equal(U.findTeam("Red Bull Racing"), redBull);
  assert.equal(U.findTeam("Forbes Racing"), null, "\"rb\" inside another name is no match");
  assert.equal(U.findTeam("unknown team"), null);
  assert.equal(U.findTeam(undefined), null);
  assert.equal(vm.runInContext("DataTabUtils.findTeam('Red Bull')", host().ctx), null);
});

test("DataTabUtils team colors preserve channel rounding, fallbacks and contrast cutoff", () => {
  const U = vm.runInContext("DataTabUtils", host().ctx);
  assert.equal(U.cssColor(null), "rgb(128,128,128)");
  assert.equal(U.cssColor([0.25, 0.5, 1]), "rgb(64,128,255)");
  assert.equal(U.textColorOn(null), "#000");
  assert.equal(U.textColorOn([0, 0, 0]), "#fff");
  assert.equal(U.textColorOn([1, 1, 1]), "#000");
});

test("offsetHours: signed, half-hour offsets and a missing value", () => {
  const S = vm.runInContext("DataRealRaceScript", host().ctx);
  assert.equal(S.offsetHours("-03:30:00"), -3.5);
  assert.equal(S.offsetHours("+05:30:00"), 5.5);
  assert.equal(S.offsetHours("05:30:00"), 5.5);
  assert.equal(S.offsetHours(undefined), 0);
});

// The callers' route through F1API is proven by data-results' "remaps a moved venue through placeLabel".
test("placeLabel has one owner: F1API, not DataTabUtils (#7932 member 5, item 10a)", () => {
  assert.equal(vm.runInContext("DataTabUtils.placeLabel", host().ctx), undefined);
});

// #11370 D2: the stale mark is per load. A LIVE refresh still in flight after its tab was left
// must not stamp the next tab's fresh render "offline copy"; a load that JOINS that request does.
test("staleTracker: an overlapping load served stale marks only the load that awaited it", async () => {
  const OF1 = "https://api.openf1.org/v1";
  const liveUrl = OF1 + "/position?session_key=1", resUrl = OF1 + "/session_result?session_key=2";
  const at = Date.now() - 4 * 3600000;
  const store = new Map([[liveUrl, at], [resUrl, at]].map(([u, t]) => ["apex26.api." + u, JSON.stringify({ t, data: [1] })]));
  const bodies = new Map();
  const fetch = async (url) => ({ ok: true, status: 200, headers: { get: () => null },
    json: () => new Promise((resolve, reject) => bodies.set(url, { resolve, reject })) });
  const h = host({ Date, AbortController, clearTimeout, Promise, Log: { info() {}, warn() {} }, fetch,
    localStorage: { get length() { return store.size; }, key: (i) => [...store.keys()][i],
      getItem: (k) => store.get(k) || null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) } });
  h.ctx.setTimeout = setTimeout;
  vm.runInContext(readFileSync("js/data/api-transport.js", "utf8").replace(/^const\b/m, "var"), h.ctx, { filename: absSrc("js/data/api-transport.js") });
  h.ctx.F1API = vm.runInContext("F1Transport", h.ctx).create(OF1, 7 * 86400000);
  const U = vm.runInContext("DataTabUtils", h.ctx), api = h.ctx.F1API;
  const until = async (url) => { for (let i = 0; i < 200 && !bodies.has(url); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(bodies.has(url), url + " fetched"); };

  const liveTab = U.staleTracker();
  const live = api.request(liveUrl, 60000);          // LIVE refresh; the player leaves the tab
  await until(liveUrl);
  const resultsTab = U.staleTracker();                // RESULTS starts loading afterwards
  const res = api.request(resUrl, 60000);
  bodies.get(liveUrl).reject(new Error("offline"));   // LIVE falls back to its stored copy
  assert.equal(JSON.stringify(await live), "[1]");
  await until(resUrl);
  bodies.get(resUrl).resolve([2]);
  assert.equal(JSON.stringify(await res), "[2]");
  assert.equal(resultsTab.since(), null, "a fresh RESULTS render is not an offline copy");
  assert.equal(liveTab.since(), at, "the LIVE load that awaited the stale copy still dates it");

  // A later load that joins the same in-flight request awaits the stale answer too.
  bodies.clear();
  const first = api.request(liveUrl, 60000);
  await until(liveUrl);
  const joiner = U.staleTracker();
  const joined = api.request(liveUrl, 60000);
  assert.equal(joined, first, "shared in-flight request");
  bodies.get(liveUrl).reject(new Error("offline"));
  await joined;
  assert.equal(joiner.since(), at, "a joined stale serve marks the joining load");
});

// #11694 S3: EXPORT and the session picker each carried OPENF1_FIRST_YEAR and the same year
// loop; one changing alone would list different seasons. Both now render DataTabUtils.openf1Years.
test("EXPORT and the session picker list the same OpenF1 seasons", async () => {
  const now = Date.parse("2027-03-01T12:00:00Z");
  class ClockDate extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
  const el = (tag, cls, text) => ({ tag, className: cls || "", textContent: text || "", children: [], disabled: false,
    classList: { toggle() {}, add() {}, remove() {} }, setAttribute() {}, removeAttribute() {}, addEventListener() {},
    appendChild(c) { this.children.push(c); return c; } });
  const h = host({ Date: ClockDate, F1API: { latestSession: () => new Promise(() => {}), meetings: () => new Promise(() => {}) },
    I18n: { t: (_k, _v, d) => d }, Log: { info() {}, warn() {} } });
  h.ctx.Dom = { el };   // after seedDom: a plain tree, no real DOM
  for (const f of ["js/data/session-select.js", "js/data/export.js"]) {
    vm.runInContext(readFileSync(f, "utf8").replace(/^const\b/m, "var"), h.ctx, { filename: absSrc(f) });
  }
  const pills = (row) => row.children.map((b) => +b.textContent);
  const U = vm.runInContext("DataTabUtils", h.ctx);
  assert.deepEqual([...U.openf1Years()], [2027, 2026, 2025, 2024, 2023], "per-call clock year down to OpenF1's first");
  const picker = vm.runInContext("DataSessionSelect", h.ctx)
    .create({ state: {}, gen: {}, isOpen: () => false, activeTab: () => "results", cancelRealRace() {} }).buildPicker(() => {});
  const exp = await vm.runInContext("DataExport", h.ctx).create({ el, clear: U.clear }).loadExport();
  const yearRow = (n) => n.children.find((c) => c.className === "dh-pick-years");
  assert.deepEqual(pills(yearRow(picker)), [...U.openf1Years()]);
  assert.deepEqual(pills(yearRow(exp)), pills(yearRow(picker)), "both pickers list the same years");
  for (const f of ["export", "session-select"]) {
    assert.doesNotMatch(readFileSync(`js/data/${f}.js`, "utf8"), /OPENF1_FIRST_YEAR/, f + ".js declares no copy");
  }
});

// #15796: the YIQ cutoff put white on light team fills (Alpine's pink: 3.47:1).
test("chip ink reaches 4.5:1 on every team fill, the fallback grey and any feed colour", () => {
  const U = vm.runInContext("DataTabUtils", host().ctx);
  const liveries = [...readFileSync("js/data/teams.js", "utf8").matchAll(/\bcolor2?:\s*\[([^\]]+)\]/g)]
    .map((m) => m[1].split(",").map(Number));
  assert.ok(liveries.length >= 20, "team colours read from teams.js");
  const lum = (c) => c.map((v) => Math.round(v * 255) / 255)
    .map((u) => (u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (fill) => {
    const ink = U.textColorOn(fill) === "#fff" ? 1 : 0;
    const [hi, lo] = [lum(fill), ink].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
  };
  const fills = [[128 / 255, 128 / 255, 128 / 255]];
  fills.push(...liveries);
  for (let r = 0; r <= 1; r += 1 / 15) for (let g = 0; g <= 1; g += 1 / 15) for (let b = 0; b <= 1; b += 1 / 15) fills.push([r, g, b]);
  for (const f of fills) assert.ok(ratio(Array.from(f)) >= 4.5, `${U.cssColor(f)} ${ratio(Array.from(f)).toFixed(2)}`);
});

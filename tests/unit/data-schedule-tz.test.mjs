// THE SCHEDULE'S DATE AND TIME COME FROM ONE INSTANT IN ONE ZONE.
// js/data/schedule.js printed the start time in the viewer's zone but the date
// in UTC, so a Las Vegas GP (2026-11-22, 04:00Z) read "22 Nov · 20:00 PST" in
// California — a day adrift. NEXT was also picked against today's UTC date.
// The zone is pinned BEFORE any Date use: Node re-reads process.env.TZ.
process.env.TZ = "America/Los_Angeles";

import test from "node:test";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";

// schedule.js reads RACE_MS from DataTabUtils at eval (#7932), so tab-utils rides ahead of it.
const SRC = readFileSync(new URL("../../js/data/tab-utils.js", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../js/data/schedule.js", import.meta.url), "utf8");
const API_SRC = readFileSync(new URL("../../js/data/api.js", import.meta.url), "utf8");
const ctx = vm.createContext({ I18n: i18nStub() });
vm.runInContext(SRC + ";globalThis.DataSchedule = DataSchedule;", ctx, { filename: absSrc("js/data/schedule.js") });
const S = ctx.DataSchedule;

const VEGAS = { date: "2026-11-22", time: "04:00:00Z", name: "Las Vegas Grand Prix" };

test("the zone pin took effect", () => {
  assert.equal(new Date(Date.parse("2026-11-22T04:00:00Z")).getDate(), 21, "LA is UTC-8 in November");
});

test("Las Vegas: the date is the viewer's LOCAL day of the race instant (21 Nov in LA)", () => {
  const label = S.dateLabel(VEGAS);
  assert.match(label, /21/, label);
  assert.doesNotMatch(label, /22/, label);
  assert.match(label, /Nov/, label);
});

test("a date-only entry stays a UTC calendar day (the earlier UTC+13 fix)", () => {
  const label = S.dateLabel({ date: "2026-11-22" });
  assert.match(label, /22/, label);
});

test("NEXT compares the race instant with now, not today's UTC date", () => {
  const at = Date.parse("2026-11-22T04:00:00Z");
  assert.equal(S.isUpcoming(VEGAS, at - 60e3), true, "a minute before lights out");
  assert.equal(S.isUpcoming(VEGAS, at + 60 * 60e3), true, "an hour in: still running");
  assert.equal(S.isUpcoming(VEGAS, at + 5 * 3600e3), false,
    "five hours after the start it is over, even though the UTC date is still the 22nd");
  // Date-only entries keep the day comparison.
  assert.equal(S.isUpcoming({ date: "2026-11-22" }, Date.parse("2026-11-22T20:00:00Z")), true);
  assert.equal(S.isUpcoming({ date: "2026-11-22" }, Date.parse("2026-11-23T01:00:00Z")), false);
});

test("a malformed time falls back to the date-only rules", () => {
  const r = { date: "2026-11-22", time: "garbage" };
  assert.ok(Number.isNaN(S.raceInstant(r)));
  assert.match(S.dateLabel(r), /22/);
});

test("schedule venue lines do not stamp a native title (scroll leaves it hung)", async () => {
  const nodes = [];
  function el(tag, cls, text) {
    const n = {
      tag, cls, text: text || "", attrs: {}, listeners: {}, children: [],
      addEventListener(t, f) { (n.listeners[t] = n.listeners[t] || []).push(f); },
      setAttribute(k, v) { n.attrs[k] = v; },
      removeAttribute(k) { delete n.attrs[k]; },
      set title(v) { n.attrs.title = v; },
      get title() { return n.attrs.title; },
      appendChild(c) { n.children.push(c); return c; },
      classList: { add() {} },
      scrollWidth: 0, clientWidth: 0
    };
    nodes.push(n);
    return n;
  }
  const ctx2 = vm.createContext({ I18n: i18nStub(),
    F1API: { schedule: () => Promise.resolve([{
      round: 1, name: "Australian Grand Prix", circuit: "Albert Park Circuit",
      locality: "Melbourne", country: "Australia", date: "2026-03-08", time: "05:00:00Z"
    }]) }
  });
  vm.runInContext(SRC + ";globalThis.DataSchedule = DataSchedule;", ctx2, { filename: absSrc("js/data/schedule.js") });
  const { loadSchedule } = ctx2.DataSchedule.create({ el, emptyMsg: (t) => el("div", "empty", t) });
  await loadSchedule();
  const sub = nodes.find((n) => n.cls === "dh-race-sub");
  assert.ok(sub, "a venue line exists");
  assert.equal(sub.attrs.title, undefined, "no title until the line actually ellipsizes");
  sub.listeners.pointerenter[0]({ pointerType: "mouse" });
  assert.equal(sub.attrs.title, undefined, "a fully-visible line still has no title");
  sub.scrollWidth = 400; sub.clientWidth = 120;
  sub.listeners.pointerenter[0]({ pointerType: "touch" });
  assert.equal(sub.attrs.title, undefined, "a tap on a truncated venue does not open a tooltip");
  sub.listeners.pointerenter[0]({ pointerType: "mouse" });
  assert.equal(sub.attrs.title, "Albert Park Circuit · Melbourne, Australia");
  sub.listeners.pointerleave[0]();
  assert.equal(sub.attrs.title, undefined, "leave clears the tip so scroll cannot hang it");
});

// #2190 (3): the Schedule node is reused for hours, so NEXT must say when it
// moves on; hub.js drops a reused node whose `nextFlipAt` has passed.
test("nextFlipAt: NEXT moves on at race start + 4 h (or the next UTC day for a date-only entry)", () => {
  const at = Date.parse("2026-11-22T04:00:00Z");
  const items = [{ date: "2026-11-08", time: "18:00:00Z" }, VEGAS, { date: "2026-12-06", time: "13:00:00Z" }];
  assert.equal(S.nextFlipAt(items, at - 3600e3), at + 4 * 3600e3);
  assert.equal(S.nextFlipAt(items, at + 4 * 3600e3), Date.parse("2026-12-06T17:00:00Z"));
  assert.equal(S.nextFlipAt([{ date: "2026-11-22" }], Date.parse("2026-11-22T10:00:00Z")), Date.parse("2026-11-23T00:00:00Z"));
  const after = Date.parse("2027-01-01T00:00:00Z");   // all-past season: finite, at or before the year boundary
  const flip = S.nextFlipAt(items, after);
  assert.ok(Number.isFinite(flip) && flip > after && flip <= new Date(new Date(after).getFullYear() + 1, 0, 1).getTime());
});

test("nextRace uses instants across DST and keeps a date-only fallback", () => {
  const springForward = [
    { name: "Finished", date: "2026-03-08", time: "05:30:00Z" },
    { name: "DST edge", date: "2026-03-08", time: "10:30:00Z" },
    { name: "Later", date: "2026-03-15" }
  ];
  assert.equal(S.nextRace(springForward, Date.parse("2026-03-08T10:00:00Z")).name, "DST edge");
  assert.equal(S.nextRace(springForward, Date.parse("2026-03-08T14:30:01Z")).name, "Later");
  assert.equal(S.nextRace([{ name: "Calendar only", date: "2026-11-01" }],
    Date.parse("2026-11-01T23:59:59Z")).name, "Calendar only");
  assert.equal(S.nextRace([{ date: "2026-11-01" }], Date.parse("2026-11-02T00:00:00Z")), null);
});

test("weekendSessions returns conventional and sprint weekends in UTC order", () => {
  const normal = S.weekendSessions({
    date: "2026-03-08", time: "05:00:00Z",
    sessions: {
      fp1: { date: "2026-03-06", time: "01:30:00Z" },
      fp2: { date: "2026-03-06", time: "05:00:00Z" },
      fp3: { date: "2026-03-07", time: "01:30:00Z" },
      q: { date: "2026-03-07", time: "05:00:00Z" }
    }
  });
  assert.deepEqual(Array.from(normal, (x) => x.key), ["fp1", "fp2", "fp3", "q", "r"]);
  assert.deepEqual(Array.from(normal, (x) => x.label), ["FP1", "FP2", "FP3", "Q", "R"]);
  assert.ok(normal.every((x) => Number.isFinite(x.startMs) && x.endMs > x.startMs && x.est === true));

  const sprint = S.weekendSessions({
    date: "2026-10-25", time: "19:00:00Z",
    sessions: {
      fp1: { date: "2026-10-23", time: "17:30:00Z" },
      sq: { date: "2026-10-23", time: "21:30:00Z" },
      s: { date: "2026-10-24", time: "18:00:00Z" },
      q: { date: "2026-10-24", time: "22:00:00Z" }
    }
  });
  assert.deepEqual(Array.from(sprint, (x) => x.key), ["fp1", "sq", "s", "q", "r"]);
  assert.equal(sprint.find((x) => x.key === "sq").endMs - sprint.find((x) => x.key === "sq").startMs, 45 * 60e3);
  assert.equal(sprint.find((x) => x.key === "s").endMs - sprint.find((x) => x.key === "s").startMs, 30 * 60e3);
  assert.deepEqual(Array.from(S.weekendSessions({ date: "2026-11-22" }), (x) => x.key), [],
    "a date-only race cannot invent a session instant");
});

test("F1API.schedule preserves Jolpica weekend session dates and times", async () => {
  const body = { MRData: { RaceTable: { Races: [{
    round: "19", raceName: "United States Grand Prix", date: "2026-10-25", time: "19:00:00Z",
    FirstPractice: { date: "2026-10-23", time: "17:30:00Z" },
    SprintQualifying: { date: "2026-10-23", time: "21:30:00Z" },
    Sprint: { date: "2026-10-24", time: "18:00:00Z" },
    Qualifying: { date: "2026-10-24", time: "22:00:00Z" }
  }] } } };
  const noop = () => {};
  const apiCtx = vm.createContext({
    F1Transport: { create: () => ({
      request: () => Promise.resolve(body), cancelAll: noop,
      staleMark: noop, staleSince: noop, forget: noop
    }) }
  });
  vm.runInContext(API_SRC + ";globalThis.F1API = F1API;", apiCtx, { filename: absSrc("js/data/api.js") });
  const [race] = await apiCtx.F1API.schedule();
  assert.deepEqual(JSON.parse(JSON.stringify(race.sessions)), {
    fp1: { date: "2026-10-23", time: "17:30:00Z" },
    sq: { date: "2026-10-23", time: "21:30:00Z" },
    s: { date: "2026-10-24", time: "18:00:00Z" },
    q: { date: "2026-10-24", time: "22:00:00Z" },
    r: { date: "2026-10-25", time: "19:00:00Z" }
  });
});

test("countdown is stable at boundaries and never goes negative", () => {
  assert.equal(S.countdown(2 * 86400e3 + 3 * 3600e3 + 4 * 60e3 + 5e3), "2d 03h 04m");
  assert.equal(S.countdown(3 * 3600e3 + 4 * 60e3 + 5e3), "3h 04m 05s");
  assert.equal(S.countdown(4 * 60e3 + 5e3), "4m 05s");
  assert.equal(S.countdown(999), "0m 00s");
  assert.equal(S.countdown(0), "STARTED");
  assert.equal(S.countdown(-1), "STARTED");
});

test("final-minute countdown announces the race start, including reduced motion", async () => {
  for (const reduced of [false, true]) {
    const start = Date.parse("2026-11-22T04:00:00Z");
    let now = start - 20_000;
    let interval;
    const microtasks = [];
    class ClockDate extends Date { static now() { return now; } }
    class Observer { observe() {} disconnect() {} }
    function el(tag, cls, text) {
      return {
        tag, cls, textContent: text || "", attrs: {}, children: [],
        isConnected: false, parentElement: null, classList: { add() {} },
        addEventListener() {}, removeAttribute(k) { delete this.attrs[k]; },
        setAttribute(k, value) { this.attrs[k] = value; },
        appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
      };
    }
    const context = vm.createContext({ I18n: i18nStub(),
      Date: ClockDate, MutationObserver: Observer,
      document: { documentElement: {} },
      matchMedia: () => ({ matches: reduced }),
      queueMicrotask: (fn) => microtasks.push(fn),
      setInterval: (fn) => { interval = fn; return 1; }, clearInterval() {},
      F1API: { schedule: () => Promise.resolve([VEGAS]) }
    });
    vm.runInContext(SRC + ";globalThis.S = DataSchedule;", context, { filename: absSrc("js/data/schedule.js") });
    const { loadSchedule } = context.S.create({ el, emptyMsg: (t) => el("div", "empty", t) });
    const wrap = await loadSchedule();
    const clock = wrap.children[0].children.find((child) => child.attrs["data-nextgp"] === "countdown");
    wrap.isConnected = true;
    while (microtasks.length) microtasks.shift()();
    assert.equal(clock.attrs["aria-label"], "Race starts in 0m 20s");
    now = start + 1_000;
    interval();
    assert.equal(clock.textContent, "STARTED", `visible text with reduced motion ${reduced}`);
    assert.equal(clock.attrs["aria-label"], "Race started", `accessible text with reduced motion ${reduced}`);
    wrap.dispose();
  }
});


test("countdown ownership retires document observers and timers, including queued deliveries", async () => {
  const observers = new Set(), timers = new Set(), microtasks = [];
  class Observer {
    constructor(fn) { this.fn = fn; }
    observe() { observers.add(this); }
    disconnect() { observers.delete(this); }
  }
  function el(tag, cls, text) {
    return {tag, cls, text, attrs: {}, isConnected: false, parentElement: null, children: [],
      addEventListener() {}, removeAttribute(k) { delete this.attrs[k]; },
      setAttribute(k, value) { this.attrs[k] = value; },
      appendChild(child) { child.parentElement = this; this.children.push(child); return child; },
      classList: {add() {}}, scrollWidth: 0, clientWidth: 0};
  }
  const context = vm.createContext({ I18n: i18nStub(), MutationObserver: Observer,
    document: {documentElement: {}, querySelector: () => null},
    queueMicrotask: fn => microtasks.push(fn),
    setInterval: fn => { timers.add(fn); return fn; }, clearInterval: id => timers.delete(id),
    F1API: {schedule: () => Promise.resolve([{...VEGAS, date: "2099-11-22"}])}});
  vm.runInContext(SRC + ";globalThis.S = DataSchedule;", context);
  const {loadSchedule} = context.S.create({el, emptyMsg: t => el("div", "empty", t)});
  for (let i = 0; i < 40; i++) {
    const wrap = await loadSchedule();
    const observer = Array.from(observers)[0];
    wrap.dispose(); wrap.dispose();
    // A queued delivery or initial sync cannot restart a disposed interval.
    wrap.isConnected = true;
    while (microtasks.length) microtasks.shift()();
    observer.fn();
  }
  assert.equal(observers.size, 0);
  assert.equal(timers.size, 0);
  const cached = await loadSchedule();
  cached.isConnected = true;
  while (microtasks.length) microtasks.shift()();
  assert.equal(timers.size, 1, "late attachment starts the countdown");
  const observer = Array.from(observers)[0];
  cached.hidden = true; observer.fn();
  assert.equal(timers.size, 0);
  assert.equal(observers.size, 1, "a cached view keeps its observer until replaced");
  cached.hidden = false; observer.fn();
  assert.equal(timers.size, 1, "cached view resumes on return");
  cached.dispose(); observer.fn();
  assert.equal(timers.size, 0);
  assert.equal(observers.size, 0);
});


// LIVE-MEMORY-H12: the countdown watched every child list in the document, so once the hub had been opened
// (it keeps this node cached) sync() ran after every HUD text write for the rest of the session.
test("countdown watches child lists and `hidden` inside the hub, and `hidden` on its ancestors only", async () => {
  const calls = [];
  class Observer { constructor(fn) { this.fn = fn; } observe(target, opts) { calls.push({ target, opts }); } disconnect() {} }
  function el(tag, cls, text) {
    return {tag, cls, text, attrs: {}, isConnected: false, parentElement: null, children: [],
      addEventListener() {}, removeAttribute(k) { delete this.attrs[k]; },
      setAttribute(k, value) { this.attrs[k] = value; },
      appendChild(child) { child.parentElement = this; this.children.push(child); return child; },
      classList: {add() {}}, scrollWidth: 0, clientWidth: 0};
  }
  const root = { parentElement: null }, body = { parentElement: root }, hub = { id: "datahub", parentElement: body };
  const context = vm.createContext({ I18n: i18nStub(), MutationObserver: Observer,
    document: {documentElement: root, querySelector: () => null, getElementById: (id) => (id === "datahub" ? hub : null)},
    queueMicrotask: () => {}, setInterval: () => 1, clearInterval: () => {},
    F1API: {schedule: () => Promise.resolve([{...VEGAS, date: "2099-11-22"}])}});
  vm.runInContext(SRC + ";globalThis.S = DataSchedule;", context, { filename: absSrc("js/data/schedule.js") });
  const {loadSchedule} = context.S.create({el, emptyMsg: t => el("div", "empty", t)});
  const wrap = await loadSchedule();
  const onRoot = calls.filter((c) => c.target === root), onHub = calls.filter((c) => c.target === hub);
  assert.equal(onRoot.length, 1);
  assert.equal(!!onRoot[0].opts.childList, false, "no document-wide child-list watch");
  assert.equal(onRoot[0].opts.attributes, true);
  assert.deepEqual(Array.from(onRoot[0].opts.attributeFilter), ["hidden"]);
  assert.equal(onHub.length, 1);
  assert.equal(onHub[0].opts.childList, true);
  assert.equal(onHub[0].opts.subtree, true);
  // Perf hunt 9: the cached node outlives a hub CLOSE with its observer, so nothing outside the hub's ancestor
  // chain may wake it — a `hidden` watch over the whole document ran sync() on every HUD show/hide all session.
  const docWide = calls.filter((c) => c.opts.subtree && c.target !== hub);
  assert.equal(docWide.length, 0, "a subtree watch outside the hub");
  assert.deepEqual(calls.map((c) => c.target), [hub, body, root], "the hub, then each of its ancestors (own `hidden` only)");
  assert.deepEqual(Array.from(onHub[0].opts.attributeFilter), ["hidden"], "an element hidden inside the hub still pauses the countdown");
  wrap.dispose();
});

test("a red-flagged race stays NEXT past two hours after lights out", () => {
  assert.equal(S.isUpcoming(VEGAS, Date.parse("2026-11-22T06:30:00Z")), true);
  assert.equal(S.isUpcoming(VEGAS, Date.parse("2026-11-22T08:30:00Z")), false, "finished by 4 h");
});

// W23 #2: on 1 January next year's calendar is often unpublished (Jolpica's
// /2027.json answered total "0" on 2026-11-10): the tab said "No calendar data
// available yet." Show last season, labelled as such, with no NEXT tile and no
// ADD-TO-CALENDAR buttons for races that already ran. The clock is pinned.
test("an empty year falls back to last season, labelled, with no calendar buttons", async () => {
  const now = Date.parse("2027-01-01T10:00:00Z");
  class ClockDate extends Date {
    constructor(...a) { super(...(a.length ? a : [now])); }
    static now() { return now; }
  }
  const asked = [];
  function el(tag, cls, text) {
    return { tag, cls, textContent: text || "", attrs: {}, children: [], isConnected: false, parentElement: null,
      classList: { add() {} }, addEventListener() {}, removeAttribute(k) { delete this.attrs[k]; },
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(child) { child.parentElement = this; this.children.push(child); return child; } };
  }
  const context = vm.createContext({ I18n: i18nStub(), Date: ClockDate, MutationObserver: class { observe() {} disconnect() {} },
    document: { documentElement: {} }, queueMicrotask() {}, setInterval: () => 1, clearInterval() {},
    F1API: { schedule: (year) => { asked.push(year); return Promise.resolve(year === 2026 ? [{ ...VEGAS, round: 22 }] : []); } } });
  vm.runInContext(SRC + ";globalThis.S = DataSchedule;", context, { filename: absSrc("js/data/schedule.js") });
  const { loadSchedule } = context.S.create({ el, emptyMsg: (t) => el("div", "dh-empty", t) });
  const wrap = await loadSchedule();
  assert.deepEqual(asked, [undefined, 2026], "this year first, then last season");
  const all = []; (function walk(n) { all.push(n); (n.children || []).forEach(walk); })(wrap);
  assert.equal(all.filter((n) => n.cls === "dh-section")[0].textContent, "LAST SEASON · 2026 CALENDAR");
  assert.equal(wrap.children[0].textContent, "The 2027 calendar isn't available yet. Showing the 2026 season.");
  assert.equal(all.filter((n) => n.attrs && n.attrs["data-ics"]).length, 0, "no ADD-TO-CALENDAR for a finished season");
  assert.equal(all.filter((n) => n.cls === "dh-empty").length, 0, "not an empty tab");
  assert.equal(wrap.attrs["data-season"], "last");
  assert.equal(wrap.nextFlipAt, now + 30 * 60 * 1000, "the fallback node is rebuilt soon, not reused for 6 h (#5694 B5)");
});

// Hunt #5694 B5: between the finale and 1 January the current season is all
// past — ADD WHOLE SEASON offered a calendar of races already run.
test("a finished current season gets no ADD-TO-CALENDAR bar", async () => {
  const now = Date.parse("2026-12-20T10:00:00Z");
  class ClockDate extends Date {
    constructor(...a) { super(...(a.length ? a : [now])); }
    static now() { return now; }
  }
  function el(tag, cls, text) {
    return { tag, cls, textContent: text || "", attrs: {}, children: [], isConnected: false, parentElement: null,
      classList: { add() {} }, addEventListener() {}, removeAttribute(k) { delete this.attrs[k]; },
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(child) { child.parentElement = this; this.children.push(child); return child; } };
  }
  const context = vm.createContext({ I18n: i18nStub(), Date: ClockDate, MutationObserver: class { observe() {} disconnect() {} },
    document: { documentElement: {} }, queueMicrotask() {}, setInterval: () => 1, clearInterval() {},
    F1API: { schedule: () => Promise.resolve([{ ...VEGAS, round: 22 }]) } });
  vm.runInContext(SRC + ";globalThis.S = DataSchedule;", context, { filename: absSrc("js/data/schedule.js") });
  const wrap = await context.S.create({ el, emptyMsg: (t) => el("div", "dh-empty", t) }).loadSchedule();
  const all = []; (function walk(n) { all.push(n); (n.children || []).forEach(walk); })(wrap);
  assert.equal(all.filter((n) => n.attrs && n.attrs["data-ics"]).length, 0);
  assert.equal(all.filter((n) => n.cls === "dh-section")[0].textContent, "2026 CALENDAR", "the calendar itself still shows");
});

test("both years empty is still the empty message", async () => {
  function el(tag, cls, text) { return { tag, cls, textContent: text || "", attrs: {}, children: [],
    setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); return c; } }; }
  const context = vm.createContext({ I18n: i18nStub(), F1API: { schedule: () => Promise.resolve([]) } });
  vm.runInContext(SRC + ";globalThis.S = DataSchedule;", context, { filename: absSrc("js/data/schedule.js") });
  const wrap = await context.S.create({ el, emptyMsg: (t) => el("div", "dh-empty", t) }).loadSchedule();
  assert.equal(wrap.children[0].textContent, "No calendar data available yet.");
});

// #11694 S1: a rejected last-season fallback rejected loadSchedule(), and the hub painted
// SERVICE UNAVAILABLE over what is just an unpublished calendar. It falls back to empty.
test("a failed last-season fallback still shows the empty message, not an error", async () => {
  function el(tag, cls, text) { return { tag, cls, textContent: text || "", attrs: {}, children: [],
    setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); return c; } }; }
  const asked = [];
  const context = vm.createContext({ I18n: i18nStub(), F1API: { schedule: (year) => {
    asked.push(year);
    return year === undefined ? Promise.resolve([]) : Promise.reject(Object.assign(new Error("offline"), { status: 0 }));
  } } });
  vm.runInContext(SRC + ";globalThis.S = DataSchedule;", context, { filename: absSrc("js/data/schedule.js") });
  const wrap = await context.S.create({ el, emptyMsg: (t) => el("div", "dh-empty", t) }).loadSchedule();
  assert.deepEqual(asked, [undefined, new Date().getFullYear() - 1], "this year, then the failed fallback");
  assert.equal(wrap.children.length, 1);
  assert.equal(wrap.children[0].cls, "dh-empty");
  assert.equal(wrap.children[0].textContent, "No calendar data available yet.");
  assert.equal(wrap.attrs["data-season"], undefined, "not labelled as last season");
});

// W23 #10: tests/helpers/f1-api-mock.js routed only /2026.json, so from
// 2027-01-01 the clock-year schedule URL fell through to an empty stub and the
// UI screen still passed. The route matches any season and the paged query.
test("the Playwright schedule mock answers any season's calendar URL", async () => {
  const { setupApiMocks, JOLPICA_SCHEDULE_ROUTE } = await import("../helpers/f1-api-mock.js");
  const routes = [];
  await setupApiMocks({ route: async (pattern, handler) => { routes.push({ pattern, handler }); } });
  const hit = (url) => routes.filter((r) => r.pattern instanceof RegExp && r.pattern.test(url));
  for (const url of ["https://api.jolpi.ca/ergast/f1/2026.json?limit=100", "https://api.jolpi.ca/ergast/f1/2027.json?limit=100",
    "https://api.jolpi.ca/ergast/f1/2031.json?limit=100&offset=100", "https://api.jolpi.ca/ergast/f1/2027.json"]) {
    assert.equal(hit(url).length, 1, url);
  }
  assert.equal(JOLPICA_SCHEDULE_ROUTE.test("https://api.jolpi.ca/ergast/f1/2026/driverstandings.json?limit=100"), false);
  let body = null;
  await hit("https://api.jolpi.ca/ergast/f1/2027.json?limit=100")[0].handler({ fulfill: (r) => { body = JSON.parse(r.body); } });
  assert.ok(body.MRData.RaceTable.Races.length > 20, "the fixture calendar, not an empty stub");
});

// #13153: the same time bomb in the standings routes. The mock answered
// "season": "2026" for every standings URL; js/data/api.js asks for the clock
// year and drops a table labelled with another season ("standings season
// mismatch"), so from 2027-01-01 every spec calling setupApiMocks without a
// pinned clock got the LAST SEASON fallback screen and still passed. The mock
// echoes the season the URL asks for: drive its real route handlers, then the
// real api.js under a 2027 clock through them.
const MOCK_JOLPICA = "https://api.jolpi.ca/ergast/f1";

async function standingsMockRoutes() {
  const { setupApiMocks } = await import("../helpers/f1-api-mock.js");
  const routes = [];
  await setupApiMocks({ route: async (pattern, handler) => { routes.push({ pattern, handler }); } });
  return routes;
}

// Drive the handler registered for `what` with `url`; the fulfilled body, parsed.
async function fulfilStandings(routes, what, url) {
  const r = routes.find((x) => typeof x.pattern === "string" && x.pattern.includes("/" + what + "**"));
  assert.ok(r, "a route for " + what);
  let body = null;
  const request = { url: () => url };
  await r.handler({ request: () => request, fulfill: (res) => { body = JSON.parse(res.body); } }, request);
  return body;
}

const mockSeason = (body) => body.MRData.StandingsTable.StandingsLists[0].season;

test("the Playwright standings mock answers the season the URL asks for", async () => {
  const { standingsSeason } = await import("../helpers/f1-api-mock.js");
  const routes = await standingsMockRoutes();
  for (const what of ["driverstandings", "constructorstandings"]) {
    for (const year of ["2026", "2027", "2031"]) {
      const body = await fulfilStandings(routes, what, `${MOCK_JOLPICA}/${year}/${what}.json?limit=100`);
      assert.equal(mockSeason(body), year, `${what} ${year}`);
    }
    const sl = (await fulfilStandings(routes, what, `${MOCK_JOLPICA}/2027/${what}.json`)).MRData.StandingsTable.StandingsLists[0];
    assert.ok((sl.DriverStandings || sl.ConstructorStandings).length > 10, "the fixture table, not an empty stub");
  }
  // Each answer is a fresh copy: a 2027 call does not relabel the next 2026 one.
  assert.equal(mockSeason(await fulfilStandings(routes, "driverstandings", `${MOCK_JOLPICA}/2026/driverstandings.json`)), "2026");
  // `current` reads as the clock year, the way Jolpica answers it.
  assert.equal(standingsSeason(`${MOCK_JOLPICA}/current/driverstandings.json`), String(new Date().getFullYear()));
});

// The real F1API under a clock at `iso`, its fetch answered by the mock's
// handlers: the table it keeps is the one the Data Hub renders.
async function standingsApiAt(iso) {
  const { seedLog } = await import("../helpers/seed-log.mjs");
  const routes = await standingsMockRoutes();
  const fixed = new Date(iso).getTime();
  class Clock extends Date {
    constructor(...a) { if (a.length) super(...a); else super(fixed); }
    static now() { return fixed; }
  }
  const warns = [];
  const c = vm.createContext({ Date: Clock, AbortController, setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {}, length: 0, key: () => null },
    async fetch(url) {
      const what = /\/(driverstandings|constructorstandings)\.json/.exec(url);
      assert.ok(what, "only standings are asked for: " + url);
      const body = await fulfilStandings(routes, what[1], url);
      return { ok: true, status: 200, headers: { get: () => null },
        json: async () => body, text: async () => JSON.stringify(body) };
    },
  });
  seedLog(c);
  const log = vm.runInContext("Log", c);
  const warn = log.warn;
  log.warn = (...a) => { warns.push(a.join(" ")); return warn.apply(log, a); };
  const transport = readFileSync(new URL("../../js/data/api-transport.js", import.meta.url), "utf8");
  vm.runInContext(transport, c, { filename: absSrc("js/data/api-transport.js") });
  vm.runInContext(API_SRC, c, { filename: absSrc("js/data/api.js") });
  return { api: vm.runInContext("F1API", c), warns };
}

for (const iso of ["2026-06-15T12:00:00Z", "2027-03-01T12:00:00Z"]) {
  test(`api.js keeps the mocked clock-year standings at ${iso.slice(0, 10)}`, async () => {
    const { api, warns } = await standingsApiAt(iso);
    assert.equal((await api.driverStandings()).length, 22, "the current-year driver table is kept, not dropped as a season mismatch");
    assert.equal((await api.constructorStandings()).length, 11, "the current-year constructor table is kept");
    assert.equal(warns.filter((w) => /season mismatch/.test(w)).length, 0, warns.join("\n"));
  });
}

// #13109 m2: meetings(year) used TTL_SCHEDULE (24 h) for every year, so the RESULTS picker
// refetched the frozen past seasons daily. A finished year takes TTL_HISTORIC, as schedule().
test("F1API.meetings caches a finished year for TTL_HISTORIC and the current year for TTL_SCHEDULE", async () => {
  const ttls = [];
  const noop = () => {};
  const apiCtx = vm.createContext({
    F1Transport: { create: () => ({
      request: (url, ttl) => { ttls.push([/year=(\d+)/.exec(url)[1], ttl]); return Promise.resolve([{ meeting_key: 1, date_start: "2024-03-01T00:00:00Z" }]); },
      cancelAll: noop, staleMark: noop, staleSince: noop, forget: noop
    }) }
  });
  vm.runInContext(API_SRC + ";globalThis.F1API = F1API;", apiCtx, { filename: absSrc("js/data/api.js") });
  const year = new Date().getFullYear();
  await apiCtx.F1API.meetings(year - 2);
  await apiCtx.F1API.meetings(year);
  const H = 60 * 60 * 1000;
  assert.deepEqual(ttls, [[String(year - 2), 7 * 24 * H], [String(year), 24 * H]]);
});

// ── The next season from OpenF1, for as long as Jolpica's list is empty ──────
// 2026-12-25: Jolpica /2027.json answered total "0" while OpenF1 already had 25 meetings and
// 124 sessions, so from 1 January the tab would have shown last season. The rows below are
// OpenF1's own (https://api.openf1.org/v1/sessions?year=2027), cut to four meetings;
// `is_cancelled` on Saudi Arabia is this test's.
const ICS_SRC = readFileSync(new URL("../../js/data/ics.js", import.meta.url), "utf8");
const TRANSPORT_SRC = readFileSync(new URL("../../js/data/api-transport.js", import.meta.url), "utf8");
const VENUES = {
  1309: { circuit_key: 63, circuit_short_name: "Sakhir", country_name: "Bahrain", location: "Sakhir" },
  1310: { circuit_key: 63, circuit_short_name: "Sakhir", country_name: "Bahrain", location: "Bahrain" },
  1311: { circuit_key: 149, circuit_short_name: "Jeddah", country_name: "Saudi Arabia", location: "Jeddah" },
  1318: { circuit_key: 147, circuit_short_name: "Algarve International Circuit", country_name: "Portugal", location: "Portimão" },
  1331: { circuit_key: 152, circuit_short_name: "Las Vegas", country_name: "United States", location: "Las Vegas" }
};
const o1 = (meeting_key, session_name, date_start, is_cancelled = false) =>
  ({ meeting_key, session_name, date_start, is_cancelled, year: 2027, ...VENUES[meeting_key] });
const O1_MEETINGS = [[1309, "Pre-Season Testing"], [1310, "Bahrain Grand Prix"], [1311, "Saudi Arabian Grand Prix"],
  [1318, "Portuguese Grand Prix"], [1331, "Las Vegas Grand Prix"]]
  .map(([meeting_key, meeting_name]) => ({ meeting_key, meeting_name, year: 2027, is_cancelled: false, ...VENUES[meeting_key] }));
const O1_SESSIONS = [   // Las Vegas first: the feed's order is not the calendar's
  o1(1331, "Practice 1", "2027-11-19T00:30:00+00:00"), o1(1331, "Qualifying", "2027-11-20T04:00:00+00:00"),
  o1(1331, "Race", "2027-11-21T04:00:00+00:00"),
  o1(1309, "Day 1", "2027-02-24T04:00:00+00:00"), o1(1309, "Day 2", "2027-02-25T04:00:00+00:00"),
  o1(1310, "Practice 1", "2027-03-12T11:30:00+00:00"), o1(1310, "Sprint Qualifying", "2027-03-12T15:30:00+00:00"),
  o1(1310, "Sprint", "2027-03-13T12:00:00+00:00"), o1(1310, "Qualifying", "2027-03-13T16:00:00+00:00"),
  o1(1310, "Race", "2027-03-14T18:00:00+03:00"),   // same instant as the feed's 15:00Z, written with an offset
  o1(1311, "Practice 1", "2027-03-19T13:30:00+00:00"), o1(1311, "Race", "2027-03-21T18:00:00+00:00"),
  o1(1318, "Practice 1", "2027-06-18T12:30:00+00:00"), o1(1318, "Practice 2", "2027-06-18T16:00:00+00:00", true),
  o1(1318, "Race", "2027-06-20T14:00:00+00:00")
];
const jolpica = (Races, season) => ({ MRData: { total: String(Races.length), RaceTable: { season, Races } } });
const JOLPICA_BAHRAIN = { season: "2027", round: "1", raceName: "Bahrain Grand Prix (Jolpica)", date: "2027-03-14", time: "15:00:00Z",
  Circuit: { circuitId: "bahrain", circuitName: "Bahrain International Circuit", Location: { locality: "Sakhir", country: "Bahrain" } } };
const JOLPICA_2026 = { season: "2026", round: "22", raceName: "Abu Dhabi Grand Prix", date: "2026-12-06", time: "13:00:00Z" };

/** The real api.js over a stub transport, and the real Schedule tab, with the clock at `iso`. */
function seasonHarness(iso, { j2027 = [], meetings = O1_MEETINGS, sessions = O1_SESSIONS, realTransport = false, tableSeason,
  store = new Map(), offline = false, onUrl = () => {} } = {}) {
  const now = Date.parse(iso), urls = [], forgotten = [];
  class ClockDate extends Date {
    constructor(...a) { super(...(a.length ? a : [now])); }
    static now() { return now; }
  }
  const body = (url) => {
    urls.push(url);
    onUrl(url);
    if (offline) throw new TypeError("offline");
    if (/jolpi\.ca/.test(url)) return jolpica(/\/2027\.json/.test(url) ? j2027 : [JOLPICA_2026], tableSeason);
    if (/\/meetings\?/.test(url)) { if (meetings instanceof Error) throw meetings; return meetings; }
    return sessions;
  };
  function el(tag, cls, text) {
    return { tag, cls, textContent: text || "", attrs: {}, children: [], isConnected: false, parentElement: null,
      classList: { add(c) { this.has = c; } }, addEventListener() {}, removeAttribute(k) { delete this.attrs[k]; },
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(child) { child.parentElement = this; this.children.push(child); return child; } };
  }
  const noop = () => {};
  const context = vm.createContext({ I18n: i18nStub(), Date: ClockDate, Log: { warn: noop, info: noop },
    MutationObserver: class { observe() {} disconnect() {} }, document: { documentElement: {} },
    queueMicrotask: noop, setInterval: () => 1, clearInterval: noop, setTimeout, clearTimeout, AbortController,
    localStorage: { get length() { return store.size; }, key: (i) => [...store.keys()][i] ?? null,
      getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    fetch: async (url) => { const text = JSON.stringify(body(String(url)));
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => text, json: async () => JSON.parse(text) }; },
    F1Transport: { create: () => ({ request: async (url) => body(url), forget: (u) => forgotten.push(u),
      cancelAll: noop, staleMark: noop, staleSince: noop }) } });
  if (realTransport) vm.runInContext(TRANSPORT_SRC.replace("const F1Transport =", "F1Transport ="), context, { filename: absSrc("js/data/api-transport.js") });
  vm.runInContext(API_SRC, context, { filename: absSrc("js/data/api.js") });
  vm.runInContext(SRC, context, { filename: absSrc("js/data/schedule.js") });
  vm.runInContext(ICS_SRC + ";globalThis.X = { F1API, DataSchedule, DataIcs };", context, { filename: absSrc("js/data/ics.js") });
  const load = async () => {
    const wrap = await context.X.DataSchedule.create({ el, emptyMsg: (t) => el("div", "dh-empty", t) }).loadSchedule();
    const all = []; (function walk(n) { all.push(n); n.children.forEach(walk); })(wrap);
    return { wrap, all, attr: (k, v) => all.find((n) => n.attrs[k] === v), cls: (c) => all.filter((n) => n.cls === c) };
  };
  return { api: context.X.F1API, Ics: context.X.DataIcs, load, urls, forgotten, store };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test("1 January 2027, Jolpica empty: OpenF1's calendar gives NEXT, no testing, and its own credit", async () => {
  const h = seasonHarness("2027-01-01T08:00:00Z");
  const t = await h.load();
  assert.equal(t.wrap.attrs["data-season"], undefined, "this is the 2027 season, not last season");
  assert.equal(t.attr("data-nextgp", "name").textContent, "Bahrain Grand Prix");
  assert.equal(t.attr("data-nextgp", "place").textContent, "Sakhir · Bahrain", "the town does not repeat the country");
  assert.deepEqual(t.all.filter((n) => n.attrs["data-nextgp"] === "session-label").map((n) => n.textContent), ["FP1", "SQ", "S", "Q", "R"]);
  assert.equal(t.cls("dh-section")[0].textContent, "2027 CALENDAR");
  assert.deepEqual(t.cls("dh-race-round").map((n) => n.textContent), ["R1", "R2", "R3", "R4"]);
  assert.deepEqual(t.cls("dh-race-name").map((n) => n.children[0].textContent),
    ["Bahrain Grand Prix", "Saudi Arabian Grand Prix", "Portuguese Grand Prix", "Las Vegas Grand Prix"], "date order, no testing");
  assert.equal(t.cls("dh-chip-sprint").length, 1, "Bahrain is the one sprint weekend here");
  assert.equal(t.attr("data-ics", "note").textContent, "Times: OpenF1 (CC BY-NC-SA 4.0), unofficial. Reminders depend on your calendar app.");
  assert.equal(t.wrap.feed, "openf1", "hub.js credits the tab from this");
  assert.equal(h.urls.filter((u) => /openf1/.test(u)).length, 2, "two OpenF1 calls");
});

test("schedule() builds Jolpica-shaped rows from OpenF1", async () => {
  const rows = plain(await seasonHarness("2027-01-01T08:00:00Z").api.schedule());
  assert.deepEqual(rows[0], { season: 2027, round: 1, circuitId: "bahrain", name: "Bahrain Grand Prix", circuit: "Sakhir",
    locality: null, country: "Bahrain", date: "2027-03-14", time: "15:00:00Z", hasSprint: true, sessions: {
      fp1: { date: "2027-03-12", time: "11:30:00Z" }, sq: { date: "2027-03-12", time: "15:30:00Z" },
      s: { date: "2027-03-13", time: "12:00:00Z" }, q: { date: "2027-03-13", time: "16:00:00Z" },
      r: { date: "2027-03-14", time: "15:00:00Z" } }, source: "openf1" });
  assert.equal(rows[2].circuitId, "portimao");
  assert.equal(rows[2].locality, "Portimão");
  assert.deepEqual(Object.keys(rows[2].sessions), ["fp1", "r"], "a cancelled session is dropped, its round stays");
  assert.equal(rows[2].hasSprint, false);
});

test("a cancelled OpenF1 round is dropped and the rounds close up", async () => {
  const byMeeting = seasonHarness("2027-01-01T08:00:00Z", { meetings: O1_MEETINGS.map((m) => ({ ...m, is_cancelled: m.meeting_key === 1311 })) });
  const byRace = seasonHarness("2027-01-01T08:00:00Z", { sessions: O1_SESSIONS.map((s) => ({ ...s, is_cancelled: s.meeting_key === 1311 })) });
  for (const h of [byMeeting, byRace]) {
    assert.deepEqual(plain((await h.api.schedule()).map((r) => [r.round, r.circuitId])), [[1, "bahrain"], [2, "portimao"], [3, "vegas"]]);
  }
});

test("a wrong-season Jolpica race cannot replace the requested OpenF1 calendar or stick on retry", async () => {
  const j2027 = [JOLPICA_2026];
  const h = seasonHarness("2027-01-01T08:00:00Z", { j2027, realTransport: true });
  const tab = await h.load();
  assert.equal(tab.wrap.feed, "openf1");
  assert.equal(tab.attr("data-nextgp", "name").textContent, "Bahrain Grand Prix");
  j2027[0] = JOLPICA_BAHRAIN;
  assert.equal((await h.load()).attr("data-nextgp", "name").textContent, "Bahrain Grand Prix (Jolpica)");
  assert.equal(h.urls.filter((u) => /jolpi/.test(u)).length, 2);
});

test("a wrong season on the Jolpica table alone is refused; rows that name no season are kept", async () => {
  const { season: _, ...unnamed } = JOLPICA_BAHRAIN;
  const j2027 = [unnamed];
  const kept = await seasonHarness("2027-01-01T08:00:00Z", { j2027 }).api.schedule();
  assert.deepEqual(plain(kept.map((r) => [r.season, r.name])), [[2027, "Bahrain Grand Prix (Jolpica)"]]);
  const h = seasonHarness("2027-01-01T08:00:00Z", { j2027, tableSeason: "2026" });
  assert.equal((await h.api.schedule())[0].source, "openf1");
  assert.ok(h.forgotten.some((u) => /jolpi\.ca.*\/2027\.json/.test(u)), "the refused page is not kept");
});

test("wrong-season OpenF1 sessions never become the calendar, and the corrected feed is read on retry", async () => {
  const at = { meeting_key: 42, ...VENUES[1310] };
  const meetings = [{ ...at, year: 2026, meeting_name: "Abu Dhabi Grand Prix", date_start: "2026-12-04T09:00:00Z" }];
  const sessions = [{ ...at, year: 2026, session_name: "Race", date_start: "2026-12-06T13:00:00Z" }];
  const h = seasonHarness("2027-01-01T08:00:00Z", { meetings, sessions, realTransport: true });
  assert.deepEqual(plain(await h.api.schedule()), []);
  meetings.splice(0, 1, ...O1_MEETINGS);
  sessions.splice(0, 1, ...O1_SESSIONS);
  assert.equal((await h.api.schedule())[0].name, "Bahrain Grand Prix");
  const unnamed = O1_SESSIONS.map(({ year: _, ...s }) => s);
  assert.equal((await seasonHarness("2027-01-01T08:00:00Z", { sessions: unnamed }).api.schedule()).length, 4, "no year named: kept");
});

test("Jolpica wins as soon as it has the year, and OpenF1 is not asked", async () => {
  const h = seasonHarness("2027-01-01T08:00:00Z", { j2027: [JOLPICA_BAHRAIN] });
  const t = await h.load();
  assert.equal(t.attr("data-nextgp", "name").textContent, "Bahrain Grand Prix (Jolpica)");
  assert.equal(t.attr("data-ics", "note").textContent, "Times: Jolpica F1 (CC BY-NC-SA 4.0), unofficial. Reminders depend on your calendar app.");
  assert.equal(t.wrap.feed, undefined, "the tab keeps its Jolpica credit");
  assert.equal(h.urls.some((u) => /openf1/.test(u)), false);
});

test("both feeds empty, testing only, or OpenF1 refusing: last season, and nothing empty is kept", async () => {
  const refused = Object.assign(new Error("live session"), { status: 401 });
  const testing = { meetings: O1_MEETINGS.slice(0, 1), sessions: O1_SESSIONS.filter((s) => s.meeting_key === 1309) };
  for (const opts of [{ meetings: [], sessions: [] }, testing, { meetings: refused }]) {
    const h = seasonHarness("2027-01-01T08:00:00Z", opts);
    const t = await h.load();
    assert.equal(t.wrap.attrs["data-season"], "last");
    assert.equal(t.cls("dh-section")[0].textContent, "LAST SEASON · 2026 CALENDAR");
    assert.equal(t.wrap.feed, undefined);
    if (opts.meetings === refused) continue;
    for (const path of ["/meetings?year=2027", "/sessions?year=2027"]) {
      assert.ok(h.forgotten.some((u) => u.endsWith(path)), path + " is asked again next time");
    }
  }
});

test("through the real transport the OpenF1 calendar is cached: a second load asks only Jolpica", async () => {
  const h = seasonHarness("2027-01-01T08:00:00Z", { realTransport: true });
  assert.equal((await h.api.schedule()).length, 4);
  assert.equal((await h.api.schedule()).length, 4);
  assert.equal(h.urls.filter((u) => /openf1/.test(u)).length, 2);
  assert.equal(h.urls.filter((u) => /jolpi/.test(u)).length, 2);
});

test("a cold offline Schedule recovers the saved OpenF1 calendar until Jolpica publishes", async () => {
  const online = seasonHarness("2027-01-01T08:00:00Z", { realTransport: true });
  assert.equal((await online.load()).wrap.feed, "openf1");
  const opts = { realTransport: true, store: online.store, offline: true };
  const cold = seasonHarness("2027-01-01T08:01:00Z", opts);
  const tab = await cold.load();
  assert.equal(tab.attr("data-nextgp", "name").textContent, "Bahrain Grand Prix");
  assert.equal(tab.cls("dh-section")[0].textContent, "2027 CALENDAR");
  assert.equal(tab.wrap.feed, "openf1");
  assert.equal(cold.urls.length, 1, "only Jolpica needs the network");
  const stale = seasonHarness("2027-01-02T09:00:00Z", opts);
  const mark = stale.api.staleMark();
  assert.equal((await stale.load()).wrap.feed, "openf1");
  assert.equal(stale.api.staleSince(mark), Date.parse("2027-01-01T08:00:00Z"));
  const back = seasonHarness("2027-01-02T09:01:00Z", { ...opts, offline: false, j2027: [JOLPICA_BAHRAIN] });
  assert.equal((await back.load()).attr("data-nextgp", "name").textContent, "Bahrain Grand Prix (Jolpica)");
});

test("an offline Schedule without a copy still rejects, and cancellation starts no fallback", async () => {
  const h = seasonHarness("2027-01-01T08:00:00Z", { realTransport: true, offline: true });
  await assert.rejects(h.load(), { message: "offline" });
  const fresh = seasonHarness("2027-01-01T08:00:00Z", { realTransport: true });
  const pending = fresh.load();
  fresh.api.cancelAll();
  await assert.rejects(pending, { cancelled: true });
  assert.deepEqual(fresh.urls, []);
});

test("a cancel while OpenF1 loads rejects as cancelled, never as an empty calendar", async () => {
  const h = seasonHarness("2027-01-01T08:00:00Z", { realTransport: true,
    onUrl: (url) => { if (/openf1/.test(url)) h.api.cancelAll(); } });
  await assert.rejects(h.load(), { cancelled: true });
  assert.equal(h.urls.some((u) => /2026\.json/.test(u)), false, "last season is not asked for");
});

test("a cancel while the last-season calendar loads rejects as cancelled, never as an empty tab", async () => {
  const h = seasonHarness("2027-01-01T08:00:00Z", { realTransport: true, meetings: [], sessions: [],
    onUrl: (url) => { if (/2026\.json/.test(url)) h.api.cancelAll(); } });
  await assert.rejects(h.load(), { cancelled: true });
  assert.equal(h.urls.some((u) => /2026\.json/.test(u)), true, "the cancel hit the last-season read");
});

test("a Jolpica failure alone uses OpenF1's calendar, and a cancel during that read stays a cancel", async () => {
  const jolpicaDown = (url) => { if (/jolpi/.test(url)) throw new TypeError("Jolpica down"); };
  const h = seasonHarness("2027-01-01T08:00:00Z", { realTransport: true, onUrl: jolpicaDown });
  assert.equal((await h.load()).wrap.feed, "openf1");
  const c = seasonHarness("2027-01-01T08:00:00Z", { realTransport: true,
    onUrl: (url) => { jolpicaDown(url); c.api.cancelAll(); } });
  await assert.rejects(c.load(), { cancelled: true });
});

test("the .ics export works from OpenF1 rows and keeps the UID Jolpica's row will have", async () => {
  const h = seasonHarness("2027-01-01T08:00:00Z");
  const rows = await h.api.schedule();
  const ics = h.Ics.build(rows, { now: Date.parse("2027-01-01T08:00:00Z"), season: rows }).replace(/\r\n /g, "");
  const events = ics.split("BEGIN:VEVENT").slice(1).map((e) => e.split("\r\n"));
  const raceStart = (list) => list.find((e) => e.includes("UID:2027-c-bahrain-r@apex26"))?.find((l) => l.startsWith("DTSTART"));
  assert.equal(events.length, 12, "every session of the four rounds");
  assert.equal(raceStart(events), "DTSTART:20270314T150000Z");
  assert.equal(/Jolpica|Testing/.test(ics), false);
  const later = await seasonHarness("2027-01-01T08:00:00Z", { j2027: [JOLPICA_BAHRAIN] }).api.schedule();
  const again = h.Ics.build(later, { season: later }).split("BEGIN:VEVENT").slice(1).map((e) => e.split("\r\n"));
  assert.equal(raceStart(again), "DTSTART:20270314T150000Z", "the same UID: a re-import updates, it does not duplicate");
  assert.equal(h.Ics.fileName(rows, true), "apex26-f1-2027.ics");
});

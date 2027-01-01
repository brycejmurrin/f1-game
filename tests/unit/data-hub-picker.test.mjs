/* data-hub-picker.test.mjs — the session picker shared by LIVE, RESULTS and
 * TELEMETRY (js/data/session-select.js buildPicker + ensureSession, created by hub.js) against a late answer.
 *
 * Every tab reads one shared `sel`. A pick whose sessions request lands after
 * the player switched tabs used to run onPick on the detached picker, and its
 * invalidateOther bumped the generation of the tab now loading: that tab threw
 * away its own answer and showed LOADING forever. And a latestSession() that
 * landed after a pick overwrote the picked session while keeping it pinned.
 * The F1API here is a hand-settled FIFO (the transport is FIFO too), so each
 * test replays one exact interleaving.
 *
 * Run: node --test tests/unit/data-hub-picker.test.mjs
 */
import { test } from "node:test";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { REAL_RACE_FILES } from "../helpers/eval-real-race.mjs";

// The harness's default latest session (key 500, meeting 50) belongs to this season. A test that picks
// "another year" to reach meeting 40 / session 400 derives it from here, not from the host clock, or it picks
// the latest's own season after a New Year and lands back on 500 (#13198).
const FIXTURE_YEAR = 2026;


function harness({ motion, latest = undefined, realTelemetry = false, realRace = false, drivers = [], sessions, scheduleOnline = true,
                   emptyMeeting = null, emptyYear = null, clock = null, globals = {} } = {}) {
  let docRoot = null;
  const scrolls = [];
  class El {
    constructor(tag) {
      this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null; this.attrs = {}; this.dataset = {};
      this.style = { setProperty() {} }; this._cls = new Set(); this.listeners = {}; this.hidden = false; this.value = "";
      this._text = ""; this.id = "";
      const self = this;
      this.classList = { add: (c) => self._cls.add(c), remove: (c) => self._cls.delete(c), contains: (c) => self._cls.has(c),
        toggle: (c, on) => { (on === undefined ? !self._cls.has(c) : on) ? self._cls.add(c) : self._cls.delete(c); } };
    }
    set className(v) { this._cls = new Set(String(v).split(/\s+/).filter(Boolean)); }
    get className() { return [...this._cls].join(" "); }
    set textContent(v) { this.children = []; this._text = String(v); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
    get firstChild() { return this.children[0] || null; }
    get lastChild() { return this.children[this.children.length - 1] || null; }
    appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; }
    append(...cs) { cs.forEach((c) => this.appendChild(c)); }
    insertBefore(c, ref) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; const i = this.children.indexOf(ref); this.children.splice(i < 0 ? this.children.length : i, 0, c); return c; }
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    removeAttribute(k) { delete this.attrs[k]; }
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
    removeEventListener() {}
    dispatch(t) { (this.listeners[t] || []).forEach((f) => f({ target: this })); }
    get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === docRoot; }
    get parentElement() { return this.parentNode; }
    scrollWidth = 0; clientWidth = 0; scrollLeft = 0; offsetLeft = 0; offsetWidth = 0;
    querySelector(s) { const c = s.replace(/^\./, ""); for (const ch of this.children) { if (ch._cls.has(c)) return ch; const r = ch.querySelector(s); if (r) return r; } return null; }
    find(pred) { for (const ch of this.children) { if (pred(ch)) return ch; const r = ch.find(pred); if (r) return r; } return null; }
    selects() { const out = []; (function walk(n) { n.children.forEach((c) => { if (c.tagName === "SELECT") out.push(c); walk(c); }); })(this); return out; }
    focus() { document.activeElement = this; }
    contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
    showModal() { this.open = true; }
    close() {
      if (!this.open) return;
      this.open = false;
      setTimeout(() => this.dispatch("close"), 0);   // native close queues its event
    }
    scrollIntoView(o) { scrolls.push({ id: this.id, o }); }
  }
  docRoot = new El("html");
  const byId = {};
  const docListeners = {};
  const document = {
    createElement: (t) => new El(t),
    getElementById: (id) => byId[id] || null,
    querySelectorAll(sel) {
      const out = [];
      String(sel).split(",").forEach((part) => {
        const id = part.replace(/:not\(\[hidden\]\)/g, "").replace(/^#/, "").trim();
        if (id && byId[id]) out.push(byId[id]);
      });
      return out;
    },
    addEventListener(t, f, opts) {
      const cap = opts === true || !!(opts && opts.capture);
      (docListeners[t + (cap ? ":cap" : "")] ||= []).push(f);
    },
    dispatch(t, ev, cap) { (docListeners[t + (cap ? ":cap" : "")] || []).forEach((f) => f(ev)); },
    activeElement: null, hidden: false,
    documentElement: { dataset: motion ? { motion } : {} },
  };
  function place(id, hidden) {
    const n = new El("dialog"); n.id = id; n.hidden = hidden !== false; byId[id] = n; docRoot.appendChild(n); return n;
  }
  const pending = [], resultKeys = [], fastestKeys = [];
  const defer = (name, value) => new Promise((res, reject) => pending.push({ name, res: () => res(value), reject }));
  const LATEST = latest !== undefined ? latest
    : { sessionKey: 500, meetingKey: 50, year: FIXTURE_YEAR, name: "Race", type: "Race", dateStart: "2026-10-04T12:00:00Z" };
  const meetingYears = [];
  let cancels = 0, scheduleCalls = 0;
  const F1API = {
    placeLabel: (c, n, sep) => [c, n].filter(Boolean).join(sep || ", "),   // F1API owns the label (#7932 10a)
    // Counts SCHEDULE loads: a load whose year is empty also asks for last season (schedule(year - 1)).
    schedule: (year) => { if (year == null) scheduleCalls++; return scheduleOnline ? Promise.resolve([]) : Promise.reject(new Error("offline")); },
    latestSession: () => defer("latestSession", LATEST),
    meetings: (year) => { meetingYears.push(year); return defer("meetings", year === emptyYear ? [] : [{ meetingKey: 50, name: "Latest GP", dateStart: "2026-10-01" }, { meetingKey: 40, name: "Picked GP", dateStart: "2026-09-01" }]); },
    sessionsForMeeting: (mk) => defer("sessions(" + mk + ")", mk === emptyMeeting ? [] : sessions || [{ sessionKey: mk * 10, meetingKey: mk, name: "Race", type: "Race", dateStart: "2026-09-01T12:00:00Z" }]),
    sessionResult: (sk) => { resultKeys.push(sk); return defer("sessionResult", []); },
    sessionDrivers: () => defer("drivers", drivers),
    fastestLap: (sessionKey, num) => { fastestKeys.push({ sessionKey, num }); return defer("fastestLap", null); },
    driverStandings: () => defer("driverStandings", []), constructorStandings: () => defer("constructorStandings", []),
    liveWeather: () => defer("weather", { value: null, cursor: null }), livePositions: () => defer("pos", { values: [], cursor: null }),
    liveIntervals: () => defer("int", { values: {}, cursor: null }),
    cancelAll() { cancels++; },
  };
  class Clock extends Date { constructor(...a) { super(...(a.length ? a : [clock.now])); } static now() { return clock.now; } }
  const ctx = vm.createContext({ I18n: i18nStub(),  document, F1API, Log: { info() {}, warn() {} }, navigator: { onLine: true }, queueMicrotask, console,
    Date: clock ? Clock : Date,
    localStorage: { length: 0, key: () => null, getItem: () => null },
    setTimeout: clock ? clock.setTimeout : setTimeout, clearTimeout: clock ? clock.clearTimeout : clearTimeout, Teams: { LIST: [] },
    DataTelemetry: { create: () => ({ loadTelemetry: () => Promise.resolve(new El("div")), closeTelemPopup() {} }) },
    DataRealRace: { create: () => ({ loadRealRace: () => Promise.resolve(new El("div")), cancel() {} }) },
    DataExport: { create: () => ({ loadExport: () => Promise.resolve(new El("div")) }) }, ...globals });
  // realTelemetry: the real telemetry.js + model on a stubbed view (the canvas player is not under test).
  if (realTelemetry) {
    ctx.M4 = { clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v) };
    ctx.DataTelemetryView = { create: () => ({ buildTelemetryView() {}, pauseAnim() {}, contextPending: () => 0 }) };
    delete ctx.DataTelemetry;
  }
  // realRace: the real WATCH & DRIVE tab, its script builder and its cache.
  if (realRace) delete ctx.DataRealRace;
  const files = ["js/ui/dom.js", "js/data/tab-utils.js", "js/data/schedule.js", "js/data/standings.js", "js/data/results.js", "js/data/live.js"];
  if (realTelemetry) files.push("js/data/telemetry-model.js", "js/data/telemetry.js");
  if (realRace) files.push(...REAL_RACE_FILES.filter((f) => !files.includes(f)));
  files.push("js/data/session-select.js", "js/data/hub.js");
  for (const f of files)
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const DataHub = vm.runInContext("DataHub", ctx);
  const flush = () => new Promise((r) => setImmediate(r));
  async function settle(expect) {
    await flush();
    const p = pending.shift();
    assert.ok(p, "nothing pending, wanted " + expect);
    assert.equal(p.name, expect, "the FIFO settles in call order");
    p.res(); await flush(); await flush();
  }
  async function drain() { await flush(); while (pending.length) { pending.shift().res(); await flush(); await flush(); } }
  const root = new El("dialog");
  root.ownerDocument = document;
  root.id = "datahub";
  docRoot.appendChild(root);
  byId.datahub = root;
  DataHub.init(root);
  const content = () => root.find((n) => n.id === "dh-panel");
  const tab = (id) => root.find((n) => n.id === "dh-tab-" + id).dispatch("click");
  return { DataHub, root, content, tab, settle, api: F1API, get cancels() { return cancels; }, get scheduleCalls() { return scheduleCalls; }, setOnline: (v) => { scheduleOnline = v; }, setEmptyMeeting: (v) => { emptyMeeting = v; }, drain, flush, pending, resultKeys, fastestKeys, scrolls, document, byId, place, meetingYears };
}

function lateResults(h, cached) {
  const url = "https://api.openf1.org/v1/session_result?session_key=500";
  const data = [{ pos: 1, num: 44, laps: 70, points: 25, duration: 6000, gap: 0 }];
  const at = Date.now() - 4 * 3600000;
  const store = new Map(cached ? [["apex26.api." + url, JSON.stringify({ t: at, data })]] : []);
  let rejectBody, requests = 0;
  const ctx = vm.createContext({ Date, AbortController, setTimeout, clearTimeout, Log: { info() {}, warn() {} },
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, json: () => {
      requests++;
      return requests === 1 ? new Promise((_, reject) => { rejectBody = reject; }) : Promise.resolve(data);
    } }),
    localStorage: { get length() { return store.size; }, key: (i) => [...store.keys()][i],
      getItem: (k) => store.get(k) || null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/data/api-transport.js"), "utf8"), ctx, { filename: absSrc("js/data/api-transport.js") });
  const transport = vm.runInContext("F1Transport", ctx).create("https://api.openf1.org/v1", 7 * 86400000);
  let finished;
  Object.assign(h.api, { sessionResult: () => (finished = transport.request(url, 60000)),
    staleMark: transport.staleMark, staleSince: transport.staleSince });
  return { fail: () => rejectBody(new Error("body disconnected after headers")), get finished() { return finished; }, get requests() { return requests; }, at };
}

test("Results dates a late body-failure fallback when the nested request settles", async () => {
  const h = harness(), transport = lateResults(h, true);
  h.DataHub.open("results"); await h.flush(); await h.settle("latestSession");
  assert.match(h.content().textContent, /LOADING/);
  assert.equal(h.content().querySelector(".dh-footnote"), null, "a pending classification has no freshness claim");
  transport.fail(); await h.drain();
  assert.match(h.content().textContent, /offline copy/i);
  assert.doesNotMatch(h.content().textContent, /updated just now/);
  assert.match(h.content().textContent, /Car 44/);
  h.tab("schedule"); await h.drain(); h.tab("results"); await h.flush();
  assert.match(h.content().textContent, /offline copy/i, "provenance survives tab reuse");
  h.DataHub.close();
});

test("Results offers a working RETRY after a nested body failure, including tab reentry", async () => {
  const h = harness(), transport = lateResults(h, false);
  h.DataHub.open("results"); await h.flush(); await h.settle("latestSession");
  transport.fail(); await h.drain();
  assert.ok(h.content().querySelector(".dh-retry"));
  assert.doesNotMatch(h.content().textContent, /CACHED|updated just now/);
  h.tab("schedule"); await h.drain(); h.tab("results"); await h.flush();
  assert.ok(h.content().querySelector(".dh-retry"));
  h.content().querySelector(".dh-retry").dispatch("click"); await h.drain();
  await transport.finished; await h.flush();
  assert.equal(transport.requests, 2);
  assert.match(h.content().textContent, /Car 44/);
  assert.equal(h.content().querySelector(".dh-retry"), null);
  assert.match(h.content().textContent, /updated just now/);
  h.DataHub.close();
});

// LIVE booted on the latest session, the player has just picked "Picked GP"
// (sessions(40) queued) — the shared opening of both interleavings below.
async function pickInLive(h) {
  h.DataHub.open("live");
  await h.drain();
  const gpSel = h.content().selects()[0];
  assert.equal(gpSel.children.map((o) => o.textContent).join(" | "), "Latest GP | Picked GP");
  gpSel.value = "40"; gpSel.dispatch("change"); await h.flush();
}

test("a pending GP pick survives its detached picker and the next tab waits for that session", async () => {
  const h = harness();
  await pickInLive(h);
  h.resultKeys.length = 0;                         // LIVE read the finished latest session's own result (#16042)
  h.tab("results"); await h.flush();               // explicit pending intent suppresses a new latest request
  assert.equal(h.pending.some((p) => p.name === "latestSession"), false);
  await h.settle("sessions(40)");                  // LIVE's detached picker answers
  assert.equal(h.pending.some((p) => p.name === "latestSession"), false);
  await h.drain();
  assert.equal(h.content().querySelector(".dh-loading"), null, "RESULTS painted, not LOADING forever");
  assert.ok(h.content().querySelector(".dh-picker"), "…its own picker is up");
  assert.deepEqual(h.resultKeys, [400]);
  assert.equal(h.content().selects()[1].children.find((o) => o.selected).value, "400");
  h.DataHub.close();
});

test("reattaching a picker while its explicit pick is pending preserves the selected session", async () => {
  const h = harness();
  await pickInLive(h);
  h.tab("results"); await h.flush();               // waits for sessions(40)
  h.tab("live"); await h.flush();                  // back on LIVE: its cached picker is attached again
  await h.settle("sessions(40)");                  // the pick lands on a connected picker: pinned to 400
  assert.equal(h.pending.some((p) => p.name === "latestSession"), false);
  await h.drain();
  h.resultKeys.length = 0;
  h.tab("results");
  await h.drain();
  assert.deepEqual(h.resultKeys, [400], "RESULTS shows the session the player picked, not the latest one");
});

test("returning to the tab whose pick landed detached rebuilds it: no picker stuck on loading…", async () => {
  const h = harness();
  await pickInLive(h);
  h.tab("results"); await h.flush();
  await h.settle("sessions(40)");                  // LIVE's detached picker answers
  await h.drain();
  h.tab("live");                                   // back inside LIVE's cache window
  await h.drain();
  const [gpSel, sesSel] = h.content().selects();
  assert.ok(gpSel.children.length > 1, "the GP select is filled");
  assert.notEqual(sesSel.children.map((o) => o.textContent).join(" | "), "loading…", "the session select is not stuck on loading…");
});

// The strip only pans when it overflows AND the chip is clipped. A wrap row
// (desktop) or a fully-visible chip must not scroll SCHEDULE off the left.
function markStripOverflow(h, overflow) {
  const strip = h.root.find((n) => n.classList.contains("dh-tabs"));
  assert.ok(strip, "the tab strip exists");
  strip.scrollLeft = 0;
  if (!overflow) {
    strip.scrollWidth = 400;
    strip.clientWidth = 400;
    for (const id of ["schedule", "standings", "results", "live", "telemetry", "race", "export"]) {
      const b = h.root.find((n) => n.id === "dh-tab-" + id);
      b.offsetLeft = 8;
      b.offsetWidth = 72;
    }
    return;
  }
  strip.scrollWidth = 980;
  strip.clientWidth = 360;
  let x = 400;
  for (const id of ["schedule", "standings", "results", "live", "telemetry", "race", "export"]) {
    const b = h.root.find((n) => n.id === "dh-tab-" + id);
    b.offsetLeft = x;
    b.offsetWidth = 80;
    x += 80;
  }
}

// MOTION: REDUCED reaches the tab strip. scrollIntoView's explicit `behavior`
// beats CSS scroll-behavior, so neither reduced-motion backstop (the OS query's
// `scroll-behavior: auto`, html[data-motion]) could reach this glide: the hub
// has to ask, live, at the call.
test("the active tab scrolls into view instantly under MOTION: REDUCED, smoothly otherwise", async () => {
  const h = harness({ motion: "reduce" });
  markStripOverflow(h, true);
  h.DataHub.open("live"); await h.drain();
  h.tab("results"); await h.drain();
  const reduced = h.scrolls.filter((c) => c.id === "dh-tab-results").pop();
  assert.ok(reduced, "switching tabs scrolls the active tab button into view");
  assert.equal(reduced.o.behavior, "auto", "MOTION: REDUCED must not glide the tab strip");
  h.document.documentElement.dataset = {};          // the player turns it back off, mid-session
  h.tab("live"); await h.drain();
  const full = h.scrolls.filter((c) => c.id === "dh-tab-live").pop();
  assert.equal(full.o.behavior, "smooth", "read live: full motion glides again without a reload");
});

test("a fully-visible tab strip does not scrollIntoView (SCHEDULE stays put)", async () => {
  const h = harness();
  markStripOverflow(h, false);
  h.DataHub.open("export"); await h.drain();
  assert.equal(h.scrolls.length, 0, "no overflow → the strip must not pan");
});

// Late ensureDataHub().then(open) used to unhide the hub after How to Play
// (or another title sheet) was already up — both dialog.screen, last
// showModal wins. Skip the open; a How to Play click while the hub is
// already up closes it first (capture, before game.js unhides #howtoplay).
test("open() is a no-op while How to Play is visible", () => {
  const h = harness();
  h.place("howtoplay").hidden = false;
  h.root.hidden = true;
  h.DataHub.open("schedule");
  assert.equal(h.root.hidden, true, "hub must stay closed under How to Play");
  assert.equal(h.DataHub.isOpen(), false);
});

test("open() is a no-op while Settings is visible", async () => {
  // Cold DATA/WATCH → SETTINGS before ensureDataHub resolves: late open() must
  // not reveal the hub over #pmsettings. Pause itself stays out of BLOCKING_SEL
  // so intentional paused WATCH entry still works.
  const h = harness();
  h.place("pmsettings", false);
  h.root.hidden = true;
  h.DataHub.open("export");
  await h.drain();
  assert.equal(h.root.hidden, true, "hub must stay closed under Settings");
  assert.equal(h.DataHub.isOpen(), false);
});

test("open() still works when How to Play is hidden", async () => {
  const h = harness();
  h.place("howtoplay").hidden = true;
  h.root.hidden = true;
  h.DataHub.open("export");
  await h.drain();
  assert.equal(h.root.hidden, false, "title-only: hub opens from #overlay as before");
  assert.equal(h.DataHub.isOpen(), true);
});

test("Telemetry can stack over its Learn source and returns only after closing", async () => {
  const h = harness();
  const from = h.place("learn", false);
  let returned = 0;
  const onClose = () => { returned++; };
  h.root.hidden = true;
  assert.equal(h.DataHub.open("telemetry"), false, "an unrelated open must respect Learn");
  assert.equal(h.DataHub.open("telemetry", { from: { id: "learn" } }), false, "the exemption requires the source node");
  h.place("pmsettings", false);
  assert.equal(h.DataHub.open("telemetry", { from, onClose }), false, "it must still respect other visible layers");
  h.byId.pmsettings.hidden = true;
  assert.equal(h.DataHub.open("telemetry", { from, onClose }), true);
  assert.equal(from.hidden, false);
  assert.equal(h.root.find((node) => node.id === "dh-tab-telemetry").getAttribute("aria-selected"), "true");
  h.DataHub.close();
  assert.equal(returned, 0, "the modal close is still queued");
  await h.drain();
  assert.equal(returned, 1);
  assert.equal(from.hidden, false);
  h.DataHub.close();
  await h.drain();
  assert.equal(returned, 1);
});

test("a How to Play door click closes an open hub", async () => {
  const h = harness();
  const help = h.place("mb-help");
  help.hidden = false;
  const ico = h.document.createElement("svg");
  help.appendChild(ico);
  h.DataHub.open("export");
  await h.drain();
  assert.equal(h.DataHub.isOpen(), true);
  h.document.dispatch("click", { target: ico }, true);
  assert.equal(h.DataHub.isOpen(), false);
  assert.equal(h.root.hidden, true);
});

test("RESULTS cold-start with empty latestSession defaults year (never meetings(null))", async () => {
  // Off-season: latestSession is null. Leaving sel.year null made buildPicker
  // call F1API.meetings(null) → OpenF1 ?year=null and no active year pill.
  const h = harness({ latest: null });
  h.DataHub.open("results");
  await h.drain();
  assert.ok(h.meetingYears.length, "RESULTS still asks for meetings");
  assert.ok(h.meetingYears.every((y) => y != null), "year is never null/undefined");
  assert.doesNotMatch(String(h.meetingYears[0]), /^null$/i);
  const year = new Date().getFullYear();
  assert.equal(h.meetingYears[0], year);
  const active = h.content().find((n) => n.classList.contains("dh-pill") && n.classList.contains("active"));
  assert.ok(active, "one year pill is active");
  assert.equal(active.textContent, String(year));
});

// Hunt #5694 B4: on the Friday of a weekend the default session was the
// future Race, so RESULTS read "no classification yet" and WATCH had no race.
test("the default session is the race once it starts, else the latest session that has", async () => {
  const at = (h) => new Date(Date.now() + h * 3600000).toISOString();
  const weekend = (q, r) => [
    { sessionKey: 1, meetingKey: 50, name: "Practice 1", type: "Practice", dateStart: at(-26) },
    { sessionKey: 2, meetingKey: 50, name: "Practice 2", type: "Practice", dateStart: at(-22) },
    { sessionKey: 3, meetingKey: 50, name: "Qualifying", type: "Qualifying", dateStart: at(q) },
    { sessionKey: 4, meetingKey: 50, name: "Race", type: "Race", dateStart: at(r) }];
  for (const [q, r, want] of [[20, 44, 2], [-2, 20, 3], [-26, -2, 4]]) {
    const h = harness({ latest: null, sessions: weekend(q, r) });
    h.DataHub.open("results"); await h.drain();
    const picked = h.content().selects()[1].children.find((o) => o.selected);
    assert.equal(picked && picked.value, String(want), `quali ${q} h, race ${r} h`);
    h.DataHub.close();
  }
  const future = harness({ latest: null, sessions: weekend(20, 44).map((x) => ({ ...x, dateStart: at(48) })) });
  future.DataHub.open("results"); await future.drain();
  assert.equal(future.content().selects()[1].children.find((o) => o.selected).value, "4", "a weekend with nothing started still defaults to its race");
  future.DataHub.close();
});

// #15377 A3: OpenF1 types the Sprint "Race" as well as the Grand Prix.
test("on a sprint weekend the default is the latest started session until the Grand Prix itself starts", async () => {
  const at = (h) => new Date(Date.now() + h * 3600000).toISOString();
  const weekend = (r, raceName) => [
    { sessionKey: 1, meetingKey: 50, name: "Practice 1", type: "Practice", dateStart: at(r - 48) },
    { sessionKey: 2, meetingKey: 50, name: "Sprint Qualifying", type: "Qualifying", dateStart: at(r - 44) },
    { sessionKey: 3, meetingKey: 50, name: "Sprint", type: "Race", dateStart: at(r - 28) },
    { sessionKey: 4, meetingKey: 50, name: "Qualifying", type: "Qualifying", dateStart: at(r - 24) },
    { sessionKey: 5, meetingKey: 50, name: raceName, type: "Race", dateStart: at(r) }];
  for (const [r, raceName, want] of [[20, "Race", 4], [-2, "Race", 5], [20, "", 4], [-2, "", 5]]) {
    const h = harness({ latest: null, sessions: weekend(r, raceName) });
    h.DataHub.open("results"); await h.drain();
    assert.equal(h.content().selects()[1].children.find((o) => o.selected).value, String(want), `race ${r} h, named "${raceName}"`);
    h.DataHub.close();
  }
});

test("a list with no Grand Prix in it still opens on the latest started session", async () => {
  const at = (h) => new Date(Date.now() + h * 3600000).toISOString();
  const h = harness({ latest: null, sessions: [
    { sessionKey: 3, meetingKey: 50, name: "Sprint", type: "Race", dateStart: at(-4) },
    { sessionKey: 4, meetingKey: 50, name: "Qualifying", type: "Qualifying", dateStart: at(4) }] });
  h.DataHub.open("results"); await h.drain();
  assert.equal(h.content().selects()[1].children.find((o) => o.selected).value, "3");
  h.DataHub.close();
});

test("with no latest session the default Grand Prix is the last one that has started", async () => {
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
  const h = harness({ latest: null });
  h.api.meetings = () => new Promise((res, reject) => h.pending.push({ name: "meetings", reject, res: () => res([
    { meetingKey: 10, name: "Past GP", dateStart: at(-20) }, { meetingKey: 40, name: "Started GP", dateStart: at(-1) },
    { meetingKey: 50, name: "Next GP", dateStart: at(13) }, { meetingKey: 60, name: "Last GP", dateStart: at(27) }]) }));
  h.DataHub.open("results"); await h.drain();
  assert.equal(h.content().selects()[0].children.find((o) => o.selected).value, "40");
  h.DataHub.close();
});

for (const list of ["meetings", "sessions(50)"]) test("RESULTS keeps its classification after a late empty " + list, async () => {
  const h = harness({ emptyYear: list === "meetings" ? FIXTURE_YEAR : null, emptyMeeting: 50,
    drivers: [{ num: 44, code: "HAM", name: "Lewis Hamilton" }] });
  h.api.sessionResult = async () => [{ pos: 1, num: 44, laps: 70, points: 25, duration: 6000, gap: 0 }];
  h.DataHub.open("results");
  await h.settle("latestSession");
  if (list !== "meetings") await h.settle("meetings");
  const late = h.pending.find((p) => p.name === list);
  assert.ok(late);
  h.pending.splice(h.pending.indexOf(late), 1);
  await h.drain();
  assert.match(h.content().textContent, /Lewis Hamilton/);
  late.res(); await h.drain();
  assert.match(h.content().textContent, /Lewis Hamilton/);
  h.DataHub.close();
});

// #15377 A1: F1API.cancelAll() is global, so leaving WATCH drops SCHEDULE's request too.
const cancelledError = () => Object.assign(new Error("cancelled"), { cancelled: true });
function deferSchedule(h) {
  const calls = [];
  h.api.schedule = (year) => year == null ? new Promise((res, reject) => calls.push({ res: () => res([]), reject })) : Promise.resolve([]);
  return calls;
}

test("LIVE recovers when leaving WATCH cancels its unfinished first refresh", async () => {
  const h = harness({ realRace: true });
  h.api.request = () => new Promise(() => {});
  let aborted = 0;
  h.api.cancelAll = () => h.pending.splice(0).forEach((p) => { aborted++; p.reject(cancelledError()); });
  h.DataHub.open("live"); await h.settle("latestSession");
  h.tab("race"); await h.flush(); await h.flush();
  h.tab("live"); await h.drain();
  assert.ok(aborted);
  assert.doesNotMatch(h.content().textContent, /Couldn't load/);
  assert.equal(h.meetingYears.length, 3, "LIVE rebuilt its picker once after WATCH");
  assert.equal(busy(h), "false");
  h.DataHub.close();
});

test("leaving WATCH during a manual LIVE refresh keeps the last good timing", async () => {
  const h = harness({ realRace: true });
  const { livePositions } = h.api;
  h.api.livePositions = async () => ({ values: [{ num: 44, pos: 4 }], cursor: null });
  h.api.request = () => new Promise(() => {});
  h.api.cancelAll = () => h.pending.splice(0).forEach((p) => p.reject(cancelledError()));
  h.DataHub.open("live"); await h.drain();
  assert.equal(h.content().querySelector(".dh-pos").textContent, "4");
  h.api.livePositions = livePositions;
  h.content().find((n) => n.textContent === "↻ REFRESH").dispatch("click");
  h.tab("race"); await h.flush(); await h.flush();
  h.api.latestSession = async () => { throw new Error("offline"); };
  h.tab("live"); await h.drain();
  assert.equal(h.content().querySelector(".dh-pos")?.textContent, "4");
  assert.doesNotMatch(h.content().textContent, /Couldn't refresh/);
  h.DataHub.close();
});

test("a SCHEDULE request cancelled by leaving WATCH loads again, with no error card", async () => {
  const h = harness({ realRace: true }), calls = deferSchedule(h);
  h.api.cancelAll = () => calls.forEach((c) => c.reject(cancelledError()));
  h.DataHub.open("schedule"); await h.flush();
  h.tab("race");
  await h.settle("latestSession");                   // WATCH's own body fetch is now under way
  h.api.request = () => new Promise(() => {});
  while (h.pending.length) { h.pending.shift().res(); await h.flush(); }
  assert.equal(calls.length, 1);
  h.tab("schedule"); await h.flush();
  assert.equal(calls.length, 2, "SCHEDULE asked again");
  assert.equal(h.content().querySelector(".dh-error"), null);
  assert.equal(busy(h), "true");
  calls[1].res(); await h.flush(); await h.flush();
  assert.ok(h.content().querySelector(".dh-empty"), "the second answer is painted");
  assert.equal(h.content().querySelector(".dh-spinner"), null);
  assert.equal(busy(h), "false");
  h.DataHub.close();
});

test("a load cancelled while another tab is on screen waits for the next visit, dropping an old error card", async () => {
  const h = harness(), calls = deferSchedule(h);
  h.DataHub.open("schedule"); await h.flush();
  calls[0].reject(new Error("offline")); await h.flush();
  h.content().querySelector(".dh-retry").dispatch("click"); await h.flush();
  h.tab("standings"); await h.flush();
  calls[1].reject(cancelledError()); await h.flush();
  assert.equal(calls.length, 2, "nothing reloads behind the player's back");
  h.tab("schedule"); await h.flush();
  assert.equal(calls.length, 3);
  assert.equal(h.content().querySelector(".dh-error"), null);
  h.DataHub.close();
});

// #16185 m3: off season, STANDINGS' last-season request is dropped the same way.
test("a last-season STANDINGS request cancelled mid-load is asked again on the next visit; a failed one is not", async () => {
  for (const [err, asks, want] of [[cancelledError(), 2, /LAST SEASON · 2026 FINAL/], [new Error("offline"), 1, /season hasn.t started/]]) {
    const h = harness(), calls = [];
    Object.assign(h.api, { season: () => "2027", constructorStandings: () => Promise.resolve([]),
      driverStandings: (y) => (y == null ? Promise.resolve([]) : new Promise((res, reject) => calls.push({ res, reject }))) });
    h.DataHub.open("standings"); await h.flush();
    assert.equal(calls.length, 1, "the empty current year asks for last season");
    h.tab("schedule"); calls[0].reject(err); await h.flush(); await h.flush();
    h.tab("standings"); await h.flush();
    assert.equal(calls.length, asks, err.message);
    if (calls[1]) { calls[1].res([{ pos: 1, points: 9, wins: 1, name: "A B", code: "AAB", team: "T" }]); await h.flush(); await h.flush(); }
    assert.match(h.content().textContent, want);
    assert.equal(h.content().querySelector(".dh-error"), null);
    h.DataHub.close();
  }
});

// #15377 A2: the second tap raised telGen, so the finished load was thrown away under its own spinner.
for (const outcome of ["success", "failure"]) test(`tapping TELEMETRY again mid-COMPARE keeps the load: ${outcome}`, async () => {
  const h = harness({ realTelemetry: true, drivers: TWO });
  await startCompare(h);
  const before = h.cancels;
  h.tab("telemetry"); await h.flush();
  assert.equal(h.cancels, before, "nothing is aborted");
  h.pending.splice(0).forEach((p) => outcome === "success" ? p.res() : p.reject(new Error("lane failed")));
  await h.flush(); await h.flush();
  assert.equal(h.content().querySelector(".dh-telem-detail").querySelector(".dh-spinner"), null, "no endless spinner");
  if (outcome === "success") assert.ok(h.root.querySelector(".dh-tpopup")?.open, "the popup opens");
  else assert.ok(h.content().querySelector(".dh-retry"), "the error offers RETRY");
  h.DataHub.close();
});

for (const where of ["on return to it", "while another tab is on screen"]) test(`TELEMETRY's driver list cancelled ${where} loads again, with no error`, async () => {
  const h = harness({ realTelemetry: true, drivers: TWO });
  h.DataHub.open("telemetry");
  for (const name of ["latestSession", "meetings"]) await h.settle(name);
  const at = h.pending.findIndex((p) => p.name === "drivers");
  assert.ok(at >= 0, "the driver list is loading");
  const [list] = h.pending.splice(at, 1);
  h.tab("schedule"); await h.flush();
  if (where === "on return to it") h.tab("telemetry");
  list.reject(cancelledError()); await h.flush();
  h.tab("telemetry"); await h.drain();
  assert.equal(h.content().querySelector(".dh-error"), null);
  assert.ok(h.content().find((n) => n.classList.contains("dh-dchip")), "the drivers are listed");
  h.DataHub.close();
});

test("a failed reload after a cancelled driver list leaves no spinner under its error card", async () => {
  const clock = { now: Date.parse("2026-10-04T15:00:00Z"), setTimeout, clearTimeout };
  const h = harness({ realTelemetry: true, drivers: TWO, clock });
  h.DataHub.open("telemetry");
  for (const name of ["latestSession", "meetings"]) await h.settle(name);
  const [list] = h.pending.splice(h.pending.findIndex((p) => p.name === "drivers"), 1);
  h.tab("schedule"); await h.flush();
  list.reject(cancelledError()); await h.drain();
  clock.now += 10 * 60000;                           // the shared selection is stale: the rebuild asks for the latest session
  h.tab("telemetry"); await h.flush();
  const at = h.pending.findIndex((p) => p.name === "latestSession");
  assert.ok(at >= 0, "the rebuild asks again");
  h.pending.splice(at, 1)[0].reject(new Error("offline")); await h.flush();
  assert.ok(h.content().querySelector(".dh-retry"), "the error offers RETRY");
  assert.equal(h.content().querySelector(".dh-spinner"), null);
  h.DataHub.close();
});

test("a driver list cancelled by closing the hub asks for nothing more", async () => {
  const h = harness({ realTelemetry: true, drivers: TWO });
  h.DataHub.open("telemetry");
  for (const name of ["latestSession", "meetings"]) await h.settle(name);
  const old = h.pending.splice(0);
  h.DataHub.close();
  old.forEach((p) => p.reject(cancelledError())); await h.flush();
  assert.equal(h.pending.length, 0);
});

// M24: leaving TELEMETRY mid-COMPARE used to leave its OpenF1 lane fetches queued in F1API's serialized lane, so the next
// tab waited behind work nobody would render. Only hub close() and WATCH cancelled.
async function startCompare(h) {
  h.DataHub.open("telemetry");
  await h.drain();                                   // latestSession, meetings, sessions, drivers
  const chips = [];
  (function walk(n) { n.children.forEach((c) => { if (c.classList.contains("dh-dchip")) chips.push(c); walk(c); }); })(h.content());
  assert.equal(chips.length, 2, "two drivers to pick");
  chips.forEach((c) => c.dispatch("click"));
  const go = h.content().find((n) => n.classList.contains("dh-livebtn") && /COMPARE 2/.test(n.textContent));
  assert.ok(go, "COMPARE 2 LAPS is offered");
  // Keep each mutation handler so it can be exercised against a deferred load,
  // including summary buttons whose nodes LOAD subsequently detaches.
  const remove = h.content().querySelector(".dh-lane-x");
  const clear = h.content().querySelector(".dh-lane-clear");
  go.dispatch("click"); await h.flush();
  assert.equal(h.pending.filter((p) => p.name === "fastestLap").length, 2, "both lanes are fetching");
  return { chips, remove, clear };
}

test("leaving TELEMETRY mid-COMPARE cancels the in-flight lane fetches once, and the tab rebuilds on return", async () => {
  const h = harness({ realTelemetry: true, drivers: [{ num: 1, name: "A One", code: "ONE" }, { num: 2, name: "B Two", code: "TWO" }] });
  await startCompare(h);
  const before = h.cancels;
  h.tab("results"); await h.flush();
  assert.equal(h.cancels - before, 1, "F1API.cancelAll() ran for the abandoned COMPARE");
  await h.drain();
  h.tab("telemetry"); await h.drain();
  assert.ok(h.content().find((n) => n.classList.contains("dh-dchip")), "TELEMETRY is rebuilt with its driver chips, not left half-failed");
  const again = h.cancels;
  h.tab("live"); await h.drain();
  assert.equal(h.cancels, again, "leaving with no lane in flight cancels nothing");
});

// 14-F8: a SCHEDULE / STANDINGS / EXPORT tab that failed stayed "failed" across a
// hub close and reopen (close() only dropped the picker tabs), so a player who
// opened DATA offline, reconnected and reopened it was shown the old error card
// until they found RETRY. A reopen is a fresh intent.
test("closing and reopening the hub retries a tab that failed, instead of repainting its error", async () => {
  const h = harness({ scheduleOnline: false });
  h.DataHub.open("schedule"); await h.drain();
  assert.ok(h.content().querySelector(".dh-error"), "offline: SCHEDULE shows its error card");
  assert.equal(h.scheduleCalls, 1);
  h.DataHub.close(); await h.flush();
  h.setOnline(true);
  h.DataHub.open("schedule"); await h.drain();
  assert.equal(h.scheduleCalls, 2, "the reopen asked again");
  assert.equal(h.content().querySelector(".dh-error"), null, "…and the error card is gone");
});

test("closing the hub keeps a good tab's cached copy (only failures are forgotten)", async () => {
  const h = harness();
  h.DataHub.open("schedule"); await h.drain();
  assert.equal(h.scheduleCalls, 1);
  h.DataHub.close(); await h.flush();
  h.DataHub.open("schedule"); await h.drain();
  assert.equal(h.scheduleCalls, 1, "inside its freshness window the reopen reuses the copy");
});

// 14-F5: M24 aborted the lanes only on LEAVING the tab. Changing GP / YEAR / SESSION inside TELEMETRY left the
// COMPARE lanes ahead of the picker's own next request in F1API's serialized lane, so the new list waited them out.
const TWO = [{ num: 1, name: "A One", code: "ONE" }, { num: 2, name: "B Two", code: "TWO" }];

test("changing SESSION mid-COMPARE aborts the stale lane fetches before the new driver list is asked for", async () => {
  const h = harness({ realTelemetry: true, drivers: TWO });
  await startCompare(h);
  const [, sesSel] = h.content().selects();
  const before = h.cancels;
  sesSel.value = "500"; sesSel.dispatch("change");
  assert.equal(h.cancels - before, 1, "F1API.cancelAll() ran for the abandoned COMPARE");
  await h.drain();
  assert.ok(h.content().find((n) => n.classList.contains("dh-dchip")), "the new session's driver chips render");
});

test("changing GRAND PRIX mid-COMPARE aborts the lanes BEFORE the picker queues its sessions request", async () => {
  const h = harness({ realTelemetry: true, drivers: TWO });
  await startCompare(h);
  const [gpSel] = h.content().selects();
  const before = h.cancels;
  gpSel.value = "40"; gpSel.dispatch("change");
  assert.equal(h.cancels - before, 1, "cancelled synchronously, ahead of sessions(40)");
  assert.ok(h.pending.some((p) => p.name === "sessions(40)"), "the picker's own request is the one that follows");
  await h.drain();
});

test("changing GP / SESSION with no lane in flight cancels nothing", async () => {
  const h = harness({ realTelemetry: true, drivers: TWO });
  h.DataHub.open("telemetry");
  await h.drain();
  const [gpSel, sesSel] = h.content().selects();
  const before = h.cancels;
  sesSel.value = "500"; sesSel.dispatch("change"); await h.drain();
  gpSel.value = "40"; gpSel.dispatch("change"); await h.drain();
  assert.equal(h.cancels, before);
});

for (const outcome of ["success", "error"]) test(`deselecting a pending telemetry driver ignores its late ${outcome}`, async () => {
  const h = harness({ realTelemetry: true, drivers: TWO });
  h.DataHub.open("telemetry"); await h.drain();
  const chip = h.content().find((n) => n.classList.contains("dh-dchip"));
  chip.dispatch("click");
  h.content().find((n) => n.classList.contains("dh-livebtn") && /LOAD FASTEST LAP/.test(n.textContent)).dispatch("click");
  await h.flush();
  const request = h.pending.shift();
  assert.equal(request.name, "fastestLap");
  const before = h.cancels;
  chip.dispatch("click");
  assert.match(h.content().querySelector(".dh-telem-detail").textContent, /Select one driver/);
  if (outcome === "success") request.res(); else request.reject(new Error("late network failure"));
  await h.drain();
  assert.equal(!!h.root.querySelector(".dh-tpopup"), false, "old selection cannot open a modal");
  assert.equal(!!h.content().querySelector(".dh-error"), false, "old selection cannot replace the tray with an error");
  assert.match(h.content().querySelector(".dh-telem-detail").textContent, /Select one driver/);
  assert.equal(h.cancels, before + 1, "abandoned lane work releases the transport");
  h.DataHub.close();
});

for (const tab of ["results", "live", "telemetry"]) for (const empty of ["meeting", "year"]) {
  test(`${tab}: a successful empty ${empty} clears the previous session and survives sibling visits`, async () => {
    const year = new Date().getFullYear() - 1;
    const h = harness({ realTelemetry: true, drivers: TWO,
      emptyMeeting: empty === "meeting" ? 40 : null, emptyYear: empty === "year" ? year : null,
      latest: { sessionKey: 500, meetingKey: 50, year: new Date().getFullYear(), name: "OLD SESSION", type: "Race", circuit: "OLD CIRCUIT" } });
    h.DataHub.open(tab); await h.drain();
    assert.match(h.content().textContent, /OLD SESSION/);
    if (empty === "meeting") {
      const gp = h.content().selects()[0]; gp.value = "40"; gp.dispatch("change");
    } else {
      h.content().find((n) => n.tagName === "BUTTON" && n.textContent === String(year)).dispatch("click");
    }
    await h.drain();
    assert.doesNotMatch(h.content().textContent, /OLD SESSION|OLD CIRCUIT/);
    assert.match(h.content().textContent, /no data/);
    assert.ok(h.content().querySelector(".dh-empty"), "the old body is replaced by the tab's empty state");
    h.tab(tab === "results" ? "live" : "results"); await h.flush();
    assert.equal(h.pending.some((p) => p.name === "latestSession"), false, "empty explicit selection must not revert to latest");
    await h.drain();
    assert.doesNotMatch(h.content().textContent, /OLD SESSION|OLD CIRCUIT/);
    assert.ok(h.content().querySelector(".dh-picker"), "an empty selection keeps its picker available");
    h.tab(tab); await h.drain();
    if (empty === "meeting") {
      const gp = h.content().selects()[0]; gp.value = "50"; gp.dispatch("change");
    } else {
      h.content().find((n) => n.tagName === "BUTTON" && n.textContent === String(year + 1)).dispatch("click");
    }
    await h.drain();
    assert.match(h.content().textContent, /Race/);
    assert.doesNotMatch(h.content().selects()[1].textContent, /no data/);
    h.DataHub.close();
  });
}

for (const tab of ["results", "live", "telemetry"]) for (const failed of ["meeting", "year"]) {
  test(`${tab}: failed explicit ${failed} clears the old body and retains a retryable selection`, async () => {
    const year = new Date().getFullYear() - 1;
    const h = harness({ realTelemetry: true, drivers: TWO,
      latest: { sessionKey: 500, meetingKey: 50, year: year + 1, name: "OLD SESSION", type: "Race", circuit: "OLD CIRCUIT" } });
    h.DataHub.open(tab); await h.drain();
    assert.match(h.content().textContent, /OLD SESSION/);
    if (failed === "meeting") {
      const gp = h.content().selects()[0]; gp.value = "40"; gp.dispatch("change");
    } else h.content().find(n => n.tagName === "BUTTON" && n.textContent === String(year)).dispatch("click");
    await h.flush();
    const request = h.pending.shift();
    assert.equal(request.name, failed === "meeting" ? "sessions(40)" : "meetings");
    if (tab === "results") {
      const results = h.content().querySelector(".dh-res-body");
      assert.ok(results.querySelector(".dh-loading"), "the old classification is replaced by a spinner");
      assert.equal(results.querySelector(".dh-empty"), null);
      assert.equal(h.content().querySelector(".dh-footnote"), null);
    }
    request.reject(new Error("offline picker")); await h.flush();
    assert.doesNotMatch(h.content().textContent, /OLD SESSION|OLD CIRCUIT/);
    const retry = h.content().querySelector(".dh-picker-retry");
    assert.ok(retry, "metadata failure provides a scoped retry button");
    assert.match(retry.getAttribute("aria-label"), /Retry/);
    retry.dispatch("click"); await h.flush();
    assert.equal(h.pending[0].name, failed === "meeting" ? "sessions(40)" : "meetings");
    h.pending.shift().reject(new Error("still offline")); await h.flush();
    if (tab === "results") {
      const results = h.content().querySelector(".dh-res-body");
      assert.equal(results.querySelector(".dh-empty").textContent, "Couldn't load results. Check your connection and retry.");
      assert.equal(results.querySelector(".dh-loading"), null);
      assert.equal(h.content().querySelector(".dh-footnote"), null);
    }
    h.tab(tab === "results" ? "live" : "results"); await h.flush();
    assert.equal(h.pending.some(p => p.name === "latestSession"), false, "failed explicit intent cannot revert to latest");
    await h.drain();
    if (failed === "year") assert.equal(h.meetingYears.at(-1), year);
    else assert.equal(h.content().selects()[0].children.find(op => op.selected).value, "40");
    assert.doesNotMatch(h.content().textContent, /OLD SESSION|OLD CIRCUIT/);
    h.DataHub.close();
  });
}

for (const failed of ["meeting", "year"]) test(`a detached failed ${failed} preserves intent without invalidating the current loader`, async () => {
  const year = new Date().getFullYear() - 1;
  const h = harness({ realTelemetry: true, drivers: TWO });
  h.DataHub.open("results"); await h.drain();
  if (failed === "meeting") {
    const gp = h.content().selects()[0]; gp.value = "40"; gp.dispatch("change");
  } else h.content().find(n => n.tagName === "BUTTON" && n.textContent === String(year)).dispatch("click");
  h.tab("telemetry"); await h.flush();
  const request = h.pending.shift();
  assert.equal(request.name, failed === "meeting" ? "sessions(40)" : "meetings");
  request.reject(new Error("detached failure")); await h.drain();
  assert.equal(!!h.content().querySelector(".dh-loading"), false);
  h.tab("results"); await h.flush();
  assert.equal(h.pending.some(p => p.name === "latestSession"), false);
  await h.drain();
  if (failed === "year") assert.equal(h.meetingYears.at(-1), year);
  assert.ok(h.content().querySelector(".dh-picker"));
  h.DataHub.close();
});

for (const via of ["manual", "auto"]) test(`LIVE ${via} refresh ages phase and time copy across session boundaries`, async () => {
  const timers = new Map(); let nextTimer = 0;
  const clock = { now: Date.parse("2026-10-04T11:29:59Z"),
    setTimeout(fn, ms) { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); } };
  const h = harness({ clock });
  h.DataHub.open("live"); await h.drain();
  const badge = () => h.content().querySelector(".dh-live-state");
  assert.equal(badge().getAttribute("data-state"), "upcoming");
  assert.match(h.content().textContent, /Starts /);
  const auto = h.content().find(n => n.tagName === "BUTTON" && n.textContent === "AUTO");
  const refresh = h.content().find(n => n.tagName === "BUTTON" && /REFRESH/.test(n.textContent));
  if (via === "auto") auto.dispatch("click");
  const run = async () => {
    if (via === "manual") refresh.dispatch("click");
    else {
      assert.equal(timers.size, 1, "AUTO owns exactly one settlement-driven timer");
      const [id, timer] = [...timers][0]; timers.delete(id);
      assert.equal(timer.ms, 30000); timer.fn();
    }
    await h.drain();
  };
  clock.now += 32 * 60e3; await run();   // past the start (the badge opened 30 min earlier, #6835)
  assert.equal(badge().getAttribute("data-state"), "live");
  assert.equal(badge().textContent, "LIVE");
  assert.match(h.content().textContent, /Started /);
  clock.now += 4 * 3600e3; await run();
  assert.equal(badge().getAttribute("data-state"), "completed");
  assert.equal(badge().textContent, "COMPLETED");
  // #13719: a finished session's AUTO does not re-arm (3 OpenF1 deltas per 30 s for nothing).
  if (via === "auto") assert.equal(timers.size, 0, "no AUTO re-arm once the session is COMPLETED");
  h.DataHub.close();
  assert.equal(timers.size, 0);
});

for (const empty of ["meeting", "year"]) for (const nextTab of ["standings", "telemetry"]) {
  test(`a detached empty ${empty} stays selected while ${nextTab}'s current load settles`, async () => {
    const year = FIXTURE_YEAR - 1;
    const h = harness({ realTelemetry: true, drivers: TWO, emptyMeeting: empty === "meeting" ? 40 : null,
      emptyYear: empty === "year" ? year : null });
    h.DataHub.open("results"); await h.drain();
    if (empty === "meeting") {
      const gp = h.content().selects()[0]; gp.value = "40"; gp.dispatch("change");
    } else h.content().find((n) => n.tagName === "BUTTON" && n.textContent === String(year)).dispatch("click");
    h.tab(nextTab); await h.flush();
    await h.settle(empty === "meeting" ? "sessions(40)" : "meetings");
    await h.drain();
    assert.equal(!!h.content().querySelector(".dh-loading"), false, "the abandoned pick did not invalidate the current loader");
    h.resultKeys.length = 0;
    h.tab("results"); await h.flush();
    assert.equal(h.pending.some((p) => p.name === "latestSession"), false, "the detached empty pick remains pinned");
    await h.drain();
    assert.deepEqual(h.resultKeys, [], "the previous race is not fetched again");
    assert.ok(h.content().querySelector(".dh-empty"));
    assert.match(h.content().textContent, /no data/);
    h.DataHub.close();
  });
}

for (const tab of ["results", "live", "telemetry"]) {
  test(`${tab}: a pinned empty meeting hydrates its body when sessions become available on rebuild`, async () => {
    const h = harness({ realTelemetry: true, drivers: TWO, emptyMeeting: 40 });
    h.DataHub.open(tab); await h.drain();
    const gp = h.content().selects()[0]; gp.value = "40"; gp.dispatch("change"); await h.drain();
    assert.ok(h.content().querySelector(".dh-empty"));
    h.DataHub.close(); h.setEmptyMeeting(null);
    h.DataHub.open(tab); await h.drain();
    assert.equal(h.content().selects()[1].children.some((op) => op.textContent === "Race"), true);
    const body = h.content().querySelector(tab === "results" ? ".dh-res-body" : ".dh-split-L");
    assert.match(body.textContent, /Race/, "the selected session and rendered body agree");
    if (tab !== "results") assert.ok(h.content().querySelector(".dh-live-title"), "session metadata is rendered outside the picker");
    if (tab === "telemetry") assert.ok(h.content().querySelector(".dh-dchip"));
    h.DataHub.close();
  });
}

test("detached hydration cannot invalidate or strand the newly loading session tab", async () => {
  const h = harness({ realTelemetry: true, drivers: TWO, emptyMeeting: 40 });
  h.DataHub.open("results"); await h.drain();
  const gp = h.content().selects()[0]; gp.value = "40"; gp.dispatch("change"); await h.drain();
  h.DataHub.close(); h.setEmptyMeeting(null);
  h.DataHub.open("results"); await h.flush();
  h.tab("telemetry"); await h.flush();
  await h.drain();
  assert.equal(!!h.content().querySelector(".dh-loading"), false);
  assert.ok(h.content().querySelector(".dh-dchip"), "the attached tab hydrates even if the detached picker filled shared metadata first");
  h.DataHub.close();
});

// A tray edit is a new intent even when the old provider ignores cancellation.
// Resolve AND reject the old requests: neither completion owns the new detail.
for (const mutation of ["chip", "remove", "clear"]) {
  for (const outcome of ["success", "failure"]) {
    test(`telemetry ${mutation} invalidates a pending comparison's late ${outcome}`, async () => {
      const h = harness({ realTelemetry: true, drivers: TWO });
      const controls = await startCompare(h);
      const before = h.cancels;
      (mutation === "chip" ? controls.chips[0] : controls[mutation]).dispatch("click");
      assert.equal(h.cancels, before + 1, "the abandoned lanes release the provider queue immediately");
      const detail = h.content().querySelector(".dh-telem-detail");
      const selected = detail.textContent;
      assert.match(selected, mutation === "clear" ? /Select one driver/ : /B Two/);
      assert.equal(detail.querySelector(".dh-spinner"), null);
      const old = h.pending.splice(0);
      assert.equal(old.length, 2);
      old.forEach((p) => outcome === "success" ? p.res() : p.reject(new Error("old lane failed")));
      await h.flush(); await h.flush();
      assert.equal(detail.textContent, selected, "late work preserves the current selection");
      assert.equal(h.root.querySelector(".dh-tpopup"), null, "late success cannot resurrect a popup");
      assert.equal(detail.querySelector(".dh-error"), null, "late failure cannot offer RETRY for old lanes");
    });
  }
}

test("a new telemetry load wins while cancelled lanes unwind, and its summary rebuild does not cancel it", async () => {
  const h = harness({ realTelemetry: true, drivers: TWO });
  const { chips } = await startCompare(h);
  chips[0].dispatch("click");
  const afterEdit = h.cancels;
  h.content().find((n) => n.classList.contains("dh-livebtn") && n.textContent === "LOAD FASTEST LAP").dispatch("click");
  await h.flush();
  assert.equal(h.pending.length, 3);
  h.pending.pop().res();                             // newest load finishes first
  await h.flush(); await h.flush();
  const popup = h.root.querySelector(".dh-tpopup");
  assert.ok(popup && popup.open, "the current successful load opens its popup");
  assert.match(popup.textContent, /B Two/);
  assert.doesNotMatch(popup.textContent, /A One/);
  assert.equal(h.cancels, afterEdit, "success calls syncChips without cancelling the new view");
  const old = h.pending.splice(0);
  old[0].res(); old[1].reject(new Error("cancelled old lane failed late"));
  await h.flush(); await h.flush();
  assert.equal(h.root.querySelector(".dh-tpopup"), popup, "out-of-order stale completions leave the current popup alone");
  assert.equal(h.content().querySelector(".dh-error"), null);
  h.DataHub.close();
});

test("tray mutation invalidation preserves a driver's cross-session comparison within one meeting", async () => {
  const h = harness({ realTelemetry: true, drivers: TWO, sessions: [
    { sessionKey: 499, meetingKey: 50, name: "Qualifying", type: "Qualifying" },
    { sessionKey: 500, meetingKey: 50, name: "Race", type: "Race" }
  ] });
  h.DataHub.open("telemetry"); await h.drain();
  h.content().querySelector(".dh-dchip").dispatch("click");
  const [, session] = h.content().selects();
  session.value = "499"; session.dispatch("change"); await h.drain();
  h.content().querySelector(".dh-dchip").dispatch("click");
  const go = h.content().find((n) => n.classList.contains("dh-livebtn") && /COMPARE 2/.test(n.textContent));
  assert.ok(go, "the Race lane survives the session switch and Qualifying adds a second lane");
  const before = h.cancels;
  go.dispatch("click"); await h.drain();
  assert.deepEqual(h.fastestKeys, [{ sessionKey: 500, num: 1 }, { sessionKey: 499, num: 1 }]);
  assert.equal(h.cancels, before, "a successful current comparison is not cancelled by syncChips");
  const popup = h.root.querySelector(".dh-tpopup");
  assert.ok(popup && popup.open);
  assert.match(popup.textContent, /A One R vs A One Q/);
  h.DataHub.close();
});

for (const pick of ["year", "meeting"]) test(`an older latest response cannot replace a pending explicit ${pick} change`, async () => {
  const h = harness();
  h.DataHub.open("results"); await h.drain();
  h.tab("live"); await h.flush();   // force a latest response ahead of the next picker request
  h.tab("results"); await h.flush();
  if (pick === "year") {
    const year = h.content().find((n) => n.classList.contains("dh-pill") && n.textContent === String(FIXTURE_YEAR - 1));
    assert.ok(year); year.dispatch("click");
  } else {
    const gp = h.content().selects()[0]; gp.value = "40"; gp.dispatch("change");
  }
  await h.flush();
  assert.equal(h.pending[0].name, "latestSession", "reproduce the real FIFO order");
  await h.drain();
  assert.equal(h.resultKeys.at(-1), 400, "the explicit meeting's classification replaces the old body");
  const selected = h.content().selects()[1].children.find((option) => option.selected);
  assert.equal(selected.value, "400", "the session picker agrees with the selected meeting");
  if (pick === "year") assert.ok(h.meetingYears.slice(1).every((year) => year === FIXTURE_YEAR - 1),
    "the late LIVE load must also retain the requested year");
  h.DataHub.close();
});

test("developer export stays directly reachable outside player tab navigation", async () => {
  const h = harness();
  const exp = h.root.find((n) => n.id === "dh-tab-export");
  assert.equal(exp.parentNode.tagName, "DETAILS");
  assert.equal(exp.getAttribute("role"), null);
  const strip = h.root.find((n) => n.classList.contains("dh-tabs"));
  assert.equal(strip.children.length, 6);
  assert.ok(strip.children.every((n) => n.getAttribute("role") === "tab"));
  h.DataHub.open("export"); await h.drain();
  assert.ok(!exp.parentNode.open, "#14167 f14: EXPORT as the page leaves ⋯ shut (open, it padded the head)");
  assert.equal(h.content().getAttribute("role"), "region");
  assert.equal(h.content().getAttribute("aria-labelledby"), exp.id);
  h.tab("schedule"); await h.drain();
  assert.equal(h.content().getAttribute("role"), "tabpanel");
});

// hunt F4: a second open() while the hub is up overwrote returnFocus with an element inside the dialog, so
// close() focused something hidden instead of the control the player opened the hub from.
test("a double open() keeps the focus origin of the FIRST open", async () => {
  const h = harness();
  let focused = null;
  const origin = h.document.createElement("button"); origin.id = "mb-data"; origin.focus = () => { focused = origin; };
  h.root.parentNode.appendChild(origin);
  h.document.activeElement = origin;
  h.DataHub.open("schedule"); await h.drain();
  const inside = h.root.find((n) => n.id === "dh-panel");
  h.document.activeElement = inside;                  // focus moved into the dialog
  h.DataHub.open(); await h.drain();
  h.DataHub.close();
  assert.equal(focused, origin, "close() returns focus to where the first open came from");
});

// hunt F5: forgetRaw() cleared only localStorage, but a body over 256K (an unfinished race's /position grid)
// lives in the transport's memory cache alone, so the stale copy kept being served after the "forget".
test("transport.forget(url) drops an oversize body from memory as well as localStorage", async () => {
  const url = "https://api.openf1.org/v1/position?session_key=777";
  const big = [{ d: "x".repeat(300 * 1024) }];
  let fetches = 0;
  const store = new Map();
  const ctx = vm.createContext({ Date, AbortController, setTimeout, clearTimeout, Log: { info() {}, warn() {} },
    fetch: async () => { fetches++; return { ok: true, status: 200, headers: { get: () => null }, json: async () => big }; },
    localStorage: { get length() { return store.size; }, key: (i) => [...store.keys()][i],
      getItem: (k) => store.get(k) || null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/data/api-transport.js"), "utf8"), ctx, { filename: absSrc("js/data/api-transport.js") });
  const transport = vm.runInContext("F1Transport", ctx).create("https://api.openf1.org/v1", 7 * 86400000);
  await transport.request(url, 60000);
  await transport.request(url, 60000);
  assert.equal(fetches, 1, "the second read is served from the memory cache");
  assert.equal(typeof transport.forget, "function", "the transport exposes forget(url)");
  transport.forget(url);
  await transport.request(url, 60000);
  assert.equal(fetches, 2, "after forget() the body is fetched again");
});

for (const origin of ["live", "results", "telemetry"]) test(`a pending year selection from ${origin} survives switching tabs`, async () => {
  const h = harness({ realTelemetry: true });
  h.DataHub.open(origin); await h.drain();
  h.resultKeys.length = 0;
  const year = FIXTURE_YEAR - 1;
  h.content().find((n) => n.tagName === "BUTTON" && n.textContent === String(year)).dispatch("click");
  h.tab(origin === "results" ? "live" : "results"); await h.flush();
  assert.equal(h.pending.some((p) => p.name === "latestSession"), false);
  await h.drain();
  if (origin === "results") { h.tab("results"); await h.drain(); }
  assert.equal(h.resultKeys.at(-1), 400);
  assert.equal(h.content().selects()[1].children.find((o) => o.selected).value, "400");
  assert.ok(h.content().find((n) => n.tagName === "BUTTON" && n.textContent === String(year) && n.classList.contains("active")));
  h.DataHub.close();
});

// UI matrix 2026-11-25 row 6 (keyboard / D-pad): arrows counted from the SELECTED tab, not the focused one; Up/Down
// left the head through MenuNav's walker (to the panel's last link, or <body>); ⋯ EXPORT and ✕ were never reached.
test("the Data Hub head row walks from the focused control, enters the panel on Down and reaches ⋯ EXPORT and ✕", async () => {
  let panelBtn = null;
  const MenuNav = { items: () => (panelBtn ? [panelBtn] : []), step: (_from, _dx, _dy, list) => list[0] || null };
  const h = harness({ globals: { MenuNav } });
  h.DataHub.open(); await h.drain();
  const byId = (id) => h.root.find((n) => n.id === id);
  const head = h.root.find((n) => n.classList.contains("sheet-head"));
  assert.equal(head.getAttribute("data-nav"), "own", "MenuNav leaves the head's arrows to the hub");
  const summary = h.root.find((n) => n.tagName === "SUMMARY");
  const menu = summary.parentNode;
  const selected = () => ["schedule", "standings", "results", "live", "telemetry", "race"].find((id) => byId("dh-tab-" + id).getAttribute("aria-selected") === "true");
  const key = (k, target = h.document.activeElement) => {
    const ev = { key: k, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    h.document.dispatch("keydown", ev);
    return ev;
  };
  const focused = () => h.document.activeElement && (h.document.activeElement.id || h.document.activeElement.tagName);
  assert.equal(selected(), "schedule");
  byId("dh-tab-live").focus();                          // a pad walked here without selecting
  key("ArrowRight");
  assert.equal(focused(), "dh-tab-telemetry", "Right moves from the FOCUSED tab");
  assert.equal(selected(), "telemetry", "and selects it");
  key("ArrowRight"); assert.equal(focused(), "dh-tab-race");
  key("ArrowRight"); assert.equal(focused(), "SUMMARY", "Right off the last tab reaches ⋯");
  assert.equal(selected(), "race", "⋯ is not a tab: the selection stays");
  key("ArrowDown");
  assert.equal(focused(), "dh-tab-export", "Down on ⋯ opens the menu onto EXPORT");
  assert.equal(menu.open, true);
  key("ArrowUp"); assert.equal(focused(), "SUMMARY"); assert.equal(menu.open, false, "leaving EXPORT shuts the menu");
  key("ArrowRight"); assert.equal(focused(), "dh-close-btn", "then ✕");
  key("ArrowRight"); assert.equal(focused(), "dh-tab-schedule", "the row wraps");
  key("ArrowLeft"); assert.equal(focused(), "dh-close-btn", "and back");
  byId("dh-tab-schedule").focus(); key("ArrowRight");
  assert.equal(selected(), "standings");
  const up = key("ArrowUp");
  assert.equal(up.defaultPrevented, true, "Up is consumed: nothing is above the head");
  assert.equal(focused(), "dh-tab-standings", "Up stays on the tab");
  byId("dh-tab-results").focus(); key("ArrowDown");
  assert.equal(focused(), "dh-tab-results", "an empty panel: Down stays");
  assert.equal(selected(), "standings", "Up/Down never select");
  panelBtn = new (h.root.constructor)("button");
  h.content().appendChild(panelBtn);
  byId("dh-tab-standings").focus(); key("ArrowDown");
  assert.equal(h.document.activeElement, panelBtn, "Down enters the panel");
  // Up out of the panel lands on the SELECTED tab, whatever tab the walker picked.
  byId("dh-tab-live").focus();
  head.listeners.focusin.forEach((f) => f({ target: byId("dh-tab-live"), relatedTarget: panelBtn }));
  assert.equal(focused(), "dh-tab-standings");
  // A tap is not the walker: the tapped tab keeps the focus its pointerdown gave it, and its click selects it.
  panelBtn.focus();
  head.listeners.pointerdown.forEach((f) => f({ target: byId("dh-tab-live") }));
  byId("dh-tab-live").focus();
  head.listeners.focusin.forEach((f) => f({ target: byId("dh-tab-live"), relatedTarget: panelBtn }));
  byId("dh-tab-live").dispatch("click");
  assert.equal(focused(), "dh-tab-live", "a tapped tab is not pulled back to the old selection");
  assert.equal(selected(), "live");
  h.DataHub.close(); await h.drain();
});

// UI hunt 2026-10-29 #11: WATCH opens the hub on "race"; the DATA door then
// reopened on WATCH & DRIVE because both doors shared one tab memory.
test("a door's requested tab does not replace the DATA door's remembered tab", async () => {
  const h = harness();
  const selected = () => ["schedule", "standings", "race"].find((id) => h.root.find((n) => n.id === "dh-tab-" + id).getAttribute("aria-selected") === "true");
  h.DataHub.open("race"); await h.drain(); h.DataHub.close();
  h.DataHub.open(); await h.drain();
  assert.equal(selected(), "schedule", "DATA after WATCH opens the default tab");
  h.tab("standings"); await h.drain(); h.DataHub.close();
  h.DataHub.open("race"); await h.drain(); h.DataHub.close();
  h.DataHub.open(); await h.drain();
  assert.equal(selected(), "standings", "the player's own last pick is still remembered");
  h.DataHub.close(); await h.drain();
});

// OPENF1'S LIVE WINDOW (W23 #1). The free tier refuses requests from 30 min
// before a session until 30 min after it ends (https://openf1.org/ FAQ). The
// cache-bypassing latestSession(0) then answers 401/403, which the transport
// never papers over with a stale copy — RESULTS/LIVE/TELEMETRY/WATCH all
// failed as "SERVICE UNAVAILABLE". The fallback is the stored latest session.
const reasonCard = (h, reason) => h.content().find((n) => n.dataset && n.dataset.reason === reason);

function lockedLatest(h, cached) {
  const calls = [];
  h.api.latestSession = (ttl) => {
    calls.push(ttl);
    if (ttl === 0 || !cached) {
      const e = new Error("HTTP 401 for https://api.openf1.org/v1/sessions?session_key=latest");
      e.status = 401;
      return Promise.reject(e);
    }
    return Promise.resolve(cached);
  };
  return calls;
}

test("a live-window 401 on the latest session opens the cached session under a LIVE SESSION card", async () => {
  const h = harness();
  const calls = lockedLatest(h, { sessionKey: 500, meetingKey: 50, year: 2026, name: "Race", type: "Race",
    dateStart: "2026-10-04T12:00:00Z" });
  h.DataHub.open("results"); await h.drain();
  assert.deepEqual(calls, [0, Infinity], "a refused live read falls back to the stored copy, whatever its age");
  const card = h.content().children.find((n) => n.dataset && n.dataset.reason === "live-auth");
  assert.ok(card, "the card is keyed live-auth");
  assert.equal(card.children[0].textContent, "LIVE SESSION IN PROGRESS");
  assert.equal(card.children[1].textContent.slice(0, 77),
    "OpenF1's free feed pauses from 30 minutes before a session until 30 minutes a");
  assert.equal(reasonCard(h, "upstream"), null, "not SERVICE UNAVAILABLE");
  assert.deepEqual(h.resultKeys, [500], "the cached session's classification still loads");
  h.DataHub.close();
});

test("a live-window 403 with no stored session still gives the picker and the card, not an error", async () => {
  const h = harness();
  lockedLatest(h, null);
  h.DataHub.open("results"); await h.drain();
  assert.ok(reasonCard(h, "live-auth"), "the LIVE SESSION card");
  assert.equal(reasonCard(h, "upstream"), null);
  assert.equal(h.content().querySelector(".dh-retry"), null, "not an error with RETRY");
  assert.ok(h.content().selects().length >= 2, "the GP/session picker is still offered");
  h.DataHub.close();
});

test("the lockout is read from err.status: a 500 is still SERVICE UNAVAILABLE", async () => {
  const h = harness();
  h.api.latestSession = () => { const e = new Error("Live F1 session in progress"); e.status = 500; return Promise.reject(e); };
  h.DataHub.open("results"); await h.drain();
  assert.ok(reasonCard(h, "upstream"), "SERVICE UNAVAILABLE");
  assert.equal(reasonCard(h, "live-auth"), null);
  h.DataHub.close();
});

// W23 #4: the LIVE "updated" stamp read cached weather/drivers keys (it could
// never see positions or intervals) and fell back to the paint time. It is the
// time a position or interval request last settled ok.
test("LIVE's updated stamp is the last position/interval answer, not the paint", async () => {
  const timers = new Map(); let nextTimer = 0;
  const clock = { now: Date.parse("2026-10-04T15:00:00Z"),
    setTimeout(fn, ms) { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); } };
  const h = harness({ clock });
  const at = (ms) => "updated " + new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const t0 = clock.now;
  h.DataHub.open("live"); await h.drain();
  const stamp = () => h.content().querySelector(".dh-live-updated").textContent;
  assert.equal(stamp(), at(t0));
  const fail = () => Promise.reject(Object.assign(new Error("HTTP 500"), { status: 500 }));
  h.api.livePositions = fail; h.api.liveIntervals = fail;
  clock.now += 60000;
  h.content().find((n) => n.tagName === "BUTTON" && n.textContent === "↻ REFRESH").dispatch("click");
  await h.drain();
  assert.equal(stamp(), at(t0), "weather/drivers alone do not move the stamp");
  h.DataHub.close();
});

test("LIVE: a discarded lockout batch cannot date the old classification on the next partial refresh", async () => {
  const clock = { now: Date.parse("2026-10-04T15:00:00Z"), setTimeout() { return 1; }, clearTimeout() {} };
  const h = harness({ clock });
  const positions = pos => async () => ({ values: [{ num: 1, pos }], cursor: null });
  const fail = status => () => Promise.reject(Object.assign(new Error("HTTP " + status), { status }));
  const stamp = () => h.content().querySelector(".dh-live-updated").textContent;
  const position = () => h.content().querySelector(".dh-pos").textContent;
  const refresh = async () => {
    clock.now += 60000;
    h.content().find(n => n.tagName === "BUTTON" && n.textContent === "↻ REFRESH").dispatch("click");
    await h.drain();
  };
  h.api.livePositions = positions(4);
  h.DataHub.open("live"); await h.drain();
  const original = stamp();
  assert.ok(original);
  h.api.livePositions = positions(3);
  h.api.liveIntervals = fail(403);
  await refresh();
  assert.ok(reasonCard(h, "live-auth"));
  assert.equal(position(), "4");
  h.api.livePositions = h.api.liveIntervals = fail(500);
  await refresh();
  assert.equal(position(), "4");
  assert.equal(stamp(), original, "the discarded P3 never reached the table");
  h.api.livePositions = positions(2);
  await refresh();
  assert.equal(position(), "2");
  assert.notEqual(stamp(), original, "an accepted partial update advances the stamp");
  h.DataHub.close();
});

// Hunt #5694 B2: offline, a request that falls back to its stale cache copy
// settles ok — the batch must not stamp "updated <now>" over an old payload.
test("LIVE: a batch served from a stale cache copy keeps the old stamp and says offline copy", async () => {
  const timers = new Map(); let nextTimer = 0;
  const clock = { now: Date.parse("2026-10-04T15:00:00Z"),
    setTimeout(fn, ms) { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); } };
  const h = harness({ clock });
  const at = (ms) => "updated " + new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const t0 = clock.now;
  let staleSeq = 0, staleT = null;
  h.api.staleMark = () => staleSeq;
  h.api.staleSince = (mark) => (staleSeq > mark ? staleT : null);
  h.DataHub.open("live"); await h.drain();
  const stamp = () => h.content().querySelector(".dh-live-updated").textContent;
  assert.equal(stamp(), at(t0));
  const ok = h.api.livePositions;
  h.api.livePositions = (...a) => { staleSeq++; staleT = t0 - 3600000; return ok(...a); };
  clock.now += 60000;
  h.content().find((n) => n.tagName === "BUTTON" && n.textContent === "↻ REFRESH").dispatch("click");
  await h.drain();
  assert.equal(stamp(), at(t0), "a stale fallback is not an update");
  const staleBanner = () => h.content().find((n) => n.classList.contains("dh-error") && n.getAttribute("data-state") === "stale");
  assert.ok(staleBanner(), "an offline-copy banner is up");
  h.api.livePositions = ok;
  clock.now += 60000;
  h.content().find((n) => n.tagName === "BUTTON" && n.textContent === "↻ REFRESH").dispatch("click");
  await h.drain();
  assert.equal(stamp(), at(clock.now), "a fresh answer stamps again");
  assert.equal(staleBanner(), null, "and it is gone after a fresh answer");
  h.DataHub.close();
});

test("the standings header's first row ends with Close (the tab strip is row 2, #13930)", async () => {
  const h = harness();
  h.DataHub.open("standings"); await h.drain();
  const close = h.root.find(el => el.id === "dh-close-btn");
  const kids = close.parentNode.children;
  assert.equal(kids[kids.length - 1].className, "dh-tabs", "only the row-2 strip follows ✕");
  assert.equal(kids[kids.length - 2], close, "✕ ends row 1");
  assert.equal(h.root.find(el => el.id === "dh-tab-standings").getAttribute("aria-selected"), "true");
});

// #6767: load-failure paths of the hub.
test("a throw while painting a loaded tab shows the error block, not LOADING forever", async () => {
  const bad = { querySelector() { throw new Error("render boom"); } };
  const h = harness({ globals: { DataExport: { create: () => ({ loadExport: () => Promise.resolve(bad) }) } } });
  h.DataHub.open("export"); await h.flush(); await h.flush();
  assert.equal(/LOADING/.test(h.content().textContent), false);
  assert.ok(h.content().querySelector(".dh-error"), "the failure arm paints errorBlock");
  h.DataHub.close();
});

test("RESULTS with the meetings load failing says so instead of 'no classification yet'", async () => {
  const h = harness({ latest: null });
  h.DataHub.open("results"); await h.flush(); await h.settle("latestSession");
  const i = h.pending.findIndex((p) => p.name === "meetings");
  assert.ok(i >= 0, "the picker asked for meetings");
  h.pending.splice(i, 1)[0].reject(new Error("offline")); await h.flush(); await h.flush();
  assert.equal(/No classification/i.test(h.content().textContent), false);
  assert.equal(/Couldn't load results/.test(h.content().textContent), true);
  const h2 = harness({ latest: null });
  h2.DataHub.open("results"); await h2.flush(); await h2.settle("latestSession"); await h2.settle("meetings");
  h2.pending.splice(h2.pending.findIndex((p) => p.name.startsWith("sessions")), 1)[0].reject(new Error("offline"));
  await h2.flush(); await h2.flush();
  let resolveSessions;
  h2.api.sessionsForMeeting = () => new Promise((res) => { resolveSessions = () => res([]); });
  h2.content().querySelector(".dh-retry").dispatch("click"); await h2.flush();
  const pendingCopy = h2.content().textContent;
  resolveSessions(); await h2.drain();
  assert.match(pendingCopy, /LOADING/, "#8164: retry must show loading while the session list is pending");
  h.DataHub.close(); h2.DataHub.close();
});

test("an OpenF1 404 'No results found' is held for 10 min at most, even under a week-long TTL", async () => {
  let calls = 0, now = 1_700_000_000_000; const store = new Map();
  class Clock extends Date { static now() { return now; } }
  const ctx = vm.createContext({ Date: Clock, AbortController, setTimeout, clearTimeout, Log: { info() {}, warn() {} },
    fetch: async () => { calls++; const body = JSON.stringify({ detail: "No results found." });
      return { ok: false, status: 404, headers: { get: () => null }, text: async () => body, json: async () => JSON.parse(body) }; },
    localStorage: { get length() { return store.size; }, key: (n) => [...store.keys()][n],
      getItem: (k) => store.get(k) || null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/data/api-transport.js"), "utf8"), ctx, { filename: absSrc("js/data/api-transport.js") });
  const t = vm.runInContext("F1Transport", ctx).create("https://api.openf1.org/v1", 7 * 86400000);
  const url = "https://api.openf1.org/v1/session_result?session_key=9", week = 7 * 86400000;
  assert.equal((await t.request(url, week)).length, 0);
  now += 5 * 60000;
  await t.request(url, week);
  assert.equal(calls, 1, "inside the cap the empty answer is served from cache");
  now += 6 * 60000;
  await t.request(url, week);
  assert.equal(calls, 2, "past the cap it asks again instead of serving [] for a week");
});

// #9045 C4: a feed row that throws while LIVE paints (after clear(dataEl)) left a
// blank panel and an unhandled rejection. The refresh must end on the error card.
test("a LIVE paint that throws on a malformed row shows the refresh error card", async () => {
  const h = harness();
  h.api.liveWeather = () => Promise.resolve({ value: { get airT() { throw new Error("malformed weather row"); } }, cursor: null });
  h.DataHub.open("live"); await h.drain(); await h.flush();
  const card = h.content().querySelector(".dh-error");
  assert.ok(card, "the panel shows an error card, not a blank body");
  assert.match(card.textContent, /Couldn't refresh live data/);
  assert.equal(card.getAttribute("data-state"), "failed");
  h.DataHub.close();
});

// G560 (#11109): open() runs showTab() before TopModal's showModal microtask, so
// the strip has no boxes yet (scrollWidth 0) and the overflow-gated reveal never
// ran: a later tab opened clipped on a phone. The reveal now runs after the open.
test("open() reveals a clipped active tab once the modal has laid out", async () => {
  const h = harness();
  markStripOverflow(h, false);
  const strip = h.root.find((n) => n.classList.contains("dh-tabs"));
  strip.scrollWidth = 0; strip.clientWidth = 0;       // the dialog is not open yet: no boxes
  h.DataHub.open("standings");
  assert.equal(h.scrolls.length, 0, "the synchronous showTab() cannot see the overflow");
  markStripOverflow(h, true);                           // showModal ran: the strip lays out and overflows
  await h.flush();                                      // microtasks only: no tab load settles (that re-runs showTab)
  const call = h.scrolls.filter((c) => c.id === "dh-tab-standings").pop();
  assert.ok(call, "the active tab is scrolled into view after the modal opens");
  assert.equal(call.o.inline, "nearest");
});

// G561 + G562 (#11109): the offline card sizes to its content, and a selected
// Data Hub tab carries one indicator in every look and contrast mode.
test("the offline card does not flex-grow and a selected tab has one indicator", async () => {
  const { cssRules, rulesFor } = await import("../helpers/css-rules.mjs");
  const data = cssRules(fs.readFileSync(path.join(ROOT, "css/data.css"), "utf8"));
  const item = (cls) => new RegExp("(^|,\\s*)\\." + cls + "(\\s*,|$)");
  const grow = (cls) => rulesFor(data, item(cls)).filter((r) => r.decls.has("flex")).map((r) => String(r.decls.get("flex")).trim().split(/\s+/)[0]);
  assert.deepEqual(grow("dh-error").filter((g) => g !== "0" && g !== "none"), [], ".dh-error must not flex-grow");
  assert.ok(grow("dh-loading").includes("1"), ".dh-loading still fills the panel");
  const underlineActive = rulesFor(data, ':root[data-look-datahub-tabs="underline"] #datahub .dh-tab.active');
  assert.ok(underlineActive.length, "the underline look styles the active tab");
  assert.ok(underlineActive.some((r) => r.decls.get("border-bottom-color") === "var(--red)"), "the underline look's one rule is the red border-bottom");
  assert.equal(rulesFor(data, "#datahub .dh-tab.active").length, 0, "no second, duplicate active-tab rule");
  for (const r of underlineActive) assert.equal(r.decls.get("box-shadow"), undefined, "no inset rule on top of the border-bottom");
  const arranger = cssRules(fs.readFileSync(path.join(ROOT, "css/screen-arranger.css"), "utf8"));
  const under = arranger.filter((r) => /aria-selected="true"\]/.test(r.selector) && r.decls.has("text-decoration"));
  assert.ok(under.length, "the high-contrast tab underline rule exists");
  for (const r of under) assert.match(r.selector, /:not\(#datahub \*\)/, "the hub's tabs keep their own single rule");
});

// #13930: the tab panel says when its load is done. aria-busy is "true" while the
// active tab's load is in flight and "false" once that load paints (success or
// failure) — the done signal the ui-archive recipes wait on instead of sleeps.
const busy = (h) => h.content().getAttribute("aria-busy");

test("the tab panel is aria-busy while a load is pending and clears on success", async () => {
  const h = harness();
  h.DataHub.open("results"); await h.flush();
  assert.equal(busy(h), "true", "a pending RESULTS load marks the panel busy");
  await h.drain();
  assert.equal(busy(h), "false", "the painted tab clears the flag");
  h.tab("schedule"); await h.drain();
  assert.equal(busy(h), "false", "a settled tab is not busy");
  h.DataHub.close();
});

test("the tab panel clears aria-busy when the load fails", async () => {
  const h = harness();
  h.DataHub.open("results"); await h.flush();
  assert.equal(busy(h), "true");
  const p = h.pending.shift(); p.reject(new Error("offline")); await h.drain();
  assert.ok(h.content().querySelector(".dh-retry"), "the failure arm painted RETRY");
  assert.equal(busy(h), "false", "a failed load clears the flag too");
  h.DataHub.close();
});

test("a stale generation's callback does not clear a newer load's aria-busy", async () => {
  const h = harness();
  h.DataHub.open("results"); await h.flush();
  const stale = h.pending.shift();                 // the first load's latestSession
  h.DataHub.close();                               // bumps every generation
  h.DataHub.open("results"); await h.flush();      // a newer load, still pending
  assert.equal(busy(h), "true");
  stale.reject(new Error("cancelled")); await h.flush(); await h.flush();
  assert.equal(busy(h), "true", "the cancelled first load leaves the newer load's flag alone");
  assert.equal(h.content().querySelector(".dh-retry"), null, "…and paints nothing");
  await h.drain();
  assert.equal(busy(h), "false", "the newer load clears it when it lands");
  h.DataHub.close();
});

test("closing the hub mid-load does not leave the panel aria-busy", async () => {
  const h = harness();
  h.DataHub.open("results"); await h.flush();
  assert.equal(busy(h), "true");
  h.DataHub.close(); await h.drain();
  assert.equal(busy(h), "false", "close() clears the flag its cancelled load can no longer clear");
});

test("the head's DOM order is the screen order: title, ⋯, ✕, then the tab strip (#13930)", () => {
  const h = harness();
  const head = h.root.find((n) => n.classList.contains("sheet-head"));
  const cls = head.children.map((n) => n.id || n.className);
  assert.equal(cls[0], "dh-title");
  assert.equal(cls[cls.length - 1], "dh-tabs", "the strip is the head's last child (row 2)");
  const strip = head.children[head.children.length - 1];
  assert.equal(strip.getAttribute("data-sf-strip"), "", "tagged for ScrollFade's strip fade and snap");
  assert.ok(cls.indexOf("dh-developer-tools") >= 0 && cls.indexOf("dh-developer-tools") < cls.length - 2, "⋯ comes before ✕ on row 1");
});

// #14167 f14: choosing GPS TRACE EXPORT from the open ⋯ menu shuts the menu (open,
// its padding dropped ✕ 26 px below ⋯) and hands focus to ⋯, the export's door.
test("picking EXPORT from the open ⋯ menu shuts it and keeps focus on ⋯", async () => {
  const h = harness();
  h.DataHub.open("schedule"); await h.drain();
  const exp = h.root.find((n) => n.id === "dh-tab-export");
  const menu = exp.parentNode, summary = menu.firstChild;
  assert.equal(summary.tagName, "SUMMARY");
  menu.open = true; exp.focus();
  exp.dispatch("click"); await h.drain();
  assert.equal(h.content().getAttribute("aria-labelledby"), exp.id, "EXPORT is the page");
  assert.equal(menu.open, false, ".dh-developer-tools is closed once EXPORT shows");
  assert.equal(h.document.activeElement, summary, "focus stays on the menu's ⋯, not a hidden button");
});

// #14533: a pick whose lists are loading or failed is not a session without data.
const PICK_COPY = {
  results: { failed: "Couldn't load results", nothing: "No sessions available" },
  live: { failed: "Couldn't load live timing", nothing: "No live data" },
  telemetry: { failed: "Couldn't load telemetry", nothing: "No telemetry available" },
  race: { failed: "Couldn't load race timing", nothing: "No race timing published" },
};
/** Everything the panel says about the selection, joined: "loading", "failed", "nothing", or a mix (a bug). */
function shows(h, id) {
  const panel = h.content(), copy = PICK_COPY[id];
  return [panel.querySelector(".dh-spinner") && "loading",
    ...Object.keys(copy).filter((k) => panel.textContent.includes(copy[k]))].filter(Boolean).join("+");
}
const panelBusy = (h) => h.content().getAttribute("aria-busy");
const dated = (h) => !!h.content().querySelector(".dh-footnote");
async function failNext(h, name) {
  const p = h.pending.shift();
  assert.equal(p.name, name);
  p.reject(new Error("offline"));
  await h.flush(); await h.flush();
}
async function retryPick(h) {
  h.content().find((n) => n.classList.contains("dh-picker-retry")).dispatch("click");
  await h.flush();
}
for (const id of ["results", "live", "telemetry"]) {
  test(`${id.toUpperCase()}: only a selection that answered empty shows the "nothing here" message (#14533)`, async () => {
    const h = harness({ realTelemetry: true, emptyMeeting: 40 });
    h.DataHub.open(id);
    await h.drain();
    const gp = h.content().selects()[0];
    gp.value = "40"; gp.dispatch("change"); await h.flush();
    assert.equal(shows(h, id), "loading", "a pending GP pick");
    await failNext(h, "sessions(40)");
    assert.equal(shows(h, id), "failed", "a failed GP pick");
    await retryPick(h);
    assert.equal(shows(h, id), "loading", "a retried GP pick");
    await h.settle("sessions(40)");
    assert.equal(shows(h, id), "nothing", "a weekend with no sessions");
    h.DataHub.close();
  });

  test(`${id.toUpperCase()}: a cold open with no latest session loads, then fails, without the "nothing here" message (#14533)`, async () => {
    const h = harness({ realTelemetry: true, latest: null });
    h.DataHub.open(id);
    await h.settle("latestSession");
    assert.equal(shows(h, id), "loading", "the first lists are loading");
    if (id === "live") assert.equal(panelBusy(h), "true", "the panel is busy until the first lists answer");
    await failNext(h, "meetings");
    assert.equal(shows(h, id), "failed", "the first lists failed");
    assert.equal(panelBusy(h), "false");
    h.DataHub.close();
  });

  for (const [answer, opts, end] of [
    ["a session", { drivers: [{ num: 44, name: "Lewis Hamilton", code: "HAM" }] }, id === "live" ? "nothing" : ""],   // LIVE's fixture session has no timing rows
    ["no meetings", { emptyYear: new Date().getFullYear() }, "nothing"],
    ["no sessions", { emptyMeeting: 40 }, "nothing"],
  ]) {
    test(`${id.toUpperCase()}: first lists that answer ${answer} after the player left leave no endless spinner on return (#14533)`, async () => {
      const h = harness({ realTelemetry: true, latest: null, ...opts });
      h.DataHub.open(id);
      await h.settle("latestSession");
      h.tab("schedule"); await h.flush();
      await h.drain();
      h.tab(id);
      await h.drain();
      assert.equal(shows(h, id), end);
      assert.equal(panelBusy(h), "false");
      h.DataHub.close();
    });
  }
}

test("WATCH & DRIVE reports loading and unavailable to the hub: no footnote under either, busy until the first answer (#14533)", async () => {
  const h = harness({ realRace: true, latest: null });
  h.api.request = () => new Promise((res, reject) => h.pending.push({ name: "timing", res: () => res([]), reject }));
  h.DataHub.open("race");
  await h.settle("latestSession");
  assert.equal(shows(h, "race"), "loading", "the first lists are loading");
  assert.equal(panelBusy(h), "true", "busy while the first lists load");
  assert.equal(dated(h), false, "no 'updated just now' under a spinner");
  await failNext(h, "meetings");
  assert.equal(shows(h, "race"), "failed");
  assert.equal(panelBusy(h), "false", "a failure is an answer");
  assert.equal(dated(h), false, "no 'updated just now' under a failure");
  await retryPick(h);
  await h.settle("meetings"); await h.settle("sessions(40)");
  assert.equal(shows(h, "race"), "loading", "the race's own timing is still loading");
  assert.equal(dated(h), false);
  await h.drain();
  assert.equal(shows(h, "race"), "nothing");
  assert.equal(dated(h), true, "an answered tab is dated again");

  const gp = h.content().selects()[0];
  gp.focus();
  h.content().scrollTop = 140;
  gp.value = "50"; gp.dispatch("change"); await h.flush();
  assert.equal(shows(h, "race"), "loading", "a later pick");
  assert.equal(dated(h), false, "a later pick takes the footnote away while it loads");
  assert.equal(h.document.activeElement, gp, "the repaint keeps the picker focused");
  assert.equal(h.content().scrollTop, 140, "and the panel scroll");
  await failNext(h, "sessions(50)");
  assert.equal(shows(h, "race"), "failed");
  assert.equal(dated(h), false, "and keeps it away when the pick fails");
  h.DataHub.close();
});

// The hub's own line is a DIV; a painted race also has a DETAILS.dh-footnote (its data source).
const footText = (h) => { const n = h.content().find((c) => c.tagName === "DIV" && c.classList.contains("dh-footnote")); return n && n.textContent; };
for (const id of ["live", "telemetry"]) {
  test(`${id.toUpperCase()}: no footnote under a loading or failed pick, one dated line under an answer (#14590)`, async () => {
    const h = harness({ realTelemetry: true, latest: null, drivers: [{ num: 44, name: "Lewis Hamilton", code: "HAM" }] });
    h.DataHub.open(id);
    await h.settle("latestSession");
    assert.equal(shows(h, id), "loading");
    assert.equal(dated(h), false, "the first lists are loading");
    await failNext(h, "meetings");
    assert.equal(shows(h, id), "failed");
    assert.equal(dated(h), false, "the first lists failed");
    await retryPick(h);
    await h.settle("meetings"); await h.settle("sessions(40)");
    assert.equal(shows(h, id), "loading");
    assert.equal(dated(h), false, "the session's own data is loading");
    await h.drain();
    assert.equal(footText(h), "updated just now", "an answer is dated");

    const split = h.content().find((n) => n.classList.contains("dh-split"));
    const gp = h.content().selects()[0];
    gp.value = "50"; gp.dispatch("change"); await h.flush();
    assert.equal(dated(h), false, "a later pick takes the footnote away while it loads");
    await failNext(h, "sessions(50)");
    assert.equal(dated(h), false, "and keeps it away when the pick fails");
    h.tab("schedule"); await h.drain(); h.tab(id); await h.flush();
    assert.equal(shows(h, id), "failed");
    assert.equal(dated(h), false, "a return to the failed pick adds none");
    await retryPick(h);
    await h.settle("sessions(50)");
    for (const p of h.pending.splice(0)) p.reject(new Error("offline"));
    await h.flush(); await h.flush();
    assert.equal(dated(h), false, "the session's own data failed");
    h.content().find((n) => n.tagName === "BUTTON" && /RETRY|REFRESH/.test(n.textContent)).dispatch("click");
    await h.flush();
    assert.equal(dated(h), false, "its retry is loading");
    await h.drain();
    assert.equal(footText(h), "updated just now");
    assert.equal(split.children.filter((n) => n.classList.contains("dh-footnote")).length, 1, "one footer, never two");
    assert.equal(split.parentNode, h.content(), "the same split stayed up throughout");
    h.DataHub.close();
  });
}

test("LIVE: a refresh dates the footnote by the data on screen and never detaches the panes (#14590)", async () => {
  const clock = { now: Date.parse("2026-10-04T15:00:00Z"), setTimeout() { return 1; }, clearTimeout() {} };
  const h = harness({ clock });
  let staleSeq = 0, staleT = null;
  h.api.staleMark = () => staleSeq;
  h.api.staleSince = (mark) => (staleSeq > mark ? staleT : null);
  const ok = async () => ({ values: [{ num: 1, pos: 4 }], cursor: null });
  const fail = () => Promise.reject(Object.assign(new Error("HTTP 500"), { status: 500 }));
  const { liveIntervals, liveWeather, sessionDrivers } = h.api;
  h.api.livePositions = ok;
  h.DataHub.open("live"); await h.drain();
  const split = h.content().find((n) => n.classList.contains("dh-split"));
  const panel = h.content(), removeChild = panel.removeChild;
  let detached = 0;
  panel.removeChild = function (c) { if (c === split) detached++; return removeChild.call(this, c); };
  const refresh = async () => {
    clock.now += 2 * 60000;
    panel.find((n) => n.tagName === "BUTTON" && n.textContent === "↻ REFRESH").dispatch("click");
    await h.flush();
    assert.equal(dated(h), true, "data on screen keeps its footnote while it refreshes");
    await h.drain();
  };
  await refresh();
  assert.equal(footText(h), "updated just now", "a fresh batch is new data");
  const link = split.children.at(-1);
  Object.assign(h.api, { livePositions: fail, liveIntervals: fail, liveWeather: fail, sessionDrivers: fail });
  await refresh();
  assert.equal(footText(h), "updated 2m ago", "a refresh that failed outright ages the data on screen");
  assert.equal(split.children.at(-1), link, "the source links are not rebuilt under the player's focus");
  Object.assign(h.api, { liveWeather, sessionDrivers });
  await refresh();
  assert.equal(footText(h), "updated 4m ago", "weather alone does not make the classification new");
  Object.assign(h.api, { liveWeather: fail, sessionDrivers: fail });
  await refresh();
  assert.equal(footText(h), "updated 6m ago", "a failed refresh keeps the last update's date");
  Object.assign(h.api, { liveIntervals, liveWeather, sessionDrivers });
  h.api.livePositions = () => { staleSeq++; staleT = clock.now - 3 * 3600000; return ok(); };
  await refresh();
  assert.equal(footText(h), "updated 3h 0m ago · offline copy");
  assert.equal(detached, 0, "the panes keep their scroll: the split was never detached");
  h.DataHub.close();
});

test("LIVE keeps the offline timing date through a weather-only refresh", async () => {
  const clock = { now: Date.parse("2026-10-04T18:00:00Z"), setTimeout, clearTimeout };
  const h = harness({ clock });
  const at = clock.now - 3 * 3600000;
  let seq = 0;
  h.api.staleMark = () => seq;
  h.api.staleSince = (mark) => seq > mark ? at : null;
  h.api.isoMicros = (s) => Date.parse(s) * 1000;
  h.api.sessionPositions = async () => {
    seq++;
    return { values: [{ num: 44, pos: 4 }], cursor: "2026-10-04T14:00:00Z" };
  };
  h.DataHub.open("live"); await h.drain();
  assert.equal(footText(h), "updated 3h 0m ago · offline copy");
  const refresh = async () => {
    clock.now += 120000;
    h.content().find((n) => n.textContent === "↻ REFRESH").dispatch("click");
    await h.drain();
  };
  h.api.livePositions = h.api.liveIntervals = async () => { throw new Error("offline"); };
  await refresh();
  assert.equal(h.content().querySelector(".dh-pos").textContent, "4");
  assert.equal(footText(h), "updated 3h 2m ago · offline copy");
  h.api.liveIntervals = async () => ({ values: { 44: 1.5 }, cursor: null });   // gaps alone: P4 is still the stored copy
  await refresh();
  assert.equal(footText(h), "updated 3h 4m ago · offline copy");
  h.api.livePositions = async () => ({ values: [{ num: 44, pos: 2 }] });
  await refresh();
  assert.equal(h.content().querySelector(".dh-pos").textContent, "2");
  assert.equal(footText(h), "updated just now");
  h.DataHub.close();
});

test("LIVE: a failed refresh under a failed reload keeps the hub's error and starts no reload (#14590)", async () => {
  const clock = { now: Date.parse("2026-10-04T15:00:00Z"), setTimeout() { return 1; }, clearTimeout() {} };
  const h = harness({ clock });
  const ok = async () => ({ values: [{ num: 1, pos: 4 }], cursor: null });
  const fail = () => Promise.reject(Object.assign(new Error("HTTP 500"), { status: 500 }));
  h.api.livePositions = ok;
  h.DataHub.open("live"); await h.drain();
  h.tab("schedule"); await h.drain();
  clock.now += 6 * 60000;   // past LIVE's 5 minutes: the return reloads
  h.tab("live"); await h.flush();
  await failNext(h, "latestSession");
  assert.ok(reasonCard(h, "upstream-cached"), "the reload failed over the kept data");
  Object.assign(h.api, { livePositions: fail, liveIntervals: fail, liveWeather: fail, sessionDrivers: fail });
  const refresh = h.content().find((n) => n.tagName === "BUTTON" && n.textContent === "↻ REFRESH");
  refresh.dispatch("click"); await h.flush(); await h.flush();
  assert.ok(reasonCard(h, "upstream-cached"), "nothing recovered, so the error stays");
  assert.equal(h.pending.length, 0, "and no reload was started");
  h.api.livePositions = ok;
  refresh.dispatch("click"); await h.drain();
  assert.equal(reasonCard(h, "upstream-cached"), null, "a refresh that worked clears it");
  assert.equal(footText(h), "updated just now");
  h.DataHub.close();
});

test("WATCH & DRIVE: the RACE choices keep their offline-copy date after Back and after REFRESH (#14590)", async () => {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/openf1-baku-2026-race.json"), "utf8"));
  const bodies = { sessions: [raw.session], drivers: raw.drivers, laps: raw.laps, stints: raw.stints, pit: raw.pits,
    overtakes: raw.overtakes, race_control: raw.raceControl, weather: raw.weather,
    session_result: raw.result, position: raw.positions, team_radio: raw.teamRadio };
  const practice = { sessionKey: 501, meetingKey: 50, year: FIXTURE_YEAR, name: "Practice 1", type: "Practice", dateStart: "2026-10-02T09:00:00Z" };
  const race = { ...practice, sessionKey: raw.session.session_key, name: "Race", type: "Race", dateStart: "2026-10-04T12:00:00Z" };
  const h = harness({ realRace: true, latest: practice, sessions: [practice, race], globals: { Tracks: { LIST: [{ id: "baku", name: "BAKU", country: "Azerbaijan" }] } } });
  let staleSeq = 0, staleT = null;
  h.api.staleMark = () => staleSeq;
  h.api.staleSince = (mark) => (staleSeq > mark ? staleT : null);
  const serveStale = (hours) => { staleSeq++; staleT = Date.now() - hours * 3600000; };
  const button = (text) => h.content().find((n) => n.tagName === "BUTTON" && n.textContent === text);
  const press = async (b) => { if (b.onclick) b.onclick(); else b.dispatch("click"); await h.flush(); };
  let raceAge = 1;
  h.api.OPENF1 = "https://api.openf1.org/v1";
  h.api.request = (url) => new Promise((res, reject) => h.pending.push({ name: "timing", reject,
    res: () => { if (raceAge) serveStale(raceAge); res(bodies[new URL(url).pathname.split("/").at(-1)] || []); } }));
  const lists = h.api.sessionsForMeeting;
  h.api.sessionsForMeeting = (mk) => { const p = lists(mk), it = h.pending.at(-1), res = it.res; it.res = () => { serveStale(2); res(); }; return p; };

  h.DataHub.open("race"); await h.drain();
  assert.equal(footText(h), "updated 2h 0m ago · offline copy", "the choices came from a stored copy");
  await press(button("Open Race"));
  assert.equal(dated(h), false, "the race's timing is loading");
  await h.drain();
  assert.equal(footText(h), "updated 1h 0m ago · offline copy", "the race is dated by its own answer");
  await press(button("Back to Practice 1"));
  assert.equal(footText(h), "updated 2h 0m ago · offline copy", "Back shows the choices, so their date");

  await press(button("Open Race")); await h.drain();
  raceAge = 3;
  await press(button("REFRESH THIS SESSION")); await h.drain();
  assert.equal(footText(h), "updated 3h 0m ago · offline copy", "a REFRESH that fell back to a stored copy says so");
  raceAge = 0;
  await press(button("REFRESH THIS SESSION")); await h.drain();
  assert.equal(footText(h), "updated just now", "a fresh REFRESH drops the offline date");
  await press(button("Back to Practice 1"));
  assert.equal(footText(h), "updated 2h 0m ago · offline copy", "the REFRESH did not re-date the choices");

  // Back stays retired once its view is gone: a later pick is not painted over by it.
  await press(button("Open Race")); await h.drain();
  await press(h.content().find((n) => n.tagName === "BUTTON" && / LAPS$/.test(n.textContent)));   // a distance pick repaints the race
  await press(button("REFRESH THIS SESSION")); await h.drain();
  await press(button("Back to Practice 1"));
  assert.ok(button("Open Race"), "Back works after a distance pick and a REFRESH");
  await press(button("Open Race")); await h.drain();
  await press(button("REFRESH THIS SESSION")); await h.drain();
  const oldBack = button("Back to Practice 1"), ses = h.content().selects()[1];
  ses.value = String(race.sessionKey); ses.dispatch("change"); await h.drain();
  assert.equal(button("Back to Practice 1"), null, "the picked Race is not a preview");
  await press(oldBack); await h.drain();
  assert.equal(button("Open Race"), null, "the retired Back does not bring the choices back");
  assert.ok(button("REFRESH THIS SESSION"), "the picked Race is still up");
  h.DataHub.close();
});

// #14659: latestSession() moving the shared selection on must reach the tabs already painted for the old one.
const MOVED = { sessionKey: 510, meetingKey: 51, year: FIXTURE_YEAR, name: "Qualifying", type: "Qualifying", circuit: "Newtown", dateStart: "2026-10-11T12:00:00Z" };
/** From now on OpenF1's latest session is MOVED. */
function moveOn(h) {
  h.api.latestSession = () => new Promise((res, reject) => h.pending.push({ name: "latestSession", res: () => res(MOVED), reject }));
}
/** Record the session each driver-list request asks for: every session tab's body makes one. */
function trackDrivers(h) {
  const keys = [], real = h.api.sessionDrivers;
  h.api.sessionDrivers = (key) => { keys.push(key); return real(key); };
  return keys;
}
for (const id of ["results", "telemetry"]) {
  test(`${id.toUpperCase()}: LIVE moving to a new session rebuilds the cached tab on return (#14659)`, async () => {
    const h = harness({ realTelemetry: true }), keys = trackDrivers(h);
    h.DataHub.open(id); await h.drain();
    assert.deepEqual(keys, [500]);
    moveOn(h);
    h.tab("live"); await h.drain();
    assert.equal(h.content().querySelector(".dh-live-sub").textContent, "Newtown", "LIVE shows the new session");
    keys.length = 0;
    h.tab(id); await h.drain();
    assert.deepEqual(keys, [510], "the cached tab was rebuilt for LIVE's session");
    assert.equal(panelBusy(h), "false");
    h.DataHub.close();
  });

  test(`${id.toUpperCase()}: LIVE left before its answer does not move the session under the tab on screen (#14659)`, async () => {
    const h = harness({ realTelemetry: true }), keys = trackDrivers(h);
    h.DataHub.open(id); await h.drain();
    moveOn(h);
    h.tab("live"); await h.flush();
    h.tab(id); await h.flush();
    await h.drain();
    assert.equal(h.content().querySelector(".dh-spinner"), null);
    assert.ok(dated(h), "the tab on screen keeps its footnote");
    h.tab("live"); await h.drain();
    assert.equal(h.content().querySelector(".dh-live-sub").textContent, "Newtown", "LIVE asks again on return and moves on");
    keys.length = 0;
    h.tab(id); await h.drain();
    assert.deepEqual(keys, [510], "and the other tab follows");
    h.DataHub.close();
  });

  test(`${id.toUpperCase()}: a load in flight while LIVE moves the session on still lands (#14659)`, async () => {
    const clock = { now: Date.parse("2026-10-11T13:00:00Z"), setTimeout, clearTimeout };
    const h = harness({ realTelemetry: true, clock }), keys = trackDrivers(h);
    h.DataHub.open("live"); await h.drain();
    clock.now += 6 * 60000;   // LIVE's node (5 min) and the selection (2 min) are both past reuse
    moveOn(h);
    h.tab("schedule"); await h.flush();
    h.tab("live"); await h.flush();
    h.tab(id); await h.flush();
    assert.equal(h.pending.filter((p) => p.name === "latestSession").length, 2, "both tabs wait on the latest session");
    keys.length = 0;
    await h.drain();
    assert.deepEqual([...new Set(keys)], [510], "nothing asks for the old session");
    assert.equal(h.content().querySelector(".dh-spinner"), null, "the loading tab was not reset");
    assert.equal(panelBusy(h), "false");
    assert.ok(dated(h));
    h.DataHub.close();
  });
}

test("LIVE: a RETRY discarded because the player left loads again on return, with no old error card (#14659)", async () => {
  const h = harness();
  h.DataHub.open("results"); await h.drain();
  moveOn(h);
  h.tab("live"); await h.flush();
  await failNext(h, "latestSession");
  h.content().querySelector(".dh-retry").dispatch("click"); await h.flush();
  h.tab("results"); await h.drain();
  h.tab("live"); await h.drain();
  assert.equal(h.content().querySelector(".dh-retry"), null);
  assert.equal(h.content().querySelector(".dh-live-sub")?.textContent, "Newtown");
  h.DataHub.close();
});

test("WATCH & DRIVE: Back dates the RACE choices by when they arrived, not by the redraw (#14659)", async () => {
  const clock = { now: Date.parse("2026-10-04T15:00:00Z"), setTimeout, clearTimeout };
  const practice = { sessionKey: 501, meetingKey: 50, year: FIXTURE_YEAR, name: "Practice 1", type: "Practice", dateStart: "2026-10-02T09:00:00Z" };
  const race = { ...practice, sessionKey: 500, name: "Race", type: "Race", dateStart: "2026-10-04T12:00:00Z" };
  const h = harness({ realRace: true, latest: practice, sessions: [practice, race], clock });
  h.api.request = () => new Promise((res, reject) => h.pending.push({ name: "timing", res: () => res([]), reject }));
  const button = (text) => h.content().find((n) => n.tagName === "BUTTON" && n.textContent === text);
  h.DataHub.open("race"); await h.drain();
  assert.equal(footText(h), "updated just now");
  for (const [minutes, age] of [[25, "25m"], [50, "1h 15m"]]) {   // the second is past the tab's own 60 min reuse
    button("Open Race").dispatch("click"); await h.drain();
    clock.now += minutes * 60000;
    button("Back to Practice 1").dispatch("click"); await h.flush();
    assert.ok(button("Open Race"), "Back repaints the choices without a reload");
    assert.equal(footText(h), `updated ${age} ago`, "fresh data that aged is not an offline copy either");
  }
  h.DataHub.close();
});

// #15793: EXPORT loads nothing until Gather, so a freshness line would date an empty region.
test("EXPORT shows its source line and no freshness footnote", async () => {
  const h = harness();
  h.DataHub.open("export"); await h.drain();
  assert.equal(h.content().querySelector(".dh-footnote").hidden, true, "no date shown; the node stays for .dh-footnote + [data-feed]");
  assert.ok(h.content().find((n) => n.dataset && n.dataset.feed === "openf1"), "the OpenF1 credit stays");
});

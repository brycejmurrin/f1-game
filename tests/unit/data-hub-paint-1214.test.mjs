/* data-hub-paint-1214.test.mjs — Data Hub repaints that lost state (#11834).
 *
 * B2: a partial LIVE refresh painted a "Some live data couldn't refresh." banner
 * the next all-fail refresh did not remove, so two contradictory .dh-error
 * banners stacked until a later success.
 * B3: every RESULTS pick publishes loading, then ready, through onOutcome, and
 * each repaint detached the results node: the focused picker <select> was
 * blurred and the panel scrolled back to the top.
 *
 * The stub DOM blurs the focused element when its subtree is detached, as a
 * browser does. Run: node --test tests/unit/data-hub-paint-1214.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

function harness() {
  let docRoot = null;
  const document = {
    createElement: (t) => new El(t),
    getElementById: (id) => byId[id] || null,
    querySelectorAll: () => [],
    addEventListener() {},
    activeElement: null, hidden: false,
    documentElement: { dataset: {} },
  };
  class El {
    constructor(tag) {
      this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null; this.attrs = {}; this.dataset = {};
      this.style = { setProperty() {} }; this._cls = new Set(); this.listeners = {}; this.hidden = false; this.value = "";
      this._text = ""; this.id = ""; this.scrollTop = 0;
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
    removeChild(c) {
      const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null;
      if (c.contains(document.activeElement)) document.activeElement = null;   // a detached subtree loses focus
      return c;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    hasAttribute(k) { return k in this.attrs; }
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
    removeEventListener() {}
    dispatch(t) { (this.listeners[t] || []).forEach((f) => f({ target: this })); }
    get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === docRoot; }
    get parentElement() { return this.parentNode; }
    scrollWidth = 0; clientWidth = 0; scrollLeft = 0; offsetLeft = 0; offsetWidth = 0;
    querySelector(s) {
      const [cls, attr] = s.replace(/^\./, "").split(/\[|\]/);
      for (const ch of this.children) { if (ch._cls.has(cls) && (!attr || ch.hasAttribute(attr))) return ch; const r = ch.querySelector(s); if (r) return r; }
      return null;
    }
    find(pred) { for (const ch of this.children) { if (pred(ch)) return ch; const r = ch.find(pred); if (r) return r; } return null; }
    findAll(pred, out = []) { for (const ch of this.children) { if (pred(ch)) out.push(ch); ch.findAll(pred, out); } return out; }
    selects() { return this.findAll((c) => c.tagName === "SELECT"); }
    focus() { document.activeElement = this; }
    contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
    showModal() { this.open = true; }
    close() { this.open = false; }
    scrollIntoView() {}
  }
  docRoot = new El("html");
  const byId = {};
  const pending = [];
  const defer = (name, value) => new Promise((res) => pending.push({ name, res: () => res(value) }));
  let live = "ok";                                   // ok | partial | fail: how the next LIVE batch settles
  let gate = null;                                   // #13999: a promise every LIVE request waits on
  const liveAnswer = (name, value) => (gate || Promise.resolve()).then(() => live === "fail" || (live === "partial" && name === "weather")
    ? Promise.reject(new Error(name + " unavailable")) : value);
  const F1API = {
    placeLabel: (c, n, sep) => [c, n].filter(Boolean).join(sep || ", "),
    schedule: () => Promise.resolve([]),
    latestSession: () => defer("latestSession", { sessionKey: 500, meetingKey: 50, year: 2026, name: "Race", type: "Race", dateStart: "2026-10-04T12:00:00Z" }),
    meetings: () => defer("meetings", [{ meetingKey: 50, name: "Latest GP", dateStart: "2026-10-01" }, { meetingKey: 40, name: "Picked GP", dateStart: "2026-09-01" }]),
    sessionsForMeeting: (mk) => defer("sessions(" + mk + ")", [{ sessionKey: mk * 10, meetingKey: mk, name: "Race", type: "Race", dateStart: "2026-09-01T12:00:00Z" }]),
    sessionResult: () => defer("sessionResult", [{ pos: 1, num: 44, laps: 70, points: 25, duration: 6000, gap: 0 }]),
    sessionDrivers: () => liveAnswer("drivers", []),
    fastestLap: () => defer("fastestLap", null),
    driverStandings: () => defer("driverStandings", []), constructorStandings: () => defer("constructorStandings", []),
    liveWeather: () => liveAnswer("weather", { value: null, cursor: null }),
    livePositions: () => liveAnswer("pos", { values: [], cursor: null }),
    liveIntervals: () => liveAnswer("int", { values: {}, cursor: null }),
    cancelAll() {},
  };
  const ctx = vm.createContext({ I18n: i18nStub(), document, F1API, Log: { info() {}, warn() {} }, navigator: { onLine: true }, queueMicrotask, console,
    Date, localStorage: { length: 0, key: () => null, getItem: () => null }, setTimeout, clearTimeout, Teams: { LIST: [] },
    DataTelemetry: { create: () => ({ loadTelemetry: () => Promise.resolve(new El("div")), closeTelemPopup() {} }) },
    DataRealRace: { create: () => ({ loadRealRace: () => Promise.resolve(new El("div")), cancel() {} }) },
    DataExport: { create: () => ({ loadExport: () => Promise.resolve(new El("div")) }) } });
  for (const f of ["js/ui/dom.js", "js/data/tab-utils.js", "js/data/schedule.js", "js/data/standings.js", "js/data/results.js",
    "js/data/live.js", "js/data/session-select.js", "js/data/hub.js"])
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
  root.ownerDocument = document; root.id = "datahub";
  docRoot.appendChild(root); byId.datahub = root;
  DataHub.init(root);
  const content = () => root.find((n) => n.id === "dh-panel");
  return { DataHub, F1API, root, content, settle, drain, flush, document, pending, setLive: (v) => { live = v; },
    hold: () => { let open; gate = new Promise((r) => { open = r; }); return () => { gate = null; open(); }; } };
}

test("#11834 B2: an all-fail LIVE refresh after a partial one leaves exactly one .dh-error", async () => {
  const h = harness();
  h.DataHub.open("live");
  await h.drain();
  const refresh = () => h.content().find((n) => n.classList.contains("dh-livebtn") && /REFRESH/.test(n.textContent)).dispatch("click");
  const errors = () => h.content().findAll((n) => n.classList.contains("dh-error"));
  assert.equal(errors().length, 0, "the first batch painted cleanly");
  h.setLive("partial"); refresh(); await h.drain();
  assert.deepEqual(errors().map((e) => e.getAttribute("data-state")), ["partial"]);
  h.setLive("fail"); refresh(); await h.drain();
  const left = errors();
  assert.equal(left.length, 1, "one banner: " + left.map((e) => e.textContent).join(" | "));
  assert.match(left[0].textContent, /Couldn't refresh live data/);
  h.setLive("fail"); refresh(); await h.drain();
  assert.equal(errors().length, 1, "a second failure replaces the first");
  h.setLive("ok"); refresh(); await h.drain();
  assert.equal(errors().length, 0, "a clean batch clears it");
  h.DataHub.close();
});

test("#11834 B3: a RESULTS pick keeps the focused select and the panel scroll through loading and ready", async () => {
  const h = harness();
  h.DataHub.open("results");
  await h.drain();
  const panel = h.content();
  const gpSel = panel.selects()[0];
  assert.ok(gpSel && gpSel.isConnected, "the RESULTS picker is painted");
  gpSel.focus();
  panel.scrollTop = 140;
  gpSel.value = "40"; gpSel.dispatch("change"); await h.flush();   // onOutcome(loading)
  assert.match(panel.textContent, /LOADING/i, "the pick repainted the loading state");
  assert.equal(h.document.activeElement, gpSel, "focus survives the loading repaint");
  assert.equal(panel.scrollTop, 140, "scroll survives the loading repaint");
  await h.drain();                                                  // sessions(40), then sessionResult: onOutcome(ready)
  assert.match(panel.textContent, /Car 44/, "the picked session's results painted");
  assert.equal(h.document.activeElement, gpSel, "focus survives the ready repaint");
  assert.equal(panel.scrollTop, 140, "scroll survives the ready repaint");
  h.DataHub.close();
});

test("#13102: a tab switched away mid-load and back reuses the load in flight (A→B→A fetches once)", async () => {
  const h = harness();
  const tab = (id) => h.root.find((n) => n.id === "dh-tab-" + id);
  h.DataHub.open("standings");
  await h.flush();
  const calls = () => h.pending.filter((p) => p.name === "driverStandings").length;
  assert.equal(calls(), 1, "STANDINGS started one deferred load");
  tab("schedule").dispatch("click"); await h.flush();
  tab("standings").dispatch("click"); await h.flush();
  assert.equal(calls(), 1, "returning mid-load did not start a second load()");
  assert.ok(h.content().find((n) => n.classList.contains("dh-spinner") || /LOADING/i.test(n._text)), "the loading view is back");
  await h.drain();
  assert.ok(!h.content().find((n) => n.classList.contains("dh-spinner")), "the first load landed and painted");
  tab("schedule").dispatch("click"); await h.flush();
  tab("standings").dispatch("click"); await h.flush();
  assert.equal(h.pending.length, 0, "a settled tab is reused, not refetched");
  h.DataHub.close();
});

test("#13999: #dh-panel stays aria-busy until the first LIVE batch has painted", async () => {
  const h = harness();
  const release = h.hold();
  h.DataHub.open("live");
  await h.drain();
  const body = () => h.content().find((n) => n.classList.contains("dh-livebtn"));
  assert.ok(body(), "the LIVE tab body is in the panel");
  assert.equal(h.content().getAttribute("aria-busy"), "true", "the 4-request batch is still in flight");
  release();
  await h.drain();
  assert.equal(h.content().getAttribute("aria-busy"), "false", "the first batch painted");
  h.DataHub.close();
});

test("#13999: a failed first LIVE batch still clears #dh-panel aria-busy", async () => {
  const h = harness();
  h.setLive("fail");
  const release = h.hold();
  h.DataHub.open("live");
  await h.drain();
  assert.equal(h.content().getAttribute("aria-busy"), "true");
  release();
  await h.drain();
  assert.equal(h.content().getAttribute("aria-busy"), "false", "a settled failure is a settled tab");
  h.DataHub.close();
});

test("#16042: a finished session shows the published result, else LAST TRACK ORDER", async () => {
  const track = { values: [{ num: 1, pos: 1 }, { num: 44, pos: 2 }, { num: 4, pos: 3 }], cursor: "2026-10-04T14:00:00Z" };
  const paint = async (result) => {
    const h = harness();
    h.F1API.isoMicros = (iso) => Date.parse(iso) * 1000;
    h.F1API.livePositions = () => Promise.resolve(track);
    h.F1API.sessionResult = result;
    h.DataHub.open("live");
    await h.drain();
    const rows = h.content().findAll((n) => n.classList.contains("dh-row"));
    const text = (r, cls) => r.find((n) => n.classList.contains(cls))?.textContent || "";
    const out = { heading: h.content().findAll((n) => n.classList.contains("dh-section")).map((n) => n.textContent).pop(),
      rows: rows.map((r) => [text(r, "dh-pos"), text(r, "dh-codechip"), text(r, "dh-live-gaplbl")].join(" ").trim()),
      errors: h.content().findAll((n) => n.classList.contains("dh-error")).length };
    h.DataHub.close();
    return out;
  };
  const row = (o) => ({ pos: null, num: 0, dnf: false, dns: false, dsq: false, duration: null, gap: null, ...o });
  const done = await paint(() => Promise.resolve([row({ num: 1, dsq: true }), row({ num: 4, pos: 2, gap: 5.5 }), row({ num: 44, pos: 1, gap: 0 })]));
  assert.equal(done.heading, "CLASSIFICATION");
  assert.deepEqual(done.rows.map((r) => r.replace(/#/g, "")), ["1 44", "2 4 +5.500", "— 1 DSQ"], "the stewards' order, not the last one on track");
  for (const [why, result] of [["not published yet", () => Promise.resolve([])], ["the request failed", () => Promise.reject(new Error("429"))]]) {
    const raw = await paint(result);
    assert.equal(raw.heading, "LAST TRACK ORDER", why);
    assert.deepEqual(raw.rows.map((r) => r.replace(/#/g, "")), ["1 1", "2 44", "3 4"], why);
    assert.equal(raw.errors, 0, why + ": the heading says it, no error card");
  }
});

test("#16042: the official order keeps every status word and drops a qualifying triple", () => {
  const ctx = vm.createContext({ console, DataTabUtils: {} });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/data/live.js"), "utf8") + ";globalThis.L = DataLive", ctx, { filename: absSrc("js/data/live.js") });
  const order = (rows) => JSON.parse(JSON.stringify(ctx.L._officialOrder(rows)));
  assert.equal(order([]), null);
  assert.equal(order(null), null);
  assert.deepEqual(order([{ num: 9, pos: null, dnf: true }, { num: 8, pos: null, dns: true }, { num: 7, pos: 2, gap: "+1 LAP" }, { num: 6, pos: 1, gap: [0.1, 0, 0] }]),
    [{ num: 6, pos: 1 }, { num: 7, pos: 2, timeDiff: "+1 LAP" }, { num: 9, pos: null, timeDiff: "DNF" }, { num: 8, pos: null, timeDiff: "DNS" }]);
});

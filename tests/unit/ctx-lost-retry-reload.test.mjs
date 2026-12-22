/* ctx-lost-retry-reload — exhausted ctx-loss Retry reloads instead of startRace. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

import { ROOT } from "../helpers/root.mjs";
import { symbolSource, GAME_REL } from "../helpers/game-source.mjs";
const src = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/^const\b/gm, "var");

function bootRetryHarness({ needReload = true, stored = {} } = {}) {
  const dom = makeDom();
  dom.body.insertAdjacentHTML = () => {};
  const reloads = [];
  const ss = {
    getItem(k) { return this[k] ?? null; },
    setItem(k, v) { this[k] = String(v); },
    removeItem(k) { delete this[k]; },
  };
  ss.setItem("apex26.ctxLostNotice", "1");
  Object.assign(ss, stored);
  if (needReload) ss.setItem("apex26.ctxLostNeedReload", "1");
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, Promise, Date, parseFloat, parseInt, isFinite,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document, sessionStorage: ss, location: { reload() { reloads.push(1); } },
    addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame: () => 0,
    getComputedStyle: () => ({ getPropertyValue: () => "", display: "block" }),
    innerWidth: 800, innerHeight: 600,
    Tracks: { LIST: [{ id: "monza", name: "Monza", country: "Italy" }] },
    Teams: { LIST: [{ id: "ferrari", name: "Ferrari", color: [1, 0, 0], color2: [1, 1, 1], drivers: [{ name: "A", code: "AA", num: 1 }] }] },
    Flags: { svg: () => "" }, SeasonCal: { canRace: () => true, rounds: () => 0 },
    TrackMaps: { corners: () => [], direction: () => "CW", elevRange: () => 0, drsZones: () => [], sectorColors: () => ["#ffd700", "#c0c0c0", "#cd9b5a"], classColor: () => "", aspect: () => 1.5, elevProfile: () => null, fitCanvas: () => ({ w: 100, h: 60 }), draw() {} },
  };
  sb.window = sb;
  vm.runInNewContext(src("js/ui/select-screen.js"), sb, { filename: absSrc("js/ui/select-screen.js") });
  const $ = (id) => dom.byId(id);
  const raceStarts = [];
  const G = {
    $,
    store: { broken: null, rev: 0, subscribe: () => () => {}, get: (_, d) => d, set: () => true, rawDel: () => true },
    cssCol: () => "#000", fmtTime: String, ttBoard: () => [], scheduleFlybyTrack() {},
    els: { select: $("select"), selTracks: $("sel-tracks"), selGo: $("sel-go"), selTitle: $("sel-title"), selTrackSection: $("sel-track-section"),
      selCircuitLabel: $("sel-circuit-label"), selPreviewMap: $("sel-preview-map"), selPreviewName: $("sel-preview-name"),
      selPreviewGp: $("sel-preview-gp"), selPreviewMeta: $("sel-preview-meta"), selPreviewRec: $("sel-preview-rec"), selTeams: $("sel-teams") },
    trackIdx: 0, teamIdx: 0, driverIdx: 0, timeTrial: false, seasonMode: false, netRoom: false, daily: null, soundOn: false,
    announce() {},
    state: "menu",
    startRace() { raceStarts.push(1); return Promise.resolve(); },
  };
  const menus = sb.Menus.create(G);
  menus.showCtxLostNotice();
  return { reloads, show: () => menus.showCtxLostNotice(), raceStarts, retry: dom.byId("ctx-lost-retry"), detail: dom.byId("ctx-lost-notice-detail"), ss };
}

/** game.js's real quit after a loss, with `count` losses already on the budget; returns what sessionStorage holds. */
function quitAfterLoss(count) {
  const store = { "apex26.ctxLostReloads": String(count) }, noop = () => {};
  const ctx = vm.createContext({
    sessionStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    window: { name: "" }, CTX_LOST_NOTICE_KEY: "apex26.ctxLostNotice", gfxContextLost: () => true,
    clearRaceEntrySoften: noop, loadingScreen: { stop: noop }, quitToMenu: noop, showCtxLostNotice: noop, restoreMenuAfterGraphicsReset: noop,
  });
  vm.runInContext(src("js/perf/gfx-escalation.js"), ctx, { filename: absSrc("js/perf/gfx-escalation.js") });
  vm.runInContext(symbolSource("function stashCtxLostNotice()") + "\n" + symbolSource("function quitToMenuAfterCtxLost()") + "\nquitToMenuAfterCtxLost();", ctx, { filename: absSrc(GAME_REL) });
  return { store, ctx };
}

test("one loss during race loading: RETRY after the automatic reload starts the race (#14484)", () => {
  for (const count of [1, 2]) {
    const { store } = quitAfterLoss(count);
    const h = bootRetryHarness({ needReload: false, stored: store });
    assert.equal(h.detail.textContent, "Graphics reset — retrying with lighter settings", "the budget is not spent: no 'keep resetting' copy");
    h.retry.click();
    assert.deepEqual(h.reloads, []);
    assert.equal(h.raceStarts.length, 1);
  }
});

test("a spent reload budget still makes RETRY reload the dead page, and a fresh page forgets it (#14484)", () => {
  const { store, ctx } = quitAfterLoss(3);
  const h = bootRetryHarness({ needReload: false });
  Object.assign(h.ss, store);   // the quit happens on a page whose menus are already up
  h.show();
  assert.equal(h.detail.textContent, "Graphics keep resetting — reload or pick another RENDERER");
  h.retry.click();
  assert.deepEqual(h.reloads, [1]);
  assert.equal(h.raceStarts.length, 0);
  // The player reloads by hand instead: the new document's context is alive.
  vm.runInContext(src("js/perf/gfx-escalation.js"), ctx, { filename: absSrc("js/perf/gfx-escalation.js") });
  assert.equal(store["apex26.ctxLostNeedReload"], undefined);
});

test("ctx-lost Retry reloads once when the context is still lost", () => {
  const h = bootRetryHarness({ needReload: true });
  h.retry.click();
  assert.deepEqual(h.reloads, [1]);
  assert.equal(h.raceStarts.length, 0);
  assert.equal(h.ss["apex26.ctxLostNeedReload"], undefined);
  assert.equal(h.ss["apex26.ctxLostNotice"], "1");
});

test("ctx-lost Retry still starts a race when no reload is required", () => {
  const h = bootRetryHarness({ needReload: false });
  h.retry.click();
  assert.deepEqual(h.reloads, []);
  assert.equal(h.raceStarts.length, 1);
});

test("select-screen exposes exhausted card copy", () => {
  const menus = fs.readFileSync(path.join(ROOT, "js/ui/select-screen.js"), "utf8");
  assert.ok(menus.includes("Graphics keep resetting — reload or pick another RENDERER"));
  assert.ok(menus.includes("apex26.ctxLostExhausted"));
});

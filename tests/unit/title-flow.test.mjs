/* title-flow.test.mjs — TitleFlow entry points (round 2: M4 ghost link over an
 * open screen, M5 VS FRIEND mutating flow before its bundle loads). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";

const source = fs.readFileSync(new URL("../../js/ui/title-flow.js", import.meta.url), "utf8").replace(/^const TitleFlow/m, "var TitleFlow");
const deepLinkSource = fs.readFileSync(new URL("../../js/ui/deep-link.js", import.meta.url), "utf8");
const sessionEntrySource = fs.readFileSync(new URL("../../js/race/session-entry.js", import.meta.url), "utf8");
const tick = () => new Promise((r) => setTimeout(r, 0));

function boot({ ensureNet = () => Promise.resolve(true), top = () => null, racing = false, link = false, queuedVt = false, firstLap = null, newer = false } = {}) {
  const hash = { on: link }, transitions = [];
  const captures = [];
  const btns = {}, listeners = {}, log = { announce: [], vt: 0, builds: 0, opened: 0, consumed: 0, restore: 0, flyby: 0, dailySelect: 0 };
  const G = {
    flow: "title", session: "none", soundOn: false, trackIdx: 0, announce: (...a) => log.announce.push(a),
    buildSelect: () => { log.builds++; }, scheduleFlybyTrack() { log.flyby++; },
    daily: { select() { log.dailySelect++; }, stop() {} },
    netLobby: { open: () => { log.opened++; } }, els: { overlay: { hidden: false,
      addEventListener(type, fn, capture) { captures.push({ type, fn, capture }); },
    }, select: { hidden: true } },
    $: (id) => btns[id] || (btns[id] = { id, addEventListener() {} }),
  };
  const ctx = vm.createContext({
    I18n: { ...i18nStub(), onChange: (fn) => { listeners.lang = fn; } }, Log: { info() {}, warn() {} }, Promise, GameAudio: { uiSelect() {} },
    // Screens.go (js/ui/layers.js, #7924 m8a): the one hidden writer, over G.els here.
    Screens: { go(id, o) { if (typeof o === "boolean") { G.els[id].hidden = o; return; } for (const h of (o && o.hide) || []) G.els[h].hidden = true; G.els[id].hidden = false; } },
    UiLayers: { inRace: () => racing, top: () => top() },
    GhostShare: { consumeHash: async () => { if (!hash.on) return null; log.consumed++; return { ok: true, track: "monza" }; } },
    DailyChallenge: { dayKey: () => "2026-10-10" }, Tracks: { LIST: [{ id: "monza" }] }, UiExperience: { leavePracticePick() {} },
    window: { addEventListener: (n, f) => { listeners[n] = f; } }, location: { hash: "" },
  });
  if (firstLap) {   // the FIRST LAP gate's inputs: a store, the loader, and whether this is a harness/dev page
    G.store = { get: (k, d) => (k in firstLap.store ? firstLap.store[k] : d) };
    ctx.ScriptLoader = { create: () => ({ load: (files) => { firstLap.loads.push(...files); return new Promise(() => {}); } }) };
    ctx.LazyBundles = { live: () => ({ wantAgentSurface: () => firstLap.agent }) };
  }
  vm.runInContext(sessionEntrySource, ctx, { filename: absSrc("js/race/session-entry.js") });   // GameModes: the door's flow/session writer (#9562)
  vm.runInContext(deepLinkSource, ctx, { filename: absSrc("js/ui/deep-link.js") });   // the real stageChallenge stages a ghost link (#6884 A3)
  ctx.LoadingScreen = { failText: (text) => (newer ? "UPDATE READY" : text) };
  vm.runInContext(source, ctx);
  const api = ctx.TitleFlow.create(G, { vt: (f) => { log.vt++; if (queuedVt) transitions.push(f); else f(); }, restoreFreePlaySelection: () => { log.restore++; },
    careerUi: { openSlots() {} }, refreshTitle() {}, ensureNet });
  // Mirror DOM capture before onclick, including taps on a button's SVG/span.
  function click(id) {
    const button = G.$(id);
    const event = { target: { closest: (selector) => selector === "button, a" ? button : null } };
    for (const { type, fn, capture } of captures) if (type === "click" && capture === true) fn(event);
    button.onclick?.();
  }
  return { G, btns, listeners, log, api, hash, transitions, click, ctx };
}

test("Settings/Help visits cancel pending VS success and failure even after BACK", async () => {
  for (const door of ["mb-settings", "mb-help"]) {
    for (const outcome of [true, false, "reject"]) {
      let resolveNet, rejectNet, top = null, cached;
      const h = boot({ top: () => top, ensureNet: () => cached ||= new Promise((resolve, reject) => {
        resolveNet = resolve; rejectNet = reject;
      }) });
      h.G.$(door).onclick = () => { top = { id: door === "mb-settings" ? "pmsettings" : "howtoplay" }; };
      h.click("mb-vs");
      h.click(door);
      assert.ok(top, "the external title handler still opens its sheet");
      top = null;   // BACK before the pending download finishes
      if (outcome === "reject") rejectNet(new Error("offline"));
      else resolveNet(outcome);
      await tick();
      assert.equal(h.log.opened, 0, `${door}: stale ${outcome} does not reopen the lobby`);
      assert.equal(h.log.announce.length, 0, "cancelled failures remain silent");
      assert.equal(h.G.flow, "title"); assert.equal(h.G.session, "none");
      assert.equal(h.log.restore, 0, "cancelled requests do not change selection");
      if (outcome !== true) cached = Promise.resolve(true);   // loader's normal retry after failure
      h.click("mb-vs");
      await tick();
      assert.equal(h.log.opened, 1, "fresh activation accepts the cached or retried bundle");
      assert.equal(h.G.flow, "gp"); assert.equal(h.G.session, "race");
      assert.equal(h.log.restore, 1);
    }
  }
});

test("repeated VS activations sharing one download open the lobby only once", async () => {
  let ready;
  const download = new Promise((resolve) => { ready = resolve; });
  const h = boot({ ensureNet: () => download });
  h.click("mb-vs"); h.click("mb-vs");
  ready(true);
  await tick();
  assert.equal(h.log.opened, 1);
  assert.equal(h.log.restore, 1);
});

test("title sound and background-motion toggles do not cancel a pending VS entry", async () => {
  let ready;
  const h = boot({ ensureNet: () => new Promise((resolve) => { ready = resolve; }) });
  h.click("mb-vs");
  h.click("soundbtn"); h.click("home-motion");
  ready(true);
  await tick();
  assert.equal(h.log.opened, 1);
  assert.equal(h.log.restore, 1);
});

test("M5: VS FRIEND leaves flow/selection alone and announces when the net bundle is refused", async () => {
  const h = boot({ ensureNet: () => Promise.resolve(false) });
  h.btns["mb-vs"].onclick();
  await tick(); await tick();
  assert.equal(h.G.flow, "title", "flow untouched");
  assert.equal(h.log.restore, 0, "selection untouched");
  assert.equal(h.log.opened, 0);
  assert.equal(h.log.announce.length, 1);
  assert.match(h.log.announce[0][0], /COULD NOT LOAD/);
  assert.equal(h.log.announce[0][2], "warning");
  const old = boot({ ensureNet: () => Promise.resolve(false), newer: true });   // #16130
  old.btns["mb-vs"].onclick();
  await tick(); await tick();
  assert.deepEqual(old.log.announce.map((a) => a[0]), ["UPDATE READY"], "a newer build is the reason, not the connection");
});

test("M5: VS FRIEND sets the gp/race flow and opens the lobby once the bundle lands", async () => {
  const h = boot();
  h.btns["mb-vs"].onclick();
  await tick(); await tick();
  assert.equal(h.G.flow, "gp"); assert.equal(h.G.session, "race");
  assert.equal(h.log.restore, 1); assert.equal(h.log.opened, 1);
  assert.equal(h.log.announce.length, 0);
});

test("VS FRIEND loading cannot open the lobby over a newer title sheet or race picker", async () => {
  for (const hidden of [false, true]) {
    for (const ok of [true, false]) {
      let ready, top = null;
      const h = boot({ ensureNet: () => new Promise((resolve) => { ready = resolve; }), top: () => top });
      h.btns["mb-vs"].onclick();
      if (hidden) h.btns["mb-race"].onclick();
      else top = { id: "pmsettings" };   // Settings leaves the title visible beneath it.
      const before = { flow: h.G.flow, session: h.G.session, restore: h.log.restore };
      ready(ok);
      await tick();
      assert.equal(h.log.opened, 0, "a stale bundle completion cannot take navigation");
      assert.deepEqual({ flow: h.G.flow, session: h.G.session, restore: h.log.restore }, before);
      assert.equal(h.log.announce.length, 0, "a superseded request stays silent on refusal too");
      top = null; h.G.els.overlay.hidden = false;
      h.btns["mb-vs"].onclick();
      ready(true);
      await tick();
      assert.equal(h.log.opened, 1, "a fresh VS request works after returning to the title");
    }
  }
});

test("a queued title transition owns navigation before its DOM callback runs", async () => {
  for (const door of ["mb-race", "mb-tt"]) {
    let ready;
    const h = boot({ queuedVt: true, ensureNet: () => new Promise((resolve) => { ready = resolve; }) });
    h.btns["mb-vs"].onclick();
    h.btns[door].onclick();
    assert.equal(h.G.els.overlay.hidden, false, "normal-motion VT has not changed the DOM yet");
    assert.equal(h.transitions.length, 1);
    const before = { session: h.G.session, restore: h.log.restore, builds: h.log.builds };
    ready(true);
    await tick();
    assert.equal(h.log.opened, 0, "the delayed lobby cannot take the pending transition");
    assert.deepEqual({ session: h.G.session, restore: h.log.restore, builds: h.log.builds }, before);
    h.transitions.shift()();
    assert.equal(h.G.els.overlay.hidden, true);
    h.G.els.overlay.hidden = false; h.G.els.select.hidden = true;
    h.btns["mb-vs"].onclick(); ready(true);
    await tick();
    assert.equal(h.log.opened, 1, "transition ownership clears after its DOM callback finishes");
  }
});

test("a superseded VS load stays cancelled even after the player returns to the title", async () => {
  let ready;
  const h = boot({ queuedVt: true, ensureNet: () => new Promise((resolve) => { ready = resolve; }) });
  h.btns["mb-vs"].onclick();
  h.btns["mb-tt"].onclick();
  h.transitions.shift()();
  h.G.els.overlay.hidden = false; h.G.els.select.hidden = true;
  ready(true);
  await tick();
  assert.equal(h.log.opened, 0, "BACK does not resurrect a superseded lobby request");
  assert.equal(h.G.session, "tt");
});

test("overlapping queued title transitions cannot release or apply another transition's ownership", async () => {
  for (const newerFirst of [false, true]) {
    let ready;
    const h = boot({ queuedVt: true, ensureNet: () => new Promise((resolve) => { ready = resolve; }) });
    h.btns["mb-race"].onclick();
    h.api.openCareerSlots();
    const [older, newer] = h.transitions;
    if (!newerFirst) {
      older();
      assert.equal(h.G.els.overlay.hidden, false, "a superseded swap never applies");
      h.btns["mb-vs"].onclick(); ready(true);
      await tick();
      assert.equal(h.log.opened, 0, "the older callback cannot release the newer ownership");
    }
    newer();
    assert.equal(h.G.els.overlay.hidden, true);
    assert.equal(h.G.els.select.hidden, true, "the latest career door wins over Race");
    h.G.els.overlay.hidden = false;   // BACK from the completed transition
    older();
    assert.equal(h.G.els.overlay.hidden, false, "an out-of-order stale callback stays inert after BACK");
    h.btns["mb-vs"].onclick(); ready(true);
    await tick();
    assert.equal(h.log.opened, 1, "the title accepts fresh work after completion");
  }
});

// DAILY used to skip scheduleFlybyTrack; START then cold-compiled Shanghai FOG under
// the sheet and burned awaitIntroWarm on CI (garage-out-before-card DAILY, 2026-10-11).
test("DAILY and TIME TRIAL both warm the selected circuit under the picker", () => {
  const tt = boot();
  tt.api.openTimeTrial(false);
  assert.equal(tt.G.session, "tt");
  assert.equal(tt.log.dailySelect, 0);
  assert.equal(tt.log.flyby, 1, "free TT warms");
  const daily = boot();
  daily.api.openTimeTrial(true);
  assert.equal(daily.G.session, "tt");
  assert.equal(daily.log.dailySelect, 1);
  assert.equal(daily.log.flyby, 1, "daily warms the already-selected circuit");
});

test("challengeHooks from TitleFlow are the same today/restoreFreePlay/open consumeGhostHash stages with", async () => {
  const h = boot();
  await tick();
  assert.equal(typeof h.api.challengeHooks, "function");
  assert.equal(typeof h.ctx.TitleFlow.challengeHooks, "function");
  const hooks = h.ctx.TitleFlow.challengeHooks();
  assert.equal(hooks.today, "2026-10-10");
  assert.equal(typeof hooks.restoreFreePlay, "function");
  assert.equal(typeof hooks.open, "function");
  hooks.restoreFreePlay();
  assert.equal(h.log.restore, 1);
  h.G.trackIdx = 0;
  hooks.open();
  assert.equal(h.log.builds, 1);
  assert.equal(h.G.els.select.hidden, false);
  assert.equal(h.api.challengeHooks, h.ctx.TitleFlow.challengeHooks() && h.api.challengeHooks);
  assert.equal(h.api.challengeHooks().today, hooks.today);
});

test("a Daily result link stages its class for today and announces the plan the player receives", async () => {
  const today = "2026-10-10";
  for (const [day, cls, expectedMode] of [[today, "open", "open"], [today, "standard", "standard"],
    [today, undefined, "standard"], ["2026-10-09", "open", "standard"]]) {
    const h = boot();
    await tick();   // let the initial empty-hash check finish before the hashchange
    h.G.store = {};
    Object.assign(h.ctx, { TextEncoder, TextDecoder, btoa, atob, URL });
    vm.runInContext(fs.readFileSync(new URL("../../js/ui/share-code.js", import.meta.url), "utf8"), h.ctx, { filename: absSrc("js/ui/share-code.js") });
    const code = vm.runInContext("ShareCode", h.ctx).encode("daily", { day, track: "monza", trackName: "Monza", class: cls });
    assert.equal(code.ok, true);
    h.ctx.location.hash = "#share=" + code.code;
    h.ctx.location.href = "https://example.test/" + h.ctx.location.hash;
    let selected;
    h.G.daily.select = (date, mode) => { selected = { date, mode }; };
    await h.api.consumeGhostHash();
    assert.deepEqual(selected, { date: today, mode: expectedMode });
    assert.equal(h.G.els.select.hidden, false);
    assert.equal(h.log.announce.at(-1)[0], day === today ? "Daily challenge — MONZA." : "That daily challenge has ended — here is today's.");
  }
});

test("an older lap link leaves the active Daily and stages the shared circuit in the free picker", async () => {
  const h = boot();
  await tick();
  h.G.store = {};
  h.ctx.Tracks.LIST.push({ id: "spa" });
  Object.assign(h.ctx, { TextEncoder, TextDecoder, btoa, atob, URL });
  vm.runInContext(fs.readFileSync(new URL("../../js/ui/share-code.js", import.meta.url), "utf8"), h.ctx, { filename: absSrc("js/ui/share-code.js") });
  const code = vm.runInContext("ShareCode", h.ctx).encode("lap", { day: "2026-10-09", track: "spa", time: 100 });
  assert.equal(code.ok, true);
  h.ctx.location.hash = "#share=" + code.code;
  h.ctx.location.href = "https://example.test/" + h.ctx.location.hash;
  let dailyActive = true;
  h.G.daily.stop = () => { dailyActive = false; };
  await h.api.consumeGhostHash();
  assert.equal(dailyActive, false);
  assert.equal(h.log.dailySelect, 0);
  assert.equal(h.G.session, "tt");
  assert.equal(h.G.trackIdx, 1);
  assert.equal(h.G.els.select.hidden, false);
  assert.equal(h.log.flyby, 1);
});

// #16716: PRACTICE's flag outlives its picker unless the next door drops it. The real UiExperience holds the flag.
async function practiceBoot() {
  const h = boot();
  await tick();
  const dom = makeDom({ tagFor: (id) => (id === "practice-goal" ? "select" : "div") });
  Object.assign(h.ctx, { document: dom.document, MutationObserver: class { observe() {} disconnect() {} }, addEventListener() {},
    HomeWorld: { create: () => ({ end() {}, active: () => false, state: () => ({}) }) },
    GameStore: { store: { get: (_key, value) => value, set() {} } }, TitleFx: { mode: () => "on" },
    AppearanceStudio: { scene: () => ({ mode: "garage", motion: "still" }), homeCamera: () => "auto", onSceneChange() {} },
    TextEncoder, TextDecoder, btoa, atob, URL });
  loadDom(h.ctx);
  for (const file of ["js/race/mastery-store.js", "js/ui/share-code.js"])
    vm.runInContext(fs.readFileSync(new URL("../../" + file, import.meta.url), "utf8"), h.ctx, { filename: absSrc(file) });
  delete h.ctx.UiExperience;   // the real one replaces boot()'s stub
  vm.runInContext(fs.readFileSync(new URL("../../js/ui/experience.js", import.meta.url), "utf8").replace(/^const UiExperience/m, "var UiExperience"), h.ctx, { filename: absSrc("js/ui/experience.js") });
  h.G.store = {};
  h.G.daily.select = () => ({ trackId: "monza" });
  const ui = h.ctx.UiExperience;
  ui.create({ $: dom.byId, state: "menu", setupPreviewOn: false }, { trackReady: () => true, openPractice: () => h.api.openTimeTrial(false),
    coach: { paint() {}, practiceGoal: () => "lap", setPracticeGoal: () => true } });
  const painted = [];   // what the picker reads while it builds
  h.G.buildSelect = () => { painted.push(ui.isPracticePick()); };
  const link = (kind, payload) => {
    const made = vm.runInContext("ShareCode", h.ctx).encode(kind, payload);
    assert.equal(made.ok, true);
    h.ctx.location.hash = "#share=" + made.code;
    h.ctx.location.href = "https://example.test/" + h.ctx.location.hash;
    return h.api.consumeGhostHash();
  };
  return { ...h, ui, painted, link, practice: () => dom.byId("mb-practice").onclick() };
}

// The imports arrive as game.js openTimeTrialPicker passes them: openTimeTrial(kind === "daily", request).
const PRACTICE_LEAVERS = {
  "lap import": (h) => h.api.openTimeTrial(false, { track: "monza" }),
  "daily import": (h) => h.api.openTimeTrial(true, { kind: "daily", day: "2026-10-10", mode: "standard" }),
  "lap link": (h) => h.link("lap", { day: "2026-10-09", track: "monza", time: 100 }),
  "daily link": (h) => h.link("daily", { day: "2026-10-10", track: "monza", trackName: "Monza", class: "standard" }),
  "challenge link": (h) => {
    h.ctx.GhostShare.consumeHash = async () => ({ ok: true, track: "monza", ghost: { time: 81 } });
    return h.api.consumeGhostHash();
  },
};
for (const [door, go] of Object.entries(PRACTICE_LEAVERS)) test(`a ${door} after PRACTICE opens the picker as a time trial (#16716)`, async () => {
  const h = await practiceBoot();
  h.practice();
  assert.equal(h.ui.isPracticePick(), true, "PRACTICE keeps its own label");
  assert.deepEqual(h.painted, [true], "and its picker is painted as PRACTICE");
  h.G.els.overlay.hidden = false; h.G.els.select.hidden = true;   // back on the title by another way than the picker's BACK
  await go(h);
  assert.equal(h.G.els.select.hidden, false, "the door opened the picker");
  assert.equal(h.ui.isPracticePick(), false);
  assert.deepEqual(h.painted, [true, false], "the flag is dropped before the picker is painted");
});

test("FIRST LAP loads only on a player's first visit: a spec or dev page (wantAgentSurface) keeps the title", () => {
  // css-player-smoke, garage-close-one-click and title-fit fake navigator.webdriver=false on a fresh store; the
  // fixture's __TEST_MODE makes wantAgentSurface true, so the START DRIVING card never hides their title doors.
  const run = (agent, store = {}) => { const fl = { agent, store, loads: [] }; boot({ firstLap: fl }); return fl.loads; };
  assert.deepEqual(run(false), ["js/ui/first-lap.js"], "a player's fresh profile fetches the card");
  assert.deepEqual(run(true), [], "a harness or dev page keeps the normal title");
  assert.deepEqual(run(false, { onboarded: 16 }), [], "a settled choice never fetches it again");
});

// Paddock invites (#13801). `loaded` is what GameResults.ensureLoaded() answers; the real paddock.js runs when it is true.
async function paddockBoot(loaded, hash, top) {
  const h = boot({ top }), dom = makeDom(), saved = {};
  await tick();
  h.G.store = { get: (k, d) => (k in saved ? saved[k] : d), set: (k, v) => { saved[k] = v; } };
  Object.assign(h.ctx, { document: dom.document, URL, GameResults: { ensureLoaded: async () => loaded } });
  h.ctx.location.hash = hash; h.ctx.location.href = "https://example.test/" + hash;
  if (loaded) {
    seedHash32(h.ctx); loadDom(h.ctx);
    vm.runInContext(fs.readFileSync(new URL("../../js/social/paddock.js", import.meta.url), "utf8"), h.ctx, { filename: absSrc("js/social/paddock.js") });
  }
  return { ...h, dom, Paddock: loaded && vm.runInContext("Paddock", h.ctx) };
}
const INVITE = "#paddock=APXP0.l.abc12~SUNDAYNI";

test("a Paddock link whose bundle fails to load announces once and keeps the hash", async () => {
  const h = await paddockBoot(false, INVITE);
  await h.api.consumeGhostHash();
  assert.deepEqual(h.log.announce.map((a) => a[0]), ["PADDOCK FAILED TO LOAD — RELOAD TO JOIN"]);
  assert.equal(h.ctx.location.hash, INVITE);
});

test("the Paddock announcement goes through the locale (#14317)", async () => {
  const h = await paddockBoot(false, INVITE);
  h.ctx.I18n.t = (key) => "«" + key + "»";
  await h.api.consumeGhostHash();
  assert.deepEqual(h.log.announce.map((a) => a[0]), ["«title.paddock.failJoin»"]);
});

test("a language change repaints the Paddock door, text and label (#14317)", () => {
  const h = boot(), door = h.G.$("mb-paddock"), attrs = {};
  Object.assign(door, { lastChild: { textContent: "PADDOCK" }, setAttribute: (k, v) => { attrs[k] = v; } });
  h.listeners.lang();
  assert.deepEqual([door.lastChild.textContent, attrs["aria-label"]], ["PADDOCK", "Paddock — Mini-league via links"]);
  h.ctx.I18n.t = (key) => key;
  h.listeners.lang();
  assert.deepEqual([door.lastChild.textContent, attrs["aria-label"]], ["title.paddock", "title.paddock.label"]);
});

test("the same staged Paddock invite does not reopen the dialog", async () => {
  const h = await paddockBoot(true, INVITE);
  await h.api.consumeGhostHash();
  const name = h.dom.document.getElementById("paddock-display-name");
  name.value = "Bo";
  await h.listeners.hashchange();
  assert.equal(h.dom.document.getElementById("paddock-display-name"), name, "the half-typed form was not repainted");
  assert.equal(h.dom.document.getElementById("paddock-status").textContent, "Enter your display name, then tap JOIN FROM LINK.");
  assert.equal(h.ctx.location.hash, INVITE);
});

test("an invite on a device already in a league says it was not used", async () => {
  const h = await paddockBoot(true, INVITE);
  h.Paddock.createLeague(h.G.store, "My Club", "Al");
  await h.api.consumeGhostHash();
  assert.equal(h.dom.document.getElementById("paddock-sheet").hidden, false);
  assert.equal(h.dom.document.getElementById("paddock-status").textContent, "Invite not used: this device is already in My Club.");
});

test("a newer invite that arrives while the sheet is up is shown after CLOSE", async () => {
  let sheet = null;   // the browser's UiLayers.top() names the open dialog
  const watches = [], h = await paddockBoot(true, INVITE, () => (sheet && !sheet.hidden ? sheet : null));
  h.ctx.setTimeout = setTimeout;
  h.ctx.MutationObserver = class { constructor(fn) { this.fn = fn; } observe() { if (!watches.includes(this)) watches.push(this); } disconnect() {} };
  await h.api.consumeGhostHash();
  sheet = h.dom.document.getElementById("paddock-sheet");
  h.ctx.location.hash = "#paddock=APXP0.l.def34~OTHER"; h.ctx.location.href = "https://example.test/" + h.ctx.location.hash;
  await h.listeners.hashchange();
  assert.equal(h.dom.document.getElementById("paddock-join-in").value, "APXP0.l.abc12~SUNDAYNI");
  h.dom.document.getElementById("paddock-close").click();
  watches[0].fn();
  await tick(); await tick();
  assert.equal(sheet.hidden, false);
  assert.equal(h.dom.document.getElementById("paddock-join-in").value, "APXP0.l.def34~OTHER");
});

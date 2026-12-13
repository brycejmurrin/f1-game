/* career-ui-lazy.test.mjs — LAZY_CAREER_UI stub wires sheet controls before
 * CareerScreen lands, so a fast #cr-garage tap after openHub cannot no-op
 * (CI oversize-career: #carsetup stayed hidden for 20 s).
 *
 * Run: node --test tests/unit/career-ui-lazy.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const src = (p) => readFileSync(join(ROOT, p), "utf8").replace(/^const\b/gm, "var");

test("CareerUI stub prefetches LAZY_CAREER_UI and defers #cr-garage until CareerScreen mounts", async () => {
  const dom = makeDom({
    tagFor: (id) => (/^(cr-back|cr-go|cr-garage)$/.test(id) ? "button" : "div"),
  });
  const loads = [];
  let screenCreated = 0;
  const sb = {
    Math, console, Object, Array, String, Number, JSON, Promise,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    document: dom.document,
    ApexRoster: { LAZY_CAREER_UI: ["js/career/career-ui.js"], LAZY_CAREER_UI_EDGES: [] },
    ScriptLoader: {
      create: () => ({
        load: (files) => {
          loads.push(files.slice());
          // Install CareerScreen the way a real inject would.
          sb.CareerScreen = {
            create(G) {
              screenCreated++;
              const { $ } = G;
              $("cr-garage").onclick = () => { G.openGarage("career"); };
              return {
                openHub() { $("career").hidden = false; $("cr-title").textContent = "CAREER 2026"; },
                openSlots() { $("career").hidden = false; $("cr-title").textContent = "CAREER MODES"; },
                close() { $("career").hidden = true; },
                build() {},
              };
            },
          };
          return Promise.resolve(true);
        },
      }),
    },
  };
  sb.window = sb;
  vm.runInNewContext(src("js/career/career-ui-boot.js"), sb, { filename: absSrc("js/career/career-ui-boot.js") });

  const opened = [];
  const G = {
    $: (id) => dom.byId(id),
    els: { overlay: dom.byId("overlay") },
    openGarage: (from) => { opened.push(from); dom.byId("carsetup").hidden = false; },
  };
  const ui = sb.CareerUI.create(G);
  assert.equal(loads.length, 1, "create() kicks the prefetch");
  assert.equal(typeof dom.byId("cr-garage").onclick, "function", "stub wires #cr-garage before CareerScreen");

  // A tap during the in-flight fetch must still open the garage once loaded.
  dom.byId("cr-garage").onclick();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(screenCreated, 1);
  assert.deepEqual(opened, ["career"]);
  assert.equal(dom.byId("carsetup").hidden, false);

  // openHub must not cover an already-open garage.
  dom.byId("career").hidden = true;
  await ui.openHub();
  assert.equal(dom.byId("career").hidden, true, "openHub skips when #carsetup is up");
});

test("manifest keeps career-ui.js in LAZY_CAREER_UI and the boot stub on FULL", async () => {
  const { createRequire } = await import("node:module");
  const m = createRequire(import.meta.url)("../../tools/manifest.cjs");
  assert.ok(m.FULL.includes("js/career/career-ui-boot.js"));
  assert.ok(!m.FULL.includes("js/career/career-ui.js"));
  assert.deepEqual(m.LAZY_CAREER_UI, ["js/career/career-backup-merge.js", "js/career/career-backup.js", "js/career/career-guide.js", "js/career/career-planning-ui.js", "js/career/career-setup-ui.js", "js/career/career-ui.js"]);
  assert.ok(!m.FULL.includes("js/career/career-backup.js"), "#4748: CareerBackup is off the eager boot");
});

test("#4748: CareerUI.ensureBackup injects the bundle once and resolves when CareerBackup is defined", async () => {
  const loads = [];
  const sb = {
    Promise, Log: { info() {}, warn() {} },
    ApexRoster: { LAZY_CAREER_UI: ["js/career/career-backup.js", "js/career/career-ui.js"], LAZY_CAREER_UI_EDGES: [] },
    ScriptLoader: { create: () => ({ load: (files) => {
      loads.push(files.slice());
      sb.CareerScreen = { create: () => ({}) };
      sb.CareerBackup = { FORMAT: "apex26-career-backup-v1" };
      return Promise.resolve(true);
    } }) },
  };
  vm.runInNewContext(src("js/career/career-ui-boot.js"), sb, { filename: absSrc("js/career/career-ui-boot.js") });
  const [a, b] = await Promise.all([sb.CareerUI.ensureBackup(), sb.CareerUI.ensureBackup()]);
  assert.equal(a, true); assert.equal(b, true);
  assert.equal(loads.length, 1, "one inject for concurrent callers");
  assert.equal(await sb.CareerUI.ensureBackup(), true);
  assert.equal(loads.length, 1, "resident: no second inject");
});

function delayedCareer(writer) {
  const dom = makeDom(), pending = [], messages = [], opened = [];
  for (const id of ["overlay", "career", "carsetup"]) dom.byId(id).hidden = true;
  const state = { top: null, racing: false };
  const sb = {
    Promise,
    GameStore: writer ? { store: { careerWriter: writer } } : undefined,
    Log: { info() {}, warn() {} },
    ApexRoster: { LAZY_CAREER_UI: ["js/career/career-ui.js"] },
    UiLayers: { top: () => state.top, inRace: () => state.racing },
    ScriptLoader: { create: () => ({ load: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) }) },
  };
  vm.runInNewContext(src("js/career/career-ui-boot.js"), sb, { filename: absSrc("js/career/career-ui-boot.js") });
  const ui = sb.CareerUI.create({
    $: (id) => dom.byId(id), els: { overlay: dom.byId("overlay") },
    announce: (message) => messages.push(message),
    refreshCareerButton() {
      dom.byId("mb-career-sub").textContent = "DRIVER CAREER · MY TEAM";
      dom.byId("mb-career").setAttribute("aria-label", "Career modes — DRIVER CAREER · MY TEAM");
    },
  });
  function complete() {
    sb.CareerScreen = { create: () => ({
      openSlots(origin) { opened.push(["slots", origin]); dom.byId("career").hidden = false; },
      openHub() { opened.push(["hub"]); dom.byId("career").hidden = false; },
      close() { dom.byId("career").hidden = true; },
    }) };
    pending.shift().resolve(true);
  }
  return { dom, pending, messages, opened, state, ui, complete };
}

for (const failure of ["refused", "rejected"]) {
  test(`Career ${failure} download restores the menu and a later attempt loads the slots`, async () => {
    const h = delayedCareer();
    const opening = h.ui.openSlots("title");
    const load = h.pending.shift();
    if (failure === "rejected") load.reject(new Error("offline"));
    else load.resolve(false);
    await opening;
    assert.equal(h.dom.byId("overlay").hidden, false, "menu returns after the title door hid it");
    assert.equal(h.dom.byId("career").hidden, true);
    assert.equal(h.messages[0], "CAREER COULD NOT LOAD — PLEASE TRY AGAIN");
    assert.equal(h.dom.byId("mb-career-sub").textContent, "COULD NOT LOAD · TRY AGAIN", "the title button carries the visible notice");
    assert.equal(h.dom.byId("mb-career").getAttribute("aria-label"), "Career modes — could not load. Try again.");
    h.dom.byId("overlay").hidden = true;
    const retry = h.ui.openSlots("title");
    assert.equal(h.dom.byId("mb-career-sub").textContent, "DRIVER CAREER · MY TEAM", "retry restores the career summary");
    assert.equal(h.dom.byId("mb-career").getAttribute("aria-label"), "Career modes — DRIVER CAREER · MY TEAM");
    assert.equal(h.pending.length, 1, "failed promise is not cached");
    h.complete();
    await retry;
    assert.equal(h.dom.byId("career").hidden, false);
    assert.deepEqual(h.opened, [["slots", "title"]]);
  });
}

test("Career failure recovery does not cover a newer screen or race", async () => {
  for (const destination of ["settings", "race", "garage"]) {
    const h = delayedCareer();
    const opening = h.ui.openHub();
    if (destination === "settings") h.state.top = { id: "pmsettings" };
    if (destination === "race") h.state.racing = true;
    if (destination === "garage") h.dom.byId("carsetup").hidden = false;
    h.pending.shift().resolve(false);
    await opening;
    assert.equal(h.dom.byId("overlay").hidden, true, destination);
    assert.deepEqual(h.messages, [], destination);
  }
});

test("closing pending Career entry cancels it; the newest entry owns the loaded screen", async () => {
  const h = delayedCareer();
  const cancelled = h.ui.openHub();
  h.ui.close();
  h.complete();
  await cancelled;
  assert.deepEqual(h.opened, []);
  const old = h.ui.openHub(), current = h.ui.openSlots("title");
  await Promise.all([old, current]);
  assert.deepEqual(h.opened, [["slots", "title"]]);
});

test("a successful explicit Career hub request still supports a simulated season return", async () => {
  const h = delayedCareer();
  h.state.racing = true;
  const opening = h.ui.openHub();
  h.complete();
  await opening;
  assert.deepEqual(h.opened, [["hub"]], "careerSim callers may reopen the hub before leaving race state");
});

test("career entry waits for writer readiness without blocking bundle loading", async () => {
  let resolveWriter;
  const writer = { ready: new Promise(resolve => { resolveWriter = resolve; }) };
  const h = delayedCareer(writer);
  const opening = h.ui.openSlots("title");
  h.complete();
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(h.opened, [], "screen controls cannot mount against an unarmed career");
  resolveWriter(false); // busy tabs still open the readable screen and its notice
  await opening;
  assert.deepEqual(h.opened, [["slots", "title"]]);
});

test("a double-tap on #cr-go while LAZY_CAREER_UI loads fires the real handler once", async () => {
  const dom = makeDom({
    tagFor: (id) => (/^(cr-back|cr-go|cr-garage)$/.test(id) ? "button" : "div"),
  });
  const pending = [];
  let goClicks = 0;
  const sb = {
    Math, console, Object, Array, String, Number, JSON, Promise,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    document: dom.document,
    ApexRoster: { LAZY_CAREER_UI: ["js/career/career-ui.js"], LAZY_CAREER_UI_EDGES: [] },
    ScriptLoader: {
      create: () => ({
        load: () => new Promise((resolve) => {
          pending.push(() => {
            sb.CareerScreen = {
              create(G) {
                G.$("cr-go").onclick = () => { goClicks++; };
                return { openHub() {}, openSlots() {}, close() {}, build() {} };
              },
            };
            resolve(true);
          });
        }),
      }),
    },
  };
  sb.window = sb;
  vm.runInNewContext(src("js/career/career-ui-boot.js"), sb, { filename: absSrc("js/career/career-ui-boot.js") });
  sb.CareerUI.create({ $: (id) => dom.byId(id), els: { overlay: dom.byId("overlay") } });

  // Two taps while the fetch is still in flight — both used to re-fire the
  // real onclick after create() rebound it.
  assert.equal(pending.length, 1, "create() already kicked the lazy fetch");
  dom.byId("cr-go").onclick();
  dom.byId("cr-go").onclick();
  assert.equal(pending.length, 1, "queued taps share the in-flight fetch");
  pending.shift()();
  // Drain the ensure() → create() → re-fire microtask chain.
  for (let i = 0; i < 10 && goClicks === 0; i++) await Promise.resolve();
  assert.equal(goClicks, 1, "only the latest queued #cr-go tap reaches CareerScreen");
});

// #9208: the deferred #cr-garage / #cr-back stubs keep only the latest queued tap.
for (const [id, label] of [["cr-garage", "G.openGarage"], ["cr-back", "r.close"]]) {
  test(`a double-tap on #${id} while LAZY_CAREER_UI loads fires ${label} once`, async () => {
    const dom = makeDom({
      tagFor: (n) => (/^(cr-back|cr-go|cr-garage)$/.test(n) ? "button" : "div"),
    });
    const pending = [];
    let closes = 0;
    const garages = [];
    const sb = {
      Math, console, Object, Array, String, Number, JSON, Promise,
      Log: { info() {}, warn() {}, debug() {}, error() {} },
      document: dom.document,
      ApexRoster: { LAZY_CAREER_UI: ["js/career/career-ui.js"], LAZY_CAREER_UI_EDGES: [] },
      ScriptLoader: {
        create: () => ({
          load: () => new Promise((resolve) => {
            pending.push(() => {
              // The real screen does not rebind here, so only the stub's queued taps count.
              sb.CareerScreen = { create: () => ({ openHub() {}, openSlots() {}, close() { closes++; }, build() {} }) };
              resolve(true);
            });
          }),
        }),
      },
    };
    sb.window = sb;
    vm.runInNewContext(src("js/career/career-ui-boot.js"), sb, { filename: absSrc("js/career/career-ui-boot.js") });
    sb.CareerUI.create({
      $: (n) => dom.byId(n),
      els: { overlay: dom.byId("overlay") },
      openGarage: (from) => { garages.push(from); },
    });

    assert.equal(pending.length, 1, "create() already kicked the lazy fetch");
    dom.byId(id).onclick();
    dom.byId(id).onclick();
    pending.shift()();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    assert.equal(closes, 1, `only the latest queued #${id} tap closes the sheet`);
    if (id === "cr-garage") assert.deepEqual(garages, ["career"], "the garage opens once");
    else assert.deepEqual(garages, [], "#cr-back never opens the garage");
  });
}

// #11601 H2: the all-slots-full announce counts one flavour's Career.SLOTS (the
// guide's "six slots" copy was fixed the same way in #11282), never a literal.
test("#11601: the ALL … SLOTS ARE IN USE announce follows Career.SLOTS", () => {
  const sb = { Log: { info() {}, warn() {}, debug() {}, error() {} } };
  vm.runInNewContext(src("js/career/career-ui.js"), sb, { filename: absSrc("js/career/career-ui.js") });
  const { slotsFullNote } = sb.CareerScreen;
  assert.equal(slotsFullNote({ SLOTS: 3 }), "ALL THREE SLOTS ARE IN USE — DELETE ONE TO START A NEW CAREER");
  assert.equal(slotsFullNote({ SLOTS: 4 }), "ALL FOUR SLOTS ARE IN USE — DELETE ONE TO START A NEW CAREER");
  assert.equal(slotsFullNote({ SLOTS: 20 }), "ALL 20 SLOTS ARE IN USE — DELETE ONE TO START A NEW CAREER");
});

// The UPDATE READY wiring PlatformSession hands the REAL UpdateCheck (#14975 B1, B2, B9). pause-hud-layout stubs
// create() and drops its options, so a chip that never shows, shows in a race, or reloads without saving stayed green.
//
// Run: node --test tests/unit/platform-session-update.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import vm from "node:vm";
import { ROOT, read } from "../helpers/root.mjs";

const SOURCES = ["js/core/menu-sheet-gate.js", "js/ui/update-check.js", "js/ui/platform-session.js"];
const settle = () => new Promise((r) => setImmediate(r));

/** The real modules, wired as a player's boot does it: build 100 running, a build 101 worker in control. */
async function boot({ state = "menu", inRace = false, mirrorFlush, garage = null } = {}) {
  const win = new EventTarget();
  const doc = new EventTarget();
  doc.hidden = false;
  doc.hasFocus = () => true;
  doc.querySelector = (sel) => (sel === 'meta[name="apex-build"]' ? { content: "100" } : null);
  doc.getElementById = (id) => (id === "carsetup" ? garage : null);
  const chip = Object.assign(new EventTarget(), { hidden: true, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
  const serviceWorker = Object.assign(new EventTarget(), {
    controller: { scriptURL: "https://x.test/sw.js?v=101" },
  });
  const reloads = [], flushed = [];
  const G = {
    state, paused: false, els: {}, netPlay: { active: () => false, tick() {} },
    store: { mirrorFlush: () => { flushed.push("mirror"); return mirrorFlush; } },
    $: (id) => (id === "update-chip" ? chip : null),
  };
  const deps = {
    setPaused() {}, disarmProbeOnLeave() {}, cancelMirrorPrep() {}, postFinishWait: () => false, skipToResults() {},
    netStarting: () => false, raceWakeLock: { wanted: () => false, hold() {} },
  };
  const ctx = vm.createContext({
    G, deps, window: win, document: doc, Date, URLSearchParams,
    navigator: { webdriver: false, serviceWorker },
    location: { search: "", pathname: "/apex/", hash: "", replace: (url) => reloads.push(url) },
    performance: { now: () => 0 },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    UiLayers: { inRace: () => inRace, top: () => null },
    PerfGov: { sentinelArm() {}, sentinelResume() {} },
    GameAudio: { onInterrupted() {} },
    Ghost: { flush: () => flushed.push("ghost") },
    InputGhost: { flush: () => flushed.push("input-ghost") },
  });
  for (const src of SOURCES) vm.runInContext(read(src), ctx, { filename: path.join(ROOT, src) });
  vm.runInContext("PlatformSession.create(G, deps).wireLifecycle()", ctx);
  serviceWorker.dispatchEvent(new Event("controllerchange"));   // the newer worker takes over
  await settle();
  const tap = async () => { chip.dispatchEvent(new Event("click")); await settle(); };
  return { chip, reloads, flushed, tap };
}

for (const state of ["menu", "results"]) {
  test(`a newer build shows the UPDATE READY chip on ${state}, and a tap reloads into it`, async () => {
    const h = await boot({ state });
    assert.equal(h.chip.hidden, false, "#update-chip is the element the wiring hands UpdateCheck");
    assert.equal(h.chip.attrs["aria-label"], "Update ready: build 101. Reload to update.");
    assert.deepEqual(h.reloads, [], "nothing reloads without the tap");
    await h.tap();
    assert.deepEqual(h.reloads, ["/apex/?b=101"]);
  });
}

// Each row holds ONE of the two gates shut, so replacing either callback alone fails.
for (const [name, opts] of [
  ["UiLayers reports a race", { state: "menu", inRace: true }],
  ["G.state is race", { state: "race", inRace: false }],
  ["G.state is count", { state: "count", inRace: false }],
]) {
  test(`while ${name}, the chip stays hidden and a tap reloads nothing`, async () => {
    const h = await boot(opts);
    assert.equal(h.chip.hidden, true);
    await h.tap();
    assert.deepEqual(h.reloads, []);
    assert.deepEqual(h.flushed, [], "a refused tap does not even flush");
  });
}

test("a tap flushes the ghosts and the store mirror, and reloads only once the mirror write lands", async () => {
  let landed;
  const h = await boot({ mirrorFlush: new Promise((r) => { landed = r; }) });
  await h.tap();
  assert.deepEqual(h.flushed, ["ghost", "input-ghost", "mirror"]);
  assert.deepEqual(h.reloads, [], "the reload waits for the mirror flush");
  landed();
  await settle();
  assert.deepEqual(h.reloads, ["/apex/?b=101"]);
});

test("#16044 V2: a tap over Photo Studio does not reload away the garage's unsaved livery", async () => {
  // Photo Studio hides #carsetup and marks it; the livery draft is still being edited.
  const garage = { hidden: true, cover: true, hasAttribute(n) { return n === "data-photo-cover" && this.cover; } };
  const h = await boot({ garage });
  await h.tap();
  assert.deepEqual([h.reloads, h.flushed], [[], []], "the tap is refused");
  garage.cover = false;   // DONE, then out of the garage
  await h.tap();
  assert.deepEqual(h.reloads, ["/apex/?b=101"]);
});

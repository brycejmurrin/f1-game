/* ctx-lost-notice — graphics context loss explains itself on the menu and clears reload budget at green. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { bootGlx } from "../helpers/glx-mock.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
import { createRequire } from "node:module";
import { ROOT, read } from "../helpers/root.mjs";
import { cssRules, decl } from "../helpers/css-rules.mjs";

const require = createRequire(import.meta.url);
const { createGame, loadJs } = require("../../tools/lib/game-vm.cjs");
const ID = "monza", KEY = "apex26.ctxLostReloads";

const TLX_FILE = { filename: absSrc("js/render/three/tlx.js") };

test("GLX arms apex26.ctxLostNotice before an automatic reload", () => {
  const h = bootGlx();
  h.sandbox.sessionStorage.removeItem("apex26.ctxLostReloads");
  h.loseContext();
  assert.equal(h.sandbox.sessionStorage.getItem("apex26.ctxLostReloads"), "1");
  for (const timer of h.sandbox.__timers.splice(0)) timer();
  assert.equal(h.sandbox.sessionStorage.getItem("apex26.ctxLostNotice"), "1");
});

// #3513: the notice is the contract for EVERY automatic loss reload, not just GLX's timer.
test("GLX: webglcontextrestored winning the race against the timer still arms the notice", () => {
  const h = bootGlx();
  h.sandbox.sessionStorage.removeItem("apex26.ctxLostReloads");
  h.sandbox.sessionStorage.removeItem("apex26.ctxLostNotice");
  h.loseContext();
  h.restoreContext();   // before the 1.2 s timer runs
  assert.equal(h.sandbox.sessionStorage.getItem("apex26.ctxLostNotice"), "1");
});

function tlxLossVm(store, out) {
  const ss = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const timers = [];
  const ctx = vm.createContext({
    leaveOk() {}, initOwner: { active: true }, _threeOnLost: null, _deviceLost: false, _warmRequested: true, _warmPending: {}, _warmDone: false,
    document: { hidden: false, addEventListener() {}, removeEventListener() {}, getElementById: (id) => ({ id }) },
    _nowMs: () => 1e6, _shownAt: 0, _lossCounted: false,
    localStorage: { setItem() {}, removeItem() {} }, sessionStorage: ss,
    _glPin: "1", forceWebGL: true, _autoStayGL: false,
    setTimeout: (fn) => { timers.push(fn); }, location: { reload() { out.reloads.push(store["apex26.ctxLostNotice"] || null); } },
    recordGfxBudgetExhausted() {}, RendererPicker: { showUnavailable() {} }, window: { name: "" }, renderer: {},
    Log: { warn() {} },
  });
  vm.runInContext(read("js/perf/gfx-escalation.js"), ctx, { filename: absSrc("js/perf/gfx-escalation.js") });
  return { ctx, timers };
}

test("TLX: device-loss reloads (first, second, third) and refuseTab all arm the notice first", () => {
  const tlxSrc = read("js/render/three/tlx.js");
  const lossBody = fnSource(tlxSrc, "renderer.onDeviceLost = function (info) {");
  for (const prior of ["0", "1", "2"]) {
    const store = { "apex26.ctxLostReloads": prior }, out = { reloads: [] };
    const v = tlxLossVm(store, out);
    vm.runInContext(lossBody + "\n renderer.onDeviceLost", v.ctx, TLX_FILE)({});
    for (const t of v.timers.splice(0)) t();
    assert.deepEqual(out.reloads, ["1"], "loss after " + prior + " reloads: the notice is stashed before the reload");
  }
  const store = { "apex26.ctxLostReloads": "0" }, out = { reloads: [] };
  const v = tlxLossVm(store, out);
  vm.runInContext(fnSource(tlxSrc, "const refuseTab = () => {") + ";\n refuseTab();", v.ctx, TLX_FILE);
  assert.deepEqual(out.reloads, ["1"], "refuseTab's reload explains itself");
});

// Negative cases from Merlin's #3534: past the reload budget nothing reloads, so nothing is explained.
test("past the reload budget: no reload, no notice (TLX loss, TLX refuseTab, GLX restore)", () => {
  const tlxSrc = read("js/render/three/tlx.js");
  const lossBody = fnSource(tlxSrc, "renderer.onDeviceLost = function (info) {");
  const store = { "apex26.ctxLostReloads": "3" }, out = { reloads: [] };
  const v = tlxLossVm(store, out);
  vm.runInContext(lossBody + "\n renderer.onDeviceLost", v.ctx, TLX_FILE)({});
  for (const t of v.timers.splice(0)) t();
  assert.deepEqual(out.reloads, []);
  assert.equal(store["apex26.ctxLostNotice"], undefined, "a fourth TLX loss arms no notice");
  const rs = { "apex26.ctxLostReloads": "2" }, ro = { reloads: [] };
  vm.runInContext(fnSource(tlxSrc, "const refuseTab = () => {") + ";\n refuseTab();", tlxLossVm(rs, ro).ctx, TLX_FILE);
  assert.deepEqual(ro.reloads, []);
  assert.equal(rs["apex26.ctxLostNotice"], undefined, "refuseTab past the budget arms no notice");
  const h = bootGlx();
  h.sandbox.sessionStorage.setItem("apex26.ctxLostReloads", "3");
  h.sandbox.sessionStorage.removeItem("apex26.ctxLostNotice");
  h.restoreContext();
  assert.equal(h.sandbox.sessionStorage.getItem("apex26.ctxLostNotice"), null, "GLX restore past the budget arms no notice");
});

test("TLX: a webglcontextrestored reload after a counted loss arms the notice; a bare one does not", () => {
  const src = read("js/render/three/tlx.js");
  const i = src.indexOf('canvas.addEventListener("webglcontextrestored", onRestored = function () {');
  assert.ok(i > 0, "the TLX restore handler moved — check this test, not the code");
  const from = src.indexOf("function () {", i);
  const body = src.slice(from, src.indexOf("}, false);", from) + 1);
  for (const counted of [true, false]) {
    const store = { "apex26.ctxLostReloads": "1" }, out = { reloads: [] };
    const v = tlxLossVm(store, out);
    v.ctx._lossCounted = counted;
    vm.runInContext("(" + body + ")()", v.ctx, TLX_FILE);
    assert.deepEqual(out.reloads, [counted ? "1" : null]);
  }
});

test("select-screen consumes apex26.ctxLostNotice and wires RETRY to startRace", () => {
  const menus = read("js/ui/select-screen.js");
  assert.ok(menus.includes('sessionStorage.getItem(CTX_LOST_NOTICE_KEY) === "1"'));
  assert.ok(menus.includes("sessionStorage.removeItem(CTX_LOST_NOTICE_KEY)"));
  assert.ok(menus.includes("location.reload()"));
  assert.ok(menus.includes("CTX_LOST_NEED_RELOAD_KEY"));
  const game = read("js/game.js");
  assert.ok(game.includes("function quitToMenuAfterCtxLost()"));
  assert.ok(game.includes("stashCtxLostNotice()"));
  assert.ok(game.includes("GfxEscalation.stashInPageRecoverFlags"));
  assert.ok(read("js/perf/gfx-escalation.js").includes("apex26.ctxLostNeedReload"));
  assert.ok(game.includes("Graphics reset — retrying with lighter settings"));
});

test("lights-out and goRolling clear apex26.ctxLostReloads", async () => {
  // Behaviour in the real game VM: a reload budget left in sessionStorage by an
  // earlier context loss must be gone once the start lights go out (and once a
  // rolling start goes green), so a later loss gets the full reload budget.
  const g = await createGame({ carMeshes: false });
  try {
    const A = g.apex, ss = g.sandbox.sessionStorage;
    const raceTo = async () => {
      const r = A.race(ID, "day", "dry");
      assert.ok(r, "race() accepted " + ID);
      assert.ok(await g.settle(() => { const i = A.info(); return i && i.track === r.track && g.G.state === "count"; }, 4000), "the grid is on the countdown");
    };
    await raceTo();
    ss.setItem(KEY, "2");
    assert.equal(ss.getItem(KEY), "2", "still counted while the lights are lit");
    const green = await g.stepUntil(() => g.G.state === "race", { maxSteps: 60 * 15 });
    assert.ok(green.ok, "lights out within 15 s of countdown");
    assert.equal(ss.getItem(KEY), null, "lights-out cleared the reload budget");

    await raceTo();
    ss.setItem(KEY, "2");
    assert.equal(g.G.goRolling(), true, "goRolling from the countdown goes green");
    assert.equal(g.G.state, "race");
    assert.equal(ss.getItem(KEY), null, "goRolling cleared the reload budget");
  } finally { g.close(); }
});

test("endRace still clears apex26.ctxLostReloads (radio-voice pin)", () => {
  const game = read("js/game.js");
  const i = game.indexOf("function endRace(forcedOrder, quitting)");
  assert.ok(i >= 0);
  assert.ok(game.slice(i, i + 400).includes('GfxEscalation.resetReloadBudget()'));
});

// #5699 row 16: a restore that lands while the tab is hidden reloaded at once (no document.hidden test) and uncounted.
// It now shares the hidden loss's one deferred reload: nothing while hidden, one reload on the way back.
test("GLX: a restore while hidden waits for the hidden loss's visibility reload — one reload, on return (#5699 row 16)", () => {
  const h = bootGlx();
  const doc = h.sandbox.document, vis = [];
  let reloads = 0;
  h.sandbox.location.reload = () => { reloads++; };
  doc.hidden = true;
  doc.addEventListener = (t, fn) => { if (t === "visibilitychange") vis.push(fn); };
  doc.removeEventListener = (t, fn) => { const i = vis.indexOf(fn); if (i >= 0) vis.splice(i, 1); };
  h.sandbox.sessionStorage.removeItem("apex26.ctxLostReloads");
  h.loseContext();
  h.restoreContext();
  for (const timer of h.sandbox.__timers.splice(0)) timer();
  assert.equal(reloads, 0, "nothing reloads behind a hidden tab");
  assert.equal(vis.length, 1, "loss and restore share one visibility listener");
  assert.equal(h.sandbox.sessionStorage.getItem("apex26.ctxLostReloads"), null, "a hidden loss spends no reload budget");
  doc.hidden = false;
  vis[0]();
  assert.equal(reloads, 1, "the tab reloads once when it is visible again");
  assert.equal(vis.length, 0);
});

// #15223: the real loss handlers with their real visibility listeners, on a fake clock. iOS reports a background loss just
// after the page is visible again, so a loss inside 3 s of that reloads uncounted and latches nothing; later is a crash.
const COUNT = "apex26.ctxLostReloads", LATCHES = ["apex26.envProbeOff", "apex26.perChunkOff"];

/** A document, clock, timer queue and storage shared by both rigs; `lose` is the backend's own loss entry. */
function lossPage() {
  const document = Object.assign(new EventTarget(), { hidden: false, getElementById: (id) => ({ id }) });
  const p = { document, clock: 1e6, timers: [], reloads: 0, local: new Map(), session: new Map() };
  p.show = () => { document.hidden = false; document.dispatchEvent(new Event("visibilitychange")); };
  p.runTimers = () => { for (const fn of p.timers.splice(0)) fn(); };
  p.latches = () => LATCHES.map((k) => p.local.get(k) ?? null);
  p.env = {
    document, performance: { now: () => p.clock }, setTimeout: (fn) => p.timers.push(fn),
    localStorage: makeStorage(p.local), sessionStorage: makeStorage(p.session), location: { reload: () => { p.reloads++; } },
  };
  return p;
}

function tlxPage({ active = true, pin = null } = {}) {
  const p = lossPage(), { ctx } = tlxLossVm({}, { reloads: [] });
  Object.assign(ctx, p.env, { initOwner: { active }, _glPin: pin, _latchWebKitGL() {}, _createUndo: [] });
  ctx.window.addEventListener = () => {};
  loadJs(ctx, "js/perf/loop-health.js");
  const src = read("js/render/three/tlx.js");
  const a = src.indexOf("const _nowMs = () => (typeof performance"), b = src.indexOf("\n      try {\n        let onRestored", a);
  assert.ok(a > 0 && b > a, "the TLX loss block moved: check this test, not the code");
  vm.runInContext("(function () {" + src.slice(a, b) + "\n})()", ctx, TLX_FILE);
  p.lose = () => ctx.renderer.onDeviceLost({});
  return p;
}

function glxPage() {
  const p = lossPage(), h = bootGlx();
  Object.assign(h.sandbox, p.env);
  loadJs(h.sandbox, "js/perf/loop-health.js");
  assert.ok(h.GLX.init(h.canvas), "a second init re-attaches the real listeners to this page's document");
  p.lose = h.loseContext;
  return p;
}

for (const [name, page] of [["TLX", tlxPage], ["GLX", glxPage]]) {
  test(`${name}: a loss 1 s after the page is visible again reloads once, uncounted, and latches nothing (#15223)`, () => {
    const p = page();
    p.show();
    p.clock += 1000;
    p.lose();
    p.runTimers();
    assert.equal(p.reloads, 1, "the late-reported background loss reloads the page once");
    assert.equal(p.session.get(COUNT), undefined, "and spends no reload budget");
    assert.deepEqual(p.latches(), [null, null]);
  });

  test(`${name}: a loss 4 s after the page is visible again is a crash: counted reload, both features off (#15223)`, () => {
    const p = page();
    p.show();
    p.clock += 4000;
    p.lose();
    p.runTimers();
    assert.equal(p.reloads, 1);
    assert.equal(p.session.get(COUNT), "1", "a crash spends one reload");
    assert.deepEqual(p.latches(), ["1", "1"], "the next boot drops the env probe and the per-chunk lamps");
  });

  test(`${name}: a loss while hidden latches nothing (#15223)`, () => {
    const p = page();
    p.document.hidden = true;
    p.lose();
    p.runTimers();
    assert.equal(p.reloads, 0);
    p.show();
    assert.equal(p.reloads, 1);
    assert.equal(p.session.get(COUNT), undefined);
    assert.deepEqual(p.latches(), [null, null]);
  });
}

for (const [label, pin, key, other] of [
  ["automatic", null, "apex26.tlxAutoGL", "apex26.gfxClaimFail"],
  ["pinned", "0", "apex26.gfxClaimFail", "apex26.tlxAutoGL"],
]) {
  test(`TLX: the third loss on the ${label} renderer stores ${key} only (#15223)`, () => {
    const p = tlxPage({ pin });
    p.session.set(COUNT, "2");
    p.lose();
    p.runTimers();
    assert.equal(p.session.get(COUNT), "3");
    assert.equal(p.session.get(key), "1");
    assert.equal(p.session.get(other), undefined);
    assert.equal(p.reloads, 1, "the fall-back boot is a reload");
  });
}

test("TLX: a renderer that lost the boot race ignores its device loss (#15223)", () => {
  const p = tlxPage({ active: false });
  p.lose();
  p.runTimers();
  p.show();
  assert.equal(p.reloads, 0, "the abandoned renderer must not reload its successor's page");
  assert.deepEqual([...p.session, ...p.local], [], "no count, no stored key");
});

// #16275: 100vw put 17 px of each end of the card under the notch at 852x393; its text and buttons missed the tokens.
test("the notice takes its box, text and button sizes from the safe-area and size tokens (#16275)", () => {
  const css = cssRules(read("css/overlays.css"));
  const card = (prop) => decl(css, /(^|, )#ctx-lost-notice(,|$)/, prop);
  assert.equal(card("width"), "min(48rem, calc(var(--safe-w) - 2 * var(--gap)))", "inside both side insets");
  assert.equal(card("top"), "max(var(--gap), var(--sat))");
  assert.equal(card("font-size"), "var(--fs-micro)", "follows TEXT SIZE");
  assert.equal(decl(css, "#ctx-lost-notice button", "min-height"), "var(--tap)", "44 px, 52 on touch");
});

test("the picture-in-picture label follows TEXT SIZE (#16275)", () => {
  assert.equal(decl(cssRules(read("css/hud.css")), "#bc-pip .bc-pip-label", "font-size"), "var(--fs-micro)");
});

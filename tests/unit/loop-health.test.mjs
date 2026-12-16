/* loop-health.test.mjs — behavioural pins for js/perf/loop-health.js.
 *
 * The frame-loop fault policy used to be checked only by source regexes in
 * source-integrity / gfx-backend-canary. Those prove the call sites still
 * exist; they do not prove RUN_CAP, TOTAL_CAP, quiet expiry, or clean-frame
 * recovery. This file loads the real IIFE the way other unit tests do (VM +
 * seedLog) and drives fault()/clean()/state() with a controllable clock.
 *
 * Run: node --test tests/unit/loop-health.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { ROOT } from "../helpers/root.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/perf/loop-health.js"), "utf8");

/** Fresh LoopHealth in a VM. `clock.t` is what performance.now() returns. */
function load(clock = { t: 0 }, extra = {}) {
  const errors = [];
  const ctx = {
    performance: { now: () => clock.t },
    Date: { now: () => clock.t },
    Math,
    console,
    ...extra,
  };
  vm.createContext(ctx);
  seedLog(ctx);
  // Capture Log.error so a CAP line is observable without polluting the host.
  const realError = ctx.Log.error.bind(ctx.Log);
  ctx.Log.error = (ns, msg, e) => {
    errors.push({ ns, msg, e });
    return realError(ns, msg, e);
  };
  vm.runInContext(SRC.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/perf/loop-health.js") });
  return { LoopHealth: ctx.LoopHealth, clock, errors };
}

test("state() exposes the shipped caps and a null heartbeat before any clean frame", () => {
  const { LoopHealth } = load();
  const s = LoopHealth.state();
  assert.equal(s.cap, 8, "RUN_CAP");
  assert.equal(s.totalCap, 240, "TOTAL_CAP");
  assert.equal(s.frames, 0);
  assert.equal(s.faults, 0);
  assert.equal(s.run, 0);
  assert.equal(s.stopped, false);
  assert.equal(s.staleMs, null, "no clean frame yet — nothing to be stale against");
});

test("RUN_CAP: seven consecutive faults survive; the eighth stops the loop", () => {
  const { LoopHealth, errors } = load();
  for (let i = 1; i <= 7; i++) {
    assert.equal(LoopHealth.fault(new Error(`f${i}`)), true, `fault ${i} must survive`);
    assert.equal(LoopHealth.state().run, i);
    assert.equal(LoopHealth.state().stopped, false);
  }
  assert.equal(LoopHealth.fault(new Error("f8")), false, "8th consecutive fault hits RUN_CAP");
  const s = LoopHealth.state();
  assert.equal(s.run, 8);
  assert.equal(s.faults, 8);
  assert.equal(s.stopped, true);
  assert.match(errors.at(-1).msg, /CAP REACHED/);
});

test("a clean frame pays the run back so a later fault streak starts fresh", () => {
  const { LoopHealth } = load();
  for (let i = 0; i < 5; i++) assert.equal(LoopHealth.fault(new Error("transient")), true);
  assert.equal(LoopHealth.state().run, 5);
  LoopHealth.clean();
  assert.equal(LoopHealth.state().run, 0, "clean() zeroes the consecutive-fault run");
  assert.equal(LoopHealth.state().frames, 1);
  assert.equal(LoopHealth.state().faults, 5, "total still counts until quiet expiry");
  // A full new run of 7 must still survive after recovery.
  for (let i = 1; i <= 7; i++) {
    assert.equal(LoopHealth.fault(new Error(`again${i}`)), true, `post-clean fault ${i}`);
  }
  assert.equal(LoopHealth.state().stopped, false);
  assert.equal(LoopHealth.fault(new Error("again8")), false);
  assert.equal(LoopHealth.state().stopped, true);
});

test("TOTAL_CAP: alternating clean/fault still stops at 240 total faults", () => {
  // A run counter that any clean frame resets can never stop a fault that
  // alternates clean/throw — TOTAL_CAP is that absolute ceiling.
  const { LoopHealth } = load();
  for (let i = 1; i <= 239; i++) {
    assert.equal(LoopHealth.fault(new Error(`t${i}`)), true, `total fault ${i} must survive`);
    LoopHealth.clean(); // pay the run back every time so RUN_CAP never fires
  }
  assert.equal(LoopHealth.state().faults, 239);
  assert.equal(LoopHealth.state().run, 0);
  assert.equal(LoopHealth.state().stopped, false);
  assert.equal(LoopHealth.fault(new Error("t240")), false, "240th total fault hits TOTAL_CAP");
  assert.equal(LoopHealth.state().faults, 240);
  assert.equal(LoopHealth.state().stopped, true);
});

test("stale-fault expiry: a quiet stretch longer than QUIET_RESET_MS forgets the tally", () => {
  const { LoopHealth, clock } = load({ t: 1000 });
  for (let i = 0; i < 10; i++) {
    assert.equal(LoopHealth.fault(new Error("heal")), true);
    LoopHealth.clean(); // immediate clean — lastCleanAt ≈ lastFaultAt, total stays
  }
  assert.equal(LoopHealth.state().faults, 10, "immediate cleans do not expire the tally");

  clock.t = 1000 + 4000 + 1; // > QUIET_RESET_MS after the last fault
  LoopHealth.clean();
  assert.equal(LoopHealth.state().faults, 0, "quiet stretch resets total so a long PWA session cannot accumulate to TOTAL_CAP");
  assert.equal(LoopHealth.state().stopped, false);

  // After expiry, a fresh TOTAL_CAP budget is available again.
  for (let i = 1; i <= 5; i++) {
    assert.equal(LoopHealth.fault(new Error(`post${i}`)), true);
    LoopHealth.clean();
  }
  assert.equal(LoopHealth.state().faults, 5);
});

test("a stopped loop does not expire its tally on a later quiet clean", () => {
  const { LoopHealth, clock } = load({ t: 0 });
  for (let i = 0; i < 8; i++) LoopHealth.fault(new Error("fatal"));
  assert.equal(LoopHealth.state().stopped, true);
  const faultsAtStop = LoopHealth.state().faults;
  clock.t = 10_000;
  LoopHealth.clean();
  assert.equal(LoopHealth.state().faults, faultsAtStop, "stopped stays stopped; quiet reset is gated on !stopped");
  assert.equal(LoopHealth.state().stopped, true);
});

// ── #3510 stall watchdog ────────────────────────────────────────────────────
/** LoopHealth with the browser surfaces the watchdog acts through. */
function loadStall(opts = {}) {
  const {
    webdriver = false, search = "", reloadsSpent = null, ua = "Mozilla/5.0",
    softwareGL = false, swRaceShed = true, handoffCover = false, introBudgetLeft = 0,
    loadingPhase = "", envProbeOff = false, perChunkOff = false,
  } = opts;
  const clock = { t: opts.t0 || 0 }, calls = { tier: [], reload: 0 }, ls = new Map(Object.entries(opts.seed || {})), ss = new Map();
  if (reloadsSpent != null) ss.set("apex26.stallReloads", String(reloadsSpent));
  if (envProbeOff) ls.set("apex26.envProbeOff", "1");
  if (perChunkOff) ls.set("apex26.perChunkOff", "1");
  const store = (m) => (makeStorage(m));
  const listeners = {};
  const cover = { hidden: true };
  const carsetup = { hidden: true };
  const doc = {
    visibilityState: "visible",
    addEventListener: (n, f) => { listeners[n] = f; },
    // A real Document method: called unbound (`const g = document.getElementById; g(id)`) it
    // throws "Illegal invocation", so the stub does too — an arrow let the unbound call pass.
    getElementById(id) {
      if (this !== doc) throw new TypeError("Illegal invocation");
      return id === "loading" ? cover : id === "carsetup" ? carsetup : null;
    },
  };
  const ctx = {
    performance: { now: () => clock.t }, Date: { now: () => clock.t }, Math, console,
    navigator: { webdriver, userAgent: ua }, document: doc, location: { search, reload: () => { calls.reload++; } },
    localStorage: store(ls), sessionStorage: store(ss),
    PerfGov: { forceLow: () => calls.tier.push(4), softwareRaster: () => softwareGL },
    PostCommon: { softwareRaceShed: (gl, nav, knob) => gl && !(knob === "0") && (knob === "1" || (nav && !nav.webdriver && !/apex-game-vm/.test(nav.userAgent || ""))) },
    G: { state: "menu" },
    RaceEntryProfile: {
      stallHandoffCover: () => opts.handoffCover === true,
      introBudgetLeft: () => introBudgetLeft,
    },
    loadingScreen: { phase: () => loadingPhase },
  };
  if (swRaceShed === false) ctx.PostCommon.softwareRaceShed = () => false;
  vm.createContext(ctx);
  seedLog(ctx);
  vm.runInContext(SRC.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/perf/loop-health.js") });
  const frames = (n, ms) => { for (let i = 0; i < n; i++) { clock.t += ms; ctx.LoopHealth.clean(); } };
  const hide = (hidden) => { doc.visibilityState = hidden ? "hidden" : "visible"; listeners.visibilitychange && listeners.visibilitychange(); };
  return { LoopHealth: ctx.LoopHealth, frames, hide, calls, ls, ss, cover, carsetup, ctx };
}

test("stall: a glacial loop sheds at SHED_RUN, then reloads once to the menu notice", () => {
  const h = loadStall();
  h.frames(1, 16);
  h.frames(3, 2500);
  assert.deepEqual(h.calls.tier, [], "three slow frames: a build hitch, not a stall");
  h.frames(1, 2500);
  assert.deepEqual(h.calls.tier, [4], "fourth consecutive >1 s frame sheds to the lowest rung");
  assert.equal(h.ls.get("apex26.envProbeOff"), undefined, "the shed is session-only: nothing persists yet");
  assert.equal(h.LoopHealth.state().stall.act, "shed");
  h.frames(5, 2500);
  assert.equal(h.calls.reload, 0);
  h.frames(1, 2500);
  assert.equal(h.calls.reload, 1, "still glacial at RELOAD_RUN: reload");
  assert.equal(h.ss.get("apex26.stallReloads"), "1");
  assert.equal(h.ss.get("apex26.ctxLostNotice"), "1", "the menu explains the reset");
  assert.equal(h.ls.get("apex26.envProbeOff"), "1", "the reload latches the lighter renderer for the next boot");
  assert.equal(h.ls.get("apex26.perChunkOff"), "1");
  h.frames(20, 2500);
  assert.equal(h.calls.reload, 1, "one reload per run");
});

test("stall: with the reload budget spent it only records", () => {
  const h = loadStall({ reloadsSpent: 1 });
  h.frames(12, 3000);
  assert.equal(h.calls.reload, 0);
  assert.equal(h.LoopHealth.state().stall.act, "budget");
  assert.equal(h.LoopHealth.state().stall.slowFrames, 11, "the first frame has no gap to judge");
});

test("stall: healthy, hitchy, hidden and suspended loops never act", () => {
  const h = loadStall();
  h.frames(600, 16);
  for (let i = 0; i < 20; i++) { h.frames(3, 1500); h.frames(1, 16); }   // repeated 3-frame hitches
  h.hide(true); h.frames(10, 5000); h.hide(false);                        // hidden tab
  h.frames(1, 16); h.frames(3, 1200);
  h.frames(1, 120000); h.frames(1, 1200);                                  // laptop sleep breaks the run
  assert.deepEqual(h.calls.tier, []);
  assert.equal(h.calls.reload, 0);
  assert.equal(h.LoopHealth.state().stall.act, "");
});

test("stall: off under automation unless ?stallwatch=1 forces it", () => {
  const off = loadStall({ webdriver: true });
  off.frames(20, 3000);
  assert.deepEqual(off.calls.tier, []);
  assert.equal(off.LoopHealth.state().stall.watching, false);
  const on = loadStall({ webdriver: true, search: "?stallwatch=1" });
  on.frames(5, 3000);
  assert.deepEqual(on.calls.tier, [4]);
});

test("stall: ?stallwatch=0 turns it off for a probe browser that is not flagged as automation", () => {
  const off = loadStall({ search: "?stallwatch=0" });
  off.frames(20, 3000);
  assert.deepEqual(off.calls.tier, []);
  assert.equal(off.calls.reload, 0);
  assert.equal(off.LoopHealth.state().stall.watching, false);
  const forced = loadStall({ search: "?stallwatch=1&stallwatch=0" });
  forced.frames(5, 3000);
  assert.deepEqual(forced.calls.tier, [4], "an explicit force-on still wins");
});

test("stallWatch(null) removes the key so watching() returns to the auto default (#12620 Q2)", () => {
  const h = loadStall();
  assert.equal(h.LoopHealth.stallWatch(), true);
  assert.equal(h.LoopHealth.stallWatch(false), false);
  assert.equal(h.ls.get("apex26.stallWatch"), "0");
  assert.equal(h.LoopHealth.stallWatch(null), true, "auto default on a normal browser");
  assert.equal(h.ls.has("apex26.stallWatch"), false, "null removes the key, not a 0");
  assert.equal(h.LoopHealth.state().stall.watching, true);
});

test("stallWatch(false) persists an explicit OFF choice through a fresh module load", () => {
  const h = loadStall();
  assert.equal(h.LoopHealth.stallWatch(), true);
  assert.equal(h.LoopHealth.stallWatch(false), false);
  assert.equal(h.ls.get("apex26.stallWatch"), "0");
  vm.runInContext(SRC.replace(/^const\b/gm, "var"), h.ctx, { filename: absSrc("js/perf/loop-health.js") });
  assert.equal(h.ctx.LoopHealth.stallWatch(), false, "OFF survives reconstruction on a normal browser");
  assert.equal(h.ctx.LoopHealth.stallWatch(true), true);
  assert.equal(h.ls.get("apex26.stallWatch"), "1");
});

test("stall: under the loading cover the shed waits and the reload needs a 30-frame run", () => {
  const h = loadStall();
  h.cover.hidden = false;
  h.frames(1, 16);
  h.frames(12, 1500);   // a slow but working race entry
  assert.deepEqual(h.calls.tier, [], "no shed while the cover is up");
  assert.equal(h.calls.reload, 0);
  assert.equal(h.ls.get("apex26.envProbeOff"), undefined, "a slow load persists nothing");
  h.frames(18, 1500);   // the cover stuck over a glacial build
  assert.equal(h.calls.reload, 1, "30 glacial frames under the cover still recover");
});

test("stall: #carsetup (garage) uses the same relaxed cover as #loading", () => {
  const h = loadStall();
  h.carsetup.hidden = false;
  h.frames(1, 16);
  h.frames(12, 1500);
  assert.deepEqual(h.calls.tier, [], "no shed while the garage sheet is up");
  assert.equal(h.calls.reload, 0);
  h.frames(18, 1500);
  assert.equal(h.calls.reload, 1, "30 glacial frames during garage still recover once, not at 10");
});

test("stall: #race-settings (PREPARING…) uses the same relaxed cover as #loading", () => {
  const raceSettings = { hidden: true };
  const clock = { t: 0 };
  const calls = { tier: [], reload: 0 };
  const ls = new Map();
  const ss = new Map();
  const store = (m) => (makeStorage(m));
  const listeners = {};
  const cover = { hidden: true };
  const doc = {
    visibilityState: "visible",
    addEventListener: (n, f) => { listeners[n] = f; },
    getElementById(id) {
      if (this !== doc) throw new TypeError("Illegal invocation");   // as a browser's Document does
      return id === "loading" ? cover : id === "carsetup" ? { hidden: true } : id === "race-settings" ? raceSettings : null;
    },
  };
  const ctx = {
    performance: { now: () => clock.t }, Date: { now: () => clock.t }, Math, console,
    navigator: { webdriver: false, userAgent: "Mozilla/5.0" }, document: doc, location: { search: "", reload: () => { calls.reload++; } },
    localStorage: store(ls), sessionStorage: store(ss),
    PerfGov: { forceLow: () => calls.tier.push(4) },
  };
  vm.createContext(ctx);
  seedLog(ctx);
  vm.runInContext(SRC.replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/perf/loop-health.js") });
  const frames = (n, ms) => { for (let i = 0; i < n; i++) { clock.t += ms; ctx.LoopHealth.clean(); } };
  raceSettings.hidden = false;
  frames(1, 16);
  frames(12, 1500);
  assert.deepEqual(calls.tier, [], "no shed while race settings shows PREPARING");
  assert.equal(calls.reload, 0, "reload needs 30 frames under cover, not 10");
  frames(18, 1500);
  assert.equal(calls.reload, 1, "30 glacial frames during race-settings prep still recover once");
});

test("stall: off in the node game VM (webdriver false, apex-game-vm UA)", () => {
  const h = loadStall({ ua: "Mozilla/5.0 Chrome/128.0 Safari/537.36 apex-game-vm" });
  h.frames(20, 3000);
  assert.deepEqual(h.calls.tier, []);
  assert.equal(h.LoopHealth.state().stall.watching, false);
});

test("stall: software raster skips reload with act budget-sw (race path)", () => {
  const h = loadStall({ softwareGL: true });
  h.frames(1, 16);
  h.frames(4, 2500);
  h.frames(6, 2500);
  assert.equal(h.calls.reload, 0);
  assert.equal(h.LoopHealth.state().stall.act, "budget-sw");
  assert.equal(h.ss.get("apex26.stallReloads"), undefined);
});

test("stall: menu path on software raster skips reload without swRaceShed knob", () => {
  const h = loadStall({ softwareGL: true, swRaceShed: false });
  assert.equal(h.ctx.G.state, "menu");
  h.frames(1, 16);
  h.frames(10, 2500);
  assert.equal(h.calls.reload, 0, "garage-close class: no cover, ten slow frames, no reload");
  assert.equal(h.LoopHealth.state().stall.act, "budget-sw");
  assert.equal(h.ss.get("apex26.ctxLostNotice"), undefined, "no ctx-lost notice latch without reload");
});

test("stall: hardware path still reloads once after the shed", () => {
  const h = loadStall({ softwareGL: false });
  h.frames(1, 16);
  h.frames(10, 2500);
  assert.equal(h.calls.reload, 1);
  assert.equal(h.LoopHealth.state().stall.act, "reload");
});

test("stall: count state uses the relaxed 30-frame reload budget", () => {
  const h = loadStall({ handoffCover: true });
  h.frames(1, 16);
  h.frames(29, 2500);
  assert.equal(h.calls.reload, 0, "twenty-nine glacial frames during countdown are not enough");
  h.frames(1, 2500);
  assert.equal(h.calls.reload, 1, "thirty glacial frames under handoff cover still recover once");
});

test("stall: lighter renderer already latched skips a second reload", () => {
  const h = loadStall({ envProbeOff: true, perChunkOff: true });
  h.frames(11, 2500);
  assert.equal(h.calls.reload, 0);
  assert.equal(h.LoopHealth.state().stall.act, "budget");
});

// #4994: at the cap nothing scheduled another frame, so the loop stayed dead for
// the life of the page — on an installed PWA that is a force-quit.
test("recover(): a stopped loop re-arms one window rAF and forgets the tally (#4994)", () => {
  let chained = 0;
  const { LoopHealth } = load({ t: 0 }, { XrBoot: { chainWindowRaf() { chained++; return true; } } });
  assert.equal(LoopHealth.recover(), false, "a live loop has nothing to recover");
  assert.equal(chained, 0, "and must not be handed a second rAF chain");
  for (let i = 0; i < 8; i++) LoopHealth.fault(new Error("boom"));
  assert.equal(LoopHealth.state().stopped, true);
  assert.equal(LoopHealth.recover(), true);
  assert.equal(chained, 1, "exactly one frame is scheduled");
  const s = LoopHealth.state();
  assert.deepEqual([s.stopped, s.run, s.faults, s.recoveries], [false, 0, 0, 1]);
  // The fault is still there: the cap is reached again and the loop stops again.
  for (let i = 1; i <= 7; i++) assert.equal(LoopHealth.fault(new Error("boom")), true, `fault ${i} after a recovery survives`);
  assert.equal(LoopHealth.fault(new Error("boom")), false);
  assert.equal(LoopHealth.state().stopped, true);
});

// #7598 (#7399 row 21): game.js reported the fatal fault through a page-lifetime tick._reported, so the fault
// that stopped the loop a second time, after recover(), was never reported.
test("reportFatal(): stall -> recover -> stall reports both fatal faults (#7598)", () => {
  const { LoopHealth } = load({ t: 0 }, { XrBoot: { chainWindowRaf: () => true } });
  for (let i = 0; i < 8; i++) LoopHealth.fault(new Error("boom"));
  assert.equal(LoopHealth.reportFatal(), true, "the first stop is reported");
  assert.equal(LoopHealth.reportFatal(), false, "once");
  assert.equal(LoopHealth.recover(), true);
  for (let i = 0; i < 8; i++) LoopHealth.fault(new Error("boom"));
  assert.equal(LoopHealth.state().stopped, true);
  assert.equal(LoopHealth.reportFatal(), true, "the stop after a recovery is reported too");
  assert.equal(LoopHealth.reportFatal(), false, "and again only once");
  const game = gameSource();
  assert.doesNotMatch(game, /tick\._reported/, "game.js no longer keeps its own page-lifetime latch");
  assert.match(game, /LoopHealth\.reportFatal\(\)\) window\.__apexReportError\("tick", e\)/);
});

test("recover(): stays stopped when no frame could be scheduled", () => {
  for (const XrBoot of [undefined, { chainWindowRaf: () => false }, { chainWindowRaf() { throw new Error("no rAF"); } }]) {
    const { LoopHealth } = load({ t: 0 }, XrBoot ? { XrBoot } : {});
    for (let i = 0; i < 8; i++) LoopHealth.fault(new Error("boom"));
    assert.equal(LoopHealth.recover(), false);
    assert.equal(LoopHealth.state().stopped, true, "a card that says the loop stopped must stay true");
  }
});

// #5899: THE WATCHDOG'S LATCH LAPSES. One stall on one bad load used to set envProbeOff / perChunkOff for good: only
// RESET or __apex.envProbe() cleared them. The reload now stamps apex26.stallLatch "<ms>:<strikes>" and the next boot
// after 3^strikes days clears both keys (a repeat stall re-latches for longer). A context-loss latch has no stamp.
const DAY = 864e5;
const glacial = (h) => { h.frames(1, 16); h.frames(10, 2500); };
test("stall latch: the reload stamps its latch with the time and a first strike", () => {
  const h = loadStall({ t0: 5 * DAY });
  glacial(h);
  assert.equal(h.calls.reload, 1);
  assert.equal(h.ls.get("apex26.envProbeOff"), "1");
  const [at, n] = h.ls.get("apex26.stallLatch").split(":").map(Number);
  assert.ok(at > 5 * DAY && at < 6 * DAY, "stamped with the reload time");
  assert.equal(n, 1, "first strike");
});
test("stall latch: a boot inside 3 days keeps it, a boot after clears both keys", () => {
  const latched = { "apex26.envProbeOff": "1", "apex26.perChunkOff": "1", "apex26.stallLatch": `${DAY}:1` };
  const inside = loadStall({ t0: DAY + 3 * DAY - 1, seed: latched });
  assert.equal(inside.ls.get("apex26.envProbeOff"), "1", "still inside the first strike's window");
  assert.equal(inside.ls.get("apex26.perChunkOff"), "1");
  const after = loadStall({ t0: DAY + 3 * DAY + 1, seed: latched });
  assert.equal(after.ls.has("apex26.envProbeOff"), false, "one bad load is not a downgrade for good");
  assert.equal(after.ls.has("apex26.perChunkOff"), false);
  assert.equal(after.ls.get("apex26.stallLatch"), "0:1", "lapsed, the strike count remembered");
});
test("stall latch: a repeat stall after a lapse counts a second strike and holds 9 days", () => {
  const h = loadStall({ t0: 10 * DAY, seed: { "apex26.stallLatch": "0:1" } });
  glacial(h);
  assert.equal(h.calls.reload, 1);
  const stamp = h.ls.get("apex26.stallLatch");
  assert.equal(stamp.split(":")[1], "2");
  const at = Number(stamp.split(":")[0]);
  const seed = { "apex26.envProbeOff": "1", "apex26.perChunkOff": "1", "apex26.stallLatch": stamp };
  assert.equal(loadStall({ t0: at + 8 * DAY, seed }).ls.get("apex26.envProbeOff"), "1", "a second strike outlasts 3 days");
  assert.equal(loadStall({ t0: at + 9 * DAY + 1, seed }).ls.has("apex26.envProbeOff"), false, "and lapses after 9");
});
test("stall latch: a context-loss latch (no stamp) and a lapsed stamp are never cleared", () => {
  const loss = { "apex26.envProbeOff": "1", "apex26.perChunkOff": "1" };
  const h = loadStall({ t0: 400 * DAY, seed: loss });
  assert.equal(h.ls.get("apex26.envProbeOff"), "1", "a device that lost its context keeps the lighter renderer");
  assert.equal(h.ls.get("apex26.perChunkOff"), "1");
  const later = loadStall({ t0: 400 * DAY, seed: { ...loss, "apex26.stallLatch": "0:1" } });
  assert.equal(later.ls.get("apex26.envProbeOff"), "1", "a loss latch written after a lapse is not the watchdog's to clear");
});

// #9288 m2 (#6454 row 3): LoopHealth.gfxLatch is the one owner of the two lighter-renderer keys. The key names are
// stored on players' devices and read by RESET RENDERER (renderer-picker.js): they must never change.
test("gfxLatch: held/hold/release read and write the unchanged apex26.* keys; raw storage errors reach the caller", () => {
  const ls = new Map();
  const localStorage = makeStorage(ls);
  const { LoopHealth } = load({ t: 0 }, { localStorage });
  const L = LoopHealth.gfxLatch;
  assert.deepEqual({ ...L.keys }, { envProbeOff: "apex26.envProbeOff", perChunkOff: "apex26.perChunkOff" });
  assert.ok(Object.isFrozen(L) && Object.isFrozen(L.keys), "the owner and its key table are frozen");
  assert.equal(L.held("envProbeOff"), false);
  L.hold("envProbeOff");
  assert.equal(ls.get("apex26.envProbeOff"), "1", "hold writes \"1\" under the shipped key");
  assert.equal(L.held("envProbeOff"), true);
  assert.equal(L.held("perChunkOff"), false, "the two latches are independent");
  ls.set("apex26.perChunkOff", "true");
  assert.equal(L.held("perChunkOff"), false, "only the exact \"1\" the writers store counts as held");
  L.hold("perChunkOff");
  L.release("envProbeOff");
  assert.equal(ls.has("apex26.envProbeOff"), false, "release removes the key, not a \"0\"");
  assert.equal(L.held("perChunkOff"), true);
  assert.throws(() => L.held("stallLatch"), /unknown latch stallLatch/, "a typo is loud, never a read of apex26.undefined");
  // Callers keep their own try (webglcontextlost, the slider): the owner must not swallow a blocked store.
  const blocked = load({ t: 0 }, { localStorage: { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("QuotaExceeded"); }, removeItem() { throw new Error("SecurityError"); } } }).LoopHealth.gfxLatch;
  assert.throws(() => blocked.hold("envProbeOff"), /QuotaExceeded/);
  assert.throws(() => blocked.held("perChunkOff"), /SecurityError/);
  assert.throws(() => blocked.release("perChunkOff"), /SecurityError/);
});

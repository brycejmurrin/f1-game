// #7520 M1: THE SERVICE-WORKER UPDATE MACHINE, PINNED. One scripted N -> N+1
// run drives the REAL shell version guard (index.html) and the REAL UpdateCheck
// (js/ui/update-check.js) against a fake ServiceWorkerContainer with browser
// semantics (tests/unit/fixtures/fake-sw-container.mjs), and records which
// worker serves each request and when the new worker's install starts. The
// record is a golden: an order change fails here until the golden is rewritten
// on purpose (APEX_SW_GOLDEN=write), in the same diff that changes the order.
// "same-bytes" is the ordinary deploy (pages.yml never stamps sw.js); "changed-
// bytes" is a deploy that edited sw.js. #7492 phases 2b and 3 changed its install row (#7918 m7).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { createSwWorld } from "./fixtures/fake-sw-container.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";

const read = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const INDEX = read("index.html");
const UPDATE_CHECK = read("js/ui/update-check.js");
const GOLDEN_URL = new URL("../data/sw-update-machine.golden.json", import.meta.url);
const GUARD = /<script>(\/\/ ── SHELL VERSION GUARD[\s\S]*?)<\/script>/.exec(INDEX)[1];
const flush = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
const N = 2100;

// One page load: the navigation is served by the registration's active worker
// (a ?b= bust or no worker reads the network shell), then the guard runs.
async function loadPage(world, session, search) {
  world.container.controller = (world.registration && world.registration.active) || null;
  const by = world.serve("navigate /" + search);
  const shell = !by || /[?&]b=/.test(search) ? world.server.build : by.build;
  const replaced = [];
  const ctx = vm.createContext({
    URL, URLSearchParams, Promise, Date, AbortController,
    document: { readyState: "complete", hidden: false, querySelector: (s) => (s.includes("apex-build") ? { content: String(shell) } : null) },
    location: { search, pathname: "/", hash: "", replace: (u) => replaced.push(u) },
    history: { state: null, replaceState() {} },
    navigator: { serviceWorker: world.container },
    sessionStorage: session,
    fetch: (u) => {
      world.serve("fetch " + String(u).replace(/\?.*$/, ""));
      return Promise.resolve({ ok: true, json: async () => ({ build: world.server.build }) });
    },
    // The guard registers at window load + an idle slice (1200 ms where
    // requestIdleCallback is absent); run that slice at once, keep the rest real.
    setTimeout: (f, ms, ...a) => (ms === 1200 ? (queueMicrotask(() => f(...a)), 0) : setTimeout(f, ms, ...a)),
    clearTimeout, setInterval: () => 0, clearInterval() {},
  });
  ctx.window = ctx;
  ctx.addEventListener = () => {};
  vm.runInContext(GUARD, ctx, { filename: absSrc("index.html") });
  await flush();
  world.events.push(`page shell ${shell}` + (replaced.length ? `; guard reloads to ${replaced[0]}` : ""));
  return { ctx, shell, replaced };
}

function updateCheck(world, page) {
  vm.runInContext(UPDATE_CHECK + ";globalThis.UpdateCheck = UpdateCheck;", page.ctx, { filename: absSrc("js/ui/update-check.js") });
  const chip = { hidden: true, textContent: "", setAttribute() {} };
  return page.ctx.UpdateCheck.create({ booted: page.shell, guardOk: () => true, chip: () => chip, location: page.ctx.location, fetch: page.ctx.fetch });
}

async function run(changedBytes) {
  const world = createSwWorld();
  const session = new Map();
  const sessionStorage = makeStorage(session);
  world.deploy(N, "sw-source-1");
  await loadPage(world, sessionStorage, "");                 // first visit: install N
  let page = await loadPage(world, sessionStorage, "");     // a later launch, controlled by N
  world.deploy(N + 1, changedBytes ? "sw-source-2" : "sw-source-1");
  const uc = updateCheck(world, page);
  world.events.push("update check finds " + (await uc.check(true) ? "a newer build" : "nothing"));
  await flush();
  world.serve("lazy load");
  assert.equal(await uc.apply(), true, "the chip reload goes");
  uc.stop();
  assert.deepEqual(page.replaced, ["/?b=" + (N + 1)]);
  await loadPage(world, sessionStorage, "?b=" + (N + 1));
  world.serve("lazy load");
  return world.events;
}

// #13998 m2: the same N -> N+1 path when the new worker's install fails or is still running.
// `fault` arms the fake before the update check registers sw.js?v=<N+1>.
async function runFault(fault) {
  const world = createSwWorld();
  const sessionStorage = makeStorage(new Map());
  world.deploy(N, "sw-source-1");
  await loadPage(world, sessionStorage, "");
  const page = await loadPage(world, sessionStorage, "");
  world.deploy(N + 1, "sw-source-2");
  if (fault === "fail") world.failInstall(); else world.holdInstall();
  const uc = updateCheck(world, page);
  world.events.push("update check finds " + (await uc.check(true) ? "a newer build" : "nothing"));
  await flush();
  world.serve("lazy load");
  assert.equal(await uc.apply(), true, "the chip reload goes");
  uc.stop();
  await loadPage(world, sessionStorage, "?b=" + (N + 1));
  world.serve("lazy load");
  return world;
}

test("the N -> N+1 update machine matches its golden (#7520 M1)", async () => {
  const got = { "same-bytes": await run(false), "changed-bytes": await run(true) };
  if (process.env.APEX_SW_GOLDEN === "write") fs.writeFileSync(GOLDEN_URL, JSON.stringify(got, null, 2) + "\n");
  const want = JSON.parse(fs.readFileSync(GOLDEN_URL, "utf8"));
  assert.deepEqual(got, want, "the update order changed: rewrite the golden with APEX_SW_GOLDEN=write only if that is intended");
});

// #7918 m7 (#7492 D1 A): the check that finds N+1 registers sw.js?v=<N+1>, a new script URL, so
// the new worker installs BEFORE the chip tap even when sw.js is byte-identical (the old update()
// nudge installed nothing), and the chip reload then finds it already in charge.
test("an unchanged sw.js installs the new build when the chip is ready, not after the reload (#7918 m7)", async () => {
  for (const changed of [false, true]) {
    const ev = await run(changed);
    const at = (e) => ev.indexOf(e);
    const install = at(`register sw.js?v=${N + 1}: install starts W2(sw.js?v=${N + 1})`);
    const found = at("update check finds a newer build");
    const reload = at(`navigate /?b=${N + 1} served by W2(sw.js?v=${N + 1})`);
    assert.ok(install > 0 && found > install && reload > found, JSON.stringify(ev, null, 1));
    assert.ok(!ev.some((e) => e.startsWith("update sw.js")), "no update() on the old URL");
    assert.equal(ev.at(-1), `lazy load served by W2(sw.js?v=${N + 1})`);
  }
});

// #9136 M1: the boot guard's version.json read is bounded. An answer that lands past its
// 3.5 s deadline (here: a race already running) never reloads and never reports guardOk,
// so UpdateCheck's failed-read backoff offers the chip instead; an answer in time still
// reloads once per build (apex26.shellReloadedTo).
function guardPage({ answer, timers, reads = [], navigator = {}, abort = AbortController }) {
  const replaced = [];
  const session = new Map();
  const ctx = vm.createContext({
    URL, URLSearchParams, Promise, Date, AbortController: abort,
    document: { readyState: "complete", querySelector: (s) => (s.includes("apex-build") ? { content: String(N) } : null) },
    location: { search: "", pathname: "/", hash: "", replace: (u) => replaced.push(u) },
    history: { state: null, replaceState() {} },
    navigator,
    sessionStorage: makeStorage(session),
    fetch: (url, init) => { reads.push({ url, init }); return answer.promise; },   // ignores the abort signal: the deadline must hold anyway
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; },
    setInterval: () => 0, clearInterval() {},
  });
  ctx.window = ctx;
  vm.runInContext(GUARD, ctx, { filename: absSrc("index.html") });
  return { ctx, replaced, session };
}
const deferredAnswer = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const newer = { ok: true, json: async () => ({ build: N + 1 }) };

test("a version.json answer past the guard's deadline does not reload a race in progress (#9136 M1)", async () => {
  const answer = deferredAnswer(), timers = [];
  const page = guardPage({ answer, timers });
  const deadline = timers.find((t) => t.ms === 3500);
  assert.ok(deadline, "the guard arms a 3.5 s deadline on its read");
  deadline.f();                        // the read stalls past 3.5 s; the player is racing by now
  answer.resolve(newer);
  await flush();
  assert.deepEqual(page.replaced, [], "no location.replace mid-race");
  assert.equal(page.ctx.__apexGuardOk, undefined, "guardOk unset: UpdateCheck's backoff re-reads and offers the chip");
  // The chip path: a race-state UpdateCheck finds the build ready but keeps the chip hidden until the menus.
  vm.runInContext(UPDATE_CHECK + ";globalThis.UpdateCheck = UpdateCheck;", page.ctx, { filename: absSrc("js/ui/update-check.js") });
  const chip = { hidden: true, textContent: "", setAttribute() {} };
  let state = "race";
  const uc = page.ctx.UpdateCheck.create({ booted: N, state: () => state, chip: () => chip, fetch: async () => newer });
  assert.equal(await uc.check(true), true, "the newer build is marked ready");
  assert.equal(chip.hidden, true, "no chip mid-race");
  state = "menu"; uc.render();
  assert.equal(chip.hidden, false, "the chip offers it in the menus");
  uc.stop();
});

// #14975 B5: the guard's read must bypass the HTTP cache (GitHub Pages serves version.json with a
// max-age, so a cached answer hides the new build) and carry the signal its deadline aborts.
test("the guard reads version.json no-store, with a signal its deadline aborts (#14975 B5)", () => {
  const reads = [], timers = [];
  guardPage({ answer: deferredAnswer(), timers, reads });
  assert.equal(reads.length, 1);
  assert.equal(reads[0].url.split("?_=")[0], "version.json");
  assert.equal(reads[0].init.cache, "no-store");
  assert.equal(reads[0].init.signal.aborted, false);
  timers.find((t) => t.ms === 3500).f();
  assert.equal(reads[0].init.signal.aborted, true, "the deadline cancels the stalled request");
  // A browser without AbortController still bypasses the cache.
  const old = [];
  guardPage({ answer: deferredAnswer(), timers: [], reads: old, abort: undefined });
  assert.equal(old[0].init.cache, "no-store");
});

test("an answer in time still reloads once per build before the menu (#9136 M1)", async () => {
  const answer = deferredAnswer(), timers = [];
  const page = guardPage({ answer, timers });
  answer.resolve(newer);
  await flush();
  assert.deepEqual(page.replaced, ["/?b=" + (N + 1)]);
  assert.equal(page.session.get("apex26.shellReloadedTo"), String(N + 1));
  assert.equal(timers.find((t) => t.ms === 3500).cleared, true, "the settled read clears its deadline");
});

// #10318 M1: a newer live build the guard does NOT reload into (its one-shot key says this build
// was already tried, so the reload was declined) leaves __apexGuardOk unset. UpdateCheck then reads
// version.json again on its failed-read backoff at the next foreground, not 10 minutes later.
test("a declined guard reload leaves guardOk unset and the next foreground check inside the backoff (#10318 M1)", async () => {
  const answer = deferredAnswer(), timers = [];
  const page = guardPage({ answer, timers });
  page.session.set("apex26.shellReloadedTo", String(N + 1));   // this build was already tried
  answer.resolve(newer);
  await flush();
  assert.deepEqual(page.replaced, [], "the reload is declined");
  assert.equal(page.ctx.__apexGuardOk, undefined, "guardOk is set only when the build matches");
  vm.runInContext(UPDATE_CHECK + ";globalThis.UpdateCheck = UpdateCheck;", page.ctx, { filename: absSrc("js/ui/update-check.js") });
  let t = 1_000_000, reads = 0;
  const chip = { hidden: true, textContent: "", setAttribute() {} };
  const uc = page.ctx.UpdateCheck.create({ booted: N, now: () => t, state: () => "menu", chip: () => chip, register: async () => {},
    fetch: async () => { reads++; return newer; } });
  t += 31 * 1000;   // the next foreground, past FAIL_BACKOFF_MS (30 s), far inside THROTTLE_MS (10 min)
  assert.equal(await uc.check(), true, "the foreground check re-reads and finds the newer build");
  assert.equal(reads, 1);
  uc.stop();
});

test("a matching build still reports guardOk, so the throttle starts at boot (#4925)", async () => {
  const answer = deferredAnswer(), timers = [];
  const page = guardPage({ answer, timers });
  answer.resolve({ ok: true, json: async () => ({ build: N }) });
  await flush();
  assert.equal(page.ctx.__apexGuardOk, 1);
});

// #14975 B6: the guard registers sw.js an idle slice after load, so on a stale shell UpdateCheck's
// nudge to N+1 can land first. The guard must go through UpdateCheck.registerWorker, which never
// goes below that build (#13068); a plain register of its own N would put the old worker back.
test("the guard's deferred registration never goes below a build UpdateCheck registered (#14975 B6)", async () => {
  for (const nudged of [true, false]) {
    const world = createSwWorld(), timers = [];
    world.deploy(N + 1, "sw-source-1");
    const page = guardPage({ answer: deferredAnswer(), timers, navigator: { serviceWorker: world.container } });
    page.ctx.fetch = async () => newer;   // the guard's own read stays pending; UpdateCheck's answers
    const uc = updateCheck(world, { ctx: page.ctx, shell: N });
    if (nudged) assert.equal(await uc.check(true), true, "the nudge finds N+1 first");
    const idle = timers.find((t) => t.ms === 1200);
    assert.ok(idle, "the guard's registration waits for the idle slice");
    const from = world.events.length;
    idle.f();
    await flush();
    uc.stop();
    assert.deepEqual(world.events.slice(from).filter((e) => e.startsWith("register ")), [nudged
      ? `register sw.js?v=${N + 1}: same url, no job`
      : `register sw.js?v=${N}: install starts W1(sw.js?v=${N})`]);
    assert.equal(world.registration.active.scriptURL, `https://apex.test/sw.js?v=${nudged ? N + 1 : N}`);
  }
});

// #13998 m2: a failed install leaves the old worker in charge, and the reloaded N+1 page's own
// registration of sw.js?v=<N+1> installs it again rather than staying pinned to the failure.
test("a failed N+1 install keeps W1 and the reloaded page retries the install (#13998)", async () => {
  const world = await runFault("fail");
  const ev = world.events, at = (e) => ev.indexOf(e);
  const W1 = `W1(sw.js?v=${N})`, W2 = `W2(sw.js?v=${N + 1})`, W3 = `W3(sw.js?v=${N + 1})`;
  const failed = at(`install fails ${W2}; ${W1} keeps the page`);
  assert.ok(failed > 0, JSON.stringify(ev, null, 1));
  assert.ok(!ev.includes(`activated ${W2}; claims the page`), "the failed worker never activates");
  assert.ok(at(`lazy load served by ${W1}`) > failed, "the open page stays on W1 after the failure");
  const retry = at(`register sw.js?v=${N + 1}: install starts ${W3}`);
  assert.ok(retry > at(`navigate /?b=${N + 1} served by ${W1}`), "the reloaded page registers N+1 again");
  assert.equal(ev.at(-1), `lazy load served by ${W3}`);
  assert.equal(world.registration.active.state, "activated");
});

// #13998 m2: an install still running when the chip reloads is joined, not restarted: the
// reloaded page's register(sw.js?v=<N+1>) is a same-URL no-op, W1 keeps serving until the
// held install settles, and then W2 claims the page.
test("a held N+1 install is joined by the reloaded page and claims it when it settles (#13998)", async () => {
  const world = await runFault("hold");
  const ev = world.events;
  const W1 = `W1(sw.js?v=${N})`, W2 = `W2(sw.js?v=${N + 1})`;
  assert.ok(ev.includes(`install held ${W2}`), JSON.stringify(ev, null, 1));
  assert.equal(ev.filter((e) => e.includes("install starts")).length, 2, "no second N+1 install while one is running");
  assert.ok(ev.includes(`register sw.js?v=${N + 1}: same url, no job`));
  assert.equal(world.registration.installing.state, "installing");
  assert.equal(ev.at(-1), `lazy load served by ${W1}`, "W1 serves until the install settles");
  world.releaseInstall();
  await flush();
  assert.equal(world.serve("after release"), world.registration.active);
  assert.equal(ev.at(-1), `after release served by ${W2}`);
  assert.equal(world.registration.installing, null);
});

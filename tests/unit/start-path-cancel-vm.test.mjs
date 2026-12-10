/* start-path-cancel-vm.test.mjs — a start cancelled mid-load leaves no trace (#10320 M1, M2).
 *
 * Boots the REAL game.js in the Node VM harness (tools/lib/game-vm.cjs).
 * M1: a career start whose LAZY_CAREER load (ensureCareerBody) is still pending
 * when the player quits must, once that load succeeds, drop out: no
 * Scopes.enter("race") over the title and no quitToMenu() (Scopes.exit "quit")
 * from the stale body. The load is held by wrapping LazyBundles.create as it
 * evaluates (opts.onEval), before game.js captures ensureCareerBody.
 * M2: a pause-menu RESTART that is cancelled into the menu leaves G.frozen false.
 *
 * Run: node --test tests/unit/start-path-cancel-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

function holdCareerLoad(rel, ctx) {
  // Career is frozen: rebind the global to a copy whose inCareer() a test can force.
  if (rel === "js/career/career.js") vm.runInContext(`globalThis.__forceCareer = false;
    Career = Object.assign({}, Career, { __i: Career.inCareer, inCareer() { return __forceCareer || Career.__i.apply(this, arguments); } })`, ctx, { filename: "start-path-cancel:career" });
  // Scopes is frozen too: a copy that logs enter/exit while __scopeLog is an array.
  if (rel === "js/core/scopes.js") vm.runInContext(`globalThis.__scopeLog = null;
    Scopes = Object.assign({}, Scopes, { __e: Scopes.enter, __x: Scopes.exit,
      enter(n, o) { if (__scopeLog) __scopeLog.push("enter:" + n + ":" + (o && o.why)); return Scopes.__e.apply(this, arguments); },
      exit(n, o) { if (__scopeLog) __scopeLog.push("exit:" + n + ":" + (o && o.why)); return Scopes.__x.apply(this, arguments); } })`, ctx, { filename: "start-path-cancel:scopes" });
  if (rel !== "js/core/lazy-bundles.js") return;
  vm.runInContext(`globalThis.__careerHold = null;
    LazyBundles = Object.assign({}, LazyBundles, { __c: LazyBundles.create, create(deps) {
      const lb = LazyBundles.__c(deps), real = lb.ensureCareerBody;
      lb.ensureCareerBody = function () { return __careerHold ? __careerHold.p : real.apply(this, arguments); };
      return lb; } })`, ctx, { filename: "start-path-cancel:hold" });
}

let g = null;
before(async () => { g = await createGame({ track: "monza", onEval: holdCareerLoad }); });
after(() => { if (g) g.close(); });

test("M1: a quit while LAZY_CAREER loads drops the start: no race scope, no quit from the stale body", async () => {
  const { G, apex, ctx } = g;
  let asked = 0;
  const gate = vm.runInContext("__careerHold = {}; __careerHold.p = new Promise((r) => { __careerHold.r = r; }); __careerHold", ctx);
  const release = (v) => gate.r(v);
  const careerP = gate.p;
  gate.p = { then(a, b) { asked++; return careerP.then(a, b); } };   // thenable: counts the await at the LAZY_CAREER door
  vm.runInContext("__forceCareer = true", ctx);
  const log = vm.runInContext("__scopeLog = []", ctx);
  try {
    const p = G.startRace();
    for (let i = 0; i < 200 && !asked; i++) await new Promise((r) => setImmediate(r));
    assert.ok(asked > 0, "the start reached the LAZY_CAREER door");
    G.quitToMenu();
    log.length = 0;   // the player's own quit is not the stale body's
    release(true);
    await Promise.allSettled([p]);
    assert.deepEqual(Array.from(log).filter((e) => e.startsWith("enter:race") || e === "exit:race:quit"), [],
      "the stale start entered no race scope and quit nothing");
    assert.equal(apex.info().state, "menu");
  } finally {
    vm.runInContext("__careerHold = null; __forceCareer = false; __scopeLog = null", ctx);
  }
});

test("M2: a RESTART cancelled into the menu leaves the title unfrozen", async () => {
  const { G, sandbox, apex } = g;
  await G.startRace();
  assert.equal((await g.stepUntil(() => apex.info().state === "race", { maxSteps: 2000 })).ok, true);
  const orig = sandbox.DebrisWorld.ready;
  let release;
  sandbox.DebrisWorld.ready = () => new Promise((resolve) => { release = resolve; });
  try {
    sandbox.document.getElementById("pm-restart").onclick();
    await new Promise((r) => setImmediate(r));
    assert.equal(G.frozen, true, "the old race is frozen through the async restart");
    G.quitToMenu();
    if (release) release(true);
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    assert.equal(apex.info().state, "menu");
    assert.equal(G.frozen, false, "a restart that ends on the title must not leave it frozen");
  } finally { sandbox.DebrisWorld.ready = orig; }
});

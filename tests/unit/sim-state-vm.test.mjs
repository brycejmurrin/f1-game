/* sim-state-vm.test.mjs — the SimState registry (js/core/sim-state.js, #6860
 * phase 1) restores the simulation, checked on the real game in the Node VM.
 *
 * WHY. Replaying a seed was already byte-identical (determinism-replay-vm);
 * RESTORING was not. Practice rewind and checkpoint retry kept their own field
 * list, and three holes reached the deploy branch through it:
 *   - #6862 P1: a sample taken during an IncidentSim takeover re-set
 *     `_incidentOwned` after IncidentSim.reset() had cleared it, and the car
 *     froze for the rest of the session (owns() reads only the flag).
 *   - #6862 P2: the Damage record lives in a module WeakMap, so a rewind left
 *     the car damaged from a hit it had not had yet.
 *   - #6860 §2: the per-car AI controller objects (pass plan, look-ahead cache,
 *     body springs) and the AI pace profile were not captured, so a restored
 *     field diverged on the first step.
 * The P1/P2 tests drive the coach's own mark()/retry(), so they fail on a tree
 * without the registry. The guard fails on a car object field nobody classified.
 *
 * Run: node --test tests/unit/sim-state-vm.test.mjs   (~50 s: one shared boot, two per warmCarStep circuit)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => { g = await createGame({ track: "monza" }); await g.race("monza"); });
after(() => { if (g) g.close(); });

const run = (s) => g.apex.rollout({ seconds: s, input: { steer: 0.05, throttle: true } });
const glob = (name) => (name === "SimState" ? vm.runInContext("SimState", g.ctx)
  : name === "IncidentSim" ? vm.runInContext("IncidentSim", g.ctx) : vm.runInContext("Damage", g.ctx));   // literal snippets, never a source load

/** Every primitive field of every car, unrounded (the determinism-replay-vm digest). */
function fullSnap() {
  return g.G.cars.map((c, id) => {
    const o = { id };
    for (const k of Object.keys(c)) {
      const v = c[k];
      if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") o[k] = v;
    }
    return o;
  });
}
function firstDiff(a, b) {
  for (let c = 0; c < a.length; c++) for (const k of new Set([...Object.keys(a[c]), ...Object.keys(b[c])])) {
    if (!Object.is(a[c][k], b[c][k])) return `car ${a[c].code || c} .${k}: ${a[c][k]} vs ${b[c][k]}`;
  }
  return null;
}
function episode(fn) {
  g.apex.headless(true);
  g.apex.reset(0.02, 55, 0, 42);
  try { return fn(); } finally { g.apex.headless(false); }
}

test("restore at t=20 s, run 10 s: byte-identical to the first run, every field of all 22 cars (#6860 phase 1 Done-when)", () => {
  const SS = glob("SimState");
  episode(() => {
    run(20);
    const snap = SS.capture(g.G);
    const t0 = g.G.raceT;
    run(10);
    const a = fullSnap(), tA = g.G.raceT;
    assert.ok(SS.restore(snap, g.G), "restore must accept its own snapshot");
    assert.equal(g.G.raceT, t0, "the race clock must come back");
    run(10);
    const b = fullSnap();
    assert.equal(a.length, 22, "the pin needs the full 22-car field");
    assert.equal(g.G.raceT, tA, "the restored run must reach the same race time");
    assert.equal(firstDiff(a, b), null, "the run after restore differs from the run it replays");
    assert.ok(a.some((x) => x.isPlayer && x.paceF > 0), "the player never sampled the pace profile, so a missing pace part would go unseen");
  });
});

// #15005 R3-37: a capture copies the values and builds `fields` on its first read. eagerFields is the loop it replaced.
function eagerFields(c, cars) {
  const PRIM = (v) => v == null || ["number", "boolean", "string"].includes(typeof v);
  const fields = {}, refs = {};
  for (const k of Object.keys(c)) {
    const v = c[k];
    if (PRIM(v)) { if (!glob("SimState").RUNTIME.has(k)) fields[k] = v; }
    else if (cars.includes(v)) refs[k] = v;
  }
  return { fields, refs };
}
test("a capture read after the race has run on holds the old eager loop's keys, order and values (#15005 R3-37)", () => {
  const SS = glob("SimState");
  episode(() => {
    const taken = [];
    for (let i = 0; i < 40; i++) {
      run(0.5);
      const cars = g.G.cars;
      taken.push({ want: cars.map((c) => eagerFields(c, cars)), got: SS.capture(g.G).parts.cars });
    }
    run(5);
    assert.equal(typeof Object.getOwnPropertyDescriptor(taken[0].got[0], "fields").get, "function", "fields must be built on read, not in the capture");
    let refs = 0, checked = 0;
    for (const { want, got } of taken) want.forEach((w, i) => {
      for (const part of ["fields", "refs"]) {
        const a = Object.keys(w[part]), b = Object.keys(got[i][part]);
        assert.equal(b.join(), a.join(), `car ${i} ${part}: keys or their order changed`);
        for (const k of a) { checked++; if (!Object.is(w[part][k], got[i][part][k])) assert.fail(`car ${i} ${part}.${k}: ${got[i][part][k]}, was ${w[part][k]}`); }
      }
      refs += Object.keys(w.refs).length;
      assert.equal(got[i].fields, got[i].fields, "fields is built once, then kept");
    });
    assert.ok(checked > 40 * 22 * 200, `only ${checked} fields compared`);
    assert.ok(refs > 0, "no car held another car: the refs half went untested");
  });
});

test("the digest sees a missing part: restoring without the pace profile diverges", () => {
  const SS = glob("SimState");
  episode(() => {
    run(20);
    const snap = SS.capture(g.G);
    run(10);
    const a = fullSnap();
    delete snap.parts.pace;
    SS.restore(snap, g.G);
    run(10);
    assert.notEqual(firstDiff(a, fullSnap()), null, "dropping the pace part changed nothing: the Done-when digest would not catch an unregistered state");
  });
});

/** Practice on, a checkpoint set: the coach's own mark()/retry() path. */
function practice(fn) {
  return episode(() => {
    run(5);
    g.G.practice = true;
    try { return fn(g.G.coach); } finally { g.G.practice = false; g.G.coach.releasePracticeWorlds(); }
  });
}

test("#6862 P1: a checkpoint taken during an incident takeover does not freeze the car after retry", () => {
  const IS = glob("IncidentSim");
  practice((coach) => {
    const cars = [g.G.player, g.G.cars.find((c) => !c.isPlayer)];
    for (const c of cars) c._incidentOwned = true;   // a live Rapier takeover owns it when the sample is taken
    assert.equal(coach.mark(), true, "the checkpoint must be accepted in practice");
    for (const c of cars) c._incidentOwned = false;   // the takeover handed back while the driver drove on
    run(1);
    assert.equal(coach.retry(), true, "retry must restore the checkpoint");
    for (const c of cars) assert.equal(IS.owns(c), false, `${c.code} is still owned by an incident that no longer exists`);
  });
});

test("#6862 P2: retry restores the Damage record, which lives outside the car", () => {
  const D = glob("Damage");
  practice((coach) => {
    const c = g.G.player;
    D.apply(D.get(c), 2, 0, 0.4);            // a front hit before the checkpoint
    const before = JSON.stringify(D.state(c));
    assert.equal(coach.mark(), true);
    D.apply(D.get(c), -2, 0, 0.9);           // a rear hit after it
    assert.notEqual(JSON.stringify(D.state(c)), before, "the second hit must change the record");
    assert.equal(coach.retry(), true);
    assert.equal(JSON.stringify(D.state(c)), before, "retry left the damage of a hit the car has not had yet");
    D.reset(c);
  });
});

test("#16434: a checkpoint on SOFT, retried after a stop for HARD, brings back the SOFT mods", () => {
  const SS = glob("SimState");
  practice((coach) => {
    const c = g.G.player, T = g.G.tyres;
    const rec = (id, k) => ({ id, code: id[0].toUpperCase(), life: 1, off: 0, tread: 0, mods: { speed: k, accel: k, cornering: k, braking: k } });
    T.fit(c, rec("soft", 1.05));
    const soft = JSON.stringify(c.mods), old = SS.captureCar(c, g.G.cars);
    assert.equal(coach.mark(), true);
    T.fit(c, rec("hard", 0.95));
    const hard = JSON.stringify(c.mods);
    assert.notEqual(hard, soft, "precondition: the stop changed the car's mods");
    assert.equal(coach.retry(), true);
    assert.equal(c.tyre.id, "soft");
    assert.equal(JSON.stringify(c.mods), soft, "the SOFT came back with the HARD's grip and speed");
    T.fit(c, rec("hard", 0.95));
    assert.equal(coach.retry(), true);
    assert.equal(JSON.stringify(c.mods), soft, "a second stop must not write into the checkpoint");
    // A snapshot from before mods was saved still loads, and leaves the car's own mods in place.
    T.fit(c, rec("hard", 0.95));
    delete old.objects.mods;
    SS.applyCar(c, old, false, g.G.cars);
    assert.equal(c.tyre.id, "soft");
    assert.equal(JSON.stringify(c.mods), hard);
  });
});

test("guard: every object a car holds is classified, and the STATIC ones never change in a race", () => {
  const SS = glob("SimState");
  episode(() => {
    run(20);
    const cars = g.G.cars;
    const statics = cars.map((c) => Object.fromEntries([...SS.STATIC].map((k) => [k, { ref: c[k], json: JSON.stringify(c[k]) }])));
    run(10);
    const deep = new Set(SS.DEEP), state = new Set(SS.STATE);
    const unknown = new Set();
    cars.forEach((c, i) => {
      for (const k of Object.keys(c)) {
        const v = c[k];
        if (v == null || typeof v !== "object" || cars.includes(v)) continue;
        if (!deep.has(k) && !state.has(k) && !SS.STATIC.has(k)) unknown.add(k);
      }
      for (const k of SS.STATIC) {
        assert.equal(c[k], statics[i][k].ref, `${c.code}.${k} was replaced in a race: it is not STATIC`);
        assert.equal(JSON.stringify(c[k]), statics[i][k].json, `${c.code}.${k} changed in a race: it is not STATIC`);
      }
    });
    assert.deepEqual([...unknown], [], "a car holds an object field SimState does not classify (DEEP, STATE, STATIC or a car): add it to CarFields.SNAPSHOT in js/race/car-fields.js");
  });
});

test("guard: the registry holds the phase-1 parts, side worlds before cars, per-car tables after", () => {
  const names = glob("SimState").names();
  for (const n of ["incidents", "debris", "rng", "cars", "pace", "clock", "damage"])
    assert.ok(names.includes(n), `SimState part ${n} is not registered`);
  const at = (n) => names.indexOf(n);
  assert.ok(at("incidents") < at("cars") && at("debris") < at("cars"), "a takeover handback must run before the cars are written");
  assert.ok(at("damage") > at("cars"), "the index-keyed damage table restores after the cars");
});

test("the RNG part puts the sim stream back where it was", () => {
  const SS = glob("SimState");
  episode(() => {
    const snap = SS.capture(g.G);
    const pos = g.G.simSeed(undefined, true);
    g.G.simSeed(g.G.simSeed(), (pos + 12345) >>> 0);
    SS.restore(snap, g.G);
    assert.equal(g.G.simSeed(undefined, true), pos);
  });
});

// ── warmCarStep (js/game.js, #15620 S1) ─────────────────────────────────────
// The first driven step compiled the whole car model in the frame after green, so copies of the AI field run it once
// under the entry cover. The same seed with and without that run must hold the same captured state throughout.
/** Boot, enter a race and drive it from the lights; `warm: false` refuses the copies, so nothing is warmed. */
async function drive(track, wx, warm) {
  const g = await createGame({});
  try {
    const seen = { copies: 0, warns: [] };
    g.ctx.__warmSeen = seen; g.ctx.__warmOn = warm;
    // The first capture in a race entry is the warm's: SimState arrives with the race bundle, so wrap it on assignment.
    vm.runInContext(`(() => {
      const warn = Log.warn; Log.warn = function (tag, msg, e) { if (msg === "car step warm") __warmSeen.warns.push(String(e && e.message)); return warn.apply(this, arguments); };
      let real = typeof SimState !== "undefined" ? SimState : undefined;
      const wrap = (s) => s && { ...s, captureCar(...a) { __warmSeen.copies++; if (!__warmOn) throw new Error("warm off"); return s.captureCar(...a); } };
      let cur = wrap(real);
      Object.defineProperty(globalThis, "SimState", { configurable: true, get: () => cur, set: (v) => { cur = wrap(v); } });
    })()`, g.ctx);
    g.apex.race(track, "day", wx);
    await g.settleAsync(() => g.apex.info().state === "count" && g.apex.info().track === track);
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));   // the entry body runs on past setState("count")
    const digest = () => {
      const cars = g.G.cars, snap = vm.runInContext("SimState", g.ctx).capture(g.G), seenObjects = new Set();
      const plain = (v) => {
        if (typeof v === "number") return Object.is(v, -0) ? "-0" : Number.isFinite(v) ? v : String(v);
        if (v == null || typeof v !== "object") return typeof v === "function" ? "fn" : v === undefined ? "undef" : v;
        if (cars.includes(v)) return "car" + cars.indexOf(v);
        if (v === g.G.track) return "track";   // built before the race; its build log holds wall-clock times
        if (seenObjects.has(v)) return "seen";   // shared configuration hangs off every car
        seenObjects.add(v);
        if (ArrayBuffer.isView(v) || Array.isArray(v)) return Array.from(v, (x) => plain(x));
        return Object.fromEntries(Object.keys(v).sort().map((k) => [k, plain(v[k])]));
      };
      return JSON.stringify({ parts: plain(snap.parts), info: g.apex.info().state });
    };
    const marks = [digest()];
    let count = 0;
    while (g.apex.info().state === "count" && count++ < 1200) g.step(1);
    assert.equal(g.apex.info().state, "race", "the lights went out");
    marks.push(digest());
    for (const n of [1, 599]) { g.step(n); marks.push(digest()); }
    return { marks, count, seen, ai: g.G.cars.filter((c) => !c.human && !c.isPlayer).length };
  } finally { g.close(); }
}

for (const [track, wx] of [["monza", "dry"], ["monaco", "rain"]]) {
  test(`${track} (${wx}): warming the car step under the cover changes no car, clock or random draw`, async () => {
    const off = await drive(track, wx, false), on = await drive(track, wx, true);
    assert.deepEqual(off.seen.warns, ["warm off"], "the control run warmed nothing");
    assert.deepEqual(on.seen.warns, [], "the warm ran to its end");
    assert.ok(on.ai > 10); assert.equal(on.seen.copies, on.ai, "every AI car was copied, once");
    assert.equal(on.count, off.count, "the lights held for the same steps");
    ["under the lights", "at green", "one step in", "ten seconds in"].forEach((when, i) => {
      if (on.marks[i] === off.marks[i]) return;
      let at = 0; while (on.marks[i][at] === off.marks[i][at]) at++;
      assert.fail(`${when}: …${off.marks[i].slice(Math.max(0, at - 120), at + 40)}… became …${on.marks[i].slice(at, at + 40)}…`);
    });
  });
}

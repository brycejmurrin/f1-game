/* steward-daily.test.mjs — BEAT THE STEWARD (#13581), in a VM.
 *
 * js/race/steward-daily.js is pure rules over the date and a { get, set } store: the date → scenario pick is
 * deterministic and only names registered LEARN drills; stars follow the drill's own medal tiers; at most 3 scored
 * runs count per local date and a new date resets them; the share line has one spoiler-free shape. Hash32 comes from
 * seedHash32 alone (the earlier attempt loaded hash32.js twice: "Identifier 'Hash32' has already been declared").
 *
 * Run: node --test tests/unit/steward-daily.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const SRC = readFileSync(join(ROOT, "js/race/steward-daily.js"), "utf8");

function load() {
  // DailyChallenge.dayKey is the only Daily symbol read: the player's LOCAL date.
  const dayKey = (d) => { const t = d || new Date(), p = n => String(n).padStart(2, "0"); return t.getFullYear() + "-" + p(t.getMonth() + 1) + "-" + p(t.getDate()); };
  const ctx = vm.createContext({ DailyChallenge: { dayKey } });
  seedHash32(ctx);
  vm.runInContext(SRC.replace(/^const StewardDaily\b/m, "var StewardDaily"), ctx, { filename: absSrc("js/race/steward-daily.js") });
  return ctx.StewardDaily;
}
function memStore() {
  const m = new Map();
  return { get: (k, d) => (m.has(k) ? JSON.parse(m.get(k)) : d), set: (k, v) => { m.set(k, JSON.stringify(v)); }, raw: m };
}

test("date → scenario pick is deterministic, varies across days and names only pool drills", () => {
  const S = load(), ids = new Set(S.SCENARIOS.map(s => s.id));
  assert.equal(S.plan("2026-12-20").id, load().plan("2026-12-20").id, "same date, fresh VM, same scenario");
  const seen = new Set();
  for (let d = 0; d < 60; d++) {
    const day = new Date(Date.UTC(2027, 0, 1 + d)).toISOString().slice(0, 10), p = S.plan(day);
    assert.ok(ids.has(p.id), day + " picked " + p.id);
    seen.add(p.id);
  }
  assert.ok(seen.size >= 4, "60 days draw at least 4 different scenarios, got " + seen.size);
  assert.equal(S.plan("2026-12-20").n, 1, "launch day is #1");
  assert.equal(S.plan("2027-01-01").n, 13);
});

test("star thresholds follow the drill's medal: gold 3, silver 2, bronze 1, none 0", () => {
  const S = load();
  assert.equal(S.starsOf("gold"), 3);
  assert.equal(S.starsOf("silver"), 2);
  assert.equal(S.starsOf("bronze"), 1);
  assert.equal(S.starsOf(null), 0);
  assert.equal(S.starsOf("platinum"), 0);
  assert.equal(S.starLine(2), "★★☆");
  assert.equal(S.starLine(0), "☆☆☆");
});

test("at most 3 scored runs a day; best kept; a new local date resets", () => {
  const S = load(), st = memStore(), day = "2026-12-21", next = "2026-12-22";
  assert.equal(S.today(st, day).attempts, 0);
  assert.equal(S.bank(st, 1, day).best, 1);
  assert.equal(S.bank(st, 3, day).best, 3);
  const third = S.bank(st, 2, day);
  assert.equal(third.attempts, 3);
  assert.equal(third.best, 3, "a worse later run keeps the best");
  assert.equal(S.bank(st, 3, day), null, "a fourth run is refused");
  assert.equal(S.canAttempt(st, day), false);
  assert.equal(S.today(st, day).attempts, 3);
  const fresh = S.today(st, next);
  assert.deepEqual([fresh.attempts, fresh.best], [0, 0], "the next date starts over");
  assert.equal(S.canAttempt(st, next), true);
  st.set(S.KEY, { day, id: S.plan(day).id, runs: [3, 3, 3, 3, 3, "x"] });
  assert.equal(S.today(st, day).attempts, 3, "a tampered record never counts past the cap");
});

test("the drill's end returns to the Time Trial daily picker, not a LEARN lesson (#14056)", async () => {
  const st = memStore(), calls = [], said = [];
  let top = "race";   // the quit has not reached the title yet
  let opts = null;
  const drills = { lastResult: () => null, active: () => null, failure: () => "", launch: (id, v, o) => { opts = o; return true; } };
  const ctx = vm.createContext({ DailyChallenge: { dayKey: () => "2026-12-21" }, setTimeout, setInterval, clearInterval,
    DrillRegistry: { ensureDefined() {} }, UiLayers: { top: () => ({ id: top }) } });
  seedHash32(ctx);
  vm.runInContext(SRC.replace(/^const StewardDaily\b/m, "var StewardDaily"), ctx, { filename: absSrc("js/race/steward-daily.js") });
  const host = { store: st, drills: () => drills, daily: { isActive: () => false }, announce: (m) => said.push(m),
    openTimeTrialPicker: (req) => calls.push(req) };
  assert.equal(await ctx.StewardDaily.create(host).launch(), true);
  assert.equal(typeof opts?.reopen, "function", "the launch hands the registry its own reopen");
  assert.equal(opts.reopen("grip", null, "COULD NOT START"), true);
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(calls, [], "waits for the title overlay");
  top = "overlay";
  await new Promise(r => setTimeout(r, 150));
  assert.deepEqual(calls.map(c => c.kind), ["daily"], "back on the picker with the Daily staged");
  assert.deepEqual(said, ["COULD NOT START"], "a start that failed says why on the picker");
});

test("share line: APEX STEWARD #NN · SCENARIO · stars, no times", () => {
  const S = load(), st = memStore(), day = "2026-12-24";
  S.bank(st, 2, day);
  const line = S.shareText(st, day);
  assert.equal(line, "APEX STEWARD #5 · " + S.plan(day).label + " · ★★☆");
});

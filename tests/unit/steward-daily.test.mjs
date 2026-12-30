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
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

const SRC = readFileSync(join(ROOT, "js/race/steward-daily.js"), "utf8");

function load() {
  // DailyChallenge.dayKey is the only Daily symbol read: the player's LOCAL date.
  const dayKey = (d) => { const t = d || new Date(), p = n => String(n).padStart(2, "0"); return t.getFullYear() + "-" + p(t.getMonth() + 1) + "-" + p(t.getDate()); };
  const ctx = vm.createContext({ DailyChallenge: { dayKey }, Native: { shareBase: () => "https://preview.test/" } });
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

test("leaving the picker during LEARN load starts nothing and leaves an active Daily alone (#14883)", async () => {
  const st = memStore();
  let top = "select", launched = false, dailyStopped = false, resolveLoad;
  const drills = { lastResult: () => null, active: () => null, failure: () => "", launch: () => { launched = true; return true; } };
  const ctx = vm.createContext({ DailyChallenge: { dayKey: () => "2026-12-21" }, setTimeout, setInterval, clearInterval,
    UiLayers: { top: () => ({ id: top }) },
    ScriptLoader: { create: () => ({ load: () => new Promise(ok => { resolveLoad = () => { ctx.DrillRegistry = { ensureDefined() {} }; ok(true); }; }) }) },
    ApexRoster: { LAZY_LEARN: [] } });
  seedHash32(ctx);
  vm.runInContext(SRC.replace(/^const StewardDaily\b/m, "var StewardDaily"), ctx, { filename: absSrc("js/race/steward-daily.js") });
  const host = { store: st, drills: () => drills, daily: { isActive: () => true, stop: () => { dailyStopped = true; } }, announce: () => {} };
  const pending = ctx.StewardDaily.create(host).launch();
  top = "overlay";
  resolveLoad();
  assert.equal(await pending, false);
  assert.equal(launched, false);
  assert.equal(dailyStopped, false);
});

test("staying on the picker through the load still launches (#14883)", async () => {
  const st = memStore();
  let launched = "", resolveLoad;
  const drills = { lastResult: () => null, active: () => null, failure: () => "", launch: (id) => { launched = id; return true; } };
  const ctx = vm.createContext({ DailyChallenge: { dayKey: () => "2026-12-21" }, setTimeout, setInterval, clearInterval,
    UiLayers: { top: () => ({ id: "select" }) },
    ScriptLoader: { create: () => ({ load: () => new Promise(ok => { resolveLoad = () => { ctx.DrillRegistry = { ensureDefined() {} }; ok(true); }; }) }) },
    ApexRoster: { LAZY_LEARN: [] } });
  seedHash32(ctx);
  vm.runInContext(SRC.replace(/^const StewardDaily\b/m, "var StewardDaily"), ctx, { filename: absSrc("js/race/steward-daily.js") });
  const S = ctx.StewardDaily;
  const pending = S.create({ store: st, drills: () => drills, daily: { isActive: () => false }, announce: () => {} }).launch();
  resolveLoad();
  assert.equal(await pending, true);
  assert.equal(launched, S.plan("2026-12-21").id);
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
  top = "select";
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

test("a run launched before midnight and finished after it banks on the launch day's drill (#14492 R11)", async () => {
  const st = memStore(), said = [];
  let today = "2026-12-22", result = null, tick = null, launched = "";
  const drills = { lastResult: () => result, active: () => ({ id: launched }), failure: () => "", launch: (id) => { launched = id; return true; } };
  const ctx = vm.createContext({ DailyChallenge: { dayKey: () => today }, setTimeout, setInterval: (f) => { tick = f; return 1; }, clearInterval() {},
    DrillRegistry: { ensureDefined() {} }, UiLayers: { top: () => ({ id: "select" }) } });
  seedHash32(ctx);
  vm.runInContext(SRC.replace(/^const StewardDaily\b/m, "var StewardDaily"), ctx, { filename: absSrc("js/race/steward-daily.js") });
  const S = ctx.StewardDaily, id = S.plan("2026-12-22").id;
  assert.notEqual(S.plan("2026-12-23").id, id, "the two days draw different drills");
  assert.equal(await S.create({ store: st, drills: () => drills, announce: (m) => said.push(m) }).launch(), true);
  assert.equal(launched, id);
  today = "2026-12-23";
  result = { id, medal: "gold" };
  tick();
  assert.deepEqual({ ...st.get(S.KEY) }, { day: "2026-12-22", id, runs: [3] });
  assert.equal(S.today(st).attempts, 0, "the new day keeps its three attempts");
  assert.deepEqual(said, ["STEWARD · ★★★ · 2 LEFT FOR 2026-12-22"]);
});

/** A launcher on `day`: `score(medal, value)` settles a new run (a new result object), `set` edits the last in place. */
function drive(day, st = memStore()) {
  const said = [];
  let result = null, tick = null, launched = "", live = true, now = day, reopen = null, layer = "select";
  const drills = { lastResult: () => result, active: () => (live ? { id: launched } : null), failure: () => "",
    launch: (id, v, opts) => { launched = id; result = null; live = true; reopen = opts.reopen; return true; } };
  const ctx = vm.createContext({ DailyChallenge: { dayKey: () => now }, setTimeout, setInterval: (f) => { tick = f; return 1; }, clearInterval() { tick = null; },
    DrillRegistry: { ensureDefined() {} }, UiLayers: { top: () => ({ id: layer }) } });
  seedHash32(ctx);
  vm.runInContext(SRC.replace(/^const StewardDaily\b/m, "var StewardDaily"), ctx, { filename: absSrc("js/race/steward-daily.js") });
  const S = ctx.StewardDaily, api = S.create({ store: st, drills: () => drills, announce: (m) => said.push(m), openTimeTrialPicker: () => said.push("PICKER") });
  return { S, st, said, launch: api.launch, id: S.plan(day).id,
    score(medal, value) { result = { id: launched, medal, value }; tick(); },
    set(medal, value) { Object.assign(result, { medal, value }); tick(); },
    midnight(next) { now = next; },
    /** The registry's end() between two ticks: `scored` settled (or edited in place) since the last one, then lastResult
     *  drops and the launch's reopen gets it. The interval sees only what is left. */
    async leave(scored) {
      if (scored) result = Object.assign(result || { id: launched }, scored);
      const r = result;
      live = false; result = null;
      layer = "overlay";   // backToPicker waits for the title overlay before reopening the daily picker
      reopen("grip", r ? { id: launched, result: r } : null, "");
      tick?.();
      await new Promise(done => setTimeout(done, 150));   // the picker opens on the next task
      layer = "select";
    },
    quit() { live = false; result = null; tick(); },
    day() { const t = S.today(st, day); return [t.attempts, t.best, ...t.runs]; } };
}

test("a Racing Lines launch is one attempt and banks its best medal (#14556)", async () => {
  const g = drive("2027-01-11");
  assert.equal(g.id, "lines");
  await g.launch();
  g.quit();
  assert.deepEqual(g.day(), [0, 0], "a launch quit before a scored run costs nothing");
  await g.launch();
  g.score(null, 0);
  assert.deepEqual(g.day(), [1, 0, 0], "the first scored run spends the attempt");
  g.score(null, 0);
  g.score("bronze", 1);
  assert.deepEqual(g.day(), [1, 1, 1]);
  g.set("silver", 2);
  assert.deepEqual(g.day(), [1, 2, 2], "the right answer raises the same result in place");
  g.score(null, 2);
  assert.deepEqual(g.day(), [1, 2, 2], "an uncounted run changes nothing");
  g.score("bronze", 1);
  assert.deepEqual(g.day(), [1, 2, 2], "a stage that falls (a new winning apex) never lowers it");
  g.score("gold", 3);
  assert.deepEqual(g.day(), [1, 3, 3]);
  g.quit();
  assert.deepEqual(g.day(), [1, 3, 3], "the best survives the quit");
  assert.deepEqual(g.said, ["☆☆☆", "★☆☆", "★★☆", "★★★"].map(s => "STEWARD · " + s + " · 2 LEFT TODAY"), "only a rise is announced");
  await g.launch(); g.score(null, 0); g.score("bronze", 1); g.quit();
  assert.deepEqual(g.day(), [2, 3, 3, 1], "a second launch is its own attempt");
  await g.launch(); g.score(null, 0); g.quit();
  assert.equal(await g.launch(), false, "a fourth launch is refused");
});

test("the right answer after an uncounted fourth run still banks silver (#14556)", async () => {
  const g = drive("2027-01-11");
  await g.launch();
  g.score(null, 0); g.score(null, 0); g.score("bronze", 1); g.score(null, 1);
  g.set(null, 2);   // lines.js settleAnswer: the stage rises, the uncounted run itself earns no medal
  assert.deepEqual(g.day(), [1, 2, 2]);
});

test("a Racing Lines launch raised past midnight banks on its launch day (#14556)", async () => {
  const g = drive("2027-01-11");
  await g.launch();
  g.score("bronze", 1);
  g.midnight("2027-01-12");
  g.set("silver", 2);
  assert.deepEqual(g.day(), [1, 2, 2]);
  assert.equal(g.S.today(g.st).attempts, 0, "the new day keeps its three attempts");
});

test("a Racing Lines day stored one run per attempt still reads back (#14556)", async () => {
  const g = drive("2027-01-11");
  g.st.set(g.S.KEY, { day: "2027-01-11", id: "lines", runs: [0, 0, 1] });
  assert.deepEqual(g.day(), [3, 1, 0, 0, 1]);
  assert.equal(await g.launch(), false);
});

test("every other scenario still spends an attempt per scored run (#14556)", async () => {
  const g = drive("2026-12-24");
  assert.equal(g.id, "torque");
  await g.launch();
  g.score("bronze", 90); g.set("gold", 99); g.score("silver", 95); g.score(null, 0); g.score("gold", 99);
  assert.deepEqual(g.day(), [3, 2, 1, 2, 0]);
  assert.equal(g.said.at(-1), "STEWARD · NO ATTEMPTS LEFT TODAY — PRACTICE ONLY");
});

test("leaving before the next poll still banks the scored run, once (#14654)", async () => {
  const g = drive("2026-12-24");
  await g.launch();
  await g.leave({ medal: "gold", value: 99 });
  assert.deepEqual(g.day(), [1, 3, 3], "BACK at once keeps the run");
  assert.deepEqual(g.said, ["PICKER", "STEWARD · ★★★ · 2 LEFT TODAY"], "said on the picker");
  await g.launch();
  g.score("bronze", 90);
  await g.leave();
  assert.deepEqual(g.day(), [2, 3, 3, 1], "a run the poll already banked is not banked again");
  await g.launch();
  await g.leave();
  assert.deepEqual(g.day(), [2, 3, 3, 1], "a launch left without a scored run costs nothing");
});

test("leaving Racing Lines before the next poll banks or raises its one attempt (#14654)", async () => {
  const g = drive("2027-01-11");
  await g.launch();
  g.score("bronze", 1);
  await g.leave({ medal: "silver", value: 2 });
  assert.deepEqual(g.day(), [1, 2, 2], "the right answer just before BACK still raises it");
  await g.launch();
  await g.leave({ medal: "bronze", value: 1 });
  assert.deepEqual(g.day(), [2, 2, 2, 1]);
});

test("share line: APEX STEWARD #NN · SCENARIO · stars, no times", () => {
  const S = load(), st = memStore(), day = "2026-12-24";
  S.bank(st, 2, day);
  const line = S.shareText(st, day);
  assert.equal(line, "APEX STEWARD #5 · " + S.plan(day).label + " · ★★☆\nPlay Apex 26: https://preview.test/");
});

// #14422: a used-up chip shared the line silently, and a refused clipboard showed nothing at all.
test("a refused share on the used-up chip shows the whole result line in a selectable element", async () => {
  for (const refuse of [async () => false, async () => { throw new Error("denied"); }]) {
    const dom = makeDom(), st = memStore(), nav = { clipboard: { writeText: () => Promise.reject(new Error("denied")) } };
    let write = refuse, loads = 0, bundle = true;
    const ctx = vm.createContext({ document: dom.document, navigator: nav, DailyChallenge: { dayKey: () => "2026-12-24" }, Native: { shareBase: () => "https://preview.test/" },
      Dom: { paintPressed() {} }, ApexClipboard: { write: (t) => write(t) },
      GameResults: { ensureLoaded: async () => { loads++; if (bundle && !ctx.GhostChallengeCard) run("js/ui/ghost-challenge-card.js"); return true; } } });   // true even when the card file alone failed
    const run = (file) => loadJs(ctx, file, { constToVar: true });
    seedHash32(ctx);
    run("js/race/steward-daily.js"); run("js/ui/select-daily.js");
    for (const stars of [1, 2, 0]) ctx.StewardDaily.bank(st, stars);
    const bar = dom.document.createElement("div");
    // mini-dom has no after() / nextSibling / isConnected chain here: the chip only needs its place in the bar.
    const make = dom.document.createElement;
    dom.document.createElement = (tag) => {
      const n = make(tag);
      n.after = (x) => bar.insertBefore(x, bar.children[bar.children.indexOf(n) + 1] || null);
      Object.defineProperty(n, "nextSibling", { configurable: true, get: () => bar.children[bar.children.indexOf(n) + 1] || null });
      return n;
    };
    const plan = { trackName: "Monza", weather: "dry", tod: "day", day: "2026-12-24" };
    ctx.SelectDaily.mount(bar, { current: () => null, plan: () => plan, today: () => null, game: () => ({ store: st }) }, String, () => {});
    await null;   // the chip lands a microtask later, after the picker's search field (#15753)
    const chip = bar.children.find((c) => c.id === "sel-steward"), S = ctx.StewardDaily, label = S.plan("2026-12-24").label;
    const lines = () => bar.children.filter((c) => "copyRefused" in c.dataset);
    const tap = () => chip.onclick({ stopPropagation() {} });
    const name = "BEAT THE STEWARD · " + label + " · ★★☆ · ";
    assert.equal(chip.textContent, name + "DONE");
    nav.share = async () => { const e = new Error("no"); e.name = "AbortError"; throw e; };
    await tap();
    assert.deepEqual([chip.textContent, lines().length, loads], [name + "DONE", 0, 0], "a cancelled share sheet says nothing");
    delete nav.share;
    bundle = false; await tap();
    assert.deepEqual([chip.textContent, lines().length], [name + "UNAVAILABLE", 0], "no card file, no line, still an answer");
    bundle = true; await tap(); await tap();
    assert.equal(chip.textContent, name + "DONE", "the chip's label is still a label");
    assert.equal(lines().length, 1, "one line, reused by the second tap");
    assert.equal(bar.children[bar.children.indexOf(chip) + 1], lines()[0], "right after its chip");
    assert.equal(lines()[0].textContent, "APEX STEWARD #5 · " + label + " · ★★☆\nPlay Apex 26: https://preview.test/");
    write = async () => true; await tap();
    assert.deepEqual([chip.textContent, lines().length], [name + "COPIED", 0], "a copy that works says so and clears the line");
    assert.ok(chip.getAttribute("aria-label").endsWith("attempts left · copied"), "and says it to a screen reader");
    write = refuse; nav.share = async () => { throw new Error("not allowed"); };
    await tap();
    assert.deepEqual([chip.textContent, lines().length], [name + "DONE", 1], "a share sheet that fails falls back to the clipboard, then the line");
    nav.share = async () => {}; await tap();
    assert.deepEqual([chip.textContent, lines().length], [name + "SHARED", 0]);
  }
});

test("the refused line sits beside its chip on the one-row toolbar (#14422)", () => {
  const css = readFileSync(join(ROOT, "css/select.css"), "utf8");
  const rules = [...css.matchAll(/^#sel-inner(\S*) #sel-track-filter > \[data-copy-refused\] \{([^}]*)\}/gm)].map((m) => [m[1], m[2].trim()]);
  // The phone card's tighter cap: at 40% the longest label's chip lost 15 px at 852x393.
  assert.deepEqual(rules, [[':not([data-shape="tall"])', "flex: 0 0 auto; max-width: 40%; margin-block: 0;"],
    ['[data-density="compact"]:not([data-shape="tall"])', "max-width: 36%;"]], "a wider line pans the chip out of view");
});

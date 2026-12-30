/* career-regulations.test.mjs — the regulation era ruleset, in a VM.
 *
 * The defect this fixes is measured in docs/notes/CAREER-CEILING-FIX-2026-09-22.md:
 * an optimal capped build is finished in 2.6-3.7 seasons and a career is
 * unbounded, so car development has no second act. An era makes the dearest
 * options in three categories illegal for four seasons.
 *
 * THE ONE PROPERTY THAT MATTERS IS SYMMETRY. AI cars resolve from
 * Parts.getFactorySetup() and never develop, so a rule that reached only the
 * player would leave them worse than a grid that lost nothing — a punishment
 * dressed as a reset. The tests below spend most of their effort on that: that
 * a ban moves the AI's factory build, that the factory CACHE cannot serve a
 * pre-era build, and that no category is ever left with nothing legal in it.
 *
 * Run: node --test tests/unit/career-regulations.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";

function load() {
  const ctx = { console, Math, JSON, Object, Array, String, Number, Boolean,
                isFinite, isNaN, Map, Set, WeakMap, Date };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js",
                   "js/car/parts.js", "js/career/regulations.js", "js/career/career-planning.js"])
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const grab = (n) => vm.runInContext(n, ctx);
  return { Parts: grab("Parts"), Teams: grab("Teams"), Regulations: grab("Regulations"), Planning: grab("CareerPlanning"), B: grab("Regulations") }   // B: the briefing half of Regulations (#13578);
}

test("bannedIds does not cache an empty set before Parts is available", () => {
  const ctx = { console, Math, JSON, Object, Array, String, Number, Boolean,
    isFinite, isNaN, Map, Set, WeakMap, Date, Log: { warn() {}, info() {}, debug() {}, error() {} } };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/career/regulations.js"), "utf8"), ctx, { filename: absSrc("js/career/regulations.js") });
  const fn = { filename: absSrc("js/career/regulations.js") };
  const era = vm.runInContext("Regulations.ERAS.find((e) => e.id === 'powertrain')", ctx, fn);
  const beforeParts = vm.runInContext(`Regulations.bannedIds(${JSON.stringify(era.id)})`, ctx, fn);
  assert.equal(beforeParts.size, 0);
  vm.runInContext(readFileSync(join(ROOT, "js/car/parts.js"), "utf8"), ctx, { filename: absSrc("js/car/parts.js") });
  const afterParts = vm.runInContext(`Regulations.bannedIds(${JSON.stringify(era.id)})`, ctx, fn);
  assert.ok(afterParts.size > 0, "once Parts loads, banned ids must not stay stuck on the pre-Parts empty cache");
});

test("the first era is OPEN, and it lasts the whole first build", () => {
  // The measurement says an optimal build takes 2.6-3.7 seasons. A rule change
  // landing inside that window taxes the part of the mode that already works.
  const { Regulations } = load();
  assert.equal(Regulations.ERAS[0].id, "open");
  assert.equal(Regulations.ERAS[0].cats.length, 0, "the opening era restricts nothing");
  for (let season = 0; season < Regulations.ERA_SEASONS; season++)
    assert.equal(Regulations.eraFor(season).id, "open",
      `season ${season} is still inside the opening era`);
  assert.notEqual(Regulations.eraFor(Regulations.ERA_SEASONS).id, "open",
    "and the first rule change lands the season after it");
  assert.ok(Regulations.ERA_SEASONS >= 4,
    "an era shorter than the first build would interrupt it");
});

test("eras advance on a fixed cadence and wrap", () => {
  const { Regulations } = load();
  const n = Regulations.ERAS.length, k = Regulations.ERA_SEASONS;
  for (let i = 0; i < n * 2; i++)
    assert.equal(Regulations.eraFor(i * k).id, Regulations.ERAS[i % n].id,
      `season ${i * k} sits in era ${i % n}`);
  assert.equal(Regulations.seasonsLeft(0), k, "a fresh career has the full era ahead");
  assert.equal(Regulations.seasonsLeft(k - 1), 1, "and one season left at its end");
});

test("a ban takes the DEAREST options, is derived from the catalog, and never takes a free one", () => {
  const { Parts, Regulations } = load();
  for (const era of Regulations.ERAS) {
    const banned = Regulations.bannedIds(era.id);
    if (!era.cats.length) { assert.equal(banned.size, 0, `${era.id} bans nothing`); continue; }
    // BAN_TOP stat CLASSES per category (#5038): an option plus every STYLE /
    // SIGNATURE twin at the same cost and stats, so at least BAN_TOP ids each.
    assert.ok(banned.size >= era.cats.length * Regulations.BAN_TOP,
      `${era.id} takes at least BAN_TOP from each of its categories`);
    for (const cat of Parts.CATALOG) {
      const hit = cat.options.filter((o) => banned.has(Regulations.banKey(cat.id, o.id)));
      if (!era.cats.includes(cat.id)) {
        assert.equal(hit.length, 0, `${era.id} must not touch ${cat.id}`);
        continue;
      }
      // Every banned option outprices every surviving priced one.
      const kept = cat.options.filter((o) => !banned.has(Regulations.banKey(cat.id, o.id)) && (o.cost || 0) > 0);
      for (const b of hit) for (const k of kept)
        assert.ok((b.cost || 0) >= (k.cost || 0),
          `${era.id}/${cat.id}: ${b.id} (${b.cost}) should outprice kept ${k.id} (${k.cost})`);
      // No legal twin: a kept option never matches a banned one on cost AND every
      // stat. A STYLE row or SIGNATURE twin of a banned part used to stay legal and
      // perform identically (style_susp_upright under AERO RESET, #5038).
      const stats = (o) => [o.cost || 0, ...["speed", "accel", "cornering", "braking"].map((k) => o[k] ?? 1), o.wetTread ?? "", o.life ?? ""].join("|");
      const bannedStats = new Set(hit.map(stats));
      for (const k of kept)
        assert.ok(!bannedStats.has(stats(k)), `${era.id}/${cat.id}: ${k.id} is legal but identical to a banned option`);
      // The class is whole: exactly BAN_TOP distinct classes go.
      assert.equal(bannedStats.size, Regulations.BAN_TOP, `${era.id}/${cat.id} bans BAN_TOP stat classes`);
      for (const b of hit)
        assert.ok((b.cost || 0) > 0, "a cost-0 option is the fallback and can never be banned");
    }
  }
});

test("NO ERA EVER EMPTIES A CATEGORY — _resolve() always has somewhere to fall", () => {
  const { Parts, Regulations } = load();
  for (const era of Regulations.ERAS) {
    const banned = Regulations.bannedIds(era.id);
    for (const cat of Parts.CATALOG) {
      const legal = cat.options.filter((o) => !banned.has(Regulations.banKey(cat.id, o.id)));
      assert.ok(legal.length > 0, `${era.id} left ${cat.id} with nothing legal`);
      assert.ok(legal.some((o) => o.id === Parts.DEFAULTS[cat.id]),
        `${era.id} must leave ${cat.id}'s DEFAULT legal — it is the fallback`);
    }
  }
});

test("A REGULATION MOVES THE AI's FACTORY BUILD, not just the player's", () => {
  // The symmetry property. If this fails the feature is a punishment.
  const { Parts, Teams, Regulations } = load();
  const era = Regulations.ERAS.find((e) => e.cats.length);
  const teams = Teams.LIST.filter((t) => Teams.isReal(t));
  const before = teams.map((t) => Parts.getCost(Parts.getFactorySetup(t), t));

  Parts.setLegality(Regulations.legalityFor(era.id), era.id);
  const after = teams.map((t) => Parts.getCost(Parts.getFactorySetup(t), t));

  const moved = after.filter((c, i) => c !== before[i]).length;
  assert.ok(moved > 0, "an era that changes no AI car is a tax on the player alone");
  for (let i = 0; i < teams.length; i++)
    assert.ok(after[i] <= before[i], `${teams[i].id}: a ban cannot make a works car dearer`);

  Parts.setLegality(null, "");
  const restored = teams.map((t) => Parts.getCost(Parts.getFactorySetup(t), t));
  assert.deepEqual(restored, before, "and the grid comes back when the era lapses");
});

test("the factory CACHE cannot serve a pre-regulation build", () => {
  // The bug this guards was found by reading: factoryCache was keyed
  // `${id}|${engine}` with no ruleset in it, so every AI would have kept racing
  // its pre-era car while the player obeyed the new rules.
  const { Parts, Teams, Regulations } = load();
  const team = Teams.LIST.find((t) => Teams.isReal(t) && t.id === "mclaren")
    || Teams.LIST.find((t) => Teams.isReal(t));
  const era = Regulations.ERAS.find((e) => e.cats.length);

  const open = Parts.getFactorySetup(team);              // fills the cache
  assert.ok(open, "a factory build resolves before any era");
  Parts.setLegality(Regulations.legalityFor(era.id), era.id);
  const regulated = Parts.getFactorySetup(team);
  const banned = Regulations.bannedIds(era.id);
  for (const cat of era.cats)
    assert.ok(!banned.has(Regulations.banKey(cat, regulated[cat])),
      `${team.id} is still fitting a banned ${cat} — the cache served a stale build`);
  assert.notEqual(Parts.legalityKey(), "", "the ruleset identifies itself to the cache");
  Parts.setLegality(null, "");
  assert.deepEqual(Parts.getFactorySetup(team), open, "and the open build returns");
});

test("a banned option resolves to something legal rather than throwing or sticking", () => {
  const { Parts, Teams, Regulations } = load();
  const team = Teams.LIST.find((t) => Teams.isReal(t));
  const era = Regulations.ERAS.find((e) => e.cats.length);
  const [catId, optId] = [...Regulations.bannedIds(era.id)][0].split(":");
  const cat = Parts.CATALOG.find((c) => c.id === catId);
  const setup = { [cat.id]: optId };

  Parts.setLegality(Regulations.legalityFor(era.id), era.id);
  const res = Parts.resolveSetup(setup, team);
  assert.ok(res.setup[cat.id], "the category still resolves to something");
  assert.notEqual(res.setup[cat.id], optId, "and it is not the banned option");
  assert.ok(Number.isFinite(res.cost), "the build still prices");
  Parts.setLegality(null, "");
});

test("legalityFor returns nothing for an unrestricted era", () => {
  // So the open era installs NO predicate at all rather than a function that
  // always says yes — the difference shows up in Parts.legalityKey(), which is
  // what the factory cache keys on.
  const { Regulations } = load();
  assert.equal(Regulations.legalityFor("open"), null);
  assert.equal(typeof Regulations.legalityFor(
    Regulations.ERAS.find((e) => e.cats.length).id), "function");
});

test("the banned set does not depend on the catalog's authoring order (tie-break is explicit)", () => {
  // Costs tie at the top of every ladder, so "the dearest two" used to be "the
  // first two written": reordering the catalog moved which TEAMS an era hits.
  // Compare the set from the shipped order against reversed and rotated orders.
  const snapshot = (reorder) => {
    const { Parts, Regulations } = load();
    if (reorder) for (const cat of Parts.CATALOG) reorder(cat.options);
    const out = {};
    for (const e of Regulations.ERAS) out[e.id] = [...Regulations.bannedIds(e.id)].sort();
    return JSON.stringify(out);
  };
  const base = snapshot(null);
  assert.equal(snapshot((o) => o.reverse()), base, "reversed catalog, same bans");
  assert.equal(snapshot((o) => o.push(...o.splice(0, 3))), base, "rotated catalog, same bans");
  // Ties really exist, otherwise this test proves nothing.
  const { Parts, Regulations } = load();
  const eng = Parts.CATALOG.find((c) => c.id === "engine");
  const top = Math.max(...eng.options.map((o) => o.cost || 0));
  assert.ok(eng.options.filter((o) => o.cost === top).length > Regulations.BAN_TOP, "the engine ladder ties at the top");
});

test("next-era impact preview preserves inventory and active legality with resolver-equivalent fallback", () => {
  const { Parts, Regulations, Planning, Teams } = load();
  const team = Teams.LIST.find((t) => t.id === "haas");
  const banned = Regulations.bannedIds("powertrain");
  const fitted = {};
  for (const cat of Parts.CATALOG) {
    const opt = cat.options.find((o) => banned.has(Regulations.banKey(cat.id, o.id)));
    if (opt) fitted[cat.id] = opt.id;
  }
  const data = { team: team.id, fitted, owned: Object.values(fitted), year: 2029 };
  Parts.setLegality(null);
  const before = JSON.stringify(data);
  const p = Planning.create({ data: () => data, api: () => ({ seasonsElapsed: () => 3 }) });
  const preview = p.transition();
  assert.equal(preview.name, "POWERTRAIN FREEZE"); assert.equal(preview.seasons, 1);
  assert.equal(JSON.stringify(data), before); assert.equal(Parts.legality(), null);
  Parts.setLegality(Regulations.legalityFor("powertrain"), "powertrain");
  const resolved = Parts.resolveSetup(fitted, team);
  assert.ok(preview.changes.length > 0, "banned fitted parts must produce replacement changes");
  for (const change of preview.changes) {
    const cat = Parts.CATALOG.find((x) => (x.label || x.id) === change.category);
    assert.equal(change.replacement, resolved.setup[cat.id]); assert.equal(change.cost, 0);
  }
});

test("bannedIds result is read-only: mutating it cannot change the next result (#10291 C2)", () => {
  const { Regulations } = load();
  const first = Regulations.bannedIds("powertrain");
  const before = [...first].sort();
  assert.ok(before.length > 0);
  const victim = before[0];
  assert.throws(() => first.delete(victim), { name: "TypeError" });
  assert.throws(() => first.add("not-a-part"), { name: "TypeError" });
  assert.throws(() => first.clear(), { name: "TypeError" });
  assert.deepEqual([...Regulations.bannedIds("powertrain")].sort(), before);
  assert.equal(Regulations.isLegal(...victim.split(":"), "powertrain"), false);
  const open = Regulations.bannedIds("open");
  assert.throws(() => open.add("x"), { name: "TypeError" });
  assert.equal(Regulations.bannedIds("open").size, 0);
});

test("the open era's empty ban set is cached: two calls return the same object (#10291 C1)", () => {
  const { Regulations } = load();
  const a = Regulations.bannedIds("open");
  assert.equal(a.size, 0);
  assert.strictEqual(Regulations.bannedIds("open"), a);
  assert.strictEqual(Regulations.bannedIds("powertrain"), Regulations.bannedIds("powertrain"));
});

test("#12894 R2: a ban on one category's option id leaves the same id in another category legal", () => {
  // `sport` names a suspension option and a brakes option. Reprice suspension's to
  // the top of its ladder (before the first bannedIds read caches the era) so the
  // AERO RESET era bans it; the brakes `sport` must stay legal.
  const { Parts, Regulations } = load();
  const opt = (catId) => Parts.CATALOG.find((c) => c.id === catId).options.find((o) => o.id === "sport");
  const susp = opt("suspension"), brakes = opt("brakes");
  assert.ok(susp && brakes, "the catalog repeats `sport` across suspension and brakes");
  Object.assign(susp, { cost: 9999, cornering: 1.5 });
  const era = Regulations.ERAS.find((e) => e.cats.includes("suspension") && !e.cats.includes("brakes"));
  assert.ok(Regulations.bannedIds(era.id).has(Regulations.banKey("suspension", "sport")), "suspension sport is banned");
  assert.equal(Regulations.isLegal("suspension", "sport", era.id), false);
  assert.equal(Regulations.isLegal("brakes", "sport", era.id), true, "brakes sport stays legal");
  const legal = Regulations.legalityFor(era.id);
  assert.equal(legal(susp), false);
  assert.equal(legal(brakes), true, "the Parts predicate keeps brakes sport legal");
});

// ── #13578: the REGULATION CHANGE briefing and the PRE-SEASON TEST comparison ──
// VM values carry the VM realm's prototypes; deepEqual compares them as plain data.
const plain = (v) => JSON.parse(JSON.stringify(v));

test("bannedClasses lists exactly the era's banned ids, grouped by its categories", () => {
  const { Regulations, B } = load();
  assert.deepEqual(plain(B.bannedClasses("open")), [], "the open era bans nothing");
  for (const era of Regulations.ERAS.filter((e) => e.cats.length)) {
    const rows = B.bannedClasses(era.id);
    assert.deepEqual(plain(rows.map((r) => r.cat).sort()), plain(era.cats.slice().sort()), era.id + " categories");
    const keys = rows.flatMap((r) => r.options.map((o) => Regulations.banKey(r.cat, o.id)));
    assert.deepEqual(plain(keys.sort()), [...Regulations.bannedIds(era.id)].sort(), era.id + " ids");
    for (const r of rows) {
      assert.ok(r.label, "category label");
      for (const o of r.options) assert.ok(o.cost > 0 && o.label, "a banned option is paid and named");
    }
  }
});

test("shelvedParts finds owned banned parts only, and flags the fitted one", () => {
  const { Parts, Regulations, B } = load();
  const [key] = [...Regulations.bannedIds("powertrain")];
  const [catId, optId] = key.split(":");
  const opt = Parts.CATALOG.find((c) => c.id === catId).options.find((o) => o.id === optId);
  const legalCat = Parts.CATALOG.find((c) => c.id === "aero");
  const legalPaid = legalCat.options.find((o) => o.cost > 0);
  const owned = [Parts.ownId(opt), Parts.ownId(legalPaid)];
  const shelved = B.shelvedParts(owned, { [catId]: optId }, "powertrain");
  assert.equal(shelved.length, 1, "only the banned owned part");
  assert.equal(shelved[0].cat, catId);
  assert.equal(shelved[0].id, optId);
  assert.equal(shelved[0].fitted, true);
  assert.equal(B.shelvedParts(owned, {}, "powertrain")[0].fitted, false, "owned but not fitted");
  assert.deepEqual(plain(B.shelvedParts(owned, {}, "open")), [], "nothing is shelved in the open era");
  assert.deepEqual(plain(B.shelvedParts([], {}, "powertrain")), [], "nothing owned, nothing shelved");
});

test("paceChanges: a ban never speeds a build up, and restores the live ruleset", () => {
  const { Parts, Teams, Regulations, B } = load();
  const liveFn = Regulations.legalityFor("aero");
  Parts.setLegality(liveFn, "aero");
  const career = { team: "none", fitted: {}, aiParts: {} };
  const rows = B.teamRows(career, Teams.LIST.slice(0, 6));
  const out = B.paceChanges(rows, "open", "powertrain");
  assert.equal(out.length, rows.length);
  for (const r of out) {
    assert.ok(r.after <= r.before + 1e-12, r.id + " cannot gain parts pace from a ban");
    assert.ok(r.pct <= 0, r.id + " pct");
    assert.ok(r.rankBefore >= 1 && r.rankAfter >= 1);
  }
  assert.ok(out.some((r) => r.pct < 0), "the powertrain freeze costs somebody");
  for (let i = 1; i < out.length; i++) assert.ok(out[i - 1].pct >= out[i].pct, "sorted best change first");
  assert.throws(() => B.paceChanges([{ id: "x", team: Teams.LIST[0], setup: null, get name() { throw new Error("boom"); } }], "open", "aero"));
  assert.equal(Parts.legality(), liveFn, "the live predicate is put back");
  assert.equal(Parts.legalityKey(), "aero");
  const same = B.paceChanges(rows, "open", "open");
  for (const r of same) assert.equal(r.pct, 0, "no rule change, no pace change");
});

test("teamRows restores an AI bag's shelved steps and uses the player's fitted set", () => {
  const { Teams, B } = load();
  const [a, b] = Teams.LIST;
  const career = { team: a.id, fitted: { engine: "x" },
    aiParts: { [b.id]: { owned: [], fitted: { engine: "legal" }, shelved: { engine: "banned" } } } };
  const rows = B.teamRows(career, [a, b]);
  assert.equal(rows[0].player, true);
  assert.equal(rows[0].setup.engine, "x");
  assert.equal(rows[1].setup.engine, "banned", "last era's build had the shelved step fitted");
});

test("briefing only appears on the winter that enters a restricted era", () => {
  const { Regulations, Teams, B } = load();
  const era = Regulations.eraFor(4);
  const career = { team: Teams.LIST[0].id, fitted: {}, owned: [], aiParts: {}, winterReport: { eraChanged: true } };
  const sheet = B.briefing({ career, era, seasonsElapsed: 4, teams: Teams.LIST });
  assert.equal(sheet.era.id, era.id);
  assert.equal(sheet.prev.id, "open");
  assert.ok(sheet.banned.length && sheet.teams.length === Teams.LIST.length);
  assert.equal(B.briefing({ career: { ...career, winterReport: { eraChanged: false } }, era, seasonsElapsed: 5, teams: Teams.LIST }), null);
  assert.equal(B.briefing({ career, era: Regulations.eraFor(0), seasonsElapsed: 0, teams: Teams.LIST }), null);
  assert.equal(B.briefing({ career: { ...career, season: { round: 1 } }, era, seasonsElapsed: 4, teams: Teams.LIST }), null,
    "winterReport outlives the winter: once the season starts the sheet is gone");
  assert.equal(B.briefing({ career: { ...career, results: [{ r: 0 }] }, era, seasonsElapsed: 4, teams: Teams.LIST }), null);
});

test("pre-season comparison: last year's best at the test circuit vs the new-era lap", () => {
  const { B } = load();
  const career = { year: 2031 };
  assert.equal(B.noteBest(career, "monza", 2030, 82.5), true);
  assert.equal(B.noteBest(career, "monza", 2030, 83.1), false, "a slower lap keeps the best");
  assert.equal(B.noteBest(career, "monza", 2030, 81.9), true);
  assert.equal(B.noteBest(career, "monza", 2028, 70), true);
  assert.equal(B.noteBest(career, "monza", 2031, 84), true);
  assert.equal(career.bests.monza[2028], undefined, "only the last two years are kept");
  assert.equal(B.lastYearBest(career, "monza"), 81.9);
  assert.equal(B.lastYearBest(career, "spa"), null);
  const pick = B.testTrack(career, [{ id: "bahrain", name: "Bahrain" }, { id: "monza", name: "Monza" }]);
  assert.deepEqual(plain(pick), { id: "monza", name: "Monza", last: 81.9 }, "prefers a circuit with a reference");
  assert.equal(B.testTrack({ year: 2031 }, [{ id: "bahrain" }]).id, "bahrain", "else the opener");
  assert.deepEqual(plain(B.compare(81.9, 82.4)), { last: 81.9, now: 82.4, delta: 0.5, verdict: "slower" });
  assert.equal(B.compare(81.9, 81.4).verdict, "faster");
  assert.equal(B.compare(null, 81.4).verdict, "no-reference");
  assert.equal(B.compare(81.9, NaN).verdict, "no-lap");
});

test("#13578 PRE-SEASON TEST build swaps only this era's banned parts for the works default", () => {
  const { Parts, Regulations: R } = load();
  const banned = R.bannedIds("powertrain");
  const cat = Parts.CATALOG.find((c) => c.options.some((o) => banned.has(R.banKey(c.id, o.id))));
  const ban = cat.options.find((o) => banned.has(R.banKey(cat.id, o.id)));
  const fitted = { [cat.id]: ban.id, tyres: "keep-me" };
  const out = plain(R.preseasonParts(fitted, "powertrain"));
  assert.equal(out[cat.id], Parts.DEFAULTS[cat.id], "a banned fit falls back to the works default");
  assert.equal(out.tyres, "keep-me", "a legal fit is untouched");
  assert.equal(fitted[cat.id], ban.id, "career.fitted itself is never edited");
  assert.deepEqual(plain(R.preseasonParts(fitted, "open")), plain(fitted), "the open era changes nothing");
});

test("#13578 notePreseason stores this year's test lap against last year's best", () => {
  const { Regulations: R } = load();
  const career = { year: 2031, bests: { monza: { 2030: 81.9 } } };
  assert.deepEqual(plain(R.notePreseason(career, "monza", 81.5)),
    { year: 2031, track: "monza", last: 81.9, now: 81.5, delta: -0.4, verdict: "faster" });
  assert.equal(career.preseason.verdict, "faster");
  const kept = plain(career.preseason);
  assert.deepEqual(plain(R.notePreseason(career, "monza", null)), kept, "#14961: a rerun left before a timed lap keeps the stored lap");
  assert.deepEqual(plain(career.preseason), kept);
  assert.equal(R.notePreseason(career, "monza", 82.5).now, 82.5, "a new timed lap replaces it");
  assert.equal(R.notePreseason(career, "spa", null).verdict, "no-lap", "a test with no timed lap is recorded as such");
  R.notePreseason(career, "monza", 81.5); career.year++;
  assert.equal(R.notePreseason(career, "monza", null).now, null, "last year's result is not carried over");
  assert.equal(R.notePreseason(null, "monza", 80), null);
});

// The game.js hook reads SetupTrialSession.partsFor first; this pins that the
// override lives only as long as the test session, so free play gets its garage back.
test("#13578 a pre-season test's parts end with the session and hand back its lap once", async () => {
  const box = vm.createContext({});
  vm.runInContext(readFileSync(join(ROOT, "js/race/session-phys.js"), "utf8"), box, { filename: absSrc("js/race/session-phys.js") });
  const tune = { arbF: 6 }, garage = { engine: "free-play" };
  let laps = [];
  const G = { state: "menu", flow: "career", session: "race", teamIdx: 0, driverIdx: 0, trackIdx: 0,
    raceWeather: "dry", raceTimeOfDay: "day", raceChangeable: false, weatherArc: null, raceLaps: 4, lapsTarget: 4,
    difficulty: "normal", practice: false, duel: false, player: null, cars: [],
    track: { def: { id: "monza", revision: 1 }, n: 100, total: 5000 },
    daily: { isActive: () => false }, netPlay: { active: () => false },
    recordControls: () => ({ steerMode: "buttons" }), records: { invalidate() {} },
    coach: { beginSetupTrial: () => true }, tyres: { info: () => ({ fuel: 1 }), level: () => "off" } };
  const ctx = vm.createContext({ PhysicsConsts: { REVISION: 1 }, Teams: { LIST: [{ id: "haas" }] },
    SetupTune: { get: () => tune }, SessionPhys: vm.runInContext("SessionPhys", box) });
  await ensureGameModes(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/race/setup-trial-session.js"), "utf8"), ctx, { filename: absSrc("js/race/setup-trial-session.js") });
  const trial = vm.runInContext("SetupTrialSession", ctx).create(G);
  for (const k of vm.runInContext("SessionPhys.PHYS", box)) G[k] = 1;
  G.getTeamParts = (id) => trial.partsFor(id) || garage;   // the game.js getTeamParts order
  G.startRace = async () => {
    G.player = { team: { id: "haas", tier: 4 }, driverId: "haas:0", seat: 0, s: 0, x: 0, prog: 0, lap: 0, speed: 0,
      energy: 1, fuelLap: 0, fuelRestartLaps: 0, tyre: { id: "soft" }, tyreWear: 0, fuelId: "standard", best: 0 };
    G.cars = [G.player]; G.state = "count";
  };
  assert.equal(plain(trial.partsFor("haas")), null, "no test, no override");
  const res = await trial.restart({ mode: "launch", teamId: "haas", tune, isCurrent: () => true,
    parts: { engine: "new-era" }, onEnd: (lap) => laps.push(lap) });
  assert.equal(res.ok, true, res.reason);
  assert.equal(G.getTeamParts("haas").engine, "new-era", "the test drives the new-era build");
  assert.equal(G.getTeamParts("ferrari").engine, "free-play", "only the player's team is overridden");
  G.player.best = 82.25;
  trial.cancel();
  assert.equal(G.getTeamParts("haas").engine, "free-play", "the free-play garage comes back after the test");
  assert.deepEqual(laps, [82.25], "the test's best lap is handed back once");
  trial.cancel();
  assert.deepEqual(laps, [82.25], "a second cancel hands back nothing");
});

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

function load() {
  const ctx = { console, Math, JSON, Object, Array, String, Number, Boolean,
                isFinite, isNaN, Map, Set, WeakMap, Date };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js",
                   "js/car/parts.js", "js/career/regulations.js", "js/career/career-planning.js"])
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const grab = (n) => vm.runInContext(n, ctx);
  return { Parts: grab("Parts"), Teams: grab("Teams"), Regulations: grab("Regulations"), Planning: grab("CareerPlanning") };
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

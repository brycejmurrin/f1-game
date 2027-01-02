/* career-ai-dev.test.mjs — AI constructors develop catalog parts over winters.
 *
 * Pins the cure for CAREER-CEILING-FIX §1's "AI cars never leave their factory
 * build": one legal step per developing team, era-safe, absent bag ≡ factory.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT, read } from "../helpers/root.mjs";

function boot() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, Map, Set, isFinite, String });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of [
    "js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js", "js/car/parts.js",
    "js/career/regulations.js", "js/career/ai-dev.js",
  ]) {
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  }
  // budgetCap stand-in: sum of dearest legal options minus one (mirrors Career).
  let cap = 2105;
  ctx.Career = {
    budgetCap: () => cap,
    setCap: (n) => { cap = n; },
  };
  // VM `const` bindings are not own-properties of the context object — extract
  // the same way factory-ai-setup / engineer harnesses do.
  return {
    CareerAiDev: vm.runInContext("CareerAiDev", ctx),
    Teams: vm.runInContext("Teams", ctx),
    Parts: vm.runInContext("Parts", ctx),
    Regulations: vm.runInContext("Regulations", ctx),
    Career: ctx.Career,
  };
}

test("scoreMods treats a zero speed modifier as zero, not one", () => {
  const aiSrc = read("js/career/ai-dev.js").replace(
    "// scoreMods stays module-local (pickStep / scrubFitted only).",
    "globalThis.__scoreMods = scoreMods;\n  // scoreMods stays module-local (pickStep / scrubFitted only).",
  );
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, Map, Set, isFinite, String });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js", "js/car/parts.js", "js/career/regulations.js"]) {
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  }
  vm.runInContext(aiSrc, ctx, { filename: absSrc("js/career/ai-dev.js") });
  const scoreMods = vm.runInContext("__scoreMods", ctx);
  assert.equal(scoreMods({ speed: 0, accel: 1, cornering: 1, braking: 1 }), 3);
  assert.equal(scoreMods({ speed: 0, accel: 0, cornering: 1, braking: 1 }), 2);
});

test("absent aiParts leaves fittedOf null (factory path)", () => {
  const { CareerAiDev } = boot();
  assert.equal(CareerAiDev.fittedOf({ aiParts: {} }, { id: "mercedes" }), null);
  assert.equal(CareerAiDev.fittedOf({}, { id: "mercedes" }), null);
});

test("developWinter writes one legal fitted step for a developing team", () => {
  const { CareerAiDev, Teams, Parts } = boot();
  const career = { year: 2027, aiParts: {} };
  const mercedes = Teams.LIST.find((t) => t.id === "mercedes");
  assert.ok(mercedes);
  const factory = Parts.getFactorySetup(mercedes);
  const tStand = Teams.LIST.filter((t) => Teams.isReal(t)).map((t, i) => ({ id: t.id, pos: i + 1 }));
  // Force mercedes to develop: expected P5, finished P1 → high chance; rnd always 0.
  const expect = new Map([["mercedes", 5]]);
  const rnd = () => 0;
  CareerAiDev.developWinter(career, tStand, expect, rnd);
  const fitted = CareerAiDev.fittedOf(career, mercedes);
  assert.ok(fitted, "mercedes should have a fitted bag after a forced winter");
  assert.notDeepEqual(fitted, factory, "at least one category should leave the factory row");
  // Every fitted id must still resolve legally.
  const resolved = Parts.resolveSetup(fitted, mercedes);
  for (const cat of Parts.CATALOG) {
    const opt = Parts.CATALOG.find((c) => c.id === cat.id).options
      .find((o) => o.id === resolved.setup[cat.id]);
    assert.ok(Parts.isOptionAvailable(opt, mercedes), `${opt.id} must stay legal`);
  }
});

test("an era ban prevents fitting a banned option", () => {
  const { CareerAiDev, Teams, Parts, Regulations } = boot();
  const team = Teams.LIST.find((t) => t.id === "ferrari");
  const era = Regulations.ERAS.find((e) => e.id === "powertrain");
  const works = Parts.getFactorySetup(team);
  Parts.setLegality(Regulations.legalityFor(era.id), era.id);
  const career = { year: 2030, aiParts: {} };
  const tStand = [{ id: "ferrari", pos: 1 }];
  const expect = new Map([["ferrari", 8]]);
  CareerAiDev.developWinter(career, tStand, expect, () => 0);
  const fitted = CareerAiDev.fittedOf(career, team);
  assert.ok(fitted, "ferrari expected P8 and finished P1 with rnd 0: a step is fitted even under the ban");
  const banned = Regulations.bannedIds(era.id);
  // The bag is seeded with the WORKS build (a banned works part stays owned and
  // resolves to its fallback at race time); the STEP itself is never banned,
  // and nothing banned survives resolution.
  for (const [cat, id] of Object.entries(fitted)) {
    if (id !== works[cat]) assert.equal(banned.has(Regulations.banKey(cat, id)), false, `banned ${id} must not be bought`);
  }
  for (const [cat, id] of Object.entries(Parts.resolveSetup(fitted, team).setup)) {
    assert.equal(banned.has(Regulations.banKey(cat, id)), false, `banned ${id} must not resolve`);
  }
  Parts.setLegality(null, "");
});

test("pickStep never exceeds the team cap", () => {
  const { CareerAiDev, Teams, Parts, Career } = boot();
  Career.setCap(800);
  const team = Teams.LIST.find((t) => t.id === "haas");
  const fitted = Object.assign({}, Parts.getFactorySetup(team));
  const cap = CareerAiDev.teamCap(team, {});
  assert.ok(cap <= 800);
  const step = CareerAiDev.pickStep(team, fitted, cap);
  assert.ok(step, "haas at an 800 cap with a factory bag still has an affordable step");
  assert.ok(Parts.getCost(step.trial, team) <= cap);
});

test("scrubFitted fits the best legal OWNED part over a banned one, shelves it, and restores it after the era", () => {
  const { CareerAiDev, Teams, Parts, Regulations } = boot();
  const team = Teams.LIST.find((t) => t.id === "ferrari");
  const era = Regulations.ERAS.find((e) => e.id === "powertrain");
  const factory = Parts.getFactorySetup(team);
  const banned = Regulations.bannedIds(era.id);
  let bannedId = null, catId = null;
  for (const cat of Parts.CATALOG) {
    if (banned.has(Regulations.banKey(cat.id, factory[cat.id]))) continue;       // a category whose works part stays legal
    for (const opt of cat.options) {
      if (banned.has(Regulations.banKey(cat.id, opt.id)) && Parts.isOptionAvailable(opt, team)) { bannedId = opt.id; catId = cat.id; break; }
    }
    if (bannedId) break;
  }
  assert.ok(bannedId, "the powertrain era bans an upgrade in a category where Ferrari's works part stays legal");
  const career = { aiParts: { ferrari: { owned: Object.values(factory).concat(bannedId), fitted: Object.assign({}, factory, { [catId]: bannedId }) } } };
  Parts.setLegality(Regulations.legalityFor(era.id), era.id);
  CareerAiDev.scrubFitted(career);
  const bag = career.aiParts.ferrari;
  assert.equal(bag.fitted[catId], factory[catId], "the owned legal works part replaces the banned upgrade");
  assert.equal(bag.shelved[catId], bannedId, "the banned upgrade is shelved, not lost");
  assert.ok(bag.owned.includes(bannedId), "the banned upgrade stays owned");
  Parts.setLegality(Regulations.legalityFor("aero"), "aero");
  CareerAiDev.scrubFitted(career);
  assert.equal(bag.fitted[catId], bannedId, "the upgrade returns the winter its era lapses");
  assert.equal(bag.shelved, undefined);
  Parts.setLegality(null, "");
});

test("a works part banned by an era is the works part again once the era lapses", () => {
  const { CareerAiDev, Teams, Parts, Regulations } = boot();
  const team = Teams.LIST.find((t) => t.id === "ferrari");
  const works = Parts.getFactorySetup(team);
  const engine = works.engine;
  assert.ok(Regulations.bannedIds("powertrain").has(Regulations.banKey("engine", engine)), `the powertrain era bans Ferrari's works engine ${engine}`);
  const career = { year: 2026, aiParts: {} };
  const tStand = [{ id: "ferrari", pos: 1 }];
  const expect = new Map([["ferrari", 8]]);
  const winter = (eraId, year) => {
    Parts.setLegality(Regulations.legalityFor(eraId), eraId);
    CareerAiDev.scrubFitted(career);
    CareerAiDev.developWinter(career, tStand, expect, () => 0, year);
  };
  winter("open", 2026);                       // a bag exists before the era
  assert.equal(career.aiParts.ferrari.fitted.engine, engine);
  for (let y = 2027; y <= 2030; y++) winter("powertrain", y);   // four winters under the ban
  const bag = career.aiParts.ferrari;
  assert.ok(bag.owned.includes(engine), "the works engine is never dropped from owned");
  assert.notEqual(Parts.resolveSetup(bag.fitted, team).setup.engine, engine, "the ban is enforced at resolution");
  winter("aero", 2031);                       // the era lapses
  assert.equal(bag.fitted.engine, engine, "after the era the fitted engine is the works engine again");
  assert.equal(Parts.resolveSetup(bag.fitted, team).setup.engine, engine);
  Parts.setLegality(null, "");
});

test("ensureSeed under an era seeds the works build and leaves the ruleset installed", () => {
  const { CareerAiDev, Teams, Parts, Regulations } = boot();
  const team = Teams.LIST.find((t) => t.id === "ferrari");
  const works = Parts.getFactorySetup(team);
  const legal = Regulations.legalityFor("powertrain");
  Parts.setLegality(legal, "powertrain");
  assert.notEqual(Parts.getFactorySetup(team).engine, works.engine, "the era-resolved factory drops the works engine");
  assert.deepEqual({ ...CareerAiDev.worksSetup(team) }, { ...works });
  assert.equal(Parts.legalityKey(), "powertrain");
  assert.equal(Parts.legality(), legal, "the exact predicate is put back");
  const career = { year: 2030, aiParts: {} };
  CareerAiDev.developWinter(career, [{ id: "ferrari", pos: 1 }], new Map([["ferrari", 8]]), () => 0);
  const bag = career.aiParts.ferrari;
  assert.ok(bag && bag.owned.includes(works.engine), "a bag first seeded under the era still owns the works engine");
  Parts.setLegality(null, "");
});

test("scrubFitted is a no-op without a ban or a shelf, and heals a pre-fix scar", () => {
  const { CareerAiDev, Teams, Parts } = boot();
  const team = Teams.LIST.find((t) => t.id === "ferrari");
  const works = Parts.getFactorySetup(team);
  const career = { aiParts: { ferrari: { owned: Object.values(works), fitted: { ...works } } } };
  const before = JSON.stringify(career);
  CareerAiDev.scrubFitted(career);
  assert.equal(JSON.stringify(career), before, "no era, nothing shelved: byte-identical");
  // A save scrubbed by the old code: works engine spliced out of owned, the
  // DEFAULT fitted in its place.
  const scarred = { aiParts: { ferrari: { owned: Object.values(works).filter((id) => id !== works.engine),
    fitted: { ...works, engine: Parts.DEFAULTS.engine } } } };
  CareerAiDev.scrubFitted(scarred);
  assert.equal(scarred.aiParts.ferrari.fitted.engine, works.engine);
  assert.ok(scarred.aiParts.ferrari.owned.includes(works.engine));
});

test("developWinter rolls the dice on diceYear, not career.year", () => {
  const { CareerAiDev, Teams } = boot();
  const career = { year: 2031, aiParts: {} };
  const seen = [];
  const rnd = (y, tag) => { seen.push([y, tag]); return 1; };
  const tStand = Teams.LIST.filter((t) => Teams.isReal(t)).map((t, i) => ({ id: t.id, pos: i + 1 }));
  CareerAiDev.developWinter(career, tStand, new Map(), rnd, 2026);
  assert.ok(seen.length > 0);
  assert.ok(seen.every((s) => s[0] === 2026 && s[1] === "aidev"));
});

test("rollover develops after applyRegs and keeps the dice on the year that ended", () => {
  const src = read("js/career/career.js");
  const teams = src.slice(src.indexOf("function rolloverTeams"), src.indexOf("function aiSetup"));
  assert.doesNotMatch(teams, /developWinter/, "a winter step before the era flip can be banned on the next line");
  const roll = src.slice(src.indexOf("function rollover("), src.indexOf("function rollover(") + 12000);
  const regs = roll.indexOf("applyRegs()");
  const dev = roll.indexOf("CareerAiDev.developWinter");
  const scrub = roll.indexOf("CareerAiDev.scrubFitted");
  assert.ok(regs > 0 && scrub > regs && dev > scrub, "scrub, then develop, both after the new ruleset");
  assert.match(roll, /developWinter\(career, tStand, devExpect, rnd, devYear\)/);
});

// Production makeCars fixture: real catalog resolution and winter development,
// with only surrounding race/UI services replaced by deterministic stand-ins.
function makeCarsBoot() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, JSON, Map, Set, isFinite, String });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/core/hash32.js", "js/physics/consts.js",
    "js/data/teams.js", "js/data/driver-ratings.js", "js/car/parts.js", "js/career/regulations.js", "js/career/ai-dev.js",
    "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js"]) {   // makeCars bounds the AI's ERS map through AiDrive.aiErs (#5330)
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  }
  vm.runInContext(`
    var career={year:2027,aiParts:{}}, active=true, tdev=1, draws=0, saved=null;
    var Career={inCareer:()=>active,budgetCap:()=>2105,
      aiSetup:t=>CareerAiDev.fittedOf(career,t),driverOverride:()=>null,
      teamStats:t=>t.stats,paceMult:()=>active?tdev:1};
    var cars=[],player=null,teamIdx=Teams.LIST.findIndex(t=>t.id==='haas'),driverIdx=0;
    var clampDriverIdx=()=>{};   // makeCars clamps the seat first (game.js); the seat is valid here
    var TIER_V=Teams.TIER_V,IDLE_RPM=PhysicsConsts.IDLE_RPM;
    var gridTeams=()=>Teams.LIST, seatsFor=t=>t.custom?[t.drivers[0],t.drivers[0]]:t.drivers;
    var simRnd=()=>{draws++;return .5},clamp=M4.clamp;
    var seasonDriverId=(t,i)=>t+':'+i;
    var flow='career';   // makeCars' season seat move (#5877) runs in flow 'season' only
    var daily={isActive:()=>false},SetupTune={mods:()=>null,balance:()=>0,aero:()=>undefined};
    var getTeamParts=id=>saved||Parts.getFactorySetup(Teams.LIST.find(t=>t.id===id)),raceParts=getTeamParts;   // no friend race here
    var modsFor=(t,s)=>Parts.getMods(s,t),tyreBaseModsFor=modsFor;
    var buildPace=DriverRatings.buildPace,RealRace={isWatch:()=>false},CarDraw={carVisual:()=>({})},driverSkill=()=>({skill:1});
  `, ctx);
  const source=read("js/game.js");
  vm.runInContext(source.slice(source.indexOf("function makeCars()"),source.indexOf("\nfunction gridRule()")),ctx);
  return (code)=>vm.runInContext(code,ctx);
}

test("makeCars credits natural suspension development once and leaves controls unchanged", () => {
  const run=makeCarsBoot();
  run(`makeCars();var base=cars.find(c=>c.driverId==='racingbulls:0');
    var oldDraws=draws;
    CareerAiDev.developWinter(career,Teams.LIST.map((t,i)=>({id:t.id,pos:i+1})),new Map(),()=>0);
    var rb=Teams.LIST.find(t=>t.id==='racingbulls');
    var before=JSON.stringify(career);
    var works=Parts.resolveSetup(Parts.getFactorySetup(rb),rb);
    var developed=Parts.resolveSetup(career.aiParts.racingbulls.fitted,rb);
    var gain=buildPace(developed,works),lp=DriverRatings.ladderPace(gain,rb.tier,TIER_V);makeCars();
    var after=cars.find(c=>c.driverId==='racingbulls:0');`);
  assert.equal(run(`Object.keys(developed.setup).filter(k=>developed.setup[k]!==works.setup[k]).join(',')`),"suspension");
  assert.ok(run("gain>1"));
  // #5760: the build's +6.64 % is past the tier ladder's headroom (TIER_V[0]/TIER_V[tier]), so the
  // credit is exactly the ladder ceiling, not the unclamped gain (was base.tierV*gain).
  assert.ok(run("gain>lp&&lp>1"),"the clamp binds and still credits the step");
  assert.equal(run("after.tierV"),run("base.tierV*lp"));
  assert.equal(run("JSON.stringify(career)"),run("before"));
  assert.equal(run("draws"),run("oldDraws*2"),"no extra RNG draws");
  run("tdev=1.025;makeCars()");
  assert.equal(run("cars.find(c=>c.driverId==='racingbulls:0').tierV"),run("base.tierV*tdev*lp"));
  run("active=false;makeCars()");
  assert.equal(run("cars.find(c=>c.driverId==='racingbulls:0').tierV"),run("base.tierV"));
  run("active=true;tdev=1;career.aiParts={};makeCars()");
  assert.equal(run("cars.find(c=>c.driverId==='racingbulls:0').tierV"),run("base.tierV"));
});

test("makeCars keeps aero and ERS on dedicated channels and respects era resolution", () => {
  const run=makeCarsBoot();
  for (const cat of ["aero","ers"]) {
    run(`var rb=Teams.LIST.find(t=>t.id==='racingbulls');career.aiParts={};makeCars();
      var base=cars.find(c=>c.driverId==='racingbulls:0');
      var works=Parts.getFactorySetup(rb);
      var opt=Parts.CATALOG.find(c=>c.id==='${cat}').options.find(o=>
        Parts.isOptionAvailable(o,rb)&&o.id!==works['${cat}']&&
        ${cat === "aero" ? "Parts.aeroLoad({...works,aero:o.id},rb)!==base.aeroLoad" : "Parts.ersProfile({...works,ers:o.id},rb).deploy!==base.ersDeploy"});
      career.aiParts.racingbulls={fitted:{...works,['${cat}']:opt.id}};makeCars();
      var after=cars.find(c=>c.driverId==='racingbulls:0');`);
    assert.equal(run("after.tierV"),run("base.tierV"));
    assert.notEqual(run(cat === "aero" ? "after.aeroLoad" : "after.ersDeploy"),run(cat === "aero" ? "base.aeroLoad" : "base.ersDeploy"));
  }
  run(`Parts.setLegality(Regulations.legalityFor('powertrain'),'powertrain');
    var team=Teams.LIST.find(t=>t.id==='ferrari');
    career.aiParts.ferrari={fitted:CareerAiDev.worksSetup(team)};makeCars()`);
  assert.equal(run("cars.find(c=>c.driverId==='ferrari:0').tierV"),run("TIER_V[team.tier]"));
});

test("makeCars: the MY TEAM hire's build pace stays on the tier ladder, aero/ERS not counted twice (#5035)", () => {
  const run=makeCarsBoot();
  run(`Teams.LIST.push({...Teams.DEFAULT_CUSTOM});teamIdx=Teams.LIST.findIndex(t=>t.custom);var team=Teams.LIST[teamIdx];
    var stock=Parts.getFactorySetup(team);saved=stock;tdev=1.02;makeCars();
    var mate=()=>cars.find(c=>c.team.custom&&!c.isPlayer);var stockV=mate().tierV;
    saved=Parts.getFactorySetup(Teams.LIST.find(t=>t.id==='ferrari'));makeCars();var ferrariV=mate().tierV;`);
  assert.equal(run("player.tierV"),run("TIER_V[team.tier]*tdev"));
  assert.equal(run("stockV"),run("TIER_V[team.tier]*tdev"),"a stock build is the team's own tier");
  // Was 0.9648*1.02*1.747 = 1.72: the hire ran away on every straight.
  assert.ok(run("ferrariV")<=run("TIER_V[0]*tdev")*(1+1e-12),"a Ferrari works build is at most the fastest tier");
  assert.ok(run("ferrariV")>run("stockV"),"and still faster than stock");
  for (const cat of ["aero","ers"]) {
    const changed=run(`(function(){var o=Parts.CATALOG.find(c=>c.id==='${cat}').options.find(o=>o.id!==stock['${cat}']&&Parts.isOptionAvailable(o,team));
      if(!o)return null;saved={...stock,['${cat}']:o.id};makeCars();return mate().tierV;})()`);
    assert.notEqual(changed,null,cat+": a legal alternative part exists");
    assert.equal(changed,run("stockV"),cat+" alone leaves the hire's tierV unchanged (it rides aeroLoad/ersDeploy)");
  }
});

test("pickStep never buys tyres: an AI winter never fits Hyper Soft (#5760)", () => {
  const { CareerAiDev, Teams, Parts } = boot();
  for (const team of Teams.LIST.filter((t) => Teams.isReal(t))) {
    let fitted = { ...CareerAiDev.worksSetup(team) };
    for (let i = 0; i < 40; i++) {
      const step = CareerAiDev.pickStep(team, fitted, 1e9);
      if (!step) break;
      assert.notEqual(step.cat, "tyres", `${team.id} step ${i} bought ${step.id}`);
      fitted = step.trial;
    }
    assert.equal(fitted.tyres, Parts.getFactorySetup(team).tyres, `${team.id} keeps its works tyre`);
  }
});

test("ATR sliding scale: the constructors' leader develops slowest, last place fastest (#5760)", () => {
  const { CareerAiDev, Teams } = boot();
  const real = Teams.LIST.filter((t) => Teams.isReal(t));
  const n = real.length;
  assert.equal(CareerAiDev.atrScale(1, n), CareerAiDev.ATR_LEAD);
  assert.equal(CareerAiDev.atrScale(n, n), CareerAiDev.ATR_LAST);
  assert.equal(CareerAiDev.atrScale(99, n), CareerAiDev.ATR_LAST, "an unplaced team counts as last");
  for (let p = 2; p <= n; p++) assert.ok(CareerAiDev.atrScale(p, n) > CareerAiDev.atrScale(p - 1, n));
  // Every team on its expected place: base chance 0.30, so the leader rolls under 0.225 and
  // last place under 0.345. A roll of 0.30 develops only the back half of the table.
  const tStand = real.map((t, i) => ({ id: t.id, pos: i + 1 }));
  const expect = new Map(tStand.map((r) => [r.id, r.pos]));
  const career = { year: 2027, aiParts: {} };
  CareerAiDev.developWinter(career, tStand, expect, () => 0.30);
  const developed = tStand.filter((r) => career.aiParts[r.id]).map((r) => r.pos);
  const cut = tStand.filter((r) => 0.30 * CareerAiDev.atrScale(r.pos, n) >= 0.30).map((r) => r.pos);
  assert.deepEqual(developed, cut);
  assert.ok(developed.length && developed[0] > 1 && developed[developed.length - 1] === n,
    "the leader is held back and last place develops");
});

test("makeCars: AI catalog pace stays on the tier ladder after any number of winters (#5760)", () => {
  const run=makeCarsBoot();
  run(`for(var y=0;y<12;y++)CareerAiDev.developWinter(career,Teams.LIST.map((t,i)=>({id:t.id,pos:i+1})),new Map(),()=>0,2027+y);
    makeCars();var ai=cars.filter(c=>c!==player&&Teams.isReal(c.team));`);
  assert.ok(run("ai.length")>10);
  assert.equal(run("ai.filter(c=>c.tierV>TIER_V[0]*(1+1e-12)).map(c=>c.driverId+' '+c.tierV).join()"),"",
    "no AI car is faster than the fastest tier's works car");
  assert.equal(run("Object.values(career.aiParts).filter(b=>b.fitted.tyres==='hypersoft').length"),0);
  // A save that fitted Hyper Soft before the fix keeps the part; its pace lands on the ceiling.
  run(`var wl=Teams.LIST.find(t=>t.id==='williams');career.aiParts={williams:{owned:[],fitted:{...Parts.getFactorySetup(wl),tyres:'hypersoft'}}};
    makeCars();var w=cars.find(c=>c.driverId==='williams:0');`);
  assert.equal(run("w.tierV"),run("TIER_V[wl.tier]*DriverRatings.ladderPace(1e9,wl.tier,TIER_V)"));
});

test("#10998 G246: scrubFitted never restores an owned part past the team cap", () => {
  const { CareerAiDev, Teams, Parts, Regulations, Career } = boot();
  let checked = 0, capped = 0;
  for (const era of Regulations.ERAS) {
    const banned = Regulations.bannedIds(era.id);
    for (const team of Teams.LIST.filter((t) => Teams.isReal(t))) {
      const factory = Parts.getFactorySetup(team);
      for (const cat of Parts.CATALOG) {
        const ban = cat.options.find((o) => banned.has(Regulations.banKey(cat.id, o.id)) && o.id !== factory[cat.id]);
        if (!ban) continue;
        // The team owns every option in the category; a ban forces a scrub of this category.
        Career.setCap(0);   // teamCap falls to the works build's cost
        const cap = CareerAiDev.teamCap(team, {});
        const owned = Object.values(factory).concat(cat.options.map((o) => Parts.ownId(o)));
        const career = { aiParts: { [team.id]: { owned, fitted: Object.assign({}, factory, { [cat.id]: ban.id }) } } };
        Parts.setLegality(Regulations.legalityFor(era.id), era.id);
        CareerAiDev.scrubFitted(career);
        Parts.setLegality(null, "");
        const fitted = career.aiParts[team.id].fitted;
        if (fitted[cat.id] === ban.id) continue;   // nothing affordable beat it
        checked++;
        Parts.setLegality(Regulations.legalityFor(era.id), era.id);
        const cost = Parts.getCost(fitted, team);
        const pricier = cat.options.some((o) => o.id !== ban.id && Parts.isOptionAvailable(o, team) &&
          Parts.getCost(Object.assign({}, fitted, { [cat.id]: o.id }), team) > cap);
        Parts.setLegality(null, "");
        if (pricier) capped++;
        assert.ok(cost <= cap, `${era.id} ${team.id} ${cat.id}: fitted cost ${cost} over cap ${cap}`);
      }
    }
  }
  Career.setCap(2105);
  assert.ok(checked > 0, "some scrub replaced a banned part");
  assert.ok(capped > 0, "some scrub had an owned legal part above the cap to refuse");
});

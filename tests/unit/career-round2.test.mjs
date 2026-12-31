/* career-round2.test.mjs — the round-2 career/season-logic fixes (C1–C5, C9, D6, goal-type hardening,
 * null-team slot), in a VM with the REAL teams.js / driver-ratings.js / career.js / season-cal.js.
 *
 *  C1  the season stamps its calendar (season.calIds): a deploy that adds, drops or reorders circuits
 *      mid-career neither skips nor repeats one.
 *  C2  a beatRival offer names the rival the contract signs (and never the offered team's own driver).
 *  C3  accepting a move displaces the weaker seat of the NEW team whichever seat the player left.
 *  C4  hireDriver(<the sitting hire>) cannot dodge the renewal figure.
 *  C5  the contract goal's reputation counts in THIS winter's market value.
 *  C9  a p:0 result is not a podium.
 *
 * Run: node --test tests/unit/career-round2.test.mjs
 */
import { test } from "node:test";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";

const IDS = ["albert_park", "shanghai", "suzuka", "miami", "montreal", "monaco", "catalunya", "redbull", "silverstone", "spa",
  "hungaroring", "zandvoort", "monza", "madrid", "baku", "sepang", "singapore", "cota", "mexico", "interlagos", "vegas",
  "qatar", "abudhabi", "x1"];

function load(n = 24, realParts = false, objectives = false) {
  const stored = new Map();
  const ctx = vm.createContext({ I18n: i18nStub(),  Math, JSON, Object, Array, String, Number, Date, isNaN, isFinite, console, Set, Map, WeakSet, Infinity, Error });
  ctx.window = ctx;
  ctx.Screens ??= screensStub((id) => ctx.document?.getElementById?.(id) ?? null);   // #7924 m8a
  ctx.GameStore = {
    CAREER_V: 1,
    store: {
      get: (k, d) => (stored.has(k) ? JSON.parse(JSON.stringify(stored.get(k))) : d),
      set: (k, v) => { stored.set(k, JSON.parse(JSON.stringify(v))); return true; },
    },
    seasonDriverId: (t, i) => t + ":" + i,
    migrateCareer: (c) => c,
  };
  ctx.Parts = { getFactorySetup: () => ({}), setLegality() {}, getCost: () => 1000, CATALOG: [], legalityKey: () => "" };
  const list = IDS.slice(0, n).map((id) => ({ id, name: id }));
  // SEASON is its own array (tracks.js filters LIST), so a test can change the calendar without the catalogue.
  ctx.Tracks = { LIST: list, SEASON: list.slice(), seasonIndex(i) { return this.LIST.indexOf(this.SEASON[i]); } };
  for (const f of ["js/core/log.js", "js/core/mat4.js", "js/core/hash32.js", "js/data/teams.js", "js/data/driver-ratings.js",
    ...(realParts ? ["js/physics/consts.js", "js/car/parts.js"] : []),
    "js/career/save-migrate.js", "js/career/regulations.js", "js/career/career-planning.js", "js/career/career-market.js",
    ...(objectives ? ["js/career/career-objectives.js"] : []), "js/career/career.js", "js/career/season-cal.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  ctx.GameStore.CAREER_V = vm.runInContext("SaveMigrate.CAREER_V", ctx);   // the real schema version, not a hand copy
  vm.runInContext('Teams.LIST.push({ id:"custom", name:"MY TEAM", short:"MY", tier:2, custom:true, color:[1,0,0], drivers:[{name:"You",code:"YOU",num:99}], stats:{speed:50,accel:50,cornering:50,braking:50} })', ctx);
  const run = (s) => vm.runInContext(s, ctx);
  return { ctx, run, stored, Career: run("Career"), SeasonCal: run("SeasonCal"), Teams: run("Teams"), DriverRatings: run("DriverRatings") };
}
const started = (opts = {}) => {
  const h = load(opts.n, opts.realParts, opts.objectives);
  // calendar "24": these cases pin the stamp mechanism on Tracks.SEASON, the 24-round
  // set every pre-2026-11-10 save carries (the 2026 REAL default: season-calendar-default.test.mjs).
  h.Career.start(Object.assign({ flavour: "driver", teamId: "haas", seed: 9, calendar: "24" }, opts.start));
  h.Career.engage(true);
  return h;
};
// Production loads career-planning.js: a save whose stamped circuit is gone is PROTECTED on load (read-only,
// saves refused with "calendar-unavailable") and only an explicit adopt drops and remaps it.
const adoptAfterLoad = (h) => {
  assert.ok(h.Career.planning().protection(), "a load with a missing stamped circuit is calendar-protected");
  h.Career.save();
  assert.equal(h.Career.saveStatus().reason, "calendar-unavailable", "a protected save refuses writes");
  assert.equal(h.Career.inCareer(), false, "a protected save is not an engaged career");
  const ok = h.Career.planning().adopt();
  assert.equal(ok, true, "explicit adoption succeeds: " + JSON.stringify(h.Career.saveStatus()));
  assert.equal(h.Career.planning().protection(), null);
};
const raced = (h) => h.run("Tracks.LIST")[h.Career.trackIndex()].id;

test("NEW CAREER name oninput clears draftFieldErr before the next pane rebuild", () => {
  const src = readFileSync(join(ROOT, "js/career/career-setup-ui.js"), "utf8");
  const start = src.indexOf("    const addField = (label, value, maxlen, onInput, type, errKey) => {");
  const end = src.indexOf('    addField("NAME", draft.name, 22', start);
  const addFieldFn = src.slice(start, end);
  const ctx = vm.createContext({
    console, draft: { name: "" }, draftFieldErr: { name: "Enter a name" },
    el: (t, c, text = "") => ({
      className: c, textContent: text, children: [], attrs: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(x) { this.children.push(x); return x; },
      append(...xs) { xs.forEach((x) => this.appendChild(x)); },
    }),
    form: { appendChild() {} },
    document: { createElement: () => {
      const n = { value: "", type: "text", className: "", oninput: null, attrs: {} };
      n.setAttribute = (k, v) => { n.attrs[k] = v; };
      n.getAttribute = (k) => n.attrs[k] ?? null;
      return n;
    } },
  });
  ctx.globalThis = ctx;
  vm.runInContext(`const draft = globalThis.draft; let draftFieldErr = globalThis.draftFieldErr;
const ctx = { fieldErr: () => draftFieldErr };
const err = ctx.fieldErr() || {};
${addFieldFn}
const paint = () => addField("NAME", draft.name, 22, (v) => { draft.name = v; }, "text", "name");
globalThis.stale = paint();
globalThis.staleHadErr = globalThis.stale.getAttribute("aria-invalid");
globalThis.stale.value = "Test Driver";
globalThis.stale.oninput();
globalThis.fresh = paint();
`, ctx, { filename: absSrc("js/career/career-setup-ui.js") });
  assert.equal(ctx.staleHadErr, "true");
  assert.equal(ctx.draftFieldErr.name, undefined);
  assert.equal(ctx.fresh.getAttribute("aria-invalid"), null);
  assert.ok(!ctx.stale.parentElement?.children?.some((n) => n.textContent === "Enter a name"));
});

// This build is obtainable through the garage in the OPEN era. The 2030
// POWERTRAIN FREEZE bans by stat class (#5038), so Aston Martin's own
// sig_astonmartin_ers (full_attack's twin) and hydro_synth go too: its works-based
// cap falls from 1740 to 1335 (1530 when a twin could dodge the ban).
const CAP_BUILD = {
  engine: "stock", aero: "minimal", suspension: "carbon_pushrods", brakes: "brembo_evo",
  tyres: "hypersoft", ers: "sig_astonmartin_ers", gearbox: "seamless_shift", fuel: "hydro_synth",
  exhaust: "hyper_scav", floor: "venturi", cockpit: "full_shroud", wheels: "works_rim",
};
function capCareer() {
  const h = started({ realParts: true, start: { teamId: "astonmartin" } });
  const c = h.Career.data();
  c.year = 2029; c.deal.left = 2;
  c.fitted = { ...CAP_BUILD };
  c.owned = [...new Set([...c.owned, ...Object.values(CAP_BUILD)])];
  return { ...h, c, Parts: h.run("Parts"), team: h.Teams.LIST.find(t => t.id === c.team) };
}

test("an era cap fall refits only researched parts and persists a legal budget without spending", () => {
  const h = capCareer(), { c, Career, Parts, team } = h;
  const owned = [...c.owned], money = c.money;
  assert.equal(Parts.getCost(c.fitted, team), 1740);
  assert.equal(Career.budget(), 1740);
  c.season.round = Career.roundsTotal();
  Career.rollover();
  assert.equal(Career.budget(), 1335);
  assert.ok(Parts.getCost(c.fitted, team) <= Career.budget(), "the effective race build obeys the new cap");
  assert.deepEqual([...c.owned], owned, "research is never confiscated");
  assert.equal(c.money, money, "refitting owned parts is free");
  for (const opt of Object.values(Parts.resolveSetup(c.fitted, team).options)) {
    assert.ok(!opt.cost || owned.includes(opt.id), "no unresearched replacement");
  }
  const fitted = JSON.stringify(c.fitted);
  assert.equal(JSON.stringify(h.stored.get("career.driver.0").fitted), fitted);
  Career.load();
  assert.equal(JSON.stringify(Career.data().fitted), fitted, "reload cannot restore the over-cap build");
});

test("activating an old over-cap save repairs fitting; inactive reads and valid fits stay untouched", () => {
  const h = capCareer(), { Career, Parts, team } = h;
  h.c.year = 2030; Career.engage(false); Career.save();
  const before = JSON.stringify(h.c.fitted), owned = JSON.stringify(h.c.owned), money = h.c.money;
  Career.load();
  assert.equal(JSON.stringify(Career.data().fitted), before, "a loaded save does not impose career rules on free play");
  Career.engage(true);
  const c = Career.data(), fitted = c.fitted;
  assert.ok(Parts.getCost(fitted, team) <= Career.budget());
  assert.equal(JSON.stringify(c.owned), owned);
  assert.equal(c.money, money);
  assert.equal(JSON.stringify(h.stored.get("career.driver.0").fitted), JSON.stringify(fitted));
  Career.engage(true);
  assert.strictEqual(c.fitted, fitted, "a valid fitting is not replaced");
  assert.equal(JSON.stringify(c.fitted), JSON.stringify(h.stored.get("career.driver.0").fitted));
});

test("slot activation normalizes an old fitting without touching ownership or automatically restoring it later", () => {
  const h = capCareer(), { Career, Parts, team } = h;
  const incoming = JSON.parse(JSON.stringify(h.c));
  incoming.year = 2030;
  h.stored.set("career.driver.1", incoming);
  Career.useSlot("driver", 1);
  const c = Career.data(), fitted = JSON.stringify(c.fitted);
  assert.ok(Parts.getCost(c.fitted, team) <= Career.budget());
  assert.deepEqual([...c.owned], incoming.owned);
  assert.equal(JSON.stringify(h.stored.get("career.driver.1").fitted), fitted);
  c.budgetLvl = 3; Career.engage(true);
  assert.equal(JSON.stringify(c.fitted), fitted, "a higher cap lets the player choose what to refit");
});

test("budget repair preserves a banned stored id whose resolved category costs nothing", () => {
  const h = capCareer(), { Career, Parts, team } = h;
  h.c.year = 2030;
  h.c.fitted.fuel = "custom_formula";
  h.c.owned.push("custom_formula");
  const banned = h.run('Regulations.bannedIds("powertrain")');
  assert.ok(banned.has("fuel:custom_formula"));
  Career.engage(true);
  assert.equal(h.c.fitted.fuel, "custom_formula", "the shelved choice is not erased by a cap repair");
  assert.ok(Parts.getCost(h.c.fitted, team) <= Career.budget());
  assert.ok(h.c.owned.includes("custom_formula"));
  const fitted = JSON.stringify(h.c.fitted);
  Career.engage(true);
  assert.equal(JSON.stringify(h.c.fitted), fitted, "repair is deterministic and idempotent");
});

// ---- C1 ---------------------------------------------------------------------------------------
test("C1: start() stamps the calendar by id", () => {
  const h = started();
  assert.deepEqual(Array.from(h.Career.data().season.calIds), IDS);
});

test("C1: a circuit dropped from Tracks.SEASON mid-career does not skip the next race or shorten the season", () => {
  const h = started();
  h.Career.data().season.round = 12;
  assert.equal(raced(h), "monza");
  h.run("Tracks.SEASON.splice(5,1)");               // a deploy flips Monaco to `classic`
  assert.equal(raced(h), "monza", "the next race is still Monza");
  assert.equal(h.Career.roundsTotal(), 24);
  assert.equal(h.Career.seasonDone(), false);
  assert.equal(h.Career.state().rounds, 24);
});

test("C1: circuits inserted earlier in Tracks.SEASON do not repeat the one just raced", () => {
  const h = started();
  h.Career.data().season.round = 12;
  h.run("Tracks.SEASON.splice(5,0,{id:'n1',name:'n1'},{id:'n2',name:'n2'})");
  assert.equal(raced(h), "monza");
  assert.equal(h.Career.roundsTotal(), 24);
  h.Career.data().season.round = 24;
  assert.equal(h.Career.seasonDone(), true, "the finale is where the season began, not where the build ends");
});

test("C1: SeasonCal.list() in the career flow follows the stamped calendar", () => {
  const h = started();
  h.SeasonCal.engage("career");
  h.run("Tracks.SEASON.splice(0,3)");
  assert.equal(h.SeasonCal.rounds(), 24);
  assert.equal(h.SeasonCal.track(0).id, "albert_park");
});

test("C1: a save without a stamp adopts the current calendar on load; rollover re-stamps", () => {
  const h = started();
  const c = h.Career.data();
  delete c.season.calIds;
  h.Career.save();
  h.Career.load();
  assert.deepEqual(Array.from(h.Career.data().season.calIds), IDS);
  h.run("Tracks.SEASON.splice(5,1)");
  h.Career.data().season.round = 24;
  h.Career.rollover();
  assert.equal(h.Career.data().season.calIds.length, 23, "next season runs this build's calendar");
  assert.equal(h.Career.roundsTotal(), 23);
});

test("C1: a stamped circuit this build no longer knows is dropped and the round remapped like SeasonCal.resume", () => {
  const h = started();
  const c = h.Career.data();
  c.season.round = 8;                                // 8 raced: albert_park .. redbull
  c.season.roundPts = { "haas:0": [1, 2, 3, 4, 5, 6, 7, 8] };
  c.results = [{ r: 5, p: 3, pts: 15 }, { r: 7, p: 1, pts: 25 }];
  h.Career.save();
  h.run("Tracks.LIST.splice(5,1); Tracks.SEASON.splice(5,1)");   // Monaco is gone entirely
  h.Career.load();
  adoptAfterLoad(h);
  const s = h.Career.data().season;
  assert.equal(s.calIds.length, 23);
  assert.equal(s.calIds.includes("monaco"), false);
  assert.equal(s.round, 7, "one of the eight raced rounds no longer exists");
  assert.deepEqual(Array.from(s.roundPts["haas:0"]), [1, 2, 3, 4, 5, 7, 8]);
  assert.deepEqual(Array.from(h.Career.data().results, (r) => r.r), [undefined, 6], "removed results cannot impersonate a remaining round");
  assert.equal(h.Career.data().results[0].archivedCircuit, "monaco");
  assert.equal(raced(h), "silverstone", "the next race is still the circuit after the last one raced");
});

test("removed raced circuits retain achievements through migration, reload and rollover", () => {
  const h = started();
  const c = h.Career.data(), me = c.team + ":" + c.seat;
  c.season.round = 8;
  c.season.pts[me] = 40;
  c.results = [{ r: 5, p: 1, pts: 25 }, { r: 7, p: 3, pts: 15 }];
  h.Career.save();
  h.run("Tracks.LIST.splice(5,1); Tracks.SEASON.splice(5,1)");
  h.Career.load();
  adoptAfterLoad(h);
  assert.equal(h.Career.slots("driver")[0].wins, 1);
  assert.equal(h.Career.data().season.pts[me], 40);
  const rows = h.Career.data().results;
  assert.equal(rows.length, 2);
  assert.equal("r" in rows[0], false);
  h.ctx.savedForMigration = h.Career.data();
  h.run("SaveMigrate.migrateCareer(savedForMigration)");
  assert.equal("r" in rows[0], false, "migration must not coerce an archived round to zero");
  h.Career.save(); h.Career.load();
  assert.equal(h.Career.data().results.length, 2, "reload retains archived achievements");
  h.ctx.document = makeDom().document;
  for (const f of ["js/ui/dom.js", "js/career/experience.js"]) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), h.ctx);
  h.ctx.currentCareer = h.Career.data();
  assert.equal(h.run("CareerExperience.calendar(currentCareer, Career.calendar())[0].result"), null,
    "archived win must never appear as round zero's result");
  h.run("Tracks.LIST.splice(6,1); Tracks.SEASON.splice(6,1)");
  h.Career.save(); h.Career.load();
  adoptAfterLoad(h);
  assert.deepEqual(Array.from(h.Career.data().results, (r) => r.archivedCircuit), ["monaco", "redbull"],
    "a second calendar contraction preserves both historical races");
  h.Career.data().season.round = h.Career.roundsTotal();
  h.Career.rollover();
  assert.equal(h.Career.data().tally.wins, 1);
  assert.equal(h.Career.data().tally.podiums, 2);
  assert.equal(h.Career.data().tally.pts, 40);
  assert.equal(h.Career.data().history.at(-1).wins, 1);
});

for (const changedAfterRender of [false, true]) test(`unsupported career card keeps the picker and never opens the previous career (foreign change: ${changedAfterRender})`, () => {
  const h = started(), dom = makeDom(), messages = [];
  const previous = h.Career.data(), key = "career.driver.1";
  const future = { v: 999, flavour: "driver", team: "haas" };
  h.stored.set(key, changedAfterRender ? JSON.parse(JSON.stringify(previous)) : future);
  h.ctx.GameStore.store.keyRevision = () => "unchanged";
  h.ctx.document = dom.document;
  h.ctx.ScrollFade = { refresh() {} };
  for (const f of ["js/ui/dom.js", "js/career/career-guide.js", "js/career/career-setup-ui.js", "js/career/career-ui.js"]) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), h.ctx);
  let opened = 0;
  const ui = h.run("CareerScreen").create({ $: dom.byId, els: { overlay: dom.byId("overlay") },
    openCareer() { opened++; }, announce: (msg) => messages.push(msg) });
  ui.openSlots("title");
  const button = dom.byId("cr-left").querySelectorAll(".cr-slot-main")[1];
  assert.ok(button, "real slot card is rendered");
  if (changedAfterRender) h.stored.set(key, future);
  button.onclick();
  assert.equal(opened, 0);
  assert.equal(h.Career.data(), previous);
  assert.equal(h.Career.slot().i, 0);
  assert.deepEqual(messages, ["UPDATE REQUIRED"]);
  ui.build();
  assert.equal(dom.byId("cr-title").textContent, "CAREER MODES", "failed entry retains picker state");
});

test("C1: the hub's NEXT RACE card names the circuit Career.trackIndex() will load, after the calendar changed", () => {
  const h = started();
  h.Career.data().season.round = 12;
  h.run("Tracks.SEASON.splice(5,1)");
  h.ctx.document = makeDom().document;
  for (const f of ["js/ui/dom.js", "js/career/experience.js"]) vm.runInContext(readFileSync(join(ROOT, f), "utf8"), h.ctx, { filename: absSrc(f) });
  const card = vm.runInContext("CareerExperience", h.ctx).raceBrief({ cssCol: () => "#fff" }, h.Career.data(), { rounds: h.Career.roundsTotal(), obj: null }, null);
  const named = card.querySelector(".cr-nr-name").textContent;
  assert.equal(named, raced(h));
  assert.equal(named, "monza");
  assert.equal(card.querySelector("img").alt, "monza circuit", "next-race still identifies its circuit to assistive technology");
});

test("the slot chooser reports contract decisions without switching the current career", () => {
  const { Career } = started();
  const current = Career.slot();
  const first = () => Career.slots("driver")[0];
  assert.equal(first().pendingOffers, false);
  Career.data().offers = [{ teamId: "alpine", years: 1, salary: 100, goal: { type: "champPos", value: 5 } }];
  Career.save();
  assert.equal(first().pendingOffers, true);
  assert.deepEqual(Career.slot(), current);
  assert.equal(Career.slots("driver")[1].used, false);
});

// ---- C2 ---------------------------------------------------------------------------------------
test("C2: a beatRival move offer signs the rival it printed, and never names the offered team's own driver", () => {
  let tested = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const h = started({ start: { seed } });
    const c = h.Career.data();
    c.rep = 95; c.season.round = 24;
    h.Career.rollover();
    for (const o of c.offers) {
      if (o.goal.type !== "beatRival") continue;
      assert.notEqual(o.goal.value.split(":")[0], o.teamId, "seed " + seed + ": the rival is not the offered team's driver");
    }
    const i = c.offers.findIndex((o) => o.teamId !== c.team && o.goal.type === "beatRival");
    if (i < 0) continue;
    tested++;
    const printed = c.offers[i].goal.value;
    assert.equal(h.Career.acceptOffer(i).goal.value, printed, "seed " + seed);
  }
  assert.ok(tested >= 10, "the sweep must exercise move offers (" + tested + ")");
});

test("C2: a hostile offer goal type is stored as champPos, not as 'constructor'", () => {
  const h = started();
  const c = h.Career.data();
  c.offers = [{ teamId: "alpine", years: 1, salary: 50, goal: { type: "constructor", value: 3 } },
              { teamId: "williams", years: 1, salary: 50, goal: { type: "__proto__", value: 3 } }];
  assert.doesNotThrow(() => h.Career.setAmbition(2));
  assert.equal(c.offers[0].goal.type, "champPos");
  const deal = h.Career.acceptOffer(0);
  assert.equal(deal.goal.type, "champPos");
});

// ---- C3 ---------------------------------------------------------------------------------------
test("C3: the player takes the weaker seat of the new team whichever seat they left", () => {
  for (const target of ["alpine", "williams", "cadillac", "mercedes", "ferrari"]) {
    const took = [];
    for (const oldSeat of [0, 1]) {
      const h = started({ start: { seed: 11, seat: oldSeat } });
      const c = h.Career.data();
      const t = h.Teams.LIST.find((x) => x.id === target);
      c.offers = [{ teamId: target, years: 1, salary: 100, goal: { type: "champPos", value: 5 } }];
      h.Career.acceptOffer(0);
      const r = (i) => h.DriverRatings.overall(h.DriverRatings.get(t.drivers[i].code, t.tier, null));
      assert.equal(c.seat, r(0) <= r(1) ? 0 : 1, target + " from seat " + oldSeat);
      took.push(c.seat);
    }
    assert.equal(took[0], took[1], target);
  }
});

// ---- C4 ---------------------------------------------------------------------------------------
test("C4: hireDriver(the sitting hire) is refused, so renewal cannot be dodged and development survives", () => {
  const h = started({ start: { flavour: "myteam", teamId: "custom", hire: "FER2" } });
  const c = h.Career.data();
  assert.equal(c.roster[0].code, "FER2");
  c.roster[0].pending = { kind: "renew", ask: 138 };
  c.dev["custom:1"] = { pace: 3 };
  assert.equal(h.Career.hireDriver("FER2", 1), false);
  assert.deepEqual(Object.assign({}, c.dev["custom:1"]), { pace: 3 });
  assert.equal(c.roster[0].pending.ask, 138);
  assert.equal(h.Career.hireDriver("LNQ", 1), true, "a different free agent is still hireable");
});

// ---- C5 ---------------------------------------------------------------------------------------
test("C5: a met contract goal's reputation counts in this winter's market value", () => {
  // Player last on points at rep 74: mv = 37 before the goal, 39.5 after +5. A tier-3 team's bar is 38.
  let tier3Offers = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const h = started({ start: { seed } });
    const c = h.Career.data();
    c.rep = 74;
    c.deal.left = 1;
    c.deal.goal = { type: "champPos", value: 22 };
    c.deal.ambition = 1;
    for (const s of h.run("Teams.LIST").flatMap((t) => (t.drivers || []).map((d, i) => t.id + ":" + i))) c.season.pts[s] = 100;
    c.season.pts["haas:0"] = 0;
    c.season.round = 24;
    h.Career.rollover();
    tier3Offers += c.offers.filter((o) => o.teamId !== "haas" && h.Teams.LIST.find((t) => t.id === o.teamId).tier === 3).length;
  }
  assert.ok(tier3Offers > 0, "the +rep from the met goal must reach this winter's offers");
});

// ---- C9 ---------------------------------------------------------------------------------------
test("C9: a p:0 result row is not a podium", () => {
  const h = started();
  const c = h.Career.data();
  c.results = [{ r: 0, p: 0, pts: 0 }, { r: 1, p: 2, pts: 18 }, { r: 2, p: 4, pts: 12 }];
  c.season.round = 24;
  h.Career.rollover();
  assert.equal(c.history[c.history.length - 1].podiums, 1);
});

// ---- D6 / slot card ---------------------------------------------------------------------------
test("D6: NEW CAREER accepts number 1 (0 and blank stay 99)", () => {
  for (const [num, want] of [[1, 1], [2, 2], [0, 99], [100, 99], [undefined, 99]]) {
    const h = load();
    h.Career.start({ flavour: "driver", teamId: "haas", seed: 3, num });
    assert.equal(h.Career.data().driver.num, want, "num " + num);
  }
});

test("a slot whose team is null still describes itself with strings (the CAREER MODES card upper-cases it)", () => {
  const h = started();
  const c = JSON.parse(JSON.stringify(h.Career.data()));
  c.team = null;
  h.ctx.GameStore.store.set("career.driver.1", c);
  const row = h.Career.slots("driver").find((s) => s.i === 1);
  assert.equal(row.used, true);
  assert.equal(row.teamName, "", "a null team describes itself as an empty name, not \"null\"");
});

test("calendar protection: a save naming a retired circuit loads read-only, refuses engage and writes, and keeps its stamped calendar", () => {
  const h = started();
  const c = h.Career.data();
  c.season.round = 8;
  h.Career.save();
  const before = JSON.stringify(h.stored.get("career.driver.1") || [...h.stored.values()][0]);
  h.run("Tracks.LIST.splice(5,1); Tracks.SEASON.splice(5,1)");
  h.Career.load();
  const prot = h.Career.planning().protection();
  assert.ok(prot, "protected on default load");
  assert.deepEqual(Array.from(prot.missing), ["monaco"]);
  h.Career.engage(true);
  assert.equal(h.Career.inCareer(), false, "engage is refused under calendar protection");
  h.Career.save();
  assert.equal(h.Career.saveStatus().reason, "calendar-unavailable");
  assert.equal(h.Career.data().season.calIds.length, 24, "the stamped calendar is untouched until explicit adoption");
  assert.equal(h.Career.data().season.round, 8);
  assert.equal(JSON.stringify(h.stored.get("career.driver.1") || [...h.stored.values()][0]), before, "the stored save is not rewritten");
});

// ── economy paths players hit (L18 / C1-17): facility, grants, free money, tier maths, renewals, countback ──

test("facility upgrades charge the geometric ladder, refuse when short or maxed, and cost nothing under free money", () => {
  const h = started();
  const { Career } = h, c = Career.data();
  const costs = [];
  for (let lvl = 0; lvl < Career.FACILITY_MAX; lvl++) {
    c.facility = lvl;
    costs.push(Career.facilityCost());
  }
  assert.equal(costs[0], 3000, "level 0 costs the base");
  for (let i = 1; i < costs.length; i++) assert.ok(costs[i] > costs[i - 1] * 1.5 && costs[i] % 50 === 0, `level ${i} costs ~1.6x the last in 50s (${costs[i]})`);
  c.facility = 0; c.money = costs[0] - 1;
  assert.equal(Career.upgradeFacility(), false, "one credit short buys nothing");
  assert.equal(c.facility, 0); assert.equal(c.money, costs[0] - 1);
  c.money = costs[0] + 123;
  assert.equal(Career.upgradeFacility(), true);
  assert.equal(c.facility, 1); assert.equal(c.money, 123, "the price is deducted, the change stays");
  assert.equal(Career.facilityDiscount(), Career.FACILITY_DISCOUNT_MAX / 8, "one level takes 5% off research");
  Career.freeMoney(true);
  c.money = 0;
  assert.equal(Career.upgradeFacility(), true, "free money buys the upgrade with an empty purse");
  assert.equal(c.facility, 2); assert.equal(c.money, 0, "and charges nothing");
  Career.freeMoney(false);
  c.facility = Career.FACILITY_MAX; c.money = 1e9;
  assert.equal(Career.facilityCost(), null, "the top level has no price");
  assert.equal(Career.upgradeFacility(), false, "and cannot be bought past the cap");
  assert.equal(c.money, 1e9);
});

test("grant credits the balance: the default amount, an explicit one, never a zero or negative one; nothing without a career", () => {
  const h = load();
  assert.equal(h.Career.grant(10), null, "no career loaded, no grant");
  const g = started(), c = g.Career.data();
  const m0 = c.money;
  assert.equal(g.Career.grant(), m0 + g.Career.GRANT, "no amount grants the default");
  assert.equal(g.Career.grant(50), m0 + g.Career.GRANT + 50);
  // #7366 (#7310 R4): `Number(n) || GRANT` made grant(0) grant 5000, and a
  // negative grant reported success; both are refusals now.
  assert.equal(g.Career.grant(0), null, "a zero grant is not the default");
  assert.equal(g.Career.grant(-900), null, "a negative grant is refused");
  assert.equal(g.Career.grant("x"), null, "so is a non-number");
  assert.equal(c.money, m0 + g.Career.GRANT + 50);
});

test("tierFinish / expectedFinish: the stronger the tier the better the expected finish, reputation shifts it, both stay on the grid", () => {
  const h = started(), { Career } = h, c = Career.data();
  for (let tier = 0; tier <= 4; tier++) assert.equal(Career.tierFinish({ tier }), 2 + tier * 4);
  c.rep = 50;
  assert.equal(Career.expectedFinish({ tier: 2 }), Career.tierFinish({ tier: 2 }), "rep 50 is neutral");
  c.rep = 100;
  assert.ok(Career.expectedFinish({ tier: 2 }) < Career.tierFinish({ tier: 2 }), "a famous driver is expected higher");
  c.rep = 0;
  assert.ok(Career.expectedFinish({ tier: 2 }) > Career.tierFinish({ tier: 2 }), "an unknown one lower");
  c.rep = 100; assert.equal(Career.expectedFinish({ tier: 0 }), 1, "clamped at P1");
  c.rep = 0; assert.equal(Career.expectedFinish({ tier: 40 }), 22, "clamped at the back of the grid");
});

test("renewHire pays the PENDING figure, clamps the term to 1..3 years, and refuses without a renew offer", () => {
  const h = started({ start: { flavour: "myteam", teamId: "custom" } }), { Career } = h, c = Career.data();
  const hire = c.roster[0];
  assert.equal(Career.renewHire(2), false, "no pending offer, nothing to renew");
  hire.salary = 100; hire.left = 0; hire.pending = { kind: "left", ask: 0 };
  assert.equal(Career.renewHire(2), false, "a hire who is leaving cannot be renewed");
  hire.pending = { kind: "renew", ask: 777 };
  assert.equal(Career.renewHire(9), true);
  assert.equal(hire.salary, 777, "the renewal figure, not the old salary or the base ask");
  assert.equal(hire.left, 3, "terms clamp to 3 years");
  assert.equal(hire.pending, null);
  hire.pending = { kind: "renew", ask: 800 };
  Career.renewHire(0);
  assert.equal(hire.left, 1, "no term defaults to one year");
});

test("constructors' countback: equal points rank by the best finishes of BOTH cars, then tier, then id", () => {
  const h = started(), { SeasonCal } = h;
  // Ids are chosen so the alphabetical fallback would give the OPPOSITE order to the countback.
  const season = { teamPts: { zed: 40, mid: 40, cee: 40, aye: 40 },
    finishes: { "zed:0": [1], "zed:1": [0, 0, 1], "mid:0": [0, 2], "mid:1": [0, 1], "cee:0": [0, 0, 4], "aye:0": [0, 0, 4] } };
  const order = ["aye", "cee", "mid", "zed"].sort((x, y) => SeasonCal.rankTeams(season, x, y));
  assert.deepEqual(order, ["zed", "mid", "aye", "cee"],
    "a win beats any number of seconds, then more seconds, then (a full tie) the stable id order");
  assert.ok(SeasonCal.rankTeams({ teamPts: { x: 5, y: 9 } }, "x", "y") > 0, "points still decide first");
});

test("Career.owned() is memoised: 100 reads walk the catalog once; a research invalidates (perf hunt 9)", () => {
  const h = started();
  let walks = 0;
  const opts = [{ id: "free_a", cost: 0 }, { id: "paid_b", cost: 50 }];
  h.ctx.Parts.CATALOG = [{ id: "engine", get options() { walks++; return opts; } }];
  const team = h.Career.data().team;
  let s = null;
  for (let i = 0; i < 100; i++) s = h.Career.owned(team);
  assert.equal(walks, 1, "one catalog walk (one Set built) for 100 unchanged reads");
  assert.equal(s.has("free_a"), true, "cost-0 options are owned");
  assert.equal(s.has("paid_b"), false);
  h.Career.data().owned.push("paid_b");
  const s2 = h.Career.owned(team);
  assert.equal(walks, 2, "a pushed id rebuilds the set");
  assert.equal(s2.has("paid_b"), true);
  assert.equal(h.Career.owned("not_my_team"), null, "another team is still null");
});

test("Career.clear() drops the live slot's setup sheets, like deleteSlot (#10656 K4)", () => {
  const h = started();
  const store = h.ctx.GameStore.store;
  const set = store.set;
  store.set = (k, v) => (v === undefined ? (h.stored.delete(k), true) : set(k, v));
  store.knownKeys = () => [...h.stored.keys()];
  const [f, i] = String(store.get("careerSlot", "driver:0")).split(":");
  const mine = `careerSetup.${f}.${i}.x`, other = `careerSetup.${f}.${(+i + 1) % 3}.x`;
  h.stored.set(mine, { wing: 3 }); h.stored.set(other, { wing: 4 });
  assert.equal(h.Career.clear().ok, true);
  assert.equal(h.stored.has(mine), false, "the cleared slot's sheet is gone");
  assert.equal(h.stored.has(other), true, "another slot's sheet is kept");
});

for (const mode of ["expiring", "multi-year", "myteam", "final"]) test(`Review Season preserves the slot and circuit until confirmed: ${mode}`, () => {
  const h = started({ realParts: true, objectives: true, start: mode === "myteam" ? { flavour: "myteam", teamId: "custom", hire: "FER2" } : {} });
  const { Career, ctx, stored } = h, c = Career.data(), dom = makeDom();
  if (mode !== "myteam") c.deal.left = mode === "multi-year" ? 2 : 1;
  if (mode === "final") c.tally = { ...Career.tallyOf(c), seasons: Career.CAREER_SEASONS - 1 };
  h.SeasonCal.engage("career");
  c.season.round = Career.roundsTotal() - 1;
  const player = { team: { id: c.team }, driverId: ctx.GameStore.seasonDriverId(c.team, c.seat),
    finished: true, retired: false, cuts: 0, penalty: 0, gridPos: 1 };
  assert.ok(Career.scoreRound([player], player, null, null)?.save.durable);
  assert.equal(c.results.length, 1);
  stored.set("season", { round: 3 });
  ctx.document = dom.document;
  ctx.ScrollFade = { refresh() {} };
  for (const f of ["js/ui/dom.js", "js/career/career-guide.js", "js/career/career-setup-ui.js", "js/career/career-ui.js"])
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  const G = { $: dom.byId, els: { overlay: dom.byId("overlay") }, trackIdx: Career.trackIndex(), cssCol: () => "#fff", season: c.season };
  const ui = h.run("CareerScreen").create(G);
  ui.openHub();
  const snapshot = () => JSON.stringify([Career.data(), [...stored], G.trackIdx]);
  const before = snapshot(), year = c.year;
  assert.equal(G.trackIdx, 23);
  const review = () => {
    assert.equal(G.$("cr-go").textContent, "REVIEW SEASON");
    G.$("cr-go").onclick();
    assert.equal(snapshot(), before);
    assert.equal(G.$("co-back").textContent, "BACK");
    assert.ok(G.$("co-body").querySelectorAll(".cr-row-v").some(n => n.textContent === "P1 · 25 pts"));
    const begin = G.$("co-body").querySelectorAll("button").at(-1);
    assert.equal(begin.textContent, mode === "final" ? "FINISH CAREER" : "BEGIN NEXT SEASON");
    return begin;
  };
  review();
  G.$("co-back").onclick();
  assert.equal(snapshot(), before);
  const begin = review();
  ctx.GameStore.store.write = () => ({ ok: false, durable: false, reason: "quota" });
  begin.onclick();
  assert.equal(Career.saveStatus().reason, "quota");
  assert.equal(snapshot(), before);
  assert.equal(G.season, c.season);
  delete ctx.GameStore.store.write;
  begin.onclick();
  assert.equal(c.history.at(-1).year, year);
  assert.equal(c.history.at(-1).wins, 1);
  assert.equal(c.history.at(-1).podiums, 1);
  assert.equal(G.trackIdx, 0);
  assert.equal(!!c.ended, mode === "final");
  assert.equal(!!c.offers.length, mode === "expiring");
  assert.deepEqual(stored.get("season"), { round: 3 });
  if (mode === "expiring") {
    G.$("co-back").onclick();
    assert.equal(G.$("cr-go").textContent, "REVIEW CONTRACT OFFERS");
    const after = snapshot();
    G.$("cr-go").onclick();
    assert.equal(snapshot(), after);
    assert.equal(G.$("co-back").textContent, "DECIDE LATER");
  }
});

test("#16090: a real rollover leaves the Driver Rating's race points where they were", () => {
  const h = started(), { Career } = h, c = Career.data();
  h.run(readFileSync(join(ROOT, "js/career/licence.js"), "utf8"));
  const facts = () => JSON.parse(JSON.stringify(h.run("DriverLicence.collect(null, { career: Career.data() }).races")));
  const row = (r, p, dnf = null) => ({ r, p, pts: 0, dnf });
  c.results = [row(0, 1), row(1, 1), row(2, 3), row(3, 9), row(4, 2, "engine"), row(5, 18, "crash")];
  const before = facts();
  assert.deepEqual([before.wins, before.podiums, before.points], [2, 4, 6]);
  c.season.round = Career.roundsTotal();
  Career.rollover();
  assert.equal(Career.data().results.length, 0, "the winter closed the season");
  assert.deepEqual([facts().wins, facts().podiums, facts().points], [2, 4, 6]);
});

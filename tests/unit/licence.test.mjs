/* licence.test.mjs — DRIVER RATING, Super Licence tiers, trophy cabinet (#13595).
 *
 * Pure rules over facts the game already stores. VM-loads DriverLicence with a
 * fake store so rating bounds, tier checklists, cosmetic-only unlocks, cabinet
 * listing, and SaveMigrate.migrateLicence are covered without a browser.
 *
 * Run: node --test tests/unit/licence.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { realCareer } from "../helpers/real-career.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";

const host = (v) => JSON.parse(JSON.stringify(v));

function fakeStore(init) {
  const data = { ...(init || {}) };
  return {
    data,
    get: (k, fb) => (Object.prototype.hasOwnProperty.call(data, k) ? data[k] : fb),
    set: (k, v) => { data[k] = v; },
  };
}

function load(init, extras) {
  const store = fakeStore(init);
  const ctx = vm.createContext({
    Math, JSON, Object, Array, String, Number, Date, Map, Set, isFinite, console,
    GameStore: { store }, ...(extras || {}),
  });
  seedSaveMigrate(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/core/mat4.js"), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
  vm.runInContext(readFileSync(join(ROOT, "js/career/licence.js"), "utf8"), ctx, { filename: absSrc("js/career/licence.js") });
  return { L: vm.runInContext("DriverLicence", ctx), SM: vm.runInContext("SaveMigrate", ctx), store };
}

const emptyFacts = () => ({
  medals: { circuits: 0, points: 0, gold: 0 },
  drills: { gold: 0, silver: 0, bronze: 0, n: 0, mastered: 0, points: 0 },
  badges: { firstWin: false, podium: false, pole: false, fastest: false, clean: false, streakBadge: false, tour: false, venues: 0, got: {} },
  streak: 0,
  races: { wins: 0, podiums: 0, finishes: 0, points: 0 },
});

test("rating stays inside 0–99 for empty, corrupt, and stacked facts", () => {
  const { L } = load();
  assert.equal(L.ratingOf(emptyFacts()), 0);
  assert.equal(L.ratingOf(null), L.ratingOf(L.collect(fakeStore())), "missing facts collect as empty");
  const maxed = emptyFacts();
  maxed.medals = { circuits: 40, points: 32, gold: 20 };
  maxed.drills = { gold: 20, silver: 0, bronze: 0, n: 20, mastered: 20, points: 20 };
  maxed.badges = { firstWin: true, podium: true, pole: true, fastest: true, clean: true, streakBadge: true, tour: true, venues: 24, got: {} };
  maxed.streak = 40;
  maxed.races = { wins: 20, podiums: 20, finishes: 20, points: 14 };
  const hi = L.ratingOf(maxed);
  assert.ok(hi >= 0 && hi <= 99, "stacked facts clamp to 99, got " + hi);
  assert.equal(hi, 99);
  const junk = L.collect(fakeStore({
    "ttMedals.v1": "nope",
    "daily.v1": { streak: { count: "x" } },
    badges: { got: { first_win: "no" } },
    "learnMedals.v1": [],
    circuitMastery: { version: 2, entries: [{ completed: 1 }] },
  }));
  assert.equal(L.ratingOf(junk), 0);
});

test("tier thresholds and checklists climb ROOKIE → LEGEND only when every item is met", () => {
  const { L } = load();
  const f = emptyFacts();
  assert.equal(L.tierOf(f, 0), "rookie");
  assert.equal(L.checksFor("club", f, 0).every((c) => c.ok), false);

  f.badges.firstWin = true;
  f.medals.circuits = 2;
  assert.equal(L.tierOf(f, 9), "rookie", "rating 9 stays ROOKIE even with a win");
  assert.equal(L.tierOf(f, 10), "club");
  assert.ok(L.checksFor("club", f, 10).every((c) => c.ok));

  f.badges.clean = true;
  f.badges.podium = true;
  f.medals.circuits = 4;
  assert.equal(L.tierOf(f, 25), "national");
  assert.equal(L.checksFor("national", f, 25).length, 3);

  f.badges.streakBadge = true;
  f.badges.venues = 3;
  assert.equal(L.tierOf(f, 45), "super");
  assert.equal(L.TIER_LABEL.super, "SUPER LICENCE");

  f.badges.tour = true;
  f.drills.gold = 1;
  f.drills.n = 1;
  assert.equal(L.tierOf(f, 70), "legend");
  assert.equal(L.tierOf(f, 69), "super", "LEGEND still needs rating 70");
});

test("tier rewards are cosmetic only — no gameplay lock ids", () => {
  const { L } = load();
  const legend = L.cosmeticsOf("legend");
  assert.deepEqual(host(legend.map((c) => c.id)), ["profile_frame", "classic_spotlight", "cabinet_trophy", "legends_tribute"]);
  for (const c of legend) {
    assert.equal(c.kind, "cosmetic");
    assert.equal(/part|circuit_lock|pace|assist|budget/i.test(c.id), false);
  }
  assert.deepEqual(host(L.cosmeticsOf("rookie")), []);
  assert.equal(L.cosmeticsOf("club").length, 1);
  const snap = L.snapshot(fakeStore(), {
    badges: { got: { first_win: 1 } },
    ttMedals: { monza: { std: "gold" }, spa: { std: "silver" } },
  });
  assert.ok(snap.rating >= 0 && snap.rating <= 99);
  for (const step of snap.checklist) {
    if (step.reward) assert.equal(step.reward.kind, "cosmetic");
  }
});

test("cabinet lists earned badges, medals, and held tier trophies", () => {
  const store = fakeStore({
    badges: { v: 1, got: { first_win: 1000, podium: 1001 } },
    "ttMedals.v1": { monza: { a: "gold" } },
    "learnMedals.v1": { "aero|x": { medal: "bronze", best: 1, n: 1 } },
  });
  const { L } = load();
  const list = L.cabinetList(store, {
    badges: store.get("badges"),
    ttMedals: store.get("ttMedals.v1"),
    learnMedals: store.get("learnMedals.v1"),
  });
  assert.ok(list.items.some((i) => i.kind === "badge" && (i.id.includes("first_win") || i.label.includes("FIRST WIN"))));
  assert.ok(list.items.some((i) => i.id === "tt-medals"));
  assert.ok(list.items.some((i) => i.id === "drill-medals"));
  assert.ok(list.snap.rating >= 0 && list.snap.rating <= 99);
});

test("a drill medalled in several car classes counts once, at its best medal", () => {
  const { L } = load();
  const drills = (learnMedals) => host(L.collect(fakeStore(), { learnMedals }).drills);
  const row = (medal) => ({ medal, best: 1, n: 1 });
  const f1 = drills({ "charge|classic": row("gold") });
  assert.deepEqual(f1, { gold: 1, silver: 0, bronze: 0, n: 1, mastered: 0, points: 3 });
  assert.deepEqual(drills({
    "charge|classic@F2": row("bronze"), "charge|classic": row("silver"),
    "charge|classic@F3": row("gold"), "charge|classic@GT": row(null),
  }), f1, "class rows fold into the best medal, whatever their order");
  assert.deepEqual(drills({ "tyre|soft@F2": row("silver"), "tyre|soft@F3": row("bronze") }),
    { gold: 0, silver: 1, bronze: 0, n: 1, mastered: 0, points: 2 }, "no F1 row needed");
  assert.deepEqual(drills({ "charge|classic": row("gold"), "charge|sprint": row("silver"), "tyre|classic": row("bronze") }),
    { gold: 1, silver: 1, bronze: 1, n: 3, mastered: 0, points: 6 }, "variants and drills stay separate");
});

test("SaveMigrate.migrateLicence fills a missing or corrupt blob and keeps valid stamps", () => {
  const { L, SM, store } = load();
  assert.deepEqual(host(SM.migrateLicence(null)), { v: 1, stamped: {} });
  assert.deepEqual(host(SM.migrateLicence("x")), { v: 1, stamped: {} });
  assert.deepEqual(host(SM.migrateLicence({ v: 0, stamped: { club: 50, bogus: 9, national: -1 } })), { v: 1, stamped: { club: 50 } });
  const kept = SM.migrateLicence({ v: 1, stamped: { club: 11, legend: 22 } });
  assert.equal(kept.stamped.club, 11);
  assert.equal(kept.stamped.legend, 22);
  store.set("licence.v1", { stamped: { club: 7 } });
  const read = L.readSave(store);
  assert.equal(read.v, 1);
  assert.equal(read.stamped.club, 7);
  const snap = L.snapshot(store, { badges: { got: { first_win: 1 } }, ttMedals: { monza: { a: "gold" }, spa: { a: "gold" } } });
  L.stamp(store, snap, 99);
  const after = store.get("licence.v1");
  assert.equal(after.v, 1);
  if (snap.tier !== "rookie") assert.ok(after.stamped.club === 7 || after.stamped.club === 99);
});

test("DriverLicence.stamp writes nothing for a rookie with no blob (no G.store.rev bump at title paint)", () => {
  const { L, store } = load();
  const snap = L.snapshot(store);
  assert.equal(snap.tier, "rookie");
  L.stamp(store, snap, 99);
  assert.equal(store.get("licence.v1", null), null);
});

test("#16165: a newer build's licence record is byte-identical after a chip paint; an unversioned one is still upgraded", () => {
  const paint = (blob) => {
    const { L, store } = load({ "licence.v1": blob }), before = JSON.stringify(blob);
    const doc = fakeDoc(), header = doc.body.appendChild(doc.createElement("div")), bar = header.appendChild(doc.createElement("div"));
    L.paintChip(doc, bar);
    assert.ok(doc.getElementById("cr-licence"), "painted");
    L.stamp(store, { ...L.snapshot(store), tier: "legend" }, 99);   // a tier earned here is not written into it either
    return { before, after: JSON.stringify(store.get("licence.v1", null)) };
  };
  const newer = paint({ v: 2, stamped: { club: 7 }, seals: ["gold"] });
  assert.equal(newer.after, newer.before);
  for (const old of [{ v: 1, stamped: { club: 7 } }, { stamped: { club: 7 } }])
    assert.deepEqual(JSON.parse(paint(old).after), { v: 1, stamped: { club: 7, national: 99, super: 99, legend: 99 } });
});

test("DriverLicence exports the cabinet open, career chip, and share helpers", () => {
  const { L } = load();
  assert.equal(typeof L.openCabinet, "function");
  assert.equal(typeof L.paintChip, "function");
  assert.equal(L.paintTitle, undefined, "the title-screen chip is gone (#13892)");
  assert.equal(typeof L.paintGarage, "function");
  assert.equal(L.KEY, "licence.v1");
});

// ---- #13892: the chip left the title screen for the CAREER MODES header ----
function fakeDoc() {
  const byId = new Map();
  const mk = (tag) => {
    const n = {
      tagName: tag, children: [], parentNode: null, dataset: {}, attrs: {}, listeners: {}, hidden: false,
      _id: "", textContent: "",
      get id() { return this._id; }, set id(v) { this._id = v; byId.set(v, this); },
      get nextSibling() { const p = this.parentNode; return p ? p.children[p.children.indexOf(this) + 1] || null : null; },
      get isConnected() { let x = this; while (x.parentNode) x = x.parentNode; return x === doc.body; },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      addEventListener(t, f) { this.listeners[t] = f; },
      appendChild(c) { return this.insertBefore(c, null); },
      append(...cs) { for (const c of cs) this.appendChild(c); },
      insertBefore(c, ref) { c.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); return c; },
      contains(x) { for (; x; x = x.parentNode) if (x === this) return true; return false; },
      focus() { doc.activeElement = this; },
      click() { if (this.listeners.click) this.listeners.click(); },
    };
    return n;
  };
  const doc = { createElement: mk, getElementById: (id) => { const n = byId.get(id); return n && n.isConnected ? n : null; } };
  doc.body = mk("body");
  doc.activeElement = doc.body;
  return doc;
}

test("paintChip puts one RATING chip right after #cr-titlebar and repaints in place", () => {
  const { L } = load();
  const doc = fakeDoc();
  const header = doc.body.appendChild(doc.createElement("div"));
  const bar = header.appendChild(doc.createElement("div")); bar.id = "cr-titlebar";
  const meters = header.appendChild(doc.createElement("div")); meters.id = "cr-meters";
  L.paintChip(doc);                          // no host: nothing to repaint, nothing made
  assert.equal(doc.getElementById("cr-licence"), null);
  L.paintChip(doc, bar);
  L.paintChip(doc, bar);
  const chip = doc.getElementById("cr-licence");
  assert.ok(chip, "chip painted");
  assert.deepEqual(header.children.map((c) => c.id), ["cr-titlebar", "cr-licence", "cr-meters"]);
  assert.match(chip.textContent, /^RATING \d+ · [A-Z ]+$/);
  assert.ok(chip.dataset.tier, "tier frame kept");
  assert.match(chip.attrs["aria-label"], /Open trophy cabinet/);
});

test("cabinet BACK returns focus to the button that opened it", () => {
  const doc = fakeDoc();
  const Dom = { el: (tag, cls, text) => { const n = doc.createElement(tag); n.className = cls; if (text) n.textContent = text; return n; } };
  const { L } = load(null, { Dom });
  const bar = doc.body.appendChild(doc.createElement("div")); bar.id = "cr-titlebar";
  const garage = doc.body.appendChild(doc.createElement("button")); garage.id = "cs-cabinet";
  L.paintChip(doc, bar);
  garage.focus();
  L.openCabinet(doc);
  const dlg = doc.getElementById("trophy-cabinet");
  assert.ok(dlg && !dlg.hidden, "cabinet open");
  doc.getElementById("trophy-cabinet-close").click();
  assert.equal(dlg.hidden, true);
  assert.equal(doc.activeElement, garage, "focus back on the opener, not a hard-coded chip");
  // No focused opener (a phone tap): falls back to the career chip.
  doc.activeElement = doc.body;
  L.openCabinet(doc);
  doc.getElementById("trophy-cabinet-close").click();
  assert.equal(doc.activeElement.id, "cr-licence");
});

// #15681: the reset zeroes list padding and .pane clips outside markers, so the cabinet's numbers were cut.
test("the Trophy Cabinet lists keep room for a two-digit marker", () => {
  const css = readFileSync(join(ROOT, "css/components.css"), "utf8");
  const pad = (rule) => Number((css.split(rule + " { padding-inline-start: ")[1] || "0").split("em;")[0]);
  assert.ok(pad(":is(#trophy-cabinet-ladder, #trophy-cabinet-list)") >= 2, "both ordered lists: two digits and the dot fit");
  assert.ok(pad("#trophy-cabinet-ladder ul") > 0, "the nested checklist is indented too");
});

test("Trophy Cabinet omits redundant dash prefixes and uses a paragraph for empty state (#16203)", () => {
  const doc = fakeDoc();
  const Dom = { el: (tag, cls, text) => { const n = doc.createElement(tag); n.className = cls; if (text) n.textContent = text; return n; } };
  const { L } = load(null, { Dom });
  L.openCabinet(doc);
  const ladder = doc.getElementById("trophy-cabinet-ladder");
  assert.ok(ladder && ladder.children.length > 0, "ladder populated");
  for (const li of ladder.children) {
    assert.ok(!li.textContent.startsWith("– "), "tier item should not prepend dash: " + li.textContent);
  }
  assert.equal(doc.getElementById("trophy-cabinet-list"), null, "no <ol> when no trophies earned");
  const empty = doc.getElementById("trophy-cabinet-empty");
  assert.ok(empty && String(empty.tagName).toUpperCase() === "P" && /No trophies yet/.test(empty.textContent), "empty state is a <p>");
});

// #16090: rollover moves career.results into career.tally; the real rollover is driven in career-round2.test.mjs.
test("race facts add the closed seasons' tally to this season's results", () => {
  const { L, store } = load(null, { Career: realCareer().Career });
  const races = (career) => host(L.collect(store, { career }).races);
  assert.deepEqual(races({ tally: { wins: 1, podiums: 2 }, results: [{ p: 1 }, { p: 9 }, { p: 2, dnf: "engine" }] }),
    { wins: 2, podiums: 4, finishes: 2, points: 6 }, "a classified DNF keeps its place, as the tally counts it");
  assert.equal(races({ history: [{ wins: 2, podiums: 3 }], results: [] }).points, 5, "a career with no tally sums its history");
  assert.equal(races({ tally: { wins: NaN }, results: [{ p: 1 }] }).points, 2, "a broken tally field counts 0");
  assert.equal(races(null).points, 0);
});

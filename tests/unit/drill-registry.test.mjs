/* drill-registry.test.mjs — LEARN's drill host (js/learn-drills/registry.js, #6920 U4.1 / #6959).
 * The Aero Lab drill launched through the host writes the same session, in the same order, as the old
 * LearnDoor.launchAeroDrill, and end("quit") restores every field it wrote with MenuQuitTail.keepFlow last.
 *
 * #7039 adds the result card and its medal store (js/learn-drills/drill-card.js) and the host's run loop (tick/retry).
 *
 * Run: node --test tests/unit/drill-registry.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { cssRules, decl, rulesFor } from "../helpers/css-rules.mjs";
import { ensureGameModes } from "../helpers/game-modes-vm.mjs";
import { analyzeOverlap, overlapArea } from "../../tools/lib/hud-geometry.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";

function element() {
  return { hidden: false, width: 0, height: 0, setAttribute() {}, append() {}, addEventListener() {}, remove() { this.removed = true; }, getContext: () => null };
}

/** registry.js then learn-door.js in one context (the LAZY_LEARN bundle), with a write log. */
function load({ tracks = [{ id: "bahrain" }, { id: "monza" }] } = {}) {
  const log = [];
  let wind = "calm";
  const ctx = {
    document: { createElement: element, body: { append() {} } },
    window: { matchMedia: () => ({ matches: false }) },
    DrivingLine: { STRIDE: 8 },
    Tracks: { LIST: tracks },
    Wind: { level: () => wind, setLevel: (v) => { wind = v; log.push(["wind", v]); } },
    UiExperience: { leavePracticePick: () => log.push(["leavePracticePick"]) },
    MenuQuitTail: { keepFlow: (f, s) => log.push(["keepFlow", f, s]) },
    Log: { warn: (...a) => log.push(["warn", a.join(" ").split("\n")[0]]), info() {} },
    Float32Array,
  };
  vm.createContext(ctx);
  ensureGameModes(ctx);
  for (const rel of ["js/learn-drills/registry.js", "js/learn-drills/drill-card.js", "js/learn-drills/aero.js", "js/ui/learn-door.js"]) {
    vm.runInContext(readFileSync(absSrc(rel), "utf8"), ctx, { filename: absSrc(rel) });
  }
  vm.runInContext("this.DrillRegistry = DrillRegistry; this.LearnDoor = LearnDoor; this.DrillCard = DrillCard;", ctx);
  return { ctx, log };
}

/** A stub G whose every write lands in the log (the flow through its setter, as in game.js). */
function makeG(log, over = {}) {
  let goal = "none";
  const data = {
    state: "menu", netPlay: { active: () => false },
    flow: "career", session: "quali", trackIdx: 0, raceWeather: "wet", raceTimeOfDay: "night", raceChangeable: true, raceGrid: "real",
    duel: true, raceDirtyAir: "modern",
    startRace: () => log.push(["startRace"]),
    coach: { practiceGoal: () => goal, setPracticeGoal: (v) => { goal = v; log.push(["goal", v]); return true; } },
    ...over,
  };
  return new Proxy(data, { set(t, k, v) { t[k] = v; log.push([k, v]); return true; } });
}

function host(ctx, G, log = []) {
  return ctx.DrillRegistry.create(G, { retry: () => false, setDirtyAir: (v) => { G.raceDirtyAir = v; },
    reopenLesson: (lesson, payload) => log.push(["reopen", lesson, payload]) });
}

test("define/get/ids/forLesson: the Aero drill is defined lazily and once", () => {
  const { ctx } = load();
  assert.deepEqual([...ctx.DrillRegistry.ids()], [], "nothing is defined at eval: LAZY_LEARN has no load edges");
  ctx.LearnDoor.defineDrills();
  ctx.LearnDoor.defineDrills();
  assert.deepEqual(Array.from(ctx.DrillRegistry.ids(), String), ["aero"]);
  const aero = ctx.DrillRegistry.get("aero");
  assert.equal(aero.lesson, "aero");
  assert.ok(Object.isFrozen(aero) && Object.isFrozen(aero.setup));
  assert.deepEqual(Array.from(ctx.DrillRegistry.forLesson("aero"), (d) => d.id), ["aero"]);
  assert.equal(ctx.DrillRegistry.get("nope"), null);
  assert.throws(() => ctx.DrillRegistry.define({ id: "x", begin() {}, setup: { flow: "gp" } }), /bad descriptor/);
});

test("define(): laps and field are optional integers; unknown setup keys are refused", () => {
  const { ctx } = load();
  const setup = { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "off" };
  const mk = (id, extra) => ({ id, lesson: "x", begin() {}, setup: { ...setup, ...extra } });
  assert.equal(ctx.DrillRegistry.define(mk("laps-ok", { laps: 3 })).setup.laps, 3);
  assert.equal(ctx.DrillRegistry.define(mk("laps-none", {})).setup.laps, undefined);
  assert.equal(ctx.DrillRegistry.define(mk("field-ok", { field: 4 })).setup.field, 4);
  assert.equal(ctx.DrillRegistry.get("laps-none").setup.field, undefined);
  for (const bad of [{ laps: 0 }, { laps: 1.5 }, { laps: "3" }, { laps: -1 }, { lapz: 3 }, { speed: 2 },
    { field: 1 }, { field: 23 }, { field: 3.5 }, { field: "4" }])
    assert.throws(() => ctx.DrillRegistry.define(mk("bad-" + Object.keys(bad)[0] + String(Object.values(bad)[0]), bad)), /bad descriptor/, JSON.stringify(bad));
});

test("launch(aero) writes the drill's session in order, then end(quit) restores all settings, keepFlow last", () => {
  const { ctx, log } = load();
  ctx.LearnDoor.defineDrills();
  const G = makeG(log);
  const drills = host(ctx, G, log);
  assert.equal(drills.active(), null);
  assert.equal(drills.launch("aero"), true);
  assert.deepEqual(log, [
    ["leavePracticePick"], ["flow", "gp"], ["session", "race"], ["trackIdx", 1], ["raceWeather", "dry"], ["raceTimeOfDay", "day"],
    ["raceChangeable", false], ["raceGrid", "tier"], ["duel", false], ["raceDirtyAir", "classic"], ["wind", "real"], ["startRace"],
  ]);
  const drill = drills.active();
  assert.equal(drill.staging, false);
  assert.equal(drills.active(), drill, "active() is a stable reference (read every frame)");
  assert.equal(drills.guide(), drill.guide);
  assert.equal(typeof drills.guide().draw, "function");
  // #13601: aero runs reps {n: 10, pick: "best"}, so state() carries the rep counter from the first rep.
  const st = drills.state();
  assert.deepEqual({ ...st, rep: { ...st.rep } }, { id: "aero", variant: "classic", staging: false, attempt: 0, live: false, brief: null, result: null, rep: { i: 1, n: 10, best: null } });

  log.length = 0;
  assert.equal(drills.end("quit"), true);
  assert.deepEqual(log, [
    ["flow", "career"], ["session", "quali"], ["trackIdx", 0], ["raceWeather", "wet"], ["raceTimeOfDay", "night"], ["raceChangeable", true],
    ["raceGrid", "real"], ["duel", true], ["raceDirtyAir", "modern"], ["wind", "calm"], ["goal", "none"], ["keepFlow", "career", "quali"],
    ["reopen", "aero", null],
  ]);
  assert.equal(drills.active(), null);
  assert.equal(drills.guide(), null);
  assert.equal(drills.end("quit"), false, "a second end is a no-op");
});

test("#15712: Grip starts in daylight from LEARN and Evening Run, then restores each prior time", async () => {
  const { ctx, log } = load();
  // Hold the local day on a Grip challenge across both launches.
  ctx.Date = class extends Date { constructor(...args) { super(...(args.length ? args : [2026, 11, 22, 12])); } };
  ctx.Tracks.SEASON = [{ id: "monza", name: "Monza" }];
  ctx.M4 = { isObj: v => v !== null && typeof v === "object" };
  ctx.UiLayers = { top: () => ({ id: "select" }) };
  ctx.setInterval = () => 1;
  ctx.clearInterval = () => {};
  seedHash32(ctx);
  for (const rel of ["js/learn-drills/grip.js", "js/race/daily-challenge.js", "js/race/steward-daily.js"]) {
    vm.runInContext(readFileSync(absSrc(rel), "utf8"), ctx, { filename: absSrc(rel) });
  }
  const { DailyChallenge, StewardDaily } = vm.runInContext("({ DailyChallenge, StewardDaily })", ctx);
  assert.equal(StewardDaily.plan().id, "grip");
  const starts = [];
  const G = makeG(log, {
    raceTimeOfDay: "dawn", store: { get: (_key, fallback) => fallback, set() {} },
    startRace() { starts.push(G.raceTimeOfDay); }, announce() {},
  });
  const drills = host(ctx, G, log);
  assert.equal(drills.launch("grip"), true, drills.failure());
  assert.equal(drills.end("quit"), true);
  assert.equal(G.raceTimeOfDay, "dawn");

  const daily = DailyChallenge.create(G, { ttDistance: 1 });
  const evening = daily.select(DailyChallenge.dayKey(), "standard", "evening");
  assert.ok(["dusk", "night"].includes(evening.tod));
  assert.equal(G.raceTimeOfDay, evening.tod);
  const steward = StewardDaily.create({ store: G.store, drills: () => drills, daily, announce() {} });
  assert.equal(await steward.launch(), true, drills.failure());
  assert.equal(daily.isActive(), false);
  assert.equal(drills.end("quit"), true);
  assert.equal(G.raceTimeOfDay, evening.tod);
  assert.deepEqual(starts, ["day", "day"]);
});

test("#9478: a throw in stage(), vary() or startRace() rolls the launch back and names the cause; the next launch works", () => {
  const setup = { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "off" };
  for (const where of ["stage", "vary", "startRace"]) {
    const { ctx, log } = load();
    ctx.LearnDoor.defineDrills();
    const boom = () => { throw new Error(where + " broke"); };
    let undone = 0;
    ctx.DrillRegistry.define({ id: "bad", lesson: "x", begin() { return true; }, setup,
      stage: where === "stage" ? boom : () => () => { undone++; }, vary: where === "vary" ? boom : undefined });
    const startRace = () => { log.push(["startRace"]); if (where === "startRace") boom(); };
    let quits = 0;
    const G = makeG(log, { startRace, quitToMenu: () => { quits++; } });
    const drills = host(ctx, G, log);
    assert.equal(drills.launch("bad"), false, where);
    assert.equal(drills.active(), null, where + ": current cleared");
    assert.equal(drills.failure(), "ERROR: " + where + " broke", where);
    assert.ok(log.some(([k, m]) => k === "warn" && /launch threw/.test(m)), where + ": logged");
    assert.deepEqual([G.flow, G.session, G.trackIdx, G.raceWeather, G.raceChangeable, G.raceGrid, G.duel, G.raceDirtyAir],
      ["career", "quali", 0, "wet", true, "real", true, "modern"], where + ": the player's settings are back");
    assert.equal(ctx.Wind.level(), "calm", where);
    assert.equal(G.raceTimeOfDay, "night", where);
    assert.equal(undone, where === "stage" ? 0 : 1, where + ": stage()'s own undo ran");
    assert.ok(!log.some(([k]) => k === "reopen"), where + ": no lesson reopen from the host");
    assert.equal(quits, where === "startRace" ? 1 : 0, where + ": only a started race is quit (its loading screen, practice flag)");
    G.startRace = () => log.push(["startRace"]);
    assert.equal(drills.launch("aero"), true, where + ": a good drill still launches");
    assert.equal(drills.failure(), "");
  }
});

test("#11792: rerun() applies the variant's vary() exactly once, and retry() once more", () => {
  const { ctx, log } = load();
  const calls = [];
  ctx.DrillRegistry.define({ id: "vary-probe", lesson: "x", begin: () => true,
    setup: { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "off" },
    variants: [{ id: "low", label: "Low" }, { id: "high", label: "High" }],
    vary: (g, id) => { calls.push(id); } });
  const drills = ctx.DrillRegistry.create(makeG(log), { retry: () => true, setDirtyAir() {} });
  assert.equal(drills.launch("vary-probe"), true);
  calls.length = 0;
  assert.equal(drills.rerun("high"), true);
  assert.deepEqual(calls, ["high"], "one vary() per rerun");
  assert.equal(drills.retry(), true);
  assert.deepEqual(calls, ["high", "high"], "RETRY reapplies the current variant once");
});

test("failure() names each refusal for the title's announce", () => {
  const { ctx, log } = load({ tracks: [{ id: "bahrain" }] });
  ctx.LearnDoor.defineDrills();
  const drills = host(ctx, makeG(log));
  assert.equal(drills.launch("missing"), false);
  assert.equal(drills.failure(), "NO DRILL missing");
  assert.equal(drills.launch("aero"), false);
  assert.equal(drills.failure(), "NO TRACK monza");
  for (const [over, want] of [[{ state: "race" }, "THE GAME IS NOT AT THE TITLE"], [{ netPlay: { active: () => true } }, "A MULTIPLAYER SESSION IS OPEN"]]) {
    const h = host(ctx, makeG(log, over));
    assert.equal(h.launch("aero"), false);
    assert.equal(h.failure(), want);
  }
});

test("the host refuses: not on the menu, netplay, a drill already active, no Monza, an unknown id", () => {
  for (const [why, over, opts] of [
    ["not menu", { state: "race" }, {}],
    ["netplay", { netPlay: { active: () => true } }, {}],
    ["no monza", {}, { tracks: [{ id: "bahrain" }] }],
  ]) {
    const { ctx, log } = load(opts);
    ctx.LearnDoor.defineDrills();
    const drills = host(ctx, makeG(log, over));
    assert.equal(drills.launch("aero"), false, why);
    assert.deepEqual(log, [], why + ": nothing written");
    assert.equal(drills.active(), null, why);
  }
  const { ctx, log } = load();
  ctx.LearnDoor.defineDrills();
  const drills = host(ctx, makeG(log));
  assert.equal(drills.launch("missing"), false);
  assert.equal(drills.launch("aero"), true);
  log.length = 0;
  assert.equal(drills.launch("aero"), false, "a drill is already active");
  assert.deepEqual(log, []);
});

test("begin() hands the drill the nine-member DrillPort (result: a sim drill hands its own score), clears staging and hides the guide", () => {
  const { ctx, log } = load();
  const G = makeG(log, { goRolling: () => "rolled", announce: (m) => m, store: { tag: "store" } });
  let seen;
  ctx.DrillRegistry.define({ id: "probe", lesson: "x", setup: { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "real" },
    begin: (g, port) => { seen = { g, port }; return true; } });
  const drills = ctx.DrillRegistry.create(G, { retry: () => "retried", setDirtyAir() {} });
  assert.equal(drills.begin(), false, "no drill: begin() is false");
  drills.launch("probe");
  drills.active().staging = true;
  assert.equal(drills.begin(), true);
  assert.equal(drills.active().staging, false);
  assert.equal(seen.g, G);
  assert.deepEqual(Object.keys(seen.port).sort(), ["announce", "goRolling", "physState", "rerun", "result", "retry", "startRace", "store", "variant"]);
  assert.equal(seen.port.goRolling(), "rolled");
  assert.equal(seen.port.retry(), true, "the port's retry is the host's: card hidden, a fresh run, then the coach's");
  assert.equal(seen.port.announce("hi"), "hi");
  assert.equal(seen.port.store.tag, "store");
  assert.equal(seen.port.physState(), null, "no placed player car: physOf reads G, never __apex (#7342)");
  assert.equal(seen.port.variant(), "classic", "the host's variant: a drill with none runs as classic");
  assert.equal(drills.guide(), null, "a drill without a guide");
});

// THE ARC NEVER REACHES THE DRIVER (AGENTS.md §Physics; #6559 rule 1e.2). The Aero drill still lives in
// js/learn-drills/aero.js since U4.1b. TrackLine.at (begin() placement) and the render-only guide's DrivingLine reads
// (STRIDE geometry; prepare/speedAt place the braking cue, bankOffset lifts a ribbon, invalidateUpload follows a draw)
// stay allowed in aero.js only: the guide draws and writes nothing to a car.
test("js/learn-drills/ reads no curvature and no racing line", () => {
  const dir = absSrc("js/learn-drills");
  const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
  assert.equal(files.indexOf("registry.js") >= 0, true, "the host is under the grep");
  const GUIDE = "STRIDE|prepare|speedAt|bankOffset|invalidateUpload";
  const forbidden = (f) => [/curvature/i, /racingLine/i, new RegExp(`DrivingLine\\s*\\.\\s*(?!(?:${f === "aero.js" ? GUIDE : "STRIDE"})\\b)\\w+`)];
  const offenders = [];
  for (const f of files) {
    const code = readFileSync(`${dir}/${f}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    for (const re of forbidden(f)) if (re.test(code)) offenders.push(`${f} ${re}`);
  }
  assert.deepEqual(offenders, []);
});

// ── #7039 (#6559 step 2): the result card, the one medal store and the host's run loop ─────────────────────────

function memStore() {
  const data = new Map(), writes = [];
  return { writes, data, get: (k, d) => (data.has(k) ? structuredClone(data.get(k)) : d), set: (k, v) => { writes.push(k); data.set(k, structuredClone(v)); return true; } };
}

/** registry.js + drill-card.js over mini-dom: the card really builds. */
function loadCard() {
  const dom = makeDom();
  const ctx = { document: dom.document, Log: { info() {} }, Tracks: { LIST: [{ id: "monza" }] }, Wind: { level: () => "calm", setLevel() {} },
    UiExperience: { leavePracticePick() {} }, structuredClone };
  vm.createContext(ctx);
  ensureGameModes(ctx);
  for (const rel of ["js/learn-drills/registry.js", "js/learn-drills/drill-card.js"]) {
    vm.runInContext(readFileSync(absSrc(rel), "utf8"), ctx, { filename: absSrc(rel) });
  }
  vm.runInContext("this.DrillRegistry = DrillRegistry; this.DrillCard = DrillCard;", ctx);
  return { ctx, dom };
}

const TIERS = { bronze: 7.1, silver: 9.2, gold: 15.7, goldClean: true };

test("DrillCard.medalOf: tiers in the result's unit, gold needs a clean run", () => {
  const { ctx } = loadCard();
  const m = (value, clean = true) => ctx.DrillCard.medalOf({ value, clean }, TIERS);
  assert.equal(m(4), null);
  assert.equal(m(7.1), "bronze");
  assert.equal(m(9.2), "silver");
  assert.equal(m(15.7), "gold");
  assert.equal(m(17, false), "silver", "an unclean run tops out at silver");
  assert.equal(m(NaN), null);
  assert.equal(ctx.DrillCard.medalOf({ value: 20, clean: true }, null), null);
  // allClean (#8338 m3): every medal needs a clean run, not just gold.
  const all = (value, clean) => ctx.DrillCard.medalOf({ value, clean }, { ...TIERS, allClean: true });
  assert.deepEqual([all(9.2, false), all(17, false), all(7.1, false)], [null, null, null]);
  assert.deepEqual([all(7.1, true), all(9.2, true), all(15.7, true), all(4, true)], ["bronze", "silver", "gold", null]);
  assert.equal(ctx.DrillCard.medalOf(null, { ...TIERS, allClean: true }), null);
});

test("DrillCard.record keeps {best, medal, n} under learnMedals.v1 only: the best medal stays, no career write", () => {
  const { ctx } = loadCard();
  const store = memStore();
  let s = ctx.DrillCard.record(store, "aero|classic", { value: 16.04, medal: "gold" });
  assert.deepEqual({ ...s.row }, { best: 16.04, medal: "gold", n: 1 });
  assert.equal(s.improved, false, "a first run is not a NEW BEST");
  s = ctx.DrillCard.record(store, "aero|classic", { value: 6.9, medal: null });
  assert.deepEqual({ ...s.row }, { best: 16.04, medal: "gold", n: 2 }, "a worse run keeps the best and the medal");
  s = ctx.DrillCard.record(store, "aero|classic", { value: 17.2, medal: "silver" });
  assert.deepEqual({ ...s.row }, { best: 17.2, medal: "gold", n: 3 });
  assert.equal(s.improved, true);
  ctx.DrillCard.record(store, "other|classic", { value: 1, medal: "bronze" });
  assert.deepEqual([...new Set(store.writes)], ["learnMedals.v1"], "never circuitMastery, never career currency");
  assert.equal(ctx.DrillCard.KEY, "learnMedals.v1");
  assert.equal(ctx.DrillCard.bestMedal(store, ["aero"]), "gold");
  assert.equal(ctx.DrillCard.bestMedal(store, ["other"]), "bronze");
  assert.equal(ctx.DrillCard.bestMedal(store, ["nope"]), null);
  store.data.set("learnMedals.v1", "garbage");
  assert.deepEqual({ ...ctx.DrillCard.read(store) }, {}, "a corrupt row reads as empty");
});

test("DrillCard.bestMedal takes the top medal over two variants of one drill, in either save order", () => {
  const { ctx } = loadCard();
  for (const medals of [["bronze", "gold"], ["gold", "bronze"], ["silver", null], [null, "silver"]]) {
    const store = memStore();
    ctx.DrillCard.record(store, "aero|classic", { value: 5, medal: medals[0] });
    ctx.DrillCard.record(store, "aero|wet", { value: 9, medal: medals[1] });
    ctx.DrillCard.record(store, "aerobrake|classic", { value: 9, medal: "gold" });   // another drill, same prefix
    const want = medals.includes("gold") ? "gold" : "silver";
    assert.equal(ctx.DrillCard.bestMedal(store, ["aero"]), want, medals.join(" then "));
  }
});

test("DrillCard.record reports a new best only when the saved score increases", () => {
  const { ctx } = loadCard(), store = memStore();
  const record = value => ctx.DrillCard.record(store, "aero|classic", { value, medal: null });
  assert.equal(record(16.043).row.best, 16.04);
  assert.equal(record(16.043).improved, false, "an equal run must not report NEW BEST");
  assert.equal(record(16.044).improved, false, "a run that rounds to the same best leaves the record unchanged");
  const improved = record(16.046);
  assert.equal(improved.row.best, 16.05);
  assert.equal(improved.improved, true);
});

test("the card at 852x393: one column, at most 6 rows, 44 px targets, focus on RETRY, R and Esc keys", () => {
  const { ctx, dom } = loadCard();
  const calls = [];
  const metrics = Array.from({ length: 8 }, (_, i) => ["Row " + i, i, "m"]);
  dom.byId("pausemenu").hidden = true;   // shipped markup: the pause dialog is hidden until paused
  const card = ctx.DrillCard.show({ title: "Monza Aero Drill", value: 16.1, unit: "m", clean: true, medal: "gold", metrics,
    verdict: "You closed 16.1 m.", best: 16.1, improved: false }, { retry: () => calls.push("retry"), back: () => calls.push("back") });
  assert.equal(card.id, "drill-card");
  assert.equal(card.getAttribute("data-esc-close"), "drill-card-back");
  assert.deepEqual(card.children.map(c => c.id), ["drill-card-title", "drill-card-medal", "drill-card-body", "drill-card-actions"]);
  assert.deepEqual(card.children[2].children.map(c => c.id), ["drill-card-metrics", "drill-card-verdict"], "the part that scrolls (#16518)");
  assert.equal(dom.document.activeElement.id, "drill-card-retry", "focus lands on RETRY");
  assert.equal(card.children[2].children[0].children.length, 12, "at most 6 metric rows (dt + dd each)");
  assert.match(card.children[1].textContent, /^GOLD · 16\.1 m/);
  assert.deepEqual(card.children[3].children.map(b => [b.id, b.textContent]), [["drill-card-retry", "RETRY"], ["drill-card-back", "BACK TO LESSON"]]);
  dom.document.dispatchEvent({ type: "keydown", key: "r", preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(calls, ["retry"]);
  assert.equal(ctx.DrillCard.open(), false, "RETRY closes the card");
  ctx.DrillCard.show({ title: "x", value: 1, unit: "m", medal: null }, { retry: () => calls.push("retry"), back: () => calls.push("back") });
  dom.document.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(calls, ["retry", "back"], "Esc is BACK TO LESSON");
  dom.document.dispatchEvent({ type: "keydown", key: "r", preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(calls, ["retry", "back"], "the keys leave with the card");

  // The layout lives in css/overlays.css; 852x393 is the max-height: 500px band, which changes neither rule.
  const rules = cssRules(readFileSync(absSrc("css/overlays.css"), "utf8"));
  assert.equal(decl(rules, "#drill-card", "grid-template-columns"), "minmax(0, 1fr)");
  assert.match(decl(rules, "#drill-card", "max-height") || "", /100svh.*--drill-top.*--safe-b/, "never past the safe area (#16518)");
  assert.equal(decl(rules, "#drill-card-body", "overflow-y"), "auto", "the body scrolls, the buttons stay");
  assert.equal(decl(rules, "#drill-card-actions", "grid-template-columns"), "minmax(0, 1fr)", "RETRY and BACK stack");
  assert.equal(decl(rules, "#drill-card button", "min-height"), "var(--tap)");
  const plates = rules.filter(r => /^#drill-card(?![\w-])/.test(r.selector) && r.decls.has("background"));
  assert.deepEqual(plates.map(r => [r.selector, r.decls.get("background")]), [["#drill-card", "var(--plate-strong)"]], "solid for every drill: the guide card stays up behind it (#16644)");
  assert.equal(decl(rules, "#learn-aero-retry", "min-height"), "var(--tap)", "the guide's RETRY chip");
  assert.equal(decl(rules, "#learn-aero-retry", "pointer-events"), "auto");
  const phone = rules.filter(r => r.context.some(c => /max-height:\s*500px/.test(c)) && /#drill-card\b/.test(r.selector) && !/#drill-card-metrics$/.test(r.selector));   // the metric pairs may sit side by side
  assert.ok(phone.length && phone.every(r => !r.decls.has("grid-template-columns") && !r.decls.has("display")));
  const tokens = cssRules(readFileSync(absSrc("css/tokens.css"), "utf8"));
  assert.match(decl(tokens, ":root", "--tap") || "", /^max\(44px,/, "--tap is never under 44 px");
});

test("the host's run loop: tick samples a live run, scores its finish, saves, shows the card; RETRY and end reopen", () => {
  const { ctx, dom } = loadCard();
  const store = memStore(), log = [];
  let summary = { drill: null, lastDrill: null };
  const player = { prog: 100 };
  const G = { state: "menu", netPlay: { active: () => false }, store, player, cars: [player], raceT: 0,
    coach: { practiceGoal: () => "none", setPracticeGoal() {} }, startRace() {}, quitToMenu: () => log.push("quit") };
  ctx.DrillRegistry.define({ id: "loop", lesson: "loop-lesson", title: "Loop", goal: "slipstream",
    setup: { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "real" },
    begin: () => true,
    sample: (g, acc) => { acc.n = (acc.n || 0) + 1; acc.max = Math.max(acc.max || 0, g.player.prog); },
    score: (g, last, acc) => ({ value: acc.max - 100, unit: "m", better: "high", clean: last.clean, reason: last.reason, metrics: [["n", acc.n, ""]], verdict: "v" }),
    medals: { bronze: 5, silver: 10, gold: 20, goldClean: true } });
  const drills = ctx.DrillRegistry.create(G, { retry: () => (log.push("coach.retry"), true), setDirtyAir() {},
    insights: () => ({ summary: () => summary }), reopenLesson: (lesson, p) => log.push(["reopen", lesson, p && p.id, p && p.result.medal]) });
  assert.equal(drills.tick(), null, "no drill: nothing");
  drills.launch("loop");
  G.state = "race";
  assert.equal(drills.tick(), null, "no practice drill yet");
  summary = { drill: { mode: "slipstream", done: false } };
  for (const prog of [100, 104, 112]) { player.prog = prog; assert.equal(drills.tick(), null); }
  assert.equal(drills.state().live, true);
  summary = { drill: { mode: "slipstream", done: true }, lastDrill: { clean: true, reason: "" } };
  const r = drills.tick();
  assert.equal(r.value, 12);
  assert.equal(r.medal, "silver");
  assert.equal(r.attempt, 1);
  assert.deepEqual({ ...store.get("learnMedals.v1")["loop|classic"] }, { best: 12, medal: "silver", n: 1 });
  assert.equal(ctx.DrillCard.open(), true, "the card is up");
  assert.equal(drills.tick(), null, "a finish is scored once");
  // RETRY: the card goes, the coach restores its checkpoint; the next live tick is a fresh run.
  dom.document.getElementById("drill-card-retry").click();
  assert.deepEqual(log, ["coach.retry"]);
  assert.equal(ctx.DrillCard.open(), false);
  summary = { drill: { mode: "slipstream", done: false } };
  player.prog = 100; drills.tick(); player.prog = 130; drills.tick();
  summary = { drill: { mode: "slipstream", done: true }, lastDrill: { clean: true, reason: "" } };
  assert.equal(drills.tick().medal, "gold");
  // BACK TO LESSON quits the race; game.js's quitToMenu then ends the drill, which reopens the lesson with the result.
  dom.document.getElementById("drill-card-back").click();
  assert.equal(log.at(-1), "quit");
  drills.end("quit");
  assert.deepEqual(log.at(-1), ["reopen", "loop-lesson", "loop", "gold"]);
  assert.equal(drills.lastResult(), null);
});

test("a start that could not place the cars reopens its lesson with a notice (#12914; it reopened nothing, #7168)", () => {
  const { ctx } = loadCard();
  const log = [];
  const G = { state: "menu", netPlay: { active: () => false }, coach: { practiceGoal: () => "none", setPracticeGoal() {} }, startRace() {} };
  ctx.DrillRegistry.define({ id: "nope", lesson: "nope-lesson",
    setup: { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "real" },
    begin: () => false });
  const drills = ctx.DrillRegistry.create(G, { retry: () => true, setDirtyAir() {}, reopenLesson: (lesson, r, notice) => log.push([lesson, notice]) });
  drills.launch("nope");
  assert.equal(drills.begin(), false);
  drills.end("quit");   // game.js: quitToMenu() after a failed begin()
  const why = "COULD NOT START THE DRILL — ITS CARS COULD NOT BE PLACED";
  assert.deepEqual(log, [["nope-lesson", why]], "the lesson says why: the title's announce sits hidden under LEARN");
  assert.equal(ctx.DrillRegistry.lastFailure(), why);
  drills.launch("nope");
  assert.equal(ctx.DrillRegistry.lastFailure(), "", "a new launch clears the last reason");
  drills.end("quit");   // an ordinary quit (no failed begin, e.g. backing out of the loading screen) reopens it, no notice
  assert.deepEqual(log.at(-1), ["nope-lesson", ""]);
  // #14056: a launch's own opts.reopen (BEAT THE STEWARD → the daily picker) replaces the lesson, for that launch only
  drills.launch("nope", undefined, { reopen: (lesson, r, notice) => log.push(["own", lesson, notice]) });
  drills.end("quit");
  assert.deepEqual(log.at(-1), ["own", "nope-lesson", ""]);
  drills.launch("nope");
  drills.end("quit");
  assert.deepEqual(log.at(-1), ["nope-lesson", ""], "the next plain launch reopens the lesson again");
});

// ── #8338 m3 + m5: Charge's medal rule through the host, and the live-card chrome dive + charge share ──────────

/** loadCard() plus charge.js and dive.js (their define() runs at eval: the registry is up), canvases with a 2D stub. */
function loadDrills() {
  const { ctx, dom } = loadCard();
  const make = dom.document.createElement;
  dom.document.createElement = (tag) => { const el = make(tag); if (String(tag).toLowerCase() === "canvas") el.getContext = () => ({}); return el; };
  Object.assign(ctx, { EnergyPlan: { plan: () => ["manual", "manual", "manual"], setPlan() {}, POLICIES: ["manual", "deploy", "save"], NEUTRAL: ["manual", "manual", "manual"] } });
  for (const rel of ["js/learn-drills/charge.js", "js/learn-drills/dive.js"]) {
    vm.runInContext(readFileSync(absSrc(rel), "utf8"), ctx, { filename: absSrc(rel) });
  }
  vm.runInContext("this.ChargeDrill = ChargeDrill;", ctx);
  return { ctx, dom };
}

/** The medal the host gives one finished run of `value` (unit km/h) under drill `id`'s registered medal rule. */
let hostRun = 0;
function hostMedal(ctx, id, value, clean) {
  const run = "medal-" + id + "-" + ++hostRun;   // define() is idempotent per id: one descriptor per value
  const player = { prog: 0 };
  let summary = { drill: null };
  const G = { state: "menu", netPlay: { active: () => false }, store: memStore(), player, cars: [player], raceT: 0,
    coach: { practiceGoal: () => "none", setPracticeGoal() {} }, startRace() {}, quitToMenu() {} };
  ctx.DrillRegistry.define({ id: run, lesson: "x", goal: "charge",
    setup: { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "off" },
    begin: () => true, sample() {},
    score: (g, last) => ({ value, unit: "km/h", better: "high", clean: last.clean, reason: last.reason, metrics: [], verdict: "" }),
    medals: ctx.DrillRegistry.get(id).medals });
  const drills = ctx.DrillRegistry.create(G, { retry: () => true, setDirtyAir() {}, insights: () => ({ summary: () => summary }), reopenLesson() {} });
  drills.launch(run);
  G.state = "race";
  summary = { drill: { mode: "charge", done: false } };
  drills.tick();
  summary = { drill: { mode: "charge", done: true }, lastDrill: { clean, reason: clean ? "" : "borrowed" } };
  return drills.tick().medal;
}

test("Charge medal through the host: an unclean silver-band lap earns nothing; a clean one earns its tier (#8338 m3)", () => {
  const { ctx } = loadDrills();
  const T = ctx.ChargeDrill.MEDALS, silverBand = (T.silver + T.gold) / 2;
  assert.equal(hostMedal(ctx, "charge", silverBand, false), null, "unclean, silver band");
  assert.equal(hostMedal(ctx, "charge", T.gold + 1, false), null, "unclean, gold band");
  assert.equal(hostMedal(ctx, "charge", T.bronze, false), null, "unclean, bronze band");
  assert.equal(hostMedal(ctx, "charge", silverBand, true), "silver");
  assert.equal(hostMedal(ctx, "charge", T.gold, true), "gold");
  assert.equal(hostMedal(ctx, "charge", T.bronze, true), "bronze");
  assert.equal(hostMedal(ctx, "charge", T.bronze - 0.1, true), null);
  assert.equal(hostMedal(ctx, "charge", NaN, true), null);
  // One rule: Charge registers its tier object, so the host's path and DrillCard.medalOf are the same call.
  assert.equal(ctx.DrillRegistry.get("charge").medals, T);
  assert.equal(T.allClean, true);
  assert.equal(ctx.DrillCard.medalOf({ value: silverBand, clean: false }, T), null, "unclean silver band, medalOf");
  assert.equal(ctx.DrillCard.medalOf({ value: silverBand, clean: true }, T), "silver");
});

/** The live card's DOM as a plain tree: tag, id, hidden, role, aria-hidden, canvas size, button text. */
function tree(el) {
  const o = { tag: el.tagName };
  if (el.id) o.id = el.id;
  if (el.hidden) o.hidden = true;
  for (const a of ["role", "aria-hidden", "aria-label"]) if (el.getAttribute(a) != null) o[a] = el.getAttribute(a);
  if (el.tagName === "CANVAS") o.size = [el.width, el.height];
  if (el.tagName === "BUTTON") o.text = el.textContent;
  if (el.children.length) o.children = el.children.map(tree);
  return o;
}

test("dive + charge live cards: one chrome (hidden root, 280x148 canvas, role=status task, readout, RETRY) (#8338 m5)", () => {
  const { ctx, dom } = loadDrills();
  const calls = [];
  const port = { retry: () => calls.push("retry"), variant: () => "low" };
  const G = { state: "menu", paused: false, player: null };
  const guides = { charge: ctx.DrillRegistry.get("charge").guide(G, port), dive: ctx.DrillRegistry.get("dive").guide(G, port) };
  const chrome = (name, controls) => ({ tag: "DIV", id: "learn-" + name + "-guide", hidden: true, children: [
    { tag: "CANVAS", "aria-hidden": "true", size: [280, 148] },
    { tag: "DIV", children: [{ tag: "STRONG", role: "status" }, { tag: "SPAN" }, ...controls] }] });
  const retry = (name) => ({ tag: "BUTTON", id: "learn-" + name + "-retry", text: "RETRY" });
  const chip = (s) => ({ tag: "BUTTON", id: "learn-charge-s" + s, text: "S" + s + " MANUAL" });
  assert.deepEqual(tree(dom.document.getElementById("learn-charge-guide")),
    chrome("charge", [{ tag: "DIV", id: "learn-charge-chips", children: [chip(1), chip(2), chip(3), retry("charge")] }]));
  const predict = { tag: "DIV", id: "learn-dive-predict", hidden: true, role: "group", "aria-label": "Predict the front load with higher anti-dive",
    children: ["Less", "Same", "More"].map(() => ({ tag: "BUTTON" })) };
  const dive = tree(dom.document.getElementById("learn-dive-guide"));
  dive.children[1].children[2].children = dive.children[1].children[2].children.map(b => ({ tag: b.tag }));   // the chips' wording is dive.js's PREDICT
  assert.deepEqual(dive, chrome("dive", [predict, retry("dive")]));
  assert.equal(dom.document.body.children.filter(c => /^learn-(charge|dive)-guide$/.test(c.id)).length, 2, "both on the body");
  dom.document.getElementById("learn-charge-retry").click();
  dom.document.getElementById("learn-dive-retry").click();
  assert.deepEqual(calls, ["retry", "retry"], "RETRY is port.retry");
  guides.charge.remove(); guides.dive.remove();
  assert.equal(dom.document.getElementById("learn-dive-guide")?.parentNode ?? null, null);
});

/* #11878 A2: the Wake drill had reused the Aero Lab's ids, so the two cards could share an id. It now has its own
   root and RETRY ids, and css/overlays.css styles them wherever it styles the Aero Lab's. */
test("wake's live card: its own root and retry ids, not aero's, styled like the Aero Lab's (#11878 A2)", () => {
  const { ctx, dom } = loadDrills();
  vm.runInContext(readFileSync(absSrc("js/learn-drills/wake.js"), "utf8"), ctx, { filename: absSrc("js/learn-drills/wake.js") });
  const calls = [];
  const guide = ctx.DrillRegistry.get("wake").guide({ state: "menu", paused: false, player: null }, { retry: () => calls.push("retry") });
  const root = dom.document.body.children.find(c => c.getAttribute?.("data-drill") === "wake" || c.dataset?.drill === "wake");
  assert.ok(root, "the wake card is on the body");
  assert.equal(root.id, "learn-wake-guide");
  assert.notEqual(root.id, "learn-aero-guide");
  assert.equal(dom.has("learn-aero-guide"), false, "no aero id while the wake card is up");
  const retry = dom.document.getElementById("learn-wake-retry");
  assert.ok(retry && retry.parentNode === root, "RETRY sits on the root, after the copy column");
  assert.notEqual(retry.id, "learn-aero-retry");
  retry.click();
  assert.deepEqual(calls, ["retry"]);
  guide.remove();

  // Selectors are comma lists here: compare each property through the rule that lists the id.
  const rules = cssRules(readFileSync(absSrc("css/overlays.css"), "utf8"));
  const listed = id => new RegExp("(^|,\\s*)#" + id + "(,|$)");
  for (const prop of ["position", "z-index", "pointer-events", "top", "background"]) {
    assert.ok(decl(rules, listed("learn-wake-guide"), prop), `#learn-wake-guide styles ${prop}`);
    assert.equal(decl(rules, listed("learn-wake-guide"), prop), decl(rules, listed("learn-aero-guide"), prop), prop + " as the Aero Lab's");
  }
  for (const prop of ["min-height", "pointer-events", "flex"]) {
    assert.equal(decl(rules, listed("learn-wake-retry"), prop), decl(rules, listed("learn-aero-retry"), prop), "RETRY " + prop);
  }
  // Every declaration a rule gives an Aero Lab root selector, the same selector on the Wake root gets too (same
  // media context; it may sit in a sibling list with the same declarations).
  const parts = r => r.selector.replace(/^:is\((.*)\)(.*)$/, (m, list, tail) => list.split(/,\s*/).map(x => x + tail).join(", ")).split(/,\s*/);
  const ctxOf = r => r.context.join("|");
  for (const r of rules) for (const sel of parts(r).filter(x => x.startsWith("#learn-aero-guide"))) {
    const wake = sel.replace("#learn-aero-guide", "#learn-wake-guide");
    for (const [prop, value] of r.decls) {
      const got = rules.find(w => ctxOf(w) === ctxOf(r) && parts(w).includes(wake) && w.decls.get(prop) === value);
      assert.ok(got, `${wake} gets ${prop}: ${value} as ${sel} does`);
    }
  }
});

/* #11878 A1: the drills that hand-built the live-card chrome build it with DrillCard.liveCard: the same chrome as
   dive and charge, each under its own ids, RETRY where it sat before (in the copy column, or after it on the root). */
test("harvest, taper, tyre-heat and wake live cards: the one liveCard chrome under their own ids (#11878 A1)", () => {
  const { ctx, dom } = loadDrills();
  for (const name of ["harvest", "taper", "tyre-heat", "wake"]) {
    vm.runInContext(readFileSync(absSrc("js/learn-drills/" + name + ".js"), "utf8"), ctx, { filename: absSrc("js/learn-drills/" + name + ".js") });
  }
  const calls = [];
  const port = { retry: () => calls.push("retry") };
  const G = { state: "menu", paused: false, player: null };
  const retry = (name) => ({ tag: "BUTTON", id: "learn-" + name + "-retry", text: "RETRY" });
  const chrome = (name, inCopy) => ({ tag: "DIV", id: "learn-" + name + "-guide", hidden: true, children: [
    { tag: "CANVAS", "aria-hidden": "true", size: [280, 148] },
    { tag: "DIV", children: [{ tag: "STRONG", role: "status" }, { tag: "SPAN" }, ...(inCopy ? [retry(name)] : [])] },
    ...(inCopy ? [] : [retry(name)])] });
  const where = { harvest: true, taper: true, "tyre-heat": false, wake: false };
  for (const [name, inCopy] of Object.entries(where)) {
    const guide = ctx.DrillRegistry.get(name).guide(G, port);
    const t = tree(dom.document.getElementById("learn-" + name + "-guide"));
    t.children[1].children[0] = { tag: t.children[1].children[0].tag, role: t.children[1].children[0].role };   // the task's wording is the drill's
    assert.deepEqual(t, chrome(name, inCopy), name);
    dom.document.getElementById("learn-" + name + "-retry").click();
    guide.remove();
  }
  assert.deepEqual(calls, ["retry", "retry", "retry", "retry"], "RETRY is port.retry");
});

// ── Multi-rep runs (descriptor `reps: {n, next, pick}`): each rep scored on a FRESH accumulator, next() arms the
//    following one, only the picked rep ("best", default, or "median") settles; a bare `reps: <number>` is inert.
const REP_SETUP = { flow: "gp", session: "race", track: "monza", weather: "dry", changeable: false, grid: "tier", duel: false, dirtyAir: "classic", wind: "real" };

/** One drill on a stub G; `drive(progs, clean)` runs one goal event (live ticks at each prog, then the done tick). */
function repRig(reps, { id = "rep", coach = {} } = {}) {
  const { ctx } = loadCard();
  const log = [], accs = [];
  let summary = { drill: null };
  const player = { prog: 100 };
  const G = { state: "menu", netPlay: { active: () => false }, store: memStore(), player, cars: [player],
    coach: { practiceGoal: () => "none", setPracticeGoal() {}, retry: () => (log.push("coach.retry"), true), ...coach },
    startRace() {}, quitToMenu() {}, announce: (m) => log.push(["announce", m]) };
  ctx.DrillRegistry.define({ id, lesson: "l", title: "T", goal: "slipstream", setup: REP_SETUP, begin: () => true,
    ...(reps === undefined ? {} : { reps }),
    sample: (g, acc) => { if (!acc.seen) { acc.seen = true; accs.push(acc); } acc.from = acc.from ?? g.player.prog; acc.max = Math.max(acc.max || 0, g.player.prog); },
    score: (g, last, acc) => ({ value: acc.max - acc.from, unit: "m", better: "high", clean: last.clean, metrics: [["gain", acc.max - acc.from, "m"]], verdict: "v" }),
    medals: { bronze: 5, silver: 10, gold: 20, goldClean: true } });
  const drills = ctx.DrillRegistry.create(G, { retry: () => (log.push("hooks.retry"), true), setDirtyAir() {},
    insights: () => ({ summary: () => summary }), reopenLesson() {} });
  drills.launch(id);
  if (coach.mark) drills.begin();   // pins the drill's start
  G.state = "race";
  const drive = (progs, clean = true) => {
    summary = { drill: { mode: "slipstream", done: false } };
    for (const p of progs) { player.prog = p; assert.equal(drills.tick(), null); }
    summary = { drill: { mode: "slipstream", done: true }, lastDrill: { clean, reason: "" } };
    return drills.tick();
  };
  return { ctx, G, drills, log, accs, drive };
}

test("reps: no reps: one goal event is one scored run, as before", () => {
  const { drills, drive, log } = repRig(undefined);
  assert.equal(drills.state().rep, undefined, "state() has no rep field");
  const r = drive([100, 112]);
  assert.equal(r.value, 12);
  assert.equal(r.reps, undefined);
  assert.deepEqual(r.metrics.map(m => m[0]), ["gain"], "no rep rows on the card");
  assert.deepEqual(log, [], "no next(), no announce");
});

test("reps: a bare `reps: <number>` is inert (#13601's descriptors carry one before the host reads it)", () => {
  const { drills, drive, log } = repRig(5);
  assert.equal(drills.state().rep, undefined);
  assert.equal(drive([100, 107]).value, 7);
  assert.deepEqual(log, []);
});

test("reps: pick best (the default): n reps, next() between them, only the best rep settles", () => {
  const { drills, drive, log, accs, G } = repRig({ n: 3, next: (g) => g.coach.retry() });
  assert.deepEqual({ ...drills.state().rep }, { i: 1, n: 3, best: null });
  assert.equal(drive([100, 106]), null, "rep 1 banks, no card");
  assert.deepEqual({ ...drills.state().rep }, { i: 2, n: 3, best: 6 });
  assert.equal(drive([100, 118]), null, "rep 2 banks");
  assert.deepEqual({ ...drills.state().rep }, { i: 3, n: 3, best: 18 });
  const r = drive([100, 109]);
  assert.equal(r.value, 18, "the best rep");
  assert.equal(r.medal, "silver", "the tier is the picked rep's own number");
  assert.equal(r.attempt, 1, "one settled result for the set");
  assert.equal(r.reps, 3);
  assert.deepEqual(r.metrics.map(m => [...m]), [["gain", 18, "m"], ["Clean reps", "3 of 3", ""], ["Rep average", "11.0", "m"]]);
  assert.deepEqual({ ...G.store.get("learnMedals.v1")["rep|classic"] }, { best: 18, medal: "silver", n: 1 }, "only the pick is saved");
  assert.deepEqual(log, ["coach.retry", ["announce", "REP 2/3"], "coach.retry", ["announce", "REP 3/3"]]);
  assert.equal(accs.length, 3, "a fresh accumulator per rep");
  assert.equal(new Set(accs).size, 3);
  assert.deepEqual({ ...drills.state().rep }, { i: 1, n: 3, best: null }, "the set is over");
  assert.equal(drills.tick(), null, "a finish is scored once");
});

test("reps: pick median: the middle clean rep settles; a failed rep never wins over a clean one", () => {
  const { drive } = repRig({ n: 4, pick: "median" });
  assert.equal(drive([100, 130], false), null, "an unclean 30");
  assert.equal(drive([100, 105]), null);
  assert.equal(drive([100, 115]), null);
  const r = drive([100, 110]);
  assert.equal(r.value, 10, "median of clean 15, 10, 5");
  assert.equal(r.clean, true);
  assert.equal(r.metrics.find(m => m[0] === "Clean reps")[1], "3 of 4");
});

test("reps: pick best: a clean rep beats a higher unclean one; with none clean the top failed rep settles", () => {
  const a = repRig({ n: 2 });
  a.drive([100, 140], false);
  assert.equal(a.drive([100, 108]).value, 8);
  const b = repRig({ n: 2 });
  b.drive([100, 104], false);
  const r = b.drive([100, 109], false);
  assert.equal(r.value, 9);
  assert.equal(r.clean, false);
});

test("reps: default next is the host's retry hook; RETRY mid-set starts a fresh set", () => {
  const { drills, drive, log } = repRig({ n: 3 });
  drive([100, 104]);
  assert.equal(log[0], "hooks.retry");
  assert.equal(drills.state().rep.i, 2);
  drills.retry();
  assert.deepEqual({ ...drills.state().rep }, { i: 1, n: 3, best: null }, "RETRY drops the banked reps");
});

test("reps: default next in a drill with a pinned start is that start, not the player's checkpoint (#14513)", () => {
  const asked = [];
  const { drive, log } = repRig({ n: 3 }, { coach: { mark: () => ({ own: true }), retry: (o) => (asked.push({ ...o }), true) } });
  drive([100, 104]);
  assert.deepEqual(asked, [{ drill: true }]);
  assert.deepEqual(log, [["announce", "REP 2/3"]], "never hooks.retry, the player's own point");
});

test("a voided run without reps ends on a NOT SCORED card: no score, no save, RETRY and BACK only (#14513)", () => {
  const start = { own: true };
  const { ctx, G, drills, drive, log } = repRig(undefined, { coach: { mark: () => start, retry: () => (start.own = true) } });
  const $ = (id) => ctx.document.getElementById(id);
  start.own = false;   // a REWIND, or a saved starting point
  assert.equal(drive([100, 130]), null);
  assert.deepEqual([drills.state().voided, drills.state().result, drills.state().attempt, drills.lastResult()], [true, null, 0, null]);
  assert.ok(drills.active().result, "the race is held as under a medal card (game.js reads active().result)");
  assert.equal($("drill-card-medal").textContent, "NOT SCORED");
  ctx.DrillCard.refresh({ value: 9, unit: "m", medal: "gold", verdict: "an earlier run" });   // Racing Lines' answer, after a void
  assert.equal($("drill-card-medal").textContent, "NOT SCORED", "a re-scored earlier run does not repaint this card");
  assert.deepEqual([...$("drill-card-actions").children].map(b => b.id), ["drill-card-retry", "drill-card-back"]);
  assert.equal(G.store.get("learnMedals.v1"), undefined);
  assert.deepEqual(log, [], "no banner: the card says it");
  assert.equal(drills.tick(), null, "a voided finish is handled once");
  $("drill-card-retry").click();
  assert.equal(ctx.DrillCard.open(), false);
  assert.equal(!!drills.state().voided, false);
  assert.equal(drive([100, 130]).medal, "gold", "the full run after RETRY is scored");
});

test("reps: a next() that cannot re-arm settles the reps banked so far", () => {
  const { drive } = repRig({ n: 5, next: () => false });
  const r = drive([100, 111]);
  assert.equal(r.value, 11);
  assert.equal(r.reps, 1);
});

test("reps: reps.n below 2 is inert", () => {
  const { drills, drive } = repRig({ n: 1 });
  assert.equal(drills.state().rep, undefined);
  assert.equal(drive([100, 103]).reps, undefined);
});

test("reps: a next() that throws keeps the banked reps and settles them (review F1)", () => {
  const { ctx, drive } = repRig({ n: 3, next: () => { throw new Error("boom"); } });
  ctx.Log.warn = () => {};
  const r = drive([100, 113]);
  assert.equal(r.value, 13, "the banked rep settles, no dead run");
  assert.equal(r.reps, 1);
});

test("reps: a rep score() rejects still counts as a goal event, so a set never runs past n (review F2)", () => {
  const { ctx } = loadCard();
  const r = repRigLow(ctx, { n: 2 }, [null, 6]);
  assert.equal(r.value, 6, "two goal events settle the one scored rep");
  assert.equal(r.reps, 1);
});

test("reps: better 'low' ranks the smallest value first, for best and median (review F4)", () => {
  const { ctx } = loadCard();
  const run = (pick, values) => {
    const ret = repRigLow(ctx, { n: values.length, pick }, values);
    return ret.value;
  };
  assert.equal(run("best", [4, 2, 7]), 2);
  assert.equal(run("median", [4, 2, 7]), 4);
  assert.equal(run("median", [9, 3, 5, 7]), 5, "an even pool: the better of the middle two");
});

/** A better:"low" rep drill whose score() returns the queued values in order. */
function repRigLow(ctx, reps, values) {
  const id = "low-" + reps.pick + "-" + values.join("-");
  let summary = { drill: null }, i = 0;
  const player = { prog: 100 };
  const G = { state: "menu", netPlay: { active: () => false }, store: memStore(), player, cars: [player],
    coach: { practiceGoal: () => "none", setPracticeGoal() {} }, startRace() {}, quitToMenu() {}, announce() {} };
  ctx.DrillRegistry.define({ id, lesson: "l", goal: "braking", setup: REP_SETUP, begin: () => true, reps,
    score: () => { const v = values[i++]; return v == null ? null : { value: v, unit: "m", better: "low", clean: true }; }, medals: { bronze: 9, silver: 5, gold: 2 } });
  const drills = ctx.DrillRegistry.create(G, { retry: () => true, setDirtyAir() {}, insights: () => ({ summary: () => summary }), reopenLesson() {} });
  drills.launch(id);
  G.state = "race";
  let r = null;
  for (const _ of values) {
    summary = { drill: { mode: "braking", done: false } }; drills.tick();
    summary = { drill: { mode: "braking", done: true }, lastDrill: { clean: true } }; r = drills.tick();
  }
  return r;
}

/* #15665: LEARN and BEAT THE STEWARD instruction cards must not intersect the touch controls at 852x393: the phone
   dock stand-off in css/overlays.css, then the same geometry through the UI-fit check (hud-geometry). */
const box = (key, role, x, y, w, h, round = false) => ({
  key, role, visible: true, exists: true,
  x, y, r: x + w, b: y + h, w, h,
  round, cx: x + w / 2, cy: y + h / 2, rr: w / 2, contains: [],
});

function dockShiftRules(rules) {
  return rulesFor(rules, /body:not\(\.desktop\)/).filter((r) =>
    /:is\(/.test(r.selector) && r.decls.has("left") && /dock-r-w/.test(r.decls.get("max-width") || ""));
}

test("CSS: phone drill cards shift left and cap width with --dock-r-w (#15665)", () => {
  const rules = cssRules(readFileSync(absSrc("css/overlays.css"), "utf8"));
  const shifted = dockShiftRules(rules);
  assert.equal(shifted.length, 3, "three :is() phone rules reserve the right dock");
  for (const r of shifted) {
    assert.ok(r.decls.get("left")?.includes("dock-r-w"), "left uses the published stand-off");
    assert.ok(r.decls.get("max-width")?.includes("dock-r-w"), "width caps before the dock column");
  }
  // #16046 L4: every on-track LEARN card is in the row, the Racing Lines card included.
  const covered = shifted.map((r) => r.selector).join(" ");
  for (const id of ["aero", "wake", "grip", "taper", "torque", "telemetry", "rain", "charge", "harvest", "dive", "tyre-heat", "lines"]) {
    assert.ok(covered.includes(`#learn-${id}-guide`), `#learn-${id}-guide keeps clear of the touch dock`);
  }
  const drillOnly = decl(rules, "body:not(.desktop) #drill-card", "max-width");
  assert.ok(drillOnly && drillOnly.includes("26rem") && drillOnly.includes("dock-r-w"),
    "#drill-card keeps the 26rem lane inside the dock cap");
});

test("UI fit: shifted steward guide clears BOOST / OT / AERO at 852×393", () => {
  const W = 852, H = 393;
  const ins = { sal: 0, sar: 0, sat: 0, sab: 21 };
  const dockRW = 118;
  const gap = 8;
  const cardW = Math.min(W * 0.52, W - dockRW - 3 * gap);
  const cardLeft = W / 2 - dockRW / 2 - cardW / 2;
  const cardTop = Math.max(51, H * 0.13);
  const guide = box("learn-grip-guide", "hud", cardLeft, cardTop, cardW, 200);

  const tap = 72;
  const colRight = W - 12 - ins.sar;
  const colLeft = colRight - tap;
  const bottom = H - 10 - ins.sab;
  const boost = box("btn-boost", "ctrl", colLeft, bottom - tap, tap, tap, true);
  const ot = box("btn-ot", "ctrl", colLeft, bottom - 2 * tap - gap * 2 / 3, tap, tap, true);
  const aero = box("btn-aero", "ctrl", colLeft, bottom - 3 * tap - 2 * gap * 2 / 3, tap, tap, true);

  const cardRight = cardLeft + cardW;
  assert.ok(cardRight <= colLeft - gap,
    `card ends before the tap column (right=${cardRight}, taps from ${colLeft})`);
  assert.ok(cardLeft < (W - cardW) / 2 - 0.5,
    "the dock shift sits the band left of a screen-centred card");

  const after = analyzeOverlap([guide, boost, ot, aero], W, H, ins);
  assert.equal(after.hudClash.length, 0, "shifted guide vs grp-taps: " + after.hudClash.join(", "));
  for (const ctrl of [boost, ot, aero]) {
    assert.ok(overlapArea(guide, ctrl) < 1, `${ctrl.key} must not intersect the guide`);
  }
});

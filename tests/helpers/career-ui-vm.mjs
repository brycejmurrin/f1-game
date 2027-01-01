/* career-ui-vm.mjs — CareerScreen (career-ui.js + career-setup-ui.js + career-guide.js) in a VM on mini-dom, with a
 * Career stub rich enough for the slot picker, NEW CAREER setup and the hub. Moved out of
 * tests/unit/setup-screens-state.test.mjs so career-guide.test.mjs drives the same hub (#12467 D1).
 */
import assert from "node:assert/strict";
import vm from "node:vm";
import { i18nStub } from "./i18n-stub.mjs";
import { makeDom } from "./mini-dom.mjs";
import { DOM_SOURCE } from "./seed-dom.mjs";
import { absSrc } from "./abs-src.mjs";
import { read } from "./root.mjs";
import { screensStub } from "./screens-stub.mjs";
import { careerRecord } from "./real-career.mjs";
import { ensureGameModes } from "./game-modes-vm.mjs";

// `const X = (function…` lands in the VM's lexical scope; as `var` it lands on the sandbox.
const src = (p) => read(p).replace(/^const\b/gm, "var");

export function sandbox(dom, extra = {}) {
  const sb = {
    I18n: i18nStub(),
    Math, console, Object, Array, Number, String, JSON, Map, Set, Date, parseFloat, parseInt, isFinite,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document,
    addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {},
    GameAudio: { uiTick() {}, uiSelect() {}, uiReject() {}, init() {} },
    ScrollFade: { refresh() {} },
    GameStore: { hexToRgb: () => [0.1, 0.2, 0.3], rgbToHex: () => "#112233" },
    ...extra,
  };
  sb.window = sb;
  sb.Screens ??= screensStub((id) => sb.document?.getElementById?.(id) ?? null);   // #7924 m8a
  return sb;
}

// mini-dom's `textContent = ""` does not drop children, so a pane rebuilt by
// the module accumulates; a test that asks "what is on the pane NOW" empties
// the pane itself first and reads only the build that follows.
export const empty = (dom, ...ids) => ids.forEach((id) => { dom.byId(id).children.length = 0; });
export const texts = (root, sel) => root.querySelectorAll(sel).map((n) => n.textContent);
export const rowValue = (root, key) => {
  const r = root.querySelectorAll(".cr-row").find((x) => x.querySelector(".cr-row-k").textContent === key);
  return r ? r.querySelector(".cr-row-v").textContent : null;
};

/* ── CAREER (#career): CareerUI in a VM ─────────────────────────────────── */

export const TEAMS = [
  { id: "custom", name: "My Team", short: "YOU", tier: 2, custom: true, engine: "Custom",
    color: [1, 0, 0], color2: [0, 0, 1], stats: { speed: 70, accel: 70, cornering: 70, braking: 70 },
    drivers: [{ name: "You", code: "YOU", num: 99 }] },
  { id: "haas", name: "Haas", short: "HAA", tier: 4, engine: "Ferrari",
    color: [1, 1, 1], color2: [0, 0, 0], stats: { speed: 78, accel: 80, cornering: 79, braking: 81 },
    drivers: [{ name: "Esteban Ocon", code: "OCO", num: 31 }, { name: "Oliver Bearman", code: "BEA", num: 87 }] },
  { id: "sauber", name: "Audi", short: "AUD", tier: 3, engine: "Audi",
    color: [0, 1, 0], color2: [0, 0, 0], stats: { speed: 82, accel: 82, cornering: 82, braking: 82 },
    drivers: [{ name: "Nico Hulkenberg", code: "HUL", num: 27 }, { name: "Gabriel Bortoleto", code: "BOR", num: 5 }] },
];

export function careerStub(opts = {}) {
  const used = (code, teamName) => ({ used: true, code, teamName, year: 2026, round: 2, rounds: 24,
    money: 1234, seasons: 1, wins: 0, titles: 0 });
  const data = { driver: [used("YOU", "Haas"), { used: false }, { used: false }],
                 myteam: [{ used: false }, { used: false }, { used: false }] };
  let ptr = { flavour: "driver", i: 0 };
  let career = opts.career || null;
  let objPick = opts.objPick || 0;
  let talks = null;
  const C = {
    SLOTS: 3, FLAVOURS: ["driver", "myteam"], OBJ_BONUS: 150, OBJ_REP: 2, GRANT: 5000,
    FACILITY_MAX: 8, FACILITY_DISCOUNT: 0.05, FACILITY_DISCOUNT_MAX: 0.4, HISTORY_MAX: 12, RESEARCH_MULT: 3,
    PRIZE: [900, 700, 560], START_MONEY: { driver: 1200, myteam: 2000 }, SPONSOR_KINDS: [{ pay: 400 }],
    calls: [], ...careerRecord,
    slots: (fl) => (fl ? [fl] : C.FLAVOURS).flatMap((f) => data[f].map((s, i) =>
      ({ ...s, flavour: f, i, live: !!s.used && ptr.flavour === f && ptr.i === i }))),
    slot: () => ({ ...ptr }),
    useSlot: (f, i) => { ptr = { flavour: f, i }; C.calls.push(["useSlot", f, i]); },
    selectSlot: (f, i) => {
      if (opts.slotFailure) return { ok: false, durable: false, reason: opts.slotFailure };
      C.useSlot(f, i);
      return { ok: true, career: data[f][i].used ? career : null };
    },
    firstFree: (f) => data[f].findIndex((s) => !s.used),
    usedCount: (fl) => C.slots(fl).filter((s) => s.used).length,
    slotRevision: (f, i) => `${f}:${i}:1`,
    deleteSlot: (f, i, revision) => {
      assert.equal(revision, C.slotRevision(f, i));
      data[f][i] = { used: false };
      C.calls.push(["deleteSlot", f, i]);
      return { ok: true, durable: true, reason: null };
    },
    active: () => career != null, data: () => career, load: () => career,
    setCareer: (c) => { career = c; },
    freeAgents: () => [{ name: "Yuki Nakamura", code: "NKM", num: 52, tier: 3, ask: 38 },
                       { name: "Sam Okonkwo", code: "OKO", num: 73, tier: 4, ask: 18 }],
    salaryFor: (t, rep) => Math.round(20 + rep * 1.2 + t.tier * 15),
    state: () => opts.state || null,
    conflicted: () => false, seasonDone: () => false,
    objective: () => ({ type: "mate" }), objectiveLabel: (o) => o && o.label || "Beat your team-mate",
    // The round's three briefs. `locked` flips the hub to the single-line form.
    OBJ_CHOICES: 3,
    objectiveChoices: () => [{ type: "mate", label: "Beat your team-mate" },
                             { type: "points", label: "Score championship points" },
                             { type: "clean", label: "Clean race" }],
    objectivePick: () => objPick,
    objectiveLocked: () => !!opts.objLocked,
    chooseObjective: (i) => { C.calls.push(["chooseObjective", i]); objPick = i; return true; },
    // The silly-season block, drawn only when a test passes `opts.paddock`. Mirrors
    // js/career/career-market.js: a choice is made once, and only with an interested team.
    paddock: () => (opts.paddock ? { rumours: [], moves: [], interested: [], canChoose: !talks, talks, ...opts.paddock } : null),
    chooseTalks: (choice, teamId) => {
      C.calls.push(["chooseTalks", choice, teamId ?? null]);
      const p = C.paddock();
      if (!p || talks || (choice !== "loyal" && !p.interested.some((t) => t.teamId === teamId))) return false;
      talks = { year: career.year, choice, teamId: teamId ?? null };
      return true;
    },
    // The real one seals the save: from then on state().ended is set.
    retire: () => {
      C.calls.push(["retire"]);
      opts.state = { ...opts.state, ended: { reason: "retired", year: career.year } };
      return true;
    },
    budget: () => (opts.budget != null ? opts.budget : 1170),
    freeMoney: () => false, partsCount: () => ({ owned: 27, total: 224 }),
    marketValue: () => 40, driverStandings: () => [], offerBar: (t) => 92 - t * 18,
    // The season-target rungs. Mirrors js/career/career.js AMBITION — the setup
    // form and the offers sheet both build their picker straight off it, so a
    // stub without it throws where the real Career never would.
    AMBITION: [{ key: "modest", name: "PLAY IT SAFE", delta: 3, rep: 3, mv: 6 },
               { key: "expected", name: "WHAT THEY ASK", delta: 0, rep: 5, mv: 12 },
               { key: "ambitious", name: "PROMISE MORE", delta: -3, rep: 8, mv: 20 }],
    // A contract's goal is a KIND now, and the hub reads its label and its live
    // progress rather than assuming a championship position. Mirrors
    // js/career/career.js GOAL_KINDS closely enough for the hub to render.
    goalLabel: (g) => (!g ? "" : g.type === "teamPos" ? `Take the team to P${g.value} or better in the constructors'`
      : g.type === "beatMate" ? "Finish the season ahead of your team-mate"
      : `Finish P${g.value} or better in the championship`),
    goalNow: () => (opts.goalNow !== undefined ? opts.goalNow : "P7"),
    goalOnTrack: () => (opts.goalOnTrack !== undefined ? opts.goalOnTrack : false),
    ambition: () => (opts.amb != null ? opts.amb : 1),
    ambitionOf: (d) => (d && Number.isInteger(d.ambition) ? d.ambition : 1),
    setAmbition: (i) => { C.calls.push(["setAmbition", i]); return i; },
    goalValueFor: (t, a) => 10 - a,
    roundsTotal: () => 24, prizeFor: () => 100, researchCost: () => 0,
  };
  return C;
}

export function loadCareerUi(careerOpts = {}, uiGlobals = {}) {
  const dom = makeDom({ tagFor: (id) => (/^(cr-back|cr-go|cr-garage|co-back|ch-back|cg-back)$/.test(id) ? "button" : "div") });
  const Career = careerStub(careerOpts);
  const G = {
    $: (id) => dom.byId(id), els: { overlay: dom.byId("overlay") },
    soundOn: false, flow: "gp", session: "race", season: null,
    store: { get: (k, d) => d, set() {} },
    cssCol: () => "#fff", openCareer() {}, openGarage() {}, openRaceSettings() {}, refreshCareerButton() {}, qualiClear() {},
    armConfirm: (btn, txt, act) => { act(); return true; },
  };
  const sb = sandbox(dom, {
    Career,
    Teams: { ink: (t) => t && t.color, LIST: TEAMS, byId: (id) => TEAMS.find((t) => t.id === id), POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
             // Mirrors js/data/teams.js (see career-legends.test.mjs).
             isReal: (t) => !!t && !t.custom && !t.legends },
    DriverRatings: { get: () => ({ pace: 70, craft: 60 }), AXES: ["pace"] },
    Parts: { CATALOG: [], getCost: () => (careerOpts.fitted != null ? careerOpts.fitted : 0) },
    Tracks: { SEASON: [{ name: "Bahrain", country: "BHR" }, { name: "Jeddah", country: "KSA" },
                       { name: "Melbourne", country: "AUS" }, { name: "Suzuka", country: "JPN" }] },
    GameStore: { seasonDriverId: (t, i) => t + ":" + i },
    // resume() repairs a career alias and sanitises the round; career-ui's
    // return-to-menu goes through it now, as game.js always did.
    SeasonCal: { hasProgress: () => false, rounds: () => 24, load: () => null },
    Reliability: { REASONS: ["engine"], TIER_RISK: [0.02, 0.06] },
    PhysicsConsts: { DIFF: { EASY: 1 } },
    ...uiGlobals,
  });
  vm.runInNewContext(DOM_SOURCE, sb, { filename: absSrc("js/ui/dom.js") });   // Dom.el, over this sandbox's document
  vm.runInNewContext(src("js/career/experience.js"), sb, { filename: absSrc("js/career/experience.js") });
  vm.runInNewContext(src("js/career/career-setup-ui.js"), sb, { filename: absSrc("js/career/career-setup-ui.js") });
  vm.runInNewContext(src("js/career/career-guide.js"), sb, { filename: absSrc("js/career/career-guide.js") });   // CareerGuide (#9277 m1)
  ensureGameModes(sb);
  vm.runInNewContext(src("js/career/career-ui.js"), sb, { filename: absSrc("js/career/career-ui.js") });
  const ui = sb.CareerScreen.create(G);
  return { dom, ui, Career, G, sb, $: G.$ };
}

export const hubCareer = () => ({
  year: 2026, flavour: "driver", driver: { code: "YOU", name: "You" }, team: "haas", seat: 1,
  deal: { team: "haas", left: 1, salary: 101, bonusPt: 16, goal: { value: 14 } },
  season: { round: 2, pts: {}, driverCodes: {} }, fitted: {}, owned: [], tdev: {},
  roster: null, history: [], results: [], offers: [], moves: [],
});
export const hubState = (over = {}) => ({
  money: 800, rep: 40, round: 2, rounds: 24, sponsor: null,
  facility: 0, facilityCost: 1200, facilityDiscount: 0,
  budgetCost: 900, budgetLvl: 0, budget: 1170, budgetNext: 1346, dnfs: 0, hire: null, offers: 0, ...over,
});

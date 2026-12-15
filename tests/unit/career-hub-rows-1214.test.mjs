/* career-hub-rows-1214.test.mjs — batch #11821 (hunt #11812), the career
 * hub's rows as BEHAVIOUR in a VM on tests/helpers/mini-dom.mjs.
 *   H1 the CHAMPIONSHIP card showed the top five only, so a player in P6 or
 *      lower had no row of their own; it now pins theirs at the real rank.
 *   H2 a slot card printed the raw balance while the hub meter said
 *      UNLIMITED under EXTRA FUNDS (Career.freeMoney); both now agree.
 * The harness is career-hub-spend.test.mjs's, plus CareerGuide for the slots screen.
 *
 * Run: node --test tests/unit/career-hub-rows-1214.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { DOM_SOURCE } from "../helpers/seed-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

// `const X = (function…` lands in the VM's lexical scope; as `var` it lands on the sandbox.
const run = (sb, p) => loadJs(sb, p, { constToVar: true });

function sandbox(dom, extra = {}) {
  const sb = {
    I18n: i18nStub(),
    Math, console, Object, Array, Number, String, JSON, Map, Set, Date, parseFloat, parseInt, isFinite,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document,
    addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {},
    GameAudio: { uiTick() {}, uiSelect() {}, uiReject() {}, init() {} },
    ScrollFade: { refresh() {} },
    ...extra,
  };
  sb.window = sb;
  sb.Screens ??= screensStub((id) => sb.document?.getElementById?.(id) ?? null);   // #7924 m8a
  return sb;
}

/* ── CAREER HUB / OFFERS: CareerUI in a VM ─────────────────────────────── */

const TEAMS = [
  { id: "haas", name: "Haas", short: "HAA", tier: 4, engine: "Ferrari", color: [1, 1, 1], color2: [0, 0, 0],
    stats: { speed: 78, accel: 80, cornering: 79, braking: 81 },
    drivers: [{ name: "Esteban Ocon", code: "OCO", num: 31 }, { name: "Oliver Bearman", code: "BEA", num: 87 }] },
  { id: "sauber", name: "Audi", short: "AUD", tier: 3, engine: "Audi", color: [0, 1, 0], color2: [0, 0, 0],
    stats: { speed: 82, accel: 82, cornering: 82, braking: 82 },
    drivers: [{ name: "Nico Hulkenberg", code: "HUL", num: 27 }, { name: "Gabriel Bortoleto", code: "BOR", num: 5 }] },
];
const OFFERS = [{ teamId: "haas", years: 1, salary: 99, goal: { type: "teamPos", value: 8 } },
                { teamId: "sauber", years: 2, salary: 120, goal: { type: "teamPos", value: 6 } }];
const hubCareer = () => ({
  year: 2026, flavour: "driver", driver: { code: "YOU", name: "You" }, team: "haas", seat: 1, money: 5000,
  deal: { team: "haas", left: 0, salary: 101, bonusPt: 16, goal: { value: 14 } },
  season: { round: 2, pts: {}, driverCodes: {} }, fitted: {}, owned: [], tdev: {},
  roster: null, history: [], results: [], offers: OFFERS.map((o) => ({ ...o })), moves: [],
});
const hubState = (over = {}) => ({
  money: 5000, rep: 40, round: 2, rounds: 24, sponsor: null,
  facility: 0, facilityCost: 1200, facilityDiscount: 0,
  budgetCost: 900, budgetLvl: 0, budget: 1170, dnfs: 0, hire: null, offers: 0, ...over,
});

function careerStub(career, state) {
  const C = {
    SLOTS: 3, FLAVOURS: ["driver", "myteam"], GRANT: 5000, OBJ_BONUS: 150, FACILITY_DISCOUNT: 0.05,
    AMBITION: [{ key: "modest", name: "PLAY IT SAFE", delta: 3 }, { key: "expected", name: "WHAT THEY ASK", delta: 0 },
               { key: "ambitious", name: "PROMISE MORE", delta: -3 }],
    calls: [], free: false,
    slots: () => [{ flavour: "driver", i: 0, used: true, live: true }], slot: () => ({ flavour: "driver", i: 0 }),
    active: () => true, data: () => career, load: () => career, state: () => state,
    conflicted: () => false, seasonDone: () => false,
    grant: (n) => { C.calls.push(["grant", n]); },
    freeMoney: (v) => { if (v !== undefined) { C.free = v; C.calls.push(["freeMoney", v]); } return C.free; },
    upgradeFacility: () => { C.calls.push(["upgradeFacility"]); return true; },
    upgradeBudget: () => { C.calls.push(["upgradeBudget"]); return true; },
    objective: () => ({ type: "mate" }), objectiveLabel: () => "Beat your team-mate",
    objectiveChoices: () => [{ type: "mate", label: "Beat your team-mate" }], objectivePick: () => 0,
    objectiveLocked: () => false, chooseObjective: () => true,
    budget: () => 1170, marketValue: () => 40, driverStandings: () => [], offerBar: (t) => 92 - t * 18,
    goalLabel: (g) => (g ? `Take the team to P${g.value} or better in the constructors'` : ""),
    goalNow: () => "P7", goalOnTrack: () => false,
    ambition: () => 1, ambitionOf: () => 1, setAmbition: (i) => i, goalValueFor: (t, a) => 10 - a,
    roundsTotal: () => 24, prizeFor: () => 100, researchCost: () => 0, salaryFor: () => 100, freeAgents: () => [],
    offerPreview: (i) => (career.offers[i] ? {
      moving: career.offers[i].teamId !== career.team, teamName: "T" + i, teammate: null,
      deal: { years: 1, salary: 99, bonusPt: 10, goal: career.offers[i].goal }, currentCap: 1170, cap: 1170,
      retained: { money: 5000, facility: 0 }, resolvedFitted: {}, currentFitted: {}, fitted: {}, lostResearch: [],
    } : null),
    acceptOffer: () => true,
  };
  return C;
}

function loadCareerUi(state = hubState(), over = {}) {
  const dom = makeDom({ tagFor: (id) => (/^(cr-back|cr-go|cr-garage|co-back|ch-back|cg-back)$/.test(id) ? "button"
    : id === "cr-funds" ? "details" : "div") });
  const career = Object.assign(hubCareer(), over.careerData || {});
  const Career = Object.assign(careerStub(career, state), over.career || {});
  const G = {
    $: (id) => dom.byId(id), els: { overlay: dom.byId("overlay") },
    soundOn: false, flow: "gp", session: "race", season: null,
    store: { get: (k, d) => d, set() {} },
    cssCol: () => "#fff", openCareer() {}, openGarage() {}, openRaceSettings() {}, refreshCareerButton() {}, qualiClear() {},
    armConfirm: (btn, txt, act) => { act(); return true; },
  };
  const sb = sandbox(dom, {
    Career,
    Teams: { LIST: TEAMS, byId: (id) => TEAMS.find((t) => t.id === id), POINTS: [25, 18, 15], isReal: (t) => !!t && !t.custom && !t.legends },
    DriverRatings: { get: () => ({ pace: 70, craft: 60 }), AXES: ["pace"] },
    Parts: over.parts || { CATALOG: [], getCost: () => 0 },
    Tracks: { SEASON: [{ name: "Bahrain", country: "BHR" }, { name: "Jeddah", country: "KSA" },
                       { name: "Melbourne", country: "AUS" }, { name: "Suzuka", country: "JPN" }] },
    GameStore: { seasonDriverId: (t, i) => t + ":" + i },
    SeasonCal: { hasProgress: () => false, rounds: () => 24, load: () => null, ...(over.seasonCal || {}) },
    Reliability: { REASONS: ["engine"], TIER_RISK: [0.02, 0.06] },
    PhysicsConsts: { DIFF: { EASY: 1 } },
  });
  vm.createContext(sb);
  vm.runInContext(DOM_SOURCE, sb, { filename: absSrc("js/ui/dom.js") });
  run(sb, "js/career/experience.js");
  run(sb, "js/career/career-setup-ui.js");
  run(sb, "js/career/career-guide.js");
  run(sb, "js/career/career-ui.js");
  const ui = sb.CareerScreen.create(G);
  return { dom, ui, Career, $: G.$ };
}


// Eight drivers, the player (haas:1) eighth on points.
const ORDER = ["sauber:0", "sauber:1", "haas:0", "a:0", "b:0", "c:0", "d:0", "haas:1"];
const eightCareer = () => ({ season: { round: 2,
  pts: Object.fromEntries(ORDER.map((id, i) => [id, 80 - i * 10])),
  driverCodes: Object.fromEntries(ORDER.map((id) => [id, id === "haas:1" ? "YOU" : id.toUpperCase()])) } });
const rankByPts = { rank: (s, a, b) => s.pts[b] - s.pts[a] };
const champRows = (dom) => {
  const heads = dom.document.body.querySelectorAll(".res-row");
  return heads.map((r) => ({ you: r.className.includes("you"),
    pos: r.querySelector(".res-pos").textContent, name: r.querySelector(".res-name").textContent }));
};

test("#11821 H1 hub CHAMPIONSHIP: a player in P8 gets a pinned .you row showing P8", () => {
  const { dom, ui } = loadCareerUi(hubState(), { careerData: eightCareer(), seasonCal: rankByPts });
  ui.openHub();
  const rows = champRows(dom);
  assert.deepEqual(rows.map((r) => r.pos), ["1", "2", "3", "4", "5", "8"], "top five, then the player at the real rank");
  const you = rows.filter((r) => r.you);
  assert.equal(you.length, 1);
  assert.deepEqual(you[0], { you: true, pos: "8", name: "YOU" });
  const box = dom.document.body.querySelectorAll(".cr-champ");
  assert.equal(box.length, 1, "the rows sit in one box, so the sticky .you row cannot leave the card");
  assert.equal(box[0].querySelectorAll(".res-row").length, 6);
});

test("#11821 H1 hub CHAMPIONSHIP: a player inside the top five is not repeated", () => {
  const data = eightCareer();
  data.season.pts["haas:1"] = 75;                                   // second
  const { dom, ui } = loadCareerUi(hubState(), { careerData: data, seasonCal: rankByPts });
  ui.openHub();
  const rows = champRows(dom);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.filter((r) => r.you).map((r) => r.pos), ["2"]);
});

const slotMeta = (dom) => dom.document.body.querySelectorAll(".cr-slot-meta").map((m) => m.textContent.trim());
const usedSlot = { flavour: "driver", i: 0, used: true, live: true, code: "YOU", teamName: "Haas",
  year: 2026, round: 2, rounds: 24, money: 5000, seasons: 1, wins: 0, titles: 0 };

for (const free of [false, true]) {
  test(`#11821 H2 slot card money agrees with the hub meter (freeMoney ${free ? "on" : "off"})`, () => {
    const { dom, ui, Career } = loadCareerUi(hubState(), { career: { slots: () => [{ ...usedSlot }], slotRevision: () => 1 } });
    Career.free = free;
    ui.openSlots();
    const meta = slotMeta(dom).find((t) => t.includes("round"));
    assert.ok(meta, "the used slot's round line renders");
    assert.match(meta, free ? / · UNLIMITED$/ : / · 5,000 cr$/);
    ui.close();
    ui.openHub();
    const bal = dom.document.body.querySelectorAll(".cr-meter")
      .filter((m) => m.querySelector(".cr-meter-lbl").textContent === "BALANCE")
      .map((m) => m.querySelector(".cr-meter-val").textContent).pop();
    assert.ok(bal, "the hub BALANCE meter renders");
    assert.equal(bal, free ? "UNLIMITED" : "5,000 cr", "the hub meter says the same");
  });
}

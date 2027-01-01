/* career-hub-rows-1214.test.mjs — #11821 (hunt #11812): two career-hub rows,
 * as BEHAVIOUR in a VM on tests/helpers/mini-dom.mjs.
 *   H1 the hub CHAMPIONSHIP card sliced the top five and marked YOU only inside
 *      the slice: a player in P8 saw no row of their own. Their row is pinned
 *      below the five at its real rank.
 *   H2 the slot card printed the raw balance while the hub BALANCE meter said
 *      UNLIMITED under EXTRA FUNDS · UNLIMITED (Career.freeMoney()).
 *   K1 (#16081) YOUR CONTRACT on the season review printed the driver's place under a goal judged on the team's.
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
import { careerRecord } from "../helpers/real-career.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";
import { hubCareer, hubState, loadCareerUi } from "../helpers/career-ui-vm.mjs";

// `const X = (function…` as `var` lands on the sandbox (DOM_SOURCE contextifies it first).
const run = (sb, p) => loadJs(sb, p, { constToVar: true });

const TEAMS = [
  { id: "haas", name: "Haas", short: "HAA", tier: 4, engine: "Ferrari", color: [1, 1, 1], color2: [0, 0, 0],
    stats: { speed: 78, accel: 80, cornering: 79, braking: 81 },
    drivers: [{ name: "Esteban Ocon", code: "OCO", num: 31 }, { name: "Oliver Bearman", code: "BEA", num: 87 }] },
];

// Eight drivers; the player (haas seat 1) is eighth on points.
function season(playerPts) {
  const pts = { "t1:0": 80, "t1:1": 70, "t2:0": 60, "t2:1": 50, "t3:0": 40, "t3:1": 30, "haas:0": 20, "haas:1": playerPts };
  const driverCodes = Object.fromEntries(Object.keys(pts).map((k) => [k, k === "haas:1" ? "YOU" : k.toUpperCase()]));
  return { round: 4, pts, driverCodes };
}

function load({ playerPts = 10, free = false } = {}) {
  const dom = makeDom({ tagFor: (id) => (/^(cr-back|cr-go|cr-garage|co-back|ch-back|cg-back)$/.test(id) ? "button"
    : id === "cr-funds" ? "details" : "div") });
  const career = {
    year: 2026, flavour: "driver", driver: { code: "YOU", name: "You" }, team: "haas", seat: 1, money: 5000,
    deal: { team: "haas", left: 1, salary: 101, bonusPt: 16, goal: { value: 14 } },
    season: season(playerPts), fitted: {}, owned: [], tdev: {},
    roster: null, history: [], results: [], offers: [], moves: [],
  };
  const state = {
    money: 5000, rep: 40, round: 4, rounds: 24, sponsor: null, facility: 0, facilityCost: 1200, facilityDiscount: 0,
    budgetCost: 900, budgetLvl: 0, budget: 1170, budgetNext: 1346, dnfs: 0, hire: null, offers: 0,
  };
  const slot = { flavour: "driver", i: 0, used: true, live: true, code: "YOU", teamName: "Haas", year: 2026,
    round: 4, rounds: 24, money: 5000, seasons: 1, wins: 0, titles: 0 };
  const Career = {
    SLOTS: 3, FLAVOURS: ["driver", "myteam"], GRANT: 5000, OBJ_BONUS: 150, FACILITY_DISCOUNT: 0.05,
    AMBITION: [{ key: "expected", name: "WHAT THEY ASK", delta: 0 }],
    slotsCalls: 0,
    slots: (fl) => { Career.slotsCalls++; return !fl || fl === "driver" ? [slot] : []; },
    usedCount: (fl) => (!fl || fl === "driver" ? 1 : 0), ...careerRecord, slot: () => ({ flavour: "driver", i: 0 }),
    firstFree: () => 1, active: () => true, data: () => career, load: () => career, state: () => state,
    conflicted: () => false, seasonDone: () => false, freeMoney: () => free, partsCount: () => ({ owned: 27, total: 224 }), grant() {}, slotRevision: () => 1,
    objective: () => ({ type: "mate" }), objectiveLabel: () => "Beat your team-mate",
    objectiveChoices: () => [{ type: "mate", label: "Beat your team-mate" }], objectivePick: () => 0,
    objectiveLocked: () => false, chooseObjective: () => true,
    budget: () => 1170, marketValue: () => 40, driverStandings: () => [], offerBar: (t) => 92 - t * 18,
    goalLabel: () => "", goalNow: () => "P7", goalOnTrack: () => false,
    ambition: () => 0, ambitionOf: () => 0, setAmbition: (i) => i, goalValueFor: () => 10,
    roundsTotal: () => 24, prizeFor: () => 100, researchCost: () => 0, salaryFor: () => 100, freeAgents: () => [],
  };
  const G = {
    $: (id) => dom.byId(id), els: { overlay: dom.byId("overlay") },
    soundOn: false, flow: "gp", session: "race", season: null,
    store: { get: (k, d) => d, set() {} },
    cssCol: () => "#fff", openCareer() {}, openGarage() {}, openRaceSettings() {}, refreshCareerButton() {}, qualiClear() {},
    armConfirm: (btn, txt, act) => { act(); return true; },
  };
  const sb = {
    I18n: i18nStub(),
    Math, console, Object, Array, Number, String, JSON, Map, Set, Date, parseFloat, parseInt, isFinite,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document, addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {},
    GameAudio: { uiTick() {}, uiSelect() {}, uiReject() {}, init() {} },
    ScrollFade: { refresh() {} },
    Career,
    Teams: { ink: (t) => t && t.color, LIST: TEAMS, byId: (id) => TEAMS.find((t) => t.id === id), POINTS: [25, 18, 15], isReal: (t) => !!t && !t.custom && !t.legends },
    DriverRatings: { get: () => ({ pace: 70, craft: 60 }), AXES: ["pace"] },
    Parts: { CATALOG: [], getCost: () => 0 },
    Tracks: { SEASON: [{ name: "Bahrain", country: "BHR" }, { name: "Jeddah", country: "KSA" },
                       { name: "Melbourne", country: "AUS" }, { name: "Suzuka", country: "JPN" }] },
    GameStore: { seasonDriverId: (t, i) => t + ":" + i },
    SeasonCal: { hasProgress: () => false, rounds: () => 24, load: () => null,
                 rank: (s, a, b) => s.pts[b] - s.pts[a] },
    Reliability: { REASONS: ["engine"], TIER_RISK: [0.02, 0.06] },
    PhysicsConsts: { DIFF: { EASY: 1 } },
  };
  sb.window = sb;
  sb.Screens = screensStub((id) => sb.document?.getElementById?.(id) ?? null);
  vm.runInNewContext(DOM_SOURCE, sb, { filename: absSrc("js/ui/dom.js") });
  run(sb, "js/career/experience.js");
  run(sb, "js/career/career-guide.js");
  run(sb, "js/career/career-setup-ui.js");
  run(sb, "js/career/career-ui.js");
  return { dom, ui: sb.CareerScreen.create(G), $: G.$, Career };
}

const standings = (dom) => dom.document.body.querySelectorAll(".res-row").map((r) => ({
  you: r.className.split(" ").includes("you"),
  pos: r.querySelector(".res-pos").textContent,
  name: r.querySelector(".res-name").textContent,
}));

test("#11821 H1: a player in P8 gets a pinned .you row showing P8 under the top five", () => {
  const { dom, ui } = load({ playerPts: 10 });
  ui.openHub();
  const rows = standings(dom);
  assert.deepEqual(rows.map((r) => r.pos), ["1", "2", "3", "4", "5", "8"]);
  assert.deepEqual(rows.filter((r) => r.you), [{ you: true, pos: "8", name: "YOU" }]);
});

test("#11821 H1: a player inside the top five is marked in place, with no extra row", () => {
  const { dom, ui } = load({ playerPts: 65 });
  ui.openHub();
  const rows = standings(dom);
  assert.deepEqual(rows.map((r) => r.pos), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(rows.filter((r) => r.you), [{ you: true, pos: "3", name: "YOU" }]);
});

const slotMoney = (dom) => dom.document.body.querySelectorAll(".cr-slot-meta").map((m) => m.textContent.trim())
  .find((t) => / · round /.test(t));

test("#11821 H2: under freeMoney the slot card says UNLIMITED, as the hub meter does", () => {
  const { dom, ui } = load({ free: true });
  ui.openSlots();
  assert.equal(slotMoney(dom), "2026 · round 5 of 24 · UNLIMITED");
});

test("#11821 H2: without freeMoney the slot card keeps the balance", () => {
  const { dom, ui } = load({ free: false });
  ui.openSlots();
  assert.equal(slotMoney(dom), "2026 · round 5 of 24 · 5,000 cr");
});

// #12468 P1: the hub's SAVE SLOTS card counts through Career.usedCount, never
// Career.slots() (a read, clone and migrate per slot); the full-migrate side is
// tests/unit/career-used-count.test.mjs on the real Career.
test("#12468 P1: building the hub never calls Career.slots() to count saves", () => {
  const { dom, ui, Career } = load();
  ui.openHub();
  assert.equal(Career.slotsCalls, 0, "the hub counts with usedCount");
  const card = dom.document.getElementById("cr-slots");
  assert.ok(card, "the SAVE SLOTS card is built");
  assert.equal(card.querySelector(".cr-record-line").textContent, "Driver career · slot 1 of 3 · 1 career saved",
    "it shows the one used slot");
});

// The YOUR CONTRACT card's rows as { key: value }.
function contractCard(goalResult, history) {
  const { ui, $ } = loadCareerUi({ career: { ...hubCareer(), year: 2027, history, goalResult }, state: hubState() });
  ui.openOffers();
  const card = $("co-body").querySelectorAll(".cr-card")
    .find((n) => n.querySelectorAll(".cr-row-k").some((k) => k.textContent === "You promised"));
  assert.ok(card, "the review draws the contract card");
  return Object.fromEntries(card.querySelectorAll(".cr-row")
    .map((r) => [r.querySelector(".cr-row-k").textContent, r.querySelector(".cr-row-v").textContent]));
}
const YEAR = { year: 2026, team: "haas", champion: "VER", pos: 12, pts: 20, cPos: 6, cPts: 60, wins: 0, podiums: 0 };

test("#16081 K1: a team goal shows the team's place, never the driver's", () => {
  const goal = { type: "teamPos", value: 7, pos: 12, met: true, ambition: 1 };
  const card = contractCard(goal, [YEAR]);
  assert.equal(card["Team finished"], "P6");
  assert.ok(!Object.values(card).includes("P12"), JSON.stringify(card));
  assert.equal(card["You finished"], undefined);
  assert.deepEqual(Object.keys(contractCard(goal, [])), ["You promised"], "no archived season: no place at all");
  assert.deepEqual(Object.keys(contractCard(goal, [YEAR, { ...YEAR, year: 2027, cPos: 9 }])), ["You promised"],
    "retired after a finished 2027: the goal was 2026's, so 2027's place is not shown");
});

test("#16081 K1: every other goal kind keeps the driver's place", () => {
  for (const type of ["champPos", "beatMate", undefined]) {
    const card = contractCard({ type, value: 14, pos: 12, met: true, ambition: 1 }, [YEAR]);
    assert.equal(card["You finished"], "P12", String(type));
    assert.equal(card["Team finished"], undefined, String(type));
  }
});

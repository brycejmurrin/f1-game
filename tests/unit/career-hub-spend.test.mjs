/* career-hub-spend.test.mjs — batch #5102: the career hub's priced cards, the
 * EXTRA FUNDS fold, the SIGN A CONTRACT compare preview and the MY TEAM
 * dialog's SAVE, as BEHAVIOUR in a VM on tests/helpers/mini-dom.mjs.
 *   #5065 UPGRADE THE FACTORY / RAISE THE CAP spent on the first tap while the
 *         compact density (a 390 px tall phone) hid the only line with the
 *         price; +CR / UNLIMITED rebuilt the pane and snapped EXTRA FUNDS shut.
 *   #5073 Escape / DECIDE LATER in the compare preview closed the whole sheet;
 *         CANCEL dropped focus to <body>. (The COMMITTED stake funds gate
 *         waits for #5348, which owns career-planning-ui.js.)
 *   #5046 the MY TEAM dialog's SAVE and the loader (Teams.sanitizeCustom)
 *         cut "ß" before uppercasing (CODE "SSSSSS") and halved an emoji into
 *         a lone surrogate; SAVE also reset an imported team's tier, engine
 *         and second driver.
 *
 * Run: node --test tests/unit/career-hub-spend.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { DOM_SOURCE } from "../helpers/seed-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";
import { careerRecord } from "../helpers/real-career.mjs";

import { ROOT } from "../helpers/root.mjs";
import { createRequire } from "node:module";
const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
// `const X = (function…` lands in the VM's lexical scope; as `var` it lands on the sandbox.
const src = (p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/^const\b/gm, "var");
const run = (sb, p) => vm.runInNewContext(src(p), sb, { filename: absSrc(p) });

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
  budgetCost: 900, budgetLvl: 0, budget: 1170, budgetNext: 1346, dnfs: 0, hire: null, offers: 0, ...over,
});

function careerStub(career, state) {
  const C = {
    SLOTS: 3, FLAVOURS: ["driver", "myteam"], GRANT: 5000, OBJ_BONUS: 150, FACILITY_DISCOUNT: 0.05,
    AMBITION: [{ key: "modest", name: "PLAY IT SAFE", delta: 3 }, { key: "expected", name: "WHAT THEY ASK", delta: 0 },
               { key: "ambitious", name: "PROMISE MORE", delta: -3 }],
    calls: [], free: false,
    slots: () => [{ flavour: "driver", i: 0, used: true, live: true }], slot: () => ({ flavour: "driver", i: 0 }),
    usedCount: () => 1, ...careerRecord,
    active: () => true, data: () => career, load: () => career, state: () => state,
    conflicted: () => false, seasonDone: () => false,
    grant: (n) => { C.calls.push(["grant", n]); },
    freeMoney: (v) => { if (v !== undefined) { C.free = v; C.calls.push(["freeMoney", v]); } return C.free; },
    upgradeFacility: () => { C.calls.push(["upgradeFacility"]); return true; },
    upgradeBudget: () => { C.calls.push(["upgradeBudget"]); return true; },
    objective: () => ({ type: "mate" }), objectiveLabel: () => "Beat your team-mate",
    objectiveChoices: () => [{ type: "mate", label: "Beat your team-mate" }], objectivePick: () => 0,
    objectiveLocked: () => false, chooseObjective: () => true,
    partsCount: () => ({ owned: 27, total: 224 }),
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
  const career = hubCareer();
  const Career = Object.assign(careerStub(career, state), over.career || {});
  const said = over.said || [];
  const rejects = { n: 0 };
  const G = {
    $: (id) => dom.byId(id), els: { overlay: dom.byId("overlay") },
    soundOn: !!over.soundOn, flow: "gp", session: "race", season: null,
    store: { get: (k, d) => d, set() {} },
    cssCol: () => "#fff", openCareer() {}, openGarage() {}, openRaceSettings() {}, refreshCareerButton() {}, qualiClear() {},
    armConfirm: (btn, txt, act) => { act(); return true; },
    announce: over.announce || ((m) => said.push(m)),
  };
  const sb = sandbox(dom, {
    Career,
    GameAudio: { uiTick() {}, uiSelect() {}, uiReject() { rejects.n++; }, init() {} },
    Teams: { ink: (t) => t && t.color, LIST: TEAMS, byId: (id) => TEAMS.find((t) => t.id === id), POINTS: [25, 18, 15], isReal: (t) => !!t && !t.custom && !t.legends },
    DriverRatings: { get: () => ({ pace: 70, craft: 60 }), AXES: ["pace"] },
    Parts: over.parts || { CATALOG: [], getCost: () => 0 },
    Tracks: { SEASON: [{ name: "Bahrain", country: "BHR" }, { name: "Jeddah", country: "KSA" },
                       { name: "Melbourne", country: "AUS" }, { name: "Suzuka", country: "JPN" }] },
    GameStore: { seasonDriverId: (t, i) => t + ":" + i },
    SeasonCal: { hasProgress: () => false, rounds: () => 24, load: () => null },
    Reliability: { REASONS: ["engine"], TIER_RISK: [0.02, 0.06] },
    PhysicsConsts: { DIFF: { EASY: 1 } },
  });
  vm.runInNewContext(DOM_SOURCE, sb, { filename: absSrc("js/ui/dom.js") });
  run(sb, "js/career/experience.js");
  run(sb, "js/career/career-guide.js");   // CareerGuide.CARD: the hub's guide button reads it (#12467 D1)
  run(sb, "js/career/career-setup-ui.js");
  run(sb, "js/career/career-ui.js");
  const ui = sb.CareerScreen.create(G);
  return { dom, ui, Career, career, $: G.$, said, rejects, G };
}

// mini-dom's `textContent = ""` keeps children; read the NEWEST node with an id.
const latest = (dom, id) => {
  const all = dom.document.body.querySelectorAll("#" + id);
  return all.length ? all[all.length - 1] : dom.byId(id);
};

test("#5065 career hub: each priced upgrade shows its cost on the line the compact phone layout keeps", () => {
  const { ui, $ } = loadCareerUi();
  ui.openHub();
  assert.equal($("cr-facility").querySelector(".cr-record-cta").textContent,
    "COST 1,200 cr  ·  LEVEL 0 → 1  ·  −5% RESEARCH");
  assert.equal($("cr-budget").querySelector(".cr-record-cta").textContent,
    "COST 900 cr  ·  LEVEL 0 → 1  ·  CAP 1,170 → 1,346 cr");
});

test("#5065 career hub: the cost still leads when the card is greyed out with a shortfall", () => {
  const { ui, $ } = loadCareerUi(hubState({ money: 800 }));
  ui.openHub();
  assert.equal($("cr-facility").querySelector(".cr-record-cta").textContent,
    "COST 1,200 cr  ·  LEVEL 0 → 1  ·  −5% RESEARCH  ·  SHORT 400 cr");
  assert.equal($("cr-budget").querySelector(".cr-record-cta").textContent,
    "COST 900 cr  ·  LEVEL 0 → 1  ·  CAP 1,170 → 1,346 cr  ·  SHORT 100 cr");
});

test("#14941 career hub: with EXTRA FUNDS UNLIMITED on, the upgrade cards quote FREE, not a price", () => {
  const { ui, $ } = loadCareerUi(hubState({ money: 0 }), { career: { free: true } });
  ui.openHub();
  for (const id of ["cr-facility", "cr-budget"]) {
    const card = $(id), text = card.querySelector(".cr-record-line").textContent + " | " + card.querySelector(".cr-record-cta").textContent;
    assert.equal(text.split("  ·  LEVEL")[0].split(" · ").slice(1).join(" · "), "FREE | COST FREE", id + " still quotes a price");
    assert.equal(text.includes("SHORT"), false, id);
    assert.equal(card.disabled, false, id);
  }
});

test("#14941 career hub: Parts owned counts what this team can fit over what it can get", () => {
  const { ui, $ } = loadCareerUi();
  ui.openHub();
  const rows = $("cr-left").querySelectorAll(".cr-row").filter((r) => r.querySelector(".cr-row-k").textContent === "Parts owned");
  assert.equal(rows[rows.length - 1].querySelector(".cr-row-v").textContent, "27 of 224");
});

test("#14941 Career: a new career's owned list has no duplicates, and the parts count survives a reload", async () => {
  const g = await createGame({ track: "monza", carMeshes: false });
  try {
    const { Career, Parts, Teams } = vm.runInContext("({ Career, Parts, Teams })", g.ctx);
    g.apex.career({ flavour: "myteam", seed: 42 });
    const c = Career.data(), before = JSON.stringify(Career.partsCount());
    assert.equal(new Set(c.owned).size, c.owned.length, "ownedOf kept duplicates: " + c.owned.join(","));
    const st = Career.state();
    assert.ok(st.budgetNext > st.budget, "state() quotes the cap the next rung buys");
    const team = Teams.byId(c.team);
    let free = 0, total = 0;
    for (const cat of Parts.CATALOG) for (const o of cat.options) if (Parts.isOptionAvailable(o, team)) { total++; if (!o.cost) free++; }
    const n = Career.partsCount();
    assert.equal(n.total, total, "the total is what this team can get, not the whole catalog");
    assert.ok(n.owned >= free && n.owned > c.owned.length && n.owned <= n.total, "free parts count as owned: " + before);
    Career.load();
    assert.equal(JSON.stringify(Career.partsCount()), before, "the count changed across Career.load()");
    assert.equal(Career.data().owned.length, c.owned.length, "load dropped entries the start had stored");
  } finally { g.close(); }
});

for (const id of ["cr-grant", "cr-freemoney"]) {
  test(`#5065 career hub: EXTRA FUNDS stays open after ${id} rebuilds the pane`, () => {
    const { dom, ui, $ } = loadCareerUi();
    ui.openHub();
    assert.equal($("cr-funds").open, false, "the fold starts closed");
    $("cr-funds").open = true;
    latest(dom, id).onclick();
    assert.equal(latest(dom, "cr-funds").open, true);
    ui.openHub();
    assert.equal(latest(dom, "cr-funds").open, false, "a fresh visit to the hub starts folded again");
  });
}

test("#15272 offers: the summary compares constructors places only for the same team's last two seasons", () => {
  const { ui, Career, $ } = loadCareerUi();
  const c = Career.data();
  const first = { year: 2026, team: "haas", pos: 13, cPos: 8 };
  const last = { year: 2027, team: "haas", pos: 9, cPos: 5 };
  const review = (history, over = {}) => {
    Object.assign(c, { year: 2028, team: "haas", offers: OFFERS.map((o) => ({ ...o })) }, over, { history });
    const before = structuredClone(c);
    $("co-body").children.length = 0;   // mini-dom's textContent = "" keeps children
    ui.openOffers();
    assert.deepEqual(c, before, "opening the screen changes no save data");
    return $("co-body").querySelector(".cr-note").textContent;
  };
  const plain = "Drivers P9 · Constructors P5";
  assert.equal(review([first, last]), plain + " (P8 in 2026)");
  assert.equal(review([{ ...first, year: 2025, cPos: 10 }, first, last]), plain + " (P8 in 2026)", "the season just before, not the oldest");
  assert.equal(review([last]), plain, "one season");
  assert.equal(review([{ ...first, team: "sauber" }, last]), plain, "joined the team last season");
  assert.equal(review([first, { ...last, team: "sauber" }]), plain, "back at the team after a year away");
  assert.equal(review([first, last], { team: "sauber" }), plain, "no longer the player's team");
  assert.equal(review([{ ...first, year: 2025 }, last]), plain, "a gap between the two years");
  assert.equal(review([first, last], { year: 2029 }), plain, "not the season just finished");
  for (const cPos of [undefined, null, 0, -1, 2.5, "8", NaN])
    assert.equal(review([{ ...first, cPos }, last]), plain, "bad earlier place " + cPos);
  assert.equal(review([first, { ...last, cPos: 0 }]), "Drivers P9 · Constructors P0", "bad last place");
  assert.equal(review([first, last], { offers: [] }), plain, "no offers");
});

test("#5073 offers: Escape / BACK in the compare preview returns to the list, focus on that offer", () => {
  const { dom, ui, $ } = loadCareerUi();
  ui.openOffers();
  assert.equal($("co-back").textContent, "DECIDE LATER");
  latest(dom, "co-body");
  const rows = () => $("co-body").querySelectorAll(".co-offer");
  rows()[1].onclick();
  assert.equal($("co-back").textContent, "BACK");
  assert.equal(dom.document.activeElement, $("co-back"), "focus starts on the way out, never on SIGN");
  $("co-body").children.length = 0;
  $("co-back").onclick();                     // Escape clicks it (data-esc-close="co-back")
  assert.equal($("career-offers").hidden, false, "the sheet stays open");
  assert.equal(rows().length, 2);
  assert.equal(dom.document.activeElement, rows()[1]);
  assert.equal($("co-back").textContent, "DECIDE LATER");
  $("co-back").onclick();                     // from the LIST it closes
  assert.equal($("career-offers").hidden, true);
});

// The sheet's fixed bar, where #15766 put SIGN CONTRACT.
const signButtons = ($) => $("co-back").parentNode.querySelectorAll("button").filter((b) => b.textContent === "SIGN CONTRACT");

test("#15766 offers: SIGN CONTRACT stands beside BACK as the main action, only while a preview is open", () => {
  const { ui, $ } = loadCareerUi();
  const offer = () => $("co-body").querySelectorAll(".co-offer")[0];
  ui.openOffers();
  assert.equal(signButtons($).length, 0, "the list has nothing to sign yet");
  offer().onclick();
  const [sign] = signButtons($);
  assert.equal(signButtons($).length, 1);
  assert.equal(sign.parentNode, $("co-back").parentNode, "in the foot, not the scrolling body");
  assert.equal(sign.className, "bigbtn", "the primary look; BACK is .bigbtn.alt");
  assert.equal($("co-body").querySelectorAll("button").some((b) => /^(SIGN CONTRACT|CANCEL)$/.test(b.textContent)), false);
  $("co-body").children.length = 0;
  $("co-back").onclick();
  assert.equal(signButtons($).length, 0, "BACK to the list takes it away");
  offer().onclick();
  ui.closeOffers();
  assert.equal(signButtons($).length, 0, "closing the sheet takes it away");
});

/* ── MY TEAM: the loader (Teams.sanitizeCustom) and the dialog's SAVE ──── */

function loadTeams() {
  const sb = { Math, Object, Array, Number, String, JSON, console };
  ensureM4(sb);
  run(sb, "js/data/teams.js");
  return sb.Teams;
}
const loneSurrogate = (s) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

test("#5046 sanitizeCustom (the loader): uppercase before the cut, cut by code point", () => {
  const Teams = loadTeams();
  const t = Teams.sanitizeCustom({ short: "ßßßß", name: "a".repeat(21) + "🏎", drivers: [{ code: "ßßß", name: "x" }] });
  assert.equal(t.short, "SSSS");
  assert.equal(t.drivers[0].code, "SSS");
  assert.equal(t.name, "a".repeat(21) + "🏎");
  const u = Teams.sanitizeCustom({ name: "a".repeat(20) + "🏎🏎🏎" });
  assert.equal(u.name, "a".repeat(20) + "🏎🏎");
  assert.equal(loneSurrogate(u.name), false);
});

function customTeamDialog(stored, extra = {}) {
  const dom = makeDom({ tagFor: (id) => (/^cz-(name|short|color|color2|driver|code|num)$/.test(id) ? "input" : "div") });
  const Teams = loadTeams();
  Teams.LIST.length = 0;
  let saved = stored;
  const store = { get: (k, d) => (k === "customTeam" ? saved : d), set: (k, v) => { if (k === "customTeam") saved = v; } };
  const $ = (id) => dom.byId(id);
  const sb = sandbox(dom, extra.sandbox || {});
  const els = { customize: { hidden: false } };
  run(sb, "js/career/save-migrate.js");   // LIMITS.LOGO_CHARS_MAX (#16307)
  run(sb, "js/career/custom-team.js");
  const ct = sb.CustomTeam.create({
    $, store, Teams, DEFAULT_CUSTOM: Teams.DEFAULT_CUSTOM,
    hexToRgb: () => [1, 0, 0], rgbToHex: () => "#ff0000", clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
    invalidateDecalTextures() {}, invalidateCustomMeshCaches: extra.onSync || (() => {}), spMeshBust() {},
    getLivDraftOverride: () => null, setLivDraftOverride() {}, getSoundOn: () => false, GameAudio: sb.GameAudio,
    getEls: () => els, getTeamIdx: () => 0, setTeamIdx() {}, getDriverIdx: () => 0,
    setDriverIdx() {}, buildSelect() {}, buildSetup() {}, isCarsetupVisible: () => false, announce: extra.announce,
  });
  ct.init();
  return { ct, $, els, saved: () => saved };
}

test("#5046 MY TEAM SAVE keeps an imported team's tier, engine and second driver", () => {
  const imported = { name: "Import", short: "IMP", tier: 0, engine: "X",
    drivers: [{ name: "One", code: "ONE", num: 1 }, { name: "Two", code: "TWO", num: 2 }] };
  const { ct, $, saved } = customTeamDialog(imported);
  ct.openCustomize();
  $("cz-save").onclick();
  const t = saved();
  assert.equal(t.tier, 0);
  assert.equal(t.engine, "X");
  assert.equal(t.drivers.map((d) => d.code).join(","), "ONE,TWO");
});

test("#5046 MY TEAM SAVE: ß widens before the cap, an emoji is never halved", () => {
  const { ct, $, saved } = customTeamDialog(null);
  ct.openCustomize();
  $("cz-short").value = "ßßßß"; $("cz-code").value = "ßßß"; $("cz-name").value = "a".repeat(21) + "🏎";
  $("cz-save").onclick();
  assert.equal(saved().short, "SSSS");
  assert.equal(saved().drivers[0].code, "SSS");
  assert.equal(saved().name, "a".repeat(21) + "🏎");
});

test("#16287 T3: the MY TEAM preview line names the code once when the driver and team codes match", () => {
  const line = (stored) => { const { ct, $ } = customTeamDialog(stored); ct.openCustomize(); return $("cz-pvtext").textContent; };
  assert.equal(line(null), "#99 YOU");
  assert.equal(line({ name: "Import", short: "XYZ", drivers: [{ name: "One", code: "ABC", num: 99 }] }), "#99 ABC · XYZ");
});

/* ── #5657: a refused career write keeps the screen and applies nothing ── */

test("#5657 SIGN CONTRACT refused by storage: the sheet stays, the hub does not open, the player is told", () => {
  const { ui, Career, $ } = loadCareerUi();
  Career.acceptOffer = () => null;
  Career.saveStatus = () => ({ ok: false, durable: false, reason: "QuotaExceededError" });
  ui.openOffers();
  $("co-body").querySelectorAll(".co-offer")[1].onclick();
  const [sign] = signButtons($);
  const status = $("co-body").querySelectorAll("p").find((p) => p.getAttribute("role") === "status");
  sign.onclick();
  assert.equal($("career-offers").hidden, false, "the sheet stays open on the unsigned offer");
  assert.equal(sign.disabled, false, "the offer did not change: SIGN stays available to retry");
  assert.equal(status.textContent, "Not saved — the contract is unsigned. Try again.");
});

test("#5657 SIGN CONTRACT on a changed offer still says the offer changed", () => {
  const { ui, Career, $ } = loadCareerUi();
  Career.acceptOffer = () => null;
  Career.saveStatus = () => ({ ok: true, durable: true, reason: null });
  ui.openOffers();
  $("co-body").querySelectorAll(".co-offer")[1].onclick();
  const [sign] = signButtons($);
  const status = $("co-body").querySelectorAll("p").find((p) => p.getAttribute("role") === "status");
  sign.onclick();
  assert.equal(status.textContent, "The offer changed. Go back and compare it again.");
  assert.equal(sign.disabled, true);
});

function refusingCareer() {
  return { inCareer: () => true, data: () => ({ flavour: "myteam" }), identityValue: (k, d) => d, setIdentityValues: () => false };
}

test("#5657 MY TEAM SAVE refused by the career: the dialog stays open and nothing is applied", () => {
  const said = [];
  const { ct, $, els, saved } = customTeamDialog(null, { sandbox: { Career: refusingCareer() }, announce: (m) => said.push(m) });
  ct.openCustomize();
  $("cz-save").onclick();
  assert.equal(els.customize.hidden, false, "the dialog stays open");
  assert.equal(saved(), null, "the global GP team is not written instead");
  assert.deepEqual(said, ["TEAM NOT SAVED"]);
});

test("#5657 CLEAR LOGO refused by the career: SAVE keeps the dialog, and BACK puts the stored logo back on the car", () => {
  const logos = [], said = [];
  const { ct, $, els } = customTeamDialog(null, {
    sandbox: { Career: { ...refusingCareer(), identityValue: (k, d) => (k === "customLogo" ? "STORED" : d) },
      LiveryTex: { setTeamLogo: (...a) => logos.push(a) } },
    announce: (m) => said.push(m) });
  ct.openCustomize();
  logos.length = 0;
  $("cz-logo-clear").onclick();
  $("cz-save").onclick();
  assert.deepEqual(said, ["TEAM NOT SAVED"]);
  assert.equal(els.customize.hidden, false, "the dialog keeps the edit");
  $("cz-cancel").onclick();
  assert.deepEqual(logos.at(-1), ["custom", "STORED"]);
});

/* ── #16433: the editor refuses the codes and numbers NEW CAREER refuses ── */

function gridDialog(stored) {
  const Teams = loadTeams();   // the real 2026 grid, which the dialog's own emptied list is not
  return customTeamDialog(stored, { sandbox: { Teams,
    DriverRatings: { BASE: { VER: [] }, HIRES: { OKO: [] } },
    Career: { inCareer: () => false, freeAgents: () => [{ num: 21 }] } } });
}
const OWN = (code, num) => ({ name: "Mine", short: "MIN", drivers: [{ name: "Me", code, num }] });

test("#16433 MY TEAM SAVE refuses a grid, hire or malformed code and a taken or 0 number, and says why", () => {
  for (const [id, value, why] of [
    ["cz-code", "ver", "Code already on the grid"], ["cz-code", "OKO", "Code already on the grid"],
    ["cz-code", "A1", "Code must be 3 letters"],
    ["cz-num", "0", "Number must be 1–99"], ["cz-num", "100", "Number must be 1–99"], ["cz-num", "2.5", "Number must be 1–99"],
    ["cz-num", "44", "Number already on the grid"], ["cz-num", "21", "Number already on the grid"],
  ]) {
    const before = OWN("OWN", 42), { ct, $, els, saved } = gridDialog(before);
    ct.openCustomize();
    $("cz-name").value = "Renamed"; $(id).value = value;
    $("cz-save").onclick();
    assert.equal(saved(), before, `${value}: the stored team does not change`);
    assert.equal(els.customize.hidden, false, "the dialog stays open");
    assert.equal($("cz-error").textContent, why);
    assert.equal($("cz-error").getAttribute("role"), "alert");
    assert.equal($(id).getAttribute("aria-invalid"), "true");
    $(id).value = id === "cz-code" ? "NEW" : "98";
    $(id).dispatchEvent({ type: "input", target: $(id) });
    assert.equal($("cz-error").textContent, "", "editing the field clears the reason");
    $("cz-save").onclick();
    assert.equal(saved().name, "Renamed", "an unused one saves");
    assert.equal(els.customize.hidden, true);
  }
});

test("#16433 a team already saved with a grid code and number 0 still opens and saves its other fields", () => {
  const { ct, $, els, saved } = gridDialog(OWN("VER", 0));
  ct.openCustomize();
  assert.equal($("cz-code").value, "VER");
  $("cz-name").value = "Renamed";
  $("cz-save").onclick();
  assert.equal(els.customize.hidden, true);
  assert.deepEqual([saved().name, saved().drivers[0].code, saved().drivers[0].num], ["Renamed", "VER", 0]);
  ct.openCustomize(); els.customize.hidden = false;
  $("cz-code").value = "OKO";
  $("cz-save").onclick();
  assert.equal(saved().drivers[0].code, "VER", "but it cannot move to another taken code");
});

test("#16433 in a MY TEAM career the check compares with the career's own driver, not the stored team's", () => {
  const C = { ...myTeamCareer(), data: () => ({ flavour: "myteam", driver: { name: "Me", code: "VER", num: 1 } }), freeAgents: () => [] };
  const { ct, $, els } = customTeamDialog(OWN("OWN", 42), { sandbox: { Career: C, Teams: loadTeams(), DriverRatings: { BASE: { VER: [], HAM: [] }, HIRES: {} } } });
  const save = (code) => { els.customize.hidden = false; $("cz-code").value = code; $("cz-save").onclick(); return els.customize.hidden; };
  ct.openCustomize();
  assert.equal($("cz-code").value, "VER");
  assert.equal(save("HAM"), false, "another taken code is refused");
  $("cz-name").value = "Renamed";
  assert.equal(save("VER"), true, "its own saves");
  assert.equal(C.identityValue("customTeam").name, "Renamed");
});

/* ── #9463: one SAVE, one syncCustomTeam (invalidateCustomMeshCaches runs once per sync) ── */

function myTeamCareer() {
  const listeners = [];
  let rev = 0, saved = null;
  return {
    inCareer: () => true, data: () => ({ flavour: "myteam" }),
    identityValue: (k, d) => (k === "customTeam" && saved ? saved : d),
    setIdentityValues: (v) => { saved = v.customTeam; ++rev; for (const fn of listeners) fn(); return true; },
    onIdentityChange: (fn) => listeners.push(fn), identityRevision: () => rev,
  };
}

test("#9463 MY TEAM SAVE in a MY TEAM career syncs the custom team once", () => {
  let syncs = 0;
  const { ct, $, els } = customTeamDialog(null, { sandbox: { Career: myTeamCareer() }, onSync: () => { syncs++; } });
  ct.openCustomize();
  syncs = 0;
  $("cz-save").onclick();
  assert.equal(els.customize.hidden, true, "the save went through");
  assert.equal(syncs, 1, "the identity listener already synced: no second explicit sync");
});

test("#9463 MY TEAM SAVE outside a career syncs the custom team once", () => {
  let syncs = 0;
  const { ct, $, els, saved } = customTeamDialog(null, { onSync: () => { syncs++; } });
  ct.openCustomize();
  syncs = 0;
  $("cz-save").onclick();
  assert.equal(els.customize.hidden, true);
  assert.ok(saved(), "the global team was written");
  assert.equal(syncs, 1);
});

test("#8399 offers: the compare preview keys rows by category label and scopes option labels to their category", () => {
  // "sport" is an option id in brakes AND suspension; brakes comes first, so an unscoped lookup mislabels suspension.
  const CATALOG = [
    { id: "brakes", label: "Brakes", options: [{ id: "std", label: "Standard" }, { id: "sport", own: "sport_brakes", label: "Sport Pads" }] },
    { id: "suspension", label: "Suspension", options: [{ id: "std", label: "Baseline" }, { id: "sport", label: "Sport Dampers" }] },
  ];
  const parts = { CATALOG, getCost: () => 0, optLabel: (c, o) => o.label, catLabel: (c) => c.label };
  const preview = {
    moving: true, teamName: "Audi", teammate: null,
    deal: { years: 1, salary: 99, bonusPt: 10, goal: OFFERS[0].goal }, currentCap: 1170, cap: 1170,
    retained: { money: 5000, facility: 0 },
    resolvedFitted: { brakes: "sport", suspension: "sport" }, currentFitted: { brakes: "std", suspension: "std" },
    fitted: { brakes: "sport", suspension: "sport" }, lostResearch: ["sport_brakes", "sport"],
  };
  const { ui, $ } = loadCareerUi(hubState(), { parts, career: { offerPreview: () => preview } });
  ui.openOffers();
  $("co-body").querySelectorAll(".co-offer")[0].onclick();
  const rows = $("co-body").querySelectorAll(".cr-row").map((r) => [r.children[0].textContent, r.children[1].textContent]);
  const parts2 = rows.filter(([k]) => k === "Brakes" || k === "Suspension");
  assert.deepEqual(parts2, [["Brakes", "Standard → Sport Pads"], ["Suspension", "Baseline → Sport Dampers"]]);
  assert.ok(!rows.some(([k]) => k === "brakes" || k === "suspension"), "no raw category id in a key cell");
  const lost = $("co-body").querySelectorAll("p").map((p) => p.textContent).find((t) => t.startsWith("Research relinquished"));
  assert.equal(lost, "Research relinquished: Sport Pads, Sport Dampers");
});

/* ── #10294 C15/C14: copy derived from Career, not literals ─────────────── */

const uiScreen = () => {
  const sb = { Object, Math, String, Number, Array, Log: { info() {}, warn() {} } };
  run(sb, "js/career/career-ui.js");
  return sb.CareerScreen;
};

test("#10294 C15: the backup note counts SLOTS × FLAVOURS from a stubbed Career", () => {
  const { allSlotsNote } = uiScreen();
  const FLAVOURS = ["driver", "myteam"];
  assert.equal(allSlotsNote({ SLOTS: 3, FLAVOURS }), "Includes all six Driver Career and My Team slots.");
  assert.equal(allSlotsNote({ SLOTS: 4, FLAVOURS }), "Includes all eight Driver Career and My Team slots.");
  assert.equal(allSlotsNote({ SLOTS: 10, FLAVOURS }), "Includes all 20 Driver Career and My Team slots.");
});

test("#10294 C14: the factory card's research step reads Career.FACILITY_DISCOUNT, not a literal", () => {
  const { ui, $ } = loadCareerUi(hubState({ facilityDiscount: 0.07 }), { career: { FACILITY_DISCOUNT: 0.07 } });
  ui.openHub();
  assert.equal($("cr-facility").querySelector(".cr-record-cta").textContent,
    "COST 1,200 cr  ·  LEVEL 0 → 1  ·  −14% RESEARCH");
});

/* ── #10290: SAVE strips controls; an unreadable logo file is announced ── */

test("#10290 C3 MY TEAM SAVE stores a name without a control character", () => {
  const { ct, $, saved } = customTeamDialog(null);
  ct.openCustomize();
  $("cz-name").value = "Bell\u0007 Racing"; $("cz-driver").value = "‮Ace\u0000"; $("cz-code").value = "a\u0007bc";
  $("cz-save").onclick();
  assert.equal(saved().name, "Bell Racing");
  assert.equal(saved().drivers[0].name, "Ace");
  assert.equal(saved().drivers[0].code, "ABC");
});

test("#10290 C4 a logo file the FileReader cannot read is announced, not dropped silently", () => {
  const said = [], logos = [];
  class FailingReader { readAsDataURL() { this.onerror(); } }
  const { ct, $ } = customTeamDialog(null, {
    sandbox: { FileReader: FailingReader, LiveryTex: { setTeamLogo: (...a) => logos.push(a) } },
    announce: (m) => said.push(m) });
  ct.openCustomize();
  logos.length = 0;
  $("cz-logofile").dispatchEvent({ type: "change", target: { files: [{ name: "x.png" }], value: "x" } });
  assert.deepEqual(said, ["LOGO NOT LOADED"]);
  assert.deepEqual(logos, [], "nothing is applied to the car");
});

/* ── #13012: the emblem upload is capped before the read, and an abort ends it ── */

function logoUpload(file, Reader) {
  const said = [], logos = [];
  const { ct, $ } = customTeamDialog(null, {
    sandbox: { FileReader: Reader, LiveryTex: { setTeamLogo: (...a) => logos.push(a) } },
    announce: (m) => said.push(m) });
  ct.openCustomize();
  logos.length = 0;
  $("cz-logofile").dispatchEvent({ type: "change", target: { files: [file], value: "x" } });
  return { said, logos };
}

test("#13012 m1 an emblem file over the size cap is refused and announced, never read", () => {
  let reads = 0;
  class CountingReader { readAsDataURL() { reads++; } }
  const { said, logos } = logoUpload({ name: "photo.jpg", type: "image/jpeg", size: 40 * 1024 * 1024 }, CountingReader);
  assert.equal(reads, 0, "readAsDataURL never runs on an oversized file");
  assert.deepEqual(said, ["LOGO TOO LARGE"]);
  assert.deepEqual(logos, []);
});

test("#13012 m1 a non-image file is refused before the read", () => {
  let reads = 0;
  class CountingReader { readAsDataURL() { reads++; } }
  const { said } = logoUpload({ name: "a.pdf", type: "application/pdf", size: 1000 }, CountingReader);
  assert.equal(reads, 0);
  assert.deepEqual(said, ["LOGO NOT AN IMAGE"]);
});

test("#13012 m2 an aborted read ends with done(null): announced, nothing applied", () => {
  class AbortingReader { readAsDataURL() { this.onabort(); } }
  const { said, logos } = logoUpload({ name: "x.png", type: "image/png", size: 1000 }, AbortingReader);
  assert.deepEqual(said, ["LOGO NOT LOADED"]);
  assert.deepEqual(logos, []);
});

/* ── #13010: the MY TEAM dialog's SAVE stores what the player saw, and only that ──
 *   m1  a foreign tab's `customTeam` write while the dialog is open was
 *       overwritten by SAVE from the dialog's stale fields.
 *   m2  with an uploaded emblem the `logo2` row is hidden (LiveryTex.markSlots)
 *       but its colour was still saved, and came back on CLEAR.
 *   m3  a mark change copied `logo2` into an unset `logo3` with no preview, so
 *       SAVE stored an outline the player never saw.
 * A subscribable store, a LiveryTex stub with markSlots' emblem rule and the
 * real upload pipeline (FileReader -> Image -> canvas). */

const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const rgbToHex = (a) => "#" + a.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");

// LiveryTex as MY TEAM sees it: an emblem drops the `logo2` row (liverytex.js markSlots).
function liveryTexStub() {
  const logos = Object.create(null), listeners = [];
  return {
    logos,
    markChanged: () => listeners.forEach((fn) => fn()),
    onMarkChange: (fn) => listeners.push(fn),
    setTeamLogo(id, url) { if (url) logos[id] = url; else delete logos[id]; listeners.forEach((fn) => fn()); },
    markSlots: (id) => (logos[id]
      ? [{ key: "logo", label: "EMBLEM TINT" }, { key: "logo3", label: "OUTLINE" }]
      : [{ key: "logo", label: "MONOGRAM" }, { key: "logo2", label: "MONOGRAM BOX" }, { key: "logo3", label: "OUTLINE" }]),
  };
}

function ctDialog(stored, extra = {}) {
  const dom = makeDom({ tagFor: (id) => (/^cz-/.test(id) && !/-none$|-up$|-clear$|-save$|-cancel$/.test(id) ? "input" : "div") });
  const sb = {
    Math, console, Object, Array, Number, String, JSON, Map, Set, Date, parseInt, isFinite,
    Log: { info() {}, warn() {}, debug() {}, error() {} },
    document: dom.document, setTimeout: () => 0, clearTimeout() {},
    ...extra,
    GameAudio: { uiTick() {}, uiSelect() {} },
  };
  sb.window = sb;
  ensureM4(sb);
  run(sb, "js/data/teams.js");
  const Teams = sb.Teams;
  Teams.LIST.length = 0;
  sb.LiveryTex = liveryTexStub();
  const data = new Map([["customTeam", stored]]), subs = [];
  const store = {
    get: (k, d) => (data.has(k) && data.get(k) != null ? data.get(k) : d),
    set: (k, v) => { data.set(k, v); },
    subscribe: (fn) => subs.push(fn),
    foreignWrite(k, v) { data.set(k, v); subs.forEach((fn) => fn({ key: k, foreign: true })); },
  };
  const drafts = [], said = [];
  const els = { customize: { hidden: true } };
  const $ = (id) => dom.byId(id);
  run(sb, "js/career/save-migrate.js");   // LIMITS.LOGO_CHARS_MAX (#16307)
  run(sb, "js/career/custom-team.js");
  const ct = sb.CustomTeam.create({
    $, store, Teams, DEFAULT_CUSTOM: Teams.DEFAULT_CUSTOM, hexToRgb, rgbToHex,
    invalidateDecalTextures() {}, invalidateCustomMeshCaches() {}, spMeshBust() {},
    getLivDraftOverride: () => drafts.at(-1) || null, setLivDraftOverride: (d) => drafts.push(d),
    getSoundOn: () => false, GameAudio: sb.GameAudio,
    getEls: () => els, getTeamIdx: () => 0, setTeamIdx() {}, getDriverIdx: () => 0,
    setDriverIdx() {}, buildSelect() {}, buildSetup() {}, isCarsetupVisible: () => false,
    announce: (m) => said.push(m),
  });
  ct.init();
  const lastDraft = () => [...drafts].reverse().find(Boolean);
  return { sb, dom, ct, $, els, store, said, lastDraft, saved: () => data.get("customTeam") };
}

const TEAM = (name, livery) => ({ name, short: "TST", color: [1, 0, 0], color2: [0, 0, 1],
  drivers: [{ name: "Me", code: "MEE", num: 7 }], livery });
const near = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-6);

// Upload through the real #cz-logofile handler: FileReader → Image → canvas → keptIdentity.
function uploadEmblem(h) {
  const { sb, dom, $ } = h;
  sb.FileReader = class { readAsDataURL() { this.result = "data:x"; this.onload(); } };
  sb.Image = class { set src(_) { this.width = 64; this.height = 64; this.onload(); } };
  const make = dom.document.createElement.bind(dom.document);
  dom.document.createElement = (tag) => {
    const el = make(tag);
    if (tag === "canvas") Object.assign(el, { getContext: () => ({ drawImage() {} }), toDataURL: () => "data:image/png;base64,EMB" });
    return el;
  };
  $("cz-logofile").dispatchEvent({ type: "change", target: { files: [{}], value: "" } });
}

const EMB = "data:image/png;base64,EMB";
test("#16436 m1: CLEAR or UPLOAD, then BACK, leaves the stored logo alone, on the car too", () => {
  for (const edit of ["clear", "upload"]) {
    const h = ctDialog(TEAM("Ours", {}));
    h.store.set("customLogo", "STORED");
    h.ct.openCustomize();
    if (edit === "clear") h.$("cz-logo-clear").onclick(); else uploadEmblem(h);
    assert.equal(h.sb.LiveryTex.logos.custom, edit === "clear" ? undefined : EMB, edit + " shows in the preview");
    assert.equal(h.store.get("customLogo", null), "STORED", edit + " writes nothing before SAVE");
    h.$("cz-cancel").onclick();
    assert.equal(h.store.get("customLogo", null), "STORED", edit + " then BACK");
    assert.equal(h.sb.LiveryTex.logos.custom, "STORED", edit + " then BACK: the car wears the stored logo");
    h.ct.openCustomize(); h.$("cz-save").onclick();
    assert.equal(h.store.get("customLogo", null), "STORED", "a later SAVE does not replay the dropped edit");
  }
});

test("#16436 m1: SAVE keeps a cleared and an uploaded logo", () => {
  for (const [edit, want] of [["clear", null], ["upload", EMB]]) {
    const h = ctDialog(TEAM("Ours", {}));
    h.store.set("customLogo", "STORED");
    h.ct.openCustomize();
    if (edit === "clear") h.$("cz-logo-clear").onclick(); else uploadEmblem(h);
    h.$("cz-save").onclick();
    assert.equal(h.store.get("customLogo", null), want, edit);
    assert.equal(h.sb.LiveryTex.logos.custom, want ?? undefined, edit + ": the car matches the save");
    assert.equal(h.els.customize.hidden, true);
  }
});

test("#16433 a SAVE refused for its driver code keeps the unsaved logo, and the corrected SAVE writes both", () => {
  const h = ctDialog(TEAM("Ours", {}), { DriverRatings: { BASE: { VER: [] }, HIRES: {} }, Career: { inCareer: () => false, freeAgents: () => [] } });
  h.store.set("customLogo", "STORED");
  h.ct.openCustomize(); uploadEmblem(h);
  const team = JSON.stringify(h.store.get("customTeam", null)), code = h.$("cz-code");
  code.value = "VER"; h.$("cz-save").onclick();
  assert.equal(h.els.customize.hidden, false);
  assert.equal(h.store.get("customLogo", null), "STORED", "a refusal writes no logo");
  assert.equal(JSON.stringify(h.store.get("customTeam", null)), team, "nor a team");
  assert.equal(h.sb.LiveryTex.logos.custom, EMB, "the preview still wears the edit");
  code.value = "ZZQ"; h.$("cz-save").onclick();
  assert.equal(h.els.customize.hidden, true);
  assert.equal(h.store.get("customLogo", null), EMB);
  assert.equal(h.store.get("customTeam", null).drivers[0].code, "ZZQ");
});

test("#16436 m1: a race start that hides the dialog drops the unsaved logo from the car", () => {
  const seen = [];
  const h = ctDialog(TEAM("Ours", {}), { MutationObserver: class { constructor(cb) { this.cb = cb; } observe(el) { seen.push({ el, cb: this.cb }); } } });
  h.store.set("customLogo", "STORED");
  h.ct.openCustomize(); uploadEmblem(h);
  h.els.customize.hidden = true;
  for (const o of seen) if (o.el === h.els.customize) o.cb();
  assert.equal(h.sb.LiveryTex.logos.custom, "STORED");
  assert.equal(h.store.get("customLogo", null), "STORED");
});

test("#16436 m1: an upload still decoding when BACK is pressed never lands", () => {
  const h = ctDialog(TEAM("Ours", {}));
  h.store.set("customLogo", "STORED");
  h.ct.openCustomize();
  let reader;
  h.sb.FileReader = class { constructor() { reader = this; } readAsDataURL() { this.result = "data:x"; } };
  h.sb.Image = class { set src(_) { this.width = 64; this.height = 64; this.onload(); } };
  h.$("cz-logofile").dispatchEvent({ type: "change", target: { files: [{}], value: "" } });
  h.$("cz-cancel").onclick();
  reader.onload();
  assert.equal(h.store.get("customLogo", null), "STORED");
  assert.equal(h.sb.LiveryTex.logos.custom, undefined, "the late decode reaches no car");
});

test("#13012 m1 a normal emblem file still yields a PNG data URL at most 384 px on its long side", () => {
  const h = ctDialog(TEAM("Ours", {}));
  h.ct.openCustomize();
  h.sb.FileReader = class { readAsDataURL() { this.result = "data:x"; this.onload(); } };
  h.sb.Image = class { set src(_) { this.width = 1600; this.height = 900; this.onload(); } };
  let canvas = null;
  const make = h.dom.document.createElement.bind(h.dom.document);
  h.dom.document.createElement = (tag) => {
    const el = make(tag);
    if (tag === "canvas") { canvas = el; Object.assign(el, { getContext: () => ({ drawImage() {} }), toDataURL: (t) => `data:${t};base64,EMB` }); }
    return el;
  };
  h.$("cz-logofile").dispatchEvent({ type: "change", target: { files: [{ name: "a.png", type: "image/png", size: 2e6 }], value: "" } });
  assert.equal(h.sb.LiveryTex.logos.custom, "data:image/png;base64,EMB");
  assert.equal(Math.max(canvas.width, canvas.height), 384);
  assert.equal(canvas.height, 216, "the aspect ratio is kept");
  assert.deepEqual(h.said, []);
});

test("#13012 m3 init() twice wires the dialog once: one change event previews once", () => {
  const h = ctDialog(TEAM("Ours", {}));
  h.ct.init();                                          // ctDialog already ran init() once
  h.ct.openCustomize();
  // Each 3D preview reads markSlots exactly once (czLivFromDialog).
  let previews = 0;
  const orig = h.sb.LiveryTex.markSlots;
  h.sb.LiveryTex.markSlots = (id) => { previews++; return orig(id); };
  h.$("cz-color").value = "#00ff00";
  h.$("cz-color").dispatchEvent({ type: "change", target: h.$("cz-color") });
  assert.equal(previews, 1, "the preview ran once, not once per init()");
  assert.ok(near(h.lastDraft().liv.c1, [0, 1, 0]), "and it previewed the new colour");
  // The store listener is not doubled either: one foreign write, one notice.
  h.store.foreignWrite("customTeam", TEAM("Theirs", {}));
  assert.deepEqual(h.said, ["TEAM CHANGED IN ANOTHER TAB"]);
});

test("#13010 m1: a foreign-tab customTeam write with the dialog open is not overwritten by SAVE", () => {
  const h = ctDialog(TEAM("Ours", {}));
  h.ct.openCustomize();
  assert.equal(h.$("cz-name").value, "Ours");
  h.store.foreignWrite("customTeam", TEAM("Theirs", { stripe: [0, 1, 0] }));
  assert.equal(h.$("cz-name").value, "Theirs", "the open dialog shows the other tab's team");
  assert.deepEqual(h.said, ["TEAM CHANGED IN ANOTHER TAB"]);
  assert.equal(h.els.customize.hidden, false, "the dialog stays open");
  h.$("cz-save").onclick();
  assert.equal(h.saved().name, "Theirs", "SAVE did not put the stale name back");
  assert.ok(near(h.saved().livery.stripe, [0, 1, 0]), "SAVE kept the other tab's stripe");
});

test("#13010 m1: a foreign write with the dialog closed reloads nothing and says nothing", () => {
  const h = ctDialog(TEAM("Ours", {}));
  h.store.foreignWrite("customTeam", TEAM("Theirs", {}));
  assert.equal(h.els.customize.hidden, true);
  assert.deepEqual(h.said, []);
});

test("#13010 m2: an uploaded emblem hides logo2, and SAVE does not persist it", () => {
  const h = ctDialog(TEAM("Ours", { logo2: [0, 1, 0], logo3: [0, 0, 1] }));
  h.ct.openCustomize();
  assert.equal(h.$("cz-logo2").classList.contains("cz-off"), false, "logo2 starts set");
  uploadEmblem(h);
  assert.ok(h.sb.LiveryTex.logos.custom, "the emblem reached LiveryTex");
  h.$("cz-save").onclick();
  assert.equal(h.els.customize.hidden, true, "saved");
  assert.equal("logo2" in h.saved().livery, false, "no hidden logo2 in the persisted livery");
  assert.ok(near(h.saved().livery.logo3, [0, 0, 1]), "the shown outline row is kept");
});

test("#13010 m2: with no emblem logo2 is shown and saved", () => {
  const h = ctDialog(TEAM("Ours", { logo2: [0, 1, 0] }));
  h.ct.openCustomize();
  h.$("cz-save").onclick();
  assert.ok(near(h.saved().livery.logo2, [0, 1, 0]));
});

test("#13010 m3: a mark change that copies logo2 into logo3 previews it, and SAVE stores what was shown", () => {
  const h = ctDialog(TEAM("Ours", { logo2: [0, 1, 0] }));
  h.ct.openCustomize();
  assert.equal(h.$("cz-logo3").classList.contains("cz-off"), true, "logo3 starts unset");
  assert.equal("logo3" in h.lastDraft().liv, false, "the opening preview has no outline");
  h.sb.LiveryTex.logos.custom = "data:emblem";   // an emblem decoded: the mark changed
  h.sb.LiveryTex.markChanged();
  const shown = h.lastDraft().liv.logo3;
  assert.ok(shown && near(shown, [0, 1, 0]), "the copied outline is in the live preview");
  h.$("cz-save").onclick();
  assert.ok(near(h.saved().livery.logo3, shown), "saved logo3 equals the previewed one");
  assert.equal("logo2" in h.saved().livery, false);
});

test("#13010 m3: a mark change with the dialog closed sets no preview draft", () => {
  const h = ctDialog(TEAM("Ours", { logo2: [0, 1, 0] }));
  const before = h.lastDraft();
  h.sb.LiveryTex.logos.custom = "data:emblem";
  h.sb.LiveryTex.markChanged();
  assert.equal(h.lastDraft(), before, "no draft override pushed while the dialog is closed");
});

function refusedUpgradeCareer(kind) {
  let conflicted = false;
  return {
    conflicted: () => conflicted,
    saveStatus: () => (conflicted ? { ok: true, durable: true, reason: null } : { ok: true, durable: true, reason: null }),
    upgradeFacility: () => { if (kind === "facility") { conflicted = true; return false; } return true; },
    upgradeBudget: () => { if (kind === "budget") { conflicted = true; return false; } return true; },
  };
}

const conflictLines = (dom) => dom.document.body.querySelectorAll(".cr-obj-line").map((n) => n.textContent);

test("#14947 a refused factory upgrade announces, rejects, and repaints the SAVE CONFLICT card", () => {
  const said = [];
  const { ui, $, rejects, dom } = loadCareerUi(hubState(), { said, soundOn: true, career: refusedUpgradeCareer("facility") });
  ui.openHub();
  assert.equal(conflictLines(dom).includes("SAVE CONFLICT"), false);
  $("cr-facility").onclick();
  assert.equal(rejects.n, 1);
  assert.equal(conflictLines(dom).includes("SAVE CONFLICT"), true);
});

test("#14947 a refused cap upgrade shares the factory refusal path and still shows SAVE CONFLICT", () => {
  const said = [];
  const { ui, $, rejects, dom } = loadCareerUi(hubState(), { said, soundOn: true, career: refusedUpgradeCareer("budget") });
  ui.openHub();
  $("cr-budget").onclick();
  assert.equal(rejects.n, 1);
  assert.equal(conflictLines(dom).includes("SAVE CONFLICT"), true);
});

test("#14947 a storage-full factory or cap refusal announces STORAGE FULL — NOT SAVED", () => {
  for (const id of ["cr-facility", "cr-budget"]) {
    const said = [];
    const { ui, $ } = loadCareerUi(hubState(), {
      said,
      career: {
        saveStatus: () => ({ ok: false, durable: false, reason: "QuotaExceededError" }),
        upgradeFacility: () => false,
        upgradeBudget: () => false,
      },
    });
    ui.openHub();
    $(id).onclick();
    assert.deepEqual(said, ["STORAGE FULL — NOT SAVED"], id);
  }
});

// #16046 L5: the contract preview printed its money bare ("12500 cr") where every other career row groups digits.
test("the contract offer and its preview group the digits of every amount", () => {
  const preview = {
    moving: true, teamName: "Audi", teammate: null, deal: { years: 1, salary: 12500, bonusPt: 1250, goal: OFFERS[0].goal },
    currentCap: 1170, cap: 11700, retained: { money: 1234567, facility: 2 },
    resolvedFitted: {}, currentFitted: {}, fitted: {}, lostResearch: [],
  };
  const { ui, $, career } = loadCareerUi(hubState(), { career: { offerPreview: () => preview } });
  career.offers[0].salary = 12500;
  ui.openOffers();
  const card = $("co-body").querySelectorAll(".co-offer")[0];
  assert.equal(card.querySelectorAll(".co-offer-terms")[0].textContent, "1 season · 12,500 cr / round");
  card.onclick();
  const rows = Object.fromEntries($("co-body").querySelectorAll(".cr-row").map((r) => [r.children[0].textContent, r.children[1].textContent]));
  assert.equal(rows["Salary / point bonus"], "12,500 / 1,250 cr");
  assert.equal(rows["Fitted budget cap"], "1,170 → 11,700 cr");
  assert.equal(rows["Retained credits / facility"], "1,234,567 cr / level 2");
});

/* career-guide.test.mjs — the career guide (HOW CAREER WORKS / HOW MY TEAM
 * WORKS) and its two modes-screen cards, pinned as DOM.
 *
 * #9277 m1 carved the guide copy out of js/career/career-ui.js into the
 * data-only js/career/career-guide.js. The carve was a verbatim move, so this
 * test was written FIRST against the un-carved career-ui.js and records a
 * fingerprint of the guide DOM each flavour builds (title, every fold, every
 * paragraph and row, ids and the open fold) plus both cards. A carve or a
 * later move that changes one character fails it.
 *
 * A COPY EDIT is meant to change it: on a deliberate edit, read the printed
 * serialisation, confirm it says what you meant, and paste the printed hash.
 *
 * Run: node --test tests/unit/career-guide.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import vm from "node:vm";
import { i18nStub } from "../helpers/i18n-stub.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { DOM_SOURCE } from "../helpers/seed-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";
import { loadCareerUi, hubCareer, hubState, texts, TEAMS, rowValue } from "../helpers/career-ui-vm.mjs";

const src = (p) => read(p).replace(/^const\b/gm, "var");

// The fingerprints of the guide (un-carved at deploy tip e6554b99; #11282 H2 dropped "all six slots";
// #11821 H3 dropped GOOD TO KNOW's second copy of the RELIABILITY rule; #12467 D2 reads the grid and the cap,
// so MY TEAM's grid is 24 and, with no career, no cap count is stated;
// #14945 matched MY TEAM's sponsor and wage copy to the rules).
const EXPECTED = {
  driver: "c033389f64ea6b721db2fe4c35d5bd1c3702a20c84f223c729fec4b4499e5255",
  myteam: "a11c0dc9ca296b21e8eb979305c0f8ffdf906011dcc511261a8c7da5725a2c46",
  cards: "c69f28a5d4ad9cd28d6bfc751a56db2bc53cfdc1dae33b50a3565de0abb0d53e",
};

function careerStub(slots = 3) {
  const C = {
    SLOTS: slots, FLAVOURS: ["driver", "myteam"], OBJ_BONUS: 150, RESEARCH_MULT: 3,
    FACILITY_MAX: 8, FACILITY_DISCOUNT_MAX: 0.4,
    PRIZE: [900, 700, 560], START_MONEY: { driver: 1200, myteam: 2000 },
    SPONSOR_KINDS: [{ pay: 400 }, { pay: 650 }, { pay: 900 }],
    AMBITION: [{ key: "modest", name: "PLAY IT SAFE", delta: 3, rep: 3, mv: 6 },
               { key: "expected", name: "WHAT THEY ASK", delta: 0, rep: 5, mv: 12 },
               { key: "ambitious", name: "PROMISE MORE", delta: -3, rep: 8, mv: 20 }],
    slots: (fl) => (fl ? [fl] : C.FLAVOURS).flatMap((f) => [0, 1, 2].map((i) => ({ used: false, flavour: f, i, live: false }))),
    slot: () => ({ flavour: "driver", i: 0 }),
    firstFree: () => 0, usedCount: () => 0,
    active: () => false, data: () => null, load: () => null,
    freeAgents: () => [{ name: "A", code: "AAA", num: 52, tier: 3, ask: 38 },
                       { name: "B", code: "BBB", num: 73, tier: 4, ask: 18 }],
    state: () => null, conflicted: () => false, seasonDone: () => false,
    roundsTotal: () => 24, prizeFor: (p) => Math.round(1000 / p),
  };
  return C;
}

function loadScreen(slots) {
  const dom = makeDom({ tagFor: (id) => (/^(cr-back|cr-go|cr-garage|co-back|ch-back|cg-back)$/.test(id) ? "button" : "div") });
  const G = {
    $: (id) => dom.byId(id), els: { overlay: dom.byId("overlay") },
    soundOn: false, flow: "gp", session: "race", season: null,
    store: { get: (k, d) => d, set() {} },
    cssCol: () => "#fff", openCareer() {}, openGarage() {}, openRaceSettings() {}, refreshCareerButton() {}, qualiClear() {},
    armConfirm: (btn, txt, act) => { act(); return true; },
  };
  const sb = {
    I18n: i18nStub(),
    Math, console, Object, Array, Number, String, JSON, Map, Set, Date, parseFloat, parseInt, isFinite, Intl,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document,
    addEventListener() {}, removeEventListener() {},
    setTimeout: () => 0, clearTimeout() {},
    GameAudio: { uiTick() {}, uiSelect() {}, uiReject() {}, init() {} },
    ScrollFade: { refresh() {} },
    GameStore: { hexToRgb: () => [0.1, 0.2, 0.3], rgbToHex: () => "#112233", seasonDriverId: (t, i) => t + ":" + i },
    Career: careerStub(slots),
    // Eleven real teams: the 22-car grid the guide states (#12467 D2 reads it from here).
    Teams: { LIST: Array.from({ length: 11 }, (_, i) => ({ id: "t" + i })), byId: () => null, POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], isReal: (t) => !!t && !t.custom && !t.legends },
    DriverRatings: { get: () => ({ pace: 70 }), AXES: ["pace", "craft", "awareness", "defence", "consistency"] },
    Parts: { CATALOG: [], getCost: () => 0 },
    Tracks: { SEASON: [] },
    SeasonCal: { hasProgress: () => false, rounds: () => 24, load: () => null },
    Reliability: { REASONS: ["engine", "gearbox", "engine", "accident"], TIER_RISK: [0.02, 0.04, 0.06] },
    PhysicsConsts: { DIFF: { EASY: 1, MEDIUM: 2, HARD: 3 } },
  };
  sb.window = sb;
  sb.Screens = screensStub((id) => dom.document.getElementById(id));
  vm.runInNewContext(DOM_SOURCE, sb, { filename: absSrc("js/ui/dom.js") });
  // career-guide.js exists from #9277 m1 on; the pre-carve run had only career-ui.js.
  if (fs.existsSync(absSrc("js/career/career-guide.js"))) {
    vm.runInNewContext(src("js/career/career-guide.js"), sb, { filename: absSrc("js/career/career-guide.js") });
  }
  vm.runInNewContext(src("js/career/career-setup-ui.js"), sb, { filename: absSrc("js/career/career-setup-ui.js") });
  vm.runInNewContext(src("js/career/career-ui.js"), sb, { filename: absSrc("js/career/career-ui.js") });
  return { dom, ui: sb.CareerScreen.create(G) };
}

// Tag, id, class, name, open and own text of every node, depth-indented.
function serialise(node, depth = 0, out = []) {
  const own = node.children.length ? "" : node.textContent;
  const attrs = [node.id && "#" + node.id, node.className && "." + String(node.className).trim().replace(/\s+/g, "."),
    node.getAttribute && node.getAttribute("name") && "[name=" + node.getAttribute("name") + "]",
    node.open === true && "[open]"].filter(Boolean).join("");
  out.push("  ".repeat(depth) + String(node.tagName).toLowerCase() + attrs + (own ? " " + JSON.stringify(own) : ""));
  for (const c of node.children) serialise(c, depth + 1, out);
  return out;
}

const sha = (s) => createHash("sha256").update(s).digest("hex");

function check(key, text) {
  const got = sha(text);
  if (got !== EXPECTED[key]) {
    const file = `artifacts/career-guide-${key}.txt`;
    try { fs.mkdirSync("artifacts", { recursive: true }); fs.writeFileSync(file, text); } catch {}
    assert.fail(`career guide ${key} changed: ${got} (serialisation in ${file}). A carve must not change it; a copy edit pastes the new hash.`);
  }
}

for (const flavour of ["driver", "myteam"]) {
  test(`the ${flavour} guide builds the same DOM`, () => {
    const { dom, ui } = loadScreen();
    ui.openGuide(flavour);
    const text = ["title " + dom.byId("cg-title").textContent, ...serialise(dom.byId("cg-body"))].join("\n");
    assert.ok(dom.byId("cg-body").children.length >= 10, "the guide has its folds");
    check(flavour, text);
  });
}

test("both modes-screen guide cards keep their copy and ids", () => {
  const { dom, ui } = loadScreen();
  ui.openSlots();
  const cards = ["cr-guide-driver", "cr-guide-myteam"].map((id) => serialise(dom.byId(id)).join("\n")).join("\n");
  const cta = (id) => dom.byId(id).querySelector(".cr-record-cta").textContent;
  assert.equal(cta("cr-guide-driver"), "HOW CAREER WORKS");
  assert.equal(cta("cr-guide-myteam"), "HOW MY TEAM WORKS");
  check("cards", cards);
});

// #11282 H2: no slot count is typed into the guide; with SLOTS stubbed to 4 the copy says 8, never "six".
test("the guide reads the slot count from Career, never a literal", () => {
  for (const flavour of ["driver", "myteam"]) {
    const { dom, ui } = loadScreen(4);
    ui.openGuide(flavour);
    const lines = serialise(dom.byId("cg-body"));
    assert.deepEqual(lines.filter((l) => /\bsix\b/i.test(l)), [], `${flavour} guide hard-codes "six"`);
    assert.ok(lines.some((l) => l.endsWith('"4 for this mode, 8 in all"')), `${flavour} guide states the stubbed count`);
  }
});

// #14945: the ranges come from the catalogue and the market, so the copy limits them to full-length
// deals and new signings; one P5 can meet the points ask, so the guide must not rule that out.
test("#14945: the MY TEAM guide scopes the sponsor and wage ranges to what the rules pay", () => {
  const { dom, ui } = loadScreen();
  ui.openGuide("myteam");
  const text = serialise(dom.byId("cg-body")).join("\n");
  assert.match(text, /A full-length deal pays/);
  assert.match(text, /A deal cut short, .* pays its share\. It may ask for less too/);
  assert.match(text, /A new signing's wage, per round/);
  assert.doesNotMatch(text, /Each deal pays|Your driver's wage, per round|cannot pay a sponsor/);
});

/* ── #12467: one copy per guide door, figures read from the grid, money through I18n.n ─────────── */

const myteamCareer = () => Object.assign(hubCareer(), { flavour: "myteam", team: "custom", seat: 0,
  roster: [{ name: "Sam Okonkwo", salary: 1837, left: 2 }] });
const recordCopy = (btn) => [btn.querySelector(".cr-record-line").textContent, btn.querySelector(".cr-record-cta").textContent];

// D1: the hub's #cr-guide and the NEW CAREER setup's #cr-learn read CareerGuide.CARD, not their own copy.
for (const flavour of ["driver", "myteam"]) {
  test(`#12467 D1: the ${flavour} hub #cr-guide and setup copy equal CareerGuide.CARD`, () => {
    const career = flavour === "myteam" ? myteamCareer() : hubCareer();
    const hub = loadCareerUi({ career, state: hubState() });
    const card = hub.sb.CareerGuide.CARD[flavour];
    hub.ui.openHub();
    assert.deepEqual(recordCopy(hub.$("cr-guide")), [card.line, card.cta], "hub #cr-guide");

    const setup = loadCareerUi();
    setup.ui.openSlots();
    const pane = setup.$(flavour === "myteam" ? "cr-right" : "cr-left");
    pane.querySelectorAll(".cr-slot.empty")[0].querySelector(".cr-slot-main").onclick();
    assert.deepEqual(recordCopy(setup.$("cr-learn")), [card.line, card.cta], "setup #cr-learn");
  });
}

// D2: last place pays prizeFor(gridLen), the cap rows say budgetMax, and a grid of another size changes the prose.
const realTeams = (n) => Array.from({ length: n }, (_, i) => ({ id: "t" + i, name: "T" + i, tier: 2, drivers: [] }));
function guideLines(flavour, { teams = 11, budgetMax = 3 } = {}) {
  const sb = { I18n: i18nStub(), DriverRatings: { AXES: ["pace", "craft"] },
    Teams: { LIST: realTeams(teams).concat([{ id: "custom", custom: true }]), POINTS: [25, 18, 15],
             isReal: (t) => !!t && !t.custom && !t.legends },
    Career: Object.assign(careerStub(), { state: () => (budgetMax == null ? null : { budgetMax }) }),
    Tracks: { SEASON: [] }, Reliability: { REASONS: ["engine"], TIER_RISK: [0.02, 0.06] },
    PhysicsConsts: { DIFF: { EASY: 1 } }, Math, Object, Array, String, Number };
  vm.runInNewContext(src("js/career/career-guide.js"), sb, { filename: absSrc("js/career/career-guide.js") });
  return sb.CareerGuide.sections(flavour).flatMap((s) => s.paras.map((p) => (Array.isArray(p) ? p.join(" = ") : p)));
}

// A row's value by key ("key = value" lines), or null.
const rowOf = (lines, key) => { const l = lines.find((x) => x.startsWith(key + " = ")); return l ? l.slice(key.length + 3) : null; };

test("#12467 D2: the guide's last-place prize and cap rows equal prizeFor(gridLen) and budgetMax", () => {
  const prize = careerStub().prizeFor;
  const driver = guideLines("driver");
  assert.equal(rowOf(driver, "Last place"), `${prize(22)} cr`, "a 22-car grid pays last place prizeFor(22)");
  assert.equal(rowOf(driver, "Cap upgrades"), "three, from the hub");
  assert.equal(driver.filter((l) => /RAISE THE CAP three times/.test(l)).length, 1);
  assert.ok(driver.some((l) => l.startsWith("The twenty-one other drivers")));
  const myteam = guideLines("myteam");
  assert.ok(myteam.some((l) => l.startsWith("You own the twelfth team")));
  assert.ok(myteam.some((l) => l.startsWith("The twenty-three other drivers")), "MY TEAM's grid has one more team");
  assert.equal(rowOf(guideLines("myteam", { budgetMax: 5 }), "Cap upgrades"), "five, from the hub");
  // Outside a career there is no budgetMax to read, so no count is stated.
  assert.equal(rowOf(guideLines("driver", { budgetMax: null }), "Cap upgrades"), "from the hub");
});

test("#12467 D2: a stubbed grid of another size changes the prose", () => {
  const prize = careerStub().prizeFor;
  const driver = guideLines("driver", { teams: 10 });
  assert.equal(rowOf(driver, "Last place"), `${prize(20)} cr`, "a 20-car grid pays last place prizeFor(20)");
  assert.ok(driver.some((l) => l.startsWith("The nineteen other drivers")));
  assert.ok(guideLines("myteam", { teams: 10 }).some((l) => l.startsWith("You own the eleventh team")));
  // Spread out of the VM realm: deepEqual checks the Array prototype too.
  assert.deepEqual([...driver.filter((l) => /twenty-one|= 45 cr$/.test(l))], [], "driver: no 22-car figure left");
  assert.deepEqual([...guideLines("myteam", { teams: 10 }).filter((l) => /twelfth team|twenty-three/.test(l))], [],
    "myteam: no 24-car figure left");
});

// The amounts a spy never saw (a plain array, so deepEqual ignores the VM realm).
const missed = (seen, want) => [...want].filter((x) => !seen.some((y) => y === x));

// D3: the contract and hire cards hand every amount to I18n.n (locale look is a browser note; this is the gate).
function spyN() {
  const seen = [], base = i18nStub();
  return { seen, I18n: Object.assign({}, base, { n: (x, o) => { seen.push(x); return base.n(x, o); } }) };
}

test("#12467 D3: the hub contract and THE TEAM cards format salary and bonus through I18n.n", () => {
  const d = spyN();
  const drv = loadCareerUi({ career: hubCareer(), state: hubState() }, { I18n: d.I18n });
  drv.ui.openHub();
  assert.deepEqual(missed(d.seen, [101, 16]), [], "contract amounts reached I18n.n");
  const m = spyN();
  const own = loadCareerUi({ career: myteamCareer(), state: hubState() }, { I18n: m.I18n });
  own.ui.openHub();
  assert.deepEqual(missed(m.seen, [1837]), [], "the hired driver's salary reached I18n.n");
  assert.equal(texts(own.$("cr-left"), ".cr-row-v").filter((v) => v === "1,837 cr / round").length, 1);
});

// #12869 R8: MY TEAM blurbs read the grid ordinal from CareerGuide, not a literal.
test("#12869 R8: with twelve real teams the guide and both MY TEAM blurbs say thirteenth", () => {
  const dozen = Array.from({ length: 12 }, (_, i) => ({ id: "t" + i, name: "T" + i, tier: 2, drivers: [] }));
  const teams = { LIST: dozen.concat([{ id: "custom", custom: true, name: "My Team" }]),
    byId: (id) => dozen.find((t) => t.id === id) || { id: "custom", custom: true, name: "My Team" },
    POINTS: [25], isReal: (t) => !!t && !t.custom && !t.legends };
  const guideSb = { I18n: i18nStub(), Career: careerStub(), Teams: teams, Tracks: { SEASON: [] },
    Reliability: { REASONS: ["engine"], TIER_RISK: [0.02] }, PhysicsConsts: { DIFF: { EASY: 1 } },
    DriverRatings: { AXES: ["pace"] }, Math, Object, Array, String, Number };
  vm.runInNewContext(src("js/career/career-guide.js"), guideSb, { filename: absSrc("js/career/career-guide.js") });
  assert.equal(guideSb.CareerGuide.customTeamOrdinal(), "thirteenth");
  assert.ok(guideSb.CareerGuide.sections("myteam").some((s) => s.paras.some((p) => typeof p === "string" && p.startsWith("You own the thirteenth team"))));

  const h = loadCareerUi({}, { Teams: teams });
  h.ui.openSlots();
  const modeNote = h.$("cr-right").querySelector(".cr-note").textContent;
  assert.ok(modeNote.startsWith("Own the thirteenth team and drive"), "career-ui modes note");
  h.$("cr-right").querySelectorAll(".cr-slot.empty")[0].querySelector(".cr-slot-main").onclick();
  const myteamBlurb = [...h.dom.document.querySelectorAll(".cr-flavour")].map((b) => b.querySelector(".cr-flavour-blurb").textContent)
    .find((t) => t.startsWith("Own the thirteenth team. Run the money"));
  assert.ok(myteamBlurb, "career-setup flavour blurb");
});

// #12869 R9: a legacy tally without starts is labelled an estimate, not a fact.
test("#12869 R9: live starts stay exact when no closed seasons recorded starts", () => {
  const career = Object.assign(hubCareer(), {
    tally: { seasons: 0, wins: 0, podiums: 0, titles: 0, cTitles: 0, pts: 0 },
    results: [{ p: 5 }, { p: 8 }],
    history: [],
  });
  const h = loadCareerUi({ career, state: hubState() });
  h.Career.setCareer(career);
  h.ui.openHistory();
  assert.equal(rowValue(h.$("ch-body"), "Race starts"), "2");
});

test("#12869 R9: legacy tally without starts shows an estimated race-start count", () => {
  const career = Object.assign(hubCareer(), {
    tally: { seasons: 3, wins: 2, podiums: 5, titles: 0, cTitles: 0, pts: 90 },
    history: [{ year: 2024, team: "haas", pos: 8, wins: 1, podiums: 2, pts: 30 }],
    results: [],
    ended: { reason: "retired", year: 2026 },
  });
  const h = loadCareerUi({ career, state: hubState() });
  h.Career.setCareer(career);
  h.ui.openHistory();
  assert.equal(rowValue(h.$("ch-body"), "Race starts"), "about 72");
});

test("#12467 D3: the NEW CAREER team tiles and hire tiles format salary and ask through I18n.n", () => {
  const d = spyN();
  const h = loadCareerUi({}, { I18n: d.I18n });
  h.ui.openSlots();
  h.$("cr-left").querySelectorAll(".cr-slot.empty")[0].querySelector(".cr-slot-main").onclick();
  const salaries = TEAMS.filter((t) => !t.custom).map((t) => h.Career.salaryFor(t, 30));
  assert.deepEqual(missed(d.seen, salaries), [], "team salaries reached I18n.n");
  const m = spyN();
  const o = loadCareerUi({}, { I18n: m.I18n });
  o.ui.openSlots();
  o.$("cr-right").querySelectorAll(".cr-slot.empty")[0].querySelector(".cr-slot-main").onclick();
  assert.deepEqual(missed(m.seen, o.Career.freeAgents().map((a) => a.ask)), [], "hire asks reached I18n.n");
});

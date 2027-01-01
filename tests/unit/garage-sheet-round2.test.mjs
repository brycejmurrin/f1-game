/* garage-sheet-round2.test.mjs — round-2 garage fixes (A4), the REAL setup-sheet.js / scene.js in a VM.
 *
 *   G2  the career garage must not erase a part an ERA ban makes illegal (the ban lapses; the part comes back)
 *   G4  the wall BUDGET board reads FREE BUILD instead of "0 cr OF 780 REMAINING"
 *   G5  the stat bars, the part comparison and the wall board read Career.teamStats (development included)
 *   G6  a signature part row carries ONE "SIGNATURE" badge
 *   G7  legends' driver chips do not print their placeholder "#1"
 *
 * Run: node --test tests/unit/garage-sheet-round2.test.mjs
 */
import { withI18n } from "../helpers/i18n-ctx.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadUiScale } from "../helpers/ui-scale-load.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ROOT } from "../helpers/root.mjs";
import { screensStub } from "../helpers/screens-stub.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
// `const X = (…)()` is script-scope in a VM: re-declare as var so the sandbox object sees it.
const src = (f) => read(f).replace(/^const\b/gm, "var");

function harness({ menus = { teamSwatch: () => makeDom().document.createElement("span"), setTeamPicker() {}, openCustomize() {} }, career = false, era = null, unlimited = false, stored = {}, tab = "engine", tdev = 0, team: teamId = "mercedes", tweakTeam, liveries = [], persistence = {}, paintDisk } = {}) {
  const dom = makeDom();
  dom.document.createTextNode = (t) => { const e = dom.document.createElement("span"); e.textContent = t; return e; };
  const saved = [], observers = new Map();
  class MutationObserver {
    constructor(callback) { this.callback = callback; }
    observe(el) { observers.set(el, this.callback); }
  }
  let fittedLivery = "default";
  const sb = {
    MutationObserver, Math, console, Object, Array, Number, String, JSON, Map, Set, Date, parseFloat, parseInt, isFinite,
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    document: dom.document, addEventListener() {}, removeEventListener() {}, setTimeout: () => 0, clearTimeout() {},
    GameAudio: { uiTick() {}, uiSelect() {}, uiReject() {}, init() {} }, ScrollFade: { refresh() {} },
  };
  sb.window = sb;
  sb.Screens = screensStub((id) => dom.byId(id));   // js/ui/experience.js hides #pausemenu through it (#7924 m8a)
  vm.createContext(sb);
  loadUiScale(sb);   // HudEnv (#7924)
  withI18n(sb);   // the money format (#16317)
  loadDom(sb);   // Dom.paintPressed (#9662): dom.js loads long before these modules
  const run = (f) => vm.runInContext(src(f), sb, { filename: absSrc(f) });
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/car/parts.js", "js/data/teams.js", "js/career/regulations.js"]) run(f);
  run("js/garage/experience.js");
  if (era) sb.Parts.setLegality(sb.Regulations.legalityFor(era), era);
  const tuneStore = new Map();
  sb.GameStore = { store: { get: (key, fallback) => tuneStore.has(key) ? tuneStore.get(key) : fallback,
    set: (key, value) => value === undefined ? tuneStore.delete(key) : tuneStore.set(key, value) },
    hexToRgb: () => [0.1, 0.2, 0.3], rgbToHex: () => "#112233" };   // a paint disk loads the real store.js pair
  run("js/garage/setup-tune.js");
  run("js/garage/setup-experiments.js");
  sb.LiveryTex = { NUM_FONT_IDS: ["default"], SPONSOR_PACK_IDS: ["default"] };
  sb.Car3D = { appearanceParts: p => p, PART_STYLE_FIELDS: { aeroShape: "aero", floorShape: "floor" }, FINISH_SURFACE: {} };
  sb.GarageScene = { pulse() {} };
  const owned = career ? new Set(sb.Parts.CATALOG.flatMap((c) => c.options.map((o) => o.id))) : null;
  sb.Career = {
    inCareer: () => career, owned: () => owned, budget: () => 4000, data: () => ({ money: 9999, tdev: { [teamId]: tdev } }),
    research: () => true, researchCost: () => 10,
    teamStats: (t) => { if (!tdev) return t.stats; const o = {}; for (const k in t.stats) o[k] = t.stats[k] + tdev; return o; },
    gridDrivers: (t) => t && t.drivers,
  };
  let team = sb.Teams.LIST.find((t) => t.id === teamId);
  if (tweakTeam) { team = tweakTeam(team); sb.Teams.LIST.push(team); }
  const parts = JSON.parse(JSON.stringify(stored));
  const G = {
    $: (id) => dom.byId(id), els: { select: dom.byId("select"), overlay: dom.byId("overlay") }, cssCol: () => "#fff",
    store: { get: (k, d) => (k === "garageTab" ? tab : d), set() {} },
    getTeamParts: () => parts,
    saveTeamParts: (id, p) => { saved.push(JSON.stringify(p)); if (p !== parts) { for (const k of Object.keys(parts)) delete parts[k]; Object.assign(parts, p); } },
    getLiveryId: () => fittedLivery, saveLiveryId: (_team, id) => { fittedLivery = id; }, getCustomLiveries: () => [], setCustomLiveries() {}, getLiveries: () => liveries,
    invalidateDecalTextures: null, teamIdx: sb.Teams.LIST.indexOf(team), driverIdx: 0, soundOn: false,
    careerOwned: () => owned, unlimitedBudget: unlimited, peerSeats: () => [],
    armConfirm: (_button, _label, action) => action(), ...menus,
    livDraftOverride: null, setupCam: { meshKey: "" }, setupPreviewOn: false,
  };
  Object.assign(G, persistence);
  let customLiv;
  run("js/car/livery-design.js");
  run("js/garage/livery-design-editor.js");
  if (paintDisk) {
    sb.localStorage = paintDisk;
    run("js/career/save-migrate.js");
    run("js/core/store.js");
    sb.Liveries = { forTeam: () => [] };
    run("js/car/custom-liveries.js");
    customLiv = sb.CustomLiveries.create({ store: sb.GameStore.store });
    Object.assign(G, { getLiveryId: customLiv.getLiveryId, saveLiveryId: customLiv.saveLiveryId,
      getCustomLiveries: customLiv.getCustomLiveries, getLiveries: customLiv.getLiveries });
  }
  vm.runInContext(src("js/garage/setup-sheet.js"), sb, { filename: absSrc("js/garage/setup-sheet.js") });
  const ui = sb.SetupUI.create(G, customLiv || G, menus);   // without a paint disk the stub G carries the livery hooks
  return { dom, ui, G, sb, saved, parts, team, observers };
}

test("browsing a Garage category in the arrangement editor preserves the saved tab and camera", () => {
  const h = harness({ tab: "team" });
  const writes = [];
  h.G.store.set = (key, value) => writes.push([key, value]);
  let framed = 0;
  const query = h.dom.document.querySelector;
  h.dom.document.querySelector = selector => selector === '#cs-stack [data-cs-view="side"]'
    ? { click() { framed++; } } : query(selector);
  h.ui.buildSetup();
  const editor = h.dom.byId("screen-arranger");
  editor.open = true;
  h.dom.byId("cs-tab-brakes").onclick();
  assert.equal(h.dom.byId("cs-options").getAttribute("aria-labelledby"), "cs-tab-brakes");
  h.dom.byId("cs-tab-team").onclick();
  assert.deepEqual(writes, []);
  assert.equal(framed, 0);
  editor.open = false;
  h.dom.byId("cs-tab-brakes").onclick();
  assert.deepEqual(writes, [["garageTab", "brakes"]]);
  assert.equal(framed, 1);
});

test("the compact Garage category chooser selects the existing panes without fitting parts", () => {
  const h = harness({ tab: "team" }), writes = [];
  h.G.store.set = (key, value) => writes.push([key, value]);
  h.ui.buildSetup();
  const chooser = h.dom.byId("cs-category");
  assert.equal(chooser.getAttribute("aria-label"), "Garage category");
  assert.equal(chooser.value, "team");
  const ids = Array.from(chooser.children, el => el.value);
  assert.equal(new Set(ids).size, ids.length);
  for (const category of ["livery", "tune", "wheels", "team"]) {
    chooser.value = category; chooser.dispatchEvent({ type: "change" });
    assert.equal(h.dom.byId("cs-options").getAttribute("aria-labelledby"), "cs-tab-" + category);
  }
  assert.deepEqual(writes, ["livery", "tune", "wheels", "team"].map(category => ["garageTab", category]));
  assert.deepEqual(h.saved, []);
});

function paintFixture() {
  const old = { id: "custom_original", name: "Original", c1: [1, 0, 0], c2: [0, 0, 1] };
  const rows = "apex26.livery.custom.mercedes", fit = "apex26.livery.mercedes";
  const disk = new Map([[rows, JSON.stringify([old])], [fit, JSON.stringify(old.id)]]);
  const storage = { refuse: () => false, getItem: key => disk.get(key) ?? null, removeItem: key => disk.delete(key),
    setItem(key, text) { if (this.refuse(key, text)) throw new Error("storage refused"); disk.set(key, text); } };
  function open() {
    const h = harness({ tab: "livery", paintDisk: storage });
    const pane = h.dom.byId("cs-options"); let text = "";
    Object.defineProperty(pane, "textContent", { get: () => text, set(v) { text = v; pane.replaceChildren(); } });
    h.ui.buildSetup();
    return { h, pane };
  }
  return { open, old, storage, rows, fit };
}

test("Photo covers Garage with its pending paint draft, and a true exit clears it", () => {
  const { h, pane } = paintFixture().open();
  for (const f of ["js/core/menu-sheet-gate.js", "js/ui/experience.js"]) vm.runInContext(src(f), h.sb, { filename: absSrc(f) });
  const garage = h.dom.byId("carsetup"), observe = h.observers.get(garage);
  h.dom.byId("pmsettings").hidden = true;
  pane.querySelector(".cs-liv-create").onclick();
  const name = pane.querySelector(".cs-liv-ed-name");
  name.value = "Unfitted paint"; name.oninput();
  const original = h.G.livDraftOverride;
  const color = pane.querySelectorAll("input").find(el => el.dataset.livField === "c1");
  color.value = "#abcdef"; color.oninput();
  let actions;
  const photoStudio = { open(options) { actions = options; return true; } };
  assert.equal(h.sb.UiExperience.openPhoto(h.G, { source: "garage", photoStudio }), true);
  assert.equal(garage.hidden, true);
  assert.equal(h.sb.MenuSheetGate.garageOpen(), true, "a covered garage still counts as open: its draft is unsaved (#16044)");
  observe();
  const draft = h.G.livDraftOverride;
  assert.equal(draft.liv.id, "custom_draft");
  assert.notEqual(draft, original, "the queued colour edit is live while covered");
  actions.back();
  actions.onClose();
  observe();
  assert.equal(garage.hidden, false);
  assert.equal(h.G.livDraftOverride, draft);
  assert.equal(pane.querySelector(".cs-liv-ed-name"), name);
  assert.equal(name.value, "Unfitted paint");
  assert.equal(h.sb.UiExperience.openPhoto(h.G, { source: "garage", photoStudio }), true);
  observe();
  actions.onClose();
  observe();
  assert.equal(garage.hidden, true);
  assert.equal(h.G.livDraftOverride, null);
});

for (const action of ["cancel", "retry"]) {
  test(`editing a fitted livery keeps the original after a refused fit and ${action}`, () => {
    const f = paintFixture(), { pane } = f.open();
    pane.querySelector(".cs-liv-edit").onclick();
    const name = pane.querySelector(".cs-liv-ed-name"), save = pane.querySelector(".cs-liv-ed-save");
    name.value = "Edited"; name.oninput();
    let fitRefused = false;
    f.storage.refuse = key => { if (key === f.fit) fitRefused = true; return fitRefused; };
    save.onclick();
    assert.equal(save.textContent, "RETRY SAVE & FIT");
    assert.equal(name.value, "Edited");
    const fresh = () => f.open().h.G;
    assert.equal(fresh().getLiveryId("mercedes"), f.old.id);
    assert.ok(fresh().getCustomLiveries("mercedes").some(row => row.id === f.old.id && row.name === "Original"));
    save.onclick();
    assert.equal(fresh().getCustomLiveries("mercedes").length, 2, "repeated refusals retain at most one staged copy");
    if (action === "cancel") {
      pane.querySelector(".cs-liv-ed-cancel").onclick();
      const g = fresh();
      assert.ok(g.getCustomLiveries("mercedes").some(row => row.id === g.getLiveryId("mercedes") && row.name === "Original"));
    } else {
      f.storage.refuse = () => false; save.onclick();
      const g = fresh(), rows = g.getCustomLiveries("mercedes");
      assert.equal(rows.length, 1); assert.equal(rows[0].name, "Edited");
      assert.equal(g.getLiveryId("mercedes"), rows[0].id); assert.notEqual(rows[0].id, f.old.id);
    }
  });
}

test("a refused first write retains a new draft without fitting it; retry saves exactly one copy", () => {
  const f = paintFixture(), { pane } = f.open();
  pane.querySelector(".cs-liv-create").onclick();
  const name = pane.querySelector(".cs-liv-ed-name"), save = pane.querySelector(".cs-liv-ed-save");
  name.value = "New"; name.oninput(); f.storage.refuse = key => key === f.rows;
  save.onclick(); assert.equal(save.textContent, "RETRY SAVE & FIT");
  const before = f.open().h.G;
  assert.equal(before.getCustomLiveries("mercedes").length, 1); assert.equal(before.getLiveryId("mercedes"), f.old.id);
  f.storage.refuse = () => false; save.onclick();
  const after = f.open().h.G; assert.equal(after.getCustomLiveries("mercedes").length, 2);
  assert.ok(after.getCustomLiveries("mercedes").some(row => row.id === after.getLiveryId("mercedes") && row.name === "New"));
});

test("a refused cleanup leaves two usable paints and the older copy can be removed", () => {
  const f = paintFixture(), { h, pane } = f.open(); pane.querySelector(".cs-liv-edit").onclick();
  const name = pane.querySelector(".cs-liv-ed-name"); name.value = "Edited"; name.oninput();
  f.storage.refuse = (key, text) => key === f.rows && JSON.parse(text).length === 1;
  pane.querySelector(".cs-liv-ed-save").onclick();
  assert.ok(pane.querySelectorAll('[role="status"]').some(el => /previous copy was kept/.test(el.textContent)));
  const selected = h.G.getLiveryId("mercedes"); assert.notEqual(selected, f.old.id);
  // DELETE lives in the editor: open the older copy with ✎, then press DELETE.
  const removeOriginal = () => {
    pane.querySelectorAll(".cs-liv-edit").find(b => b.getAttribute("aria-label").includes("Original")).onclick();
    pane.querySelector(".cs-liv-del").onclick();
  };
  removeOriginal();
  assert.ok(pane.querySelectorAll('[role="status"]').some(el => !el.hidden && /Could not delete/.test(el.textContent)));
  assert.equal(f.open().h.G.getCustomLiveries("mercedes").length, 2);
  // The refusal left the editor open on the older copy: DELETE again retries.
  f.storage.refuse = () => false; pane.querySelector(".cs-liv-del").onclick();
  const g = f.open().h.G; assert.equal(g.getLiveryId("mercedes"), selected);
  assert.deepEqual(Array.from(g.getCustomLiveries("mercedes"), row => row.id), [selected]);
});

test("refusing to move selection off a deleted livery preserves the fitted row after reload", () => {
  const f = paintFixture(), { pane } = f.open();
  f.storage.refuse = key => key === f.fit;
  pane.querySelector(".cs-liv-edit").onclick();
  pane.querySelector(".cs-liv-del").onclick();
  const g = f.open().h.G;
  assert.equal(g.getLiveryId("mercedes"), f.old.id);
  assert.deepEqual(Array.from(g.getCustomLiveries("mercedes"), row => row.id), [f.old.id]);
});

test("fitting an existing paint after a storage refusal keeps the session selection until disk accepts (#14983)", () => {
  const f = paintFixture(), other = { ...f.old, id: "custom_other", name: "Alternate" };
  f.storage.setItem(f.rows, JSON.stringify([f.old, other]));
  const { h, pane } = f.open();
  const row = () => pane.querySelectorAll(".cs-liv").find(b => b.dataset.csLivery === other.id);
  f.storage.refuse = key => key === f.fit; row().onclick();
  assert.equal(h.G.getLiveryId("mercedes"), other.id, "the pick stays fitted for this session");
  assert.equal(f.open().h.G.getLiveryId("mercedes"), f.old.id, "reload still reads what was on disk");
  assert.ok(!pane.querySelectorAll('[role="status"]').some(el => /Could not fit/.test(el.textContent)));
  f.storage.refuse = () => false;
  const retry = f.open();
  retry.pane.querySelectorAll(".cs-liv").find((b) => b.dataset.csLivery === other.id).onclick();
  assert.equal(f.open().h.G.getLiveryId("mercedes"), other.id);
});

test("deleting the disk paint after a session-only pick keeps a valid saved selection", () => {
  for (const stillBlocked of [false, true]) {
    const f = paintFixture(), other = { ...f.old, id: "custom_other", name: "Alternate" };
    f.storage.setItem(f.rows, JSON.stringify([f.old, other]));
    const { h, pane } = f.open();
    f.storage.refuse = key => key === f.fit;
    pane.querySelectorAll(".cs-liv").find(b => b.dataset.csLivery === other.id).onclick();
    assert.equal(h.G.getLiveryId("mercedes"), other.id);
    assert.equal(f.open().h.G.getLiveryId("mercedes"), f.old.id);
    if (!stillBlocked) f.storage.refuse = () => false;
    pane.querySelector(".cs-liv-edit").onclick();
    pane.querySelector(".cs-liv-del").onclick();
    const { G } = f.open().h;
    assert.deepEqual(Array.from(G.getCustomLiveries("mercedes"), r => r.id),
      stillBlocked ? [f.old.id, other.id] : [other.id]);
    assert.equal(G.getLiveryId("mercedes"), stillBlocked ? f.old.id : other.id);
    assert.equal(h.G.getLiveryId("mercedes"), other.id);
  }
});

test("G2: an era ban never erases a fitted part from the career garage; a permanent lock still remaps", () => {
  const stored = { engine: "hybrid_max", ers: "overcharge", fuel: "custom_formula" };
  const h = harness({ career: true, era: "powertrain", stored });
  assert.ok(h.sb.Regulations.isLegal("ers", "overcharge", "open") && !h.sb.Regulations.isLegal("ers", "overcharge", "powertrain"),
    "the fixture really is banned in this era");
  h.ui.buildSetup();
  assert.equal(h.saved.length, 0, "opening the garage under the ban saves nothing");
  assert.deepEqual(JSON.parse(JSON.stringify(h.parts)), stored, "the fitted ids survive the ban");
  assert.equal(h.sb.Parts.legalityKey(), "powertrain", "the installed ruleset is put back exactly");
  // Race-time resolution still applies the ban, so nothing else is needed.
  const r = h.sb.Parts.resolveSetup(h.parts, h.team);
  assert.notEqual(r.options.ers.id, "overcharge", "the race resolves the banned ERS to its fallback");
  // The ban lapses: the part is still there.
  h.sb.Parts.setLegality(null, "");
  h.ui.buildSetup();
  assert.equal(h.parts.ers, "overcharge");
  assert.equal(h.sb.Parts.resolveSetup(h.parts, h.team).options.ers.id, "overcharge");

  // A permanent lock (another manufacturer's exclusive unit) is still remapped, era or not.
  const locked = harness({ career: true, era: "powertrain", stored: { engine: "manu_ferrari" } });
  locked.ui.buildSetup();
  assert.notEqual(locked.parts.engine, "manu_ferrari", "a supplier lock still remaps");
  assert.equal(locked.sb.Parts.legalityKey(), "powertrain");
});

test("G5: the stat bars read Career.teamStats (development), not the base team.stats", () => {
  const h = harness({ career: true, tab: "team", tdev: 6 });
  h.ui.buildSetup();
  const vals = h.dom.byId("cs-stats-inner").querySelectorAll(".cs-stat-val").map((v) => Number(v.textContent));
  const P = h.sb.Parts, mods = P.playerMods({}, h.team, null);
  const want = P.STAT_KEYS.map(({ key }) => Math.round(P.displayStat((h.team.stats[key] + 6) * mods[key])));
  assert.deepEqual([...vals], [...want]);
  const base = harness({ career: true, tab: "team", tdev: 0 });
  base.ui.buildSetup();
  const baseVals = base.dom.byId("cs-stats-inner").querySelectorAll(".cs-stat-val").map((v) => Number(v.textContent));
  assert.notDeepEqual([...vals], [...baseVals], "development moves the bars");
});

test("G5: GarageExperience.compare and statsOf fall back to team.stats outside a career", () => {
  const h = harness({ career: true, tdev: 4 });
  const E = h.sb.GarageExperience, P = h.sb.Parts;
  assert.equal(E.statsOf(h.team).speed, h.team.stats.speed + 4);
  const cat = P.CATALOG.find((c) => c.id === "engine");
  const [a, b] = cat.options.filter((o) => P.isOptionAvailable(o, h.team));
  const dev = E.compare(h.team, {}, cat, a, b, null, 1000).deltas;
  h.sb.Career.teamStats = (t) => t.stats;
  const flat = E.compare(h.team, {}, cat, a, b, null, 1000).deltas;
  assert.equal(dev.length, flat.length);
  h.sb.Career = undefined;
  assert.equal(E.statsOf(h.team), h.team.stats, "no Career at all: the base stats");
});

test("G6: a signature part row carries ONE SIGNATURE badge", () => {
  const h = harness({ tab: "aero" });
  h.ui.buildSetup();
  const rows = h.dom.byId("cs-options").querySelectorAll(".cs-opt");
  const sig = rows.filter((r) => /^sig_/.test(r.dataset.csOpt));
  assert.ok(sig.length, "the aero tab lists signature parts");
  for (const r of sig) {
    const text = (r.querySelector(".cs-opt-tag") || {}).textContent || "";
    assert.equal(text.split(" · ").filter((w) => w === "SIGNATURE").length, 1, `${r.dataset.csOpt}: "${text}"`);
  }
});

test("G7: legends' driver chips drop the placeholder #1 but keep real numbers", () => {
  const h = harness({
    tab: "team",
    tweakTeam: (t) => Object.assign({}, t, { id: "legends", legends: true, drivers: [
      { name: "Michael Schumacher", code: "SCH", num: 1 }, { name: "Ayrton Senna", code: "SEN", num: 12 } ] }),
  });
  h.ui.buildSetup();
  const chips = h.dom.byId("cs-driver").querySelectorAll("button").map((b) => b.textContent);
  assert.deepEqual(chips, ["Michael Schumacher", "#12 Ayrton Senna"]);
  const real = harness({ tab: "team" });
  real.ui.buildSetup();
  const first = real.dom.byId("cs-driver").querySelectorAll("button")[0].textContent;
  assert.match(first, /^#\d+ /, "a real driver's number is always shown");
});

// ── G4 / G5: the wall board, painted by the real GarageScene onto a recording canvas ──
function sceneBoard({ unlimited = false, owned = false, tdev = 0, tweakTeam = (t) => t, tune } = {}) {
  const texts = [];
  const g2d = new Proxy({}, {
    get: (t, k) => {
      if (k === "fillText") return (s) => { texts.push(String(s)); };
      if (k === "measureText") return () => ({ width: 10 });
      if (k === "createLinearGradient" || k === "createRadialGradient") return () => ({ addColorStop() {} });
      if (k in t) return t[k];
      return () => {};
    },
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const document = { createElement: () => ({ width: 0, height: 0, getContext: () => g2d }) };
  const gfx = { createMesh: () => ({}), createTexMesh: () => ({}), freeMesh() {}, freeTexture() {}, createTexture: () => ({}),
    updateTexture() {}, draw() {}, drawDecal() {}, drawGlow() {} };
  const tuneStore = new Map();
  const ctx = {
    console, Math, Object, Array, Number, String, JSON, Float32Array, Uint16Array, Uint32Array, Map, Set, isFinite, parseFloat, parseInt, Date,
    document, LiveryTex: {}, Log: { info() {}, warn() {}, error() {}, debug() {}, enabled: () => false },
    GameStore: { store: { get: (k, f) => tuneStore.has(k) ? tuneStore.get(k) : f,
      set: (k, v) => { if (v === undefined) tuneStore.delete(k); else tuneStore.set(k, v); }, rev: 0 } },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  withI18n(ctx);   // the board prints money (#16317)
  loadUiScale(ctx);   // HudEnv (#7924)
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/data/teams.js", "js/car/parts.js", "js/track/core/geom.js", "js/track/core/pit.js",
                   "js/garage/setup-tune.js",
                   "js/garage/scene-prims.js", "js/garage/scene-equipment.js", "js/garage/scene-live.js", "js/garage/scene-dress.js",
                   "js/garage/experience.js", "js/garage/scene.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const team = tweakTeam(vm.runInContext('Teams.LIST.find(t => t.id === "mercedes")', ctx));
  if (tune) vm.runInContext("SetupTune", ctx).set(team.id, tune);
  const ownedSet = new Set();
  ctx.Career = {
    owned: () => owned, budget: () => 4000, data: () => ({ tdev: { mercedes: tdev } }),
    teamStats: (t) => { if (!tdev) return t.stats; const o = {}; for (const k in t.stats) o[k] = t.stats[k] + tdev; return o; },
  };
  void ownedSet;
  const GarageScene = vm.runInContext("GarageScene", ctx);
  GarageScene.init(gfx);
  const LIV = { c1: [0.1, 0.1, 0.1], c2: [0.1, 0.8, 0.7], accent: [0.1, 0.8, 0.7] };
  const getParts = () => ({});
  const c = { track: { id: "monza" }, weather: "dry", tod: "default", night: false, unlimited };
  GarageScene.prepare(team, LIV, getParts, 0, c);
  return { texts, GarageScene, team, LIV, getParts, c, ctx, tuneStore };
}

test("G4: the wall BUDGET board reads FREE BUILD when the budget is unlimited", () => {
  const free = sceneBoard({ unlimited: true });
  assert.ok(free.texts.includes("FREE BUILD"), "the board says FREE BUILD");
  assert.ok(!free.texts.some((t) => /REMAINING/.test(t)), "and no 'OF n REMAINING' line");
  const capped = sceneBoard({ unlimited: false });
  assert.ok(capped.texts.some((t) => /^OF [\d,]+ REMAINING$/.test(t)), "a capped build still shows the cap");
  assert.ok(!capped.texts.includes("FREE BUILD"));
});

test("G4: toggling FREE BUILD repaints the board (the cache stamp carries the flag)", () => {
  const h = sceneBoard({ unlimited: false });
  assert.equal(h.GarageScene.prepared(h.team, h.LIV, h.getParts, 0, h.c), true);
  assert.equal(h.GarageScene.prepared(h.team, h.LIV, h.getParts, 0, { ...h.c, unlimited: true }), false,
    "the unlimited flag changes the room's key");
});

test("G4: a career board ignores the free-play flag (its cap is the career budget)", () => {
  const h = sceneBoard({ unlimited: true, owned: true });
  assert.ok(!h.texts.includes("FREE BUILD"));
  assert.ok(h.texts.includes("OF 4,000 REMAINING"));
});

test("G5: the wall stat board reads Career.teamStats", () => {
  const dev = sceneBoard({ owned: true, tdev: 6 }), flat = sceneBoard({ owned: true, tdev: 0 });
  const P = vm.runInContext("Parts", dev.ctx), mods = P.playerMods({}, dev.team, null);
  const num = (h) => h.texts.filter((t) => /^\d+$/.test(t)).map(Number);
  assert.ok(num(dev).includes(Math.round(P.displayStat((dev.team.stats.speed + 6) * mods.speed))), "developed speed on the board");
  assert.notDeepEqual([...num(dev)], [...num(flat)]);
});

test("G5: the wall stat board folds SetupTune.mods the same way the DOM bars do", () => {
  const flat = sceneBoard();
  const P = vm.runInContext("Parts", flat.ctx), S = vm.runInContext("SetupTune", flat.ctx);
  const Dress = vm.runInContext("GarageDress", flat.ctx);
  const works = Dress.boardInfo(flat.team, flat.getParts, 0, flat.c);
  S.set(flat.team.id, { arbF: 11, arbR: 1 });   // max front / soft rear → cornering/braking move
  flat.ctx.GameStore.store.rev++;
  Dress.releaseDress();
  const tuned = Dress.boardInfo(flat.team, flat.getParts, 0, flat.c);
  const want = P.playerMods({}, flat.team, S.mods(flat.team.id));
  for (let i = 0; i < P.STAT_KEYS.length; i++) {
    const key = P.STAT_KEYS[i].key, base = flat.team.stats[key] || 75;
    assert.equal(tuned.stats[i].value, Math.round(P.displayStat(base * want[key])),
      `${key}: wall matches Parts.playerMods(..., SetupTune.mods)`);
  }
  assert.notDeepEqual(tuned.stats.map((s) => s.value), works.stats.map((s) => s.value),
    "a mechanical set-up change moves the wall numbers");
});

test("G5: the tuned career panel and wall display the same developed stat figures", () => {
  const tune = { arbF: 11, arbR: 1 };
  const h = harness({ career: true, tab: "team", tdev: 6 });
  h.sb.SetupTune.set(h.team.id, tune);
  h.ui.buildSetup();
  const values = h.dom.byId("cs-stats-inner").querySelectorAll(".cs-stat-val").map((el) => Number(el.textContent));
  assert.deepEqual(values, [96, 60, 71, 80]);

  const wall = sceneBoard({ owned: true, tdev: 6, tune });
  for (const [label, value, delta] of [["SPEED", "96", "-6"], ["ACCEL", "60", "-37"],
    ["CORNERING", "71", "-28"], ["BRAKING", "80", "-16"]]) {
    const index = wall.texts.indexOf(label);
    assert.notEqual(index, -1, label);
    assert.deepEqual(wall.texts.slice(index + 1, index + 3), [value, delta], label);
  }
  const cached = vm.runInContext("GarageDress", wall.ctx);
  const info = cached.boardInfo(wall.team, wall.getParts, 0, wall.c);
  assert.equal(cached.boardInfo(wall.team, () => assert.fail("warm board must not resolve parts twice"), 0, wall.c), info);
});

test("G5: missing stat records and missing fields retain their separate garage defaults", () => {
  for (const { stats, values, deltas } of [
    { stats: undefined, values: [80, 55, 62, 69], deltas: [-5, -30, -23, -16] },
    { stats: { speed: 0, cornering: 80, braking: 90 }, values: [70, 49, 58, 73], deltas: [-5, -26, -22, -17] },
  ]) {
    const tweakTeam = (t) => ({ ...t, stats });
    const h = harness({ tab: "team", tweakTeam });
    h.ui.buildSetup();
    const panel = h.dom.byId("cs-stats-inner").querySelectorAll(".cs-stat-val");
    assert.deepEqual(panel.map((el) => Number(el.textContent)), values);

    const wall = sceneBoard({ tweakTeam });
    const board = vm.runInContext("GarageDress", wall.ctx).boardInfo(wall.team, wall.getParts, 0, wall.c);
    assert.deepEqual(Array.from(board.stats, ({ value }) => value), values);
    assert.deepEqual(Array.from(board.stats, ({ delta }) => delta), deltas);
  }
});

test("G5: part comparison rounds both values before subtracting and omits zero changes", () => {
  const h = harness();
  const E = h.sb.GarageExperience;
  const cat = { id: "engine", label: "Engine" }, current = { id: "old", cost: 0 }, candidate = { id: "new", cost: 0 };
  let before, after;
  h.sb.Parts = { ...h.sb.Parts, getCost: () => 0, playerMods: ({ engine }) => ({
    speed: engine === "new" ? after : before, accel: 1, cornering: 1, braking: 1,
  }) };
  for (const { speed, mods, delta, text } of [
    { speed: undefined, mods: [1, 1.1], delta: 8, text: "SPEED +8 pts" },
    { speed: 0, mods: [1, 1.1], delta: 8, text: "SPEED +8 pts" },
    { speed: 100, mods: [0.9949, 0.9951], delta: 1, text: "SPEED +1 pts" },
    { speed: 100, mods: [0.9951, 1.0051], delta: 0, text: "same displayed performance" },
    { speed: 100, mods: [1, 1.0066], delta: 1, text: "SPEED +1 pts" },
  ]) {
    const team = { ...h.team, stats: speed === undefined ? undefined : { speed } };
    [before, after] = mods;
    const comparison = E.compare(team, { engine: current.id }, cat, current, candidate, null, 1000);
    assert.equal(comparison.deltas[0].value, delta);
    const panel = h.dom.document.createElement("div");
    E.partSummary(panel, team, { engine: current.id }, cat, current, null, 1000, () => {})(candidate);
    assert.equal(panel.querySelector("p").textContent, `vs fitted: 0 cr, ${text} · 1,000 cr remaining`);
  }
});

test("the setup turntable gives the Legends slot its own helmet key and a per-legend mesh key", () => {
  const cam = read("js/garage/setup-camera.js");
  assert.match(cam, /helmetKey: team\.legends && seat \? seat\.code : undefined/, "Car3D.build gets the legend's code");
  assert.match(cam, /\(team\.legends && seat \? ":" \+ seat\.code : ""\)/, "ten legends share num 1: the mesh key carries the code");
});

for (const state of ["race", "menu"]) {
  test(`garage identity is locked only during pit work: ${state}`, () => {
    let picks = 0, edits = 0;
    const h = harness({ tab: "team", menus: { teamSwatch: () => makeDom().document.createElement("span"),
      setTeamPicker: () => { picks++; }, openCustomize: () => { edits++; } } });
    h.G.state = state;
    h.ui.buildSetup();
    const card = h.dom.byId("cs-team-card"), edit = h.dom.byId("cs-customize");
    const driver = h.dom.byId("cs-driver").children[1];
    assert.equal(!!card.disabled, state === "race");
    assert.equal(!!driver.disabled, state === "race");
    assert.equal(!!edit.disabled, state === "race");
    card.onclick(); edit.onclick(); driver.onclick();
    assert.equal(picks, state === "race" ? 0 : 1);
    assert.equal(edits, state === "race" ? 0 : 1);
    assert.equal(h.G.driverIdx, state === "race" ? 0 : 1);
    h.G.state = "menu";
    h.ui.buildSetup();
    assert.equal(!!h.dom.byId("cs-team-card").disabled, false, "return to title unlocks identity");
  });
}


test("career contract still locks team and driver at the title garage", () => {
  let picks = 0;
  const h = harness({ career: true, tab: "team", menus: { teamSwatch: () => makeDom().document.createElement("span"),
    setTeamPicker: () => { picks++; }, openCustomize() {} } });
  h.G.state = "menu";
  h.ui.buildSetup();
  const card = h.dom.byId("cs-team-card"), driver = h.dom.byId("cs-driver").children[1];
  assert.equal(card.disabled, true);
  assert.equal(driver.disabled, true);
  card.onclick(); driver.onclick();
  assert.equal(picks, 0);
  assert.equal(h.G.driverIdx, 0);
});

// These two flows replace focused DOM. Add the two browser semantics the
// minimal fixture deliberately omits: reflected data-* and textContent detach.
function choiceDom(h) {
  const create = h.dom.document.createElement;
  h.dom.document.createElement = (tag) => {
    const e = create(tag);
    e.dataset = new Proxy(e.dataset, { set(data, key, value) { data[key] = String(value); e.setAttribute("data-" + String(key).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()), value); return true; } });
    return e;
  };
  const pane = h.dom.byId("cs-options"); let text = "";
  Object.defineProperty(pane, "textContent", { get: () => text, set(value) {
    text = String(value);
    if (pane.contains(h.dom.document.activeElement)) h.dom.document.activeElement = h.dom.body;
    while (pane.firstChild) pane.removeChild(pane.firstChild);
  } });
  return pane;
}
test("driver confirmation restores focus to the newly selected chip after replacement", () => {
  const h = harness({ tab: "team" }), pane = choiceDom(h); h.ui.buildSetup();
  const old = pane.querySelector('[data-cs-driver="1"]'); old.focus(); old.click();
  const selected = pane.querySelector('[data-cs-driver="1"]');
  assert.notEqual(old, selected, "the choice DOM really was replaced");
  assert.equal(h.dom.document.activeElement, selected); assert.equal(selected.getAttribute("aria-pressed"), "true");
});
test("fitting a livery restores focus by data identity even for an imported id with CSS punctuation", () => {
  const liveries = [{ id: "default", name: "Works", c1: [0,0,0], c2: [1,1,1] }, { id: 'paint"[]#', name: "Imported", c1: [1,0,0], c2: [0,0,1] }];
  const h = harness({ tab: "livery", liveries }), pane = choiceDom(h); h.ui.buildSetup();
  const old = pane.querySelectorAll("[data-cs-livery]").find((e) => e.dataset.csLivery === liveries[1].id); old.focus(); old.click();
  const selected = pane.querySelectorAll("[data-cs-livery]").find((e) => e.dataset.csLivery === liveries[1].id);
  assert.notEqual(old, selected); assert.equal(h.dom.document.activeElement, selected); assert.equal(selected.getAttribute("aria-pressed"), "true");
});

test("a custom card carries ✎ only; DELETE is in the editor and only when editing", () => {
  const f = paintFixture(), { pane } = f.open();
  const card = pane.querySelectorAll(".cs-liv-row").find(r => r.querySelector(".cs-liv-custom"));
  assert.ok(card, "the custom card renders");
  assert.equal(card.querySelectorAll(".cs-liv-edit").length, 1);
  assert.equal(card.querySelectorAll(".cs-liv-del").length, 0, "no delete chip beside ✎ on the card");
  pane.querySelector(".cs-liv-create").onclick();
  assert.equal(pane.querySelector(".cs-liv-del"), null, "a NEW paint job has nothing to delete");
});

// #9199 row 2 pin: the livery draft round trip through the REAL CustomLiveries (save, fit, list, reload,
// re-edit) and the TEAM pane's three menu hooks. Passes before and after the G → deps move.
test("a livery draft round-trips through CustomLiveries: save & fit, reload, re-edit shows the same colours", () => {
  const f = paintFixture(), { pane } = f.open();
  pane.querySelector(".cs-liv-create").onclick();
  const name = pane.querySelector(".cs-liv-ed-name");
  name.value = "Round trip"; name.oninput();
  const field = (k) => pane.querySelectorAll("input").find(el => el.dataset.livField === k);
  field("c1").value = "#abcdef"; field("c1").oninput();
  field("c2").value = "#102030"; field("c2").oninput();
  pane.querySelector(".cs-liv-ed-save").onclick();
  const again = f.open(), g = again.h.G, rows = g.getCustomLiveries("mercedes");
  const saved = rows.find(row => row.name === "Round trip");
  assert.ok(saved, "the draft was saved as a custom row");
  assert.equal(g.getLiveryId("mercedes"), saved.id, "and fitted");
  assert.deepEqual(saved.c1.map(v => Math.round(v * 255)), [0xab, 0xcd, 0xef]);
  assert.deepEqual(saved.c2.map(v => Math.round(v * 255)), [0x10, 0x20, 0x30]);
  again.pane.querySelectorAll(".cs-liv-edit").find(b => b.getAttribute("aria-label").includes("Round trip")).onclick();
  const reopened = (k) => again.pane.querySelectorAll("input").find(el => el.dataset.livField === k).value;
  assert.equal(reopened("c1"), "#abcdef");
  assert.equal(reopened("c2"), "#102030");
});

test("the TEAM pane draws the team swatch and calls the team picker and MY TEAM editor hooks", () => {
  const calls = [];
  const menus = {
    teamSwatch: (t) => { calls.push(["swatch", t.id]); const el = makeDom().document.createElement("span"); el.className = "pin-swatch"; return el; },
    setTeamPicker: (open) => calls.push(["picker", open]),
    openCustomize: () => calls.push(["customize"]),
  };
  const h = harness({ tab: "team", menus });
  h.ui.buildSetup();
  const card = h.dom.byId("cs-team-card");
  assert.ok(card.querySelector(".pin-swatch"), "the swatch hook's node sits in the card");
  card.onclick();
  h.dom.byId("cs-customize").onclick();
  assert.deepEqual(calls, [["swatch", "mercedes"], ["picker", true], ["customize"]]);
});

test("#14019 N7: the career seat chip says YOU with its own lock reason, and the budget is two nowrap spans", () => {
  const h = harness({ career: true, tab: "team" });
  h.G.state = "menu";
  h.ui.buildSetup();
  const chips = h.dom.byId("cs-driver").querySelectorAll("button");
  const seat = h.team.drivers[h.G.driverIdx];
  assert.equal(chips[h.G.driverIdx].textContent, `YOU (car ${seat.num} seat)`);
  assert.ok(!chips[1 - h.G.driverIdx].textContent.startsWith("YOU"), "the team-mate keeps their name");
  for (const b of chips) assert.equal(b.title, "Your seat is fixed by your active career contract");
  assert.equal(h.dom.byId("cs-team-card").title, "Your team is fixed by your active career contract");
  const spans = h.dom.byId("cs-budget").children;
  assert.equal(spans.length, 2, "BALANCE and FITTED are separate spans");
  assert.equal(spans[0].textContent, `BALANCE 9,999 cr`);
  assert.equal(/^FITTED [\d,]+ \/ [\d,]+ cr$/.test(spans[1].textContent), true, spans[1].textContent);
  for (const s of spans) assert.equal(s.style.whiteSpace, "nowrap");
});

test("the sheet shows the picked class's PARTS tab and liveries only where that class races (#14592)", () => {
  let on = true, left = 0;
  const h = harness({ tab: "model", menus: { teamSwatch: () => makeDom().document.createElement("span"), setTeamPicker() {}, openCustomize() {},
    modelChanged() {}, classOn: () => on } });
  const f2 = { getLiveryId: () => "f2_paint", getCustomLiveries: () => [], getLiveries: () => [] };
  const pane = { label: "PARTS", sub: () => "F2", custom: () => false, build() {}, leave() { left++; } };
  const tab = (id) => h.dom.byId("cs-tabs").querySelectorAll('[role="tab"]').find((t) => t.dataset.csCat === id);
  const livery = () => tab("livery").querySelector(".cs-tab-cur").textContent;
  h.dom.byId("carsetup").hidden = false;
  h.ui.setModelPaint(f2, "F2", pane);
  assert.ok(tab("model"), "free play: the F2 PARTS tab");
  assert.equal(livery(), "CUSTOM", "free play: the F2 paint");
  on = false; h.ui.buildSetup();
  assert.equal(tab("model"), undefined, "F1 session: no F2 PARTS tab");
  assert.equal(livery(), "DEFAULT", "F1 session: the F1 paint");
  assert.equal(left, 1, "the open F2 pane was left once");
  h.ui.setModelPaint(f2, "F2", pane);
  assert.equal(tab("model"), undefined, "a pick made there waits for free play");
  on = true; h.ui.buildSetup();
  assert.ok(tab("model"), "free play again: the F2 PARTS tab is back");
  assert.equal(livery(), "CUSTOM");
});

test("#14942 MY TEAM garage DRIVER chips come from Career.gridDrivers and carry the player's number", () => {
  const h = harness({
    career: true, tab: "team", team: "mercedes",
    tweakTeam: (t) => ({ ...t, id: "custom", name: "My Team", short: "YOU",
      drivers: [{ name: "Your Name", code: "YOU", num: 99 }] }),
  });
  h.G.state = "menu";
  h.G.driverIdx = 0;
  h.sb.Career.data = () => ({ money: 9999, tdev: {}, flavour: "myteam", team: "custom",
    driver: { name: "Ada Lovelace", code: "ADA", num: 44 } });
  h.sb.Career.gridDrivers = () => [
    { name: "Ada Lovelace", code: "ADA", num: 44 },
    { name: "Kai Lindqvist", code: "LNQ", num: 34 },
  ];
  h.ui.buildSetup();
  const chips = h.dom.byId("cs-driver").querySelectorAll("button");
  assert.equal(chips.length, 2, "the hired driver gets a chip");
  assert.equal(chips[0].textContent, "YOU (car 44 seat)");
  assert.equal(chips[1].textContent, "#34 Kai Lindqvist");
});

test("SHARE DESIGN CARD encodes the same colours and finish as SAVE & FIT", async () => {
  const f = paintFixture(), { h, pane } = f.open(), { sb } = h;
  Object.assign(sb, { TextEncoder, TextDecoder, URL, btoa, atob, Blob, Uint8Array,
    location: { origin: "https://x.test", pathname: "/", href: "https://x.test/" } });
  for (const file of ["js/car/liveries.js", "js/ui/settings-export.js", "js/ui/share-code.js", "js/share/share-card-data.js"])
    vm.runInContext(src(file), sb, { filename: absSrc(file) });
  let card, text;
  sb.GameResults = { ensureLoaded: async () => true };
  sb.ShareCardChips = { preview(build, name, caption) { card = build(); text = caption(); } };
  sb.Car3D.FINISH_SURFACE.matte = {};
  pane.querySelector(".cs-liv-edit").onclick();
  const colour = pane.querySelectorAll("input").find(i => i.dataset.livField === "c1");
  colour.value = "#3377ff"; colour.oninput(); colour.onchange();
  pane.querySelectorAll("button").find(b => b.dataset.csFinish === "matte").onclick();
  pane.querySelectorAll("button").find(b => b.id === "cs-liv-design-card").onclick();
  await new Promise(setImmediate);
  assert.ok(card, "preview built");
  assert.match(text, /APXL1\.p\./);
  const decoded = sb.ShareCode.decode(card.link);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.team, "mercedes");
  assert.equal(h.G.getLiveryId("mercedes"), f.old.id);
  pane.querySelector(".cs-liv-ed-save").onclick();
  const saved = h.G.getCustomLiveries("mercedes")[0];
  assert.equal(saved.finish, "matte");
  assert.match(decoded.livery.id, /^card_/);
  assert.deepEqual(JSON.parse(JSON.stringify(decoded.livery)), { ...JSON.parse(JSON.stringify(saved)), id: decoded.livery.id });
  // An import replaces by id: the same design keeps its id, a different one gets its own.
  const share = async (hex) => {
    pane.querySelector(".cs-liv-edit").onclick();
    const input = pane.querySelectorAll("input").find(i => i.dataset.livField === "c1");
    input.value = hex; input.oninput(); input.onchange();
    pane.querySelectorAll("button").find(b => b.id === "cs-liv-design-card").onclick();
    await new Promise(setImmediate);
    const id = sb.ShareCode.decode(card.link).livery.id;
    pane.querySelector(".cs-liv-ed-cancel").onclick();
    return id;
  };
  const first = await share("#112233");
  assert.notEqual(await share("#445566"), first);
  assert.equal(await share("#112233"), first);
});

// #16029: labels that misled.
function openEditor() {
  const f = paintFixture(), { h, pane } = f.open();
  h.sb.LiveryTex.contrast = () => 1;
  pane.querySelector(".cs-liv-edit").onclick();
  return { h, pane, buttons: () => pane.querySelectorAll("button"),
    input: (key) => pane.querySelectorAll("input").find((i) => i.dataset.livField === key) };
}

test("#16029 R4: NONE is lit while a colour is inherited, and only the picked swatch is ringed", () => {
  const e = openEditor();
  const none = e.buttons().find((b) => b.getAttribute("aria-label") === "Use inherited colour for HALO");
  const lit = () => [none.classList.contains("active"), none.getAttribute("aria-pressed")];
  none.onclick();
  assert.deepEqual(lit(), [true, "true"]);
  const halo = e.input("halo"); halo.value = "#3377ff"; halo.oninput();
  assert.deepEqual(lit(), [false, "false"], "a drag tick puts it out");
  none.onclick();
  // Swatches that are already on offer: picking one keeps the strip, so the ring only moves.
  const chips = e.buttons().filter((b) => / for HALO$/.test(b.getAttribute("aria-label") || "") && b.dataset.csColour);
  const ringed = () => chips.filter((b) => b.style.boxShadow).map((b) => b.dataset.csColour);
  assert.ok(chips.length > 1);
  assert.deepEqual(ringed(), []);
  chips[1].onclick();
  assert.deepEqual([ringed(), lit()], [[chips[1].dataset.csColour], [false, "false"]]);
  chips[0].onclick();
  assert.deepEqual(ringed(), [chips[0].dataset.csColour]);
  none.onclick();
  assert.deepEqual([ringed(), lit()], [[], [true, "true"]]);
});

test("#16029 R8 / R9: the notes name controls that exist", () => {
  const e = openEditor();
  const row = e.input("helmetAccent").parentNode;
  assert.equal(row.title, "Needs a HELMET style other than TEAM or SOLID");
  const notes = () => e.pane.querySelectorAll(".cs-opt-desc").map((n) => n.textContent).filter((t) => /^Hard to see/.test(t));
  const logo = e.input("logo"); logo.value = "#112233"; logo.oninput(); logo.onchange();
  assert.deepEqual(notes(), ["Hard to see on ENGINE COVER: TEAM LOGO. Painted as picked. Add an OUTLINE to make it stand out."]);
});

test("#16029 R6: no lower-case id with two words in it prints as one word", () => {
  const h = harness();
  const label = h.sb.GarageLiveryDesignEditor.label;
  for (const [id, text] of [["goldplate", "Gold plate"], ["midnightpurple", "Midnight purple"], ["jpsgold", "JPS gold"],
    ["saddleWrap", "Saddle wrap"], ["spineOnly", "Spine only"], ["highnose", "High nose"], ["sharkfin", "Shark fin"], ["satin", "satin"]]) assert.equal(label(id), text);
});

test("#16029 R11: the rail drops a whole works name and nothing else", () => {
  const sub = (team, cat, id) => {
    const h = harness({ team, stored: { [cat]: id } });
    h.ui.buildSetup();
    return h.dom.byId("cs-tab-" + cat).querySelector(".cs-tab-cur").textContent;
  };
  assert.equal(sub("redbull", "suspension", "sig_redbull_pullrod"), "Pullrod");
  assert.equal(sub("redbull", "brakes", "sig_redbull_brakes"), "Brake Pack");
  assert.equal(sub("mercedes", "engine", "sig_mercedes_zero"), "Downwash PU");
  assert.equal(sub("mclaren", "aero", "sig_mclaren_flex"), "Papaya Flex Wing");
  assert.equal(sub("alpine", "aero", "sig_alpine_wing"), "Aero Kit");
});

test("#16029 R12: percentage chips say they are against the stock part", () => {
  const h = harness({ tab: "engine" });
  h.ui.buildSetup();
  const chips = (id) => h.dom.byId("cs-options").querySelectorAll("button").find((b) => b.dataset.csOpt === id)
    .querySelectorAll(".cs-delta").map((c) => c.textContent);
  assert.deepEqual(chips("lean_burn"), ["▲ACCEL +5%", "▲BRAKE +2%", "vs stock"]);
});

test("#16317: Garage money follows the game's language, not the device's", () => {
  const money = (h) => { const { sb } = h; vm.runInContext('(0).constructor.prototype.toLocaleString = function (l, o) { return new Intl.NumberFormat(l || "de", o).format(this.valueOf()); };', sb); h.ui.buildSetup(); return h.dom.byId("cs-budget"); };
  const career = money(harness({ career: true, tab: "team" })).children.map((s) => s.textContent);
  assert.equal(career[0], "BALANCE 9,999 cr");
  assert.equal(career[1].split(" / ")[1], "4,000 cr");
  const h = harness({ tab: "team" }), cap = h.sb.Parts.freeBudget(h.team);
  assert.ok(cap >= 1000, "free play shows a four-figure cap");
  assert.equal(money(h).textContent.split(" / ")[1], `${cap.toLocaleString("en")} cr remaining`);
  const E = vm.runInContext("GarageExperience", h.sb), cat = h.sb.Parts.CATALOG[0], [fitted, other] = cat.options;
  const panel = h.dom.document.createElement("div"), left = cap - h.sb.Parts.getCost({ [cat.id]: other.id }, h.team);
  E.partSummary(panel, h.team, { [cat.id]: fitted.id }, cat, fitted, null, cap, () => {})(other);
  assert.ok(left >= 1000);
  assert.equal(panel.querySelector("p").textContent.split(" · ").at(-1), `${left.toLocaleString("en")} cr remaining`);
});

test("#16339: the garage tabs take all four arrows, wrap, jump on Home/End and keep the key to themselves", () => {
  const h = harness({ tab: "engine" });
  h.ui.buildSetup();
  const tabs = () => h.dom.byId("cs-tabs").querySelectorAll('[role="tab"]');
  const ids = tabs().map((t) => t.dataset.csCat), n = ids.length;
  assert.ok(n >= 3);
  const on = () => tabs().findIndex((t) => t.getAttribute("aria-selected") === "true");
  for (const i of [0, 1, n - 1]) {
    const next = (i + 1) % n, prev = (i - 1 + n) % n;
    for (const [key, to] of [["ArrowRight", next], ["ArrowDown", next], ["ArrowLeft", prev], ["ArrowUp", prev], ["Home", 0], ["End", n - 1], ["Enter", null]]) {
      const seen = [];
      tabs()[i].onclick();
      tabs()[i].onkeydown({ key, preventDefault: () => seen.push("prevent"), stopPropagation: () => seen.push("stop") });
      assert.equal(ids[on()], ids[to === null ? i : to], `${key} on ${ids[i]}`);
      assert.deepEqual(seen, to === null ? [] : ["prevent", "stop"], `${key} on ${ids[i]}`);
    }
  }
  // Alt/Ctrl/Meta+Arrow stays the browser's (Alt+Left is Back).
  tabs()[0].onclick();
  tabs()[0].onkeydown({ key: "ArrowLeft", altKey: true, preventDefault: () => assert.fail("swallowed Alt+Left"), stopPropagation() {} });
  assert.equal(ids[on()], ids[0]);
});

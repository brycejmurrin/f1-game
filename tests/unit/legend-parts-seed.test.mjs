/* legend-parts-seed.test.mjs — the PERIOD CAR has to reach the garage SHEET.
 *
 * A team's `factory` build renders an AI car, so a legend duel RIVAL already
 * arrived in the right machine. The player's own seat reads `parts.legends`
 * instead, and an empty sheet resolves to Parts DEFAULTS — so picking Fangio
 * in the garage handed you a 2026 chassis in Silver Arrow paint while
 * duelling him produced the 1954 car.
 *
 * Twelve legends share ONE `legends` id, so there is one sheet between them
 * and the write policy is the whole behaviour: seed an empty sheet, reseed on
 * a real switch, and never touch it on a boot or a re-sync of the same seat —
 * or a reload would wipe a build the player spent credits on.
 *
 * custom-team.js is loaded whole with stub hooks: create() only closes over
 * them, so syncLegendsTeam is callable without any DOM.
 *
 * Run: node --test tests/unit/legend-parts-seed.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createRequire } from "node:module";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { loadParts } from "../../tools/car/parts-sweep.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { makeStorage } from "../helpers/storage-faults.mjs";
const { loadJs } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

const P = loadParts();

function boot(sel = { teamIdx: 0, driverIdx: 0 }, over = {}) {
  const ctx = vm.createContext({ console, Object, Math, Array, String, Number, JSON, setTimeout: () => 1, clearTimeout() {},
    document: { querySelectorAll: () => [] } });
  ctx.globalThis = ctx;
  for (const f of ["js/core/mat4.js", "js/data/legends.js", "js/career/custom-team.js"]) {
    vm.runInContext(readFileSync(new URL(`../../${f}`, import.meta.url), "utf8"), ctx, { filename: absSrc(f) });
  }
  seedSaveMigrate(ctx);   // LIMITS.LOGO_CHARS_MAX (#16307)
  const Legends = vm.runInContext("Legends", ctx);
  const CustomTeam = vm.runInContext("CustomTeam", ctx);
  const saved = {};
  const store = {
    get: (k, d) => (k in saved ? saved[k] : d),
    getStored: (k) => (Object.hasOwn(saved, k) ? saved[k] : undefined),
    set: (k, v) => { saved[k] = v; },
  };
  const Teams = { LIST: [{ id: "mclaren" }], sanitizeCustom: (t) => t };
  const invalidated = [];
  const ct = CustomTeam.create({
    $: () => null, store, Teams, DEFAULT_CUSTOM: { id: "custom" },
    invalidateDecalTextures: (id) => invalidated.push(id), invalidateCustomMeshCaches() {}, spMeshBust() {},
    getSoundOn: () => false, GameAudio: { uiTick() {} },
    getEls: () => ({}), getTeamIdx: () => sel.teamIdx, setTeamIdx() {},
    getDriverIdx: () => sel.driverIdx, setDriverIdx() {}, buildSelect() {}, buildSetup() {},
    isCarsetupVisible: () => false, hexToRgb: () => [0, 0, 0], rgbToHex: () => "#000",
    clamp: (v) => v,
    getLivDraftOverride: () => null, setLivDraftOverride() {},
    ...over,
  });
  return { ct, Legends, store, saved, Teams, invalidated, ctx };
}

test("an empty sheet is seeded with the picked legend's period car", () => {
  const { ct, Legends, store } = boot();
  const fallback = { engine: "fallback" };
  assert.equal(store.get("parts.legends", fallback), fallback, "get can supply a fallback");
  assert.equal(store.getStored("parts.legends"), undefined, "a fallback is not a stored player sheet");
  ct.syncLegendsTeam(2);                       // roster index 2 — Fangio
  const want = Legends.parts(Legends.LIST[2].id);
  assert.deepEqual(store.get("parts.legends", null), want);
  // …and it really is the 1954 car, not Parts DEFAULTS.
  assert.equal(want.suspension, "torsion_bar");
  assert.equal(want.aero, "minimal");
});

test("switching legend reseeds — you asked for his car, not the last one's", () => {
  const { ct, Legends, store } = boot();
  ct.syncLegendsTeam(2);                       // Fangio
  ct.syncLegendsTeam(1);                       // Senna
  assert.deepEqual(store.get("parts.legends", null), Legends.parts(Legends.LIST[1].id));
  assert.notDeepEqual(Legends.parts(Legends.LIST[1].id), Legends.parts(Legends.LIST[2].id),
    "the two must differ, or this test proves nothing");
});

test("a re-sync of the SAME seat leaves the player's build alone", () => {
  const { ct, store } = boot();
  ct.syncLegendsTeam(0);
  const mine = Object.assign({}, store.get("parts.legends", {}), { brakes: "carbon" });
  store.set("parts.legends", mine);
  ct.syncLegendsTeam(0);                       // same legend again
  assert.equal(store.get("parts.legends", {}).brakes, "carbon", "a re-sync must not wipe a paid-for fit");
});

test("boot does not overwrite a sheet saved in an earlier session", () => {
  const { ct, store } = boot();
  // A sheet already on disk, and no legends entry in Teams.LIST yet — which is
  // exactly the boot path, where `prev` is null.
  store.set("parts.legends", { engine: "race", brakes: "carbon" });
  ct.syncLegendsTeam(0);
  assert.deepEqual(store.get("parts.legends", null), { engine: "race", brakes: "carbon" });
});

test("every legend's seeded sheet fits the garage budget", () => {
  const { ct, Legends, store } = boot();
  for (let i = 0; i < Legends.LIST.length; i++) {
    ct.syncLegendsTeam(i);
    const sheet = store.get("parts.legends", null);
    assert.ok(sheet, `${Legends.LIST[i].id}: a sheet must be written`);
    assert.deepEqual(sheet, Legends.parts(Legends.LIST[i].id));
    // …and the budget the title claims: the real Parts.getCost of that sheet.
    const team = Legends.team(Legends.LIST[i].id);
    const cost = P.Parts.getCost(sheet, team);
    assert.ok(Number.isFinite(cost) && cost <= P.Parts.BUDGET, `${Legends.LIST[i].id}: sheet costs ${cost} > budget ${P.Parts.BUDGET}`);
  }
});

test("boot rebuilds the SAVED legend, not legend 0: no Fangio sheet in Schumacher's paint", () => {
  // The saved selection is Legends (the slot about to be appended after the one
  // real team here: index 1) and driver 2, Fangio. syncCustomTeam calls
  // syncLegendsTeam() with no seat, before the entry exists.
  const { ct, Legends, Teams } = boot({ teamIdx: 1, driverIdx: 2 });
  ct.syncLegendsTeam();
  const entry = Teams.LIST.find((t) => t.id === "legends");
  assert.equal(entry.legend, "fangio", "the saved legend comes back");
  assert.deepEqual(entry.color, Legends.byId("fangio").livery.c1, "in his own paint");
  assert.equal(entry.crest, "mercedes");
  // Legends not the saved team: a first boot builds legend 0, as before.
  const other = boot({ teamIdx: 0, driverIdx: 2 });
  other.ct.syncLegendsTeam();
  assert.equal(other.Teams.LIST.find((t) => t.id === "legends").legend, Legends.LIST[0].id);
});

test("G1: syncing MY TEAM while MY TEAM is selected keeps the picked legend and its tuned build", () => {
  // Boot with Legends selected (it lands after custom: index 2), pick Senna and
  // tune the sheet; then the player selects MY TEAM and saves it (or another tab
  // writes customTeam) -> syncCustomTeam(). Mid-sync MY TEAM's old index equalled
  // the Legends slot, so legendSeat() read MY TEAM's driver seat (0) and flipped
  // the pick to Schumacher, replacing the build with the period car.
  const sel = { teamIdx: 2, driverIdx: 0 };
  const { ct, Legends, Teams, store } = boot(sel);
  ct.syncCustomTeam();                                   // boot: [mclaren, custom, legends]
  const idx = (id) => Teams.LIST.findIndex((t) => t.id === id);
  assert.equal(idx("legends"), 2);
  ct.syncLegendsTeam(1);                                 // Senna
  store.set("parts.legends", Object.assign({}, store.get("parts.legends", {}), { engine: "sprint" }));
  sel.teamIdx = idx("custom"); sel.driverIdx = 0;        // MY TEAM selected, seat 0
  ct.syncCustomTeam();
  assert.equal(Teams.LIST[idx("legends")].legend, Legends.LIST[1].id, "the legend pick survives the sync");
  assert.equal(store.get("parts.legends", {}).engine, "sprint", "and so does its tuned build");
  ct.syncCustomTeam();                                   // a second sync is still a no-op
  assert.equal(Teams.LIST[idx("legends")].legend, Legends.LIST[1].id);
  assert.equal(Teams.LIST.filter((t) => t.id === "custom").length, 1);
  assert.equal(Teams.LIST.filter((t) => t.id === "legends").length, 1);
});

test("G1: with LEGENDS selected the picker's seat still wins through a MY TEAM sync", () => {
  const sel = { teamIdx: 2, driverIdx: 0 };
  const { ct, Legends, Teams } = boot(sel);
  ct.syncCustomTeam();
  sel.driverIdx = 3;                                     // the driver picker moved the legend
  ct.syncCustomTeam();
  const t = Teams.LIST.find((x) => x.id === "legends");
  assert.equal(t.legend, Legends.LIST[3].id);
});

function fakeDialog() {
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) {
      const cls = new Set();
      els.set(id, {
        value: "#112233", textContent: "", style: {}, listeners: {},
        classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
        addEventListener(t, f) { this.listeners[t] = f; },
      });
    }
    return els.get(id);
  };
  return { el, els };
}

test("MY TEAM preview invalidates the decal atlas as the livery changes, not only on SAVE", () => {
  const d = fakeDialog();
  let draft = null;
  const { ct, invalidated } = boot({ teamIdx: 0, driverIdx: 0 }, {
    $: d.el, hexToRgb: (h) => h, rgbToHex: (a) => a,
    DEFAULT_CUSTOM: { id: "custom", name: "My Team", short: "YOU", color: "#111111", color2: "#222222",
      drivers: [{ name: "N", code: "YOU", num: 7 }], livery: {} },
    getEls: () => ({ customize: {} }), setLivDraftOverride: (v) => { draft = v; },
  });
  ct.openCustomize();
  assert.ok(draft, "the draft override is live");
  const n0 = invalidated.filter((x) => x === "custom").length;
  assert.ok(n0 >= 1, "opening the dialog drops the atlas for the draft");
  ct.init();                                            // wireDialog + (inert here) store/LiveryTex hooks
  // LOGO TINT row: a colour is chosen -> the draft's livery changes -> atlas dropped.
  const tint = d.el("cz-logo");
  tint.value = "#ff0000";
  tint.listeners.input(); tint.listeners.change();   // input debounces the 3D half; change flushes it
  assert.equal(draft.liv.logo, "#ff0000");
  assert.ok(invalidated.filter((x) => x === "custom").length > n0, "LOGO TINT change invalidates the atlas");
  // An identical event (a drag repeating the same value) does not thrash the atlas.
  const n1 = invalidated.filter((x) => x === "custom").length;
  tint.listeners.input(); tint.listeners.change();   // input debounces the 3D half; change flushes it
  assert.equal(invalidated.filter((x) => x === "custom").length, n1, "an unchanged preview is deduped");
  // CANCEL drops the draft atlas so the saved look comes back.
  d.el("cz-cancel").onclick();
  assert.ok(invalidated.filter((x) => x === "custom").length > n1, "closing the preview restores the saved atlas");
});

test("MY TEAM preview busts the mesh only for a changed draft, and debounces the 3D half (#3108)", () => {
  const d = fakeDialog();
  let busts = 0;
  const { ct, ctx } = boot({ teamIdx: 0, driverIdx: 0 }, {
    $: d.el, hexToRgb: (h) => h, rgbToHex: (a) => a,
    DEFAULT_CUSTOM: { id: "custom", name: "My Team", short: "YOU", color: "#111111", color2: "#222222",
      drivers: [{ name: "N", code: "YOU", num: 7 }], livery: {} },
    getEls: () => ({ customize: {} }), spMeshBust: () => { busts++; },
  });
  const timers = [];
  ctx.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  ctx.clearTimeout = (id) => { if (timers[id - 1]) timers[id - 1].fn = null; };
  const flush = () => { for (const t of timers.splice(0)) if (t.fn) t.fn(); };
  ct.openCustomize();                                   // flushes synchronously
  ct.init();                                            // wireDialog
  const b0 = busts;
  assert.ok(b0 >= 1, "opening the dialog paints the draft once");
  // Typing in NAME never reaches the mesh: no timer-driven bust.
  for (let i = 0; i < 10; i++) d.el("cz-name").listeners.input();
  flush();
  assert.equal(busts, b0, "10 NAME keystrokes bust the mesh 0 times");
  // A colour drag: every tick schedules the 3D half (<= 150 ms), only the last one runs.
  for (let i = 0; i < 10; i++) { d.el("cz-color").value = "#1000" + (10 + i); d.el("cz-color").listeners.input(); }
  assert.equal(busts, b0, "nothing busts while the drag is still debouncing");
  assert.ok(timers.filter((t) => t.fn).every((t) => t.ms <= 150), "the debounce is at most 150 ms");
  flush();
  assert.equal(busts, b0 + 1, "10 colour ticks bust the mesh once");
  // `change` flushes immediately.
  d.el("cz-color").value = "#202020"; d.el("cz-color").listeners.input(); d.el("cz-color").listeners.change();
  assert.equal(busts, b0 + 2, "change applies the draft without waiting for the timer");
});

// D2 — the FRESH-INSTALL case. js/data/garage-defaults.js ships `parts.legends`
// (a wing-68 build) and GameStore.get answers from it on a miss, so on a first
// boot the sheet is never "empty": seedLegendParts saw a non-empty sheet, left it,
// and the default seat 0 (Schumacher) raced in somebody else's car. Since PR
// #1289 seedLegendParts reads the RAW key (a miss is a miss); strict from here.
test("a fresh install's Legends seat 0 builds the period car, not the shipped sheet", () => {
  const disk = new Map();
  const localStorage = makeStorage(disk);
  const ctx = vm.createContext({ console, Object, Math, Array, String, Number, JSON, Date, Map, Set, Error, localStorage,
    document: { querySelector: () => null } });
  ctx.window = ctx; ctx.globalThis = ctx;
  seedSaveMigrate(ctx);
  ctx.Log = { info() {}, warn() {}, error() {}, debug() {} };
  const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
  vm.runInContext(read("js/data/garage-defaults.js") + "\n;globalThis.GarageDefaults = GarageDefaults;", ctx, { filename: absSrc("js/data/garage-defaults.js") });
  vm.runInContext(read("js/core/store.js") + "\n;globalThis.GameStore = GameStore;", ctx, { filename: absSrc("js/core/store.js") });
  for (const f of ["js/core/mat4.js", "js/data/legends.js", "js/career/custom-team.js"])
    vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const { store } = vm.runInContext("GameStore", ctx);
  const Legends = vm.runInContext("Legends", ctx), CustomTeam = vm.runInContext("CustomTeam", ctx);
  assert.ok(store.get("parts.legends", null), "precondition: the shipped sheet answers on a miss");
  assert.equal(localStorage.getItem("apex26.parts.legends"), null, "precondition: nothing is stored");
  const Teams = { LIST: [{ id: "mclaren" }] };
  const ct = CustomTeam.create({
    $: () => null, store, Teams, DEFAULT_CUSTOM: { id: "custom" },
    invalidateDecalTextures() {}, invalidateCustomMeshCaches() {}, spMeshBust() {},
    getSoundOn: () => false, GameAudio: { uiTick() {} }, getEls: () => ({}),
    getTeamIdx: () => 0, setTeamIdx() {}, getDriverIdx: () => 0, setDriverIdx() {}, buildSelect() {}, buildSetup() {},
    isCarsetupVisible: () => false, hexToRgb: () => [0, 0, 0], rgbToHex: () => "#000",
    clamp: (v) => v, getLivDraftOverride: () => null, setLivDraftOverride() {},
  });
  ct.syncLegendsTeam(0);                       // Legends seat 0 on a fresh store
  assert.deepEqual(JSON.parse(JSON.stringify(store.get("parts.legends", null))), JSON.parse(JSON.stringify(Legends.parts("schumacher"))));
});

test("logo uploads cannot outlive CLEAR, a newer upload or foreign replacement", () => {
  const nodes = new Map();
  const $ = (id) => { if (!nodes.has(id)) nodes.set(id, { addEventListener(type, fn) { this[type] = fn; }, classList: { remove() {}, add() {} } }); return nodes.get(id); };
  const customize = { hidden: false }, b = boot(undefined, { $, getEls: () => ({ customize }) });
  const readers = [], images = []; let foreign;
  b.ctx.document.createElement = () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => "logo:" + images.at(-1).src });
  b.ctx.FileReader = class { constructor() { readers.push(this); } readAsDataURL(file) { this.result = file.name; } };
  b.ctx.Image = class { constructor() { images.push(this); this.width = this.height = 20; } };
  b.store.subscribe = (fn) => { foreign = fn; }; b.ct.init();
  const upload = (name) => { const input = $("cz-logofile"); input.files = [{ name }]; input.change({ target: input }); return readers.at(-1); };
  const first = upload("A"); $("cz-logo-clear").onclick(); first.onload();
  assert.equal(images.length, 0); assert.equal("customLogo" in b.saved, false, "nothing is written before SAVE");
  customize.hidden = true;   // SAVE closed the dialog while these decode: they belong to that save
  const second = upload("B"); second.onload(); const imageB = images.at(-1);
  const third = upload("C"); third.onload(); const imageC = images.at(-1); imageC.onload(); imageB.onload();
  assert.equal(b.saved.customLogo, "logo:C");
  const fourth = upload("D"); fourth.onload(); const imageD = images.at(-1);
  b.saved.customLogo = "foreign"; foreign({ foreign: true, key: "customLogo" }); imageD.onload();
  assert.equal(b.saved.customLogo, "foreign");
});

// #16307. The fake PNG's length follows the canvas area, so only a real shrink can pass the cap.
function logoBoot(stored, bytesPerPx, floor = 0) {
  const nodes = new Map(), images = [], sizes = [], said = [];
  const $ = (id) => { if (!nodes.has(id)) nodes.set(id, { addEventListener(type, fn) { this[type] = fn; }, classList: { remove() {}, add() {} } }); return nodes.get(id); };
  const b = boot(undefined, { $, announce: (m) => said.push(m) });
  if (stored) b.saved.customLogo = stored;
  b.ctx.document.createElement = () => ({ getContext: () => ({ drawImage() {} }), toDataURL(type) {
    assert.equal(type, "image/png"); sizes.push([this.width, this.height]);
    return "data:image/png;base64," + "A".repeat(floor + Math.round(this.width * this.height * bytesPerPx)); } });
  b.ctx.FileReader = class { readAsDataURL(file) { this.result = file.name; this.onload(); } };
  b.ctx.Image = class { constructor() { images.push(this); this.width = 800; this.height = 400; } };
  b.ct.init();
  const upload = (width, height) => { const input = $("cz-logofile"); input.files = [{ name: "x" }]; input.change({ target: input }); const i = images.at(-1); Object.assign(i, { width, height }); i.onload(); };
  const cap = vm.runInContext("SaveMigrate.LIMITS.LOGO_CHARS_MAX", b.ctx);
  return { ...b, images, sizes, said, upload, cap };
}
// The garage file's own check: what an exported or imported logo must pass.
const garageAccepts = (b, url) => {
  const loaded = vm.runInContext('typeof SettingsExport !== "undefined"', b.ctx);
  if (!loaded) loadJs(b.ctx, "js/ui/settings-export.js");
  return vm.runInContext("SettingsExport", b.ctx).garageValue("customLogo", url) === url;
};
const identityAccepts = (b, url) => {
  loadJs(b.ctx, "js/career/team-identity.js");
  return vm.runInContext("CareerTeamIdentity", b.ctx).value("customLogo", url) === url;
};

test("#16307: a noisy logo is redrawn smaller until My Team career accepts it", () => {
  const b = logoBoot(null, 786000 / (384 * 384));
  b.upload(2000, 2000);
  assert.deepEqual(b.sizes[0], [384, 384], "starts at the full size");
  assert.ok(b.sizes.length > 1 && b.sizes.length < 6, String(b.sizes));
  assert.ok(b.saved.customLogo.length <= 400000, String(b.saved.customLogo.length));
  assert.ok(identityAccepts(b, b.saved.customLogo));
  assert.ok(garageAccepts(b, b.saved.customLogo), "the garage import takes it too");
  assert.equal(garageAccepts(b, "data:image/png;base64," + "A".repeat(400000)), false, "and still refuses one over the cap");
  b.sizes.length = 0; b.upload(800, 400);
  assert.deepEqual(b.sizes, [[384, 192]], "a logo that fits is encoded once, aspect kept");
});

test("#16307: a logo that can never fit is refused, and the loop ends", () => {
  const b = logoBoot(null, 1, 500000);
  b.upload(384, 384);
  assert.equal(b.saved.customLogo, undefined);
  assert.deepEqual(b.said, ["LOGO TOO LARGE"]);
  assert.deepEqual(b.sizes.at(-1), [1, 1]);
});

test("#16307: an oversize logo already stored is refitted once at boot; a fitting one is left alone", () => {
  const big = "data:image/png;base64," + "A".repeat(440000), b = logoBoot(big, 786000 / (384 * 384));
  assert.equal(b.images.length, 1); assert.equal(b.images[0].src, big);
  b.images[0].onload();
  assert.ok(b.saved.customLogo.length <= 400000); assert.ok(identityAccepts(b, b.saved.customLogo));
  const late = logoBoot(big, 5); late.saved.customLogo = "data:image/png;base64,NEW"; late.images[0].onload();
  assert.equal(late.saved.customLogo, "data:image/png;base64,NEW", "a newer upload wins");
  const never = logoBoot(big, 1, 500000); never.images[0].onload();
  assert.equal(never.saved.customLogo, big, "never deleted");
  assert.equal(logoBoot("data:image/png;base64,AAAA", 1).images.length, 0);
});

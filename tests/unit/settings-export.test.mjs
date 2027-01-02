// settings-export.test.mjs — the SETTINGS FILE (js/ui/settings-export.js).
//
// The file exists to be handed to whoever tunes the defaults, so three things
// must hold: a fresh store exports NO changes; every changed key carries the
// default it replaced and the source that owns it; and nothing outside the
// allowlist ever leaks — the store is poisoned with garage, save and account
// keys and the file must not mention one of them. The allowlist's literal
// defaults are cross-checked against the source files that read them.
import { careerSlots } from "../helpers/career-slots.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { readDefaults } from "../../tools/gen/settings-defaults.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { readProfile } from "../../tools/lib/bryce-phone.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { seedSaveMigrate, seedSaveFile } from "../helpers/seed-save-migrate.mjs";
import { seedHash32 } from "../helpers/seed-hash32.mjs";
import { loadParts } from "../../tools/car/parts-sweep.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { ROOT, read } from "../helpers/root.mjs";


function boot(opts = {}) {
  const disk = new Map(Object.entries(opts.disk || {}));
  const full = (k) => (k.startsWith("apex26.") ? k : "apex26." + k);
  const store = {
    get(k, d) { const v = disk.get("apex26." + k); return v === undefined ? d : JSON.parse(v); },
    set(k, v) { if (v === undefined) disk.delete("apex26." + k); else disk.set("apex26." + k, JSON.stringify(v)); },   // undefined removes, as the real store does
    raw(k) { const v = disk.get(full(k)); return v === undefined ? null : v; },
    rawSet(k, v) { disk.set(full(k), String(v)); return true; },
    rawDel(k) { disk.delete(full(k)); return true; },
  };
  if (opts.store) Object.assign(store, opts.store);
  const sb = {
    Math, Object, Array, Number, JSON, Map, Set, Date, String, Blob,
    setTimeout: () => 0, clearTimeout() {},
    Log: { info() {}, warn() {}, debug() {}, error() {}, enabled: () => false },
    GameStore: { store },
    GameAudio: { tuneDefaults: () => ({ gain: 1, bass: 0.5, air: 0.2 }), layerDefaults: () => ({ wind: true, turbo: true }) },
    GfxQuality: { defaultId: (m) => (m ? "medium" : "high"), isIPhone: () => false },   // the real surface scale.js defaultResMode reads (#7924 m3)
    Input: { keysAreDefault: () => opts.keysDefault !== false, padsAreDefault: () => true },
    navigator: { userAgent: "test" },
    // The garage half is the one place anything enumerates the namespace, so
    // the harness gives it a REAL-shaped localStorage over the same disk.
    localStorage: {
      get length() { return disk.size; },
      key(i) { return Array.from(disk.keys())[i]; },
      getItem(k) { const v = disk.get(k); return v === undefined ? null : v; },
      setItem(k, v) { if (opts.denyWrites) throw Object.assign(new Error("quota refused"), { name: "QuotaExceededError" }); disk.set(k, v); },
      removeItem(k) { if (opts.denyWrites) throw Object.assign(new Error("storage refused"), { name: "SecurityError" }); disk.delete(k); },
    },
  };
  if (opts.globals) Object.assign(sb, opts.globals);
  sb.window = sb;
  const ctx = ensureM4(vm.createContext(sb));
  seedSaveMigrate(ctx);   // eager in the page
  if (opts.realStore) {
    vm.runInContext(read("js/core/store.js"), ctx, { filename: absSrc("js/core/store.js") });
    sb.GameStore = vm.runInContext("GameStore", ctx);
  }
  // In the page js/data/teams.js loads long before this file; opt in where a
  // test is about what Teams.sanitizeCustom does to an imported team.
  if (opts.teams) vm.runInContext(read("js/data/teams.js"), ctx, { filename: absSrc("js/data/teams.js") });
  // Career collect/apply run migrateCareer. Teams is a HARD_EDGES dep of
  // SaveMigrate.remapPoints — load both only when a test exercises the career
  // file, so garage round-trips keep their pre-Teams verbatim customTeam shape.
  if (opts.career || opts.careerLazy) { ctx.Career = careerSlots; ctx.SeasonCal = { writeConflict: () => false }; }
  if (opts.career) {
    if (!opts.teams) vm.runInContext(read("js/data/teams.js"), ctx, { filename: absSrc("js/data/teams.js") });
    vm.runInContext(`GameStore.migrateCareer = SaveMigrate.migrateCareer; GameStore.CAREER_V = SaveMigrate.CAREER_V;`, ctx);
    vm.runInContext(read("js/career/career-backup-merge.js"), ctx, { filename: absSrc("js/career/career-backup-merge.js") });
    vm.runInContext(read("js/career/career-backup.js"), ctx, { filename: absSrc("js/career/career-backup.js") });
  }
  // LAZY_CAREER_UI (#4748): CareerBackup is absent until CareerUI.ensureBackup injects it.
  if (opts.careerLazy) {
    vm.runInContext(read("js/data/teams.js"), ctx, { filename: absSrc("js/data/teams.js") });
    vm.runInContext(`GameStore.migrateCareer = SaveMigrate.migrateCareer; GameStore.CAREER_V = SaveMigrate.CAREER_V;`, ctx);
    sb.ensureBackupCalls = 0;
    // The inject lands a macrotask later, the way a <script> does.
    sb.CareerUI = { ensureBackup() {
      sb.ensureBackupCalls++;
      return new Promise((resolve) => setImmediate(() => {
        if (vm.runInContext("typeof CareerBackup", ctx) === "undefined") {
          vm.runInContext(read("js/career/career-backup-merge.js"), ctx, { filename: absSrc("js/career/career-backup-merge.js") });
          vm.runInContext(read("js/career/career-backup.js"), ctx, { filename: absSrc("js/career/career-backup.js") });
          // Node vm quirk (#7923 m8): once the body's shared `dep.CareerBackup` read is optimized (hot from earlier
          // tests), a script-scope `const` declared LATER in a vm context stays unseen; a sandbox property is seen.
          // A page <script> (the main context) resolves it either way, so mirror the global the way it lands there.
          sb.CareerBackup = vm.runInContext("CareerBackup", ctx);
        }
        resolve(true);
      }));
    } };
  }
  if (opts.regions) {
    sb.ScreenRegions = opts.regions;
    vm.runInContext(read("js/ui/screen-placement.js"), ctx, { filename: absSrc("js/ui/screen-placement.js") });
  }
  // The boot-eager schema: appearanceShapes.park keeps only its perShape keys (#10715).
  if (opts.appearance) vm.runInContext(read("js/data/settings-defaults.js"), ctx, { filename: absSrc("js/data/settings-defaults.js") });
  if (opts.appearance) for (const file of ["title-layout", "screen-looks", "appearance-studio-ui", "appearance-studio"]) {
    vm.runInContext(read("js/ui/" + file + ".js"), ctx, { filename: absSrc("js/ui/" + file + ".js") });
  }
  vm.runInContext(read("js/ui/dock-layout.js"), ctx, { filename: absSrc("js/ui/dock-layout.js") });
  const pedals = opts.touch && vm.runInContext(read("js/input/pedal-travel.js") + "\nPedalTravel", ctx, { filename: absSrc("js/input/pedal-travel.js") });
  vm.runInContext(read("js/input/controller-profiles.js"), ctx, { filename: absSrc("js/input/controller-profiles.js") });
  vm.runInContext(read("js/car/custom-liveries.js"), ctx, { filename: absSrc("js/car/custom-liveries.js") });
  vm.runInContext(read("js/ui/settings-export.js"), ctx, { filename: absSrc("js/ui/settings-export.js") });
  loadDom(ctx);
  seedSaveFile(ctx);   // LAZY_SAVES_DATA beside the body: applySettings runs SaveFile.migrate (#7933 m1)
  vm.runInContext(read("js/ui/settings-export-body.js"), ctx, { filename: absSrc("js/ui/settings-export-body.js") });   // the LAZY_SAVES_DATA body (#4748)
  const SettingsExport = vm.runInContext("SettingsExport", ctx);
  const G = { gfx: { isMobile: !!opts.mobile }, soundOn: false };
  const plain = (v) => JSON.parse(JSON.stringify(v));
  return { SettingsExport, Body: vm.runInContext("SettingsExportBody", ctx), GameStore: sb.GameStore, G, disk, sb, pedals,
    careerVersion: opts.career || opts.careerLazy ? vm.runInContext("SaveMigrate.CAREER_V", ctx) : null,
    collect: (mode) => plain(SettingsExport.collect(mode, G)),
    garage: () => plain(SettingsExport.collectGarage()),
    career: () => plain(SettingsExport.collectCareer()),
    loadSettings: (o) => plain(SettingsExport.applySettings(o, G)),
    loadGarage: (o) => plain(SettingsExport.applyGarage(o)),
    loadCareer: async (o, revisions) => plain(await SettingsExport.applyCareer(o, revisions)) };
}

function bootImportUI(opts = {}) {
  const dom = makeDom();
  let opens = 0;
  const create = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = create(tag);
    if (tag === "input") el.click = () => { opens++; };
    return el;
  };
  dom.byId("pm-panel-files"); dom.byId("pm-display-adv-body");
  // Real getElementById must not invent the mount guard's missing heading.
  dom.document.getElementById = (id) => dom.document.querySelector("#" + id);
  const timers = new Map();
  let seq = 0, reloads = 0;
  const b = boot({ ...opts, globals: {
    ...(opts.globals || {}),
    document: dom.document, location: { reload: () => reloads++ },
    setTimeout: (fn, ms) => { timers.set(++seq, { fn, ms }); return seq; },
    clearTimeout: (id) => timers.delete(id),
    FileReader: class {
      readAsText(file) { file.pending.then((text) => { this.result = text; this.onload(); }, () => this.onerror()); }
    },
  } });
  b.SettingsExport.create(b.G);
  const button = dom.byId("pm-settings-load");
  return { ...b, dom, button,
    choose(promise, confirm = true) {
      const before = opens;
      button.click();
      if (opens === before) return false;
      const picker = [...dom.document.querySelectorAll("input")].find((el) => el.type === "file");   // not SAVE FILE's checkboxes
      picker.files = [opts.fileReader ? { pending: promise } : { text: () => promise }]; picker.onchange();
      if (confirm) promise.then(() => {
        if (button.textContent === "APPLY SETTINGS FILE") button.click();
      }, () => {});
    },
    reloads: () => reloads,
    flushTimers() { for (const [id, t] of timers) { timers.delete(id); t.fn(); } },
    flushReloads() { for (const [id, t] of timers) if (t.ms === 600) { timers.delete(id); t.fn(); } },
  };
}

// Restore into an empty profile and reload the actual option owner, including its
// first-read cache. The source can have a URL override that the backup must ignore.
function bootPreference(disk, owner, search = "") {
  const lineAppearance = {};
  const b = boot({ realStore: true, disk, globals: {
    location: { search }, DrivingLine: { setPalette(v) { lineAppearance.palette = v; }, setOpacity(v) { lineAppearance.opacity = v; } },
  } });
  const cockpit = owner === "cockpit";
  const src = cockpit ? "js/camera/cockpit-opts.js" : "js/ui/driving-line-opts.js";
  const binding = cockpit ? "CockpitOpts" : "DrivingLineOpts";
  const opts = vm.runInContext(read(src) + "\n" + binding, b.sb, { filename: absSrc(src) });
  return { ...b, lineAppearance, preference: cockpit ? opts.turnChaseLead : opts.brakeCue };
}

for (const mode of ["all", "changes"]) {
  for (const [name, disk, expected] of [
    ["legacy OFF", { "apex26.cockpitTurnChase": "0" }, 0],
    ["legacy ON", { "apex26.cockpitTurnChase": "1" }, 0.35],
    ["explicit modern", { "apex26.cockpitTurnChase": "0", "apex26.cockpitTurnChaseLead": "0.65" }, 0.65],
    ["untouched", {}, 0.4],
  ]) test(`#6064 ${mode} backs up ${name} Turn Chasing independently of a URL override`, () => {
    const source = bootPreference(disk, "cockpit", "?turnchase=0.85");
    assert.equal(source.preference(), 0.85);
    const file = source.collect(mode);
    assert.equal(file.settings.camera?.cockpitTurnChaseLead,
      mode === "changes" && expected === 0.4 ? undefined : String(expected));
    const target = boot({ realStore: true });
    assert.equal(target.loadSettings(file).ok, true);
    assert.equal(bootPreference(Object.fromEntries(target.disk), "cockpit").preference(), expected);
  });

  for (const [name, disk, line, notch] of [
    ["legacy ON", { "apex26.brakeCue": '"on"' }, "on", 1],
    ["legacy OFF", { "apex26.brakeCue": '"off"' }, "off", 1],
    ["modern flag overrides legacy", { "apex26.lineBrakeCue": '"off"', "apex26.brakeCue": '"on"' }, "off", 1],
    ["numeric slider alone", { "apex26.brakeCue": "7" }, "off", 7],
    ["both modern choices", { "apex26.brakeCue": "6", "apex26.lineBrakeCue": '"on"' }, "on", 6],
  ]) test(`#6066 ${mode} round-trips ${name} as independent line and slider preferences`, () => {
    const source = bootPreference(disk, "line");
    assert.equal(source.preference(), line === "on");
    const file = source.collect(mode);
    assert.equal(file.settings.driving?.lineBrakeCue, mode === "changes" && line === "off" ? undefined : line);
    assert.equal(file.settings.steering?.brakeCue, mode === "changes" && notch === 1 ? undefined : notch);
    const target = boot({ realStore: true });
    assert.equal(target.loadSettings(file).ok, true);
    const restarted = bootPreference(Object.fromEntries(target.disk), "line");
    assert.equal(restarted.preference(), line === "on");
    assert.equal(restarted.GameStore.store.get("brakeCue", 1), notch);
  });
}

for (const [name, steering, driving, expected] of [
  ["legacy-only file", "on", {}, true],
  ["explicit modern OFF", "on", { lineBrakeCue: "off" }, false],
  ["explicit modern ON", "off", { lineBrakeCue: "on" }, true],
  ["invalid legacy string", "yes", {}, false],
]) test(`#6066 loading a ${name} keeps the existing numeric Predictive Cue notch`, () => {
  const target = boot({ realStore: true, disk: { "apex26.brakeCue": "7" } });
  const file = { format: "apex26-settings-v1", settings: { steering: { brakeCue: steering }, driving } };
  target.loadSettings(file);
  const restarted = bootPreference(Object.fromEntries(target.disk), "line");
  assert.equal(restarted.preference(), expected);
  assert.equal(restarted.GameStore.store.get("brakeCue", 1), 7);
});

test("visor light styles roundtrip without changing saved beam strength", () => {
  for (const style of ["classic", "compact", "scratches"]) {
    const disk = { "apex26.helmetVisorLightStyle": style, "apex26.helmetVisorBeams": "160" };
    for (const mode of ["all", "changes"]) {
      const saved = boot({ disk }).collect(mode), target = boot();
      target.loadSettings(saved);
      assert.equal(target.collect("all").settings.camera.helmetVisorLightStyle, style);
      assert.equal(target.disk.get("apex26.helmetVisorBeams"), "160");
      assert.equal(saved.settings.camera.helmetVisorLightStyle, mode === "changes" && style === "classic" ? undefined : style);
    }
  }
});

test("visor effects quality roundtrips in both backup modes without rewriting optical preferences", () => {
  for (const quality of ["auto", "low", "high"]) for (const mode of ["all", "changes"]) {
    const source = boot({ disk: { "apex26.helmetVisorQuality": quality,
      "apex26.helmetVisorLightStyle": "scratches", "apex26.helmetVisorBeams": "160" } });
    const saved = source.collect(mode), target = boot();
    target.loadSettings(saved);
    const camera = target.collect("all").settings.camera;
    assert.equal(camera.helmetVisorQuality, quality);
    assert.equal(camera.helmetVisorLightStyle, "scratches");
    assert.equal(camera.helmetVisorBeams, "160");
    assert.equal(saved.settings.camera.helmetVisorQuality, mode === "changes" && quality === "auto" ? undefined : quality);
  }
});

test("visor optics and water settings survive both backup modes and reject invalid choices", () => {
  const values = { helmetVisorRefraction: "medium", helmetVisorReflections: "strong", helmetVisorLightStyle: "scratches", helmetVisorQuality: "high", helmetVisorRain: "heavy", helmetVisorRunoff: "fast", helmetVisorDropSize: "175" };
  const disk = Object.fromEntries(Object.entries(values).map(([key, value]) => ["apex26." + key, value]));
  for (const mode of ["all", "changes"]) {
    const saved = boot({ disk }).collect(mode);
    const restored = boot();
    restored.loadSettings(saved);
    for (const [key, value] of Object.entries(values)) {
      assert.equal(saved.settings.camera[key], value);
      assert.equal(restored.disk.get("apex26." + key), value);
    }
  }
  const defaults = boot().collect("all").settings.camera;
  assert.deepEqual(Object.fromEntries(Object.keys(values).map(key => [key, defaults[key]])), {
    helmetVisorRefraction: "off", helmetVisorReflections: "light", helmetVisorLightStyle: "classic", helmetVisorQuality: "auto", helmetVisorRain: "normal", helmetVisorRunoff: "normal", helmetVisorDropSize: "100",
  });
  assert.equal(defaults.helmetVisorBeams, "100", "the VISOR BEAMS slider exports as a percent, 100 by default");
  const beams = boot({ disk: { "apex26.helmetVisorBeams": "160" } }).collect("changes");
  assert.equal(beams.settings.camera.helmetVisorBeams, "160");
  const invalid = boot({ disk }).collect("changes");
  const choices = Object.keys(values).filter(key => key !== "helmetVisorDropSize");
  for (const key of choices) invalid.settings.camera[key] = "invalid";
  const target = boot();
  target.loadSettings(invalid);
  for (const key of choices) assert.equal(target.disk.has("apex26." + key), false);
  for (const percent of ["50", "125.5", "200"]) {
    target.loadSettings({ format: "apex26-settings-v1", settings: { camera: { helmetVisorDropSize: percent } } });
    assert.equal(target.disk.get("apex26.helmetVisorDropSize"), percent, "drop size retains its raw numeric percent string");
    assert.equal(target.collect("changes").settings.camera.helmetVisorDropSize, percent);
  }
  const reset = target.loadSettings({ format: "apex26-settings-v1", settings: { camera: { helmetVisorDropSize: defaults.helmetVisorDropSize } } });
  assert.equal(reset.applied, 1);
  assert.equal(target.disk.get("apex26.helmetVisorDropSize"), "100", "restoring the exported default resets the size");
  assert.equal(target.collect("all").settings.camera.helmetVisorDropSize, "100", "reset restores the shipped percent");
  assert.equal(target.collect("changes").settings.camera?.helmetVisorDropSize, undefined, "reset no longer appears changed");
});

test("button preset backups carry all four modes and keep explicit empty phone responses separate", () => {
  const source = boot({ touch: true, mobile: true }), target = boot({ touch: true, mobile: true });
  const modes = {
    keyboard: [{ id: "profile-1", name: "Keys", values: { throttle: ["KeyW", null] } }],
    pad: [{ id: "profile-1", name: "Pad", values: { throttle: [7, null] } }],
    touch: [{ id: "profile-1", name: "Touch", values: { v: 1, buttons: { gas: { start: 45 } } } }],
    phone: [{ id: "profile-1", name: "Phone", values: null }],
  };
  source.GameStore.store.set("controlButtonPresets", { v: 1, modes });
  source.GameStore.store.set("touchButtonProfiles", { v: 1, buttons: { gas: { start: 50 } } });
  source.GameStore.store.set("phoneButtonProfiles", { v: 1, buttons: {} });
  const saved = source.collect("all");
  assert.equal(target.loadSettings(saved).failed, 0);
  assert.deepEqual(JSON.parse(target.disk.get("apex26.controlButtonPresets")), { v: 1, modes });
  assert.deepEqual(JSON.parse(target.disk.get("apex26.phoneButtonProfiles")), { v: 1, buttons: {} });
  assert.equal(target.SettingsExport.resetSettings("controls").ok, true);
  assert.ok(target.disk.has("apex26.controlButtonPresets"));
  assert.ok(target.disk.has("apex26.phoneButtonProfiles"));
});

const responseMap = (start) => ({ v: 1, buttons: { gas: { start } } });
const legacyResponseFile = (value, mode = "changes", desktop = false) => ({
  format: "apex26-settings-v1", mode, device: { desktop },
  settings: { driving: { touchButtonProfiles: value } },
});
function bootButtonResponses(opts = {}) {
  let phone = false;
  const document = { documentElement: { hasAttribute: key => phone && key === "data-phone-controller" } };
  const b = boot({ realStore: true, touch: true, mobile: true, globals: { document }, ...opts });
  // In the game, building the driving buttons seeds the Phone profile before Settings opens.
  b.pedals.watchButtonProfile("gas", () => {});
  return { ...b, usePhone: () => { phone = true; } };
}

test("legacy shared responses restore both surfaces after boot and clear inherited settings from ALL", () => {
  const target = bootButtonResponses();
  for (const mode of ["changes", "all"]) {
    const legacy = legacyResponseFile(responseMap(45), mode);
    assert.equal(target.loadSettings(legacy).applied, 2);
    assert.deepEqual(target.collect("all").settings.driving.phoneButtonProfiles, responseMap(45));
  }
  target.usePhone();
  assert.equal(target.pedals.buttonProfile("gas").start, 45);
  assert.equal(target.loadSettings(legacyResponseFile(null, "all")).applied, 2);
  assert.equal(target.pedals.buttonProfile("gas").start, undefined);
});

test("legacy shared responses preserve explicit Phone edits and stay device-local", () => {
  const target = bootButtonResponses();
  target.usePhone();
  target.pedals.setButtonProfile("gas", { start: 70 });
  assert.equal(target.loadSettings(legacyResponseFile(responseMap(45))).applied, 1);
  assert.equal(target.pedals.buttonProfile("gas").start, 70);
  target.pedals.resetButtonProfile("gas");
  assert.equal(target.loadSettings(legacyResponseFile(responseMap(40), "all")).applied, 1);
  assert.equal(target.pedals.buttonProfile("gas").start, undefined);

  const fresh = bootButtonResponses();
  const crossDevice = fresh.loadSettings(legacyResponseFile(responseMap(45), "all", true));
  assert.deepEqual([crossDevice.applied, crossDevice.deviceSkipped], [0, 1]);
  const malformed = fresh.loadSettings(legacyResponseFile({ v: 1, buttons: { retired: {} } }));
  assert.deepEqual([malformed.applied, malformed.skipped], [0, 1]);
  fresh.usePhone();
  assert.equal(fresh.pedals.buttonProfile("gas").start, undefined);
});

test("modern CHANGES files keep independent Phone responses when only touchscreen changed", () => {
  const source = bootButtonResponses();
  source.pedals.setButtonProfile("gas", { start: 45 });
  const backup = source.collect("changes");
  assert.equal(backup.buttonResponseSchema, 2);
  assert.equal(backup.settings.driving.phoneButtonProfiles, undefined);
  const target = bootButtonResponses();
  assert.equal(target.loadSettings(backup).applied, 1);
  assert.equal(target.pedals.buttonProfile("gas").start, 45);
  target.usePhone();
  assert.equal(target.pedals.buttonProfile("gas").start, undefined);
});

test("backup controls mount once in their own settings page, outside renderer options", () => {
  const b = bootImportUI();
  for (const id of ["pm-settings-changed", "pm-settings-all", "pm-settings-load"]) {
    assert.ok(b.dom.byId("pm-panel-files").contains(b.dom.byId(id)));
  }
  b.SettingsExport.create(b.G);
  assert.equal(b.dom.document.querySelectorAll("#pm-settings-load").length, 1);
});

test("backup action navigation exposes one section without exporting or importing", () => {
  const b = bootImportUI({ disk: { "apex26.sound": "true" } });
  const before = [...b.disk];
  const host = b.dom.byId("pm-panel-files");
  for (const active of ["save", "restore", "share", "save"]) {
    const choice = b.dom.byId("pm-files-show-" + active);
    choice.focus(); choice.click();
    assert.equal(b.dom.document.activeElement, choice, "navigation retains keyboard focus");
    for (const id of ["save", "restore", "share"]) {
      assert.equal(b.dom.byId("pm-files-" + id).hidden, id !== active);
      assert.equal(b.dom.byId("pm-files-show-" + id).getAttribute("aria-selected"), String(id === active));
      assert.equal(b.dom.byId("pm-files-show-" + id).getAttribute("aria-controls"), "pm-files-" + id);
    }
  }
  // SAVE FILE's section checkboxes are inputs too (#7933 m5): only a file chooser counts.
  assert.equal([...b.dom.document.querySelectorAll("input")].some((el) => el.type === "file"), false, "navigation must not launch a file chooser");
  assert.equal(b.reloads(), 0);
  assert.deepEqual([...b.disk], before);
  assert.ok(host.children.some((el) => el.getAttribute("data-help") === "keep" && /accounts are excluded/.test(el.textContent)), "backup exclusions stay visible outside optional help");
});

test("Saves & Data offers keyboard tab navigation and arrangeable actions only in their owning panes", () => {
  const b = bootImportUI();
  const { dom } = b;
  const registry = vm.runInNewContext(read("js/ui/screen-regions.js"), { window: {} }, { filename: absSrc("js/ui/screen-regions.js") });
  const { regions } = registry["pm-panel-files"];
  assert.equal(dom.byId("pm-files-nav").getAttribute("role"), "tablist");
  assert.equal(dom.byId("pm-files-nav").getAttribute("aria-orientation"), "horizontal");
  for (const [from, key, to, visible] of [
    ["save", "ArrowRight", "restore", ["settings-load", "garage-load", "career-load"]],
    ["restore", "End", "share", ["share-code-in", "share-code-import", "share-code-status"]],
    ["share", "ArrowRight", "save", ["settings-all", "settings-changed", "garage-save", "career-save"]],
    ["save", "ArrowLeft", "share", ["share-code-in"]],
    ["share", "Home", "save", ["settings-all"]],
  ]) {
    const source = dom.byId("pm-files-show-" + from), tab = dom.byId("pm-files-show-" + to);
    assert.equal(source.tabIndex, 0);
    dom.dispatch(source, { type: "keydown", key, preventDefault() {} });
    assert.equal(dom.document.activeElement, tab);
    assert.equal(tab.tabIndex, 0);
    assert.equal(source.tabIndex, -1);
    assert.equal(tab.getAttribute("role"), "tab");
    const pane = dom.byId(tab.getAttribute("aria-controls"));
    assert.equal(pane.getAttribute("role"), "tabpanel");
    assert.equal(pane.hidden, false);
    for (const region of visible) assert.ok(pane.querySelector(regions[region].selector), region + " in " + to);
  }
  const first = dom.byId("pm-files-show-save");
  dom.dispatch(first, { type: "keydown", key: "ArrowLeft", altKey: true, preventDefault() { assert.fail("swallowed Alt+Left, the browser's Back"); } });
  assert.equal(dom.document.activeElement, first);
  assert.equal([...dom.document.querySelectorAll("input")].some((el) => el.type === "file"), false);   // SAVE FILE's checkboxes are inputs
  assert.equal(b.reloads(), 0);
});

test("leaving Restore discards the selected file without changing settings", async () => {
  const b = bootImportUI();
  b.dom.byId("pm-files-show-restore").click();
  b.choose(Promise.resolve(volumeFile(0.5)), false);
  await Promise.resolve();
  assert.equal(b.button.textContent, "APPLY SETTINGS FILE");
  const row = [...b.button.parentNode.children], warning = row[row.indexOf(b.button) - 1];
  assert.equal(warning.textContent, "Restoring reloads the game and ends any race in progress.", "beside APPLY (#16041)");
  b.dom.byId("pm-files-show-save").click();
  assert.equal(warning.hidden, true, "the warning clears with the review");
  assert.equal(b.button.textContent, "LOAD SETTINGS FILE");
  b.dom.byId("pm-files-show-restore").click();
  assert.equal(b.disk.has("apex26.volMusic"), false);
});

test("Files share feedback stays visible and accessible with Undo instructions", () => {
  const b = bootImportUI();
  const input = b.dom.byId("pm-share-code-in"), status = b.dom.byId("pm-share-code-status");
  assert.equal(status.parentElement.id, "pm-files-share");
  assert.equal(status.hidden, false);
  assert.equal(status.getAttribute("role"), "status");
  assert.equal(status.getAttribute("aria-live"), "polite");
  assert.equal(status.getAttribute("aria-atomic"), "true");
  assert.equal(status.getAttribute("data-help"), "keep");
  assert.equal(input.getAttribute("aria-describedby"), "pm-share-code-help pm-share-code-status");
  assert.match(b.dom.byId("pm-share-code-help").textContent, /paste UNDO here to restore it/);
  assert.match(b.dom.byId("pm-share-code-help").textContent, /ghost code, link, or downloaded ghost file/);
});

test("FILES imports a Daily result into the correct class and explains an expired code", () => {
  const b = bootImportUI({ globals: { Tracks: { LIST: [{ id: "monza", name: "Monza" }] }, TextEncoder, TextDecoder, btoa, atob } });
  vm.runInContext(read("js/ui/share-code.js"), b.sb, { filename: absSrc("js/ui/share-code.js") });
  const codes = vm.runInContext("ShareCode", b.sb), today = "2026-10-10";
  b.G.store = b.GameStore.store;
  b.G.daily = { dayKey: () => today };
  let staged, notice, closed = false;
  b.G.closeSettings = () => { closed = true; };
  b.G.announce = text => { assert.equal(closed, true); notice = text; };
  b.G.openTimeTrialPicker = plan => { staged = plan; };
  for (const [day, cls, expected] of [[today, "open", "open"], [today, undefined, "standard"], ["2026-10-09", "open", "standard"]]) {
    const code = codes.encode("daily", { day, track: "monza", class: cls });
    assert.equal(code.ok, true);
    b.dom.byId("pm-share-code-in").value = code.code;
    b.dom.byId("pm-share-code-import").click();
    assert.equal(staged.day, today);
    assert.equal(staged.mode, expected);
    assert.equal(notice,
      day === today ? "Daily challenge — MONZA." : "That daily challenge has ended — here is today's.");
  }
  for (const day of [undefined, "2026-10-09", today]) {
    staged = notice = null; closed = false;
    const code = codes.encode("lap", { day, track: "monza", time: 80 });
    b.dom.byId("pm-share-code-in").value = code.code;
    b.dom.byId("pm-share-code-import").click();
    assert.equal(closed, true);
    if (day === today) assert.equal(staged.mode, "standard");
    else assert.equal(staged.track, "monza");
    assert.match(notice, /Lap challenge.*BEAT/);
  }
  b.G.paused = true; closed = false; staged = null;
  b.dom.byId("pm-share-code-import").click();
  assert.equal(closed, false);
  assert.equal(staged, null);
  assert.match(b.dom.byId("pm-share-code-status").textContent, /Return to the main menu/);
});

for (const kind of ["setup", "livery", "daily", "undo", "invalid"]) test(`Files ${kind} share import releases the Settings modal only when navigating`, () => {
  const events = [];
  const b = bootImportUI({ globals: { ShareCode: {
    decode: () => kind === "invalid" ? { ok: false, reason: "corrupt" } : { ok: true, kind },
    apply: (_decoded, hooks) => {
      if (kind === "setup" || kind === "livery") hooks.openGarage("share");
      if (kind === "daily") hooks.openDaily();
      return { ok: true, kind };
    },
    messageFor: () => "status",
  } } });
  const settings = b.dom.document.createElement("dialog"), garage = b.dom.document.createElement("section");
  settings.id = "pmsettings"; garage.id = "carsetup";
  b.dom.document.body.append(settings, garage);
  settings.hidden = false; settings.open = true; garage.hidden = true;
  settings.close = () => { settings.open = false; events.push("native-close"); };
  b.G.closeSettings = () => { settings.hidden = true; settings.close(); events.push("settings-cleanup"); };
  b.G.openGarage = (from) => { events.push("garage:" + from); garage.hidden = false; };
  b.G.openTimeTrialPicker = () => { events.push("daily"); };

  b.dom.byId("pm-share-code-in").value = "share code";
  b.dom.byId("pm-share-code-import").click();
  if (kind === "setup" || kind === "livery") {
    assert.deepEqual(events, ["native-close", "settings-cleanup", "garage:share"]);
    assert.equal(garage.hidden, false);
  } else if (kind === "daily") {
    assert.deepEqual(events, ["native-close", "settings-cleanup", "daily"]);
  } else {
    assert.deepEqual(events, [], "invalid codes and UNDO stay on Settings");
  }
  assert.equal(settings.open, kind === "undo" || kind === "invalid", "native modal ownership follows navigation");
  assert.equal(settings.hidden, kind !== "undo" && kind !== "invalid");
});

for (const [label, decoded, applied, message] of [
  ["invalid code", { ok: false, reason: "corrupt" }, null, "That share code is incomplete or corrupt."],
  ["empty Undo", { ok: true, kind: "undo" }, { ok: false, reason: "nothing-to-undo" }, "There is no share code import to undo."],
  ["setup success", { ok: true, kind: "setup", team: "mercedes" }, { ok: true, kind: "setup", team: "mercedes" }, "Setup loaded — MERCEDES. Your previous one is kept: paste UNDO in SETTINGS › SAVES & DATA to restore it."],
  ["full livery collection", { ok: true, kind: "livery" }, { ok: false, reason: "livery-full", team: "mercedes" }, "Livery not added — MERCEDES is at the 32-livery limit for share codes. Delete one in GARAGE › TEAM first."],
  ["storage failure", { ok: true, kind: "setup" }, { ok: false, reason: "undo-save-failed" }, "Previous setup could not be kept. Free browser storage and retry."],
]) test(`Files paste displays messageFor's persistent ${label} feedback`, () => {
  let pasted, result, applications = 0;
  const b = bootImportUI({ globals: { ShareCode: {
    decode(text) { pasted = text; return decoded; },
    apply(value) { assert.equal(value, decoded); applications++; return applied; },
    messageFor(value) { result = value; return message; },
  } } });
  const input = b.dom.byId("pm-share-code-in"), button = b.dom.byId("pm-share-code-import");
  const status = b.dom.byId("pm-share-code-status");
  input.value = label === "empty Undo" ? "UNDO" : "pasted share code";
  input.focus(); button.click();
  assert.equal(pasted, input.value);
  assert.equal(applications, decoded.ok ? 1 : 0);
  assert.equal(result, decoded.ok ? applied : decoded, "forward the complete result, including storage reasons");
  assert.equal(status.textContent, message);
  b.flushTimers();
  assert.equal(status.textContent, message, "feedback survives button reset timers");
  assert.equal(button.textContent, "IMPORT SHARE CODE");
  assert.equal(b.dom.document.activeElement, input, "announcing status must not steal focus");
});

function ghostTrace(n, time) {
  const t = [], s = [], x = [];
  for (let i = 0; i < n; i++) { t.push(+(time * i / (n - 1)).toFixed(3)); s.push(i * 50); x.push(Math.sin(i) * 2); }
  return { time, t, s, x };
}

async function bootGhostPaste(opts = {}) {
  const b = bootImportUI({ globals: {
    TextEncoder, TextDecoder, Uint8Array, Blob, Response, CompressionStream, DecompressionStream, btoa, atob, URL,
    Tracks: { LIST: [{ id: "monza", name: "Monza" }] },
    DailyChallenge: { dayKey: () => "2026-12-25" },
    UiLayers: { inRace: () => !!opts.racing, top: () => null },
    Screens: { go(id, o) { if (typeof o === "boolean") { b.G.els[id].hidden = o; return; } for (const h of (o && o.hide) || []) b.G.els[h].hidden = true; b.G.els[id].hidden = false; } },
    GameAudio: { uiSelect() {} }, UiExperience: { leavePracticePick() {} },
    I18n: { t: (_k, _v, fallback) => fallback, onChange() {} },
    location: { search: "", hash: "", pathname: "/", href: "https://example.test/" },
    history: { state: {}, replaceState() {}, pushState() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    Ghost: { snapshot: () => null, context: () => null },
    addEventListener() {},
    ...(opts.globals || {}),
  } });
  b.sb.window = b.sb;
  b.sb.addEventListener = () => {};
  b.sb.location = { origin: "https://example.test", search: "", hash: "", pathname: "/", href: "https://example.test/", reload() {} };
  b.sb.history = { state: {}, replaceState() {}, pushState() {} };
  b.sb.setTimeout = setTimeout;
  b.sb.clearTimeout = clearTimeout;
  seedHash32(b.sb);
  vm.runInContext(read("js/ui/share-code.js"), b.sb, { filename: absSrc("js/ui/share-code.js") });
  vm.runInContext(read("js/car/ghost-share.js") + ";globalThis.GhostShare = GhostShare;", b.sb, { filename: absSrc("js/car/ghost-share.js") });
  vm.runInContext(read("js/race/session-entry.js"), b.sb, { filename: absSrc("js/race/session-entry.js") });
  vm.runInContext(read("js/ui/deep-link.js") + ";globalThis.DeepLink = DeepLink;", b.sb, { filename: absSrc("js/ui/deep-link.js") });
  vm.runInContext(read("js/ui/ghost-challenge-card.js") + ";globalThis.GhostChallengeCard = GhostChallengeCard;", b.sb, { filename: absSrc("js/ui/ghost-challenge-card.js") });
  vm.runInContext(read("js/ui/title-flow.js").replace(/^const TitleFlow/m, "var TitleFlow"), b.sb, { filename: absSrc("js/ui/title-flow.js") });
  const btns = {};
  Object.assign(b.G, {
    flow: "title", session: "none", trackIdx: 0, paused: !!opts.paused,
    store: b.GameStore.store, daily: { select() {}, stop() {}, dayKey: () => "2026-12-25" },
    buildSelect() { b.built = (b.built || 0) + 1; }, scheduleFlybyTrack() {},
    announce() {}, closeSettings() { b.closed = true; },
    els: { overlay: { hidden: false, addEventListener() {} }, select: { hidden: true, appendChild() {} }, selGo: { hidden: false, disabled: false } },
    $: (id) => btns[id] || (btns[id] = { id, addEventListener() {} }),
  });
  vm.runInContext("TitleFlow", b.sb).create(b.G, {
    vt: (f) => f(), restoreFreePlaySelection() {}, careerUi: { openSlots() {} }, refreshTitle() {}, ensureNet: async () => true,
  });
  const GhostShare = vm.runInContext("GhostShare", b.sb);
  const encoded = await GhostShare.encode(ghostTrace(40, 81.345), { track: "monza", cond: { weather: "rain", tod: "dusk" } });
  assert.equal(encoded.ok, true);
  return { ...b, GhostShare, encoded };
}

async function pasteShare(b, text) {
  const statusEl = b.dom.byId("pm-share-code-status");
  statusEl.textContent = "";
  b.dom.byId("pm-share-code-in").value = text;
  b.dom.byId("pm-share-code-import").click();
  const start = Date.now();
  while (Date.now() - start < 2000) {
    if (statusEl.textContent) return statusEl.textContent;
    await new Promise((r) => setTimeout(r, 10));
  }
  return statusEl.textContent;
}

for (const [label, pick] of [
  ["ghost code", (e) => e.code],
  ["ghost link", (e) => e.url],
  ["downloaded ghost file text", (e) => e.file.text],
]) test(`FILES paste of a ${label} stages the time trial with the rival loaded`, async () => {
  const b = await bootGhostPaste();
  const status = await pasteShare(b, pick(b.encoded));
  assert.equal(/ghost/i.test(status), true);
  assert.equal(b.G.session, "tt");
  assert.equal(b.G.trackIdx, 0);
  assert.equal(b.GhostShare.hasGuest(), true);
  assert.equal(b.GhostShare.guest().track, "monza");
  assert.equal(b.G.els.select.hidden, false);
  const Card = vm.runInContext("GhostChallengeCard", b.sb);
  Card.show(b.G, await b.GhostShare.decode(b.encoded.code));
  await pasteShare(b, pick(b.encoded));
  assert.equal(Card.strip({ timeTrial: true, player: { best: 80 }, records: { acceptedBest: () => 80 } }), null, "a pasted code resets armed");
});

test("FILES paste of a corrupt ghost code gives a ghost-specific error", async () => {
  const b = await bootGhostPaste();
  const status = await pasteShare(b, "APXG1.p.not-a-real-ghost");
  assert.equal(/ghost code is incomplete or corrupt/i.test(status), true);
  assert.equal(b.GhostShare.hasGuest(), false);
  assert.notEqual(b.G.session, "tt");
});

test("FILES paste of a ghost code during a race stages nothing", async () => {
  const b = await bootGhostPaste({ paused: true, racing: true });
  const before = b.G.session;
  const status = await pasteShare(b, b.encoded.code);
  assert.equal(/title/i.test(status), true);
  assert.equal(b.G.session, before);
  assert.equal(b.GhostShare.hasGuest(), false);
  assert.equal(b.closed, undefined);
});

test("FILES paste still imports setup, livery and Daily codes after ghost support", () => {
  const applied = [];
  const b = bootImportUI({ globals: {
    GhostShare: { decode: async () => ({ ok: false, reason: "corrupt" }) },
    ShareCode: {
      decode: (text) => text === "DAILY" ? { ok: true, kind: "daily" } : text === "SETUP" ? { ok: true, kind: "setup" } : text === "LIVERY" ? { ok: true, kind: "livery" } : { ok: false, reason: "corrupt" },
      apply: (decoded, hooks) => {
        applied.push(decoded.kind);
        if (decoded.kind === "daily") hooks.openDaily(decoded, { day: "2026-10-10" });
        if (decoded.kind === "setup" || decoded.kind === "livery") hooks.openGarage("share");
        return { ok: true, kind: decoded.kind };
      },
      messageFor: () => "status",
    },
  } });
  b.G.closeSettings = () => {};
  b.G.openGarage = () => {};
  b.G.openTimeTrialPicker = () => {};
  for (const code of ["SETUP", "LIVERY", "DAILY"]) {
    b.dom.byId("pm-share-code-in").value = code;
    b.dom.byId("pm-share-code-import").click();
  }
  assert.deepEqual(applied, ["setup", "livery", "daily"]);
});

test("ensureMounted remounts after the files panel was emptied", () => {
  const b = bootImportUI();
  assert.ok(b.dom.byId("pm-settings-load"));
  const host = b.dom.byId("pm-panel-files");
  while (host.firstChild) host.removeChild(host.firstChild);
  assert.equal(host.children.length, 0);
  assert.equal(typeof b.SettingsExport.ensureMounted, "function");
  b.SettingsExport.ensureMounted();
  for (const id of ["pm-settings-changed", "pm-settings-all", "pm-settings-load"]) {
    assert.ok(b.dom.byId("pm-panel-files").contains(b.dom.byId(id)));
  }
});

// #11118: the backup UI mounts ABOVE the static DAILY HISTORY fold, so the panel opens on its actions.
test("files panel mounts its backup actions before #daily-history", () => {
  const b = bootImportUI();
  const host = b.dom.byId("pm-panel-files");
  while (host.firstChild) host.removeChild(host.firstChild);
  const daily = b.dom.document.createElement("details");
  daily.id = "daily-history";
  host.appendChild(daily);
  b.SettingsExport.ensureMounted();
  const kids = [...host.children];
  const at = kids.indexOf(daily);
  assert.ok(at >= 0, "the daily history fold stays in the panel");
  const save = kids.findIndex((n) => n.contains(b.dom.byId("pm-files-show-save")));
  assert.ok(save >= 0 && save < at, "the backup navigation precedes the daily history fold");
  assert.ok(kids.findIndex((n) => n.id === "pm-files-included") < at, "the included-files fold precedes it too");
});

for (const outcome of ["success", "failure", "cancelled"]) test(`native backup waits for sharing and reports ${outcome}`, async () => {
  let finish, calls = 0, saved;
  const held = new Promise((resolve, reject) => { finish = () => outcome === "success" ? resolve() : reject(new Error(outcome === "cancelled" ? "Share canceled" : "disk full")); });
  const b = bootImportUI({ globals: {
    Blob,
    URL: { createObjectURL() { throw new Error("native backup must not use an anchor"); } },
    NativeDownload: { viable: () => true, saveBlob: (blob, name) => { calls++; saved = { blob, name }; return held; },
      isCancelled: (e) => e.message === "Share canceled" },
  } });
  const button = b.dom.byId("pm-settings-all");
  const pending = button.onclick();
  assert.equal(calls, 1);
  assert.equal(button.getAttribute("aria-disabled"), "true");
  assert.match(button.textContent, /SAVING/);
  assert.doesNotMatch(button.textContent, /SAVED/);
  await button.onclick();
  assert.equal(calls, 1, "another tap cannot start a duplicate export");
  assert.equal(saved.blob.type, "application/json");
  const savedFile = JSON.parse(await saved.blob.text());   // SaveFile.write builds every file (#7933 m6)
  assert.equal(savedFile.format, "apex26-save");
  assert.ok(savedFile.sections.settings, "the settings file's section rides the envelope");
  assert.match(saved.name, /\.json$/);
  finish();
  await pending;
  assert.equal(button.getAttribute("aria-disabled"), null);
  assert.match(button.textContent, outcome === "success" ? /SAVED/ : outcome === "cancelled" ? /CANCELLED/ : /FAILED/);
  assert.equal(calls, 1);
});

test("browser backup retains its download anchor and re-enables the button", async () => {
  const urls = [];
  const b = bootImportUI({ globals: {
    Blob,
    URL: { createObjectURL: (blob) => { urls.push(blob); return "blob:test"; }, revokeObjectURL() {} },
    NativeDownload: { viable: () => false, saveBlob() { throw new Error("browser must not use native sharing"); } },
  } });
  await b.dom.byId("pm-settings-all").onclick();
  assert.equal(urls.length, 1);
  const savedFile = JSON.parse(await urls[0].text());   // SaveFile.write builds every file (#7933 m6)
  assert.equal(savedFile.format, "apex26-save");
  assert.ok(savedFile.sections.settings, "the settings file's section rides the envelope");
  assert.match(b.dom.byId("pm-settings-all").textContent, /SAVED/);
  assert.equal(b.dom.byId("pm-settings-all").getAttribute("aria-disabled"), null);
});

const volumeFile = (v) => JSON.stringify({ format: "apex26-settings-v1", settings: { audio: { volMusic: v } } });
for (const fileReader of [false, true]) test(`a slow older settings import cannot overwrite the newer file (${fileReader ? "FileReader" : "File.text"})`, async () => {
  const b = bootImportUI({ fileReader });
  let finishOld;
  b.choose(new Promise((resolve) => { finishOld = resolve; }));
  b.choose(Promise.resolve(volumeFile(0.8)));
  await Promise.resolve();
  assert.equal(b.disk.get("apex26.volMusic"), "0.8");
  finishOld(volumeFile(0.2));
  await Promise.resolve();
  assert.equal(b.disk.get("apex26.volMusic"), "0.8", "late reads do not change current settings");
  b.flushReloads();
  assert.equal(b.reloads(), 1);
});

for (const fileReader of [false, true]) test(`an old file error cannot replace the latest import result (${fileReader ? "FileReader" : "File.text"})`, async () => {
  const b = bootImportUI({ fileReader });
  let failOld;
  b.choose(new Promise((_resolve, reject) => { failOld = reject; }));
  b.choose(Promise.resolve(volumeFile(0.8)));
  await Promise.resolve();
  assert.match(b.button.textContent, /APPLIED/);
  failOld(new Error("read failed"));
  await Promise.resolve();
  assert.match(b.button.textContent, /APPLIED/);
  assert.equal(b.disk.get("apex26.volMusic"), "0.8");
});

test("a completed import locks new file choices until it reloads", async () => {
  const b = bootImportUI();
  b.choose(Promise.resolve(volumeFile(0.2)));
  await Promise.resolve();
  assert.equal(b.button.getAttribute("aria-disabled"), "true");
  assert.equal(b.choose(Promise.resolve("not JSON")), false, "no replacement chooser can cancel an already applied import");
  assert.equal(b.disk.get("apex26.volMusic"), "0.2");
  b.flushReloads();
  assert.equal(b.reloads(), 1);
});

test("the import UI stays open and reports a refused storage reset", async () => {
  const b = bootImportUI({ store: { rawDel: () => false } });
  b.choose(Promise.resolve(JSON.stringify({ format: "apex26-settings-v1", device: { desktop: false }, settings: { display: { gfxBackend: null } } })));   // the import UI page reads as a phone (no body.desktop)
  await Promise.resolve();
  assert.match(b.button.textContent, /NOT SAVED/);
  b.flushReloads();
  assert.equal(b.reloads(), 0);
});

test("#7748: preferences that landed beside a refused leaderboard say they apply on reload, and keep that receipt", async () => {
  const b = bootImportUI();
  Object.assign(b.sb.GameStore, { ttBoard: () => [], ttBoardAddResult: () => ({ ok: true, durable: false }) });
  b.choose(Promise.resolve(JSON.stringify({ format: "apex26-settings-v1", settings: { audio: { volMusic: 0.3 } },
    ttlb: { monza: [{ t: 80, teamId: "mclaren", code: "NOR", name: "Test" }] } })));
  await Promise.resolve();
  assert.equal(b.disk.get("apex26.volMusic"), "0.3", "the preference landed");
  assert.equal(b.button.textContent, "LOAD SETTINGS FILE — COULD NOT SAVE — 1 NOT SAVED; PREFERENCES SAVED, RELOAD TO APPLY");
  assert.ok(/preferences \(1 applied\).*leaderboards \(1 failed\).*apply after a reload/.test(b.dom.byId("pm-restore-result").textContent));
  b.flushReloads();
  assert.equal(b.reloads(), 0, "no reload while the rest can still be retried (the mixed-backup retry test)");
});

// Values a player might have anywhere in the namespace — including the ones
// the file must never carry.
const POISON = {
  "apex26.parts.mercedes": JSON.stringify({ wing: 3 }),
  "apex26.livery.ferrari": JSON.stringify("custom"),
  "apex26.setup.redbull": JSON.stringify({ arb: 2 }),
  // A REAL custom team, not `{ name: "X" }`. The round-trip tests below export
  // this store and load it back, so a drivers-less stub here would be asserting
  // that the shape which crashes boot survives a round trip.
  "apex26.customTeam": JSON.stringify({ id: "custom", name: "X", drivers: [{ name: "You", code: "YOU", num: 99 }] }),
  "apex26.career.driver.0": JSON.stringify({ money: 1 }),
  "apex26.season": JSON.stringify([1, 2]),
  "apex26.ttlb.monza": JSON.stringify([{ t: 80, teamId: "mclaren", code: "NOR", name: "Test" }]),
  "apex26.ghost.v1": "xxx",
  "apex26.daily.v1": JSON.stringify({ best: 1 }),
  "apex26.spotify.token": "SECRET",
  "apex26.turn": JSON.stringify({ user: "u", cred: "SECRET" }),
  "apex26.nostrRelays": JSON.stringify(["wss://x"]),
  "apex26.envProbeOff": "1",
  "apex26.gfxWgxFail": "boom",
  "apex26.crashStrikes": "3",
};

test("a fresh store exports no changes, and ALL lists every key at its default", () => {
  const { SettingsExport, collect } = boot();
  const changes = collect("changes");
  assert.equal(changes.format, "apex26-settings-v1");
  assert.equal(changes.mode, "changes");
  assert.deepEqual(changes.changed, []);
  assert.deepEqual(changes.settings, {}, "this VM loads no SteerTuning, so no stamp (with it: settings-import-safety #14139)");
  const all = collect("all");
  assert.equal(all.mode, "all");
  const n = Object.values(all.settings).reduce((a, g) => a + Object.keys(g).length, 0);
  assert.equal(n, SettingsExport.SPEC.length, "every allowlisted key appears once");
  assert.equal(all.settings.steering.pace, 11);
  assert.equal(all.settings.display.gfxPreset, null, "unset per-device default: the loading device keeps its own");
  assert.equal(all.settings.audio.sndTune.gain, 1, "an object default is spelled out");
  assert.deepEqual(all.changed, []);
});

test("the cutout guide exports independently of the phone edge layout", () => {
  const source = boot({ mobile: true });
  assert.equal(source.collect("all").settings.hud.hudCutoutGuide, "iphone15");
  source.GameStore.store.set("hudCutoutGuide", "iphone18pro");
  const saved = source.collect("changes");
  assert.equal(saved.settings.hud.hudCutoutGuide, "iphone18pro");
  assert.equal(saved.settings.hud.hudIslandLayout, undefined);
  const target = boot({ mobile: true });
  assert.equal(target.loadSettings(saved).applied, 1);
  assert.equal(target.collect("all").settings.hud.hudCutoutGuide, "iphone18pro");
  saved.settings.hud.hudCutoutGuide = "other";
  target.loadSettings(saved);
  assert.equal(target.collect("all").settings.hud.hudCutoutGuide, "iphone18pro");
});

test("a marker-only changed controller profile import retains saved wheel devices", () => {
  const wheel = { id: "Wheel", axes: { steer: 3, throttle: 2 }, buttons: { camera: [19] } };
  const profiles = { v: 1, devices: [wheel], legacyClaimed: false };
  const disk = { "apex26.padProfiles": JSON.stringify(profiles) };
  for (const [mode, patch, devices] of [
    ["changes", { legacyClaimed: true }, [wheel]],
    ["changes", { legacyClaimed: true, devices: [] }, []],
    ["all", { legacyClaimed: true }, []],
  ]) {
    const game = boot({ disk, realStore: true });
    const result = game.loadSettings({
      format: game.collect(mode).format, mode, settings: { driving: { padProfiles: patch } },
    });
    assert.deepEqual(result.sections.preferences, { applied: 1, skipped: 0, failed: 0 });
    const reloaded = boot({ disk: Object.fromEntries(game.disk), realStore: true });
    assert.deepEqual(JSON.parse(reloaded.disk.get("apex26.padProfiles")), { v: 1, devices, legacyClaimed: true });
  }
});

test("a changes import that omits legacyClaimed keeps the receiver's claim (#6446)", () => {
  // Bryce's own profile (the newest live export) has claimed the legacy pad map with his DualSense.
  const live = readProfile("live");
  const profiles = live.settings.driving.padProfiles;
  assert.equal(profiles.legacyClaimed, true);
  const disk = { "apex26.padProfiles": JSON.stringify(profiles) };
  // A sender whose claim is still the default (false) omits it from a CHANGES file.
  const wheel = { id: "Wheel", axes: { steer: 3, throttle: 2 }, buttons: { camera: [19] } };
  const game = boot({ disk, realStore: true });
  const result = game.loadSettings({
    format: game.collect("changes").format, mode: "changes", settings: { driving: { padProfiles: { devices: [wheel] } } },
  });
  assert.deepEqual(result.sections.preferences, { applied: 1, skipped: 0, failed: 0 });
  const stored = JSON.parse(game.disk.get("apex26.padProfiles"));
  assert.equal(stored.legacyClaimed, true, "the claim survives, so input.js does not re-migrate the legacy pad map");
  assert.deepEqual(stored.devices.map(d => d.id), ["Wheel"]);
  // A receiver with nothing stored has no claim to keep: it takes the sender's, which a CHANGES file omits only at false.
  const fresh = boot({ disk: {}, realStore: true });
  fresh.loadSettings({ format: fresh.collect("changes").format, mode: "changes", settings: { driving: { padProfiles: { devices: [wheel] } } } });
  assert.deepEqual(JSON.parse(fresh.disk.get("apex26.padProfiles")), { v: 1, devices: [wheel], legacyClaimed: false });
});

test("changes-only backups restore complete solo race drafts and explicit HUD maps", () => {
  const mobile = true;
  const globals = { HudElements: { defaults: () => ({ speed: "off" }) } };
  const draft = { weather: "storm", tod: "dusk", mixed: true, laps: "5" };
  const disk = { "apex26.raceDraft": JSON.stringify(draft), "apex26.hudElements": "{}" };
  const file = boot({ mobile, globals, disk }).collect("changes");
  assert.deepEqual(file.settings.driving.raceDraft, draft);
  assert.deepEqual(file.settings.hud.hudElements, {});
  const target = boot({ mobile, globals });
  assert.equal(target.loadSettings(file).ok, true);
  assert.deepEqual(JSON.parse(target.disk.get("apex26.raceDraft")), draft);
  assert.equal(target.disk.get("apex26.hudElements"), "{}");
  target.loadSettings({ ...file, settings: { driving: { raceDraft: null } } });
  assert.equal(target.disk.has("apex26.raceDraft"), false);
});

test("a changed key carries its value, the default it replaced and the source that owns it", () => {
  const { collect } = boot({ disk: {
    "apex26.volMusic": "0.8", "apex26.pace": "14", "apex26.difficulty": JSON.stringify("normal"),
    "apex26.cockpitHalo": "0", "apex26.metricsSize": "l",
    "apex26.lightTune": JSON.stringify({ "monza|day|dry": { sunI: 1.2 } }),
    "apex26.camTune": JSON.stringify({ chase: { dist: 2 } }),
    "apex26.camTuneGlobal": JSON.stringify({ fov: 4 }),
    "apex26.camComfort": JSON.stringify({ bob: 0.3 }),
    "apex26.camTuneTrack": JSON.stringify({ monza: { modes: { chase: { dist: 3 } } } }),
    "apex26.camTuneCar": JSON.stringify({ mclaren: { comfort: { bob: 0.2 } } }),
    "apex26.motionBlur": "7",
    "apex26.speedLines": "4",
  } });
  const f = collect("changes");
  assert.deepEqual(f.changed.sort(), ["audio.volMusic", "camera.camComfort", "camera.camTune", "camera.camTuneCar", "camera.camTuneGlobal", "camera.camTuneTrack", "camera.cockpitHalo", "camera.motionBlur", "camera.speedLines", "driving.difficulty", "lighting.lightTune", "metrics.metricsSize", "steering.pace"]);
  assert.equal(f.settings.audio.volMusic, 0.8);
  assert.equal(f.defaults.audio.volMusic, 0.7, "SPEC mirrors the authoritative SettingsDefaults value");
  assert.equal(f.settings.steering.pace, 14);
  assert.equal(f.defaults.steering.pace, 11);
  // The halo SHIPS faired; "0" is what counts as a change now.
  assert.equal(f.settings.camera.cockpitHalo, "0", "a raw-lane value stays the string the panel wrote");
  assert.equal(f.defaults.camera.cockpitHalo, "fairing");
  assert.deepEqual(f.settings.lighting.lightTune, { "monza|day|dry": { sunI: 1.2 } });
  assert.deepEqual(f.settings.camera.camTune, { chase: { dist: 2 } });
  assert.deepEqual(f.settings.camera.camTuneGlobal, { fov: 4 });
  assert.deepEqual(f.settings.camera.camComfort, { bob: 0.3 });
  assert.deepEqual(f.settings.camera.camTuneTrack, { monza: { modes: { chase: { dist: 3 } } } });
  assert.deepEqual(f.settings.camera.camTuneCar, { mclaren: { comfort: { bob: 0.2 } } });
  assert.equal(f.settings.camera.motionBlur, 7);
  assert.equal(f.settings.camera.speedLines, 4);
  for (const name of f.changed) assert.match(f.where[name], /^js\//, name + " names its source");
  assert.equal(f.settings.driving.reliability, undefined, "an untouched key is absent from CHANGES");
});

test("a tuner that saves its whole table reports only the fields the player moved", () => {
  const { collect } = boot({ disk: {
    "apex26.sndTune": JSON.stringify({ gain: 1, bass: 0.9, air: 0.2 }),
    "apex26.sndLayers": JSON.stringify({ wind: true, turbo: true }),
    "apex26.voiceTune": JSON.stringify({ radio: { name: "Samantha", pitch: 1.1 } }),
  } });
  const f = collect("changes");
  assert.deepEqual(f.changed, ["audio.voiceTune", "audio.sndTune"], "audio tuners differ independently");
  assert.deepEqual(f.settings.audio.sndTune, { bass: 0.9 });
  assert.deepEqual(f.defaults.audio.sndTune, { gain: 1, bass: 0.5, air: 0.2 });
  assert.deepEqual(f.settings.audio.voiceTune, { radio: { name: "Samantha", pitch: 1.1 } });
  assert.deepEqual(f.defaults.audio.voiceTune, {}, "an absent channel uses the shipped voice/prosody defaults");
});

test("recorded voice choices and radio sound survive settings backup and restore", () => {
  const voiceTune = { radio: { pack: "michael" }, announcer: { pack: "bella" } };
  const file = boot({ disk: { "apex26.radioPreset": JSON.stringify("vintage"),
    "apex26.voiceTune": JSON.stringify(voiceTune) } }).collect("changes");
  const dst = boot();
  assert.equal(dst.loadSettings(file).skipped, 0);
  assert.equal(JSON.parse(dst.disk.get("apex26.radioPreset")), "vintage");
  assert.deepEqual(JSON.parse(dst.disk.get("apex26.voiceTune")), voiceTune);
  const bad = dst.loadSettings({ format: "apex26-settings-v1", settings: { audio: { radioPreset: "unknown" } } });
  assert.equal(bad.skipped, 1);
  assert.equal(JSON.parse(dst.disk.get("apex26.radioPreset")), "vintage");
});

test("the binding tables count as changed by Input's word, not by value", () => {
  const disk = { "apex26.keys": JSON.stringify({ throttle: ["ArrowUp", "KeyW"] }) };
  assert.deepEqual(boot({ disk }).collect("changes").changed, [], "a saved default map is not a change");
  const f = boot({ disk, keysDefault: false }).collect("changes");
  assert.deepEqual(f.changed, ["controls.keys"]);
  assert.deepEqual(f.settings.controls.keys, { throttle: ["ArrowUp", "KeyW"] });
});

test("nothing outside the allowlist leaks, whatever the store holds", () => {
  const { collect } = boot({ disk: POISON });
  for (const mode of ["changes", "all"]) {
    const file = collect(mode);
    const { excluded: _ex, ttlb: _tt, ...rest } = file;
    const scrubbed = JSON.stringify(rest);
    assert.ok(!/SECRET|parts|"livery(?:\.[^"]*)?":|setup\.|customTeam|career|ghost|daily|spotify|turn|nostr|envProbeOff|gfxWgxFail|crashStrikes|wss:/.test(scrubbed), mode + " mentions an excluded key");
    if (mode === "all") {
      assert.ok(file.ttlb && file.ttlb.monza, "poison ttlb board exports in the optional section");
      assert.ok(!/"apex26\.ttlb/.test(JSON.stringify(file)), "raw storage keys never appear in the file");
    }
  }
});

test("the steering schema version is context, never a change", () => {
  const f = boot({ disk: { "apex26.steerSchema": "4" } }).collect("changes");
  assert.deepEqual(f.changed, []);
  assert.equal(boot({ disk: { "apex26.steerSchema": "4" } }).collect("all").settings.steering.steerSchema, 4);
});

test("the device decides the graphics default", () => {
  assert.equal(boot({ mobile: true }).collect("all").settings.display.gfxPreset, null, "unset: not this phone's default pinned");
  const f = boot({ mobile: true, disk: { "apex26.gfxPreset": JSON.stringify("medium") } }).collect("changes");
  assert.deepEqual(f.changed, [], "a phone on MEDIUM is at its default");
  assert.equal(boot({ mobile: true, disk: { "apex26.gfxPreset": JSON.stringify("medium") } }).collect("all").settings.display.gfxPreset, "medium", "a stored choice still exports");
});

test("SAVE ALL from a desktop does not pin desktop defaults on a phone", () => {
  const file = boot({ mobile: false }).collect("all");
  for (const k of ["resMode", "gfxPreset", "carWeight"]) {
    const g = Object.values(file.settings).find((grp) => Object.prototype.hasOwnProperty.call(grp, k));
    assert.equal(g[k], null, k + " exports unset");
  }
  const phone = boot({ mobile: true });
  phone.SettingsExport.applySettings(file, phone.G);
  assert.equal(phone.collect("all").settings.display.resMode, null, "the phone keeps its own resolution default");
});

test("SAVE ALL restores unpinned adaptive settings for the same device class", () => {
  const source = boot({ mobile: true });
  const target = boot({ mobile: true, disk: {
    "apex26.resMode": JSON.stringify("high"), "apex26.gfxPreset": JSON.stringify("high"), "apex26.buildWorker": "0",
  } });
  const file = source.collect("all");
  assert.equal(file.settings.display.resMode, null);
  assert.equal(file.settings.display.gfxPreset, null);
  assert.equal(file.settings.display.buildWorker, null);
  assert.equal(target.loadSettings(file).failed, 0);
  for (const k of ["resMode", "gfxPreset", "buildWorker"]) assert.equal(target.disk.has(`apex26.${k}`), false, k);
});

test("adaptive pins survive cross-device, unknown-device and CHANGED imports", () => {
  const source = boot({ mobile: true });
  const all = source.collect("all");
  const changes = source.collect("changes");
  assert.equal(changes.settings.display?.resMode, undefined);
  const disk = { "apex26.resMode": JSON.stringify("high"), "apex26.gfxPreset": JSON.stringify("high"), "apex26.buildWorker": "0" };
  for (const file of [{ ...all, device: { desktop: true } }, { ...all, device: undefined }, changes, { ...all, mode: "changes" }]) {
    const target = boot({ mobile: true, disk });
    assert.equal(target.loadSettings(file).failed, 0);
    for (const [key, value] of Object.entries(disk)) assert.equal(target.disk.get(key), value, key);
  }
});

// UI hunt 3: a device-picked BUILD IN BACKGROUND was pinned ON by an ALL file,
// and an unset JSON row was restored as the literal "null".
test("SAVE ALL keeps unset rows unset on the target: no pinned auto-pick, no literal null", () => {
  const file = boot().collect("all");
  assert.equal(file.settings.display.buildWorker, null, "unset build worker exports unset");
  const g = Object.values(file.settings).find((grp) => Object.prototype.hasOwnProperty.call(grp, "uiScale"));
  assert.equal(g.uiScale, null);
  const writes = [];
  const target = boot({ store: { set(k, v) { writes.push([k, v]); } } });
  target.SettingsExport.applySettings(file, target.G);
  const ui = writes.find(([k]) => k === "uiScale");
  assert.ok(ui, "the row is still written");
  assert.equal(ui[1], undefined, "an unset JSON row is removed (store.set undefined), never stored as null");
  assert.equal(target.collect("all").settings.display.buildWorker, null, "the target keeps its own auto-pick");
});

test("malformed size and opacity settings preserve the player's numeric overrides", () => {
  const display = { uiScale: "115", hudScale: false, hudBtnScale: [130], hudBtnOpacity: {}, hudPanelOpacity: "high" };
  const disk = Object.fromEntries(Object.keys(display).map(k => ["apex26." + k, "85"]));
  const b = boot({ disk });
  const load = values => b.loadSettings({ format: b.SettingsExport.FORMAT, settings: { display: values } });
  const result = load(display);
  assert.deepEqual([result.applied, result.skipped], [0, 5]);
  for (const key of Object.keys(disk)) assert.equal(b.disk.get(key), "85", key);
  const mixed = load({ uiScale: 109.25, hudScale: null, hudBtnScale: "bad", hudBtnOpacity: 75 });
  assert.deepEqual([mixed.applied, mixed.skipped], [3, 1]);
  assert.equal(b.disk.get("apex26.uiScale"), "109.25");
  assert.equal(b.disk.has("apex26.hudScale"), false);
  assert.equal(b.disk.get("apex26.hudBtnOpacity"), "75");
});

test("unset gfxBackend exports as null on touch and desktop alike", () => {
  assert.equal(boot({ mobile: true }).collect("all").settings.display.gfxBackend, null);
  assert.equal(boot({ mobile: false }).collect("all").settings.display.gfxBackend, null);
  const f = boot({ mobile: true }).collect("changes");
  assert.deepEqual(f.changed, [], "unset backend is not a change from shipped default");
});

// #11644: the real store.raw substitutes a SettingsDefaults value for an unset key unless
// asked { storedOnly: true }. The export must read the stored lane, or an unset key counts as
// stored. Latent today: no raw row with a SettingsDefaults entry is perDevice. Here the
// substitute differs from SPEC's def, so a substituted read would show as CHANGED.
test("#11644 an unset raw key reads as unset, not as the store's substituted default", () => {
  const calls = [];
  const raw = (disk) => (k, o) => {
    calls.push([k, o?.storedOnly === true]);
    const v = disk.get(k.startsWith("apex26.") ? k : "apex26." + k);
    return v !== undefined ? v : (o?.storedOnly ? null : ({ debris: "1", gfxGodrays: "0" })[k] ?? null);
  };
  const b = boot();
  b.GameStore.store.raw = raw(b.disk);
  for (const mode of ["all", "changes"]) {
    calls.length = 0;
    const f = b.collect(mode);
    assert.deepEqual(f.changed.filter((n) => n === "display.debris" || n === "display.gfxGodrays"), [], mode + ": unset debris and god-rays are not CHANGED");
    assert.ok(calls.length && calls.every(([, only]) => only), mode + ": every raw read asks storedOnly");
    if (mode === "all") assert.equal(f.settings.display.debris, "0", "ALL carries the row's default, not a substituted read");
    else assert.equal(f.settings.display?.debris, undefined, "CHANGES omits the unset key");
  }
});

// The allowlist's literal defaults against the source that reads them: every
// `store.get("<key>", <default>)` in the owning file must agree with SPEC, and
// every source path must exist. A default moved in the source without the
// table following would make the file report a change that is none.
test("SPEC's defaults agree with the store.get reads in their source files", () => {
  const { SettingsExport } = boot();
  const authoritative = readDefaults().obj;
  let checked = 0;
  for (const row of SettingsExport.SPEC) {
    const file = row.src.split(" ")[0];
    assert.ok(fs.existsSync(path.join(ROOT, file)), row.k + ": " + file + " exists");
    if (row.lane !== "json" || typeof row.def === "function") continue;
    if (Object.prototype.hasOwnProperty.call(authoritative, row.k)) {
      assert.deepEqual(row.def, authoritative[row.k], row.k + ": SPEC must mirror SettingsDefaults");
      continue;
    }
    const src = read(file);
    // Every read of the key in its file; a migration read (`, null)`) or a
    // named constant is not the boot default, so the literal reads must
    // include SPEC's value rather than each equal it.
    const re = new RegExp('store\\.get\\("' + row.k + '",\\s*([^)]+?)\\)', "g");
    const lits = [];
    for (let m; (m = re.exec(src));) { try { lits.push(JSON.parse(m[1].trim())); } catch (_) { /* a named constant or a nested read — skipped */ } }
    const evidence = lits.filter((l) => l !== null);   // `, null)` is a has-it-been-set probe, not a default
    if (!evidence.length) continue;
    assert.ok(evidence.some((l) => JSON.stringify(l) === JSON.stringify(row.def)), row.k + " default in " + file + ": reads " + JSON.stringify(evidence) + ", SPEC says " + JSON.stringify(row.def));
    checked++;
  }
  assert.ok(checked >= 20, "cross-checked " + checked + " literal defaults");
});

// ── THE GARAGE FILE, and reading either file back in ────────────────────────

const GARAGE = {
  "apex26.parts.mercedes": JSON.stringify({ wing: 3 }),
  "apex26.livery.ferrari": JSON.stringify("custom"),
  // REAL livery shapes, not placeholders: applyGarage now filters this array to
  // entries the garage can actually paint, so a fixture of bare numbers would
  // round-trip to [] and prove nothing about the round trip.
  "apex26.livery.custom.ferrari": JSON.stringify([
    { id: "custom_1", name: "Mine", c1: [0.8, 0, 0], c2: [1, 1, 1], stripe: [0, 0, 0] },
  ]),
  "apex26.setup.redbull": JSON.stringify({ arb: 2 }),
  // …and the same lesson for the custom team: `{ name: "X" }` has no `drivers`,
  // which applyGarage now refuses, so it would round-trip to nothing.
  "apex26.customTeam": JSON.stringify({ id: "custom", name: "X", drivers: [{ name: "You", code: "YOU", num: 99 }] }),
  "apex26.team": "4",
  "apex26.driver": "1",
};

test("the garage file carries what the player BUILT, and nothing else in the namespace", () => {
  const { garage } = boot({ disk: Object.assign({}, GARAGE, POISON) });
  const f = garage();
  assert.equal(f.format, "apex26-garage-v1");
  assert.deepEqual(Object.keys(f.garage).sort(),
    ["customTeam", "driver", "livery.custom.ferrari", "livery.ferrari", "parts.mercedes", "setup.redbull", "team"]);
  assert.equal(f.count, 7);
  assert.deepEqual(f.garage["parts.mercedes"], { wing: 3 });
  assert.deepEqual(f.garage["livery.custom.ferrari"],
    [{ id: "custom_1", name: "Mine", c1: [0.8, 0, 0], c2: [1, 1, 1], stripe: [0, 0, 0] }],
    "the export carries the paint job verbatim — the SAVE side filters nothing");
  // POISON put career, season, ghosts, tokens and TURN credentials in the same
  // namespace; the prefix allowlist is what keeps them out.
  const text = JSON.stringify(f).replace(/"excluded":"[^"]*"/, "");
  assert.ok(!/SECRET|career|season|ttlb|ghost|daily|spotify|nostr|wss:|crashStrikes/.test(text), "a garage file leaks nothing else");
  // And the settings file still does not carry the garage.
  const { collect } = boot({ disk: GARAGE });
  assert.ok(!/parts|"livery(?:\.[^"]*)?":|setup\.|customTeam/.test(JSON.stringify(collect("all")).replace(/"excluded":"[^"]*"/, "")));
});

test("#7937 m4: the garage file stops carrying a career's own setup sheet; an older garage file that has one still loads it", () => {
  const free = { arbF: 9, arbR: 3, rideF: 20, rideR: 70, brakeBias: 58 };
  const mine = { arbF: 4, arbR: 6, rideF: 25, rideR: 60, brakeBias: 56, seed: 4242 };
  const out = boot({ disk: { "apex26.setup.mercedes": JSON.stringify(free), "apex26.careerSetup.driver.0.mercedes": JSON.stringify(mine) } }).garage();
  assert.deepEqual(out.garage["setup.mercedes"], free);
  assert.equal(Object.keys(out.garage).some((k) => k.startsWith("careerSetup.")), false, "the sheet rides the CAREER file now (#7937 m1)");
  // A file written before m4 (the garage carried the sheet): the reader stays, so nothing in it is lost.
  const legacy = JSON.parse(JSON.stringify(out));
  legacy.garage["careerSetup.driver.0.mercedes"] = mine;
  legacy.garage["careerSetup.bad key"] = mine;              // not an id: skipped, as before
  const b = boot();
  const r = b.loadGarage(legacy);
  assert.equal(r.ok, true);
  assert.equal(r.skipped, 1);
  assert.deepEqual(JSON.parse(b.disk.get("apex26.setup.mercedes")), free, "the free-play choices come back unchanged");
  assert.deepEqual(JSON.parse(b.disk.get("apex26.careerSetup.driver.0.mercedes")), mine, "an old file's career choices and seed stamp still load");
  assert.equal(b.disk.has("apex26.careerSetup.bad key"), false);
});

test("an empty or blocked store still produces a valid garage file", () => {
  const f = boot().garage();
  assert.equal(f.format, "apex26-garage-v1");
  assert.deepEqual(f.garage, {});
  assert.equal(f.count, 0);
});

test("garage export recovers refused existing and cache-only writes without changing storage", () => {
  const b = boot({ realStore: true, denyWrites: true, disk: {
    "apex26.setup.mercedes": JSON.stringify({ arb: 2 }),
    "apex26.parts.ferrari": JSON.stringify({ wing: 3 }),
    "apex26.setup.corrupt": "invalid JSON",
  } });
  const s = b.GameStore.store;
  assert.equal(s.set("setup.mercedes", { arb: 6 }), false);
  assert.equal(s.set("setup.mercedes", 1n), false, "serialization refusal preserves the previous cached value");
  assert.equal(s.set("livery.custom.ferrari", JSON.parse(GARAGE["apex26.livery.custom.ferrari"])), false);
  assert.equal(s.set("parts.ferrari", undefined), false, "a refused removal is session state too");
  assert.equal(s.set("setup.corrupt", 1n), false, "serialization failure leaves the old disk bytes untouched");
  s.set("spotify.token", "SECRET");
  s.set("setup.invalid/id", { secret: "SECRET" });
  s.rawSet("setup.raw", "SECRET");
  const before = [...b.disk], revision = s.rev, failures = s.failedKeys();
  const file = b.garage();
  assert.deepEqual(file.garage, {
    "setup.mercedes": { arb: 6 },
    "livery.custom.ferrari": JSON.parse(GARAGE["apex26.livery.custom.ferrari"]),
  });
  assert.equal(file.count, 2);
  assert.ok(!JSON.stringify(file).includes("SECRET"), "both session and disk obey the export allowlist");
  assert.deepEqual([...b.disk], before, "export neither retries writes nor repairs malformed disk values");
  assert.equal(s.rev, revision);
  assert.deepEqual(s.failedKeys(), failures);
  b.SettingsExport.collectGarage().garage["setup.mercedes"].arb = 99;
  assert.equal(s.get("setup.mercedes").arb, 6, "the exported object does not alias the session cache");
});

test("loading a settings file writes the allowlist and refuses everything else", () => {
  const b = boot();
  const r = b.loadSettings({
    format: "apex26-settings-v1",
    settings: {
      audio: { volMusic: 0.8 },
      steering: { pace: 14, steerSchema: 9 },
      camera: { cockpitHalo: "1" },
      display: { gfxBackend: null },
      // Neither of these is in SPEC, and neither may be written.
      driving: { unlimitedBudget: true, somethingElse: 1 },
      garage: { "parts.mercedes": { wing: 9 } },
    },
  });
  assert.equal(r.ok, true);
  assert.equal(b.disk.get("apex26.volMusic"), "0.8");
  assert.equal(b.disk.get("apex26.pace"), "14");
  assert.equal(b.disk.get("apex26.cockpitHalo"), "1", "a raw-lane key is written as its bare string");
  assert.equal(b.disk.has("apex26.gfxBackend"), false, "null on the raw lane means UNSET, not the string 'null'");
  assert.equal(b.disk.get("apex26.unlimitedBudget"), "true", "unlimitedBudget IS in SPEC, so a file may carry it");
  assert.equal(b.disk.has("apex26.somethingElse"), false, "a key the allowlist never named is not written");
  assert.equal(b.disk.has("apex26.parts.mercedes"), false, "the settings loader never writes the garage");
  assert.equal(b.disk.has("apex26.steerSchema"), false, "a migration version is context, never written back");
});

test("a settings file of the wrong shape is refused whole, and a bad value skipped", () => {
  assert.equal(boot().loadSettings({ format: "apex26-garage-v1", settings: {} }).ok, false);
  assert.equal(boot().loadSettings(null).ok, false);
  const b = boot();
  const r = b.loadSettings({ format: "apex26-settings-v1", settings: { steering: { pace: "fast" }, audio: { volMusic: 0.3 } } });
  assert.equal(r.ok, true);
  assert.equal(r.skipped, 1, "a string where a number belongs is skipped, not written");
  assert.equal(b.disk.has("apex26.pace"), false);
  assert.equal(b.disk.get("apex26.volMusic"), "0.3", "and the rest of the file still applies");
});

test("an ALL file carries an object key's whole effective value; CHANGES only its moved fields (B·H11 hunt)", () => {
  const disk = { "apex26.holdMode": JSON.stringify({ throttle: "toggle", lookBack: "hold" }) };
  assert.deepEqual(boot({ disk }).collect("all").settings.a11y.holdMode, { throttle: "toggle", lookBack: "hold" },
    "ALL is every key's effective value: lookBack must not drop out");
  assert.deepEqual(boot({ disk }).collect("changes").settings.a11y.holdMode, { throttle: "toggle" }, "CHANGES keeps the diff");
});

test("gesture deadlines and the digital return rate survive backup and reset", () => {
  const phone = () => boot({ touch: true, mobile: true });
  const a = phone(), b = phone();
  a.pedals.setButtonProfile("boost", { activation: "quick", quickMs: 250, holdMs: 560, longHoldMs: 1600, doubleTapMs: 620 });
  a.GameStore.store.set("digitalRecenterRate", 6);
  const backup = a.collect("changes");
  assert.equal(backup.settings.steering.digitalRecenterRate, 6);
  assert.deepEqual(backup.settings.driving.touchButtonProfiles.buttons.boost,
    { activation: "quick", quickMs: 250, holdMs: 560, longHoldMs: 1600, doubleTapMs: 620 });
  b.loadSettings(backup);
  assert.equal(b.GameStore.store.get("digitalRecenterRate", 0), 6);
  assert.equal(b.pedals.buttonProfile("boost").holdMs, 560);
  assert.equal(b.SettingsExport.resetSettings("controls").ok, true);
  assert.equal(b.GameStore.store.get("digitalRecenterRate", 0), 0);
  assert.equal(b.pedals.buttonProfile("boost").holdMs, undefined);
});

test("SLIDE PAD arrows survive a backup file, replacing the receiver's own arrows", () => {
  const phone = () => boot({ touch: true, mobile: true });
  const pad = { v: 1, buttons: { left: { sliderEdge: "left" }, right: { sliderEdge: "right" } } };
  for (const mode of ["changes", "all"]) {
    const a = phone(), b = phone();
    for (const id of ["left", "right"]) {
      a.pedals.setButtonProfile(id, { sliderEdge: id });
      b.pedals.setButtonProfile(id, { start: 100, end: 100, adaptive: 1 });
    }
    assert.equal(b.loadSettings(JSON.parse(JSON.stringify(a.collect(mode)))).failed, 0);
    assert.deepEqual(b.GameStore.store.get("touchButtonProfiles"), pad, mode);
  }
});

const dockedTabletUA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
function bootDockableResponses(docked, tablet = true) {
  const b = boot({ touch: true, mobile: tablet, globals: {
    navigator: { userAgent: dockedTabletUA, maxTouchPoints: tablet ? 5 : 0 },
    document: { body: { classList: { contains: name => name === "desktop" && docked } } },
  } });
  return { ...b, dock: () => { docked = true; } };
}

test("button profile backups follow the tablet across docking, including a docked boot", () => {
  const tablet = bootDockableResponses(false);
  const touch = { v: 1, buttons: { boost: { activation: "quick", quickMs: 520 } } };
  const phone = responseMap(50);
  tablet.GameStore.store.set("touchButtonProfiles", touch);
  tablet.GameStore.store.set("phoneButtonProfiles", phone);
  tablet.GameStore.store.set("digitalRecenterRate", 6);
  tablet.GameStore.store.rawSet("gfxBackend", "wgx");
  const undocked = tablet.collect("changes");

  for (const target of [tablet, bootDockableResponses(true)]) {
    target.dock();
    target.pedals.setButtonProfile("boost", { activation: "quick", quickMs: 140 });
    assert.equal(target.pedals.buttonProfile("boost").quickMs, 140);
    target.GameStore.store.rawSet("gfxBackend", "glx");
    assert.equal(target.loadSettings(undocked).deviceSkipped, 1, "only the renderer is skipped");
    assert.equal(target.pedals.buttonProfile("boost").quickMs, 520);
    assert.deepEqual(target.GameStore.store.get("phoneButtonProfiles"), phone);
    assert.equal(target.GameStore.store.get("digitalRecenterRate"), 6);
    assert.equal(target.GameStore.store.raw("gfxBackend"), "glx");
  }

  const docked = tablet.collect("changes");
  const undockedTarget = bootDockableResponses(false);
  assert.equal(undockedTarget.loadSettings(docked).deviceSkipped, 1);
  assert.equal(undockedTarget.pedals.buttonProfile("boost").quickMs, 520);
  const sameUaMac = bootDockableResponses(true, false);
  assert.equal(sameUaMac.loadSettings(docked).deviceSkipped, 2);
  assert.equal(sameUaMac.GameStore.store.get("touchButtonProfiles"), undefined);
  assert.equal(sameUaMac.GameStore.store.get("phoneButtonProfiles"), undefined);
  const unknown = boot({ touch: true });
  assert.equal(unknown.loadSettings(docked).deviceSkipped, 2);
  assert.equal(unknown.GameStore.store.get("touchButtonProfiles"), undefined);
});

test("docked tablet button profile restores keep legacy safety and ALL unpin behavior", () => {
  const tablet = bootDockableResponses(true);
  const legacy = legacyResponseFile(responseMap(45));
  assert.equal(tablet.loadSettings(legacy).applied, 2);
  assert.deepEqual(tablet.GameStore.store.get("phoneButtonProfiles"), { ...responseMap(45), inherited: true });

  const oldDesktop = legacyResponseFile(responseMap(60), "changes", true);
  oldDesktop.device.userAgent = dockedTabletUA;
  assert.equal(tablet.loadSettings(oldDesktop).deviceSkipped, 1);
  assert.equal(tablet.loadSettings({ ...legacy, device: undefined }).deviceSkipped, 1);
  assert.equal(tablet.loadSettings({ ...legacy, device: { desktop: false, buttonProfileDesktop: "false" } }).deviceSkipped, 1);
  assert.deepEqual(tablet.GameStore.store.get("touchButtonProfiles"), responseMap(45));

  assert.equal(tablet.loadSettings(legacyResponseFile(null, "all")).applied, 2);
  assert.equal(tablet.GameStore.store.get("touchButtonProfiles"), undefined);
  assert.deepEqual(tablet.GameStore.store.get("phoneButtonProfiles"), { v: 1, buttons: {}, inherited: true });
  tablet.loadSettings(legacy);
  const donor = bootDockableResponses(false);
  const unset = donor.collect("all");
  assert.equal(unset.settings.driving.touchButtonProfiles, null);
  tablet.loadSettings(unset);
  assert.equal(tablet.GameStore.store.get("touchButtonProfiles"), undefined);
  assert.equal(tablet.GameStore.store.get("phoneButtonProfiles"), undefined);
});

test("touch response profiles keep each button independent across backups, imports and resets", () => {
  const phone = () => boot({ touch: true, mobile: true });
  const a = phone(), b = phone();
  const unset = a.collect("all");
  assert.equal(unset.settings.driving.touchButtonProfiles, null);
  a.pedals.setButtonProfile("gas", { press: "progressive", travel: 160, slide: "ease" });
  a.pedals.setButtonProfile("brake", { feedback: false, end: 73, holdEnd: 27, sliderEntry: "stay" });
  a.pedals.setButtonProfile("left", { travel: 50, adaptive: 15 });
  for (const mode of ["all", "changes"]) {
    const saved = a.collect(mode);
    assert.deepEqual(saved.settings.driving.touchButtonProfiles, {
      v: 1, buttons: { left: { travel: 50, adaptive: 10 }, gas: { press: "progressive", travel: 160, slide: "ease" }, brake: { feedback: false, end: 73, holdEnd: 27, sliderEntry: "stay" } },
    });
    b.loadSettings(saved);
    assert.equal(b.pedals.buttonProfile("right").travel, 90);
    assert.equal(b.pedals.buttonProfile("left").travel, 50);
    assert.equal(b.pedals.buttonProfile("left").adaptive, 10);
    b.pedals.setButtonProfile("left", { adaptive: null });
    assert.equal(b.pedals.buttonProfile("left").adaptive, undefined);
    assert.equal(b.pedals.buttonProfile("left").travel, 50);
    assert.equal(b.pedals.buttonProfile("brake").feedback, false);
    assert.equal(b.pedals.buttonProfile("brake").end, 73);
    assert.equal(b.pedals.buttonProfile("brake").holdEnd, 27);
    assert.equal(b.pedals.buttonProfile("brake").sliderEntry, "stay");
    assert.equal(b.pedals.level(b.pedals.buttonProfile("gas"), 80), 0.56);
    b.pedals.resetButtonProfile("left");
    assert.equal(b.pedals.buttonProfile("left").travel, 90);
    assert.equal(b.pedals.buttonProfile("gas").press, "progressive");
    const desktop = boot({ touch: true });
    desktop.loadSettings(saved);
    assert.equal(desktop.pedals.buttonProfile("gas").press, "instant");
  }
  b.loadSettings(unset);
  assert.equal(b.disk.has("apex26.touchButtonProfiles"), false);
  assert.equal(b.collect("changes").settings.driving?.touchButtonProfiles, undefined);
});

test("pedal response validation bounds finger travel, rejects unknown versions and inherits global slide", () => {
  const { pedals, GameStore, loadSettings, collect } = boot({ touch: true, mobile: true });
  GameStore.store.set("pedalSlide", "ease");
  assert.equal(pedals.buttonProfile("brake").slide, "ease");
  pedals.setButtonProfile("brake", { slide: "instant", travel: 250 });
  assert.equal(pedals.buttonProfile("brake").travel, 160);
  assert.equal(pedals.buttonProfile("brake").slide, "instant");
  const bad = collect("changes");
  bad.settings.driving.touchButtonProfiles = { v: 2, buttons: { gas: { travel: 50 } } };
  assert.equal(loadSettings(bad).skipped, 1);
  assert.equal(pedals.buttonProfile("brake").travel, 160);
  const malformed = collect("all");
  malformed.settings.driving.touchButtonProfiles = { v: 1, buttons: { gas: { travel: "fast" } } };
  assert.ok(loadSettings(malformed).skipped >= 1);
  assert.equal(pedals.buttonProfile("brake").travel, 160);
  assert.equal(pedals.buttonProfile("left").slide, "instant");
  pedals.setButtonProfile("brake", { slide: "inherit", travel: -100 });
  assert.equal(pedals.buttonProfile("brake").slide, "ease");
  assert.equal(pedals.buttonProfile("brake").travel, 40);
  assert.equal(pedals.level(pedals.buttonProfile("brake"), 0), 1);
  assert.equal(pedals.level(pedals.buttonProfile("brake"), 32), 0.5);
  assert.equal(pedals.level(pedals.buttonProfile("brake"), 100), pedals.MIN);
  pedals.setButtonProfile("gas", { press: "progressive", travel: 40 });
  const gas = pedals.buttonProfile("gas");
  assert.equal(pedals.level(gas, -20), pedals.MIN);
  assert.equal(pedals.level(gas, 40), 1);
  pedals.resetButtonProfile("brake");
  pedals.resetButtonProfile("gas");
  assert.equal(GameStore.store.get("touchButtonProfiles", null), null);
});

test("settings backups preserve the announcer switch and radio effects in both modes", () => {
  for (const mode of ["all", "changes"]) {
    const source = boot({ disk: { "apex26.announcer": "false", "apex26.radioFx": "0.35" } });
    const saved = source.collect(mode);
    assert.equal(saved.settings.audio.announcer, false);
    assert.equal(saved.settings.audio.radioFx, 0.35);
    const target = boot();
    target.loadSettings(saved);
    assert.equal(target.disk.get("apex26.announcer"), "false");
    assert.equal(target.disk.get("apex26.radioFx"), "0.35");
  }
  const defaults = boot().collect("all").settings.audio;
  assert.equal(defaults.announcer, true);
  assert.equal(defaults.radioFx, 1);
});

test("restoring default motion restores OS preference following", () => {
  const saved = boot().collect("all");
  assert.equal(saved.settings.a11y.motion, null);
  const target = boot({ disk: { "apex26.motion": '"reduce"' } });
  target.loadSettings(saved);
  assert.equal(target.GameStore.store.get("motion", null), null, "unset again: the key is removed, readers default to the OS");
  assert.notEqual(target.disk.get("apex26.motion"), '"reduce"');
  const bad = target.loadSettings({ format: "apex26-settings-v1", settings: {
    a11y: { motion: "unknown" }, driving: { steerMode: null },
  } });
  assert.equal(bad.skipped, 2, "only a nullable setting accepts null");
  // Legacy files still carry motion under appearance — applySettings aliases it.
  const legacy = boot({ disk: { "apex26.motion": '"auto"' } });
  legacy.loadSettings({ format: "apex26-settings-v1", settings: {
    appearance: { motion: "reduce" },
  } });
  assert.equal(legacy.disk.get("apex26.motion"), '"reduce"');
});

test("a refused raw reset is a storage failure that leaves nothing applied", () => {
  const target = boot({ disk: { "apex26.gfxBackend": "glx" }, store: { rawDel: () => false } });
  const result = target.loadSettings({ format: "apex26-settings-v1", device: { desktop: true }, settings: {
    display: { gfxBackend: null }, audio: { volMusic: 0.4 },
  } });
  assert.equal(result.failed, 1, "the UI must stay open instead of reloading");
  assert.equal(result.applied, 0, "one refusal undoes the whole import (#5005): nothing is half-applied");
  assert.equal(result.skipped, 0);
  assert.equal(target.disk.get("apex26.gfxBackend"), "glx");
  assert.equal(target.disk.has("apex26.volMusic"), false, "the volume write that did land is put back");
});

test("#5005: on the real store one refused write undoes the import in memory and on disk, and unset keys stay unset", () => {
  const seed = { "apex26.volSfx": "0.2", "apex26.gfxBackend": "glx" };
  const target = boot({ realStore: true, disk: seed });
  const ls = target.sb.localStorage, setItem = ls.setItem;
  ls.setItem = (k, v) => { if (k === "apex26.volMusic") throw Object.assign(new Error("quota refused"), { name: "QuotaExceededError" }); setItem(k, v); };
  const result = target.loadSettings({ format: "apex26-settings-v1", settings: {
    audio: { sfx: false, volSfx: 0.9, volMusic: 0.4 }, display: { gfxBackend: "tlx" },
  } });
  assert.equal(result.applied, 0);
  assert.ok(result.failed >= 1);
  assert.deepEqual(Object.fromEntries(target.disk), seed);
  const s = target.GameStore.store;
  assert.equal(s.get("volSfx", 1), 0.2);
  assert.equal(s.raw("apex26.gfxBackend"), "glx");
  assert.equal(s.getStored("sfx"), undefined, "never set before the import, so not written out as a default after it");
  assert.equal(s.getStored("volMusic"), undefined, "the refused value does not live on in memory either");
});

test("the failed preference and rollback are identified without exposing their values", () => {
  const b = boot({ realStore: true, disk: { "apex26.sound": "true" } });
  const ls = b.sb.localStorage, set = ls.setItem;
  ls.setItem = (k, v) => {
    if (k === "apex26.volMusic" || (k === "apex26.sound" && v === "true")) throw Error("refused");
    set(k, v);
  };
  const r = b.loadSettings({ format: "apex26-settings-v1", settings: { audio: { sound: false, volMusic: 0.2 } } });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "Some preferences could not be restored.");
  assert.deepEqual(r.rows, [
    { section: "settings", key: "volMusic", status: "failed", reason: "write refused" },
    { section: "settings", key: "sound", status: "failed", reason: "rollback refused" },
  ]);
  assert.equal(b.disk.get("apex26.sound"), "false");
});

test("rollback restores the absence of a raw override when its shipped default exists", () => {
  const target = boot({ realStore: true, globals: {
    SettingsDefaults: { has: k => k === "gfxBackend", get: () => "three" }
  } });
  const ls = target.sb.localStorage, set = ls.setItem;
  ls.setItem = (k, v) => { if (k === "apex26.volMusic") throw Error("refused"); set(k, v); };
  const r = target.loadSettings({ format: "apex26-settings-v1", device: { desktop: true },
    settings: { display: { gfxBackend: "webgl2" }, audio: { volMusic: 0.3 } } });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "Preferences were not changed.");
  assert.equal(target.disk.has("apex26.gfxBackend"), false);
});

test("throwing storage is reported as failed for settings and garage imports", () => {
  const fail = () => { throw new Error("storage unavailable"); };
  const target = boot({ store: { set: fail, rawSet: fail, rawDel: fail } });
  const settings = target.loadSettings({ format: "apex26-settings-v1", device: { desktop: true }, settings: {
    audio: { volMusic: 0.4 }, camera: { cockpitHalo: "0" }, display: { gfxBackend: null },
  } });
  assert.equal(settings.ok, false);
  assert.equal(settings.failed, 3);
  assert.equal(settings.applied, 0);
  assert.equal(settings.reason, "Some preferences could not be restored.");
  assert.deepEqual(settings.rows.filter(r => r.reason === "write refused").map(r => r.key).sort(),
    ["cockpitHalo", "gfxBackend", "volMusic"]);
  const garage = target.loadGarage({ format: "apex26-garage-v1", garage: { "parts.mercedes": { wing: 3 } } });
  assert.deepEqual(garage, { ok: false, applied: 0, skipped: 0, failed: 1, reason: "storage refused — 1 not saved" },
    "a rolled-back garage file did not load (#11000 G268)");
});

test("a difficulty the ladder does not name is skipped, not stored", () => {
  // typeOk() passes any string where the default is a string, so an imported
  // file carrying `"difficulty": "medium"` reached the store and game.js's
  // DIFF[difficulty] read undefined on the next race (every AI tick threw).
  // The row's `oneOf` is the allowlist; game.js also falls back to normal.
  const b = boot();
  const r = b.loadSettings({ format: "apex26-settings-v1", settings: { driving: { difficulty: "medium" }, audio: { volMusic: 0.3 } } });
  assert.equal(r.ok, true);
  assert.equal(r.skipped, 1, "an unknown difficulty is skipped, not written");
  assert.equal(b.disk.has("apex26.difficulty"), false);
  assert.equal(b.disk.get("apex26.volMusic"), "0.3", "and the rest of the file still applies");
  const r2 = b.loadSettings({ format: "apex26-settings-v1", settings: { driving: { difficulty: "easy" } } });
  assert.equal(r2.skipped, 0);
  assert.equal(b.disk.get("apex26.difficulty"), JSON.stringify("easy"), "a named level still round-trips");
});

test("an invalid HUD reference size cannot replace the remembered gear row or abort other imports", () => {
  const kept = { hud: 100, bot: 70 };
  for (const [hud, bot] of [
    [{ toString: null }, 80], ["100", 80], [[100], 80], [NaN, 80], [Infinity, 80],
    [100, "70"], [100, NaN], [100, Infinity], [100, { toString: null }], [100, [70]],
  ]) {
    const b = boot({ disk: { "apex26.hudBotKeep": JSON.stringify(kept) } });
    const r = b.loadSettings({ format: "apex26-settings-v1", settings: { display: {
      hudBotKeep: { hud, bot }, hudBtnOpacity: 75,
    } } });
    assert.deepEqual([r.applied, r.skipped], [1, 1]);
    assert.deepEqual(JSON.parse(b.disk.get("apex26.hudBotKeep")), kept);
    assert.equal(b.disk.get("apex26.hudBtnOpacity"), "75");
  }
});

test("a hudBotKeep outside the BUTTON SIZE writer's shape is skipped, a real one still round-trips (#11304 H1)", () => {
  // def: null and no normalize let typeOk pass any shape; scale.js wrote bot/100 straight into --hud-bot-keep,
  // and a bot of -5 under the current HUD SIZE shrank the gear row to the fit's 0.4 floor.
  const bad = [{ hud: 100, bot: -5 }, { hud: 100, bot: 0 }, { hud: 100, bot: 120 }, { hud: 100, bot: "80" }, { hud: 900, bot: 80 }, [100, 80], 5];
  for (const v of bad) {
    const b = boot();
    const r = b.loadSettings({ format: "apex26-settings-v1", settings: { display: { hudBotKeep: v } } });
    assert.equal(r.skipped, 1, JSON.stringify(v));
    assert.equal(b.disk.has("apex26.hudBotKeep"), false, JSON.stringify(v));
  }
  for (const good of [{ hud: 115, bot: 92 }, { hud: 100, bot: 30 }]) {   // 30: a narrow window's unfloored capBot
    const b = boot();
    const r = b.loadSettings({ format: "apex26-settings-v1", settings: { display: { hudBotKeep: good } } });
    assert.equal(r.skipped, 0, JSON.stringify(good));
    assert.deepEqual(JSON.parse(b.disk.get("apex26.hudBotKeep")), good);
  }
});

test("the difficulty allowlist is exactly PhysicsConsts.DIFF's ladder", () => {
  const row = boot().SettingsExport.SPEC.find((r) => r.k === "difficulty");
  const src = fs.readFileSync(path.join(ROOT, "js/physics/consts.js"), "utf8");
  const ctx = vm.createContext({ window: {} });
  vm.runInContext(src, ctx, { filename: absSrc("js/physics/consts.js") });
  assert.deepEqual(Array.from(row.oneOf), Object.keys(ctx.window.PhysicsConsts.DIFF), "SPEC's oneOf must name every DIFF level and nothing else");   // Array.from: vm arrays are another realm's Array
});

test("loading a garage file writes garage-shaped keys only", () => {
  const b = boot();
  const r = b.loadGarage({
    format: "apex26-garage-v1",
    garage: {
      "parts.mercedes": { wing: 3 },
      "livery.custom.ferrari": [1],
      customTeam: { id: "custom", name: "X", drivers: [{ code: "YOU" }] },
      "career.driver.0": { money: 99 },
      "spotify.token": "SECRET",
      "../escape": 1,
    },
  });
  assert.equal(r.ok, true);
  assert.equal(r.applied, 3);
  assert.equal(r.skipped, 3);
  assert.equal(b.disk.has("apex26.career.driver.0"), false, "a career save cannot ride in on a garage file");
  assert.equal(b.disk.has("apex26.spotify.token"), false);
  assert.equal(b.disk.has("apex26.../escape"), false);
  assert.equal(boot().loadGarage({ format: "apex26-settings-v1", garage: {} }).ok, false, "the two files are not interchangeable");
});

test("a file round-trips: save it, load it into a fresh store, get the same values", () => {
  const disk = {
    "apex26.volMusic": "0.8",
    "apex26.radioVoice": "true",
    "apex26.volRadio": "0.4",
    "apex26.voiceTune": JSON.stringify({ control: { name: "Daniel", rate: 1.2, pitch: 0.9 } }),
    "apex26.pace": "14",
    "apex26.cockpitHalo": "1",
    "apex26.camTuneTrack": JSON.stringify({ monza: { modes: { chase: { dist: 3 } } } }),
    "apex26.camTuneCar": JSON.stringify({ mclaren: { comfort: { bob: 0.2 } } }),
    "apex26.motionBlur": "7",
    "apex26.speedLines": "4",
  };
  const saved = boot({ disk }).collect("all");
  assert.equal(saved.settings.audio.radioVoice, true);
  assert.equal(saved.settings.audio.volRadio, 0.4);
  const b2 = boot();
  const r = b2.loadSettings(saved);
  assert.equal(r.ok, true);
  assert.equal(b2.disk.get("apex26.volMusic"), "0.8");
  assert.equal(b2.disk.get("apex26.radioVoice"), "true");
  assert.equal(b2.disk.get("apex26.volRadio"), "0.4");
  assert.deepEqual(JSON.parse(b2.disk.get("apex26.voiceTune")),
    { control: { name: "Daniel", rate: 1.2, pitch: 0.9 } });
  assert.equal(b2.disk.get("apex26.pace"), "14");
  assert.equal(b2.disk.get("apex26.cockpitHalo"), "1");
  assert.deepEqual(JSON.parse(b2.disk.get("apex26.camTuneTrack")), { monza: { modes: { chase: { dist: 3 } } } });
  assert.deepEqual(JSON.parse(b2.disk.get("apex26.camTuneCar")), { mclaren: { comfort: { bob: 0.2 } } });
  assert.equal(b2.disk.get("apex26.motionBlur"), "7");
  assert.equal(b2.disk.get("apex26.speedLines"), "4");
  const g1 = boot({ disk: GARAGE }).garage();
  const b3 = boot();
  assert.equal(b3.loadGarage(g1).applied, 7);
  assert.deepEqual(b3.garage().garage, g1.garage, "the garage file is its own fixed point");
});

/* A garage FILE is player input, and until now only its KEYS were checked. */

test("a malformed custom livery cannot reach the garage screen", () => {
  // buildLiveryOptions paints every row's swatch with cssCol(liv.c1), and
  // cssCol reads c[0] on whatever it is handed — so ONE entry without c1 threw
  // there and the LIVERY tab rendered nothing. A hand-edited, truncated or
  // half-merged file is the realistic way in, and this loader is the only door.
  const b = boot();
  const good = { id: "custom_1", name: "Keep", c1: [1, 0, 0], c2: [0, 0, 1], stripe: [1, 1, 1], finShape: "none" };
  const r = b.loadGarage({
    format: "apex26-garage-v1",
    garage: {
      "livery.custom.mclaren": [
        good,
        "oops",                                   // a bare string
        null,
        { id: "no_colours" },                     // the exact crash: no c1/c2
        { id: "bad_c1", c1: "red", c2: [0, 0, 1] },
        { c1: [1, 1, 1], c2: [0, 0, 0] },         // no id to key a cache on
        { id: "short", c1: [1, 0], c2: [0, 0, 1] },
        { id: "nan", c1: [1, 0, NaN], c2: [0, 0, 1] },
      ],
    },
  });
  assert.equal(r.ok, true);
  const kept = JSON.parse(b.disk.get("apex26.livery.custom.mclaren"));
  assert.equal(kept.length, 1, "only the sound paint job survives");
  assert.equal(kept[0].id, "custom_1");
  assert.deepEqual(kept[0].c1, [1, 0, 0], "and it survives intact, not sanitised into something else");
  assert.deepEqual(kept[0].stripe, [1, 1, 1], "optional colours are kept");
  assert.equal(kept[0].finShape, "none", "so are pills");
  // The property the crash needed: every stored entry answers cssCol.
  for (const l of kept) for (const c of [l.c1, l.c2]) {
    assert.ok(Array.isArray(c) && c.length >= 3 && c.every((n) => typeof n === "number" && isFinite(n)));
  }
});

// M26: the import was shape-checked but not BOUNDED, and enum-typed fields index plain objects.
const garageLiveries = (b, list) => {
  const r = b.loadGarage({ format: "apex26-garage-v1", garage: { "livery.custom.mclaren": list } });
  assert.equal(r.ok, true);
  return JSON.parse(b.disk.get("apex26.livery.custom.mclaren") || "[]");
};
const sound = (id, extra = {}) => Object.assign({ id, c1: [1, 0, 0], c2: [0, 0, 1] }, extra);

test("M26: an enum pill that names an Object.prototype member is dropped, not stored", () => {
  // Car3D finOf / FINISH_SURFACE and LiveryTex NUM_FONTS index plain tables: "constructor" resolved to an
  // inherited function and threw in every build of that team.
  const kept = garageLiveries(boot(), [sound("custom_1", { finShape: "constructor", numFont: "__proto__", finish: "toString", stripe: [1, 1, 1] })]);
  assert.equal(kept.length, 1, "the livery itself survives");
  for (const k of ["finShape", "numFont", "finish"]) assert.equal(Object.hasOwn(kept[0], k), false, k + " is dropped");
  assert.deepEqual(kept[0].stripe, [1, 1, 1], "its colours are untouched");
});

test("M26: the 32-livery cap is gone — the garage has none, the file-size gate is the bound", () => {
  const list = Array.from({ length: 500 }, (_, i) => sound("custom_" + i));
  const kept = garageLiveries(boot(), list);
  assert.equal(kept.length, 500, "33+ liveries survive");
  assert.equal(kept[499].id, "custom_499");
});

test("a garage file reports the livery rows it could not keep, never drops them quietly", () => {
  const b = boot();
  const list = [sound("a"), { id: "bad", c1: [1, 0], c2: [0, 0, 1] }, sound("b"), null, sound("c")];
  const r = b.loadGarage({ format: "apex26-garage-v1", garage: { "livery.custom.mclaren": list } });
  assert.equal(r.droppedLiveries, 2);
  assert.equal(JSON.parse(b.disk.get("apex26.livery.custom.mclaren")).length, 3);
  assert.equal(b.loadGarage({ format: "apex26-garage-v1", garage: { "livery.custom.mclaren": [sound("a")] } }).droppedLiveries, undefined, "a clean file adds no field");
});

test("garage import repairs catalog and sibling id collisions and remaps the selected paint", () => {
  const b = boot({ globals: {
    Teams: { LIST: [{ id: "mclaren" }], byId: () => undefined },
    Liveries: { forTeam: () => [{ id: "default" }, { id: "special" }] },
  } });
  const rows = [sound("default", { c1: [1, 0, 1] }), sound("same"), sound("same", { c1: [0, 1, 0] }), sound("unique")];
  const r = b.loadGarage({ format: "apex26-garage-v1", garage: {
    "livery.mclaren": "default",
    "livery.custom.mclaren": rows,
  } });
  const kept = JSON.parse(b.disk.get("apex26.livery.custom.mclaren"));
  assert.equal(r.remappedLiveries, 2);
  assert.deepEqual(kept.map((l) => l.id), ["default_imported", "same", "same_imported", "unique"]);
  assert.equal(JSON.parse(b.disk.get("apex26.livery.mclaren")), "default_imported");
  assert.deepEqual(kept[0].c1, [1, 0, 1], "the selected imported paint remains reachable");
  const sibling = b.loadGarage({ format: "apex26-garage-v1", garage: {
    "livery.mclaren": "same", "livery.custom.mclaren": [sound("same"), sound("same", { c1: [0, 1, 0] })],
  } });
  assert.equal(sibling.remappedLiveries, 1);
  assert.equal(JSON.parse(b.disk.get("apex26.livery.mclaren")), "same", "the first previously-resolvable sibling keeps selection");

  const reserved = boot({ globals: {
    Teams: { LIST: [{ id: "mclaren" }], byId: () => undefined }, Liveries: { forTeam: () => [{ id: "default" }] },
  } });
  reserved.loadGarage({ format: "apex26-garage-v1", garage: {
    "livery.mclaren": "default_imported",
    "livery.custom.mclaren": [sound("default"), sound("default_imported", { c1: [0, 1, 0] })],
  } });
  const once = reserved.garage();
  const saved = once.garage["livery.custom.mclaren"];
  assert.deepEqual(saved.map((l) => l.id), ["default_imported_2", "default_imported"]);
  assert.equal(once.garage["livery.mclaren"], "default_imported", "repair cannot steal a later valid selected id");
  const fresh = boot({ globals: {
    Teams: { LIST: [{ id: "mclaren" }], byId: () => undefined }, Liveries: { forTeam: () => [{ id: "default" }] },
  } });
  fresh.loadGarage(once);
  assert.deepEqual(fresh.garage().garage, once.garage, "a repaired garage export is a deterministic import fixed point");
});

test("garage import repairs dangling selections against imported or current custom rows", () => {
  const globals = { Teams: { LIST: [{ id: "mclaren" }], byId: () => undefined }, Liveries: { forTeam: () => [{ id: "default" }] } };
  const b = boot({ globals, disk: {
    "apex26.livery.custom.mclaren": JSON.stringify([sound("current")]),
  } });
  b.loadGarage({ format: "apex26-garage-v1", garage: { "livery.mclaren": "current" } });
  assert.equal(JSON.parse(b.disk.get("apex26.livery.mclaren")), "current", "selected-only import sees current customs");
  b.loadGarage({ format: "apex26-garage-v1", garage: { "livery.mclaren": "gone" } });
  assert.equal(JSON.parse(b.disk.get("apex26.livery.mclaren")), "default", "selected-only dangling id falls back coherently");
  b.loadGarage({ format: "apex26-garage-v1", garage: {
    "livery.custom.mclaren": [sound("new")], "livery.mclaren": "stale_v3",
  } });
  assert.equal(JSON.parse(b.disk.get("apex26.livery.mclaren")), "default", "an imported list cannot retain stale selection metadata");

  const customOnly = boot({ globals, disk: {
    "apex26.livery.mclaren": JSON.stringify("old"),
    "apex26.livery.custom.mclaren": JSON.stringify([sound("old")]),
  } });
  customOnly.loadGarage({ format: "apex26-garage-v1", garage: {
    "livery.custom.mclaren": [sound("new")],
  } });
  assert.equal(JSON.parse(customOnly.disk.get("apex26.livery.mclaren")), "default",
    "custom-only replacement stages a coherent selection instead of leaving old dangling");
});

test("duplicate-id repair stays deterministic for a large admitted custom list", () => {
  const b = boot({ globals: {
    Teams: { LIST: [{ id: "mclaren" }], byId: () => undefined }, Liveries: { forTeam: () => [{ id: "default" }] },
  } });
  const rows = Array.from({ length: 5000 }, () => sound("repeat"));
  const r = b.loadGarage({ format: "apex26-garage-v1", garage: { "livery.custom.mclaren": rows } });
  const kept = JSON.parse(b.disk.get("apex26.livery.custom.mclaren"));
  assert.equal(r.remappedLiveries, 4999);
  assert.equal(new Set(kept.map((l) => l.id)).size, rows.length);
  assert.deepEqual(kept.slice(0, 4).map((l) => l.id), ["repeat", "repeat_imported", "repeat_imported_2", "repeat_imported_3"]);
  assert.equal(kept.at(-1).id, "repeat_imported_4999");
});

test("M26: a livery id longer than 64 characters is dropped", () => {
  const kept = garageLiveries(boot(), [sound("a".repeat(64)), sound("a".repeat(65))]);
  assert.deepEqual(kept.map((l) => l.id.length), [64]);
});

test("M26: livery colours are clamped to 0..1", () => {
  const kept = garageLiveries(boot(), [sound("custom_1", { c1: [2.0, -5, 0.5], stripe: [1e9, 0, 1] })]);
  assert.deepEqual(kept[0].c1, [1, 0, 0.5]);
  assert.deepEqual(kept[0].stripe, [1, 0, 1]);
});

test("a garage value of the wrong shape is skipped, not written", () => {
  const b = boot();
  const r = b.loadGarage({
    format: "apex26-garage-v1",
    garage: {
      "livery.custom.ferrari": "not-an-array",
      "livery.mclaren": { id: "obj" },   // the fitted id is a string
      "parts.alpine": [1, 2, 3],         // a build is an object, not a list
      "setup.haas": null,
    },
  });
  assert.equal(r.ok, true);
  assert.equal(r.applied, 0, "none of those four are writable shapes");
  assert.equal(r.skipped, 4);
  for (const k of ["livery.custom.ferrari", "livery.mclaren", "parts.alpine", "setup.haas"]) {
    assert.equal(b.disk.has("apex26." + k), false, k + " must not be written");
  }
});

test("a sound garage file still loads whole", () => {
  // The filter must not start rejecting liveries the game would happily paint.
  // NOTE the customTeam here. This fixture used to read `{ name: "X" }` and
  // assert it applied — a team with no `drivers`, which is precisely the shape
  // that took boot down (see the four-singles test below). The suite's own idea
  // of "sound" contained the defect, which is most of why it survived.
  const b = boot();
  const liv = { id: "custom_9", name: "Mine", c1: [0.1, 0.2, 0.3], c2: [1, 1, 0],
                noseStripe: [0, 0, 0], spineHeight: "dorsal", wingCarbon: "carbon" };
  const team = { id: "custom", name: "X", drivers: [{ name: "You", code: "YOU", num: 99 }] };
  const r = b.loadGarage({
    format: "apex26-garage-v1",
    garage: { "livery.custom.mclaren": [liv], "livery.mclaren": "custom_9",
              "parts.mclaren": { wing: 3 }, customTeam: team },
  });
  assert.equal(r.skipped, 0, "nothing sound is skipped");
  assert.equal(r.applied, 4);
  assert.deepEqual(JSON.parse(b.disk.get("apex26.livery.custom.mclaren")), [liv], "kept verbatim");
  assert.deepEqual(JSON.parse(b.disk.get("apex26.customTeam")), team, "a real team is kept verbatim");
});

// THE FOUR SINGLES WERE THE ONE FAMILY THAT KEPT WHATEVER SHAPE IT ARRIVED IN.
// The liveries above have been shape-checked since the file was written, under
// a header saying a file is player input and the garage does not defend itself.
// `team`, `driver`, `customTeam` and `customLogo` fell through to a bare
// `return v` — and all four are read by code that defends itself no better:
// `team` indexes Teams.LIST, and `customTeam` is pushed into it whole, where
// SaveMigrate's seasonRoster() does `team.drivers.forEach(...)` at BOOT. So a
// garage file — the feature's own "LOAD GARAGE FILE" button — could hand the
// next start a TypeError before the menu painted. Same family as the
// `DIFF[difficulty]` crash of the same day, one door further out.
test("the four garage singles are shape-checked like the liveries", () => {
  const b = boot();
  const r = b.loadGarage({
    format: "apex26-garage-v1",
    garage: {
      team: "abc",                 // indexes Teams.LIST — "abc" passes < 0 || >= len
      driver: { oops: true },
      customTeam: {},              // pushed into Teams.LIST; .drivers.forEach() at boot
      customLogo: 7,
    },
  });
  assert.equal(r.ok, true, "the file is still a file — bad VALUES are skipped, not the lot");
  assert.equal(r.applied, 0);
  assert.equal(r.skipped, 4);
  for (const k of ["team", "driver", "customTeam", "customLogo"]) {
    assert.equal(b.disk.has("apex26." + k), false, k + " must not be written");
  }
  // …and the sound spellings of the same four still write.
  const b2 = boot();
  const good = { id: "custom", name: "Mine", drivers: [{ name: "You", code: "YOU", num: 7 }] };
  const r2 = b2.loadGarage({
    format: "apex26-garage-v1",
    garage: { team: 4, driver: 1, customTeam: good, customLogo: "data:image/png;base64,AA" },
  });
  assert.equal(r2.applied, 4, "a real garage file is untouched by the guard");
  assert.equal(r2.skipped, 0);
  assert.equal(JSON.parse(b2.disk.get("apex26.team")), 4);
});

// A SHAPE-SOUND TEAM CAN STILL CARRY A PAYLOAD. The shape check above keeps
// boot alive; it said nothing about what the fields HOLD. The customize dialog
// caps every field as it is typed (custom-team.js clean()), so the only way to
// a 5 000-character driver name, markup in a team name or a car number of 1e9
// was this door. aria-state.js paintOnOff once wrote such a name back through
// innerHTML (stored XSS, 2026-09-24) — escaped now; this is the second wall.
test("an imported custom team is rebuilt to the dialog's own limits", () => {
  const b = boot({ teams: true });
  const evil = {
    id: "not-custom", custom: false, tier: 99, engine: "E".repeat(500),
    name: "<img src=x onerror=alert(1)>" + "A".repeat(5000),
    short: "\u202eabcdefg", color: [5, -1, "x"], stats: { speed: 1e9 },
    livery: { finShape: "<script>" + "x".repeat(100), nested: { a: 1 }, stripe: [2, 0, 0] },
    extra: "<svg onload=alert(1)>",
    drivers: [
      { name: "\u0000Evil\u0007 <b>Name</b>" + "Z".repeat(100), code: "<script>", num: 1e9, onclick: "x" },
      { name: 42, code: null, num: -5.4 },
      { name: "Third", code: "TRD", num: 3 },
      null,
    ],
  };
  const r = b.loadGarage({ format: "apex26-garage-v1", garage: { customTeam: evil } });
  assert.equal(r.applied, 1, "a shape-sound team is written, repaired");
  const t = JSON.parse(b.disk.get("apex26.customTeam"));
  assert.equal(t.id, "custom", "the id syncCustomTeam() splices on is forced");
  assert.equal(t.custom, true);
  assert.deepEqual(Object.keys(t).sort(),
    ["color", "color2", "custom", "drivers", "engine", "id", "livery", "name", "short", "stats", "tier"],
    "unknown keys are dropped — only what the dialog writes survives");
  assert.ok(t.name.length <= 22 && t.name.startsWith("<img"), `name capped at 22: ${t.name}`);
  assert.equal(t.short, "ABCD", "short: bidi override stripped, capped at 4, upper-cased");
  assert.ok(t.engine.length <= 16);
  assert.equal(t.tier, 2);
  assert.deepEqual(t.color, [0.13, 0.79, 0.85], "a non-numeric colour falls back");
  assert.equal(t.stats.speed, 100, "stats clamp to 0..100");
  assert.ok(t.livery.finShape.length <= 32);
  assert.equal("nested" in t.livery, false, "nothing nested survives in a livery");
  assert.deepEqual(t.livery.stripe, [1, 0, 0], "rgb clamps to 0..1");
  assert.equal(t.drivers.length, 2, "the roster is bounded (a team has two seats)");
  const [d0, d1] = t.drivers;
  assert.deepEqual(Object.keys(d0).sort(), ["code", "name", "num"]);
  assert.ok(!/[\u0000-\u001f]/.test(d0.name), "control characters are stripped");
  assert.ok(d0.name.length <= 22 && d0.name.startsWith("Evil"), d0.name);
  assert.equal(d0.code, "<SC", "code capped at 3");
  assert.equal(d0.num, 99, "num clamps to 0..99");
  assert.equal(d1.name, "Your Name", "a non-string name falls back");
  assert.equal(d1.code, "YOU");
  assert.equal(d1.num, 0, "a negative num clamps to 0 as an integer");
  assert.ok(Number.isInteger(d1.num));
});

test("customLogo accepts only data:image/(png|jpeg|webp);base64 with a length cap", () => {
  const b = boot();
  const bad = b.loadGarage({
    format: "apex26-garage-v1",
    garage: {
      customLogo: "javascript:alert(1)",
      // also reject oversized payloads
    },
  });
  assert.equal(bad.applied, 0);
  assert.equal(bad.skipped, 1);
  const huge = "data:image/png;base64," + "A".repeat(400001);
  const over = b.loadGarage({ format: "apex26-garage-v1", garage: { customLogo: huge } });
  assert.equal(over.applied, 0, "over-cap data URL is skipped");
  const ok = b.loadGarage({
    format: "apex26-garage-v1",
    garage: { customLogo: "data:image/webp;base64,AAAA" },
  });
  assert.equal(ok.applied, 1);
  assert.equal(JSON.parse(b.disk.get("apex26.customLogo")), "data:image/webp;base64,AAAA");
});

test("an unknown Active Aero mode cannot displace AUTO on settings import", () => {
  const target = boot({ realStore: true, disk: { "apex26.aeroMode": '"auto"' } });
  const load = driving => target.loadSettings({ format: "apex26-settings-v1", settings: { driving } });
  const result = load({ aeroMode: "automatic", manual: true });
  assert.deepEqual([result.applied, result.skipped], [1, 1]);
  assert.equal(target.disk.get("apex26.manual"), "true");
  assert.equal(target.disk.get("apex26.aeroMode"), '"auto"');
  for (const aeroMode of ["manual", "auto"]) {
    assert.equal(load({ aeroMode }).applied, 1);
    assert.equal(target.disk.get("apex26.aeroMode"), JSON.stringify(aeroMode));
  }
  assert.equal(target.SettingsExport.resetSettings("driving").ok, true);
  const restarted = boot({ realStore: true, disk: Object.fromEntries(target.disk) });
  assert.equal(restarted.disk.get("apex26.aeroMode"), undefined);
});

test("steerMode / hudProfile / drivingLine rows carry oneOf allowlists", () => {
  const { SettingsExport } = boot();
  const byK = Object.fromEntries(SettingsExport.SPEC.map((r) => [r.k, r]));
  assert.deepEqual(Array.from(byK.steerMode.oneOf), ["tilt", "buttons", "touch"]);
  assert.deepEqual(Array.from(byK.hudProfile.oneOf), ["minimal", "standard", "broadcast"]);
  assert.deepEqual(Array.from(byK.drivingLine.oneOf), ["off", "corner", "full"]);
  assert.deepEqual(Array.from(byK.aeroMode.oneOf), ["manual", "auto"]);
});

// SAVES & DATA dropped TEXT SIZE, HIGH CONTRAST and SPEED UNITS (and the
// flyby shots / loading card) because nobody added their SPEC rows. Every
// store key APPEARANCE owns must be allowlisted, and a changed one must
// survive the round trip.
test("touch layouts round-trip complete signed placement and independent control styling in both backup modes", () => {
  const bag = {
    tilt: { L: { x: 0, y: 0 }, R: { x: 0, y: 0 } },
    buttons: { L: { x: -0.02, y: 0.1 }, R: { x: 0.4, y: -0.01 }, gap: 18, layout: "pedal-row",
      controls: { "btn-throttle": { size: 130, shape: "round" }, "btn-brake": { shape: "square" } } },
    touch: { L: { x: 0, y: 0 }, R: { x: 0, y: 0 } },
  };
  const a = boot({ mobile: true, disk: { "apex26.dockLayout": JSON.stringify(bag) } });
  for (const mode of ["all", "changes"]) {
    const f = a.collect(mode), b = boot({ mobile: true });
    assert.deepEqual(f.settings.driving.dockLayout, bag);
    assert.equal(b.loadSettings(f).ok, true);
    assert.deepEqual(b.collect(mode).settings.driving.dockLayout, bag);
  }

  const defaults = boot({ mobile: true });
  assert.equal(defaults.collect("all").settings.driving.dockLayout, null);
  assert.equal(defaults.collect("changes").settings.driving?.dockLayout, undefined);
  const legacy = { buttons: { L: { x: 0.12, y: 0.15 } } };
  const loadDock = raw => a.loadSettings({ ...defaults.collect("changes"), settings: { driving: { dockLayout: raw } } });
  assert.equal(loadDock(legacy).applied, 1);
  const imported = a.collect("all").settings.driving.dockLayout.buttons;
  assert.deepEqual(imported, { L: legacy.buttons.L, R: { x: 0, y: 0 } });
  for (const bad of [[], "broken", { retired: {} }, { v: 500, buttons: {} }]) assert.equal(loadDock(bad).skipped, 1);
  assert.deepEqual(a.collect("all").settings.driving.dockLayout.buttons, imported);
  assert.equal(loadDock(null).applied, 1);
  assert.equal(a.collect("changes").settings.driving?.dockLayout, undefined);
});

test("every APPEARANCE store key is in SPEC and round-trips", () => {
  const src = read("js/ui/appearance-opts.js");
  const keys = [...src.matchAll(/const K_[A-Z_]+ = "([A-Za-z]+)"/g)].map((m) => m[1]);
  assert.ok(keys.length >= 8, "found appearance-opts.js's K_* keys: " + keys.join(", "));
  // Store non-default values so CHANGES includes them (shipped: normal / standard contrast).
  const { SettingsExport, collect } = boot({ disk: {
    "apex26.textSize": JSON.stringify("larger"), "apex26.uiContrast": JSON.stringify("high"),
    "apex26.titleArt": JSON.stringify("medium"), "apex26.menuWash": JSON.stringify("medium"),
    "apex26.speedUnits": JSON.stringify("mph"), "apex26.ldCard": JSON.stringify({ scale: 1.2, x: 4, y: -3 }),
    "apex26.flybyShots": JSON.stringify([{ id: "a" }]),
  } });
  const inSpec = new Set(SettingsExport.SPEC.map((r) => r.k));
  for (const k of keys) assert.ok(inSpec.has(k), k + " (js/ui/appearance-opts.js) needs a SPEC row");
  const f = collect("changes");
  assert.equal(f.settings.appearance.textSize, "larger");
  assert.equal(f.settings.appearance.uiContrast, "high");
  assert.equal(f.settings.appearance.speedUnits, "mph");
  assert.deepEqual(f.settings.camera.ldCard, { scale: 1.2, x: 4, y: -3 });
  assert.equal(f.settings.camera.flybyShots.length, 1);
  const b = boot();
  const res = b.loadSettings(f);
  assert.equal(res.ok, true);
  assert.equal(res.skipped, 0, "every row passes its oneOf / type check");
  for (const key of ["titleArt", "menuWash"]) assert.equal(JSON.parse(b.disk.get("apex26." + key)), "medium");
});

test("caption settings keys are in SPEC and round-trip", () => {
  const keys = ["captions", "captionSize", "captionPos", "captionBg", "captionSpeakerInk"];
  const { SettingsExport, collect } = boot({ disk: {
    "apex26.captions": JSON.stringify("spoken"),
    "apex26.captionSize": JSON.stringify("large"),
    "apex26.captionPos": JSON.stringify("bottom"),
    "apex26.captionBg": JSON.stringify(60),
    "apex26.captionSpeakerInk": JSON.stringify("off"),
  } });
  const inSpec = new Set(SettingsExport.SPEC.map((r) => r.k));
  for (const k of keys) assert.ok(inSpec.has(k), k + " needs a SPEC row");
  const f = collect("changes");
  assert.equal(f.settings.appearance.captions, "spoken");
  assert.equal(f.settings.appearance.captionSize, "large");
  assert.equal(f.settings.appearance.captionPos, "bottom");
  assert.equal(f.settings.appearance.captionBg, 60);
  assert.equal(f.settings.appearance.captionSpeakerInk, "off");
  const b = boot();
  const res = b.loadSettings(f);
  assert.equal(res.ok, true);
  assert.equal(res.skipped, 0);
  assert.equal(JSON.parse(b.disk.get("apex26.captions")), "spoken");
  assert.equal(JSON.parse(b.disk.get("apex26.captionBg")), 60);
});

test("Home settings and bounded visual profiles survive settings backup without carrying unrelated state", () => {
  const profiles = [{ id: "profile-1", name: "Night", values: { homeScene: "night", homeCamera: "rear", homeMenu: "grouped", uiScale: 109.25,
    titleLayout: { v: 2, wide: { btns: { x: 18 } } }, lookCareer: { density: "roomy" }, steering: "pro", account: "secret" } }];
  // backgroundMotion "still" differs from shipped ambient so CHANGES carries it.
  const a = boot({ appearance: true, disk: { "apex26.homeScene": '"pitlane"', "apex26.backgroundMotion": '"still"',
    "apex26.homeCamera": '"front"', "apex26.homeMenu": '"grouped"', "apex26.appearanceProfiles": JSON.stringify(profiles) } });
  for (const mode of ["all", "changes"]) {
    const file = a.collect(mode), b = boot({ appearance: true });
    assert.equal(b.loadSettings(file).skipped, 0);
    assert.equal(JSON.parse(b.disk.get("apex26.homeScene")), "pitlane");
    assert.equal(JSON.parse(b.disk.get("apex26.backgroundMotion")), "still");
    assert.equal(JSON.parse(b.disk.get("apex26.homeCamera")), "front");
    assert.equal(JSON.parse(b.disk.get("apex26.homeMenu")), "grouped");
    const values = JSON.parse(b.disk.get("apex26.appearanceProfiles"))[0].values;
    assert.equal(values.uiScale, 109.25); assert.equal(values.homeCamera, "rear"); assert.equal(values.homeMenu, "grouped");
    assert.equal(values.titleLayout.tall, undefined, "an unset orientation follows the destination device");
    assert.equal(values.titleLayout.wide.btns.x, 18); assert.equal(values.lookCareer.density, "roomy");
    assert.equal(values.steering, undefined); assert.equal(values.account, undefined);
  }
  const file = a.collect("all");
  assert.equal(JSON.stringify(file).includes("secret"), false, "profile export must not leak unknown values");
});

test("pauseMenu grouped survives settings backup and a bad value is skipped (#16675)", () => {
  const a = boot({ appearance: true, disk: { "apex26.pauseMenu": '"grouped"' } });
  for (const mode of ["all", "changes"]) {
    const file = a.collect(mode), b = boot({ appearance: true });
    assert.equal(b.loadSettings(file).skipped, 0);
    assert.equal(JSON.parse(b.disk.get("apex26.pauseMenu")), "grouped");
  }
  const b = boot({ appearance: true });
  assert.equal(b.loadSettings({ format: b.SettingsExport.FORMAT, settings: { appearance: { pauseMenu: "tiles" } } }).skipped, 1);
});

test("appearance import rejects malformed bags and enums and clamps profile contents", () => {
  const b = boot({ appearance: true });
  const settings = appearance => ({ format: b.SettingsExport.FORMAT, settings: { appearance } });
  assert.equal(b.loadSettings(settings({ homeScene: "unknown", homeCamera: {}, homeMenu: "tiles", backgroundMotion: "fast", appearanceProfiles: {} })).skipped, 5);
  const rows = [{ id: "safe", name: "A".repeat(100), values: { uiScale: 999, hudBtnOpacity: 0, homeScene: "unknown", lookCareer: { density: "bad" }, career: { money: 100 } } },
    { id: "safe", name: "Duplicate" }, { id: "<script>", name: "Bad" }, ...Array.from({ length: 20 }, (_, i) => ({ id: "p-" + i, name: "Profile " + i }))];
  assert.equal(b.loadSettings(settings({ appearanceProfiles: rows })).applied, 1);
  const saved = JSON.parse(b.disk.get("apex26.appearanceProfiles"));
  assert.ok(saved.length <= 12); assert.equal(new Set(saved.map(p => p.id)).size, saved.length);
  assert.equal(saved[0].name.length, 40); assert.equal(saved[0].values.uiScale, 200);
  assert.equal(saved[0].values.hudBtnOpacity, 20); assert.equal(saved[0].values.homeScene, "static");
  assert.equal(saved[0].values.lookCareer.density, "auto"); assert.equal(saved[0].values.career, undefined);
});

test("PORTRAIT & LANDSCAPE (#4529): SEPARATE round-trips exactly; SHARED exports nothing; a #4897 v:1 or junk is skipped", () => {
  const separate = { v: 2, mode: "separate", live: "wide", park: { uiScale: 100, lookGarage: { pw: 70, ph: 60 } } };
  const a = boot({ appearance: true, disk: { "apex26.appearanceShapes": JSON.stringify(separate) } });
  for (const mode of ["all", "changes"]) {
    const file = a.collect(mode), b = boot({ appearance: true });
    assert.deepEqual(file.settings.appearance.appearanceShapes, separate, mode);
    assert.equal(b.loadSettings(file).skipped, 0);
    assert.deepEqual(JSON.parse(b.disk.get("apex26.appearanceShapes")), separate);
  }
  const shared = boot({ appearance: true });
  assert.equal(shared.collect("all").settings.appearance.appearanceShapes, null, "SHARED is the shipped null");
  assert.equal("appearanceShapes" in (shared.collect("changes").settings.appearance || {}), false);
  const b = boot({ appearance: true });
  const file = (v) => ({ format: b.SettingsExport.FORMAT, settings: { appearance: { appearanceShapes: v } } });
  assert.equal(b.loadSettings(file({ v: 1, split: true, live: "tall", park: { uiScale: 100 } })).skipped, 1);
  assert.equal(b.loadSettings(file({ v: 2, mode: "shared" })).skipped, 1);
  assert.equal(b.disk.has("apex26.appearanceShapes"), false);
  b.loadSettings(file({ v: 2, mode: "separate", live: "sideways", park: [1] }));
  assert.deepEqual(JSON.parse(b.disk.get("apex26.appearanceShapes")), { v: 2, mode: "separate", live: null, park: null });
  // #10715: park is untrusted; only the schema's perShape keys are stored (the reader trims to the same set).
  const junk = { uiScale: 90, lookGarage: { pw: 70 }, career: { money: 1e9 }, blob: "x".repeat(4096), __proto__x: 1 };
  assert.equal(b.loadSettings(file({ v: 2, mode: "separate", live: "tall", park: junk })).skipped, 0);
  assert.deepEqual(JSON.parse(b.disk.get("apex26.appearanceShapes")).park, { uiScale: 90, lookGarage: { pw: 70 } });
});

// ── THE CAREER FILE ──────────────────────────────────────────────────────────

const CAREER_SAVE = {
  v: 1, flavour: "driver", year: 2027, money: 4200, rep: 61, seat: 0, seed: 42,
  driver: { name: "Ada", code: "ADA", num: 7 },
  team: "mercedes",
  season: { round: 3, pts: { "mercedes:0": 25 }, teamPts: { mercedes: 25 }, driverCodes: {} },
  owned: ["wing_std"], fitted: { wing: "wing_std" },
  results: [{ round: 0, p: 1 }], history: [],
  dev: {}, tdev: {}, seats: {}, offers: [],
  budgetLvl: 1, facility: 0,
};

test("the career file carries the six slots and the live pointer, and nothing else", () => {
  const disk = Object.assign({}, POISON, GARAGE, {
    "apex26.career.driver.0": JSON.stringify(CAREER_SAVE),
    "apex26.career.myteam.1": JSON.stringify(Object.assign({}, CAREER_SAVE, { flavour: "myteam", team: "custom" })),
    "apex26.careerSlot": JSON.stringify("driver:0"),
  });
  const { career, collect, garage } = boot({ career: true, disk });
  const f = career();
  assert.equal(f.format, "apex26-career-v1");
  assert.equal(f.careers.careerSlot, "driver:0");
  assert.equal(f.careers["career.driver.0"].driver.code, "ADA");
  assert.equal(f.careers["career.myteam.1"].flavour, "myteam");
  assert.equal(f.careers["career.driver.0"].money, 4200);
  assert.ok(!("career.driver.1" in f.careers), "empty slots are omitted");
  // Fix 70: the poison store's daily.v1 object travels as the daily extra (CareerBackup cleans it on
  // import); its array-shaped season does not.
  assert.equal(f.count, 4);
  assert.deepEqual(f.daily, { best: 1 }); assert.equal(f.season, undefined); assert.equal(f.badges, undefined);
  const text = JSON.stringify(f).replace(/"excluded":"[^"]*"/, "");
  assert.ok(!/SECRET|parts\.mercedes|spotify|ghost|ttlb|wss:/.test(text), "career export leaks nothing else");
  // SETTINGS and GARAGE still refuse career keys.
  assert.ok(!/"career\.driver/.test(JSON.stringify(collect("all")).replace(/"excluded":"[^"]*"/, "")));
  assert.ok(!/"career\.driver/.test(JSON.stringify(garage()).replace(/"excluded":"[^"]*"/, "")));
});

test("#7748: an oversized career extra is dropped from the file, and what remains still validates with its slots", async () => {
  const records = { big: "x".repeat(300 * 1024) };
  const b = boot({ career: true, disk: {
    "apex26.career.driver.0": JSON.stringify({ flavour: "driver", money: 250, driver: { name: "Ada", code: "ADA", num: 7 }, team: "mercedes" }),
    "apex26.records": JSON.stringify(records),
    "apex26.badges": JSON.stringify({ first: 1 }),
  } });
  const f = b.career();
  assert.equal(f.records, undefined, "the 300 KB records extra is not exported");
  assert.deepEqual(f.dropped, ["records-too-large"]);
  assert.ok(f.badges, "a valid extra still travels");
  // The extras the file carries are the ones CareerBackup.validate keeps, beside the slots.
  const backup = vm.runInContext("CareerBackup", b.sb);
  const envelope = { format: backup.FORMAT, slots: [{ flavour: "driver", i: 0, data: f.careers["career.driver.0"] }], badges: f.badges };
  const v = backup.validate(envelope);
  assert.equal(v.ok, true, v.reason);
  assert.equal(v.envelope.slots.length, 1);
  const r = await b.loadCareer(f);
  assert.equal(r.ok, true, r.reason);
});

test("an empty store still produces a valid career file", () => {
  const f = boot({ career: true }).career();
  assert.equal(f.format, "apex26-career-v1");
  assert.deepEqual(f.careers, {});
  assert.equal(f.count, 0);
});

test("loading a career file migrates slots and refuses non-career keys", async () => {
  const b = boot({ career: true });
  const r = await b.loadCareer({
    format: "apex26-career-v1",
    careers: {
      "career.driver.0": { flavour: "driver", money: 250, driver: { name: "Ada", code: "ADA", num: 7 }, team: "mercedes" },
      "career.driver.9": CAREER_SAVE,           // out of range — not a career key
      "parts.mercedes": { wing: 9 },            // garage — must not write
      careerSlot: "myteam:2",
      "apex26.volMusic": 0.9,
    },
  });
  assert.equal(r.ok, true);
  assert.ok(r.applied >= 2, "slot + pointer applied");
  assert.ok(r.skipped >= 2, "out-of-range and garage keys skipped");
  const saved = JSON.parse(b.disk.get("apex26.career.driver.0"));
  assert.equal(typeof saved.money, "number", "migrateCareer coerced money");
  assert.equal(saved.v >= 1, true, "migrateCareer stamped CAREER_V");
  assert.equal(b.disk.get("apex26.careerSlot"), JSON.stringify("myteam:2"));
  assert.equal(b.disk.has("apex26.parts.mercedes"), false, "career loader never writes the garage");
  assert.equal(b.disk.has("apex26.volMusic"), false, "career loader never writes settings");
  assert.equal(b.disk.has("apex26.career.driver.9"), false);
});

test("a career slot with poisoned money is skipped, not restored as a zero-credit career", async () => {
  const b = boot({ career: true });
  const r = await b.loadCareer({ format: "apex26-career-v1", careers: {
    "career.driver.0": { flavour: "driver", money: "abc", driver: { name: "Ada", code: "ADA", num: 7 }, team: "mercedes" },
    "career.driver.1": { flavour: "driver", money: 250, driver: { name: "Ada", code: "ADA", num: 7 }, team: "mercedes" },
  } });
  assert.equal(r.ok, true);
  assert.equal(b.disk.has("apex26.career.driver.0"), false, "money:'abc' must not become a 0-credit slot");
  assert.equal(JSON.parse(b.disk.get("apex26.career.driver.1")).money, 250);
  assert.ok(r.skipped >= 1);
});

test("#11464 U2: a restore stopped after earlier slots were written reports partial, not refused", async () => {
  // CareerBackup is frozen: a stub stands in for its applyWithUndo, the result under test.
  let result = { ok: false, reason: "conflict", slot: "driver:1", written: ["driver:0"] };
  const backup = { FORMAT: "apex26-careers", MAX_BYTES: 5 * 1024 * 1024, revisionOf: () => 0,
    validate: () => ({ ok: true }), applyWithUndo: async () => result };
  const b = boot({ careerLazy: true, globals: { CareerBackup: backup } });   // careerLazy: no real CareerBackup shadows the stub
  const r = await b.loadCareer({ format: "apex26-career-v1", careers: {
    "career.driver.0": { flavour: "driver", money: 250, driver: { name: "Ada", code: "ADA", num: 7 }, team: "mercedes" },
    "career.driver.1": { flavour: "driver", money: 300, driver: { name: "Ada", code: "ADA", num: 7 }, team: "mercedes" },
  } });
  assert.equal(r.ok, true, "storage holds driver:0: the result is not a refusal");
  assert.equal(r.applied, 1, "the written slot counts as applied");
  assert.equal(r.failed, 1, "the stopped slot counts as failed");
  assert.equal(r.reason, "conflict");
  assert.equal(r.slot, "driver:1");
  // Nothing written is still a whole refusal.
  result = { ok: false, reason: "conflict", slot: "driver:0", written: [] };
  const none = await b.loadCareer({ format: "apex26-career-v1", careers: {
    "career.driver.0": { flavour: "driver", money: 250, driver: { name: "Ada", code: "ADA", num: 7 }, team: "mercedes" },
  } });
  assert.equal(none.ok, false);
  assert.equal(none.applied, 0);
});

test("a career file of the wrong shape is refused whole", async () => {
  assert.equal((await boot({ career: true }).loadCareer({ format: "apex26-garage-v1", careers: {} })).ok, false);
  assert.equal((await boot({ career: true }).loadCareer(null)).ok, false);
  for (const careers of [null, [], "bad", 3]) {
    assert.equal((await boot({ career: true }).loadCareer({ format: "apex26-career-v1", careers })).ok, false);
  }
  assert.equal((await boot({ career: true }).loadCareer({ format: "apex26-settings-v1", careers: {} })).ok, false);
});

test("career round-trip: export then import restores the slot through migrateCareer", async () => {
  const src = boot({ career: true, disk: {
    "apex26.career.driver.0": JSON.stringify(CAREER_SAVE),
    "apex26.careerSlot": JSON.stringify("driver:0"),
  } });
  const file = src.career();
  const dst = boot({ career: true });
  const r = await dst.loadCareer(file);
  assert.equal(r.ok, true);
  assert.equal(r.failed, 0);
  const got = JSON.parse(dst.disk.get("apex26.career.driver.0"));
  assert.equal(got.driver.code, "ADA");
  assert.equal(got.money, 4200);
  assert.equal(got.team, "mercedes");
  assert.equal(JSON.parse(dst.disk.get("apex26.careerSlot")), "driver:0");
});

test("careerRow injects file controls without a static shell id in index.html", () => {
  const src = read("js/ui/settings-export-body.js");   // the row lives in the LAZY_SAVES_DATA body (#4748)
  assert.match(src, /cr-career-save/);
  assert.match(src, /cr-career-load/);
  assert.equal(/id="cr-career-file"/.test(read("index.html")), false,
    "career file controls are injected — they must not add shellNodes");
  assert.match(read("js/career/career-ui.js"), /SettingsExport\.careerRow/);
});

function protectionUI(storage) {
  const dom = makeDom();
  const b = boot({ globals: { document: dom.document, navigator: { storage } } });
  b.SettingsExport.create(b.G);
  const row = b.SettingsExport.careerRow();
  dom.body.append(row);
  return { button: row.children[2], status: row.children[3], dom };
}

test("save protection only requests persistence on a click and reports the actual grant", async () => {
  let requests = 0;
  const { button, status } = protectionUI({ persisted: async () => false,
    persist: async () => { requests++; return requests > 1; } });
  await new Promise(setImmediate);
  assert.equal(requests, 0);
  assert.match(status.textContent, /not enabled/);
  button.click(); await new Promise(setImmediate);
  assert.equal(requests, 1);
  assert.equal(button.disabled, false, "a denied request must not claim protection");
  assert.match(status.textContent, /not enabled/);
  button.click(); await new Promise(setImmediate);
  assert.equal(button.getAttribute("aria-disabled"), "true");
  assert.match(status.textContent, /protection is enabled/);
  assert.match(status.textContent, /Clearing site data still removes saves/);
});

test("PROTECT LOCAL SAVES: the pressed button keeps focus while asking and once granted, and ignores more presses (#14856)", async () => {
  let answer, requests = 0;
  const { button, dom } = protectionUI({ persisted: async () => false,
    persist: () => { requests++; return new Promise(resolve => { answer = resolve; }); } });
  await new Promise(setImmediate);
  const focused = () => { assert.ok(!button.disabled, "native disabled drops keyboard focus"); assert.equal(dom.document.activeElement, button); };
  button.focus(); button.click();
  focused();
  assert.equal(button.getAttribute("aria-disabled"), "true");
  button.click();
  assert.equal(requests, 1, "a second press while busy asks nothing");
  answer(false); await new Promise(setImmediate);
  focused();
  assert.equal(button.getAttribute("aria-disabled"), null, "a refusal can be retried");
  button.click(); answer(true); await new Promise(setImmediate);
  focused();
  assert.equal(button.textContent, "LOCAL SAVES PROTECTED");
  assert.equal(button.getAttribute("aria-disabled"), "true");
  assert.equal(button.style.cursor, "default", "granted is final, not in progress");
  button.click();
  assert.equal(requests, 2, "nothing left to ask once protected");
});

test("unsupported and rejected persistence APIs retain an actionable backup reminder", async () => {
  const unavailable = protectionUI(undefined);
  assert.equal(unavailable.button.disabled, true);
  assert.match(unavailable.status.textContent, /Save a career file/);
  const broken = protectionUI({ persisted() { throw Error("blocked"); }, persist() { throw Error("blocked"); } });
  await Promise.resolve();
  assert.equal(broken.button.disabled, false);
  assert.equal(broken.button.getAttribute("aria-disabled"), null, "a failed check leaves the button usable");
  broken.button.click(); await Promise.resolve();
  assert.equal(broken.button.getAttribute("aria-disabled"), null);
  assert.match(broken.status.textContent, /could not be confirmed/);
  assert.match(broken.status.textContent, /separate backup/);
});

test("BUILD IN BACKGROUND: a pause > SETTINGS row on the key the build worker reads, ON by default", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(html, /<div id="pm-buildworker" class="set-row"[\s\S]*?<select id="pm-buildworker-sel"/, "a static SettingRow in the renderer levers");
  const client = fs.readFileSync(path.join(root, "js/track/build-client.js"), "utf8");
  assert.match(client, /SettingRow\.wire\("pm-buildworker", \{ values: SettingRow\.labels\(\["off", "on"\]\)/);
  // #4798: still never before DCL (setting-row.js loads after this file), now through the settings-lazy gate.
  assert.match(client, /else document\.addEventListener\("DOMContentLoaded", \(\) => \{[\s\S]*?SettingsNav\.lazy\(initUI\); else initUI\(\);/, "wired after js/ui/setting-row.js has loaded");
  const reg = fs.readFileSync(path.join(root, "js/ui/settings-export.js"), "utf8");
  assert.match(reg, /\{ k: "buildWorker", lane: "raw", group: "display", def: "1",/, "exported and imported with the other settings, default ON");
});

// ── round 2: SEC2-2 (file caps), M6 (resMode default) ────────────────────────
test("M6: the SPEC resMode default is UiScale.defaultResMode() when scale.js ships it", () => {
  const stored = { "apex26.resMode": JSON.stringify("low") };
  // A desktop UA whose primary pointer is coarse: the REAL default is LOW, isMobile says otherwise.
  const withHook = boot({ mobile: false, disk: stored, globals: { UiScale: { defaultResMode: () => "low" } } });
  assert.equal(withHook.collect("changes").changed.length, 0, "choosing the real default is not a change");
  const without = boot({ mobile: false, disk: stored });
  assert.equal(without.collect("changes").changed.length, 1, "no hook: today's isMobile expression");
  const phoneHook = boot({ mobile: true, disk: { "apex26.resMode": JSON.stringify("auto") }, globals: { UiScale: { defaultResMode: () => "auto" } } });
  assert.equal(phoneHook.collect("changes").changed.length, 0, "an Android phone with a fine pointer defaults to AUTO");
});

function pickerFile(b, button, file) {
  button.click();
  if (button !== b.button) button.click();
  const picker = [...b.dom.document.querySelectorAll("input")].find((el) => el.type === "file");
  picker.files = [file]; picker.onchange();
}

test("SEC2-2: LOAD SETTINGS / CAREER FILE refuse an oversized file before reading it", async () => {
  const b = bootImportUI({ career: true, globals: { CareerBackup: { MAX_BYTES: 5 * 1024 * 1024, revisionOf: () => 0 } } });
  const row = b.SettingsExport.careerRow();
  const careerBtn = row.children[1];
  assert.equal(careerBtn.id, "cr-career-load");
  let read = 0;
  const big = (size) => ({ size, text: () => { read++; return Promise.resolve("{}"); } });
  pickerFile(b, b.button, big(b.SettingsExport._core.SETTINGS_MAX_BYTES + 1));
  assert.equal(read, 0, "an oversized settings file is never read");
  assert.match(b.button.textContent, /FILE TOO LARGE/, "the size cap says so, not NOT A JSON FILE (#5743 S5)");
  pickerFile(b, careerBtn, big(b.SettingsExport._core.SETTINGS_MAX_BYTES + 1));
  assert.equal(read, 0, "career: past the unified backup cap is never read");
  assert.match(careerBtn.textContent, /FILE TOO LARGE/);
  pickerFile(b, b.button, big(1000));
  await new Promise(setImmediate);
  assert.equal(read, 1, "a normal-sized file still reads");
});

test("SEC2-2: a career file with more bag keys than the cap is refused", async () => {
  const b = boot({ career: true });
  // 6 slots + the live pointer + 12 setup sheets per slot (#7937 m1; was 16 before sheets rode in the bag).
  const MAX = b.SettingsExport._core.CAREER_BAG_KEYS_MAX;
  assert.equal(MAX, 7 + 6 * 12);
  const careers = {};
  for (let i = 0; i <= MAX; i++) careers["junk" + i] = i;
  const r = await b.loadCareer({ format: "apex26-career-v1", careers });
  assert.equal(r.ok, false);
  assert.match(r.reason, /too many/);
  const ok = {};
  for (let i = 0; i < MAX; i++) ok["junk" + i] = i;
  assert.equal((await b.loadCareer({ format: "apex26-career-v1", careers: ok })).ok, true, "MAX keys is within the cap (all skipped as non-career)");
});

// #2191: the legacy motion branch did `(groups.a11y ||= {}).motion = …`, which
// throws in strict mode on a truthy primitive a11y; through pick() → done() →
// apply() that became an unhandled rejection and the red error overlay.
test("a malformed settings / a11y group never throws — it is refused or skipped (#2191)", () => {
  const b = boot();
  const F = b.SettingsExport.FORMAT;
  for (const a11y of [1, "x", true, [1]]) {
    const r = b.loadSettings({ format: F, settings: { appearance: { motion: true }, a11y } });
    assert.equal(typeof r.ok, "boolean", "a11y " + JSON.stringify(a11y));
  }
  for (const settings of ["x", 5, [1, 2], null]) {
    const r = b.loadSettings({ format: F, settings });
    assert.equal(typeof r.ok, "boolean", "settings " + JSON.stringify(settings));
    assert.equal(r.applied, 0);
  }
});

test("LOAD SETTINGS FILE shows a result, not an unhandled rejection, for a malformed a11y group (#2191)", async () => {
  const b = bootImportUI();
  const rejections = [];
  const onRej = (e) => rejections.push(e);
  process.on("unhandledRejection", onRej);
  try {
    const text = JSON.stringify({ format: b.SettingsExport.FORMAT, settings: { appearance: { motion: true }, a11y: "x" } });
    assert.notEqual(b.choose(Promise.resolve(text)), false);
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    assert.deepEqual(rejections.map(String), []);
    assert.match(b.button.textContent, /LOAD SETTINGS FILE — /);
  } finally {
    process.off("unhandledRejection", onRej);
  }
});


test("career export preserves opaque future saves in every slot without altering stored bytes", () => {
  const version = boot({ career: true }).careerVersion;
  for (const flavour of ["driver", "myteam"]) for (let i = 0; i < 3; i++) {
    const key = "career." + flavour + "." + i;
    const future = { ...CAREER_SAVE, v: version + 1, flavour,
      money: { futureCurrency: 123 }, opaque: { untouched: ["future", { field: 7 }] } };
    const b = boot({ career: true, disk: { ["apex26." + key]: JSON.stringify(future) } });
    const before = [...b.disk.entries()];
    const exported = b.career();
    assert.deepEqual(exported.careers[key], future, key);
    assert.equal(exported.count, 1);
    assert.deepEqual([...b.disk.entries()], before, "export must not rewrite or migrate opaque data");
    exported.careers[key].opaque.untouched[1].field = 99;
    assert.deepEqual(JSON.parse(b.disk.get("apex26." + key)), future, "export is detached from storage");
  }
});

test("a future final row is skipped and the rest of the mixed legacy import applies (#6602 D2(a))", async () => {
  const version = boot({ career: true }).careerVersion;
  for (const flavour of ["driver", "myteam"]) {
    const b = boot({ career: true, disk: { "apex26.careerSlot": '"myteam:1"',
      "apex26.career.driver.0": JSON.stringify({ ...CAREER_SAVE, money: 100 }) } });
    const before = [...b.disk.entries()];
    const result = await b.loadCareer({ format: b.SettingsExport.CAREER_FORMAT, careers: {
      "career.driver.0": { ...CAREER_SAVE, v: 0, money: "120" },
      "career.driver.1": CAREER_SAVE,
      careerSlot: "driver:0",
      ["career." + flavour + ".2"]: { ...CAREER_SAVE, flavour, v: version + 1 },
    } });
    assert.equal(before.some(([k]) => k === "apex26.career." + flavour + ".2"), false);
    assert.equal(result.ok, true);
    assert.equal(result.skipped, 1, "the future row is counted as skipped");
    assert.equal(b.disk.has("apex26.career." + flavour + ".2"), false, "a newer build's slot is never written");
    assert.equal(JSON.parse(b.disk.get("apex26.career.driver.0")).money, 120, "the good rows import");
    assert.equal(JSON.parse(b.disk.get("apex26.careerSlot")), "driver:0");
  }
});

test("the career file never points the device at a slot whose own row it skipped (#6655 review)", async () => {
  const b = boot({ career: true, disk: { "apex26.careerSlot": '"driver:0"' } });
  const result = await b.loadCareer({ format: b.SettingsExport.CAREER_FORMAT, careers: {
    "career.driver.1": CAREER_SAVE, careerSlot: "driver:2",
    "career.driver.2": { ...CAREER_SAVE, v: b.careerVersion + 1 } } });
  assert.equal(result.ok, true);
  assert.equal(result.skipped, 2, "the future row and the pointer to it");
  assert.equal(JSON.parse(b.disk.get("apex26.careerSlot")), "driver:0");
  assert.equal(b.disk.has("apex26.career.driver.2"), false);
});

test("future preflight retains legacy migration, scope and slot/selection revision gates", async () => {
  const b = boot({ career: true });
  const result = await b.loadCareer({ format: b.SettingsExport.CAREER_FORMAT, careers: {
    "career.driver.0": { ...CAREER_SAVE, v: 0, money: "120" },
    "career.driver.1": CAREER_SAVE, careerSlot: "driver:0",
    season: { round: 4 }, "daily.v1": { days: {} }, customTeam: { name: "Other" },
  } });
  assert.equal(result.ok, true);
  assert.equal(JSON.parse(b.disk.get("apex26.career.driver.0")).money, 120);
  for (const i of [0, 1]) assert.equal(JSON.parse(b.disk.get("apex26.career.driver." + i)).v, b.careerVersion);
  for (const key of ["season", "daily.v1", "customTeam"]) assert.equal(b.disk.has("apex26." + key), false);
  for (const changed of ["career.driver.0", "careerSlot"]) {
    const h = boot({ career: true, store: { keyRevision: (key) => key === changed ? 1 : 0 } });
    const before = [...h.disk.entries()];
    const refused = await h.loadCareer({ format: h.SettingsExport.CAREER_FORMAT,
      careers: { "career.driver.0": CAREER_SAVE, careerSlot: "driver:0" } },
    { expectedRevisions: { "driver:0": 0 }, expectedSelectionRevision: 0 });
    assert.equal(refused.reason, "conflict", changed);
    assert.deepEqual([...h.disk.entries()], before);
  }
});


test("leaving backup settings clears the reviewed file without duplicating lifecycle handlers", async () => {
  const leave = [];
  const b = bootImportUI({ globals: { SettingsNav: { onLeave: fn => leave.push(fn) } } });
  assert.equal(leave.length, 1);
  b.SettingsExport.ensureMounted();
  b.SettingsExport.create(b.G);
  assert.equal(leave.length, 1);
  b.choose(Promise.resolve(volumeFile(0.4)), false);
  await Promise.resolve();
  assert.equal(b.button.textContent, "APPLY SETTINGS FILE");
  leave[0]("audio");
  assert.equal(b.button.textContent, "APPLY SETTINGS FILE");
  leave[0]("files");
  assert.equal(b.button.textContent, "LOAD SETTINGS FILE");
  assert.equal(b.disk.has("apex26.volMusic"), false);
});


test("Saves and Data explains separate backup scopes and reuses storage health", () => {
  const mounts = [];
  const b = bootImportUI({ globals: { SaveHealth: { mount: host => mounts.push(host) } } });
  const scope = b.dom.byId("pm-settings-file-scope");
  assert.equal(scope.getAttribute("data-help"), "keep");
  assert.match(scope.textContent, /Both files also include saved time-trial leaderboards/);
  assert.match(scope.textContent, /loading merges them with yours/);
  for (const excluded of ["career", "season", "photos", "personal background images", "ghosts", "replays", "accounts", "network credentials"]) assert.ok(scope.textContent.includes(excluded));
  const other = b.dom.byId("pm-other-save-files");
  assert.match(other.textContent, /GARAGE → TEAM → SAVE GARAGE FILE/);
  assert.match(other.textContent, /CAREER → CAREER MODES → SAVE CAREER FILE/);
  assert.match(other.textContent, /local history is not an exported backup/);
  assert.equal(mounts.length, 1); assert.equal(mounts[0].id, "pm-panel-files");
  b.SettingsExport.ensureMounted(); assert.equal(mounts.length, 1);
});


for (const fileReader of [false, true]) test(`leaving Saves and Data invalidates a pending import (${fileReader ? "FileReader" : "File.text"})`, async () => {
  const leave = [];
  const b = bootImportUI({ fileReader, globals: { SettingsNav: { onLeave: fn => leave.push(fn) } } });
  let finish;
  b.choose(new Promise(resolve => { finish = resolve; }));
  leave[0]("files");
  finish(volumeFile(0.2)); await Promise.resolve();
  assert.equal(b.disk.has("apex26.volMusic"), false);
  b.flushReloads(); assert.equal(b.reloads(), 0);
});

for (const fileReader of [false, true]) test(`switching backup tabs invalidates a pending ${fileReader ? "FileReader" : "File.text"} restore after returning`, async () => {
  const b = bootImportUI({ fileReader });
  const restore = b.dom.byId("pm-files-show-restore");
  restore.click();
  let finish;
  b.choose(new Promise(resolve => { finish = resolve; }));
  b.dom.byId("pm-files-show-share").click();
  restore.click();
  finish(volumeFile(0.2));
  await Promise.resolve();
  assert.equal(b.disk.has("apex26.volMusic"), false);
  b.flushReloads();
  assert.equal(b.reloads(), 0);
});

test("garage reset stays on screen when deleting an extra key is not durable", async () => {
  const b = bootImportUI({ realStore: true, disk: { "apex26.customTeam": JSON.stringify({ name: "Old team" }) },
    globals: { GarageDefaults: { has: () => false, file: () => ({ format: "apex26-garage-v1", garage: { team: 0 } }) } },
  });
  const remove = b.sb.localStorage.removeItem;
  b.sb.localStorage.removeItem = (key) => {
    if (key === "apex26.customTeam") throw new Error("Removal denied");
    remove(key);
  };
  const row = b.SettingsExport.garageRow(); b.dom.body.appendChild(row);
  const reset = b.dom.byId("cs-garage-reset");
  // miniDOM.click dispatches events but intentionally does not return handler promises.
  await reset.onclick(); await reset.onclick();
  assert.equal(reset.textContent, "RESET GARAGE TO DEFAULTS — STORAGE REFUSED — 1 NOT SAVED");
  assert.doesNotMatch(reset.textContent, /RELOADING/);
  assert.equal(reset.getAttribute("aria-disabled"), null, "a failed reset leaves the retry control usable");
  b.flushReloads(); assert.equal(b.reloads(), 0);
});

test("Saves and Data exposes independent garage and career loaders without duplicate IDs", async () => {
  const b = bootImportUI({ career: true });
  b.dom.body.append(b.SettingsExport.garageRow(), b.SettingsExport.careerRow());
  for (const id of ["pm-garage-save", "pm-garage-load", "pm-career-save", "pm-career-load", "cs-garage-save", "cr-career-save"]) {
    assert.equal(b.dom.document.querySelectorAll("#" + id).length, 1);
  }
  for (const [id, format, scope] of [["pm-garage-load", "apex26-settings-v1", "THE GARAGE"], ["pm-career-load", "apex26-settings-v1", "CAREER SAVES"]]) {
    const button = b.dom.byId(id);
    button.click(); assert.ok(button.textContent.includes("OVERWRITE " + scope));
    button.click();
    const picker = [...b.dom.document.querySelectorAll("input")].find((el) => el.type === "file");
    picker.files = [{ text: () => Promise.resolve(JSON.stringify({ format, settings: { audio: { volMusic: 0.2 } } })) }];
    picker.onchange(); await Promise.resolve();
    assert.equal(b.disk.has("apex26.volMusic"), false, "domain loaders refuse settings files");
    assert.doesNotMatch(button.textContent, /RELOADING/);
  }
  b.flushReloads(); assert.equal(b.reloads(), 0);
});

// #2796 (6): the per-livery field cap was a literal 64 with Liveries.FIELDS at 62, so the next three fields
// would be lost silently on a garage-file import. The cap now follows Liveries.FIELDS plus a margin.
test("a livery carrying every Liveries.FIELDS key survives import, with room for new fields", () => {
  const lsb = vm.createContext({ Math, Object, Array });
  vm.runInContext(read("js/car/liveries.js"), lsb, { filename: absSrc("js/car/liveries.js") });
  const FIELDS = vm.runInContext("Liveries.FIELDS", lsb);
  const Liveries = { FIELDS: Array.from(FIELDS) };
  const b = boot({ globals: { Liveries } });
  const every = {};
  for (const f of Liveries.FIELDS) every[f] = "x";
  for (let i = 0; i < 20; i++) every["futureField" + i] = "x";   // the fields the next slices add
  const kept = garageLiveries(b, [sound("custom_1", every)]);
  assert.equal(kept.length, 1);
  for (const f of Object.keys(every)) assert.equal(kept[0][f], "x", f + " survives cleanLivery");
});

const REGIONAL_FINISH_FIELDS = [
  "coverFinish", "wingFinish", "haloFinish", "podFinish", "finFinish", "mirrorFinish",
  "noseFinish", "floorFinish", "suspFinish", "rimFinish",
  "ductFinish", "deflectorFinish", "cockpitFinish", "boardFinish",
];
const finishImportModel = loadParts();

test("garage import preserves every cosmetic part style and rejects mismatched or performance ids", () => {
  const M = finishImportModel;
  const b = boot({ teams: true, globals: { Car3D: M.Car3D, Parts: M.Parts } });
  for (const [field, category] of Object.entries(M.Car3D.PART_STYLE_FIELDS)) {
    const styles = M.Parts.CATALOG.find(c => c.id === category).options.filter(o => o.tag === "STYLE");
    const values = ["fitted", ...styles.map(o => o.id)];
    const rows = values.map((value, i) => sound("style_" + category + "_" + i, { [field]: value }));
    const kept = garageLiveries(b, rows);
    assert.equal(kept.length, rows.length);
    for (let i = 0; i < values.length; i++) assert.equal(kept[i][field], values[i], field + " keeps " + values[i]);
    const other = M.Parts.CATALOG.find(c => c.id !== category).options.find(o => o.tag === "STYLE").id;
    for (const invalid of ["missing", "constructor", M.Parts.DEFAULTS[category], other]) {
      const bad = garageLiveries(b, [sound("invalid_style", { [field]: invalid })]);
      assert.equal(Object.hasOwn(bad[0], field), false, field + " drops " + invalid);
    }
  }
});

test("garage import validates all regional finishes against the real current registry", () => {
  const b = boot({ teams: true, globals: { Car3D: finishImportModel.Car3D } });
  const values = ["inherit", "gloss", ...Object.keys(finishImportModel.Car3D.FINISH_SURFACE)];
  const rows = values.map((value, i) => sound("finish_registry_" + i,
    Object.fromEntries(REGIONAL_FINISH_FIELDS.map(field => [field, value]))));
  const kept = garageLiveries(b, rows);
  assert.equal(kept.length, values.length);
  for (let i = 0; i < values.length; i++) {
    assert.equal(kept[i].id, rows[i].id);
    for (const field of REGIONAL_FINISH_FIELDS) assert.equal(kept[i][field], values[i], field + " keeps " + values[i]);
  }
});

test("invalid or absent regional finishes are omitted without dropping sound livery data", () => {
  const b = boot({ teams: true, globals: { Car3D: finishImportModel.Car3D } });
  const invalid = ["no-such-finish", "constructor", "__proto__", "toString", null, undefined];
  const rows = invalid.map((value, i) => sound("invalid_finish_" + i, {
    stripe: [0.2, 0.4, 0.6],
    ...Object.fromEntries(REGIONAL_FINISH_FIELDS.map(field => [field, value])),
  }));
  const kept = garageLiveries(b, rows);
  assert.equal(kept.length, rows.length, "bad optional finishes do not discard otherwise sound paint jobs");
  for (let i = 0; i < kept.length; i++) {
    assert.equal(kept[i].id, rows[i].id);
    assert.deepEqual(kept[i].stripe, rows[i].stripe, "unrelated authored paint is retained");
    for (const field of REGIONAL_FINISH_FIELDS) assert.equal(Object.hasOwn(kept[i], field), false,
      field + " omits " + String(invalid[i]));
  }
});

test("garage export and reimport retain new regional finishes alongside sound and invalid siblings", () => {
  const options = { teams: true, globals: { Car3D: finishImportModel.Car3D } };
  const b = boot(options);
  const finishes = { ductFinish: "chrome", deflectorFinish: "satin", cockpitFinish: "matte", boardFinish: "gloss" };
  const selected = sound("finish_editor_roundtrip", finishes);
  const sibling = sound("sound_finish_sibling", { finish: "satin", coverFinish: "pearl", stripe: [0.3, 0.5, 0.7] });
  const invalidFields = sound("invalid_finish_sibling", {
    ductFinish: "unknown-duct-finish", deflectorFinish: "constructor", cockpitFinish: null, boardFinish: "unknown-board-finish",
  });
  const result = b.loadGarage({ format: "apex26-garage-v1", garage: {
    "livery.mclaren": selected.id,
    "livery.custom.mclaren": [selected, sibling, invalidFields, { id: "broken_finish_sibling", c1: [1, 0], c2: [0, 0, 1] }],
  } });
  assert.equal(result.ok, true);
  assert.equal(result.droppedLiveries, 1, "only the structurally invalid sibling is discarded");
  const exported = b.garage();
  const restored = boot(options);
  assert.equal(restored.loadGarage(exported).ok, true);
  const rows = JSON.parse(restored.disk.get("apex26.livery.custom.mclaren"));
  assert.deepEqual(rows.map(row => row.id), [selected.id, sibling.id, invalidFields.id]);
  assert.equal(JSON.parse(restored.disk.get("apex26.livery.mclaren")), selected.id, "the selected paint job remains fitted");
  const chosen = rows.find(row => row.id === selected.id);
  for (const [field, value] of Object.entries(finishes)) assert.equal(chosen[field], value, field + " survives the file round-trip");
  const soundSibling = rows.find(row => row.id === sibling.id);
  assert.equal(soundSibling.finish, sibling.finish);
  assert.equal(soundSibling.coverFinish, sibling.coverFinish);
  assert.deepEqual(soundSibling.stripe, sibling.stripe);
  const cleanedSibling = rows.find(row => row.id === invalidFields.id);
  for (const field of Object.keys(finishes)) assert.equal(Object.hasOwn(cleanedSibling, field), false, field + " stays omitted");
  assert.deepEqual(restored.garage().garage["livery.custom.mclaren"], exported.garage["livery.custom.mclaren"],
    "a second export preserves the cleaned optional fields exactly");
});

test("SAVE/LOAD SETTINGS carries a calibrated stick rest map to a fresh device (B·H11 hunt)", () => {
  // KeyBinds stores CALIBRATE STICK per pad ({[padId]: offset}); the row's def is the legacy
  // scalar 0, and typeOk(map, 0) skipped it on LOAD, so the stick drifted on the new device.
  const rest = { "0:Xbox Wireless Controller": 0.12, "1:DualSense": -0.05 };
  const file = boot({ disk: { "apex26.padRest": JSON.stringify(rest) } }).collect("changes");
  assert.deepEqual(file.settings.driving.padRest, rest, "SAVE exports the map");
  const fresh = boot();
  const r = fresh.loadSettings(JSON.parse(JSON.stringify(file)));
  assert.equal(r.skipped, 0, "nothing skipped: " + JSON.stringify(r));
  assert.deepEqual(JSON.parse(fresh.disk.get("apex26.padRest")), rest, "LOAD writes the map");
  // Still strict: out-of-range or junk entries never land.
  const junk = boot();
  const rj = junk.loadSettings({ format: file.format, settings: { driving: { padRest: { a: 0.9, b: "x", c: 0.2 } } } });
  assert.deepEqual(JSON.parse(junk.disk.get("apex26.padRest")), { c: 0.2 }, "only valid offsets: " + JSON.stringify(rj));
  for (const bad of [0.9, "0.1", [0.1], { a: 2 }]) {
    const b = boot();
    assert.equal(b.loadSettings({ format: file.format, settings: { driving: { padRest: bad } } }).skipped, 1, "refused: " + JSON.stringify(bad));
    assert.equal(b.disk.get("apex26.padRest"), undefined);
  }
  const legacy = boot();
  legacy.loadSettings({ format: file.format, settings: { driving: { padRest: 0.08 } } });
  assert.equal(JSON.parse(legacy.disk.get("apex26.padRest")), 0.08, "a legacy scalar still loads");
});

test("helmet vibration backups omit restored defaults and import legacy strengths as percentages", () => {
  for (const value of ["normal", "100"]) {
    const file = boot({ disk: { "apex26.helmetShake": value } }).collect("changes");
    assert.equal(file.settings.camera?.helmetShake, undefined);
  }
  const dst = boot();
  for (const [saved, expected] of [["off", "0"], ["soft", "40"], ["medium", "70"], ["normal", "100"], ["125", "125"]]) {
    dst.loadSettings({ format: "apex26-settings-v1", settings: { camera: { helmetShake: saved } } });
    assert.equal(dst.disk.get("apex26.helmetShake"), expected);
  }
  dst.loadSettings({ format: "apex26-settings-v1", settings: { camera: { helmetShake: "151", helmetBuzz: "loud" } } });
  assert.equal(dst.disk.get("apex26.helmetShake"), "125");
  assert.equal(dst.disk.has("apex26.helmetBuzz"), false);
});

// The value "livery" is a camera preference, not a garage storage key.
test("cockpit finish choices round-trip as camera preferences without exporting liveries", () => {
  const src = boot({ disk: { "apex26.cockpitWheelFinish": "suede", "apex26.cockpitBodyFinish": "chrome", "apex26.cockpitHaloFinish": "livery", "apex26.cockpitGripColour": "orange", "apex26.livery.custom.ferrari": "SECRET" } });
  const file = src.collect("all"), dst = boot();
  assert.equal(file.settings.camera.cockpitWheelFinish, "suede");
  assert.equal(file.settings.camera.cockpitBodyFinish, "chrome");
  assert.equal(file.settings.camera.cockpitHaloFinish, "livery");
  assert.equal(file.settings.camera.cockpitGripColour, "orange", "GRIP COLOUR survives a backup (#14005)");
  assert.ok(!JSON.stringify(file).includes("SECRET"));
  dst.loadSettings(file);
  for (const [key, value] of Object.entries({ cockpitWheelFinish: "suede", cockpitBodyFinish: "chrome", cockpitHaloFinish: "livery", cockpitGripColour: "orange" }))
    assert.equal(dst.disk.get("apex26." + key), value);
});

// #12955: the F2 / F3 class wheels and their trim, grip and dash looks survive an export and import.
test("F2 / F3 cockpit wheel and its trim, grip and dash round-trip", () => {
  const picks = { cockpitWheel: "f3", cockpitWheelTrim: "ember", cockpitWheelGrip: "sport", cockpitWheelDash: "contrast" };
  const disk = {};
  for (const [key, value] of Object.entries(picks)) disk["apex26." + key] = value;
  const src = boot({ disk });
  const file = src.collect("all"), dst = boot();
  for (const [key, value] of Object.entries(picks)) assert.equal(file.settings.camera[key], value, key);
  dst.loadSettings(file);
  for (const [key, value] of Object.entries(picks)) assert.equal(dst.disk.get("apex26." + key), value, key);
  dst.loadSettings({ format: "apex26-settings-v1", settings: { camera: { cockpitWheel: "f2", cockpitWheelTrim: "neon" } } });
  assert.equal(dst.disk.get("apex26.cockpitWheel"), "f2");
  assert.equal(dst.disk.get("apex26.cockpitWheelTrim"), "ember", "an unknown trim is refused, the old pick stays");
});

test("storage health ends up after the SAVES & DATA heading when it self-booted first", () => {
  const dom = makeDom();
  const host = dom.byId("pm-panel-files");
  const ctx = vm.createContext({ document: dom.document, localStorage: {}, Log: { info() {}, warn() {} } });
  vm.runInContext(read("js/ui/save-health.js") + ";this.SH=SaveHealth;", ctx, { filename: absSrc("js/ui/save-health.js") });
  const real = host.appendChild; // mini-dom does not detach a moved node like a real DOM
  host.appendChild = (c) => { const i = host.children.indexOf(c); if (i >= 0) host.children.splice(i, 1); return real(c); };
  const handle = ctx.SH.mount(host); assert.ok(handle);
  const h = dom.document.createElement("h3"), nav = dom.document.createElement("div");
  host.append(h, nav);
  assert.equal(ctx.SH.mount(host), handle);
  assert.equal(host.children[host.children.length - 1], handle.root);
  assert.ok(host.children.indexOf(h) < host.children.indexOf(handle.root));
});

test("#4748: CAREER FILE load awaits the lazy CareerBackup before its future-version gate", async () => {
  const b = bootImportUI({ careerLazy: true });
  assert.equal(vm.runInContext("typeof CareerBackup", b.sb), "undefined", "CareerBackup is still in flight");
  assert.ok(b.sb.ensureBackupCalls >= 1, "mounting FILES warms the career bundle");
  const button = b.dom.byId("pm-career-load");
  const file = JSON.stringify({ format: b.SettingsExport.CAREER_FORMAT, careers: {
    "career.driver.2": { ...CAREER_SAVE, v: b.careerVersion + 1 } } });
  pickerFile(b, button, { text: () => Promise.resolve(file) });
  for (let i = 0; i < 8; i++) await new Promise(setImmediate);
  // The future row is skipped (#6602 D2(a)); "UNAVAILABLE" would mean the gate ran without CareerBackup.
  assert.match(button.textContent, /NO CHANGES — 1 SKIPPED/, "futureCareerSlot ran with CareerBackup loaded, not 'unavailable'");
  assert.equal(b.reloads(), 0);
});

test("WHEEL LOCK & ABS (wheelState, wheelAssist) survive settings backup and restore (#4946)", () => {
  const file = boot({ disk: { "apex26.wheelState": "1", "apex26.wheelAssist": "full" } }).collect("changes");
  const dst = boot();
  assert.equal(dst.loadSettings(file).skipped, 0);
  assert.equal(dst.disk.get("apex26.wheelState"), "1");
  assert.equal(dst.disk.get("apex26.wheelAssist"), "full");
  const bad = dst.loadSettings({ format: "apex26-settings-v1", settings: { driving: { wheelAssist: "turbo" } } });
  assert.equal(bad.skipped, 1);
  assert.equal(dst.disk.get("apex26.wheelAssist"), "full");
});

// ── hunt #5743 S1–S4 ─────────────────────────────────────────────────────────

test("#5743 S1: before the audio engine loads (stub {} tables) a stored sndTune/sndLayers is never CHANGED", () => {
  const TUNE = { gain: 1, bass: 0.5, air: 0.2 }, LAYERS = { wind: true, turbo: true };
  const disk = { "apex26.sndTune": JSON.stringify(TUNE), "apex26.sndLayers": JSON.stringify(LAYERS) };
  const stub = boot({ disk, globals: { GameAudio: { tuneDefaults: () => ({}), layerDefaults: () => ({}) } } });
  const ch = stub.collect("changes");
  assert.deepEqual(ch.changed.filter((k) => k.startsWith("audio.snd")), [], "neither table is CHANGED");
  assert.equal(ch.settings.audio && ch.settings.audio.sndTune, undefined, "CHANGES does not ship the whole table");
  assert.equal(ch.defaults.audio && ch.defaults.audio.sndTune, undefined, "no {} default reported");
  const all = stub.collect("all");
  assert.deepEqual(all.settings.audio.sndTune, TUNE, "ALL still carries the stored table");
  assert.deepEqual(all.changed.filter((k) => k.startsWith("audio.snd")), []);
  // Loaded engine: the same stored table equals TUNE_DEF — unchanged; one moved knob is CHANGED with just that field.
  const real = boot({ disk: { "apex26.sndTune": JSON.stringify(Object.assign({}, TUNE, { bass: 0.9 })) } });
  const r = real.collect("changes");
  assert.deepEqual(r.changed.filter((k) => k.startsWith("audio.snd")), ["audio.sndTune"]);
  assert.deepEqual(r.settings.audio.sndTune, { bass: 0.9 });
  // Importing a table while only the stub is there still needs an object.
  const t = boot({ globals: { GameAudio: { tuneDefaults: () => ({}), layerDefaults: () => ({}) } } });
  const imp = t.loadSettings({ format: "apex26-settings-v1", settings: { audio: { sndTune: { bass: 0.7 }, sndLayers: "loud" } } });
  assert.equal(imp.applied, 1); assert.equal(imp.skipped, 1);
  assert.equal(t.disk.get("apex26.sndTune"), JSON.stringify({ bass: 0.7 }));
  assert.equal(t.disk.has("apex26.sndLayers"), false);
});

test("#5743 S2/S3: an object or array on a raw null-default flag, or an array for an object default, is skipped", () => {
  const b = boot();
  const r = b.loadSettings({ format: "apex26-settings-v1", device: { desktop: true }, settings: {
    display: { gfxBackend: {}, tlxForceGL: ["a"], tlxEnvProbe: "1" }, camera: { camTune: [] },
  } });
  assert.equal(r.applied, 1);
  assert.equal(r.skipped, 3);
  assert.equal(b.disk.has("apex26.gfxBackend"), false, "never \"[object Object]\"");
  assert.equal(b.disk.has("apex26.tlxForceGL"), false);
  assert.equal(b.disk.has("apex26.camTune"), false, "never \"[]\"");
  assert.equal(b.disk.get("apex26.tlxEnvProbe"), "1", "a string flag still applies");
});

test("#5743 S4: a file with no device block never pins renderer, resolution or quality", () => {
  const file = (device) => Object.assign({ format: "apex26-settings-v1", settings: { display: { gfxBackend: "glx" }, audio: { volMusic: 0.4 } } }, device);
  for (const mobile of [false, true]) {
    const none = boot({ mobile }).loadSettings(file({}));
    assert.deepEqual([none.applied, none.skipped], [1, 1], "no block: the device row is skipped, the rest applies");
    const broken = boot({ mobile }).loadSettings(file({ device: { desktop: "yes" } }));
    assert.deepEqual([broken.applied, broken.skipped], [1, 1]);
    const same = boot({ mobile }).loadSettings(file({ device: { desktop: !mobile } }));
    assert.deepEqual([same.applied, same.skipped], [2, 0], "same kind of device: everything applies");
  }
});

test("relative placements and named profiles round-trip across devices without saving automatic dimensions", () => {
  const regions = { carsetup: { regions: { panel: {} } }, "photo-controls": { regions: { move: { diameter: ".pc-stick" }, look: { diameter: ".pc-stick" } } } };
  const placement = { v: 1, screens: { carsetup: { landscape: { panel: { x: 5, width: 28, textSize: 1.25, buttonWidth: 60, buttonHeight: 52, formWidth: 75, textAlign: "start", cornerRadius: 0, rowGap: 3, columnGap: 6 } } } } };
  placement.screens["photo-controls"] = { portrait: { move: { x: 4, diameter: 25 }, look: { scale: 1.25, diameter: 18 } } };
  const controls = { "btn-throttle": { size: 125, shape: "arch", x: -0.02 } };
  const dock = { buttons: { gap: 20, layout: "pedal-row", controls } };
  const profile = [{ id: "profile-1", name: "Pit", values: { screenPlacement: placement, dockLayout: dock, hudBtnShape: "leaf" } }];
  const source = boot({ mobile: true, appearance: true, realStore: true, denyWrites: true });
  assert.equal(source.collect("all").settings.appearance.screenPlacement, null);
  assert.equal(source.collect("changes").settings.appearance?.screenPlacement, undefined);
  source.GameStore.store.set("screenPlacement", placement);
  source.GameStore.store.set("dockLayout", dock);
  source.GameStore.store.set("appearanceProfiles", profile);
  for (const mode of ["all", "changes"]) for (const mobile of [true, false]) {
    const backup = source.collect(mode), target = boot({ mobile, regions, appearance: true });
    assert.deepEqual(backup.settings.appearance.screenPlacement, placement);
    assert.equal(target.loadSettings(backup).failed, 0);
    assert.deepEqual(target.GameStore.store.get("screenPlacement"), placement);
    const restored = target.GameStore.store.get("appearanceProfiles")[0].values;
    assert.deepEqual(restored.screenPlacement, placement);
    assert.equal(restored.hudBtnShape, "leaf");
    const restoredDock = target.GameStore.store.get("dockLayout");
    assert.deepEqual(restoredDock.buttons.controls, controls);
    assert.equal(restoredDock.buttons.gap, 20);
    assert.equal(restoredDock.buttons.layout, "pedal-row");
    assert.deepEqual(restored.dockLayout, restoredDock);
  }
});

test("placement backup normalization bounds geometry and ignores removed regions", () => {
  const regions = { carsetup: { regions: { panel: { maxWidth: 65, scale: false } } } };
  const source = boot({ regions });
  const saved = source.collect("changes");
  saved.settings.appearance = { screenPlacement: { v: 1, screens: {
    missing: { portrait: { gone: { y: 10 } } },
    carsetup: { portrait: { panel: { width: 999, scale: 1.3, x: -1000, height: "45" }, retired: { x: 7 } } }
  } } };
  assert.equal(source.loadSettings(saved).failed, 0);
  assert.deepEqual(source.GameStore.store.get("screenPlacement"), { v: 1, screens: {
    carsetup: { portrait: { panel: { x: -50, width: 65 } } }
  } });
});

// #14141 H5: a partly dropped placement counts each dropped part as a skip, not a clean APPLIED.
test("placement import counts a dropped region as a skip and never clears for an all-dropped file", () => {
  const regions = { carsetup: { regions: { panel: {} } } };
  const source = boot({ regions });
  const saved = source.collect("changes");
  saved.settings.appearance = { screenPlacement: { v: 1, screens: {
    carsetup: { portrait: { panel: { x: 4 }, retired: { x: 7 } } } } } };
  const before = source.loadSettings({ ...saved, settings: {} }).skipped;
  const r = source.loadSettings(saved);
  assert.equal(r.failed, 0);
  assert.equal(r.skipped - before, 1, "one unknown region is one skip");
  assert.deepEqual(r.rows.filter(row => row.key === "screenPlacement").map(row => [row.dropped, row.reason]), [[1, "1 part not on this build"]]);
  assert.deepEqual(source.GameStore.store.get("screenPlacement"), { v: 1, screens: { carsetup: { portrait: { panel: { x: 4 } } } } });
  saved.settings.appearance = { screenPlacement: { v: 1, screens: {
    carsetup: { portrait: { panel: { x: 4, textAlign: "middle" } }, landscape: "wide" } } } };
  assert.equal(source.loadSettings(saved).skipped - before, 2, "a bad textAlign and a non-object orientation each skip");
  saved.settings.appearance = { screenPlacement: { v: 1, screens: { renamed: { portrait: { gone: { x: 1 } } } } } };
  const all = source.loadSettings(saved);
  assert.equal(all.skipped - before, 1, "an unknown screen is one skip");
  assert.deepEqual(source.GameStore.store.get("screenPlacement"), { v: 1, screens: { carsetup: { portrait: { panel: { x: 4 } } } } },
    "nothing usable left keeps the receiver's placement");
});

// #14141 H7: the visor beam and drop-size rows only store the digit percents their readers expect.
test("visor beams and drop size imports skip junk strings and out-of-range percents", () => {
  for (const [k, bad, good] of [["helmetVisorBeams", ["abc", "201", "1.6", 160], ["0", "160", "200", "strong"]],
    ["helmetVisorDropSize", ["abc", "49", "201", "1e2", 120], ["50", "120", "125.5", "200"]]]) {
    for (const v of bad) {
      const target = boot();
      const r = target.loadSettings({ format: "apex26-settings-v1", settings: { camera: { [k]: v } } });
      assert.equal(r.skipped, 1, k + " " + JSON.stringify(v) + " is skipped");
      assert.equal(target.disk.get("apex26." + k), undefined, k + " " + JSON.stringify(v) + " is not stored");
    }
    for (const v of good) {
      const target = boot();
      target.loadSettings({ format: "apex26-settings-v1", settings: { camera: { [k]: v } } });
      assert.equal(target.disk.get("apex26." + k), v, k + " " + v + " is stored");
    }
  }
});

// Clean-room fix 70: SAVE CAREER FILE carried only career slots, so a player with a standalone season,
// licence badges or daily history but no career backed up nothing (count 0).
// CareerBackup writes extras through store.write (the real store's structured set).
const WRITE = { write(k, v) { this.set(k, v); return { ok: true, durable: true }; } };
const FIX70 = {
  season: { round: 3, pts: { "haas:0": 25 }, teamPts: { haas: 25 }, driverCodes: {} },
  "badges": { v: 1, got: { first_win: 50 } },
  "daily.v1": { days: { "2026-09-22": { best: 70.5, laps: 2 } } },
};
test("fix 70: the career file carries the season save, badges and daily history without any career", async () => {
  const a = boot({ career: true, store: WRITE, disk: Object.fromEntries(Object.entries(FIX70).map(([k, v]) => ["apex26." + k, JSON.stringify(v)])) });
  const file = a.career();
  assert.equal(file.count, 3);
  assert.deepEqual(file.careers, {});
  assert.deepEqual(file.season, FIX70.season); assert.deepEqual(file.badges, FIX70.badges); assert.deepEqual(file.daily, FIX70["daily.v1"]);
  assert.doesNotMatch(file.excluded, /season|daily/, "the exclusion note no longer says season or daily");
  const b = boot({ career: true, store: WRITE });
  const r = await b.loadCareer(file);
  assert.equal(r.ok, true); assert.equal(r.applied, 3);
  assert.equal(JSON.parse(b.disk.get("apex26.season")).round, 3);
  assert.deepEqual(JSON.parse(b.disk.get("apex26.badges")).got, { first_win: 50 });
  assert.equal(JSON.parse(b.disk.get("apex26.daily.v1")).days["2026-09-22"].best, 70.5);
});
test("fix 70: an old career file without extras still applies nothing and writes nothing", async () => {
  const b = boot({ career: true, store: WRITE });
  const r = await b.loadCareer({ format: "apex26-career-v1", careers: {} });
  assert.equal(r.ok, true); assert.equal(r.applied, 0);
  assert.equal(b.disk.size, 0);
});
test("fix 70: a newer local season survives an older file's season", async () => {
  const b = boot({ career: true, store: WRITE, disk: { "apex26.season": JSON.stringify({ round: 7, pts: { "haas:0": 90 }, teamPts: {}, driverCodes: {} }) } });
  const r = await b.loadCareer({ format: "apex26-career-v1", careers: {}, season: FIX70.season });
  assert.equal(r.ok, true);
  assert.equal(JSON.parse(b.disk.get("apex26.season")).round, 7, "the local round-7 season is kept");
});

// #5992: the settings file's `progress` section (js/ui/progress-backup.js rides LAZY_SAVES_DATA before the body).
function loadProgressBackup(ctx) {
  for (const path of ["js/car/ghost-share.js", "js/race/mastery-store.js", "js/ui/progress-backup.js"]) {
    vm.runInContext(read(path), ctx, { filename: absSrc(path) });
  }
}
test("#5992: SAVE ALL SETTINGS carries the progress section and LOAD merges it", () => {
  const withProgress = (disk) => {
    const b = boot({ realStore: true, disk });
    loadProgressBackup(b.sb);
    return b;
  };
  const a = withProgress({ "apex26.circuitMastery": JSON.stringify({ version: 1, entries: [{ key: "monza:lap:all", best: 81, completed: 2 }] }), "apex26.pitTaught": "1" });
  const file = a.collect("all");
  assert.deepEqual(Object.keys(file.progress).sort(), ["circuitMastery", "pitTaught"]);
  assert.match(file.excluded, /progress section/);
  assert.match(file.excluded, /time-trial medals/);
  assert.match(file.excluded, /LEARN medals/);
  const b = withProgress({});
  const r = b.loadSettings(JSON.parse(JSON.stringify(file)));
  assert.equal(r.ok, true); assert.equal(r.rejectedProgress, 0);
  assert.equal(JSON.parse(b.disk.get("apex26.circuitMastery")).entries[0].best, 81);
  assert.equal(b.disk.get("apex26.pitTaught"), "1");
});

test("practice mastery keeps signed scores through a Settings export and merge", () => {
  function entry(mode, best, completed) {
    return { key: "c2|monza|ferrari:" + mode + ":all", best, completed };
  }
  function device(entries) {
    const b = boot({ realStore: true, disk: { "apex26.circuitMastery": JSON.stringify({ version: 1, entries }) } });
    loadProgressBackup(b.sb);
    return b;
  }
  const incoming = [entry("slipstream", -24, 2), entry("start", -2, 3), entry("lap", 81, 1)];
  const file = JSON.parse(JSON.stringify(device(incoming).collect("all")));
  assert.deepEqual(file.progress.circuitMastery.entries, incoming);
  file.progress.circuitMastery.entries.push(entry("launch", -1, 1));   // a negative launch time is invalid
  const dst = device([entry("defend", -5, 2), entry("start", -4, 1)]);
  assert.equal(dst.loadSettings(file).failed, 0);
  assert.deepEqual(JSON.parse(dst.disk.get("apex26.circuitMastery")).entries, [
    entry("defend", -5, 2), entry("start", -4, 3), entry("slipstream", -24, 2), entry("lap", 81, 1),
  ]);
});

test("historical mastery classes add on one device and take the larger count across devices", () => {
  const current = "c2|bahrain|ferrari:lap:all";
  const historical = tune => JSON.stringify({ circuit: "bahrain", car: ["ferrari", 1], tune: [tune] }) + ":lap:all";
  const entry = (key, best, completed) => ({ key, best, completed });
  function device(entries) {
    const b = boot({ realStore: true, disk: { "apex26.circuitMastery": JSON.stringify({ version: 1, entries }) } });
    loadProgressBackup(b.sb);
    return b;
  }
  const oldEntries = [entry(historical(1), 90, 2), entry(historical(2), 88, 3)];
  const file = JSON.parse(JSON.stringify(device(oldEntries).collect("all")));
  assert.deepEqual(file.progress.circuitMastery.entries, [entry(current, 88, 5)]);
  // A file exported before normalization still has one row per historical class.
  file.progress.circuitMastery.entries = oldEntries;
  const dst = device([entry(historical(3), 86, 1), entry(current, 89, 3)]);
  assert.equal(dst.loadSettings(file).failed, 0);
  const saved = () => JSON.parse(dst.disk.get("apex26.circuitMastery")).entries;
  assert.deepEqual(saved(), [entry(current, 86, 5)]);
  assert.equal(dst.loadSettings(file).skipped, 1);
  assert.deepEqual(saved(), [entry(current, 86, 5)]);
});

test("a full legacy TT mastery key survives backup and repeated import, with bounded stored keys", () => {
  // SessionRecords.config() from a fitted Monza/McLaren time trial, before #5888 shortened mastery keys.
  const ttClass = {
    car: ["mclaren", 0.9674, { accel: 0.991, braking: 0.9864999999999999, cornering: 0.994, speed: 0.9895 },
      0.40740740740740733, 0.2173913043478263, 0.2857142857142857, 0, 0.56, 0],
    circuit: "monza", controls: { aero: "manual", autoThrottle: false, gearsManual: false, steerMode: "buttons" },
    difficulty: "hard", layout: [1, 1444, 5777.579011126656], physics: "2026-09-ai-mistakes-1", tod: "day",
    tune: [0.8396192830323017, 0, 0.94, 1.15, 0, 2.111111111111111, 0.35, 55, 4.2, 1, 0.58, 0],
    tyreWear: "off", weather: "dry", weatherPlan: null,
  };
  const key = JSON.stringify(ttClass) + ":lap:all";
  assert.ok(key.length > 512);
  const entry = (key, completed) => ({ key, best: 81, completed });
  const old = { version: 1, entries: [entry(key, 6)] };
  const expected = { version: 1, entries: [entry("c2|monza|mclaren:lap:all", 6)] };
  const source = boot({ realStore: true, disk: { "apex26.circuitMastery": JSON.stringify(old) } });
  loadProgressBackup(source.sb);
  const file = JSON.parse(JSON.stringify(source.collect("all")));
  assert.deepEqual(file.progress?.circuitMastery, expected);

  const target = boot({ realStore: true });
  loadProgressBackup(target.sb);
  file.progress.circuitMastery = { version: 1, entries: [
    ...old.entries, entry("x".repeat(513), 12),
    entry(JSON.stringify({ ...ttClass, circuit: "x".repeat(512) }) + ":lap:all", 12),
    entry(JSON.stringify({ ...ttClass, tune: ["x".repeat(4096)] }) + ":lap:all", 12),
  ] };
  assert.equal(target.loadSettings(file).failed, 0);
  assert.equal(target.loadSettings(file).failed, 0);
  assert.deepEqual(JSON.parse(target.disk.get("apex26.circuitMastery")), expected);
});

test("retrying a mixed settings and progress backup saves cache-only merges before reload", async () => {
  const b = bootImportUI({ realStore: true });
  loadProgressBackup(b.sb);
  const samples = [0, 1, 2, 3, 4, 5, 6, 7];
  const progress = {
    circuitMastery: { version: 1, entries: [{ key: "monza:lap:all", best: 81, completed: 2 }] },
    ghosts: { monza: { time: 7, t: samples, s: samples, x: samples.map(() => 0) } },
    onboardRaces: 4,
  };
  const file = { format: b.SettingsExport.FORMAT, settings: { audio: { volMusic: 0.8 } }, progress };
  const progressKeys = ["apex26.circuitMastery", "apex26.ghost.v1", "apex26.onboardRaces"];
  const setItem = b.sb.localStorage.setItem;
  let refuse = true, progressWrites = 0;
  b.sb.localStorage.setItem = (k, v) => {
    if (progressKeys.includes(k)) {
      progressWrites++;
      if (refuse) throw Object.assign(new Error("quota refused"), { name: "QuotaExceededError" });
    }
    return setItem(k, v);
  };
  const choose = async () => { b.choose(Promise.resolve(JSON.stringify(file))); await Promise.resolve(); b.flushReloads(); };
  await choose();
  assert.equal(b.reloads(), 0);
  assert.equal(b.disk.get("apex26.volMusic"), "0.8");
  assert.deepEqual(progressKeys.filter((k) => b.disk.has(k)), []);
  await choose();
  assert.equal(b.reloads(), 0, "retry still refuses to reload while the progress lives only in memory");
  refuse = false;
  await choose();
  assert.equal(b.reloads(), 1);
  assert.deepEqual(progressKeys.map((k) => JSON.parse(b.disk.get(k))), [progress.circuitMastery, progress.ghosts, 4]);
  const before = progressWrites;
  const again = b.loadSettings(file);
  assert.deepEqual([again.applied, again.skipped, again.failed], [1, 3, 0]);
  assert.equal(progressWrites, before, "already-durable progress is left alone");
});

test("sharing a throttle-only change preserves other hold modes on the recipient", () => {
  const donor = boot({ disk: { "apex26.holdMode": JSON.stringify({ throttle: "toggle", lookBack: "hold" }),
    "apex26.ttlb.monza": JSON.stringify([{ t: 85 }]), "apex26.onboarded": "1" } });
  loadProgressBackup(donor.sb);
  const receiver = boot({ disk: { "apex26.holdMode": JSON.stringify({ lookBack: "toggle" }) } });
  const share = donor.collect("preferences");
  assert.equal(share.ttlb, undefined);
  assert.equal(share.progress, undefined);
  receiver.loadSettings(share);
  assert.deepEqual(JSON.parse(receiver.disk.get("apex26.holdMode")), { lookBack: "toggle", throttle: "toggle" });
  receiver.loadSettings(donor.collect("all"));
  assert.deepEqual(JSON.parse(receiver.disk.get("apex26.holdMode")), { lookBack: "hold", throttle: "toggle" });
});

test("a partial restore previews the season replacement and retains the circuit refusal after reload", async () => {
  const receipts = new Map();
  const globals = {
    sessionStorage: { setItem: (k,v) => receipts.set(k,v), getItem: k => receipts.get(k) },
    CustomTracks: { importCollection: () => ({ ok: false, reason: "full", limit: 24 }) },
  };
  const device = bootImportUI({ globals, realStore: true });
  loadProgressBackup(device.sb);
  const file = { format: device.SettingsExport.FORMAT, settings: { audio: { volMusic: 0.4 } },
    progress: { seasonCfg: { laps: 5 }, circuits: { items: [] } } };
  device.choose(Promise.resolve(JSON.stringify(file)), false);
  await Promise.resolve();
  assert.match(device.dom.byId("pm-restore-result").textContent, /season setup replaced/);
  assert.equal(device.disk.has("apex26.volMusic"), false);
  device.button.click();
  assert.match(device.dom.byId("pm-restore-result").textContent, /library limit 24/);
  device.flushReloads();
  assert.equal(device.reloads(), 1);
  const after = bootImportUI({ globals });
  assert.match(after.dom.byId("pm-restore-result").textContent, /library limit 24/);
});

test("the actual downloaded bytes for a busy profile pass the file picker and restore each board", async () => {
  let download;
  const donor = bootImportUI({ realStore: true, globals: { NativeDownload: {
    viable: () => true, saveBlob(blob) { download = blob; }, isCancelled: () => false,
  } } });
  for (let t = 0; t < 32; t++) {
    for (let c = 0; c < 6; c++) for (let n = 0; n < 10; n++) {
      donor.GameStore.ttBoardAddResult("track-" + t, {
        t: 80 + c + n / 100, context: JSON.stringify({ class: c, setup: "x".repeat(520) }),
      });
    }
  }
  await donor.dom.byId("pm-settings-changed").onclick();
  assert.ok(download.size < 1024 * 1024, "compact export fits even the historical picker limit");
  const receiver = bootImportUI({ realStore: true });
  pickerFile(receiver, receiver.button, download);
  await new Promise(setImmediate);
  assert.equal(receiver.button.textContent, "APPLY SETTINGS FILE");
  receiver.button.click();
  for (let t = 0; t < 32; t++) {
    const id = "track-" + t;
    assert.equal(JSON.stringify(receiver.GameStore.ttBoard(id)), JSON.stringify(donor.GameStore.ttBoard(id)));
  }
});

test("preferences-only camera and lighting edits merge down to individual overrides", () => {
  const donor = boot({ disk: {
    "apex26.camTuneTrack": JSON.stringify({ monza: { modes: { chase: { height: 2 } } } }),
    "apex26.lightTune": JSON.stringify({ "monza|day|dry": { exposure: 1 } }),
  } });
  const receiver = boot({ disk: {
    "apex26.camTuneTrack": JSON.stringify({ spa: { comfort: { bob: 1 } }, monza: { modes: { chase: { side: 3 } } } }),
    "apex26.lightTune": JSON.stringify({ "monza|day|dry": { sun: 2 }, "spa|night|wet": { rain: 3 } }),
  } });
  receiver.loadSettings(donor.collect("preferences"));
  assert.deepEqual(JSON.parse(receiver.disk.get("apex26.camTuneTrack")), {
    monza: { modes: { chase: { height: 2, side: 3 } } }, spa: { comfort: { bob: 1 } },
  });
  assert.deepEqual(JSON.parse(receiver.disk.get("apex26.lightTune")), {
    "monza|day|dry": { exposure: 1, sun: 2 }, "spa|night|wet": { rain: 3 },
  });
});

test("pedal dead zones round-trip and clamp imported trigger values", () => {
  const donor = boot(), receiver = boot();
  donor.GameStore.store.set("padGasDeadzone", 0);
  donor.GameStore.store.set("padBrakeDeadzone", 28);
  const backup = donor.collect("changes");
  assert.equal(backup.settings.driving.padGasDeadzone, 0);
  assert.equal(backup.settings.driving.padBrakeDeadzone, 28);
  receiver.loadSettings(backup);
  assert.equal(receiver.GameStore.store.get("padGasDeadzone", 12), 0);
  assert.equal(receiver.GameStore.store.get("padBrakeDeadzone", 12), 28);
  backup.settings.driving.padBrakeDeadzone = 80;
  receiver.loadSettings(backup);
  assert.equal(receiver.GameStore.store.get("padBrakeDeadzone", 12), 30);
});

test("Controls reset removes all input overrides without resetting assistance or progress", () => {
  const keys = ["steerMode", "autoThrottle", "tiltDeg", "steerRate", "pace", "carWeight", "touchCurve", "touchRange", "dragSmooth", "digitalRate", "analogSpeedSteer", "padDeadzone", "padGasDeadzone", "padBrakeDeadzone", "padAxes", "padProfiles", "padRest", "keys", "pad", "dockLayout", "touchButtonProfiles", "pedalSlide", "throttleLatch", "holdMode", "hudBtnScale"];
  const keep = { "apex26.career": "saved", "apex26.photoLibrary": "photos", "apex26.drivingHelp": "7", "apex26.adaptiveButtons": "10", "apex26.motion": '"reduce"', "apex26.volMusic": "0.2", "apex26.steerSchema": "6" };
  const b = boot({ disk: { ...Object.fromEntries(keys.map(k => ["apex26." + k, "3"])), ...keep } });
  assert.equal(b.SettingsExport.resetSettings("controls").ok, true);
  assert.deepEqual(keys.filter(k => b.disk.has("apex26." + k)), []);
  assert.deepEqual(Object.fromEntries(b.disk), keep);
});

test("section resets respect page ownership rather than legacy backup groups", () => {
  const cases = [
    ["audio", ["volMusic", "sndTune", "radioVoice"], ["steerMode", "musicAccount"]],
    ["graphics", ["gfxPreset", "gfxBackend", "resMode", "gfxPhoneFeatureOverrides"], ["uiScale", "hudBtnScale", "hudProfile"]],
    ["a11y", ["motion", "captions", "textSize", "uiContrast", "holdMode"], ["uiTheme", "gfxPreset"]],
    ["display", ["hudLayout", "helmetVisor", "camTuneTrack", "camComfort"], ["dockLayout", "hudBtnScale", "uiScale", "gfxPreset"]],
    ["appearance", ["uiTheme", "screenPlacement", "uiScale"], ["appearanceProfiles", "captions", "textSize", "homePhoto"]],
    ["driving", ["manual", "autoThrottle", "aeroMode", "conditionCues", "drivingHelp"], ["raceDraft", "steerMode", "tiltDeg"]],
    ["advanced", ["pace", "tiltDeg", "steerRate", "padCurve"], ["keys", "padProfiles", "dockLayout", "adaptiveButtons"]],
  ];
  for (const [scope, removed, kept] of cases) {
    const b = boot({ disk: Object.fromEntries([...removed, ...kept].map(k => ["apex26." + k, "3"])) });
    assert.equal(b.SettingsExport.resetSettings(scope).ok, true, scope);
    assert.deepEqual([...b.disk.keys()].sort(), kept.map(k => "apex26." + k).sort(), scope);
  }
});

// #7923 member 3: the reset pages read each row's own `scope` tags, not literal key sets in the body.
test("reset scope lives on SPEC rows and decides every page a row resets on", () => {
  const SECTIONS = ["controls", "advanced", "driving", "display", "appearance", "a11y", "audio", "graphics", "files"];
  const TABLE = [   // key, the pages that reset it (files resets every row)
    ["autoThrottle", "controls driving files"], ["tiltCurve", "controls advanced files"], ["steerMode", "controls files"],
    ["hudBtnScale", "controls files"], ["manual", "driving files"], ["gripSteer", "driving files"],
    ["textSize", "a11y files"], ["captions", "a11y files"], ["drivingLinePalette", "display files"],
    ["portraitOk", "display files"], ["hudScale", "display files"], ["uiScale", "appearance files"],
  ];
  const TAGS = new Set(["input", "aids", "access", "line", "ui", "advanced"]);
  const spec = boot().SettingsExport.SPEC;
  for (const row of spec) for (const t of row.scope || []) assert.ok(TAGS.has(t), `${row.k}: unknown reset scope ${t}`);
  assert.deepEqual([...spec.find(r => r.k === "autoThrottle").scope], ["input", "aids"], "autoThrottle stays in both INPUT and AIDS");
  for (const [k, want] of TABLE) {
    const got = SECTIONS.filter(s => {
      const b = boot({ disk: { ["apex26." + k]: "3" } });
      assert.equal(b.SettingsExport.resetSettings(s).ok, true, s);
      return !b.disk.has("apex26." + k);
    });
    assert.deepEqual(got, want.split(" "), k);
  }
  assert.doesNotMatch(read("js/ui/settings-export-body.js"), /RESET_(INPUT|AIDS|ACCESS|UI|ADVANCED|LINE_DISPLAY)\b/, "no literal reset key sets in the body");
});

test("#6294 Driving Aids reset clears both braking cues and Adaptive Buttons across reload", () => {
  const b = bootPreference({ "apex26.brakeCue": "7", "apex26.lineBrakeCue": '"on"',
    "apex26.adaptiveButtons": "10", "apex26.steerRate": "8", "apex26.drivingLinePalette": '"pink"',
    "apex26.raceDraft": '{"laps":"10"}', "apex26.career": '"saved"' }, "line");
  assert.equal(b.preference(), true);
  assert.equal(b.SettingsExport.resetSettings("driving").ok, true);
  const restarted = bootPreference(Object.fromEntries(b.disk), "line");
  assert.equal(restarted.preference(), false, "the fallback beep remains disabled after Predictive resets");
  for (const key of ["brakeCue", "lineBrakeCue", "adaptiveButtons"])
    assert.equal(restarted.GameStore.store.getStored(key), undefined, key + " returns to its boot default");
  assert.equal(restarted.collect("all").settings.steering.brakeCue, 1);
  assert.equal(restarted.collect("all").settings.steering.adaptiveButtons, 6);
  for (const [key, value] of [["steerRate", "8"], ["drivingLinePalette", '"pink"'],
    ["raceDraft", '{"laps":"10"}'], ["career", '"saved"']])
    assert.equal(restarted.disk.get("apex26." + key), value, key + " stays saved");
});

test("#6295 HUD & Camera reset restores driving line appearance across reload without changing aids", () => {
  const b = bootPreference({ "apex26.drivingLinePalette": '"pink"', "apex26.drivingLineOpacity": '"solid"',
    "apex26.lineBrakeCue": '"on"', "apex26.raceLine": "2", "apex26.adaptiveButtons": "10",
    "apex26.gfxPreset": '"medium"' }, "line");
  assert.deepEqual(b.lineAppearance, { palette: "pink", opacity: "solid" });
  assert.equal(b.SettingsExport.resetSettings("display").ok, true);
  const restarted = bootPreference(Object.fromEntries(b.disk), "line");
  assert.deepEqual(restarted.lineAppearance, { palette: "f1", opacity: "normal" });
  assert.equal(restarted.preference(), true, "Line-Speed Cue belongs to Driving Aids");
  for (const [key, value] of [["raceLine", "2"], ["adaptiveButtons", "10"], ["gfxPreset", '"medium"']])
    assert.equal(restarted.disk.get("apex26." + key), value, key + " stays saved");
  for (const scope of ["controls", "advanced", "driving", "graphics"]) {
    const other = boot({ disk: { "apex26.drivingLinePalette": '"pink"', "apex26.drivingLineOpacity": '"solid"' } });
    assert.equal(other.SettingsExport.resetSettings(scope).ok, true);
    assert.equal(other.disk.size, 2, scope + " preserves line appearance");
  }
});

test("all preferences reset preserves saves and reusable profiles and rejects unknown scopes", () => {
  const b = boot();
  for (const row of b.SettingsExport.SPEC) b.disk.set("apex26." + row.k, "3");
  const keep = ["career", "ttlb", "ghost.v1", "spotifyToken", "parts.ferrari", "photoLibrary", "homePhoto", "favTracks", "appearanceProfiles"];
  for (const k of keep) b.disk.set("apex26." + k, "saved");
  const before = [...b.disk];
  assert.equal(b.SettingsExport.resetSettings("unknown").ok, false);
  assert.deepEqual([...b.disk], before);
  assert.equal(b.SettingsExport.resetSettings("files").ok, true);
  const retained = [...b.SettingsExport.SPEC.filter(r => r.info).map(r => "apex26." + r.k), ...keep.map(k => "apex26." + k)];
  assert.deepEqual([...b.disk.keys()].sort(), retained.sort());
});

test("a refused reset reports whether its rollback landed (#14284)", () => {
  // A reset removes overrides, so the refused write is a removeItem; its rollback is a setItem.
  const run = (refuseRollback) => {
    const b = boot({ realStore: true, disk: { "apex26.volMusic": "0.3", "apex26.sound": "true" } });
    const ls = b.sb.localStorage, set = ls.setItem, del = ls.removeItem;
    ls.removeItem = (k) => { if (k === "apex26.volMusic") throw Error("refused"); del(k); };
    ls.setItem = (k, v) => { if (refuseRollback && k === "apex26.sound") throw Error("refused"); set(k, v); };
    return { b, r: b.SettingsExport.resetSettings("audio") };
  };
  const clean = run(false), partial = run(true);
  assert.equal(clean.r.ok, false);
  assert.equal(clean.r.reason, "Preferences were not changed.");
  assert.equal(clean.b.disk.get("apex26.sound"), "true", "the rollback put the reset key back");
  assert.equal(partial.r.ok, false);
  assert.equal(partial.r.reason, "Some preferences could not be restored.");
  assert.equal(partial.b.disk.has("apex26.sound"), false, "the refused rollback left the key reset");
  assert.notEqual(clean.r.reason, partial.r.reason, "a failed recovery does not read like nothing changed");
  assert.equal(JSON.stringify(partial.r.rows.map(r => [r.key, r.reason])), '[["volMusic","write refused"],["sound","rollback refused"]]');
});

test("Reset Appearance preserves Garage looks across reload", () => {
  const looks = { garageLook: "workshop", crewLook: "sculpted", garageMood: "night" };
  const disk = Object.fromEntries(Object.entries(looks).map(([key, value]) => ["apex26." + key, value]));
  const b = bootImportUI({ realStore: true, disk: { ...disk, "apex26.uiTheme": '"light"' } });
  const launcher = b.dom.document.createElement("button");
  b.dom.byId("pm-panel-files").appendChild(launcher);
  b.SettingsExport.resetRow("appearance", launcher);
  [...b.dom.document.querySelectorAll("button")].find(n => n.textContent === "CONFIRM RESET & RELOAD").click();
  assert.equal(b.reloads(), 1);

  const reloaded = boot({ realStore: true, disk: Object.fromEntries(b.disk) });
  assert.equal(reloaded.GameStore.store.getStored("uiTheme"), undefined);
  for (const [key, value] of Object.entries(looks)) assert.equal(reloaded.GameStore.store.raw(key), value, key);

  assert.equal(reloaded.SettingsExport.resetSettings("files").ok, true);
  // Reset removes the override; raw() then answers the shipped default for a key settings-defaults.js names
  // (store.js raw), as on the page where that boot script always loads (the dom harness loads it too, #7924 m5).
  const SD = vm.runInContext("typeof SettingsDefaults === 'undefined' ? null : SettingsDefaults", reloaded.sb);
  for (const key of Object.keys(looks)) {
    assert.equal(reloaded.disk.has("apex26." + key), false, key + " override removed");
    assert.equal(reloaded.GameStore.store.raw(key), SD && SD.has(key) ? SD.get(key) : null, key);
  }
});

test("refused reset restores previous preferences and reports failure", () => {
  const b = boot({ disk: { "apex26.sound": "true", "apex26.volMusic": "0.2", "apex26.steerMode": '"touch"' } });
  const before = [...b.disk].sort(), original = b.GameStore.store.set;
  b.GameStore.store.set = (k, value) => k === "volMusic" && value === undefined ? false : original(k, value);
  const result = b.SettingsExport.resetSettings("audio");
  assert.equal(result.ok, false); assert.equal(result.applied, 0);
  assert.deepEqual([...b.disk].sort(), before);
});

test("reset confirmation can cancel or leave without writes and reloads only after confirmation", () => {
  let leave;
  const b = bootImportUI({ disk: { "apex26.steerMode": '"touch"' }, globals: { SettingsNav: { onLeave: fn => { leave = fn; } } } });
  const launcher = b.dom.document.createElement("button");
  b.dom.byId("pm-panel-files").appendChild(launcher);
  const open = () => b.SettingsExport.resetRow("controls", launcher);
  const named = label => [...b.dom.document.querySelectorAll("button")].find(x => x.textContent === label);
  open();
  assert.equal(b.disk.get("apex26.steerMode"), '"touch"');
  named("CANCEL").click(); assert.equal(b.reloads(), 0);
  open(); leave("controls"); assert.equal(named("CONFIRM RESET & RELOAD"), undefined);
  open(); named("CONFIRM RESET & RELOAD").click();
  assert.equal(b.disk.has("apex26.steerMode"), false); assert.equal(b.reloads(), 1);
});

test("real-store reset unpins defaults and does not reload on storage failure", () => {
  const b = boot({ realStore: true, disk: { "apex26.steerMode": '"touch"', "apex26.carWeight": "3", "apex26.career": '"saved"' } });
  assert.equal(b.SettingsExport.resetSettings("controls").ok, true);
  assert.equal(b.GameStore.store.getStored("steerMode"), undefined);
  assert.equal(b.GameStore.store.getStored("carWeight"), undefined, "boot can choose its own device default");
  assert.equal(b.disk.get("apex26.career"), '"saved"');
  const ui = bootImportUI({ disk: { "apex26.steerMode": '"touch"' } });
  const write = ui.GameStore.store.set;
  ui.GameStore.store.set = (k, v) => k === "steerMode" && v === undefined ? false : write(k, v);
  const launcher = ui.dom.document.createElement("button"); ui.dom.byId("pm-panel-files").appendChild(launcher);
  ui.SettingsExport.resetRow("controls", launcher);
  [...ui.dom.document.querySelectorAll("button")].find(n => n.textContent === "CONFIRM RESET & RELOAD").click();
  assert.equal(ui.reloads(), 0); assert.equal(ui.disk.get("apex26.steerMode"), '"touch"');
});

test("#6263: resetRow with focus:false shows the confirmation without moving focus", () => {
  const b = bootImportUI({ globals: { SettingsNav: { onLeave: () => {} } } });
  const launcher = b.dom.document.createElement("button"), other = b.dom.document.createElement("button");
  b.dom.byId("pm-panel-files").append(launcher, other);
  other.focus();
  b.SettingsExport.resetRow("controls", launcher, { focus: false });
  const confirm = [...b.dom.document.querySelectorAll("button")].find(x => x.textContent === "CONFIRM RESET & RELOAD");
  assert.ok(confirm, "the prompt is shown");
  assert.equal(b.dom.document.activeElement === other, true, "focus stays where the player put it");
  b.SettingsExport.resetRow("controls", launcher);
  const cancel = b.dom.document.activeElement;
  assert.equal(cancel?.textContent, "CANCEL", "a second Enter must not reset settings");
  cancel.click();
  assert.equal(b.reloads(), 0);
  assert.equal(b.dom.document.activeElement === launcher, true, "cancel returns to the reset launcher");
});

for (const v of ["auto", "off", "on"]) test(`#6907 cbCues ${v} round-trips through an all-keys settings file`, () => {
  const source = boot({ realStore: true, disk: v === "auto" ? {} : { "apex26.cbCues": JSON.stringify(v) } });
  const file = source.collect("all");
  assert.equal(file.settings.a11y?.cbCues, v);
  const target = boot({ realStore: true, disk: { "apex26.cbCues": JSON.stringify(v === "on" ? "off" : "on") } });
  assert.equal(target.loadSettings(file).ok, true);
  assert.equal(target.collect("all").settings.a11y?.cbCues, v);
});

// #7053 (#6548 item 11): the DATA / FILE I/O sections sit before create(G) and are test-visible as _data.
test("SettingsExportBody._data exposes the data internals, frozen, without create(G)", () => {
  const { Body, G } = boot();
  const d = Body._data;
  assert.ok(Object.isFrozen(d), "_data is frozen");
  assert.ok(Object.isFrozen(d.RESET_INFO), "_data.RESET_INFO is frozen too");
  for (const k of ["same", "objDiff", "mergeChangedFields", "typeOk", "thisDesktop", "saveCap", "settingsScope", "restoreSummary"])
    assert.equal(typeof d[k], "function", k);
  assert.equal(d.same({ a: [1, 2] }, { a: [1, 2] }), true);
  assert.equal(d.same({ a: 1 }, { a: 2 }), false);
  assert.equal(d.saveCap("no-such-format"), Infinity);
  assert.equal(d.restoreSummary({ applied: 2 }), "Restore result: preferences (2 applied).");
});

// #7933 m4: ONE LOAD FILE (js/ui/save-file-ui.js) reads any save file, previews each section, and applies only
// the ticked ones.
async function loadFileReview(b, file) {
  const button = b.dom.byId("pm-file-load");
  button.click();
  const picker = [...b.dom.document.querySelectorAll("input")].find((el) => el.type === "file");
  picker.files = [{ text: () => Promise.resolve(JSON.stringify(file)) }]; picker.onchange();
  for (let i = 0; i < 4; i++) await Promise.resolve();
  return button;
}
for (const door of ["settings", "general"]) test(`${door} restore names a refused preference, stays open and can retry`, async () => {
  const b = bootImportUI({ realStore: true });
  const file = { format: "apex26-settings-v1", settings: { audio: { volMusic: 0.4 } } };
  const ls = b.sb.localStorage, set = ls.setItem;
  ls.setItem = (k, v) => { if (k === "apex26.volMusic") throw Error("refused"); set(k, v); };
  async function restore() {
    if (door === "general") (await loadFileReview(b, file)).click();
    else { b.choose(Promise.resolve(JSON.stringify(file))); await Promise.resolve(); }
  }
  await restore();
  assert.match(b.dom.byId("pm-restore-result").textContent, /volMusic/);
  assert.match(b.dom.byId("pm-restore-result").textContent, /Preferences were not changed/);
  b.flushReloads();
  assert.equal(b.reloads(), 0);
  ls.setItem = set;
  await restore();
  assert.equal(b.disk.get("apex26.volMusic"), "0.4");
  b.flushReloads();
  assert.equal(b.reloads(), 1);
});

for (const door of ["settings", "general"]) test(`${door} restore reloads after importing progress with no preferences`, async () => {
  const b = bootImportUI({ realStore: true });
  loadProgressBackup(b.sb);
  const file = { format: "apex26-settings-v1", progress: { onboarded: 15, onboardRaces: 4 } };
  if (door === "general") (await loadFileReview(b, file)).click();
  else { b.choose(Promise.resolve(JSON.stringify(file))); await Promise.resolve(); }
  assert.equal(b.disk.get("apex26.onboarded"), "15");
  assert.equal(b.disk.get("apex26.onboardRaces"), "4");
  b.flushReloads();
  assert.equal(b.reloads(), 1);
});

for (const door of ["settings", "general"]) test(`${door} partial progress restore offers a reload and allows retry`, async () => {
  const b = bootImportUI({ realStore: true });
  loadProgressBackup(b.sb);
  const ls = b.sb.localStorage, set = ls.setItem;
  ls.setItem = (k, v) => { if (k === "apex26.onboardRaces") throw Error("refused"); set(k, v); };
  const file = { format: "apex26-settings-v1", progress: { onboarded: 15, onboardRaces: 4 } };
  if (door === "general") (await loadFileReview(b, file)).click();
  else { b.choose(Promise.resolve(JSON.stringify(file))); await Promise.resolve(); }
  assert.equal(b.disk.get("apex26.onboarded"), "15");
  assert.equal(b.disk.has("apex26.onboardRaces"), false);
  assert.equal(b.dom.byId("pm-restore-reload").hidden, false);
  b.flushReloads();
  assert.equal(b.reloads(), 0);
  ls.setItem = set;
  if (door === "general") (await loadFileReview(b, file)).click();
  else { b.choose(Promise.resolve(JSON.stringify(file))); await Promise.resolve(); }
  assert.equal(b.disk.get("apex26.onboardRaces"), "4");
  b.flushReloads();
  assert.equal(b.reloads(), 1);
});

test("LOAD FILE: a settings file previews, then APPLY FILE writes it and reloads", async () => {
  const b = bootImportUI();
  const button = await loadFileReview(b, { format: "apex26-settings-v1", mode: "changes", settings: { audio: { volMusic: 0.2 } } });
  assert.equal(button.textContent, "APPLY FILE");
  assert.equal(b.dom.byId("pm-file-preview").hidden, false);
  assert.ok(b.dom.byId("pm-file-settings").checked);
  const last = b.dom.byId("pm-file-preview").children.at(-1);
  assert.equal(last.textContent, "Restoring reloads the game and ends any race in progress.", "the warning is the last line before APPLY FILE (#16041)");
  assert.equal(last.getAttribute("data-help"), "keep", "HELP TEXT: HIDE keeps it");
  assert.equal(b.dom.byId("pm-restore-result").textContent, "Review this file: Settings — 1 settings entry in file (changed only).");
  assert.equal(b.disk.has("apex26.volMusic"), false, "nothing is written before APPLY FILE");
  button.click();
  assert.equal(b.disk.get("apex26.volMusic"), "0.2");
  assert.equal(button.textContent, "RELOADING SAVED CHANGES…");
  assert.equal(b.dom.byId("pm-file-preview").hidden, true, "the preview clears with the review");
  b.flushReloads(); assert.equal(b.reloads(), 1);
});
test("#16298 LOAD FILE: what a newer build saved is refused in plain words that say to update", async () => {
  const b = bootImportUI();
  await loadFileReview(b, { format: "apex26-save", v: 1, sections: { settings: { v: 1, data: { audio: { volMusic: 0.2 } } },
    career: { v: 1, data: { "career.driver.1": { v: 99 } } } } });
  const lines = [...b.dom.byId("pm-file-preview").children].map((el) => el.textContent);
  assert.equal(lines.find((l) => l.startsWith("Skipped")), "Skipped: career.driver.1 (saved by a newer version of the game: update to load it); your save there is unchanged");
  const c = bootImportUI();
  assert.equal((await loadFileReview(c, { format: "apex26-save", v: 99, sections: {} })).textContent, "CHOOSE BACKUP FILE — UPDATE THE GAME FIRST");
});
test("#16298 LOAD CAREER FILE and LOAD FILE: a skipped newer career says to update, alone or beside one that loads", async () => {
  const load = async (careers) => {
    const b = bootImportUI({ careerLazy: true }), button = b.dom.byId("pm-career-load");
    pickerFile(b, button, { text: () => Promise.resolve(JSON.stringify({ format: b.SettingsExport.CAREER_FORMAT, careers })) });
    for (let i = 0; i < 8; i++) await new Promise(setImmediate);
    const seen = button.textContent;
    b.flushReloads(); assert.equal(b.reloads(), 0, "the message outlives the usual 600 ms reload");
    b.flushTimers(); assert.equal(b.reloads(), seen.includes("APPLIED") ? 1 : 0);
    return [seen, b.disk.has("apex26.career.driver.1")];
  };
  const newer = { ...CAREER_SAVE, v: bootImportUI({ careerLazy: true }).careerVersion, team: "newteam" };
  assert.deepEqual(await load({ "career.driver.1": newer }), ["LOAD CAREER FILE — NO CHANGES — 1 SKIPPED; UPDATE THE GAME TO LOAD IT", false]);
  assert.deepEqual(await load({ "career.driver.1": newer, "career.driver.2": CAREER_SAVE }),
    ["LOAD CAREER FILE — 1 APPLIED, 1 SKIPPED; UPDATE THE GAME TO LOAD IT, RELOADING…", false]);
  const whole = await loadFileReview(bootImportUI(), { format: "apex26-save", v: 1, sections: { career: { v: 99, data: {} } } });
  assert.equal(whole.textContent, "CHOOSE BACKUP FILE — NOTHING TO LOAD — 1 SKIPPED; UPDATE THE GAME TO LOAD IT");
});
test("LOAD FILE: an unticked section is kept; CANCEL clears the preview; a recovery file goes to RECOVER SLOT", async () => {
  const b = bootImportUI();
  const button = await loadFileReview(b, { format: "apex26-save", v: 1, sections: {
    settings: { v: 1, data: { audio: { volMusic: 0.3 } } }, garage: { v: 1, data: { team: "haas" } } } });
  b.dom.byId("pm-file-garage").checked = false;
  button.click();
  assert.equal(b.disk.get("apex26.volMusic"), "0.3");
  assert.equal(b.disk.has("apex26.team"), false, "the unticked garage section is never written");
  const d = bootImportUI();
  const again = await loadFileReview(d, { format: "apex26-settings-v1", mode: "changes", settings: { audio: { volMusic: 0.4 } } });
  d.dom.byId("pm-restore-cancel").click();
  assert.equal(again.textContent, "CHOOSE BACKUP FILE");
  assert.equal(d.dom.document.activeElement, again);
  assert.equal(d.dom.byId("pm-file-preview").hidden, true);
  assert.equal(d.disk.has("apex26.volMusic"), false, "a cancelled review writes nothing");
  const c = bootImportUI();
  const rec = await loadFileReview(c, { format: "apex26-recovery-v1", career: { money: 5 } });
  assert.equal(rec.textContent, "CHOOSE BACKUP FILE — USE RECOVER SLOT IN CAREER MODES");
  assert.equal(c.dom.byId("pm-file-preview").hidden, true);
});

// #7933 m5: ONE SAVE FILE writes the apex26-save envelope with the ticked sections only, and LOAD FILE reads it back.
test("SAVE FILE: an unticked section is never written; the file loads back through LOAD FILE", async () => {
  const urls = [];
  const globals = { Blob, URL: { createObjectURL: (blob) => { urls.push(blob); return "blob:test"; }, revokeObjectURL() {} },
    NativeDownload: { viable: () => false, isCancelled: () => false, saveBlob() { throw new Error("browser must not use native sharing"); } } };
  const b = bootImportUI({ globals });
  b.disk.set("apex26.volMusic", "0.25");
  const button = b.dom.byId("pm-file-save");
  assert.ok(b.dom.byId("pm-file-save-career").checked, "every section starts ticked");
  b.dom.byId("pm-file-save-career").checked = false;
  b.dom.byId("pm-file-save-garage").checked = false;
  await button.onclick();
  assert.equal(urls.length, 1);
  const file = JSON.parse(await urls[0].text());
  assert.equal(file.format, "apex26-save");
  assert.equal(file.v, 1);
  assert.ok(file.sections.settings, "the ticked settings section is written");
  assert.equal(file.sections.career, undefined);
  assert.equal(file.sections.garage, undefined);
  const parts = Object.keys(file.sections).length;
  assert.equal(button.textContent, `DOWNLOAD BACKUP — SAVED (${parts} PART${parts === 1 ? "" : "S"})`);
  assert.equal(button.disabled, false);
  for (const id of ["settings", "progress", "garage", "career"]) b.dom.byId("pm-file-save-" + id).checked = false;
  await button.onclick();
  assert.equal(button.textContent, "DOWNLOAD BACKUP — NOTHING SELECTED");
  assert.equal(urls.length, 1, "nothing ticked downloads nothing");
  const c = bootImportUI();
  const load = await loadFileReview(c, file);
  assert.equal(load.textContent, "APPLY FILE");
  load.click();
  assert.equal(c.disk.get("apex26.volMusic"), "0.25");
});
test("SAVE FILE: the pressed button keeps focus while saving and ignores a second press (#14762)", async () => {
  const urls = [];
  const b = bootImportUI({ globals: { Blob, URL: { createObjectURL: (blob) => { urls.push(blob); return "blob:test"; }, revokeObjectURL() {} },
    NativeDownload: { viable: () => false, isCancelled: () => false, saveBlob() {} } } });
  const button = b.dom.byId("pm-file-save");
  b.dom.byId("pm-file-save-career").checked = false;
  button.focus();
  const pending = button.onclick();
  assert.equal(button.textContent, "DOWNLOAD BACKUP — SAVING…");
  assert.ok(!button.disabled, "native disabled drops keyboard focus");
  assert.equal(button.getAttribute("aria-disabled"), "true");
  await button.onclick();
  await pending;
  assert.equal(urls.length, 1, "the second press saved nothing");
  assert.equal(button.getAttribute("aria-disabled"), null);
  assert.equal(b.dom.document.activeElement, button);
});
test("SAVE SETTINGS: the pressed button keeps focus while saving and ignores a second press (#14823)", async () => {
  let finish, calls = 0;
  const b = bootImportUI({ globals: { Blob, NativeDownload: { viable: () => true, isCancelled: () => false,
    saveBlob: () => { calls++; return new Promise(resolve => { finish = resolve; }); } } } });
  const button = b.dom.byId("pm-settings-all");
  button.focus();
  const pending = button.onclick();
  assert.ok(!button.disabled, "native disabled drops keyboard focus");
  assert.equal(button.getAttribute("aria-disabled"), "true");
  await button.onclick();
  assert.equal(calls, 1, "the second press saved nothing");
  finish(); await pending;
  assert.ok(!button.disabled);
  assert.equal(button.getAttribute("aria-disabled"), null);
  assert.equal(b.dom.document.activeElement, button);
});
test("a slow restore keeps focus on the pressed button and a second press starts nothing (#14823)", async () => {
  let finish, applies = 0;
  const CareerBackup = { revisionOf: () => 0, validate: () => ({ ok: true }),
    applyWithUndo: () => { applies++; return new Promise(resolve => { finish = resolve; }); } };
  const b = bootImportUI({ teams: true, globals: { Career: careerSlots, CareerBackup } });
  const button = await loadFileReview(b, { format: "apex26-save", v: 1, sections: { career: { v: 2, data: { "career.driver.0": CAREER_SAVE } } } });
  button.focus(); button.click();
  await new Promise(setImmediate);
  assert.ok(!button.disabled, "native disabled drops keyboard focus");
  assert.equal(button.getAttribute("aria-disabled"), "true");
  button.click();
  await new Promise(setImmediate);
  assert.equal(applies, 1, "the second press restored nothing");
  finish({ ok: false, reason: "conflict", slot: "driver:0" });
  await new Promise(setImmediate);
  assert.ok(!button.disabled);
  assert.equal(button.getAttribute("aria-disabled"), null);
  assert.equal(b.dom.document.activeElement, button);
});
test("SAVE FILE: a ticked career section waits for the mirror snapshot, as SAVE CAREER FILE does (#8218)", async () => {
  const urls = [];
  const b = bootImportUI({ globals: { Blob, URL: { createObjectURL: (blob) => { urls.push(blob); return "blob:test"; }, revokeObjectURL() {} },
    NativeDownload: { viable: () => false, isCancelled: () => false, saveBlob() {} } } });
  let status = { pending: true, known: false, reason: null };
  b.GameStore.store.recoveryStatus = () => status;
  const button = b.dom.byId("pm-file-save");
  await button.onclick();
  assert.equal(button.textContent, "DOWNLOAD BACKUP — CAREER BACKUP PREPARING — TRY AGAIN");
  status = { pending: false, known: false, reason: "unreadable" };
  await button.onclick();
  assert.equal(button.textContent, "DOWNLOAD BACKUP — CAREER NOT READY — UNTICK IT");
  assert.equal(urls.length, 0, "no partial backup is ever downloaded");
  b.dom.byId("pm-file-save-career").checked = false;
  await button.onclick();
  assert.equal(urls.length, 1, "without the career section the file saves");
});

test("mixed restore keeps a career conflict distinct from a storage refusal and blocks another picker", async () => {
  let finish;
  const CareerBackup = {
    revisionOf: () => 0,
    validate: () => ({ ok: true }),
    applyWithUndo: () => new Promise(resolve => { finish = resolve; }),
  };
  const b = bootImportUI({ teams: true, globals: { Career: careerSlots, CareerBackup } });
  const button = await loadFileReview(b, { format: "apex26-save", v: 1, sections: {
    settings: { v: 1, data: { audio: { volMusic: 0.3 } } },
    career: { v: 2, data: { "career.driver.0": CAREER_SAVE } },
  } });
  assert.equal(button.textContent, "APPLY FILE");
  button.click();
  await new Promise(setImmediate);
  assert.equal(button.getAttribute("aria-disabled"), "true");
  assert.equal(b.choose(Promise.resolve(volumeFile(0.8))), false, "an in-flight restore owns all file loaders");
  finish({ ok: false, reason: "conflict", slot: "driver:0" });
  await new Promise(setImmediate);
  const result = b.dom.byId("pm-restore-result").textContent;
  assert.match(result, /Settings \(1 applied\)/);
  assert.match(result, /Career \(driver:0\) refused/);
  assert.match(result, /destination changed/);
  assert.equal(b.disk.get("apex26.volMusic"), "0.3");
  assert.equal(b.dom.byId("pm-restore-reload").hidden, false);
  assert.equal(button.getAttribute("aria-disabled"), null);
  b.flushReloads();
  assert.equal(b.reloads(), 0, "a partial restore does not reload itself");
});

test("the contextual Garage loader reads a mixed file above the legacy garage cap", async () => {
  const b = bootImportUI({ globals: { Blob } });
  const button = b.dom.byId("pm-garage-load");
  const file = JSON.stringify({ format: "apex26-save", v: 1, sections: {
    garage: { v: 1, data: { "setup.haas": { wingF: 5 } } },
    progress: { v: 1, data: { progress: { padding: " ".repeat(1024 * 1024) } } },
  } });
  pickerFile(b, button, { size: new Blob([file]).size, text: () => Promise.resolve(file) });
  await new Promise(setImmediate);
  assert.deepEqual(JSON.parse(b.disk.get("apex26.setup.haas")), { wingF: 5 });
  assert.match(button.textContent, /RELOADING/);
});

// #11027 G420: a park with no perShape key is null, never {} (an empty park applied shipped defaults on the next
// rotation). LayoutPresets clamps each kept value on read (normalizeSnapshot).
test("#11027 G420: an empty or all-foreign appearanceShapes park imports as null", () => {
  const b = boot({ appearance: true });
  const file = (v) => ({ format: b.SettingsExport.FORMAT, settings: { appearance: { appearanceShapes: v } } });
  for (const park of [{}, { career: { money: 1 }, blob: "x" }]) {
    b.loadSettings(file({ v: 2, mode: "separate", live: "wide", park }));
    assert.equal(JSON.parse(b.disk.get("apex26.appearanceShapes")).park, null, JSON.stringify(park));
  }
  b.loadSettings(file({ v: 2, mode: "separate", live: "wide", park: { uiScale: 90, career: 1 } }));
  assert.deepEqual(JSON.parse(b.disk.get("apex26.appearanceShapes")).park, { uiScale: 90 }, "a park with one perShape key is kept");
});

test("the garage file restores class paint and hardware without replacing the F1 fit", () => {
  const design={body:"sprint",rim:"gold"};
  const paint={id:"custom_1",name:"Night",c1:[0,0,0],c2:[1,1,0]};
  const file=boot({disk:{
    "apex26.carDesign.GT.ferrari":JSON.stringify(design),
    "apex26.livery.custom.GT_ferrari":JSON.stringify([paint]),
    "apex26.livery.GT_ferrari":JSON.stringify(paint.id),
    "apex26.livery.ferrari":JSON.stringify("default")
  }}).garage();
  file.garage["carDesign.F1.ferrari"]=design;
  file.garage["carDesign.F3.ferrari"]=[1];
  const next=boot();
  assert.equal(next.loadGarage(file).skipped,2);
  assert.deepEqual(JSON.parse(next.disk.get("apex26.carDesign.GT.ferrari")),design);
  assert.equal(JSON.parse(next.disk.get("apex26.livery.GT_ferrari")),paint.id);
  assert.equal(JSON.parse(next.disk.get("apex26.livery.ferrari")),"default");
  assert.equal(JSON.parse(next.disk.get("apex26.livery.custom.GT_ferrari"))[0].name,paint.name);
});

test("changing Saves & Data tabs dismisses the pending all-preferences reset", () => {
  const b = bootImportUI();
  const launcher = b.dom.document.createElement("button");
  b.dom.byId("pm-panel-files").appendChild(launcher);
  b.SettingsExport.resetRow("files", launcher);
  const prompt = () => [...b.dom.document.querySelectorAll("button")].find(x => x.textContent === "CONFIRM RESET & RELOAD");
  assert.ok(prompt());
  b.dom.byId("pm-files-show-restore").click();
  assert.equal(Boolean(prompt()), false);
  assert.equal(b.reloads(), 0);
});

test("#14806: a garage file merges; keys the file omits stay on disk", () => {
  const b = boot({
    disk: {
      "apex26.parts.mercedes": JSON.stringify({ wing: 1 }),
      "apex26.parts.ferrari": JSON.stringify({ wing: 2 }),
    },
  });
  const r = b.loadGarage({
    format: "apex26-garage-v1",
    garage: { "parts.mercedes": { wing: 9 } },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(JSON.parse(b.disk.get("apex26.parts.mercedes")), { wing: 9 });
  assert.deepEqual(
    JSON.parse(b.disk.get("apex26.parts.ferrari")),
    { wing: 2 },
    "a team the file omits is not cleared",
  );
});

test("#14806: Saves and Data LOAD GARAGE FILE title does not say replace", () => {
  const b = bootImportUI();
  const title = b.dom.byId("pm-garage-load").title;
  assert.doesNotMatch(title, /Replace/i);
  assert.match(title, /Only keys in the file are written/);
});

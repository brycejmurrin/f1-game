/* save-schema-registry.test.mjs — every apex26.* WRITE in js/ must resolve in
 * SaveSchemaRegistry (owner, schema version, validator). Settings rows come
 * from SettingsExport.SPEC via ingestSettingsSpec; the rest are EXACT/PREFIX in
 * js/core/save-schema-registry.js. Complements store-registry.test.mjs
 * (inventory ratchet) with an allowlist the store can enforce.
 *
 * Run: node --test tests/unit/save-schema-registry.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import * as espree from "espree";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";
import { ROOT, jsFiles, walk, storageReceiver, lsWrappers } from "../helpers/store-key-scan.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";

const WRITE_OPS = new Set(["set", "write", "rawSet", "setItem", "remove", "removeItem"]);   // removes count: a stale or unregistered key is dropped or migrated by name
const PREFIX_WRITES = [
  { prefix: "trackPhoto.", re: /localStorage\.(?:setItem|removeItem)\(trackPhotoKey\b|rawDel\("trackPhoto\."\s*\+\s*id\)/ },
  { prefix: "parts.", re: /["']parts\.["']\s*\+/ },
  { prefix: "livery.", re: /["']livery\.["']\s*\+/ },
  { prefix: "livery.custom.", re: /["']livery\.custom\.["']\s*\+/ },
  { prefix: "setup.", re: /["']setup\.["']\s*\+/ },
  { prefix: "setupPresets.", re: /\bkey\s*\(\s*team\s*\)/ },
  { prefix: "ttlb.", re: /["']ttlb\.["']\s*\+/ },
  { prefix: "pitPlan.", re: /["']pitPlan\.["']\s*\+/ },
  { prefix: "setup.", re: /\bKEY\s*\+\s*teamId/ },
  // SetupTune.keyFor(team): setup.<team> in free play, careerSetup.<flavour>.<slot>.<team> in a career (#5036).
  { prefix: "careerSetup.driver.0.", re: /\bkeyFor\s*\(/ },
];

/** Literal keys READ but deliberately unregistered, by file: hand-set dev / A-B flags with no writer
 *  (store-registry.test.mjs WRITERLESS). */
const READ_EXEMPT = new Map([
  ["js/camera/cockpit-opts.js", new Set(["cockpitTurnChase"])],   // hand-set reload-only camera A/B flag
  ["js/car/car-draw.js", new Set(["mirrorBodyLod"])],   // hand-set reload-only mirror body LOD experiment; see docs/DEBUG-HOOKS.md
  ["js/car/car-mesh.js", new Set(["aeroEdge"])],   // hand-set aero-edge mesh toggle, default off
  ["js/game.js", new Set(["tlxWarmBeforePack"])],   // hunt 5 A kill switch, set by hand
  ["js/render/renderer-boot.js", new Set(["gfxBootStepMs"])],   // slow-CI boot step cap, set by specs
  ["js/render/three/tlx.js", new Set(["tlxFixedTargets"])],   // hand-set TLX A/B kill switch
  ["js/render/three/tlx-matpack.js", new Set(["tlxPackAsync"])],   // #2149 kill switch, moved with the pack (#7875 PR B2)
  ["js/render/three/tlx-post.js", new Set(["tlxMir11", "tlxTag8", "tlxGodray11"])],   // hand-set phone format trims (#2649), read through _fmtOn
]);
const READ_OPS = new Set(["get", "getItem", "raw"]);   // M1-17: a read of a key the registry cannot resolve is a typo or an orphan

/** Files whose DYNAMIC-key writes relay keys named elsewhere (SPEC / PREFIX helpers).
 *  Literal keys in these files are still checked. */
const PASSTHROUGH_FILES = new Set([
  "js/career/custom-team.js",   // identitySet/Get relays: keys are customTeam / livery.* below
  "js/car/custom-liveries.js",   // setIdentityValue relay for livery.* keys
  "js/career/restore-points.js",   // writes the captured slot key back, never a new one
  "js/ui/settings-export-body.js",   // the SPEC relay moved with the body (#4748)
  "js/ui/setting-row.js",   // SettingRow.saveDelta: the one "null at default" saver; its callers own the keys (#7923 m19)
  "js/ui/scale.js",
  "js/ui/screen-looks.js",
  "js/ui/pause-opts.js",
  "js/ui/appearance-studio.js",
  "js/ui/appearance-studio-ui.js", // VISUAL_KEYS relay moved with the body (#4978 row 5)
  "js/ui/key-binds.js",
  "js/ui/share-code.js",
  "js/input/steer-tuning.js",
  "js/perf/metrics-overlay.js",
  "js/perf/phone-recorder.js",
  "js/audio/spotify.js",
  "js/camera/cockpit-opts.js",
  "js/career/career.js",
  "js/race/pit-lane.js",
  "js/race/pit-strategy.js",
]);

/** Files whose DYNAMIC raw-localStorage writes are a relay or a sweep over keys owned elsewhere
 *  (M1-17 write half: any other unresolved ls key is a finding). Literal keys are still checked. */
const LS_DYNAMIC_EXEMPT = new Map([
  ["js/core/store.js", "GameStore itself: every registered key passes through its write/remove/quota sweep"],
  ["js/data/api-transport.js", "transport read/write/remove relay for js/data/api.js (apex26.api.* prefix)"],
  ["js/data/real-race-fetch.js", "apex26.api.* / apex26.realrace.v1.* cache entries keyed by url or session"],
  ["js/perf/bench-run.js", "benchmark snapshot restore: writes back exactly the keys it captured"],
  ["js/render/shared/compatibility-recovery.js", "clears RendererPicker.RENDERER_LS_KEYS (each one a literal key, checked in renderer-picker.js)"],
  ["js/xr/xr-boot.js", "restores the PIN_KEYS pair (gfxBackend, tlxForceGL) from apex26.xrPrevBackend"],
]);

/** The only literal keys deliberately unregistered, by file. */
const LITERAL_EXEMPT = new Map([
  ["js/car/ghost.js", new Set(["apex_ghost_v1"])],   // legacy key, only ever read and removed after migration to the registered ghost store
  ["js/perf/phone-recorder.js", new Set(["phoneRec"])],   // transient soak-run scratch blob, kept out of export/backup on purpose
  ["js/input/phone-pad-page.js", new Set(["padLayout"])],   // controller.html's own WHEEL LAYOUT, written by the phone page's localStorage (never GameStore, the registry's only runtime reader), no export/backup; kept off the eager boot budget (#5803)
  ["js/agent/apex-cam.js", new Set(["aeroEdge"])],   // __apex.aeroEdge debug latch (CarMesh.drawAeroEdge), off by default, no export/backup; moved with the garage hooks (#7445)
]);

function loadRegistry(log) {
  const ctx = {
    console, Math, JSON, Object, Array, Number, String, Map, Set, isFinite,
    Teams: { LIST: [{ id: "haas", drivers: [{ code: "A" }, { code: "B" }] }] },
    Log: log || { warn() {}, info() {} },
  };
  vm.createContext(ctx);
  seedSaveMigrate(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/save-schema-registry.js"), "utf8"), ctx, { filename: absSrc("js/core/save-schema-registry.js") });
  ensureM4(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/settings-export.js"), "utf8"), ctx, { filename: absSrc("js/ui/settings-export.js") });
  return vm.runInContext("SaveSchemaRegistry", ctx);
}

const STORE_OPS = new Set([...READ_OPS, ...WRITE_OPS]);
const scannedFiles = new Map();

function scanStoreCalls(file) {
  if (scannedFiles.has(file)) return scannedFiles.get(file);
  const rel = file;
  const src = fs.readFileSync(path.join(ROOT, file), "utf8");
  const lines = src.split("\n");
  let ast;
  try { ast = espree.parse(src, { ecmaVersion: 2022, loc: true, range: true }); }
  catch (e) { throw new Error(`${file}: ${e.message}`); }

  const alias = new Map();
  walk(ast, (n) => {
    if (n.type !== "VariableDeclarator" || !n.id || n.id.type !== "Identifier") return;
    if (n.init && n.init.type === "Literal" && typeof n.init.value === "string") alias.set(n.id.name, n.init.value);
  });

  // M1-17 write half: a file-local wrapper `function lsSet(k, v) { localStorage.setItem(k, v) }`
  // is a storage call too. Map wrapper name -> the localStorage op it relays its FIRST param to;
  // the relay site inside the wrapper body is the wrapper itself, not a dynamic write.
  const wrappers = lsWrappers(ast);   // name -> { op, param, range } (tests/helpers/store-key-scan.mjs)
  const insideWrapperRelay = (kNode) => {
    for (const w of wrappers.values()) {
      if (kNode.name === w.param && kNode.range[0] >= w.range[0] && kNode.range[1] <= w.range[1]) return true;
    }
    return false;
  };

  const reads = [], writes = [];
  walk(ast, (n) => {
    if (n.type !== "CallExpression") return;
    const c = n.callee;
    if (!c) return;
    let onLs = false, onStore = false, how = null;
    if (c.type === "Identifier" && wrappers.has(c.name)) {
      how = wrappers.get(c.name).op;
      if (!STORE_OPS.has(how)) return;
      onLs = true;
    } else {
      if (c.type !== "MemberExpression" || c.computed) return;
      how = c.property && c.property.name;
      if (!STORE_OPS.has(how)) return;
      const recv = storageReceiver(c.object);
      onLs = recv === "ls"; onStore = recv === "store";
      if (!onLs && !onStore) return;
    }
    const kNode = n.arguments && n.arguments[0];
    if (!kNode) return;
    if (onLs && kNode.type === "Identifier" && insideWrapperRelay(kNode)) return;
    if (kNode.type === "Literal" && typeof kNode.value !== "string") return;   // mirrorForeign(null): "all keys", not a key
    let key = null;
    if (kNode.type === "Literal" && typeof kNode.value === "string") {
      key = kNode.value.replace(/^apex26\./, "");
    } else if (kNode.type === "Identifier" && alias.has(kNode.name)) {
      key = alias.get(kNode.name).replace(/^apex26\./, "");
    } else if (kNode.type === "TemplateLiteral" && kNode.expressions.length === 1
      && kNode.quasis.length === 2 && kNode.quasis[0].value.cooked === "apex26."
      && kNode.expressions[0].type === "Identifier" && alias.has(kNode.expressions[0].name)) {
      key = alias.get(kNode.expressions[0].name);
    }
    const line = kNode.loc ? kNode.loc.start.line : 0;
    const sites = READ_OPS.has(how) ? reads : writes;
    if (key) sites.push({ file: rel, line, key, kind: onLs ? "ls" : "store", op: how, value: n.arguments[1] || null });
    else if (onLs && kNode.type === "Literal") sites.push({ file: rel, line, key: String(kNode.value).replace(/^apex26\./, ""), kind: "ls" });
    // An ls key the scan cannot resolve (a non-alias identifier, a call, a concat) is a
    // dynamic write like a store one: never silently dropped (M1-17 write half).
    else if (sites === writes) writes.push({ file: rel, line, key: null, kind: "dynamic", text: lines[line - 1] || "" });
  });
  const result = { reads, writes };
  if (file.startsWith("js/")) scannedFiles.set(file, result);
  return result;
}

const scanStoreWrites = (file) => scanStoreCalls(file).writes;
/** Reads with a literal / const-alias key; a dynamic read key is never a finding (see PASSTHROUGH_FILES). */
const scanStoreReads = (file) => scanStoreCalls(file).reads;

function dynamicCovered(text) {
  for (const p of PREFIX_WRITES) if (p.re.test(text)) return p.prefix + "*";
  return null;
}

test("SettingsExport.SPEC rows are registered after ingest", () => {
  const R = loadRegistry();
  assert.ok(R.settingsSpec && R.settingsSpec.length > 100);
  for (const row of R.settingsSpec) {
    const e = R.resolve(row.k);
    assert.ok(e, `SPEC key ${row.k} missing from SaveSchemaRegistry`);
    assert.equal(e.lane, row.lane, `${row.k}: lane mismatch`);
  }
});

test("every store/localStorage write in js/ resolves in the manifest", () => {
  const R = loadRegistry();
  const bad = [];
  for (const f of jsFiles("js")) {
    for (const site of scanStoreWrites(f)) {
      // A passthrough file may relay a DYNAMIC key (resolved by its caller); a
      // LITERAL apex26.* key written there must still resolve (review M1-17).
      if (PASSTHROUGH_FILES.has(site.file) && !site.key) continue;
      if (LS_DYNAMIC_EXEMPT.has(site.file) && !site.key) continue;
      if (site.key) {
        if (LITERAL_EXEMPT.get(site.file)?.has(site.key)) continue;
        if (!R.resolve(site.key)) bad.push(`${site.file}:${site.line} apex26.${site.key}`);
        continue;
      }
      const hint = dynamicCovered(site.text);
      if (hint) continue;
      if (/slotKey\s*\(/.test(site.text)) continue;
      bad.push(`${site.file}:${site.line} dynamic write (add PREFIX or literal key): ${site.text.trim()}`);
    }
  }
  assert.deepEqual(bad, [], `unregistered write site(s):\n${bad.join("\n")}`);
});

test("every literal store/localStorage READ in js/ resolves in the manifest (M1-17)", () => {
  const R = loadRegistry();
  const bad = [];
  let seen = 0;
  for (const f of jsFiles("js")) for (const site of scanStoreReads(f)) {
    seen++;
    if (LITERAL_EXEMPT.get(site.file)?.has(site.key) || READ_EXEMPT.get(site.file)?.has(site.key)) continue;
    if (!R.resolve(site.key)) bad.push(`${site.file}:${site.line} apex26.${site.key}`);
  }
  assert.ok(seen > 100, `only ${seen} literal reads scanned — the read scan has stopped seeing the store`);
  assert.deepEqual(bad, [], `read of unregistered key(s):\n${bad.join("\n")}`);
});

test("the read scan sees literal and aliased reads and ignores writes and dynamic keys (positive control)", async () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "ssr-"));
  try {
    const rel = path.relative(ROOT, path.join(dir, "probe.js"));
    fs.writeFileSync(path.join(ROOT, rel), [
      'const K = "apex26.aliasRead";',
      'store.get("litRead", 1); G.store.raw("rawRead"); localStorage.getItem("apex26.lsRead"); localStorage.getItem(K);',
      'store.set("writeOnly", 1); store.get(dyn); other.get("notStore");',
    ].join("\n"));
    assert.deepEqual(scanStoreReads(rel).map((x) => x.key).sort(), ["aliasRead", "litRead", "lsRead", "rawRead"]);
    assert.deepEqual(scanStoreWrites(rel).map((x) => x.key), ["writeOnly"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the write scan sees a file-local ls wrapper and never drops an unresolved ls key (M1-17 write half)", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "ssr-"));
  try {
    const rel = path.relative(ROOT, path.join(dir, "probe.js"));
    fs.writeFileSync(path.join(ROOT, rel), [
      'const LS_K = "apex26.wrapped";',
      'function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (_) { return false; } }',
      'const lsDel = (k) => localStorage.removeItem(k);',
      'lsSet(LS_K, "1"); lsDel("apex26.wrappedDel"); localStorage.setItem(someKey, "x");',
    ].join("\n"));
    const w = scanStoreWrites(rel);
    assert.deepEqual(w.filter((x) => x.key).map((x) => x.key).sort(), ["wrapped", "wrappedDel"],
      "a wrapper call with an alias or literal key resolves to that key");
    assert.deepEqual(w.filter((x) => !x.key).map((x) => x.line), [4],
      "the non-alias identifier key is a dynamic site; the wrapper bodies' own relays are not");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("LS_DYNAMIC_EXEMPT names only files that still make a dynamic ls write", () => {
  for (const [file, why] of LS_DYNAMIC_EXEMPT) {
    assert.ok(why.length > 10, `${file}: an exemption needs a reason`);
    assert.ok(scanStoreWrites(file).some((x) => !x.key), `${file} no longer writes a dynamic ls key: drop its LS_DYNAMIC_EXEMPT row`);
  }
});

test("career validator rejects non-objects and accepts a minimal save", () => {
  const R = loadRegistry();
  assert.equal(R.validateKey("career.driver.0", null), true);
  assert.equal(R.validateKey("career.driver.0", { flavour: "driver", team: "haas", money: 1 }), true);
  assert.equal(R.validateKey("career.driver.0", []), false);
});

// #14128: Career.save writes on every commit; the write-path check is shape-only, so a
// career write never clones the save nor runs the migration ladder.
test("a career slot write runs migrateCareer 0 times (shape-only check, #14128)", () => {
  const disk = new Map(), warns = [];
  const ctx = vm.createContext({ console, Math, JSON, Object, Array, Number, String, Map, Set, isFinite, Promise,
    setTimeout, clearTimeout, window: { addEventListener() {} },
    localStorage: { get length() { return disk.size; }, key: (i) => [...disk.keys()][i], getItem: (k) => disk.get(k) ?? null,
      setItem: (k, v) => { disk.set(k, String(v)); }, removeItem: (k) => disk.delete(k) },
    Teams: { LIST: [{ id: "haas", drivers: [{ code: "A" }, { code: "B" }] }] },
    Log: { warn: (...a) => warns.push(a.join(" ")), info() {} } });
  seedSaveMigrate(ctx);
  const real = vm.runInContext("SaveMigrate", ctx), calls = [];
  // Any SaveMigrate entry point a write reaches is counted (validateCareerSave clones + migrates).
  ctx.SaveMigrate = Object.fromEntries(Object.entries(real).map(([p, f]) =>
    [p, typeof f === "function" ? (...a) => { calls.push(p); return f.apply(real, a); } : f]));
  const src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var");
  vm.runInContext(src("js/core/save-schema-registry.js"), ctx, { filename: absSrc("js/core/save-schema-registry.js") });
  vm.runInContext(src("js/core/store.js"), ctx, { filename: absSrc("js/core/store.js") });
  const store = vm.runInContext("GameStore.store", ctx);
  calls.length = 0;
  const save = { v: 5, flavour: "driver", team: "haas", money: 10, history: [{ pos: 1, pts: 200, year: 2025 }] };
  const r = store.write("career.driver.0", save);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(calls.filter((c) => /migrate|validateCareerSave/i.test(c)), [], "a career write must not migrate");
  assert.ok(disk.has("apex26.career.driver.0"), "the slot is written");
  store.write("career.driver.0", ["not", "a", "save"]);
  assert.ok(warns.some((w) => w.includes("invalid save value apex26.career.driver.0")), "a wrong shape still warns");
});

test("SaveMigrate.validateCareerSave (full ladder, off the write path) accepts a slot save", () => {
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, console,
    Teams: { LIST: [{ id: "haas", drivers: [{ code: "A" }, { code: "B" }] }] },
    Log: { warn() {}, info() {} } });
  seedSaveMigrate(ctx);
  const SM = vm.runInContext("SaveMigrate", ctx);
  assert.equal(SM.validateCareerSave({ flavour: "driver", team: "haas", money: 10 }), true);
  assert.equal(SM.validateCareerSave("nope"), false);
});

test("setupPresets.<team> resolves (garage named sheets; review F1)", () => {
  const R = loadRegistry();
  const e = R.resolve("setupPresets.mercedes");
  assert.ok(e, "setupPresets.mercedes must resolve");
  assert.equal(e.owner, "js/garage/setup-presets.js");
  assert.equal(e.lane, "json");
  R.strict = true;
  assert.doesNotThrow(() => R.noteWrite("setupPresets.haas", "json"));
});

test("classCup1/<class>/<driverId> resolves to the class cup in the progress section; F1 and odd ids do not (#12696)", () => {
  const R = loadRegistry();
  for (const k of ["classCup1/F2/verstappen", "classCup1/F3/norris", "classCup1/GT/hamilton"]) {
    const e = R.resolve(k);
    assert.ok(e, k + " must resolve");
    assert.equal(e.owner, "car-studio/series.mjs");
    assert.equal(e.section, "progress");
    assert.equal(e.validate({ tracks: ["monza"], table: [{ id: "verstappen", points: 25, rank: 1 }] }), true);
  }
  for (const k of ["classCup1/F1/verstappen", "classCup1/GT/", "classCup1/GT/a.b", "classCup2/GT/norris"]) assert.equal(R.resolve(k), null, k);
  R.strict = true;
  assert.doesNotThrow(() => R.noteWrite("classCup1/F2/leclerc", "json"));
});

test("careerSetup.<flavour>.<slot>.<team> resolves to SetupTune; a malformed slot does not (#5036)", () => {
  const R = loadRegistry();
  for (const k of ["careerSetup.driver.0.mercedes", "careerSetup.myteam.2.custom"]) {
    const e = R.resolve(k);
    assert.ok(e, k + " must resolve");
    assert.equal(e.owner, "js/garage/setup-tune.js");
  }
  assert.equal(R.resolve("careerSetup.driver.3.mercedes"), null);
  R.strict = true;
  assert.doesNotThrow(() => R.noteWrite("careerSetup.driver.1.haas", "json"));
});

test("every career save row pins v to SaveMigrate.CAREER_V; careerSetup is a career row (#7338 D-E)", () => {
  const R = loadRegistry();
  const ctx = { console, Math, JSON, Object, Array, Number, String, Map, Set, isFinite };
  vm.createContext(ctx); seedSaveMigrate(ctx);
  const CAREER_V = vm.runInContext("SaveMigrate.CAREER_V", ctx);
  assert.equal(R.SECTIONS.career.v, CAREER_V, "the career section");
  for (const k of ["career.driver.0", "career.myteam.2", "career"]) {
    const e = R.resolve(k);
    assert.ok(e, k + " must resolve");
    assert.equal(e.v, CAREER_V, k + ": a slot row behind CAREER_V mislabels every save it covers");
    assert.equal(e.owner.split(" ")[0], "js/career/career.js", k + " is owned by Career, not a dev flag");
  }
  for (const k of ["careerSetup.driver.0.mercedes", "careerSetup.myteam.2.custom"]) {
    const f = R.family(k);
    assert.equal(f.section, "career", k + " belongs to its career slot");
    assert.deepEqual({ health: f.health, mirror: f.mirror, writerLock: f.writerLock },
      { health: "Career saves", mirror: "career", writerLock: true }, k + ": family unchanged by the move");
  }
});

test("the automatic UI flags (designerCoached, camComfortPref) are registered, typed, and device-local (#2320)", () => {
  const R = loadRegistry();
  R.strict = true;   // an unregistered write would throw
  for (const k of ["designerCoached", "camComfortPref"]) assert.doesNotThrow(() => R.noteWrite("apex26." + k), k);
  assert.equal(R.resolve("designerCoached").lane, "json");
  assert.equal(R.resolve("camComfortPref").lane, "raw");
  assert.ok(R.validateKey("designerCoached", true) && !R.validateKey("designerCoached", "yes"));
  assert.ok(R.validateKey("camComfortPref", "on") && R.validateKey("camComfortPref", "off") && !R.validateKey("camComfortPref", "maybe"));
  // Device-derived / tutorial state stays out of settings backups.
  const exported = new Set(R.settingsSpec.map((row) => row.k));
  assert.ok(!exported.has("designerCoached") && !exported.has("camComfortPref"));
  // Unknown-key detection is not weakened.
  assert.throws(() => R.noteWrite("apex26.designerCoachedTypo"), /unregistered save key/);
});

test("errorReports (the shell's Sentry off switch) is registered, typed, and device-local (#16218)", () => {
  const R = loadRegistry();
  R.strict = true;
  assert.doesNotThrow(() => R.noteWrite("apex26.errorReports", "raw"));
  assert.equal(R.resolve("errorReports").lane, "raw");
  assert.equal(R.family("errorReports").section, "device");
  assert.ok(R.validateKey("errorReports", "on") && R.validateKey("errorReports", "off") && !R.validateKey("errorReports", "maybe"));
  assert.ok(!R.settingsSpec.some((row) => row.k === "errorReports"), "one device's choice never travels in a settings backup");
});

/** The lane a write site implies: store.rawSet writes raw text, store.set/write JSON-encodes,
 *  a bare localStorage.setItem is raw unless its value is a JSON.stringify(...) call. */
function impliedLane(site) {
  if (site.kind === "store") return site.op === "rawSet" ? "raw" : (site.op === "set" || site.op === "write") ? "json" : null;
  if (site.op !== "setItem" || !site.value) return null;
  const v = site.value;
  const isStringify = v.type === "CallExpression" && v.callee && v.callee.type === "MemberExpression"
    && v.callee.object && v.callee.object.name === "JSON" && v.callee.property && v.callee.property.name === "stringify";
  return isStringify ? "json" : "raw";
}

test("a raw-text write site is never registered on the json lane (#5023)", () => {
  const R = loadRegistry();
  const bad = [];
  for (const f of jsFiles("js")) {
    for (const site of scanStoreWrites(f)) {
      if (!site.key) continue;
      const want = impliedLane(site), e = R.resolve(site.key);
      // Only raw text registered json is a defect: a store.get JSON.parse-fails and dropCorrupt deletes
      // the value. JSON text in a raw-lane key reads back as the same string (iosInstallSeen, packIndex).
      if (want !== "raw" || !e || e.lane !== "json") continue;
      bad.push(`${site.file}:${site.line} apex26.${site.key} ${site.kind}.${site.op} writes ${want}, registered ${e.lane}`);
    }
  }
  assert.deepEqual(bad, [], `lane mismatch(es):\n${bad.join("\n")}`);
});

test("deviceOnly marks the phone bridge token, and only credentials (#6638)", () => {
  const R = loadRegistry();
  assert.deepEqual([R.deviceOnly("apex26.bridgeToken"), R.deviceOnly("bridgeToken")], [true, true]);
  for (const k of ["bridgeStatus", "gfxBackend", "benchRun", "livery.x", "nope.unregistered"]) assert.equal(R.deviceOnly(k), false, k);
});

test("noteWrite warns once per unregistered key, not on every write (#7606)", () => {
  const warns = [];
  const R = loadRegistry({ warn(_ch, msg) { warns.push(String(msg)); }, info() {} });
  for (let i = 0; i < 3; i++) R.noteWrite("apex26.noSuchKey7606");
  R.noteWrite("apex26.otherMissing7606");
  assert.equal(R.noteWrite("noSuchKey7606"), null, "short and prefixed keys share one memo row");
  assert.deepEqual(warns, ["unregistered save key apex26.noSuchKey7606", "unregistered save key apex26.otherMissing7606"]);
  assert.ok(R.noteWrite("apex26.designerCoached"), "a registered key still resolves through the memo");
  R.strict = true;
  assert.throws(() => R.noteWrite("apex26.noSuchKey7606"), /unregistered save key/, "strict still throws on a repeat");
});

test("Object.prototype names resolve to nothing, so family() answers null instead of throwing (#7748)", () => {
  const R = loadRegistry();
  for (const k of ["constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"]) {
    assert.equal(R.resolve(k), null, k);
    assert.equal(R.family(k), null, k);
    assert.equal(R.validateKey(k, {}), false, k);
  }
});

test("circuit photo schema accepts only bounded JPEG data URLs", () => {
  const R = loadRegistry(), key = "trackPhoto.spa", photo = "data:image/jpeg;base64,ZmFrZQ==";
  assert.equal(R.validateKey(key, photo), true);
  assert.equal(R.validateKey(key, "https://example.invalid/"), false);
  assert.equal(R.validateKey(key, photo + "A".repeat(84000)), false);
});

test("cache-section family() rows are the quota-recovery set; progress rows are not (#13508 m2)", () => {
  const R = loadRegistry();
  assert.equal(R.family("api.https://example.invalid/").section, "cache");
  assert.equal(R.family("realrace.v1.1").section, "cache");
  assert.equal(R.family("ttlb.monza").section, "progress");
  assert.equal(R.SECTIONS.cache.disposable, true);
});

test("ttlb validator accepts a newer {v,laps} board and rejects a shapeless object (#13508 m1/m3)", () => {
  const R = loadRegistry();
  assert.equal(R.validateKey("ttlb.monza", { v: 3, laps: [{ t: 81.2 }] }), true);
  assert.equal(R.validateKey("ttlb.monza", { v: 2, laps: [] }), true);
  assert.equal(R.validateKey("ttlb.monza", { foo: 1 }), false);
});

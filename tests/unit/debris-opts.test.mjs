/* debris-opts — the DEBRIS switch as a player setting, not a console call (PostFxOpts.debris in
 * js/ui/post-fx-opts.js; the DebrisOpts module had its own file until 2026-11-10).
 *
 * The failure this guards is the quiet one: a wiring module that still ships,
 * still looks right in the shell, and simply stops claiming its row. So this
 * runs the REAL module over a stub SettingRow and a stub DebrisWorld and
 * asserts the three things that make the switch a switch — it claims an id the
 * shell actually declares, the row round-trips through the key
 * js/physics/debris-world.js reads, and BOTH halves fire on a write (the stored
 * key for the next boot, setEnabled for this one).
 *
 * The key semantics are pinned against create()'s own reading rather than
 * described: `getItem("apex26.debris") || "1"` then `=== "1"`.
 *
 * Run: node --test tests/unit/debris-opts.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";

const FILE = "js/ui/post-fx-opts.js";
const SRC = fs.readFileSync(path.join(ROOT, FILE), "utf8").replace(/^const\b/gm, "var");
const DEFAULTS = (() => {   // the REAL shipped SettingsDefaults, not a stub that answers "0" for everything
  const ctx = vm.createContext({ PhysicsConsts });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/data/settings-defaults.js"), "utf8").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/data/settings-defaults.js") });
  return vm.runInContext("SettingsDefaults", ctx);
})();
const SHELL = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

function load({ stored = {}, readyState = "complete", world = true } = {}) {
  const rows = new Map();
  const calls = [];
  const sb = {
    Math, console, Object, Array, JSON, String, Number,
    GameStore: { store: {
      // like GameStore.raw: the stored value, else the shipped default for a listed key, else null
      raw: (k) => (k in stored ? stored[k] : DEFAULTS.has(k.replace(/^apex26\./, "")) ? DEFAULTS.get(k.replace(/^apex26\./, "")) : null),
      rawSet: (k, v) => { stored[k] = String(v); return true; },
    } },
    SettingRow: {
      wire: (id, spec) => rows.set(id, spec),
      labels: (vals) => vals.map((v) => [v, v.toUpperCase()]),
    },
    document: { readyState, _handlers: {}, addEventListener(ev, fn) { this._handlers[ev] = fn; } },
  };
  if (world) sb.DebrisWorld = { setEnabled: (on) => { calls.push(on); return { enabled: on }; } };
  sb.window = sb;
  const ctx = vm.createContext(sb);
  vm.runInContext(SRC, ctx, { filename: absSrc(FILE) });
  return { M: vm.runInContext("PostFxOpts.debris", ctx), rows, calls, stored, doc: sb.document };
}

test("it claims pm-debris, and the shell declares that row with its select", () => {
  const { rows } = load();
  assert.ok(rows.has("pm-debris"), "the DEBRIS row is claimed");
  assert.ok(SHELL.includes('id="pm-debris"'), "pm-debris must exist in index.html");
  assert.ok(SHELL.includes('id="pm-debris-sel"'), "pm-debris-sel must exist — SettingRow needs the select");
  assert.ok(SHELL.includes('id="pm-debris-label" data-i18n="pause.debris">DEBRIS<'), "the row must be labelled DEBRIS");
});

test("an unset key reads OFF from the shipped SettingsDefaults value", () => {
  assert.equal(DEFAULTS.get("debris"), "0", "the shipped default is OFF");
  const { M, rows } = load();
  assert.equal(M.on(), false);
  assert.equal(rows.get("pm-debris").read(), "off");
});

test("the key is read the way debris-world.js create() reads it", () => {
  // Both consumers must use the store's raw lane so SettingsDefaults can
  // supply the same value when no player override exists.
  const src = fs.readFileSync(path.join(ROOT, "js/physics/debris-world.js"), "utf8");
  assert.match(src, /GameStore\.store\.raw\("debris"\)/,
    "create() must resolve debris through SettingsDefaults");
  for (const [raw, want] of [["", false], ["1", true], ["0", false], ["yes", false], ["true", false]]) {
    const { M } = load({ stored: { "apex26.debris": raw } });
    assert.equal(M.on(), want, `raw ${JSON.stringify(raw)} must read ${want}`);
  }
});

test("a write persists the key AND applies live, in both directions", () => {
  const { rows, stored, calls } = load();
  rows.get("pm-debris").write("off");
  assert.equal(stored["apex26.debris"], "0", "the next boot must see the choice");
  assert.deepEqual(calls, [false], "and this boot must free the world now");
  assert.equal(rows.get("pm-debris").read(), "off", "read() reflects the write");

  rows.get("pm-debris").write("on");
  assert.equal(stored["apex26.debris"], "1");
  assert.deepEqual(calls, [false, true], "turning it back on re-arms the lazy load");
  assert.equal(rows.get("pm-debris").read(), "on");
});

test("the stored half still lands when DebrisWorld is absent", () => {
  // The module loads with the other opts files, ahead of any guarantee that
  // the world module ran — an absent DebrisWorld must not cost the player
  // their setting.
  const { rows, stored } = load({ world: false });
  rows.get("pm-debris").write("off");
  assert.equal(stored["apex26.debris"], "0");
});

test("it wires on DOMContentLoaded when the document is still loading", () => {
  const { rows, doc } = load({ readyState: "loading" });
  assert.equal(rows.size, 0, "precondition: nothing claimed yet");
  doc._handlers.DOMContentLoaded();
  assert.ok(rows.has("pm-debris"), "the row is claimed once the shell exists");
});

test("the key is registered for settings export/import", () => {
  // A player setting that a settings file cannot carry is half a setting, and
  // this is exactly the gap the driving-line keys had.
  const spec = fs.readFileSync(path.join(ROOT, "js/ui/settings-export.js"), "utf8");
  assert.match(spec, /\{\s*k:\s*"debris",\s*lane:\s*"raw"/,
    "js/ui/settings-export.js SPEC must carry debris on the raw lane");
});

test("it reaches nothing from game.js — no G, Tracks, player or gfx", () => {
  // load() runs in a sandbox with no G, Tracks, player or gfx: any reach for one
  // throws a ReferenceError during wiring, a read or a write.
  const { M, rows, doc } = load({ readyState: "loading" });
  doc._handlers.DOMContentLoaded();
  const row = rows.get("pm-debris");
  assert.doesNotThrow(() => { M.on(); row.read(); row.write("on"); row.write("off"); });
});

test("a Rapier build that throws degrades debris off instead of rejecting race entry (bug-hunt 7.2)", async () => {
  // buildWorld() was the one Rapier chain with no catch: prime() sits on the
  // race-entry path and step() on the per-frame one.
  const src = fs.readFileSync(path.join(ROOT, "js/physics/debris-world.js"), "utf8")
    .replace("import(url)", "__importRapier()");
  const chain = new Proxy({}, { get: (t, k) => (k === "then" ? undefined : () => chain) });
  const rapier = { default: {
    init: () => Promise.resolve(),
    World: class { createRigidBody() { return {}; } createCollider() { throw new Error("wasm trap"); } free() {} },
    EventQueue: class { free() {} },
    RigidBodyDesc: chain, ColliderDesc: chain, TriMeshFlags: {}, ActiveEvents: {},
  } };
  const warns = [];
  const G = { track: {}, cars: [{ s: 0, x: 0 }] };
  const ctx = vm.createContext({ PhysicsConsts,
    URL, document: {}, location: { href: "http://localhost/js/game.js" },
    GameStore: { store: { raw: () => "1" } }, localStorage: { getItem: () => null },
    requestIdleCallback() {}, Log: { warn: (...a) => warns.push(a), info() {} }, setTimeout, clearTimeout,
    __importRapier: () => Promise.resolve(rapier),
    LazyBundles: { live: () => ({ ensureBundle: () => Promise.resolve(true) }) },   // the pools are evaluated eagerly below
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/core/mat4.js"), "utf8") + "; this.M4 = M4;", ctx, { filename: absSrc("js/core/mat4.js") });   // M4.rng32 binds at eval
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/physics/debris-pools.js"), "utf8"), ctx, { filename: absSrc("js/physics/debris-pools.js") });   // LAZY_DEBRIS, eager here
  vm.runInContext(src, ctx);
  const M = vm.runInContext("DebrisWorld", ctx);
  M.create(G);
  assert.equal(await M.ready(), true, "the wasm itself loaded");
  assert.equal(M.active(), true);
  assert.doesNotThrow(() => assert.equal(M.prime(), false, "prime() reports no world"));
  assert.equal(M.active(), false, "a failed build disables debris");
  assert.ok(warns.length >= 1, "the failure is logged, not swallowed");
  assert.doesNotThrow(() => M.step(1 / 60));
});

// ── #11946 B3: debris spawns sit on the BANKED road, not the centreline ─────────
// mirrorPose (the car's kinematic mirror) and promoteBarrier (the wall panels) read
// Tracks.sample's centreline p[1] alone, while marbleGrip adds Tracks.banking().dy:
// on banked road the mirrors and panels spawned below the road surface. The REAL
// function bodies run here over a stub Tracks whose bank lifts the road by 0.2 m per
// metre of lateral offset.
const WORLD_SRC = fs.readFileSync(path.join(ROOT, "js/physics/debris-world.js"), "utf8");
const POOLS_SRC = fs.readFileSync(path.join(ROOT, "js/physics/debris-pools.js"), "utf8");
function extractFn(src, name) {
  const i = src.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name}() not found — was it renamed?`);
  let depth = 0;
  for (let k = src.indexOf("{", i); k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) return src.slice(i, k + 1);
  }
  throw new Error(`unbalanced braces reading ${name}()`);
}
const constLine = (src, re) => { const m = src.match(re); assert.ok(m, `${re} not found`); return m[0]; };
const P1 = 3.0, BANK_PER_M = 0.2;   // centreline height; bank lift per metre of lateral offset
const BANKED_TRACKS = {
  sample(_t, _s, out) { out.p = [10, P1, 20]; out.r = [1, 0, 0]; out.t = [0, 0, 1]; out.hw = 7; return out; },
  banking(_t, _s, x, out) { out.dy = BANK_PER_M * x; out.roll = 0.1; return out; },
  wallAt: () => 9,
};

test("#11946 B3 mirrorPose lifts the car mirror by the bank at the car's lateral offset", () => {
  const ctx = vm.createContext({ Math, Tracks: BANKED_TRACKS });
  vm.runInContext([
    constLine(WORLD_SRC, /^const _smp = .*$/m), constLine(WORLD_SRC, /^const _v = .*$/m),
    constLine(POOLS_SRC, /^const _bankScratch = .*$/m), extractFn(POOLS_SRC, "bankDy"),
    "const _P = { bankDy }; const _q = { x: 0, y: 0, z: 0, w: 1 };",
    extractFn(WORLD_SRC, "mirrorPose"), "globalThis.__pose = (t, c) => { mirrorPose(t, c); return _v.y; };",
  ].join("\n"), ctx, { filename: absSrc("js/physics/debris-world.js") });
  const x = 4;
  assert.equal(ctx.__pose({}, { s: 100, x }), P1 + BANK_PER_M * x + 0.45, "p[1] + bank.dy + mirror offset");
});

test("#11946 B3 promoteBarrier seats the wall panel on the banked road at the wall line", () => {
  const made = [];
  const world = {
    createRigidBody: (d) => ({ desc: d }),
    createCollider: () => ({ handle: made.length, setActiveEvents() {}, setContactForceEventThreshold() {} }),
    createImpulseJoint: () => ({}),
  };
  const desc = () => { const d = { setTranslation(x, y, z) { d.y = y; made.push(y); return d; }, setRotation() { return d; } }; return d; };
  const cuboid = () => { const c = { setMass: () => c, setFriction: () => c, setRestitution: () => c }; return c; };
  const RAPIER = { RigidBodyDesc: { fixed: desc, dynamic: desc }, ColliderDesc: { cuboid }, ActiveEvents: {},
    JointData: { fixed: () => ({}) } };
  const ctx = vm.createContext({ Math, Map, Tracks: BANKED_TRACKS,
    W: { world, RAPIER, breakBarriers: true, FORCE_MIN: 1 }, G: { track: { total: 1000 } } });
  vm.runInContext([
    constLine(POOLS_SRC, /^const PANEL_CAP = .*$/m), constLine(POOLS_SRC, /^const PANEL_LAT = .*$/m),
    constLine(POOLS_SRC, /^const PANEL_MASS = .*$/m), constLine(POOLS_SRC, /^const PANEL_SEV_MIN = .*$/m),
    constLine(POOLS_SRC, /^const PANEL_BREAK = .*$/m),
    constLine(POOLS_SRC, /^const _smp = .*$/m), constLine(POOLS_SRC, /^const _bankScratch = .*$/m),
    "const _panels = []; const _panelHandles = new Map(); let _panelSeq = 0;",
    "function _panelNear() { return false; }",
    extractFn(POOLS_SRC, "_wrapTrackS"), extractFn(POOLS_SRC, "bankDy"), extractFn(POOLS_SRC, "promoteBarrier"),
    "globalThis.__promote = (c, side, sev) => promoteBarrier(c, side, sev); globalThis.__HY = PANEL_HY;",
  ].join("\n"), ctx, { filename: absSrc("js/physics/debris-pools.js") });
  const n = ctx.__promote({ s: 100, x: 8 }, 1, 20);
  assert.ok(n > 0, "a hard hit promotes panels (the scenario under test)");
  const want = P1 + BANK_PER_M * 9 + ctx.__HY;   // wall line at +9 m on the hit side
  for (const y of made) assert.equal(y, want, "p[1] + bank.dy at the wall line + PANEL_HY");
});

// #16437 m2: with DEBRIS off (the default) race control sees stopped cars only: a yellow or a VSC, never more.
test("the CAUTIONS and DEBRIS texts say the safety car and red flag after a crash need DEBRIS ON", () => {
  const texts = {
    "the CAUTIONS row": /<p id="rs-caution-help"[^>]*>([^<]*)</.exec(SHELL)?.[1],
    "the flags help": /<dd>(Yellow flags, the virtual safety car[^<]*)</.exec(SHELL)?.[1],
    "the DEBRIS row": /<p class="adv-help">(Carbon fragments[^<]*)</.exec(SHELL)?.[1],
    "the RENDERER help": /(DEBRIS \([^)]*\))/.exec(SHELL)?.[1],
  };
  for (const [name, text] of Object.entries(texts)) {
    const said = (text || "").replace("also need", "need").replace("DEBRIS ON", "it ON");
    assert.ok(said.includes("safety car and the red flag after a crash need it ON"), `${name}: ${text}`);
    assert.equal(/looks only|never changes/.test(said), false, `${name}: DEBRIS matters while CAUTIONS is on`);
  }
});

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
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { PhysicsConsts } from "../helpers/physics-consts.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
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

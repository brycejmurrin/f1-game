// #9174: LAZY_LEARN is injected with no edges, so its files evaluate in ARRIVAL order. On a phone's network the
// descriptor modules often evaluated BEFORE js/learn-drills/registry.js: their eval-time define() found no registry,
// nothing defined them later, and TRY IN THE CAR was ignored (learn-door.js drops an unknown drill id).
// DrillRegistry.ensureDefined (LearnDoor.open calls it) must define every one of them, whatever the order.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const { LAZY_LEARN } = createRequire(import.meta.url)(path.join(ROOT, "tools/manifest.cjs"));
const REGISTRY = "js/learn-drills/registry.js";
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
// A descriptor module: it calls DrillRegistry.define({ id: "<id>", lesson: … }) from its own define().
const modules = LAZY_LEARN.filter(f => f !== REGISTRY && /^\s*define\(\);/m.test(read(f)));
const idsOf = f => [...read(f).matchAll(/\bid: "([a-z-]+)", lesson:/g)].map(m => m[1]);

function load(order) {
  const ctx = vm.createContext({ console, Log: { warn() {}, info() {}, debug() {}, error() {} } });
  ctx.globalThis = ctx;
  for (const f of order) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  return vm.runInContext("DrillRegistry", ctx);
}

test("the scan finds the eval-time descriptor modules", () => {
  assert.ok(modules.length >= 12, "descriptor modules: " + modules.join(", "));
  for (const f of modules) assert.equal(idsOf(f).length, 1, f + " names one drill id");
});

test("#9174: a drill module evaluated before the registry is still defined by ensureDefined", () => {
  const reg = load([...modules, REGISTRY]);
  assert.equal(reg.ids().length, 0, "nothing could define itself: the registry was not up yet");
  reg.ensureDefined();
  for (const f of modules) assert.ok(reg.get(idsOf(f)[0]), idsOf(f)[0] + " (" + f + ") is launchable after ensureDefined");
});

test("ensureDefined keeps a drill that defined itself at eval (same descriptor object)", () => {
  const reg = load([REGISTRY, ...modules]);
  const before = modules.map(f => reg.get(idsOf(f)[0]));
  assert.ok(before.every(Boolean), "registry first: every module defined itself");
  reg.ensureDefined();
  modules.forEach((f, i) => assert.equal(reg.get(idsOf(f)[0]), before[i], idsOf(f)[0] + " was not redefined"));
});

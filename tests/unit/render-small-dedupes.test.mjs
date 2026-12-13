/* render-small-dedupes.test.mjs — the three small js/render/ dedupes of #11765 (#10617 rows 3-5).
 *
 * Row 3: TLXUtil.isWebGPU(renderer) / isWebGPUBackend(backend) are the one spelling of "three is on WebGPU".
 * Row 4: the apex26.gfxBackend read Gfx.create falls back to (storage throwing, unset, "three"), alone and beside
 *        RendererBoot, and RendererBoot.BACKEND_KEY is the one home of the key gfx.js twins.
 * Row 5: the GLX facade's UA table → {isMobile, isHandset, isWebKit}; isHandset ignores forceMobileTier (TLX _phoneHw).
 * Run: node --test tests/unit/render-small-dedupes.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
const run = (ctx, rel, src = read(rel)) => vm.runInContext(src, ctx, { filename: absSrc(rel) });
const KEY = "apex26.gfxBackend";

// ---- Row 3 ----------------------------------------------------------------------------------------------------
test("TLXUtil.isWebGPU: a webgpu backend, a webgl backend, a null backend and a null renderer", () => {
  const ctx = vm.createContext({ Math, Object, Array, String, Number, Float32Array, Set, Map });
  ctx.window = ctx;
  run(ctx, "js/render/three/tlx-util.js");
  const U = vm.runInContext("TLXUtil", ctx);
  const gpu = { isWebGPUBackend: true }, gl = { isWebGLBackend: true };
  assert.equal(U.isWebGPU({ backend: gpu }), true);
  assert.equal(U.isWebGPU({ backend: gl }), false);
  assert.equal(U.isWebGPU({ backend: null }), false);
  assert.equal(U.isWebGPU(null), false);
  assert.equal(U.isWebGPUBackend(gpu), true);
  assert.equal(U.isWebGPUBackend(gl), false);
  assert.equal(U.isWebGPUBackend(null), false);
  assert.equal(U.isWebGPUBackend(undefined), false);
});

test("the TLX files read isWebGPUBackend only through TLXUtil", () => {
  for (const rel of ["js/render/three/tlx.js", "js/render/three/tlx-mem.js"]) {
    const src = read(rel).replace(/TLXUtil\.isWebGPUBackend\b/g, "");
    assert.doesNotMatch(src, /\.isWebGPUBackend\b/, `${rel}: an inline isWebGPUBackend read`);
  }
});

// ---- Row 4 ----------------------------------------------------------------------------------------------------
function storage(stored, throws) {
  const data = new Map(stored == null ? [] : [[KEY, stored]]);
  return {
    getItem(k) { if (throws) throw new Error("blocked"); return data.has(k) ? data.get(k) : null; },
    setItem(k, v) { if (throws) throw new Error("blocked"); data.set(k, String(v)); },
    removeItem(k) { data.delete(k); },
  };
}
function gfxCtx(ls) {
  const ctx = vm.createContext({
    localStorage: ls,
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ApexRoster: { DEFERRED: { webgpu: ["wgx.js"], three: ["tlx.js"], webgl2: ["glx.js"] } },
    navigator: { gpu: {} },
    document: {
      createElement: () => ({ rel: "", href: "", crossOrigin: "", setAttribute() {} }),
      head: { appendChild() {} },
      querySelector: () => null,
    },
    Object, Array, String, Number, Math, Promise,
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout() {},
    TLX: { async create() { return { name: "tlx" }; } },
    WGX: { async create() { return { name: "wgx" }; } },
  });
  ctx.window = ctx;
  seedLog(ctx);
  run(ctx, "js/render/gfx.js");
  return ctx;
}
function addBoot(ctx) {
  run(ctx, "js/render/renderer-boot.js", read("js/render/renderer-boot.js").replace(/^const\b/gm, "var"));
  return vm.runInContext("RendererBoot", ctx);
}

test("Gfx.create with storage throwing, the key unset and the key set to three: TLX, alone and beside RendererBoot", async () => {
  for (const withBoot of [false, true]) {
    for (const [label, ls] of [["throwing", storage("webgpu", true)], ["unset", storage(null)], ["three", storage("three")]]) {
      const ctx = gfxCtx(ls);
      if (withBoot) addBoot(ctx);
      const Gfx = vm.runInContext("Gfx", ctx);
      const made = await Gfx.create({}, {});
      assert.equal(made && made.name, "tlx", `${label}${withBoot ? " + RendererBoot" : ""}`);
      assert.equal(Gfx.readBackendPref(), label === "three" ? "three" : null, `readBackendPref ${label}`);
    }
  }
});

test("RendererBoot.BACKEND_KEY is the key, renderer-boot spells it once, and gfx.js's twin matches", () => {
  const ctx = gfxCtx(storage(null));
  const RendererBoot = addBoot(ctx);
  assert.equal(RendererBoot.BACKEND_KEY, KEY);
  assert.equal(read("js/render/renderer-boot.js").split(`"${KEY}"`).length - 1, 1, "renderer-boot.js: one literal");
  assert.match(read("js/render/gfx.js"), /const BACKEND_KEY = "apex26\.gfxBackend";/);
});

// ---- Row 5 ----------------------------------------------------------------------------------------------------
const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  ipadOS: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  crios: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1",
  chromeDesk: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};
// [ua, maxTouchPoints, forceMobile] → [isMobile, isHandset, isWebKit]
const TABLE = [
  ["iphone", 5, false, true, true, true],
  ["iphone", 5, true, true, true, true],
  ["ipadOS", 5, false, true, true, true],     // iPadOS reports as a Mac: touch points decide
  ["ipadOS", 0, false, false, false, true],   // a real Mac: Safari, not a handset
  ["ipadOS", 0, true, true, false, true],     // forced-mobile Mac: isMobile only
  ["android", 5, false, true, true, false],
  ["crios", 5, false, true, true, true],
  ["chromeDesk", 0, false, false, false, false],
  ["chromeDesk", 0, true, true, false, false], // forced-mobile CI VM: never a handset
  ["chromeDesk", 10, false, false, false, false],
];

test("the GLX facade table: (UA, maxTouchPoints, forceMobile) → {isMobile, isHandset, isWebKit}", () => {
  for (const [ua, touch, force, isMobile, isHandset, isWebKit] of TABLE) {
    const ctx = vm.createContext({
      navigator: { userAgent: UA[ua], maxTouchPoints: touch },
      localStorage: { getItem: (k) => (force && k === "apex26.forceMobileTier" ? "1" : null) },
      Object,
    });
    ctx.window = ctx;
    run(ctx, "js/render/shared/glx-facade.js", read("js/render/shared/glx-facade.js") + "\n;globalThis.__glx = GLX;");
    const g = ctx.__glx, row = `${ua}/${touch}/${force}`;
    assert.equal(g.isMobile, isMobile, `${row} isMobile`);
    assert.equal(g.isHandset, isHandset, `${row} isHandset`);
    assert.equal(g.isWebKit, isWebKit, `${row} isWebKit`);
    assert.equal(g.mobileTier, isMobile, `${row} mobileTier`);
  }
});

test("TLX _phoneHw reads the facade's handset sniff and still ignores forceMobile", () => {
  const src = read("js/render/three/tlx.js");
  assert.ok(src.includes("const _phoneHw = isMobile && !!GLX.isHandset;"));
  assert.doesNotMatch(src, /iPhone\|iPad\|iPod\|Android/, "tlx.js re-spells the handset regex");
});

// TLXUtil.gfxFeature / gfxOption carve (#11764, #10617 row 2): every TLX GfxQuality gate reads through the helper, and
// each site keeps the truth test it had before the carve (`!!` truthy vs `=== true` strict; the split is pinned, not
// unified: a change is Bryce's call). The helper's own absent / throwing / 1 / true table is in tlx-util.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { tlxUtil } from "../helpers/tlx-util-vm.mjs";

const read = (rel) => fs.readFileSync(new URL("../../" + rel, import.meta.url), "utf8");
// Code only: line and block comments are stripped so prose that names GfxQuality.feature does not count.
const code = (rel) => read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

// [file, feature, strict] — strict: true is `=== true`, false is `!!`.
const SITES = [
  ["js/render/three/tlx.js", "n", false],                  // _gfxx: mirrorHi, ss2x, … (truthy)
  ["js/render/three/tlx.js", "\"hdrOut\"", false],          // through _gfxx
  ["js/render/three/tlx-post.js", "\"fogVol\"", true],
  ["js/render/three/tlx-shadow.js", "name", false],        // _xFeat: csm, lampShadows
  ["js/render/three/tlx-shadow.js", "\"shadowUhd\"", true],
  ["js/render/three/tsl-carsurf.js", "\"carSurf\"", false],
  ["js/render/three/tsl-gi.js", "n", false],               // gfxFeature(n) and env.feature(n, { arg: true })
  ["js/render/three/tsl-lit.js", "\"wetHi\"", true],   // TLXShaders.wetHiOn: tlx-post.js reads the same gate (#11782 F3)
  ["js/render/three/tsl-pbr.js", "\"cloudShadowHi\"", true],
  ["js/render/three/tsl-sky.js", "\"skyAtmo\"", true],
  ["js/render/three/tsl-sky.js", "\"cloudsVol\"", true],
];
const FILES = [...new Set(SITES.map((s) => s[0]))];

test("every TLX GfxQuality gate site calls TLXUtil.gfxFeature with its pinned truth test", () => {
  for (const [file, feat, strict] of SITES) {
    const src = code(file);
    const esc = feat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const strictRe = new RegExp("TLXUtil\\.gfxFeature\\(" + esc + ",\\s*\\{[^}]*strict:\\s*true");
    const anyRe = new RegExp("TLXUtil\\.gfxFeature\\(" + esc + "[,)]");
    const viaGfxx = file.endsWith("tlx.js") && feat === "\"hdrOut\"" && /_gfxx\("hdrOut"\)/.test(src);
    assert.ok(viaGfxx || anyRe.test(src), `${file}: ${feat} reads through TLXUtil.gfxFeature`);
    if (!viaGfxx) assert.equal(strictRe.test(src), strict, `${file}: ${feat} keeps ${strict ? "=== true" : "!!"}`);
  }
});

test("no inline GfxQuality.feature gate is left in the carved files", () => {
  for (const file of FILES) {
    const src = code(file);
    // tlx.js litDetail passes the raw feature values (not a gate) into ctx.detail; it is the one direct read left.
    const rest = file.endsWith("tlx.js") ? src.replace(/matDetail: GfxQuality\.feature\("matDetail"\), envAll: GfxQuality\.feature\("envAll"\)/, "") : src;
    assert.ok(!/GfxQuality\.feature\s*\(/.test(rest), `${file}: inline GfxQuality.feature( left`);
    assert.ok(!/typeof GfxQuality !== "undefined" && GfxQuality\.option \?/.test(rest), `${file}: inline GfxQuality.option ternary left`);
  }
});

test("gfxOption: absent / no option() / option() / throwing", () => {
  const U = tlxUtil();   // this realm: it reads globalThis.GfxQuality at call time
  const had = Object.prototype.hasOwnProperty.call(globalThis, "GfxQuality"), prev = globalThis.GfxQuality;
  try {
    delete globalThis.GfxQuality;
    assert.equal(U.gfxOption("agx", "P"), "P", "absent → preset");
    globalThis.GfxQuality = {};
    assert.equal(U.gfxOption("agx", "P"), "P", "no option() → preset");
    const seen = [];
    globalThis.GfxQuality = { option(n, p) { seen.push([n, p]); return 7; } };
    assert.equal(U.gfxOption("msaa", false), 7, "option() answers");
    assert.deepEqual(seen, [["msaa", false]]);
    globalThis.GfxQuality = { option() { throw new Error("boom"); } };
    assert.throws(() => U.gfxOption("agx", true), /boom/, "a throw reaches the caller, as the inline copies did");
    // The per-site truth split, by behaviour: a feature() that answers 1 passes a `!!` site, not a `=== true` one.
    globalThis.GfxQuality = { feature: () => 1 };
    assert.equal(U.gfxFeature("hdrOut"), true, "!! site (tlx.js _gfxx)");
    assert.equal(U.gfxFeature("fogVol", { strict: true }), false, "=== true site (tlx-post fogVol)");
    globalThis.GfxQuality = { feature: () => true };
    assert.equal(U.gfxFeature("fogVol", { strict: true }), true);
  } finally {
    if (had) globalThis.GfxQuality = prev; else delete globalThis.GfxQuality;
  }
});

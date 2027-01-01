/* hud-layout — per-element HUD move/size store, cockpit vs other layouts, and
   the --hl-* / data-hl paint the css/hud.css rule reads. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { cssRules, decl } from "../helpers/css-rules.mjs";
import { loadUiShape } from "../helpers/ui-shape-load.mjs";
import { ensureM4 } from "../helpers/mat4-vm.mjs";
import { stubHudLayout } from "../helpers/hud-layout-stub.mjs";
import { bootHudPhone } from "../helpers/hud-phone-fit-boot.mjs";

const CAMG = fs.readFileSync(path.join(ROOT, "js/camera/cam-groups.js"), "utf8");
const PACK = fs.readFileSync(path.join(ROOT, "js/ui/hud-layout-pack.js"), "utf8");
// hud-layout reads CamGroups and HudLayoutPack at eval (tools/manifest.cjs HARD_EDGES), so every
// harness evaluates them together, in load order.
// HudLayout saves through SettingRow.saveDelta (#7923 m19): every context gets the real SettingRow as a global.
const ROW = "(function (window) {\n" + fs.readFileSync(path.join(ROOT, "js/ui/setting-row.js"), "utf8") + "\n}).call(this, this);";
const SRC = ROW + "\n" + CAMG + "\n" + PACK + "\n" + fs.readFileSync(path.join(ROOT, "js/ui/hud-layout.js"), "utf8");
const EDITOR = fs.readFileSync(path.join(ROOT, "js/ui/hud-layout-editor.js"), "utf8");
const DOCK = fs.readFileSync(path.join(ROOT, "js/ui/dock-layout.js"), "utf8");
const read = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");
const CSS = fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8");

test("HUD browser helper atomically holds producers, selects camera and refreshes the controlled HUD", async () => {
  const spec=fs.readFileSync(path.join(ROOT,"tests/specs/hud-layout.spec.js"),"utf8");
  const helper=spec.match(/async function race\([\s\S]+?\n\}\n\nconst measure/);
  assert.ok(helper); const timeline=[];
  let camera="chase", broadcast=false, published="0px", frozen=false, headless=false;
  const elements=new Map();
  // settlePaint / forceHudFit are sibling helpers (#2825 / #2941); stub so race() resolves.
  const ctx=vm.createContext({BOOT_MS:60_000,PIN_PREVIOUS_LOOK:()=>{},settlePaint:async()=>{},forceHudFit:async()=>{},localStorage:{setItem(){}},requestAnimationFrame:(fn)=>fn(),
    document:{
      body:{classList:{contains:()=>broadcast}},
      getElementById:(id)=>{if(!elements.has(id))elements.set(id,{});return elements.get(id);},
      querySelector:()=>({currentCSSZoom:1,getBoundingClientRect:()=>({height:42})}),
      documentElement:{style:{getPropertyValue:()=>published}},
    },
    window:{__apex:{
      race(){}, info:()=>({track:"monza"}), go(){},
      camera(id){assert.equal(frozen&&headless,true,"producers held before camera update");camera=id;timeline.push("camera:"+id);},
      jump(frac,speed,x){assert.deepEqual([frac,speed,x],[.1,60,0]);assert.equal(frozen&&headless,true);broadcast=camera==="heli";published="42.0px";timeline.push("refresh:"+camera);},
      freeze(on){assert.equal(on,true);frozen=true;timeline.push("hold physics");},
      headless(on){assert.equal(on,true);headless=true;timeline.push("hold renderer");},
    }},
  });
  const run=vm.runInContext("("+helper[0].replace(/\n\nconst measure$/,"")+")",ctx);
  const invoke=(fn,arg)=>vm.runInContext("("+fn.toString()+")",ctx)(arg);
  const page={goto:async()=>{},reload:async()=>{},addInitScript:async()=>{},addStyleTag:async()=>{},evaluate:async(fn,arg)=>invoke(fn,arg),
    waitForFunction:async(fn,arg)=>assert.equal(await invoke(fn,arg),true,"no background HUD tick runs during the warm-up"),
    waitForTimeout:async()=>{throw new Error("broadcast helper must use readiness, not a sleep");}};
  await run(page,"buttons",false,{sal:59,sar:59,sat:0,sab:21},{profile:"broadcast",cam:"heli"});
  // Initial jump after camera, then the readiness wait forces another fit while
  // frozen so --hud-top-h can catch CSS zoom (#2941).
  assert.deepEqual(timeline,["hold physics","hold renderer","camera:heli","refresh:heli","refresh:heli"]);
});

test("broadcast layout probe waits for paint, camera and published tower height, not collision results", async () => {
  const spec=fs.readFileSync(path.join(ROOT,"tests/specs/hud-layout.spec.js"),"utf8");
  // #2825: double-rAF is settlePaint() before the wait; the predicate stays synchronous.
  assert.match(spec, /await settlePaint\(page\);\s*\n\s*await page\.waitForFunction\(\(broadcastCamera\) => \{/,
    "paint settles outside waitForFunction so the predicate can be sync");
  assert.doesNotMatch(spec, /waitForFunction\(async \(broadcastCamera\)/,
    "broadcast waitForFunction predicate must not be async");
  const start = spec.indexOf("await page.waitForFunction((broadcastCamera) => {");
  assert.ok(start >= 0, "the broadcast helper carries its bounded input-readiness predicate");
  const end = spec.indexOf("}, o.cam === \"heli\"", start);
  assert.ok(end > start, "broadcast predicate ends before o.cam");
  const predSrc = spec.slice(start + "await page.waitForFunction(".length, end + 1);
  let broadcast=false, published="", height=132.04, zoom=2, queries=0;
  const ctx=vm.createContext({document:{
    body:{classList:{contains:()=>broadcast}},
    querySelector:(selector)=>{
      queries++;
      assert.equal(selector,".hud-top","readiness must not wait for map/gap overlap results");
      return {currentCSSZoom:zoom,getBoundingClientRect:()=>({height,top:8,bottom:8+height})};
    },
    documentElement:{style:{getPropertyValue:()=>published}},
  }});
  const ready=vm.runInContext("("+predSrc+")",ctx);
  assert.equal(ready(true),false,"camera class has not caught up");
  broadcast=true; assert.equal(ready(true),false,"height is not published yet");
  published="0px"; assert.equal(ready(true),false,"initial zero height is stale");
  published="40px"; assert.equal(ready(true),false,"old tower height is stale");
  published="66.0px"; assert.equal(ready(true),true,"own units honor zoom and toFixed(1) rounding");
  assert.ok(queries > 0, "sync predicate reads layout");
  // fitHud re-publishes --hud-top-h AFTER writing --hud-z-top so a zoom cap
  // in the same pass cannot leave the wait 0.1px behind.
  const fitSrc = fs.readFileSync(path.join(ROOT, "js/ui/hud-fit.js"), "utf8");
  const fitAt = fitSrc.indexOf("function fitPass(");
  const fit = fitSrc.slice(fitAt, fitSrc.indexOf("\n    return { fitPass };", fitAt));
  const zTop = fit.indexOf('set("--hud-z-top"');
  const republish = fit.indexOf('hStyle(root, "--hud-top-h"', zTop);
  assert.ok(zTop >= 0 && republish > zTop, "--hud-top-h must be published after the top zoom cap");
  height=0; published="0px"; assert.equal(ready(true),false,"hidden tower is not ready");
  height=132; zoom=1; published="132px"; assert.equal(ready(true),true);
});

function fakeEl() {
  const props = {}, attrs = {};
  return {
    props, attrs,
    style: { setProperty(k, v) { props[k] = v; }, removeProperty(k) { delete props[k]; }, getPropertyValue(k) { return props[k] || ""; } },
    setAttribute(k, v) { attrs[k] = v; },
    removeAttribute(k) { delete attrs[k]; },
    hasAttribute(k) { return k in attrs; },
  };
}

// The second argument is true (a phone, the PHONE_STANDARD tests) or { doc, ctx, phone } (an extended fake page).
function load(stored = {}, opts = {}) {
  const extra = opts === true ? { phone: true } : opts || {}, phone = !!extra.phone;
  const written = Object.assign({}, stored);
  const els = {};
  const doc = {
    readyState: "complete",
    getElementById: () => null,
    querySelector: (sel) => (els[sel] || (els[sel] = fakeEl())),
    addEventListener() {},
    ...extra.doc,
  };
  const ctx = {
    console,
    ...extra.ctx,
    document: doc,
    GameStore: { store: { get: (k, d) => (k in written ? written[k] : d), set: (k, v) => { written[k] = v; } } },
  };
  vm.createContext(ctx);
  loadDom(ctx);
  if (extra.editor) vm.runInContext(EDITOR + "\nthis.HudLayoutEditor = HudLayoutEditor;", ctx, { filename: absSrc("js/ui/hud-layout-editor.js") });
  loadUiShape(ctx);
  // UiShape.phone() is HudLayout's phone test (#7924 m6): pin it to this case.
  vm.runInContext(`UiShape = Object.freeze(Object.assign({}, UiShape, { phone: () => ${phone} }));`, ctx);
  vm.runInContext((extra.src || SRC) + "; this.HudLayout = HudLayout;", ctx, { filename: absSrc("js/ui/hud-layout.js") });
  return { H: ctx.HudLayout, written, els, ctx };
}

test("LAST OUT is a timing-tower part whose box is #hud-lastout", () => {
  const { H } = load({}, { editor: true });
  const tower = H.WIDGETS.find((w) => w.id === "tower");
  assert.deepEqual(Array.from(tower.parts, (p) => [p[0], p[1]]), [
    ["pos", "POSITION"], ["lap", "LAP"], ["time", "LAP TIME"], ["best", "BEST"], ["delta", "DELTA"], ["lastout", "LAST OUT"],
  ]);
  assert.deepEqual(Array.from(H.visibilityIds("tower")), ["pos", "lap", "time", "best", "delta", "lastout"]);
  const fill = Array.from(H.colors.options("tower")).find((o) => o.id === "lastout-fill");
  const text = Array.from(H.colors.options("tower")).find((o) => o.id === "lastout-text");
  assert.equal(fill.selector, "#hud-lastout");
  assert.equal(text.selector, "#hud-lastout .hud-value");
  const rules = cssRules(CSS);
  assert.equal(decl(rules, "#hud-lastout[hidden]", "display"), "none");
  assert.equal(decl(rules, /body\[data-hud-hide~="lastout"\] #hud-lastout/, "display"), "none");
});

test("a cold HUD shares the editor request, retries after failure and restores saved race colors", async () => {
  let attempts = 0, finish;
  const loader = { create: () => ({ load(files) {
    assert.deepEqual([...files], ["js/ui/hud-layout-editor.js"]);
    attempts++;
    return new Promise(resolve => { finish = resolve; });
  } }) };
  const { H, ctx } = load({ hudColors: { "map-ghost": "#aabbcc" } }, { ctx: { ScriptLoader: loader } });
  assert.equal(attempts, 1, "saved colors request the policy before opening Settings");
  const waiting = H.ensureEditor();
  assert.equal(H.ensureEditor(), waiting, "a fast second request shares the first attempt");
  finish(false);
  assert.equal(await waiting, false);
  const retry = H.ensureEditor();
  assert.equal(attempts, 2);
  loadDom(ctx);
  vm.runInContext(EDITOR, ctx, { filename: absSrc("js/ui/hud-layout-editor.js") });
  finish(true);
  assert.equal(await retry, true);
  assert.equal(H.colors.value("map-ghost"), "#aabbcc");
  assert.equal(await H.ensureEditor(), true);
  assert.equal(attempts, 2, "the warm editor is reused");
  load({}, { ctx: { ScriptLoader: loader } });
  assert.equal(attempts, 2, "an ordinary race without customized colors needs no color policy");
});

test("the aligned phone HUD presets reserve damage height and have independent notch offsets", () => {
  const { H, ctx, els } = load({}, { phone: true, editor: true });
  const preset = ctx.HudLayoutEditor.phoneHelmetPreset;
  const left = preset("left"), right = preset("right"), shared = preset();
  assert.ok(left.map.x > right.map.x && left.gaps.x > right.gaps.x);
  assert.equal(left.sectors.x, right.sectors.x);
  for (const bank of [left, right, shared]) {
    assert.equal(bank.map.y, bank.gaps.y, "Gaps shares the map's top row");
    assert.ok(Math.abs((bank.gaps.x - bank.map.x) - (shared.gaps.x - shared.map.x)) < .001,
      "Gaps keeps the same horizontal offset from the map");
    assert.equal(bank.damage.y, shared.damage.y);
    assert.equal(bank.limits.y, shared.limits.y);
  }
  assert.equal(left.damage.minHeight, right.damage.minHeight);
  H.restoreSnapshot("helmet", "standard", right);
  H.setCam("helmet");
  assert.ok(els["#hud-damage"].hasAttribute("data-hl-height"));
  assert.equal(els["#hud-damage"].props["--hl-height"], `calc(${right.damage.minHeight}vh / var(--hud-z, 1))`);
  right.damage.minHeight = 2;
  assert.equal(preset("right").damage.minHeight, left.damage.minHeight);
});

test("standard phone placements apply when fresh, respect explicit empty sets, and reset per camera", () => {
  const { H, written, els } = load({}, true);
  assert.equal(H.get("tower", "other").s, 80);
  assert.equal(H.get("tower", "helmet").s, 70);
  assert.equal(H.get("tower", "helmet", "minimal").s, 100);
  assert.equal(H.get("tower", "cockpit").s, 100);
  assert.equal(els[".hud-top"].hasAttribute("data-hl-v4"), true);
  assert.equal(H.isShipped(undefined, "all"), true);
  assert.equal(H.presetOf("other"), "shipped");
  assert.deepEqual(written, {});
  H.set("tower", { s: 122 }, "other");
  assert.equal(H.get("tower", "helmet").s, 70);
  assert.equal(H.isShipped("other"), false);
  H.resetEl("tower", "other");
  assert.equal(H.get("tower", "other").s, 80);
  assert.equal(written.hudLayout, null);

  const explicit = load({ hudLayout: { v: 4, standard: { other: {}, helmet: {} } } }, true);
  assert.equal(explicit.H.get("tower", "other").s, 100);
  assert.equal(explicit.H.isShipped("other"), false);
  explicit.H.resetSet("other");
  assert.equal(explicit.H.get("tower", "other").s, 80);
  assert.equal(explicit.H.get("tower", "helmet").s, 100);
  assert.equal(load().H.get("tower", "other").s, 100);
});

test("untouched: nothing stored, no element carries data-hl", () => {
  const { H, written, els } = load();
  assert.equal(H.isShipped(), true);
  assert.equal(written.hudLayout, undefined);
  for (const [, , sel] of H.ELEMENTS) assert.equal("data-hl" in els[sel].attrs, false, sel);
});

test("set writes only moved elements and paints --hl-* on that element", () => {
  const { H, written, els } = load();
  const e = H.set("map", { x: 5, s: 150 }, "other");
  assert.deepEqual({ ...e }, { x: 5, y: 0, s: 150 });
  assert.deepEqual(JSON.parse(JSON.stringify(written.hudLayout)), { v: 4, standard: { cockpit: {}, helmet: {}, other: { map: { x: 5, y: 0, s: 150 } } } });
  const m = els["#minimap"];
  assert.equal(m.attrs["data-hl"], "");
  assert.equal(m.props["--hl-x"], "5");
  assert.equal(m.props["--hl-s"], "1.5");
  assert.equal(m.props["--hl-o"], "top left");
  assert.equal("data-hl" in els[".hud-top"].attrs, false);
});

test("a live set paints without saving; commit saves the gesture once (#5031)", () => {
  const { H, written, els } = load();
  for (let x = 1; x <= 5; x++) H.set("map", { x }, "other", undefined, true);
  assert.equal(written.hudLayout, undefined, "no storage write during the drag");
  assert.equal(els["#minimap"].props["--hl-x"], "5", "every frame still paints");
  assert.deepEqual({ ...H.get("map", "other") }, { x: 5, y: 0, s: 100 });
  assert.equal(H.commit(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(written.hudLayout)), { v: 4, standard: { cockpit: {}, helmet: {}, other: { map: { x: 5, y: 0, s: 100 } } } });
  assert.equal(H.commit(), false, "nothing left to save");
});

test("unbounded values survive; explicit reset clears the element and the store", () => {
  const { H, written, els } = load();
  assert.deepEqual({ ...H.set("tower", { x: 999, y: -999, s: 10 }, "other") }, { x: 999, y: -999, s: 10 });
  H.resetEl("tower", "other");
  assert.equal(written.hudLayout, null);
  assert.equal("data-hl" in els[".hud-top"].attrs, false);
  assert.equal(els[".hud-top"].props["--hl-x"], undefined);
});

test("cockpit and other cameras keep separate layouts; setCam swaps them", () => {
  const { H, els } = load({ hudLayout: { v: 4, standard: { cockpit: { tyre: { x: -30, y: 0, s: 100 } }, other: {} } } });
  assert.equal(H.camSet("cockpit"), "cockpit");
  assert.equal(H.camSet("helmet"), "helmet", "HELMET is the visor: its own set (js/camera/cam-groups.js)");
  assert.equal(H.camSet("chase"), "other");
  assert.equal("data-hl" in els["#hud-tyre"].attrs, false, "chase layout shows by default");
  H.setCam("cockpit");
  assert.equal(els["#hud-tyre"].props["--hl-x"], "-30");
  H.setCam("chase");
  assert.equal("data-hl" in els["#hud-tyre"].attrs, false);
  assert.equal(H.isShipped("other"), true);
  assert.equal(H.isShipped("cockpit"), false);
});

test("#11316: set() clears a card field passed as null and keeps one left out", () => {
  const { H } = load();
  H.set("rel", { s: 100, width: 40, textSize: 120 });
  assert.equal(H.get("rel").width, 40);
  H.set("rel", { s: 110 });
  assert.equal(H.get("rel").width, 40, "an omitted field keeps its value");
  H.set("rel", { s: 110, width: null });
  assert.equal("width" in H.get("rel"), false, "null clears the field");
  assert.equal(H.get("rel").textSize, 120, "only the null field is cleared");
});

test("junk in the store reads as shipped", () => {
  const { H } = load({ hudLayout: { cockpit: { nope: { x: 3 }, map: "x" }, other: 7 } });
  assert.equal(H.isShipped(), true);
  assert.equal(H.get("map").s, 100);
});

test("css/hud.css reads the tokens through one data-hl rule, compensated for band zoom", () => {
  const m = CSS.match(/\[data-hl\]\s*\{([^}]*)\}/);
  assert.ok(m, "a [data-hl] rule exists");
  assert.match(m[1], /translate:[^;]*--hl-x[^;]*--hud-z[^;]*--hl-y/);
  assert.match(m[1], /scale:\s*var\(--hl-s/);
  assert.match(m[1], /transform-origin:\s*var\(--hl-o/);
});

// THE HOUSE UNIT IS svh (css/tokens.css): vh is the LARGE viewport, the height
// with the browser toolbars retracted, so on a phone browser a vh offset is
// measured against space that is not on screen. The MOVE & SIZE translate, the
// mirror's height cap and the three opt-in readouts (RELATIVE 38, STRATEGY 40,
// INPUTS 22) were the last vh in this sheet.
test("no HUD position, size or MOVE & SIZE offset is measured in the large viewport (vh)", () => {
  const src = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  const hits = src.split("\n").filter((l) => /\d(?:\.\d+)?vh\b/.test(l)).map((l) => l.trim());
  assert.deepEqual(hits, [], "css/hud.css must use svh, not vh");
  const m = CSS.match(/\[data-hl\]\s*\{([^}]*)\}/);
  assert.match(m[1], /--hl-y, 0\) \* 1svh/, "the MOVE & SIZE vertical offset is a share of the small viewport");
});

// Phone-portrait survey 390×844 ranked tower × map: the centred POS row sits
// on the top-left minimap. Park map+gaps under --hud-top-h only in that
// shape; landscape / tablet / desktop keep the shipped top-left cluster.
test("phone portrait parks the minimap under the timing tower; other shapes keep the corner", () => {
  const src = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  const q = /@media \(orientation: portrait\) and \(max-width: 500px\)\s*\{([^}]+)\}/;
  const m = src.match(q);
  assert.ok(m, "a portrait-and-narrow query owns the tower/map stack");
  assert.match(m[1], /#minimap/);
  assert.match(m[1], /\.hud-gaps/);
  assert.match(m[1], /top:\s*calc\(8px \+ var\(--sat\) \/ var\(--hud-z\) \+ var\(--hud-top-h, var\(--hud-top-h-0\)\) \+ 8px\)/);
  const baseMap = src.match(/(?:^|\n)#minimap \{\s*position: absolute;([\s\S]*?)\n\}/);
  assert.ok(baseMap, "shipped #minimap rule");
  assert.match(baseMap[1], /top:\s*calc\(8px \+ var\(--sat\) \/ var\(--hud-z\)\);/);
  assert.doesNotMatch(baseMap[1], /--hud-top-h/, "landscape/desktop map stays in the top-left corner");
  assert.equal((src.match(/@media \(orientation: portrait\) and \(max-width: 500px\)/g) || []).length, 2,
    "tower/map stack plus the unpublished-lane radio fallback, both after the rules they beat");
});

// Empty .hud-gaps collapses (css/hud.css). The COMPACT metrics test must seed
// a gap line before asserting width > 0, or it measures the intentional hide.
test("COMPACT metrics layout seeds a gap line before asserting .hud-gaps survives", () => {
  const spec = fs.readFileSync(path.join(ROOT, "tests/specs/hud-layout.spec.js"), "utf8");
  const block = spec.match(/COMPACT drops both metric halves and leaves MAP and GAPS alone[\s\S]*?^\}\);/m);
  assert.ok(block, "COMPACT metrics test exists");
  assert.match(block[0], /hud-gap-ahead[\s\S]*textContent\s*=/, "seed ahead text before width probe");
  assert.match(CSS, /\.hud-gaps\[data-empty\]\s*\{[^}]*display:\s*none/);
  // No :has() for it: a root :has() re-ran on every gap text write (B·H11, ~20 ms/frame of style at phone CPU).
  assert.doesNotMatch(CSS, /\.hud-gaps:not\(:has\(/);
});

const plain = (o) => JSON.parse(JSON.stringify(o));
const TD = fs.readFileSync(path.join(ROOT, "css/track-detail.css"), "utf8");

test("cockpit ships a default strip beside the wheel; other ships zero", () => {
  const { H, written, els } = load();
  assert.equal(H.isShipped(), true);
  assert.deepEqual(Object.keys(H.SHIPPED.standard.other), []);
  for (const id of ["ot", "aero", "energy", "tyre"]) {
    const e = H.get(id, "cockpit");
    assert.ok(Math.abs(e.x) >= 25, id + " clears the wheel's middle 40%");
    assert.deepEqual(plain(H.get(id, "other")), { x: 0, y: 0, s: 100 });
  }
  assert.ok(H.get("ot", "cockpit").x > 0 && H.get("energy", "cockpit").x < 0, "OT right, ENERGY left");
  assert.deepEqual(plain(H.get("gearbox", "cockpit")), { x: 0, y: 0, s: 100 });
  assert.equal("data-hl" in els["#hud-ot"].attrs, false, "chase: nothing painted");
  H.setCam("cockpit");
  assert.equal(els["#hud-ot"].props["--hl-x"], String(H.SHIPPED.standard.cockpit.ot.x));
  assert.equal("data-hl" in els["#hud-gearbox"].attrs, false);
  assert.equal(written.hudLayout, undefined, "the default is not written to the store");
});

test("stored offsets override the cockpit default; reset returns to the default, not zero", () => {
  const { H, written } = load();
  H.set("ot", { y: 0 }, "cockpit");
  assert.deepEqual(plain(H.get("ot", "cockpit")), { x: H.SHIPPED.standard.cockpit.ot.x, y: 0, s: 100 });
  assert.equal(H.isShipped("cockpit"), false);
  H.set("aero", { x: 0, y: 0 }, "cockpit");   // back to zero is a real choice in the cockpit
  assert.deepEqual(plain(written.hudLayout.standard.cockpit.aero), { x: 0, y: 0, s: 100 });
  H.resetEl("ot", "cockpit");
  assert.deepEqual(plain(H.get("ot", "cockpit")), plain(H.SHIPPED.standard.cockpit.ot));
  H.resetSet("cockpit");
  assert.equal(written.hudLayout, null);
  assert.deepEqual(plain(H.get("aero", "cockpit")), plain(H.SHIPPED.standard.cockpit.aero));
  H.set("tyre", plain(H.SHIPPED.standard.cockpit.tyre), "cockpit");
  assert.deepEqual(plain(written.hudLayout.standard.cockpit.tyre), plain(H.SHIPPED.standard.cockpit.tyre),
    "an explicit default owns placement until reset");
  H.resetEl("tyre", "cockpit");
  assert.equal(written.hudLayout, null);
});

test("every element retains unbounded fractional values in every camera and style", () => {
  const { H, written } = load();
  const value = { x: 1250.25, y: -975.125, s: .125 };
  for (const profile of H.PROFILES) for (const camera of H.SETS) for (const [id] of H.ELEMENTS) {
    assert.deepEqual(plain(H.set(id, value, camera, profile)), value, `${profile}/${camera}/${id}`);
  }
  const restored = load(JSON.parse(JSON.stringify(written))).H;
  for (const profile of H.PROFILES) for (const camera of H.SETS) for (const [id] of H.ELEMENTS) {
    assert.deepEqual(plain(restored.get(id, camera, profile)), value, `${profile}/${camera}/${id} round trip`);
    assert.equal(restored.set(id, { s: 12500.5 }, camera, profile).s, 12500.5);
  }
});

test("invalid numeric edits retain prior values and explicit defaults remain owned until reset", () => {
  const { H, written, els } = load();
  const value = { x: 110.25, y: -245.5, s: .25 };
  H.set("map", value, "other");
  for (const bad of [NaN, Infinity, -Infinity, "", " ", null, undefined, {}, []]) {
    assert.deepEqual(plain(H.set("map", { x: bad, y: bad, s: bad }, "other")), value);
  }
  for (const bad of [0, -1, -100]) assert.equal(H.set("map", { s: bad }, "other").s, value.s);
  H.set("map", { x: 0, y: 0, s: 100 }, "other");
  assert.deepEqual(plain(written.hudLayout.standard.other.map), { x: 0, y: 0, s: 100 });
  assert.equal("data-hl-user" in els["#minimap"].attrs, true);
  H.resetEl("map", "other");
  assert.equal(written.hudLayout, null);
  assert.equal("data-hl-user" in els["#minimap"].attrs, false);
});

test("invalid first edits leave automatic ownership intact while valid defaults and mixed edits claim it", () => {
  const { H, written, els } = load();
  for (const [id, selector] of [["map", "#minimap"], ["energy", "#hud-energy"]]) {
    const before = plain(H.get(id, "other"));
    for (const value of [{ s: "" }, { s: 0 }, { s: -1 }, { x: NaN }, { y: Infinity },
      { x: null, y: undefined, s: " " }, {}, null, 0, false, "", []]) {
      assert.deepEqual(plain(H.set(id, value, "other")), before);
      assert.equal(written.hudLayout, undefined, "invalid input does not create or rewrite storage");
      assert.equal("data-hl-user" in els[selector].attrs, false, `${id} remains automatically placed`);
      assert.equal("data-hl-v4" in els[selector].attrs, false, `${id} does not acquire a manual anchor`);
    }
  }
  H.set("map", { x: 0, y: 0, s: 100 }, "other");
  assert.equal("data-hl-user" in els["#minimap"].attrs, true, "valid explicit defaults claim manual ownership");
  assert.deepEqual(plain(H.set("energy", { x: 150.25, s: 0 }, "other")), { x: 150.25, y: 0, s: 100 },
    "a valid field is saved while invalid fields retain their previous values");
  assert.equal("data-hl-user" in els["#hud-energy"].attrs, true);
});

// A NEWER version (v > 4) is kept instead: "#11314 H4" below.
test("old layout formats are ignored and fresh edits/reset use the current schema", () => {
  for (const version of [undefined, 1, 2, 3, "3", "x"]) {
    const old = { v: version, cockpit: { tyre: { x: -40, s: 150 } },
      other: { map: { x: -30, s: 125 } }, standard: { other: { map: { x: -30, s: 125 } } } };
    const { H, written } = load({ hudLayout: old });
    assert.equal(H.isShipped(undefined, "all"), true, "unsupported schemas start with automatic defaults");
    assert.deepEqual(plain(H.get("map", "other")), { x: 0, y: 0, s: 100 });
    H.set("map", { x: 150.25, s: .125 }, "other");
    assert.deepEqual(plain(written.hudLayout), { v: 4, standard: {
      cockpit: {}, helmet: {}, other: { map: { x: 150.25, y: 0, s: .125 } },
    } });
    H.resetEl("map", "other");
    assert.equal(written.hudLayout, null);
  }
});

test("current layout imports and round trips contain plain position and size values only", () => {
  const value = { x: -1500.5, y: 800.25, s: .125 };
  const raw = { v: 4, standard: { other: {
    map: { ...value, legacy: true, box: { w: 88, h: 14 }, ignored: "extra" }, gaps: { s: -1 },
  } } };
  const { H, written } = load({ hudLayout: raw });
  assert.deepEqual(plain(H.migrate(raw).standard.other.map), value);
  assert.deepEqual(plain(H.get("map", "other")), value);
  assert.equal(H.get("gaps", "other").s, 100, "invalid size falls back to a positive default");
  H.set("map", { s: 25000.5 }, "other");
  assert.deepEqual(plain(written.hudLayout.standard.other.map), { ...value, s: 25000.5 });
  const restored = load(JSON.parse(JSON.stringify(written)));
  assert.deepEqual(plain(restored.H.get("map", "other")), { ...value, s: 25000.5 });
});

test("presets are pure data laid over the set's shipped layout", () => {
  const { H } = load();
  assert.deepEqual(plain(H.PRESETS.map((p) => p[0])), ["shipped", "clean", "big", "corners"]);
  const ids = H.ELEMENTS.map((e) => e[0]);
  for (const [, , els] of H.PRESETS) for (const id in els) assert.ok(ids.includes(id), id);
  const c = H.presetLayout("clean", "cockpit");
  assert.equal(c.tower.s, 85);
  assert.equal(c.ot.s, 100, "CLEAN does not size OT (size-only would stack at the centre home)");
  assert.equal(c.aero.s, 100, "CLEAN does not size AERO");
  assert.equal(c.ot.x, H.SHIPPED.standard.cockpit.ot.x, "CLEAN keeps the cockpit strip beside the wheel");
  assert.equal(H.presetLayout("clean", "other").ot.x, 0);
  assert.equal(H.presetLayout("big", "other").gearbox.s, 115);
  assert.equal(H.presetLayout("nope", "other"), null);
});

// The desktop chase layout the presets are laid over, measured by the
// hud-survey at 1280x720 (bottom and top zoom as shipped): [left, top, w, h]
// in screen px. At 1920x1080 the centred pieces sit +320 / +360 (the bottom
// band is bottom-anchored, the map and gap strip are left-anchored, the tower
// is centred). A bottom chip a preset writes detaches to the data-hl-bottom
// home (screen centre, bottom 12px) — offsets are from THAT home, not the
// flex slot. Each preset must leave every piece it moves clear of every
// piece it keeps, on screen, at both widths — hud-survey Y2 / Y3.
const DESK = {
  tower: [459, 8, 362, 51], map: [10, 8, 160, 160], gaps: [178, 8, 78, 18],
  gearbox: [225, 582, 262, 65], speed: [507, 592, 87, 47], energy: [614, 606, 190, 18],
  tyre: [291, 648, 130, 42], ot: [824, 595, 89, 41], aero: [933, 595, 121, 41], bb: [520, 662, 62, 27],
};
const ANCHOR = { tower: "centre", map: "left", gaps: "left" };
const BOTTOM_IDS = new Set(["gearbox", "speed", "energy", "tyre", "ot", "aero", "bb"]);
function deskRect(id, e, W, H, orig, detached) {
  let [x, y, w, h] = DESK[id];
  const a = ANCHOR[id] || "centre";
  if (a === "centre") x += (W - 1280) / 2;
  if (!ANCHOR[id]) y += H - 720;
  const s = e.s / 100, o = orig[id];
  // Scale origin: HudLayout.ELEMENTS (the centred tower grows about the centre line).
  if (id === "tower") { x -= w * (s - 1) / 2; }
  else if (/bottom center/.test(o)) { x -= w * (s - 1) / 2; y -= h * (s - 1); }
  w *= s; h *= s;
  // v4: a written bottom chip re-homes to centre / bottom:12px before --hl-x/-y.
  // css/hud.css forces energy/tyre to 130px under data-hl-v4.
  if (detached && BOTTOM_IDS.has(id)) {
    if (id === "energy" || id === "tyre") w = 130 * s;
    x = W / 2 - w / 2;
    y = H - 12 - h;
  }
  return [x + e.x * W / 100, y + e.y * H / 100, w, h];
}
const hit = (a, b) => Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]) > 0.5 && Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]) > 0.5;

test("CLEAN, BIG and CORNERS clear the desktop row at 1280 and 1920 (hud-survey Y2 / Y3)", () => {
  const { H } = load();
  const orig = Object.fromEntries(H.ELEMENTS.map((e) => [e[0], e[3]]));
  for (const pid of ["clean", "big", "corners"]) {
    const lay = H.presetLayout(pid, "other");
    const moved = new Set(Object.keys(H.PRESETS.find((p) => p[0] === pid)[2]));
    for (const [W, Ht] of [[1280, 720], [1920, 1080]]) {
      const box = {};
      for (const id of Object.keys(DESK)) {
        box[id] = deskRect(id, lay[id] || { x: 0, y: 0, s: 100 }, W, Ht, orig, moved.has(id));
      }
      for (const id of moved) {
        if (!DESK[id]) continue; // sectors/limits live off the measured bottom/top row
        const r = box[id];
        assert.ok(r[0] >= 4 && r[1] >= 4 && r[0] + r[2] <= W - 4 && r[1] + r[3] <= Ht - 4, `${pid} ${id} on screen at ${W}: ${r.map(Math.round)}`);
        for (const other of Object.keys(DESK)) {
          if (other === id) continue;
          assert.ok(!hit(r, box[other]), `${pid} at ${W}: ${id} ${r.map(Math.round)} on ${other} ${box[other].map(Math.round)}`);
        }
      }
    }
  }
});

test("css/hud.css .hud-label keeps a 10 CSS-px painted floor under --hud-z", () => {
  // Behaviour pin (avoids the source-pin ratchet): the floor formula and the
  // painted size at HUD 70% / 100%. overlays.css restates font-size later, so
  // the live rule carries !important.
  const start = CSS.indexOf(".hud-label {");
  assert.ok(start >= 0, ".hud-label rule exists");
  const block = CSS.slice(start, CSS.indexOf("}", start) + 1);
  assert.ok(block.includes("max(var(--fs-micro), calc(var(--fs-micro) / 1.4 / var(--hud-z, 1)))"),
    ".hud-label floors at --fs-micro/1.4/--hud-z");
  assert.ok(block.includes("!important"), ".hud-label floor beats overlays.css restatement");
  // max(14, 14/1.4/0.7) = 14.2857 authored → ×0.7 = 10 painted (bare --fs-micro was 9.8).
  const authored = (fs, z) => Math.max(fs, fs / 1.4 / z);
  assert.ok(authored(14, 0.7) * 0.7 >= 9.99, "70% HUD paints labels at ≥10px");
  assert.equal(authored(14, 1), 14, "at 100% the floor does not enlarge past --fs-micro");
});

test("apply a preset to the edited set, tweak it, CUSTOM detection", () => {
  const { H, written } = load();
  assert.equal(H.presetOf("other"), "shipped");
  assert.equal(H.presetOf("cockpit"), "shipped");
  assert.equal(H.applyPreset("big", "other"), true);
  assert.equal(H.presetOf("other"), "big");
  assert.equal(H.presetOf("cockpit"), "shipped", "only the edited set changes");
  assert.deepEqual(plain(written.hudLayout.standard.cockpit), {});
  assert.equal(H.get("tower", "other").s, 115);
  H.set("tower", { s: 130 }, "other");
  assert.equal(H.presetOf("other"), "custom");
  H.applyPreset("corners", "cockpit");
  assert.equal(H.presetOf("cockpit"), "corners");
  assert.equal(H.get("energy", "cockpit").x, -32);
  assert.equal(H.get("ot", "cockpit").x, H.SHIPPED.standard.cockpit.ot.x);
  H.applyPreset("shipped", "cockpit");
  H.applyPreset("shipped", "other");
  for (const camera of ["cockpit", "other"]) {
    assert.equal(H.presetOf(camera), "shipped");
    assert.equal(H.isShipped(camera), true, "SHIPPED preset restores automatic placement ownership");
  }
  assert.equal(written.hudLayout, null);
});

test("CORNERS on a touch cockpit does not pull ENERGY or TYRES onto the steer column", () => {
  const T = load3({ classes: [], live: false });
  const touchHelmEnergy = plain(T.H.get("energy", "helmet"));   // the touch shipped seat, before any preset
  const lay = T.H.presetLayout("corners", "cockpit");
  assert.deepEqual(plain(lay.energy), plain(T.H.get("energy", "cockpit")));
  assert.deepEqual(plain(lay.tyre), plain(T.H.get("tyre", "cockpit")));
  assert.equal(lay.energy.x, T.H.SHIPPED.standard.cockpit.energy.x);
  T.H.applyPreset("corners", "cockpit");
  const stored = T.written.hudLayout?.standard?.cockpit || {};
  assert.equal(stored.energy, undefined, "unchanged preset instruments retain automatic fitting");
  assert.equal(stored.tyre, undefined, "unchanged preset tyres retain automatic fitting");
  const helm = T.H.presetLayout("corners", "helmet");
  assert.deepEqual(plain(helm.energy), touchHelmEnergy);
  assert.deepEqual(plain(helm.gearbox), { x: 0, y: 0, s: 100 });
  const D = load3({ classes: ["desktop"], live: false });
  assert.equal(D.H.presetLayout("corners", "cockpit").energy.x, -32, "desktop corners still moves ENERGY");
  assert.equal(D.H.presetLayout("corners", "other").energy.x, -32);
});

test("css/track-detail.css: cockpit hides only speed/gear, not the OT/AERO/ENERGY strip", () => {
  const hide = TD.match(/((?:body\.cockpit-cam #[\w-]+,?\s*)+)\{\s*display:\s*none/);
  assert.ok(hide, "the cockpit hide rule exists");
  assert.match(hide[1], /#hud-gearbox/);
  assert.match(hide[1], /#hud-speed/);
  for (const id of ["hud-ot", "hud-aero", "hud-energy", "hud-tyre"]) assert.doesNotMatch(hide[1], new RegExp("#" + id + "\\b"));
});

test("touch cockpit: TYRES joins the strip's hide in the CSS and in hiddenReason (hud-survey Y1)", () => {
  const touch = TD.match(/body\[data-hl-set="cockpit"\]:not\(\.desktop\) :is\(([^)]*)\):not\(\[data-hl-user\]\)\s*\{\s*display:\s*none/);
  assert.ok(touch, "the touch-cockpit hide rule exists");
  const hidden = touch[1].split(",").map((x) => x.trim()).sort();
  assert.deepEqual(hidden, ["#hud-aero", "#hud-bb", "#hud-energy", "#hud-ot", "#hud-tyre"]);
  // Every piece the shipped cockpit strip moves is in that hide.
  const { H } = load();
  const sel = Object.fromEntries(H.ELEMENTS.map((e) => [e[0], e[2]]));
  for (const id of Object.keys(H.SHIPPED.standard.cockpit)) assert.ok(hidden.includes(sel[id]), id);
});

test("touch cockpit with a wheel that has no screen (CLASSIC / NONE): the strip still hides; the gearbox does not", () => {
  // body.cockpit-cam needs wheelHasScreen() (js/camera/mode-switch.js); the
  // cockpit LAYOUT set is chosen by camera alone, so the hide must follow it.
  const ms = fs.readFileSync(path.join(ROOT, "js/camera/mode-switch.js"), "utf8");
  assert.match(ms, /"cockpit-cam", [^;]*wheelHasScreen\(\)/, "premise: cockpit-cam is the wheel LCD");
  const L = load3({ classes: [], live: false });   // no cockpit-cam: CLASSIC wheel
  L.H.setCam("cockpit");
  for (const id of ["energy", "tyre", "ot", "aero", "bb"]) {
    const r = L.H.hiddenReason(id);
    assert.ok(r && /touch cockpit/.test(r.reason) && r.soft, id + ": " + JSON.stringify(r));
  }
  assert.equal(L.H.hiddenReason("gearbox"), null, "no LCD: the gearbox chip is the read");
  L.H.setCam("chase");
  assert.equal(L.H.hiddenReason("ot"), null, "the chase layout set shows the strip");
  // The CSS keys the same hide on the attribute apply() paints.
  assert.match(TD, /body\[data-hl-set="cockpit"\]:not\(\.desktop\) :is\([^)]*#hud-ot[^)]*\)/);
  assert.doesNotMatch(TD, /body\.cockpit-cam:not\(\.desktop\)/, "the touch hide no longer needs the wheel LCD");
});

test("apply() paints body[data-hl-set] with the camera set on screen", () => {
  const attrs = {};
  const els = {};
  const doc = { readyState: "complete", getElementById: () => null, addEventListener() {},
    body: { classList: { contains: () => false }, getAttribute: (k) => (k in attrs ? attrs[k] : null),
      setAttribute: (k, v) => { attrs[k] = String(v); }, removeAttribute: (k) => { delete attrs[k]; } },
    querySelector: (sel) => (els[sel] || (els[sel] = fakeEl())) };
  const ctx = { console, document: doc, GameStore: { store: { get: (k, d) => d, set() {} } } };
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;", ctx);
  ctx.HudLayout.setCam("cockpit");
  assert.equal(attrs["data-hl-set"], "cockpit");
  ctx.HudLayout.setCam("helmet");
  assert.equal(attrs["data-hl-set"], "helmet");
  ctx.HudLayout.setCam("chase");
  assert.equal(attrs["data-hl-set"], "other");
});

test("module has no Tracks / curvature reads", () => {
  assert.doesNotMatch(SRC, /\bTracks\b|\bcurvature\b/);
});

test("fit retains a moved piece beyond the screen at its stored offset", () => {
  const src = SRC;
  const props = {}, attrs = { "data-hl": "" };
  const el = {
    style: { setProperty(k, v) { props[k] = v; }, removeProperty(k) { delete props[k]; } },
    setAttribute(k, v) { attrs[k] = v; }, removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
    // 100px wide map at x=5 vw on a 1000px screen, pushed 60 px past the right edge.
    getBoundingClientRect() { const x = parseFloat(props["--hl-x"] || 0) * 10; return { left: 900 + x - 50, right: 1000 + x - 50 + 60, top: 10, bottom: 110, width: 160, height: 100 }; },
  };
  const written = { hudLayout: { v: 4, standard: { cockpit: {}, other: { map: { x: 5, y: 0, s: 100 } } } } };
  const ctx = {
    console, window: { innerWidth: 1000, innerHeight: 600 },
    document: { readyState: "complete", getElementById: () => null, addEventListener() {},
      querySelector: (sel) => (sel === "#minimap" ? el : { style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {}, hasAttribute: () => false }) },
    GameStore: { store: { get: (k, d) => (k in written ? written[k] : d), set: (k, v) => { written[k] = v; } } },
  };
  vm.createContext(ctx);
  loadUiShape(ctx); vm.runInContext(src + "; this.HudLayout = HudLayout;", ctx);
  ctx.HudLayout.fit();
  const r = el.getBoundingClientRect();
  assert.equal(r.right, 1060, "the player can leave the right edge outside the screen");
  assert.equal(ctx.HudLayout.get("map", "other").x, 5, "stored offset unchanged");
});

test("fit preserves manual geometry across safe-area and visual-viewport changes", () => {
  const props = {}, root = {}, attrs = { 'data-hl': '' };
  const viewport = { innerWidth: 1000, innerHeight: 600,
    visualViewport: { width: 500, height: 300, offsetLeft: 200, offsetTop: 100 } };
  const map = { style: { setProperty(k,v) { props[k]=v; }, removeProperty(k) { delete props[k]; } },
    setAttribute(k,v) { attrs[k]=v; }, removeAttribute(k) { delete attrs[k]; }, hasAttribute: k => k in attrs,
    getBoundingClientRect() {
      const left = 900 + (parseFloat(props['--hl-x']) || 0) * 10, top = 10 + (parseFloat(props['--hl-y']) || 0) * 6;
      return { left, top, right: left+160, bottom: top+100, width: 160, height: 100 };
    } };
  const saved = { v:4, standard:{other:{map:{x:5,y:0,s:110}}} }, original = JSON.stringify(saved);
  const ctx = { window: viewport, console,
    getComputedStyle: el => el === root ? { getPropertyValue: k => ({'--sal':'30px','--sar':'20px','--sat':'15px','--sab':'10px'}[k] || '') } : {display:'block',visibility:'visible'},
    document: {readyState:'loading',documentElement:root,addEventListener(){},getElementById:()=>null,
      querySelector: sel => sel === '#minimap' ? map : null, querySelectorAll:()=>[]},
    GameStore:{store:{get:(k,d)=>k==='hudLayout'?saved:d,set(){throw new Error('fit must not persist');}}} };
  vm.createContext(ctx);loadDom(ctx);loadUiShape(ctx); vm.runInContext(SRC+';this.HudLayout=HudLayout;',ctx);
  ctx.HudLayout.apply();
  const initial = map.getBoundingClientRect();
  for (const vv of [viewport.visualViewport, {width:250,height:200,offsetLeft:50,offsetTop:40}, null]) {
    viewport.visualViewport = vv;
    ctx.HudLayout.fit();
    assert.deepEqual(map.getBoundingClientRect(), initial, "safe bounds do not clamp an edited widget");
    const before = { ...props };ctx.HudLayout.fit();assert.deepEqual(props,before,'repeated fits do not drift');
    assert.equal(JSON.stringify(saved),original);
  }
});

test("fit preserves independently edited pieces sharing an offset", () => {
  // OT and AERO both ship +30vw in the cockpit; at 1000 wide only AERO overruns
  // the right edge. Clamped one by one, AERO landed on top of OT.
  const mk = (left, w) => {
    const props = {}, attrs = {};
    return {
      props,
      style: { setProperty(k, v) { props[k] = v; }, removeProperty(k) { delete props[k]; } },
      setAttribute(k, v) { attrs[k] = v; }, removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
      getBoundingClientRect() { const x = left + (parseFloat(props["--hl-x"] || 0) - 30) * 10; return { left: x, right: x + w, top: 500, bottom: 530, width: w, height: 30 }; },
    };
  };
  const ot = mk(880, 70), aero = mk(960, 100);   // at +30vw: OT 880-950, AERO 960-1060 (past 1000)
  const written = { hudLayout: { v: 4, standard: { cockpit: { ot: { x: 30, y: -14, s: 100 }, aero: { x: 30, y: -14, s: 100 } }, other: {} } } };
  const blank = { style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {}, hasAttribute: () => false };
  const ctx = {
    console, window: { innerWidth: 1000, innerHeight: 600 },
    document: { readyState: "complete", getElementById: () => null, addEventListener() {}, body: { classList: { contains: (c) => c === "desktop" } },
      querySelector: (sel) => (sel === "#hud-ot" ? ot : sel === "#hud-aero" ? aero : blank) },
    GameStore: { store: { get: (k, d) => (k in written ? written[k] : d), set: (k, v) => { written[k] = v; } } },
  };
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;", ctx);
  ctx.HudLayout.setCam("cockpit");
  assert.ok(ot.hasAttribute("data-hl-user") && aero.hasAttribute("data-hl-user"), "stored STANDARD cockpit edits own both widgets");
  ctx.HudLayout.fit();
  const o = ot.getBoundingClientRect(), r = aero.getBoundingClientRect();
  assert.equal(r.right, 1060, "AERO keeps the requested offscreen edge");
  assert.ok(o.right <= r.left, `OT (${o.left}-${o.right}) still left of AERO (${r.left}-${r.right})`);
  assert.equal(ot.props["--hl-x"], "30");
  assert.equal(aero.props["--hl-x"], "30");
});

test("fit never brings an edited block on screen or pushes its edited neighbour", () => {
  // Desktop cockpit, HUD 150 % at 1440x900 (hud-mock 2026-10-14): ENERGY + TYRES ship at -30,-4 and TYRES runs
  // off the left edge; the clamp brought it back onto BRAKE BIAS (-18,0, its own block). At 100 % the clamp
  // leaves TYRES short of BRAKE BIAS, so BRAKE BIAS must keep its own offset.
  const run = (tyreW) => {
    const mk = (left, w, top, h, ship) => {
      const props = {}, attrs = {};
      return { props,
        style: { setProperty(k, v) { props[k] = v; }, removeProperty(k) { delete props[k]; } },
        setAttribute(k, v) { attrs[k] = v; }, removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
        getBoundingClientRect() { const x = left + (parseFloat(props["--hl-x"] || ship) - ship) * 14.4; return { left: x, right: x + w, top, bottom: top + h, width: w, height: h }; } };
    };
    const tyre = mk(4 - tyreW - 6, tyreW, 582, 75, -30), energy = mk(80, 285, 582, 27, -30), bb = mk(129, 92, 639, 40, -18);
    const written = { hudLayout: { v: 4, standard: { cockpit: { tyre: { x: -30, y: -4, s: 150 }, energy: { x: -30, y: -4, s: 150 }, bb: { x: -18, y: 0, s: 150 } }, other: {} } } };
    const blank = { style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {}, hasAttribute: () => false };
    const by = { "#hud-tyre": tyre, "#hud-energy": energy, "#hud-bb": bb };
    const ctx = {
      console, window: { innerWidth: 1440, innerHeight: 900 },
      document: { readyState: "complete", getElementById: () => null, addEventListener() {}, body: { classList: { contains: (c) => c === "desktop" } },
        querySelector: (sel) => by[sel] || blank },
      GameStore: { store: { get: (k, d) => (k in written ? written[k] : d), set: (k, v) => { written[k] = v; } } },
    };
    vm.createContext(ctx);
    loadDom(ctx);
    loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;", ctx);
    ctx.HudLayout.setCam("cockpit");
    assert.ok([tyre, energy, bb].every((el) => el.hasAttribute("data-hl-user")), "stored STANDARD cockpit edits own all three widgets");
    ctx.HudLayout.fit();
    return { tyre: tyre.getBoundingClientRect(), bb: bb.getBoundingClientRect(), bbX: bb.props["--hl-x"] };
  };
  const at150 = run(195);
  assert.equal(at150.tyre.left, -197, "TYRES keeps the chosen offscreen position");
  assert.equal(at150.bbX, "-18", "BRAKE BIAS receives no neighbour correction");
  const at100 = run(120);
  assert.ok(at100.tyre.right < 129, "at 100 % the clamped TYRES stops short of BRAKE BIAS: " + at100.tyre.right);
  assert.equal(at100.bbX, "-18", "BRAKE BIAS keeps its own offset when nothing lands on it");
});

test("fit leaves size-only edited pieces at their requested positions", () => {
  // BIG + TOWER SIZE 200 at 844 wide: the tower (centred, grown to 640) and the
  // map (top-left, grown) both carry offset 0,0. Grouped as one "0,0" block their
  // union outgrew the screen and was pinned to the map's left edge, leaving the
  // tower's right end ~170 px past the right edge.
  const W = 844, H = 390;
  const mk = (left, top, w, h) => {
    const props = {}, attrs = { "data-hl": "" };
    return {
      props,
      style: { setProperty(k, v) { props[k] = v; }, removeProperty(k) { delete props[k]; } },
      setAttribute(k, v) { attrs[k] = v; }, removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
      getBoundingClientRect() {
        const x = left + parseFloat(props["--hl-x"] || 0) / 100 * W, y = top + parseFloat(props["--hl-y"] || 0) / 100 * H;
        return { left: x, right: x + w, top: y, bottom: y + h, width: w, height: h };
      },
    };
  };
  const tower = mk(W / 2 - 160 + 170, 8, 640, 100);   // grown about its left: 432..1072, 228 px past 840
  const map = mk(10, 8, 160, 160);                    // 10..170: on screen
  const written = { hudLayout: { v: 4, standard: { cockpit: {}, other: { tower: { x: 0, y: 0, s: 200 }, map: { x: 0, y: 0, s: 125 } } } } };
  const blank = { style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {}, hasAttribute: () => false };
  const ctx = {
    console, window: { innerWidth: W, innerHeight: H },
    document: { readyState: "complete", getElementById: () => null, addEventListener() {},
      querySelector: (sel) => (sel === ".hud-top" ? tower : sel === "#minimap" ? map : blank) },
    GameStore: { store: { get: (k, d) => (k in written ? written[k] : d), set: (k, v) => { written[k] = v; } } },
  };
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;", ctx);
  ctx.HudLayout.fit();
  const t = tower.getBoundingClientRect(), m = map.getBoundingClientRect();
  assert.equal(t.left, 432);
  assert.equal(t.right, 1072, "the enlarged tower may extend beyond the screen");
  assert.equal(m.left, 10, "the map, already on screen, is not dragged with the tower");
  assert.equal(map.props["--hl-x"], "0");
  assert.equal(ctx.HudLayout.get("tower", "other").s, 200, "stored size unchanged");
});

// Bug hunt 2 H17: clearControls rewrote --hl-x/--hl-y from the STORED offset plus only its
// own nudge, so the edge-clamp fit() had just applied was thrown away the moment a touch
// button forced a nudge, and the chip landed back off screen.
test("clearControls preserves manual placement and discards stale automatic clearance", () => {
  const W = 1000, H = 600;
  const props = {}, attrs = { "data-hl": "" };
  const rel = {
    style: { setProperty(k, v) { props[k] = v; }, removeProperty(k) { delete props[k]; }, getPropertyValue(k) { return props[k] || ""; } },
    setAttribute(k, v) { attrs[k] = v; }, removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
    // 100 wide at 800 + --hl-x vw: stored +30vw is 204 px past the right edge before the clamp.
    getBoundingClientRect() { const x = 800 + parseFloat(props["--hl-x"] || 0) / 100 * W + parseFloat(props["--hud-clear-x"] || 0), y = 500 + parseFloat(props["--hud-clear-y"] || 0); return { left: x, right: x + 100, top: y, bottom: y + 30, width: 100, height: 30 }; },
  };
  const btn = { hidden: false, classList: { contains: () => false },
    getBoundingClientRect: () => ({ left: 900, right: 1000, top: 400, bottom: 540, width: 100, height: 140 }) };
  const blank = { style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => "" }, setAttribute() {}, removeAttribute() {}, hasAttribute: () => false };
  const written = { hudLayout: { v: 4, standard: { cockpit: {}, other: { rel: { x: 30, y: 0, s: 100 } } } } };
  const ctx = {
    console, window: { innerWidth: W, innerHeight: H },
    document: { readyState: "complete", getElementById: () => null, addEventListener() {}, body: { classList: { contains: () => false } },
      querySelectorAll: () => [btn],
      querySelector: (sel) => (sel === "#hud-rel" ? rel : blank) },
    GameStore: { store: { get: (k, d) => (k in written ? written[k] : d), set: (k, v) => { written[k] = v; } } },
  };
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;", ctx);
  ctx.HudLayout.fit();
  const r = rel.getBoundingClientRect();
  // Wholly off the screen is a parked piece: #5678's race-time keep leaves it where the player put it.
  assert.equal(r.right, 1200, "an edited widget is not brought back on screen");
  assert.deepEqual([props["--hud-clear-x"], props["--hud-clear-y"]], [undefined, undefined]);
  assert.equal(props["--hl-x"], "30", "control clearance cannot change the saved geometry");
  assert.equal(ctx.HudLayout.get("rel", "other").x, 30, "stored offset unchanged");
  // A prior terminal placement must not bias the next edge clamp. Simulate a
  // correction from a denser viewport before re-fitting the same saved move.
  const stable = rel.getBoundingClientRect(), saved = JSON.stringify(written);
  props["--hud-clear-x"] = "80px";
  ctx.HudLayout.fit();
  assert.deepEqual(rel.getBoundingClientRect(), stable, "edge clamp discards previous clearance before measuring");
  ctx.HudLayout.fit();
  assert.deepEqual(rel.getBoundingClientRect(), stable, "repeated user placement stays stable");
  assert.equal(JSON.stringify(written), saved, "temporary correction never writes settings");
});

test("a saved map pushed off manual shifts keeps the position and gap displays readable", async t => {
  // 852×283 with browser chrome. SHIFT and BOOST push the map across POS.
  let manual = true, desktop = false, pause = null;
  const tile = (left, top, width, height) => ({ getBoundingClientRect: () =>
    ({ left, top, width, height, right: left + width, bottom: top + height }) });
  const controls = [tile(71, 93, 72, 72), tile(149, 80, 54, 54)];
  const shift = controls[0];
  shift.hidden = false;
  shift.classList = { contains: name => name === "touchbtn" || name === "shiftbtn" };
  const timing = [tile(299, 7, 259, 38), tile(196, 5, 76, 15)];
  const { H, ctx, written } = load({}, { doc: {
    readyState: "loading", documentElement: {},
    body: { classList: { contains: name => name === "manual" ? manual : name === "desktop" && desktop } },
    getElementById: id => id === "pausebtn" ? pause : id === "shift-up" ? shift : null,
    querySelectorAll: sel => sel.includes(".hud-top") ? timing : sel === ".shiftbtn" ? [shift] : controls,
  }, ctx: { getComputedStyle: el => ({ display: el.display, getPropertyValue: key => key === "--sal" ? "59px" : key === "--sab" ? "20px" : "0px" }) } });
  const map = ctx.document.querySelector("#minimap");
  map.setAttribute("data-hl-user", "");
  map.getBoundingClientRect = () => tile(52 + (parseFloat(map.props["--hud-clear-x"]) || 0),
    4 + (parseFloat(map.props["--hud-clear-y"]) || 0), 136, 136).getBoundingClientRect();
  const fit = () => { H.keepUser(852, 283); return map.getBoundingClientRect(); };
  const r = fit();
  for (const el of [...controls, ...timing]) {
    const b = el.getBoundingClientRect();
    assert.ok(r.left >= b.right || r.right <= b.left || r.top >= b.bottom || r.bottom <= b.top);
  }
  assert.ok(r.bottom <= 283 && r.left >= 59);
  assert.deepEqual(fit(), r);
  const boost = tile(190, 80, 13, 54);
  shift.getBoundingClientRect = tile(600, 80, 54, 54).getBoundingClientRect;
  controls[1] = boost;
  assert.deepEqual(fit(), r, "safe inset alone pushes the saved map into the button");
  timing.push(tile(0, 0, 852, 283));
  const crowded = fit();
  assert.ok(crowded.left >= 203, "controls still take priority when there is no clear timing slot");
  manual = false;
  shift.hidden = true;
  controls.pop();
  assert.equal(fit().left, 59, "switching back releases the temporary shift");
  timing.pop();
  const plain = H.keepClear(tile(52, 4, 136, 136).getBoundingClientRect(),
    H.screenBounds(852, 283, 0), [boost.getBoundingClientRect()]);
  const checkPlain = why => t.test(why, () => {
    const pos = fit();
    assert.deepEqual([pos.left, pos.top], [52 + plain.dx, 4 + plain.dy], why);
  });
  controls.push(boost);
  await checkPlain("BOOST alone uses ordinary clearance with shifts off");
  controls.pop();
  pause = tile(190, 80, 13, 54);
  await checkPlain("Pause alone uses ordinary clearance");
  manual = true;
  shift.hidden = false;
  shift.display = "none";
  await checkPlain("CSS-hidden shifts do not opt in");
  shift.display = "flex";
  desktop = true;
  await checkPlain("a desktop gearbox does not add touch shifts");
  assert.deepEqual(written, {});
});

test("manual shifts never push Bryce's saved map over the mirror or the road: it shrinks instead (#15752)", () => {
  // 852x393, his layout as painted (dom.json of racehud-sc bryce): map 59,7 174x174, the shift pair above the steer dock.
  let manual = true;
  const tile = (left, top, width, height, z = () => 1) => ({ getBoundingClientRect: () =>
    ({ left, top, width: width * z(), height: height * z(), right: left + width * z(), bottom: top + height * z() }) });
  const box = (t) => t.getBoundingClientRect();
  const shift = tile(16, 150, 112, 112), controls = [shift, tile(132, 150, 112, 112), tile(16, 270, 229, 115), tile(629, 117, 195, 266), tile(705, 8, 131, 44)];
  shift.classList = { contains: name => name === "touchbtn" || name === "shiftbtn" };
  const readouts = [tile(255, 2, 353, 38), tile(355, 71, 141, 40), tile(719, 61, 82, 55), tile(569, 44, 78, 32)];
  const { H, ctx, written } = load({}, { doc: {
    readyState: "loading", documentElement: {},
    body: { classList: { contains: name => name === "manual" && manual } },
    getElementById: () => null,
    querySelectorAll: sel => sel.includes("#hud-mirror") ? readouts : sel.includes(".hud-top") ? [readouts[0]] : sel === ".shiftbtn" ? (manual ? [shift] : []) : manual ? controls : controls.slice(2),
  }, ctx: { getComputedStyle: () => ({ display: "flex", getPropertyValue: key => key === "--sal" ? "59px" : key === "--sab" ? "20px" : "0px" }) } });
  const map = ctx.document.querySelector("#minimap"), num = (k, d) => parseFloat(map.props[k]) || d;
  map.setAttribute("data-hl-user", "");
  map.getBoundingClientRect = () => box(tile(59 + num("--hud-clear-x", 0), 7 + num("--hud-clear-y", 0), 174, 174, () => num("--hud-clear-s", 1)));
  const fit = () => { H.keepUser(852, 393); return box(map); };
  const r = fit(), road = { left: 284, right: 568, top: 0, bottom: 393 };
  for (const b of [road, ...controls.map(box), ...readouts.map(box)])
    assert.ok(r.left >= b.right || r.right <= b.left || r.top >= b.bottom || r.bottom <= b.top, JSON.stringify([r, b]));
  assert.ok(r.width >= 87 && r.width < 174, `smaller, never under half: ${r.width}`);
  assert.deepEqual(fit(), r, "a repeat pass is stable");
  manual = false;
  assert.deepEqual([fit().left, fit().top, fit().width], [59, 7, 174], "automatic gears give the saved spot and size back");
  assert.deepEqual(written, {}, "the correction is never saved");
});

test("on Notch right a placed map can use the left gutter and expanded telemetry stays clear of the island", () => {
  let island = "right", height = 42;
  const viewport = { width: 852, height: 393 };
  const doc = {
    documentElement: { clientWidth: 852, clientHeight: 393, getAttribute: () => island },
    querySelectorAll: () => [],
  };
  const insets = { "--sal": "59px", "--sar": "59px", "--sab": "20px" };
  const { H, els, ctx, written } = load({}, { doc, ctx: { window: { visualViewport: viewport },
    getComputedStyle: () => ({ getPropertyValue: key => insets[key] || "0px" }) },
  });
  vm.runInContext(DOCK, ctx, { filename: absSrc("js/ui/dock-layout.js") });
  function piece(selector, x, y, w, measureHeight) {
    const el = ctx.document.querySelector(selector);
    el.setAttribute("data-hl-user", "");
    el.setAttribute("data-hl-edge", "");
    el.getBoundingClientRect = () => {
      const left = x + (parseFloat(el.props["--hud-clear-x"]) || 0);
      const top = y + (parseFloat(el.props["--hud-clear-y"]) || 0);
      const h = measureHeight();
      return { left, top, right: left + w, bottom: top + h, width: w, height: h };
    };
  }
  piece("#minimap", 24, 8, 160, () => 160);
  piece("#hud-sectors", 790, 70, 50, () => height);
  const map = els["#minimap"], sectors = els["#hud-sectors"];
  H.keepUser(852, 393);
  assert.equal(map.getBoundingClientRect().left, 24);
  assert.equal(sectors.getBoundingClientRect().right, 836);
  height = 70;
  H.keepUser(852, 393);
  assert.ok(sectors.getBoundingClientRect().right <= 800, "an expanded readout that reaches the island moves inside it");
  height = 42;
  viewport.width = 810;
  H.keepUser(852, 393);
  assert.equal(sectors.getBoundingClientRect().right, 810, "the side gutter cannot expand beyond the visible viewport");
  viewport.width = 852;
  piece("#hud-damage", 652, 65, 64, () => 24);
  H.keepUser(852, 393);
  assert.equal(els["#hud-damage"].getBoundingClientRect().right, 724, "the shared layout gets the orientation offset");
  written.hudLayout = { v: 4, byIsland: { right: { standard: { [H.shown()]: {} } } } };
  H.keepUser(852, 393);
  assert.equal(els["#hud-damage"].getBoundingClientRect().right, 716, "an explicitly saved side layout keeps its authored position");
  island = "safe";
  H.keepUser(852, 393);
  assert.equal(map.getBoundingClientRect().left, 59);
  assert.equal(sectors.getBoundingClientRect().right, 793);
});

test("keepUser clears, measures, then writes: no rect read follows a write in the measure pass (#11465 H3)", () => {
  const ops = [];
  const btn = { hidden: false, classList: { contains: () => false },
    getBoundingClientRect: () => { ops.push("R"); return { left: 600, right: 852, top: 250, bottom: 393, width: 252, height: 143 }; } };
  const doc = { documentElement: { clientWidth: 852, clientHeight: 393, getAttribute: () => null }, querySelectorAll: () => [btn] };
  const { H, els } = load({}, { doc });
  const boxes = { "#hud-sectors": [700, 300], "#hud-damage": [620, 280], "#hud-rel": [760, 340] };
  for (const [sel, [x, y]] of Object.entries(boxes)) {
    const el = els[sel] = fakeEl(), { props } = el;
    for (const name of ["setProperty", "removeProperty"]) { const fn = el.style[name]; el.style[name] = (...a) => { ops.push("W"); return fn(...a); }; }
    for (const name of ["setAttribute", "removeAttribute"]) { const fn = el[name]; el[name] = (...a) => { ops.push("W"); return fn(...a); }; }
    el.attrs["data-hl-user"] = ""; el.attrs["data-hl-keep"] = ""; props["--hud-clear-x"] = "-5px"; props["--hud-clear-y"] = "-5px";
    el.getBoundingClientRect = () => {
      ops.push("R");
      const left = x + (parseFloat(props["--hud-clear-x"]) || 0), top = y + (parseFloat(props["--hud-clear-y"]) || 0);
      return { left, top, right: left + 40, bottom: top + 30, width: 40, height: 30 };
    };
  }
  H.keepUser(852, 393);
  const passes = () => ops.filter((op, i) => op !== ops[i - 1]);   // W W R R W -> W R W
  assert.deepEqual(passes(), ["W", "R", "W"], "one clear pass, one measure pass, one write pass: " + ops.join(""));
  for (const sel of Object.keys(boxes)) {
    assert.equal(els[sel].hasAttribute("data-hl-keep"), true, sel + " moved off the control");
  }
  const clear = (sel) => { const r = els[sel].getBoundingClientRect(); return r.right <= 600.5 || r.bottom <= 250.5; };
  ops.length = 0;
  H.keepUser(852, 393);
  assert.deepEqual(passes(), ["W", "R", "W"], "a repeat pass keeps the order");
  for (const sel of Object.keys(boxes)) assert.ok(clear(sel), sel + " stays clear of the control on a repeat pass");
});

test("keepUser measures GAPS and then a moved radio card after the corrections they read are written (#11465 H3)", () => {
  const btn = { hidden: false, classList: { contains: () => false },
    getBoundingClientRect: () => ({ left: 600, right: 852, top: 250, bottom: 393, width: 252, height: 143 }) };
  const seen = {};
  const doc = { documentElement: { clientWidth: 852, clientHeight: 393, getAttribute: () => null }, querySelectorAll: () => [btn],
    body: { hasAttribute: (n) => n === "data-radio-placed" } };
  const { H, els } = load({}, { doc, ctx: { HudRadioLane: { keepMoved() {
    for (const sel of ["#hud-sectors", ".hud-gaps"]) seen[sel] = els[sel].getBoundingClientRect();
    return null;
  } } } });
  const boxes = { "#hud-sectors": [700, 300], ".hud-gaps": [620, 280], "#announce": [100, 100] };
  for (const [sel, [x, y]] of Object.entries(boxes)) {
    const el = els[sel] = fakeEl(), { props } = el;
    el.attrs["data-hl-user"] = "";
    el.getBoundingClientRect = () => {
      const left = x + (parseFloat(props["--hud-clear-x"]) || 0), top = y + (parseFloat(props["--hud-clear-y"]) || 0);
      return { left, top, right: left + 40, bottom: top + 30, width: 40, height: 30 };
    };
  }
  H.keepUser(852, 393);
  for (const sel of ["#hud-sectors", ".hud-gaps"]) {
    assert.equal(els[sel].hasAttribute("data-hl-keep"), true, sel + " was corrected");
    assert.deepEqual(seen[sel], els[sel].getBoundingClientRect(), sel + ": the radio card sees its corrected rect");
  }
});

// ---- per-style layouts, camera groups, hidden reasons, live origin ----------
// A harness with a body (classes + data-hud-hide), #hud (hidden = not racing),
// :root attributes and an optional GameHud.
function load3({ stored = {}, classes = [], live = true, hide = "", rootAttrs = {}, bodyAttrs = {}, gameHud = null, mirror = null, hudElements = null, microtasks = null, log = null, phone = null } = {}) {
  const written = Object.assign({}, stored);
  const els = {};
  const byId = {};
  const cls = new Set(classes);
  const hud = { hidden: !live };
  const body = {
    classList: {
      contains: (c) => cls.has(c),
      add: (c) => { cls.add(c); },
      remove: (c) => { cls.delete(c); },
      toggle: (c, on) => { if (on) cls.add(c); else cls.delete(c); },
    },
    getAttribute: (k) => (k === "data-hud-hide" ? hide : (k in bodyAttrs ? bodyAttrs[k] : null)),
    hasAttribute: (k) => (k === "data-hud-hide" ? !!hide : Object.prototype.hasOwnProperty.call(bodyAttrs, k)),
  };
  const root = { hasAttribute: (k) => k in rootAttrs, getAttribute: (k) => rootAttrs[k] ?? null };
  const doc = {
    readyState: "complete", body, documentElement: root,
    getElementById: (id) => {
      if (id === "hud") return hud;
      if (id in byId) return byId[id];
      return null;
    },
    querySelector: (sel) => (els[sel] || (els[sel] = fakeEl())),
    addEventListener() {},
  };
  const ctx = { console, document: doc,
    GameStore: { store: { get: (k, d) => (k in written ? written[k] : d), set: (k, v) => { written[k] = v; } } } };
  if (gameHud) ctx.GameHud = gameHud;
  if (hudElements) ctx.HudElements = hudElements;
  if (microtasks) ctx.queueMicrotask = (fn) => microtasks.push(fn);
  if (log) ctx.Log = { warn: (...a) => log.push(a.join(" ")) };
  if (mirror) {
    // MirrorPass.instance() shape used by revealMirror / mirrorMode.
    let mode = mirror.mode || "auto";
    let collapsed = !!mirror.collapsed;
    const chip = {
      hidden: !collapsed,
      click() { collapsed = false; chip.hidden = true; },
    };
    byId["hud-mirror-chip"] = chip;
    ctx.MirrorPass = {
      instance: () => ({
        mode: () => mode,
        setMode: (v) => { mode = v; written.hudMirror = v; },
        state: () => ({ mode, collapsed, shown: mode !== "off" && !collapsed }),
      }),
    };
  }
  vm.createContext(ctx);
  loadDom(ctx);
  vm.runInContext(EDITOR, ctx, { filename: absSrc("js/ui/hud-layout-editor.js") });
  loadDom(ctx);
  loadUiShape(ctx);
  if (phone != null) vm.runInContext(`UiShape = Object.freeze(Object.assign({}, UiShape, { phone: () => ${phone} }));`, ctx, { filename: "test:ui-shape-phone" });
  vm.runInContext(SRC + "; this.HudLayout = HudLayout; this.CamGroups = CamGroups;", ctx);
  return { H: ctx.HudLayout, CG: ctx.CamGroups, written, els, cls, hud, rootAttrs, bodyAttrs, byId };
}

test("#11314 H4: a newer-version blob is kept and logged; an older one is replaced deliberately and logged", () => {
  const future = { v: 5, standard: { other: { map: { x: 3, y: 0, s: 100 } } } };
  const log = [];
  const { H, written } = load3({ stored: { hudLayout: future }, log });
  assert.equal(H.get("map", "other", "standard").x, 0, "an unknown schema reads as shipped");
  H.set("map", { x: 9 }, "other", "standard");
  assert.equal(written.hudLayout, future, "set() does not overwrite a blob from a newer build");
  H.resetSet("other", "standard");
  assert.equal(written.hudLayout, future, "nor does a reset");
  assert.equal(log.length, 1, "logged once");
  assert.match(log[0], /stored version 5 .*kept/);

  const old = { v: 3, standard: { other: { map: { x: 3, y: 0, s: 100 } } } };
  const log3 = [];
  const L3 = load3({ stored: { hudLayout: old }, log: log3 });
  L3.H.set("map", { x: 9 }, "other", "standard");
  assert.equal(L3.written.hudLayout.v, 4, "an older, unreadable blob is replaced by the save");
  assert.equal(L3.written.hudLayout.standard.other.map.x, 9);
  assert.equal(log3.length, 1);
  assert.match(log3[0], /stored version 3 .*reset to shipped/);
});

test("#14985 m3: commit() refuses a newer-version blob and the notice hook fires", () => {
  const future = { v: 5, standard: { other: { map: { x: 3, y: 0, s: 100 } } } };
  const log = [];
  const { H, written } = load3({ stored: { hudLayout: future }, log });
  H.set("map", { x: 9 }, "other", "standard", true);
  assert.equal(H.commit(), false, "commit reports the newer-layout refusal");
  assert.equal(written.hudLayout, future, "the newer blob stays in the store");
  assert.equal(H.keptLayoutNotice(), "The HUD layout was saved by a newer version and is kept.");
});

test("#14985 m3: the HUD editor shows the newer-layout refusal after a reset", () => {
  const future = { v: 5, standard: { other: { map: { x: 3, y: 0, s: 100 } } } };
  const e = visibilityEditor(false, { hudLayout: future });
  e.H.resetSet("other", "standard");
  assert.equal(e.stored.hudLayout, future, "RESET LAYOUT keeps the newer blob");
  const notice = e.document.getElementById("pm-hl-kept");
  assert.equal(notice.textContent, "The HUD layout was saved by a newer version and is kept.");
});

test("#11314 H4: a string version \"4\" reads and saves as v4", () => {
  const { H, written } = load3({ stored: { hudLayout: { v: "4", standard: { other: { map: { x: 3, y: 0, s: 100 } } } } } });
  assert.equal(H.get("map", "other", "standard").x, 3);
  assert.equal(H.migrate({ v: "4", standard: { other: { map: { x: 3 } } } }).standard.other.map.x, 3);
  H.set("gaps", { x: 2 }, "other", "standard");
  assert.equal(written.hudLayout.v, 4);
  assert.equal(written.hudLayout.standard.other.map.x, 3, "the coerced blob keeps its placements");
  assert.equal(written.hudLayout.standard.other.gaps.x, 2);
});

test("#11314 H5: editing then resetting a piece on an island returns the store to null", () => {
  for (const reset of ["el", "set"]) {
    const bodyAttrs = { "data-hud-edit-island": "right" };
    const { H, written } = load3({ bodyAttrs });
    H.set("map", { x: 12 }, "helmet", "standard");
    assert.equal(written.hudLayout.byIsland.right.standard.helmet.map.x, 12);
    if (reset === "el") H.resetEl("map", "helmet", "standard");
    else H.resetSet("helmet", "standard");
    assert.equal(written.hudLayout, null, reset + ": no empty bank is left behind");
  }
});

test("#11314 H5: an island reset keeps a factory bank that differs from an edited Shared set, and other banks", () => {
  const original = { v: 4, standard: { helmet: { map: { x: 7, y: 0, s: 100 } } },
    byIsland: { left: { standard: { helmet: { map: { x: 15, y: 0, s: 100 } } } } } };
  const bodyAttrs = { "data-hud-edit-island": "right" };
  const { H, written } = load3({ stored: { hudLayout: original }, bodyAttrs });
  H.set("map", { x: 12 }, "helmet", "standard");
  H.resetSet("helmet", "standard");
  assert.deepEqual(plain(written.hudLayout.byIsland.right.standard.helmet), {}, "factory here, not Shared's x 7");
  assert.equal(H.get("map", "helmet", "standard").x, 0);
  assert.equal(written.hudLayout.byIsland.left.standard.helmet.map.x, 15, "the other side is untouched");
  assert.equal(original.byIsland.left.standard.helmet.map.x, 15, "the stored blob is not mutated");
});

test("notch layout drafts stay separate, cancel together and follow runtime orientation after save", () => {
  const rootAttrs = {"data-hud-island": "right"}, bodyAttrs = {};
  const original = {v:4, standard:{helmet:{map:{x:7,y:0,s:100}}}};
  const {H, written} = load3({stored:{hudLayout:original}, rootAttrs, bodyAttrs});
  const choose = side => { bodyAttrs["data-hud-edit-island"] = side; };
  const x = () => H.get("map", "helmet", "standard").x;
  choose("left");
  const initial = H.arrangeSnapshot("helmet", "standard");
  H.set("map", {x:11}, "helmet", "standard", true);
  choose("right");
  assert.equal(x(), 7, "an unset side inherits Shared");
  H.set("map", {x:18}, "helmet", "standard", true);
  choose("left");
  assert.equal(x(), 11, "switching does not discard the other draft");
  assert.equal(written.hudLayout, original, "preview and editing do not write preferences");
  H.endArrangeDraft(false, "helmet", "standard", initial);
  assert.equal(x(), 7);
  assert.equal(written.hudLayout, original);
  H.set("map", {x:11}, "helmet", "standard", true);
  choose("right");
  H.set("map", {x:18}, "helmet", "standard", true);
  choose("off");
  const shared = H.arrangeSnapshot("helmet", "standard");
  H.endArrangeDraft(true, "helmet", "standard", shared, true);
  assert.equal(written.hudLayout.standard.helmet.map.x, 7);
  assert.equal(written.hudLayout.byIsland.left.standard.helmet.map.x, 11);
  assert.equal(written.hudLayout.byIsland.right.standard.helmet.map.x, 18);
  delete bodyAttrs["data-hud-edit-island"];
  assert.equal(x(), 18);
  rootAttrs["data-hud-island"] = "left";
  assert.equal(x(), 11);
  rootAttrs["data-hud-island"] = "safe";
  assert.equal(x(), 7);
});

test("staged preset entries replace only their own placements in an inherited notch", () => {
  const helmet = { map: {x:7, y:0, s:101}, mirror: {x:18, y:0, s:100}, gaps: {x:3, y:0, s:100, edge:true} };
  const original = { v:4, standard:{helmet}, byIsland:{left:{standard:{helmet:{map:{x:15, y:0, s:100}}}}} };
  const bodyAttrs = {"data-hud-edit-island": "right"};
  const {H, written} = load3({stored:{hudLayout:original}, bodyAttrs});
  const read = id => H.get(id, "helmet", "standard");
  const before = H.arrangeSnapshot("helmet", "standard");
  assert.equal(before._inherit, 1);
  const patch = {gaps:{x:11, y:0, s:98}};
  assert.equal(H.stagePlacements(patch, "helmet", "standard"), true);
  assert.equal(H.stagePlacements(patch, "helmet", "standard"), false, "reapplying the same preset is a no-op");
  assert.equal(read("map").x, 7);
  assert.equal(read("mirror").x, 18);
  assert.equal(read("gaps").x, 11);
  assert.equal(!!read("gaps").edge, false, "the preset replaces Gaps' old edge choice");
  assert.equal(written.hudLayout, original, "the preset is a draft");
  H.restoreSnapshot("helmet", "standard", before);
  assert.equal(read("gaps").x, 3, "undo restores the original placement");
  assert.equal(H.arrangeSnapshot("helmet", "standard")._inherit, 1, "undo restores inheritance itself");
  H.stagePlacements(patch, "helmet", "standard");
  H.endArrangeDraft(true, "helmet", "standard", before);
  assert.equal(written.hudLayout.standard.helmet.gaps.x, 3);
  assert.equal(written.hudLayout.byIsland.left.standard.helmet.map.x, 15);
  assert.equal(written.hudLayout.byIsland.right.standard.helmet.gaps.x, 11);
});

test("queued style visibility preserves arrange ghosts and resumes after exit", () => {
  const microtasks = [], bodyAttrs = {};
  let applies = 0;
  const L = load3({ bodyAttrs, microtasks, hudElements: { apply() { applies++; } } });
  const flush = () => { while (microtasks.length) microtasks.shift()(); };
  flush(); const before = applies;
  L.H.set("map", { x: 3 }, "other");
  bodyAttrs["data-hud-arrange"] = "1";
  flush();
  assert.equal(applies, before, "entering arrange before the microtask keeps hidden ghosts visible");
  L.H.set("map", { x: 4 }, "other"); flush();
  assert.equal(applies, before, "dragging while arranging does not restore the hide list");
  L.H.set("map", { x: 5 }, "other");
  delete bodyAttrs["data-hud-arrange"]; flush();
  assert.equal(applies, before + 1, "normal visibility is restored after leaving arrange");
  L.H.apply(); flush();
  assert.equal(applies, before + 2, "ordinary profile changes still reapply visibility");
});

test("current schema keeps style and camera entries independent, including explicit defaults", () => {
  const { H } = load3();
  const raw = { v: 4, broadcast: { other: { map: { x: 1 } } },
    minimal: { cockpit: { tyre: H.SHIPPED.minimal.cockpit.tyre } } };
  const normalized = plain(H.migrate(raw));
  assert.deepEqual(normalized.broadcast.other, { map: { x: 1, y: 0, s: 100 } });
  assert.deepEqual(normalized.minimal.cockpit, { tyre: plain(H.SHIPPED.minimal.cockpit.tyre) });
  assert.deepEqual(normalized.standard, { cockpit: {}, helmet: {}, other: {} });
  assert.deepEqual(plain(H.migrate(null)), { standard: { cockpit: {}, helmet: {}, other: {} },
    minimal: { cockpit: {}, helmet: {}, other: {} }, broadcast: { cockpit: {}, helmet: {}, other: {} } });
});

test("layouts are keyed by style: a STANDARD tower move does not paint in BROADCAST", () => {
  const { H, written, els, cls } = load3({ stored: { hudLayout: { v: 4, standard: { cockpit: {}, other: { tower: { x: -30, y: 0, s: 100 } } } } } });
  assert.equal(H.profile(), "standard");
  assert.equal(els[".hud-top"].props["--hl-x"], "-30");
  cls.add("hud-prof-broadcast");
  H.setCam("chase");                       // js/ui/hud.js calls it on a style change too
  assert.equal(H.profile(), "broadcast");
  assert.equal("data-hl" in els[".hud-top"].attrs, false, "broadcast shows its own (shipped) tower");
  H.set("tower", { y: 5 }, "other");
  assert.deepEqual(plain(written.hudLayout), { v: 4,
    standard: { cockpit: {}, helmet: {}, other: { tower: { x: -30, y: 0, s: 100 } } },
    broadcast: { cockpit: {}, helmet: {}, other: { tower: { x: 0, y: 5, s: 100 } } } });
  assert.equal(H.get("tower", "other", "standard").x, -30);
  assert.equal(H.get("tower", "other", "minimal").x, 0);
  assert.equal(H.isShipped(undefined, "minimal"), true);
  assert.equal(H.isShipped(undefined, "all"), false);
  H.resetSet("other", "broadcast");
  H.resetSet("other", "standard");
  assert.equal(written.hudLayout, null);
});

test("profile: the live body class while racing, else the stored HUD STYLE", () => {
  const a = load3({ classes: ["hud-prof-minimal"], live: true, stored: { hudProfile: "broadcast" } });
  assert.equal(a.H.profile(), "minimal", "racing: what is drawn");
  const b = load3({ classes: ["hud-prof-minimal"], live: false, stored: { hudProfile: "broadcast" } });
  assert.equal(b.H.profile(), "broadcast", "menus: the setting (the classes are last race's)");
  const c = load3({ classes: [], live: false, stored: { hudProfile: "junk" } });
  assert.equal(c.H.profile(), "standard");
});

test("CamGroups: one onboard table, a wheel-only cockpit-layout table; hud.js and hud-layout read it", () => {
  const { CG, H } = load3();
  assert.deepEqual(Object.keys(CG.ONBOARD).sort(), ["cockpit", "helmet", "hood", "tcam"]);
  assert.deepEqual(Object.keys(CG.COCKPIT_LAYOUT), ["cockpit"]);
  assert.deepEqual(Object.keys(CG.HELMET_LAYOUT), ["helmet"]);
  for (const id in Object.assign({}, CG.COCKPIT_LAYOUT, CG.HELMET_LAYOUT)) assert.ok(CG.ONBOARD[id], id + ": a wheel camera is onboard");
  assert.deepEqual(["cockpit", "helmet", "hood", "chase"].map(CG.layoutSet), ["cockpit", "helmet", "other", "other"]);
  assert.deepEqual([...H.SETS], ["cockpit", "helmet", "other"]);
  for (const id of ["chase", "far", "heli", "tv", "rear"]) assert.equal(CG.isOnboard(id), false, id);
  assert.ok(Object.isFrozen(CG.ONBOARD) && Object.isFrozen(CG.COCKPIT_LAYOUT));
  assert.deepEqual(["cockpit", "helmet", "hood"].map(H.camSet), ["cockpit", "helmet", "other"]);
  const ms = fs.readFileSync(path.join(ROOT, "js/camera/mode-switch.js"), "utf8");
  const ids = [...ms.matchAll(/\{ id: "(\w+)"/g)].map((m) => m[1]);
  for (const id in CG.ONBOARD) assert.ok(ids.includes(id), id + " is a CAM_MODES id");
  const hud = fs.readFileSync(path.join(ROOT, "js/ui/hud.js"), "utf8");
  assert.match(hud, /const ONBOARD_IDS = typeof CamGroups !== "undefined" \? CamGroups\.ONBOARD/);
  assert.doesNotMatch(SRC.slice(CAMG.length), /visor: 1/, "hud-layout keeps no camera table of its own");
  const man = fs.readFileSync(path.join(ROOT, "tools/manifest.cjs"), "utf8");
  assert.ok(man.indexOf('"js/camera/cam-groups.js"') < man.indexOf('"js/ui/hud-layout.js"'), "loads before hud-layout");
});

test("hiddenReason: classes name the reason; the live element has the last word", () => {
  const h = (o) => load3(o).H;
  assert.equal(h({ classes: ["hud-prof-minimal"], live: false }).hiddenReason("ot").reason, "MINIMAL style");
  assert.equal(h({ classes: ["hud-prof-minimal"], live: false }).hiddenReason("ot").soft, false);
  assert.equal(h({ classes: ["hud-met-compact"], live: false }).hiddenReason("tyre").reason, "LAYOUT is COMPACT");
  assert.equal(h({ classes: ["hud-met-driver"], live: false }).hiddenReason("sectors").reason, "LAYOUT is DRIVER");
  assert.equal(h({ classes: ["hud-bcam"], live: false }).hiddenReason("gearbox").reason, "TV camera");
  assert.equal(h({ classes: ["hud-bcam", "hud-prof-broadcast"], live: false }).hiddenReason("sectors"), null, "broadcast style keeps sectors on TV cams");
  assert.match(h({ classes: ["hud-bcam", "hud-prof-broadcast"], live: false }).hiddenReason("tyre").reason, /BROADCAST/);
  assert.match(h({ classes: ["hud-hide-map"], live: false }).hiddenReason("map").reason, /MAP is off/);
  assert.match(h({ classes: ["hud-hide-gaps"], live: false }).hiddenReason("gaps").reason, /GAPS is off/);
  assert.match(h({ hide: "pos energy", live: false, classes: ["desktop"] }).hiddenReason("energy").reason, /HUD element list/);
  assert.match(h({ hide: "speed", live: false, classes: ["desktop"] }).hiddenReason("speed").reason, /HUD element list/,
    "SPEED off in the element list greys MOVE & SIZE (TOGGLE.speed)");
  assert.match(h({ classes: ["cockpit-cam", "desktop"], live: false }).hiddenReason("gearbox").reason, /wheel/);
  assert.match(h({ classes: ["cockpit-cam", "desktop"], live: false }).hiddenReason("speed").reason, /wheel/,
    "cockpit-cam hard-hides SPEED with GEAR (no data-hl-user escape)");
  assert.match(h({ classes: ["hud-prof-broadcast", "hud-bcam"], live: false }).hiddenReason("speed").reason, /BROADCAST/,
    "BROADCAST+TV hides .hud-bottom including SPEED");
  assert.equal(h({ classes: ["hud-bcam"], live: false }).hiddenReason("speed"), null,
    "plain TV cams keep plated SPEED (css/hud.css)");
  // The touch-cockpit row follows the cockpit LAYOUT set (setCam), not the wheel LCD.
  const hc = (o) => { const x = h(o); x.setCam("cockpit"); return x; };
  const touch = hc({ classes: ["cockpit-cam"], live: false }).hiddenReason("ot");
  assert.equal(touch.soft, true, "a touch cockpit chip shows once placed: sliders stay");
  const tyT = hc({ classes: ["cockpit-cam"], live: false }).hiddenReason("tyre");
  assert.equal(tyT.soft, true, "TYRES too: hidden on a touch cockpit until placed");
  assert.match(tyT.reason, /touch cockpit/);
  assert.equal(hc({ classes: ["cockpit-cam", "desktop"], live: false }).hiddenReason("tyre"), null, "a desktop cockpit shows TYRES beside the wheel");
  assert.equal(hc({ classes: ["cockpit-cam", "desktop"], live: false }).hiddenReason("ot"), null);
  assert.equal(h({ classes: ["desktop"], live: false }).hiddenReason("tower"), null);
  assert.equal(h({ live: false }).hiddenReason("flag").soft, true, "event chips are edited blind, not locked");
  // TOUCH: RELATIVE sits under the minimap, INPUTS under the sector box.
  // STRATEGY keeps its --hud-left-h home and steps right while RELATIVE is on.
  assert.equal(h({ live: false }).hiddenReason("strat"), null, "touch STRATEGY shows at its touch home");
  assert.equal(h({ live: false }).hiddenReason("rel"), null, "touch RELATIVE has a home under the map");
  assert.equal(h({ live: false }).hiddenReason("inputs"), null, "touch INPUTS has a home under the sectors");
  const css = fs.readFileSync(path.join(ROOT, "css/hud.css"), "utf8");
  assert.doesNotMatch(css, /body:not\(\.desktop\) :is\(#hud-rel, #hud-inputs\):not\(\[data-hl-user\]\) \{ display: none; \}/);
  // Bounded to ONE rule (css-rules.mjs): a lazy `[\s\S]*?` after the selector ran past
  // the rule's `}` and was satisfied by a later rule's declaration.
  const rules = cssRules(css);
  assert.equal(decl(rules, "body:not(.desktop) #hud-strat", "top"), "calc(var(--hud-left-h, 152px) + 8px)",
    "touch STRATEGY sits under fitHud's measured left column (--hud-left-h), not a bare 152px");
  assert.equal(decl(rules, "body:not(.desktop) #hud-rel:not([data-hl-user])", "top"), "calc(var(--hud-left-h, 152px) + 8px)",
    "touch RELATIVE uses the same measured left column");
  assert.match(css, /:root\[data-limits-left\] #hud-strat/,
    "STRATEGY clears the left-mode TRACK LIMITS chip");
  assert.match(css, /@supports \(anchor-name: --a\)[\s\S]*#dock-left \{ anchor-name: --apex-dock-left; \}[\s\S]*#hud-tyre \{[^}]*position-anchor: --apex-dock-left;[^}]*bottom: calc\(anchor\(top\)/,
    "touch TYRES sits on top of the left dock");
  assert.equal(decl(rules, "body:not(.desktop) #hud-sectors", "right"), "calc(10px + var(--sar) / var(--hud-z) + var(--dock-r-w, 0px))",
    "phone sectors (tilt/touch/buttons) take the same --dock-r-w clearance as limits/damage");
  assert.match(css, /body:not\(\.desktop\):not\(\.hud-radio-top\):not\(\[data-radio-corner\]\):not\(\.hud-mirror-side\) #announce \{[\s\S]*?left: calc\(var\(--announce-lane-x, 50% \* var\(--hud-z\)\) \/ var\(--hud-z\)\)/,
    "touch #announce sits in the published dock lane (centred when none is published), not at 10px+sal over TILT's left dock");
  assert.match(css, /@media \(orientation: portrait\) and \(max-width: 500px\) \{[\s\S]*?body:not\(\.desktop\):not\(\.hud-radio-top\):not\(\[data-radio-corner\]\):not\(\.hud-mirror-side\) #announce \{[\s\S]*?left: calc\(var\(--announce-lane-x, max\(34vw, var\(--sal\) \+ var\(--hud-map-x\) \* var\(--hud-z-top, var\(--hud-scale\)\)\)\) \/ var\(--hud-z\)\)/,
    "portrait unpublished-lane fallback pins left past the map column so HUD 150% on 390 clears #minimap");
  assert.doesNotMatch(css, /body:not\(\.desktop\):not\(\.hud-radio-top\):not\(\.hud-prof-broadcast\)[^{]*#announce \{[\s\S]*?left: calc\(10px \+ var\(--sal\)/,
    "the under-map announce park is gone — it sat on BRAKE / BOOST / SHIFT");
  assert.doesNotMatch(css,
    /body:not\(\.desktop\) #hud-sectors \{[^}]*position-anchor: --apex-dock-right/,
    "phone sectors clear BOOST via measured --dock-r-w only (#1191 anchor max overshot into #announce)");
  // OVERTAKE / CORNER MODE: cockpit --hl-x must not shove the chips under the
  // right dock when taps/shifts are lit (hud-survey aero×shift-up + Bryce OT/BOOST).
  // The :has() argument is scoped to the shell's child chain (#3108, css-has-scope.test.mjs): same match.
  assert.match(css, /body:has\(> :where\(#hud\) > :where\(#hud-dock\) > \.dock \.touchbtn:not\(\[hidden\]\)\) :is\(#hud-ot, #hud-aero\)\[data-hl\]:not\(\[data-hl-v4\]\)\s*\{[^}]*translate:\s*0\s+calc\(var\(--hl-y/,
    "lit docks adjust shipped OVERTAKE / CORNER MODE while preserving explicitly placed chips");
  // The four opt-in readouts hide on the same classes css/hud.css uses for them.
  for (const id of ["damage", "rel", "strat", "inputs"]) {
    assert.match(h({ hide: id, live: false, classes: ["desktop"] }).hiddenReason(id).reason, /HUD element list/, id + " off");
    assert.equal(h({ classes: ["hud-prof-minimal", "desktop"], live: false }).hiddenReason(id).reason, "MINIMAL style", id);
    assert.equal(h({ classes: ["hud-bcam", "desktop"], live: false }).hiddenReason(id).reason, "TV camera", id);
    assert.equal(h({ classes: ["bc-on", "desktop"], live: false }).hiddenReason(id).soft, false, id + " in a broadcast replay");
    assert.equal(h({ classes: ["desktop"], live: false }).hiddenReason(id), null, id + " shown on desktop");
  }
  // Data Hub WATCH / HIGHLIGHTS: the driving HUD stays off. Pause, the
  // timing tower and the PiP stay; the radio card does not.
  const replayOff = ["tower", "map", "gaps", "sectors", "limits", "flag", "mirror", "announce", "gearbox", "speed", "energy", "tyre", "ot", "aero", "bb", "damage", "rel", "strat", "inputs"];
  for (const id of replayOff) {
    for (const cls of ["bc-on", "watch-controls-on"]) {
      const why = h({ classes: [cls, "desktop"], live: false }).hiddenReason(id);
      assert.equal(why && why.soft, false, id + " stays off under " + cls);
      assert.match(why.reason, /driving HUD/, id + " under " + cls);
    }
  }
  assert.equal(h({ classes: ["desktop"], live: false }).hiddenReason("announce").soft, true, "a race still shows messages");
  const spectator = "body:is(.bc-on, .watch-controls-on, [data-spectator])";
  const displayFor = (selector) => rules.find(r => r.selector.includes(selector))?.decls.get("display");
  assert.equal(displayFor(spectator + " #hud > :not(#bc-tower, #bc-pip)"), "none !important",
    "spectating hides every driving cluster, including the dock, while leaving the tower and PiP");
  assert.equal(displayFor(spectator + " :is(.touchbtn, #announce, #lights)"), "none !important",
    "spectating also hides driving chrome outside the HUD");
  assert.equal(displayFor('body:is(.watch-controls-on, [data-spectator="watch"]) :is(#campicker, #btn-cam)'), "none !important",
    "the WATCH transport owns its camera controls");
  // Live: a drawn element is never marked, whatever the classes say.
  const L = load3({ classes: ["hud-prof-minimal"], live: true });
  const ot = L.els["#hud-ot"] || (L.els["#hud-ot"] = fakeEl());
  ot.getBoundingClientRect = () => ({ width: 80, height: 20 });
  assert.equal(L.H.hiddenReason("ot"), null);
  ot.getBoundingClientRect = () => ({ width: 0, height: 0 });
  assert.equal(L.H.hiddenReason("ot").reason, "MINIMAL style");
  // TYRE WEAR off = the HUD set #hud-tyre[hidden], only trusted while racing.
  const T = load3({ classes: ["desktop"], live: true });
  const ty = T.els["#hud-tyre"] || (T.els["#hud-tyre"] = fakeEl());
  ty.hidden = true;
  assert.match(T.H.hiddenReason("tyre").reason, /TYRE WEAR/);
  const top = T.els[".hud-top"] || (T.els[".hud-top"] = fakeEl());
  top.hidden = true;
  assert.deepEqual(plain(T.H.hiddenReason("tower")), { reason: "hidden right now", soft: true });
});

test("MIRROR: off is hard; soft-hidden until placed; placing turns MIRROR on", () => {
  // DISPLAY › HUD › MIRROR off greys MOVE & SIZE (hard), like the element list.
  const off = load3({ classes: ["desktop"], live: true, stored: { hudMirror: "off" }, mirror: { mode: "off" } });
  const mirOff = off.els["#hud-mirror"] || (off.els["#hud-mirror"] = fakeEl());
  mirOff.hidden = true;
  const rOff = off.H.hiddenReason("mirror");
  assert.ok(rOff && !rOff.soft && /MIRROR is off/.test(rOff.reason), "off is hard: " + JSON.stringify(rOff));

  // AUTO / not drawn: soft note, sliders stay — a place cures it.
  const soft = load3({ classes: ["desktop"], live: true, stored: { hudMirror: "auto" }, mirror: { mode: "auto" } });
  const mir = soft.els["#hud-mirror"] || (soft.els["#hud-mirror"] = fakeEl());
  mir.hidden = true;
  const rSoft = soft.H.hiddenReason("mirror");
  assert.ok(rSoft && rSoft.soft && /not needed/.test(rSoft.reason), "soft until placed: " + JSON.stringify(rSoft));
  // #15273: placing it cannot show it in the two views that already look back, so the note must say so.
  assert.equal(rSoft.reason, "MIRROR is not needed now — move it to show it (never in REAR CAM or REVERSE)");

  // Placing (non-shipped offset → data-hl-user) flips MirrorPass to ON and clears hidden.
  soft.H.set("mirror", { x: 5 }, "other");
  assert.equal(soft.written.hudMirror, "on", "place sets HUD › MIRROR to ON");
  assert.equal(mir.hidden, false, "place clears #hud-mirror[hidden]");
  assert.ok(clsHas(soft, "hud-mirror-on"), "place paints hud-mirror-on for peek/fit");
  assert.equal(soft.H.hiddenReason("mirror"), null, "placed mirror is no longer soft-hidden");

  // Session collapse: place clicks the chip then forces ON.
  const col = load3({ classes: ["desktop"], live: true, stored: { hudMirror: "on" }, mirror: { mode: "on", collapsed: true } });
  const mirC = col.els["#hud-mirror"] || (col.els["#hud-mirror"] = fakeEl());
  mirC.hidden = true;
  assert.ok(col.H.hiddenReason("mirror").soft, "collapsed mirror is soft");
  col.H.set("mirror", { y: -3 }, "other");
  assert.equal(col.byId["hud-mirror-chip"].hidden, true, "place clears the collapse chip");
  assert.equal(mirC.hidden, false);
});

function clsHas(L, c) { return L.cls.has(c); }

test("empty #hud-sectors plate collapses — no junk gap before buildSecRows", () => {
  assert.match(CSS, /#hud-sectors:empty\s*\{\s*display:\s*none/,
    "empty sector plate hides fully (padding must not reserve a gap)");
});

test("edited TRACK LIMITS retains its origin when the automatic anchor changes", () => {
  const L = load3({ stored: { hudLayout: { v: 4, standard: { other: { limits: { x: 0, y: 0, s: 150 } } } } } });
  assert.equal(L.els["#hud-limits"].props["--hl-o"], "top right");
  assert.equal(L.H.originOf("limits"), "top right");
  L.rootAttrs["data-limits-left"] = "1";
  assert.equal(L.H.originOf("limits"), "top right");
  L.H.apply();
  assert.equal(L.els["#hud-limits"].props["--hl-o"], "top right");
  assert.equal(L.H.originOf("sectors"), "top right");
  const automatic = load3();
  automatic.rootAttrs["data-limits-left"] = "1";
  assert.equal(automatic.H.originOf("limits"), "top left", "untouched chip follows its live anchor");
});

test("apply() asks GameHud to re-fit at once (typeof-guarded)", () => {
  let n = 0;
  const L = load3({ gameHud: { invalidateFit: () => { n++; } } });
  const before = n;
  L.H.set("map", { x: 3 }, "other");
  assert.ok(n > before, "a move invalidates the fit");
  assert.doesNotThrow(() => load3({ gameHud: {} }).H.set("map", { x: 3 }, "other"));
});

// HELMET — the visor HUD (reported 2026-10-05 from a phone: "the HUD isn't
// really showing with helmet camera"). Its own set: no cockpit-cam, so gear and
// speed paint; a desktop stacks them left of the wheel over the cockpit strip;
// a touch screen takes its touch strip (ENERGY above the wheel, TYRES in the left
// corner) and leaves gear / OT / AERO / BB to the LCD glyph and the buttons.
test("HELMET ships its own layout: the cockpit strip plus GEAR and SPEED on a desktop, a touch strip of its own on a phone", () => {
  const D = load3({ classes: ["desktop"], live: false });
  for (const id of ["energy", "tyre", "ot", "aero", "bb"]) assert.deepEqual(plain(D.H.get(id, "helmet")), plain(D.H.get(id, "cockpit")), id + ": the cockpit strip");
  assert.ok(D.H.get("gearbox", "helmet").x <= -25 && D.H.get("gearbox", "helmet").y < 0, "GEAR left of the wheel and up");
  assert.ok(D.H.get("speed", "helmet").x <= -25 && D.H.get("speed", "helmet").y < D.H.get("gearbox", "helmet").y, "SPEED above GEAR");
  assert.deepEqual(plain(D.H.get("gearbox", "cockpit")), { x: 0, y: 0, s: 100 }, "the cockpit still leaves gear to the LCD");
  D.H.setCam("helmet");
  assert.equal(D.els["#hud-gearbox"].props["--hl-x"], String(D.H.SHIPPED.standard.helmet.gearbox.x));
  // A touch phone, in a style without the fixed STANDARD seed (which places every piece itself).
  const T = load3({ classes: [], live: false, phone: true }), get = id => plain(T.H.get(id, "helmet", "minimal"));
  const touchEnergy = get("energy");
  assert.notDeepEqual(touchEnergy, plain(D.H.get("energy", "helmet")), "touch takes its own helmet strip");
  assert.ok(touchEnergy.y >= -10 && touchEnergy.y <= -2, "ENERGY stays in the bottom strip beside TYRES, not mid-visor over the wheel");
  assert.ok(get("tyre").x === 0 && get("tyre").y < 0, "TYRES stays in the left corner, lifted off the steer buttons");
  assert.deepEqual(get("gearbox"), { x: 0, y: 0, s: 100 }, "GEAR takes the LCD's place: the row's own centre");
  assert.ok(get("speed").x > 0 && get("speed").y < 0,
    "SPEED sits right of GEAR and lifted above ENERGY (844x390 survey: y 0 overlapped ENERGY, x 17 the AERO button)");
  for (const id of ["ot", "aero", "bb"]) assert.deepEqual(get(id), { x: 0, y: 0, s: 100 }, id + ": shipped on touch");
  assert.deepEqual(plain(T.H.get("energy", "cockpit")), plain(D.H.get("energy", "cockpit")), "the cockpit strip is the same on both");
  assert.equal(T.H.isShipped("helmet", "minimal"), true);
  T.H.set("energy", { y: -40 }, "helmet", "minimal");
  assert.equal(T.H.isShipped("helmet", "minimal"), false);
  T.H.set("energy", touchEnergy, "helmet", "minimal");
  assert.deepEqual(plain(T.written.hudLayout.minimal.helmet.energy), touchEnergy,
    "writing the touch default retains explicit placement ownership");
  T.H.resetEl("energy", "helmet", "minimal");
  assert.equal(T.H.isShipped("helmet", "minimal"), true, "explicit reset restores automatic placement");
  // A tablet (#16040): the phone's screen shares put ENERGY on the rev bar and SPEED off its plate.
  const I = load3({ classes: [], live: false, phone: false });
  for (const id of ["energy", "tyre", "gearbox", "speed", "ot", "aero", "bb"]) for (const style of ["standard", "minimal", "broadcast"])
    assert.deepEqual(plain(I.H.get(id, "helmet", style)), { x: 0, y: 0, s: 100 }, id + ": a tablet keeps the strip's own place");
});

/** The visor modules HudLayout reads, as globals of the layout's context. */
const visorGlobals = (visor = "clear", shape = "standard") => ({ CockpitOpts: { visor: () => visor, visorShape: () => shape },
  VisorPort: vm.runInNewContext(read("js/fx/visor-optics-port.js") + "; VisorPort", {}, { filename: absSrc("js/fx/visor-optics-port.js") }) });
test("HELMET publishes where the visor opening starts, so its mirror sits inside it (#16040)", () => {
  const top = (cam, viewport, visor, shape) => {
    const root = { ...fakeEl(), clientWidth: viewport.innerWidth, clientHeight: viewport.innerHeight };
    const { H } = load({}, { ctx: { window: viewport, ...visorGlobals(visor, shape) }, doc: { documentElement: root } });
    H.setCam(cam); H.fit();
    return parseFloat(root.props["--visor-top"] || 0);
  };
  const desk = { innerWidth: 1280, innerHeight: 720 };
  assert.ok(top("helmet", desk) > 86 && top("helmet", desk) < 110, "just under the desktop brow at y 86: " + top("helmet", desk));
  assert.ok(top("helmet", desk, "clear", "slit") > top("helmet", desk) + 20, "a slit opening starts lower");
  assert.equal(top("helmet", desk, "off"), 0, "no visor, no frame to clear");
  assert.equal(top("chase", desk), 0);
  // The visor, its opening or the window can change while HELMET stays on.
  const root = { ...fakeEl(), clientWidth: 1280, clientHeight: 720 }, globals = visorGlobals("off");
  const live = load({}, { ctx: { window: { ...desk }, ...globals }, doc: { documentElement: root } });
  const now = () => parseFloat(root.props["--visor-top"] || 0);
  live.H.setCam("helmet");
  assert.equal(now(), 0);
  globals.CockpitOpts.visor = () => "clear"; live.H.setCam("helmet");
  assert.equal(now(), top("helmet", desk), "visor switched on");
  globals.CockpitOpts.visorShape = () => "slit"; live.H.setCam("helmet");
  assert.equal(now(), top("helmet", desk, "clear", "slit"), "another opening");
  globals.CockpitOpts.visor = () => "off"; live.H.setCam("helmet");
  assert.equal(now(), 0, "and off again");
  const rules = cssRules(CSS);
  for (const sel of ["#hud-mirror", "body.hud-prof-broadcast #hud-mirror"]) assert.equal(decl(rules, sel, "top").split(", calc(").pop(), "var(--visor-top, 0px) / var(--hud-z)))", sel);
  const upright = rules.find(r => r.context.some(c => c.includes("orientation: portrait")) && r.decls.get("--mir-paint-b") === "0px");
  assert.deepEqual(upright.selector.split(":is(")[1].slice(0, -1).split(", "), ["#announce", "#hud-flag", ".hud-gaps"], "these stay above the opening upright");
  const inPortrait = (sel) => rules.filter(r => r.context.some(c => c.includes("orientation: portrait")) && r.selector.includes("#hud-retry") && r.selector.includes(sel));
  assert.equal(inPortrait("helmet")[0]?.decls.get("--mir-paint-b"), "0px", "RETRY stays above the opening too (#16327)");
  assert.equal(inPortrait("#announce")[0]?.decls.get("--retry-cam"), "calc(16px + 2 * var(--tap-hud) + var(--sat))", "and below the camera pill stacked under PAUSE");
});

test("portrait HELMET moves a placed mirror off the timing row and inside the visor (#16040)", () => {
  const viewport = { innerWidth: 393, innerHeight: 852 }, elements = {};
  const make = (selector, left, top, width, height) => {
    const el = elements[selector] = fakeEl();
    el.getBoundingClientRect = () => {
      const x = left + parseFloat(el.props["--hud-clear-x"] || 0) + parseFloat(el.props["--hud-portrait-x"] || 0);
      const y = top + parseFloat(el.props["--hud-clear-y"] || 0) + parseFloat(el.props["--hud-portrait-y"] || 0);
      return { left: x, top: y, right: x + width, bottom: y + height, width, height };
    };
    return el;
  };
  // The upright phone picture in #16013 row 5.
  make(".hud-top", 89, 63, 215, 34);
  const mirror = make("#hud-mirror", 126, 84, 141, 40);
  const before = { v: 4, standard: { helmet: { mirror: { x: 0, y: 0, s: 100 } } } };
  const { H, written } = load({ hudLayout: before }, { ctx: { window: viewport, ...visorGlobals() }, doc: {
    readyState: "loading", documentElement: { ...fakeEl(), clientWidth: 393, clientHeight: 852 }, body: { ...fakeEl(), classList: { contains: () => false } },
    getElementById: id => elements["#" + id] || null, querySelector: q => elements[q] || null, querySelectorAll: () => [],
  } });
  H.setCam("helmet");
  const r = mirror.getBoundingClientRect();
  assert.ok(r.top >= 324 && r.bottom < 562, "inside the opening (y 324-562): " + JSON.stringify(r));
  H.keepUser(); H.clearReadouts();
  assert.deepEqual(mirror.getBoundingClientRect(), r, "a repeat fit does not move it on");
  assert.deepEqual(written.hudLayout, before, "nothing is saved");
});

test("touch HELMET hides only what the LCD glyph and the buttons carry; ENERGY and TYRES show (CSS and hiddenReason agree)", () => {
  const T = load3({ classes: [], live: false });
  T.H.setCam("helmet");
  for (const id of ["ot", "aero", "bb"]) {
    const r = T.H.hiddenReason(id);
    assert.ok(r && /touch helmet/.test(r.reason) && r.soft, id + ": " + JSON.stringify(r));
  }
  for (const id of ["energy", "tyre", "speed", "gearbox"]) assert.equal(T.H.hiddenReason(id), null, id + " shows in a touch helmet");
  // The GEAR pill covers the wheel LCD's speed digits (UI-HUNT-2-HUD), so a touch
  // helmet keeps the floating SPEED whatever the wheel: no CSS hide, no soft reason.
  assert.doesNotMatch(TD, /data-helmet-cam[^{]*#hud-speed[^{]*\{\s*display:\s*none/);
  const lcd = load3({ classes: [], live: false, bodyAttrs: { "data-helmet-cam": "" } });
  lcd.H.setCam("helmet");
  assert.equal(lcd.H.hiddenReason("speed"), null, "touch helmet keeps SPEED beside the GEAR pill");
  assert.equal(lcd.H.hiddenReason("gearbox"), null, "GEAR stays on the visor pill");
  const placed = load3({ classes: [], live: false, bodyAttrs: { "data-helmet-cam": "", "data-wheel-lcd": "" },
    stored: { hudLayout: { v: 4, standard: { helmet: { speed: { x: 5, y: 0, s: 100 } } } } } });
  placed.H.setCam("helmet");
  assert.equal(placed.H.hiddenReason("speed"), null, "a placed SPEED (data-hl-user) shows beside the LCD");
  const rule = TD.match(/body\[data-hl-set="helmet"\]:not\(\.desktop\) :is\(([^)]*)\):not\(\[data-hl-user\]\)\s*\{\s*display:\s*none/);
  assert.ok(rule, "the touch-helmet hide rule exists");
  // GEAR sits on the wheel LCD — plate-strong so SPD/G on the mesh does not ghost through.
  assert.match(CSS, /body\[data-hl-set="helmet"\] #hud-gearbox[\s\S]*?background:\s*var\(--plate-strong\)/,
    "helmet GEAR pill masks the LCD underneath");
  assert.deepEqual(rule[1].split(",").map((x) => x.trim()).sort(), ["#hud-aero", "#hud-bb", "#hud-ot"]);
  const D = load3({ classes: ["desktop"], live: false });
  D.H.setCam("helmet");
  for (const id of ["gearbox", "speed", "energy", "tyre", "ot", "aero", "bb"]) assert.equal(D.H.hiddenReason(id), null, id + " shows on a desktop helmet");
  assert.ok(D.H.ELEMENTS.some((e) => e[0] === "speed" && e[2] === "#hud-speed"), "SPEED is a MOVE & SIZE piece of its own");
  // No cockpit-cam in HELMET: mode-switch.js keys the LCD hide on COCKPIT alone.
  const ms = fs.readFileSync(path.join(ROOT, "js/camera/mode-switch.js"), "utf8");
  assert.match(ms, /"cockpit-cam", camId === "cockpit"\s*&& \(typeof CockpitOpts === "undefined" \|\| CockpitOpts\.wheelHasScreen\(\)\)\);/);
  assert.match(ms, /toggleAttribute\("data-helmet-cam", camId === "helmet"\)/, "the visor frame stays");
});

test("every edited widget retains geometry through clearance and high-scale packing", () => {
  const W = 844, H = 390, elements = {}, body = fakeEl(), root = fakeEl();
  body.classList = { contains: () => false };
  body.toggleAttribute = (k, on) => on ? body.setAttribute(k, "") : body.removeAttribute(k);
  const control = { hidden: false, classList: { contains: () => false },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: W, bottom: H, width: W, height: H }) };
  const saved = { v: 4, standard: { other: {} } };
  const ctx = { window: { innerWidth: W, innerHeight: H },
    getComputedStyle: () => ({ display: "block", visibility: "visible", getPropertyValue: k => k === "--hud-scale" ? "2" : "" }),
    document: { readyState: "loading", documentElement: root, body, addEventListener() {}, getElementById: () => null,
      querySelector: sel => elements[sel] || null,
      querySelectorAll: sel => sel === "[data-hl-pack]"
        ? Object.values(elements).filter(el => el.hasAttribute("data-hl-pack")) : [control] },
    GameStore: { store: { get: (k, d) => k === "hudLayout" ? saved : k === "hudScale" ? 200 : d,
      set() { throw new Error("automatic passes must not persist"); } } } };
  loadDom(ctx);
  vm.createContext(ctx); loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;", ctx);
  for (const [i, [id, , sel]] of Array.from(ctx.HudLayout.ELEMENTS).entries()) {
    const el = fakeEl(); el.id = sel.replace(/^#/, "");
    el.style.getPropertyValue = k => el.props[k] || "";
    el.getBoundingClientRect = () => {
      const left = Number(el.props["--hl-x"] || 0) * W / 100;
      const top = Number(el.props["--hl-y"] || 0) * H / 100;
      const width = 100 * Number(el.props["--hl-s"] || 1), height = 40 * Number(el.props["--hl-s"] || 1);
      return { left, top, right: left + width, bottom: top + height, width, height };
    };
    elements[sel] = el;
    // Cover intentional overlap, both offscreen axes, and size-only ownership.
    saved.standard.other[id] = { x: i % 2 ? 150 : 0, y: i % 2 ? -150 : 0, s: i ? 300 : 100 };
    for (const a of ["data-hl-pack", "data-col-compact", "data-col-drop", "data-lane-collapsed"]) el.setAttribute(a, "");
    for (const p of ["translate", "margin-left", "margin-top", "--hud-clear-x", "--hud-clear-y", "max-width", "max-height"]) el.style.setProperty(p, "24px");
  }
  ctx.HudLayout.apply();
  const before = Object.fromEntries(Object.entries(elements).map(([sel, el]) => [sel, el.getBoundingClientRect()]));
  const storedBefore = JSON.stringify(saved);
  for (let pass = 0; pass < 3; pass++) { ctx.HudLayout.fit(); ctx.HudLayout.clearReadouts(); }
  for (const [id, , sel] of ctx.HudLayout.ELEMENTS) {
    const el = elements[sel], wanted = saved.standard.other[id];
    assert.equal(el.props["--hl-x"], String(wanted.x), id);
    assert.equal(el.props["--hl-y"], String(wanted.y), id);
    assert.equal(el.props["--hl-s"], String(wanted.s / 100), id);
    assert.deepEqual(el.getBoundingClientRect(), before[sel], id + " stays where the player put it");
    for (const a of ["data-hl-pack", "data-col-compact", "data-col-drop", "data-lane-collapsed"]) assert.equal(el.hasAttribute(a), false, id + " " + a);
    for (const p of ["translate", "margin-left", "margin-top", "max-width", "max-height"]) assert.equal(el.props[p], undefined, id + " " + p);
    // #5678: the one race-time correction is keepUser's, only the edge clamp here (the control covers the
    // whole screen, so no clear spot exists), and only for a piece the saved spot puts off screen.
    const b = before[sel], cx = el.props["--hud-clear-x"], cy = el.props["--hud-clear-y"];
    if (!el.hasAttribute("data-hl-keep")) { assert.equal(cx, undefined, id + " --hud-clear-x"); assert.equal(cy, undefined, id + " --hud-clear-y"); continue; }
    const wantX = b.right - b.left > W ? -b.left : b.left < 0 ? -b.left : b.right > W ? W - b.right : 0;
    const wantY = b.bottom - b.top > H ? -b.top : b.top < 0 ? -b.top : b.bottom > H ? H - b.bottom : 0;
    assert.deepEqual([parseFloat(cx), parseFloat(cy)], [+wantX.toFixed(1), +wantY.toFixed(1)], id + " edge clamp only");
  }
  assert.equal(JSON.stringify(saved), storedBefore);
});

test("measured clearance protects instruments and controls without changing saved layouts", () => {
  const W = 844, H = 390, elements = {};
  const make = (id, x, y, w, h) => {
    const p = {}, attrs = {};
    const e = { id: id.slice(1), style: { setProperty(k, v) { p[k] = v; }, removeProperty(k) { delete p[k]; }, getPropertyValue(k) { return p[k] || ""; } },
      setAttribute(k,v) { attrs[k] = v; }, removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
      getBoundingClientRect() {
        const left = x + parseFloat(p["--hl-x"] || 0) * W / 100 + parseFloat(p["--hud-clear-x"] || 0);
        const top = y + parseFloat(p["--hl-y"] || 0) * H / 100 + parseFloat(p["--hud-clear-y"] || 0);
        return { left, top, right: left + w, bottom: top + h, width: w, height: h };
      } };
    elements[id] = e; return e;
  };
  const gear = make("#hud-gearbox", 250, 210, 140, 100), speed = make("#hud-speed", 400, 210, 120, 40);
  const tyre = make("#hud-tyre", 58, 170, 180, 90), damage = make("#hud-damage", 465, 215, 125, 48);
  const rel = make("#hud-rel", 58, 150, 150, 60), strat = make("#hud-strat", 180, 160, 100, 60);
  const cam = make("#btn-cam", 735, 80, 75, 44), radio = make("#announce", 585, 31, 175, 74);
  const limits = make("#hud-limits", 590, 202, 125, 24);
  const ot = make("#hud-ot", 250, 330, 140, 30), aero = make("#hud-aero", 400, 330, 140, 30);
  const steer = [make("#steer-left", 59, 159.8, 176.4, 176.4), make("#steer-right", 248.5, 159.8, 176.4, 176.4)];
  const shift = make("#shift-up", 650, 200, 64, 64);
  const stored = { v: 4, standard: { other: { rel: { x: 1, y: 0, s: 100 } } } };
  const before = JSON.stringify(stored);
  let placedRadio = false;
  const ctx = { console, window: { innerWidth: W, innerHeight: H },
    document: { readyState: "loading", addEventListener() {}, getElementById: () => null,
      body: { classList: { contains: () => false }, setAttribute() {}, hasAttribute: (k) => k === "data-radio-placed" && placedRadio },
      querySelector: (sel) => elements[sel] || null,
      querySelectorAll: (sel) => {
        if (sel.includes("#pausebtn")) {
          assert.match(sel, /#hud-ot/); assert.match(sel, /#hud-aero/); assert.match(sel, /#hud-bb/);
          return [gear, tyre, cam, ot, aero, ...(sel.split(", ").includes(".steerbtn") ? steer : []), ...(sel.split(", ").includes(".shiftbtn") ? [shift] : [])];
        }
        return [gear, speed, cam];
      } },
    GameStore: { store: { get: (k,d) => k === "hudLayout" ? stored : d, set() {} } } };
  loadDom(ctx);
  vm.createContext(ctx); loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;", ctx);
  const overlap = (a,b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  assert.ok(rel.hasAttribute("data-hl-user"), "saved Relative offset owns its placement");
  const manualRelative = rel.getBoundingClientRect();
  ctx.HudLayout.clearReadouts();
  const readouts = [limits, radio, damage, strat];
  const protectedBoxes = [gear, speed, tyre, cam, ot, aero, rel, ...steer, shift].map((e) => e.getBoundingClientRect());
  for (const el of readouts) {
    const r = el.getBoundingClientRect();
    assert.ok(protectedBoxes.every((b) => !overlap(r,b)), el.id + " clears controls and instruments");
    assert.ok(r.left >= 4 && r.top >= 4 && r.right <= W-4 && r.bottom <= H-4, el.id + " stays on screen");
    protectedBoxes.push(r);
  }
  const first = readouts.map((e) => e.getBoundingClientRect());
  ctx.HudLayout.clearReadouts();
  assert.deepEqual(readouts.map((e) => e.getBoundingClientRect()), first, "repeat fit is stable");
  assert.deepEqual(rel.getBoundingClientRect(), manualRelative, "manual Relative may overlap instruments without being moved");
  assert.equal(JSON.stringify(stored), before, "saved user offset remains intact");
  placedRadio = true;
  radio.style.setProperty("--hud-clear-x", "-240px");
  radio.style.setProperty("--hud-clear-y", "80px");
  limits.style.setProperty("--hl-y", String(-170 / H * 100));
  ctx.HudLayout.clearReadouts();
  const pinned = radio.getBoundingClientRect();
  assert.equal(pinned.left, 585, "manual placement discards previous automatic clearance");
  assert.equal(pinned.top, 31, "manual placement keeps the requested height");
  assert.ok(overlap(pinned, cam.getBoundingClientRect()), "the player can deliberately place over a control");
  assert.ok(!overlap(limits.getBoundingClientRect(), pinned), "earlier readouts also yield to the manual radio");
  ctx.HudLayout.clearReadouts();
  assert.deepEqual(radio.getBoundingClientRect(), pinned, "repeated fits preserve manual placement");
  placedRadio = false;
  ctx.HudLayout.clearReadouts();
  assert.ok(!overlap(radio.getBoundingClientRect(), cam.getBoundingClientRect()), "RESET restores automatic clearance");
  // The stock helmet layout also has explicit positions. Its tyre and relative
  // readouts can yield to controls until the driver saves a different position.
  for (const el of [tyre, rel]) {
    el.setAttribute("data-hl-user", ""); el.setAttribute("data-hl-seed", "");
  }
  ctx.HudLayout.clearReadouts();
  const clearTyre = tyre.getBoundingClientRect(), clearRel = rel.getBoundingClientRect();
  assert.ok(steer.every(btn => !overlap(btn.getBoundingClientRect(), clearTyre)));
  assert.ok(!overlap(clearTyre, clearRel));
  assert.ok(!overlap(clearRel, strat.getBoundingClientRect()));
  ctx.HudLayout.clearReadouts();
  assert.deepEqual(tyre.getBoundingClientRect(), clearTyre, "factory clearance is stable");
  tyre.removeAttribute("data-hl-seed");
  ctx.HudLayout.clearReadouts();
  assert.equal(tyre.getBoundingClientRect().left, 58, "editing the factory tyre restores its saved spot");
});


test("automatic Strategy clears visible Metrics and returns to its slot when Metrics moves or hides", () => {
  const strat = fakeEl(), metrics = fakeEl();
  const rect = (left, top, width, height) =>
    ({ left, top, right: left + width, bottom: top + height, width, height });
  const base = rect(124, 119.78, 196.09, 81.11);
  strat.id = "hud-strat";
  strat.getBoundingClientRect = () => rect(base.left + (parseFloat(strat.props["--hud-clear-x"]) || 0),
    base.top + (parseFloat(strat.props["--hud-clear-y"]) || 0), base.width, base.height);
  let metricsBox = rect(8, 126, 288.67, 110.03);
  metrics.id = "game-metrics";
  metrics.hidden = true;
  metrics.getBoundingClientRect = () => metricsBox;
  const T = load({}, { phone: true,
    doc: {
      querySelector: (sel) => sel === "#hud-strat" ? strat : sel === "#game-metrics" ? metrics : null,
      querySelectorAll: (sel) => sel.includes("#game-metrics") ? [metrics] : [],
    },
    ctx: { window: { innerWidth: 852, innerHeight: 393 } },
  });
  const fit = () => { T.H.clearReadouts(); return strat.getBoundingClientRect(); };
  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  assert.deepEqual(fit(), base, "hidden Metrics reserves no space");
  metrics.hidden = false;
  assert.ok(!overlap(fit(), metricsBox), "left Metrics cannot cover Strategy");
  metricsBox = rect(8, 126, 414, 135);
  assert.ok(!overlap(fit(), metricsBox), "a larger Metrics box still clears Strategy");
  metricsBox = rect(555, 136, 288.67, 110.03);
  assert.deepEqual(fit(), base, "moving Metrics out of the lane restores Strategy");
  metricsBox = rect(8, 126, 288.67, 110.03);
  assert.ok(!overlap(fit(), metricsBox), "moving back reserves the left slot again");
  metrics.hidden = true;
  assert.deepEqual(fit(), base, "turning Metrics off removes its temporary clearance");
});

test("automatic phone Relative follows the map and uses the Gaps column when tall", () => {
  const els = {};
  const make = (sel, x, y, width, height) => {
    const el = els[sel] = fakeEl();
    el.id = sel.slice(1);
    el.height = height;
    el.getBoundingClientRect = () => {
      const left = x + (parseFloat(el.props["--hud-clear-x"]) || 0);
      const top = y + (parseFloat(el.props["--hud-clear-y"]) || 0);
      return { left, top, right: left + width, bottom: top + el.height, width, height: el.height };
    };
    return el;
  };
  const map = make("#minimap", 16, 8, 174, 174), rel = make("#hud-rel", 63, 210, 66, 22);
  const flag = make("#hud-flag", 16, 186, 174, 24), radio = make("#announce", 16, 214, 112, 22);
  const gaps = make(".hud-gaps", 196, 8, 84, 31), tower = make(".hud-top", 330, 8, 322, 34);
  const steer = make("#btn-steer-left", 16, 270, 228, 103);
  const { H } = load({}, { phone: true, ctx: { HudRelative: { phoneStackMap: () => map } }, doc: {
    querySelector: (sel) => els[sel] || null,
    querySelectorAll: (sel) => sel.includes("#pausebtn") ? [map, flag, gaps, tower, steer] : [],
  } });
  const fit = () => { H.clearReadouts(852, 393); const r = rel.getBoundingClientRect(); return [r.left, r.top]; };
  assert.deepEqual(fit(), [16, 240], "the compact board follows the map edge below radio");
  rel.height = 77;
  assert.deepEqual(fit(), [196, 43], "the full board fits directly under Gaps beside the map");
  rel.height = 22;
  assert.deepEqual(fit(), [16, 240], "the compact slot is restored without saving a position");
  radio.hidden = true;
  assert.deepEqual(fit(), [16, 214], "a hidden message leaves no empty slot");
  rel.setAttribute("data-hl-user", "");
  assert.deepEqual(fit(), [63, 210], "manual placement takes ownership");
});

test("all temporarily corrected readouts restrict transitions to paint properties", () => {
  const block = CSS.match(/:is\(#minimap, #hud-speed, #hud-limits, #announce, #hud-damage, #hud-rel, #hud-strat, #hud-inputs\)\s*\{([^}]+)\}/);
  assert.ok(block, "an unconditional rule covers every measured clearance target");
  assert.match(block[1], /transition-property:\s*opacity, color, background-color, border-color, box-shadow, filter, text-shadow;/);
});

test("optional strategy compacts, explains a drop, and restores when space returns", () => {
  const attrs = {}, props = {}, viewport = { innerWidth: 300, innerHeight: 200 };
  let correctionWrites = 0;
  const strat = {
    style: { setProperty(k,v) { props[k]=v; if (k === "--hud-clear-x" || k === "--hud-clear-y") correctionWrites++; }, removeProperty(k) { delete props[k]; }, getPropertyValue(k) { return props[k] || ""; } },
    setAttribute(k,v) { attrs[k]=v; }, removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
    getBoundingClientRect() {
      const height = "data-col-drop" in attrs ? 0 : "data-col-compact" in attrs ? 25 : 90;
      const left = 10 + parseFloat(props["--hud-clear-x"] || 0), top = 60 + parseFloat(props["--hud-clear-y"] || 0);
      return {left,top,right:left+120,bottom:top+height,width:120,height};
    },
  };
  const control = { getBoundingClientRect: () => ({left:4,top:4,right:296,bottom:150,width:292,height:146}) };
  const ctx = { console, window: viewport,
    document: { readyState: "loading", addEventListener() {}, getElementById: (id) => id === "hud" ? {hidden:false} : null,
      body: {classList: {contains: () => false},setAttribute(){}}, querySelector: (sel) => sel === "#hud-strat" ? strat : null,
      querySelectorAll: (sel) => sel.includes("#pausebtn") ? [control] : [] },
    GameStore: {store: {get: (k,d) => d,set(){throw new Error("fit must not save");}}} };
  loadDom(ctx);
  vm.createContext(ctx);loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;",ctx);
  ctx.HudLayout.clearReadouts();
  assert.ok(strat.hasAttribute("data-col-compact"), "one NEXT row fits the remaining strip");
  assert.ok(!strat.hasAttribute("data-col-drop"));
  assert.ok(strat.getBoundingClientRect().top >= 154);
  viewport.innerHeight = 170;ctx.HudLayout.clearReadouts();
  assert.ok(strat.hasAttribute("data-col-drop"));
  loadDom(ctx);
  vm.runInContext(EDITOR, ctx, { filename: absSrc("js/ui/hud-layout-editor.js") });
  assert.equal(ctx.HudLayout.hiddenReason("strat").reason,"not enough room");
  correctionWrites = 0;
  viewport.innerHeight = 400;ctx.HudLayout.clearReadouts();
  assert.ok(!strat.hasAttribute("data-col-drop") && !strat.hasAttribute("data-col-compact"), "full panel returns without changing settings");
  assert.equal(strat.getBoundingClientRect().height,90);
  assert.equal(correctionWrites, 2, "restored full panel still receives the required correction around the control");
});

test("clearance keeps an unobstructed readout inside hardware safe areas", () => {
  const p = {}, attrs = {}, root = {};
  const damage = { style: {setProperty(k,v){p[k]=v;},removeProperty(k){delete p[k];}},
    setAttribute(k,v){attrs[k]=v;},removeAttribute(k){delete attrs[k];},hasAttribute(k){return k in attrs;},
    getBoundingClientRect(){const left=5+parseFloat(p["--hud-clear-x"]||0),top=5+parseFloat(p["--hud-clear-y"]||0);return {left,top,right:left+80,bottom:top+30,width:80,height:30};} };
  const ctx = {console,window:{innerWidth:300,innerHeight:200},
    getComputedStyle: (el) => el === root ? {getPropertyValue: (k) => ({"--sal":"30px","--sar":"20px","--sat":"15px","--sab":"10px"}[k]||"")} : {display:"block",visibility:"visible"},
    document:{readyState:"loading",documentElement:root,addEventListener(){},getElementById:()=>null,
      body:{classList:{contains:()=>false},setAttribute(){}},querySelector:(sel)=>sel==="#hud-damage"?damage:null,querySelectorAll:()=>[]},
    GameStore:{store:{get:(k,d)=>d,set(){throw new Error("must not save");}}}};
  loadDom(ctx);
  vm.createContext(ctx);loadUiShape(ctx); vm.runInContext(SRC+";this.HudLayout=HudLayout;",ctx);
  ctx.HudLayout.clearReadouts();
  const r=damage.getBoundingClientRect();
  assert.equal(r.left,34);assert.equal(r.top,19);
  assert.ok(r.right<=276 && r.bottom<=186);
});

test("damage wraps into a narrow slot without dropping diagnostic text or saving", () => {
  const p = {}, attrs = {};
  const damage = {textContent:"FW R 100% SUSP",style:{setProperty(k,v){p[k]=v;},removeProperty(k){delete p[k];}},
    setAttribute(k,v){attrs[k]=v;},removeAttribute(k){delete attrs[k];},hasAttribute(k){return k in attrs;},
    getBoundingClientRect(){const width="data-col-compact" in attrs?96:130,height="data-col-compact" in attrs?70:50;
      const left=40+parseFloat(p["--hud-clear-x"]||0),top=60+parseFloat(p["--hud-clear-y"]||0);return {left,top,right:left+width,bottom:top+height,width,height};}};
  const instrument={getBoundingClientRect:()=>({left:4,top:4,right:196,bottom:296,width:192,height:292})};
  const ctx={console,window:{innerWidth:300,innerHeight:300},document:{readyState:"loading",addEventListener(){},getElementById:()=>null,
    body:{classList:{contains:()=>false},setAttribute(){}},querySelector:(sel)=>sel==="#hud-damage"?damage:null,
    querySelectorAll:(sel)=>sel.includes("#pausebtn")?[instrument]:[]},GameStore:{store:{get:(k,d)=>d,set(){throw new Error("must not save");}}}};
  loadDom(ctx);
  vm.createContext(ctx);loadUiShape(ctx); vm.runInContext(SRC+";this.HudLayout=HudLayout;",ctx);ctx.HudLayout.clearReadouts();
  assert.ok(damage.hasAttribute("data-col-compact"));assert.ok(!damage.hasAttribute("data-col-drop"));
  assert.equal(damage.textContent,"FW R 100% SUSP");
  const r=damage.getBoundingClientRect();assert.equal(r.left,200);assert.ok(r.right<=296);
  assert.match(CSS,/#hud-damage\[data-col-compact\] \[data-dmg-text\][^}]+overflow-wrap: anywhere/);
});

test("a collapsed radio lane reopens for measured placement without changing settings", () => {
  const attrs={"data-lane-collapsed":""},p={};
  const radio={hidden:false,style:{setProperty(k,v){p[k]=v;},removeProperty(k){delete p[k];}},
    setAttribute(k,v){attrs[k]=v;},removeAttribute(k){delete attrs[k];},hasAttribute(k){return k in attrs;},
    getBoundingClientRect(){const width="data-lane-collapsed" in attrs||!p["--announce-lane-w"]?0:120;
      const left=20+parseFloat(p["--hud-clear-x"]||0),top=20+parseFloat(p["--hud-clear-y"]||0);return {left,top,right:left+width,bottom:top+40,width,height:40};}};
  const control={getBoundingClientRect:()=>({left:10,top:10,right:150,bottom:100,width:140,height:90})};
  const ctx={console,window:{innerWidth:300,innerHeight:200},document:{readyState:"loading",addEventListener(){},getElementById:()=>null,
    body:{classList:{contains:()=>false},setAttribute(){}},querySelector:(sel)=>sel==="#announce"?radio:null,
    querySelectorAll:(sel)=>sel.includes("#pausebtn")?[control]:[]},GameStore:{store:{get:(k,d)=>d,set(){throw new Error("must not save");}}}};
  loadDom(ctx);
  vm.createContext(ctx);loadUiShape(ctx); vm.runInContext(SRC+";this.HudLayout=HudLayout;",ctx);ctx.HudLayout.clearReadouts();
  assert.ok(!radio.hasAttribute("data-lane-collapsed")&&!radio.hasAttribute("data-col-drop"));
  assert.equal(p["--announce-lane-w"],"292px");
  const r=radio.getBoundingClientRect();assert.ok(r.left>=154||r.top>=104);
  ctx.HudLayout.clearReadouts();assert.deepEqual(radio.getBoundingClientRect(),r,"local width survives repeated clearance until producer recomputes lane");
  // Tracked export cockpit: a 282px card cannot fit, but wrapping into the
  // measured central gap clears both 176px steer buttons and the pedal dock.
  ctx.window.innerWidth = 844; ctx.window.innerHeight = 390;
  const R = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height, width, height });
  const obstacles = [R(0, 0, 844, 144), R(59, 159.8, 176.4, 176.4), R(248.5, 159.8, 176.4, 176.4), R(599, 144, 245, 246), R(425, 280, 174, 110)];
  ctx.document.querySelectorAll = sel => sel.includes("#pausebtn") ? obstacles.map(rect => ({ getBoundingClientRect: () => rect })) : [];
  radio.getBoundingClientRect = () => {
    const width = radio.hasAttribute("data-lane-collapsed") ? 0 : Math.min(282.4, parseFloat(p["--announce-lane-w"] || 282.4));
    return R(55 + parseFloat(p["--hud-clear-x"] || 0), 151.9 + parseFloat(p["--hud-clear-y"] || 0), width, width < 200 ? 85 : 50.7);
  };
  p["--announce-lane-w"] = "282.4px";
  ctx.HudLayout.clearReadouts();
  const wrapped = radio.getBoundingClientRect();
  assert.ok(Math.abs(wrapped.width - 166.1) < 0.2, "the card wraps into the real central gap, including clearance air");
  assert.equal(radio.hasAttribute("data-lane-collapsed"), false, "a fitting wrapped call stays visible");
  assert.ok(obstacles.every(b => wrapped.right <= b.left || wrapped.left >= b.right || wrapped.bottom <= b.top || wrapped.top >= b.bottom));
  ctx.HudLayout.clearReadouts();
  assert.deepEqual(radio.getBoundingClientRect(), wrapped, "wrapped placement is stable on the next allocator pass");
  obstacles.splice(0, obstacles.length, R(0, 0, 844, 390));
  ctx.HudLayout.clearReadouts();
  assert.equal(radio.hasAttribute("data-lane-collapsed"), true, "a genuinely blocked viewport cannot retain a card over driving controls");
});


test("optional input trace yields to occupied space and restores without saving", () => {
  const attrs = {}, props = {}, viewport = { innerWidth: 300, innerHeight: 170 };
  const inputs = {
    style: { setProperty(k,v) { props[k]=v; }, removeProperty(k) { delete props[k]; } },
    setAttribute(k,v) { attrs[k]=v; }, removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
    getBoundingClientRect() {
      const height = "data-col-drop" in attrs ? 0 : 40;
      const left = 10 + parseFloat(props["--hud-clear-x"] || 0), top = 60 + parseFloat(props["--hud-clear-y"] || 0);
      return {left,top,right:left+120,bottom:top+height,width:120,height};
    },
  };
  const control = { getBoundingClientRect: () => ({left:4,top:4,right:296,bottom:150,width:292,height:146}) };
  const ctx = { console, window: viewport, document: {
    readyState: "loading", addEventListener() {}, getElementById: id => id === "hud" ? {hidden:false} : null,
    body: {classList: {contains: () => false},setAttribute(){}}, querySelector: sel => sel === "#hud-inputs" ? inputs : null,
    querySelectorAll: sel => sel.includes("#pausebtn") ? [control] : [] },
    GameStore: {store: {get: (k,d) => d,set(){throw new Error("fit must not save");}}} };
  loadDom(ctx);
  vm.createContext(ctx);loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;",ctx);
  ctx.HudLayout.clearReadouts();
  assert.ok(inputs.hasAttribute("data-col-drop"));
  loadDom(ctx);
  vm.runInContext(EDITOR, ctx, { filename: absSrc("js/ui/hud-layout-editor.js") });
  assert.equal(ctx.HudLayout.hiddenReason("inputs").reason,"not enough room");
  viewport.innerHeight = 400;ctx.HudLayout.clearReadouts();
  assert.ok(!inputs.hasAttribute("data-col-drop"));
  assert.equal(inputs.getBoundingClientRect().height,40);
  assert.ok(inputs.getBoundingClientRect().top >= 154);
});


test("only the unplaced touch broadcast map clears pedals without resizing or saving", () => {
  const elements = {}, state = { broadcast: true, desktop: false, brakeTop: 121 };
  const make = (selector, x, y, w, h) => {
    const attrs = {}, props = {};
    return elements[selector] = {
      hidden: false, hasAttribute: k => k in attrs, setAttribute: (k,v) => attrs[k]=v, removeAttribute: k => delete attrs[k],
      style: { setProperty: (k,v) => props[k]=v, removeProperty: k => delete props[k], getPropertyValue: k => props[k] || "" },
      getBoundingClientRect() {
        const left = x + parseFloat(props["--hud-clear-x"] || 0);
        const top = (selector === "#btn-brake" ? state.brakeTop : y) + parseFloat(props["--hud-clear-y"] || 0);
        return { left, top, right: left+w, bottom: top+h, width:w, height:h };
      },
    };
  };
  const map = make("#minimap",54,51,77,77), brake = make("#btn-brake",59,121,108,108);
  const tower = make(".hud-top",54,6,186,39), tyre = make("#hud-tyre",59,80,91,35);
  const viewport = { innerWidth:844, innerHeight:390 };
  const doc = {readyState:"loading",addEventListener(){},getElementById:()=>null,
    body:{classList:{contains:k=>k==="desktop"?state.desktop:k==="hud-prof-broadcast"&&state.broadcast},setAttribute(){}},
    querySelector:sel=>elements[sel]||null,querySelectorAll:sel=>sel.includes("#pausebtn")?[map,brake,tower,tyre]:sel===".touchbtn, .steerbtn, .shiftbtn"?[brake]:[]};
  const ctx = {window:viewport,document:doc,GameStore:{store:{get:(k,d)=>d,set(){throw Error("placement must not save");}}}};
  loadDom(ctx);
  vm.createContext(ctx);loadUiShape(ctx); vm.runInContext(SRC+";this.HudLayout=HudLayout;",ctx);
  const fit = () => {ctx.HudLayout.clearReadouts();return map.getBoundingClientRect();};
  const hit = (a,b) => a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
  const placed = fit();
  for (const obstacle of [brake,tower,tyre]) assert.ok(!hit(placed,obstacle.getBoundingClientRect()));
  assert.equal(placed.width,77);assert.equal(placed.height,77);
  assert.deepEqual(fit(),placed,"repeated clearance remains stable");
  state.brakeTop=160;tyre.hidden=true;assert.equal(fit().left,54,"available room restores the shipped map anchor");
  state.brakeTop=121;tyre.hidden=false;map.setAttribute("data-hl-user","");
  assert.equal(fit().left,54,"custom map placement wins even when overlapping a control");
  map.removeAttribute("data-hl-user");state.broadcast=false;assert.equal(fit().left,54,"standard profile remains unchanged");
  state.broadcast=true;state.desktop=true;assert.equal(fit().left,54,"desktop remains unchanged");
  state.desktop=false;viewport.innerWidth=390;viewport.innerHeight=844;assert.equal(fit().left,54,"portrait remains unchanged");
});

test("portrait Helmet keeps v4 map and gaps off timing without persisting the fit", () => {
  // Time, map and chrome rectangles from the 393×852 Bahrain import receipt.
  // Gaps are populated later in the race, with a bank placement over the map.
  const viewport = { innerWidth: 393, innerHeight: 852 };
  const elements = {};
  const make = (selector, left, top, width, height) => {
    const el = elements[selector] = fakeEl();
    el.getBoundingClientRect = () => {
      const x = left + parseFloat(el.props["--hud-clear-x"] || 0) + parseFloat(el.props["--hud-portrait-x"] || 0);
      const y = top + parseFloat(el.props["--hud-clear-y"] || 0) + parseFloat(el.props["--hud-portrait-y"] || 0);
      return { left: x, top: y, right: x + width, bottom: y + height, width, height };
    };
    return el;
  };
  const tower = make(".hud-top", 127.57, 67, 198.49, 30.94);
  const map = make("#minimap", 5.41, 67, 174, 174);
  const gaps = make(".hud-gaps", 145, 100, 118, 42);
  const cam = make("#btn-cam", 236.77, 115.55, 95.69, 44.55);
  const pause = make("#pausebtn", 338.45, 67, 44.55, 44.55);
  const brake = make("#btn-brake", 326.31, 646.26, 64.02, 80.02);
  const steering = make("#btn-steer-left", 0, 743.16, 81.64, 74.84);
  const before = { v: 4, standard: { helmet: { map: { x: -5.28, y: 0, s: 135.9375 }, gaps: { x: 0, y: 0, s: 100 } } } };
  const body = { ...fakeEl(), classList: { contains: () => false } };
  const { H, written } = load({ hudLayout: before }, { ctx: { window: viewport }, doc: {
    readyState: "loading", body, getElementById: id => elements["#" + id] || null,
    querySelector: q => elements[q] || null,
    querySelectorAll: q => q.includes("#btn-cam") ? [cam, brake, steering] : [],
  } });
  H.setCam("helmet");
  const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const rects = items => items.map(el => el.getBoundingClientRect());
  const controls = [cam, pause, brake, steering];
  const controlsBefore = rects(controls);
  const fitted = rects([map, gaps]);
  assert.equal(fitted[0].width, 174);
  assert.ok(fitted.every(r => !overlaps(r, tower.getBoundingClientRect())));
  assert.ok(!overlaps(...fitted));
  assert.ok(fitted.every(r => controlsBefore.every(c => !overlaps(r, c))));
  H.keepUser(); H.clearReadouts();
  assert.deepEqual(rects([map, gaps]), fitted, "repeated fit uses the original placed rectangles");
  assert.deepEqual(rects(controls), controlsBefore);
  body.setAttribute("data-hud-arrange", "1");
  H.clearReadouts();
  assert.ok(overlaps(map.getBoundingClientRect(), tower.getBoundingClientRect()), "the editor exposes the original overlap");
  body.removeAttribute("data-hud-arrange");
  H.clearReadouts();
  assert.deepEqual(rects([map, gaps]), fitted);
  viewport.innerWidth = 852; viewport.innerHeight = 393;
  H.clearReadouts();
  assert.equal(map.hasAttribute("data-hl-portrait-fit"), false);
  assert.equal(gaps.hasAttribute("data-hl-portrait-fit"), false);
  assert.deepEqual(written.hudLayout, before);
});

// Real SettingRow + HudElements + HudLayout, including the original preference
// rows. A saved JSON change alone must not masquerade as a live game change.
function visibilityEditor(phone = false, seed = {}) {
  const dom = makeDom({ readyState: 'loading' }), document = dom.document;
  const lookup = document.getElementById, create = document.createElement;
  document.getElementById = id => dom.has(id) ? lookup(id) : null;
  document.createElement = tag => {
    const el = create(tag);
    if (tag === 'select') Object.defineProperty(el, 'options', { get: () => el.children });
    return el;
  };
  const host = dom.makeElement('details', 'pm-hud-details'); dom.body.appendChild(host);
  const stored = Object.assign({}, seed), changes = [], owners = [], listeners = [], timers = [];
  const store = { get: (k, d) => k in stored ? stored[k] : d, set(k, v) {
    stored[k] = v; changes.push(k); for (const fn of listeners) fn({ key: k });
  }, subscribe: fn => listeners.push(fn) };
  const ctx = { document, GameStore: { store }, setTimeout: fn => timers.push(fn),
    Event: class { constructor(type, init) { this.type = type; Object.assign(this, init); } } };
  ctx.window = ctx;
  if (phone) Object.assign(ctx, { innerWidth: 852, innerHeight: 393, matchMedia: () => ({ matches: true }) });
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/ui/setting-row.js'), 'utf8'), ctx, { filename: absSrc("js/ui/setting-row.js") });
  for (const [id, key, initial] of [['map', 'hudMapVis', 'on'], ['gaps', 'hudGapsVis', 'on'], ['mirror', 'hudMirror', 'auto']]) {
    const built = ctx.SettingRow.build('pm-hud' + id, id, [['auto', 'AUTO'], ['on', 'ON'], ['off', 'OFF']]);
    ctx.SettingRow.wire(built.row, { read: () => store.get(key, initial), write(value) { owners.push([id, value]); store.set(key, value); } });
    host.appendChild(built.row);
  }
  stubHudLayout(ctx); vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/ui/hud-elements.js'), 'utf8') + '; this.HudElements = HudElements;', ctx, { filename: absSrc("js/ui/hud-elements.js") });
  loadDom(ctx);
  ensureM4(ctx);
  vm.runInContext(fs.readFileSync(absSrc("js/ui/settings-export.js"), "utf8"), ctx, { filename: absSrc("js/ui/settings-export.js") });
  vm.runInContext(EDITOR, ctx, { filename: absSrc("js/ui/hud-layout-editor.js") });
  loadDom(ctx);
  loadUiShape(ctx); vm.runInContext(SRC + '; this.HudLayout = HudLayout;', ctx);
  ctx.HudLayout.build();
  const choose = (id, value) => { const el = document.getElementById(id); assert.ok(el, id); el.value = value; dom.dispatch(el, { type: 'change', bubbles: true }); };
  return { H: ctx.HudLayout, E: ctx.HudElements, document, choose, owners, stored, changes, ctx, dom,
    flush() { while (timers.length) timers.shift()(); } };
}

test("HUD size readout uses the selected element's factory scale and keeps exact numeric input", () => {
  const e = visibilityEditor(true);
  e.choose("pm-hl-set-sel", "helmet");
  e.choose("pm-hl-el-sel", "tower");
  const size = e.document.getElementById("pm-hl-s"), readout = size.parentNode.children[0].children[1];
  assert.equal(size.value, "70");
  assert.equal(readout.textContent, "100% of default");
  size.value = "35";
  e.dom.dispatch(size, { type: "change" });
  assert.equal(readout.textContent, "50% of default");
  assert.equal(e.H.get("tower", "helmet").s, 35);
});

test('numeric HUD drafts stay readable and commit once when moving between fields', () => {
  const e = visibilityEditor(), previews = [];
  e.ctx.ScreenLooks = { peek: (...args) => previews.push(args), endPeek: () => previews.push('end') };
  const fold = e.document.getElementById('pm-hudlayout');
  fold.open = true;
  e.choose('pm-hl-el-sel', 'map');
  const x = e.document.getElementById('pm-hl-x'), y = e.document.getElementById('pm-hl-y');
  const fire = (el, type) => e.dom.dispatch(el, { type });
  const writes = () => e.changes.filter(key => key === 'hudLayout').length;
  previews.length = 0;
  x.focus(); fire(x, 'focus');
  fire(x, 'pointerdown'); fire(x, 'pointerup');
  for (const draft of ['', '-', '-17', '-1750.125']) {
    x.value = draft; fire(x, 'input');
    assert.equal(writes(), 0, 'intermediate drafts never persist');
    assert.equal(x.value, draft, 'typing keeps the native draft');
    assert.equal(e.document.activeElement, x);
    assert.equal(previews.every(call => call === 'end'), true, 'focus and typing only end previews');
  }
  fire(x, 'change');
  assert.equal(writes(), 1);
  assert.equal(e.H.get('map').x, -1750.125, 'exact unrestricted fraction is committed');
  assert.equal(previews.every(call => call === 'end'), true, 'change while focused keeps the form readable');
  x.blur(); fire(x, 'blur'); y.focus(); fire(y, 'focus'); e.flush();
  assert.equal(writes(), 1, 'change followed by blur commits once');
  assert.equal(previews.every(call => call === 'end'), true, 'Tab to another numeric field never fades it');
  y.value = '2300.0625'; fire(y, 'input');
  y.blur(); fire(y, 'blur'); e.flush();
  assert.equal(writes(), 2, 'blur commits even without a preceding change event');
  assert.equal(e.H.get('map').y, 2300.0625);
  assert.deepEqual(previews.at(-1), ['hud', 900], 'leaving the numeric fields previews the committed HUD');
});

test('numeric HUD defers one committed preview across unchanged and invalid fields', () => {
  const e = visibilityEditor(), previews = [];
  e.ctx.ScreenLooks = { peek: (...args) => previews.push(args), endPeek() {} };
  const fold = e.document.getElementById('pm-hudlayout'); fold.open = true;
  const [x, y, s] = ['x', 'y', 's'].map(k => e.document.getElementById('pm-hl-' + k));
  const fire = (el, type) => e.dom.dispatch(el, { type });
  const focus = el => { el.focus(); fire(el, 'focus'); };
  const tab = (from, to) => { from.blur(); fire(from, 'blur'); if (to) focus(to); e.flush(); };
  focus(x); x.value = '425.125'; fire(x, 'input'); fire(x, 'change');
  tab(x, y); tab(y, s);
  assert.equal(previews.length, 0, 'unchanged fields retain the pending preview without fading');
  tab(s, null);
  assert.deepEqual(previews, [['hud', 900]], 'leaving the whole group previews exactly once');

  previews.length = 0;
  focus(x); x.value = '-625.25'; fire(x, 'input'); fire(x, 'change'); tab(x, s);
  s.value = '0'; fire(s, 'input'); fire(s, 'change'); tab(s, null);
  assert.equal(s.value, '100');
  assert.deepEqual(previews, [['hud', 900]], 'an invalid field does not cancel another committed value');

  previews.length = 0;
  focus(x); x.value = '750'; fire(x, 'input'); fire(x, 'change'); tab(x, y);
  fold.open = false; fire(fold, 'toggle'); fold.open = true; fire(fold, 'toggle');
  tab(y, null);
  assert.equal(previews.length, 0, 'closing the fold cancels a deferred preview');
});

test('numeric HUD commits reject invalid drafts and retain explicit default ownership', () => {
  const e = visibilityEditor();
  e.choose('pm-hl-el-sel', 'map');
  const x = e.document.getElementById('pm-hl-x'), s = e.document.getElementById('pm-hl-s');
  const fire = (el, type) => e.dom.dispatch(el, { type });
  const writes = () => e.changes.filter(key => key === 'hudLayout').length;
  for (const invalid of ['', '0', '-1', '1e999', 'NaN']) {
    s.focus(); fire(s, 'focus'); s.value = invalid; fire(s, 'input');
    fire(s, 'change'); s.blur(); fire(s, 'blur'); e.flush();
    assert.equal(writes(), 0, 'invalid size never acquires manual ownership');
    assert.equal(s.value, '100', 'invalid draft returns to the prior value');
    assert.equal(e.H.get('map').s, 100);
  }
  x.focus(); fire(x, 'focus'); x.value = '0'; fire(x, 'input'); fire(x, 'change');
  assert.equal(writes(), 1);
  assert.equal(e.stored.hudLayout.v, 4);
  assert.deepEqual(plain(e.stored.hudLayout.standard.other.map), { x: 0, y: 0, s: 100 }, 'valid shipped values still explicitly own the widget');
  s.focus(); fire(s, 'focus'); s.value = '0.000125'; fire(s, 'input');
  fire(s, 'change'); s.blur(); fire(s, 'blur'); e.flush();
  assert.equal(e.H.get('map').s, 0.000125, 'small positive sizes retain their exact value');
});

test('MOVE & SIZE visibility invokes original map/gaps/mirror owners and preserves AUTO', () => {
  const e = visibilityEditor();
  for (const [id, key] of [['map', 'hudMapVis'], ['gaps', 'hudGapsVis'], ['mirror', 'hudMirror']]) {
    e.choose('pm-hl-el-sel', id);
    const select = e.document.getElementById('pm-hl-visibility-sel');
    assert.deepEqual(Array.from(select.children, option => option.value), ['auto', 'on', 'off']);
    e.choose('pm-hl-visibility-sel', 'off');
    assert.equal(e.stored[key], 'off'); assert.equal(select.value, 'off');
    e.choose('pm-hl-visibility-sel', 'auto');
    assert.equal(e.stored[key], 'auto'); assert.equal(select.value, 'auto');
  }
  assert.deepEqual(e.owners, [['map', 'off'], ['map', 'auto'], ['gaps', 'off'], ['gaps', 'auto'], ['mirror', 'off'], ['mirror', 'auto']], 'real owner handlers ran synchronously');
  assert.equal(e.stored.hudLayout, undefined, 'visibility does not rewrite placement or another style');
});

test('grouped tower visibility stays mixed until explicitly changed and writes one hide list', () => {
  const e = visibilityEditor();
  e.document.getElementById('pm-hudlayout').open = true;   // the controls paint only while their fold is open (#14457)
  e.E.set('delta', false);
  e.flush();
  e.choose('pm-hl-el-sel', 'tower');
  const select = e.document.getElementById('pm-hl-visibility-sel');
  assert.equal(select.value, 'mixed');
  assert.equal(select.children.find(option => option.value === 'mixed').disabled, true);
  const before = e.changes.length;
  e.choose('pm-hl-visibility-sel', 'off');
  assert.equal(e.changes.length - before, 1, 'one tower edit is one persistent update');
  assert.equal(['pos', 'lap', 'time', 'best', 'delta', 'lastout'].some(e.E.isOn), false);
  assert.equal(e.E.isOn('speed'), true, 'unrelated readouts are untouched');
  e.choose('pm-hl-visibility-sel', 'on');
  assert.equal(['pos', 'lap', 'time', 'best', 'delta', 'lastout'].every(e.E.isOn), true);
  e.choose('pm-hl-el-sel', 'flag');
  assert.equal(e.document.getElementById('pm-hl-visibility').hidden, true, 'race-event messages cannot be disabled accidentally');
  assert.equal(e.H.setVisibility('speed', 'auto'), false, 'binary preferences cannot acquire AUTO');
  assert.equal(e.H.setVisibility('tower', 'mixed'), false, 'mixed is a readout, not a command');
});


test('ARRANGE keeps the selected camera preview while settings are hidden, then releases it', () => {
  const e = visibilityEditor(), H = e.H;
  e.ctx.innerWidth = 1000; e.ctx.innerHeight = 500;
  H.setCam('chase');
  const fold = e.document.getElementById('pm-hudlayout');
  fold.open = true;
  let visible = true;
  fold.getClientRects = () => visible ? [{}] : [];
  e.dom.dispatch(fold, { type: 'toggle' });
  e.choose('pm-hl-set-sel', 'cockpit');
  assert.equal(H.shown(), 'cockpit');
  H.holdArrangePreview(true); visible = false;
  H.fit();
  H.set('map', { x: 12 }, 'cockpit', 'standard'); H.fit();
  assert.equal(H.shown(), 'cockpit');
  assert.equal(fold.open, true);
  assert.equal(H.get('map', 'cockpit', 'standard').x, 12);
  assert.equal(H.get('map', 'other', 'standard').x, 0);
  visible = true; H.holdArrangePreview(false); H.fit();
  assert.equal(H.shown(), 'cockpit', 'Done restores the settings preview');
  visible = false; H.fit();
  assert.equal(H.shown(), 'other', 'leaving settings still cleans up the preview');
  assert.equal(fold.open, false);
});


test("clearance reuses an unchanged slot as an obstacle without writing zero corrections", () => {
  const elements = {}, counters = {};
  const make = (id) => {
    const props = {}, attrs = {}, count = counters[id] = { reads: 0, writes: 0 };
    const el = {
      id, hidden: false,
      style: {
        setProperty(k, v) { props[k] = v; count.writes++; },
        removeProperty(k) { delete props[k]; },
        getPropertyValue(k) { return props[k] || ""; },
      },
      setAttribute(k, v) { attrs[k] = v; }, removeAttribute(k) { delete attrs[k]; },
      hasAttribute(k) { return k in attrs; },
      getBoundingClientRect() {
        count.reads++;
        const left = 20 + parseFloat(props["--hud-clear-x"] || 0);
        const top = 20 + parseFloat(props["--hud-clear-y"] || 0);
        return { left, top, right: left + 100, bottom: top + 30, width: 100, height: 30 };
      },
    };
    elements["#" + id] = el;
    return el;
  };
  const limits = make("hud-limits"), damage = make("hud-damage");
  const ctx = { console, window: { innerWidth: 400, innerHeight: 300 },
    document: { readyState: "loading", addEventListener() {}, getElementById: () => null,
      body: { classList: { contains: () => false }, setAttribute() {} },
      querySelector: (sel) => elements[sel] || null, querySelectorAll: () => [] },
    GameStore: { store: { get: (k, d) => d, set() { throw new Error("clearance must not save"); } } } };
  loadDom(ctx);
  vm.createContext(ctx); loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;", ctx, { filename: absSrc("js/ui/hud-layout.js") });
  const resetCounts = () => { for (const count of Object.values(counters)) count.reads = count.writes = 0; };
  resetCounts();
  ctx.HudLayout.clearReadouts();
  assert.deepEqual(counters["hud-limits"], { reads: 1, writes: 0 }, "a fitting readout needs only its original measured box");
  assert.deepEqual(counters["hud-damage"], { reads: 2, writes: 2 }, "a shifted readout still measures its painted correction");
  const a = limits.getBoundingClientRect(), b = damage.getBoundingClientRect();
  assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
    "the reused box still blocks the following readout");
  limits.hidden = true;
  resetCounts();
  ctx.HudLayout.clearReadouts();
  assert.deepEqual(counters["hud-damage"], { reads: 1, writes: 0 }, "removing the blocker restores the original slot without zero writes");
  const restored = damage.getBoundingClientRect();
  assert.equal(restored.left, 20); assert.equal(restored.top, 20);
});

test("BIG, CORNERS and CLEAN are not offered on a touch phone (hud-survey 844x390: gearbox off-screen, readouts over the steer buttons)", () => {
  const T = load3({ classes: [], live: false });
  assert.equal(T.H.presetFits("big"), false);
  assert.equal(T.H.presetFits("corners"), false);
  assert.equal(T.H.presetFits("clean"), false, "CLEAN left 10 overlaps on the phone chase cell");
  assert.equal(T.H.presetFits("shipped"), true);
  assert.equal(T.H.applyPreset("big", "other"), false, "refused, not half-applied");
  assert.equal(T.H.applyPreset("corners", "other"), false);
  assert.equal(T.H.presetOf("other"), "shipped");
  assert.equal(T.written.hudLayout || null, null, "nothing written");
  assert.equal(T.H.applyPreset("clean", "other"), false);
  const D = load3({ classes: ["desktop"], live: false });
  assert.equal(D.H.presetFits("big"), true);
  assert.equal(D.H.applyPreset("big", "other"), true, "desktop keeps BIG");
  assert.equal(D.H.applyPreset("corners", "other"), true, "desktop keeps CORNERS");
  assert.equal(D.H.applyPreset("clean", "other"), true, "desktop keeps CLEAN");
});

test("HUD arrangement drafts preserve sparse ownership, scope, external imports and mirror settings", () => {
  const {H, written} = load({hudMirror:"off"});
  H.set("map", {x:13}, "helmet", "broadcast");
  const original = written.hudLayout;
  const snapshot = H.arrangeSnapshot("other", "standard");
  H.holdArrangePreview(true);
  H.set("mirror", {x:7}, "other", "standard", true);
  const moved = H.arrangeSnapshot("other", "standard");
  H.resetSet("other", "standard", true);
  H.restoreSnapshot("other", "standard", moved);
  assert.equal(H.get("mirror", "other", "standard").x, 7);
  assert.equal(written.hudLayout, original);
  assert.equal(written.hudMirror, "off");
  H.endArrangeDraft(false, "other", "standard", snapshot);
  assert.deepEqual(plain(H.arrangeSnapshot("other", "standard")), {});
  assert.equal(written.hudLayout, original);
  H.set("mirror", {x:15}, "other", "standard", true);
  H.endArrangeDraft(true, "other", "standard", snapshot);
  assert.equal(written.hudMirror, "on");
  assert.equal(written.hudLayout.standard.other.mirror.x, 15);
  assert.equal(written.hudLayout.broadcast.helmet.map.x, 13);
  H.set("mirror", {x:25}, "other", "standard", true);
  written.hudLayout = original;
  H.endArrangeDraft(true, "other", "standard", moved);
  assert.equal(written.hudLayout, original, "a newer settings import wins");
});

test("clean-room 13: the helmet layout re-applies once body.desktop lands (DOMContentLoaded) and on a pointer-kind flip", () => {
  // hud-layout applies at eval, before platform-session's syncPointerKind writes
  // body.desktop; shippedEl reads touch() and setCam skips an unchanged set.
  const cls = new Set(), dcl = [], kindCbs = [];
  const { H, els } = load({}, {
    doc: { readyState: "interactive", body: { classList: { contains: (c) => cls.has(c) }, setAttribute() {} },
      addEventListener: (t, f) => { if (t === "DOMContentLoaded") dcl.push(f); } },
    ctx: { setTimeout: (f) => f(), Input: { onPointerKindChange: (cb) => kindCbs.push(cb) } },
  });
  H.setCam("helmet");
  assert.notEqual(els["#hud-gearbox"].props["--hl-x"], "-30", "touch values painted at eval");
  cls.add("desktop");                                     // initInput -> syncPointerKind, before DOMContentLoaded
  for (const f of dcl) f();
  assert.equal(els["#hud-gearbox"].props["--hl-x"], "-30", "DOMContentLoaded re-applies the desktop helmet");
  cls.delete("desktop");                                  // iPad undocked: pointer goes coarse
  for (const cb of kindCbs) cb(true);
  assert.notEqual(els["#hud-gearbox"].props["--hl-x"], "-30", "a pointer-kind flip re-applies the touch helmet");
});

// Bryce 2026-11-20 ("Keep the caps"): the factory PHONE_STANDARD seed sets where the
// pieces start, but fitHud's screen-fit caps still size them; a piece the player
// moved or sized owns its geometry. 852x393 helmet, measured: HUD 100 paints every
// seed rect where it was, HUD 200 caps the top band at 1.11 (the tip: 1.1).
test("the factory phone seed keeps the screen-fit caps; a player's own placement does not", () => {
  const { H, els } = load({}, true);
  H.setCam("chase");
  const tower = els[".hud-top"];
  assert.equal(tower.hasAttribute("data-hl-user"), true, "the seed is an explicit placement");
  assert.equal(tower.hasAttribute("data-hl-seed"), true, "…still the factory entry");
  H.set("tower", { s: 122 }, "other");
  assert.equal(tower.hasAttribute("data-hl-seed"), false, "sized by the player: it owns its geometry");
  H.resetEl("tower", "other");
  assert.equal(tower.hasAttribute("data-hl-seed"), true, "reset returns it to the seed");
  const desk = load({}, false);
  desk.H.set("tower", { s: 80 }, "other");
  assert.equal(desk.els[".hud-top"].hasAttribute("data-hl-seed"), false, "no seed off a phone, even at the seed's numbers");

  // fitHud's cap passes count a seed piece like an automatic one (layoutRect undoes its offset and size).
  const hud = fs.readFileSync(path.join(ROOT, "js/ui/hud.js"), "utf8");
  const defs = hud.slice(hud.indexOf("const manualHud = "), hud.indexOf("\n", hud.indexOf("const capManual = ")));
  const capManual = vm.runInNewContext(defs + "; capManual", {}, { filename: absSrc("js/ui/hud.js") });
  const piece = (...a) => ({ hasAttribute: (k) => a.includes(k) });
  assert.equal(capManual(piece()), false, "automatic: measured");
  assert.equal(capManual(piece("data-hl-user", "data-hl-seed")), false, "the factory seed: measured");
  assert.equal(capManual(piece("data-hl-user")), true, "the player's own placement: left out");
  const fitSites = fs.readFileSync(path.join(ROOT, "js/ui/hud-fit.js"), "utf8");
  // Seven since #11675: span() and the PLAN-vs-cluster cap share one walk (spanBox).
  assert.equal(fitSites.split("capManual(").length - 1, 7, "the seven cap-measurement sites");
  // …and paints it at its band's capped zoom: only a non-seed placement takes the raw --hud-scale.
  const rules = cssRules(CSS);
  assert.equal(decl(rules, "[data-hl][data-hl-v4]", "--hud-z"), "var(--hl-z-seed, var(--hud-scale)) !important");
  assert.equal(decl(rules, "[data-hl-seed]", "--hl-z-seed"), "var(--hud-z-top, var(--hud-scale))");
  assert.equal(decl(rules, "[data-hl-seed][data-hl-bottom]", "--hl-z-seed"), "var(--hud-z-bot, var(--hud-scale))");
});

test("saved black tower ink has a backing until the player chooses a LAP plate", () => {
  const sheet = {};
  const { H } = load({ hudColors: { "tower-text": "#000000", "pos-fill": "#ffffff" } }, {
    editor: true, doc: { createElement: () => sheet, head: { appendChild() {} } },
    ctx: { AppearanceOpts: { needsLightHudPlate: () => true, wcag: () => 21 } },
  });
  const selector = ':root[data-ui-contrast="high"] #hud-lap';
  assert.equal(decl(cssRules(sheet.textContent), selector, "background-color"), "white");
  H.colors.save("lap-fill", "#deedde");
  assert.equal(sheet.textContent.includes(selector + " {"), false);
  assert.equal(H.colors.value("tower-text"), "#000000");
});

test("Arrange HUD event colors persist independently and reset one state at a time", () => {
  const sheet = {};
  const { H, written } = load({}, { editor: true, doc: { createElement: () => sheet, head: { appendChild() {} } } });
  const flags = H.colors.options("flag");
  for (const [index, kind] of ["yellow", "vsc", "sc", "red", "blue"].entries()) {
    const selector = kind === "blue" ? '#hud-flag[data-flag="blue"]' : "#hud-flag.flag-" + kind;
    for (const [part, property, color] of [
      ["fill", "background-color", "#12345" + index],
      ["text", "color", "#abcde" + index],
    ]) {
      const option = flags.find(flag => flag.id === "flag-" + kind + "-" + part);
      H.colors.save(option.id, color);
      assert.equal(decl(cssRules(sheet.textContent), selector, property), color + " !important");
    }
  }
  H.colors.save("energy-text", "#112233");
  H.colors.save("energy-deploy-text", "#ff8800");
  const energyRules = cssRules(sheet.textContent);
  assert.equal(decl(energyRules, "#hud-energy .hud-energy-label", "color"), "#112233 !important");
  assert.equal(decl(energyRules, '#hud-energy[data-ers="deploy"] .hud-energy-label', "color"), "#ff8800 !important");
  H.colors.save("flag-yellow-fill", "#abcdef");
  H.colors.save("map-armed", "#123456");
  const restored = load(written, { editor: true }).H.colors;
  assert.equal(restored.value("flag-yellow-fill"), "#abcdef");
  restored.save("flag-yellow-fill", null);
  assert.equal(restored.value("flag-yellow-fill"), undefined);
  assert.equal(restored.value("map-armed"), "#123456");
});

test("Arrange HUD offers independent readout colors through its saved appearance draft", () => {
  const sheet = {};
  const { H, written } = load({}, { editor: true, doc: { createElement: () => sheet, head: { appendChild() {} } } });
  const cases = [
    ["gaps", "gaps-ahead-text", "#hud-gap-ahead:not([data-ghost])", "color"],
    ["gaps", "gaps-behind-fill", "#hud-gap-behind:not([data-ghost])", "background-color"],
    ["sectors", "sectors-label", "#hud-sectors .sec-lbl", "color"],
    ["rel", "rel-rival-gap", '#hud-rel > div:not([data-self]) [data-k="gap"]', "color"],
    ["announce", "announce-badge-fill", "#announce-num", "background-color"],
    ["damage", "damage-outline", "#hud-damage [data-part]", "stroke"],
    ["limits", "limits-dots", "#hud-limits .limits-dots", "color"],
    ["limits", "limits-stripe", "#hud-limits:not(.limits-warn, .limits-hot)", "border-left-color"],
    ["limits", "limits-warn-stripe", "#hud-limits.limits-warn", "border-left-color"],
    ["limits", "limits-hot-stripe", "#hud-limits.limits-hot", "border-left-color"],
    ["camera", "camera-fill", ":root", "--hud-camera-fill"],
    ["camera", "camera-text", ":root", "--hud-camera-text"],
    ["camera", "camera-border", ":root", "--hud-camera-border"],
    ["pause", "pause-fill", ":root", "--hud-pause-fill"],
    ["pause", "pause-text", ":root", "--hud-pause-text"],
    ["pause", "pause-border", ":root", "--hud-pause-border"],
  ];
  H.colors.preview({});
  for (const [element, id, selector, property] of cases) {
    assert.ok(H.colors.options(element).some(option => option.id === id), id);
    H.colors.save(id, "#abcdef");
    assert.equal(decl(cssRules(sheet.textContent), selector, property), "#abcdef !important");
  }
  assert.equal(written.hudColors, undefined);
  H.colors.finish(true);
  const restored = load(written, { editor: true }).H.colors;
  for (const [, id] of cases) assert.equal(restored.value(id), "#abcdef");
  restored.save("announce-badge-fill", null);
  assert.equal(restored.value("announce-badge-fill"), undefined);
  assert.equal(restored.value("damage-outline"), "#abcdef");
  restored.preview({ "pause-border": null, "limits-hot-stripe": "#012345" });
  assert.equal(restored.value("pause-border"), undefined);
  assert.equal(restored.value("limits-hot-stripe"), "#012345");
  restored.finish(false);
  assert.equal(restored.value("pause-border"), "#abcdef");
  assert.equal(restored.value("limits-hot-stripe"), "#abcdef");
});

test("panel layouts preview independently, reset to Auto and preserve legacy Relative detail", () => {
  const body = { dataset: {} };
  const before = { hudElements: { speed: "off", relDetail: "full", panelLayouts: { damage: "stacked", limits: "unknown" } } };
  const { H, written } = load(before, { editor: true, doc: { body } });
  const layouts = H.colors.panels;
  assert.equal(layouts.value("rel"), "full");
  assert.equal(layouts.value("limits"), "auto");
  assert.equal(body.dataset.hudPanelLayout, "damage-stacked rel-full");
  layouts.preview({ damage: "auto", rel: "near" });
  assert.equal(body.dataset.hudPanelLayout, "rel-near");
  assert.equal(body.dataset.hudRelLayout, "near");
  assert.equal(written.hudElements, before.hudElements);
  layouts.preview({});
  assert.equal(body.dataset.hudPanelLayout, "damage-stacked rel-full");
  layouts.save({ damage: "diagram", rel: "near", strat: "next" });

  assert.equal(written.hudElements.relDetail, undefined);
  assert.equal(written.hudElements.speed, "off");
  assert.deepEqual({ ...written.hudElements.panelLayouts }, { damage: "diagram", rel: "near", strat: "next" });
  const restored = load(written, { editor: true }).H.colors.panels;
  assert.equal(restored.value("strat"), "next");
  assert.equal(restored.value("rel"), "near");
  restored.save({ rel: "auto" });
  assert.equal(restored.value("rel"), "auto");
  assert.equal(restored.value("damage"), "diagram");
});

test("driving view defaults preserve saved panel overrides and can be previewed without a write", () => {
  const before = { hudElements: { panelLayouts: { damage: "diagram" } } };
  const { H, written } = load(before, { editor: true });
  const layouts = H.colors.panels;
  layouts.preview({ view: "race" });
  assert.equal(layouts.mode("damage"), "diagram");
  assert.equal(layouts.mode("rel"), "near");
  assert.equal(layouts.value("rel"), "view-default");
  assert.equal(written.hudElements, before.hudElements);
  layouts.save({ view: "race", damage: "view-default" });
  layouts.preview({});
  assert.equal(layouts.mode("damage"), "compact");
  assert.deepEqual({ ...written.hudElements.panelLayouts }, { view: "race" });
  layouts.save({ view: "trial", limits: "auto" });
  assert.equal(layouts.mode("limits"), "auto");
  assert.equal(layouts.mode("tower"), "trial");
  assert.equal(layouts.mode("rel"), "auto");
});

test("each HUD element and race button supports an independent format", () => {
  const formats = {
    tower: "two-rows", map: "dim", gaps: "tight", sectors: "columns", limits: "badge",
    flag: "wrap", mirror: "outline", announce: "readable", gearbox: "inline", speed: "stacked",
    energy: "gauge", tyre: "stacked", ot: "badge", aero: "badge", bb: "badge", damage: "wrap",
    rel: "detail", strat: "stacked", finish: "wide", inputs: "values", camera: "pill", pause: "round",
  };
  const body = { dataset: {} };
  const initial = { hudElements: { speed: "off", panelLayouts: { damage: "compact", view: "race" } } };
  const { H, written } = load(initial, { editor: true, doc: { body } });
  const layouts = H.colors.panels;
  assert.deepEqual(Object.keys(formats), [...H.ELEMENTS.map(row => row[0]), "camera", "pause"]);
  for (const [id, format] of Object.entries(formats)) {
    assert.ok(layouts.choices(id).some(([value]) => value === format), id);
  }
  layouts.preview(formats);
  const tokens = body.dataset.hudPanelLayout.split(" ");
  assert.deepEqual(tokens.sort(), Object.entries(formats).map(([id, format]) => id + "-" + format).sort());
  assert.equal(written.hudElements, initial.hudElements);
  layouts.preview({});
  assert.equal(layouts.value("damage"), "compact");
  assert.equal(layouts.value("camera"), "auto");

  layouts.save({ ...formats, missing: "square" });
  assert.deepEqual({ ...written.hudElements.panelLayouts }, { ...formats, view: "race" });
  assert.equal(written.hudElements.speed, "off");
  const restored = load(written, { editor: true }).H.colors.panels;
  restored.save({ camera: "auto", damage: "view-default", pace: "unknown" });
  assert.equal(restored.value("camera"), "auto");
  assert.equal(restored.value("pause"), "round");
  assert.equal(restored.value("damage"), "view-default");
  assert.equal(restored.mode("damage"), "compact");
  restored.preview({ view: "custom", damage: "view-default" });
  assert.equal(restored.value("damage"), "auto");
});

test("HUD panel dimensions and type round-trip independently in their profile and camera", () => {
  const { H, written, els } = load();
  const id = "rel";
  H.set(id, { width: 45, textSize: 150, minHeight: 16 }, "other", "standard");
  const card = els["#hud-rel"];
  assert.equal(card.props["--hl-type"], "1.5");
  assert.equal(card.props["--hl-width"], "calc(45vw / var(--hud-z, 1))");
  assert.equal(card.props["--hl-height"], "calc(16vh / var(--hud-z, 1))");
  const recovered = load(written).H;
  assert.equal(recovered.get(id, "other", "standard").textSize, 150);
  assert.equal(recovered.get(id, "other", "standard").s, 100);
  assert.equal(recovered.get(id, "helmet", "standard").width, undefined);
  assert.equal(recovered.get(id, "other", "broadcast").width, undefined);
  assert.equal(H.set(id, {width: 10000}).width, 95);
  assert.equal(H.set(id, {textSize: "broken"}).textSize, 150);
  H.set("mirror", { width: 50 });
  assert.equal(H.get("mirror").width, undefined);
  H.resetEl(id, "other", "standard");
  assert.equal(card.props["--hl-type"], undefined);
  assert.equal(card.props["--hl-height"], undefined);
  assert.equal(card.props["--hl-width"], undefined);
});

// UI matrix 2026-11-25 row 2: Bryce's phone (852×393 landscape, his export: UI SIZE 70, BUTTON 143), chase cam.
// The detached bottom chips hang from the screen centre and the bottom home (css/hud.css [data-hl-bottom]); an
// offset is a share of the screen. Boxes measured by hud-survey --device bryce-852x393 --cam chase on this tree:
// the bottom home sits at y 361, the gearbox stays in the cluster, and the steer / OT-AERO button columns bound the lane.
// Chip widths are the WIDEST labels (hud.js): "OVERTAKE 0.50 MJ" and "STRAIGHT MODE", scaled per character from
// the measured "OT · LAP 1" (90.7 px) and "AERO 320m" (106.9 px) past a 27 px padding + stripe.
test("the chase phone seed keeps SPEED, ERS, OT and AERO off each other and the controls at Bryce's 852×393", () => {
  const { H } = load({}, true);
  const W = 852, Hh = 393, HOME = 361, PAD = 27;
  const wide = (measured, chars, widest) => PAD + (measured - PAD) / chars * widest;
  const sizes = { speed: [78.9, 40], energy: [132, 15.2], ot: [wide(90.7, 10, 16), 36], aero: [wide(106.9, 9, 13), 36] };
  const rect = (id) => {
    const e = H.get(id, "other"), [w, h] = sizes[id], cx = W / 2 + e.x * W / 100, b = HOME + e.y * Hh / 100;
    return { id, l: cx - w / 2, r: cx + w / 2, t: b - h, b };
  };
  const boxes = ["speed", "energy", "ot", "aero"].map(rect).concat({ id: "gearbox", l: 406.7, r: 466, t: 309.1, b: 352.3 });
  for (const a of boxes) {
    assert.ok(a.l >= 284.9 + 4 && a.r <= 593.2 - 4, `${a.id} ${a.l.toFixed(1)}..${a.r.toFixed(1)} clears the steer and button columns`);
    assert.ok(a.b <= Hh, `${a.id} stays on screen`);
    for (const b of boxes) if (a !== b) {
      const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l), oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
      assert.ok(ox <= 0 || oy <= 0, `${a.id} × ${b.id} overlap ${ox.toFixed(1)}×${oy.toFixed(1)} px`);
    }
  }
  const sp = rect("speed"), gb = boxes[4];
  assert.ok(sp.l >= gb.r && sp.b > gb.t, "SPEED has its own lane beside the gearbox");
});

test("a stored chase chip still at the retired 11-20 seed takes today's seed; a moved one keeps its spot", () => {
  const old = { speed: { x: 9.474031690140844, y: 2.038273960983889, s: 100 }, ot: { x: -5.247454576089348, y: -0.16698473282442747, s: 100 },
    aero: { x: 19.800224960876363, y: 3.9042620865139805, s: 100 }, energy: { x: 5.41006455399061, y: -11.279397823731712, s: 101.53846153846153 } };
  const moved = { x: 1, y: 2, s: 100 };
  const raw = { hudLayout: { v: 4, standard: { other: { ...old, tower: { x: 0, y: 0, s: 80 }, aero: moved } } } };
  const fresh = load({}, true).H, { H } = load(raw, true);
  for (const id of ["speed", "ot", "energy"]) assert.deepEqual({ ...H.get(id, "other") }, { ...fresh.get(id, "other") }, id);
  assert.notDeepEqual({ ...H.get("ot", "other") }, old.ot);
  assert.deepEqual({ ...H.get("aero", "other") }, moved);
  assert.deepEqual({ ...load(raw).H.get("ot", "other") }, old.ot, "a desktop store is never reseeded");
});

// UI matrix 2026-11-25 row 3: white on a 26 % --you wash read 2.77:1. The player row is HUD --bg ink on solid --you.
test("the RELATIVE player row reaches 4.5:1 in every --you palette", () => {
  const rule = CSS.match(/#hud-rel > div\[data-self\] \{([^}]*)\}/);
  assert.ok(rule, "the player-row rule exists");
  assert.match(rule[1], /background:\s*var\(--you\)/);
  assert.match(rule[1], /color:\s*var\(--bg\)/);
  const tokens = fs.readFileSync(path.join(ROOT, "css/tokens.css"), "utf8");
  const hudBg = tokens.match(/:is\(#hud, #announce, #game-metrics, #pm-hud-sample > \*\) \{[^}]*--bg:\s*(#[0-9a-f]{6})/i)[1];
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const yous = [...tokens.matchAll(/--you:\s*(#[0-9a-f]{6})/gi)].map((m) => m[1]);
  assert.ok(yous.length >= 3);
  for (const you of yous) {
    const [a, b] = [lum(you), lum(hudBg)].sort((p, q) => q - p);
    assert.ok((a + 0.05) / (b + 0.05) >= 4.5, `${hudBg} on ${you}`);
  }
});

// #6476: portrait chase (Bryce's export, UI SIZE 70; UI 100 paints smaller chips). Boxes from hud-survey
// --device bryce-393x852 --cam chase: bottom home 46 px up, chips centred on the screen's middle; the steer pair is
// pinned left (x 16..220.5, 146 px tall), the pedal column right (103 px in); the gearbox and tyre plate stay in the
// cluster on the centre line. Chip widths are the WIDEST labels, scaled as in the landscape test above. Other
// portrait phones carry the same pixel controls at other widths, so the shares must hold across them.
test("the portrait chase seed keeps SPEED, ERS, OT and AERO off each other, the gearbox and the controls (360-430 wide)", () => {
  const ctx = { window: { innerWidth: 393, innerHeight: 852 } };
  const { H } = load({}, { phone: true, ctx });
  const PAD = 27, wide = (measured, chars, widest) => PAD + (measured - PAD) / chars * widest;
  const sizes = { speed: [73.3, 37], energy: [132, 14.2], ot: [wide(90.7, 10, 16), 36], aero: [wide(106.9, 9, 13), 36] };
  for (const [W, Hh] of [[360, 780], [375, 812], [393, 852], [430, 932]]) {
    ctx.window.innerWidth = W; ctx.window.innerHeight = Hh;
    const HOME = Hh - 46, mid = W / 2;
    const rect = (id) => {
      const e = H.get(id, "other"), [w, h] = sizes[id], cx = mid + e.x * W / 100, b = HOME + e.y * Hh / 100;
      return { id, l: cx - w / 2, r: cx + w / 2, t: b - h, b };
    };
    const chips = ["speed", "energy", "ot", "aero"].map(rect);
    const fixed = [{ id: "gearbox", l: mid - 34, r: mid + 34, t: Hh - 240, b: Hh - 160.2 }, { id: "tyre", l: mid - 34, r: mid + 34, t: Hh - 302, b: Hh - 244 },
      { id: "steer", l: 16, r: 220.5, t: Hh - 146.2, b: Hh - 50 }, { id: "pedals", l: W - 103.1, r: W - 16, t: Hh - 533.5, b: Hh - 50 },
      { id: "strat", l: 7.3, r: 156.1, t: 295.4, b: 356 }];
    const boxes = chips.concat(fixed);
    for (const a of chips) {
      assert.ok(a.l >= 4 && a.r <= W - 4 && a.b <= Hh, `${W}: ${a.id} stays on screen`);
      for (const b of boxes) if (a !== b) {
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l), oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        assert.ok(ox <= 0 || oy <= 0, `${W}: ${a.id} × ${b.id} overlap ${ox.toFixed(1)}×${oy.toFixed(1)} px`);
      }
    }
  }
  ctx.window.innerWidth = 852; ctx.window.innerHeight = 393;
  assert.deepEqual({ ...H.get("speed", "other") }, { x: 10.04, y: -2.29, s: 100 }, "landscape keeps its own lane");
});

test("a rotation re-paints the chase chips with the new screen's seed", () => {
  const handlers = [];
  const ctx = { setTimeout: () => 0, clearTimeout() {}, window: { innerWidth: 852, innerHeight: 393, addEventListener: (type, fn, opts) => { if (type === "resize" && !(opts && opts.capture)) handlers.push(fn); } } };
  const { els } = load({}, { phone: true, ctx });
  const x = () => els["#hud-speed"].props["--hl-x"];
  assert.equal(x(), "10.04");
  assert.equal(handlers.length, 1, "one resize listener");
  ctx.window.innerWidth = 393; ctx.window.innerHeight = 852; handlers[0]();
  assert.equal(x(), "-20", "portrait seed painted");
  ctx.window.innerWidth = 852; ctx.window.innerHeight = 393; handlers[0]();
  assert.equal(x(), "10.04", "landscape seed painted again");
});

// #15225: iOS can fire resize with the pre-rotation sizes and nothing once the new ones land.
function rotationPage() {
  const resize = [], media = [], timers = new Map();
  let id = 0, fits = 0;
  const orientation = { matches: false, addEventListener: (type, fn) => { if (type === "change") media.push(fn); } };
  const ctx = {
    setTimeout: (fn) => { timers.set(++id, fn); return id; }, clearTimeout: (t) => { timers.delete(t); },
    GameHud: { invalidateFit() { fits++; } },
    window: { innerWidth: 852, innerHeight: 393,
      matchMedia: (q) => (/orientation/.test(q) ? orientation : { matches: false }),
      addEventListener: (type, fn, opts) => { if (type === "resize" && !(opts && opts.capture)) resize.push(fn); } },
  };
  const { els } = load({}, { phone: true, ctx });
  timers.clear();   // boot's own deferred work
  return { ctx, timers, x: () => els["#hud-speed"].props["--hl-x"], fits: () => fits,
    resize: () => resize.forEach((fn) => fn()), media: () => media.forEach((fn) => fn()),
    size: (w, h) => { ctx.window.innerWidth = w; ctx.window.innerHeight = h; },
    settle: () => { const due = [...timers.values()]; timers.clear(); due.forEach((fn) => fn()); } };
}

test("a rotation whose sizes land after the last event re-paints the seed once the settle timer runs (#15225)", () => {
  const p = rotationPage();
  assert.equal(p.x(), "10.04");
  p.resize(); p.resize(); p.media();
  assert.equal(p.x(), "10.04", "the page still reports the old sizes");
  assert.equal(p.timers.size, 1, "a new event replaces the timer");
  p.size(393, 852);
  p.settle();
  assert.equal(p.x(), "-20", "portrait seed painted with no further event");
  p.size(852, 393); p.media();
  assert.equal(p.x(), "10.04", "the orientation media change alone re-paints");
});

test("a resize that keeps the orientation adds no apply(), now or after the settle timer (#15225)", () => {
  const p = rotationPage();
  const before = p.fits();
  assert.ok(before > 0, "apply() is counted through GameHud.invalidateFit");
  p.resize(); p.media(); p.settle();
  p.size(844, 390); p.resize(); p.settle();
  assert.equal(p.fits(), before);
});

test("an unmoved chase chip follows the screen's seed both ways; a moved one keeps its spot", () => {
  const ctx = { window: { innerWidth: 852, innerHeight: 393 } };
  const land = load({}, true).H.get("speed", "other");
  const raw = { hudLayout: { v: 4, standard: { other: { tower: { x: 0, y: 0, s: 80 }, speed: { ...land }, aero: { x: 1, y: 2, s: 100 } } } } };
  const { H } = load(raw, { phone: true, ctx });
  assert.deepEqual({ ...H.get("speed", "other") }, { ...land });
  ctx.window.innerWidth = 393; ctx.window.innerHeight = 852;
  const port = { ...H.get("speed", "other") };
  assert.notDeepEqual(port, { ...land }, "a landscape seed entry takes the portrait seed");
  assert.deepEqual({ ...H.get("aero", "other") }, { x: 1, y: 2, s: 100 });
  const back = load({ hudLayout: { v: 4, standard: { other: { speed: port } } } }, { phone: true, ctx: { window: { innerWidth: 852, innerHeight: 393 } } }).H;
  assert.deepEqual({ ...back.get("speed", "other") }, { ...land }, "a portrait seed entry takes the landscape seed");
  ctx.window.innerWidth = 820; ctx.window.innerHeight = 1180;
  assert.deepEqual({ ...H.get("speed", "other") }, { ...land }, "a portrait tablet keeps the landscape seed");
});

// #11192: the portrait helmet seed. Boxes [l, t, r, b] from the probe on bryce-393x852 (helmet cam, touch, tip 3e646b3e):
// LIMITS painted 67.8,129.5 → 94.8,141.3 at the landscape x -73.9, so its unmoved right edge sits at 94.8 + 73.9 % of 393.
test("the portrait helmet seed moves LIMITS off the minimap and keeps every other helmet piece (#11192)", () => {
  const ctx = { window: { innerWidth: 393, innerHeight: 852 } };
  const { H } = load({}, { phone: true, ctx });
  const land = load({}, true).H.get("limits", "helmet");
  const W = 393, r0 = 94.8 - land.x * W / 100, e = H.get("limits", "helmet");
  assert.deepEqual({ ...e }, { x: -21.68, y: -11.64, s: 60 }, "the size the probe measured, one row up off the camera button (#16199)");
  const up = (e.y + 9.446883262265425) * 852 / 100;
  const lim = { l: r0 + e.x * W / 100 - 27, t: 129.5 + up, r: r0 + e.x * W / 100, b: 141.3 + up };
  const fixed = { map: [2.7, 135.5, 88.5, 221.3], tower: [109, 78, 287, 106], mirror: [118, 118, 234, 151],
    gaps: [106, 173, 159, 188], tyre: [256, 163, 334, 183], sectors: [361, 163, 393, 210] };
  assert.ok(lim.l >= 4 && lim.r <= W - 4, "LIMITS stays on screen");
  for (const [id, [l, t, r, b]] of Object.entries(fixed)) {
    const ox = Math.min(lim.r, r) - Math.max(lim.l, l), oy = Math.min(lim.b, b) - Math.max(lim.t, t);
    assert.ok(ox <= 0 || oy <= 0, `LIMITS × ${id} overlap ${ox.toFixed(1)}×${oy.toFixed(1)} px`);
  }
  for (const id of ["tower", "map", "gaps", "flag"]) {   // announce has its own upright row (#16489)
    assert.deepEqual({ ...H.get(id, "helmet") }, { ...load({}, true).H.get(id, "helmet") }, `${id} keeps the landscape seed`);
  }
  const raw = { hudLayout: { v: 4, standard: { helmet: { limits: { ...land } } } } };
  assert.deepEqual({ ...load(raw, { phone: true, ctx }).H.get("limits", "helmet") }, { ...e }, "an unmoved landscape seed takes the portrait seed");
  const back = load({ hudLayout: { v: 4, standard: { helmet: { limits: { ...e } } } } }, { phone: true, ctx: { window: { innerWidth: 852, innerHeight: 393 } } }).H;
  assert.deepEqual({ ...back.get("limits", "helmet") }, { ...land }, "an unmoved portrait seed takes the landscape seed");
  const moved = { x: -50, y: 3, s: 60 };
  assert.deepEqual({ ...load({ hudLayout: { v: 4, standard: { helmet: { limits: moved } } } }, { phone: true, ctx }).H.get("limits", "helmet") }, moved, "a moved LIMITS keeps its spot");
});

// #16171: at 60 % the helmet TYRES plan line read 11 px and LIMITS 15 px on a sideways phone. Upright keeps 60 %.
test("#16171: sideways helmet TYRES and LIMITS are 80 %, upright keeps 60 %, and only an untouched save follows", () => {
  const old = { limits: { x: -73.8935348200313, y: -9.446883262265425, s: 60 }, tyre: { x: 18.309859154929573, y: -80.22689091987381, s: 60 } };
  const upright = { limits: { x: -21.68, y: -11.64, s: 60 }, tyre: { x: 31.16, y: -61.52, s: 60 } };   // places: #16199
  const land = { window: { innerWidth: 852, innerHeight: 393 } }, port = { window: { innerWidth: 393, innerHeight: 852 } };
  const get = (id, ctx, entry) => ({ ...load(entry ? { hudLayout: { v: 4, standard: { helmet: { [id]: entry } } } } : {}, { phone: true, ctx }).H.get(id, "helmet") });
  for (const id of ["limits", "tyre"]) {
    const fresh = get(id, land);
    assert.equal(fresh.s, 80, id + " sideways size");
    assert.deepEqual(get(id, port), upright[id], id + " upright seed");
    assert.deepEqual(get(id, land, old[id]), fresh, id + ": an old untouched save takes the new size");
    assert.deepEqual(get(id, port, old[id]), upright[id], id + ": the old sideways seed reads as the upright one when upright");
    assert.deepEqual(get(id, port, fresh), upright[id], id + ": today's sideways seed too");
    assert.deepEqual(get(id, land, upright[id]), fresh, id + ": turned back sideways");
    for (const own of [{ ...old[id], x: old[id].x + 5 }, { ...old[id], s: 70 }]) {
      assert.deepEqual(get(id, land, own), own, id + ": a moved or resized label stays put");
      assert.deepEqual(get(id, port, own), own, id + ": also upright");
    }
  }
});

// Boxes from hud-mock at 852x393, default settings, in px.
test("#16171: the 80 % helmet labels clear their neighbours at 852x393", () => {
  const { H } = load({}, { phone: true, ctx: { window: { innerWidth: 852, innerHeight: 393 } } });
  const t = H.get("tyre", "helmet"), l = H.get("limits", "helmet");
  // Painted at tyre x -23 y -77: 191,37.5 -> 295,80.4. LIMITS at x -73.89 y -10.7: 67.5,132.7 -> 153.4,152.5.
  const at = ([x0, y0, x1, y1], e, x, y) => { const dx = (e.x - x) * 8.52, dy = (e.y - y) * 3.93; return [x0 + dx, y0 + dy, x1 + dx, y1 + dy]; };
  const boxes = { tyre: at([191, 37.5, 295, 80.4], t, -23, -77), limits: at([67.5, 132.7, 153.4, 152.5], l, -73.8935348200313, -10.7) };
  const fixed = { map: [59, 18.7, 169, 128.7], gaps: [174.7, 16.6, 262.9, 33.5], tower: [300.3, 13.7, 559.7, 51.3], mirror: [355.3, 70.9, 496.8, 111.3],
    gearbox: [500.8, 103.4, 560.1, 149], radio: [63, 156.5, 221.6, 187], steer: [71, 247, 285, 350], camera: [652.5, 8, 735, 52] };
  for (const [id, b] of Object.entries(boxes)) {
    assert.ok(b[0] >= 59 && b[2] <= 793 && b[1] >= 4, id + " is inside the safe area");
    for (const [other, f] of Object.entries(fixed)) {
      const gap = Math.max(f[0] - b[2], b[0] - f[2], f[1] - b[3], b[1] - f[3]);
      assert.ok(gap >= 3.9, `${id} x ${other}: ${gap.toFixed(1)} px`);
    }
  }
});

test("#16171: the compact DAMAGE chip is two lines at most on a sideways phone, and only there", () => {
  const rules = cssRules(CSS), chip = 'body[data-shape="wide"]:not(.desktop) #hud-damage[data-col-compact]:not([data-hl-v4])';
  assert.deepEqual(rules.filter((r) => r.selector.startsWith(chip)).map((r) => r.context.at(-1)),
    Array(2).fill("@media (max-width: 1000px)"), "no sideways tablet at any UI SIZE");
  assert.equal(decl(rules, chip, "width"), "max-content", "the longest line sets the width, not 96 px");
  assert.equal(decl(rules, chip + " [data-dmg-text]", "white-space"), "pre", "only that break makes a line");
  assert.match(decl(rules, "#hud-damage[data-col-compact]", "width"), /^calc\(96px/, "every other screen keeps its width");
});

// #7239 member 2: a drag or pinch frame in ARRANGE HUD (set(…, live, paintOnly)) writes the --hl-* vars and reads no
// layout: fit()'s edge clamp and phone pack (rects, getComputedStyle) run once when the gesture ends.
test("an ARRANGE HUD gesture frame paints the --hl-* vars without a layout read; the full fit runs after (#7239)", () => {
  let rects = 0, styles = 0;
  const attrs = { "data-hud-arrange": "" };
  const body = { hasAttribute: (k) => k in attrs, setAttribute() {}, toggleAttribute() {}, classList: { contains: () => false } };
  const counted = () => {
    const el = fakeEl();
    el.getBoundingClientRect = () => { rects++; return { left: 10, top: 10, right: 60, bottom: 40, width: 50, height: 30 }; };
    return el;
  };
  const els = {};
  const { H } = load({}, {
    phone: true,
    doc: { body, documentElement: {}, querySelector: (sel) => (els[sel] || (els[sel] = counted())), querySelectorAll: () => [] },
    ctx: { window: { innerWidth: 852, innerHeight: 393 }, getComputedStyle: () => { styles++; return { getPropertyValue: () => "" }; } },
  });
  H.set("map", { x: 1 }, "other", undefined, true);
  assert.ok(rects + styles > 0, "harness: an ordinary live set runs fit()'s reads");
  rects = 0; styles = 0;
  for (let x = 2; x <= 6; x++) H.set("map", { x }, "other", undefined, true, true);
  assert.equal(rects, 0, "no getBoundingClientRect per gesture frame");
  assert.equal(styles, 0, "no getComputedStyle per gesture frame");
  assert.equal(els["#minimap"].props["--hl-x"], "6", "every frame still paints");
  H.fit();
  assert.ok(rects + styles > 0, "the owed fit measures once at the end");
  delete attrs["data-hud-arrange"];
  rects = 0; styles = 0;
  H.set("map", { x: 7 }, "other", undefined, true, true);
  assert.ok(rects + styles > 0, "outside ARRANGE HUD the flag is ignored: the fit still runs");
});

// #7403 row 2: --hl-x is spent as 1vw of the layout viewport (documentElement.clientWidth).
// iOS innerWidth is the visual viewport and can disagree. The clamp must land on the bound.
test("fit clamp spends the pixel correction against the layout viewport, not innerWidth (#7403)", () => {
  const layoutW = 852, layoutH = 393, innerW = 400, innerH = 300, gap = 4;
  const bound = layoutW - gap;
  const props = {}, attrs = { "data-hl": "" };
  const aero = {
    props, attrs,
    style: { setProperty(k, v) { props[k] = v; }, removeProperty(k) { delete props[k]; }, getPropertyValue(k) { return props[k] || ""; } },
    setAttribute(k, v) { attrs[k] = v; }, removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
    // CSS: translate uses --hl-x * 1vw, and 1vw is the layout width. At the shipped +30 the chip is 20px past the clamp.
    getBoundingClientRect() {
      const x = 788 + (parseFloat(props["--hl-x"] || 30) - 30) / 100 * layoutW;
      return { left: x, right: x + 80, top: 100, bottom: 130, width: 80, height: 30 };
    },
  };
  const blank = { style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => "" }, setAttribute() {}, removeAttribute() {}, hasAttribute: () => false };
  const ctx = {
    console, window: { innerWidth: innerW, innerHeight: innerH },
    document: {
      readyState: "complete", documentElement: { clientWidth: layoutW, clientHeight: layoutH },
      getElementById: () => null, addEventListener() {},
      body: { classList: { contains: (c) => c === "desktop" } },
      querySelector: (sel) => (sel === "#hud-aero" ? aero : blank),
    },
    GameStore: { store: { get: (k, d) => d, set() { throw new Error("fit must not persist"); } } },
  };
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;", ctx, { filename: absSrc("js/ui/hud-layout.js") });
  ctx.HudLayout.setCam("cockpit");
  ctx.HudLayout.fit();
  const right = aero.getBoundingClientRect().right;
  assert.ok(Math.abs(right - bound) < 0.1, "clamped edge " + right + " lands on " + bound + " (layout " + layoutW + ", inner " + innerW + ")");
});

// #7403 row 14: one write pass, then one read pass. A read between pieces forces a layout per chip.
test("fit writes every clamped piece before it reads a box (#7403)", () => {
  const mk = () => {
    const props = {}, attrs = { "data-hl": "" };
    return {
      props,
      style: {
        setProperty(k, v) {
          props[k] = v;
          if (!sawRead && (k === "--hl-x" || k === "--hl-y" || k === "--hl-o")) writesBeforeRead++;
        },
        removeProperty(k) { delete props[k]; }, getPropertyValue(k) { return props[k] || ""; },
      },
      setAttribute(k, v) { attrs[k] = v; }, removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
      getBoundingClientRect() {
        if (!sawRead) { sawRead = true; atFirstRead = writesBeforeRead; }
        return { left: 40, right: 120, top: 40, bottom: 80, width: 80, height: 40 };
      },
    };
  };
  let writesBeforeRead = 0, sawRead = false, atFirstRead = 0;
  const ot = mk(), aero = mk();
  const ctx = {
    console, window: { innerWidth: 1000, innerHeight: 600 },
    document: {
      readyState: "complete", documentElement: { clientWidth: 1000, clientHeight: 600 },
      getElementById: () => null, addEventListener() {},
      body: { classList: { contains: (c) => c === "desktop" } },
      querySelector: (sel) => (sel === "#hud-ot" ? ot : sel === "#hud-aero" ? aero : null),
    },
    GameStore: { store: { get: (k, d) => d, set() {} } },
  };
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;", ctx, { filename: absSrc("js/ui/hud-layout.js") });
  ctx.HudLayout.setCam("cockpit");
  writesBeforeRead = 0; sawRead = false; atFirstRead = 0;
  ctx.HudLayout.fit();
  assert.equal(atFirstRead, 6, "both chips' --hl-x/--hl-y/--hl-o are written before either box is read");
});

test("hud-layout ctrlRects and clearReadouts read desktop tier through Dom.isDesktop (#7904)", () => {
  const lay = fs.readFileSync(path.join(ROOT, "js/ui/hud-layout.js"), "utf8");
  assert.doesNotMatch(lay, /has\("desktop"\)/, "body.desktop is not queried via has()");
  const vis = lay.match(/function visibleRects\([\s\S]*?\n  \}/);
  assert.ok(vis, "visibleRects is present");
  assert.match(vis[0], /Dom\.isDesktop\(doc\)/, "visibleRects skips touch buttons on desktop through Dom");
  const clear = lay.match(/function clearReadouts\([\s\S]*?\n  \}/);
  assert.ok(clear, "clearReadouts is present");
  assert.match(clear[0], /!Dom\.isDesktop\(doc\)/, "clearReadouts broadcast map path keys off Dom");
});

const PHONE_CONSTS = EDITOR.match(/  const PHONE_HELMET = \{[\s\S]*?\n  \};\n  const PHONE_BUTTONS = \{[\s\S]*?\n  \};/)[0];
const PHONE_PRESET_HELPERS = EDITOR.match(/  function offsetPhoneHud\(helmet, ids, pixels\) \{[\s\S]*?\n  \}\n\n  function phoneHelmetPreset\(side\) \{[\s\S]*?\n  function sameStock\(a, b\) \{[\s\S]*?\n  \}/)[0];
const APPLY_PHONE_PRESET = EDITOR.match(/function applyPhonePreset\(store\) \{[\s\S]*?\n  \}/)[0];

function bootPhoneApply({ disk = new Map(), desktop = false, island = null } = {}) {
  const stored = {};
  for (const [k, v] of disk) stored[k.replace(/^apex26\./, "")] = JSON.parse(v);
  const cls = new Set(desktop ? ["desktop"] : []);
  const { ctx, written } = load(stored, {
    phone: true,
    doc: {
      body: { classList: { contains: (c) => cls.has(c) } },
      ...(island ? { documentElement: { getAttribute: (n) => (n === "data-hud-island" ? island : null) } } : {}),
    },
  });
  ctx.DockLayout = { load: () => ctx.GameStore.store.get("dockLayout") || { buttons: { controls: {} } } };
  ctx.SettingsExport = {
    FORMAT: "apex26-settings-v1",
    applySettings(file) {
      const layout = file?.settings?.hud?.hudLayout;
      if (layout) store.set("hudLayout", layout);
      if (file?.settings?.hud?.hudIslandLayout) store.set("hudIslandLayout", file.settings.hud.hudIslandLayout);
      if (file?.settings?.display?.hudBtnScale) store.set("hudBtnScale", file.settings.display.hudBtnScale);
      if (file?.settings?.display?.hudBtnShape) store.set("hudBtnShape", file.settings.display.hudBtnShape);
      if (file?.settings?.driving?.dockLayout) store.set("dockLayout", file.settings.driving.dockLayout);
      ctx.lastApply = file;
      return { ok: true, applied: 5 };
    },
  };
  loadDom(ctx);
  vm.runInContext(PHONE_CONSTS + "\n" + PHONE_PRESET_HELPERS + "\n" + APPLY_PHONE_PRESET + "; this.applyPhonePreset = applyPhonePreset;", ctx,
    { filename: absSrc("js/ui/hud-layout-editor.js") });
  const store = ctx.GameStore.store;
  return { applyPhonePreset: () => ctx.applyPhonePreset(store), disk, store, ctx, written };
}

const SHIPPED_SPEED = { x: -10.88, y: -13.99, s: 100 };
// The stored Shared map uses the browser-safe position.
const PHONE_MAP = { x: -5.2887323 + 35.10 * 100 / 852, y: 0, s: 135.9375, edge: true };
const assertSpeedShipped = (speed, label) => {
  assert.equal(speed?.x, SHIPPED_SPEED.x, label + " x");
  assert.equal(speed?.y, SHIPPED_SPEED.y, label + " y");
  assert.equal(speed?.s, SHIPPED_SPEED.s, label + " s");
};

/** Right-anchored v4 chip: css/hud.css home + --hl-x as 1vw (see #14071). */
function phoneDamageScreenX(entry, W, sar, hudZ = 1) {
  const anchorRight = W - 10 - sar / hudZ;
  const width = entry.width * entry.s / 100 * W / 100 / hudZ;
  const shift = entry.x * W / 100 / hudZ;
  return { left: anchorRight + shift - width, right: anchorRight + shift };
}

test("#14071: PHONE_STANDARD DAMAGE is the aligned phone preset's panel, and both places fit 844x390 and 852x393", () => {
  const phoneWindows = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/phone-windows.json"), "utf8")).windows;
  const { H, ctx } = load({}, { phone: true, editor: true });
  const shipped = { ...H.get("damage", "helmet") }, aligned = { ...ctx.HudLayoutEditor.phoneHelmetPreset().damage };
  // The same panel in two places: the preset also moves BOOST down and TYRES beside the camera button. At the shipped
  // button sizes the preset's place is on BOOST (#16199), so the seed differs in place only.
  const panel = ({ x, y, ...rest }) => rest;
  assert.deepEqual(panel(shipped), panel(aligned));
  assert.deepEqual([aligned.x, aligned.y].map((v) => +v.toFixed(3)), [-10.451, -37.583], "the preset keeps its own place");
  const cases = [
    ["w844", phoneWindows.w844.width, phoneWindows.w844.insets.right],
    ["standalone", phoneWindows.standalone.width, phoneWindows.standalone.insets.right],
  ];
  for (const [name, W, sar] of cases) {
    for (const [tag, entry] of [["shipped", shipped], ["preset", aligned]]) {
      const { left, right } = phoneDamageScreenX(entry, W, sar);
      assert.ok(left >= 4, `${name} ${tag}: DAMAGE left ${left} at ${W} wide`);
      assert.ok(right <= W - 4, `${name} ${tag}: DAMAGE right ${right} at ${W} wide`);
    }
  }
});

test("#14071: a stored DAMAGE still on the retired off-screen seed takes today's seed; a moved one keeps its spot", () => {
  const old = { x: 5.001952838449952, y: -24.25296644319203, s: 60 }, moved = { x: -12, y: -30, s: 60 };
  for (const portrait of [false, true]) {
    const src = (portrait ? "UiShape = Object.freeze(Object.assign({}, UiShape, { portraitNarrow: () => true }));\n" : "") + SRC;
    const fresh = load({}, { phone: true, src }).H.get("damage", "helmet");
    assert.ok(fresh.x < 0 && fresh.edge, "today's seed is the edge-anchored preset");
    const raw = (damage) => ({ hudLayout: { v: 4, standard: { helmet: { damage } } } });
    const tag = portrait ? "portrait" : "landscape";
    assert.deepEqual({ ...load(raw(old), { phone: true, src }).H.get("damage", "helmet") }, { ...fresh }, tag + " reseeded");
    assert.deepEqual({ ...load(raw(moved), { phone: true, src }).H.get("damage", "helmet") }, moved, tag + " moved kept");
  }
  assert.deepEqual({ ...load({ hudLayout: { v: 4, standard: { helmet: { damage: old } } } }).H.get("damage", "helmet") }, old,
    "a desktop store is never reseeded");
});

test("#8140 aligned phone preset seeds Standard Helmet, keeps off-preset SPEED and refuses desktop writes", () => {
  const cases = [
    { name: "no saved layout", disk: new Map() },
    { name: "legacy layout without v4", disk: new Map([["apex26.hudLayout", JSON.stringify({ standard: { helmet: { speed: SHIPPED_SPEED }, other: {} } })]]) },
  ];
  for (const { disk } of cases) {
    const snap = new Map(disk);
    const { applyPhonePreset, store } = bootPhoneApply({ disk: snap });
    const result = applyPhonePreset();
    assert.equal(result.ok, true, "phone apply succeeds");
    assert.equal(result.applied, 5);
    const layout = store.get("hudLayout");
    assert.ok(layout?.v === 4 && layout.standard?.helmet, "standard helmet is seeded");
    assertSpeedShipped(layout.standard.helmet.speed, "SPEED stays outside the preset overlay");
    const map = layout.standard.helmet.map;
    assert.equal(map.x, PHONE_MAP.x, "preset map x");
    assert.equal(map.y, PHONE_MAP.y, "preset map y");
    assert.equal(map.s, PHONE_MAP.s, "preset map s");
    assert.equal(map.edge, PHONE_MAP.edge, "preset map edge");
    const reloadDisk = new Map();
    reloadDisk.set("apex26.hudLayout", JSON.stringify(layout));
    const reloaded = bootPhoneApply({ disk: reloadDisk });
    assertSpeedShipped(reloaded.store.get("hudLayout").standard.helmet.speed, "SPEED survives reload");
  }
  const desktopDisk = new Map([["apex26.touchCurve", JSON.stringify(0.5)], ["apex26.hudBtnShape", JSON.stringify("round")]]);
  const beforeDesktop = new Map(desktopDisk);
  const desktop = bootPhoneApply({ disk: desktopDisk, desktop: true });
  const refused = desktop.applyPhonePreset();
  assert.equal(refused.ok, false);
  assert.equal(refused.applied, 0);
  assert.deepEqual(desktopDisk, beforeDesktop, "a refused desktop apply writes nothing");
});

test("reapplying the phone preset updates old stock gaps and steering while preserving edits", () => {
  for (const edited of [false, true]) {
    const gaps = { x: -22.19, y: edited ? 60 : 59.67, s: 64, width: 12.9, textSize: 95, edge: true };
    const steering = { x: edited ? -0.02 : -0.0640284, y: -.12 };
    const helmet = { gaps, mirror: { x: 17, y: 0, s: 100 } };
    const layout = { v: 4, standard: { helmet: {}, other: {} }, byIsland: { right: { standard: { helmet } } } };
    const dock = { buttons: { controls: {} }, byIsland: { left: { buttons: { L: steering } } } };
    const { applyPhonePreset, store } = bootPhoneApply({ disk: new Map([
      ["apex26.hudLayout", JSON.stringify(layout)], ["apex26.dockLayout", JSON.stringify(dock)],
    ]) });
    assert.equal(applyPhonePreset().ok, true);
    const notch = store.get("hudLayout").byIsland.right.standard.helmet;
    assert.equal(notch.gaps.y, edited ? 60 : 0);
    assert.equal(notch.mirror.x, 17);
    const left = store.get("dockLayout").byIsland.left.buttons.L;
    assert.equal(left.x, edited ? steering.x : store.get("dockLayout").buttons.L.x);
    assert.equal(left.y, steering.y);
  }
});

test("reapplying the phone preset refreshes every old stock notch entry and keeps edited ones", () => {
  const ctx0 = bootPhoneApply().ctx;
  vm.runInContext("this.__legacy = legacyPhoneHelmetPreset; this.__fresh = phoneHelmetPreset;", ctx0);
  for (const side of ["left", "right"]) {
    const legacy = JSON.parse(JSON.stringify(ctx0.__legacy(side)));
    const fresh = JSON.parse(JSON.stringify(ctx0.__fresh(side)));
    const edited = { ...legacy.sectors, y: legacy.sectors.y + 1 };
    const helmet = { ...legacy, sectors: edited, mirror: { x: 17, y: 0, s: 100 } };
    const layout = { v: 4, standard: { helmet: {}, other: {} }, byIsland: { [side]: { standard: { helmet } } } };
    const { applyPhonePreset, store } = bootPhoneApply({ disk: new Map([["apex26.hudLayout", JSON.stringify(layout)]]) });
    assert.equal(applyPhonePreset().ok, true);
    const bank = store.get("hudLayout").byIsland[side].standard.helmet;
    for (const id of ["tyre", "damage", "limits", "flag", "gaps"]) {
      assert.deepEqual({ ...bank[id] }, fresh[id], side + " " + id + " takes the new stock");
    }
    assert.deepEqual({ ...bank.sectors }, edited, side + " edited Sectors survives");
    assert.equal(bank.mirror.x, 17, side + " a non-preset entry survives");
  }
});

test("#11885 A3: the phone preset over a v3 blob writes v4 keys only (no v3 key rides along)", () => {
  const layout = { v: 3, standard: { helmet: {}, other: {} }, stale: { keep: true } };
  const { applyPhonePreset, store } = bootPhoneApply({ disk: new Map([["apex26.hudLayout", JSON.stringify(layout)]]) });
  assert.equal(applyPhonePreset().ok, true);
  const out = store.get("hudLayout");
  assert.equal(out.v, 4);
  assert.equal("stale" in out, false, "a v3-only key is dropped, not stamped v4");
  assert.ok(out.standard && out.byIsland, "the preset's own keys are written");
  const v4 = { ...layout, v: 4 };
  const kept = bootPhoneApply({ disk: new Map([["apex26.hudLayout", JSON.stringify(v4)]]) });
  assert.equal(kept.applyPhonePreset().ok, true);
  assert.deepEqual({ ...kept.store.get("hudLayout").stale }, { keep: true }, "a v4 blob keeps its own keys");
});

test("#8141 notch undo restores inherit so only the edited bank is owned", () => {
  const rootAttrs = { "data-hud-island": "right" };
  const bodyAttrs = {};
  const { H, written } = load3({
    stored: { hudLayout: { v: 4, standard: { helmet: { map: { x: 7, y: 0, s: 100 } }, other: {} } } },
    rootAttrs, bodyAttrs,
  });
  const choose = (side) => { bodyAttrs["data-hud-edit-island"] = side; };
  const inherit = () => H.arrangeSnapshot("helmet", "standard")._inherit === 1;
  H.holdArrangePreview(true);
  choose("left");
  assert.ok(inherit(), "Track Map on Notch left starts inheriting Shared");
  const undoLeft = H.arrangeSnapshot("helmet", "standard");
  H.set("map", { s: 130 }, "helmet", "standard", true);
  H.restoreSnapshot("helmet", "standard", undoLeft);
  assert.ok(inherit(), "Undo returns the left bank to inheriting");
  assert.equal(written.hudLayout.byIsland?.left, undefined, "Undo does not own the left bank");

  choose("right");
  const undoRight = H.arrangeSnapshot("helmet", "standard");
  H.set("map", { s: 150 }, "helmet", "standard", true);
  H.restoreSnapshot("helmet", "standard", undoRight);
  assert.ok(inherit(), "pointer-cancel style restore keeps the right bank inheriting");

  choose("right");
  H.set("map", { s: 150 }, "helmet", "standard", true);
  H.holdArrangePreview(false);
  assert.equal(H.commit(), true, "Apply commits the right notch draft");
  assert.equal(written.hudLayout.byIsland?.right?.standard?.helmet?.map?.s, 150, "Apply keeps the right bank owned");
  assert.equal(written.hudLayout.byIsland?.left, undefined, "Apply does not write the untouched left bank");
  assert.equal(H.get("map", "helmet", "standard").s, 150, "right notch still paints its bank");
  choose("left");
  assert.equal(H.get("map", "helmet", "standard").s, 100, "left still tracks Shared before the resize");
  choose("off");
  H.set("map", { s: 110 }, "helmet", "standard", false);
  choose("left");
  assert.equal(H.get("map", "helmet", "standard").s, 110, "a Shared resize moves the inheriting left bank too");
  choose("right");
  assert.equal(H.get("map", "helmet", "standard").s, 150, "the owned right bank keeps its size");
});

test("visible pit cues and controls reserve room against movable HUD panels", () => {
  const pit = { left: 260, top: 256, right: 400, bottom: 290, width: 140, height: 34 };
  const work = { left: 260, top: 296, right: 410, bottom: 340, width: 150, height: 44 };
  const cue = { hidden: false, getBoundingClientRect: () => pit };
  const button = { hidden: true, getBoundingClientRect: () => work };
  const { H } = load({}, { doc: { querySelectorAll: sel => sel.includes("#hud-pit") ? [cue, button] : [] } });
  assert.deepEqual([...H.ctrlRects()], [pit]);
  button.hidden = false;
  assert.deepEqual([...H.ctrlRects()], [pit, work]);
});

// #10854: chase 852×393, hud-mock on 74dd2121. SPEED is fixed (x 468.2). GEAR's
// box slides right with BUTTON SIZE: 100 → right 448.7, 130 → 456.1, 160 → 478.5
// (414px² over the speed tile). The shift stays 0 while the gap is already >= 6px.
test("gearSpeedShift clears the button-160 gearbox/speed overlap and leaves 100 and 130", () => {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/hud-fit.js"), "utf8") + "\nthis.HudFit = HudFit;\n", ctx, { filename: absSrc("js/ui/hud-fit.js") });
  const shift = ctx.HudFit.gearSpeedShift;
  const air = 6;
  const gear = (l, r) => ({ l, r, t: 309.1, b: 352.3 });
  const speed = { l: 468.2, r: 554.9, t: 312, b: 352 };
  assert.equal(shift(gear(389.3, 448.7), speed, 0, air, null), 0, "button 100 gap stays");
  assert.equal(shift(gear(396.8, 456.1), speed, 0, air, null), 0, "button 130 gap stays");
  const at160 = shift(gear(419.2, 478.5), speed, 0, air, null);
  assert.ok(at160 <= -16 && at160 >= -17, "button 160 moves the gear left by the overlap plus air, got " + at160);
  assert.ok(478.5 + at160 <= speed.l - air + 1e-9, "the shifted gear clears the speed tile");
  const moved = gear(419.2 + at160, 478.5 + at160);
  assert.equal(shift(moved, speed, at160, air, null), at160, "a second fit paints the same shift");
  const clamped = shift(gear(419.2, 478.5), speed, 0, air, 410);
  assert.equal(419.2 + clamped, 410, "the gear stops at the steer dock");
  assert.equal(shift(gear(419.2, 478.5), { ...speed, t: 10, b: 40 }, 0, air, null), 0, "no shared vertical range, no shift");
  assert.equal(shift({ l: 560, r: 620, t: 309.1, b: 352.3 }, speed, 0, air, null), 0, "a gear wholly right of speed is not pulled left");
});

// #10854 review: a bail has to drop the speed nudge too, and the gear slide is
// divided by the published bottom-band zoom, not currentCSSZoom.
test("clearGearSpeed drops a stale speed nudge on bail and divides by the published zoom", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/ui/hud-fit.js"), "utf8") + "\nthis.HudFit = HudFit;\n";
  const styleFor = (seed) => {
    const bag = Object.assign({}, seed);
    return {
      bag,
      getPropertyValue(k) { return bag[k] || ""; },
      removeProperty(k) { delete bag[k]; },
      setProperty(k, v) { bag[k] = v; },
    };
  };
  const run = (setup) => {
    const gearStyle = styleFor(setup.gearProps);
    const speedStyle = styleFor(setup.speedProps);
    const gear = {
      hidden: false, style: gearStyle, currentCSSZoom: 1,
      hasAttribute(n) { return setup.gearAttrs?.has(n) || false; },
      getBoundingClientRect() { if (setup.noMeasure) throw new Error("measured on a bail"); return setup.gearRect; },
    };
    const speed = {
      hidden: false, style: speedStyle,
      hasAttribute(n) { return setup.speedAttrs?.has(n) || false; },
      getBoundingClientRect() { return setup.speedRect; },
    };
    const ctx = vm.createContext({
      document: {
        getElementById(id) { return id === "hud-gearbox" ? gear : id === "hud-speed" ? speed : null; },
        documentElement: { style: { getPropertyValue(k) { return k === "--hud-z-bot" ? (setup.zBot || "") : ""; } } },
      },
      Dom: { isDesktop() { return !!setup.desktop; } },
      getComputedStyle() { if (setup.noMeasure) throw new Error("measured on a bail"); return { display: "block", visibility: "visible" }; },
    });
    vm.runInContext(src, ctx, { filename: absSrc("js/ui/hud-fit.js") });
    ctx.HudFit.clearGearSpeed();
    return { gear: gearStyle.bag, speed: speedStyle.bag };
  };
  const stale = { "--hud-gear-clear": "-16.4px", "--hud-speed-gap": "31.2px" };
  const desk = run({ desktop: true, noMeasure: true, gearProps: stale, speedProps: { "--hud-speed-gap": "31.2px" } });
  assert.equal(desk.gear["--hud-gear-clear"], undefined, "desktop drops the gear slide");
  assert.equal(desk.speed["--hud-speed-gap"], undefined, "desktop drops the speed nudge");
  const owned = run({
    noMeasure: true,
    gearProps: { "--hud-gear-clear": "-16.4px" },
    speedProps: { "--hud-speed-gap": "31.2px" },
    speedAttrs: new Set(["data-hl-user"]),
  });
  assert.equal(owned.gear["--hud-gear-clear"], undefined, "a player-moved speed drops the gear slide");
  assert.equal(owned.speed["--hud-speed-gap"], undefined, "a player-moved speed drops the nudge");
  const zoomed = run({
    zBot: "0.5",
    gearProps: {},
    speedProps: {},
    gearRect: { left: 419.2, right: 478.5, top: 309.1, bottom: 352.3 },
    speedRect: { left: 468.2, right: 554.9, top: 312, bottom: 352 },
  });
  const written = parseFloat(zoomed.gear["--hud-gear-clear"]);
  assert.ok(written < -30, "css px are the screen shift divided by --hud-z-bot, got " + written);
  assert.ok(Math.abs(written * 0.5 + 16.3) < 0.2, "0.5 zoom paints the 16.3px screen slide, got " + written);
  assert.equal(zoomed.speed["--hud-speed-gap"], undefined, "a full gear slide writes no speed nudge");
});

// #10887 trains: bryce-portrait (393×852, custom dock) painted gearbox 182.3–210.7
// over speed 157.4–209.8. SPEED sits mostly LEFT of the gear column there; the
// remainder slide only ever moves SPEED right, so it must not run for that SPEED.
test("portrait SPEED left of the gear column is neither nudged into it nor pulls the gear", () => {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/hud-fit.js"), "utf8") + "\nthis.HudFit = HudFit;\n", ctx, { filename: absSrc("js/ui/hud-fit.js") });
  const { gearSpeedShift, speedGapNext } = ctx.HudFit;
  const gear = { l: 182.3, r: 210.7, t: 659.9, b: 693.0 }, gearC = (gear.l + gear.r) / 2;
  for (const speed of [{ l: 157.4, r: 209.8, t: 669.3, b: 695.3 }, { l: 100, r: 152.4, t: 669.3, b: 695.3 }]) {
    assert.equal(gearSpeedShift(gear, speed, 0, 6, null), 0, `gear stays for speed ${speed.l}`);
    assert.equal(speedGapNext(gear.r, gearC, speed, 6, 305.1), 0, `speed is not pushed right from ${speed.l}`);
  }
  // Landscape chase (gear left of a fixed SPEED) keeps the remainder slide, capped by the right dock.
  assert.ok(Math.abs(speedGapNext(478.5, 448.8, { l: 468.2, r: 554.9 }, 6, 700) - 16.3) < 1e-9, "the remainder slide stays");
  assert.ok(Math.abs(speedGapNext(478.5, 448.8, { l: 468.2, r: 554.9 }, 6, 565) - 4.1) < 1e-9, "the right dock caps it");
  assert.equal(speedGapNext(440, 410, { l: 468.2, r: 554.9 }, 6, null), 0, "a clear gap writes nothing");
});

// ---- #11674 (hunt-hud-title-1215 L1, L2, L4) ----------------------------------
test("#11674 L1: the phone preset reads the SHARED bank on an island, never an island bank or _inherit", () => {
  const { applyPhonePreset, store, ctx } = bootPhoneApply({ island: "left" });
  assert.equal(store.get("hudLayout", null), null, "layout is null before the preset");
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.HudLayout.arrangeSnapshot("other", "standard"))), { _inherit: 1 },
    "the island reads as inheriting: the value the preset used to store");
  const seed = JSON.parse(JSON.stringify(ctx.HudLayout.arrangeSnapshot("other", "standard", "")));
  assert.equal(seed.tower?.s, 80, "the shipped phone seed carries the 80% tower");
  assert.equal(applyPhonePreset().ok, true);
  const saved = store.get("hudLayout");
  assert.deepEqual(JSON.parse(JSON.stringify(saved.standard.other)), seed, "standard.other is the shipped phone seed");
  const sentinel = (o) => !!o && typeof o === "object" && Object.entries(o).some(([k, v]) => k === "_inherit" || sentinel(v));
  assert.equal(sentinel(saved), false, "no _inherit sentinel is stored");
});

test("#11674 L2: fit keeps every automatic group on a narrow screen, a pushed neighbour included", () => {
  const W = 600, Hh = 600, PX = W / 100;
  const mk = (left, w, top, h, ship) => {
    const props = {}, attrs = {};
    return { props,
      style: { setProperty(k, v) { props[k] = v; }, removeProperty(k) { delete props[k]; } },
      setAttribute(k, v) { attrs[k] = v; }, removeAttribute(k) { delete attrs[k]; }, hasAttribute(k) { return k in attrs; },
      getBoundingClientRect() { const x = left + (parseFloat(props["--hl-x"] || ship) - ship) * PX; return { left: x, right: x + w, top, bottom: top + h, width: w, height: h }; } };
  };
  // Shipped cockpit strip (no stored edits): TYRES runs off the left edge, its block clamps right onto
  // BRAKE BIAS, and the push alone would carry BRAKE BIAS 32 px past the right edge. OT + AERO is the third group.
  const tyre = mk(-60, 150, 500, 50, -30), energy = mk(100, 100, 500, 50, -30), bb = mk(210, 360, 500, 40, -18);
  const ot = mk(300, 100, 100, 40, 30), aero = mk(400, 100, 100, 40, 30);
  const blank = { style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {}, hasAttribute: () => false };
  const by = { "#hud-tyre": tyre, "#hud-energy": energy, "#hud-bb": bb, "#hud-ot": ot, "#hud-aero": aero };
  const written = {};
  const ctx = {
    console, window: { innerWidth: W, innerHeight: Hh },
    document: { readyState: "complete", getElementById: () => null, addEventListener() {}, body: { classList: { contains: (c) => c === "desktop" } },
      querySelector: (sel) => by[sel] || blank },
    GameStore: { store: { get: (k, d) => (k in written ? written[k] : d), set: (k, v) => { written[k] = v; } } },
  };
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;", ctx, { filename: absSrc("js/ui/hud-layout.js") });
  ctx.HudLayout.setCam("cockpit");
  assert.ok(Object.values(by).every((el) => !el.hasAttribute("data-hl-user")), "all five are automatic placements");
  ctx.HudLayout.fit();
  for (const [sel, el] of Object.entries(by)) {
    const r = el.getBoundingClientRect();
    assert.ok(r.left >= 4 - 0.5 && r.right <= W - 4 + 0.5, sel + " stays inside the bounds: " + r.left + ".." + r.right);
  }
  assert.ok(bb.getBoundingClientRect().left > energy.getBoundingClientRect().left, "BRAKE BIAS was pushed the clamp's way");
  assert.equal(ot.props["--hl-x"], "30", "the untouched third group keeps its offset");
});

test("#11674 L4: one resetClearance per fit; clearControls reads, then writes, per round and re-measures under a HUD scale", () => {
  const W = 852, Hh = 393;
  const src = SRC.replace("function resetClearance() {", "function resetClearance() { globalThis.__resets = (globalThis.__resets || 0) + 1;")
    .replace("keepClear, maxRect, keepUser, ctrlRects,", "keepClear, maxRect, keepUser, ctrlRects, clearControls,");
  assert.notEqual(src, SRC);
  const ops = [];
  const btn = { hidden: false, classList: { contains: () => false },
    getBoundingClientRect: () => { ops.push("R"); return { left: 600, right: 852, top: 250, bottom: 393, width: 252, height: 143 }; } };
  const written = { hudLayout: { v: 4, standard: { other: { sectors: { x: 5, y: 0, s: 100 }, rel: { x: 5, y: 2, s: 100 } } } } };
  const els = {};
  const ctx = {
    console, window: { innerWidth: W, innerHeight: Hh },
    document: { readyState: "complete", getElementById: () => null, addEventListener() {},
      body: { classList: { contains: () => false } },
      documentElement: { clientWidth: W, clientHeight: Hh, getAttribute: () => null },
      querySelectorAll: () => [btn],
      querySelector: (sel) => (els[sel] || (els[sel] = Object.assign(fakeEl(), { getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }) }))) },
    GameStore: { store: { get: (k, d) => (k in written ? written[k] : d), set: (k, v) => { written[k] = v; } } },
  };
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx); vm.runInContext(src + "; this.HudLayout = HudLayout;", ctx, { filename: absSrc("js/ui/hud-layout.js") });
  ctx.__resets = 0;
  ctx.HudLayout.fit();
  assert.equal(ctx.__resets, 1, "fit resets clearance once");
  ctx.__resets = 0;
  ctx.HudLayout.fit();
  assert.equal(ctx.__resets, 1, "and once again on a repeat fit");

  // Two automatic CLEAR_CTRL pieces on the control. `zoom` is a HUD/UI scale: the painted shift is the written
  // one times it, so a predicted rect would be wrong; the rounds re-measure instead.
  const boxes = { "#hud-sectors": [700, 300], "#hud-rel": [620, 280] };
  let zoom = 1;
  for (const [sel, [x, y]] of Object.entries(boxes)) {
    const el = els[sel] = fakeEl(), { props } = el;
    el.attrs["data-hl"] = "";
    el.style.setProperty = (k, v) => { ops.push("W"); props[k] = v; };
    el.getBoundingClientRect = () => {
      ops.push("R");
      const ex = sel === "#hud-sectors" ? 5 : 5, ey = sel === "#hud-sectors" ? 0 : 2;
      const left = x + ((parseFloat(props["--hl-x"]) || ex) - ex) * W / 100 * zoom, top = y + ((parseFloat(props["--hl-y"]) || ey) - ey) * Hh / 100 * zoom;
      return { left, top, right: left + 40, bottom: top + 30, width: 40, height: 30 };
    };
  }
  const hits = (r) => r.left < 852 - 0.5 && 600 < r.right - 0.5 && r.top < 393 - 0.5 && 250 < r.bottom - 0.5;
  for (const z of [1, 0.6, 1.5]) {
    zoom = z;
    for (const sel of Object.keys(boxes)) { const { props } = els[sel]; delete props["--hl-x"]; delete props["--hl-y"]; }
    ops.length = 0;
    ctx.HudLayout.clearControls(W, Hh);
    const passes = ops.filter((op, i) => op !== ops[i - 1]).join("");
    assert.equal(passes[0], "R", "zoom " + z + ": every round reads before it writes: " + ops.join(""));
    assert.ok(passes.length <= 9, "zoom " + z + ": at most 4 rounds: " + ops.join(""));
    // A round's writes are one batch: no read lands between two writes of the same round.
    assert.ok(ops.join("").split(/R+/).every((w) => w.length % 2 === 0), "zoom " + z + ": writes come in --hl-x/--hl-y pairs per round");
    for (const sel of Object.keys(boxes)) assert.ok(!hits(els[sel].getBoundingClientRect()), "zoom " + z + ": " + sel + " ends clear of the control");
  }
});

// #13124: counters spliced into the source (the export is frozen, and these are module-local).
function countingSrc(names) {
  let src = SRC;
  for (const n of names) {
    const head = `function ${n}(`, at = src.indexOf(head, src.indexOf("const HudLayout"));
    assert.ok(at > 0, n);
    const open = src.indexOf("{", at) + 1;
    src = src.slice(0, open) + ` globalThis.__n.${n}++;` + src.slice(open);
  }
  return src;
}

test("#13124 m1: a live drag frame normalises only its own set, whatever the other profiles hold", () => {
  const src = "globalThis.__n = { normSet: 0, migrate: 0 };\n" + countingSrc(["normSet", "migrate"]);
  const full = (k) => ({ cockpit: { map: { x: k, y: 1, s: 90 } }, helmet: { tower: { x: k, y: 2, s: 80 }, gaps: { x: 1, y: k, s: 100 } },
    other: { sectors: { x: -k, y: 3, s: 110 } } });
  const run = (others) => {
    const hudLayout = { v: 4, standard: { other: { map: { x: 1, y: 0, s: 100 } } }, ...others }, before = JSON.stringify(hudLayout);
    const { H, written, ctx } = load({ hudLayout }, { src });
    H.set("map", { x: 2 }, "other", "standard", true);   // the gesture's first frame decodes the stored blob
    const per = [];
    for (let x = 3; x <= 12; x++) {
      const n0 = ctx.__n.normSet, m0 = ctx.__n.migrate;
      H.set("map", { x }, "other", "standard", true);
      per.push([ctx.__n.normSet - n0, ctx.__n.migrate - m0]);
    }
    assert.equal(JSON.stringify(hudLayout), before, "the stored blob is never edited in place");
    assert.equal(H.commit(), true);
    return { per, saved: JSON.parse(JSON.stringify(written.hudLayout)) };
  };
  const sparse = run({}), dense = run({ minimal: full(4), broadcast: full(7) });
  assert.deepEqual(sparse.per, Array(10).fill([1, 0]), "one set normalised per frame, no blob decode");
  assert.deepEqual(dense.per, sparse.per, "the per-frame count does not grow with the other profiles");
  assert.deepEqual(dense.saved.minimal, { cockpit: { map: { x: 4, y: 1, s: 90 } }, helmet: { tower: { x: 4, y: 2, s: 80 }, gaps: { x: 1, y: 4, s: 100 } },
    other: { sectors: { x: -4, y: 3, s: 110 } } }, "an untouched profile is saved as stored");
  assert.deepEqual(dense.saved.broadcast.helmet.tower, { x: 7, y: 2, s: 80 });
  assert.deepEqual(dense.saved.standard, { cockpit: {}, helmet: {}, other: { map: { x: 12, y: 0, s: 100 } } });
  assert.deepEqual(sparse.saved, { v: 4, standard: dense.saved.standard });
});

test("#13124 m1: the draft decode is never served stale (import, snapshot, commit, rotation)", () => {
  let portrait = false;
  const pin = "UiShape = Object.freeze(Object.assign({}, UiShape, { portraitNarrow: () => !!globalThis.__portrait?.() }));\n";
  const { H, written, ctx } = load({}, { phone: true, src: pin + SRC });
  ctx.__portrait = () => portrait;
  H.set("map", { x: 5 }, "other", "standard", true);
  // A settings import mid-gesture; SPEED still holds the landscape factory seed, so a rotation reseeds it.
  written.hudLayout = { v: 4, standard: { other: { map: { x: 9, y: 0, s: 100 }, speed: { x: 10.04, y: -2.29, s: 100 } } } };
  assert.equal(H.get("map", "other").x, 9, "the import wins over the draft");
  H.set("map", { x: 6 }, "other", "standard", true);
  assert.equal(H.get("speed", "other").x, 10.04, "landscape chase seed");
  portrait = true;
  assert.equal(H.get("speed", "other").x, -20, "a rotation mid-draft reseeds");
  portrait = false;
  H.restoreSnapshot("other", "standard", { map: { x: 1, y: 1, s: 100 } });
  assert.deepEqual({ ...H.get("map", "other") }, { x: 1, y: 1, s: 100 }, "a restored snapshot replaces the decode");
  assert.equal(H.commit(), true);
  H.set("map", { x: 2 }, "other", "standard", true);
  assert.equal(H.get("map", "other").x, 2);
  written.hudLayout = null;   // the committed blob is reset elsewhere while a new draft is open
  assert.equal(H.get("map", "other").x, 0, "a reset store drops the open draft and its decode");
});

test("#13124 m2: fit() reads the layout once with the touch controls on screen", () => {
  const W = 1000, Hh = 600, src = "globalThis.__n = { all: 0 };\n" + countingSrc(["all"]);
  const btn = { hidden: false, classList: { contains: () => false },
    getBoundingClientRect: () => ({ left: 900, right: 1000, top: 400, bottom: 540, width: 100, height: 140 }) };
  const els = {}, hudLayout = { v: 4, standard: { other: { rel: { x: 5, y: 0, s: 100 }, sectors: { x: 2, y: 1, s: 100 } } } };
  const { H, ctx } = load({ hudLayout }, { src, ctx: { window: { innerWidth: W, innerHeight: Hh } },
    doc: { body: { classList: { contains: () => false } }, querySelectorAll: () => [btn],
      querySelector: (sel) => (els[sel] || (els[sel] = Object.assign(fakeEl(), {
        getBoundingClientRect: () => ({ left: 850, right: 950, top: 450, bottom: 480, width: 100, height: 30 }) }))) } });
  for (let i = 1; i <= 3; i++) {
    const n0 = ctx.__n.all;
    H.fit();
    assert.equal(ctx.__n.all - n0, 1, "fit " + i + " decodes the layout once");
  }
});

test("#13124 m3: the phone factory seed is frozen to its placements", () => {
  // rawLayout() hands the seed out for an empty store (and save()'s island branch keeps it): export it to read it.
  const src = SRC.replace("keepClear, maxRect, keepUser, ctrlRects,", "keepClear, maxRect, keepUser, ctrlRects, rawLayout,");
  assert.notEqual(src, SRC);
  for (const portrait of [false, true]) {
    const pin = portrait ? "UiShape = Object.freeze(Object.assign({}, UiShape, { portraitNarrow: () => true }));\n" : "";
    const { H } = load({}, { phone: true, src: pin + src });
    const raw = H.rawLayout();
    assert.ok(Object.isFrozen(raw.standard), "seed table");
    for (const sn of Object.keys(raw.standard)) {
      assert.ok(Object.isFrozen(raw.standard[sn]), sn);
      for (const [id, e] of Object.entries(raw.standard[sn])) assert.ok(Object.isFrozen(e), sn + "." + id);
    }
    assert.throws(() => { raw.standard.other.tower.s = 1; }, TypeError);
    assert.equal(H.get("tower", "other").s, 80, "the seed survives an attempted edit");
    assert.equal(H.get("speed", "other").x, portrait ? -20 : 10.04, portrait ? "portrait seed" : "landscape seed");
  }
});

test("#14379: every HUD overlap test calls the same pair a hit (0.5 px slack on both axes)", () => {
  const { H } = load();
  const phone = bootHudPhone();
  const { R, sb, dom, els, root } = phone;
  const card = dom.byId("announce"), boost = dom.byId("btn-boost");
  const write = { hStyle: (el, k, v) => el.style.setProperty(k, v), hUnstyle: (el, k) => el.style.removeProperty(k), hToggle: (el, c, on) => el.classList.toggle(c, on) };
  const lane = sb.HudRadioLane.create({ els }, { vpW: () => 852, vpH: () => 393, fitKey: () => "", top: () => null, docks: () => [], write });
  const screen = R(4, 4, 844, 385), stay = () => ({ dx: 0, dy: 0 });
  const forms = {
    "HudLayout.keepClear": (a, b) => { const k = H.keepClear(a, screen, [b]); return k.dx !== 0 || k.dy !== 0; },
    "HudLayout.packPhoneRects": (a, b) => {
      const as = (id, r) => ({ id, x: r.left, y: r.top, w: r.width, h: r.height });
      const m = H.packPhoneRects([as("speed", a), as("map", b)], 852, 393).speed;
      return !!m && (m.dx !== 0 || m.dy !== 0);
    },
    "HudRadioLane.keepMoved": (a, b) => sb.HudRadioLane.keepMoved(card, a, screen, [b], stay) !== null,
    "HudRadioLane.radioPaintedCollapse": (a, b) => {
      card.hidden = els.flag.hidden = false;
      card.removeAttribute("data-lane-collapsed");
      card._rect = a; els.flag._rect = b;
      lane.radioPaintedCollapse(root);
      const hit = card.hasAttribute("data-lane-collapsed");
      card.hidden = els.flag.hidden = true;
      return hit;
    },
    "GameHud.syncPhoneFit": (a, b) => {
      els.hudSectors.hidden = boost.hidden = false;
      els.hudSectors._rect = a; boost._rect = b;
      return !sb.GameHud.syncPhoneFit();
    },
  };
  const a = R(500, 100, 100, 40);
  const pairs = [
    ["touching in x", R(600, 100, 100, 40), false], ["touching in y", R(500, 140, 100, 40), false],
    ["0.4 px in x", R(599.6, 100, 100, 40), false], ["0.4 px in y", R(500, 139.6, 100, 40), false],
    ["0.6 px in x", R(599.4, 100, 100, 40), true], ["0.6 px in y", R(500, 139.4, 100, 40), true],
    ["0.4 px in x, 0.6 px in y", R(599.6, 139.4, 100, 40), false], ["0.6 px in both", R(599.4, 139.4, 100, 40), true],
  ];
  for (const [form, hits] of Object.entries(forms)) for (const [name, b, want] of pairs) {
    assert.equal(hits(a, b), want, form + ": " + name);
    assert.equal(hits(b, a), want, form + ", swapped: " + name);
  }
});

test("#14457 H1: a camera switch with the placement fold closed reads no style and no box; opening it paints the reasons", () => {
  const e = visibilityEditor(), reads = [];
  // The HUD is up and every element has a box, so hiddenReason would measure each one.
  e.ctx.getComputedStyle = () => { reads.push("getComputedStyle"); return { display: "block", getPropertyValue: () => "" }; };
  const hud = e.dom.makeElement("div", "hud"); e.dom.body.appendChild(hud);
  const gear = e.dom.makeElement("div", "hud-gearbox"); hud.appendChild(gear);
  const query = e.document.querySelector;
  e.document.querySelector = (sel) => (sel === e.H.ELEMENTS.find((x) => x[0] === "gearbox")[2] ? gear : query.call(e.document, sel));
  let w = 40;
  gear.getBoundingClientRect = () => { reads.push("getBoundingClientRect"); return { left: 0, top: 0, right: w, bottom: w, width: w, height: w }; };
  const fold = e.document.getElementById("pm-hudlayout"), sum = e.document.getElementById("pm-hudlayout-sum");
  const label = () => e.document.getElementById("pm-hl-el-sel").options.find((o) => o.value === "gearbox").textContent;
  // apply() reads boxes of its own for a placed piece: count only the reads that name the editor.
  const editorReads = (fn) => {
    reads.length = 0; const stacks = [];
    const push = reads.push; reads.push = function (x) { stacks.push(new Error(x).stack); return push.call(this, x); };
    fn(); delete reads.push;
    return stacks.filter((s) => /hud-layout-editor\.js/.test(s)).length;
  };
  e.H.setCam("cockpit");
  w = 0; e.document.body.classList.add("cockpit-cam", "desktop");
  assert.equal(editorReads(() => { e.H.setCam("chase"); e.H.setCam("cockpit"); }), 0, "closed: the editor measures nothing");
  fold.open = true;
  assert.ok(editorReads(() => e.dom.dispatch(fold, { type: "toggle" })) > 0, "open: it measures (the probe sees the editor)");
  assert.equal(label(), e.H.ELEMENTS.find((x) => x[0] === "gearbox")[1] + " (hidden: the wheel's display shows it in the cockpit)");
  // Closed again, the summary still follows the style on screen: SHIPPED for one, CUSTOM for the edited one.
  fold.open = false; e.dom.dispatch(fold, { type: "toggle" });
  e.H.set("map", { x: 12 }, "other", "minimal");
  e.document.body.classList.add("hud-prof-minimal");
  assert.equal(editorReads(() => e.H.setCam("chase")), 0);
  assert.equal(sum.textContent, "EXACT HUD PLACEMENT · CUSTOM");
  e.document.body.classList.remove("hud-prof-minimal");
  e.H.setCam("cockpit");
  assert.equal(sum.textContent, "EXACT HUD PLACEMENT · SHIPPED");
});

function loadBottomStripDom({ phone = false, desktop = false } = {}) {
  const dom = makeDom();
  const { document } = dom;
  const hud = document.getElementById("hud");
  const bottom = dom.makeElement("div");
  bottom.className = "hud-bottom";
  document.body.appendChild(bottom);
  const ids = ["hud-gearbox", "hud-speed", "hud-energy", "hud-tyre", "hud-pit", "hud-ot", "hud-aero", "hud-bb"];
  for (const id of ids) {
    const el = document.createElement("div");
    el.id = id;
    if (id === "hud-tyre" || id === "hud-pit") el.hidden = true;
    bottom.appendChild(el);
  }
  const pitActions = document.createElement("div");
  pitActions.id = "hud-pit-actions";
  for (const bid of ["hud-work", "hud-end-session"]) {
    const btn = document.createElement("button");
    btn.id = bid;
    btn.hidden = true;
    pitActions.appendChild(btn);
  }
  bottom.appendChild(pitActions);
  const written = {}, watches = [];
  const cls = new Set(desktop ? ["desktop"] : []);
  const touchHelmetHidden = new Set(["hud-ot", "hud-aero", "hud-bb", "hud-pit"]);
  const styleOf = (el) => ({
    display: phone && touchHelmetHidden.has(el.id) ? "none" : "block",
    visibility: "visible",
  });
  const ctx = {
    console,
    document,
    window: {
      innerWidth: phone ? 852 : 1280,
      innerHeight: phone ? 393 : 720,
      getComputedStyle: styleOf,
    },
    getComputedStyle: styleOf,
    MutationObserver: class { constructor(run) { watches.push(this); this.run = run; } observe(el, how) { Object.assign(this, { el, how }); } },
    GameStore: { store: { get: (k, d) => (k in written ? written[k] : d), set: (k, v) => { written[k] = v; } } },
  };
  ctx.document.body.classList = {
    contains: (c) => cls.has(c),
    add: (c) => cls.add(c),
    remove: (c) => cls.delete(c),
    toggle: (c, on) => { if (on) cls.add(c); else cls.delete(c); },
  };
  ctx.document.body.setAttribute = (k, v) => { ctx.document.body[`_attr_${k}`] = String(v); };
  ctx.document.body.removeAttribute = (k) => { delete ctx.document.body[`_attr_${k}`]; };
  ctx.document.body.hasAttribute = (k) => Object.prototype.hasOwnProperty.call(ctx.document.body, `_attr_${k}`);
  ctx.document.body.getAttribute = (k) => (ctx.document.body.hasAttribute(k) ? ctx.document.body[`_attr_${k}`] : null);
  ctx.document.body.toggleAttribute = (k, on) => {
    const was = ctx.document.body.hasAttribute(k);
    if (on === undefined ? was : !on) ctx.document.body.removeAttribute(k);
    else ctx.document.body.setAttribute(k, "");
    return was;
  };
  document.defaultView = ctx.window;
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx);
  vm.runInContext(`UiShape = Object.freeze(Object.assign({}, UiShape, { phone: () => ${!!phone} }));`, ctx,
    { filename: "test:ui-shape-phone" });
  vm.runInContext(SRC + "; this.HudLayout = HudLayout;", ctx, { filename: absSrc("js/ui/hud-layout.js") });
  return { H: ctx.HudLayout, bottom, hud, document, written, ctx, watches, byId: (id) => document.getElementById(id) };
}

test("#15082: an empty .hud-bottom collapses; one chip or a pit button keeps the strip", () => {
  const rules = cssRules(CSS);
  assert.equal(decl(rules, ".hud-bottom[data-empty]", "display"), "none",
    "empty bottom strip hides fully (no plate padding or keyline)");
  // The sideways grid is in a later layer, so it takes its display from a token the empty strip sets (#16040).
  assert.equal(decl(rules, ".hud-bottom[data-empty]", "--strip-display"), "none");
  const grid = cssRules(read("css/touch-controls.css")).find(r => r.selector === ".hud-bottom" && r.decls.has("grid-template-areas"));
  assert.equal(grid.decls.get("display"), "var(--strip-display, grid)", "the sideways strip hides too");
  const desk = loadBottomStripDom({ desktop: true });
  desk.H.setCam("helmet");
  assert.equal(desk.byId("hud-gearbox").parentNode, desk.bottom, "desktop shipped helmet keeps the flex home");
  assert.equal(desk.bottom.hasAttribute("data-empty"), false, "chips still in the strip keep the plate");
  const phone = loadBottomStripDom({ phone: true });
  phone.H.setCam("helmet");
  for (const id of ["hud-gearbox", "hud-speed", "hud-energy", "hud-tyre"]) {
    assert.equal(phone.byId(id).parentNode, phone.hud, id + " detached from the flex home");
  }
  assert.equal(phone.bottom.hasAttribute("data-empty"), true, "phone helmet seed moves every chip out");
  phone.bottom.appendChild(phone.document.createElement("div"));
  phone.H.apply(true);
  assert.equal(phone.bottom.hasAttribute("data-empty"), false, "a chip back in the flex home restores the plate");
  const pit = loadBottomStripDom({ phone: true });
  pit.H.setCam("helmet");
  pit.byId("hud-work").hidden = false;
  pit.H.syncBottomStrip();
  assert.equal(pit.bottom.hasAttribute("data-empty"), false, "visible pit-action keeps the strip without a full apply");
  // The pit cue lights between layout passes (#16040): the strip's own observer brings it back.
  const cue = loadBottomStripDom({ desktop: true });
  for (const el of cue.bottom.children) el.hidden = true;
  cue.H.syncBottomStrip();
  assert.equal(cue.bottom.hasAttribute("data-empty"), true);
  const watch = cue.watches.find(w => w.el === cue.bottom);
  assert.ok(watch.how.subtree && watch.how.attributeFilter.includes("hidden"));
  cue.byId("hud-pit").hidden = false;
  watch.run([]);
  assert.equal(cue.bottom.hasAttribute("data-empty"), false, "a lit pit cue un-hides the strip");
  // HIDE HUD hides every chip by CSS; the strip must still be there when the HUD comes back.
  cue.byId("hud-pit").hidden = true;
  cue.document.body.classList.add("hud-hidden");
  watch.run([]);
  assert.equal(cue.bottom.hasAttribute("data-empty"), false, "HIDE HUD does not mark the strip empty");
  // A strip that was already empty still opens for a pit button while the HUD is hidden.
  phone.document.body.classList.remove("hud-hidden");
  for (const el of phone.bottom.children) el.hidden = el.id !== "hud-pit-actions";
  phone.H.syncBottomStrip();
  assert.equal(phone.bottom.hasAttribute("data-empty"), true);
  phone.document.body.classList.add("hud-hidden");
  phone.byId("hud-work").hidden = false;
  phone.H.syncBottomStrip();
  assert.equal(phone.bottom.hasAttribute("data-empty"), false, "WORK ON CAR shows under HIDE HUD");
});

test("#14985 m3: ARRANGE endArrangeDraft refuses a newer-version blob", () => {
  const future = { v: 5, standard: { other: { map: { x: 3, y: 0, s: 100 } } } };
  const { H, written } = load3({ stored: { hudLayout: future } });
  const original = H.arrangeSnapshot("other", "standard", "");
  H.set("map", { x: 9 }, "other", "standard", true);
  assert.equal(H.endArrangeDraft(true, "other", "standard", original, false), false, "ARRANGE commit reports the refusal");
  assert.equal(written.hudLayout, future, "the newer blob stays in the store");
  assert.equal(H.keptLayoutNotice(), "The HUD layout was saved by a newer version and is kept.");
});

// #15641: a clearance pass looked every fixed HUD element up in the whole document again.
test("a second clearance pass on an unchanged HUD looks up no ELEMENTS row and neither fixed list; a replaced node is seen", () => {
  const asked = [], all = { length: 30 }, bySel = new Map();
  const put = (sel, x) => {
    const el = Object.assign(fakeEl(), { id: sel.slice(1), isConnected: true, hidden: false,
      getBoundingClientRect: () => ({ left: x, top: 40, right: x + 20, bottom: 60, width: 20, height: 20 }) });
    bySel.set(sel, el); return el;
  };
  const btn = put("#btn-cam", 700);
  const ctx = { console, window: { innerWidth: 852, innerHeight: 393 },
    document: { readyState: "loading", addEventListener() {}, getElementById: () => null, getElementsByTagName: () => all,
      body: { classList: { contains: () => false }, setAttribute() {}, hasAttribute: () => false },
      querySelector: (s) => { asked.push(s); return bySel.get(s) || null; },
      querySelectorAll: (s) => { asked.push(s); return [btn]; } },
    GameStore: { store: { get: (k, d) => d, set() {} } } };
  loadDom(ctx);
  vm.createContext(ctx); loadUiShape(ctx); vm.runInContext(SRC + "; this.HudLayout = HudLayout;", ctx, { filename: absSrc("js/ui/hud-layout.js") });
  const { HudLayout } = ctx, sels = HudLayout.ELEMENTS.map((e) => e[2]);
  sels.forEach((s, i) => put(s, 10 + i * 30));
  const pass = () => { asked.length = 0; HudLayout.keepUser(); HudLayout.clearReadouts(852, 393); return asked.slice(); };
  assert.ok(pass().length >= sels.length, "the first pass looks the HUD up");
  assert.deepEqual(pass(), [], "the second asks the document for nothing");
  bySel.get("#hud-limits").isConnected = false;
  const next = put("#hud-limits", 400);
  next.style.setProperty("--hud-clear-x", "9px");
  assert.deepEqual(pass(), ["#hud-limits"], "only the replaced node is asked again");
  assert.notEqual(next.props["--hud-clear-x"], "9px", "and the pass places the new node");
});

// #15620 H5: each displaced readout was written and read back on its own, one forced layout per piece.
/** One clearReadouts over `boxes` ({ sel: [left, top, width, height, px per corrected px] }) and `obst`. `piecewise` is the reference walk. */
function clearRun(boxes, obst, piecewise, collapsed = false) {
  const one = "let placed = run(plan);";
  assert.equal(SRC.split(one).length, 2, "the batched walk has one entry");
  const els = {}, n = { forced: 0, dirty: false };
  const rect = (l, t, w, h) => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h });
  for (const [sel, [l, t, w, h, k = 1]] of Object.entries(boxes)) {
    const el = els[sel] = fakeEl(); el.id = sel.slice(1);
    const set = el.style.setProperty.bind(el.style), rm = el.style.removeProperty.bind(el.style);
    el.style.setProperty = (p, v) => { n.dirty = true; set(p, v); };
    el.style.removeProperty = (p) => { if (p in el.props) n.dirty = true; rm(p); };
    el.getBoundingClientRect = () => {
      if (n.dirty) { n.forced++; n.dirty = false; }
      return rect(l + k * (parseFloat(el.props["--hud-clear-x"]) || 0), t + k * (parseFloat(el.props["--hud-clear-y"]) || 0), w, h);
    };
  }
  const blocks = obst.map((r) => ({ id: "", hidden: false, getBoundingClientRect: () => rect(...r) }));
  const ctx = { console, window: { innerWidth: 852, innerHeight: 393 },
    document: { readyState: "loading", addEventListener() {}, getElementById: () => null,
      body: { classList: { contains: () => false }, setAttribute() {}, getAttribute: () => null, hasAttribute: () => false },
      querySelector: (sel) => els[sel] || null, querySelectorAll: (sel) => (sel.includes("#game-metrics") ? blocks : []) },
    GameStore: { store: { get: (k, d) => d, set() { throw new Error("clearance must not save"); } } } };
  if (els["#minimap"]) ctx.HudRelative = { phoneStackMap: () => els["#minimap"] };
  loadDom(ctx);
  vm.createContext(ctx); loadUiShape(ctx);
  vm.runInContext((piecewise ? SRC.replace(one, "let placed = false;") : SRC) + "; this.HudLayout = HudLayout;", ctx, { filename: absSrc("js/ui/hud-layout.js") });
  ctx.HudLayout.clearReadouts();
  if (collapsed) els["#announce"].setAttribute("data-lane-collapsed", "");
  Object.assign(n, { forced: 0, dirty: true });   // measured: a repeat pass on a page this tick has written to
  ctx.HudLayout.clearReadouts();
  return { forced: n.forced, moved: Object.values(els).filter((el) => parseFloat(el.props["--hud-clear-x"]) || parseFloat(el.props["--hud-clear-y"])).length,
    out: JSON.stringify(Object.entries(els).map(([sel, el]) => [sel, el.props, el.hasAttribute("data-col-drop"), el.hasAttribute("data-col-compact"), el.hasAttribute("data-lane-collapsed")])) };
}
const CLEARED = ["#hud-flag", "#announce", "#hud-limits", "#hud-strat", "#hud-rel", "#hud-inputs", "#hud-damage"];

test("clearReadouts: displaced readouts share one read-back, at the spots the piece-by-piece walk gives (#15620 H5)", () => {
  const boxes = Object.fromEntries(CLEARED.map((sel, i) => [sel, [20.3 + i * 7.77, 20.1 + i * 3.3, 90 + i, 24 + i]]));
  const was = clearRun(boxes, [[0, 0, 150, 60]], true), now = clearRun(boxes, [[0, 0, 150, 60]], false);
  assert.equal(now.out, was.out);
  assert.ok(was.moved >= 5, "precondition: most pieces are displaced, " + was.moved);
  assert.equal(was.forced, was.moved + 1, "before: the first read, then one forced layout per displaced piece");
  assert.equal(now.forced, 2, "after: the first read, then one for all of them");
});

test("clearReadouts: RELATIVE's slot by the map reads the flag and radio where the batched walk puts them (#15620 H5)", () => {
  const at = { "#minimap": [20, 12, 130, 90], ".hud-gaps": [160, 12, 80, 40], ".hud-top": [276, 8, 300, 50], "#hud-rel": [500, 200, 120, 60] };
  const obst = [at["#minimap"], at[".hud-gaps"], at[".hud-top"]];
  let under = 0;
  for (let x = 0; x < 300; x += 12) {
    const boxes = { ...at, "#hud-flag": [x, 60, 110, 26], "#announce": [x / 2, 80, 140, 30] };
    for (const collapsed of [false, true]) {
      const was = clearRun(boxes, obst, true, collapsed), now = clearRun(boxes, obst, false, collapsed);
      assert.equal(now.out, was.out, `flag at ${x}, radio ${collapsed ? "collapsed" : "open"}`);
      if (was.moved > 1) under++;
      if (!collapsed) assert.ok(now.forced <= 2, `flag at ${x}: no fallback, the dry walk saw where they will paint (${now.forced} layouts)`);
    }
  }
  assert.ok(under > 20, "precondition: the flag or radio and RELATIVE both move, " + under);
});

test("clearReadouts: the batched walk and the piece-by-piece walk agree on random layouts (#15620 H5)", () => {
  let seed = 7, moved = 0, batched = 0, fell = 0;
  const rnd = (lo, hi) => { seed = (seed * 16807) % 2147483647; return lo + (hi - lo) * (seed / 2147483647); };
  for (let i = 0; i < 400; i++) {
    const boxes = {};
    // Every fourth layout has a piece whose correction does not paint 1:1 (a zoom or a saved scale).
    for (const sel of CLEARED) if (rnd(0, 1) > .15) boxes[sel] = [rnd(-30, 700), rnd(-20, 330), rnd(40, 260), rnd(14, 90), i % 4 === 0 && rnd(0, 1) > .7 ? 1.4 : 1];
    const obst = Array.from({ length: Math.floor(rnd(1, 9)) }, () => [rnd(0, 700), rnd(0, 320), rnd(40, 240), rnd(30, 130)]);
    const was = clearRun(boxes, obst, true), now = clearRun(boxes, obst, false);
    assert.equal(now.out, was.out, `layout ${i}: ${JSON.stringify({ boxes, obst })}`);
    if (was.moved > 1) { moved++; if (now.forced <= 2) batched++; else fell++; }
  }
  assert.ok(batched > 100 && fell > 10, `both paths ran: ${batched} batched, ${fell} fell back, of ${moved}`);
});

// #16199: the boxes are worked out from the seeds the module serves, over the homes measured in Chromium.
const { windows: PHONE_HOMES, damageCard: PHONE_CARD } = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/phone-hud-homes.json"), "utf8"));
/** What is wrong with the helmet layout `seedOf(id)` in window `w`: pieces off the screen, and overlaps. */
function helmetFaults(w, seedOf) {
  const out = [], off = (r) => r.l < 0 || r.t < 0 || r.r > w.width || r.b > w.height;
  for (const mirror of [false, true]) {
    const pieces = Object.entries(w.home).filter(([id]) => (mirror ? id !== "gapsNoMirror" : id !== "gaps" && id !== "mirror")).map(([key, [l, t, pw, ph, size]]) => {
      const id = key === "gapsNoMirror" ? "gaps" : key, e = seedOf(id);
      assert.ok(Math.abs(e.s - size) < 0.01, `${id} is ${e.s} %, measured at ${size} %: measure tests/data/phone-hud-homes.json again`);
      const card = id === "damage" ? PHONE_CARD : {};
      for (const k of ["width", "minHeight", "textSize"]) assert.equal(e[k], card[k], `${id} ${k}: measure tests/data/phone-hud-homes.json again`);
      const x = l + e.x * w.width / 100, y = t + e.y * w.height / 100;
      return { id, l: x, t: y, r: x + pw, b: y + ph };
    });
    out.push(...pieces.filter(off).map((r) => `${r.id} off screen`));
    const all = [...pieces, ...Object.entries(w.controls).map(([id, [l, t, r, b]]) => ({ id, l, t, r, b }))];
    pieces.forEach((a, i) => all.slice(i + 1).forEach((b) => {
      if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0) out.push(`${a.id} x ${b.id}`);
    }));
  }
  return [...new Set(out)];
}
const phoneAt = (w, raw = {}) => load(raw, { phone: true, ctx: { window: { innerWidth: w.width, innerHeight: w.height } } }).H;
// The shipped seeds before #16199, sideways; upright differed in LIMITS and TYRES only.
const OLD_HELMET = {
  map: { x: -1.2910798122065723, y: 2.714164546225618, s: 85.9375 }, sectors: { x: 4.694835680751162, y: -3.701494910941472, s: 70 },
  gearbox: { x: 7.116832942097028, y: -49.458539475820345, s: 92.7001953125 }, speed: { x: -22.451413341158062, y: -4.60209892602974, s: 100 },
  energy: { x: 4.585411776212829, y: -4.38711622916005, s: 101.53846153846153 }, tyre: { x: -23, y: -77, s: 80 },
  damage: { x: -10.450588074178404, y: -37.582698, s: 55.5, width: 17.764243, minHeight: 14.7, textSize: 115, edge: true },
  rel: { x: -78.00334996087636, y: 9.889473563235537, s: 40 }, strat: { x: -0.0003910213942059926, y: 27.819338888309076, s: 100.00001537409477 },
  inputs: { x: 74.12673609917152, y: -22.406435538592024, s: 70.76108399958467 },
};
const OLD_UPRIGHT = { ...OLD_HELMET, mirror: { x: 0.00794818143889378, y: 0.22662213740458376, s: 78.59375 },
  limits: { x: -21.68, y: -9.446883262265425, s: 60 }, tyre: { x: 18.309859154929573, y: -80.22689091987381, s: 60 } };

test("#16199: every shipped phone helmet piece is on the screen and clear of the others and the buttons", () => {
  assert.equal(Object.keys(PHONE_HOMES).length, 4, "both ways up, with and without the notch insets");
  for (const [name, w] of Object.entries(PHONE_HOMES)) {
    const H = phoneAt(w);
    assert.deepEqual(helmetFaults(w, (id) => H.get(id, "helmet")), [], name);
    // The same check must see the faults of the seeds it replaced.
    const old = w.width > w.height ? OLD_HELMET : OLD_UPRIGHT, was = helmetFaults(w, (id) => old[id] || H.get(id, "helmet"));
    for (const fault of w.width > w.height ? ["damage x btn-boost", "flag x gearbox", "strat x btn-steer-left"] : ["sectors off screen", "damage off screen"]) {
      assert.ok(was.includes(fault), `${name}: the old seeds had ${fault}, got ${was.join(", ")}`);
    }
  }
});

test("#16199: STRATEGY stays left of the road's centre line", () => {
  for (const [name, w] of Object.entries(PHONE_HOMES)) {
    const e = phoneAt(w).get("strat", "helmet"), [l, , pw] = w.home.strat;
    assert.ok(l + e.x * w.width / 100 + pw < w.width * 0.45, name);
  }
});

test("#16199: an unmoved helmet piece takes the new place, each way up and after a turn; a moved one stays", () => {
  const land = PHONE_HOMES["852x393 with notch insets"], port = PHONE_HOMES["393x852 with notch insets"];
  const save = (helmet) => ({ hudLayout: { v: 4, standard: { helmet } } });
  for (const old of [OLD_HELMET, OLD_UPRIGHT]) for (const w of [land, port]) {
    const H = phoneAt(w, save(old)), fresh = phoneAt(w);
    for (const id of Object.keys(old)) assert.deepEqual({ ...H.get(id, "helmet") }, { ...fresh.get(id, "helmet") }, `${id} at ${w.width}`);
  }
  // A turn: what one way up stored as its seeds, the other way up replaces with its own.
  const ids = Object.keys(OLD_UPRIGHT), window = { innerWidth: land.width, innerHeight: land.height };
  const seeds = (w) => Object.fromEntries(ids.map((id) => [id, { ...phoneAt(w).get(id, "helmet") }]));
  const { H } = load(save(seeds(land)), { phone: true, ctx: { window } });
  const now = () => Object.fromEntries(ids.map((id) => [id, { ...H.get(id, "helmet") }]));
  assert.deepEqual(now(), seeds(land));
  window.innerWidth = port.width; window.innerHeight = port.height;
  assert.deepEqual(now(), seeds(port), "turned upright");
  window.innerWidth = land.width; window.innerHeight = land.height;
  assert.deepEqual(now(), seeds(land), "turned back");
  const moved = Object.fromEntries(Object.entries(OLD_HELMET).map(([id, e]) => [id, { ...e, x: e.x + 1 }]));
  for (const w of [land, port]) {
    const M = phoneAt(w, save(moved));
    for (const id of Object.keys(moved)) assert.deepEqual({ ...M.get(id, "helmet") }, moved[id], `moved ${id} at ${w.width}`);
  }
});

test("#16489: sideways, the helmet radio card reads at the timing row's size and a two-line message is clear; upright keeps 50", () => {
  const OLD_RADIO = { x: -43.50547730829421, y: 14.808948571849818, s: 50 }, NEW_RADIO = { x: -43.50547730829421, y: 13.74, s: 70 };
  const radio = (w, helmet) => ({ ...phoneAt(w, helmet && { hudLayout: { v: 4, standard: { helmet } } }).get("announce", "helmet") });
  for (const [name, w] of Object.entries(PHONE_HOMES)) {
    const shipped = w.width > w.height ? NEW_RADIO : OLD_RADIO, H = phoneAt(w);
    assert.deepEqual(radio(w), shipped, name);
    for (const seed of [OLD_RADIO, NEW_RADIO]) assert.deepEqual(radio(w, { announce: seed }), shipped, `${name}: a card never moved`);
    for (const moved of [{ ...OLD_RADIO, x: -40 }, { ...OLD_RADIO, s: 55 }]) assert.deepEqual(radio(w, { announce: moved }), moved, `${name}: a card the player placed`);
    if (w.width < w.height) continue;
    // The tower and the card paint the same 12 px type at the same size.
    assert.ok(H.get("announce", "helmet").s >= H.get("tower", "helmet").s, `${name}: words as tall as the timing row's`);
    const box = (id, [l, t, pw, ph, size]) => {
      const e = H.get(id, "helmet"), x = l + e.x * w.width / 100, y = t + e.y * w.height / 100;
      assert.ok(Math.abs(e.s - size) < 0.01, `${id}: measure tests/data/phone-hud-homes.json again`);
      return { l: x, t: y, r: x + pw, b: y + ph };
    };
    const card = box("announce", w.announceTwoLines);
    // RELATIVE is not here: the race moves it down off a two-line card (clearReadouts).
    for (const id of ["mirror", "flag", "tower", "gaps", "map", "limits", "tyre", "strat"]) {
      const b = box(id, w.home[id]);
      assert.ok(card.r <= b.l || b.r <= card.l || card.b <= b.t || b.b <= card.t, `${name}: two lines x ${id}`);
    }
    for (const [id, [l, t, r, b]] of Object.entries(w.controls)) assert.ok(card.r <= l || r <= card.l || card.b <= t || b <= card.t, `${name}: two lines x ${id}`);
  }
});

test("#16199: an applied PHONE HUD preset keeps its DAMAGE place, which is the retired seed", () => {
  const { ctx } = load({}, { phone: true, editor: true });
  const preset = JSON.parse(JSON.stringify(ctx.HudLayoutEditor.phoneHelmetPreset()));
  assert.deepEqual(preset.damage, OLD_HELMET.damage);
  const H = phoneAt(PHONE_HOMES["852x393 with notch insets"], { hudLayout: { v: 4, standard: { helmet: { ...OLD_HELMET, ...preset } } } });
  for (const id of Object.keys(preset)) assert.deepEqual({ ...H.get(id, "helmet") }, preset[id], id);
  assert.deepEqual({ ...H.get("speed", "helmet") }, SHIPPED_SPEED, "a piece the preset leaves alone takes the new seed");
});

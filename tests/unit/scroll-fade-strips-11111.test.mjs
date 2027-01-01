/* scroll-fade-strips-11111.test.mjs — #11111: the sideways fade lengths are
 * registered like the vertical pair, and the three hidden-scrollbar strips that
 * clipped tabs with no cue are ScrollFade regions with a wider sideways fade
 * and no vertical scroll axis.
 * Run: node --test tests/unit/scroll-fade-strips-11111.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const STRIPS = [
  '[data-career-part="nav"]',
  '#trackdesigner [data-role="mode-bar"] > .td-chips',
  '.cs-liv-editor [role="tablist"]',
  "#htp-contents", "#cg-contents", "#ch-contents",   // #13409
  '[data-as="preview-toolbar"] > :first-child',   // #16458
];

/** Flat rule list of a stylesheet: [{ prelude, decls: {prop: value} }].
 *  Comments are dropped and @layer / @media wrappers are walked into, so a
 *  nested rule reports its own prelude. Enough CSS for these two files. */
function rules(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  const stack = [];
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "{") { stack.push(src.slice(start, i).trim()); start = i + 1; }
    else if (c === "}") {
      const body = src.slice(start, i);
      const prelude = stack.pop();
      if (!body.includes("{") && body.includes(":")) {
        const decls = {};
        for (const d of body.split(";")) {
          const k = d.indexOf(":");
          if (k > 0) decls[d.slice(0, k).trim()] = d.slice(k + 1).trim();
        }
        out.push({ prelude, decls });
      }
      start = i + 1;
    } else if (c === ";" && !stack.length) start = i + 1;
  }
  return out;
}
const norm = (s) => s.replace(/\s+/g, " ").trim();
const decl = (list, prelude, prop) => {
  const hits = list.filter((r) => norm(r.prelude) === norm(prelude) && prop in r.decls);
  return hits.length ? hits[hits.length - 1].decls[prop] : undefined;
};

test("--sfade-t/-b/-l/-r are all registered as non-inheriting 0px lengths", () => {
  const list = rules(read("css/tokens.css"));
  const want = { syntax: '"<length>"', inherits: "false", "initial-value": "0px" };
  for (const edge of ["t", "b", "l", "r"]) {
    const r = list.find((x) => x.prelude === `@property --sfade-${edge}`);
    assert.deepEqual(r && r.decls, want, `css/tokens.css registers --sfade-${edge}`);
  }
});

test("a [data-sf-strip] gets a wider sideways fade and no vertical axis", () => {
  const list = rules(read("css/components.css"));
  const px = (v) => Number.parseFloat(v);
  const row = px(decl(list, ".sf-b", "--sfade-b"));
  assert.equal(row, 36, "the row fade stays 36px (pixel baselines read it)");
  // #13409: the strip fade is --sfade-strip, max(48px floor, 1.25 chips), so
  // it stays a chip wide inside the UI-scale zoom; the floor is what we read.
  const strip = decl(list, "[data-sf-strip]", "--sfade-strip");
  assert.ok(strip.includes("var(--chip-h"), `strip fade scales with the chip: ${strip}`);
  const floor = px(strip.slice("max(".length));
  for (const edge of ["l", "r"]) {
    assert.equal(decl(list, `[data-sf-strip].sf-${edge}`, `--sfade-${edge}`), "var(--sfade-strip)");
    assert.ok(floor > row, `strip --sfade-${edge} floor (${floor}px) is wider than the ${row}px row fade`);
  }
  // overflow-x: auto alone computes overflow-y to auto; ScrollFade would then
  // paint a vertical thumb and sf-t/sf-b on a sub-pixel chip overflow.
  assert.equal(decl(list, "[data-sf-strip]", "overflow-y"), "hidden", "[data-sf-strip] pins overflow-y: hidden");
});

test("#16458: the appearance preview row clips its y axis only where it scrolls", () => {
  const list = rules(read("css/appearance-studio.css"));
  const row = '#appearance-studio [data-as="preview-toolbar"] > [data-as="segment"]:first-child';
  const compact = '#pmsettings-inner[data-density="compact"] ' + row;
  assert.equal(decl(list, row, "overflow"), "visible", "a wrapping row is no scroller, strip tag or not");
  assert.equal(decl(list, compact, "overflow-x"), "auto");
  assert.equal(decl(list, compact, "overflow-y"), "hidden", "no vertical axis on the sideways row");
});

test("ScrollFade queries the three strips and tags only them [data-sf-strip]", () => {
  const queried = [];
  const classes = new Map();
  const attrs = new Map();
  const mk = (id, strip) => ({
    id, scrollHeight: 40, scrollWidth: 400, scrollTop: 0, scrollLeft: 0, clientWidth: 200, clientHeight: 40,
    isConnected: true, closest: () => null, matches: (sel) => strip && STRIPS.every((s) => sel.includes(s)),
    classList: { toggle: (c, on) => classes.set(id + "." + c, !!on) },
    setAttribute: (a, v) => attrs.set(id + "." + a, v),
    querySelector: () => null, getBoundingClientRect: () => ({ left: 0, right: 200, width: 200 }),
    style: { setProperty() {}, removeProperty() {} },
  });
  const nav = mk("nav", true), pane = mk("pane", false);
  const ctx = {
    Log: { info() {} }, window: { addEventListener() {} },
    ResizeObserver: class { observe() {} unobserve() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    document: {
      readyState: "complete", addEventListener() {}, getElementById: () => null,
      querySelectorAll: (sel) => { queried.push(sel); return [nav, pane]; },
    },
    getComputedStyle: () => ({ overflowY: "hidden", overflowX: "auto", paddingRight: "0" }),
    setTimeout: () => 0, clearTimeout() {},
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("js/ui/scroll-fade.js"), ctx, { filename: absSrc("js/ui/scroll-fade.js") });
  ctx.window.ScrollFade.paintAll();
  const parts = new Set(queried.flatMap((s) => s.split(",").map((p) => p.trim())));
  const missing = STRIPS.filter((s) => !parts.has(s));
  assert.deepEqual(missing, [], "ScrollFade's region selector includes every strip");
  assert.equal(attrs.get("nav.data-sf-strip"), "", "a strip is tagged [data-sf-strip]");
  assert.equal(attrs.has("pane.data-sf-strip"), false, "a non-strip region is not");
  assert.equal(classes.get("nav.sf-r"), true, "the clipped strip fades its right edge");
});

test("the garage camera drawer is a region, and its own [hidden] flip is watched (#16029 R3)", () => {
  const drawer = { id: "cs-cam-panel" }, regions = [], flips = [];
  const ctx = {
    Log: { info() {} }, window: { addEventListener() {} },
    ResizeObserver: class { observe() {} unobserve() {} },
    MutationObserver: class { observe(el, o) { if (o.attributeFilter && o.attributeFilter.includes("hidden")) flips.push(el); } disconnect() {} },
    document: {
      readyState: "complete", addEventListener() {}, getElementById: () => null, body: {}, documentElement: {},
      // The regions query runs in paintAll; answer the observer's query with the drawer only when it is asked for.
      querySelectorAll: (sel) => { regions.push(sel); return sel.includes(".cs-") || sel.includes(".pane") ? [] : sel.split(",").includes("#cs-cam-panel") ? [drawer] : []; },
    },
    getComputedStyle: () => ({}), setTimeout: () => 0, clearTimeout() {},
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("js/ui/scroll-fade.js"), ctx, { filename: absSrc("js/ui/scroll-fade.js") });
  ctx.window.ScrollFade.paintAll();
  const painted = new Set(regions[regions.length - 1].split(","));   // paintAll's own query is the last one
  assert.equal(painted.has("#cs-cam-panel"), true, "the drawer is a scroll region");
  assert.deepEqual(flips, [drawer], "opening the drawer triggers its first measure");
});

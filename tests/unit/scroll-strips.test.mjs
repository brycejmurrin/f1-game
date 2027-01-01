/* scroll-strips.test.mjs — every SIDEWAYS scroll region declares the whole
 * pattern, not most of it.
 *
 * WHY THIS EXISTS. `.pane` (css/components.css) is the primitive for a region
 * that scrolls DOWN, and it is complete: `overflow-x: hidden`,
 * `overscroll-behavior-y: contain`, `touch-action: manipulation` (pan-y until
 * 2026-11-24: iOS double-tap-zoomed every control inside a pan-only region),
 * `scrollbar-gutter: stable`. Every consumer gets all four by adding one class.
 *
 * There is no horizontal twin, so the four screens that need one each invented
 * it — the garage's category rail, the data hub's tab strip, and the lighting
 * tuner's chips in each of its two tiers. Found 2026-08-12, they disagreed:
 *
 *     strip                     overscroll-x   touch-action   scrollbar
 *     garage #cs-tabs           contain        pan-x          hidden
 *     data hub .dh-tabs         MISSING        MISSING        hidden
 *     tuner .lt-tabs (compact)  contain        pan-x          hidden
 *     tuner .lt-tabs (narrow)   contain        pan-x          hidden
 *     tuner .lt-tabs (flying)   contain        pan-x          hidden
 *
 * Neither omission is cosmetic. Without `touch-action: pan-x` the browser may
 * hand a diagonal drag to an ancestor, so the strip feels dead or the panel
 * behind it moves. Without `overscroll-behavior-x: contain` a flick past the
 * last chip CHAINS outward — and on iOS the thing it chains into is the
 * back-navigation gesture, so overscrolling a tab strip can leave the page.
 *
 * AND NOTHING COULD SEE IT. This is behaviour, not geometry: every box is the
 * right size in the right place, so tools/ui/layout-audit.mjs scores all four
 * green, at every viewport and every scale. The only way to find it was to read
 * the four rules side by side.
 *
 * A no-build codebase cannot express "share these four declarations" without
 * either a class the conditional tiers cannot apply (the same element is a GRID
 * in one tier and a strip in another) or a primitive that names its own
 * consumers. So the rules stay where they are and this asserts they agree —
 * the same answer tools/README.md and docs/COMPONENTS.md already use.
 *
 * Run: node --test tests/unit/scroll-strips.test.mjs  (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";

const CSS = path.join(ROOT, "css");

/** Every INNERMOST block — the ones that hold declarations — with its prelude
 *  and the line it starts on.
 *
 *  Innermost, not top-level: every file here wraps its rules in `@layer
 *  components { … }`, and half of them nest again inside `@media` or
 *  `@container`. A depth-1 scan sees one block per file and finds nothing, which
 *  is exactly what the first version of this did — both tests failed, including
 *  the anti-vacuity one, which is the only reason it was caught rather than
 *  shipping green and vacuous. A block with no `{` inside it is a declaration
 *  block at any depth. */
function blocks(src) {
  const clean = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const out = [];
  const re = /([^{}]*)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(clean))) {
    const line = clean.slice(0, m.index + m[1].length).split("\n").length;
    out.push({ prelude: m[1].trim().replace(/\s+/g, " "), body: m[2], line });
  }
  return out;
}

test("every horizontal scroll strip declares the whole pattern", () => {
  // The three declarations that make a sideways strip actually pan under a
  // thumb. `scrollbar-width` is deliberately NOT required — a visible scrollbar
  // is a look, not a behaviour, and a strip is free to want one.
  // Each declaration's VALUE is part of the pattern: `touch-action: none` (or
  // `pan-y`) on a sideways strip is a dead tab rail on a phone, and
  // `overscroll-behavior-x: auto` is the chain-out this exists to stop. A
  // touch-action that still lets the browser pan sideways (`pan-x` among its
  // tokens, `manipulation`, `auto`) passes; the overscroll must not chain.
  const REQUIRED = {
    "overscroll-behavior-x": (v) => /^(contain|none)$/.test(v),
    "touch-action": (v) => /^(auto|manipulation)$/.test(v) || v.split(/\s+/).includes("pan-x"),
  };
  const valueOf = (body, d) => {
    let last = null;
    for (const m of body.matchAll(new RegExp(`(?:^|[;{\\s])${d}\\s*:\\s*([^;]*)`, "g"))) last = m[1].replace(/\s*!important\s*$/, "").trim();
    return last;
  };
  const bad = [];
  for (const f of fs.readdirSync(CSS).filter((n) => n.endsWith(".css"))) {
    const src = fs.readFileSync(path.join(CSS, f), "utf8");
    for (const b of blocks(src)) {
      // A block that opts into horizontal scrolling. `overflow: auto` shorthand
      // counts too — it turns BOTH axes on, which is how a region becomes a
      // sideways scroller without anyone deciding it should be one.
      const horiz = /overflow-x:\s*(auto|scroll)/.test(b.body)
        || /overflow:\s*(auto|scroll)\b/.test(b.body);
      if (!horiz) continue;
      const missing = Object.entries(REQUIRED).flatMap(([d, ok]) => {
        const v = valueOf(b.body, d);
        return v === null ? [d] : ok(v) ? [] : [`${d} (declares "${v}")`];
      });
      if (missing.length) {
        bad.push(`css/${f}:${b.line} — ${b.prelude.slice(0, 70)} is missing ${missing.join(", ")}`);
      }
    }
  }
  assert.deepEqual(bad, [],
    "a region scrolls sideways without saying how a thumb should drive it. " +
    "`touch-action: pan-x` claims the gesture, or an ancestor may take it; " +
    "`overscroll-behavior-x: contain` stops a flick past the end chaining out, " +
    "which on iOS is the back-navigation gesture. Neither is visible to the " +
    "layout audit — every box is the right size, so the cell scores green");
});

/* THE VERTICAL HALF, asserting ONE declaration rather than two.
 *
 * `overscroll-behavior-y: contain` is unambiguous: a flick at the end of an
 * inner list should not move whatever is behind it. `.pane` sets it, so every
 * screen built from the primitive is covered — and the F1 data hub is not. It
 * rolls its own six scroll regions (`.dh-split-L/R`, `.dh-tpopup-body`,
 * `.dh-telem-main/side`), the largest screen in the app and the one least
 * covered by the shared vocabulary. Found by reading, not by measuring: nothing
 * about the boxes is wrong.
 *
 * `touch-action` is deliberately NOT required here. On a vertical region it is
 * usually `pan-y`, but a region that also wants a horizontal gesture inside it
 * would be broken by that, and this guard cannot tell the two apart. Requiring
 * only what is always right keeps it from becoming a rule people work around. */
test("every vertical scroll region contains its own overscroll", () => {
  const bad = [];
  for (const f of fs.readdirSync(CSS).filter((n) => n.endsWith(".css"))) {
    const src = fs.readFileSync(path.join(CSS, f), "utf8");
    for (const b of blocks(src)) {
      if (!/overflow-y:\s*(auto|scroll)/.test(b.body)) continue;
      if (/overscroll-behavior(-y)?\s*:/.test(b.body)) continue;
      bad.push(`css/${f}:${b.line} — ${b.prelude.slice(0, 70)}`);
    }
  }
  assert.deepEqual(bad, [],
    "a region scrolls vertically without `overscroll-behavior-y: contain`, so a " +
    "flick at the end of it chains into whatever is behind — the screen, or the " +
    "page. `.pane` (css/components.css) sets it; anything not built on the " +
    "primitive has to say it itself");
});

test("the strips are found at all — anti-vacuity", () => {
  // A guard whose matcher silently stops matching is worse than no guard: it
  // goes green forever. This asserts the search still finds the family it was
  // written for.
  let found = 0;
  for (const f of fs.readdirSync(CSS).filter((n) => n.endsWith(".css"))) {
    for (const b of blocks(fs.readFileSync(path.join(CSS, f), "utf8"))) {
      if (/overflow-x:\s*(auto|scroll)/.test(b.body)) found++;
    }
  }
  assert.ok(found >= 4,
    `expected at least the four known horizontal strips, found ${found} — the ` +
    "block parser or the declaration spelling has drifted and this guard is now vacuous");
});

test("#13930: the data hub tab strip is one of the horizontal strips this guards", () => {
  // The hub strip used to wrap (overflow-x: hidden), so the first test never saw it.
  // It scrolls sideways now and must carry the whole pattern; hub.js tags it
  // [data-sf-strip] (data-hub-picker.test.mjs checks the built node).
  const data = blocks(fs.readFileSync(path.join(CSS, "data.css"), "utf8"));
  const hub = data.filter((b) => /(^|,\s*)\.dh-tabs$/.test(b.prelude) && /overflow-x:\s*auto/.test(b.body));
  assert.equal(hub.length, 1, "the base .dh-tabs rule is a horizontal scroller");
});

/* #16458 m1: the SELECTED tab is never off the end of its row. The real scroll-fade.js runs over a 300px strip of
 * 100px tabs that mark their choice the way the screen does, and hears only the attributes it asked to observe. */
const PREVIEW = '[data-as="preview-toolbar"] > :first-child';
function stripRig({ matches, mark, count, on, tagged = false }) {
  let observed = null, timers = [];
  const attrs = new Set(tagged ? ["data-sf-strip"] : []);
  const tabs = Array.from({ length: count }, (_, i) => ({
    attrs: { [mark]: String(i === on) }, closest: (sel) => strip.closest(sel),
    getBoundingClientRect: () => ({ left: i * 100 - strip.scrollLeft, right: i * 100 + 100 - strip.scrollLeft, width: 100 }),
  }));
  const strip = {
    id: "", scrollHeight: 40, clientHeight: 40, scrollWidth: count * 100, clientWidth: 300, scrollTop: 0, scrollLeft: 0,
    isConnected: true, closest: (sel) => (sel.includes(matches) ? strip : null), matches: (sel) => sel.includes(matches),
    setAttribute: (a) => attrs.add(a), hasAttribute: (a) => attrs.has(a),
    querySelector: (sel) => tabs.find((t) => Object.entries(t.attrs).some(([k, v]) => v === "true" && sel.includes(k))) || null,
    getBoundingClientRect: () => ({ left: 0, right: 300, width: 300 }),
    classList: { toggle() {} }, style: { setProperty() {}, removeProperty() {} },
  };
  let notify = null;
  const win = { addEventListener() {} };
  const ctx = {
    Log: { info() {} }, window: win,
    ResizeObserver: class { observe() {} unobserve() {} },
    MutationObserver: class {
      constructor(fn) { this.fn = fn; }
      observe(el, o) { if (el === strip) { observed = o; notify = this.fn; } }
      disconnect() {}
    },
    document: {
      readyState: "complete", addEventListener() {}, getElementById: () => null,
      querySelectorAll: (sel) => (sel.includes(matches) ? [strip] : []),
    },
    getComputedStyle: () => ({ overflowY: "hidden", overflowX: "auto", paddingRight: "0" }),
    setTimeout: (fn) => timers.push(fn), clearTimeout() {},
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  const rel = "js/ui/scroll-fade.js";
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), ctx, { filename: path.join(ROOT, rel) });
  const run = () => { const q = timers; timers = []; q.forEach((fn) => fn()); };
  run();
  return {
    strip,
    paint: () => win.ScrollFade.paintAll(),
    run,
    select(i, settle = true) {
      tabs.forEach((t, j) => { t.attrs[mark] = String(i === j); });
      if (observed && (observed.attributeFilter || []).includes(mark)) {
        notify([{ type: "attributes", attributeName: mark, target: tabs[i] }]);
        if (settle) run();
      }
    },
    inView(i) {
      const r = tabs[i].getBoundingClientRect();
      return r.left >= 0 && r.right <= 300;
    },
  };
}

test("#16458: the livery editor opened on HELMET shows the HELMET tab", () => {
  const r = stripRig({ matches: ".cs-liv-editor", mark: "aria-selected", count: 10, on: 9 });
  assert.equal(r.inView(9), true, `HELMET is inside its row (scrollLeft ${r.strip.scrollLeft})`);
});

test("#16458: the appearance preview shows its last tab, and an earlier one again when it is re-picked", () => {
  const r = stripRig({ matches: PREVIEW, mark: "aria-pressed", count: 9, on: 0 });
  assert.equal(r.strip.scrollLeft, 0, "HOME is in view: the row stays put");
  r.select(8);
  assert.equal(r.inView(8), true, "the last tab is inside its row");
  r.select(0);
  assert.equal(r.inView(0), true, "going back to an earlier tab shows it again");
  r.select(8);
  assert.equal(r.inView(8), true, "and the last tab a second time");
});

test("#16458: the Track Designer's pressed mode is shown too", () => {
  const r = stripRig({ matches: '[data-role="mode-bar"]', mark: "aria-pressed", count: 6, on: 5 });
  assert.equal(r.inView(5), true, `the pressed mode is inside its row (scrollLeft ${r.strip.scrollLeft})`);
});

test("#16458: a finger panning the row is not pulled back to the selected tab", () => {
  const r = stripRig({ matches: ".cs-liv-editor", mark: "aria-selected", count: 10, on: 9 });
  r.strip.scrollLeft = 120;
  r.paint();
  r.select(9);   // the same tab painted again is not a change
  assert.equal(r.strip.scrollLeft, 120, "the pan stands until another tab is selected");
});

test("a swipe right after a tab tap stands: the reveal comes with the tap, not with the later repaint", () => {
  const r = stripRig({ matches: ".cs-liv-editor", mark: "aria-selected", count: 10, on: 0 });
  r.select(9, false);
  assert.equal(r.inView(9), true, "the tapped tab is in view before any timer runs");
  r.strip.scrollLeft = 350;   // the player swipes while the coalesced repaint is still queued
  r.run();
  assert.equal(r.strip.scrollLeft, 350, "the queued repaint leaves the swipe alone");
});

test("#16458: the data hub's own strip is left to hub.js", () => {
  const r = stripRig({ matches: ".dh-tabs", mark: "aria-selected", count: 9, on: 8, tagged: true });
  assert.equal(r.strip.scrollLeft, 0, "ScrollFade does not pan a strip that pans itself");
});

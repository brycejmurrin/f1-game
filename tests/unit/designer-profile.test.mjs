// DesignerProfile (js/editor/profile.js) — per-node height strip for the track
// designer. Pins: grips at control points, ≥44 px touch hits, drag up/down sets
// height (0.25 m lattice, ±60 m), one commit on release, keyboard [ ] / Up/Down /
// Delete flatten / Escape. Screen twin: track-designer-dom.test.mjs.
//
// Run: node --test tests/unit/designer-profile.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { bootEditor, design, read, plain } from "../helpers/editor-vm.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { cssRules } from "../helpers/css-rules.mjs";

const W = 640, H = 72;

function boot(heights, hooks = {}) {
  const { ctx, V, C } = bootEditor();
  const dom = makeDom();
  ctx.document = dom.document;
  ctx.devicePixelRatio = 1;
  const timers = new Map();
  let nextId = 1;
  ctx.setTimeout = (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms }); return id; };
  ctx.clearTimeout = (id) => { timers.delete(id); };
  for (const f of ["js/editor/canvas.js", "js/editor/elev-presets.js", "js/editor/profile.js"]) {
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  }
  const DP = ctx.DesignerProfile;
  const canvas = dom.document.createElement("canvas");
  canvas._rect = { left: 0, top: 0, right: W, bottom: H, width: W, height: H };
  const rec = { arcs: [], texts: [], draws: [], renders: 0 };
  canvas.getContext = () => new Proxy({}, {
    get: (t, k) => {
      if (k === "arc") return (x, y, r) => rec.arcs.push({ x, y, r });
      if (k === "fillText") return (s, x, y) => {
        rec.texts.push(String(s));
        rec.draws.push({ s: String(s), x, y, align: t.textAlign, base: t.textBaseline });
      };
      if (k === "measureText") return (s) => ({ width: String(s).length * 6 });
      if (k === "clearRect") return () => { rec.renders++; rec.arcs.length = 0; rec.texts.length = 0; rec.draws.length = 0; };
      return k in t ? t[k] : () => {};
    },
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const d = design();
  const v = V.check(d);
  const tr = v.tr;
  const n = d.pts.length;
  let list = Array.isArray(heights) ? heights.slice() : new Array(n).fill(0);
  while (list.length < n) list.push(0);
  list = list.slice(0, n);
  const ev = { changes: [], selects: [] };
  let pr = null;
  pr = DP.create(canvas, {
    ...hooks,
    onChange: (i, h, live, all) => {
      ev.changes.push({ i, h, live, all: all ? all.slice() : null });
      if (!live) {
        list = Array.isArray(all) ? all.slice() : list.slice();
        if (!Array.isArray(all)) list[i] = h;
        pr.setHeights(list);
      }
    },
    onSelect: (i, j) => ev.selects.push({ i, j }),
  });
  pr.setBuilt(tr, d.pts);
  pr.setHeights(list);
  // Visible grip arcs: r ≥ 7 (mouse) — ignore larger touch halos.
  const grips = () => rec.arcs.filter((a) => a.r >= 7 && a.r <= 20);
  const fire = (type, at, id = 1, extra) => dom.dispatch(canvas, Object.assign({ type, pointerId: id, clientX: at.x, clientY: at.y }, extra));
  const key = (k, extra) => { const e = Object.assign({ type: "keydown", key: k }, extra); dom.dispatch(canvas, e); return e; };
  return { ctx, C, DP, dom, canvas, pr, tr, d, ev, rec, grips, fire, key, list: () => list, n };
}
const commits = (ev) => ev.changes.filter((c) => !c.live);

test("profile picks the entire column and maps zoomed touch coordinates correctly", () => {
  const h = boot();
  Object.defineProperty(h.canvas, "clientWidth", { value: W });
  Object.defineProperty(h.canvas, "clientHeight", { value: H });
  h.canvas._rect = { left: 10, top: 20, width: W * 1.25, height: H * 1.25 };
  h.pr.resize();
  const g = h.grips()[4];
  h.fire("pointerdown", { x: 10 + g.x * 1.25, y: 21 }, 1, { pointerType: "touch" });
  h.fire("pointerup", { x: 10 + g.x * 1.25, y: 21 }, 1, { pointerType: "touch" });
  assert.equal(h.pr.selected(), 4, "selection follows horizontal position even away from the grip");
  assert.equal(commits(h.ev).length, 0);
});

test("range dragging selects points without editing heights; zoom and pan stay view-only", () => {
  const h = boot(null, { rangeSelect: () => true });
  const gs = h.grips(), a = gs[2], b = gs[7];
  h.fire("pointerdown", { x: a.x, y: 2 }, 1, { pointerType: "mouse" });
  h.fire("pointermove", { x: b.x, y: 55 });
  h.fire("pointerup", { x: b.x, y: 55 });
  assert.deepEqual(plain(h.pr.selection()), { sel: 2, span: 7 });
  assert.equal(h.ev.changes.length, 0, "a range gesture never becomes a height drag");
  h.pr.zoom(4);
  assert.equal(h.pr.view().span, 0.25);
  h.pr.pan(10);
  assert.equal(h.pr.view().start, 0.75);
  h.pr.fit();
  assert.deepEqual(plain(h.pr.view()), { start: 0, span: 1 });
  assert.equal(h.ev.changes.length, 0);
});

test("armed range end preserves the profile's existing anchor", () => {
  const h = boot(null, { extendSelection: () => true });
  const g = h.grips()[8];
  h.pr.select(3);
  h.fire("pointerdown", { x: g.x, y: g.y });
  h.fire("pointerup", { x: g.x, y: g.y });
  assert.deepEqual(plain(h.pr.selection()), { sel: 3, span: 8 });
  assert.equal(h.ev.changes.length, 0);
});

test("one grip per control point; touch hit radius is ≥44 px", () => {
  const h = boot();
  assert.equal(h.canvas.tabIndex, 0);
  assert.equal(h.canvas.getAttribute("role"), null);
  assert.ok(h.grips().length >= h.n, "a grip arc per control point");
  assert.equal(h.DP.HIT_TOUCH, 44);
  assert.ok(h.DP.HIT_TOUCH >= 44);
});

test("every DesignerProfile gesture threshold is DesignerCanvas's own (one home, #12611)", () => {
  const h = boot(), DC = h.ctx.DesignerCanvas;
  for (const k of ["HIT_PX", "HIT_TOUCH", "DRAG_MOUSE", "DRAG_TOUCH"]) {
    assert.equal(typeof h.DP[k], "number", k);
    assert.equal(h.DP[k], DC[k], k);
  }
  // A retune of the map reaches the strip: the export reads DesignerCanvas, not a copy.
  const was = DC.DRAG_TOUCH;
  h.ctx.DesignerCanvas = Object.assign({}, DC, { DRAG_TOUCH: was + 3 });
  try { assert.equal(h.DP.DRAG_TOUCH, was + 3); } finally { h.ctx.DesignerCanvas = DC; }
});

test("dragging a grip up sets the node height and commits ONCE on release", () => {
  const h = boot();
  h.pr.render();
  const gs = h.grips();
  assert.ok(gs.length >= 1, "grips drawn");
  // Hit the first grip by its recorded centre.
  const g = gs[0];
  h.fire("pointerdown", { x: g.x, y: g.y }, 1, { pointerType: "mouse" });
  assert.ok(h.ev.selects.length >= 1, "press selects a node");
  const i = h.pr.selected();
  assert.ok(i >= 0);
  for (let dy = 10; dy <= 200; dy += 20) h.fire("pointermove", { x: g.x, y: g.y - dy });
  assert.ok(h.ev.changes.some((c) => c.live), "live changes while dragging");
  assert.equal(commits(h.ev).length, 0, "nothing committed mid-drag");
  h.fire("pointerup", { x: g.x, y: g.y - 200 });
  assert.equal(commits(h.ev).length, 1, "one commit on release");
  assert.equal(commits(h.ev)[0].i, i);
  assert.ok(commits(h.ev)[0].h > 0, "drag up raises height: " + commits(h.ev)[0].h);
});

test("select-without-move: tap keeps height; below-threshold jitter keeps height; drag on selected moves", () => {
  const hs = new Array(16).fill(0); hs[2] = 4;
  const h = boot(hs);
  h.pr.render();
  const g = h.grips()[2] || h.grips()[0];
  assert.ok(g, "grip drawn");
  const h0 = h.list()[h.pr.selected() >= 0 ? h.pr.selected() : 2];
  // Tap: select only.
  h.fire("pointerdown", { x: g.x, y: g.y }, 1, { pointerType: "mouse" });
  const i = h.pr.selected();
  assert.ok(i >= 0);
  h.fire("pointerup", { x: g.x, y: g.y }, 1, { pointerType: "mouse" });
  assert.equal(commits(h.ev).length, 0, "tap does not commit a height change");
  assert.equal(h.list()[i], 4, "tap keeps the node's height");
  // Below-threshold vertical jitter (mouse DRAG_MOUSE = 6).
  h.fire("pointerdown", { x: g.x, y: g.y }, 2, { pointerType: "mouse" });
  h.fire("pointermove", { x: g.x + 20, y: g.y - 4 }, 2, { pointerType: "mouse" }); // horizontal ignored; |dy|<6
  h.fire("pointerup", { x: g.x + 20, y: g.y - 4 }, 2, { pointerType: "mouse" });
  assert.equal(commits(h.ev).length, 0, "below-threshold jitter does not move height");
  assert.equal(h.list()[i], 4);
  // Already selected + drag above threshold → height changes.
  h.fire("pointerdown", { x: g.x, y: g.y }, 3, { pointerType: "mouse" });
  assert.equal(h.pr.selected(), i, "still selected");
  h.fire("pointermove", { x: g.x + 40, y: g.y - 80 }, 3, { pointerType: "mouse" }); // vertical only
  h.fire("pointerup", { x: g.x + 40, y: g.y - 80 }, 3, { pointerType: "mouse" });
  assert.equal(commits(h.ev).length, 1, "deliberate vertical drag commits");
  assert.ok(commits(h.ev)[0].h !== 4, "height changed from " + h0);
  assert.equal(h.DP.DRAG_MOUSE, 6);
  assert.equal(h.DP.DRAG_TOUCH, 10);
});

test("keyboard: [ ] pick, Up/Down height, Delete flattens, Escape clears", () => {
  const hs = new Array(16).fill(0); hs[3] = 4;
  const h = boot(hs);
  h.pr.select(3);
  assert.equal(h.canvas.dataset.arrows, "own");
  h.key("ArrowUp");
  assert.equal(commits(h.ev).at(-1).h, 5);
  h.key("ArrowDown", { shiftKey: true });
  assert.equal(commits(h.ev).at(-1).h, 0);
  h.pr.setHeights(h.list().map((_, i) => (i === 3 ? 4 : 0)));
  h.pr.select(3);
  h.key("Delete");
  assert.equal(commits(h.ev).at(-1).h, 0);
  h.pr.select(2);
  h.key("Escape");
  assert.equal(h.pr.selected(), -1);
  assert.equal(h.canvas.dataset.arrows, "pass");
});

test("accessible name names the selected point height", () => {
  const n = design().pts.length;
  const hs = new Array(n).fill(0); hs[1] = 3;
  const h = boot(hs);
  assert.match(h.canvas.getAttribute("aria-label"), new RegExp(n + " control points"));
  h.pr.select(1);
  h.pr.render();
  assert.match(h.canvas.getAttribute("aria-label"), new RegExp("Point 2 of " + n + ": \\+3 m"));
});

test("flat elevation: one height label when max and min round equal (no colliding dual 0 m)", () => {
  const h = boot();
  h.pr.render();
  const heightLabels = h.rec.texts.filter((t) => / m$/.test(t) && !/PT /.test(t));
  assert.equal(heightLabels.length, 1, "one coalesced label: " + heightLabels.join(","));
  assert.equal(heightLabels[0], "0 m");
});

test("flat elevation: the end label stays inside the canvas and above the mid-height line (G565, #11132)", () => {
  const h = boot();
  h.pr.render();
  const d = h.rec.draws.find((r) => r.s === "0 m");
  assert.ok(d, "the 0 m label is drawn");
  assert.equal(d.align, "right");
  const tw = d.s.length * 6, fontPx = 11;
  assert.ok(d.x <= W && d.x - tw >= 0, "label x inside the canvas: x=" + d.x);
  const top = d.base === "top" ? d.y : d.base === "bottom" ? d.y - fontPx : d.y - fontPx / 2;
  assert.ok(top >= 0, "label not clipped at the top: " + top);
  // The flat line sits at H/2 (frame centred on 0 m).
  assert.ok(top + fontPx < H / 2, "label bottom " + (top + fontPx) + " clears the line at " + H / 2);
});

test("span elev: selection API + Up/Down offset every grip in the group by the same delta", () => {
  const n = design().pts.length;
  const hs = new Array(n).fill(0);
  for (let i = 2; i <= 5; i++) hs[i] = i; // relative hills inside the span
  const h = boot(hs);
  h.pr.select(2, 5);
  assert.deepEqual(plain(h.pr.selection()), { sel: 2, span: 5 });
  assert.deepEqual(plain(h.ev.selects.at(-1)), { i: 2, j: 5 });
  h.ev.changes.length = 0;
  h.key("ArrowUp");
  assert.equal(commits(h.ev).length, 1);
  const all = plain(commits(h.ev)[0].all);
  assert.ok(Array.isArray(all) && all.length === n, "commit carries the full heights[]");
  for (let i = 2; i <= 5; i++) assert.equal(all[i], hs[i] + 1, "point " + i + " keeps relative height");
  assert.equal(all[0], 0, "outside the span stays put");
  assert.equal(all[1], 0);
  // Delete flattens the whole span.
  h.ev.changes.length = 0;
  h.key("Delete");
  const flat = plain(commits(h.ev).at(-1).all);
  for (let i = 2; i <= 5; i++) assert.equal(flat[i], 0, "span flattened");
});

for (const sign of [1, -1]) {
  const bound = sign * 60, outward = sign > 0 ? "ArrowUp" : "ArrowDown";
  test(`span keyboard offsets preserve relative hills at ${bound} m`, () => {
    const hs = new Array(design().pts.length).fill(0);
    hs[2] = sign * 58; hs[3] = sign * 59;
    const h = boot(hs);
    h.pr.select(2, 3);
    h.key(outward, { shiftKey: true });
    assert.equal(commits(h.ev).length, 1);
    assert.deepEqual(plain(h.list()).slice(2, 4), [sign * 59, bound], "the whole group stops at its first boundary");
    assert.equal(h.list()[1], 0, "outside the span stays put");
    h.key(outward);
    assert.equal(commits(h.ev).length, 1, "a blocked offset does not commit or flatten the group");
    assert.deepEqual(plain(h.list()).slice(2, 4), [sign * 59, bound]);
    h.key(sign > 0 ? "ArrowDown" : "ArrowUp");
    assert.deepEqual(plain(h.list()).slice(2, 4), hs.slice(2, 4), "the group can move away from the boundary");
    h.pr.select(2);
    h.key(outward, { shiftKey: true });
    assert.equal(h.list()[2], bound, "a single node still reaches its own boundary");
  });

  test(`span drag preview and release preserve relative hills at ${bound} m`, () => {
    const hs = new Array(design().pts.length).fill(0);
    hs[2] = sign * 58; hs[3] = sign * 59;
    const h = boot(hs);
    h.pr.select(2, 3);
    // Select the grip by column: selected grip halos add extra recorded arcs.
    const g = h.grips().find((p) => p.r === 9);
    assert.ok(g, "selected anchor grip drawn");
    const to = { x: g.x, y: g.y - sign * 2000 };
    h.fire("pointerdown", g, 1, { pointerType: "mouse" });
    h.fire("pointermove", to);
    assert.equal(commits(h.ev).length, 0, "preview does not commit");
    assert.ok(h.ev.changes.some((c) => c.live), "drag emits a live preview");
    for (const c of h.ev.changes) {
      assert.deepEqual(plain(c.all).slice(2, 4), [sign * 59, bound], "live group stops together");
      assert.equal(c.h, sign * 59, "live anchor reports the bounded offset");
    }
    h.fire("pointerup", to);
    assert.equal(commits(h.ev).length, 1, "one commit on release");
    assert.deepEqual(plain(h.list()).slice(2, 4), [sign * 59, bound]);
    assert.equal(h.list()[1], 0, "outside the span stays put");
    const before = h.ev.changes.length;
    h.fire("pointerdown", g, 2, { pointerType: "mouse" });
    h.fire("pointermove", to, 2);
    h.fire("pointerup", to, 2);
    assert.equal(h.ev.changes.length, before, "dragging beyond the bound emits no change");
    assert.deepEqual(plain(h.list()).slice(2, 4), [sign * 59, bound]);
  });
}

test("destroy removes every input subscription and is idempotent", () => {
  const h = boot();
  const removed = [];
  const remove = h.canvas.removeEventListener;
  h.canvas.removeEventListener = (type, fn) => { removed.push(type); remove(type, fn); };
  h.pr.destroy(); h.pr.destroy();
  // Every registration must be gone, not just a remove call per type: a
  // destroy that removed a different function reference leaves the real one live.
  const live = [...h.canvas._listeners].filter(([, l]) => l.length).map(([t, l]) => `${t}×${l.length}`);
  assert.deepEqual(live, [], "listeners still registered after destroy");
  assert.deepEqual(removed.sort(), ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture', 'keydown'].sort());
  const before = JSON.stringify(h.ev);
  h.dom.dispatch(h.canvas, { type: "keydown", key: "ArrowUp" });
  assert.equal(JSON.stringify(h.ev), before);
});

for (const dy of [-8, 8]) {
  test(`held elevation grip applies live delta once: ${dy}`, () => {
    const h = boot();
    const before = h.grips()[0];
    const span = Math.max(8, Math.max(...h.tr.py) - Math.min(...h.tr.py));
    h.fire("pointerdown", before, 1, { pointerType: "mouse" });
    h.fire("pointermove", { x: before.x, y: before.y + dy });
    const change = h.ev.changes.find((c) => c.live);
    assert.ok(change);
    const selected = h.rec.arcs.find((a) => a.r === 9);
    const expected = before.y - change.h * (H - 6) / span;
    assert.ok(Math.abs(selected.y - expected) < 0.05, `${selected.y} should follow live profile ${expected}`);
    assert.equal(commits(h.ev).length, 0);
    h.fire("pointerup", { x: before.x, y: before.y + dy });
    assert.equal(commits(h.ev)[0].h, change.h);
  });
}

test("elevation is per-node heights: setHeights drives the selected point and the commit carries heights[]", () => {
  const h = boot();
  const list = h.list().slice(); list[3] = 10;
  h.pr.setHeights(list);
  h.pr.select(3);
  assert.match(h.canvas.getAttribute("aria-label"), /Point 4 of \d+: \+?10(\.0+)? m/, "the node's own height");
  h.pr.select(2);
  assert.match(h.canvas.getAttribute("aria-label"), /Point 3 of \d+: \+?0(\.0+)? m/, "its neighbour keeps 0: no hill spreads it");
  h.pr.select(3);
  h.key("ArrowUp");
  const c = commits(h.ev).at(-1);
  assert.equal(c.i, 3); assert.equal(c.h, 11);
  assert.equal(c.all.length, h.n, "a whole heights[] (no hill objects)");
  assert.deepEqual(c.all.filter((v, k) => k !== 3 && v !== 0), [], "only node 3 changed");
});

test("an unbuildable edit keeps the selection: setBuilt(null) then setSelection holds the point and span (W10 #1)", () => {
  const h = boot();
  h.pr.select(4, 7);
  h.ev.selects.length = 0;
  // validate.js: off the map / under the minimum / over 14 km / a build error → verdict.tr null.
  h.pr.setBuilt(null, h.d.pts);
  h.pr.setSelection(4, 7);   // designer.js syncProfile
  assert.deepEqual(plain(h.pr.selection()), { sel: 4, span: 7 });
  assert.deepEqual(plain(h.ev.selects), [], "no onSelect(-1, -1) wiping FIX / DELETE POINT / TEST HERE");
  h.pr.setSelection(h.n + 3, -1);
  assert.deepEqual(plain(h.pr.selection()), { sel: -1, span: -1 }, "an index past the control loop still clears");
});

test("unbuildable edit: keyboard still edits, clears and walks the kept points", () => {
  const h = boot();
  const before = plain(h.list());
  h.pr.setBuilt(null, h.d.pts);
  h.pr.setSelection(4, -1);
  assert.equal(h.pr.selected(), 4);
  h.ev.changes.length = 0;
  h.key("ArrowUp");
  const c = commits(h.ev).at(-1);
  assert.equal(c && c.i, 4, "ArrowUp fires onChange for the kept point");
  assert.equal(c && c.h, before[4] + 1);
  assert.equal(h.list()[4], before[4] + 1, "nodeH rose");
  assert.deepEqual(plain(h.list()).filter((_, i) => i !== 4), before.filter((_, i) => i !== 4), "only the selected point moved");
  const named = "Elevation profile. Point 5 of " + h.n;
  assert.equal(String(h.canvas.getAttribute("aria-label")).slice(0, named.length), named, "the accessible name still names the point");
  h.key("Escape");
  assert.equal(h.pr.selected(), -1, "Escape clears");
  h.key("]");
  assert.equal(h.pr.selected(), 0, "] walks onto the first point");
  h.key("]");
  assert.equal(h.pr.selected(), 1);
  h.key("[");
  assert.equal(h.pr.selected(), 0, "[ walks back");
  h.pr.setSelection(4, -1);
  h.key("[");
  assert.equal(h.pr.selected(), 3);
  h.key("]");
  assert.equal(h.pr.selected(), 4);
});

test("Tab is left to the browser: the strip never traps keyboard focus (W10 #5)", () => {
  const h = boot();
  for (const shiftKey of [false, true]) {
    const e = h.key("Tab", { shiftKey });
    assert.notEqual(e.defaultPrevented, true, "Tab" + (shiftKey ? "+Shift" : "") + " with nothing selected");
  }
  h.key("]");
  assert.equal(h.pr.selected(), 0, "] still picks");
  const e = h.key("Tab");
  assert.notEqual(e.defaultPrevented, true, "Tab with a point selected moves focus on");
  assert.equal(h.pr.selected(), 0, "…without cycling the point");
});

test("dragging a span that runs over the start line lifts every point in it once, and nothing else", () => {
  const n = design().pts.length;
  const hs = new Array(n).fill(0);
  hs[n - 2] = 1; hs[n - 1] = 2; hs[0] = 3; hs[1] = 4;
  const h = boot(hs);
  h.pr.select(n - 2, 1);
  assert.deepEqual(plain(h.pr.selection()), { sel: n - 2, span: 1 });
  const g = h.grips().find((p) => p.r === 9);
  assert.ok(g, "selected anchor grip drawn");
  const to = { x: g.x, y: g.y - 12 };
  h.fire("pointerdown", g, 1, { pointerType: "mouse" });
  h.fire("pointermove", to);
  h.fire("pointerup", to);
  assert.equal(commits(h.ev).length, 1, "one commit on release");
  const all = plain(h.list()), dh = all[n - 2] - hs[n - 2];
  assert.ok(dh > 0, "the group rose");
  for (const i of [n - 2, n - 1, 0, 1]) assert.equal(all[i], hs[i] + dh, "point " + i + " keeps its relative height");
  for (let i = 2; i < n - 2; i++) assert.equal(all[i], 0, "point " + i + " outside the wrapped span stays put");
});

test("idle repaint draws tr.py itself: no per-render height copy unless a drag has moved (#11665)", () => {
  const h = boot(), py0 = Array.from(h.tr.py);
  const F64 = vm.runInContext("Float64Array", h.ctx), from = F64.from;
  let copies = 0;
  F64.from = function (...a) { copies++; return from.apply(this, a); };
  try {
    for (let i = 0; i < 5; i++) h.pr.render();
    assert.equal(copies, 0, "five idle renders copy no heights");
    const g = h.grips()[2];
    h.fire("pointerdown", g); h.fire("pointermove", { x: g.x, y: g.y - 30 });
    assert.ok(copies > 0, "a moved drag draws a lifted copy, never tr.py itself");
    h.fire("pointerup", { x: g.x, y: g.y - 30 });
  } finally { F64.from = from; }
  assert.deepEqual(Array.from(h.tr.py), py0, "the drag never wrote tr.py");
});

test("dense polygon: idle grips shrink to the point spacing instead of a solid band of circles", () => {
  const h = boot();
  const tr = h.tr, n = 300, pts = [];
  for (let i = 0; i < n; i++) { const k = Math.floor(i / n * tr.n); pts.push([tr.px[k], tr.pz[k]]); }
  h.pr.setBuilt(tr, pts);
  h.pr.setHeights(new Array(n).fill(0).map((_, i) => Math.round(5 * Math.sin(i / 9) * 4) / 4));
  h.pr.render();
  const gap = W / n;
  const arcs = h.rec.arcs.filter((a) => a.r < 20);
  assert.ok(arcs.length >= n, "every control point is still drawn");
  assert.ok(arcs.every((a) => a.r <= gap * 0.5 + 1e-6 || a.r <= 1.5), "no idle grip is wider than ~half its spacing (was 7 px: overlapping band)");
});

/* #11132 G580 — portrait designer (393x852): the .td-foot divider cut the rail's last row (SELECT ALL / CLEAR /
   FOCUS). The foot stays IN FLOW below .td-body (never overlaid) and the portrait rail's end pad is a full chip
   row, so that row scrolls wholly clear of the divider. Rules read from css/editor.css. */
const editor = cssRules(read("css/editor.css"));
const portrait = (r) => r.context.some((c) => /orientation:\s*portrait/.test(c));

test("portrait .td-foot is in flow: no rule overlays it on the scrolled rail", () => {
  const overlay = editor.filter((r) => /\.td-foot(?![\w-])/.test(r.selector) && !/\.td-foot\s+\S/.test(r.selector)
    && /^(absolute|fixed|sticky)$/.test(r.decls.get("position") || ""));
  assert.deepEqual(overlay.map((r) => r.selector), [], "the foot must sit below .td-body, not over it");
});

test("portrait rail end pad is a full chip row and wins the cascade over the base pad", () => {
  const rail = editor.map((r, i) => ({ ...r, i }))
    .filter((r) => r.selector === "#trackdesigner .td-rail" && r.decls.has("padding-bottom"));
  const p = rail.filter(portrait);
  assert.ok(p.length, "a portrait #trackdesigner .td-rail padding-bottom exists");
  const last = p[p.length - 1];
  assert.equal(last.decls.get("padding-bottom"), "calc(var(--tap-paint) + var(--gap))", "pad ≥ one chip row plus a gap");
  const base = rail.filter((r) => !r.context.length);
  for (const b of base) assert.ok(last.i > b.i, "the portrait pad comes after the base pad (same specificity)");
});

// #12608 B2: a grip drag painted synchronously on every pointermove.
test("a grip drag's pointermove burst paints once per frame; release paints now", () => {
  const h = boot();
  const queue = new Map();
  let rid = 1;
  h.ctx.requestAnimationFrame = (fn) => { const id = rid++; queue.set(id, fn); return id; };
  h.ctx.cancelAnimationFrame = (id) => { queue.delete(id); };
  const flush = () => { const due = [...queue.values()]; queue.clear(); for (const fn of due) fn(); return due.length; };
  h.pr.render();
  const g = h.grips()[0];
  h.fire("pointerdown", { x: g.x, y: g.y }, 1, { pointerType: "mouse" });
  const before = h.rec.renders, lives = h.ev.changes.length;
  for (let k = 1; k <= 5; k++) h.fire("pointermove", { x: g.x, y: g.y - 10 * k }, 1, { pointerType: "mouse" });
  assert.equal(h.rec.renders, before, "zero synchronous renders during the moves");
  assert.ok(h.ev.changes.length - lives >= 4, "the live height hook still fires per move");
  assert.equal(queue.size, 1, "one frame pending, not five");
  assert.equal(flush(), 1);
  assert.equal(h.rec.renders, before + 1, "five moves, one render");
  h.fire("pointermove", { x: g.x, y: g.y - 70 }, 1, { pointerType: "mouse" });
  assert.equal(queue.size, 1);
  h.fire("pointerup", { x: g.x, y: g.y - 70 }, 1, { pointerType: "mouse" });
  assert.equal(queue.size, 0, "release renders now and drops the pending frame");
  assert.equal(commits(h.ev).length, 1);
  h.fire("pointerdown", { x: g.x, y: g.y }, 1, { pointerType: "mouse" });
  h.fire("pointermove", { x: g.x, y: g.y - 40 }, 1, { pointerType: "mouse" });
  assert.equal(queue.size, 1);
  h.pr.destroy();
  assert.equal(queue.size, 0, "destroy() cancels a pending frame");
});

/** UI SIZE 115%: the real CssZoom over a canvas laid out at local (20, 30, w × h).
 *  `old` = Safari < 26.4 (box without the zoom, no currentCSSZoom); else a visual-rect engine. */
function zoomPage(ctx, canvas, old, w, h) {
  const Z = 1.15;
  class Rect { constructor(x, y, rw, rh) { Object.assign(this, { x, y, left: x, top: y, width: rw, height: rh }); } }
  const real = ctx.document.createElement;
  ctx.document.createElement = (tag) => {
    const el = real(tag);
    if (tag === "div") el.getBoundingClientRect = () => (old ? new Rect(0, 0, 100, 50) : new Rect(0, 0, 200, 100));   // the zoom: 2 probe
    return el;
  };
  ctx.DOMRect = Rect;
  ctx.getComputedStyle = (el) => ({ zoom: el === canvas ? "1.15" : "1" });
  vm.runInContext(read("js/ui/css-zoom.js"), ctx, { filename: absSrc("js/ui/css-zoom.js") });
  if (!old) canvas.currentCSSZoom = Z;
  const k = old ? 1 : Z;
  canvas._rect = new Rect(20 * k, 30 * k, w * k, h * k);
  for (const [key, v] of [["clientWidth", w], ["clientHeight", h], ["offsetWidth", w], ["offsetHeight", h]]) Object.defineProperty(canvas, key, { value: v, configurable: true });
  return Z;
}

for (const old of [true, false]) {
  test(`UI SIZE 115%: a tap picks the grip under the finger (${old ? "Safari < 26.4, box without the zoom" : "visual-rect engine"}) (#15547)`, () => {
    const h = boot();
    const Z = zoomPage(h.ctx, h.canvas, old, W, H);
    h.pr.resize();
    const gs = h.grips();   // before a selection adds its own ring
    for (const i of [1, 4, h.n - 2]) {
      const g = gs[i], at = { x: (20 + g.x) * Z, y: (30 + g.y) * Z };
      h.fire("pointerdown", at, 1, { pointerType: "touch" });
      h.fire("pointerup", at, 1, { pointerType: "touch" });
      assert.equal(h.pr.selected(), i, "the finger is on grip " + i);
    }
  });
}

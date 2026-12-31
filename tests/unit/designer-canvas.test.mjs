// DesignerCanvas (js/editor/canvas.js) alone, in a Node VM over the real engine
// (tests/helpers/editor-vm.mjs) and tests/helpers/mini-dom.mjs, with a recording
// 2D context and a hand-driven setTimeout on the VM global. Pins the canvas
// affordances the designer screen codes against: a long-press on a handle fires
// onContext once and never becomes a drag (cancelled by movement, a second
// pointer, pointercancel, lostpointercapture); the stamp tool's ghost is a
// dashed COL.ghost polyline drawn only while a previewFn is set and a handle is
// hovered / selected; the measurement chip reads "R <n> m" / STRAIGHT while a
// handle is dragged and "<n> m" over a selected span; a touch press widens the
// hit radius to HIT_TOUCH; SPEED (setHeat) fills one COL.spd* polygon per run
// of nodes in one speed bucket, and the static thumb() strokes an outline and
// its start tick. The screen-level twin is track-designer-dom.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { bootEditor, read, plain, design } from "../helpers/editor-vm.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { canvasCtx } from "../helpers/canvas-ctx.mjs";

/** The canvas module on the engine VM, a recording context and manual timers. */
function boot(hooksExtra = {}, pts = null, wrapShape = null) {
  const { ctx, S } = bootEditor();
  if (wrapShape) ctx.TrackShape = wrapShape(ctx.TrackShape);
  const dom = makeDom();
  ctx.document = dom.document;
  ctx.devicePixelRatio = 1;
  // Timers the test owns: setTimeout queues, run() fires what is still armed.
  const timers = new Map();
  let nextId = 1;
  ctx.setTimeout = (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms }); return id; };
  ctx.clearTimeout = (id) => { timers.delete(id); };
  const runTimers = () => { const due = [...timers.entries()]; timers.clear(); for (const [, t] of due) t.fn(); return due.length; };
  vm.runInContext(read("js/editor/scenery-preview.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/editor/scenery-preview.js") });
  vm.runInContext(read("js/editor/canvas.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/editor/canvas.js") });
  const DC = ctx.DesignerCanvas;
  const canvas = dom.document.createElement("canvas");
  canvas._rect = { left: 0, top: 0, right: 640, bottom: 400, width: 640, height: 400 };
  const rec = { strokes: [], dashes: [], texts: [], arcs: [], fills: [] };
  canvas.getContext = () => {
    const st = { _dash: [] };
    return new Proxy(st, {
      get: (t, k) => {
        if (k === "stroke") return () => rec.strokes.push({ style: t.strokeStyle, dash: t._dash.slice(), width: t.lineWidth });
        if (k === "fill") return () => rec.fills.push(t.fillStyle);
        if (k === "setLineDash") return (d) => { t._dash = d.slice(); rec.dashes.push(d.slice()); };
        if (k === "fillText") return (s) => rec.texts.push(String(s));
        if (k === "arc") return (x, y, r) => rec.arcs.push(r);
        if (k === "measureText") return (s) => ({ width: String(s).length * 6 });
        return k in t ? t[k] : () => {};
      },
      set: (t, k, v) => { t[k] = v; return true; },
    });
  };
  const ev = { changes: [], picks: [], contexts: [], selects: [] };
  let cv = null;
  cv = DC.create(canvas, Object.assign({
    onChange: (p, kind) => { ev.changes.push({ pts: p, kind }); cv.setPoints(p); },
    onPick: (i, e) => ev.picks.push(i), onSelect: (i, j) => ev.selects.push({ i, j: j == null ? -1 : j }),
    onContext: (i, at) => ev.contexts.push({ i, at }),
  }, hooksExtra));
  if (!pts) {
    pts = [];
    for (let i = 0; i < 24; i++) { const t = i / 24 * Math.PI * 2; pts.push([Math.round(300 * Math.cos(t) * 4) / 4, Math.round(200 * Math.sin(t) * 4) / 4]); }
  }
  cv.setPoints(pts);
  const scr = (p) => { const v = cv.view(); return { clientX: (v.cx - p[0]) * v.scale + v.w / 2, clientY: (v.cz - p[1]) * v.scale + v.h / 2 }; };
  const fire = (type, at, id = 1, extra) => dom.dispatch(canvas, Object.assign({ type, pointerId: id }, at, extra));
  const off = (at, dx, dy) => ({ clientX: at.clientX + dx, clientY: at.clientY + dy });
  return { ctx, S, DC, dom, canvas, cv, ev, pts, scr, fire, off, rec, timers, runTimers };
}

test("range drag on the map selects a continuous section without moving the road", () => {
  const h = boot({ rangeSelect: () => true });
  const a = h.scr(h.pts[3]), b = h.scr(h.pts[8]);
  h.fire("pointerdown", a, 1, { pointerType: "mouse" });
  h.fire("pointermove", b);
  h.fire("pointerup", b);
  assert.deepEqual(plain(h.cv.selection()), { sel: 3, span: 8 });
  assert.equal(h.ev.changes.length, 0);
  assert.equal(h.ev.picks.length, 0, "range release does not collapse back to one point");
});

test("armed end selection does not replace the map anchor on pointerdown", () => {
  let picked;
  const h = boot({ extendSelection: () => true, onPick: (i, e) => { picked = { i, shift: e.shiftKey }; } });
  h.cv.setSelection(3, -1);
  const p = h.scr(h.pts[8]);
  h.fire("pointerdown", p);
  assert.deepEqual(plain(h.cv.selection()), { sel: 3, span: -1 });
  h.fire("pointerup", p);
  assert.deepEqual(picked, { i: 8, shift: true });
  assert.equal(h.ev.changes.length, 0);
});

test("long-press: a handle held 500 ms fires onContext once, keeps it selected and never becomes a drag", () => {
  const h = boot();
  const a = h.scr(h.pts[5]);
  h.fire("pointerdown", a, 1, { pointerType: "touch" });
  assert.equal(h.timers.size, 1, "one hold timer armed on a handle press");
  assert.equal([...h.timers.values()][0].ms, h.DC.HOLD_MS);
  assert.equal(h.DC.HOLD_MS, 500);
  h.fire("pointermove", h.off(a, 4, 0), 1, { pointerType: "touch" });     // finger jitter, under 6 px
  assert.equal(h.runTimers(), 1);
  assert.equal(h.ev.contexts.length, 1);
  assert.equal(h.ev.contexts[0].i, 5);
  assert.ok(Math.abs(h.ev.contexts[0].at.x - (a.clientX + 4)) < 1e-9 && Math.abs(h.ev.contexts[0].at.y - a.clientY) < 1e-9, "canvas-relative pointer position: " + JSON.stringify(plain(h.ev.contexts[0].at)));
  h.fire("pointermove", h.off(a, 60, 30), 1, { pointerType: "touch" });   // after the hold: no drag
  h.fire("pointerup", h.off(a, 60, 30), 1, { pointerType: "touch" });
  assert.equal(h.runTimers(), 0, "nothing re-armed");
  assert.equal(h.ev.contexts.length, 1, "fired once");
  assert.equal(h.ev.changes.length, 0, "the release after a long-press moves nothing");
  assert.deepEqual(h.ev.picks, [], "…and picks nothing");
  assert.equal(h.cv.selection().sel, 5, "the held handle stays selected");
  // The next press is an ordinary drag again (mouse: threshold alone is enough).
  const b = h.scr(h.pts[8]);
  h.fire("pointerdown", b, 2, { pointerType: "mouse" });
  h.fire("pointermove", h.off(b, 30, 0), 2, { pointerType: "mouse" });
  h.fire("pointerup", h.off(b, 30, 0), 2, { pointerType: "mouse" });
  assert.equal(h.ev.changes.length, 1);
  assert.equal(h.ev.changes[0].kind, "move");
  assert.equal(h.ev.contexts.length, 1);
});

test("long-press is cancelled by 10 px of movement, a second pointer, pointercancel and lostpointercapture", () => {
  const h = boot();
  const a = h.scr(h.pts[3]);
  // moved 10 px: the timer is cleared and the drag goes on
  h.fire("pointerdown", a, 1);
  h.fire("pointermove", h.off(a, 10, 0), 1);
  assert.equal(h.timers.size, 0, "movement past 6 px clears the hold timer");
  h.fire("pointerup", h.off(a, 10, 0), 1);
  assert.equal(h.ev.contexts.length, 0);
  assert.equal(h.ev.changes.length, 1, "it stayed a drag");
  // a second pointer: a pinch, never a context
  const b = h.scr(h.ev.changes[0].pts[6]);
  h.fire("pointerdown", b, 2);
  assert.equal(h.timers.size, 1);
  h.fire("pointerdown", h.off(b, 120, 80), 3);
  assert.equal(h.timers.size, 0, "a second pointer clears the hold timer");
  h.runTimers();
  h.fire("pointerup", b, 2); h.fire("pointerup", h.off(b, 120, 80), 3);
  // pointercancel / lostpointercapture
  for (const kind of ["pointercancel", "lostpointercapture"]) {
    const c = h.scr(h.ev.changes[0].pts[9]);
    h.fire("pointerdown", c, 4);
    h.fire(kind, {}, 4);
    assert.equal(h.timers.size, 0, kind + " clears the hold timer");
    h.runTimers();
  }
  // reset() clears a pending hold too
  h.fire("pointerdown", h.scr(h.ev.changes[0].pts[12]), 5);
  h.cv.reset();
  assert.equal(h.timers.size, 0, "reset() clears the hold timer");
  assert.equal(h.ev.contexts.length, 0, "no context from any cancelled hold");
  // A canvas without an onContext hook arms nothing (the drag is untouched).
  const q = boot({ onContext: undefined });
  q.fire("pointerdown", q.scr(q.pts[2]), 1);
  assert.equal(q.timers.size, 0);
  q.fire("pointerup", q.scr(q.pts[2]), 1);
  assert.deepEqual(q.ev.picks, [2]);
});

test("ghost: a previewFn's points draw as a dashed COL.ghost polyline only while a handle is hovered or selected", () => {
  const h = boot();
  const ghostStrokes = () => h.rec.strokes.filter((s) => s.style === h.DC.COL.ghost);
  const asked = [];
  const previewFn = (i) => { asked.push(i); const p = h.pts[i]; return { pts: [p, [p[0] + 40, p[1]], [p[0] + 80, p[1] + 20]] }; };
  h.rec.strokes.length = 0;
  h.cv.render();
  assert.equal(ghostStrokes().length, 0, "no previewFn: no ghost");
  // A previewFn with nothing hovered or selected: nothing to anchor on.
  h.cv.setTool("corner", previewFn);
  h.cv.render();
  assert.equal(ghostStrokes().length, 0, "no anchor: no ghost");
  assert.deepEqual(asked, []);
  // Mouse hover over handle 4 anchors it.
  h.fire("pointermove", h.scr(h.pts[4]), 7, { pointerType: "mouse" });
  assert.equal(h.cv.hover(), 4);
  assert.deepEqual(asked, [4], "asked once for the hovered handle");
  h.rec.strokes.length = 0;
  h.cv.render();
  const gs = ghostStrokes();
  assert.equal(gs.length, 1, "one ghost polyline");
  assert.ok(gs[0].dash.length >= 2, "dashed: " + JSON.stringify(gs[0].dash));
  assert.deepEqual(asked, [4], "a re-render reuses the answer (asked again only on a change)");
  // The pointer leaves: the ghost falls back to the selection.
  h.fire("pointerleave", {}, 7);
  assert.equal(h.cv.hover(), -1);
  h.rec.strokes.length = 0; h.cv.render();
  assert.equal(ghostStrokes().length, 0, "no hover, no selection: no ghost");
  h.cv.setSelection(9, -1);
  assert.equal(asked[asked.length - 1], 9, "setSelection re-asks for the selected handle");
  h.rec.strokes.length = 0; h.cv.render();
  assert.equal(ghostStrokes().length, 1);
  h.cv.setPoints(h.pts.slice());
  assert.equal(asked.filter((i) => i === 9).length, 2, "setPoints re-asks");
  // Touch anchors on the selection, never a stale mouse hover.
  h.fire("pointermove", h.scr(h.pts[2]), 7, { pointerType: "mouse" });
  assert.equal(asked[asked.length - 1], 2);
  h.fire("pointerdown", h.scr(h.pts[11]), 8, { pointerType: "touch" });
  h.fire("pointerup", h.scr(h.pts[11]), 8, { pointerType: "touch" });
  h.rec.strokes.length = 0; h.cv.render();
  assert.equal(asked[asked.length - 1], 11, "touch: the selected handle");
  // A previewFn that answers null draws nothing; setTool without one clears it.
  h.cv.setTool("corner", () => null);
  h.rec.strokes.length = 0; h.cv.render();
  assert.equal(ghostStrokes().length, 0, "null answer: no ghost");
  h.cv.setTool("corner", previewFn);
  h.rec.strokes.length = 0; h.cv.render();
  assert.equal(ghostStrokes().length, 1);
  h.cv.setTool("select");
  h.rec.strokes.length = 0; h.cv.render();
  assert.equal(ghostStrokes().length, 0, "setTool without a previewFn clears the ghost");
});

test("measurement chip: R <n> m while dragging a handle on a curve, STRAIGHT on a collinear triple, <n> m over a span", () => {
  const h = boot();
  assert.equal(h.cv.measure(), null, "nothing dragged or spanned: no chip");
  const a = h.scr(h.pts[6]);
  h.fire("pointerdown", a, 1, { pointerType: "mouse" });
  h.fire("pointermove", h.off(a, 12, 5), 1, { pointerType: "mouse" });
  const text = h.cv.measure();
  assert.match(text, /^R \d+ m$/);
  h.rec.texts.length = 0; h.cv.render();
  assert.ok(h.rec.texts.includes(text), "the chip is drawn: " + h.rec.texts.join(" | "));
  h.fire("pointerup", h.off(a, 12, 5), 1);
  const p = h.ev.changes[0].pts;
  const R = h.S.menger(p[5], p[6], p[7]);
  assert.equal(text, "R " + Math.round(R) + " m", "the Menger radius through the dragged point and its neighbours");
  assert.equal(h.cv.measure(), null, "the drag chip goes with the drag");
  // A span [2, 5]: the polygon length, drawn at its middle.
  h.cv.setSelection(2, 5);
  let L = 0;
  for (let i = 2; i < 5; i++) L += Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
  assert.equal(h.cv.measure(), Math.round(L) + " m");
  h.rec.texts.length = 0; h.cv.render();
  assert.ok(h.rec.texts.includes(Math.round(L) + " m"));
  h.cv.setSelection(3, 3);
  assert.equal(h.cv.measure(), null, "a one-point selection is not a span");
  // A collinear triple reads STRAIGHT, also while the point slides along its line.
  const s = boot({}, [[0, 0], [50, 0], [100, 0], [100, 60], [0, 60]]);
  const b = s.scr([50, 0]);
  s.fire("pointerdown", b, 1, { pointerType: "mouse" });
  s.fire("pointermove", s.off(b, 15, 0), 1, { pointerType: "mouse" });
  assert.equal(s.cv.measure(), "STRAIGHT");
  s.fire("pointerup", s.off(b, 15, 0), 1, { pointerType: "mouse" });
});

test("touch targets: a press 32 px from a handle picks it with pointerType touch, not with a mouse", () => {
  assert.equal(boot().DC.HIT_PX, 28, "mouse pick radius (larger than the drawn dot)");
  const h = boot();
  assert.equal(h.DC.HIT_TOUCH, 44);
  // 32 px radially outward from handle 0 (on +x): outside mouse HIT_PX, inside HIT_TOUCH.
  const at = h.off(h.scr(h.pts[0]), 32, 0);
  h.fire("pointerdown", at, 1, { pointerType: "mouse" });
  h.fire("pointerup", at, 1, { pointerType: "mouse" });
  assert.deepEqual(h.ev.picks, [], "a mouse at 32 px misses");
  assert.equal(h.ev.changes.length, 0, "…and is a pan, not an insert");
  h.fire("pointerdown", at, 2, { pointerType: "touch" });
  h.fire("pointerup", at, 2, { pointerType: "touch" });
  assert.deepEqual(h.ev.picks, [0], "a finger at 32 px picks the handle");
  // Handles draw 1.5x under touch (the last pointer type seen); a mouse puts them back.
  const plainR = () => { h.rec.arcs.length = 0; h.cv.render(); return Math.min(...h.rec.arcs); };
  assert.equal(plainR(), 4.5 * 1.5, "an unselected handle under touch");
  h.fire("pointermove", { clientX: 5, clientY: 5 }, 9, { pointerType: "mouse" });
  assert.equal(plainR(), 4.5, "…and under a mouse again");
});

test("SPEED: setHeat fills one COL.spd* polygon per run of a speed bucket (the wrap merged); null, stale and one-bucket rings", () => {
  const h = boot();
  const V = h.ctx.TrackValidate, TR = h.ctx.TrackRandom;
  const d = (pts) => ({ name: "Heat", seed: 7, theme: "parkland", baseHW: 7, pts });
  const r = TR.generateValid(7, (pts) => V.check(d(pts)).ok, 12);
  const tr = V.check(d(r.pts)).tr, v = V.speedProfile(tr), n = tr.n;
  const C = h.DC.COL, SPD = [C.spd0, C.spd1, C.spd2, C.spd3, C.spd4];
  assert.deepEqual(SPD, ["#f0f921", "#fca636", "#e16462", "#b12a90", "#6a00a8"], "the plasma ramp, slow → fast");
  h.cv.setBuilt(tr);
  const spdFills = () => h.rec.fills.filter((f) => SPD.includes(f));
  // The legend's ramp as documented (slow < 40 < 55 < 70 < 85 m/s fast), driven by five blocks of
  // known speeds — not by a copy of the canvas's own bucket function.
  const blocks = [20, 47, 62, 77, 95], per = Math.floor(n / 5);
  const ramp = Float64Array.from({ length: n }, (_, k) => blocks[Math.min(4, Math.floor(k / per))]);
  h.rec.fills.length = 0; h.rec.texts.length = 0;
  h.cv.setHeat(ramp);
  assert.deepEqual(spdFills(), SPD, "one polygon per speed block, painted slow → fast");
  // The solved speed profile of a real generated circuit paints only ramp colours, one per run.
  h.rec.fills.length = 0;
  h.cv.setHeat(v);
  assert.ok(spdFills().length >= 4 && new Set(spdFills()).size >= 3, "a circuit with slow and fast parts paints a spread of ramp colours: " + spdFills().length);
  assert.ok(h.rec.texts.includes("SLOW → FAST"), "the legend");
  h.rec.fills.length = 0; h.rec.texts.length = 0;
  h.cv.setHeat(new Float64Array(n).fill(92));
  assert.deepEqual(spdFills(), [C.spd4], "one bucket all the way round: one ring");
  h.rec.fills.length = 0;
  h.cv.setHeat(v.slice(0, n - 1));
  assert.equal(spdFills().length, 0, "speeds for another road are ignored");
  h.rec.fills.length = 0; h.rec.texts.length = 0;
  h.cv.setHeat(null);
  assert.equal(spdFills().length, 0); assert.ok(!h.rec.texts.includes("SLOW → FAST"));
});

test("elevation heat uses ordered height colours, numeric extrema and a flat legend; invalid data clears it", () => {
  const h = boot(), n = h.pts.length;
  const py = Float32Array.from({ length: n }, (_, i) => -20 + i * 5);
  const tr = { n, px: h.pts.map(p => p[0]), pz: h.pts.map(p => p[1]), py, hw: new Float32Array(n).fill(7), total: 1600 };
  const colours = ["#440154", "#3b528b", "#21918c", "#5ec962", "#fde725"];
  h.cv.setBuilt(tr); h.rec.fills.length = 0; h.rec.texts.length = 0;
  h.cv.setHeat(py, "elevation");
  assert.deepEqual(h.rec.fills.filter(c => colours.includes(c)), colours, "low-to-high runs follow node height");
  assert.ok(h.rec.texts.includes("LOW -20.0 → HIGH 95.0 m"));
  h.cv.setSelection(3, 8);
  assert.deepEqual(plain(h.cv.selection()), { sel: 3, span: 8 });
  h.rec.fills.length = 0; h.rec.texts.length = 0;
  h.cv.setHeat(new Float32Array(n).fill(-5), "elevation");
  assert.deepEqual(h.rec.fills.filter(c => colours.includes(c)), [colours[2]]);
  assert.ok(h.rec.texts.includes("FLAT · -5.0 m"));
  for (const bad of [py.slice(1), new Float32Array(n).fill(NaN), null]) {
    h.rec.fills.length = 0; h.rec.texts.length = 0; h.cv.setHeat(bad, "elevation");
    assert.equal(h.rec.fills.filter(c => colours.includes(c)).length, 0);
    assert.ok(!h.rec.texts.some(t => /LOW |FLAT ·/.test(t)));
  }
});

test("pickOnly: tap selects; drag / insert / long-press / Delete do not edit geometry", () => {
  const h = boot();
  h.cv.setTool("select", null, { pickOnly: true });
  const i = 5;
  const before = plain(h.pts.map((p) => p.slice()));
  const a = h.scr(h.pts[i]);
  // Tap selects.
  h.fire("pointerdown", a, 1, { pointerType: "mouse" });
  h.fire("pointerup", a, 1, { pointerType: "mouse" });
  assert.equal(h.cv.selection().sel, i);
  assert.deepEqual(h.ev.picks, [i]);
  assert.equal(h.ev.changes.length, 0, "tap does not move");
  // Deliberate drag past threshold: still no move in pickOnly.
  h.fire("pointerdown", a, 2, { pointerType: "mouse" });
  h.fire("pointermove", h.off(a, 40, 0), 2, { pointerType: "mouse" });
  h.fire("pointerup", h.off(a, 40, 0), 2, { pointerType: "mouse" });
  assert.equal(h.ev.changes.length, 0, "pickOnly blocks drag");
  assert.deepEqual(plain(h.pts), before);
  // Road hit would insert under select — not in pickOnly.
  const mid = {
    clientX: (h.scr(h.pts[0]).clientX + h.scr(h.pts[1]).clientX) / 2,
    clientY: (h.scr(h.pts[0]).clientY + h.scr(h.pts[1]).clientY) / 2,
  };
  h.fire("pointerdown", mid, 3, { pointerType: "mouse" });
  h.fire("pointerup", mid, 3, { pointerType: "mouse" });
  assert.equal(h.ev.changes.length, 0, "pickOnly blocks road insert");
  assert.equal(h.pts.length, before.length);
  // Long-press never opens context.
  h.fire("pointerdown", a, 4, { pointerType: "touch" });
  assert.equal(h.timers.size, 0, "no hold timer when pickOnly");
  h.fire("pointerup", a, 4, { pointerType: "touch" });
  assert.equal(h.ev.contexts.length, 0);
  // Leaving pickOnly restores drag.
  h.cv.setTool("select");
  h.fire("pointerdown", a, 5, { pointerType: "mouse" });
  h.fire("pointermove", h.off(a, 30, 0), 5, { pointerType: "mouse" });
  h.fire("pointerup", h.off(a, 30, 0), 5, { pointerType: "mouse" });
  assert.equal(h.ev.changes.length, 1);
  assert.equal(h.ev.changes[0].kind, "move");
});

test("TrackShape.spanIndices / inSpan: forward walk inclusive; one point when ends match", () => {
  const h = boot();
  const S = h.S;
  assert.deepEqual(plain(S.spanIndices(2, 5, 10)), [2, 3, 4, 5]);
  assert.deepEqual(plain(S.spanIndices(8, 1, 10)), [8, 9, 0, 1], "wraps past the start");
  assert.deepEqual(plain(S.spanIndices(3, 3, 10)), [3]);
  assert.deepEqual(plain(S.spanIndices(-1, 4, 10)), []);
  assert.equal(S.inSpan(4, 2, 5, 10), true);
  assert.equal(S.inSpan(6, 2, 5, 10), false);
  assert.equal(S.inSpan(0, 8, 1, 10), true);
});

test("span group move: drag a member translates every point on the selected span by the same delta", () => {
  const h = boot();
  h.cv.setSelection(3, 6);
  const before = plain(h.pts);
  // Press a mid-span handle (already in the group) and drag past the mouse threshold.
  const a = h.scr(h.pts[4]);
  h.fire("pointerdown", a, 1, { pointerType: "mouse" });
  h.fire("pointermove", h.off(a, 40, 0), 1, { pointerType: "mouse" });
  h.fire("pointerup", h.off(a, 40, 0), 1, { pointerType: "mouse" });
  assert.equal(h.ev.changes.length, 1);
  assert.equal(h.ev.changes[0].kind, "move-span");
  const after = plain(h.ev.changes[0].pts);
  const dx = after[4][0] - before[4][0], dz = after[4][1] - before[4][1];
  assert.ok(Math.abs(dx) > 1 || Math.abs(dz) > 1, "the dragged handle moved");
  for (const i of [3, 4, 5, 6]) {
    assert.ok(Math.abs(after[i][0] - (before[i][0] + dx)) < 1e-9, "point " + i + " x");
    assert.ok(Math.abs(after[i][1] - (before[i][1] + dz)) < 1e-9, "point " + i + " z");
  }
  assert.deepEqual(after[0], before[0], "outside the span stays put");
  assert.deepEqual(after[2], before[2]);
  // Keyboard nudge moves the whole span.
  h.cv.setPoints(before);
  h.cv.setSelection(3, 6);
  h.ev.changes.length = 0;
  h.dom.dispatch(h.canvas, { type: "keydown", key: "ArrowRight", shiftKey: true, preventDefault() {} });
  assert.equal(h.ev.changes[0].kind, "nudge-span");
  const nudged = plain(h.ev.changes[0].pts);
  for (const i of [3, 4, 5, 6]) assert.deepEqual(nudged[i], [before[i][0] - 10, before[i][1]]);
  assert.deepEqual(nudged[1], before[1]);
});

test("an arrow nudge mid-drag folds into the drag: one onChange on release, and it carries the nudge (#7714)", () => {
  const h = boot();
  const before = plain(h.pts);
  const a = h.scr(h.pts[4]);
  h.fire("pointerdown", a, 1, { pointerType: "mouse" });
  h.fire("pointermove", h.off(a, 40, 0), 1, { pointerType: "mouse" });
  h.dom.dispatch(h.canvas, { type: "keydown", key: "ArrowRight", shiftKey: true, preventDefault() {} });
  assert.equal(h.ev.changes.length, 0, "no commit while the pointer is down");
  h.fire("pointermove", h.off(a, 40, 0), 1, { pointerType: "mouse" });
  h.fire("pointerup", h.off(a, 40, 0), 1, { pointerType: "mouse" });
  assert.equal(h.ev.changes.length, 1, "onChange fires once");
  assert.equal(h.ev.changes[0].kind, "move");
  const after = plain(h.ev.changes[0].pts);
  // The same drag without the key, for the delta the pointer alone gives.
  const g = boot();
  const b = g.scr(g.pts[4]);
  g.fire("pointerdown", b, 1, { pointerType: "mouse" });
  g.fire("pointermove", g.off(b, 40, 0), 1, { pointerType: "mouse" });
  g.fire("pointerup", g.off(b, 40, 0), 1, { pointerType: "mouse" });
  const plainDrag = plain(g.ev.changes[0].pts);
  assert.deepEqual(after[4], [plainDrag[4][0] - 10, plainDrag[4][1]], "the release includes the 10 m nudge to the right (world -x)");
  assert.deepEqual(after[3], before[3], "the neighbours stay put");
});

test("an arrow nudge during an insert drag folds into the new point; a nudge mid-press with nothing selected stays un-prevented (#7714)", () => {
  const run = (key) => {
    const h = boot({}, [[0, 0], [400, 0], [400, 400], [200, 500], [0, 400]]);   // sparse: the mid-segment clears both handles
    const m = [(h.pts[2][0] + h.pts[3][0]) / 2, (h.pts[2][1] + h.pts[3][1]) / 2];
    h.fire("pointerdown", h.scr(m), 1, { pointerType: "mouse" });
    let prevented = false;
    if (key) h.dom.dispatch(h.canvas, { type: "keydown", key: "ArrowRight", shiftKey: true, preventDefault() { prevented = true; } });
    h.fire("pointerup", h.scr(m), 1, { pointerType: "mouse" });
    assert.equal(h.ev.changes.length, 1, "one onChange");
    assert.equal(h.ev.changes[0].kind, "insert");
    if (key) assert.ok(prevented, "the folded nudge is prevented");
    return plain(h.ev.changes[0].pts)[3];
  };
  const bare = run(false), nudged = run(true);
  assert.deepEqual(nudged, [bare[0] - 10, bare[1]], "the inserted point carries the 10 m nudge to the right (world -x)");
  // Mid-draw with nothing selected: the arrow is not ours (MenuNav walks focus off the canvas).
  const h = boot();
  h.cv.setSelection(-1);
  h.cv.setTool("draw");
  h.fire("pointerdown", { clientX: 320, clientY: 200 }, 1, { pointerType: "touch" });
  let prevented = false;
  h.dom.dispatch(h.canvas, { type: "keydown", key: "ArrowRight", preventDefault() { prevented = true; } });
  assert.equal(prevented, false, "MenuNav keeps the arrow");
  assert.equal(h.ev.changes.length, 0);
});

test("shift-click a second handle keeps the anchor and reports the pick with shiftKey", () => {
  const h = boot();
  h.cv.setSelection(2, -1);
  const a = h.scr(h.pts[7]);
  h.fire("pointerdown", a, 1, { pointerType: "mouse", shiftKey: true });
  // Anchor must stay 2 through the press (so the designer can set span=7 on pick).
  assert.deepEqual(plain(h.cv.selection()), { sel: 2, span: -1 });
  h.fire("pointerup", a, 1, { pointerType: "mouse", shiftKey: true });
  assert.deepEqual(h.ev.picks, [7]);
  assert.deepEqual(plain(h.cv.selection()), { sel: 2, span: -1 }, "canvas leaves span to the screen's onPick");
});

test("thumb(): one fitted outline in the asked colour and the start tick; nothing for a missing road", () => {
  const h = boot();
  const V = h.ctx.TrackValidate;
  const tr = V.check({ name: "T", seed: 7, theme: "parkland", baseHW: 7, pts: h.ctx.TrackRandom.generate(7, { targetL: 3800 }).pts }).tr;
  const c = h.dom.document.createElement("canvas");
  c.width = 160; c.height = 110;
  const strokes = [], moves = [];
  c.getContext = () => new Proxy({}, {
    get: (t, k) => (k === "stroke" ? () => strokes.push(t.strokeStyle) : k === "moveTo" || k === "lineTo" ? (x, y) => moves.push([x, y]) : k in t ? t[k] : () => {}),
    set: (t, k, val) => { t[k] = val; return true; },
  });
  assert.equal(h.DC.thumb(c, tr, { color: "#abcdef", width: 2 }), true);
  assert.deepEqual(strokes, ["#abcdef", h.DC.COL.start], "the outline, then the start tick");
  assert.ok(moves.every(([x, y]) => x >= 0 && x <= 160 && y >= 0 && y <= 110), "fitted inside the card");
  assert.equal(h.DC.thumb(c, null), false);
  strokes.length = 0;
  h.DC.thumb(c, tr, { start: false });
  assert.deepEqual(strokes, [h.DC.COL.centre], "no tick when asked");
});


test("live scenery supports every theme with finite, bounded, deterministic footprints", () => {
  const b = boot(), warnings = [];
  b.ctx.Log.warn = (...args) => warnings.push(args.join(" "));
  const d = design(), tr = b.ctx.TrackValidate.check(d).tr, P = b.ctx.DesignerSceneryPreview;
  const before = plain(d);
  for (const theme of b.ctx.TrackThemes.ORDER) {
    const props = b.ctx.TrackDesignerProps.KINDS.map((kind, i) => ({ kind, s: 0.1 + i * 0.06, side: 1, gap: b.ctx.TrackDesignerProps.DEFAULT_GAP[kind] }));
    const scene = P.plan({ ...d, theme, props }, tr), objects = [...scene.items, ...scene.ground];
    assert.ok(objects.length > 0 && objects.length <= P.LIMIT, theme);
    for (const item of objects) assert.ok([item.x, item.z, item.w, item.d, item.angle, ...item.col].every(Number.isFinite), theme + ": " + item.kind);
  }
  assert.deepEqual(warnings, [], "no swallowed recipe failures");
  assert.deepEqual(plain(P.plan(d, tr)), plain(P.plan(d, tr)), "same design keeps scenery stable");
  assert.deepEqual(plain(d), before, "preview does not alter the saved design");
  const few = P.plan({ ...d, look: { trees: "few", crowd: "few" } }, tr);
  const many = P.plan({ ...d, look: { trees: "many", crowd: "packed" } }, tr);
  assert.ok(many.items.length > few.items.length, "density settings reach the preview");
  assert.equal(P.plan({ ...d, look: { time: "night" } }, tr).night, true);
  const prop = { kind: "marshal", s: 0.2, side: 1, gap: 25 };
  const withProp = P.plan({ ...d, props: [prop] }, tr).items.filter(x => x.kind === "marshal");
  const moved = P.plan({ ...d, props: [{ ...prop, gap: 50 }] }, tr).items.filter(x => x.kind === "marshal");
  assert.equal(withProp.length, moved.length);
  assert.ok(withProp.length > 0);
  assert.ok(withProp.some((p, i) => Math.hypot(p.x - moved[i].x, p.z - moved[i].z) > 20), "roadside gap changes the footprint");
});

test("live scenery keeps map range picking and outline switching non-destructive", () => {
  const h = boot({ rangeSelect: () => true }), d = design({ pts: h.pts });
  h.cv.setBuilt(h.ctx.TrackValidate.check(d).tr);
  h.cv.setScenery(d, true);
  assert.equal(h.canvas.dataset.mapView, "scenery");
  const a = h.scr(h.pts[3]), b = h.scr(h.pts[8]);
  h.fire("pointerdown", a, 1, { pointerType: "mouse" }); h.fire("pointermove", b); h.fire("pointerup", b);
  assert.deepEqual(plain(h.cv.selection()), { sel: 3, span: 8 });
  h.cv.setScenery(d, false);
  assert.equal(h.canvas.dataset.mapView, "outline");
  assert.deepEqual(plain(h.cv.selection()), { sel: 3, span: 8 });
  assert.equal(h.ev.changes.length, 0);
});

test("controls(): a selected span draws exactly its members as selected handles (bug-hunt 2 P10)", () => {
  const h = boot({});
  h.rec.arcs.length = 0; h.cv.setSelection(3, 20);
  // Selected handles draw at r 7 (plain 4.5): the span 3..20 is 18 handles, no more, no fewer.
  assert.equal(h.rec.arcs.filter((r) => r === 7).length, 18, "span members draw as selected: " + h.rec.arcs.filter((r) => r === 7).length);
  h.rec.arcs.length = 0; h.cv.setSelection(-1);
  assert.equal(h.rec.arcs.filter((r) => r === 7).length, 0, "cleared selection draws no selected handle");
});

test("destroy removes every input subscription and is idempotent", () => {
  const h = boot();
  const removed = [];
  const remove = h.canvas.removeEventListener;
  h.canvas.removeEventListener = (type, fn) => { removed.push(type); remove(type, fn); };
  h.cv.destroy(); h.cv.destroy();
  // Every registration must be gone, not just a remove call per type: a
  // destroy that removed a different function reference leaves the real one live.
  const live = [...h.canvas._listeners].filter(([, l]) => l.length).map(([t, l]) => `${t}×${l.length}`);
  assert.deepEqual(live, [], "listeners still registered after destroy");
  assert.deepEqual(removed.sort(), ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture', 'keydown', 'wheel', 'dblclick', 'pointerleave'].sort());
  const before = JSON.stringify(h.ev);
  h.dom.dispatch(h.canvas, { type: "keydown", key: "ArrowUp" });
  assert.equal(JSON.stringify(h.ev), before);
});


test("water preview footprints retain native world-axis alignment", () => {
  const b = boot(), d = design(), tr = b.ctx.TrackValidate.check(d).tr;
  const scene = b.ctx.DesignerSceneryPreview.plan({ ...d, theme: "lakeside" }, tr);
  const water = scene.ground.filter((item) => item.kind === "water");
  assert.ok(water.length > 0, "theme emits water for the orientation check");
  assert.ok(water.every((item) => item.angle === 0), "waterSurface renders world-axis boxes, independently of the road normal");
});

test("HEIGHT heat stays visible at whole-lap zoom: a 6 px colour ribbon and handles that never bury the road", () => {
  const n = 240, pts = [];
  for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2; pts.push([Math.round(900 * Math.cos(t) * 4) / 4, Math.round(600 * Math.sin(t) * 4) / 4]); }
  const h = boot({}, pts);
  const py = Float32Array.from({ length: n }, (_, i) => Math.round(8 * Math.sin(i / n * 6.28) * 4) / 4);
  const tr = { n, px: pts.map(p => p[0]), pz: pts.map(p => p[1]), py, hw: new Float32Array(n).fill(7), total: 5000 };
  h.cv.setBuilt(tr);
  h.rec.strokes.length = 0; h.rec.arcs.length = 0;
  h.cv.setHeat(py, "elevation");
  const colours = ["#440154", "#3b528b", "#21918c", "#5ec962", "#fde725"];
  const ribbon = h.rec.strokes.filter((s) => colours.includes(s.style) && s.width >= 6);
  assert.ok(new Set(ribbon.map((s) => s.style)).size >= 4, "thin road gets a ≥6 px ribbon in the height colours");
  const gap = 2 * Math.PI * 750 * h.cv.view().scale / n;
  assert.ok(h.rec.arcs.length && h.rec.arcs.every((r) => r < 4.5 && r <= gap * 0.5), "idle handle dots are no wider than the point spacing");
});

test("batch() coalesces setter repaints into one render (#4476)", () => {
  const h = boot();
  const count = () => h.rec.fills.length + h.rec.strokes.length;
  h.rec.fills.length = 0; h.rec.strokes.length = 0;
  h.cv.setIssues([]); h.cv.setSelection(2, -1); h.cv.setBuilt(null);
  const three = count();
  h.rec.fills.length = 0; h.rec.strokes.length = 0;
  h.cv.batch(() => { h.cv.setIssues([]); h.cv.setSelection(2, -1); h.cv.setBuilt(null); });
  const one = count();
  assert.ok(three > 0 && one > 0);
  assert.ok(one <= Math.ceil(three / 3) + 1, `batched ${one} draws vs ${three} unbatched`);
  h.rec.fills.length = 0; h.rec.strokes.length = 0;
  h.cv.batch(() => {});
  assert.equal(count(), 0, "a batch that changed nothing paints nothing");
});

// The destroy test above trusts tests/helpers/mini-dom.mjs's registry: removing
// a function that was never added must remove NOTHING. The helper's old
// splice(indexOf(fn), 1) took -1 as "the last listener", so a destroy() that
// removed a different reference still emptied the list and could not fail.
for (const where of ["element", "document"]) {
  test(`mini-dom ${where}: removing an unregistered function keeps every listener`, () => {
    const dom = makeDom();
    const target = where === "element" ? dom.document.createElement("canvas") : dom.document;
    const a = (e) => e.hits.push("a"), b = (e) => e.hits.push("b");
    const send = () => {
      const ev = { type: "keydown", hits: [] };
      if (where === "element") dom.dispatch(target, ev); else target.dispatchEvent(ev);
      return ev.hits;
    };
    target.addEventListener("keydown", a);
    target.addEventListener("keydown", b);
    target.removeEventListener("keydown", () => {});
    target.removeEventListener("keyup", a);
    assert.deepEqual(send(), ["a", "b"], "a stray remove must not drop the last listener");
    target.removeEventListener("keydown", a);
    assert.deepEqual(send(), ["b"], "a real remove drops exactly that function");
    target.removeEventListener("keydown", a);
    assert.deepEqual(send(), ["b"], "removing it twice is a no-op");
    target.removeEventListener("keydown", b);
    assert.deepEqual(send(), []);
  });
}

// Hunt #5743 D4: an insert-drag cut short by a second finger (a pinch started on
// the road) left sel on the spliced index — N on the closing segment, no point.
test("a pinch that starts on the closing segment hands the prior selection back, in range", () => {
  const h = boot({}, [[0, 0], [400, 0], [400, 400], [200, 500], [0, 400]]);
  const N = h.pts.length;
  h.cv.setSelection(2, -1);
  const a = h.pts[N - 1], b = h.pts[0];
  const mid = h.scr([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  h.fire("pointerdown", mid, 1, { pointerType: "mouse" });   // mouse radius: the mid-segment is clear of both handles
  assert.equal(h.cv.selection().sel, N, "the insert-drag selects the spliced index while it lives");
  h.fire("pointerdown", h.off(mid, 120, 40), 2, { pointerType: "mouse" });
  assert.deepEqual(plain(h.cv.selection()), { sel: 2, span: -1 });
  assert.deepEqual(plain(h.ev.selects.at(-1)), { i: 2, j: -1 });
  h.fire("pointerup", mid, 1); h.fire("pointerup", h.off(mid, 120, 40), 2);
  assert.equal(h.ev.changes.length, 0, "the abandoned insert never commits");
  assert.ok(h.cv.selection().sel < N);
});

// #16185 m2: the finished insert left its flag and its saved selection behind.
test("a second touch cancelled after an insert keeps the new point selected", () => {
  const h = boot({}, [[0, 0], [400, 0], [400, 400], [200, 500], [0, 400]]);
  h.cv.setSelection(3, -1);
  const mid = h.scr([200, 0]), to = h.off(mid, 0, 30);
  h.fire("pointerdown", mid, 1, { pointerType: "mouse" });
  h.fire("pointermove", to); h.fire("pointerup", to);
  assert.equal(h.ev.changes.at(-1).kind, "insert");
  assert.deepEqual(plain(h.cv.selection()), { sel: 1, span: -1 });
  const told = h.ev.selects.length, empty = h.scr([200, 250]);
  h.fire("pointerdown", empty, 2); h.fire("pointercancel", empty, 2);
  assert.deepEqual(plain(h.cv.selection()), { sel: 1, span: -1 }, "the new point stays selected");
  assert.equal(h.ev.selects.length, told, "and the panel is not told of a change");
});

// #9517 m2: a pinch whose two touches start near-coincident (0.5 px) used a
// sub-pixel baseline, so the first move pinned zoom at MAX_SCALE (40).
test("a pinch from two touches 0.5 px apart zooms by a floored baseline, not to MAX_SCALE", () => {
  const h = boot();
  const s0 = h.cv.view().scale, c = { clientX: 320, clientY: 200 };
  h.fire("pointerdown", c, 1, { pointerType: "touch" });
  h.fire("pointerdown", h.off(c, 0.5, 0), 2, { pointerType: "touch" });
  h.fire("pointermove", h.off(c, -25, 0), 1, { pointerType: "touch" });
  h.fire("pointermove", h.off(c, 25, 0), 2, { pointerType: "touch" });
  const s1 = h.cv.view().scale;
  assert.ok(s1 > s0, "the spread still zooms in: " + s0 + " → " + s1);
  assert.ok(s1 < 40, "below MAX_SCALE: " + s1);
  assert.ok(s1 <= s0 * 50 / 24 + 1e-9, "scaled by at most 50 px / the 24 px floor");
  h.fire("pointerup", h.off(c, -25, 0), 1); h.fire("pointerup", h.off(c, 25, 0), 2);
});

// #7316: the browser stealing an insert-drag (pointercancel on a scroll or edge
// swipe, lostpointercapture under a dialog) left sel on the spliced index —
// N on the closing segment — and never told the designer.
for (const kind of ["pointercancel", "lostpointercapture"]) {
  test(`a ${kind} during an insert-drag on the closing segment hands the prior selection back`, () => {
    const h = boot({}, [[0, 0], [400, 0], [400, 400], [200, 500], [0, 400]]);
    const N = h.pts.length;
    h.cv.setSelection(2, -1);
    const a = h.pts[N - 1], b = h.pts[0];
    const mid = h.scr([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    h.fire("pointerdown", mid, 1, { pointerType: "touch" });
    assert.equal(h.cv.selection().sel, N, "the insert-drag selects the spliced index while it lives");
    const told = h.ev.selects.length;
    h.fire(kind, mid, 1);
    assert.deepEqual(plain(h.cv.selection()), { sel: 2, span: -1 });
    assert.ok(h.ev.selects.length > told, "onSelect fires for the restore");
    assert.deepEqual(plain(h.ev.selects.at(-1)), { i: 2, j: -1 });
    assert.equal(h.ev.changes.length, 0, "the abandoned insert never commits");
  });
}

test("a resize re-fits the loop unless the player moved the view (clean-room 67)", () => {
  const h = boot();
  h.canvas._rect = { left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720 };
  h.cv.resize(); h.cv.fit();
  const wide = h.cv.view();
  // Rotate to a portrait phone: the whole 600 × 400 m loop must still be on the map.
  h.canvas._rect = { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 };
  h.cv.resize();
  const tall = h.cv.view();
  assert.ok(tall.scale < wide.scale, "re-fitted to the narrow box: " + wide.scale + " → " + tall.scale);
  for (const p of h.pts) { const s = h.scr(p); assert.ok(s.clientX >= 0 && s.clientX <= 390 && s.clientY >= 0 && s.clientY <= 844, "point on screen: " + JSON.stringify(s)); }
  // A wheel zoom is the player's view: the next resize keeps it.
  h.dom.dispatch(h.canvas, { type: "wheel", deltaY: -400, clientX: 195, clientY: 422, preventDefault() {} });
  const zoomed = h.cv.view().scale;
  h.canvas._rect = { left: 0, top: 0, right: 844, bottom: 390, width: 844, height: 390 };
  h.cv.resize();
  assert.equal(h.cv.view().scale, zoomed, "a zoomed view survives the resize");
});

// #8338 row 11 pin, recorded on the tip before the view-transform extraction.
// A 100 m square, the published view (world → screen), and the insert the
// canvas commits at that screen point (screen → world). Three zoom/pan states;
// the third also sets a non-1 devicePixelRatio. The closing-edge midpoint
// inserts at index 4. The map draws +x left and +z up (#15718).
const VIEW_PIN = [
  {
    name: "fit", dpr: 1,
    view: { scale: 3.28, cx: 50, cz: 50, w: 640, h: 400 },
    backing: [640, 400],
    screen: { x: 484, y: 200 },
    cornerIndex: 0, insertIndex: 4, kind: "insert", back: [0, 50],
  },
  {
    name: "zoom", dpr: 1,
    view: { scale: 6.56, cx: 50, cz: 50, w: 640, h: 400 },
    backing: [640, 400],
    screen: { x: 648, y: 200 },
    cornerIndex: 0, insertIndex: 4, kind: "insert", back: [0, 50],
  },
  {
    name: "zoom-pan-dpr", dpr: 2,
    view: { scale: 6.56, cx: 56.09756097560975, cz: 46.34146341463415, w: 640, h: 400 },
    backing: [1280, 800],
    screen: { x: 688, y: 176 },
    cornerIndex: 0, insertIndex: 4, kind: "insert", back: [0, 50],
  },
];

test("view transform: square-loop world to screen to world round trip and insert index (#8338)", () => {
  const square = [[0, 0], [100, 0], [100, 100], [0, 100]];
  const probe = [0, 50];
  const states = [
    { name: "fit", dpr: 1, zoom: 1, pan: null },
    { name: "zoom", dpr: 1, zoom: 2, pan: null },
    { name: "zoom-pan-dpr", dpr: 2, zoom: 2, pan: [40, -24] },
  ];
  const rows = [];
  for (const st of states) {
    const h = boot({}, square.map((p) => p.slice()));
    h.ctx.devicePixelRatio = st.dpr;
    h.cv.resize();
    if (st.zoom !== 1) h.cv.zoom(st.zoom);
    if (st.pan) {
      const v = h.cv.view();
      const a = { clientX: v.w / 2, clientY: v.h / 2 };
      const b = { clientX: a.clientX + st.pan[0], clientY: a.clientY + st.pan[1] };
      h.fire("pointerdown", a);
      h.fire("pointermove", b);
      h.fire("pointerup", b);
    }
    const view = plain(h.cv.view());
    const screen = h.scr(probe);
    const corner = h.scr(square[0]);
    h.fire("pointerdown", corner, 1, { pointerType: "mouse" });
    const cornerIndex = h.cv.selection().sel;
    h.fire("pointerup", corner, 1, { pointerType: "mouse" });
    h.fire("pointerdown", { clientX: screen.clientX, clientY: screen.clientY }, 1, { pointerType: "mouse" });
    const insertIndex = h.cv.selection().sel;
    h.fire("pointerup", { clientX: screen.clientX, clientY: screen.clientY }, 1, { pointerType: "mouse" });
    const change = h.ev.changes.at(-1);
    const back = change ? plain(change.pts[insertIndex]) : null;
    rows.push({
      name: st.name, dpr: st.dpr, view, backing: [h.canvas.width, h.canvas.height],
      screen: { x: screen.clientX, y: screen.clientY },
      cornerIndex, insertIndex, kind: change && change.kind, back,
    });
  }
  assert.deepEqual(rows, VIEW_PIN);
  for (const row of rows) {
    const v = row.view, back = row.back;
    const sx = (v.cx - back[0]) * v.scale + v.w / 2;
    const sy = (v.cz - back[1]) * v.scale + v.h / 2;
    assert.ok(Math.abs(sx - row.screen.x) < 1e-9 && Math.abs(sy - row.screen.y) < 1e-9, row.name + " round trip");
    assert.equal(row.insertIndex, 4, row.name + " insert index");
    assert.equal(row.backing[0], Math.round(640 * row.dpr));
  }
});

test("a drag coalesces its pointermoves into one render per frame (#10174)", () => {
  const h = boot();
  const queue = new Map();
  let rid = 1;
  h.ctx.requestAnimationFrame = (fn) => { const id = rid++; queue.set(id, fn); return id; };
  h.ctx.cancelAnimationFrame = (id) => { queue.delete(id); };
  const flush = () => { const due = [...queue.values()]; queue.clear(); for (const fn of due) fn(); return due.length; };
  // Renders are counted by the strokes the recording 2D context sees.
  const a = h.scr(h.pts[5]);
  h.fire("pointerdown", a, 1, { pointerType: "mouse" });
  flush();
  h.fire("pointermove", h.off(a, 14, 7), 1, { pointerType: "mouse" });   // arms the drag (one immediate paint)
  flush();
  const afterDown = h.rec.strokes.length;
  for (let k = 1; k <= 10; k++) h.fire("pointermove", h.off(a, 14 + 5 * k, 7 + 3 * k), 1, { pointerType: "mouse" });
  assert.equal(h.rec.strokes.length, afterDown, "zero synchronous renders during the moves");
  assert.equal(queue.size, 1, "one frame pending, not ten");
  assert.equal(flush(), 1);
  assert.ok(h.rec.strokes.length > afterDown, "the flushed frame rendered");
  const oneFrame = h.rec.strokes.length - afterDown;
  for (let k = 11; k <= 20; k++) h.fire("pointermove", h.off(a, 14 + 5 * k, 7 + 3 * k), 1, { pointerType: "mouse" });
  assert.equal(h.rec.strokes.length, afterDown + oneFrame, "still nothing drawn between frames");
  h.fire("pointerup", h.off(a, 100, 60), 1, { pointerType: "mouse" });
  assert.equal(h.ev.changes.length, 1, "single onChange on release");
  assert.equal(h.ev.changes[0].kind, "move");
  assert.equal(queue.size, 0, "release renders now and drops the pending frame");
});

test("destroy() cancels a pending drag frame", () => {
  const h = boot();
  const queue = new Map();
  let rid = 1;
  h.ctx.requestAnimationFrame = (fn) => { const id = rid++; queue.set(id, fn); return id; };
  h.ctx.cancelAnimationFrame = (id) => { queue.delete(id); };
  const a = h.scr(h.pts[5]);
  h.fire("pointerdown", a, 1, { pointerType: "mouse" });
  h.fire("pointermove", h.off(a, 14, 7), 1, { pointerType: "mouse" });   // arms the drag
  queue.clear();
  h.fire("pointermove", h.off(a, 40, 20), 1, { pointerType: "mouse" });
  assert.equal(queue.size, 1);
  h.cv.destroy();
  assert.equal(queue.size, 0, "pending frame cancelled");
});

test("pan pointermoves coalesce into one render per flushed frame, like a drag (#10643 E2; pinch and draw share schedule())", () => {
  const h = boot();
  const queue = new Map();
  let rid = 1;
  h.ctx.requestAnimationFrame = (fn) => { const id = rid++; queue.set(id, fn); return id; };
  h.ctx.cancelAnimationFrame = (id) => { queue.delete(id); };
  const flush = () => { const due = [...queue.values()]; queue.clear(); for (const fn of due) fn(); return due.length; };
  // An empty-map press (the loop's centre, far from every handle) pans.
  const a = h.scr([0, 0]), cx0 = h.cv.view().cx;
  h.fire("pointerdown", a, 1, { pointerType: "mouse" });
  flush();
  const before = h.rec.strokes.length;
  for (let k = 1; k <= 10; k++) h.fire("pointermove", h.off(a, 6 * k, 4 * k), 1, { pointerType: "mouse" });
  assert.equal(h.rec.strokes.length, before, "zero synchronous renders during the ten pan moves");
  assert.equal(queue.size, 1, "one frame pending, not ten");
  assert.equal(flush(), 1, "one render per flushed frame");
  assert.ok(h.rec.strokes.length > before, "the flushed frame rendered");
  assert.notEqual(h.cv.view().cx, cx0, "the moves panned the view");
  h.fire("pointerup", h.off(a, 60, 40), 1, { pointerType: "mouse" });
  assert.equal(queue.size, 0, "release renders now and drops the pending frame");
  assert.equal(h.ev.changes.length, 0, "a pan never edits the road");
});

// #12608 B3: onWheel rendered synchronously per event; a trackpad sends several per frame.
test("a wheel burst zooms per event but renders once per frame", () => {
  const h = boot();
  const queue = new Map();
  let rid = 1;
  h.ctx.requestAnimationFrame = (fn) => { const id = rid++; queue.set(id, fn); return id; };
  h.ctx.cancelAnimationFrame = (id) => { queue.delete(id); };
  const flush = () => { const due = [...queue.values()]; queue.clear(); for (const fn of due) fn(); return due.length; };
  h.cv.render();
  h.rec.strokes.length = 0;
  const s0 = h.cv.view().scale;
  for (let k = 0; k < 10; k++) h.dom.dispatch(h.canvas, { type: "wheel", deltaY: -40, clientX: 200, clientY: 200, preventDefault() {} });
  assert.equal(h.rec.strokes.length, 0, "zero synchronous renders during the burst");
  assert.ok(h.cv.view().scale > s0 * 1.7, "every event still zooms: " + s0 + " → " + h.cv.view().scale);
  assert.equal(queue.size, 1, "one frame pending, not ten");
  assert.equal(flush(), 1);
  assert.ok(h.rec.strokes.length > 0, "the flushed frame rendered");
  const oneFrame = h.rec.strokes.length;
  h.cv.render();
  assert.equal(h.rec.strokes.length, oneFrame * 2, "the flushed frame is exactly one render");
});

test("cursor cues: pointer on a handle, grab on empty pan, grabbing while panning (#14958)", () => {
  const h = boot();
  assert.equal(h.canvas.style.cursor, "grab", "select tool pans empty space");
  const at = h.scr(h.pts[3]);
  h.fire("pointermove", at, 1, { pointerType: "mouse" });
  assert.equal(h.cv.hover(), 3);
  assert.equal(h.canvas.style.cursor, "pointer", "hovered handle");
  h.fire("pointermove", { clientX: 8, clientY: 8 }, 1, { pointerType: "mouse" });
  assert.equal(h.cv.hover(), -1);
  assert.equal(h.canvas.style.cursor, "grab");
  h.fire("pointerdown", { clientX: 8, clientY: 8 }, 1, { pointerType: "mouse" });
  assert.equal(h.canvas.style.cursor, "grabbing", "panning");
  h.fire("pointerup", { clientX: 12, clientY: 10 }, 1, { pointerType: "mouse" });
  assert.equal(h.canvas.style.cursor, "grab");
  h.cv.setTool("draw");
  assert.equal(h.canvas.style.cursor, "crosshair");
});

// ── #15718: the designer draws a circuit the same way up as the picker ──────
/** A 2D context that keeps every stroked path: { style, pts }. */
function pathCanvas(el) {
  const paths = [], g = canvasCtx();
  let cur = [];
  g.beginPath = () => { cur = []; };
  g.moveTo = g.lineTo = (x, y) => { cur.push([x, y]); };
  g.stroke = () => { paths.push({ style: g.strokeStyle, pts: cur.slice() }); };
  g.measureText = (t) => ({ width: String(t).length * 6 });
  el.getContext = () => g;
  return paths;
}
/** Where the first point of a closed outline sits in the outline's own box, 0..1 each way. */
function seat(pts) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  return [(pts[0][0] - x0) / (Math.max(...xs) - x0), (pts[0][1] - y0) / (Math.max(...ys) - y0)];
}

test("one circuit point sits in the same corner of the canvas, its thumbnail, the share card and the picker map (#15718)", async () => {
  const h = boot();
  // The start is off-centre both ways, so half a turn or a mirror moves it.
  const pts = [[-700, -380], [-300, -420], [200, -400], [650, -300], [750, 50], [500, 380], [0, 420], [-350, 150], [-720, 0]];
  const d = design({ pts }), verdict = h.ctx.TrackValidate.check(d), tr = verdict.tr;
  const want = seat(plain(tr.map));
  assert.ok(Math.abs(want[0] - 0.5) > 0.2 && Math.abs(want[1] - 0.5) > 0.2, "the start is in a corner: " + want);
  const same = (pathPts, what) => {
    assert.ok(pathPts && pathPts.length > 20, what + " drew the outline");
    const got = seat(pathPts);
    assert.ok(Math.abs(got[0] - want[0]) < 0.03 && Math.abs(got[1] - want[1]) < 0.03, what + ": " + got + " vs the picker's " + want);
  };

  const map = h.dom.document.createElement("canvas");
  map._rect = { left: 0, top: 0, right: 640, bottom: 400, width: 640, height: 400 };
  const drawn = pathCanvas(map), cv = h.DC.create(map, {});
  cv.setPoints(pts); cv.setBuilt(tr);
  same(drawn.filter((p) => p.style === h.DC.COL.centre).at(-1)?.pts, "canvas");

  const small = h.dom.document.createElement("canvas");
  small.width = 160; small.height = 110;
  const thumb = pathCanvas(small);
  h.DC.thumb(small, tr, { color: "#abcdef" });
  same(thumb.find((p) => p.style === "#abcdef")?.pts, "thumbnail");

  vm.runInContext(read("js/editor/designer-share-card.js").replace(/^const\b/gm, "var"), h.ctx, { filename: absSrc("js/editor/designer-share-card.js") });
  let card = null;
  const mk = h.dom.document.createElement;
  h.dom.document.createElement = (tag) => { const el = mk(tag); if (tag === "canvas") card = pathCanvas(el); return el; };
  const share = h.ctx.DesignerShareCard.create({
    shareSession: () => 1, previewT: () => null, verdict: () => ({ ...verdict, ok: true }), copy: plain, design: () => d,
    encode: (item) => h.ctx.TrackCodec.encode(item), message: (m) => assert.fail(m),
    fmtKm: String, fmtLap: String, fileStem: () => "t",
  });
  assert.ok(await share.cardCanvas());
  h.dom.document.createElement = mk;
  same(card[0].pts, "share card");
});

test("drag, arrows, pan, wheel, pinch and a resize all follow the screen, and the grid draws (#15718)", () => {
  const near = (a, b, what) => assert.ok(Math.abs(a.clientX - b.clientX) < 0.5 && Math.abs(a.clientY - b.clientY) < 0.5, what + ": " + JSON.stringify([a, b]));
  const mouse = { pointerType: "mouse" };
  let h = boot();
  const from = h.scr(h.pts[4]), to = h.off(from, 40, 25);
  h.fire("pointerdown", from, 1, mouse); h.fire("pointermove", to, 1, mouse); h.fire("pointerup", to, 1, mouse);
  near(h.scr(h.ev.changes[0].pts[4]), to, "the dragged point is under the pointer");

  for (const [key, sx, sy] of [["ArrowLeft", -1, 0], ["ArrowRight", 1, 0], ["ArrowUp", 0, -1], ["ArrowDown", 0, 1]]) {
    h = boot(); h.cv.setSelection(4, -1);
    const a = h.scr(h.pts[4]);
    h.dom.dispatch(h.canvas, { type: "keydown", key, shiftKey: true, preventDefault() {} });
    const b = h.scr(h.ev.changes[0].pts[4]);
    assert.deepEqual([Math.sign(Math.round(b.clientX - a.clientX)), Math.sign(Math.round(b.clientY - a.clientY))], [sx, sy], key);
  }

  h = boot();
  const mid = h.scr([0, 0]), panned = h.off(mid, 50, -30);
  h.fire("pointerdown", mid, 1, mouse); h.fire("pointermove", panned, 1, mouse); h.fire("pointerup", panned, 1, mouse);
  near(h.scr([0, 0]), panned, "a pan carries the map with the pointer");

  const at = h.scr(h.pts[7]);
  h.dom.dispatch(h.canvas, Object.assign({ type: "wheel", deltaY: -300, preventDefault() {} }, at));
  near(h.scr(h.pts[7]), at, "the wheel zooms about the pointer");

  h = boot();
  const c = h.scr([60, 40]), touch = { pointerType: "touch" };
  h.fire("pointerdown", h.off(c, -40, 0), 1, touch); h.fire("pointerdown", h.off(c, 40, 0), 2, touch);
  h.fire("pointermove", h.off(c, -60, 20), 1, touch); h.fire("pointermove", h.off(c, 80, 20), 2, touch);
  near(h.scr([60, 40]), h.off(c, 10, 20), "a pinch keeps its world point between the fingers");
  h.fire("pointerup", h.off(c, -60, 20), 1, touch); h.fire("pointerup", h.off(c, 80, 20), 2, touch);

  const before = h.scr([60, 40]);
  h.canvas._rect = { left: 0, top: 0, right: 700, bottom: 300, width: 700, height: 300 };
  h.cv.resize();
  near(h.scr([60, 40]), before, "a moved view keeps its points still through a resize");

  h = boot(); h.rec.strokes.length = 0; h.cv.render();
  const ruled = h.rec.strokes.filter((s) => s.style === h.DC.COL.grid || s.style === h.DC.COL.axis);
  assert.ok(ruled.length >= 4, "grid lines drawn: " + ruled.length);
});

test("the live scenery layer turns with the map (#15718)", () => {
  const h = boot(), d = design({ pts: h.pts });
  const draw = h.ctx.DesignerSceneryPreview, layers = [], turns = [];
  h.ctx.DesignerSceneryPreview = { ...draw, draw: (g, scene, view, layer) => layers.push([layer, view.w, view.h, turns.slice(-2)]) };
  h.cv.destroy();
  const g = canvasCtx();
  g.translate = (x, y) => turns.push(["translate", x, y]);
  g.scale = (x, y) => turns.push(["scale", x, y]);
  g.measureText = () => ({ width: 6 });
  h.canvas.getContext = () => g;
  const cv = h.DC.create(h.canvas, {});
  cv.setPoints(h.pts); cv.setBuilt(h.ctx.TrackValidate.check(d).tr); cv.setScenery(d, true);
  const half = [["translate", 640, 400], ["scale", -1, -1]];
  assert.deepEqual(plain(layers.slice(-2)), [["ground", 640, 400, half], ["objects", 640, 400, half]]);
});

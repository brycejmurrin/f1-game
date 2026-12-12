/* track-maps-drs-labels.test.mjs — pin for #7052 (gardener js/ui 1, #6548 item 2).
 * The DRS metre-label helpers and drawElevProfile moved from select-screen.js
 * into TrackMaps. The table below passed against the old Menus.* helpers before
 * the move; it now runs through TrackMaps, and Menus keeps forwarders.
 * Run: node --test tests/unit/track-maps-drs-labels.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";



const rel = "js/ui/track-maps.js";
const sb = { Math, Array, Object, JSON, Number, String, Map, Set, isFinite, isNaN, console, devicePixelRatio: 1 };
sb.window = sb;
vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/^const\b/gm, "var"), sb, { filename: absSrc(rel) });
const TM = sb.TrackMaps;

test("drsZoneWraps: wrap flag, end past one lap, or folded end", () => {
  const rows = [
    [{ a: 0.5, b: 0.4 }, true], [{ a: 0.2, b: 0.8 }, false], [{ a: 0.9, b: 1.05 }, true],
    [{ a: 0.9, b: 1 }, false], [{ a: 0.1, b: 0.2, wrap: true }, true], [{ a: 0.3, b: 0.3 }, false],
  ];
  for (const [z, want] of rows) assert.equal(TM.drsZoneWraps(z), want, JSON.stringify(z));
});

test("drsZoneLapMetre: rounds and folds past one lap", () => {
  const rows = [[0, 5771, 0], [0.93, 5771, 5367], [0.09, 5771, 519], [1, 5771, 5771], [1.1, 5000, 500], [0.5, 4999, 2500]];
  for (const [f, len, want] of rows) assert.equal(TM.drsZoneLapMetre(f, len), want, f + "/" + len);
});

// A minimal DOM: the row builder needs createElement, textContent, setAttribute and append.
const fakeDoc = {
  createElement(tag) {
    const el = { tag, className: "", children: [], attrs: {}, _text: "",
      setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
      append(...kids) { this.children.push(...kids); },
      get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); },
      set textContent(v) { this._text = String(v); this.children = []; } };
    return el;
  },
};

test("drsZoneRow: plain range vs S/F wrap (the Circuit Detail row)", () => {
  const plain = TM.drsZoneRow(fakeDoc, { a: 0.2, b: 0.4 }, 0, 5000);
  assert.equal(plain.className, "tdd-zone");
  assert.equal(plain.textContent, "Zone 1: 1000 m – 2000 m");
  assert.equal(plain.children.length, 0);
  const wrap = TM.drsZoneRow(fakeDoc, { a: 0.93, b: 0.09, wrap: true }, 2, 5771);
  const [marker, finish] = wrap.children;
  assert.equal(wrap.textContent, "Zone 3: 5367 m → S/F → 519 m");
  assert.equal(marker.getAttribute("aria-label"), "crossing start/finish");
  assert.equal(finish.textContent, "519 m");
});

test("drawElevProfile: no profile hides the target and paints nothing", () => {
  const cv = { hidden: false, clientWidth: 100, clientHeight: 30, getContext() { throw new Error("must not paint"); } };
  const def = { id: "nope-elev" };
  assert.equal(TM.drawElevProfile(cv, def), false);
  assert.equal(cv.hidden, true);
  const cv2 = { hidden: false }, wrap = { hidden: false };
  assert.equal(TM.drawElevProfile(cv2, def, wrap), false);
  assert.equal(wrap.hidden, true);
  assert.equal(TM.drawElevProfile(null, def), false);
});

// #11118: the min/max labels read the computed --text ink of the canvas, with a light fallback, not the fixed cyan.
test("drawElevProfile: the elevation labels take the computed --text ink", () => {
  const real = sb.TrackMaps;
  sb.TrackMaps = { ...real, elevProfile: () => [0, 4, 12, 6, 1], elevRange: () => 12 };
  const draw = (ink) => {
    const fills = [];
    const g = { setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {},
      measureText: (t) => ({ width: t.length * 6 }), fillText(text) { fills.push([text, g.fillStyle]); } };
    const cv = { hidden: false, clientWidth: 240, clientHeight: 48, width: 0, height: 0, getContext: () => g };
    sb.getComputedStyle = () => ({ color: "rgb(1, 2, 3)", getPropertyValue: (k) => (k === "--text" ? ink : "") });
    assert.equal(sb.TrackMaps.drawElevProfile(cv, { id: "x" }), true);
    return fills;
  };
  try {
    const themed = draw(" #101820 ");
    assert.deepEqual(themed.map(([t]) => t), ["+12m", "0m"]);
    for (const [, ink] of themed) assert.equal(ink, "#101820", "label ink is the theme token");
    for (const [, ink] of draw("")) assert.equal(ink, "rgb(1, 2, 3)", "an unset token: the inherited text colour, never the cyan fill");
  } finally { sb.TrackMaps = real; delete sb.getComputedStyle; }
});

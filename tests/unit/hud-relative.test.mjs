/* hud-relative — the opt-in RELATIVE box's pure core (js/ui/hud-relative.js):
   road-order neighbour selection, wrap-around distance, laps up/down, gap
   formatting, the spoken row, and a fake-DOM tick that reads only. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { withI18n } from "../helpers/i18n-ctx.mjs";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";

const SRC = fs.readFileSync(path.join(ROOT, "js/ui/hud-relative.js"), "utf8");
const PACK = fs.readFileSync(path.join(ROOT, "js/ui/hud-layout-pack.js"), "utf8");

function load(extra = {}) {
  const ctx = { console, Teams: { ink: (t) => t && t.color }, ...extra };
  vm.createContext(ctx); withI18n(ctx);
  loadDom(ctx);
  vm.runInContext(PACK, ctx, { filename: absSrc("js/ui/hud-layout-pack.js") });   // HudLayoutPack.rectsHit, read by fitRows
  vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/hud-relative.js") });   // a filename, so V8 coverage attributes the run to the file
  vm.runInContext("this.HudRelative = HudRelative;", ctx);
  return ctx.HudRelative;
}
const L = 5000;
const car = (code, s, lap, extra = {}) => ({ code, s, lap, prog: lap * L - (L - s), rank: 0, tyre: { code: "M" }, ...extra });

test("relDist wraps into (-L/2, L/2]", () => {
  const R = load();
  assert.equal(R.relDist(100, 300, L), 200);
  assert.equal(R.relDist(300, 100, L), -200);
  assert.equal(R.relDist(4900, 100, L), 200, "across the line, ahead");
  assert.equal(R.relDist(100, 4900, L), -200, "across the line, behind");
  assert.equal(R.relDist(0, 2500, L), 2500);
});

test("lapsApart: +1 lapping you, -1 a lap down, 0 on the same lap", () => {
  const R = load();
  const p = car("YOU", 1000, 5);
  const up = car("LDR", 900, 6), down = car("BCK", 1200, 4), same = car("MID", 1300, 5);
  assert.equal(R.lapsApart(p.prog, up.prog, R.relDist(p.s, up.s, L), L), 1);
  assert.equal(R.lapsApart(p.prog, down.prog, R.relDist(p.s, down.s, L), L), -1);
  assert.equal(R.lapsApart(p.prog, same.prog, R.relDist(p.s, same.s, L), L), 0);
  assert.ok(Object.is(R.lapsApart(0, 0, 0, L), 0), "never -0");
});

test("select: two ahead and two behind BY ROAD, self in the middle, retired skipped", () => {
  const R = load();
  const p = car("YOU", 1000, 3);
  const cars = [p,
    car("A1", 1100, 3), car("A2", 1400, 3), car("A3", 2000, 3),
    car("B1", 950, 4),            // a lap UP, just behind on the road
    car("B2", 600, 3), car("B3", 100, 3),
    car("DNF", 1050, 3, { retired: true })];
  const out = [];
  for (let i = 0; i < R.ROWS; i++) out.push({});
  const n = R.select(cars, p, L, out);
  assert.equal(n, 4);
  assert.deepEqual(out.map((r) => r.car && r.car.code), ["A2", "A1", "YOU", "B1", "B2", null], "the sixth is the friend's row, empty outside a friend race");
  assert.equal(out[3].laps, 1, "the car a lap up is marked");
  assert.equal(out[2].laps, 0);
  assert.ok(out[0].rel > out[1].rel && out[1].rel > 0 && out[3].rel <= 0 && out[4].rel < out[3].rel);
});

test("select: a short field leaves empty slots; the same row objects every call", () => {
  const R = load();
  const p = car("YOU", 10, 1), o = car("ONE", 4990, 1);
  const rows = R.rows;
  const n = R.select([p, o], p, L);
  assert.equal(n, 1);
  assert.equal(rows.length, R.ROWS);
  assert.equal(rows[0].car, null);
  assert.equal(rows[1].car, null);
  assert.equal(rows[3].car.code, "ONE", "20 m behind across the line");
  assert.equal(R.rows, rows);
});

test("fmtGap: sign carries ahead/behind; hundredths under 10 s (the chip's spelling), tenths to 99, then 99+", () => {
  // Deliberate re-pin (hud-gap-decimals): REL used to print tenths / whole seconds, so one
  // gap read "0.94s" on the chip and "-0.9" here. Both paths -- HudReadouts present or not -- must agree.
  const HR = (() => { const c = {}; vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/hud-readouts.js"), "utf8") + "; this.HudReadouts = HudReadouts;", c, { filename: absSrc("js/ui/hud-readouts.js") }); return c.HudReadouts; })();
  for (const R of [load(), load({ HudReadouts: HR })]) {
    assert.equal(R.fmtGap(1.234, true), "-1.23");
    assert.equal(R.fmtGap(0.94, true), "-0.94");
    assert.equal(R.fmtGap(0.04, false), "+0.04");
    assert.equal(R.fmtGap(12.6, false), "+12.6");
    assert.equal(R.fmtGap(12.6, false, "broadcast"), "+12.60", "broadcast fallback preserves hundredths");
    assert.equal(R.fmtGap(250, true), "-99+");
    assert.equal(R.fmtGap(NaN, true), "---");
    assert.equal(R.fmtGap(0.94, true), "-" + HR.fmtGapSec(0.94), "REL = the chip's magnitude");
    assert.equal(R.fmtGap(12.6, false), "+" + HR.fmtGapSec(12.6), "REL = the chip's magnitude above 10 s");
  }
  const R = load();
  assert.equal(R.lapText(1), "+1L");
  assert.equal(R.lapText(-2), "-2L");
  assert.equal(R.lapText(0), "");
});

test("rowLabel says it in words (no colour-only meaning)", () => {
  const R = load();
  assert.equal(R.rowLabel("P3", "VER", false, "-1.2", true, "M", 0), "P3 VER, 1.2 seconds ahead, tyre M");
  assert.equal(R.rowLabel("P9", "SAR", false, "+0.4", false, "H", -1), "P9 SAR, 0.4 seconds behind, tyre H, 1 lap down");
  assert.equal(R.rowLabel("P5", "YOU", true, "", false, "S", 0), "P5 YOU, you, tyre S");
});

test("tick: off hides the box; on, it fills rows and never writes a car", () => {
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "",
      style: { setProperty(k, v) { el.style[k] = v; }, removeProperty(k) { delete el.style[k]; } },
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute(k) { delete el.attrs[k]; },
      appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const root = mk();
  const doc = { body: { classList: { contains: () => false } }, getElementById: (id) => (id === "hud-rel" ? root : null), createElement: mk };
  let on = false, nearest = false;
  const R = load({ document: doc, HudElements: { isOn: () => on, compactRelative: () => nearest } });
  const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
  const a = car("AHD", 1060, 3, { speed: 60, rank: 1, team: { color: [1, 0, 0] } });
  const G = { cars: [p, a], track: { total: L }, vTop: () => 90, cssCol: () => "rgb(255 0 0)", store: { rev: 1 } };
  R.tick(G, p);
  assert.equal(root.hidden, true, "opt-in: hidden while the toggle is off");
  assert.equal(root.children.length, 0, "defer row creation while the box is disabled");
  on = true;
  const snap = JSON.stringify([p.s, p.prog, p.speed, a.s, a.prog, a.speed]);
  R.tick(G, p);
  assert.equal(root.hidden, false);
  const rows = root.children;
  assert.equal(rows.length, R.ROWS);
  assert.equal(rows[1].children[1].textContent, "AHD");
  assert.equal(rows[1].children[3].textContent, "-1.00", "60 m at 60 m/s");
  assert.equal(rows[1].children[0].textContent, "P1");
  assert.equal(rows[2].attrs["data-self"], "");
  assert.match(rows[1].attrs["aria-label"], /AHD, 1\.00 seconds ahead/);
  assert.equal(rows[0].hidden, true, "no second car ahead");
  assert.equal(JSON.stringify([p.s, p.prog, p.speed, a.s, a.prog, a.speed]), snap, "the HUD reads only");
  // A stationary gap must refresh when the driver's profile changes.
  p.speed = 60 / 12.6;
  G.vTop = () => 1;
  for (let i = 0; i < 60; i++) R.tick(G, p);
  assert.equal(rows[1].children[3].textContent, "-12.6");
  G.hudPrefs = { ...G.hudPrefs, hudProfile: "broadcast" };
  R.tick(G, p);
  assert.equal(rows[1].children[3].textContent, "-12.60");
  assert.match(rows[1].attrs["aria-label"], /12\.60 seconds ahead/);
  G.hudPrefs = { ...G.hudPrefs, hudProfile: "standard" };
  R.tick(G, p);
  assert.equal(rows[1].children[3].textContent, "-12.6");
  // 9.949 and 9.951 both round to 995 hundredths; precision only drops at 9.995.
  for (const [sec, expected] of [[9.949, "-9.95"], [9.951, "-9.95"], [9.996, "-10.0"]]) {
    p.speed = 60 / sec;
    for (let i = 0; i < 60; i++) R.tick(G, p);
    assert.equal(rows[1].children[3].textContent, expected);
  }
  on = false;
  R.tick(G, p);
  assert.equal(root.hidden, true);
  on = true;
  const selfRow = rows[2];
  R.tick(G, p);
  assert.equal(root.hidden, false);
  assert.equal(root.children.length, R.ROWS);
  assert.equal(root.children[2], selfRow, "reuse the rows on re-enable");
  G.cars.push(car("FAR", 1300, 3), car("BHD", 990, 4), car("OUT", 820, 3));
  R.tick(G, p);
  const visibleCodes = () => rows.filter((row) => !row.hidden).map((row) => row.children[1].textContent);
  assert.deepEqual(visibleCodes(), ["FAR", "AHD", "YOU", "BHD", "OUT"]);
  nearest = true;
  R.tick(G, p);
  R.fitRows();
  assert.deepEqual(visibleCodes(), ["AHD", "YOU", "BHD"], "refitting honors the detail preference");
  assert.equal(rows[3].children[5].textContent, "+1L", "the closest lapping car keeps its road-order cue");
  nearest = false;
  R.tick(G, p);
  assert.deepEqual(visibleCodes(), ["FAR", "AHD", "YOU", "BHD", "OUT"], "full detail restores the same row nodes");
  G.timeTrial = true;
  R.tick(G, p);
  assert.equal(root.hidden, true, "no relative in a time trial");
});

test("fitRows does not slide past gearbox onto aero / the right dock", () => {
  // Sliding past gearbox (centre CLEAR_ID) put REL at x≈404 on aero, then a
  // failed aero slide left it on THROTTLE (phoneL broadcast @150%). Gearbox must
  // not centre-slide; REL stays in the left column.
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "", className: "",
      style: { setProperty(k, v) { el.style[k] = v; }, removeProperty(k) { delete el.style[k]; } },
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute(k) { delete el.attrs[k]; },
      appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const root = mk();
  root.clientHeight = 40; root.scrollHeight = 80; root.currentCSSZoom = 1;
  let relLeft = 59;
  root.getBoundingClientRect = () => ({ left: relLeft, right: relLeft + 202, top: 275, bottom: 357, width: 202, height: 82 });
  const gear = mk(); gear.hidden = false;
  gear.getBoundingClientRect = () => ({ left: 250, right: 396, top: 220, bottom: 304, width: 146, height: 84 });
  const aero = mk(); aero.hidden = false;
  aero.getBoundingClientRect = () => ({ left: 403, right: 586, top: 315, bottom: 359, width: 183, height: 44 });
  const throttle = mk(); throttle.hidden = false;
  throttle.getBoundingClientRect = () => ({ left: 718, right: 785, top: 283, bottom: 350, width: 67, height: 67 });
  const els = { "hud-rel": root, "hud-gearbox": gear, "hud-aero": aero, "btn-throttle": throttle };
  const documentElement = { style: { getPropertyValue: () => "1" } };
  const doc = { documentElement, defaultView: { innerWidth: 844, innerHeight: 390 },
    body: { classList: { contains: () => false } }, getElementById: (id) => els[id] || null, createElement: mk };
  const R = load({ document: doc, HudElements: { isOn: () => true }, window: doc.defaultView });
  const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
  const origLeft = root.style;
  Object.defineProperty(root, "style", { value: new Proxy(origLeft, {
    set(t, k, v) { t[k] = v; if (k === "left") relLeft = parseFloat(v) || relLeft; return true; },
    get(t, k) { return t[k]; }
  }) });
  R.tick({ cars: [p, car("A1", 1100, 3, { rank: 1 })], track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } }, p);
  const left = parseFloat(root.style.left || "0") || relLeft;
  assert.ok(left < 250, "does not slide past gearbox into the centre cluster: left=" + left);
  assert.ok(left + 202 < 403, "REL right edge clears aero");
  assert.ok(left + 202 < 718, "REL right edge clears THROTTLE");
});

test("fitRows slides past OT when REL top already sits inside the control", () => {
  // phoneL broadcast @150%: REL top ≈357 inside OT (315..359). Height-cap needs
  // rr.top < box.top - 4, which never fires — must slide right instead.
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "", className: "",
      style: { setProperty(k, v) { el.style[k] = v; }, removeProperty(k) { delete el.style[k]; } },
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute(k) { delete el.attrs[k]; },
      appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const root = mk();
  root.clientHeight = 40; root.scrollHeight = 80; root.currentCSSZoom = 1.5;
  root.getBoundingClientRect = () => ({ left: 194, right: 396, top: 350, bottom: 432, width: 202, height: 82 });
  const ot = mk();
  ot.hidden = false;
  ot.getBoundingClientRect = () => ({ left: 250, right: 396, top: 315, bottom: 359, width: 146, height: 44 });
  const els = { "hud-rel": root, "hud-ot": ot };
  const documentElement = { style: { getPropertyValue: (k) => (k === "--hud-scale" ? "1.5" : "") } };
  const doc = { documentElement, body: { classList: { contains: () => false } }, getElementById: (id) => els[id] || null, createElement: mk };
  const R = load({ document: doc, HudElements: { isOn: () => true } });
  const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
  R.tick({ cars: [p, car("A1", 1100, 3, { rank: 1 })], track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } }, p);
  const left = parseFloat(root.style.left || "0");
  assert.ok(left > 0 && left < 600, "slides on-screen past OT, not off the right edge: left=" + root.style.left);
});

test("fitRows caps max-height above an overlapping BRAKE", () => {
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "",
      style: { setProperty(k, v) { el.style[k] = v; }, removeProperty(k) { delete el.style[k]; } },
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute(k) { delete el.attrs[k]; },
      appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const root = mk();
  root.clientHeight = 40;
  root.scrollHeight = 160;
  root.currentCSSZoom = 1;
  root.getBoundingClientRect = () => ({ left: 50, right: 220, top: 100, bottom: 260, width: 170, height: 160 });
  const brake = mk();
  brake.hidden = false;
  brake.getBoundingClientRect = () => ({ left: 60, right: 140, top: 180, bottom: 260, width: 80, height: 80 });
  const els = { "hud-rel": root, "btn-brake": brake };
  const doc = { body: { classList: { contains: () => false } }, getElementById: (id) => els[id] || null, createElement: mk };
  const R = load({ document: doc, HudElements: { isOn: () => true } });
  const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
  const a1 = car("A1", 1100, 3, { speed: 60, rank: 1 });
  const a2 = car("A2", 1400, 3, { speed: 60, rank: 0 });
  const b1 = car("B1", 900, 3, { speed: 60, rank: 3 });
  const b2 = car("B2", 600, 3, { speed: 60, rank: 4 });
  R.tick({ cars: [p, a1, a2, b1, b2], track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } }, p);
  const cap = String(root.style.maxHeight || root.style["max-height"] || "");
  const left = String(root.style.left || "");
  assert.ok(/74/.test(cap) || parseFloat(left) > 50,
    "either height-cap (brake below) or slide right of a left pedal: cap=" + cap + " left=" + left);
});

test("fitRows: a control clashes only past 0.5 px of overlap on both axes (#14406)", () => {
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "",
      style: { setProperty(k, v) { el.style[k] = v; }, removeProperty(k) { delete el.style[k]; } },
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute(k) { delete el.attrs[k]; },
      appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const rect = (left, top, right, bottom) => () => ({ left, top, right, bottom, width: right - left, height: bottom - top });
  const clashes = (box) => {
    const root = mk(), brake = mk();
    root.clientHeight = 40; root.scrollHeight = 40; root.currentCSSZoom = 1;
    root.getBoundingClientRect = rect(100, 100, 300, 200);
    brake.hidden = false; brake.getBoundingClientRect = box;
    const els = { "hud-rel": root, "btn-brake": brake };
    const doc = { body: { classList: { contains: () => false } }, getElementById: (id) => els[id] || null, createElement: mk };
    const R = load({ document: doc, HudElements: { isOn: () => true } });
    const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
    R.tick({ cars: [p, car("A1", 1100, 3, { rank: 1 })], track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } }, p);
    return !!(root.style.left || root.style.maxHeight);
  };
  // The control reaches n px into the card (100..300 × 100..200) from each side.
  const sides = {
    right: (n) => rect(300 - n, 120, 380, 180), left: (n) => rect(20, 120, 100 + n, 180),
    bottom: (n) => rect(120, 200 - n, 180, 280), top: (n) => rect(120, 20, 180, 100 + n),
  };
  for (const [side, at] of Object.entries(sides)) {
    assert.equal(clashes(at(0.4)), false, side + ": 0.4 px is clear");
    assert.equal(clashes(at(0.5)), false, side + ": exactly 0.5 px is clear");
    assert.equal(clashes(at(0.6)), true, side + ": 0.6 px clashes");
  }
});

test("fitRows divides by --hud-scale when the fit removed --hud-z-top (HUD SIZE > 100 %, hunt3 1b-F2)", () => {
  // #hud-rel paints at zoom var(--hud-z-top, var(--hud-scale)); fitHud removes
  // --hud-z-top whenever the cap fits. Dividing by 1 then wrote a cap that
  // painted 1.3x too tall and the card stayed over BRAKE.
  const Z = 1.3;
  for (const where of ["inline", "stylesheet"]) {
    const mk = () => {
      const el = { hidden: true, attrs: {}, children: [], textContent: "",
        style: { setProperty(k, v) { el.style[k] = v; }, removeProperty(k) { delete el.style[k]; } },
        setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute(k) { delete el.attrs[k]; },
        appendChild(c) { el.children.push(c); return c; } };
      return el;
    };
    const root = mk();
    root.clientHeight = 0;
    root.currentCSSZoom = Z;
    root.getBoundingClientRect = () => ({ left: 8, right: 8 + 150 * Z, top: 120, bottom: 120 + 130 * Z, width: 150 * Z, height: 130 * Z });
    const brake = mk();
    brake.hidden = false;
    brake.getBoundingClientRect = () => ({ left: 60, right: 190, top: 250, bottom: 330, width: 130, height: 80 });
    const els = { "hud-rel": root, "btn-brake": brake };
    const vars = where === "inline" ? { "--hud-scale": String(Z) } : {};
    const documentElement = { style: { getPropertyValue: (k) => vars[k] || "" } };
    const doc = { documentElement, body: { classList: { contains: () => false } }, getElementById: (id) => els[id] || null, createElement: mk };
    const getComputedStyle = () => ({ getPropertyValue: (k) => (k === "--hud-scale" ? " " + Z : "") });
    const R = load({ document: doc, HudElements: { isOn: () => true }, getComputedStyle });
    const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
    R.tick({ cars: [p, car("A1", 1100, 3, { rank: 1 })], track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } }, p);
    const cap = parseFloat(root.style.maxHeight);
    assert.ok(cap > 0, where + ": a cap was written");
    assert.ok(cap * Z <= 250 - 120, where + ": the painted card (" + (cap * Z).toFixed(1) + " px) clears BRAKE (130 px)");
  }
});

test("fitRows resets left / max-height once the clash is gone (STEERING change, HUD SIZE, rotation)", () => {
  // A CSSStyleDeclaration maps max-height <-> maxHeight; the plain-object mock
  // above cannot tell a removed property from one it never cleared.
  const decl = () => {
    const d = {};
    const camel = (k) => k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    d.setProperty = (k, v) => { d[camel(k)] = v; };
    d.removeProperty = (k) => { d[camel(k)] = ""; };
    return d;
  };
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "", style: decl(),
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute(k) { delete el.attrs[k]; },
      appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const root = mk();
  root.clientHeight = 40; root.scrollHeight = 160; root.currentCSSZoom = 1;
  root.getBoundingClientRect = () => ({ left: 50, right: 220, top: 100, bottom: 260, width: 170, height: 160 });
  const brake = mk();
  brake.hidden = false;
  let brakeLeft = 60;
  brake.getBoundingClientRect = () => ({ left: brakeLeft, right: brakeLeft + 80, top: 180, bottom: 260, width: 80, height: 80 });
  const els = { "hud-rel": root, "btn-brake": brake };
  const doc = { body: { classList: { contains: () => false } }, getElementById: (id) => els[id] || null, createElement: mk };
  const R = load({ document: doc, HudElements: { isOn: () => true } });
  const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
  const G = { cars: [p, car("A1", 1100, 3, { rank: 1 }), car("A2", 1400, 3), car("B1", 900, 3, { rank: 3 }), car("B2", 600, 3, { rank: 4 })],
    track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } };
  R.tick(G, p);
  assert.ok(root.style.left && root.style.maxHeight, "the TILT clash slid and capped the card");
  brakeLeft = 900;        // STEERING -> BUTTONS: BRAKE leaves the REL box
  brake.className = "steer-btn"; // ...and the control's class says so (the fit's change key)
  root.scrollHeight = 40; // and the card fits again
  R.tick(G, p);
  assert.equal(root.style.left, "", "left is released");
  assert.equal(root.style.maxHeight, "", "max-height is released");
});

test("fitRows is stable across frozen rechecks and releases its fit when controls move", () => {
  const decl = () => {
    const d = {};
    const camel = (k) => k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    d.setProperty = (k, v) => { d[camel(k)] = v; };
    d.removeProperty = (k) => { d[camel(k)] = ""; };
    return d;
  };
  const mk = () => ({ hidden: true, attrs: {}, children: [], textContent: "", style: decl(),
    setAttribute(k, v) { this.attrs[k] = String(v); }, removeAttribute(k) { delete this.attrs[k]; },
    appendChild(c) { this.children.push(c); return c; } });
  const root = mk();
  root.currentCSSZoom = 1;
  // Geometry follows the actual style and visible rows, unlike a static rect:
  // hiding a row changes the card's natural height on the next forced fit.
  Object.defineProperty(root, "scrollHeight", { get: () => root.children.filter((r) => !r.hidden).length * 32 });
  Object.defineProperty(root, "clientHeight", { get: () => Math.min(root.scrollHeight, parseFloat(root.style.maxHeight) || 160) });
  root.getBoundingClientRect = () => {
    const left = parseFloat(root.style.left) || 50, top = 100;
    return { left, right: left + 170, top, bottom: top + root.clientHeight, width: 170, height: root.clientHeight };
  };
  const brake = mk(); brake.hidden = false;
  let brakeLeft = 60;
  brake.getBoundingClientRect = () => ({ left: brakeLeft, right: brakeLeft + 104.5,
    top: 180, bottom: 260, width: 104.5, height: 80 });
  const els = { "hud-rel": root, "btn-brake": brake };
  let desktop = false;
  const doc = { body: { get className() { return desktop ? "desktop" : ""; }, classList: { contains: (k) => k === "desktop" && desktop } }, getElementById: (id) => els[id] || null, createElement: mk };
  const R = load({ document: doc, HudElements: { isOn: () => true } });
  const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
  const ahead = car("A1", 1100, 3, { rank: 1 });
  const G = { cars: [p, ahead, car("A2", 1400, 3), car("B1", 900, 3, { rank: 3 }), car("B2", 600, 3, { rank: 4 })],
    track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } };
  const fit = () => ({ left: root.style.left || "", maxHeight: root.style.maxHeight || "",
    rect: root.getBoundingClientRect(), hidden: root.children.map((r) => r.hidden) });
  R.tick(G, p);
  const solved = fit();
  assert.equal(solved.left, "172.5px");
  assert.equal(solved.maxHeight, "74.0px");
  assert.equal(solved.hidden.filter(Boolean).length, 4, "outer occupied rows were dropped to clear the pedal (and the friend's row is empty)");
  // N1 (2026-10-14): the 10 Hz tick used to un-hide every occupied row while fitRows only ran on a key
  // change or every 10th tick, so the dropped rows came back 9 ticks in 10 — a half-row over BRAKE
  // flickering at 1 Hz. A tick between fits keeps the fit's drops.
  for (let i = 0; i < 12; i++) {
    R.tick(G, p);
    assert.deepEqual(fit(), solved, "tick " + i + ": the rows fitRows dropped stay dropped between fits");
  }
  for (let i = 0; i < 8; i++) {
    R.fitRows(); // syncPhoneFit's inner retries, with no intervening HUD tick
    assert.deepEqual(fit(), solved, "the same selected cars and controls produce the same solved fit");
  }
  desktop = true; brake.hidden = true;
  R.tick(G, p);
  assert.ok(root.children.slice(0, 5).every((r) => !r.hidden), "switching to fine pointer restores occupied rows immediately");
  assert.equal(root.style.left, "", "desktop releases the phone offset");
  assert.equal(root.style.maxHeight, "", "desktop releases the phone height cap");
  for (let i = 0; i < 25; i++) R.tick(G, p);
  R.refit(true);
  assert.ok(root.children.slice(0, 5).every((r) => !r.hidden), "desktop rechecks preserve restored rows");
  desktop = false; brake.hidden = false;
  R.tick(G, p);
  assert.deepEqual(fit(), solved, "switching back to coarse pointer reapplies phone clearance");
  brakeLeft = 900;
  R.fitRows();
  assert.equal(root.style.left, "", "a moved control releases the old horizontal offset");
  assert.equal(root.style.maxHeight, "", "a moved control releases the old height cap");
  assert.ok(root.children.slice(0, 5).every((r) => !r.hidden), "all occupied rows return when the card fits");
  G.cars = [p, ahead];
  R.tick(G, p);
  const short = fit();
  R.fitRows();
  assert.deepEqual(fit(), short, "rechecking a short field does not revive empty rows");
  assert.equal(short.hidden.filter(Boolean).length, 4);
});

test("tick: a car that keeps its row but changes code is repainted (#15342)", () => {
  // Real-race JUMP IN: RealRace.arm() relabels the field after the HUD's first paint.
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "",
      style: { setProperty() {}, removeProperty() {} },
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute(k) { delete el.attrs[k]; },
      appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const root = mk();
  const doc = { body: { classList: { contains: () => false } }, getElementById: (id) => (id === "hud-rel" ? root : null), createElement: mk };
  const R = load({ document: doc, HudElements: { isOn: () => true } });
  const p = car("RUS", 1000, 1, { speed: 60, rank: 2 });
  const a = car("AHD", 1060, 1, { speed: 60, rank: 1 });
  const G = { cars: [p, a], track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } };
  R.tick(G, p);
  p.code = "ZHO";
  a.code = "BOT";
  R.tick(G, p);
  for (const [i, code] of [[1, "BOT"], [R.SELF, "ZHO"]]) {
    assert.equal(root.children[i].children[1].textContent, code);
    assert.ok(root.children[i].attrs["aria-label"].includes(" " + code + ", "), "aria-label says " + code);
  }
});

test("never reads track curvature (the arc must not reach the driver)", () => {
  assert.doesNotMatch(SRC, /curvature|kCur|Tracks\./);
});

test("tick: a settled phone layout is fitted once, not forced to layout every 100 ms (bug-hunt 2 P9)", () => {
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "", style: { setProperty() {}, removeProperty() {} },
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute() {}, appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const root = mk();
  root.clientHeight = 160; root.scrollHeight = 160; root.currentCSSZoom = 1;
  let reads = 0;
  root.getBoundingClientRect = () => { reads++; return { left: 50, right: 220, top: 100, bottom: 260, width: 170, height: 160 }; };
  const els = { "hud-rel": root };
  const doc = { body: { className: "", classList: { contains: () => false } }, getElementById: (id) => els[id] || null, createElement: mk };
  const R = load({ document: doc, HudElements: { isOn: () => true } });
  const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
  const G = { cars: [p, car("A1", 1100, 3, { rank: 1 }), car("A2", 1400, 3)], track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } };
  for (let i = 0; i < 9; i++) R.tick(G, p);
  assert.ok(reads <= 2, "nine unchanged ticks forced " + reads + " layout reads");
  const before = reads;
  doc.body.className = "hud-touch"; R.tick(G, p);
  assert.ok(reads > before, "a changed layout input refits at once");
});

test("tick: the 1 Hz net is read-only — a settled card is never reset, a moved control still refits (audit4 UB6)", () => {
  let resets = 0, brakeLeft = 400;
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "", style: { setProperty() {}, removeProperty() { resets++; } },
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute() {}, appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const root = mk();
  root.clientHeight = 160; root.scrollHeight = 160; root.currentCSSZoom = 1;
  root.getBoundingClientRect = () => ({ left: 50, right: 220, top: 100, bottom: 260, width: 170, height: 160 });
  const brake = mk(); brake.hidden = false;
  brake.getBoundingClientRect = () => ({ left: brakeLeft, right: brakeLeft + 80, top: 180, bottom: 260, width: 80, height: 80 });
  const els = { "hud-rel": root, "btn-brake": brake };
  const doc = { body: { className: "", classList: { contains: () => false } }, getElementById: (id) => els[id] || null, createElement: mk };
  const R = load({ document: doc, HudElements: { isOn: () => true } });
  const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
  const G = { cars: [p, car("A1", 1100, 3, { rank: 1 }), car("A2", 1400, 3)], track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } };
  R.tick(G, p);
  const fitted = resets;
  assert.ok(fitted > 0, "precondition: the first tick fits (resets left / max-height)");
  for (let i = 0; i < 30; i++) R.tick(G, p);
  assert.equal(resets, fitted, "three 1 Hz nets over a settled layout reset the card's styles");
  brakeLeft = 60;   // BRAKE moved under the card: nothing fitKey sees changed
  for (let i = 0; i < 10; i++) R.tick(G, p);
  assert.ok(resets > fitted, "the net saw the moved box and refitted");
});

test("refit: the phone stamp sync's per-tick call skips a settled REL, refits when forced (#2151)", () => {
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "", style: { setProperty() {}, removeProperty() {} },
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute() {}, appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const root = mk();
  root.clientHeight = 160; root.scrollHeight = 160; root.currentCSSZoom = 1;
  let reads = 0;
  root.getBoundingClientRect = () => { reads++; return { left: 50, right: 220, top: 100, bottom: 260, width: 170, height: 160 }; };
  const doc = { body: { className: "", classList: { contains: () => false } }, getElementById: (id) => (id === "hud-rel" ? root : null), createElement: mk };
  const R = load({ document: doc, HudElements: { isOn: () => true } });
  const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
  const G = { cars: [p, car("A1", 1100, 3, { rank: 1 })], track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } };
  R.tick(G, p);
  const settled = reads;
  for (let i = 0; i < 9; i++) R.refit();
  assert.equal(reads, settled, "an unchanged key reads no layout");
  R.refit(true);
  assert.ok(reads > settled, "a forced recheck (syncPhoneFit) refits");
  const before = reads;
  doc.body.className = "hud-touch"; R.refit();
  assert.ok(reads > before, "a changed layout input refits");
});

test("fit key ignores ot-*/ax-* class churn on clearance controls (perf H7 row 11)", () => {
  const mk = () => ({ hidden: false, className: "", style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => "" }, children: [],
    setAttribute() {}, removeAttribute() {}, appendChild(c) { this.children.push(c); return c; }, textContent: "" });
  const ot = mk(); ot.className = "ot-off";
  const els = { "hud-ot": ot, "hud-rel": mk() };
  let fits = 0;
  els["hud-rel"].getBoundingClientRect = () => ({ left: 0, right: 1, top: 0, bottom: 1, width: 1, height: 1 });
  ot.getBoundingClientRect = () => { fits++; return { left: 500, right: 600, top: 0, bottom: 1, width: 100, height: 1 }; };
  const doc = { body: { className: "", classList: { contains: () => false } }, getElementById: (id) => els[id] || null, createElement: mk };
  const R = load({ document: doc, HudElements: { isOn: () => true } });
  const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
  const G = { cars: [p, car("A1", 1100, 3, { rank: 1 })], track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } };
  R.tick(G, p);
  const base = fits;
  ot.className = "ot-armed"; R.tick(G, p); ot.className = "ot-active ax-open"; R.tick(G, p);
  assert.equal(fits, base, "an overtake/aero class flip does not rerun the fit");
  ot.className = "hidden-by-layout"; R.tick(G, p);
  assert.ok(fits > base, "a class that can move the box still does");
});

test("fitRows never leaves the player's row alone: the card stands down instead (UI-HUNT-2-HUD)", () => {
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "",
      style: { setProperty(k, v) { el.style[k] = v; }, removeProperty(k) { delete el.style[k]; } },
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute(k) { delete el.attrs[k]; },
      hasAttribute(k) { return k in el.attrs; }, appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const root = mk();
  root.currentCSSZoom = 1;
  // HUD 150 %: two 32 px rows never fit under a 40 px cap.
  Object.defineProperty(root, "scrollHeight", { get: () => root.children.filter((r) => !r.hidden).length * 32 });
  root.clientHeight = 40;
  root.getBoundingClientRect = () => ({ left: 50, right: 220, top: 100, bottom: 140, width: 170, height: 40 });
  const els = { "hud-rel": root };
  const doc = { body: { className: "", classList: { contains: () => false } }, getElementById: (id) => els[id] || null, createElement: mk };
  const R = load({ document: doc, HudElements: { isOn: () => true } });
  const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
  R.tick({ cars: [p, car("A1", 1100, 3, { rank: 1 }), car("A2", 1400, 3, { rank: 0 }), car("B1", 900, 3, { rank: 3 }), car("B2", 600, 3, { rank: 4 })],
    track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } }, p);
  const shown = root.children.filter((r) => !r.hidden).length;
  assert.ok(shown >= 2, "a neighbour stays beside the player's row: " + shown);
  assert.ok("data-fit-drop" in root.attrs, "the clipped card stands down (data-fit-drop)");
  // With the allocator loaded the card is handed back whole: HudLayout.clearReadouts finds it a slot.
  let clears = 0;
  const R2 = load({ document: doc, HudElements: { isOn: () => true }, HudLayout: { clearReadouts() { clears++; } } });
  for (const c of root.children) c.hidden = true;
  root.children.length = 0; delete root.attrs["data-fit-drop"];
  R2.tick({ cars: [p, car("A1", 1100, 3, { rank: 1 }), car("A2", 1400, 3, { rank: 0 }), car("B1", 900, 3, { rank: 3 }), car("B2", 600, 3, { rank: 4 })],
    track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } }, p);
  assert.equal(root.children.filter((r) => !r.hidden).length, 5, "every occupied row is restored for the allocator");
  assert.ok(!("data-fit-drop" in root.attrs) && clears > 0, "no stand-down; HudLayout places it");
});

test("fit idempotence: HUD 100 → 150 → 100 solves the same slide as a fresh 100, through the allocator's stale translate (UI-HUNT-2-HUD)", () => {
  // The painted card = home + style.left × z + HudLayout's --hud-clear-x (css/hud.css translate).
  // Fresh boot at 844x390: REL slid right past BRAKE; after 150 → 100 it kept the 150 % pass's
  // translate, measured itself at x 57, and the allocator stacked STRATEGY where REL belonged.
  const decl = () => {
    const d = {};
    d.setProperty = (k, v) => { d[k] = v; };
    d.removeProperty = (k) => { delete d[k]; delete d[k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]; };
    d.getPropertyValue = (k) => d[k] || "";
    return d;
  };
  const mk = () => ({ hidden: true, attrs: {}, children: [], textContent: "", style: decl(),
    setAttribute(k, v) { this.attrs[k] = String(v); }, removeAttribute(k) { delete this.attrs[k]; },
    hasAttribute(k) { return k in this.attrs; }, appendChild(c) { this.children.push(c); return c; } });
  const docEl = mk();
  const root = mk();
  const zNow = () => parseFloat(docEl.style.getPropertyValue("--hud-z-top")) || 1;
  Object.defineProperty(root, "currentCSSZoom", { get: zNow });
  Object.defineProperty(root, "scrollHeight", { get: () => root.children.filter((r) => !r.hidden).length * 20 * zNow() });
  Object.defineProperty(root, "clientHeight", { get: () => root.scrollHeight });
  root.getBoundingClientRect = () => {
    const z = zNow(), left = 57 + (parseFloat(root.style.left) || 0) * z + (parseFloat(root.style["--hud-clear-x"]) || 0);
    const top = 205 + (parseFloat(root.style["--hud-clear-y"]) || 0), h = root.clientHeight;
    return { left, right: left + 135 * z, top, bottom: top + h, width: 135 * z, height: h };
  };
  const brake = mk(); brake.hidden = false;
  brake.getBoundingClientRect = () => ({ left: 40, right: 140, top: 230, bottom: 330, width: 100, height: 100 });
  const els = { "hud-rel": root, "btn-brake": brake };
  const doc = { documentElement: docEl, body: { className: "", classList: { contains: () => false } }, getElementById: (id) => els[id] || null, createElement: mk };
  let clears = 0;
  const HudLayout = { clearReadouts() { clears++; } };
  const R = load({ document: doc, HudElements: { isOn: () => true }, HudLayout });
  const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
  const G = { cars: [p, car("A1", 1100, 3, { rank: 1 }), car("B1", 900, 3, { rank: 3 })], track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } };
  const snap = () => ({ left: root.style.left || "", cx: root.style["--hud-clear-x"] || "", rect: root.getBoundingClientRect(), attrs: { ...root.attrs } });
  R.tick(G, p);
  const fresh = snap();
  assert.ok(parseFloat(fresh.left) > 0, "the fresh fit slides REL past BRAKE: " + fresh.left);
  assert.ok(clears > 0, "a measured fit hands the readouts back to HudLayout.clearReadouts");
  // HUD 150: the allocator then translates REL back over the left column and compacts it.
  docEl.style.setProperty("--hud-z-top", "1.5");
  R.tick(G, p);
  root.style.setProperty("--hud-clear-x", "-185px");
  root.setAttribute("data-col-compact", "");
  // …and back to 100.
  docEl.style.removeProperty("--hud-z-top");
  R.tick(G, p);
  assert.deepEqual(snap(), fresh, "the same knobs give the same REL box as a fresh boot");
  for (let i = 0; i < 12; i++) R.tick(G, p);
  assert.deepEqual(snap(), fresh, "and it stays there across the 1 Hz net");
});

test("REL off (the default): refit touches no DOM, and the key still sees the clearance controls the phone stamp needs (perf hunt 6)", () => {
  let lookups = 0, rects = 0, on = false;
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "", className: "", style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => "" },
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute() {}, appendChild(c) { el.children.push(c); return c; },
      getBoundingClientRect() { rects++; return { left: 0, right: 1, top: 0, bottom: 1, width: 1, height: 1 }; } };
    return el;
  };
  const root = mk(), announce = mk();
  const doc = { body: { className: "", classList: { contains: () => false } }, documentElement: mk(), createElement: mk,
    getElementById: (id) => { lookups++; return id === "hud-rel" ? root : id === "announce" ? announce : null; } };
  const R = load({ document: doc, HudElements: { isOn: () => on } });
  const base = lookups;
  for (let i = 0; i < 100; i++) R.refit(i % 10 === 0);   // 10 s of phone ticks, a forced sync each second
  assert.equal(lookups - base, 0, "refit reads nothing while REL is off");
  assert.equal(rects, 0, "no layout reads while REL is off");
  const k0 = R.fitKey();
  announce.hidden = false;
  assert.notEqual(R.fitKey(), k0, "the radio card showing still changes the key hud.js stamps on");
  assert.ok(R.fitKey().startsWith("off"));
  on = true;
  assert.ok(!R.fitKey().startsWith("off"), "switched on, the key sees the layout again");
  const before = lookups;
  R.refit();
  assert.ok(lookups > before, "and the first tick after turning it on fits");
});

test("a home that starts inside the steer arrows goes to the allocator, not past the pad (#5256 D, HUD / BUTTON 150 %)", () => {
  // 844x390 cockpit: the taller D top band puts REL's home at y 250, inside STEER RIGHT (175-283, y 237-345). The slide
  // parked it at x 291 in INPUTS' column; HudLayout.clearReadouts lifts it above the pad instead. No allocator: it slides.
  const run = (withAllocator) => {
    const mk = () => ({ hidden: true, attrs: {}, children: [], textContent: "",
      style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } },
      setAttribute(k, v) { this.attrs[k] = String(v); }, removeAttribute(k) { delete this.attrs[k]; },
      hasAttribute(k) { return k in this.attrs; }, appendChild(c) { this.children.push(c); return c; } });
    const root = mk();
    root.currentCSSZoom = 1; root.clientHeight = 78; root.scrollHeight = 78;
    root.getBoundingClientRect = () => {
      const left = 57 + (parseFloat(root.style.left) || 0);
      return { left, right: left + 187, top: 250, bottom: 328, width: 187, height: 78 };
    };
    const steer = (l) => { const e = mk(); e.hidden = false; e.getBoundingClientRect = () => ({ left: l, right: l + 108, top: 237, bottom: 345, width: 108, height: 108 }); return e; };
    const els = { "hud-rel": root, "btn-steer-left": steer(59), "btn-steer-right": steer(175) };
    const doc = { body: { classList: { contains: () => false } }, getElementById: (id) => els[id] || null, createElement: mk };
    let clears = 0;
    const R = load({ document: doc, HudElements: { isOn: () => true }, ...(withAllocator ? { HudLayout: { clearReadouts() { clears++; } } } : {}) });
    const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
    R.tick({ cars: [p, car("A1", 1100, 3, { rank: 1 }), car("B1", 900, 3, { rank: 3 })], track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } }, p);
    return { left: root.style.left || "", clears };
  };
  assert.deepEqual(run(true), { left: "", clears: 1 });
  assert.equal(run(false).left, "291.0px");
});

test("refitting the default Relative keeps it clear of manual UP and respects edited positions", () => {
  const mk = () => ({ hidden: true, attrs: {}, children: [], textContent: "",
    style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } },
    setAttribute(k, v) { this.attrs[k] = String(v); }, removeAttribute(k) { delete this.attrs[k]; },
    hasAttribute(k) { return k in this.attrs; }, appendChild(c) { this.children.push(c); return c; } });
  const root = mk(), body = mk();
  body.classList = { contains: () => false };
  root.setAttribute("data-hl-user", "");
  root.setAttribute("data-hl-seed", "");
  const doc = { body, getElementById: id => id === "hud-rel" ? root : null, createElement: mk };
  // At 852x393 the factory card at y=188 crosses UP (136..239). Only the
  // shared layout allocator knows where the map and manual shifts leave room.
  let clears = 0;
  const HudLayout = { clearReadouts() { clears++; root.style.setProperty("--hud-clear-y", "-142px"); } };
  const R = load({ document: doc, HudElements: { isOn: () => true }, HudLayout });
  const p = car("YOU", 1000, 3, { rank: 2 });
  const G = { cars: [p, car("A1", 1100, 3, { rank: 1 })], track: { total: L }, vTop: () => 90, cssCol: () => "" };
  R.tick(G, p);
  HudLayout.clearReadouts();
  R.fitRows();
  assert.equal(root.style["--hud-clear-y"], "-142px");
  const settled = clears;
  for (let i = 0; i < 30; i++) R.tick(G, p);
  assert.equal(clears, settled, "unchanged HUD ticks do not re-run clearance");
  body.setAttribute("data-hud-arrange", "");
  R.fitRows();
  assert.equal(root.style["--hud-clear-y"], undefined);
  body.removeAttribute("data-hud-arrange");
  root.removeAttribute("data-hl-seed");
  R.fitRows();
  assert.equal(root.style["--hud-clear-y"], undefined);
});

// The ten clearance ids clearSig folds into fitKey, in source order. A missing
// node is "-", hidden/visible is h/v, and ot-* / ax-* classes are stripped.
const CLEAR_IDS = ["dock-left", "btn-brake", "btn-throttle", "btn-steer-left", "btn-steer-right",
  "hud-gearbox", "hud-ot", "hud-aero", "hud-speed", "announce"];

test("fitKey's clearance signature is stable across hidden, class, missing and re-attached", () => {
  const byId = {};
  const mk = () => ({ hidden: false, className: "", isConnected: true });
  for (const id of CLEAR_IDS) byId[id] = mk();
  let lookups = 0, on = false;
  const doc = {
    body: { className: "", classList: { contains: () => false } },
    getElementById: (id) => { lookups++; return byId[id] || null; },
  };
  const R = load({ document: doc, HudElements: { isOn: () => on } });
  // REL off: "off" + the signature. REL on appends the same signature.
  const all = "off|v|v|v|v|v|v|v|v|v|v";
  assert.equal(R.fitKey(), all, "all ten present, visible, no class");
  assert.equal(lookups, CLEAR_IDS.length, "the first call resolves each clearance id");
  const warm = lookups;
  assert.equal(R.fitKey(), all);
  assert.equal(lookups, warm, "a second call does not look up present elements");
  const sig = all.slice(3);
  on = true;
  const onKey = R.fitKey();
  assert.equal(onKey.slice(onKey.length - sig.length), sig, "REL on appends the same signature");
  assert.equal(onKey.slice(0, 4), "full");
  assert.equal(lookups, warm, "the on path reuses the cached elements");
  on = false;

  byId["btn-brake"].hidden = true;
  assert.equal(R.fitKey(), "off|v|h|v|v|v|v|v|v|v|v", "one hidden");
  assert.equal(lookups, warm, "hidden is read from the cached element");

  byId["hud-aero"].className = "wing ax-open";
  assert.equal(R.fitKey(), "off|v|h|v|v|v|v|v|vwing|v|v", "one class change, ax-* stripped");
  assert.equal(lookups, warm, "class is read from the cached element");

  byId["hud-speed"].isConnected = false;
  delete byId["hud-speed"];
  assert.equal(R.fitKey(), "off|v|h|v|v|v|v|v|vwing|-|v", "one missing");
  assert.equal(lookups, warm + 1, "a detached element is resolved again");

  byId["hud-speed"] = mk();
  byId["hud-speed"].className = "fast";
  assert.equal(R.fitKey(), "off|v|h|v|v|v|v|v|vwing|vfast|v", "one re-attached");
  assert.equal(lookups, warm + 2, "a re-attached element is resolved again");
  assert.equal(R.fitKey(), "off|v|h|v|v|v|v|v|vwing|vfast|v");
  assert.equal(lookups, warm + 2, "the re-attached element stays cached");
});

// #10620 W3: clearSig ran its ot-/ax- strip regex on all ten clearance ids at every fitKey, which
// hud-fit builds on every phone tick. The stripped class is kept per id beside the className it came from.
// Measured (mini-dom, 100 stamps, unchanged classes): 1000 replace calls before, 10 (the first stamp) after.
test("clearSig: 100 fitKey stamps with unchanged classes run the strip regex once per id; a class change re-runs one", () => {
  const dom = makeDom();
  for (const id of CLEAR_IDS) dom.byId(id).className = id === "hud-aero" ? "wing ax-open" : "touchbtn";
  const ctx = { console, document: dom.document, HudElements: { isOn: () => false } };
  vm.createContext(ctx); withI18n(ctx); loadDom(ctx);
  vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/hud-relative.js") });
  const R = vm.runInContext("HudRelative", ctx);
  const proto = vm.runInContext("String.prototype", ctx), rawReplace = proto.replace;
  let n = 0;
  proto.replace = function (...a) { n++; return rawReplace.apply(this, a); };
  try {
    const k0 = R.fitKey();
    assert.equal(n, CLEAR_IDS.length, "the first stamp strips each id once");
    assert.equal(k0.split("|")[8], "vwing", "ax-* is still stripped");
    for (let i = 0; i < 99; i++) assert.equal(R.fitKey(), k0);
    assert.equal(n, CLEAR_IDS.length, "99 more stamps with unchanged classes ran replace " + (n - CLEAR_IDS.length) + " times");
    dom.byId("hud-aero").className = "wing ax-closed";
    assert.equal(R.fitKey(), k0, "a volatile-only change keeps the key");
    assert.equal(n, CLEAR_IDS.length + 1, "one changed class runs one strip");
    dom.byId("hud-ot").className = "touchbtn big";
    assert.notEqual(R.fitKey(), k0, "a real class change re-keys");
  } finally { proto.replace = rawReplace; }
});

// #14129 H3: the real HudRelEnergy in the tick's context paints the direct neighbours only.
test("tick with HudRelEnergy: data-energy on the direct ahead/behind rows only, cleared when intel is off (#14129 H3)", () => {
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "",
      style: { setProperty(k, v) { el.style[k] = v; }, removeProperty(k) { delete el.style[k]; } },
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute(k) { delete el.attrs[k]; },
      appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const root = mk();
  const doc = { body: { classList: { contains: () => false } }, getElementById: (id) => (id === "hud-rel" ? root : null), createElement: mk };
  const ctx = { console, Teams: { ink: (t) => t && t.color }, document: doc, HudElements: { isOn: () => true } };
  vm.createContext(ctx); withI18n(ctx); loadDom(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/ui/hud-rel-energy.js"), "utf8"), ctx, { filename: absSrc("js/ui/hud-rel-energy.js") });
  vm.runInContext(SRC, ctx, { filename: absSrc("js/ui/hud-relative.js") });
  const R = vm.runInContext("HudRelative", ctx);
  // Every car carries a classifiable energy, the player too: only rows 1 and 3 may show it.
  const p = car("YOU", 1000, 3, { speed: 60, rank: 3, energy: 0.15 });
  const G = { cars: [p, car("FAR", 1300, 3, { energy: 0.15, rank: 1 }), car("AHD", 1060, 3, { energy: 0.15, rank: 2 }),
    car("BHD", 950, 3, { energy: 0.9, rank: 4 }), car("OUT", 820, 3, { energy: 0.15, rank: 5 })],
    track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 }, rivalEnergyIntel: "coarse" };
  R.tick(G, p);
  const rows = root.children, ers = (i) => rows[i].children[2];
  assert.deepEqual(rows.map((r) => r.children[1].textContent), ["FAR", "AHD", "YOU", "BHD", "OUT", ""]);
  assert.equal(ers(1).attrs["data-energy"], "low", "direct ahead reads LOW");
  assert.equal(ers(1).attrs["data-energy-letter"], "L");
  assert.equal(ers(1).textContent, "L");
  assert.equal(ers(3).attrs["data-energy"], "full", "direct behind reads FULL");
  for (const i of [0, 2, 4]) assert.equal(ers(i).attrs["data-energy"], undefined, `row ${i} carries no energy pip`);
  assert.match(rows[1].attrs["aria-label"], /energy low/);
  assert.doesNotMatch(rows[2].attrs["aria-label"], /energy/, "the player's row says no energy");
  G.rivalEnergyIntel = "off";
  R.tick(G, p);
  for (const i of [1, 3]) {
    assert.equal(ers(i).attrs["data-energy"], undefined, `intel off clears row ${i}`);
    assert.equal(ers(i).attrs["data-energy-letter"], undefined);
    assert.equal(ers(i).textContent, "");
  }
});

// #14129 H4: the centre-slide limit and the fit key read GameHud's cached viewport, not a stale innerWidth.
test("fitRows and fitKey use GameHud.vp / vpKey over a stale innerWidth (#14129 H4)", () => {
  const mk = () => {
    const el = { hidden: true, attrs: {}, children: [], textContent: "", className: "",
      style: { setProperty(k, v) { el.style[k] = v; }, removeProperty(k) { delete el.style[k]; } },
      setAttribute(k, v) { el.attrs[k] = String(v); }, removeAttribute(k) { delete el.attrs[k]; },
      appendChild(c) { el.children.push(c); return c; } };
    return el;
  };
  const root = mk();
  root.clientHeight = 82; root.scrollHeight = 82; root.currentCSSZoom = 1;
  root.getBoundingClientRect = () => ({ left: 194, right: 396, top: 350, bottom: 432, width: 202, height: 82 });
  const ot = mk(); ot.hidden = false;
  ot.getBoundingClientRect = () => ({ left: 250, right: 396, top: 315, bottom: 359, width: 146, height: 44 });
  const els = { "hud-rel": root, "hud-ot": ot };
  const documentElement = { style: { getPropertyValue: (k) => (k === "--hud-z-top" ? "1" : "") } };
  // A stale portrait read: innerWidth 393 would cap the slide at 393 - 202 - 8 = 183 px (no slide).
  const view = { innerWidth: 393, innerHeight: 852 };
  const doc = { documentElement, defaultView: view, body: { classList: { contains: () => false } },
    getElementById: (id) => els[id] || null, createElement: mk };
  let vpKey = "852x393";
  const R = load({ document: doc, window: view, HudElements: { isOn: () => true },
    GameHud: { vp: () => [852, 393], vpKey: () => vpKey } });
  const p = car("YOU", 1000, 3, { speed: 60, rank: 2 });
  R.tick({ cars: [p, car("A1", 1100, 3, { rank: 1 })], track: { total: L }, vTop: () => 90, cssCol: () => "", store: { rev: 1 } }, p);
  assert.equal(root.style.left, "404.0px", "slides past OT (396 + 8) under the 852 px limit");
  const k1 = R.fitKey();
  assert.ok(k1.includes("|852x393|"), "the key carries GameHud.vpKey: " + k1);
  assert.ok(!k1.includes("393x852"), "not the stale innerWidth x innerHeight");
  vpKey = "393x852";
  assert.notEqual(R.fitKey(), k1, "a vpKey change changes the fit key");
});

// ── VS FRIEND: the friend's row (#16444 m1) ─────────────────────────────────
/** You, twelve AI cars 100 m apart up the road, and the friend beyond them. */
const friendField = (extra = {}) => {
  const p = car("YOU", 1000, 3, { human: true, local: true, isPlayer: true, speed: 50 });
  const ai = Array.from({ length: 12 }, (_, i) => car("A" + i, 1100 + i * 100, 3));
  const back = Array.from({ length: 2 }, (_, i) => car("B" + i, 900 - i * 100, 3));
  const mate = car("MAT", 2300, 3, { human: true, ...extra });
  return { p, ai, mate, cars: [p, ...ai, ...back, mate] };
};

test("#16444: a friend twelve places away keeps a row, with the panel's distance, sign and laps", () => {
  const R = load();
  const { p, mate, cars } = friendField();
  assert.equal(R.select(cars, p, L), 4, "the neighbours are counted as before");
  assert.equal(R.rows[R.FRIEND].car, mate);
  assert.equal(R.rows[R.FRIEND].rel, 1300, "ahead is positive");
  assert.deepEqual([0, 1].map((i) => R.rows[i].car.code), ["A1", "A0"], "the neighbours keep their rows");
  Object.assign(mate, { s: 200, prog: p.prog - 800 - L });
  R.select(cars, p, L);
  assert.equal(R.rows[R.FRIEND].rel, -800, "behind is negative");
  assert.equal(R.rows[R.FRIEND].laps, -1, "a lap down");
});

test("#16444: no second row for a neighbour; none solo, after the friend retires, or leaves", () => {
  const R = load();
  const { p, mate, cars } = friendField({ s: 1150, prog: 2 * L + 1150 });
  R.select(cars, p, L);
  assert.equal(R.rows.filter((r) => r.car === mate).length, 1, "one row as a neighbour");
  assert.equal(R.rows[R.FRIEND].car, null);
  R.select(cars, p, L, undefined, true);
  assert.equal(R.rows[R.FRIEND].car, mate, "NEAREST shows one car each side: the second neighbour is off the card");
  Object.assign(mate, { s: 2300, prog: 2 * L + 2300 });
  R.select(cars, p, L);
  assert.equal(R.rows[R.FRIEND].car, mate, "precondition");
  mate.retired = true; R.select(cars, p, L);
  assert.equal(R.rows[R.FRIEND].car, null, "retired");
  mate.retired = false; mate.human = false; R.select(cars, p, L);   // setCarRole on a hand-back
  assert.equal(R.rows[R.FRIEND].car, null, "gone: the AI has the car");
});

test("#16444: with several friends the nearest one has the row", () => {
  const R = load();
  const { p, mate, cars } = friendField();
  const near = car("NEA", 100, 3, { human: true });
  R.select([...cars, near], p, L);
  assert.equal(R.rows[R.FRIEND].car, near, "900 m behind beats 1300 m ahead");
  near.s = 4200; near.prog = 2 * L - 800;
  R.select([...cars, near], p, L);
  assert.equal(R.rows[R.FRIEND].car, mate);
});

test("#16444: tick paints the friend's gap, above you while ahead and below while behind, and a compact card keeps it", () => {
  const dom = makeDom();
  const root = dom.document.createElement("div"); root.id = "hud-rel"; root.hidden = true;
  dom.document.body.appendChild(root);
  const take = (el) => { const i = root.children.indexOf(el); if (i >= 0) root.children.splice(i, 1); return el; };
  root.append = (el) => { root.children.push(take(el)); };   // the real calls move a node already in the card
  root.prepend = (el) => { root.children.unshift(take(el)); };
  const R = load({ document: dom.document, HudElements: { isOn: () => true, compactRelative: () => false } });
  const { p, mate, cars } = friendField();
  const G = { cars, track: { total: L }, vTop: () => 90, store: { rev: 1 } };
  R.tick(G, p);
  const row = [...root.children].find((el) => el.children[1].textContent === "MAT");
  assert.ok(row, "the friend has a row");
  assert.equal(row.hidden, false);
  assert.equal(row.children[3].textContent, "-26.0", "1300 m at 50 m/s");
  assert.equal(root.children[0], row, "ahead: on top");
  Object.assign(mate, { s: 4800, prog: p.prog - 1200 });
  root.setAttribute("data-col-compact", "");
  for (let i = 0; i < 60; i++) R.tick(G, p);
  assert.equal(row.children[3].textContent, "+24.0");
  assert.equal(root.children[R.ROWS - 1], row, "behind: at the bottom");
  assert.ok(row.hasAttribute("data-col-row"), "the one row a compact card shows is the friend's");
  assert.equal([...root.children].filter((el) => el.hasAttribute("data-col-row")).length, 1);
  mate.retired = true; R.tick(G, p);
  assert.equal(row.hidden, true);
});

test("#16444: with no room for six rows the farther outer neighbour goes, not the card", () => {
  const dom = makeDom();
  const root = dom.document.createElement("div"); root.id = "hud-rel"; root.hidden = true;
  root.append = (el) => { root.children.splice(root.children.indexOf(el), 1); root.children.push(el); };
  root.prepend = (el) => { root.children.splice(root.children.indexOf(el), 1); root.children.unshift(el); };
  dom.document.body.appendChild(root);
  let room = 5;   // HudLayout's rule: a card that fits nowhere is cut to one row
  let seen = "";   // …and its memo: a card that looks the same is not placed again
  const look = () => root.hasAttribute("data-col-compact") ? "one row" : shown().join();
  const shown = () => [...root.children].filter((el) => !el.hidden).map((el) => el.children[1].textContent);
  const R = load({ document: dom.document, HudElements: { isOn: () => true, compactRelative: () => false },
    HudLayout: { clearReadouts() { if (look() === seen) return; if (shown().length > room) root.setAttribute("data-col-compact", ""); else root.removeAttribute("data-col-compact"); seen = look(); } } });
  const { p, cars } = friendField();
  const back = cars.find((c) => c.code === "B1"); back.s = 500; back.prog = 2 * L + 500;   // farther than A1
  const G = { cars, track: { total: L }, vTop: () => 90, store: { rev: 1 } };
  R.tick(G, p); R.refit(true);
  assert.deepEqual(shown(), ["MAT", "A1", "A0", "YOU", "B0"]);
  assert.equal(root.hasAttribute("data-col-compact"), false);
  room = 6; R.refit(true);
  assert.equal(shown().length, 6, "the row is back once there is room");
});

// #16647 m2: writing textContent swaps the text node, and a swapped node re-runs the page-wide :empty / :has() rules.
test("#16647: a changed cell keeps its text node, in every column and in the friend's row", () => {
  const dom = makeDom();
  const create = dom.document.createElement;
  dom.document.createElement = (tag) => {   // the browser's rule: textContent replaces the child node, .data edits it
    const el = create(tag);
    let node = null;
    Object.defineProperty(el, "textContent", { get: () => (node ? node.data : ""),
      set: (v) => { node = v === "" ? null : { nodeType: 3, nextSibling: null, data: String(v) }; } });
    Object.defineProperty(el, "firstChild", { get: () => node || el.children[0] || null });
    return el;
  };
  const root = create("div"); root.id = "hud-rel"; root.hidden = true;
  root.append = root.prepend = () => {};
  dom.document.body.appendChild(root);
  let pip = { text: "F", state: "full", letter: "F" };
  const R = load({ document: dom.document, HudElements: { isOn: () => true, compactRelative: () => false },
    HudRelEnergy: { DIRECT_AHEAD: 1, DIRECT_BEHIND: 3, cleanMode: (m) => m, track() {}, classify: () => pip && pip.state, pip: () => pip, stateLabel: (x) => x } });
  const { p, mate, cars } = friendField();
  const G = { cars, track: { total: L }, vTop: () => 90, rivalEnergyIntel: "coarse", store: { rev: 1 } };
  R.select(cars, p, L);
  const a = R.rows[1].car, lapped = (n) => { a.prog = p.prog + R.relDist(p.s, a.s, L) + n * L; };
  a.rank = 1; mate.rank = 2; lapped(1);
  R.tick(G, p);
  const cells = (i) => [...root.children[i].children], texts = (i) => cells(i).map((c) => c.textContent);
  const nodes = (i) => cells(i).map((c) => c.firstChild);
  const was = texts(1), had = nodes(1), fWas = texts(R.FRIEND), fHad = nodes(R.FRIEND);
  assert.equal(fWas[1], "MAT", "precondition: the friend has the extra row");
  assert.deepEqual([was[2], was[5]], ["F", "+1L"], "precondition: a battery mark and a lap tag are up");

  a.rank = 4; a.code = "NEW"; a.tyre = { code: "H" }; a.s += 20; lapped(2);
  mate.rank = 5; mate.tyre = { code: "S" }; mate.s += 200; mate.prog += 200;
  pip = { text: "L", state: "low", letter: "L" };
  R.tick(G, p);
  texts(1).forEach((t, k) => assert.notEqual(t, was[k], "precondition: column " + k + " changed"));
  nodes(1).forEach((n, k) => assert.ok(n === had[k], "column " + k + " keeps its text node"));
  for (const k of [0, 3, 4]) {
    assert.notEqual(texts(R.FRIEND)[k], fWas[k], "precondition: the friend's column " + k + " changed");
    assert.ok(nodes(R.FRIEND)[k] === fHad[k], "the friend's column " + k + " keeps its text node");
  }

  pip = null; lapped(0);
  R.tick(G, p);
  assert.deepEqual([nodes(1)[2], nodes(1)[5]], [null, null], "a cleared cell is truly empty, so :empty still matches");
  pip = { text: "F", state: "full", letter: "F" }; lapped(-1);
  R.tick(G, p);
  assert.deepEqual([texts(1)[2], texts(1)[5]], ["F", "-1L"], "and it fills again");
});

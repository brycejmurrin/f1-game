// The share-card carve pin: TrackDesigner.state(), one encodeShareItem result
// (shareCode is that function on the current design), and the 640×360 card's
// draw calls on a fake 2D context. Recorded on the pre-carve screen and required
// to match after DesignerShareCard took the raster. Also the screen's input guards (#11799 E2, E3).
//
// Run: node --test tests/unit/designer-share-card.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { bootEditor, read, plain, design } from "../helpers/editor-vm.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const SCREEN_FILES = ["js/editor/followup-tools.js", "js/ui/dom.js", "js/data/settings-defaults.js", "js/ui/scale.js", "js/editor/scenery-preview.js", "js/editor/canvas.js", "js/editor/elev-presets.js", "js/editor/zones.js", "js/editor/profile.js", "js/editor/scenery-panel.js", "js/editor/selection-panel.js", "js/editor/bridge-panel.js", "js/editor/workspace.js", "js/editor/designer-share-card.js", "js/editor/designer.js"];

const PIN_STATE = {
    "open": true,
    "tool": "select",
    "mode": "edit",
    "sel": -1,
    "span": -1,
    "selectionMode": "point",
    "spanArm": false,
    "pending": false,
    "propKind": "stand",
    "view": {
      "scale": 0.328,
      "cx": 0,
      "cz": 0,
      "w": 640,
      "h": 400
    },
    "design": {
      "name": "Pin Loop",
      "seed": 7,
      "theme": "parkland",
      "baseHW": 7,
      "pts": [
        [
          800,
          0
        ],
        [
          787.75,
          86.75
        ],
        [
          751.75,
          171
        ],
        [
          692.75,
          250
        ],
        [
          612.75,
          321.5
        ],
        [
          514.25,
          383
        ],
        [
          400,
          433
        ],
        [
          273.5,
          469.75
        ],
        [
          139,
          492.5
        ],
        [
          0,
          500
        ],
        [
          -139,
          492.5
        ],
        [
          -273.5,
          469.75
        ],
        [
          -400,
          433
        ],
        [
          -514.25,
          383
        ],
        [
          -612.75,
          321.5
        ],
        [
          -692.75,
          250
        ],
        [
          -751.75,
          171
        ],
        [
          -787.75,
          86.75
        ],
        [
          -800,
          0
        ],
        [
          -787.75,
          -86.75
        ],
        [
          -751.75,
          -171
        ],
        [
          -692.75,
          -250
        ],
        [
          -612.75,
          -321.5
        ],
        [
          -514.25,
          -383
        ],
        [
          -400,
          -433
        ],
        [
          -273.5,
          -469.75
        ],
        [
          -139,
          -492.5
        ],
        [
          0,
          -500
        ],
        [
          139,
          -492.5
        ],
        [
          273.5,
          -469.75
        ],
        [
          400,
          -433
        ],
        [
          514.25,
          -383
        ],
        [
          612.75,
          -321.5
        ],
        [
          692.75,
          -250
        ],
        [
          751.75,
          -171
        ],
        [
          787.75,
          -86.75
        ]
      ],
      "lin": 2,   // open() randomises a fresh loop (lineage 1, #11028 G425), then load() takes 2
      "hwZones": [],
      "bankZones": [],
      "elevations": [],
      "bridges": [],
      "turns": [
        0.0019474196689386325,
        0.49951314508276523,
        0.9980525803310614
      ],
      "lengthM": 4107,
      "heights": [
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0
      ]
    },
    "ok": true,
    "red": 0,
    "amber": 3,
    "issues": [
      "fia-straight:amber",
      "fia-t1:amber",
      "fia-passing:amber"
    ],
    "stats": {
      "lengthM": 4107,
      "turns": 3,
      "minR": 295,
      "estLapS": 44.6,
      "startBackM": 600,
      "startFwdM": 600,
      "pitEntryM": 260,
      "pitExitM": 110,
      "elevM": 0,
      "gradeMax": 0.6,
      "crossings": 0,
      "passZones": 0
    },
    "lengthM": 4107,
    "undo": 1,
    "redo": 0,
    "library": [],
    "lastCode": null,
    "corners": [
      {
        "n": 1,
        "dir": -1,
        "angDeg": -1,
        "R": 295,
        "kmh": 331,
        "lenM": 4,
        "i0": 35,
        "i1": 0,
        "fit": {
          "kind": "corner",
          "R": 295,
          "deg": 10,
          "dir": -1
        }
      },
      {
        "n": 2,
        "dir": -1,
        "angDeg": -1,
        "R": 299,
        "kmh": 331,
        "lenM": 4,
        "i0": 17,
        "i1": 22,
        "fit": {
          "kind": "corner",
          "R": 345,
          "deg": 70,
          "dir": -1
        }
      },
      {
        "n": 3,
        "dir": -1,
        "angDeg": -1,
        "R": 295,
        "kmh": 331,
        "lenM": 4,
        "i0": 35,
        "i1": 0,
        "fit": {
          "kind": "corner",
          "R": 295,
          "deg": 10,
          "dir": -1
        }
      }
    ],
    "heat": false,
    "elevationHeat": false,
    "candidates": [],
    "thumbs": {
      "cached": 0,
      "maxPts": 0
    },
    "coach": true
  };

const PIN_CODE = "APXT1.p.ARAARgckgDIAYbYFvQETtwEppwE7kwFPfVthaT9vI3kAdyR5QG9iaX5blAFPqAE7uAEpvgETxAEAvgEUuAEqqAE8lAFQflxiakBwJHoAeCN6P3Bhan1ckwFQpwE8twEqCFBJTiBMT09QGJo";

// Every 2D call and property write cardCanvas makes for PIN_STATE, in order.
const DRAW_SHA = "40c4db11190c9f4162cad81582a5344c44742033dcfd620f3beb3ad9edfece29";
const DRAW_COUNTS = { set: 18, fillRect: 2, beginPath: 2, moveTo: 1, lineTo: 1026, closePath: 1, stroke: 2, arc: 1, fill: 1, fillText: 7 };
const FILL_TEXT = ["Pin Loop", "4.11 km · 3 corners · est lap 0:44.6", "PARKLAND GP", "APEX 26 · TRACK DESIGNER", "", "#track=…", "full link: SHARE"];

function bootScreen() {
  assert.equal(fs.existsSync(path.join(ROOT, "js/editor/designer-share-card.js")), true, "the raster file is on disk");
  const vmx = bootEditor();
  const { ctx } = vmx;
  const dom = makeDom({ tagFor: (id) => (id === "trackdesigner" ? "dialog" : id === "td-close" ? "button" : "div") });
  const noop2d = new Proxy({}, { get: (t, k) => (k === "measureText" ? (s) => ({ width: String(s).length * 6 }) : () => {}), set: () => true });
  const mkEl = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = mkEl(tag);
    if (String(tag).toLowerCase() === "canvas") { el.getContext = () => noop2d; el._rect = { left: 0, top: 0, right: 640, bottom: 400, width: 640, height: 400 }; }
    return el;
  };
  dom.document.createTextNode = (s) => ({ nodeType: 3, tagName: "#text", textContent: String(s), children: [], dataset: {}, classList: { contains: () => false }, getAttribute: () => null, hasAttribute: () => false });
  ctx.document = dom.document;
  ctx.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  ctx.queueMicrotask = (fn) => Promise.resolve().then(fn);
  ctx.setTimeout = setTimeout; ctx.clearTimeout = clearTimeout;
  ctx.devicePixelRatio = 1;
  ctx.addEventListener = () => {};
  for (const f of SCREEN_FILES) vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  return Object.assign(vmx, { dom, G: { soundOn: false, trackIdx: 0 }, D: ctx.TrackDesigner });
}

function recordCard(b) {
  const calls = [];
  const mk = b.dom.document.createElement;
  b.dom.document.createElement = (tag) => {
    const el = mk(tag);
    if (String(tag).toLowerCase() === "canvas") {
      el.getContext = () => new Proxy({}, {
        get: (t, k) => (k === "measureText" ? (s) => ({ width: String(s).length * 6.6 }) : (...args) => { calls.push([String(k), ...args]); }),
        set: (t, k, v) => { calls.push(["set", String(k), v]); return true; },
      });
    }
    return el;
  };
  return calls;
}

test("a fixed loop pins state(), its share code, and the card's draw calls", async () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.dom.byId("trackdesigner") });
  b.D.open();
  b.D.load(design({ name: "Pin Loop" }));
  b.D.preview();
  assert.deepEqual(plain(b.D.state()), PIN_STATE);
  const code = await b.D.shareCode();
  assert.equal(code, PIN_CODE);
  assert.equal(b.D.state().lastCode, PIN_CODE);
  const calls = recordCard(b);
  const card = await b.D.cardCanvas();
  assert.deepEqual([card.canvas.width, card.canvas.height, card.title, card.name], [640, 360, "Pin Loop", "apex26-track-pin-loop-card.png"]);
  assert.equal(card.url, b.CD.shareUrl(PIN_CODE));
  const counts = {};
  for (const c of calls) counts[c[0]] = (counts[c[0]] || 0) + 1;
  assert.deepEqual(counts, DRAW_COUNTS);
  assert.deepEqual(calls.filter((c) => c[0] === "fillText").map((c) => c[1]), FILL_TEXT);
  assert.equal(crypto.createHash("sha256").update(JSON.stringify(calls)).digest("hex"), DRAW_SHA);
});

// --- Input guards (#11799, on the same screen boot) ---------------------------------------------------------------
// E2: a typed point number outside 1..point count (0, -3, past the end) leaves the selection alone, in SELECT POINTS
//     (js/editor/selection-panel.js) and the scenery START/END fields (js/editor/scenery-panel.js): `min` stops no typing.
// E3: a library import whose preflight is refused closes the review box as CANCEL does (designer.js loadCollection).
function guardScreen() {
  const b = bootScreen(), root = b.dom.byId("trackdesigner");
  b.D.init(b.G, { custom: b.C, root });
  b.D.open(); b.D.randomise(7); b.D.preview();
  return { D: b.D, root };
}
/** Depth-first search of the mini DOM for the first element `pred` accepts. */
function find(node, pred) {
  if (pred(node)) return node;
  for (const c of node.children || []) { const hit = find(c, pred); if (hit) return hit; }
  return null;
}
const byLabel = (root, label) => {
  const el = find(root, (n) => n.getAttribute && n.getAttribute("aria-label") === label);
  assert.ok(el, "found the field " + label);
  return el;
};
const type = (input, v) => { input.value = String(v); input.dispatchEvent({ type: "change" }); };
const sel = (D) => { const s = D.state(); return [s.sel, s.span]; };

test("E2: SELECT POINTS ignores 0, -3 and a number past the last point; 1..N still selects", () => {
  const { D, root } = guardScreen();
  const n = D.state().design.pts.length;
  D.selectRange(4, -1);
  const point = byLabel(root, "Selected point number");
  for (const bad of [0, -3, n + 1]) {
    type(point, bad);
    assert.deepEqual(sel(D), [4, -1], "point " + bad + " leaves the selection");
    assert.equal(point.value, "5", "the field shows the kept selection again");
  }
  type(point, 2);
  assert.deepEqual(sel(D), [1, -1], "an in-range point still selects");
});

test("E2: THROUGH POINT ignores 0 and -3 as a range end", () => {
  const { D, root } = guardScreen();
  D.setSelectionMode("range");
  D.selectRange(4, 8);
  const before = sel(D);
  const end = byLabel(root, "Range end point number");
  for (const bad of [0, -3]) {
    type(end, bad);
    assert.deepEqual(sel(D), before, "end " + bad + " leaves the range");
  }
});

test("E2: the scenery START/END fields ignore 0 and -3", () => {
  const { D, root } = guardScreen();
  const start = byLabel(root, "Scenery start point number"), end = byLabel(root, "Scenery end point number");
  D.selectRange(4, 8);
  const before = sel(D);
  for (const bad of [0, -3]) {
    type(start, bad);
    assert.deepEqual(sel(D), before, "START " + bad + " leaves the selection");
    type(end, bad);
    assert.deepEqual(sel(D), before, "END " + bad + " leaves the selection");
  }
  type(start, 3);
  assert.equal(D.state().sel, 2, "an in-range START still selects");
});

test("E3: a refused library preflight closes the review box with nothing to apply", async () => {
  const { D, root } = guardScreen();
  const review = find(root, (n) => n.dataset && n.dataset.role === "library-import-cancel");
  assert.ok(review, "the review box's CANCEL exists");
  const ok = await D.loadCollection({ format: "not-a-library", items: [] });
  assert.equal(ok, false, "the preflight refused the file");
  const box = find(root, (n) => (n.children || []).some((c) => c.children && c.children.includes && c.children.includes(review)));
  assert.ok(box, "found the review box around CANCEL");
  assert.equal(box.hidden, true, "the review box is hidden, as CANCEL leaves it");
  assert.equal(box.hasAttribute("aria-busy"), false);
  const apply = box.children.find((c) => c.children && c.children.includes && c.children.includes(review)).children.find((c) => c !== review);
  assert.equal(apply.disabled, true, "APPLY stays disabled");
  assert.ok(root.querySelector(".td-msg").textContent.includes("Nothing imported"), "the message says why");
});
